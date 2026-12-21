import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { captureAtlasAnchors } from '../memory/atlas-anchor-transaction.js';
import * as placement from '../summary/record-placement.js';
import * as references from '../summary/compression-references.js';
import * as ranges from '../summary/range-utils.js';
import * as format from '../summary/compression-format.js';
import * as history from '../records/audit-history.js';
import { renderStructuredSummary, normalizeStructuredSummaryData } from '../summary/summary-format.js';
import { resolveSegmentedRecall, selectSegmentedRecallWithinBudget } from '../memory/segmented-recall.js';
import { createRecordDeletionPlan } from '../summary/range-deletion.js';
import { composeAtomicContext } from '../summary/context-block-trimmer.js';
import { getAtlasSourceRange, canApplyAtlasReplacement, formatAtlasSourceRange } from '../memory/atlas-source-record.js';

async function loadModule(path, scope) {
    const source = (await readFile(new URL(path, import.meta.url), 'utf8'))
        .replace(/^import[\s\S]*?from ['"][^'"]+['"];\s*/gm, '')
        .replaceAll('export ', '');
    vm.createContext(scope);
    vm.runInContext(source, scope, { filename: path });
    return scope;
}

async function setup(mode = 'segmented') {
    let sequence = 0;
    const context = { chat: [], chatMetadata: {}, saveMetadata: async () => {} };
    const settings = { summarization: { compressionMode: mode } };
    const scope = {
        ...placement, ...ranges, ...references, ...format, ...history, structuredClone, renderStructuredSummary,
        captureAtlasAnchors, createRecordDeletionPlan, createId: prefix => `${prefix}-${++sequence}`,
        getSettings: () => settings, saveSettings() {}, getStringHash: value => value,
        normalizeSourceFingerprint: value => value || null,
        window: { addEventListener() {}, dispatchEvent() {} }, CustomEvent: class {},
        SillyTavern: { getContext: () => context },
    };
    await loadModule('../summary/summary-store.js', scope);
    const add = (plot, startId, endId, options = {}) => scope.addSummaryRecord({
        startId, endId, ...options,
        structuredSummary: { version: 5, data: normalizeStructuredSummaryData({ plot: [plot] }) },
    });
    return { scope, context, settings, add };
}

function compact(sources) {
    return format.parseCompressionResponse(JSON.stringify({ segments: sources.map((source, index) => ({
        sourceIndex: index + 1, importanceRank: index + 1, plot: [`compact ${source.id}`],
    })) }), { segmented: true, sourceRecords: sources });
}

test('translation save failure preserves a concurrently added summary', async () => {
    const { scope, context, add } = await setup();
    const first = await add('first', 0, 9);
    let rejectSave;
    context.saveMetadata = () => new Promise((resolve, reject) => { rejectSave = reject; });
    const pending = scope.setSummaryRecordTranslation(first.id, { content: 'translation', provider: 'mock', targetLanguage: 'ko' });
    context.saveMetadata = async () => {};
    const second = await add('second', 10, 19);
    rejectSave(new Error('save failed'));
    await assert.rejects(pending, /save failed/);
    assert.ok(scope.getSummaryRecord(second.id));
    assert.ok(!scope.getSummaryRecord(first.id).translation);
});

async function loadRecordContextComposer(scope) {
    return loadModule('../summary/context-block-composer.js', {
        ...placement,
        getRecordOutputSectionChunks: scope.getRecordOutputSectionChunks,
        SUMMARY_CONTEXT_BLOCK_KINDS: { RECORDS: 'records', EVENTS: 'events', PEOPLE: 'people',
            ITEMS: 'items', COMMITMENTS: 'commitments', WORLD: 'world', PERCEPTIONS: 'perceptions' },
    });
}

