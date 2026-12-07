import { readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import vm from 'node:vm';

test('extension dialogs apply the shared skin and retain host confirmation and input results', async () => {
    const instances = [];
    const types = { TEXT: 1, CONFIRM: 2, INPUT: 3 };
    let nextResult;
    let legacy = false;
    class HostPopup {
        constructor(...args) {
            this.args = args;
            this.dlg = { classList: new Set() };
            instances.push(this);
        }
        async show() { return nextResult; }
    }
    const source = (await readFile(new URL('../ui/extension-popup.js', import.meta.url), 'utf8'))
        .replace(/^(?:import |export \{).*\r?\n/gm, '').replace('export class', 'class');
    const Popup = vm.runInNewContext(source + '\nPopup;', {
        HostPopup,
        PopupUtils: { BuildTextWithHeader: (header, text) => ({ header, text }) },
        POPUP_TYPE: types,
        isLegacyAppearance: () => legacy,
    });

    const content = {};
    const options = { onClosing: () => false };
    const readOnly = new Popup(content, types.TEXT, '', options);
    assert.deepEqual(readOnly.args, [content, types.TEXT, '', options]);
    assert.deepEqual([...readOnly.dlg.classList], ['stsm-dialog-shell']);

    nextResult = 1;
    assert.equal(await Popup.show.confirm('Header', 'Body', options), 1);
    assert.deepEqual(instances.at(-1).args, [{ header: 'Header', text: 'Body' }, types.CONFIRM, null, options]);
    assert.deepEqual([...instances.at(-1).dlg.classList], ['stsm-dialog-shell', 'stsm-dialog-decision']);
    nextResult = null;
    assert.equal(await Popup.show.confirm('Header'), null);
    assert.equal(await Popup.show.input('Name'), null);
    nextResult = '';
    assert.equal(await Popup.show.input('Name'), '');
    nextResult = 'edited';
    assert.equal(await Popup.show.input('Name', null, 'previous'), 'edited');
    assert.equal(instances.at(-1).args[2], 'previous');
    legacy = true;
    const oldConfirmation = new Popup(content, types.CONFIRM, '', options);
    assert.deepEqual([...oldConfirmation.dlg.classList], []);
});
