import { createId } from '../core/utils.js';
import { getSettings, saveSettings } from '../core/settings.js';
import { getStringHash } from '../../../../../scripts/utils.js';
import { normalizeSourceFingerprint } from './source-tracking.js';
import { renderStructuredSummary } from './summary-format.js';
import { renderCompressionSummary } from './compression-format.js';
import { createRecordDeletionPlan } from './range-deletion.js';
import { compareRecordPosition, hasMessageRange, positionAfter, recordPosition } from './record-placement.js';
import { getCoveredRanges } from './range-utils.js';
import { captureAtlasAnchors } from '../memory/atlas-anchor-transaction.js';
import { projectAuditRecord, preserveAuditBase } from '../records/audit-history.js';

const METADATA_KEY = 'sumi_chat_summarizer';
const COMPRESSION_CONTENT_MIGRATION_VERSION = 1;
const RECORD_STORAGE_VERSION = 1;
export const COMPRESSION_MODES = Object.freeze({
    INTEGRATED: 'integrated',
    SEGMENTED: 'segmented',
});
let renderCacheOwner = null;
let recordRenderCache = new Map();
const normalizedStores = new WeakSet();
window.addEventListener('stsm:records-changed', clearRecordRenderCache);

export function getSummaryRecords({ previewHistory } = {}) {
    const store = getStore();
    const mode = resolveCompressionMode();
    const records = getModeRecords(store.records, mode);
    const renderSettings = getRecordRenderSettings();
    if (previewHistory) {
        renderSettings.auditHistory = previewHistory;
        renderSettings.preview = true;
    }
    return records.map(record => hydrateRecord(record, renderSettings, mode));
}

export function getSummaryRecordIndex() {
    const store = getStore();
    const mode = resolveCompressionMode();
    return getModeRecords(store.records, mode).map(record => toRecordIndexEntry(record, mode, store.auditHistory));
}

export function getSummaryRecordSourceIndex() {
    const store = getStore();
    const mode = resolveCompressionMode();
    return getModeRecords(store.records, mode).map(record => ({
        ...toRecordIndexEntry(record, mode, store.auditHistory),
        sourceFingerprint: record.sourceFingerprint ? structuredClone(record.sourceFingerprint) : null,
    }));
}

export function getActiveSummaryRecords() {
    return filterLlmVisibleSummaryRecords(getSummaryRecords()).filter(record => !record.compressedBy);
}

export function filterLlmVisibleSummaryRecords(records) {
    const source = Array.isArray(records) ? records : [];
    const recordsById = new Map(source.map(record => [String(record.id), record]));
    return source.filter(record => {
        const visited = new Set();
        let current = record;
        while (current) {
            const id = String(current.id);
            if (visited.has(id)) return false;
            visited.add(id);
            if (current.llmHidden) return false;
            current = current.compressedBy ? recordsById.get(String(current.compressedBy)) : null;
        }
        return true;
    });
}

export function getSummaryRecord(recordId) {
    const store = getStore();
    const mode = resolveCompressionMode();
    const record = getModeRecords(store.records, mode).find(item => item.id === String(recordId));
    return record ? hydrateRecord(record, getRecordRenderSettings(), mode) : null;
}

export function getSummaryRecordsByIds(recordIds) {
    const ids = Array.isArray(recordIds) ? recordIds.map(String) : [];
    if (!ids.length) return [];
    const store = getStore();
    const mode = resolveCompressionMode();
    const recordsById = new Map(getModeRecords(store.records, mode).map(record => [record.id, record]));
    const renderSettings = getRecordRenderSettings();
    return ids.map(id => {
        const record = recordsById.get(id);
        return record ? hydrateRecord(record, renderSettings, mode) : null;
    });
}

export function getCompressionMode() {
    return normalizeCompressionMode(getSettings().summarization.compressionMode);
}

export function setCompressionMode(mode) {
    const normalized = normalizeCompressionMode(mode);
    const settings = getSettings();
    if (settings.summarization.compressionMode === normalized) return normalized;
    settings.summarization.compressionMode = normalized;
    saveSettings();
    window.dispatchEvent(new CustomEvent('stsm:compression-mode-changed'));
    return normalized;
}

export function getIntegratedCompressionCleanupPlan() {
    const records = getStore().records.filter(record => (
        getCompressionRecordMode(record) === COMPRESSION_MODES.INTEGRATED
    ));
    return {
        count: records.length,
        ranges: records
            .map(record => ({ startId: record.startId, endId: record.endId }))
            .sort((left, right) => left.startId - right.startId || left.endId - right.endId),
    };
}

export async function deleteIntegratedCompressionData() {
    const store = getStore();
    if (getCompressionMode() !== COMPRESSION_MODES.SEGMENTED) {
        throw new Error('세그먼트형(v3)으로 전환한 뒤 통합형 압축 데이터를 삭제할 수 있습니다.');
    }
    const deletedIds = new Set(store.records
        .filter(record => getCompressionRecordMode(record) === COMPRESSION_MODES.INTEGRATED)
        .map(record => record.id));
    if (!deletedIds.size) return { count: 0, ranges: [] };
    const plan = getIntegratedCompressionCleanupPlan();
    const previousRecords = store.records;
    const previousRecentConversation = store.recentRevisionConversation;
    store.records = store.records
        .filter(record => !deletedIds.has(record.id))
        .map(record => deletedIds.has(record.compressedBy) ? { ...record, compressedBy: null } : record);
    if (deletedIds.has(String(store.recentRevisionConversation?.recordId))) {
        store.recentRevisionConversation = null;
    }
    try {
        await SillyTavern.getContext().saveMetadata();
    } catch (error) {
        store.records = previousRecords;
        store.recentRevisionConversation = previousRecentConversation;
        throw error;
    }
    notifyRecordsChanged();
    return plan;
}

