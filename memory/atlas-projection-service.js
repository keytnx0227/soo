import { filterLlmVisibleSummaryRecords, getSummaryRecords } from '../summary/summary-store.js';
import { getAtlasCorrections, getAtlasReviewRecords, getManualAtlasEntries, getAtlasLayerOrders } from './atlas-metadata.js';
import { projectAtlasLayerCategory, restoreAtlasLayerRanges } from './atlas-layer-projection.js';
import { applyAtlasCorrections } from './atlas-corrections.js';
import { auditProjection } from '../records/audit-history.js';
import { deriveItemAtlas } from './item-memory.js';
import { derivePeopleAtlas } from './people-memory.js';
import { deriveCommitmentAtlas } from './commitment-memory.js';
import { deriveEventAtlas } from './event-memory.js';
import { deriveWorldAtlas } from './world-memory.js';
import { derivePerceptionAtlas } from './perception-memory.js';

let cache = null;
let cachedChat = null;

export function invalidateAtlasProjection() {
    cache = null;
    cachedChat = null;
}

export function getAtlasProjection({
    includeCorrections = true,
    includeAudit = true,
    auditPreview = null,
    excludeReviewIds = [],
    draftReviewRecords = [],
    draftRecordOverrides = [],
    draftRecords = [],
    excludeRecordCategory = null,
    beforeStartId = null,
} = {}) {
    const chat = SillyTavern.getContext().chat;
    const excluded = new Set((Array.isArray(excludeReviewIds) ? excludeReviewIds : []).map(String));
    const cutoff = beforeStartId === null || beforeStartId === undefined || beforeStartId === ''
        ? null
        : Number(beforeStartId);
    const hasCutoff = Number.isFinite(cutoff);
    const hasDraft = draftReviewRecords.length || draftRecordOverrides.length || draftRecords.length || excludeRecordCategory || hasCutoff;
    if (excluded.size || hasDraft || !includeAudit || auditPreview) {
        const records = [...(auditPreview?.records ?? getSummaryRecords()), ...draftRecords];
        const sourceRecords = hasCutoff
            ? records.filter(record => Number(record.endId ?? record.position) < cutoff)
            : records;
        const summaryRecords = prepareSummarySourceRecords(
            sourceRecords,
            draftRecordOverrides,
            excludeRecordCategory,
        );
        const replacementIds = new Set(draftReviewRecords.map(review => review.id));
        const reviewRecords = [
            ...getAtlasReviewRecords().filter(review => !replacementIds.has(review.id)),
            ...draftReviewRecords,
        ]
            .filter(review => !excluded.has(review.id))
            .filter(review => !hasCutoff || Number(review.appliedThroughId ?? review.endId) < cutoff)
            .map(toAtlasSourceRecord);
        const projection = buildAtlasProjection(summaryRecords, reviewRecords, { beforeStartId: cutoff, includeAudit, auditPreview });
        return finishProjection(projection, includeCorrections);
    }
    if (!cache || cachedChat !== chat) {
        const summaryRecords = prepareSummarySourceRecords(getSummaryRecords());
        const reviewRecords = getAtlasReviewRecords().map(toAtlasSourceRecord);
        const raw = buildAtlasProjection(summaryRecords, reviewRecords);
        cache = {
            raw,
            corrected: null,
        };
        cachedChat = chat;
    }
    if (!includeCorrections) return finishProjection(cache.raw, false);
    if (!cache.corrected) cache.corrected = finishProjection(cache.raw, true);
    return structuredClone(cache.corrected);
}

export function getLlmVisibleAtlasProjection(options = {}) {
    const atlas = getAtlasProjection(options);
    for (const category of ['people', 'items', 'commitments', 'events', 'world', 'perceptions']) {
        atlas[category] = atlas[category].filter(entity => !entity.llmHidden);
    }
    const people = new Map(atlas.people.map(person => [person.id, person]));
    atlas.perceptions = atlas.perceptions.filter(slot => people.has(slot.observerId) && people.has(slot.subjectId));
    return atlas;
}

