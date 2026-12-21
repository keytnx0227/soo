import { getStringHash } from '../../../../../scripts/utils.js';
import { getTokenCount } from '../../../../../scripts/tokenizers.js';
import { createId } from '../core/utils.js';
import { getSummaryRecord, getSummaryRecordsByIds, publishSummaryRecordsChanged } from '../summary/summary-store.js';
import { getAtlasProjection, invalidateAtlasProjection } from '../memory/atlas-projection-service.js';
import { getAtlasCorrections, getAtlasEntityCorrection } from '../memory/atlas-metadata.js';
import { appendAuditVersion, checkoutAuditVersion, auditProjection, auditCategories } from './audit-history.js';
import { saveAuditConversation } from './summary-audit.js';
import { checkGenerationOwner } from './generation-conversation.js';

export const auditLabels = {
    title: '제목', plot: '플롯', continuityChanges: '연속성 변화', quotes: '주요 대사', content: '내용',
    role: '역할', age: '나이', occupation: '직업', appearance: '외형', affiliations: '소속', traits: '성격', voice: '말투',
    location: '장소', physicalCondition: '신체 상태', facts: '정보', functions: '기능', owner: '소유자', holder: '소지자',
    condition: '상태', status: '서사 상태', summary: '사건 요약', date: '날짜', shift: '전환점', terms: '내용',
    conditions: '조건', deadline: '기한', statusReason: '상태 근거', impression: '종합 인식',
};
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const isObject = value => value && typeof value === 'object' && !Array.isArray(value);

function snapshot(kind, id, atlas, cache) {
    if (!Object.hasOwn(auditCategories, kind) || typeof id !== 'string' || !id || Object.hasOwn(Object.prototype, id)) return null;
    const record = kind === 'records';
    const entity = record ? (cache?.records ? cache.records.get(id) : getSummaryRecord(id)) : atlas[kind]?.find(item => String(item.id) === id);
    if (!entity) return null;
    const data = record ? entity.contentEdited ? { content: entity.content }
        : entity.compression?.data || entity.structuredSummary?.data || { content: entity.content } : entity;
    const fields = {};
    for (const path of auditCategories[kind][1].split(' ')) {
        let value = path.split('.').reduce((item, key) => item?.[key], data);
        if (Array.isArray(value)) {
            if (!value.length) continue;
            if (path === 'quotes') value = value.map(q => q.speaker + ': ' + q.text);
            if (kind === 'perceptions') value = value.map(f => f.text);
            if (!value.every(line => typeof line === 'string' && line.trim() && !/[\r\n]/.test(line))) continue;
        } else if (typeof value !== 'string' || !value.trim()) continue;
        fields[path] = value;
    }
    const hidden = Boolean(entity.llmHidden);
    const source = record ? [entity.content, data, entity.startId, entity.endId, hidden, entity.compressedBy]
        : [entity, cache ? cache.corrections[kind]?.[id] ?? null : getAtlasEntityCorrection(kind, id)];
    return { entity, data, fields, hidden, stamp: String(getStringHash(JSON.stringify(source))) };
}