export function getCompressionParentId(record, mode = getCompressionMode()) {
    return normalizeCompressionMode(mode) === COMPRESSION_MODES.SEGMENTED
        ? normalizeOptionalId(record?.segmentedCompressedBy)
        : normalizeOptionalId(record?.compressedBy);
}

export function getCompressionRecordMode(record) {
    if (!record?.compression) return null;
    return record.compression.mode === COMPRESSION_MODES.SEGMENTED
        ? COMPRESSION_MODES.SEGMENTED
        : COMPRESSION_MODES.INTEGRATED;
}

function toRecordIndexEntry(record, mode, history) {
    if (history) record = projectAuditRecord(record, history);
    return {
        id: record.id,
        title: record.structuredSummary?.data?.title || null,
        type: record.type,
        compressedBy: getCompressionParentId(record, mode),
        integratedCompressedBy: record.compressedBy,
        segmentedCompressedBy: record.segmentedCompressedBy,
        pinned: record.pinned,
        llmHidden: record.llmHidden,
        batchId: record.batchId,
        startId: record.startId,
        endId: record.endId,
        manual: record.manual,
        position: record.position,
        coverageRanges: record.coverageRanges,
        compression: record.compression ? {
            level: record.compression.level,
        } : null,
        createdAt: record.createdAt,
        updatedAt: record.updatedAt,
    };
}

export async function initializeSummaryRecordStorage() {
    const store = getStore();
    const needsVersionUpdate = Number(store.recordStorageVersion || 0) < RECORD_STORAGE_VERSION;
    const hasLegacyCompressionMode = Object.hasOwn(store, 'compressionMode');
    if (!needsVersionUpdate && !hasLegacyCompressionMode) return false;

    const previousVersion = store.recordStorageVersion;
    const previousCompressionMode = store.compressionMode;
    if (needsVersionUpdate) store.recordStorageVersion = RECORD_STORAGE_VERSION;
    if (hasLegacyCompressionMode) delete store.compressionMode;
    try {
        await SillyTavern.getContext().saveMetadata();
    } catch (error) {
        if (previousVersion === undefined) delete store.recordStorageVersion;
        else store.recordStorageVersion = previousVersion;
        if (hasLegacyCompressionMode) store.compressionMode = previousCompressionMode;
        throw error;
    }
    return true;
}

export function needsCompressionContentMigration() {
    return Number(getStore().compressionContentMigrationVersion || 0) < COMPRESSION_CONTENT_MIGRATION_VERSION;
}

export async function saveCompressionContentMigrationResults(updates) {
    const normalizedUpdates = new Map((Array.isArray(updates) ? updates : []).map(update => [
        String(update.recordId),
        update.data,
    ]));
    const store = getStore();
    const previousRecords = store.records;
    const previousVersion = store.compressionContentMigrationVersion;
    const editedIds = new Set(store.records
        .filter(record => record.type === 'compressed' && record.legacyContent && record.compression?.data)
        .map(record => record.id));
    if ([...normalizedUpdates.keys()].some(id => !editedIds.has(id))) {
        throw new Error('동기화할 편집된 압축 요약 레코드를 찾지 못했습니다.');
    }

    const updatedAt = new Date().toISOString();
    store.records = store.records.map(record => {
        const data = normalizedUpdates.get(record.id);
        if (!data) return record;
        const updated = {
            ...record,
            compression: {
                ...record.compression,
                data: structuredClone(data),
            },
            updatedAt,
        };
        delete updated.legacyContent;
        return updated;
    });
    store.compressionContentMigrationVersion = COMPRESSION_CONTENT_MIGRATION_VERSION;

    try {
        await SillyTavern.getContext().saveMetadata();
    } catch (error) {
        store.records = previousRecords;
        if (previousVersion === undefined) delete store.compressionContentMigrationVersion;
        else store.compressionContentMigrationVersion = previousVersion;
        throw error;
    }
    if (normalizedUpdates.size) notifyRecordsChanged();
    return normalizedUpdates.size;
}

export async function saveAtlasRecordReviewOverrides(entries) {
    const normalizedEntries = Array.isArray(entries) ? entries : [];
    if (!normalizedEntries.length) throw new Error('적용할 레코드별 도감 재검토 결과가 없습니다.');
    const store = getStore();
    const previousRecords = store.records;
    const byRecordId = new Map(normalizedEntries.map(entry => [String(entry.recordId), entry]));
    const found = new Set();
    const reviewedAt = new Date().toISOString();

    store.records = store.records.map(record => {
        const entry = byRecordId.get(record.id);
        if (!entry) return record;
        if (record.type !== 'summary' || !record.structuredSummary) {
            throw new Error(`#${record.startId} ~ #${record.endId} 레코드는 도감 변경안을 교체할 수 없습니다.`);
        }
        const category = String(entry.category);
        if (!['people', 'items', 'commitments', 'events', 'world', 'perceptions'].includes(category)) {
            throw new Error('지원하지 않는 도감 종류입니다.');
        }
        found.add(record.id);
        return {
            ...record,
            atlasReviewOverrides: {
                ...record.atlasReviewOverrides,
                [category]: {
                    memoryUpdates: structuredClone(entry.memoryUpdates),
                    reviewedAt,
                    reviewMode: String(entry.reviewMode || 'record'),
                    reviewBatchId: String(entry.reviewBatchId || createId('atlas-review-batch')),
                },
            },
            updatedAt: reviewedAt,
        };
    });
    if (found.size !== byRecordId.size) {
        store.records = previousRecords;
        throw new Error('재검토 결과를 적용할 일부 요약 레코드를 찾지 못했습니다.');
    }
    try {
        await SillyTavern.getContext().saveMetadata();
    } catch (error) {
        store.records = previousRecords;
        throw error;
    }
    notifyRecordsChanged();
    return normalizedEntries.length;
}