test('audit token preview counts full and custom output independently and re-trims without committing', async () => {
    const { scope, context, settings, add } = await setup();
    const template = { kind: 'records', enabled: true, entryTemplate: '{{sumiRecordContent}}' };
    Object.assign(settings.summarization, {
        contextBlocks: [template], worldOutput: { mode: 'summary' }, injectionMaxTokens: 10,
        summaryContentTemplate: '{{#sumiSummaryPlot}}{{value}}{{/sumiSummaryPlot}}{{#sumiSummaryQuotes}}{{text}}{{/sumiSummaryQuotes}}',
        summaryOutputSections: { quotes: false }, personRetrieval: {}, worldRetrieval: {},
    });
    await add('old', 0, 4);
    const record = await scope.addSummaryRecord({ startId: 5, endId: 9, structuredSummary: { version: 5,
        data: normalizeStructuredSummaryData({ plot: ['123456789'], quotes: [{ speaker: 'A', text: 'Hidden quote' }] }) } });
    const atlas = { items: [{ id: 'glass', name: 'Glass', facts: ['old'] }] };
    const owner = { store: context.chatMetadata.sumi_chat_summarizer };
    const count = value => value.length;
    const composer = await loadRecordContextComposer(scope);
    Object.assign(composer, { getSettings: scope.getSettings, getTokenCount: count, getTokenCountAsync: count,
        evaluatePeopleRetrieval: () => [], evaluateWorldRetrieval: () => [], getPeopleRetrievalMetadata: () => ({}), composeAtomicContext });
    const api = { ...scope, ...composer, getTokenCount: count, getAtlasProjection: () => ({ ...atlas, frontierId: 9 }),
        getDefaultSummaryContextBlocks: () => [template, { kind: 'items', enabled: true, entryTemplate: '{{sumiItemFactsValue}}' }],
        checkGenerationOwner() {}, getAtlasCorrections: () => ({}), getLlmVisibleAtlasProjection: () => atlas,
        COMPRESSION_MODES: { SEGMENTED: 'segmented' }, selectSegmentedRecallWithinBudget,
        isExtensionEnabled: () => true, getGenerationSearchMessages: () => [], retrieveLongTermRecords: () => ({ selected: [] }),
        resolveSegmentedRecall, finalizeRetrievalResult: r => r, stageGenerationRetrieval: () => assert.fail('preview altered generation') };
    await loadModule('../summary/summary-context.js', api);
    await loadModule('../records/audit-proposals.js', api);
    await loadModule('../records/audit-token-preview.js', api);
    const source = JSON.stringify(owner.store);
    const quote = { kind: 'records', id: record.id, before: { quotes: ['A: Hidden quote'] }, fields: { quotes: ['A: Hi'] } };
    const [full, current] = api.auditEntryCounts(quote, owner);
    assert.ok(full[1] > full[2]);
    assert.equal(current[1], current[2]);
    const [itemFull, itemDisabled] = api.auditEntryCounts({ kind: 'items', id: 'glass', before: { facts: ['old'] }, fields: { facts: ['x'] } }, owner);
    assert.deepEqual(Array.from(itemFull).slice(1), [3, 1]);
    assert.deepEqual(Array.from(itemDisabled).slice(1), [0, 0]);
    const session = { id: 'test', turns: [{ text: 'shorten' }] };
    const block = { ...template, entryIds: [record.id] };
    const editing = api.createAuditEditing(session, [block]);
    editing.entry(block, 0, record.content, 'R1');
    const { proposals } = editing.parse('<proposals>[{"ref":"R1","action":"edit","fields":{"plot":["1234"]}}]</proposals>');
    const [total, actual] = api.auditSelectionCounts(proposals, owner, session);
    assert.deepEqual(Array.from(total).slice(1), [14, 9]);
    assert.deepEqual(Array.from(actual).slice(1), [9, 9]);
    assert.equal(JSON.stringify(owner.store), source);
    assert.equal(scope.getSummaryRecord(record.id).content, '123456789');
});

test('record token detail traces only final, visible template output and is lazy', async () => {
    const { scope, settings, add } = await setup();
    settings.summarization.summaryContentTemplate = '{{#sumiSummaryPlot}}{{value}}{{/sumiSummaryPlot}}{{#sumiSummaryQuotes}}{{text}}{{/sumiSummaryQuotes}}';
    settings.summarization.summaryOutputSections = { quotes: false };
    const a = await scope.addSummaryRecord({
        startId: 0, endId: 9,
        structuredSummary: { version: 5, data: normalizeStructuredSummaryData({
            plot: ['Story'], quotes: [{ speaker: 'A', text: 'Hidden quote' }],
        }) },
    });
    const recalled = await add('Trim this', 10, 19);
    const { buildRenderedBlocks } = await loadRecordContextComposer(scope);
    const blocks = buildRenderedBlocks([{ kind: 'records', enabled: true,
        entryTemplate: '{{sumiRecordContent}}\n{{sumiRecordContent}}' }], [a, recalled], {},
    { retrievedRecordIds: [recalled.id] });
    const calls = [];
    const result = composeAtomicContext(blocks, 12, text => text.length, {
        countSectionTokens: async text => { calls.push(text); return text.length; },
    });
    const stats = result.blocks[0].recordTokenBreakdown;
    assert.equal(result.content, 'Story\nStory');
    assert.equal(result.outputTokenCount, 11);
    assert.equal(stats.longTerm, 0);
    assert.deepEqual(calls, []);
    const first = stats.getSections();
    assert.equal(stats.getSections(), first);
    assert.deepEqual(await first, { always: { plot: 12 }, longTerm: {} });
    assert.deepEqual(calls, ['Story\n\nStory']);
    assert.equal(result.content, 'Story\nStory');
});

test('segmented recall splits compact output and recalled bodies without guessing legacy sections', async () => {
    const { scope, add } = await setup();
    const a = await add('Original A', 0, 9);
    const b = await add('Original B', 10, 19);
    const legacy = await scope.addSummaryRecord({ content: 'Old prose', startId: 20, endId: 29 });
    await scope.addCompressedSummaryRecord({ sourceRecordIds: [a.id, b.id], compressionData: compact([a, b]) });
    const recalled = resolveSegmentedRecall(scope.getSummaryRecords(), [{ record: a, pinned: true }]);
    const { buildRenderedBlocks } = await loadRecordContextComposer(scope);
    const build = entryTemplate => buildRenderedBlocks([{ kind: 'records', enabled: true, entryTemplate }],
        recalled.records, {}, recalled);
    const full = composeAtomicContext(build('{{sumiRecordContent}}'), Infinity, text => text.length);
    const stats = full.blocks[0].recordTokenBreakdown;
    assert.match(full.content, /Original A/);
    assert.match(full.content, new RegExp(`compact ${b.id}`));
    assert.doesNotMatch(full.content, /Original B/);
    assert.equal(stats.longTerm, stats.pinned);
    assert.deepEqual(await stats.getSections(), {
        always: { plot: `- compact ${b.id}`.length, other: legacy.content.length },
        longTerm: { plot: '- Original A'.length },
    });
    const rangeOnly = composeAtomicContext(build('#{{sumiRecordStartId}}'), Infinity, text => text.length);
    assert.deepEqual(await rangeOnly.blocks[0].recordTokenBreakdown.getSections(), { always: {}, longTerm: {} });
});

