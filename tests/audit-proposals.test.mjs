import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

const source = (await readFile(new URL('../records/audit-proposals.js', import.meta.url), 'utf8'))
    .replace(/^import .*;$/gm, '').replaceAll('export ', '');
const recordBlock = { kind: 'records', entryIds: ['r'], entryLabels: ['#1'] };
const atlasBlock = { kind: 'items', entryIds: ['i'], entryLabels: ['Pendant'] };
const answer = (...items) => 'Review\n<proposals>' + JSON.stringify(items) + '</proposals>';
const edit = (ref, fields) => ({ ref, fields, action: 'edit' });

test('comparison highlights only added and removed words, including multiline and long entries', async () => {
    const diff = (await readFile(new URL('../records/audit-comparison.js', import.meta.url), 'utf8'))
        .replace(/^import .*;$/gm, '').replaceAll('export ', '');
    const scope = {};
    vm.runInNewContext(diff, scope);
    const changes = (...texts) => Array.from(scope.changedRanges(...texts), (ranges, i) =>
        Array.from(ranges, ([start, end]) => texts[i].slice(start, end)));
    assert.deepEqual(changes('A blue gem in her hand.', 'A green gem in her bag.'), [['blue', 'hand'], ['green', 'bag']]);
    assert.deepEqual(changes('약속\n만남\n재회', '약속\n재회'), [['만남'], []]);
    assert.deepEqual(changes('A B', 'A new B'), [[], ['new']]);
    assert.deepEqual(changes('Same.', 'Same.'), [[], []]);
    assert.deepEqual(changes('All gone', ''), [['All gone'], []]);
    const long = 'a '.repeat(2000);
    assert.deepEqual(changes('start ' + long + 'end', 'start ' + 'b '.repeat(2000) + 'end')[0], [long.trim()]);
});

function setup() {
    const record = { id: 'r', content: 'A met B\nA: "Hi"', structuredSummary: { data: {
        plot: ['A met B'], quotes: [{ speaker: 'A', text: 'Hi' }], memoryUpdates: { items: ['original'] }, tags: ['tag'],
    } } };
    const item = { id: 'i', facts: ['gold', 'gift'], functions: ['secret'] };
    const corrections = { items: { i: { fields: { facts: { locked: true }, name: { value: 'Pendant' } } } } };
    const writes = [];
    const api = {
        getStringHash: s => s, getTokenCount: s => s.length, getAtlasProjection: () => ({ items: [item], frontierId: 99 }),
        getAtlasCorrections: () => corrections, getAtlasEntityCorrection: (kind, id) => corrections[kind]?.[id] ?? null,
        getSummaryRecord: id => id === 'r' ? record : null, getSummaryRecordsByIds: () => [record],
        updateSummaryRecordContent: (...args) => writes.push(args),
        saveAtlasEntityCorrection: (...args) => writes.push(args),
        setAtlasEntityLlmHidden: (kind, id, hidden) => { item.llmHidden = hidden; },
    };
    vm.runInNewContext(source, api);
    const editor = api.createAuditEditing({ turns: [] }, [recordBlock, atlasBlock]);
    editor.entry(recordBlock, 0, record.content, 'R1');
    editor.entry(atlasBlock, 0, 'Pendant: gold; gift');
    return { record, item, editor, api, writes };
}

test('audit proposals change only requested fields after approval and preserve locks and metadata', async () => {
    const { editor, api, writes } = setup();
    const { text, proposals } = editor.parse(answer(edit('R1', { quotes: ['A: Hello: again'] }), edit('A1', { facts: ['gold gift'] })));
    assert.equal(text, 'Review');
    assert.equal(writes.length, 0);
    for (const p of proposals) await api.applyAuditProposal(p);
    assert.equal(writes.length, 2);
    const options = writes[0][2];
    assert.equal(options.userEdit, true);
    assert.equal(options.structuredSummary.data.quotes[0].text, 'Hello: again');
    assert.deepEqual(options.structuredSummary.data.memoryUpdates.items, ['original']);
    assert.deepEqual(options.structuredSummary.data.tags, ['tag']);
    assert.equal(writes[1][2].facts.locked, true);
    assert.equal(writes[1][2].facts.appliedThroughId, 99);
    assert.equal(writes[1][2].name.value, 'Pendant');
});

test('reject invalid, unrendered, duplicate, synthetic and stale changes', async () => {
    const { editor, api, writes, record, item } = setup();
    assert.ok(editor.parse('text <proposals>[').warning);
    for (const attempt of [edit('R1', { plot: [] }), edit('R1', { memoryUpdates: {} }), edit('R1', { plot: 'oops' }),
        edit('A1', { functions: ['leaked'] }), { ref: 'A1', action: 'delete' }, { ref: 'R1', action: 'show' },
        { ref: 'R99', action: 'hide' }, { ref: 'R1', action: 'hide', applied: true }]) {
        assert.equal(editor.parse(answer(attempt)).proposals.length, 0);
    }
    const hide = { ref: 'R1', action: 'hide' };
    assert.equal(editor.parse(answer(hide, hide)).proposals.length, 0);
    assert.equal(editor.entry(recordBlock, 0, 'compact').reference, undefined);
    record.content = 'changed';
    item.facts = ['different'];
    const result = editor.parse(answer(hide, edit('A1', { facts: ['gold gift'] })));
    assert.equal(result.proposals.length, 2);
    for (const p of result.proposals) await assert.rejects(api.applyAuditProposal(p), /원본/);
    assert.equal(writes.length, 0);
});

test('only previously approved hidden targets can be shown, without sending hidden body', async () => {
    const { api, item, editor } = setup();
    const turn = editor.parse(answer({ ref: 'A1', action: 'hide' }));
    await api.applyAuditProposal(turn.proposals[0]);
    assert.equal(item.llmHidden, true);
    turn.proposals[0].applied = true;
    const next = api.createAuditEditing({ turns: [turn], atlasReferences: editor.refs });
    assert.doesNotMatch(next.instructions(), /gold|secret/);
    assert.equal(next.parse(answer(edit('A1', { facts: ['changed'] }))).proposals.length, 0);
    await api.applyAuditProposal(next.parse(answer({ ref: 'A1', action: 'show' })).proposals[0]);
    assert.equal(item.llmHidden, false);
});