function prepareSummarySourceRecords(records, draftOverrides = [], excludeRecordCategory = null) {
    const drafts = new Map(draftOverrides.map(entry => [`${entry.recordId}:${entry.category}`, entry.memoryUpdates]));
    return filterLlmVisibleSummaryRecords(records).map(record => {
        if (!record.structuredSummary?.data?.memoryUpdates) return record;
        const memoryUpdates = { ...record.structuredSummary.data.memoryUpdates };
        for (const category of ['people', 'items', 'commitments', 'events', 'world', 'perceptions']) {
            const draft = drafts.get(`${record.id}:${category}`);
            const persisted = record.atlasReviewOverrides?.[category]?.memoryUpdates;
            if (draft) memoryUpdates[category] = structuredClone(draft);
            else if (persisted) memoryUpdates[category] = structuredClone(persisted);
        }
        if (excludeRecordCategory?.recordId === record.id) {
            memoryUpdates[excludeRecordCategory.category] = { created: [], updated: [] };
        }
        return {
            ...record,
            perceptionReview: Boolean(drafts.has(`${record.id}:perceptions`) || record.atlasReviewOverrides?.perceptions),
            structuredSummary: {
                ...record.structuredSummary,
                data: { ...record.structuredSummary.data, memoryUpdates },
            },
        };
    });
}

function buildAtlasProjection(summaryRecords, reviewRecords, { beforeStartId = null, includeAudit = true, auditPreview = null } = {}) {
    const hasCutoff = Number.isFinite(beforeStartId);
    const manualEntries = Object.fromEntries(
        ['people', 'items', 'commitments', 'events', 'world']
            .map(category => [category, getManualAtlasEntries(category)
                .filter(entry => !hasCutoff || Number(entry.appliedThroughId) < beforeStartId)]),
    );
    const manualRecords = Object.entries(manualEntries)
        .flatMap(([category, entries]) => entries.map(entry => toManualAtlasSourceRecord(category, entry)));
    const automaticRecords = filterUpdatesBeforeManualBaseline(
        [...summaryRecords, ...reviewRecords],
        manualEntries,
    );
    const records = [...manualRecords, ...automaticRecords];
    const manualOnly = {
        people: derivePeopleAtlas(manualRecords).people,
        items: deriveItemAtlas(manualRecords).items,
        commitments: deriveCommitmentAtlas(manualRecords).commitments,
        events: deriveEventAtlas(manualRecords).events,
        world: deriveWorldAtlas(manualRecords).world,
    };
    const people = derivePeopleAtlas(records);
    const items = deriveItemAtlas(records);
    const commitments = deriveCommitmentAtlas(records);
    const events = deriveEventAtlas(records);
    const world = deriveWorldAtlas(records);
    const perceptions = derivePerceptionAtlas(records, getManualAtlasEntries('perceptions'), people.people, { beforeStartId });
    const projection = {
        perceptions: perceptions.perceptions,
        people: applyManualAtlasPolicy(people.people, manualOnly.people, manualEntries.people),
        items: applyManualAtlasPolicy(items.items, manualOnly.items, manualEntries.items),
        commitments: applyManualAtlasPolicy(commitments.commitments, manualOnly.commitments, manualEntries.commitments),
        events: applyManualAtlasPolicy(events.events, manualOnly.events, manualEntries.events),
        world: applyManualAtlasPolicy(world.world, manualOnly.world, manualEntries.world),
        skippedUpdates: {
            perceptions: perceptions.skippedUpdates,
            people: people.skippedUpdates,
            items: items.skippedUpdates,
            commitments: commitments.skippedUpdates,
            events: events.skippedUpdates,
            world: world.skippedUpdates,
        },
        frontierId: summaryRecords.reduce((maximum, record) => Math.max(maximum, Number(record.endId) || 0), 0),
    };
    const orders = getAtlasLayerOrders();
    const corrections = getAtlasCorrections();
    const history = includeAudit ? auditPreview?.history ?? SillyTavern.getContext().chatMetadata?.sumi_chat_summarizer?.auditHistory : null;
    const audit = history && auditProjection(history);
    for (const category of Object.keys(projection.skippedUpdates)) {
        const moves = orders[category] || [];
        const active = audit?.atlas.get(category)?.some(change => change.active && (!hasCutoff || change.position < beforeStartId));
        if (!active && !moves.length) continue;
        const result = projectAtlasLayerCategory(category, { records: summaryRecords, reviews: reviewRecords,
            manual: category === 'perceptions' ? getManualAtlasEntries(category) : manualEntries[category],
            corrections: corrections[category] || {}, moves, people: projection.people, beforeStartId, history });
        projection[category] = result.entities;
        projection.skippedUpdates[category] = result.skipped;
        projection._layerState ||= {};
        projection._layerState[category] = result;
    }
    return projection;
}

