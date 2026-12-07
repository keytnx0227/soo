import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

async function setup() {
    let id = 0;
    let active;
    const owner = { store: {} };
    active = owner;
    const context = { saveMetadata: async () => {} };
    const source = (await readFile(new URL('../records/summary-audit.js', import.meta.url), 'utf8'))
        .replace(/^import[\s\S]*?from ['"][^'"]+['"];\s*/gm, '').replaceAll('export ', '');
    const api = {
        structuredClone, createId: prefix => `${prefix}-${++id}`,
        getStringHash: value => value,
        SillyTavern: { getContext: () => context },
        checkGenerationOwner(value) { if (value !== active) throw new Error('chat changed'); },
    };
    vm.runInNewContext(source, api);
    return { api, owner, context, switchChat: () => { active = { store: {} }; } };
}

test('audit archive keeps five recent unpinned conversations plus all pins', async () => {
    const { api, owner } = await setup();
    const sessions = [];
    for (let index = 0; index < 8; index++) {
        const session = api.createAuditConversation();
        session.turns.push({ role: 'user', text: `Question ${index}` });
        session.pinned = index < 2;
        sessions.push(session);
        await api.saveAuditConversation(owner, session);
    }
    const ids = () => Array.from(api.readAuditConversations(owner), item => item.id);
    assert.deepEqual(ids(), sessions.filter((_, index) => index !== 2).map(item => item.id));
    await api.saveAuditConversation(owner, { ...sessions[0], pinned: false });
    assert.deepEqual(ids(), [1, 4, 5, 6, 7, 0].map(index => sessions[index].id));
    await api.deleteAuditConversation(owner, sessions[1].id);
    assert.deepEqual(ids(), [4, 5, 6, 7, 0].map(index => sessions[index].id));
});

test('failed archive writes roll back and chat switches reject changes', async () => {
    const { api, owner, context, switchChat } = await setup();
    const session = { ...api.createAuditConversation(), turns: [{ role: 'user', text: 'A' }] };
    await api.saveAuditConversation(owner, session);
    context.saveMetadata = async () => { throw new Error('failed'); };
    await assert.rejects(api.saveAuditConversation(owner, { ...session, pinned: true }), /failed/);
    await assert.rejects(api.deleteAuditConversation(owner, session.id), /failed/);
    assert.equal(api.readAuditConversations(owner)[0].pinned, false);
    switchChat();
    await assert.rejects(api.deleteAuditConversation(owner, session.id), /chat changed/);
    assert.ok(owner.store.summaryAuditConversations.length);
});

test('audit reference keys stay attached to editable records across changed output order', async () => {
    const { api } = await setup();
    const session = api.createAuditConversation();
    const preview = (entries, ids) => ({
        content: entries.join('\n\n'),
        previewBlocks: [
            { kind: 'records', name: 'Records', prefix: '', suffix: '', entries, entryIds: ids, entryLabels: ids },
            { kind: 'people', name: 'People', prefix: '', suffix: '', entries: ['Atlas facts'], entryIds: ['a'] },
        ],
    });
    const isStored = id => ['a', 'b', 'c'].includes(id);
    const first = api.buildAuditRequest(preview(['Record A', 'Record B', 'Compact piece'], ['a', 'b', 'compact:p:c']), session, 'Find overlap', isStored);
    assert.deepEqual(Array.from(first.available), ['R1', 'R2']);
    assert.match(first.prompt, /"entries":\[\{"reference":"R1","text":"Record A"\},\{"reference":"R2","text":"Record B"\},\{"text":"Compact piece"\}\]/);
    assert.match(first.prompt, /\{"text":"Atlas facts"\}/);
    assert.doesNotMatch(first.prompt, /compact:p:c/);
    const next = api.buildAuditRequest(preview(['New record C', 'Record A'], ['c', 'a']),
        { ...session, references: first.references, fingerprint: first.fingerprint, turns: [{ role: 'assistant', text: 'Check [R2]' }] },
        'Keep A', isStored);
    assert.equal(next.changed, true);
    assert.deepEqual(Array.from(next.available), ['R3', 'R1']);
    assert.match(next.prompt, /"reference":"R1","text":"Record A"/);
    assert.match(next.prompt, /Check \[R2\]/);
    assert.match(next.prompt, /latest user request\nKeep A/i);
});