export async function clearAtlasRecordReviewOverride(recordId, category) {
    const store = getStore();
    const anchors = captureAtlasAnchors(store, () => filterLlmVisibleSummaryRecords(getSummaryRecords()));
    const previousRecords = store.records;
    let changed = false;
    store.records = store.records.map(record => {
        if (record.id !== String(recordId) || !record.atlasReviewOverrides?.[category]) return record;
        const atlasReviewOverrides = { ...record.atlasReviewOverrides };
        delete atlasReviewOverrides[category];
        changed = true;
        return { ...record, atlasReviewOverrides, updatedAt: new Date().toISOString() };
    });
    if (!changed) return false;
    try {
        anchors.apply();
        await SillyTavern.getContext().saveMetadata();
    } catch (error) {
        store.records = previousRecords;
        anchors.rollback();
        throw error;
    }
    notifyRecordsChanged();
    return true;
}

export function getRecentRevisionConversation() {
    const conversation = getStore().recentRevisionConversation;
    return conversation ? structuredClone(conversation) : null;
}

export async function setRecentRevisionConversation(conversation) {
    const store = getStore();
    const previousConversation = store.recentRevisionConversation;
    const normalized = normalizeRevisionConversation(conversation);
    if (!normalized) return null;

    store.recentRevisionConversation = normalized;
    try {
        await SillyTavern.getContext().saveMetadata();
    } catch (error) {
        store.recentRevisionConversation = previousConversation;
        throw error;
    }
    return structuredClone(normalized);
}

export async function addSummaryRecord({ batchId, startId, endId, content, sourceFingerprint, structuredSummary, manual, afterRecordId }) {
    const normalizedStructuredSummary = normalizeStructuredSummary(structuredSummary);
    const legacyContent = normalizedStructuredSummary ? null : String(content || '').trim();
    if (!normalizedStructuredSummary && !legacyContent) throw new Error('요약 내용은 비워둘 수 없습니다.');
    const record = {
        id: createId('summary'),
        type: 'summary',
        compressedBy: null,
        segmentedCompressedBy: null,
        pinned: false,
        batchId: normalizeOptionalId(batchId),
        startId: manual && startId == null ? null : Number(startId),
        endId: manual && endId == null ? null : Number(endId),
        ...(manual ? { manual: normalizeManualRecord(manual) } : {}),
        ...(legacyContent ? { legacyContent } : {}),
        sourceFingerprint: normalizeSourceFingerprint(sourceFingerprint),
        structuredSummary: normalizedStructuredSummary,
        searchTags: null,
        createdAt: new Date().toISOString(),
    };
    const store = getStore();
    if (manual && !hasMessageRange(record)) {
        if (startId != null || endId != null) throw new Error('수동 레코드의 메시지 범위가 올바르지 않습니다.');
        record.manual.countsAsSummary = false;
        record.position = positionAfter(getSummaryRecordIndex().filter(item => !item.compressedBy), afterRecordId);
    }
    store.records = [...store.records, record];
    try {
        await SillyTavern.getContext().saveMetadata();
    } catch (error) {
        // A concurrent translation may already have updated an earlier record.
        store.records = store.records.filter(item => item.id !== record.id);
        throw error;
    }
    notifyRecordsChanged();
    return hydrateRecord(record);
}

export async function addCompressedSummaryRecord({
    sourceRecordIds,
    content,
    compressionData,
    languageMode,
    mode = getCompressionMode(),
    notifyChanges = true,
    retainedPlacements = [],
}) {
    const store = getStore();
    const normalizedMode = normalizeCompressionMode(mode);
    const normalizedSourceIds = [...new Set((Array.isArray(sourceRecordIds) ? sourceRecordIds : []).map(String))];
    const modeRecords = getModeRecords(store.records, normalizedMode);
    const sources = normalizedSourceIds.map(id => modeRecords.find(record => record.id === id));
    if (!sources.length || sources.some(record => !record)) {
        throw new Error('압축할 원본 요약 레코드를 찾지 못했습니다.');
    }
    if (sources.some(record => getCompressionParentId(record, normalizedMode))) {
        throw new Error('이미 다른 압축본에 포함된 요약 레코드는 다시 직접 압축할 수 없습니다.');
    }

    const sortedSources = [...sources].sort(compareRecordPosition);
    const rangedSources = sortedSources.filter(hasMessageRange);
    const normalizedCompressionData = compressionData && typeof compressionData === 'object'
        ? structuredClone(compressionData)
        : null;
    const legacyContent = normalizedCompressionData ? null : String(content || '').trim();
    if (!normalizedCompressionData && !legacyContent) throw new Error('압축 요약 내용은 비워둘 수 없습니다.');
    const record = {
        id: createId('compression'),
        type: 'compressed',
        compressedBy: null,
        segmentedCompressedBy: null,
        pinned: false,
        batchId: null,
        startId: rangedSources.length ? Math.min(...rangedSources.map(source => source.startId)) : null,
        endId: rangedSources.length ? Math.max(...rangedSources.map(source => source.endId)) : null,
        position: recordPosition(sortedSources[0]),
        coverageRanges: getCoveredRanges(sortedSources),
        ...(legacyContent ? { legacyContent } : {}),
        sourceFingerprint: null,
        structuredSummary: null,
        searchTags: null,
        compression: {
            version: 1,
            mode: normalizedMode,
            level: Math.max(...sortedSources.map(source => Number(source.compression?.level) || 0)) + 1,
            sourceRecordIds: sortedSources.map(source => source.id),
            languageMode: String(languageMode || 'english'),
            data: normalizedCompressionData || {},
        },
        createdAt: new Date().toISOString(),
    };

    const previousRecords = store.records;
    const retained = new Map(retainedPlacements.map(item => [item.id, item]));
    const placementCandidates = [...modeRecords.filter(source => !normalizedSourceIds.includes(source.id)
        && !retained.has(source.id) && !getCompressionParentId(source, normalizedMode)), record];
    store.records = [
        ...store.records.map(source => {
            if (retained.has(source.id) && !hasMessageRange(source)) {
                const afterId = retained.get(source.id).afterRecordId || record.id;
                const placed = { ...source, position: positionAfter(placementCandidates, afterId) };
                placementCandidates.push(placed);
                return placed;
            }
            if (!normalizedSourceIds.includes(source.id)) return source;
            return normalizedMode === COMPRESSION_MODES.SEGMENTED
                ? { ...source, segmentedCompressedBy: record.id }
                : { ...source, compressedBy: record.id };
        }),
        record,
    ];
    try {
        await SillyTavern.getContext().saveMetadata();
    } catch (error) {
        store.records = previousRecords;
        throw error;
    }
    if (notifyChanges) notifyRecordsChanged();
    return hydrateRecord(record);
}