test('summary save failure preserves a concurrent translation', async () => {
    const { scope, context, add } = await setup();
    const first = await add('first', 0, 9);
    let rejectSave;
    context.saveMetadata = () => new Promise((resolve, reject) => { rejectSave = reject; });
    const pending = add('second', 10, 19);
    context.saveMetadata = async () => {};
    await scope.setSummaryRecordTranslation(first.id, { content: 'translation', provider: 'mock', targetLanguage: 'ko' });
    rejectSave(new Error('save failed'));
    await assert.rejects(pending, /save failed/);
    assert.equal(scope.getSummaryRecords().length, 1);
    assert.equal(scope.getSummaryRecord(first.id).translation.content, 'translation');
});

test('direct edit marker records real user content edits only and survives reload and failure', async () => {
    const { scope, context, add } = await setup();
    const record = await add('original', 0, 9);
    assert.ok(!record.userEditedAt);
    await scope.updateSummaryRecordContent(record.id, record.content, { userEdit: true, structuredSummary: record.structuredSummary, contentEdited: false });
    assert.ok(!scope.getSummaryRecord(record.id).userEditedAt);
    await scope.updateSummaryRecordLlmHidden(record.id, true);
    assert.ok(!scope.getSummaryRecord(record.id).userEditedAt);
    const structuredSummary = structuredClone(record.structuredSummary);
    structuredSummary.data.plot = ['AI changed'];
    await scope.updateSummaryRecordContent(record.id, 'AI changed', { structuredSummary, contentEdited: false });
    assert.ok(!scope.getSummaryRecord(record.id).userEditedAt);
    structuredSummary.data.plot = ['User changed'];
    context.saveMetadata = async () => { throw new Error('save failed'); };
    await assert.rejects(scope.updateSummaryRecordContent(record.id, 'User changed', { structuredSummary, userEdit: true, contentEdited: false }), /save failed/);
    assert.ok(!scope.getSummaryRecord(record.id).userEditedAt);
    context.saveMetadata = async () => {};
    await scope.updateSummaryRecordContent(record.id, 'User changed', { structuredSummary, userEdit: true, contentEdited: false });
    const stamp = scope.getSummaryRecord(record.id).userEditedAt;
    assert.ok(stamp);
    context.chatMetadata = JSON.parse(JSON.stringify(context.chatMetadata));
    assert.equal(scope.getSummaryRecord(record.id).userEditedAt, stamp);
    await scope.updateSummaryRecordContent(record.id, 'later AI text', { contentEdited: true });
    assert.equal(scope.getSummaryRecord(record.id).userEditedAt, stamp);
    const text = await add('text original', 10, 19);
    await scope.updateSummaryRecordContent(text.id, text.content, { contentEdited: true, userEdit: true });
    assert.ok(!scope.getSummaryRecord(text.id).userEditedAt);
    await scope.updateSummaryRecordContent(text.id, 'User text', { contentEdited: true, userEdit: true });
    assert.ok(scope.getSummaryRecord(text.id).userEditedAt);
});

test('compression preserves edited history on long-term originals without marking the new parent', async () => {
    const { scope, context, add } = await setup();
    const a = await add('A', 0, 9);
    const b = await add('B', 10, 19);
    const data = structuredClone(a.structuredSummary);
    data.data.plot = ['A edited'];
    await scope.updateSummaryRecordContent(a.id, 'A edited', { structuredSummary: data, contentEdited: false, userEdit: true });
    const parent = await scope.addCompressedSummaryRecord({ sourceRecordIds: [a.id, b.id], compressionData: compact([a, b]) });
    assert.ok(scope.getSummaryRecord(a.id).compressedBy);
    assert.ok(scope.getSummaryRecord(a.id).userEditedAt);
    assert.ok(!parent.userEditedAt);
    await scope.updateSummaryRecordPinned(b.id, true);
    assert.ok(!scope.getSummaryRecord(b.id).userEditedAt);
    const changed = structuredClone(parent.compression.data);
    changed.segments[0].plot = ['Edited compression'];
    await scope.updateSummaryRecordContent(parent.id, 'Edited compression', { compressionData: changed, contentEdited: false, userEdit: true });
    context.chatMetadata = JSON.parse(JSON.stringify(context.chatMetadata));
    assert.ok(scope.getSummaryRecord(parent.id).userEditedAt);
    assert.ok(scope.getSummaryRecord(a.id).userEditedAt);
});