export function createAuditEditing(session, blocks = [], history) {
    const atlas = getAtlasProjection();
    const ids = blocks.filter(block => block.kind === 'records').flatMap(block => block.entryIds || []);
    const records = new Map(getSummaryRecordsByIds(ids).filter(Boolean).map(record => [String(record.id), record]));
    const cache = { records, corrections: getAtlasCorrections() };
    const refs = [...(session.atlasReferences || [])];
    const targets = new Map();
    const hidden = [];
    for (const turn of session.turns) {
        for (const item of turn.proposals || []) {
            if (!item.applied || item.action !== 'hide' || targets.has(item.ref)
                || (item.versionSeq && (!history || !auditProjection(history).active.has(item.versionSeq)))) continue;
            const current = snapshot(item.kind, item.id, atlas);
            if (!current?.hidden) continue;
            const { ref, kind, id, label, tokens } = item;
            targets.set(ref, { ref, kind, id, label, tokens, current });
            hidden.push({ ref, label });
        }
    }
    function entry(block, index, text, recordRef) {
        const kind = block.kind;
        const id = String(block.entryIds?.[index] ?? '');
        if (kind === 'records' && !recordRef) return { text };
        const current = snapshot(kind, id, atlas, cache);
        if (!current || current.hidden) return { text };
        let ref = recordRef;
        if (!ref) {
            let saved = refs.find(item => item.id === id && item.kind === kind);
            if (!saved) {
                saved = { kind, id, ref: 'A' + (refs.length + 1) };
                refs.push(saved);
            }
            ref = saved.ref;
        }
        const label = auditCategories[kind][0] + ' · ' + (block.entryLabels?.[index] || ref);
        // Only allow fields whose existing contents were actually rendered.
        const editable = {};
        for (const [key, value] of Object.entries(current.fields)) {
            const lines = Array.isArray(value) ? value : [value];
            const visible = key === 'quotes'
                ? current.data.quotes.every(q => text.includes(q.speaker) && text.includes(q.text))
                : lines.every(line => text.includes(line));
            if (visible) editable[key] = Array.isArray(value) ? 'list' : 'text';
        }
        targets.set(ref, { kind, id, label, ref, text, current, editable });
        return { reference: ref, text, editable };
    }
    function instructions() {
        return [
            'Only when the latest user asks for concrete changes or drafts, append one <proposals>JSON array</proposals> after your answer. For advice alone, use prose only.',
            'Example: <proposals>[{"ref":"A1","action":"edit","fields":{"facts":["A keepsake from B."]}},{"ref":"R2","action":"hide"}]</proposals>',
            'One proposal per supplied reference. Use edit or hide on current entries. For edit, replace only changed keys listed in editable, preserving the original language. text = nonempty string, list = full array of strings (quotes: "Speaker: line"). Keep at least one plot beat. No metadata, IDs, deletions or new keys. Explain briefly; the user must approve.',
            'Only these previously hidden targets accept action "show": ' + JSON.stringify(hidden),
        ].join('\n');
    }
    return { entry, refs, hidden, instructions, active: history && auditProjection(history).active, parse: answer => parseAnswer(answer, targets) };
}

function parseAnswer(answer, targets) {
    const start = answer.search(/<proposals>/i);
    if (start < 0) return { text: answer };
    const text = answer.slice(0, start).trim();
    const match = answer.slice(start).match(/^<proposals>\s*([\s\S]*?)\s*<\/proposals>/i);
    let list;
    try { list = JSON.parse(match?.[1].replace(/^\x60{3}(?:json)?\s*|\s*\x60{3}$/gi, '')); } catch { /* show a retry hint */ }
    if (!Array.isArray(list)) return { text, warning: '수정안 형식을 읽지 못했어요. 다시 요청해주세요.' };
    const proposals = [];
    for (const item of list) {
        const target = targets.get(item?.ref);
        if (!target || Object.keys(item).some(key => !['ref', 'action', 'fields'].includes(key))
            || list.filter(other => other?.ref === item.ref).length !== 1) continue;
        const { kind, id, ref, label, current, editable } = target;
        const { action, fields } = item;
        if (!(current.hidden ? action === 'show' : ['hide', 'edit'].includes(action))) continue;
        if (action !== 'edit' && fields !== undefined) continue;
        const proposal = { kind, id, ref, label, action, stamp: current.stamp };
        if (action === 'edit') {
            if (!isObject(fields) || Object.keys(fields).some(key => !Object.hasOwn(editable, key))) continue;
            proposal.fields = fields;
            proposal.before = Object.fromEntries(Object.keys(fields).map(key => [key, current.fields[key]]));
            try { validateFields(proposal, current); } catch { continue; }
        } else {
            proposal.tokens = target.tokens ?? getTokenCount(target.text);
        }
        proposals.push(proposal);
    }
    return { text: text || '수정안을 확인해주세요.', proposals,
        warning: proposals.length < list.length ? (list.length - proposals.length) + '건은 대상이나 형식이 맞지 않아 제외했어요.' : '' };
}