export function publishSummaryRecordsChanged() {
    notifyRecordsChanged();
}

export async function deleteSummaryRecord(recordId) {
    const store = getStore();
    const mode = resolveCompressionMode();
    const target = getModeRecords(store.records, mode).find(record => record.id === String(recordId));
    if (!target) return false;
    if (getCompressionParentId(target, mode)) {
        throw new Error('압축본에 포함된 원본은 해당 압축본을 먼저 삭제해야 합니다.');
    }
    const plan = await deleteSummaryRecords([target.id]);
    return plan.deletedIds.length > 0;
}

export function getSummaryRecordDeletionPlan(recordIds) {
    return createRecordDeletionPlan(getStore().records, recordIds);
}

export async function deleteSummaryRecords(recordIds) {
    const store = getStore();
    const plan = createRecordDeletionPlan(store.records, recordIds);
    if (!plan.deletedIds.length) return plan;

    const anchors = captureAtlasAnchors(store, () => filterLlmVisibleSummaryRecords(getSummaryRecords()));

    const deletedIds = new Set(plan.deletedIds);
    const previousRecords = store.records;
    const previousRecentConversation = store.recentRevisionConversation;
    store.records = store.records
        .filter(record => !deletedIds.has(record.id))
        .map(record => {
            const compressedBy = deletedIds.has(record.compressedBy) ? null : record.compressedBy;
            const segmentedCompressedBy = deletedIds.has(record.segmentedCompressedBy) ? null : record.segmentedCompressedBy;
            const sourceRecordIds = record.compression?.sourceRecordIds.filter(id => !deletedIds.has(id));
            const compressionChanged = Boolean(record.compression)
                && sourceRecordIds.length !== record.compression.sourceRecordIds.length;
            if (compressedBy === record.compressedBy
                && segmentedCompressedBy === record.segmentedCompressedBy
                && !compressionChanged) return record;
            return {
                ...record,
                compressedBy,
                segmentedCompressedBy,
                compression: compressionChanged ? { ...record.compression, sourceRecordIds } : record.compression,
            };
        });
    if (deletedIds.has(String(store.recentRevisionConversation?.recordId))) {
        store.recentRevisionConversation = null;
    }

    try {
        anchors.apply();
        await SillyTavern.getContext().saveMetadata();
    } catch (error) {
        store.records = previousRecords;
        store.recentRevisionConversation = previousRecentConversation;
        anchors.rollback();
        throw error;
    }
    notifyRecordsChanged();
    return plan;
}

export async function updateSummaryRecordContent(recordId, content, {
    sourceFingerprint,
    structuredSummary,
    compressionData,
    contentEdited,
    userEdit = false,
    manual,
    placement,
} = {}) {
    const normalizedId = String(recordId);
    const normalizedContent = String(content || '').trim();
    if (!normalizedContent) throw new Error('요약 내용은 비워둘 수 없습니다.');

    const store = getStore();
    const previousRecords = store.records;
    const previousConversation = store.recentRevisionConversation;
    let updatedRecord = null;

    store.records = store.records.map(record => {
        if (record.id !== normalizedId) return record;

        const previousRuntimeRecord = hydrateRecord(record);
        const nextRecord = {
            ...record,
            ...(placement ? prepareManualPlacement(record, placement, store.records) : {}),
            ...(manual && record.manual ? { manual: normalizeManualRecord(manual) } : {}),
            sourceFingerprint: sourceFingerprint === undefined
                ? record.sourceFingerprint
                : normalizeSourceFingerprint(sourceFingerprint),
            structuredSummary: structuredSummary === undefined
                ? record.structuredSummary
                : normalizeStructuredSummary(structuredSummary),
            compression: compressionData === undefined || !record.compression
                ? record.compression
                : {
                    ...record.compression,
                    data: compressionData && typeof compressionData === 'object' ? structuredClone(compressionData) : {},
                },
            updatedAt: new Date().toISOString(),
        };
        if (nextRecord.manual && !hasMessageRange(nextRecord)) nextRecord.manual = { ...nextRecord.manual, countsAsSummary: false };
        const keepLegacyContent = contentEdited === undefined
            ? Boolean(record.legacyContent)
            : Boolean(contentEdited);
        if (keepLegacyContent) nextRecord.legacyContent = normalizedContent;
        else delete nextRecord.legacyContent;

        if (store.auditHistory) preserveAuditBase(record, previousRuntimeRecord, nextRecord, store.auditHistory.sequence, userEdit);
        if (userEdit && (JSON.stringify(record.auditAfter) !== JSON.stringify(nextRecord.auditAfter)
            || JSON.stringify(record.structuredSummary?.data) !== JSON.stringify(nextRecord.structuredSummary?.data)
            || JSON.stringify(record.compression?.data) !== JSON.stringify(nextRecord.compression?.data)
            || ((record.legacyContent || '') !== (nextRecord.legacyContent || '') && previousRuntimeRecord.content !== normalizedContent))) {
            nextRecord.userEditedAt = nextRecord.updatedAt;
        }

        recordRenderCache.delete(normalizedId);
        const nextRuntimeRecord = hydrateRecord(nextRecord);
        nextRecord.translation = nextRuntimeRecord.contentHash === previousRuntimeRecord.contentHash
            ? record.translation
            : null;
        updatedRecord = hydrateRecord(nextRecord);
        return nextRecord;
    });

    if (!updatedRecord) return null;
    if (placement && store.recentRevisionConversation?.recordId === normalizedId) {
        store.recentRevisionConversation = null;
    }

    try {
        await SillyTavern.getContext().saveMetadata();
    } catch (error) {
        store.records = previousRecords;
        store.recentRevisionConversation = previousConversation;
        recordRenderCache.delete(normalizedId);
        throw error;
    }
    notifyRecordsChanged();
    return updatedRecord;
}