for (const mode of ['integrated', 'segmented']) {
    test(`external record deletion reanchors to the latest predecessor atomically (${mode})`, async () => {
        const { scope, context, add } = await setup(mode);
        const a = await add('A', 0, 9);
        const b = await add('B', 20, 29);
        const n = await add('Inserted later', 10, 19);
        const root = context.chatMetadata.sumi_chat_summarizer;
        for (const record of root.records) record.structuredSummary.data.memoryUpdates = {
            items: { created: [{ sourceId: record.id, name: record.id }], updated: [] },
        };
        root.atlas = { manual: { items: [{ id: 'x', name: 'X', appliedThroughId: 0 }] },
            layerOrders: { items: [{ id: 'manual:x', afterId: `record:${b.id}`, fallbackIds: [`record:${a.id}`] }],
                people: [{ id: 'unrelated', afterId: null }] } };
        const previous = structuredClone(root);
        context.saveMetadata = async () => { throw new Error('save failed'); };
        await assert.rejects(scope.deleteSummaryRecord(b.id), /save failed/);
        assert.deepEqual(structuredClone(root), previous);
        let saves = 0;
        context.saveMetadata = async () => {
            saves++;
            assert.ok(!root.records.some(record => record.id === b.id));
            assert.equal(root.atlas.layerOrders.items[0].afterId, `record:${n.id}`);
        };
        await scope.deleteSummaryRecord(b.id);
        assert.equal(saves, 1);
        assert.deepEqual(root.atlas.layerOrders.people, previous.atlas.layerOrders.people);
        context.saveMetadata = async () => {};
        await scope.deleteSummaryRecords([a.id, n.id]);
        assert.equal(root.atlas.layerOrders.items[0].afterId, null);
    });
}

test('external review override reset restores the original and reanchors in the same save', async () => {
    const { scope, context, add } = await setup();
    const a = await add('A', 0, 9);
    const b = await add('B', 20, 29);
    const root = context.chatMetadata.sumi_chat_summarizer;
    for (const record of root.records) record.structuredSummary.data.memoryUpdates = {
        items: { created: [{ sourceId: record.id, name: record.id }], updated: [] },
    };
    root.records.find(record => record.id === b.id).atlasReviewOverrides = {
        items: { reviewBatchId: 'batch', memoryUpdates: { created: [], updated: [] } },
    };
    root.atlas = { manual: { items: [{ id: 'x', name: 'X', appliedThroughId: 0 }] },
        layerOrders: { items: [{ id: 'manual:x', afterId: 'review:batch' }] } };
    const before = structuredClone(root);
    context.saveMetadata = async () => { throw new Error('save failed'); };
    await assert.rejects(scope.clearAtlasRecordReviewOverride(b.id, 'items'), /save failed/);
    assert.deepEqual(structuredClone(root), before);
    context.saveMetadata = async () => {
        assert.equal(root.atlas.layerOrders.items[0].afterId, `record:${a.id}`);
        assert.ok(!root.records.find(record => record.id === b.id).atlasReviewOverrides.items);
    };
    await scope.clearAtlasRecordReviewOverride(b.id, 'items');
});

test('manual edits change range, coverage and placement atomically without replacing identity', async () => {
    const { scope, context, add } = await setup();
    context.chat = Array.from({ length: 100 }, () => ({}));
    const a = await add('A', 0, 19);
    const x = await add('X', null, null, { manual: { countsAsSummary: false }, afterRecordId: a.id });
    const update = async (placement, countsAsSummary = true) => scope.updateSummaryRecordContent(x.id, x.content, {
        placement, manual: { ...x.manual, countsAsSummary }, structuredSummary: x.structuredSummary, contentEdited: false,
    });
    const ranged = await update({ startId: '20', endId: '39', afterRecordId: '__current__' });
    assert.equal(ranged.id, x.id);
    assert.equal(ranged.startId, 20);
    assert.deepEqual(ranges.getCoveredRanges(scope.getSummaryRecords()), [{ startId: 0, endId: 39 }]);
    const supplement = await update({ startId: null, endId: null, afterRecordId: a.id });
    assert.equal(supplement.position, 19.5);
    assert.equal(supplement.manual.countsAsSummary, false);
    assert.deepEqual(ranges.getCoveredRanges(scope.getSummaryRecords()), [{ startId: 0, endId: 19 }]);
    const before = JSON.stringify(context.chatMetadata);
    await assert.rejects(update({ startId: '', endId: '39' }));
    await assert.rejects(update({ startId: '20', endId: '100' }));
    await assert.rejects(update({ startId: null, endId: null, afterRecordId: x.id }));
    assert.equal(JSON.stringify(context.chatMetadata), before);
    context.saveMetadata = async () => { throw new Error('save failed'); };
    await assert.rejects(update({ startId: 40, endId: 59 }), /save failed/);
    assert.equal(JSON.stringify(context.chatMetadata), before);
});

test('manual placement edits reject parents in either compression mode', async () => {
    const { scope, context, settings, add } = await setup();
    context.chat = Array.from({ length: 100 }, () => ({}));
    const x = await add('X', 0, 19, { manual: { countsAsSummary: true } });
    const y = await add('Y', 20, 39);
    await scope.addCompressedSummaryRecord({ sourceRecordIds: [x.id, y.id], compressionData: compact([x, y]) });
    settings.summarization.compressionMode = 'integrated';
    const before = JSON.stringify(context.chatMetadata);
    await assert.rejects(scope.updateSummaryRecordContent(x.id, x.content, { placement: { startId: 1, endId: 19 } }));
    assert.equal(JSON.stringify(context.chatMetadata), before);
});

