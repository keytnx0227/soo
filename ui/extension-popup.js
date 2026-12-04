import { Popup as HostPopup, PopupUtils, POPUP_TYPE } from '../../../../../scripts/popup.js';
import { isLegacyAppearance } from './appearance.js';

export { POPUP_TYPE, POPUP_RESULT } from '../../../../../scripts/popup.js';

export class Popup extends HostPopup {
    constructor(content, type, ...args) {
        super(content, type, ...args);
        if (isLegacyAppearance()) return;
        this.dlg.classList.add('stsm-dialog-shell');
        if (type === POPUP_TYPE.CONFIRM || type === POPUP_TYPE.INPUT) {
            this.dlg.classList.add('stsm-dialog-decision');
        }
    }

    static show = {
        async confirm(header, text, options) {
            const popup = new Popup(PopupUtils.BuildTextWithHeader(header, text), POPUP_TYPE.CONFIRM, null, options);
            const result = await popup.show();
            if (typeof result === 'string' || typeof result === 'boolean') {
                throw new Error('A confirmation popup must return a numeric result or null.');
            }
            return result;
        },
        async input(header, text, defaultValue = '', options) {
            const popup = new Popup(PopupUtils.BuildTextWithHeader(header, text), POPUP_TYPE.INPUT, defaultValue, options);
            const result = await popup.show();
            if (result === '') return '';
            return result ? String(result) : null;
        },
    };
}