function prepareManualPlacement(record, placement, records) {
    if (!record.manual || record.type !== 'summary') throw new Error('직접 추가한 요약 기억만 범위와 위치를 변경할 수 있습니다.');
    if (record.compressedBy || record.segmentedCompressedBy) throw new Error('압축본에 연결된 기억은 범위와 위치를 변경할 수 없습니다.');
    const { startId, endId, afterRecordId } = placement;
    if (startId !== null || endId !== null) {
        const start = Number(startId);
        const end = Number(endId);
        if (startId == null || endId == null || String(startId).trim() === '' || String(endId).trim() === ''
            || !Number.isInteger(start) || !Number.isInteger(end) || start < 0 || start > end
            || end >= SillyTavern.getContext().chat.length) throw new Error('현재 메시지 내의 올바른 시작·종료 ID를 입력해주세요.');
        return { startId: start, endId: end, position: start === record.startId && end === record.endId ? record.position : undefined };
    }
    const candidates = getModeRecords(records, getCompressionMode()).filter(item => item.id !== record.id && !getCompressionParentId(item, getCompressionMode()));
    return { startId: null, endId: null,
        position: afterRecordId === '__current__' ? recordPosition(record) : positionAfter(candidates, afterRecordId),
    };
}

export async function saveSummaryContentMigrationResults(updates) {
    const normalizedUpdates = new Map((Array.isArray(updates) ? updates : []).map(update => [
        String(update.recordId),
        update.data,
    ]));
    if (!normalizedUpdates.size) return 0;

    const store = getStore();
    const previousRecords = store.records;
    const existingIds = new Set(store.records
        .filter(record => record.type === 'summary' && record.legacyContent && record.structuredSummary?.data)
        .map(record => record.id));
    if ([...normalizedUpdates.keys()].some(id => !existingIds.has(id))) {
        throw new Error('동기화할 편집된 요약 레코드를 찾지 못했습니다.');
    }

    const updatedAt = new Date().toISOString();
    store.records = store.records.map(record => {
        const data = normalizedUpdates.get(record.id);
        if (!data) return record;
        const updated = {
            ...record,
            structuredSummary: normalizeStructuredSummary({
                ...record.structuredSummary,
                data,
            }),
            updatedAt,
        };
        delete updated.legacyContent;
        return updated;
    });

    try {
        await SillyTavern.getContext().saveMetadata();
    } catch (error) {
        store.records = previousRecords;
        throw error;
    }
    notifyRecordsChanged();
    return normalizedUpdates.size;
}

export async function updateSummaryRecordTags(recordId, tags) {
    const normalizedId = String(recordId);
    const normalizedTags = normalizeRecordTags(tags);
    const store = getStore();
    const previousRecords = store.records;
    let updatedRecord = null;

    store.records = store.records.map(record => {
        if (record.id !== normalizedId) return record;
        updatedRecord = {
            ...record,
            searchTags: normalizedTags,
            updatedAt: new Date().toISOString(),
        };
        return updatedRecord;
    });

    if (!updatedRecord) return null;

    try {
        await SillyTavern.getContext().saveMetadata();
    } catch (error) {
        store.records = previousRecords;
        throw error;
    }
    notifyRecordsChanged();
    return hydrateRecord(updatedRecord);
}

export async function updateSummaryRecordPinned(recordId, pinned) {
    const normalizedId = String(recordId);
    const store = getStore();
    const mode = resolveCompressionMode();
    const previousRecords = store.records;
    let updatedRecord = null;

    store.records = store.records.map(record => {
        if (record.id !== normalizedId) return record;
        if (!getCompressionParentId(record, mode)) {
            throw new Error('장기기억 레코드만 고정할 수 있습니다.');
        }
        updatedRecord = {
            ...record,
            pinned: Boolean(pinned),
            updatedAt: new Date().toISOString(),
        };
        return updatedRecord;
    });

    if (!updatedRecord) return null;

    try {
        await SillyTavern.getContext().saveMetadata();
    } catch (error) {
        store.records = previousRecords;
        throw error;
    }
    notifyRecordsChanged();
    return hydrateRecord(updatedRecord);
}

export async function updateSummaryRecordLlmHidden(recordId, llmHidden) {
    const normalizedId = String(recordId);
    const store = getStore();
    const previousRecords = store.records;
    let updatedRecord = null;

    store.records = store.records.map(record => {
        if (record.id !== normalizedId) return record;
        updatedRecord = {
            ...record,
            llmHidden: Boolean(llmHidden),
            ...(store.auditHistory && { auditAfter: { ...record.auditAfter, llmHidden: store.auditHistory.sequence } }),
            updatedAt: new Date().toISOString(),
        };
        return updatedRecord;
    });

    if (!updatedRecord) return null;

    try {
        await SillyTavern.getContext().saveMetadata();
    } catch (error) {
        store.records = previousRecords;
        throw error;
    }
    notifyRecordsChanged();
    return hydrateRecord(updatedRecord);
}

