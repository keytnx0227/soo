import { getTokenCount } from '../../../../../scripts/tokenizers.js';
import { getDefaultSummaryContextBlocks, getSettings } from '../core/settings.js';
import { getAtlasProjection, getLlmVisibleAtlasProjection } from '../memory/atlas-projection-service.js';
import { getSummaryRecord, getSummaryRecords } from '../summary/summary-store.js';
import { buildRenderedBlocks } from '../summary/context-block-composer.js';
import { buildSummaryContextDetails } from '../summary/summary-context.js';
import { renderStructuredSummary } from '../summary/summary-format.js';
import { renderCompressionSummary } from '../summary/compression-format.js';
import { auditCategories } from './audit-history.js';
import { auditFieldValues, proposedHistory } from './audit-proposals.js';
import { checkGenerationOwner } from './generation-conversation.js';

function renderEntry(kind, original, fields, settings) {
    const block = settings.contextBlocks.find(block => block.kind === kind);
    if (!block?.enabled) return '';
    const entity = structuredClone(original);
    const values = auditFieldValues(kind, fields, entity);
    if (kind === 'records') {
        const compressed = entity.compression?.data;
        const data = compressed || entity.structuredSummary?.data;
        const render = compressed ? renderCompressionSummary : renderStructuredSummary;
        entity.content = values.content ?? (data && !entity.contentEdited ? render({ ...data, ...values }, {
            startId: entity.startId, endId: entity.endId,
            template: compressed ? settings.compressionContentTemplate : settings.summaryContentTemplate,
            outputSections: compressed ? settings.compressionOutputSections : settings.summaryOutputSections,
        }) : entity.content);
    } else {
        for (const [key, value] of Object.entries(values)) {
            if (!auditCategories[kind][1].split(' ').includes(key)) throw new Error('지원하지 않는 항목입니다.');
            if (key.startsWith('lastKnownState.')) (entity.lastKnownState ||= {})[key.split('.')[1]] = value;
            else entity[key] = value;
        }
    }
    const [result] = buildRenderedBlocks([block], kind === 'records' ? [entity] : [], { [kind]: [entity] },
        { worldRetrieval: kind === 'world' ? [{ eligible: true, entry: entity }] : [] });
    return result.units[0]?.content || '';
}

// Hold all unrelated fields constant, including when revisiting an old draft.
export function auditEntryCounts(item, owner) {
    checkGenerationOwner(owner);
    const entity = item.kind === 'records' ? getSummaryRecord(item.id)
        : getAtlasProjection()[item.kind]?.find(entry => String(entry.id) === item.id);
    if (!entity) throw new Error('대상이 없어 토큰을 비교할 수 없어요.');
    const counts = new Map([['', 0]]);
    function count(fields, settings) {
        const text = renderEntry(item.kind, entity, fields, settings);
        if (!counts.has(text)) counts.set(text, getTokenCount(text));
        return counts.get(text);
    }
    const full = { contextBlocks: getDefaultSummaryContextBlocks() };
    const current = getSettings().summarization;
    return [
        ['항목 전체', count(item.before, full), count(item.fields, full)],
        ['현재 설정', count(item.before, current), count(item.fields, current)],
    ];
}

export function auditSelectionCounts(items, owner, session) {
    const history = proposedHistory(owner, session, items);
    const records = getSummaryRecords({ previewHistory: history });
    const before = buildSummaryContextDetails({ auditPreview: { records: getSummaryRecords(), atlas: getLlmVisibleAtlasProjection() } });
    const atlas = getLlmVisibleAtlasProjection({ auditPreview: { history, records } });
    const after = buildSummaryContextDetails({ auditPreview: { records, atlas } });
    if (!before.enabled || !after.enabled) throw new Error('요약 확장이 꺼져 있어요.');
    return [
        ['합본 전체', before.originalTokenCount, after.originalTokenCount],
        ['실제 출력', before.outputTokenCount, after.outputTokenCount],
    ];
}

export function renderAuditCounts(host, calculate) {
    host.replaceChildren();
    try {
        for (const [label, before, after] of calculate()) {
            const row = document.createElement('div');
            row.innerHTML = '<span></span><b></b><small></small>';
            row.firstChild.textContent = label;
            row.querySelector('b').textContent = before.toLocaleString() + ' → ' + after.toLocaleString();
            const diff = after - before;
            row.lastChild.textContent = (diff < 0 ? '−' : diff > 0 ? '+' : '') + Math.abs(diff).toLocaleString() + ' tok';
            row.lastChild.dataset.delta = diff < 0 ? 'less' : diff > 0 ? 'more' : 'same';
            host.append(row);
        }
    } catch (error) {
        host.textContent = error.message || '토큰을 계산하지 못했어요.';
    }
}