function validateFields({ fields, before }, current) {
    if (!isObject(fields) || !Object.keys(fields).length || same(fields, before)) throw new Error('변경된 내용이 없어요.');
    for (const [key, value] of Object.entries(fields)) {
        if (!Object.hasOwn(current.fields, key) || !same(before[key], current.fields[key])) throw new Error('수정할 수 없는 항목입니다.');
        if (Array.isArray(before[key])) {
            if (!Array.isArray(value) || value.some(line => typeof line !== 'string' || !line.trim() || /[\r\n]/.test(line))
                || (key === 'plot' && !value.length)) throw new Error('목록과 필수 플롯을 확인해주세요.');
            if (key === 'quotes' && value.some(line => !/^[^:]+:\s*\S/.test(line))) throw new Error('대사는 화자: 대사 형식으로 입력해주세요.');
        } else if (typeof value !== 'string' || !value.trim()) throw new Error('내용을 비울 수 없어요.');
    }
}

export function auditSavings(item) {
    if (item.action !== 'edit') return item.action === 'hide' ? item.tokens : -item.tokens;
    const count = fields => getTokenCount(Object.values(fields).flat().join('\n'));
    return count(item.before) - count(item.fields);
}

export function checkAuditProposal(item, cache) {
    const atlas = item.kind === 'records' ? null : cache?.atlas ?? getAtlasProjection();
    const current = snapshot(item.kind, item.id, atlas, cache);
    if (item.applied || !current || item.stamp !== current.stamp || current.hidden !== (item.action === 'show')) {
        throw new Error('원본이 변경되었거나 사라졌어요. 다시 점검해주세요.');
    }
    if (item.action === 'edit') validateFields(item, current);
    else if (!['hide', 'show'].includes(item.action)) throw new Error('알 수 없는 작업입니다.');
    return { ...current, frontier: atlas?.frontierId };
}

export function auditFieldValues(kind, fields, entity, before = {}) {
    const values = {};
    for (const [key, value] of Object.entries(fields)) {
        if (same(value, before[key])) continue;
        if (key === 'quotes') {
            values.quotes = value.map(line => {
                const split = line.indexOf(':');
                return { speaker: line.slice(0, split).trim(), text: line.slice(split + 1).trim() };
            });
        } else if (kind === 'perceptions' && key === 'facts') {
            values.facts = value.map(text => ({ text, id: entity.facts.find(f => f.text === text)?.id || createId('perception-fact') }));
        } else values[key] = value;
    }
    return values;
}

function versionChange(item, cache) {
    const { entity } = checkAuditProposal(item, cache);
    if (item.action !== 'edit') return { ...item };
    return { ...item, values: auditFieldValues(item.kind, item.fields, entity, item.before) };
}

// Write the new head and the chat's approval badges in a single metadata save.
async function persistHistory(owner, history, save) {
    checkGenerationOwner(owner);
    const previous = owner.store.auditHistory;
    owner.store.auditHistory = history;
    try {
        await save();
    } catch (error) {
        if (owner.store.auditHistory === history) {
            if (previous) owner.store.auditHistory = previous;
            else delete owner.store.auditHistory;
        }
        throw error;
    } finally {
        invalidateAtlasProjection();
    }
    checkGenerationOwner(owner);
    publishSummaryRecordsChanged();
    window.dispatchEvent(new CustomEvent('stsm:atlas-changed'));
}

export function proposedHistory(owner, session, items) {
    checkGenerationOwner(owner);
    if (!items.length) throw new Error('적용할 변경을 선택해주세요.');
    const atlas = getAtlasProjection();
    const cache = { atlas, corrections: getAtlasCorrections() };
    const changes = items.map(item => versionChange(item, cache));
    return appendAuditVersion(owner.store.auditHistory, session, changes, atlas.frontierId);
}

export async function applyAuditProposals(owner, session, items) {
    const history = proposedHistory(owner, session, items);
    for (const item of items) {
        item.applied = true;
        item.versionSeq = history.sequence;
    }
    try {
        await persistHistory(owner, history, () => saveAuditConversation(owner, session));
    } catch (error) {
        for (const item of items) {
            delete item.applied;
            delete item.versionSeq;
        }
        throw error;
    }
}

export async function switchAuditVersion(owner, id, head) {
    checkGenerationOwner(owner);
    const history = checkoutAuditVersion(owner.store.auditHistory, id, head);
    await persistHistory(owner, history, () => SillyTavern.getContext().saveMetadata());
}