function finishProjection(raw, includeCorrections) {
    const corrections = getAtlasCorrections();
    for (const [category, state] of Object.entries(raw._layerState || {})) corrections[category] = state.corrections;
    const result = includeCorrections ? applyAtlasCorrections(raw, corrections) : structuredClone(raw);
    result.skippedUpdates = { ...result.skippedUpdates };
    for (const [category, state] of Object.entries(raw._layerState || {})) {
        result[category] = restoreAtlasLayerRanges(result[category], state.ranges);
        result.skippedUpdates[category] = restoreAtlasLayerRanges(result.skippedUpdates[category], state.ranges);
        if (result.excluded) result.excluded[category] = restoreAtlasLayerRanges(result.excluded[category], state.ranges);
    }
    delete result._layerState;
    return structuredClone(result);
}

function toAtlasSourceRecord(review) {
    return {
        id: review.id,
        startId: review.startId,
        endId: review.endId,
        appliedThroughId: review.appliedThroughId,
        createdAt: review.createdAt,
        updatedAt: review.updatedAt,
        atlasReview: true,
        structuredSummary: {
            data: {
                memoryUpdates: {
                    [review.category]: structuredClone(review.memoryUpdates),
                },
            },
        },
    };
}

function toManualAtlasSourceRecord(category, entry) {
    const proposal = structuredClone(entry);
    proposal.sourceId = entry.id;
    return {
        id: `manual-source:${category}:${entry.id}`,
        startId: entry.appliedThroughId,
        endId: entry.appliedThroughId,
        createdAt: entry.createdAt,
        updatedAt: entry.updatedAt,
        manualSource: true,
        structuredSummary: {
            data: {
                memoryUpdates: {
                    [category]: { created: [proposal], updated: [] },
                },
            },
        },
    };
}

function filterUpdatesBeforeManualBaseline(records, manualEntries) {
    const baselineByCategory = Object.fromEntries(Object.entries(manualEntries).map(([category, entries]) => [
        category,
        new Map(entries.map(entry => [String(entry.id), Number(entry.appliedThroughId) || 0])),
    ]));
    return records.map(record => {
        const memoryUpdates = record.structuredSummary?.data?.memoryUpdates;
        if (!memoryUpdates) return record;
        const effectiveId = Number(record.atlasReview ? record.appliedThroughId : record.endId ?? record.position) || 0;
        let changed = false;
        const nextUpdates = { ...memoryUpdates };
        for (const [category, baselines] of Object.entries(baselineByCategory)) {
            const categoryUpdates = memoryUpdates[category];
            if (!categoryUpdates || !Array.isArray(categoryUpdates.updated)) continue;
            const updated = categoryUpdates.updated.filter(update => {
                const baseline = baselines.get(String(update?.targetId));
                return baseline === undefined || effectiveId > baseline;
            });
            if (updated.length === categoryUpdates.updated.length) continue;
            changed = true;
            nextUpdates[category] = { ...categoryUpdates, updated };
        }
        if (!changed) return record;
        return {
            ...record,
            structuredSummary: {
                ...record.structuredSummary,
                data: {
                    ...record.structuredSummary.data,
                    memoryUpdates: nextUpdates,
                },
            },
        };
    });
}

function applyManualAtlasPolicy(derivedEntries, manualBaselineEntries, manualEntries) {
    const metadataById = new Map(manualEntries.map(entry => [String(entry.id), entry]));
    const baselineById = new Map(manualBaselineEntries.map(entry => [String(entry.id), entry]));
    return derivedEntries.map(entry => {
        const metadata = metadataById.get(String(entry.id));
        if (!metadata) return entry;
        const selected = metadata.allowAutoUpdate ? entry : baselineById.get(String(entry.id)) || entry;
        return {
            ...structuredClone(selected),
            manual: true,
            allowAutoUpdate: Boolean(metadata.allowAutoUpdate),
            createdAt: metadata.createdAt,
            updatedAt: metadata.updatedAt,
        };
    });
}