export async function updateSummaryRecordRanges(updates, placementShift = null) {
    const normalizedUpdates = new Map((Array.isArray(updates) ? updates : []).map(update => [
        String(update.id),
        {
            startId: Number(update.startId),
            endId: Number(update.endId),
        },
    ]));
    if (!normalizedUpdates.size) return [];
    for (const range of normalizedUpdates.values()) {
        if (!Number.isInteger(range.startId) || !Number.isInteger(range.endId)
            || range.startId < 0 || range.startId > range.endId) {
            throw new Error('저장할 요약 범위가 올바르지 않습니다.');
        }
    }

    const store = getStore();
    const previousRecords = store.records;
    const previousRecentConversation = store.recentRevisionConversation;
    const existingIds = new Set(store.records.map(record => record.id));
    if ([...normalizedUpdates.keys()].some(id => !existingIds.has(id))) {
        throw new Error('범위를 변경할 요약 기록을 찾지 못했습니다.');
    }

    const updatedRecords = [];
    store.records = store.records.map(record => {
        const range = normalizedUpdates.get(record.id);
        const position = shiftPlacement(record.position, placementShift);
        if (!range) return position === record.position ? record : { ...record, position };
        if (!hasMessageRange(record)) throw new Error('범위 없는 보충 기억에 메시지 범위를 교정할 수 없습니다.');
        const updatedRecord = { ...record, ...range,
            ...(Number.isFinite(record.position) ? { position: placementShift ? position : record.position + range.startId - record.startId } : {}),
        };
        updatedRecords.push(updatedRecord);
        return updatedRecord;
    });
    const byId = new Map(store.records.map(record => [record.id, record]));
    // Child coverage is authoritative, including supplemental ranges that do not count as summarized.
    for (const record of [...store.records].filter(record => Array.isArray(record.coverageRanges))
        .sort((left, right) => (left.compression?.level || 0) - (right.compression?.level || 0))) {
        const next = { ...record, coverageRanges: getCoveredRanges((record.compression?.sourceRecordIds || []).map(id => byId.get(id)).filter(Boolean)) };
        byId.set(record.id, next);
    }
    store.records = store.records.map(record => byId.get(record.id));

    const recentRange = normalizedUpdates.get(store.recentRevisionConversation?.recordId);
    if (recentRange) {
        store.recentRevisionConversation = {
            ...store.recentRevisionConversation,
            ...recentRange,
        };
    }

    try {
        await SillyTavern.getContext().saveMetadata();
    } catch (error) {
        store.records = previousRecords;
        store.recentRevisionConversation = previousRecentConversation;
        throw error;
    }
    notifyRecordsChanged();
    return updatedRecords.map(record => hydrateRecord(byId.get(record.id)));
}

function shiftPlacement(position, shift) {
    if (!Number.isFinite(position) || !shift || position < shift.threshold) return position;
    return Math.max(shift.threshold - 0.5, position + shift.delta);
}

export async function setSummaryRecordTranslation(recordId, translation) {
    const normalizedId = String(recordId);
    const store = getStore();
    const previousRecords = store.records;
    let updatedRecord = null;

    store.records = store.records.map(record => {
        if (record.id !== normalizedId) return record;
        const runtimeRecord = hydrateRecord(record);
        updatedRecord = {
            ...record,
            translation: normalizeTranslation(translation, runtimeRecord.contentHash, runtimeRecord.contentHash),
        };
        return updatedRecord;
    });

    if (!updatedRecord) return null;

    try {
        await SillyTavern.getContext().saveMetadata();
    } catch (error) {
        // Roll back only this translation, preserving concurrent summary additions.
        const previous = previousRecords.find(record => record.id === normalizedId);
        store.records = store.records.map(record => record === updatedRecord ? previous : record);
        throw error;
    }
    return hydrateRecord(updatedRecord);
}

export async function clearAllSummaryTranslations() {
    const store = getStore();
    const previousRecords = store.records;
    const translatedCount = store.records.filter(record => record.translation).length;
    if (!translatedCount) return 0;

    store.records = store.records.map(record => ({
        ...record,
        translation: null,
    }));

    try {
        await SillyTavern.getContext().saveMetadata();
    } catch (error) {
        store.records = previousRecords;
        throw error;
    }
    return translatedCount;
}

function getStore() {
    const context = SillyTavern.getContext();
    const metadata = context.chatMetadata;
    if (renderCacheOwner !== metadata) {
        renderCacheOwner = metadata;
        recordRenderCache = new Map();
    }

    if (!metadata[METADATA_KEY] || typeof metadata[METADATA_KEY] !== 'object') {
        metadata[METADATA_KEY] = { records: [] };
    }

    const store = metadata[METADATA_KEY];
    if (!normalizedStores.has(store)) {
        store.records = normalizeRecords(store.records);
        store.recentRevisionConversation = normalizeRevisionConversation(store.recentRevisionConversation);
        normalizedStores.add(store);
    }
    return store;
}

