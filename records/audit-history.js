// History is independent of the bounded chat archive. A head selects an ancestry,
// not every earlier version: a new approval after checkout starts a branch.
const projections = new WeakMap();

export const auditCategories = {
    records: ['기억', 'title plot continuityChanges quotes content'],
    people: ['인물', 'role age occupation appearance affiliations traits voice lastKnownState.location lastKnownState.physicalCondition'],
    items: ['아이템', 'facts functions lastKnownState.owner lastKnownState.holder lastKnownState.location lastKnownState.condition lastKnownState.status'],
    events: ['사건', 'summary location date shift'],
    world: ['세계 설정', 'content'],
    commitments: ['서약', 'terms conditions deadline facts statusReason'],
    perceptions: ['인식', 'facts impression'],
};

function validValue(kind, key, value) {
    const text = item => typeof item === 'string' && item.trim().length > 0;
    if (key === 'facts' && kind === 'perceptions') return Array.isArray(value) && value.every(f => text(f?.id) && text(f?.text));
    if (key === 'quotes') return Array.isArray(value) && value.every(q => text(q?.speaker) && text(q?.text));
    if (['plot', 'continuityChanges', 'facts', 'functions', 'conditions', 'affiliations', 'traits'].includes(key)) {
        return Array.isArray(value) && (key !== 'plot' || value.length > 0) && value.every(text);
    }
    return text(value);
}

function validChange(change) {
    if (!change || typeof change.id !== 'string' || !change.id || Object.hasOwn(Object.prototype, change.id)
        || !Object.hasOwn(auditCategories, change.kind)) return false;
    if (change.action !== 'edit') return ['hide', 'show'].includes(change.action) && !change.values;
    const allowed = auditCategories[change.kind][1].split(' ');
    const keys = Object.keys(change.values || {});
    return keys.length > 0 && keys.every(key => allowed.includes(key) && validValue(change.kind, key, change.values[key]));
}

export function validateAuditHistory(history) {
    const fail = () => { throw new Error('백업의 AI 변경 이력이나 버전 연결이 올바르지 않습니다.'); };
    if (!Number.isSafeInteger(history?.sequence) || history.sequence < 0 || !Array.isArray(history.groups)) fail();
    const ids = new Set();
    const sequences = new Set();
    for (const group of history.groups) {
        if (!group?.id || ids.has(group.id) || !Array.isArray(group.versions) || !group.versions.length) fail();
        ids.add(group.id);
        const parents = new Set([0]);
        for (const version of group.versions) {
            if (!Number.isSafeInteger(version?.seq) || version.seq < 1 || version.seq > history.sequence
                || sequences.has(version.seq) || !parents.has(version.parent) || !Array.isArray(version.changes)
                || !version.changes.length || !version.changes.every(validChange)) fail();
            parents.add(version.seq);
            sequences.add(version.seq);
        }
        if (!parents.has(group.head)) fail();
    }
}

export function auditPath(group) {
    const path = new Set();
    const versions = new Map(group.versions.map(version => [version.seq, version]));
    let head = group.head;
    while (head) {
        const version = versions.get(head);
        if (!version || path.has(head)) throw new Error('변경 이력의 연결을 확인해주세요.');
        path.add(head);
        head = version.parent;
    }
    return path;
}

export function appendAuditVersion(history, session, changes, frontier) {
    if (!changes.length || !changes.every(validChange)) throw new Error('변경할 항목의 형식을 확인해주세요.');
    const groups = history?.groups || [];
    const current = groups.find(group => group.id === session.id);
    const seq = (history?.sequence || 0) + 1;
    const versions = current?.versions || [];
    const version = { seq, parent: current?.head || 0, number: versions.length + 1,
        at: new Date().toISOString(), frontier, changes: structuredClone(changes) };
    const group = { id: session.id, title: current?.title || session.turns[0].text.slice(0, 80),
        head: seq, versions: [...versions, version] };
    return { sequence: seq, groups: [group, ...groups.filter(item => item !== current)] };
}

export function checkoutAuditVersion(history, id, head) {
    const group = history.groups.find(item => item.id === id);
    if (!group || (head !== 0 && !group.versions.some(v => v.seq === head))) throw new Error('버전을 찾지 못했습니다.');
    return { ...history, groups: history.groups.map(item => item === group ? { ...item, head } : item) };
}

export function auditProjection(history) {
    if (projections.has(history)) return projections.get(history);
    const records = new Map();
    const atlas = new Map();
    const active = new Set();
    for (const group of history.groups) {
        const path = auditPath(group);
        for (const version of group.versions) {
            if (path.has(version.seq)) active.add(version.seq);
            for (const change of version.changes) {
                if (!validChange(change)) continue;
                const record = change.kind === 'records';
                const collection = record ? records : atlas;
                const key = record ? change.id : change.kind;
                const entries = collection.get(key) || [];
                entries.push({ ...change, seq: version.seq, number: version.number, at: version.at,
                    groupId: group.id, title: group.title, position: version.frontier, active: path.has(version.seq) });
                collection.set(key, entries);
            }
        }
    }
    for (const entries of records.values()) entries.sort((a, b) => a.seq - b.seq);
    const result = { records, atlas, active };
    projections.set(history, result);
    return result;
}

export function projectAuditRecord(record, history) {
    const entries = auditProjection(history).records.get(record.id);
    if (!entries) return record;
    const result = { ...record };
    const after = record.auditAfter || {};
    const fields = {};
    for (const change of entries) {
        if (!change.active) continue;
        if (change.action !== 'edit') {
            if (change.seq > (after.llmHidden || 0)) result.llmHidden = change.action === 'hide';
            continue;
        }
        if (change.seq <= (after.body || 0)) continue;
        for (const [key, value] of Object.entries(change.values)) {
            if (change.seq > (after[key] || 0)) fields[key] = value;
        }
    }
    if (fields.content) result.legacyContent = fields.content;
    else if (Object.keys(fields).length) {
        const key = record.compression ? 'compression' : 'structuredSummary';
        if (record[key]) result[key] = { ...record[key], data: { ...record[key].data, ...structuredClone(fields) } };
    }
    return result;
}

// Editors submit the full visible form. Never copy untouched overlay values back into the base.
export function preserveAuditBase(record, visible, next, sequence, userEdit) {
    const after = { ...record.auditAfter };
    if (!userEdit || Boolean(visible.legacyContent) !== Boolean(next.legacyContent)) {
        next.auditAfter = { ...after, body: sequence };
        return;
    }
    if (visible.legacyContent) {
        if (visible.legacyContent === next.legacyContent) next.legacyContent = record.legacyContent;
        else next.auditAfter = { ...after, content: sequence };
        return;
    }
    const key = record.compression ? 'compression' : 'structuredSummary';
    const data = next[key]?.data;
    if (!data || !visible[key] || next[key] === record[key]) return;
    for (const path of ['title', 'plot', 'quotes', 'continuityChanges']) {
        if (JSON.stringify(visible[key].data[path]) !== JSON.stringify(data[path])) after[path] = sequence;
        else if (Object.hasOwn(record[key].data, path)) data[path] = record[key].data[path];
        else delete data[path];
    }
    if (Object.keys(after).length) next.auditAfter = after;
}