test('optional ranges never cover message zero; supplements do not expand completion', () => {
    const records = [
        { startId: 0, endId: 99 },
        { startId: null, endId: null, manual: { countsAsSummary: false } },
        { startId: 100, endId: 119, manual: { countsAsSummary: false } },
    ];
    assert.deepEqual(ranges.getCoveredRanges(records), [{ startId: 0, endId: 99 }]);
    records[2].manual.countsAsSummary = true;
    assert.deepEqual(ranges.getCoveredRanges(records), [{ startId: 0, endId: 119 }]);
    assert.deepEqual(ranges.getCoveredRanges([{ startId: null, endId: null }]), []);
});

test('manual metadata, range-less order and structured content survive reload', async () => {
    const { scope, context, add } = await setup();
    const a = await add('A', 0, 19);
    const b = await add('B', 20, 39);
    const x = await add('X', null, null, { manual: { includeInCompression: false }, afterRecordId: a.id });
    assert.deepEqual(Array.from(scope.getSummaryRecords().sort(placement.compareRecordPosition), record => record.id), [a.id, x.id, b.id]);
    assert.match(x.content, /Supplement/);
    assert.doesNotMatch(x.content, /null|#0-/);
    context.chatMetadata = structuredClone(context.chatMetadata);
    const reloaded = scope.getSummaryRecord(x.id);
    assert.equal(reloaded.startId, null);
    assert.equal(reloaded.position, 19.5);
    assert.equal(reloaded.manual.includeInCompression, false);
    assert.equal(scope.getSummaryRecordIndex().find(record => record.id === x.id).manual.countsAsSummary, false);
});

test('references render nothing until recalled; source order, pinning and nested recall survive', async () => {
    const { scope, context, add } = await setup();
    const a = await add('A original', 0, 19);
    const b = await add('B original', 20, 39);
    const x = await add('X original', null, null, { manual: { includeInCompression: false }, afterRecordId: a.id });
    const sources = [a, x, b];
    const data = references.attachCompressionReferences(compact([a, b]), sources, [x.id], true);
    assert.equal(data.segments[1].kind, 'reference');
    const parent = await scope.addCompressedSummaryRecord({ sourceRecordIds: sources.map(record => record.id), compressionData: data });
    assert.doesNotMatch(parent.content, /X original/);
    context.chatMetadata = structuredClone(context.chatMetadata);
    const records = scope.getSummaryRecords();
    const recalledX = scope.getSummaryRecord(x.id);
    const result = resolveSegmentedRecall(records, [{ record: recalledX, pinned: true }]);
    assert.deepEqual(result.records.map(record => record.id), [`compact:${parent.id}:${a.id}`, x.id, `compact:${parent.id}:${b.id}`]);
    assert.deepEqual(result.pinnedRecordIds, [x.id]);
    const otherHit = resolveSegmentedRecall(records, [{ record: scope.getSummaryRecord(a.id) }]);
    assert.ok(!otherHit.records.some(record => record.id.includes(x.id)));
    const c = await add('C', 40, 59);
    await scope.addCompressedSummaryRecord({ sourceRecordIds: [parent.id, c.id], compressionData: compact([parent, c]) });
    const nested = resolveSegmentedRecall(scope.getSummaryRecords(), [{ record: recalledX }]);
    assert.ok(nested.records.some(record => record.id === x.id && record.content.includes('X original')));
    const budget = selectSegmentedRecallWithinBudget([{ record: recalledX }], 0, {
        records: scope.getSummaryRecords(), countTokens: value => value.includes('X original') ? 1000 : 1,
    });
    assert.equal(budget.selected.length, 0);
});

test('compression preserves exact coverage and retained supplements in one transaction', async () => {
    const { scope, context, add } = await setup();
    const a = await add('A', 0, 19);
    const b = await add('B supplemental range', 40, 59, { manual: { countsAsSummary: false } });
    const x = await add('X', null, null, { manual: { includeInCompression: false }, afterRecordId: a.id });
    const parent = await scope.addCompressedSummaryRecord({ sourceRecordIds: [a.id, b.id], compressionData: compact([a, b]), retainedPlacements: [{ id: x.id }] });
    assert.deepEqual(JSON.parse(JSON.stringify(parent.coverageRanges)), [{ startId: 0, endId: 19 }]);
    const retained = scope.getSummaryRecord(x.id);
    assert.equal(retained.compressedBy, null);
    assert.ok(retained.position > parent.endId);
    const before = JSON.stringify(context.chatMetadata);
    context.saveMetadata = async () => { throw new Error('save failed'); };
    await assert.rejects(scope.addCompressedSummaryRecord({ sourceRecordIds: [parent.id, x.id], compressionData: compact([parent, x]) }), /save failed/);
    assert.equal(JSON.stringify(context.chatMetadata), before);
});

test('LLM contract remains strict; model view excludes reference-only segments', () => {
    const sources = [{ id: 'a' }, { id: 'x' }, { id: 'b' }];
    const data = references.attachCompressionReferences(compact([sources[0], sources[2]]), sources, ['x'], true);
    assert.equal(references.compressionDataForModel(data).segments.length, 2);
    assert.deepEqual(references.getCompressionInputSources(sources, data).map(record => record.id), ['a', 'b']);
    assert.throws(() => format.parseCompressionResponse('{"segments":[{"sourceIndex":1,"plot":[]}]}', { segmented: true, sourceRecords: [sources[0]] }), /plot/);
    const malicious = structuredClone(data);
    malicious.segments[1].compactData = { plot: ['must not render'] };
    assert.doesNotMatch(format.renderCompressionSummary(malicious, { startId: 0, endId: 39 }), /must not render/);
});

test('compression sends only included records, and regeneration keeps the exclusion', async () => {
    const { scope, add } = await setup();
    const a = await add('A', 0, 19);
    const b = await add('B', 20, 39);
    const x = await add('X secret', null, null, { manual: { includeInCompression: false }, afterRecordId: a.id });
    const prompts = [];
    scope.assertExtensionEnabled = () => {};
    scope.buildCompressionPrompt = sources => {
        prompts.push(sources.map(record => record.id));
        return JSON.stringify({ segments: sources.map((record, index) => ({ sourceIndex: index + 1, plot: ['compressed'] })) });
    };
    scope.generateSummary = async prompt => prompt;
    await loadModule('../summary/compression-service.js', scope);
    const parent = await scope.compressSummaryRecords({ startRecordId: a.id, count: 3 });
    assert.deepEqual(Array.from(prompts[0]), [a.id, b.id]);
    assert.equal(scope.getSummaryRecord(x.id).compressedBy, parent.id);
    await scope.regenerateCompressedSummary(parent.id);
    assert.deepEqual(Array.from(prompts[1]), [a.id, b.id]);
    assert.equal(scope.getSummaryRecord(parent.id).compression.data.segments[1].kind, 'reference');
});

test('all excluded selection stops before any LLM call', async () => {
    const { scope, add } = await setup();
    const a = await add('A', null, null, { manual: { includeInCompression: false } });
    await add('B', null, null, { manual: { includeInCompression: false } });
    scope.assertExtensionEnabled = () => {};
    scope.generateSummary = async () => assert.fail('must not call LLM');
    await loadModule('../summary/compression-service.js', scope);
    await assert.rejects(scope.compressSummaryRecords({ startRecordId: a.id, count: 2 }), /압축에 포함할 레코드가 없습니다/);
});

test('single included source plus a retained supplement stays valid without archiving the supplement', async () => {
    const { scope, add } = await setup();
    const a = await add('A', 0, 19);
    const x = await add('X', null, null, { manual: { includeInCompression: false } });
    scope.assertExtensionEnabled = () => {};
    scope.buildCompressionPrompt = sources => JSON.stringify({ segments: sources.map((record, index) => ({ sourceIndex: index + 1, plot: ['compact'] })) });
    scope.generateSummary = async prompt => prompt;
    await loadModule('../summary/compression-service.js', scope);
    const parent = await scope.compressSummaryRecords({ startRecordId: a.id, count: 2, excludedActions: { [x.id]: { action: 'keep' } } });
    assert.equal(scope.getSummaryRecord(x.id).compressedBy, null);
    assert.equal(parent.compression.sourceRecordIds.length, 1);
    assert.equal(parent.compression.data.segments.length, 1);
});

test('integrated compression preserves excluded originals without changing its output format', async () => {
    const { scope, add } = await setup('integrated');
    const a = await add('A', 0, 19);
    const x = await add('X', null, null, { manual: { includeInCompression: false } });
    scope.assertExtensionEnabled = () => {};
    scope.buildCompressionPrompt = sources => {
        assert.deepEqual(Array.from(sources, source => source.id), [a.id]);
        return '{"plot":["compact A"]}';
    };
    scope.generateSummary = async prompt => prompt;
    await loadModule('../summary/compression-service.js', scope);
    const parent = await scope.compressSummaryRecords({ startRecordId: a.id, count: 2 });
    assert.equal(parent.compression.data.segments, undefined);
    assert.equal(scope.getSummaryRecord(x.id).compressedBy, parent.id);
    await scope.regenerateCompressedSummary(parent.id);
    assert.deepEqual(Array.from(scope.getSummaryRecord(parent.id).compression.data.excludedSourceIds), [x.id]);
});

test('mode changes during generation reject results without moving any source', async () => {
    const { scope, settings, add } = await setup();
    const a = await add('A', 0, 19);
    await add('B', 20, 39);
    scope.assertExtensionEnabled = () => {};
    scope.buildCompressionPrompt = () => 'prompt';
    scope.generateSummary = async () => { settings.summarization.compressionMode = 'integrated'; return '{}'; };
    await loadModule('../summary/compression-service.js', scope);
    await assert.rejects(scope.compressSummaryRecords({ startRecordId: a.id, count: 2 }), /압축 모드/);
    assert.equal(scope.getSummaryRecords().length, 2);
    assert.ok(scope.getSummaryRecords().every(record => !record.compressedBy));
});

test('revision contract and parse keep reference segments outside the model request', async () => {
    const { scope, add } = await setup();
    const a = await add('A', 0, 19);
    const x = await add('X', null, null, { manual: { includeInCompression: false } });
    const data = references.attachCompressionReferences(compact([a]), [a, x], [x.id], true);
    const parent = await scope.addCompressedSummaryRecord({ sourceRecordIds: [a.id, x.id], compressionData: data });
    await loadModule('../records/revision-chat-view.js', scope);
    const session = { recordId: parent.id, recordType: 'compressed', baseStructuredData: data, messages: [] };
    const prompt = scope.createRevisionPromptInput(session);
    assert.doesNotMatch(prompt.structuredSourceContent, /reference|excludedSourceIds/);
    assert.equal(JSON.parse(prompt.structuredSourceContent).segments.length, 1);
    const result = scope.parseRevisionResult(session, '{"segments":[{"sourceIndex":1,"plot":["revised A"]}]}');
    assert.equal(result.data.segments[1].sourceRecordId, x.id);
    assert.equal(result.data.segments[1].kind, 'reference');
    await scope.updateSummaryRecordContent(parent.id, 'revised', { compressionData: result.data, contentEdited: false });
    assert.equal(scope.getSummaryRecord(parent.id).compression.data.segments[1].kind, 'reference');
    assert.equal(scope.buildSummarySource(x), null);
});

test('manual regeneration is blocked before any source or LLM access', async () => {
    const { scope, add } = await setup();
    const record = await add('manual', 0, 19, { manual: { countsAsSummary: true } });
    scope.assertExtensionEnabled = () => {};
    await loadModule('../summary/summary-service.js', scope);
    await assert.rejects(scope.createSummaryRegenerationDraft(record.id), /직접 추가한 레코드/);
});

test('deleting a reference source invalidates its parent and releases preserved siblings', async () => {
    const { scope, add } = await setup();
    const a = await add('A', 0, 19);
    const x = await add('X', null, null, { manual: { includeInCompression: false } });
    const data = references.attachCompressionReferences(compact([a]), [a, x], [x.id], true);
    const parent = await scope.addCompressedSummaryRecord({ sourceRecordIds: [a.id, x.id], compressionData: data });
    await scope.deleteSummaryRecords([x.id]);
    assert.equal(scope.getSummaryRecord(parent.id), null);
    assert.equal(scope.getSummaryRecord(x.id), null);
    assert.equal(scope.getSummaryRecord(a.id).compressedBy, null);
});

test('range correction moves supplemental placement and rebuilds parent coverage from children', async () => {
    const { scope, add } = await setup();
    const a = await add('A', 0, 19);
    const b = await add('B', 20, 39, { manual: { countsAsSummary: false } });
    const x = await add('X', null, null, { manual: { includeInCompression: false }, afterRecordId: a.id });
    const data = references.attachCompressionReferences(compact([a, b]), [a, x, b], [x.id], true);
    const parent = await scope.addCompressedSummaryRecord({ sourceRecordIds: [a.id, x.id, b.id], compressionData: data });
    await scope.updateSummaryRecordRanges([
        { id: a.id, startId: 0, endId: 21 }, { id: b.id, startId: 22, endId: 41 },
        { id: parent.id, startId: 0, endId: 41 },
    ], { threshold: 10, delta: 2 });
    assert.equal(scope.getSummaryRecord(x.id).position, 21.5);
    assert.deepEqual(JSON.parse(JSON.stringify(scope.getSummaryRecord(parent.id).coverageRanges)), [{ startId: 0, endId: 21 }]);
    assert.equal(scope.getSummaryRecord(x.id).startId, null);
});

test('backup serialization and reloading preserve manual fields and reference sources', async () => {
    const { scope, context, add } = await setup();
    const a = await add('A', 0, 19);
    const x = await add('X', null, null, { manual: { includeInCompression: false } });
    const data = references.attachCompressionReferences(compact([a]), [a, x], [x.id], true);
    const parent = await scope.addCompressedSummaryRecord({ sourceRecordIds: [a.id, x.id], compressionData: data });
    const backupScope = { structuredClone, SillyTavern: scope.SillyTavern };
    await loadModule('../summary/chat-data-transfer.js', backupScope);
    const backup = backupScope.createCurrentChatBackup();
    const read = await backupScope.readChatBackup({ text: async () => JSON.stringify(backup) });
    context.chatMetadata = { sumi_chat_summarizer: read.data };
    assert.equal(scope.getSummaryRecord(x.id).manual.includeInCompression, false);
    assert.equal(scope.getSummaryRecord(parent.id).compression.data.segments[1].kind, 'reference');
});

test('a saved audit draft survives backup and edits the pinned original without breaking v3 links', async () => {
    const { scope, context, add } = await setup();
    const a = await add('Original scene', 0, 9);
    const b = await add('Other scene', 10, 19);
    const parent = await scope.addCompressedSummaryRecord({ sourceRecordIds: [a.id, b.id], compressionData: compact([a, b]) });
    await scope.updateSummaryRecordPinned(a.id, true);
    const audit = await loadModule('../records/audit-proposals.js', {
        ...scope, getAtlasProjection: () => ({ frontierId: 19 }), getAtlasCorrections: () => ({}), invalidateAtlasProjection() {},
    });
    await loadModule('../records/summary-audit.js', Object.assign(audit, { checkGenerationOwner() {} }));
    const session = audit.createAuditConversation();
    const block = { kind: 'records', entries: [scope.getSummaryRecord(a.id).content], entryIds: [a.id] };
    const editing = audit.createAuditEditing(session, [block]);
    const request = audit.buildAuditRequest({ content: block.entries[0], previewBlocks: [block] }, session, 'Shorten', scope.getSummaryRecord, editing);
    session.references = request.references;
    session.turns.push({ role: 'assistant', ...editing.parse('<proposals>[{"ref":"R1","action":"edit","fields":{"plot":["Scene"]}}]</proposals>') });
    await audit.saveAuditConversation({ store: context.chatMetadata.sumi_chat_summarizer }, session);
    const backup = await loadModule('../summary/chat-data-transfer.js', { ...history, structuredClone, SillyTavern: scope.SillyTavern });
    const serialized = JSON.stringify(backup.createCurrentChatBackup());
    const { data } = await backup.readChatBackup({ text: async () => serialized });
    context.chatMetadata = { sumi_chat_summarizer: data };
    const [restored] = audit.readAuditConversations({ store: data });
    await audit.applyAuditProposals({ store: data }, restored, restored.turns[0].proposals);
    const edited = scope.getSummaryRecord(a.id);
    assert.equal(edited.structuredSummary.data.plot[0], 'Scene');
    assert.equal(edited.pinned, true);
    assert.equal(edited.segmentedCompressedBy, parent.id);
    assert.equal(scope.getSummaryRecord(parent.id).compression.data.segments[0].sourceRecordId, a.id);
    assert.equal(edited.userEditedAt, null);
    assert.equal(data.records.find(r => r.id === a.id).structuredSummary.data.plot[0], 'Original scene');
    const exported = JSON.stringify(backup.createCurrentChatBackup());
    const broken = JSON.parse(exported);
    broken.data.auditHistory.groups[0].versions[0].parent = 999;
    await assert.rejects(backup.readChatBackup({ text: async () => JSON.stringify(broken) }), /버전 연결/);
    broken.data.auditHistory.groups[0].versions[0].parent = 0;
    broken.data.auditHistory.groups[0].versions[0].changes[0].values.memoryUpdates = {};
    await assert.rejects(backup.readChatBackup({ text: async () => JSON.stringify(broken) }), /변경 이력/);
    context.chatMetadata = { sumi_chat_summarizer: (await backup.readChatBackup({ text: async () => exported })).data };
    const owner = { store: context.chatMetadata.sumi_chat_summarizer };
    await audit.deleteAuditConversation(owner, restored.id);
    assert.equal(scope.getSummaryRecord(a.id).structuredSummary.data.plot[0], 'Scene');
    await audit.switchAuditVersion(owner, restored.id, 0);
    assert.equal(scope.getSummaryRecord(a.id).structuredSummary.data.plot[0], 'Original scene');
});

test('independent audit heads, branch checkout, manual field precedence, visibility and regeneration', async () => {
    const { context, scope, add } = await setup();
    const record = await add('30', 0, 10);
    const root = context.chatMetadata.sumi_chat_summarizer;
    const approve = (id, values, action = 'edit') => {
        root.auditHistory = history.appendAuditVersion(root.auditHistory, { id, turns: [{ text: id }] },
            [{ kind: 'records', id: record.id, action, ...(action === 'edit' && { values }) }], 10);
    };
    const go = (id, seq) => { root.auditHistory = history.checkoutAuditVersion(root.auditHistory, id, seq); };
    const read = () => scope.getSummaryRecord(record.id);
    const plot = () => read().structuredSummary.data.plot[0];
    approve('A', { plot: ['10'] });
    approve('B', { plot: ['5'] });
    go('A', 0);
    assert.equal(plot(), '5');
    go('B', 0);
    assert.equal(plot(), '30');
    go('A', 1);
    assert.equal(plot(), '10');
    const edit = async patch => {
        const current = read();
        await scope.updateSummaryRecordContent(record.id, current.content, { userEdit: true,
            structuredSummary: { ...current.structuredSummary, data: { ...current.structuredSummary.data, ...patch } } });
    };
    await edit({ title: 'manual' });
    go('A', 0);
    assert.equal(plot(), '30');
    go('A', 1);
    await edit({ plot: ['manual plot'] });
    go('B', 2);
    assert.equal(plot(), 'manual plot');
    approve('A', { plot: ['branch'] });
    assert.equal(plot(), 'branch');
    go('A', 1);
    approve('A', { title: 'alternate' });
    assert.deepEqual([...history.auditProjection(root.auditHistory).active].sort(), [1, 2, 4]);
    assert.equal(scope.getSummaryRecordIndex()[0].title, 'alternate');
    go('A', 3);
    assert.equal(scope.getSummaryRecordIndex()[0].title, 'manual');
    assert.equal(plot(), 'branch');
    approve('A', {}, 'hide');
    assert.equal(scope.getActiveSummaryRecords().length, 0);
    await scope.updateSummaryRecordLlmHidden(record.id, false);
    approve('B', {}, 'hide');
    assert.equal(scope.getSummaryRecordIndex()[0].llmHidden, true);
    go('B', 0);
    assert.equal(read().llmHidden, false);
    await scope.updateSummaryRecordContent(record.id, 'new', { structuredSummary: {
        version: 5, data: normalizeStructuredSummaryData({ plot: ['new'] }) } });
    assert.equal(plot(), 'new');
    go('A', 1);
    assert.equal(plot(), 'new');
});

test('atlas supplements keep chronological precedence without claiming message zero', () => {
    const original = getAtlasSourceRange({ startId: 10, endId: 19 });
    const supplement = getAtlasSourceRange({ startId: null, endId: null, position: 19.5 });
    assert.equal(supplement.startId, null);
    assert.equal(supplement.endId, null);
    assert.equal(formatAtlasSourceRange(supplement), '보충 기억');
    assert.equal(canApplyAtlasReplacement(original, supplement), true);
    assert.equal(canApplyAtlasReplacement(supplement, original), false);
});