function normalizeRecords(records) {
    if (!Array.isArray(records)) return [];

    const normalized = records
        .filter(Boolean)
        .map(record => {
            const structuredSummary = normalizeStructuredSummary(record.structuredSummary);
            const compression = normalizeCompression(record.compression);
            const legacyContent = String(record.legacyContent ?? record.content ?? '').trim();
            const hasStructuredData = Boolean(structuredSummary || compression?.data && Object.keys(compression.data).length);
            const preserveLegacyContent = Boolean(record.contentEdited) || !hasStructuredData;
            return {
                id: String(record.id || createId('summary')),
                type: compression ? 'compressed' : 'summary',
                compressedBy: normalizeOptionalId(record.compressedBy),
                segmentedCompressedBy: normalizeOptionalId(record.segmentedCompressedBy),
                pinned: Boolean(record.pinned),
                llmHidden: Boolean(record.llmHidden),
                ...(record.auditAfter && { auditAfter: { ...record.auditAfter } }),
                batchId: normalizeOptionalId(record.batchId),
                startId: record.startId === null ? null : Math.max(0, Number(record.startId) || 0),
                endId: record.endId === null ? null : Math.max(0, Number(record.endId) || 0),
                ...(record.manual ? { manual: normalizeManualRecord(record.manual) } : {}),
                ...(Number.isFinite(record.position) ? { position: record.position } : {}),
                ...(Array.isArray(record.coverageRanges) ? { coverageRanges: getCoveredRanges(record.coverageRanges) } : {}),
                ...(preserveLegacyContent && legacyContent ? { legacyContent } : {}),
                sourceFingerprint: normalizeSourceFingerprint(record.sourceFingerprint),
                structuredSummary,
                atlasReviewOverrides: normalizeAtlasReviewOverrides(record.atlasReviewOverrides),
                searchTags: Array.isArray(record.searchTags) ? normalizeRecordTags(record.searchTags) : null,
                compression,
                createdAt: String(record.createdAt || new Date().toISOString()),
                updatedAt: record.updatedAt ? String(record.updatedAt) : null,
                userEditedAt: typeof record.userEditedAt === 'string' && Number.isFinite(Date.parse(record.userEditedAt)) ? record.userEditedAt : null,
                translation: normalizeStoredTranslation(record.translation, record.contentHash),
            };
        })
        .filter(record => record.legacyContent || record.structuredSummary || record.compression);
    const byId = new Map(normalized.map(record => [record.id, record]));
    return normalized.map(record => {
        const compression = record.compression ? {
            ...record.compression,
            sourceRecordIds: record.compression.sourceRecordIds.filter(id => byId.has(id) && id !== record.id),
        } : null;
        const integratedParent = record.compressedBy ? byId.get(record.compressedBy) : null;
        const segmentedParent = record.segmentedCompressedBy ? byId.get(record.segmentedCompressedBy) : null;
        const compressedBy = getCompressionRecordMode(integratedParent) === COMPRESSION_MODES.INTEGRATED
            && integratedParent.compression.sourceRecordIds.includes(record.id) ? integratedParent.id : null;
        const segmentedCompressedBy = getCompressionRecordMode(segmentedParent) === COMPRESSION_MODES.SEGMENTED
            && segmentedParent.compression.sourceRecordIds.includes(record.id) ? segmentedParent.id : null;
        return {
            ...record,
            type: compression ? 'compressed' : 'summary',
            compression,
            compressedBy,
            segmentedCompressedBy,
        };
    });
}

function hydrateRecord(record, renderSettings = getRecordRenderSettings(), mode = getCompressionMode()) {
    const history = renderSettings.auditHistory;
    if (history) record = projectAuditRecord(record, history);
    const cacheKey = createRecordRenderCacheKey(record, renderSettings);
    let rendered = recordRenderCache.get(record.id);
    if (rendered?.key !== cacheKey || rendered.history !== history) {
        const content = renderRecordContent(record, renderSettings);
        rendered = {
            key: cacheKey,
            history,
            content,
            contentHash: createContentHash(content),
        };
        if (!renderSettings.preview) recordRenderCache.set(record.id, rendered);
    }
    return {
        ...record,
        compressedBy: getCompressionParentId(record, mode),
        integratedCompressedBy: record.compressedBy,
        content: rendered.content,
        contentHash: rendered.contentHash,
        contentEdited: Boolean(record.legacyContent),
        translation: normalizeTranslation(record.translation, rendered.contentHash, record.translation?.sourceHash),
    };
}

function normalizeManualRecord(value) {
    return {
        countsAsSummary: Boolean(value.countsAsSummary),
        includeInCompression: value.includeInCompression !== false,
    };
}

function getRecordRenderSettings() {
    const settings = getSettings().summarization;
    return {
        auditHistory: getStore().auditHistory,
        summaryTemplate: settings.summaryContentTemplate,
        summaryOutputSections: settings.summaryOutputSections,
        compressionTemplate: settings.compressionContentTemplate,
        compressionOutputSections: settings.compressionOutputSections,
    };
}

export function getRecordOutputSectionChunks(record) {
    if (record.legacyContent || (!record.compactData && !record.compression?.data && !record.structuredSummary?.data)) return null;
    const chunks = [];
    const content = renderRecordContent(record, getRecordRenderSettings(), chunks);
    return content === record.content ? chunks : null;
}

function renderRecordContent(record, settings, sectionChunks) {
    if (record.legacyContent) return record.legacyContent;
    const compressed = record.compactData || record.compression?.data;
    if (compressed) {
        return renderCompressionSummary(compressed, {
            startId: record.startId,
            endId: record.endId,
            template: settings.compressionTemplate,
            outputSections: settings.compressionOutputSections,
            sectionChunks,
        });
    }
    if (record.structuredSummary?.data) {
        return renderStructuredSummary(record.structuredSummary.data, {
            startId: record.startId,
            endId: record.endId,
            template: settings.summaryTemplate,
            outputSections: settings.summaryOutputSections,
            sectionChunks,
        });
    }
    return '';
}

function createRecordRenderCacheKey(record, settings) {
    const template = record.compression ? settings.compressionTemplate : settings.summaryTemplate;
    const outputSections = record.compression
        ? settings.compressionOutputSections
        : settings.summaryOutputSections;
    return [
        record.type,
        record.startId,
        record.endId,
        record.updatedAt || record.createdAt,
        record.legacyContent || '',
        template,
        JSON.stringify(outputSections),
    ].join('\u0000');
}

function normalizeCompression(value) {
    if (!value || typeof value !== 'object' || !Array.isArray(value.sourceRecordIds)) return null;
    const data = value.data && typeof value.data === 'object' ? structuredClone(value.data) : {};
    delete data.relationships;
    return {
        version: Math.max(1, Number(value.version) || 1),
        mode: value.mode === COMPRESSION_MODES.SEGMENTED
            ? COMPRESSION_MODES.SEGMENTED
            : COMPRESSION_MODES.INTEGRATED,
        level: Math.max(1, Number(value.level) || 1),
        sourceRecordIds: [...new Set(value.sourceRecordIds.map(String).filter(Boolean))],
        languageMode: String(value.languageMode || 'english'),
        data,
    };
}

function normalizeCompressionMode(value) {
    if (Object.values(COMPRESSION_MODES).includes(value)) return value;
    return COMPRESSION_MODES.SEGMENTED;
}

function resolveCompressionMode() {
    return getCompressionMode();
}

function getModeRecords(records, mode) {
    const normalizedMode = normalizeCompressionMode(mode);
    return records.filter(record => !record.compression || getCompressionRecordMode(record) === normalizedMode);
}

function normalizeStructuredSummary(value) {
    if (!value || typeof value !== 'object' || !value.data || typeof value.data !== 'object') return null;
    const version = Number(value.version);
    if (!Number.isInteger(version) || version < 1) return null;
    return {
        version,
        languageMode: String(value.languageMode || 'english'),
        sections: value.sections && typeof value.sections === 'object' ? structuredClone(value.sections) : {},
        memorySections: value.memorySections && typeof value.memorySections === 'object' ? structuredClone(value.memorySections) : {},
        data: structuredClone(value.data),
    };
}

function normalizeAtlasReviewOverrides(value) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
    const categories = ['people', 'items', 'commitments', 'events', 'world', 'perceptions'];
    return Object.fromEntries(categories.map(category => {
        const entry = value[category];
        if (!entry || typeof entry !== 'object' || !entry.memoryUpdates || typeof entry.memoryUpdates !== 'object') {
            return [category, null];
        }
        return [category, {
            memoryUpdates: structuredClone(entry.memoryUpdates),
            reviewedAt: String(entry.reviewedAt || new Date().toISOString()),
            reviewMode: entry.reviewMode ? String(entry.reviewMode) : null,
            reviewBatchId: entry.reviewBatchId ? String(entry.reviewBatchId) : null,
        }];
    }).filter(([, entry]) => entry));
}

function normalizeRecordTags(tags) {
    if (!Array.isArray(tags)) return [];
    const merged = new Map();
    for (const tag of tags) {
        if (!tag || typeof tag !== 'object') continue;
        const canonical = String(tag.canonical || '').trim();
        if (!canonical) continue;
        const key = canonical.toLocaleLowerCase();
        const current = merged.get(key) || { canonical, matchTerms: [] };
        const terms = Array.isArray(tag.matchTerms) ? tag.matchTerms : [];
        const knownTerms = new Set(current.matchTerms.map(term => term.toLocaleLowerCase()));
        for (const term of terms) {
            const normalized = String(term || '').trim();
            const termKey = normalized.toLocaleLowerCase();
            if (!normalized || knownTerms.has(termKey)) continue;
            current.matchTerms.push(normalized);
            knownTerms.add(termKey);
        }
        merged.set(key, current);
    }
    return [...merged.values()];
}

function normalizeOptionalId(value) {
    const normalized = String(value ?? '').trim();
    return normalized || null;
}

function normalizeTranslation(translation, contentHash, previousContentHash) {
    if (!translation || typeof translation !== 'object' || !String(translation.content || '').trim()) {
        return null;
    }

    const sourceHash = translation.sourceHash ?? previousContentHash;
    if (sourceHash !== undefined && String(sourceHash) !== contentHash) return null;

    return {
        content: String(translation.content).trim(),
        sourceHash: contentHash,
        provider: ['google', 'bing'].includes(translation.provider) ? translation.provider : 'google',
        targetLanguage: String(translation.targetLanguage || 'ko'),
        translatedAt: String(translation.translatedAt || new Date().toISOString()),
    };
}

function normalizeStoredTranslation(translation, fallbackSourceHash = '') {
    if (!translation || typeof translation !== 'object' || !String(translation.content || '').trim()) return null;
    return {
        content: String(translation.content).trim(),
        sourceHash: String(translation.sourceHash ?? fallbackSourceHash),
        provider: ['google', 'bing'].includes(translation.provider) ? translation.provider : 'google',
        targetLanguage: String(translation.targetLanguage || 'ko'),
        translatedAt: String(translation.translatedAt || new Date().toISOString()),
    };
}

function createContentHash(content) {
    return String(getStringHash(String(content || '').trim()));
}

function clearRecordRenderCache() {
    recordRenderCache = new Map();
}

function notifyRecordsChanged() {
    window.dispatchEvent(new CustomEvent('stsm:records-changed'));
}

function normalizeRevisionConversation(conversation) {
    if (!conversation || typeof conversation !== 'object' || !Array.isArray(conversation.messages)) return null;

    const messages = conversation.messages
        .filter(message => message && ['user', 'assistant'].includes(message.role) && String(message.text || '').trim())
        .map(message => {
            const normalized = {
                role: message.role,
                text: String(message.text).trim(),
            };
            if (message.role === 'assistant') {
                const result = normalizeRevisionResult(message.result);
                if (result) normalized.result = result;
            }
            return normalized;
        });
    if (!messages.length) return null;

    return {
        savedAt: Number(conversation.savedAt) || Date.now(),
        recordId: String(conversation.recordId || ''),
        startId: conversation.startId === null ? null : Math.max(0, Number(conversation.startId) || 0),
        endId: conversation.endId === null ? null : Math.max(0, Number(conversation.endId) || 0),
        baseContent: String(conversation.baseContent || ''),
        baseHash: String(conversation.baseHash || ''),
        messages,
    };
}

function normalizeRevisionResult(result) {
    if (!result || !['summary', 'compressed'].includes(result.type) || !result.data || typeof result.data !== 'object') {
        return null;
    }
    return {
        type: result.type,
        data: structuredClone(result.data),
    };
}
