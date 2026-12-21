import { readFile, mkdir } from 'node:fs/promises';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';

const moduleName = process.argv.find(value => value.startsWith('--playwright-module='))?.split('=').slice(1).join('=') || 'playwright';
const { chromium } = await import(moduleName);
const root = new URL('../', import.meta.url);
const hostPublic = process.argv.includes('--with-st-host') ? new URL('../../../../../public/', import.meta.url) : null;
const sources = {};
for (const name of [
    'core/utils.js', 'summary/record-placement.js', 'summary/summary-record-template.js',
    'summary/summary-format.js', 'memory/people-feelings.js', 'memory/people-feelings-view.js',
    'records/structured-editor-order.js', 'records/structured-summary-editor.js', 'records/records-view.js',
    'records/summary-combined-reading-view.js',
    'records/range-deletion-view.js',
    'records/summary-audit.js', 'records/summary-audit-view.js', 'records/audit-proposals.js', 'records/audit-comparison.js',
    'records/audit-history.js', 'records/audit-history-view.js', 'records/audit-token-preview.js',
    'records/manual-record-view.js', 'memory/atlas-manual-editor.js', 'memory/atlas-editor.js', 'ui/popup-template.js',
    'ui/legacy-popup-layout.js', 'ui/appearance.js',
    'summary/compression-view.js',
    'summary/range-utils.js', 'records/manual-record-settings.js', 'records/manual-atlas-draft.js', 'records/manual-atlas-view.js',
    'records/record-memory-updates-view.js', 'summary/context-block-composer.js', 'ui/section-tooltip.js',
    'memory/atlas-source-record.js', 'memory/atlas-entity-id.js', 'memory/atlas-projection-service.js', 'memory/atlas-corrections.js',
    'memory/people-memory.js', 'memory/item-memory.js', 'memory/commitment-memory.js', 'memory/event-memory.js', 'memory/world-memory.js',
    'records/manual-author-engine.js', 'records/manual-author-view.js',
    'records/generation-conversation.js', 'records/generation-conversation-view.js',
    'memory/conversation-view.js',
    'memory/perception-memory.js', 'memory/perception-memory-view.js',
    'memory/atlas-layer-order.js', 'memory/atlas-anchor-transaction.js', 'memory/atlas-metadata.js',
    'memory/atlas-review-service.js', 'memory/atlas-review-view.js', 'memory/atlas-review-draft-editor.js',
    'memory/atlas-fullscreen-view.js', 'translation/atlas-translation-service.js', 'ui/token-usage-view.js',
    'ui/section-navigation.js', 'ui/extension-status-view.js', 'records/coverage-map-view.js', 'records/chat-message-view.js',
    'summary/compression-template-view.js',
]) sources[name] = await readFile(new URL(name, root), 'utf8');
const css = await readFile(new URL('style.css', root), 'utf8');
const legacyCss = await readFile(new URL('style-legacy.css', root), 'utf8');
const output = new URL('personal-notes/manual-record-ui/', root);
const sourcePalettes = {
    light: ['00105b', '6061b6', 'c9b5e0', 'fcf9ec'],
    rose: ['fff8ea', '9e7676', '815b5b', '594545'],
    blue: ['f9f7f7', 'dbe2ef', '3f72af', '112d4e'],
    dark: ['131b2b', '2f4a63', '5b91a3', 'cfeae0'],
    iris: ['2c3639', '3f4e4f', 'a27b5c', 'dcd7c9'],
    'rose-mist': ['fbefef', 'ffe2e2', 'f5cbcb', 'c5b3d3'],
    linen: ['ebe2cc', 'ded6c1', 'cfc6b1', 'b7b09e'],
    'blue-candy': ['8eb9ff', 'f1effb', 'f9dce3', 'fff4f4'],
};
const lightPalettesWithNeutralInk = ['rose-mist', 'linen', 'blue-candy'];
const darkThemes = ['dark', 'iris', 'night-pop', 'graphite'];
const themes = ['light', 'classic-blue', 'sage', 'rose', 'blue', ...lightPalettesWithNeutralInk, ...darkThemes];
await mkdir(output, { recursive: true });
const browser = await chromium.launch({ headless: true, channel: 'msedge' });
async function auditControlContrast(dialog) {
    return dialog.evaluate(surface => {
        const ctx = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
        const pixel = () => ctx.getImageData(0, 0, 1, 1).data;
        const draw = color => { ctx.fillStyle = color; ctx.fillRect(0, 0, 1, 1); };
        const luminance = pixels => [0.2126, 0.7152, 0.0722].reduce((total, weight, index) => {
            const value = pixels[index] / 255;
            return total + weight * (value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4);
        }, 0);
        return [...surface.querySelectorAll('button, .popup-button, select, textarea, input[type="text"], input[type="number"]')]
            .filter(el => el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })
                && !el.matches(':disabled, [aria-disabled="true"]'))
            .flatMap(el => {
                const backgrounds = [];
                for (let current = el; current; current = current.parentElement) {
                    backgrounds.unshift(getComputedStyle(current).backgroundColor);
                    if (current === surface) break;
                }
                ctx.clearRect(0, 0, 1, 1);
                backgrounds.forEach(draw);
                const bg = luminance(pixel());
                draw(getComputedStyle(el).color);
                const fg = luminance(pixel());
                const ratio = (Math.max(fg, bg) + 0.05) / (Math.min(fg, bg) + 0.05);
                const text = el.textContent.trim();
                const usesBlueCandyAccent = document.documentElement.dataset.stsmTheme === 'blue-candy'
                    && el.matches('#stsm-summarize, .stsm-dialog-decision .popup-button-ok');
                // The requested pastel fill keeps its existing white action text.
                const minimum = usesBlueCandyAccent ? 2.9 : text || el.matches('input, textarea') ? 4.5 : 3;
                if (ratio + 0.01 >= minimum) return [];
                return [{ id: el.id, label: text || el.getAttribute('aria-label') || el.getAttribute('placeholder'),
                    ratio: Number(ratio.toFixed(2)) }];
            });
    });
}
async function checkCompactActions(controls, { min = 28, max = 34, maxWidth = Infinity, sameRow = false } = {}) {
    const sizes = await controls.evaluateAll(buttons => buttons.map(el => {
        const { height, width, top, bottom } = el.getBoundingClientRect();
        const line = document.createRange();
        line.selectNodeContents(el);
        const content = line.getBoundingClientRect();
        return { label: el.textContent.trim() || el.getAttribute('aria-label'), height, width, top,
            overflow: el.scrollWidth - el.clientWidth, clipped: content.bottom > bottom + 1 };
    }));
    assert.ok(sizes.length > 0);
    assert.ok(sizes.every(size => size.height >= min && size.height <= max && size.width <= maxWidth
        && size.overflow <= 1 && !size.clipped), JSON.stringify(sizes));
    if (sameRow) assert.ok(sizes.every(size => Math.abs(size.top - sizes[0].top) <= 2), JSON.stringify(sizes));
}
try {
    for (const width of [360, 390, 1000]) {
        const page = await browser.newPage({ viewport: { width, height: 850 } });
        const errors = [];
        page.on('pageerror', error => { errors.push(error.message); console.error(error.message); });
        await page.route('http://stsm.test/', route => route.fulfill({
            contentType: 'text/html',
            body: '<html lang="ko"><body><main id="test-root"></main></body></html>',
        }));
        await page.route('http://stsm.test/assets/PretendardVariable.woff2', route => route.fulfill({
            path: fileURLToPath(new URL('assets/PretendardVariable.woff2', root)),
        }));
        if (hostPublic) await page.route(/^http:\/\/stsm\.test\/(?:css|webfonts)\/[\w.-]+$/, route => {
            return route.fulfill({ path: fileURLToPath(new URL(new URL(route.request().url()).pathname.slice(1), hostPublic)) });
        });
        await page.goto('http://stsm.test/');
        if (hostPublic) {
            for (const file of ['fontawesome.min.css', 'solid.min.css']) await page.addStyleTag({ url: `/css/${file}` });
        }
        await page.addStyleTag({ content: `
            * { box-sizing: border-box; } body { margin: 0; padding: 12px; font: 14px Arial, sans-serif; color: #333; background: #f6f6f7; }
            :root { --SmartThemeBodyColor:#333; --SmartThemeBorderColor:#d4d4d8; --SmartThemeQuoteColor:#bf4670; }
            .text_pole { border:1px solid #ccc; border-radius:5px; background:white; color:inherit; padding:6px; font:inherit; }
            .menu_button { border:1px solid #ccc; border-radius:4px; background:white; padding:5px; color:inherit; cursor:pointer; }
            .menu_button:where([data-atlas-add]) { width: 30px; }
            .stsm-atlas-review-history-delete { width: 30px; }
            .test-popup { position: static; max-width: none; width: min(100%, 780px); margin: 0 auto; padding: 10px; background: #fafafa; border: 1px solid #ccc; }
            .test-popup:not([hidden]):has(:is(.stsm-summary-combined-preview, .stsm-summary-audit, .stsm-audit-reader)),
            .test-popup:has(:is(.stsm-summary-combined-preview, .stsm-summary-audit, .stsm-audit-reader)) .popup-body {
                display: flex;
                flex-direction: column;
            }
            .test-popup:has(:is(.stsm-summary-combined-preview, .stsm-audit-reader)) .popup-body { flex: 1; overflow: hidden; }
            .test-popup:has(.stsm-summary-audit) .popup-body { height: min(72dvh, 660px); }
            button { font:inherit; } textarea { resize:vertical; } [hidden] { display:none; }
        ` });
        await page.addStyleTag({ content: css });
        await page.evaluate(({ sources }) => {
            const load = (name, exports, scope = {}) => new Function(...Object.keys(scope),
                sources[name].replace(/^import[\s\S]*?from ['"][^'"]+['"];\s*/gm, '').replaceAll('export ', '')
                + `\nreturn {${exports.join(',')}};`)(...Object.values(scope));
            const scope = { ...load('core/utils.js', ['escapeHtml', 'createId']), ...load('summary/record-placement.js', ['hasMessageRange', 'recordRangeLabel', 'recordSelectionLabel', 'recordPosition', 'compareRecordPosition', 'rangeAwareTemplate', 'positionAfter']) };
            Object.assign(scope, load('memory/people-feelings.js', ['normalizeFeelings', 'formatFeelings']));
            Object.assign(scope, load('summary/summary-record-template.js', ['DEFAULT_SUMMARY_CONTENT_TEMPLATE', 'renderSummaryContentTemplate'], scope));
            Object.assign(scope, load('summary/summary-format.js', ['SUMMARY_FORMAT_VERSION', 'SUMMARY_SECTION_DESCRIPTIONS', 'DEFAULT_SUMMARY_SECTIONS', 'DEFAULT_MEMORY_SECTIONS', 'normalizeStructuredSummaryData', 'renderStructuredSummary', 'buildSummaryJsonContract', 'parseStructuredSummaryResponse'], scope));
            Object.assign(scope, load('records/structured-editor-order.js', ['moveEditorItem', 'refreshEditorOrderControls']));
            Object.assign(scope, load('memory/people-feelings-view.js', ['handleFeelingEditorClick', 'readFeelingEditor', 'renderFeelingEditor'], scope));
            const context = { chat: Array.from({ length: 200 }, () => ({})), chatMetadata: {}, saveMetadata: async () => {}, eventSource: { emit: async () => {} }, eventTypes: { GENERATION_STOPPED: 'stopped' } };
            const settings = { summarization: { outputLanguage: 'source', compressionGroupSize: 3,
                contextBlocks: [{ kind: 'people', enabled: true, entryTemplate: '{{sumiPersonName}}: {{sumiPersonRole}}\n{{sumiPersonAppearance}}' }],
            } };
            const records = [{ id: 'a', startId: 0, endId: 19 }, { id: 'x', startId: null, endId: null, position: 19.5, manual: { includeInCompression: false } }, { id: 'b', startId: 20, endId: 39 }];
            records[0].structuredSummary = { data: { plot: ['오래된 약속과 만남의 기록'], memoryUpdates: { people: { created: [{ sourceId: 'existing-person', name: '기존 인물', role: '여행자' }] } } } };
            window.toastr = { error: value => { window.lastError = value; }, info: value => { window.lastInfo = value; }, success() {} };
            window.SillyTavern = { getContext: () => context };
            class Popup {
                static show = { confirm: async () => !window.cancelConfirm };
                constructor(form, type, value, options) { this.form = form; this.type = type; this.options = options; }
                show() {
                    this.parent = document.querySelector('.test-popup:last-child');
                    if (this.parent) this.parent.hidden = true;
                    const host = document.createElement('dialog');
                    host.open = true;
                    host.className = 'popup stsm-dialog-shell test-popup';
                    host.classList.toggle('stsm-dialog-decision', this.type === 1);
                    const body = document.createElement('div');
                    body.className = 'popup-body';
                    const content = document.createElement('div');
                    content.className = 'popup-content';
                    content.append(this.form);
                    const footer = document.createElement('div');
                    footer.className = 'popup-controls';
                    const submit = document.createElement('button');
                    submit.className = 'test-submit menu_button popup-button popup-button-ok'; submit.textContent = this.options.okButton;
                    const cancel = document.createElement('button');
                    cancel.className = 'test-cancel menu_button popup-button popup-button-cancel'; cancel.textContent = this.options.cancelButton || '취소';
                    footer.append(submit, cancel);
                    body.append(content, footer);
                    host.append(body);
                    document.querySelector('#test-root').append(host);
                    return new Promise(resolve => {
                        const close = async result => {
                            this.result = result;
                            if (this.options.onClosing && !await this.options.onClosing(this)) return;
                            host.remove(); if (this.parent) this.parent.hidden = false;
                            resolve(result);
                        };
                        submit.onclick = () => close(1); cancel.onclick = () => close(0);
                        if (this.form.matches('.stsm-memory-chat')) this.options.onOpen?.();
                    });
                }
            }
            Object.assign(scope, {
                Popup, POPUP_TYPE: { CONFIRM: 1 }, POPUP_RESULT: { AFFIRMATIVE: 1 },
                getVisualTheme: () => document.documentElement.dataset.stsmTheme || localStorage.getItem('stsm.visual-theme') || 'light',
                applyVisualTheme: async theme => {
                    document.documentElement.dataset.stsmTheme = theme;
                    localStorage.setItem('stsm.visual-theme', theme);
                    return true;
                },
                isLegacyAppearance: () => document.documentElement.dataset.stsmTheme === 'legacy',
                getSettings: () => settings, getExtensionState: () => ({}),
                getSummaryRecordIndex: () => records,
                getSummaryRecord: id => records.find(record => record.id === id),
                getSummaryRecords: () => records, filterLlmVisibleSummaryRecords: records => records,
                getManualAtlasEntries: () => [], getAtlasCorrections: () => ({}), getAtlasReviewRecords: () => [], getAtlasLayerOrders: () => ({}),
                SUMMARY_CONTEXT_BLOCK_KINDS: { RECORDS: 'records', PEOPLE: 'people', ITEMS: 'items', EVENTS: 'events', COMMITMENTS: 'commitments', WORLD: 'world', PERCEPTIONS: 'perceptions' },
                addSummaryRecord: async record => { window.savedRecord = record; return record; },
                updateSummaryRecordContent: async (id, content, options) => { window.editedRecord = { id, ...options }; return window.editedRecord; },
                validateSummaryRange: (start, end) => {
                    if (!start.trim() || !end.trim() || +start > +end || +end >= context.chat.length) throw new Error('invalid range');
                    return { start: +start, end: +end };
                },
            });
            Object.assign(scope, load('summary/range-utils.js', ['getCoveredRanges', 'getCoverageSegments', 'formatRanges'], scope));
            Object.assign(scope, load('records/manual-record-settings.js', ['renderManualRecordSettings', 'bindManualRecordSettings', 'renderManualInfo'], scope));
            Object.assign(scope, load('memory/atlas-source-record.js', ['canApplyAtlasReplacement', 'compareAtlasSourceRecords', 'getAtlasSourceRange', 'formatAtlasSourceRange'], scope));
            Object.assign(scope, load('memory/atlas-entity-id.js', ['getCreatedAtlasEntityId', 'createStableAtlasEntityId'], scope));
            for (const [file, name] of [['people', 'People'], ['item', 'Item'], ['commitment', 'Commitment'], ['event', 'Event'], ['world', 'World'], ['perception', 'Perception']]) {
                Object.assign(scope, load(`memory/${file}-memory.js`, [`derive${name}Atlas`], scope));
            }
            Object.assign(scope, load('memory/atlas-corrections.js', ['applyAtlasCorrections'], scope));
            Object.assign(scope, load('memory/atlas-layer-order.js', ['ATLAS_LAYER_CATEGORIES', 'buildAtlasLayers', 'resolveAtlasLayerOrder', 'reanchorAtlasLayers'], scope));
            Object.assign(scope, load('memory/atlas-anchor-transaction.js', ['captureAtlasAnchors'], scope));
            Object.assign(scope, load('memory/atlas-metadata.js', ['getManualAtlasEntries', 'getAtlasCorrections', 'getAtlasReviewRecords', 'addManualAtlasEntry', 'updateManualAtlasEntry', 'deleteManualAtlasEntry', 'setAtlasEntityExcluded', 'setAtlasEntityLlmHidden', 'setPerceptionPinned', 'getAtlasTranslations', 'getAtlasTranslation', 'saveAtlasTranslation'], scope));
            Object.assign(scope, load('memory/atlas-projection-service.js', ['getAtlasProjection', 'invalidateAtlasProjection'], scope));
            window.addEventListener('stsm:atlas-changed', () => scope.invalidateAtlasProjection());
            Object.assign(scope, load('summary/context-block-composer.js', ['buildRenderedBlocks'], scope));
            Object.assign(scope, load('records/record-memory-updates-view.js', ['renderRecordMemoryUpdateDetails'], scope));
            Object.assign(scope, load('records/manual-atlas-draft.js', ['atlasUpdateEditorInitial', 'createManualAtlasUpdate', 'collectManualAtlasUpdates'], scope));
            Object.assign(scope, load('memory/atlas-manual-editor.js', ['showManualAtlasEntryEditor'], scope));
            Object.assign(scope, {
                getTokenCount: text => Math.ceil(text.length / 4),
                getStringHash: text => text, assertExtensionEnabled() {},
                translate: async text => `번역 결과: ${text}`,
                beginOperation: () => Symbol(), endOperation() {},
                buildSummaryContextDetails: () => ({ enabled: true, blocks: [{ kind: 'perceptions', enabled: true, outputTokenCount: 30, budget: Infinity }] }),
            });
            settings.translation = { provider: 'mock', targetLanguage: 'ko' };
            Object.assign(scope, load('translation/atlas-translation-service.js', ['getValidAtlasTranslation', 'translateAtlasEntity'], scope));
            Object.assign(scope, load('ui/token-usage-view.js', ['bindRecordSectionBreakdown', 'renderTokenUsageBar'], scope));
            Object.assign(scope, load('memory/perception-memory-view.js', ['showPerceptionUpdateEditor', 'renderPerceptionMemory', 'bindPerceptionMemoryView'], scope));
            Object.assign(scope, load('memory/atlas-fullscreen-view.js', ['bindAtlasFullscreenView'], {
                ...scope, bindManualAtlasEntryButtons() {},
                bindPeopleMemoryView() {}, renderPeopleMemory() {}, bindItemMemoryView() {}, renderItemMemory() {},
                bindCommitmentMemoryView() {}, renderCommitmentMemory() {}, bindEventMemoryView() {}, renderEventMemory() {},
                bindWorldMemoryView() {}, renderWorldMemory() {},
            }));
            Object.assign(scope, load('records/manual-atlas-view.js', ['openManualAtlasManager'], scope));
            Object.assign(scope, load('records/structured-summary-editor.js', ['renderEditor', 'bindEditorActions', 'collectEditorData', 'openStructuredSummaryEditor'], scope));
            Object.assign(scope, load('records/manual-author-engine.js', ['composeAuthorPrompt', 'parseAuthorDraft', 'authorEntries'], scope));
            Object.assign(scope, {
                beginOperation: () => Symbol(), endOperation() {},
                getTokenCountAsync: async prompt => Math.ceil(prompt.length / 4),
                buildSummaryPrompt: async chunk => { window.lastSourceCount = chunk.messages.length; return 'CUSTOM PRESET'; },
                createSummaryChunks: (chat, startId, endId) => [{ startId, endId, messages: chat.slice(startId, endId + 1) }],
                generateSummary: async (prompt, options) => {
                    window.authorCalls = (window.authorCalls || 0) + 1;
                    window.authorPrompt = prompt; window.authorOutput = options.maxTokens;
                    if (window.failAuthor) throw new Error('mock request failed');
                    if (window.deferAuthor) return await new Promise(resolve => { window.finishAuthor = resolve; });
                    if (window.invalidAuthor) return 'invalid json';
                    if (prompt.includes('Current response mode: DRAFT WRITING')) return JSON.stringify({ title: '함께 작성한 기억', plot: ['옛 수동 요약을 구조화한 내용'], quotes: [{ speaker: 'A', text: '꽃처럼 부드러운 말' }], memoryUpdates: { people: { created: [{ name: '새 인물' }] } } });
                    return '대사는 보존하고 사건과 감정을 나눠보면 좋겠어요.';
                },
            });
            Object.assign(scope, load('records/manual-author-view.js', ['openManualAuthor'], scope));
            window.openEdit = () => {
                records[1].type = 'summary';
                records[1].structuredSummary = { data: { title: '보충 기록', plot: ['보존할 내용'] } };
                void scope.openStructuredSummaryEditor('x');
            };
            window.currentAtlas = () => scope.getAtlasProjection();
            const manual = load('records/manual-record-view.js', ['openManualRecordEditor', 'bindManualRecordView'], scope);
            window.openManual = () => { void manual.openManualRecordEditor(); };
            Object.assign(scope, load('ui/legacy-popup-layout.js', ['renderLegacyOpening']));
            const popupTemplate = load('ui/popup-template.js', ['buildPopup', 'renderRecordSearchControls'], scope);
            window.renderLegacyFixture = () => popupTemplate.buildPopup({ theme: 'legacy' }).outerHTML;
            const fullscreenRecords = Array.from({ length: 14 }, (_, index) => ({
                id: `fullscreen-${index}`, type: 'summary', startId: index * 5, endId: index * 5 + 4,
                content: '정원에서 두 사람은 다시 만났다. 상처를 주는 말 대신 서로에게 부드럽게 말하기로 약속했다.\n\n“이번에는 먼저 알려줄게.”',
                ...(index >= 12 ? { compressedBy: 'parent-record' } : {}),
            }));
            const { bindRecordsView } = load('records/records-view.js', ['bindRecordsView'], {
                ...scope, ...popupTemplate,
                getSummaryRecords: () => fullscreenRecords,
                getSummaryRecordSourceStatuses: () => new Map([[fullscreenRecords[11].id, { state: 'stale' }]]),
                SOURCE_STATES: { STALE: 'stale' },
                subscribeExtensionState: () => () => {},
                renderRecordMemoryUpdateBadge: () => '', renderRecordTagSummary: () => '',
                renderExtensionControls() {}, bindManualRecordView() {},
            });
            window.openFullscreenRecords = () => {
                const root = popupTemplate.buildPopup();
                const unbind = bindRecordsView(root, () => {});
                root.querySelector('#stsm-records-fullscreen').click();
                unbind();
            };
            const world = { id: 'world-ui-fixture', keys: ['서쪽 항구', '안개'], content: '안개가 걷히면 서쪽 항구의 등대가 보인다.\n등대에는 첫 배가 오기 전부터 불이 켜진다.' };
            const person = { id: 'person-ui-fixture', name: '등대지기', aliases: ['항구의 파수꾼'], role: '등대를 지키는 인물',
                relationships: [{ targetId: 'sailor', targetName: '항해사', relationship: ['먼 바다에서 돌아올 때마다 서로 안부를 전한다.'] }] };
            const editorScope = { ...scope,
                getManualAtlasEntries: category => category === 'people' ? [person] : [world],
                getAtlasProjection: () => ({ world: [world], people: [person], frontierId: 24 }),
                getAtlasEntityCorrection: () => null,
                updateManualAtlasEntry: async (_category, _id, value) => { window.savedAtlasFixture = value; },
            };
            const manualWorld = load('memory/atlas-manual-editor.js', ['showManualAtlasEntryEditor'], editorScope);
            const atlasWorld = load('memory/atlas-editor.js', ['showAtlasEditor'], editorScope);
            window.openWorldEditor = (manual = true) => {
                void (manual ? manualWorld.showManualAtlasEntryEditor('world', world.id) : atlasWorld.showAtlasEditor('world', world.id))
                    .catch(error => { window.worldEditorError = error.message; });
            };
            window.openPersonEditor = () => {
                void manualWorld.showManualAtlasEntryEditor('people', person.id);
            };
            window.mountThemePreview = () => {
                const root = popupTemplate.buildPopup();
                root.querySelector('#stsm-extension-enabled').checked = true;
                root.querySelector('#stsm-status-total').textContent = '128';
                root.querySelector('#stsm-status-summarized').textContent = '96';
                root.querySelector('#stsm-status-last-id').textContent = '#95';
                const coverage = root.querySelector('#stsm-summary-coverage');
                if (coverage) { coverage.max = 128; coverage.value = 96; }
                root.querySelector('#stsm-range-start').value = '96';
                root.querySelector('#stsm-range-end').value = '127';
                load('summary/compression-template-view.js', ['renderCompressionTemplateSettings'], {
                    ...scope,
                    getCompressionContentTemplate: () => '## {{sumiCompressionTitle}}',
                    getCompressionContentTemplatePreset: () => 'default',
                    COMPRESSION_CONTENT_TEMPLATE_PRESETS: { default: { label: '기본 형식' }, concise: { label: '간결한 형식' } },
                }).renderCompressionTemplateSettings(root);
                const previewBlocks = [
                    { kind: 'records', name: '시간순 요약 레코드', prefix: '# Story',
                        entries: ['<Summary range="#0 ~ #9">\n[#0-9 | Garden] First fixture meeting\n- They met again [x].\nContinuity:\n- A keeps the old promise.\nQuotes:\n- A: "I will stay."\n</Summary>',
                            '<Summary range="#supplement ~ #supplement">\nSupplement\nAn extra note.\n</Summary>',
                            '<Summary range="#10 ~ #14">\n' + 'A long line from the combined summary.\n'.repeat(120) + '</Summary>'],
                        entryIds: ['preview-audit-first', 'preview-audit-supplement', 'compact:parent:child'], entryLabels: ['#0 ~ #9', '보충 기억', '#10 ~ #14'] },
                    { kind: 'people', name: '인물 도감', prefix: '# People', entries: ['## Rowan\n- role: FIXTURE [x] <b>literal</b>'] },
                ];
                const tokenFixture = {
                    enabled: true, sourceUnitCount: 2, outputTokenCount: 62, budget: 100,
                    previewBlocks,
                    content: previewBlocks.map(block => [block.prefix, ...block.entries].join('\n\n')).join('\n\n'),
                    blocks: [{ enabled: true, name: '시간순 요약 레코드', kind: 'records', outputTokenCount: 62,
                        recordTokenBreakdown: {
                            always: 40, longTerm: 20, pinned: 10,
                            getSections: async () => {
                                window.recordTokenDetailCalls = (window.recordTokenDetailCalls || 0) + 1;
                                return { always: { plot: 27, continuity: 8 }, longTerm: { quotes: 15 } };
                            },
                        },
                    }],
                };
                const auditOwner = { store: {} };
                const facts = ['A blue glass pendant, a gift from Rowan.', ...Array(22).fill('She kept the pendant in her pocket.'), 'It is now on her desk.'];
                const auditRecord = { id: 'preview-audit-first', structuredSummary: { data: { plot: ['First fixture meeting'] } } };
                const auditScope = {
                    translateReviewText: async text => {
                        window.auditTranslations = (window.auditTranslations || 0) + 1;
                        return { content: text.includes('pendant') ? '유리 장식' : text.includes('First') ? '첫 번째 만남' : '정원에서의 만남' };
                    },
                    ...scope, getGenerationOwner: () => auditOwner, checkGenerationOwner() {},
                    getStringHash: value => value.length,
                    SillyTavern: { getContext: () => ({ chatId: 'audit-fixture', saveMetadata: async () => {} }) },
                    getSummaryRecordIndex: () => [{ id: 'preview-audit-first' }, { id: 'preview-audit-supplement' }],
                    buildSummaryContextDetails: ({ auditPreview } = {}) => auditPreview ? {
                        enabled: true, originalTokenCount: auditPreview.records.length ? 1130 : 1224,
                        outputTokenCount: auditPreview.records.length ? 970 : 1000,
                    } : ({ ...tokenFixture, previewBlocks: [...previewBlocks,
                        { kind: 'items', entryIds: ['pendant'], entryLabels: ['유리 장식'], entries: [facts.join('; ')] }] }),
                    getAtlasProjection: () => ({ items: [{ id: 'pendant', facts }], frontierId: 14 }),
                    getAtlasEntityCorrection: () => null,
                    invalidateAtlasProjection() {},
                    getAtlasCorrections: () => ({}),
                    getSummaryRecordsByIds: () => [auditRecord, { id: 'preview-audit-supplement', content: 'An extra note.' }],
                    getSummaryRecord: id => id === auditRecord.id ? auditRecord : { id, content: 'An extra note.' },
                    publishSummaryRecordsChanged: () => {
                        const history = auditOwner.store.auditHistory;
                        window.auditApplied = auditScope.projectAuditRecord(auditRecord, history).structuredSummary;
                        window.auditHidden = auditScope.projectAuditRecord({ id: 'preview-audit-supplement', llmHidden: false }, history).llmHidden;
                    },
                    openSummaryRecordEditor: async id => { window.auditEditedRecord = id; },
                    beginOperation: () => Symbol(), endOperation() {},
                    generateSummary: async prompt => {
                        window.auditPrompt = prompt;
                        if (window.failAudit) throw new Error('Mock audit failed');
                        if (prompt.endsWith('주요 대사는 남겨줘.')) return '주요 대사를 유지하고 플롯을 줄이는 안이에요. <proposals>' + JSON.stringify([
                            { ref: 'R1', action: 'edit', fields: { plot: ['Garden meeting'] } },
                            { ref: 'R2', action: 'hide' },
                            { ref: 'A1', action: 'edit', fields: { facts: [facts[0], facts.at(-1)] } },
                        ]) + '</proposals>';
                        return '중복된 부분은 줄일 수 있어요. [R1] <b>literal</b> [R999]';
                    },
                };
                Object.assign(auditScope, load('records/summary-audit.js', [
                    'buildAuditRequest', 'createAuditConversation', 'deleteAuditConversation', 'readAuditConversations', 'saveAuditConversation',
                ], auditScope));
                Object.assign(auditScope, load('records/audit-history.js', ['auditCategories', 'auditPath', 'auditProjection', 'appendAuditVersion', 'checkoutAuditVersion', 'projectAuditRecord'], auditScope));
                Object.assign(auditScope, load('records/audit-proposals.js', [
                    'createAuditEditing', 'checkAuditProposal', 'applyAuditProposals', 'switchAuditVersion', 'auditLabels', 'auditSavings', 'auditFieldValues', 'proposedHistory',
                ], auditScope));
                const templates = [{ kind: 'records', enabled: true, entryTemplate: '{{sumiRecordContent}}' },
                    { kind: 'items', enabled: true, entryTemplate: '{{sumiItemFactsValue}}' }];
                Object.assign(auditScope, load('records/audit-token-preview.js', ['auditEntryCounts', 'auditSelectionCounts', 'renderAuditCounts'], {
                    ...auditScope, getDefaultSummaryContextBlocks: () => templates,
                    getSettings: () => ({ summarization: { contextBlocks: templates, summaryContentTemplate: '{{#sumiSummaryPlot}}{{value}}{{/sumiSummaryPlot}}' } }),
                    getLlmVisibleAtlasProjection: () => ({}), getSummaryRecords: opts => opts ? [auditRecord] : [],
                }));
                Object.assign(auditScope, load('records/audit-comparison.js', ['showAuditComparison', 'highlightAuditChanges'], auditScope));
                Object.assign(auditScope, load('records/audit-history-view.js', ['showAuditHistory'], auditScope));
                const { openSummaryAudit } = load('records/summary-audit-view.js', ['openSummaryAudit'], auditScope);
                const { renderSummaryRecord, renderSummaryContextTokenUsage, showSummaryContextPreview } = load('records/records-view.js',
                    ['renderSummaryRecord', 'renderSummaryContextTokenUsage', 'showSummaryContextPreview'], {
                    ...scope, renderRecordMemoryUpdateBadge: () => '', renderRecordTagSummary: () => '',
                    buildSummaryContextDetails: () => tokenFixture,
                    renderLongTermRetrievalPreview: () => '',
                    copyText: async text => { window.copiedTokenPreview = text; },
                    ...load('records/summary-combined-reading-view.js', ['createSummaryReadingView']),
                    openSummaryAudit,
                });
                window.renderRecordTokenFixture = () => renderSummaryContextTokenUsage(root, tokenFixture);
                window.openTokenPreviewFixture = () => { void showSummaryContextPreview(); };
                const { openRangeDeletionPopup } = load('records/range-deletion-view.js', ['openRangeDeletionPopup'], {
                    ...scope,
                    getSummaryRecordIndex: () => [
                        { id: 'first', startId: 0, endId: 9 },
                        { id: 'last', startId: 10, endId: 19 },
                    ],
                });
                window.openRangeDeletionFixture = () => { void openRangeDeletionPopup(root); };
                root.querySelector('#stsm-record-list').innerHTML = renderSummaryRecord({
                    id: 'preview', type: 'summary', startId: 64, endId: 79, userEditedAt: '2026-12-04',
                    content: '두 사람은 해가 진 뒤 온실에서 다시 만났다.\n연락이 끊겼던 이유를 나누고, 다음 날 항구로 함께 가기로 했다.\n\n주요 대사\n“이번에는 먼저 알려줄게.”',
                }, null, true);
                root.querySelector('.stsm-tabs').addEventListener('click', event => {
                    const tab = event.target.closest('[data-tab]');
                    if (!tab) return;
                    root.dataset.activeTab = tab.dataset.tab;
                    for (const button of root.querySelectorAll('[data-tab]')) button.setAttribute('aria-selected', String(button === tab));
                    for (const panel of root.querySelectorAll('.stsm-panel')) panel.hidden = panel.id !== tab.getAttribute('aria-controls');
                    root.dispatchEvent(new Event('stsm:tab-changed'));
                });
                const popup = new Popup(root, 0, '', { okButton: '닫기' });
                const { bindSectionNavigation } = load('ui/section-navigation.js', ['bindSectionNavigation']);
                const { renderExtensionStatus } = load('ui/extension-status-view.js', ['renderExtensionStatus']);
                window.setPreviewStatus = (label, enabled = true, type = 'summarizing') => renderExtensionStatus(root, {
                    enabled,
                    operation: label ? { type, label } : null,
                });
                const messages = load('records/chat-message-view.js', ['collectChatRangeMessages', 'renderChatMessage'], {
                    ...scope, isMessageAutoHiddenBySummarizer: () => false,
                });
                const coverageContext = { chat: Array.from({ length: 37 }, (_, index) => index % 2 ? {
                    name: '정원지기', mes: '오늘은 온실 문을 반쯤 열어 두었다. 유리 위에 맺힌 물방울이 빛났다.',
                } : {
                    is_user: true, name: '나', mes: '그러면 내일 아침에 이곳에서 만나자.',
                }) };
                const { bindCoverageMap } = load('records/coverage-map-view.js', ['bindCoverageMap'], {
                    ...scope, ...messages, getSummaryRecordIndex: () => [records[0]],
                    SillyTavern: { getContext: () => coverageContext },
                    Popup: class extends Popup {
                        completeAffirmative() { this.form.closest('dialog').querySelector('.test-submit').click(); }
                    },
                });
                bindCoverageMap(root);
                void popup.show();
                bindSectionNavigation(root, root.closest('dialog').querySelector('.popup-controls'));
            };
            const filters = load('records/records-view.js', ['bindRecordSearch', 'getRecordSearchState', 'setRecordSearchState', 'filterRecords'], scope);
            window.openEditFilterTest = () => {
                const root = document.querySelector('#test-root');
                root.innerHTML = popupTemplate.renderRecordSearchControls() + '<output data-filter-results></output>';
                const values = [{ id: 'edited', startId: 0, endId: 9, userEditedAt: '2026-10-05T00:00:00Z' }, { id: 'old', startId: 10, endId: 19 }];
                const render = () => { root.querySelector('[data-filter-results]').textContent = filters.filterRecords(values, filters.getRecordSearchState(root)).map(record => record.id).join(','); };
                filters.bindRecordSearch(root, render);
                window.restoreEditFilter = () => {
                    const state = filters.getRecordSearchState(root);
                    filters.setRecordSearchState(root, {});
                    filters.setRecordSearchState(root, state);
                    render();
                };
                render();
            };
            window.renderToolbar = () => {
                const popup = popupTemplate.buildPopup();
                document.querySelector('#test-root').replaceChildren(popup.querySelector('.stsm-records-toolbar'), popup.querySelector('.stsm-record-memory-browser'));
                manual.bindManualRecordView(document.querySelector('#test-root'));
            };
            window.renderPerceptions = () => {
                records[0].type = 'summary';
                records[0].structuredSummary.data.memoryUpdates.people.created.push({ sourceId: 'second-person', name: '아주 긴 이름을 가진 두 번째 인물', role: '친구' });
                settings.summarization.contextBlocks.push({ kind: 'perceptions', enabled: true, entryTemplate: '{{sumiPerceptionObserver}} -> {{sumiPerceptionSubject}}\n{{sumiPerceptionFacts}}\n{{sumiPerceptionImpression}}' });
                scope.invalidateAtlasProjection();
                const popup = popupTemplate.buildPopup();
                const root = document.querySelector('#test-root');
                root.replaceChildren(popup.querySelector('.stsm-perception-section'));
                scope.bindPerceptionMemoryView(root);
                scope.bindAtlasFullscreenView(root);
            };
            window.openPerceptionDraft = () => { void scope.openManualAtlasManager([], memoryUpdates => ({ id: 'perception-draft', startId: 40, endId: 49, structuredSummary: { data: { memoryUpdates } } }))
                .then(result => { window.perceptionDraft = result; }); };
            Object.assign(scope, load('memory/atlas-review-service.js', ['ATLAS_REVIEW_CATEGORIES', 'ATLAS_REVIEW_MODES', 'getAtlasReviewOverview', 'getAtlasReviewRecordCandidates', 'getEditableAtlasReviewUpdates', 'editAtlasReviewDraftEntry'], scope));
            Object.assign(scope, load('memory/atlas-review-draft-editor.js', ['showAtlasReviewDraftEditor', 'mergeReviewUpdate'], scope));
            window.openReviewEditor = () => {
                window.reviewEditInput = { category: 'items', entries: [{ startId: 0, endId: 19, memoryUpdates: {
                    created: [{ sourceId: 'stable-key', name: '열쇠', facts: ['은색 열쇠'], functions: ['문을 연다'] }], updated: [],
                } }], before: [], after: [] };
                void scope.showAtlasReviewDraftEditor(window.reviewEditInput, 0).then(value => { window.reviewEdited = value; });
            };
            const review = load('memory/atlas-review-view.js', ['openAtlasReviewPopup', 'renderDraftResult', 'compareAtlas'], scope);
            window.renderReviewResult = (translated = false) => {
                const before = [{ id: 'ab', observerName: '관찰자', subjectName: '상대', facts: [{ id: 'fact', text: '꽃을 좋아한다.' }], impression: '조용한 사람' }];
                const after = [{ ...before[0], facts: [{ id: 'fact', text: '꽃과 음악을 좋아한다. <script>unsafe</script>' }], impression: '다정한 사람' }];
                const root = document.querySelector('#test-root');
                root.innerHTML = '<div class="stsm-atlas-review-result"></div>';
                review.renderDraftResult(root, { category: 'perceptions', before, after, completed: true, entries: [{ startId: 0, endId: 19,
                    stepChanges: review.compareAtlas(before, after), memoryUpdates: { created: [], updated: [{ targetId: 'ab', append: { facts: ['새로운 정보'] } }] } }] }, '',
                    translated ? { content: '번역된 결과', generated: { content: '생성된 변경안 번역' } } : null, translated);
            };
            window.openPerceptionReview = () => { void review.openAtlasReviewPopup(); };
            window.seedReviewHistory = () => {
                records[0].atlasReviewOverrides = { perceptions: { reviewBatchId: 'test-batch', reviewMode: 'chronological', reviewedAt: new Date().toISOString(), memoryUpdates: { created: [], updated: [] } } };
            };
            const compression = load('summary/compression-view.js', ['bindCompressionView'], {
                ...scope, getCompressionCandidates: () => records,
                isCompressionIncluded: record => record.manual?.includeInCompression !== false,
                createCompressionBatchPlan: () => ({ batches: [records], sources: records, nextRecord: null }),
            });
            window.openCompression = () => {
                const root = document.querySelector('#test-root');
                root.innerHTML = '<button id="stsm-open-compression">압축</button>';
                compression.bindCompressionView(root);
                root.querySelector('button').click();
            };
            const generationScope = { ...scope,
                createRegenerationRecordSignature: record => JSON.stringify(record),
                isolateCreatedIds: updates => updates,
                getTokenCountAsync: async () => { window.generationCounts = (window.generationCounts || 0) + 1; return 500; },
                generateSummary: async (prompt, options) => {
                    window.generationPrompt = prompt; window.generationOutput = options.maxTokens;
                    return window.generationResponse || '이 장면에서 두 사람의 약속을 강조했어요.';
                },
                showSummaryRegenerationPreview: async (draft, apply) => { window.generationDraft = draft; await apply(draft); },
                applySummaryRegenerationDraft: async draft => {
                    records[0].structuredSummary = draft.structuredSummary;
                    window.generationApplied = true;
                    return records[0];
                },
            };
            Object.assign(generationScope, load('records/generation-conversation.js', ['captureGenerationConversation', 'composeGenerationConversation', 'getGenerationOwner', 'checkGenerationOwner', 'checkGenerationRecord', 'readGenerationConversation', 'saveGenerationConversation', 'createConversationDraft', 'changeGenerationTurn', 'getRecentGenerationConversations', 'deleteRecentGenerationConversation', 'saveRecentGenerationConversation'], generationScope));
            Object.assign(generationScope, load('records/generation-conversation-view.js', ['openGenerationConversation', 'openSavedGenerationConversation', 'openGeneratedConversations'], generationScope));
            window.openGeneration = () => {
                context.chatMetadata.sumi_chat_summarizer ||= { records };
                window.generationSession = generationScope.captureGenerationConversation({ record: records[0], prompt: 'ORIGINAL CUSTOM PROMPT',
                    response: JSON.stringify({ plot: ['두 사람이 정원에서 약속을 나누었다.'], memoryUpdates: {} }),
                    outputConfiguration: { sections: scope.DEFAULT_SUMMARY_SECTIONS, memorySections: scope.DEFAULT_MEMORY_SECTIONS } });
                void generationScope.openGenerationConversation(window.generationSession);
            };
            window.readGeneration = () => generationScope.readGenerationConversation();
            window.resumeGeneration = () => { void generationScope.openSavedGenerationConversation(); };
            const memoryScope = {
                ...scope,
                getSettings: () => ({ connectionMode: 'profile', connection: { profile: {} } }),
                getTokenCountAsync: async () => 100,
                getTokenCount: () => 100,
                planConversationAsync: async () => ({ requests: 2, batches: [records] }),
                runConversation: () => new Promise((_, fail) => { window.failMemoryRequest = fail; }),
            };
            const { openMemoryConversation } = load('memory/conversation-view.js', ['openMemoryConversation'], memoryScope);
            window.openMemoryChat = () => {
                context.chatId = 'memory-audit';
                context.chatMetadata.stsmMemoryConversation = {
                    draft: '', budget: 30000, evidence: '', turns: [],
                    pending: { question: '두 사람이 언제 만났더라?', attempts: 1, cache: {} },
                };
                void openMemoryConversation();
            };
            window.seedRecentGeneration = async () => {
                const owner = generationScope.getGenerationOwner();
                for (let index = 0; index < 6; index++) {
                    await generationScope.saveRecentGenerationConversation(owner, { ...window.generationSession,
                        id: `recent-${index}`, recordId: `test-record-${index}`, startId: index * 10, endId: index * 10 + 9 });
                }
            };
            load('ui/section-tooltip.js', ['bindSectionTooltips']).bindSectionTooltips();
        }, { sources });
        await page.evaluate(() => window.mountThemePreview());
        const main = page.locator('#stsm-root');
        const summaryConfig = main.locator('.stsm-summary-config');
        const summaryConfigBody = summaryConfig.locator('.stsm-summary-config-body');
        assert.equal(await summaryConfigBody.isVisible(), true, 'summary use settings open by default');
        await summaryConfig.locator('summary').click();
        assert.equal(await summaryConfigBody.isVisible(), false, 'summary use settings can still be collapsed');
        const longStatus = '#129 ~ #187 요약 생성 중 · 자동 번역 3개 대기 중 · 이전 청크 저장 완료';
        const face = main.locator('.stsm-extension-status-face');
        const title = main.locator('.stsm-app-title > span');
        const tabPosition = () => main.locator('.stsm-tabs').evaluate(el => el.offsetTop);
        const beforeWork = await tabPosition();
        assert.equal(await face.isVisible(), false);
        await page.emulateMedia({ reducedMotion: 'no-preference' });
        await page.evaluate(label => window.setPreviewStatus(label), longStatus);
        assert.equal(await face.isVisible(), true);
        assert.equal(await face.innerText(), '•ᴗ•');
        assert.equal(await title.isVisible(), false);
        const operation = main.locator('.stsm-extension-status-operation');
        assert.equal(await operation.evaluate(el => getComputedStyle(el).fontWeight), '650');
        const animationName = locator => locator.evaluate(el => getComputedStyle(el).animationName);
        assert.equal(await animationName(operation), 'stsm-header-reveal');
        assert.equal(await operation.innerText(), longStatus);
        assert.equal(await operation.getAttribute('title'), longStatus);
        assert.equal(await operation.evaluate(el => {
            const status = el.getBoundingClientRect();
            const face = el.previousElementSibling.getBoundingClientRect();
            const enabled = el.nextElementSibling.getBoundingClientRect();
            return status.width > 0 && face.right <= status.left && status.right <= enabled.left
                && el.scrollHeight <= el.clientHeight + 1;
        }), true);
        assert.equal(await tabPosition(), beforeWork, 'work status does not move the tabs');
        await page.screenshot({ path: fileURLToPath(new URL(`working-header-${width}.png`, output)), animations: 'disabled' });
        await page.evaluate(() => window.setPreviewStatus('번역 중', true, 'translating'));
        assert.equal(await operation.innerText(), '번역 중');
        assert.equal(await tabPosition(), beforeWork, 'translation status does not move the tabs');
        await page.evaluate(() => window.setPreviewStatus('', false));
        assert.equal(await face.isVisible(), false);
        assert.equal(await animationName(title), 'stsm-header-reveal');
        await page.emulateMedia({ reducedMotion: 'reduce' });
        await page.evaluate(() => window.setPreviewStatus('번역 중', true, 'translating'));
        assert.equal(await animationName(operation), 'none');
        await page.evaluate(() => window.setPreviewStatus(''));
        assert.equal(await animationName(title), 'none');
        await page.emulateMedia({ reducedMotion: null });
        assert.equal(await title.isVisible(), true);
        assert.equal(await operation.isVisible(), false);
        const contents = page.locator('.stsm-section-navigation');
        await contents.locator('summary').click();
        await page.screenshot({ path: fileURLToPath(new URL(`contents-polish-${width}.png`, output)), fullPage: true });
        const retrievalShortcut = contents.getByRole('button', { name: '장기기억 불러오기' });
        if (width === 360) {
            await page.emulateMedia({ reducedMotion: 'no-preference' });
            const movement = await retrievalShortcut.evaluate(async button => {
                const panel = document.querySelector('#stsm-panel-summary');
                panel.style.maxHeight = '220px';
                panel.scrollTop = 0;
                button.click();
                const immediate = panel.scrollTop;
                const samples = [];
                const start = performance.now();
                do {
                    await new Promise(resolve => requestAnimationFrame(resolve));
                    samples.push(panel.scrollTop);
                } while (performance.now() - start < 230);
                return { immediate, samples, end: panel.scrollTop };
            });
            assert.equal(movement.immediate, 0, 'navigation does not jump immediately');
            assert.ok(movement.samples.some(top => top > 0 && top < movement.end), 'navigation moves through intermediate positions');
            await page.emulateMedia({ reducedMotion: 'reduce' });
            await contents.locator('summary').click();
            const instant = await retrievalShortcut.evaluate(button => {
                const panel = document.querySelector('#stsm-panel-summary');
                panel.scrollTop = 0;
                button.click();
                const top = panel.scrollTop;
                panel.style.removeProperty('max-height');
                return top;
            });
            assert.equal(instant, movement.end, 'reduced motion reaches the same destination immediately');
            await page.emulateMedia({ reducedMotion: null });
        } else {
            await retrievalShortcut.click();
        }
        assert.equal(await main.locator('.stsm-summary-config').evaluate(el => el.open), true);
        await main.locator('.stsm-summary-config > summary').click();
        await main.getByRole('button', { name: '현황 보기' }).click();
        const coverage = page.locator('.stsm-coverage-popup');
        await coverage.locator('.stsm-coverage-list-item.stsm-coverage-unsummarized').first().click();
        assert.equal(await coverage.locator('.stsm-coverage-map-segment.stsm-coverage-unsummarized[aria-pressed="true"]').count(), 1);
        assert.ok(await coverage.locator('.stsm-coverage-detail-messages .stsm-chat-message').count() > 0);
        const coverageMarkup = await coverage.evaluate(el => el.outerHTML);
        await page.screenshot({ path: fileURLToPath(new URL(`coverage-polish-${width}.png`, output)), fullPage: true });
        await coverage.getByRole('button', { name: '요약 범위로 지정' }).click();
        assert.equal(await main.locator('#stsm-range-start').inputValue(), '20');
        await main.locator('#stsm-range-start').fill('96');
        await main.locator('#stsm-range-end').fill('127');
        const themeColors = () => main.evaluate(element => {
            const styles = getComputedStyle(element);
            const action = getComputedStyle(element.querySelector('#stsm-summarize'));
            return [styles.color, styles.backgroundColor, getComputedStyle(element.closest('dialog')).backgroundColor, action.backgroundColor];
        });
        const lightColors = await themeColors();
        assert.equal(lightColors[1], lightColors[2]);
        const hostTheme = await page.addStyleTag({ content: ':root { --SmartThemeBodyColor: magenta; --SmartThemeQuoteColor: yellow; --SmartThemeBlurTintColor: red; }' });
        assert.deepEqual(await themeColors(), lightColors);
        await hostTheme.evaluate(el => el.remove());
        assert.equal(await main.locator('.stsm-tabs').evaluate(el => el.scrollWidth <= el.clientWidth + 1), true);
        assert.equal(await main.locator('.stsm-summary-workspace').evaluate(el => el.scrollWidth <= el.clientWidth + 1), true);
        await page.evaluate(() => window.openMemoryChat());
        const memoryChat = page.locator('.stsm-memory-chat');
        const retry = memoryChat.getByRole('button', { name: '이어서 시도' });
        const send = memoryChat.getByRole('button', { name: '질문하기' });
        const stop = memoryChat.getByRole('button', { name: '현재 요청 후 중단' });
        assert.equal(await retry.isVisible(), true);
        assert.equal(await send.count(), 0);
        await memoryChat.getByText('완료 결과를 재사용하여 중단된 질문을 이어갑니다.').waitFor();
        const pendingMemoryMarkup = await memoryChat.evaluate(el => el.outerHTML);
        await retry.click();
        assert.equal(await stop.isVisible(), true);
        assert.equal(await send.count(), 0);
        const runningMemoryMarkup = await memoryChat.evaluate(el => el.outerHTML);
        await page.evaluate(() => window.failMemoryRequest(new Error('mock request failed')));
        await memoryChat.getByRole('button', { name: '진행 취소' }).click();
        assert.equal(await send.isVisible(), true);
        assert.equal(await send.isEnabled(), true);
        const idleMemoryMarkup = await memoryChat.evaluate(el => el.outerHTML);
        await page.locator('.test-popup:has(.stsm-memory-chat) .test-submit').click();
        await page.evaluate(() => window.openFullscreenRecords());
        const fullscreen = page.locator('.stsm-records-fullscreen');
        await fullscreen.getByRole('tab', { name: '장기기억' }).click();
        assert.equal(await fullscreen.locator('.stsm-record').count(), 2);
        await fullscreen.getByRole('tab', { name: '상시기억' }).click();
        assert.equal(await fullscreen.locator('.stsm-record').count(), 12);
        const fullscreenMarkup = await fullscreen.evaluate(el => el.outerHTML);
        await page.locator('.test-popup:has(.stsm-records-fullscreen) .test-submit').click();
        await page.evaluate(() => window.openTokenPreviewFixture());
        const combinedPreviewMarkup = await page.locator('.stsm-summary-combined-preview').evaluate(el => el.outerHTML);
        await page.locator('.test-popup:has(.stsm-summary-combined-preview) .test-submit').click();
        await page.evaluate(() => window.openRangeDeletionFixture());
        const deleteRange = page.locator('.stsm-range-deletion-popup');
        const selectionNote = deleteRange.getByRole('status');
        assert.equal(await selectionNote.innerText(), '시작 레코드와 끝 레코드를 선택해주세요.');
        assert.equal(await deleteRange.locator('.stsm-range-deletion-guidance').evaluate(el => {
            const [selection, help] = el.children;
            const title = el.closest('.stsm-range-deletion-popup').querySelector('.stsm-section-title');
            return getComputedStyle(selection).fontSize === '13px' && getComputedStyle(help).fontSize === '12px'
                && parseFloat(getComputedStyle(title).fontSize) > 13
                && help.getBoundingClientRect().top - selection.getBoundingClientRect().bottom <= 5
                && el.scrollWidth <= el.clientWidth + 1;
        }), true, 'range deletion guidance stays compact and fits the popup');
        await page.screenshot({ path: fileURLToPath(new URL(`range-delete-guidance-${width}.png`, output)), animations: 'disabled' });
        await deleteRange.getByLabel('시작 레코드').selectOption('first');
        await deleteRange.getByLabel('끝 레코드').selectOption('last');
        assert.match(await selectionNote.innerText(), /2개가 선택되었습니다/);
        await page.locator('.test-popup:has(.stsm-range-deletion-popup) .test-submit').click();
        await page.evaluate(() => window.openWorldEditor());
        const atlasEditor = page.locator('.stsm-atlas-editor');
        await atlasEditor.getByRole('heading', { name: '세계 설정 직접 수정' }).waitFor();
        const manualAtlasMarkup = await atlasEditor.evaluate(el => el.outerHTML);
        await atlasEditor.getByText('자동 갱신 허용', { exact: true }).click();
        await atlasEditor.getByRole('textbox', { name: '내용', exact: true }).fill('수정한 세계 설정');
        await page.getByRole('button', { name: '수정하기', exact: true }).click();
        assert.equal(await page.evaluate(() => window.savedAtlasFixture.content), '수정한 세계 설정');
        assert.equal(await page.evaluate(() => window.savedAtlasFixture.allowAutoUpdate), true);
        await page.evaluate(() => window.openWorldEditor(false));
        await atlasEditor.getByRole('heading', { name: '서쪽 항구 수정' }).waitFor();
        const atlasMarkup = await atlasEditor.evaluate(el => el.outerHTML);
        await page.locator('.test-popup:has(.stsm-atlas-editor) .test-cancel').click();
        await page.evaluate(() => window.openPersonEditor());
        await atlasEditor.getByRole('heading', { name: '인물 직접 수정' }).waitFor();
        const personAtlasMarkup = await atlasEditor.evaluate(el => el.outerHTML);
        await page.locator('.test-popup:has(.stsm-atlas-editor) .test-cancel').click();
        await page.evaluate(() => { document.documentElement.dataset.stsmTheme = 'legacy'; window.openFullscreenRecords(); });
        await fullscreen.locator('.stsm-records-fullscreen-toolbar strong').getByText('요약 기록').waitFor();
        await page.locator('.test-popup:has(.stsm-records-fullscreen) .test-submit').click();
        await page.evaluate(() => window.openWorldEditor());
        await atlasEditor.locator('.stsm-section-title').getByText('세계 설정 직접 수정').waitFor();
        assert.equal(await atlasEditor.locator('.stsm-atlas-editor-header').count(), 0);
        await page.locator('.test-popup:has(.stsm-atlas-editor) .test-cancel').click();
        await page.evaluate(() => { document.documentElement.dataset.stsmTheme = 'light'; });
        if (hostPublic) {
            const hostPage = await browser.newPage({ viewport: { width: width === 360 ? 357 : width, height: 795 } });
            try {
                const markup = await main.evaluate(el => el.outerHTML);
                const legacyMarkup = await page.evaluate(() => window.renderLegacyFixture());
                await hostPage.route('http://host.stsm.test/**', async route => {
                    const path = new URL(route.request().url()).pathname;
                    if (path === '/') {
                        await route.fulfill({ contentType: 'text/html; charset=utf-8', body: `<!doctype html><html lang="ko"><meta charset="utf-8">
                        <link rel="stylesheet" href="/style.css"><link rel="stylesheet" href="/css/popup.css">
                        <link rel="stylesheet" href="/css/fontawesome.min.css"><link rel="stylesheet" href="/css/solid.min.css">
                        <dialog class="popup stsm-dialog-shell wide_dialogue_popup"><div class="popup-body">
                            <div class="popup-content">${markup}</div>
                            <div class="popup-controls"><div class="menu_button popup-button popup-button-ok">닫기</div></div>
                        </div></dialog><script type="module">
                        import { applyVisualTheme } from '/stsm/ui/appearance.js';
                        window.applyFixtureTheme = applyVisualTheme;
                        await applyVisualTheme('light');
                        document.querySelector('dialog').showModal();
                        </script></html>` });
                    } else if (path === '/stsm/style.css') {
                        await route.fulfill({ contentType: 'text/css', body: css });
                    } else if (path === '/stsm/style-legacy.css') {
                        await route.fulfill({ contentType: 'text/css', body: legacyCss });
                    } else if (path === '/stsm/ui/appearance.js') {
                        await route.fulfill({ contentType: 'text/javascript', body: sources['ui/appearance.js'] });
                    } else if (path === '/stsm/assets/PretendardVariable.woff2') {
                        await route.fulfill({ path: fileURLToPath(new URL('assets/PretendardVariable.woff2', root)) });
                    } else if (/^\/(?:css\/|webfonts\/|lib\/|style\.css$)[a-zA-Z0-9/_.-]*$/.test(path) && !path.includes('..')) {
                        await route.fulfill({ path: fileURLToPath(new URL(path.slice(1), hostPublic)) }).catch(() => route.abort());
                    } else {
                        await route.abort();
                    }
                });
                await hostPage.goto('http://host.stsm.test/');
                await hostPage.locator('dialog[open]').waitFor();
                await hostPage.evaluate(() => {
                    document.querySelector('#stsm-extension-enabled').checked = true;
                    document.querySelector('#stsm-range-start').value = '96';
                    document.querySelector('#stsm-range-end').value = '127';
                    document.activeElement.blur();
                    document.querySelector('dialog').addEventListener('click', event => {
                        const tab = event.target.closest('.stsm-tab');
                        if (!tab) return;
                        const root = tab.closest('#stsm-root');
                        root.dataset.activeTab = tab.dataset.tab;
                        for (const button of root.querySelectorAll('.stsm-tab')) {
                            button.classList.toggle('stsm-tab-active', button === tab);
                            button.setAttribute('aria-selected', String(button === tab));
                        }
                        for (const panel of root.querySelectorAll('.stsm-panel')) panel.hidden = panel.id !== tab.getAttribute('aria-controls');
                    });
                });
                assert.equal(await hostPage.evaluate(async () => {
                    const faces = await document.fonts.load('600 14px "Pretendard Variable"', '요약');
                    return faces.some(face => face.status === 'loaded');
                }), true, 'the bundled Korean font is rendered');
                await hostPage.addStyleTag({ content: '* { transition: none !important; }' });
                const inspectControl = selector => hostPage.locator(selector).evaluate(el => {
                    const s = getComputedStyle(el);
                    return [s.color, s.backgroundColor, s.borderTopColor, s.borderTopWidth,
                        s.boxShadow, s.backgroundImage, s.fontFamily];
                });
                const inspectSwitch = () => hostPage.locator('#stsm-extension-enabled').evaluate(el => [
                    getComputedStyle(el).opacity, getComputedStyle(el).appearance,
                    getComputedStyle(el, '::before').content, getComputedStyle(el, '::after').content,
                ]);
                const inspectCheckbox = () => hostPage.locator('#stsm-generation-chat').evaluate(el => [
                    getComputedStyle(el).appearance, getComputedStyle(el, '::before').content,
                ]);
                const ok = '.popup-controls .popup-button-ok';
                const dialog = hostPage.locator('dialog');
                const setDecision = enabled => dialog.evaluate((el, enabled) => {
                    el.classList.toggle('stsm-dialog-decision', enabled);
                    el.querySelector('.popup-button-ok').textContent = enabled ? '압축하기' : '닫기';
                }, enabled);
                await setDecision(true);
                const buttonColors = await inspectControl('#stsm-summarize');
                const decisionColors = await inspectControl(ok);
                const fieldColors = await inspectControl('#stsm-range-start');
                assert.notEqual(buttonColors[0], buttonColors[1]);
                assert.equal(decisionColors[2], 'rgba(0, 0, 0, 0)', 'confirmation has no contrasting border');
                const hostileTheme = await hostPage.addStyleTag({ content: `
                    body dialog.popup .popup-controls .menu_button.popup-button-ok,
                    body #stsm-root .menu_button, body #stsm-root input.text_pole {
                        background: white linear-gradient(red, red) !important;
                        color: black !important;
                        border: 3px solid crimson !important;
                        box-shadow: 0 0 0 1px crimson !important;
                        font-family: serif !important;
                    }
                    body #stsm-root input[type="checkbox"] {
                        appearance: none !important;
                        opacity: 1 !important;
                    }
                    body #stsm-root input[type="checkbox"]::before,
                    body #stsm-root input[type="checkbox"]::after { content: "X" !important; }
                    body dialog.popup .popup-controls > .menu_button,
                    body dialog.popup .stsm-memory-chat .menu_button {
                        min-width: 160px !important;
                        height: 48px !important;
                        padding: 12px 22px !important;
                        margin: 8px !important;
                        font-size: 18px !important;
                    }
                ` });
                assert.deepEqual(await inspectControl('#stsm-summarize'), buttonColors);
                assert.deepEqual(await inspectControl(ok), decisionColors);
                assert.deepEqual(await inspectControl('#stsm-range-start'), fieldColors);
                assert.deepEqual(await inspectSwitch(), ['0', 'none', 'none', 'none']);
                assert.deepEqual(await inspectCheckbox(), ['auto', 'none']);
                await hostPage.locator('#stsm-extension-enabled').focus();
                await hostPage.keyboard.press('Space');
                assert.equal(await hostPage.locator('#stsm-extension-enabled').isChecked(), false);
                await hostPage.keyboard.press('Space');
                assert.equal(await hostPage.locator('#stsm-extension-enabled').isChecked(), true);
                await hostPage.evaluate(() => document.activeElement.blur());
                const afterLast = hostPage.getByRole('button', { name: '최근 요약 다음', exact: true });
                assert.equal(await hostPage.getByRole('heading', { name: '새 요약', exact: true }).count(), 0);
                const checkMetricDividers = () => hostPage.locator('.stsm-summary-status-item').evaluateAll(items =>
                    items.map((el, index) => {
                        const line = getComputedStyle(el, '::before');
                        const box = el.getBoundingClientRect();
                        const label = el.querySelector('dt').getBoundingClientRect();
                        const number = el.querySelector('dd').getBoundingClientRect();
                        let midpoint = true;
                        let fullHeight = true;
                        if (index > 0) {
                            const previous = items[index - 1].querySelector('dd').getBoundingClientRect();
                            const center = rect => rect.left + rect.width / 2;
                            const lineCenter = box.left + parseFloat(line.insetInlineStart) + parseFloat(line.width) / 2;
                            midpoint = Math.abs(lineCenter - (center(previous) + center(number)) / 2) < 1;
                            const top = box.top + parseFloat(line.insetBlockStart);
                            const bottom = top + parseFloat(line.height);
                            const previousLabel = items[index - 1].querySelector('dt').getBoundingClientRect();
                            fullHeight = top <= Math.min(label.top, previousLabel.top) + 1
                                && bottom >= Math.max(number.bottom, previous.bottom) - 1;
                        }
                        return [line.content, fullHeight, el.scrollWidth <= el.clientWidth + 1, label.bottom < number.top, midpoint];
                    }));
                const metricDividers = [['none', true, true, true, true], ['""', true, true, true, true], ['""', true, true, true, true]];
                assert.deepEqual(await checkMetricDividers(), metricDividers);
                assert.equal(await hostPage.locator('.stsm-summary-workspace').evaluate(el => {
                    const status = el.querySelector('.stsm-summary-status');
                    const toolbar = el.querySelector('.stsm-summary-toolbar');
                    return Boolean(status.compareDocumentPosition(toolbar) & Node.DOCUMENT_POSITION_FOLLOWING)
                        && status.getBoundingClientRect().bottom < toolbar.getBoundingClientRect().top;
                }), true, 'summary progress precedes the range controls in the layout and DOM');
                assert.equal(await afterLast.evaluate(el => {
                    const icon = el.querySelector('i');
                    const style = getComputedStyle(el);
                    return icon.getAttribute('aria-hidden') === 'true' && getComputedStyle(icon, '::before').content !== 'none'
                        && style.backgroundColor === 'rgb(252, 249, 236)' && style.borderTopColor !== 'rgba(0, 0, 0, 0)';
                }), true);
                await checkCompactActions(afterLast, { max: 28 });
                const checkHeaderFace = async () => {
                    assert.equal(await hostPage.locator('.stsm-extension-status-face').isVisible(), false);
                    assert.equal(await hostPage.locator('.stsm-app-header').evaluate(el => {
                        const title = el.querySelector('h2');
                        const name = document.createRange();
                        name.selectNodeContents(title.querySelector('span'));
                        const state = el.querySelector('.stsm-extension-status-copy');
                        const actions = el.querySelector('.stsm-extension-status-actions');
                        return name.getClientRects().length === 1
                            && name.getBoundingClientRect().right < state.getBoundingClientRect().left
                            && state.getBoundingClientRect().right < actions.getBoundingClientRect().left;
                    }), true, 'the title, status and controls fit without overlap');
                };
                await checkHeaderFace();
                await hostPage.screenshot({ path: fileURLToPath(new URL(`workbench-host-theme-${width}.png`, output)), animations: 'disabled' });
                if (width === 360) {
                    const originalViewport = hostPage.viewportSize();
                    await hostPage.setViewportSize({ width: 320, height: originalViewport.height });
                    await checkHeaderFace();
                    assert.deepEqual(await checkMetricDividers(), metricDividers);
                    await checkCompactActions(hostPage.locator('.stsm-range-column .menu_button'), { max: 28, sameRow: true });
                    await hostPage.setViewportSize(originalViewport);
                }
                await setDecision(false);
                const originalContent = await hostPage.locator('.popup-content').innerHTML();
                await dialog.evaluate((el, markup) => {
                    el.classList.add('large_dialogue_popup', 'vertical_scrolling_dialogue_popup');
                    el.querySelector('.popup-content').innerHTML = markup;
                }, coverageMarkup);
                const coverageLayout = await dialog.evaluate(el => {
                    const content = el.querySelector('.popup-content');
                    const messages = content.querySelector('.stsm-coverage-detail-messages');
                    const footer = el.querySelector('.popup-controls');
                    return {
                        gap: footer.getBoundingClientRect().top - messages.getBoundingClientRect().bottom,
                        outerScroll: content.scrollHeight - content.clientHeight,
                        chatScroll: messages.scrollHeight - messages.clientHeight,
                    };
                });
                assert.ok(Math.abs(coverageLayout.gap) <= 1, `coverage messages meet the footer: ${coverageLayout.gap}px gap`);
                assert.ok(coverageLayout.outerScroll <= 1 && coverageLayout.chatScroll > 0, 'coverage chat scrolls without scrolling the popup body');
                await hostPage.screenshot({ path: fileURLToPath(new URL(`coverage-full-height-${width}.png`, output)), animations: 'disabled' });
                await dialog.evaluate((el, markup) => {
                    el.classList.remove('large_dialogue_popup', 'vertical_scrolling_dialogue_popup');
                    el.querySelector('.popup-content').innerHTML = markup;
                }, originalContent);
                for (const [state, memoryMarkup] of [
                    ['pending', pendingMemoryMarkup], ['running', runningMemoryMarkup], ['idle', idleMemoryMarkup],
                ]) {
                    await hostPage.locator('.popup-content').evaluate((el, markup) => { el.innerHTML = markup; }, memoryMarkup);
                    const memoryControls = dialog.locator('.stsm-memory-chat button:visible, .popup-controls > .popup-button:visible');
                    await checkCompactActions(memoryControls, { max: 32, maxWidth: 159 });
                    if (state === 'pending') {
                        const actions = dialog.locator('.stsm-memory-chat footer > button:visible');
                        await checkCompactActions(actions, { sameRow: true });
                        if (width === 360) {
                            const originalViewport = hostPage.viewportSize();
                            await hostPage.setViewportSize({ width: 320, height: originalViewport.height });
                            await checkCompactActions(actions, { sameRow: true });
                            await hostPage.setViewportSize(originalViewport);
                        }
                        await hostPage.screenshot({ path: fileURLToPath(new URL(`memory-chat-pending-${width}.png`, output)), animations: 'disabled' });
                    }
                }
                await hostPage.locator('.popup-content').evaluate((el, markup) => { el.innerHTML = markup; }, originalContent);
                await hostileTheme.evaluate(el => el.remove());
                assert.equal(await hostPage.locator('.stsm-app-header').evaluate(el => {
                    const title = el.querySelector('h2').getBoundingClientRect();
                    const status = el.querySelector('.stsm-extension-status').getBoundingClientRect();
                    return title.right <= status.left && title.bottom > status.top;
                }), true);
                await hostPage.screenshot({ path: fileURLToPath(new URL(`workbench-summary-${width}.png`, output)), animations: 'disabled' });
                const footerGap = await hostPage.locator('dialog').evaluate(el => {
                    const footer = el.querySelector('.popup-controls').getBoundingClientRect();
                    return el.getBoundingClientRect().bottom - footer.bottom;
                });
                assert.ok(footerGap <= 3, `footer sits against the popup edge (gap: ${footerGap}px)`);
                for (const view of ['records', 'memory', 'connection', 'settings']) {
                    await hostPage.evaluate(view => {
                        for (const panel of document.querySelectorAll('.stsm-panel')) panel.hidden = panel.id !== `stsm-panel-${view}`;
                        for (const tab of document.querySelectorAll('.stsm-tab')) tab.setAttribute('aria-selected', String(tab.dataset.tab === view));
                    }, view);
                    assert.equal(await hostPage.locator(`#stsm-panel-${view}`).evaluate(el => el.scrollWidth <= el.clientWidth + 2), true, `${view} fits the popup`);
                    if (view === 'records') await checkCompactActions(hostPage.locator('.stsm-record-actions > button:visible'), { max: 30 });
                    if (view === 'memory') await checkCompactActions(hostPage.locator('.stsm-atlas-heading-actions > button:visible'), { max: 32 });
                    await hostPage.screenshot({ path: fileURLToPath(new URL(`workbench-${view}-${width}.png`, output)), animations: 'disabled' });
                    if (view === 'memory') {
                        const warning = hostPage.locator('#stsm-people-memory-skipped');
                        assert.equal(await warning.isVisible(), false);
                        await warning.evaluate(el => {
                            el.innerHTML = '<div class="stsm-people-memory-warning-title"><i class="fa-solid fa-triangle-exclamation" aria-hidden="true"></i><strong>확인이 필요한 도감 데이터</strong></div><div>미적용 변경안 2개</div>';
                            el.hidden = false;
                        });
                        assert.equal(await warning.isVisible(), true);
                        await hostPage.screenshot({ path: fileURLToPath(new URL(`workbench-atlas-warning-${width}.png`, output)), animations: 'disabled' });
                    }
                    if (view === 'settings') {
                        const switches = hostPage.locator('#stsm-panel-settings .stsm-mobile-collapsible').first();
                        await switches.evaluate(el => {
                            el.open = true;
                            el.scrollIntoView({ block: 'start' });
                        });
                        await hostPage.screenshot({ path: fileURLToPath(new URL(`workbench-output-controls-${width}.png`, output)), animations: 'disabled' });
                        const injectionSettings = hostPage.locator('.stsm-settings-group:has([data-atlas-injection-max-tokens])');
                        await injectionSettings.getByText('요약·도감 주입 설정', { exact: true }).click();
                        assert.equal(await injectionSettings.locator('.stsm-person-injection-settings').evaluate(el => {
                            const parent = el.querySelector('#stsm-person-injection-max-tokens').getBoundingClientRect();
                            const child = el.querySelector('#stsm-person-search-message-count').getBoundingClientRect();
                            const branch = getComputedStyle(el.querySelector('.stsm-person-injection-subfield > span'), '::before');
                            return child.top > parent.bottom && child.left > parent.left
                                && Math.abs(child.right - parent.right) <= 1
                                && branch.borderInlineStartWidth === '1px' && branch.borderBlockEndWidth === '1px';
                        }), true, 'person search is visually nested under its budget');
                        for (const name of ['서약장부', '아이템 도감', '인식 도감']) {
                            const input = injectionSettings.getByRole('spinbutton', { name: `${name} 최대 토큰` });
                            assert.equal(await input.getAttribute('placeholder'), '제한 없음');
                            assert.equal(await input.inputValue(), '');
                            await input.fill('120');
                            assert.equal(await input.inputValue(), '120');
                            await input.clear();
                            assert.equal(await input.inputValue(), '');
                        }
                        assert.equal(await injectionSettings.locator('#stsm-world-injection-max-tokens').count(), 0);
                        await hostPage.screenshot({ path: fileURLToPath(new URL(`atlas-injection-budgets-${width}.png`, output)), animations: 'disabled' });
                        await injectionSettings.evaluate(el => { el.open = false; });
                        const autoHide = hostPage.locator('.stsm-auto-hide-field .stsm-switch');
                        const autoHideGroup = hostPage.locator('.stsm-settings-group:has(.stsm-auto-hide-field)');
                        await autoHideGroup.evaluate(el => { el.open = true; });
                        const trackSize = () => autoHide.locator('span').evaluate(el => [el.offsetWidth, el.offsetHeight]);
                        assert.deepEqual(await trackSize(), [27, 15], 'auto-hide uses the standard pill track in its vertical field');
                        const checkbox = autoHide.locator('input');
                        const checked = await checkbox.isChecked();
                        await autoHide.locator('span').click();
                        assert.equal(await checkbox.isChecked(), !checked);
                        assert.deepEqual(await trackSize(), [27, 15], 'toggling auto-hide keeps the track size');
                        await autoHide.locator('span').click();
                        await autoHideGroup.evaluate(el => { el.open = false; });
                    }
                }
                assert.equal(await hostPage.locator('#stsm-panel-settings').evaluate(el => {
                    el.scrollTop = el.scrollHeight;
                    return el.scrollTop > 0 && el.getBoundingClientRect().bottom <= innerHeight;
                }), true, 'long settings remain scrollable inside the popup');
                await hostPage.evaluate(() => {
                    document.documentElement.dataset.stsmTheme = 'dark';
                    document.querySelector('#stsm-panel-settings').hidden = true;
                    document.querySelector('#stsm-panel-summary').hidden = false;
                    for (const tab of document.querySelectorAll('.stsm-tab')) tab.setAttribute('aria-selected', String(tab.dataset.tab === 'summary'));
                });
                await hostPage.screenshot({ path: fileURLToPath(new URL(`workbench-dark-${width}.png`, output)), animations: 'disabled' });
                assert.notEqual(await afterLast.evaluate(el => getComputedStyle(el).backgroundColor), 'rgb(255, 255, 255)');
                for (const theme of themes) {
                    await hostPage.mouse.move(1, 1);
                    await hostPage.evaluate(theme => { document.documentElement.dataset.stsmTheme = theme; }, theme);
                    const colors = await hostPage.locator('#stsm-root').evaluate(el => {
                        const styles = selector => getComputedStyle(el.querySelector(selector));
                        const surface = getComputedStyle(el);
                        const button = styles('#stsm-summarize');
                        const progress = styles('.stsm-summary-status');
                        return {
                            scheme: surface.colorScheme, fill: button.backgroundColor,
                            neutral: [surface.backgroundColor, progress.backgroundColor, surface.color],
                            subtleButton: styles('#stsm-range-after-last').backgroundColor,
                            border: styles('#stsm-range-after-last').borderTopColor,
                            rangeButtons: [...el.querySelectorAll('.stsm-range-column .menu_button')].map(button => {
                                const { backgroundColor, borderTopColor, borderTopWidth } = getComputedStyle(button);
                                return [backgroundColor, borderTopColor, borderTopWidth];
                            }),
                            range: styles('.stsm-range-editor').backgroundColor,
                            areaBorders: [progress.borderTopColor, styles('.stsm-range-editor').borderTopColor],
                            leaf: surface.getPropertyValue('--stsm-theme-progress').trim(),
                            palette: [...surface].filter(key => key.startsWith('--stsm-theme-') && key !== '--stsm-theme-border')
                                .map(key => surface.getPropertyValue(key).trim()).filter(value => /^#[\da-f]{6}$/.test(value))
                                .map(value => value.slice(1)),
                            pairs: [
                                [button.color, button.backgroundColor],
                                [surface.color, surface.backgroundColor],
                                [styles('.stsm-summary-status-item dt').color, progress.backgroundColor],
                                [styles('.stsm-summary-status-item dd').color, progress.backgroundColor],
                            ],
                        };
                    });
                    assert.equal(colors.scheme, darkThemes.includes(theme) ? 'dark' : 'light');
                    if (theme === 'classic-blue') {
                        assert.equal(colors.fill, 'rgb(49, 89, 199)', 'the original blue fill');
                        assert.equal(colors.pairs[3][0], 'rgb(41, 78, 171)', 'the original blue emphasis');
                        assert.deepEqual(colors.neutral, ['rgb(253, 253, 254)', 'rgb(245, 246, 248)', 'rgb(32, 37, 49)']);
                        assert.equal(colors.border, 'rgba(0, 0, 0, 0)');
                    } else if (theme === 'sage') {
                        assert.equal(colors.leaf, '#9dc57e', 'progress keeps the original leaf color');
                        assert.equal(colors.fill, 'rgb(157, 197, 126)', 'keeps the requested leaf-green summary button');
                        assert.equal(colors.pairs[0][0], 'rgb(255, 255, 255)', 'keeps the original white action text');
                        assert.equal(colors.pairs[3][0], 'rgb(77, 113, 62)', 'numbers use a higher-contrast leaf accent');
                        assert.equal(colors.subtleButton, 'rgb(255, 255, 255)');
                        assert.equal(colors.border, 'rgba(0, 0, 0, 0)');
                        assert.deepEqual(colors.neutral, ['rgb(253, 253, 254)', 'rgb(245, 246, 248)', 'rgb(32, 37, 49)']);
                    } else if (sourcePalettes[theme]) {
                        const expected = [...sourcePalettes[theme]];
                        if (lightPalettesWithNeutralInk.includes(theme)) expected.push('202124', '4e5158');
                        if (['blue-candy', 'dark'].includes(theme)) expected.push('ffffff');
                        assert.deepEqual([...new Set(colors.palette)].sort(), expected.toSorted(), theme);
                    }
                    const rgbChannels = color => {
                        assert.match(color, /^(?:rgb\(|color\(srgb )/);
                        return color.match(/[\d.]+/g).slice(0, 3).map(Number)
                            .map(value => color.startsWith('rgb(') ? value / 255 : value);
                    };
                    const luminance = rgb => {
                        const [r, g, b] = rgbChannels(rgb).map(value => {
                            return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
                        });
                        return 0.2126 * r + 0.7152 * g + 0.0722 * b;
                    };
                    for (const [index, pair] of colors.pairs.entries()) {
                        if (index === 0 && theme === 'sage') continue;
                        const minimum = index === 0 && theme === 'blue-candy' ? 2.9 : 4.5;
                        const [low, high] = pair.map(luminance).sort((a, b) => a - b);
                        assert.ok((high + 0.05) / (low + 0.05) >= minimum, `${theme} contrast: ${pair.join(' / ')}`);
                    }
                    assert.ok(colors.rangeButtons.every(button => JSON.stringify(button) === JSON.stringify(colors.rangeButtons[0])),
                        `${theme} range actions share the same surface and border`);
                    if (!['sage', 'classic-blue'].includes(theme)) {
                        const edge = rgbChannels(colors.border);
                        const base = rgbChannels(colors.subtleButton);
                        const edgeDistance = Math.max(...edge.map((value, index) => Math.abs(value - base[index])));
                        assert.ok(edgeDistance >= 0.08 && edgeDistance <= 0.14,
                            `${theme} subtle border: ${colors.border} / ${colors.subtleButton}`);
                    }
                    const primary = hostPage.locator('#stsm-summarize');
                    await primary.hover();
                    const normalAndHover = [colors.pairs[0], await primary.evaluate(el => {
                        const { color, backgroundColor } = getComputedStyle(el);
                        return [color, backgroundColor];
                    })];
                    for (const [ink, fill] of normalAndHover) {
                        if (luminance(fill) < 0.53) assert.ok(luminance(ink) > 0.85, `${theme} dark and midtone fill uses light text`);
                    }
                    assert.equal((await auditControlContrast(dialog)).some(issue => issue.id === 'stsm-summarize'), false,
                        `${theme} hovered summary button remains legible`);
                    await hostPage.mouse.move(1, 1);
                    if (lightPalettesWithNeutralInk.includes(theme)) {
                        const paper = rgbChannels(colors.neutral[0]);
                        for (const background of [colors.neutral[1], colors.range]) {
                            assert.ok(rgbChannels(background).some((channel, index) => Math.abs(channel - paper[index]) >= 0.045),
                                `${theme} separates panels from the paper without an outline`);
                        }
                        assert.deepEqual(colors.areaBorders, ['rgba(0, 0, 0, 0)', 'rgba(0, 0, 0, 0)']);
                    }
                    if (['night-pop', 'graphite'].includes(theme)) {
                        const paper = rgbChannels(colors.neutral[0]);
                        const field = rgbChannels(colors.range);
                        const panel = rgbChannels(colors.neutral[1]);
                        assert.ok(field.every((channel, index) => channel - Math.max(paper[index], panel[index]) >= 0.05),
                            `${theme} keeps inputs visible on both dark surfaces`);
                    }
                    await hostPage.screenshot({ path: fileURLToPath(new URL(`theme-${theme}-${width}.png`, output)), animations: 'disabled' });
                    if (width === 360) {
                        for (const view of ['records', 'memory', 'connection', 'settings', 'summary']) {
                            const tab = hostPage.locator(`.stsm-tab[data-tab="${view}"]`);
                            await tab.click();
                            assert.equal(await tab.getAttribute('aria-selected'), 'true');
                            const issues = (await auditControlContrast(dialog)).filter(issue => theme !== 'sage' || issue.id !== 'stsm-summarize');
                            assert.deepEqual(issues, [], `${theme} / ${view} controls`);
                            if (theme === 'rose') {
                                const clicked = await inspectControl(`.stsm-tab[data-tab="${view}"]`);
                                await hostPage.mouse.move(1, 1);
                                assert.deepEqual(await inspectControl(`.stsm-tab[data-tab="${view}"]`), clicked,
                                    'selected rose tab retains its colors under the pointer');
                                if (view === 'records') {
                                    await tab.hover();
                                    await hostPage.screenshot({ path: fileURLToPath(new URL('rose-records-selected-360.png', output)), animations: 'disabled' });
                                }
                            }
                        }
                    }
                }
                const legacyTheme = await hostPage.addStyleTag({ content: `
                    :root { --SmartThemeBodyColor: #463342; --SmartThemeBlurTintColor: #fff5f8; --SmartThemeBorderColor: #dbbac5; }
                    #stsm-root .menu_button { background-color: #e8ccd6 !important; }
                ` });
                const modernMarkup = await dialog.locator('.popup-content').innerHTML();
                await hostPage.evaluate(async markup => {
                    await window.applyFixtureTheme('legacy');
                    const shell = document.querySelector('dialog');
                    shell.classList.remove('stsm-dialog-shell');
                    shell.classList.add('large_dialogue_popup');
                    shell.querySelector('.popup-content').innerHTML = markup;
                }, legacyMarkup);
                const legacy = await hostPage.locator('#stsm-root').evaluate(root => {
                    const styles = getComputedStyle(root);
                    return [styles.color, styles.getPropertyValue('--stsm-theme-fill').trim(),
                        getComputedStyle(root.querySelector('#stsm-range-after-last')).backgroundColor,
                        getComputedStyle(root.closest('dialog')).backgroundColor,
                        root.firstElementChild.className, Boolean(root.querySelector('.stsm-summary-workspace')),
                        [...document.querySelectorAll('link[href*="/stsm/style"]')].map(link => link.media),
                    ];
                });
                assert.deepEqual(legacy, ['rgb(70, 51, 66)', '', 'rgb(232, 204, 214)', 'rgb(255, 245, 248)',
                    'stsm-tabs', false, ['not all', 'all']]);
                await hostPage.screenshot({ path: fileURLToPath(new URL(`theme-legacy-${width}.png`, output)), animations: 'disabled' });
                await hostPage.evaluate(async markup => {
                    await window.applyFixtureTheme('classic-blue');
                    const shell = document.querySelector('dialog');
                    shell.classList.remove('large_dialogue_popup');
                    shell.classList.add('stsm-dialog-shell');
                    shell.querySelector('.popup-content').innerHTML = markup;
                }, modernMarkup);
                assert.equal((await inspectControl('#stsm-summarize'))[1], 'rgb(49, 89, 199)', 'modern palette returns without a reload');
                await legacyTheme.evaluate(el => el.remove());
                await hostPage.evaluate(() => {
                    delete document.documentElement.dataset.stsmTheme;
                    for (const panel of document.querySelectorAll('.stsm-panel')) panel.hidden = panel.id !== 'stsm-panel-records';
                });
                const recordsDialog = await dialog.boundingBox();
                await dialog.evaluate((el, markup) => {
                    el.classList.remove('wide_dialogue_popup');
                    el.querySelector('.popup-content').innerHTML = markup;
                }, fullscreenMarkup);
                const narrowTheme = await hostPage.addStyleTag({ content: `
                    body dialog.popup:not(:has(#stsm-root)) {
                        width: 240px !important; max-width: 240px !important; height: 440px !important;
                    }` });
                const fullscreenDialog = await dialog.boundingBox();
                assert.ok(fullscreenDialog.width > recordsDialog.width && fullscreenDialog.height >= recordsDialog.height,
                    `enlarged dialog is actually bigger: ${JSON.stringify({ recordsDialog, fullscreenDialog })}`);
                assert.equal(await dialog.locator('.stsm-record-list').evaluate(el => {
                    const header = document.querySelector('.stsm-records-fullscreen-toolbar');
                    const footer = document.querySelector('.popup-controls');
                    const before = header.getBoundingClientRect().top;
                    el.scrollTop = el.scrollHeight;
                    const scrolled = el.scrollTop > 0 && before === header.getBoundingClientRect().top
                        && footer.getBoundingClientRect().bottom <= innerHeight
                        && el.scrollWidth <= el.clientWidth + 1;
                    el.scrollTop = 0;
                    return scrolled;
                }), true, 'only the records list scrolls');
                await checkCompactActions(dialog.locator('.stsm-record-actions').first().locator('button'), { max: 30, sameRow: true });
                await hostPage.screenshot({ path: fileURLToPath(new URL(`records-fullscreen-${width}.png`, output)), animations: 'disabled' });
                await dialog.evaluate((el, markup) => {
                    el.classList.add('wide_dialogue_popup', 'large_dialogue_popup', 'vertical_scrolling_dialogue_popup');
                    el.querySelector('.popup-content').innerHTML = markup;
                }, combinedPreviewMarkup);
                const combinedDialog = await dialog.boundingBox();
                assert.equal(combinedDialog.width, fullscreenDialog.width, 'combined preview uses the expanded width');
                assert.equal(combinedDialog.height, fullscreenDialog.height, 'combined preview uses the expanded height');
                const combinedLayout = await dialog.evaluate(el => {
                    const text = el.querySelector('.stsm-summary-combined-text');
                    const footer = el.querySelector('.popup-controls');
                    const content = el.querySelector('.popup-content');
                    const before = footer.getBoundingClientRect().top;
                    text.scrollTop = text.scrollHeight;
                    const gap = before - text.getBoundingClientRect().bottom;
                    const result = { gap, textHeight: text.clientHeight, dialogHeight: el.clientHeight,
                        scroll: text.scrollTop, footerStable: before === footer.getBoundingClientRect().top,
                        overflow: content.scrollHeight - content.clientHeight };
                    text.scrollTop = 0;
                    return result;
                });
                assert.ok(combinedLayout.gap >= 0 && combinedLayout.gap <= 12 && combinedLayout.textHeight > combinedLayout.dialogHeight * 0.75
                    && combinedLayout.scroll > 0 && combinedLayout.footerStable && combinedLayout.overflow <= 1,
                `combined text fills the space above the footer and scrolls independently: ${JSON.stringify(combinedLayout)}`);
                await hostPage.screenshot({ path: fileURLToPath(new URL(`combined-preview-expanded-${width}.png`, output)), animations: 'disabled' });
                if (width === 360) {
                    const viewport = hostPage.viewportSize();
                    await hostPage.setViewportSize({ ...viewport, width: 320 });
                    assert.equal(await dialog.locator('.stsm-summary-combined-heading').evaluate(el => {
                        const toc = el.querySelector('.stsm-summary-toc-button');
                        toc.hidden = false;
                        const title = el.querySelector('.stsm-section-title');
                        const actions = el.querySelector('.stsm-summary-combined-actions');
                        const audit = actions.querySelector('.stsm-record-preview-audit');
                        const bounds = actions.getBoundingClientRect();
                        const titleText = document.createRange();
                        titleText.selectNodeContents(title);
                        const fits = audit.textContent === 'AI로 점검' && audit.childElementCount === 0
                            && audit.scrollWidth <= audit.clientWidth + 1
                            && titleText.getClientRects().length === 1 && titleText.getBoundingClientRect().right <= bounds.left
                            && bounds.right <= el.getBoundingClientRect().right + 1 && bounds.height <= 32;
                        toc.hidden = true;
                        return fits;
                    }), true, 'the visible audit label fits in the 320px preview header alongside the contents menu');
                    await hostPage.setViewportSize(viewport);
                }
                assert.equal(await dialog.evaluate(el => {
                    const info = el.querySelector('.stsm-summary-combined-info');
                    const text = el.querySelector('.stsm-summary-combined-text');
                    const footer = el.querySelector('.popup-controls');
                    const footerTop = footer.getBoundingClientRect().top;
                    const textHeight = text.clientHeight;
                    info.closest('details').open = true;
                    const extraDetails = document.createElement('div');
                    extraDetails.textContent = 'Additional token details. '.repeat(300);
                    info.append(extraDetails);
                    info.scrollTop = info.scrollHeight;
                    return info.scrollTop > 0 && text.clientHeight === textHeight
                        && footer.getBoundingClientRect().top === footerTop;
                }), true, 'expanded statistics cannot crowd out the preview text or footer');
                await dialog.evaluate(el => {
                    el.classList.remove('wide_dialogue_popup', 'large_dialogue_popup', 'vertical_scrolling_dialogue_popup');
                });
                await narrowTheme.evaluate(el => el.remove());
                await dialog.evaluate(el => {
                    el.classList.add('stsm-dialog-decision');
                    const footer = el.querySelector('.popup-controls');
                    footer.querySelector('.popup-button-ok').textContent = '수정하기';
                    const cancel = document.createElement('button');
                    cancel.className = 'menu_button popup-button popup-button-cancel';
                    cancel.textContent = '취소';
                    footer.append(cancel);
                });
                for (const [mode, markup] of [['manual', manualAtlasMarkup], ['correction', atlasMarkup], ['person', personAtlasMarkup]]) {
                    await dialog.locator('.popup-content').evaluate((el, markup) => { el.innerHTML = markup; }, markup);
                    assert.equal(await dialog.locator('.stsm-atlas-editor').evaluate(el => {
                        const fields = el.querySelector('.stsm-atlas-editor-fields');
                        const footer = el.closest('dialog').querySelector('.popup-controls');
                        return fields.scrollWidth <= fields.clientWidth + 1
                            && fields.getBoundingClientRect().bottom <= footer.getBoundingClientRect().top;
                    }), true, `${mode} atlas form fits above the footer`);
                    if (mode === 'person') {
                        assert.equal(await dialog.locator('.stsm-atlas-editor-fields').evaluate(el => {
                            const footer = el.closest('dialog').querySelector('.popup-controls');
                            const before = footer.getBoundingClientRect().top;
                            el.scrollTop = el.scrollHeight;
                            return el.scrollTop > 0 && before === footer.getBoundingClientRect().top;
                        }), true, 'long atlas forms scroll without moving the actions');
                        if (width <= 390) assert.equal(await dialog.locator('.stsm-relationship-editor-row').evaluate(el => {
                            const target = el.querySelector('[data-target-name]').getBoundingClientRect();
                            const remove = el.querySelector(':scope > button').getBoundingClientRect();
                            return Math.abs(target.top - remove.top) <= 1 && target.right < remove.left;
                        }), true, 'relationship tools align with the name on mobile');
                    }
                    await hostPage.screenshot({ path: fileURLToPath(new URL(`atlas-editor-${mode}-${width}.png`, output)), animations: 'disabled' });
                }
                if (width === 360) {
                    await dialog.locator('.popup-content').evaluate((el, markup) => { el.innerHTML = markup; }, manualAtlasMarkup);
                    for (const theme of themes) {
                        await hostPage.evaluate(theme => { document.documentElement.dataset.stsmTheme = theme; }, theme);
                        assert.deepEqual(await auditControlContrast(dialog), [], `${theme} atlas editor controls`);
                        if (['night-pop', 'graphite'].includes(theme)) {
                            assert.equal(await dialog.locator('.stsm-atlas-editor textarea').first()
                                .evaluate(el => getComputedStyle(el).backgroundColor), 'rgb(56, 58, 64)');
                            await hostPage.screenshot({ path: fileURLToPath(new URL(`atlas-editor-${theme}-360.png`, output)), animations: 'disabled' });
                        }
                    }
                }
            } finally { await hostPage.close(); }
        }
        assert.equal(await main.locator('.stsm-summary-config-body').isVisible(), false);
        await page.screenshot({ path: fileURLToPath(new URL(`refresh-light-${width}.png`, output)), fullPage: true });
        await main.locator('.stsm-summary-config > summary').click();
        assert.equal(await main.locator('.stsm-summary-config-body').isVisible(), true);
        await main.getByRole('tab', { name: '기록', exact: true }).click();
        await contents.locator('summary').click();
        await contents.getByRole('button', { name: '번역 설정' }).click();
        assert.equal(await main.locator('.stsm-translation-settings').evaluate(el => el.open), true);
        await main.locator('.stsm-translation-settings > summary').click();
        const card = main.locator('.stsm-record');
        assert.equal(await card.evaluate(el => el.scrollWidth <= el.clientWidth + 1), true);
        await page.screenshot({ path: fileURLToPath(new URL(`refresh-records-${width}.png`, output)), fullPage: true });
        await page.evaluate(() => window.renderRecordTokenFixture());
        const checkTokenSections = async container => {
            const breakdown = container.locator('.stsm-token-breakdown');
            await breakdown.locator(':scope > summary').click();
            const sections = breakdown.locator('.stsm-record-section-breakdown');
            const calls = await page.evaluate(() => window.recordTokenDetailCalls || 0);
            assert.equal(await sections.evaluate(el => el.open), false);
            assert.equal(await sections.locator('.stsm-record-section-group').count(), 0);
            await sections.locator('summary').click();
            const rows = sections.locator('.stsm-record-section-group');
            await rows.nth(1).getByText('주요 대사', { exact: true }).waitFor();
            assert.match(await rows.first().innerText(), /상시기억[\s\S]+플롯[\s\S]+27[\s\S]+67.5%/);
            assert.match(await rows.nth(1).innerText(), /장기기억[\s\S]+주요 대사[\s\S]+15[\s\S]+75.0%/);
            assert.deepEqual(await rows.evaluateAll(groups => groups.map(group => group.scrollWidth <= group.clientWidth + 1)), [true, true]);
            assert.equal(await page.evaluate(() => window.recordTokenDetailCalls), calls + 1);
        };
        await checkTokenSections(main);
        await page.screenshot({ path: fileURLToPath(new URL(`record-token-sections-${width}.png`, output)), fullPage: true });
        await page.evaluate(() => window.openTokenPreviewFixture());
        const tokenPreview = page.locator('.stsm-prompt-preview');
        const previewBody = tokenPreview.locator('.stsm-summary-combined-text');
        const previewHeight = () => previewBody.evaluate(el => el.clientHeight);
        const stats = tokenPreview.locator('.stsm-summary-combined-stats');
        const originalHeight = await previewHeight();
        assert.equal(await stats.evaluate(el => el.open), false);
        await stats.locator(':scope > summary').click();
        await checkTokenSections(tokenPreview);
        assert.equal(await previewHeight(), originalHeight, 'opening token stats does not shrink the reading area');
        const original = await previewBody.textContent();
        const findPreview = tokenPreview.getByRole('button', { name: '합본에서 찾기' });
        await findPreview.click();
        assert.equal(await stats.evaluate(el => el.open), false);
        const query = tokenPreview.getByRole('searchbox', { name: '합본 검색어' });
        assert.equal(await query.evaluate(el => el === document.activeElement), true);
        const searchStatus = tokenPreview.locator('.stsm-summary-combined-search [role="status"]');
        await query.fill('fixture');
        assert.equal(await searchStatus.innerText(), '1 / 2');
        assert.equal(await previewBody.locator('mark').innerText(), 'fixture');
        await query.press('Enter');
        assert.equal(await searchStatus.innerText(), '2 / 2');
        assert.equal(await previewBody.locator('mark').innerText(), 'FIXTURE');
        assert.ok(await previewBody.evaluate(el => el.scrollTop > 0), 'jump to the distant match scrolls the preview');
        const withSearch = await previewHeight();
        await tokenPreview.getByRole('button', { name: '편하게 보기' }).click();
        assert.equal(await previewHeight(), withSearch, 'mode and contents controls fit without an extra row');
        assert.equal(await tokenPreview.getByRole('button', { name: '원문 보기' }).evaluate(el => el.scrollWidth <= el.clientWidth + 1),
            true, 'the mode label is not clipped by icon button sizing');
        const headings = previewBody.locator('.stsm-summary-reading-block > h3');
        assert.deepEqual(await headings.allTextContents(), ['시간순 요약 레코드', '인물 도감']);
        assert.equal(await headings.evaluateAll(items => new Set(items.map(el => getComputedStyle(el).borderInlineStartColor)).size), 2);
        assert.equal(await previewBody.locator('[data-kind="people"] mark').innerText(), 'FIXTURE');
        const recordCards = previewBody.locator('[data-kind="records"] > article');
        assert.equal(await recordCards.count(), 3, 'every actual record gets a separate card');
        assert.deepEqual(await recordCards.locator('.stsm-summary-reading-range').allInnerTexts(), ['#0-9 | Garden', 'Supplement', '#10 ~ #14']);
        assert.doesNotMatch(await previewBody.innerText(), /<\/?Summary/);
        assert.equal(await recordCards.evaluateAll(cards => {
            const [first, second] = cards;
            return getComputedStyle(first).backgroundColor !== 'rgba(0, 0, 0, 0)'
                && second.getBoundingClientRect().top > first.getBoundingClientRect().bottom;
        }), true, 'the cards have their own surfaces and a visible gap');
        assert.equal(await previewBody.locator('.stsm-summary-reading-record-title > strong').innerText(), 'First fixture meeting');
        assert.equal(await previewBody.locator('[data-kind="records"] ul > li').first().innerText(), 'They met again [x].');
        assert.equal(await previewBody.locator('blockquote').innerText(), 'A: "I will stay."');
        assert.equal(await previewBody.locator('[data-kind="people"] h4').innerText(), 'Rowan');
        assert.equal(await previewBody.locator('[data-kind="people"] li strong').innerText(), 'role:');
        await tokenPreview.getByRole('button', { name: '이전 결과' }).click();
        assert.equal(await searchStatus.innerText(), '1 / 2');
        await query.fill('[x]');
        assert.equal(await searchStatus.innerText(), '1 / 2', 'query metacharacters are treated literally');
        await tokenPreview.getByRole('button', { name: '합본 전체 복사' }).click();
        assert.equal(await page.evaluate(() => window.copiedTokenPreview), original);
        await query.fill('##');
        assert.equal(await previewBody.locator('.stsm-summary-reading-match').innerText(), 'Rowan');
        await query.fill('</Summary>');
        assert.equal(await searchStatus.innerText(), '1 / 3');
        assert.equal(await recordCards.first().evaluate(el => el.classList.contains('stsm-summary-reading-match')), true);
        await query.fill('missing');
        assert.equal(await searchStatus.innerText(), '결과 없음');
        assert.equal(await tokenPreview.getByRole('button', { name: '다음 결과' }).isDisabled(), true);
        await query.press('Escape');
        assert.equal(await query.isVisible(), false);
        assert.equal(await findPreview.getAttribute('aria-expanded'), 'false');
        const toc = tokenPreview.getByRole('combobox', { name: '합본 목차' });
        await page.emulateMedia({ reducedMotion: 'reduce' });
        await toc.selectOption('1');
        assert.equal(await headings.last().evaluate(el => {
            const parent = el.closest('.stsm-summary-combined-text');
            const target = el.getBoundingClientRect();
            const bounds = parent.getBoundingClientRect();
            return parent.scrollTop > 0 && target.top >= bounds.top && target.bottom <= bounds.bottom;
        }), true, 'the contents menu scrolls to the selected block');
        await toc.selectOption('0');
        await page.screenshot({ path: fileURLToPath(new URL(`combined-reading-${width}.png`, output)), animations: 'disabled' });
        await page.emulateMedia({ reducedMotion: null });
        await tokenPreview.getByRole('button', { name: '원문 보기', exact: true }).click();
        assert.equal(await toc.isVisible(), false);
        assert.equal(await previewBody.textContent(), original);
        assert.equal(await previewBody.locator('b').count(), 0, 'summary markup remains literal');
        await tokenPreview.getByRole('button', { name: 'AI로 점검' }).click();
        const audit = page.locator('.stsm-summary-audit');
        const auditQuestion = audit.getByRole('textbox', { name: '합본 점검 질문' });
        const auditMessages = audit.locator('.stsm-memory-message');
        const archive = audit.getByRole('button', { name: '저장한 점검 대화' });
        const archiveMenu = audit.locator('[data-audit-menu]');
        const currentRow = archiveMenu.locator('[aria-current="true"]');
        await audit.getByRole('button', { name: '점검하기' }).click();
        const editShortcut = audit.getByRole('button', { name: '#0 ~ #9 레코드 수정' });
        await editShortcut.waitFor();
        assert.equal(await auditMessages.count(), 2);
        assert.equal(await audit.locator('[data-audit-reference]').count(), 1, 'only references from the current summary can open an editor');
        assert.equal(await audit.locator('.stsm-memory-messages b').count(), 0);
        assert.match(await page.evaluate(() => window.auditPrompt), /"reference":"R1","text":"<Summary range/);
        await editShortcut.click();
        assert.equal(await page.evaluate(() => window.auditEditedRecord), 'preview-audit-first');
        const auditId = await currentRow.getAttribute('data-audit-session');
        assert.ok(auditId);
        await audit.getByRole('button', { name: '대화 고정', exact: true }).click();
        await archive.locator('[data-audit-current-pin]').waitFor();
        await auditQuestion.fill('주요 대사는 남겨줘.');
        await page.evaluate(() => { window.failAudit = true; });
        await audit.getByRole('button', { name: '질문하기' }).click();
        await audit.getByText('Mock audit failed').waitFor();
        assert.equal(await auditMessages.count(), 2);
        assert.equal(await auditQuestion.inputValue(), '주요 대사는 남겨줘.');
        await page.evaluate(() => { window.failAudit = false; });
        await audit.getByRole('button', { name: '질문하기' }).click();
        await auditMessages.nth(3).waitFor();
        assert.match(await page.evaluate(() => window.auditPrompt), /# Recent audit conversation[\s\S]+중복된 부분은 줄일 수 있어요[\s\S]+주요 대사는 남겨줘/);
        await page.screenshot({ path: fileURLToPath(new URL(`summary-audit-${width}.png`, output)), animations: 'disabled' });
        const auditPopup = page.locator('.test-popup:has(.stsm-summary-audit)');
        await auditPopup.locator('.test-submit').click();
        await tokenPreview.getByRole('button', { name: 'AI로 점검' }).click();
        await auditMessages.nth(3).waitFor();
        assert.equal(await currentRow.getAttribute('data-audit-session'), auditId);
        const proposals = audit.locator('.stsm-audit-proposals');
        await proposals.getByText('크게 보기').first().click();
        const reader = page.locator('.stsm-audit-reader');
        const entryCounts = reader.locator('[data-entry-tokens] b');
        assert.equal(await entryCounts.count(), 2);
        const originalCounts = await entryCounts.allTextContents();
        assert.equal(await reader.locator('del').textContent(), 'First fixture');
        assert.equal(await reader.locator('ins').textContent(), 'Garden');
        await reader.locator('input').check();
        await reader.getByText('1,000 → 970').waitFor();
        await reader.getByText('번역', { exact: true }).click();
        await reader.getByText('원문', { exact: true }).waitFor();
        assert.equal(await reader.locator('ins').textContent(), '정원에서의');
        assert.deepEqual(await entryCounts.allTextContents(), originalCounts);
        const stacked = width < 490;
        const columnCount = () => reader.locator('.stsm-audit-diff').evaluate(el => getComputedStyle(el).gridTemplateColumns.split(' ').length);
        await reader.getByLabel(stacked ? '좌우로 보기' : '상하로 보기').click();
        assert.equal(await columnCount(), stacked ? 2 : 1);
        await reader.getByLabel('다음 제안').click();
        await reader.getByText('원문', { exact: true }).waitFor();
        assert.equal(await reader.locator('.stsm-audit-diff p').first().textContent(), '유리 장식');
        assert.equal(await columnCount(), stacked ? 2 : 1);
        await reader.getByLabel('이전 제안').click();
        assert.equal(await reader.locator('ins').textContent(), '정원에서의');
        assert.equal(await page.evaluate(() => window.auditTranslations), 4);
        await reader.getByText('원문', { exact: true }).click();
        assert.equal(await reader.locator('ins').textContent(), 'Garden');
        assert.ok(await reader.evaluate(el => el.scrollWidth <= el.clientWidth + 1));
        await reader.getByLabel('다음 제안').click();
        assert.equal(await reader.locator('input').isChecked(), false);
        assert.equal(await reader.locator('ins').count(), 0);
        assert.ok(await reader.locator('del').first().innerText().then(text => text.includes('pocket')));
        assert.equal(await columnCount(), stacked ? 2 : 1);
        assert.ok(await reader.evaluate(el => el.scrollWidth <= el.clientWidth + 1));
        await reader.getByLabel(stacked ? '상하로 보기' : '좌우로 보기').click();
        assert.equal(await columnCount(), stacked ? 1 : 2);
        if (stacked) await reader.getByLabel('좌우로 보기').click();
        await reader.locator('.stsm-audit-reader-body').evaluate(el => { el.scrollTop = 150; });
        assert.ok(await reader.locator('.stsm-audit-diff > div').last().evaluate(el =>
            el.getBoundingClientRect().top >= el.closest('.stsm-audit-reader-body').getBoundingClientRect().top - 1));
        await page.screenshot({ path: fileURLToPath(new URL(`audit-reader-${width}.png`, output)), animations: 'disabled' });
        await reader.getByLabel('이전 제안').click();
        assert.equal(await reader.locator('.stsm-audit-reader-body').evaluate(el => el.scrollTop), 0);
        assert.ok(await reader.locator('input').isChecked());
        await page.locator('.test-popup:has(.stsm-audit-reader) .test-submit').click();
        assert.ok(await proposals.locator('input').first().isChecked());
        await proposals.locator('summary').first().click();
        await proposals.getByText('제안 편집').first().waitFor();
        await page.screenshot({ path: fileURLToPath(new URL(`audit-compare-${width}.png`, output)), animations: 'disabled' });
        await proposals.getByText('제안 편집').first().click();
        await proposals.locator('textarea').fill('정원에서 첫 만남');
        await proposals.getByText('제안 저장').click();
        await proposals.locator('textarea').waitFor({ state: 'detached' });
        assert.equal(await page.evaluate(() => window.auditApplied), undefined);
        await proposals.getByText('전체 선택').click();
        await proposals.locator('input').last().uncheck();
        await proposals.getByText('1,224 → 1,130').waitFor();
        await proposals.getByText('1,000 → 970').waitFor();
        await page.screenshot({ path: fileURLToPath(new URL(`audit-tokens-${width}.png`, output)), animations: 'disabled' });
        await proposals.getByText('2건 적용').click();
        await proposals.getByText(/숨김 · 적용됨/).waitFor();
        assert.equal(await page.evaluate(() => window.auditHidden), true);
        assert.deepEqual(await page.evaluate(() => window.auditApplied.data.plot), ['정원에서 첫 만남']);
        const historyPanel = page.locator('.stsm-audit-history');
        const closeHistory = page.locator('.test-popup:has(.stsm-audit-history) .test-submit');
        await audit.getByLabel('AI 변경 이력').click();
        await historyPanel.getByText('모두 되돌리기').waitFor();
        assert.ok(await historyPanel.evaluate(el => el.scrollWidth <= el.clientWidth + 1));
        await page.screenshot({ path: fileURLToPath(new URL(`audit-history-${width}.png`, output)), animations: 'disabled' });
        await historyPanel.getByText('모두 되돌리기').click();
        await historyPanel.getByText('이 버전으로').waitFor();
        assert.equal(await page.evaluate(() => window.auditHidden), false);
        assert.deepEqual(await page.evaluate(() => window.auditApplied.data.plot), ['First fixture meeting']);
        await closeHistory.click();
        await proposals.getByText(/숨김 · 비활성/).waitFor();
        await proposals.locator('input:enabled').last().check();
        await proposals.getByText('1건 적용').click();
        await proposals.getByText(/내용 수정 · 적용됨/).waitFor();
        await audit.getByLabel('AI 변경 이력').click();
        await historyPanel.locator('[data-seq="2"]').getByText('현재').waitFor();
        await page.screenshot({ path: fileURLToPath(new URL(`audit-branch-${width}.png`, output)), animations: 'disabled' });
        await historyPanel.locator('[data-seq="1"]').getByText('이 버전으로').click();
        await historyPanel.locator('[data-seq="1"]').getByText('현재').waitFor();
        await closeHistory.click();
        await proposals.getByText(/숨김 · 적용됨/).waitFor();
        assert.equal(await page.evaluate(() => window.auditHidden), true);
        assert.equal(await audit.getByRole('button', { name: '대화 고정 해제' }).getAttribute('aria-pressed'), 'true');
        const messagesHeight = await audit.locator('.stsm-memory-messages').evaluate(el => el.offsetHeight);
        await archive.press('ArrowDown');
        assert.equal(await archive.getAttribute('aria-expanded'), 'true');
        assert.equal(await audit.locator('.stsm-memory-messages').evaluate(el => el.offsetHeight), messagesHeight);
        assert.equal(await currentRow.evaluate(el => el === document.activeElement), true);
        await currentRow.press('Escape');
        assert.equal(await archiveMenu.isVisible(), false);
        assert.equal(await archive.evaluate(el => el === document.activeElement), true);
        await archive.click();
        await archiveMenu.getByRole('button', { name: '새 점검 대화' }).click();
        await auditQuestion.fill('최근 항목 점검');
        await audit.getByRole('button', { name: '점검하기' }).click();
        await auditMessages.nth(1).waitFor();
        await archive.click();
        const pinnedGroup = archiveMenu.locator('[data-audit-group="pinned"]');
        const recentGroup = archiveMenu.locator('[data-audit-group="recent"]');
        assert.equal(await pinnedGroup.locator('strong').innerText(), '고정');
        assert.equal(await recentGroup.locator('strong').innerText(), '최근');
        assert.equal(await pinnedGroup.locator('.fa-thumbtack').isVisible(), true);
        assert.equal(await recentGroup.locator('[aria-current="true"] .fa-check').isVisible(), true);
        await page.screenshot({ path: fileURLToPath(new URL(`summary-audit-archive-${width}.png`, output)), animations: 'disabled' });
        await currentRow.press('ArrowUp');
        const pinnedRow = pinnedGroup.locator('[data-audit-session]');
        assert.equal(await pinnedRow.evaluate(el => el === document.activeElement), true);
        await pinnedRow.press('Enter');
        await auditMessages.nth(3).waitFor();
        assert.equal(await currentRow.getAttribute('data-audit-session'), auditId);
        assert.equal(await proposals.getByText(/적용됨/).count(), 2);
        await audit.getByRole('button', { name: '대화 삭제' }).click();
        await page.locator('.test-popup:not([hidden]) .test-submit').click();
        await auditMessages.first().waitFor({ state: 'detached' });
        await pinnedGroup.waitFor({ state: 'detached' });
        assert.equal(await archiveMenu.locator('[data-audit-session]').count(), 2);
        await auditPopup.locator('.test-submit').click();
        await page.locator('.test-popup:has(.stsm-prompt-preview) .test-submit').click();
        await main.getByRole('tab', { name: '요약 설정' }).click();
        await contents.locator('summary').click();
        await contents.getByRole('button', { name: '압축 요약 레코드 내용 형식', exact: true }).click();
        await page.screenshot({ path: fileURLToPath(new URL(`template-polish-${width}.png`, output)), fullPage: true });
        const palettes = new Set([lightColors[3]]);
        for (const theme of themes.slice(1)) {
            await main.getByLabel('화면 테마').selectOption(theme);
            const colors = await themeColors();
            assert.equal(colors[1], colors[2]);
            palettes.add(colors[3]);
            if (theme === 'iris') {
                await page.screenshot({ path: fileURLToPath(new URL(`refresh-iris-${width}.png`, output)), fullPage: true });
            }
        }
        assert.equal(palettes.size, themes.length);
        await main.getByLabel('화면 테마').selectOption('legacy');
        assert.equal(await page.locator('html').getAttribute('data-stsm-theme'), 'legacy');
        await page.locator('.test-popup:not([hidden]) .test-cancel').click();
        await page.evaluate(() => window.mountThemePreview());
        assert.equal(await main.getByLabel('화면 테마').inputValue(), 'legacy');
        await main.getByRole('tab', { name: '요약 설정' }).click();
        await main.getByLabel('화면 테마').selectOption('classic-blue');
        assert.equal(await page.locator('html').getAttribute('data-stsm-theme'), 'classic-blue');
        await main.getByLabel('화면 테마').selectOption('light');
        await page.locator('.test-popup:not([hidden]) .test-cancel').click();
        await page.evaluate(() => window.openManual());
        await page.locator('[data-manual-author]').click();
        await page.locator('[data-author-input]').fill('이 수동 요약을 어떻게 정리할까?');
        assert.equal(await page.evaluate(() => window.authorCalls || 0), 0, 'typing does not trigger requests');
        await page.locator('[data-author-send]').click();
        await page.waitForFunction(() => document.querySelector('[data-author-history]')?.textContent.includes('대사는 보존'));
        assert.equal(await page.evaluate(() => window.lastSourceCount), 0);
        await page.locator('.test-popup:not([hidden]) .test-submit').click();
        assert.match(await page.locator('[data-author-status]').innerText(), /먼저 생성/);
        await page.evaluate(() => { window.failAuthor = true; });
        await page.locator('[data-author-input]').fill('실패할 요청');
        await page.locator('[data-author-send]').click();
        await page.waitForFunction(() => document.querySelector('[data-author-status]')?.textContent.includes('mock request failed'));
        assert.equal(await page.locator('.stsm-author-turn').count(), 2);
        assert.equal(await page.locator('[data-author-input]').inputValue(), '실패할 요청');
        await page.evaluate(() => { window.failAuthor = false; });
        await page.locator('input[value="write"]').check();
        await page.locator('[data-author-input]').fill('좋아 그대로 구조화해줘');
        await page.locator('[data-author-send]').click();
        await page.waitForFunction(() => document.querySelector('[data-author-version]')?.textContent === 'v1');
        assert.match(await page.locator('[data-author-render]').innerText(), /꽃처럼 부드러운 말/);
        assert.match(await page.locator('[data-author-render]').innerText(), /새 인물/);
        await page.evaluate(() => { window.invalidAuthor = true; });
        await page.locator('[data-author-input]').fill('형식 오류 테스트');
        await page.locator('[data-author-send]').click();
        await page.waitForFunction(() => document.querySelector('[data-author-status]')?.textContent.includes('JSON'));
        assert.equal(await page.locator('[data-author-version]').innerText(), 'v1');
        assert.equal(await page.locator('.stsm-author-turn').count(), 4);
        await page.evaluate(() => { window.invalidAuthor = false; window.deferAuthor = true; });
        await page.locator('[data-author-input]').fill('중단할 요청');
        await page.locator('[data-author-send]').click();
        await page.waitForFunction(() => typeof window.finishAuthor === 'function');
        await page.locator('[data-author-stop]').click();
        await page.evaluate(() => { window.finishAuthor(JSON.stringify({ plot: ['discarded'] })); window.deferAuthor = false; });
        await page.waitForFunction(() => !document.querySelector('[data-author-send]').disabled);
        assert.equal(await page.locator('[data-author-version]').innerText(), 'v1');
        assert.equal(await page.locator('.stsm-author-turn').count(), 4);
        await page.locator('[data-author-input]').fill('');
        await page.screenshot({ path: fileURLToPath(new URL(`author-${width}.png`, output)), fullPage: true });
        await checkCompactActions(page.locator('.stsm-manual-author :is([data-author-clear], [data-author-send], [data-author-stop]):visible'));
        await page.locator('.test-popup:not([hidden]) .test-cancel').click();
        assert.equal(await page.locator('[data-string-value]').first().inputValue(), '', 'closing author must not modify manual inputs');
        await page.locator('[data-manual-author]').click();
        assert.equal(await page.locator('[data-author-version]').innerText(), 'v1');
        await page.locator('.test-popup:not([hidden]) .test-submit').click();
        assert.equal(await page.locator('[data-string-value]').first().inputValue(), '옛 수동 요약을 구조화한 내용');
        assert.equal(await page.locator('[data-manual-atlas-count]').innerText(), '1');
        assert.equal(await page.evaluate(() => window.savedRecord), undefined, 'applying author draft does not save a record');
        await page.locator('.test-popup:not([hidden]) .test-cancel').click();
        await page.evaluate(() => window.openManual());
        await page.locator('[data-string-value]').first().fill('A가 B에게 꽃처럼 부드러운 말을 하겠다고 약속하고, 과거의 오해를 풀며 서로의 감정을 확인했다. '.repeat(4));
        const beforeToggle = await page.locator('[data-manual-position]').evaluate(element => element.getBoundingClientRect().top + scrollY);
        assert.equal(await page.locator('[data-manual-start]').isDisabled(), true);
        await page.locator('[data-manual-range]').check();
        const afterToggle = await page.locator('[data-manual-position]').evaluate(element => element.getBoundingClientRect().top + scrollY);
        assert.equal(beforeToggle, afterToggle, 'range toggle must not shift layout');
        await page.locator('[data-manual-last-range]').click();
        assert.equal(await page.locator('[data-manual-start]').inputValue(), '20');
        assert.equal(await page.locator('[data-manual-end]').inputValue(), '39');
        assert.equal(await page.locator('[data-manual-compression]').isChecked(), true);
        await page.locator('[data-manual-start]').fill('100');
        await page.locator('[data-manual-end]').fill('119');
        await page.locator('[data-manual-coverage]').check();
        await page.locator('[data-manual-author]').click();
        await page.locator('.stsm-author-options > summary').click();
        await page.locator('[data-author-source]').check();
        await page.locator('[data-author-output]').fill('2233');
        await page.locator('[data-author-input]').fill('원본과 비교해줘');
        await page.locator('[data-author-send]').click();
        await page.waitForFunction(() => document.querySelector('[data-author-history]')?.textContent.includes('대사는 보존'));
        assert.equal(await page.evaluate(() => window.lastSourceCount), 20);
        assert.equal(await page.evaluate(() => window.authorOutput), 2233);
        await page.locator('.test-popup:not([hidden]) .test-cancel').click();
        await page.locator('[data-manual-atlas-manage]').click();
        const addButton = await page.locator('[data-atlas-add]').boundingBox();
        assert.ok(addButton.width >= 76 && addButton.height <= 40, 'atlas write button must stay horizontal under narrow host button styles');
        await page.locator('[data-atlas-add]').click();
        await page.locator('.test-popup:not([hidden]) .test-submit').click();
        assert.equal(await page.locator('[data-manual-field="name"] input').isVisible(), true, 'invalid atlas draft must stay open');
        await page.locator('[data-manual-field="name"] input').fill('아주 긴 이름을 가진 여행자');
        await page.locator('[data-manual-field="appearance"] input').fill('오래전부터 함께 여행하며 서로의 마음을 이해하게 된 인물');
        await page.locator('.test-popup:not([hidden]) .test-submit').click();
        await page.locator('[data-atlas-preview]').waitFor({ state: 'visible' });
        assert.match(await page.locator('[data-atlas-preview]').innerText(), /아주 긴 이름을 가진 여행자/);
        assert.match(await page.locator('[data-atlas-preview]').innerText(), /최종 도감/);
        await page.locator('[data-atlas-kind]').selectOption('updated');
        await page.locator('[data-atlas-target]').selectOption('existing-person');
        await page.locator('[data-atlas-add]').click();
        await page.locator('[data-manual-field="role"] input').fill('새로운 역할');
        await page.locator('.test-popup:not([hidden]) .test-submit').click();
        await page.waitForFunction(() => document.querySelectorAll('[data-atlas-entry]')[1]?.textContent.includes('새로운 역할'));
        assert.match(await page.locator('[data-atlas-entry]').nth(1).innerText(), /새로운 역할/);
        await page.screenshot({ path: fileURLToPath(new URL(`atlas-${width}.png`, output)), fullPage: true });
        await page.locator('.test-popup:not([hidden]) .test-submit').click();
        await page.locator('[data-manual-tags]').fill('약속, 여행자, 관계 변화');
        await page.locator('[data-editor-add="emotion-group"]').click();
        await page.locator('[data-emotion-subject]').fill('아주 긴 이름을 가진 여행자');
        await page.locator('[data-editor-add="emotion-state"]').click();
        await page.locator('[data-emotion-name]').fill('안도감');
        await page.locator('[data-emotion-reason]').fill('오랜 시간 쌓인 오해가 풀리고 서로를 배려하려는 마음을 확인했기 때문이다. '.repeat(3));
        for (let index = 0; index < 3; index += 1) {
            await page.locator('[data-editor-add="quote"]').click();
            await page.locator('[data-quote-speaker]').nth(index).fill('아주 긴 이름을 가진 여행자');
            await page.locator('[data-quote-text]').nth(index).fill('꽃처럼 부드러운 말을 듣고 싶다고. 알겠다. 네가 그걸 바란다면, 기꺼이 앞으로 그러겠노라. '.repeat(2));
        }
        const overflow = await page.evaluate(() => [...document.querySelectorAll('.test-popup:not([hidden]) input,.test-popup:not([hidden]) textarea,.test-popup:not([hidden]) select,.test-popup:not([hidden]) button')]
            .filter(element => element.getClientRects().length)
            .filter(element => { const rect = element.getBoundingClientRect(); return rect.left < -1 || rect.right > innerWidth + 1; })
            .map(element => element.outerHTML));
        assert.deepEqual(overflow, [], `overflow at ${width}`);
        const overlaps = await page.evaluate(() => {
            const controls = [...document.querySelectorAll('.test-popup:not([hidden]) input,.test-popup:not([hidden]) textarea,.test-popup:not([hidden]) select,.test-popup:not([hidden]) button')]
                .filter(element => element.getClientRects().length).map(element => element.getBoundingClientRect());
            let count = 0;
            for (let a = 0; a < controls.length; a += 1) for (let b = a + 1; b < controls.length; b += 1) {
                const x = Math.min(controls[a].right, controls[b].right) - Math.max(controls[a].left, controls[b].left);
                const y = Math.min(controls[a].bottom, controls[b].bottom) - Math.max(controls[a].top, controls[b].top);
                if (x > 1 && y > 1) count += 1;
            }
            return count;
        });
        assert.equal(overlaps, 0, `overlapping controls at ${width}`);
        await page.screenshot({ path: fileURLToPath(new URL(`manual-${width}.png`, output)), fullPage: true });
        await page.locator('.test-popup:not([hidden]) .test-submit').click();
        const saved = await page.evaluate(() => window.savedRecord);
        assert.equal(saved.structuredSummary.version, 5);
        assert.equal(saved.manual.countsAsSummary, true);
        assert.equal(saved.structuredSummary.data.memoryUpdates.people.created[0].name, '아주 긴 이름을 가진 여행자');
        assert.equal(saved.structuredSummary.data.memoryUpdates.people.updated[0].targetId, 'existing-person');
        assert.equal(saved.structuredSummary.data.memoryUpdates.people.updated[0].replace.role, '새로운 역할');
        assert.equal(await page.evaluate(() => window.currentAtlas().people.length), 1, 'preview does not create saved atlas entries');
        assert.equal(await page.evaluate(() => window.currentAtlas().people[0].role), '여행자');
        await page.evaluate(() => window.openManual());
        await page.locator('[aria-label="메시지 범위 설명"]').click();
        assert.equal(await page.locator('[role="tooltip"]').isVisible(), true);
        assert.equal(await page.locator('[data-manual-range]').isChecked(), false, 'help does not toggle range');
        await page.locator('[aria-label="메시지 범위 설명"]').click();
        await page.locator('[data-manual-atlas-manage]').click();
        await page.locator('[data-atlas-add]').click();
        await page.locator('[data-manual-field="name"] input').fill('취소할 인물');
        await page.locator('.test-popup:not([hidden]) .test-submit').click();
        await page.locator('.test-popup:not([hidden]) .test-cancel').click();
        assert.equal(await page.locator('[data-manual-atlas-count]').innerText(), '0');
        await page.locator('[data-string-value]').first().fill('범위 없는 보충 기억');
        await page.locator('.test-popup:not([hidden]) .test-submit').click();
        assert.equal(await page.evaluate(() => window.savedRecord.startId), null);
        await page.evaluate(() => window.openEdit());
        if (width === 360) {
            const editorDialog = page.locator('.test-popup:has(.stsm-structured-summary-editor)');
            const addButtons = editorDialog.locator('[data-editor-add]');
            await addButtons.first().waitFor();
            for (const theme of themes) {
                await page.evaluate(theme => { document.documentElement.dataset.stsmTheme = theme; }, theme);
                assert.deepEqual(await auditControlContrast(editorDialog), [], `${theme} record editor controls`);
                assert.deepEqual(await addButtons.evaluateAll(buttons => buttons.filter(button => {
                    const style = getComputedStyle(button);
                    const section = getComputedStyle(button.closest('.stsm-structured-editor-section'));
                    return style.borderTopColor === section.backgroundColor || style.borderTopColor === 'rgba(0, 0, 0, 0)';
                }).map(button => button.dataset.editorAdd)), [], `${theme} record editor add button outlines`);
            }
            await page.evaluate(() => { document.documentElement.dataset.stsmTheme = 'light'; });
        }
        assert.equal(await page.locator('[data-manual-after]').inputValue(), '__current__');
        assert.equal(await page.locator('[data-manual-range]').isChecked(), false);
        await page.locator('[data-manual-after]').selectOption('b');
        await page.locator('.test-popup:not([hidden]) .test-submit').click();
        assert.equal(await page.evaluate(() => window.editedRecord.placement.afterRecordId), 'b');
        await page.evaluate(() => window.openEdit());
        await page.locator('[data-manual-range]').check();
        await page.locator('[data-manual-start]').fill('40');
        await page.locator('[data-manual-end]').fill('49');
        await page.locator('[data-manual-coverage]').check();
        await page.locator('.test-popup:not([hidden]) .test-submit').click();
        assert.equal(await page.evaluate(() => window.editedRecord.placement.startId), '40');
        assert.equal(await page.evaluate(() => window.editedRecord.manual.countsAsSummary), true);
        await page.evaluate(() => window.openCompression());
        await page.locator('[data-excluded-action]').selectOption('keep');
        assert.equal(await page.locator('[data-excluded-after]').isVisible(), true);
        await page.screenshot({ path: fileURLToPath(new URL(`compression-${width}.png`, output)), fullPage: true });
        await page.locator('.test-cancel').click();
        await page.evaluate(() => window.renderToolbar());
        const buttons = await page.locator('.stsm-records-toolbar-actions > button').evaluateAll(elements => elements.map(element => {
            const rect = element.getBoundingClientRect(); return { top: rect.top, right: rect.right, width: rect.width };
        }));
        assert.equal(buttons.length, 5);
        if (width < 700) assert.equal(new Set(buttons.map(button => button.top)).size, 1, 'mobile toolbar must stay on one line');
        assert.ok(buttons.every(button => button.right <= width && button.width >= 30));
        await page.screenshot({ path: fileURLToPath(new URL(`toolbar-${width}.png`, output)), fullPage: true });
        await page.evaluate(() => { document.querySelector('#test-root').dataset.recordMemoryView = 'long-term'; });
        await page.locator('.stsm-add-record').click();
        assert.equal(await page.locator('.test-popup').count(), 0, 'long-term click must not create an active-memory form');
        assert.match(await page.evaluate(() => window.lastInfo), /아직 지원하지/);
        await page.evaluate(() => window.renderPerceptions());
        await page.locator('[data-perception-add]').click();
        await page.locator('[data-facts]').fill('상대는 웃을 때 보조개가 생긴다.\n상대는 멀리 떨어진 지역의 학교에 다녔다고 말했다.');
        await page.locator('[data-impression]').fill('무뚝뚝해 보이지만 함께 이야기하면 의외로 재미있고 배려심 깊은 사람이라고 생각한다.');
        await page.screenshot({ path: fileURLToPath(new URL(`perception-editor-${width}.png`, output)), fullPage: true });
        await page.locator('.test-popup:not([hidden]) .test-submit').click();
        assert.equal(await page.locator('.stsm-perception-entry').count(), 1);
        assert.match(await page.locator('.stsm-perception-entry').innerText(), /보조개/);
        await page.locator('[data-perception-action="edit"]').click();
        assert.equal(await page.locator('[data-observer]').isDisabled(), true);
        await page.locator('[data-facts]').fill('수정된 인식 정보');
        await page.locator('.test-popup:not([hidden]) .test-submit').click();
        assert.match(await page.locator('.stsm-perception-entry').innerText(), /수정된 인식 정보/);
        assert.match(await page.locator('.stsm-atlas-card-meta').innerText(), /tokens/);
        await page.locator('[data-perception-action="pin"]').click();
        assert.equal(await page.locator('[data-perception-action="pin"]').getAttribute('aria-pressed'), 'true');
        await page.locator('[data-perception-action="translate"]').click();
        assert.match(await page.locator('.stsm-atlas-translation').innerText(), /번역 결과/);
        await page.locator('[data-perception-action="toggle-translation"]').click();
        assert.equal(await page.locator('.stsm-atlas-original').isVisible(), true);
        await page.locator('[data-atlas-fullscreen="perceptions"]').click();
        assert.equal(await page.locator('.stsm-atlas-fullscreen [data-perception-action="pin"]').getAttribute('aria-pressed'), 'true');
        await page.screenshot({ path: fileURLToPath(new URL(`perception-fullscreen-${width}.png`, output)), fullPage: true });
        await page.locator('.test-popup:not([hidden]) .test-submit').click();
        await page.locator('[data-perception-action="visibility"]').click();
        assert.match(await page.locator('.stsm-perception-entry').innerText(), /LLM 비공개/);
        await page.locator('[data-perception-action="exclude"]').click();
        assert.equal(await page.locator('[data-perception-count]').innerText(), '0개');
        assert.equal(await page.locator('.stsm-perception-entry').isVisible(), false);
        await page.locator('.stsm-atlas-excluded > summary').click();
        await page.locator('[data-perception-action="exclude"]').click();
        assert.equal(await page.locator('[data-perception-count]').innerText(), '1개');
        const perceptionLayout = await page.locator('.stsm-perception-entry').evaluate(element => {
            const heading = element.querySelector('header > div:first-child').getBoundingClientRect();
            const actions = element.querySelector('.stsm-atlas-card-actions').getBoundingClientRect();
            return { right: element.getBoundingClientRect().right, overlaps: heading.right > actions.left && heading.bottom > actions.top, overflow: element.scrollWidth > element.clientWidth + 1 };
        });
        assert.ok(perceptionLayout.right <= width && !perceptionLayout.overlaps && !perceptionLayout.overflow);
        await page.screenshot({ path: fileURLToPath(new URL(`perceptions-${width}.png`, output)), fullPage: true });
        await page.evaluate(() => window.openPerceptionDraft());
        await page.locator('[data-atlas-category]').selectOption('perceptions');
        assert.equal(await page.locator('[data-atlas-kind]').inputValue(), 'updated');
        const perceptionId = await page.evaluate(() => window.currentAtlas().perceptions[0].id);
        await page.locator('[data-atlas-target]').selectOption(perceptionId);
        await page.locator('[data-atlas-add]').click();
        await page.locator('[data-new-facts]').fill('이 레코드에서 새롭게 들은 정보');
        await page.locator('[data-fact-id]').fill('기존 정보에 대한 정정');
        await page.locator('.test-popup:not([hidden]) .test-submit').click();
        await page.waitForFunction(() => document.querySelector('[data-atlas-preview]')?.textContent.trim());
        assert.match(await page.locator('[data-atlas-preview]').innerText(), /기존 정보에 대한 정정/);
        await page.screenshot({ path: fileURLToPath(new URL(`perception-draft-${width}.png`, output)), fullPage: true });
        await page.locator('.test-popup:not([hidden]) .test-submit').click();
        assert.equal(await page.evaluate(() => window.perceptionDraft[0].value.factUpdates.length), 1);
        await page.evaluate(() => window.openPerceptionReview());
        assert.equal(await page.locator('.stsm-atlas-review-perception-field').isVisible(), false);
        await page.locator('.stsm-atlas-review-category').selectOption('perceptions');
        assert.equal(await page.locator('.stsm-atlas-review-perception-field').isVisible(), true);
        await page.locator('.stsm-atlas-review-category').selectOption('people');
        assert.equal(await page.locator('.stsm-atlas-review-perception-field').isVisible(), false);
        await page.locator('.test-popup:not([hidden]) .test-cancel').click();
        await page.locator('[data-perception-action="visibility"]').click();
        await page.evaluate(() => window.seedReviewHistory());
        await page.locator('[data-perception-action="edit"]').click();
        await page.locator('[data-auto]').uncheck();
        await page.locator('.test-popup:not([hidden]) .test-submit').click();
        await page.evaluate(() => window.openPerceptionReview());
        await page.locator('.stsm-atlas-review-category').selectOption('perceptions');
        await page.locator('.stsm-atlas-review-perception').selectOption(perceptionId);
        await page.locator('.stsm-atlas-review-history > summary').click();
        await page.locator('.stsm-atlas-review-history-batch > summary').click();
        await page.locator('.stsm-atlas-review-history-record > summary').click();
        const resetLayout = await page.locator('.stsm-atlas-review-history-delete').evaluate(button => {
            const text = button.querySelector('span');
            return { buttonWidth: button.clientWidth, textWidth: text.scrollWidth, height: text.getBoundingClientRect().height,
                fontSize: parseFloat(getComputedStyle(text).fontSize), overflow: button.scrollWidth > button.clientWidth + 1 };
        });
        assert.ok(resetLayout.buttonWidth >= resetLayout.textWidth && resetLayout.height < resetLayout.fontSize * 2 && !resetLayout.overflow);
        await page.screenshot({ path: fileURLToPath(new URL(`perception-review-${width}.png`, output)), fullPage: true });
        await page.locator('.test-popup:not([hidden]) .test-cancel').click();
        let previousId = perceptionId;
        for (let cycle = 0; cycle < 2; cycle++) {
            await page.locator('[data-perception-action="exclude"]').click();
            await page.locator('.stsm-atlas-excluded > summary').click();
            await page.evaluate(() => { window.cancelConfirm = true; });
            await page.locator('[data-perception-action="delete-permanently"]').click();
            assert.equal(await page.locator('.stsm-perception-entry').count(), 1);
            await page.evaluate(() => { window.cancelConfirm = false; });
            await page.locator('[data-perception-action="delete-permanently"]').click();
            assert.equal(await page.locator('.stsm-perception-entry').count(), 0);
            assert.equal(await page.locator('.stsm-atlas-excluded').count(), 0);
            await page.locator('[data-perception-add]').click();
            await page.locator('[data-facts]').fill(`새 인식 ${cycle}`);
            await page.locator('.test-popup:not([hidden]) .test-submit').click();
            const nextId = await page.evaluate(() => window.currentAtlas().perceptions[0].id);
            assert.notEqual(nextId, previousId);
            assert.match(await page.locator('.stsm-perception-entry').innerText(), new RegExp(`새 인식 ${cycle}`));
            previousId = nextId;
        }
        assert.deepEqual(errors, []);
        await page.evaluate(() => window.renderReviewResult());
        assert.match(await page.locator('.stsm-atlas-review-result-list').innerText(), /변경 전[\s\S]*꽃을 좋아한다[\s\S]*변경 후[\s\S]*꽃과 음악/);
        assert.equal(await page.locator('.stsm-atlas-review-result script').count(), 0);
        assert.equal(await page.locator('.stsm-atlas-review-result-list pre').isVisible(), false);
        assert.equal(await page.locator('.stsm-atlas-review-step-changes pre').isVisible(), false);
        await page.locator('.stsm-atlas-review-stored-update > summary').click();
        assert.match(await page.locator('.stsm-atlas-review-draft-entries').innerText(), /새로운 정보/);
        assert.equal(await page.locator('.stsm-atlas-review-draft-entries pre').isVisible(), false);
        assert.equal(await page.locator('.stsm-atlas-review-result').evaluate(element => element.scrollWidth <= element.clientWidth + 1), true);
        await checkCompactActions(page.locator('.stsm-atlas-review-result-actions > button:visible'), { sameRow: true, maxWidth: 150 });
        await page.screenshot({ path: fileURLToPath(new URL(`review-result-${width}.png`, output)), fullPage: true });
        await page.evaluate(() => window.renderReviewResult(true));
        assert.equal(await page.locator('.stsm-atlas-review-result-list').isVisible(), false);
        assert.equal(await page.locator('.stsm-atlas-review-result-translation').innerText(), '번역된 결과');
        assert.equal(await page.locator('.stsm-atlas-review-generated-translation').innerText(), '생성된 변경안 번역');
        assert.equal(await page.locator('.stsm-atlas-review-generated-translation').isVisible(), true);
        assert.equal(await page.locator('.stsm-atlas-review-draft-entries').isVisible(), false);
        await page.evaluate(() => window.openReviewEditor());
        await page.locator('[data-review-edit]').click();
        await page.locator('[data-manual-field="name"] input').fill('수정한 열쇠');
        await page.locator('.test-popup:not([hidden]) .test-submit').click();
        assert.match(await page.locator('[data-review-proposals]').innerText(), /수정한 열쇠/);
        await page.screenshot({ path: fileURLToPath(new URL(`review-editor-${width}.png`, output)), fullPage: true });
        await page.locator('.test-popup:not([hidden]) .test-submit').click();
        assert.equal(await page.evaluate(() => window.reviewEdited.created[0].sourceId), 'stable-key');
        assert.equal(await page.evaluate(() => window.reviewEdited.created[0].name), '수정한 열쇠');
        assert.equal(await page.evaluate(() => window.reviewEditInput.entries[0].memoryUpdates.created[0].name), '열쇠');
        await page.evaluate(() => window.openReviewEditor());
        await page.locator('[data-review-remove]').click();
        await page.locator('.test-popup:not([hidden]) .test-cancel').click();
        assert.equal(await page.evaluate(() => window.reviewEdited), null);
        await page.evaluate(() => window.openEditFilterTest());
        await page.locator('[data-user-edited-only]').check();
        assert.equal(await page.locator('[data-filter-results]').innerText(), 'edited');
        await page.evaluate(() => window.restoreEditFilter());
        assert.equal(await page.locator('[data-user-edited-only]').isChecked(), true);
        await page.locator('.stsm-record-search-input').fill('15');
        assert.equal(await page.locator('[data-filter-results]').innerText(), '');
        await page.locator('[data-user-edited-only]').uncheck();
        assert.equal(await page.locator('[data-filter-results]').innerText(), 'old');
        assert.equal(await page.locator('.stsm-record-user-edit-filter').evaluate(el => el.scrollWidth <= el.clientWidth), true);
        await page.screenshot({ path: fileURLToPath(new URL(`edited-filter-${width}.png`, output)), fullPage: true });
        await page.evaluate(() => window.openGeneration());
        assert.match(await page.locator('[data-history]').innerText(), /정원에서 약속/);
        await page.locator('[data-input]').fill('어떤 약속을 말하는 거야?');
        assert.equal(await page.evaluate(() => window.generationCounts || 0), 0);
        await page.locator('[data-send]').click();
        await page.waitForFunction(() => window.generationSession.history.length === 3);
        assert.equal(await page.evaluate(() => window.generationPrompt.startsWith('ORIGINAL CUSTOM PROMPT')), true);
        assert.match(await page.locator('[data-history]').innerText(), /강조했어요/);
        await page.locator('input[name="generation-mode"][value="write"]').check();
        await page.evaluate(() => { window.generationResponse = 'not JSON'; });
        await page.locator('[data-input]').fill('고쳐줘');
        await page.locator('[data-send]').click();
        await page.waitForFunction(() => window.generationSession.history.length === 5);
        assert.equal(await page.locator('[data-apply]').isDisabled(), true);
        assert.match(await page.locator('[data-history]').innerText(), /not JSON/);
        await page.evaluate(() => { window.generationResponse = JSON.stringify({ plot: ['관계 변화를 강조한 수정 요약입니다.'], memoryUpdates: {} }); });
        await page.locator('[data-input]').fill('올바른 JSON으로 다시 줘');
        await page.locator('[data-send]').click();
        await page.waitForFunction(() => Boolean(window.generationSession.candidate));
        await page.locator('[data-apply]').click();
        await page.waitForFunction(() => window.generationApplied === true);
        assert.equal(await page.locator('[data-apply]').isDisabled(), true);
        assert.equal(await page.locator('.stsm-generation-dialog').evaluate(el => el.scrollWidth <= el.clientWidth + 1), true);
        assert.equal(await page.locator('[data-send]').evaluate(el => el.getBoundingClientRect().height < 45), true);
        await page.screenshot({ path: fileURLToPath(new URL(`generation-chat-${width}.png`, output)), fullPage: true });
        await page.locator('.test-popup:not([hidden]) .test-submit').click();
        assert.equal(await page.evaluate(() => window.readGeneration().history.length), 7);
        await page.evaluate(() => window.resumeGeneration());
        await page.locator('.test-popup:not([hidden]) .test-submit').click();
        await page.waitForSelector('[data-history]');
        assert.match(await page.locator('[data-history]').innerText(), /관계 변화를 강조/);
        await page.locator('input[name="generation-mode"][value="consult"]').check();
        await page.locator('[data-input]').fill('상담 중에도 JSON으로 줘');
        await page.locator('[data-send]').click();
        await page.waitForFunction(() => Boolean(document.querySelector('[data-apply]') && !document.querySelector('[data-apply]').disabled));
        assert.equal(await page.locator('.stsm-generation-result').count() >= 3, true);
        assert.equal(await page.locator('.stsm-generation-json').last().locator('pre').isVisible(), false);
        await page.locator('[data-turn-edit="1"]').click();
        await page.locator('textarea[aria-label="메시지 수정"]').fill('수정한 질문입니다');
        await page.locator('.test-popup:not([hidden]) .test-submit').click();
        await page.waitForFunction(() => document.querySelectorAll('.stsm-generation-turn').length === 3 && !document.querySelector('[data-send]').disabled);
        assert.match(await page.locator('[data-history]').innerText(), /수정한 질문입니다/);
        assert.doesNotMatch(await page.locator('[data-history]').innerText(), /not JSON/);
        await page.locator('[data-turn-edit="2"]').click();
        await page.locator('textarea[aria-label="메시지 수정"]').fill('응답을 직접 수정했어요.');
        await page.locator('.test-popup:not([hidden]) .test-submit').click();
        assert.equal(await page.locator('[data-apply]').isDisabled(), true);
        assert.match(await page.locator('[data-history]').innerText(), /응답을 직접 수정/);
        await page.screenshot({ path: fileURLToPath(new URL(`generation-bubbles-${width}.png`, output)), fullPage: true });
        await checkCompactActions(page.locator('.test-popup:has(.stsm-generation-chat) .popup-controls > button:visible'), { max: 30, sameRow: true });
        assert.equal(await page.locator('.stsm-generation-chat').evaluate(el => {
            const history = el.querySelector('[data-history]').getBoundingClientRect();
            const composer = el.querySelector('[data-input]').getBoundingClientRect();
            return history.height / el.getBoundingClientRect().height > 0.65 && history.bottom <= composer.top;
        }), true, 'conversation takes most of the dialog without covering the composer');
        await page.locator('[data-turn-delete="1"]').click();
        await page.locator('.test-popup:not([hidden]) .test-submit').click();
        assert.equal(await page.locator('.stsm-generation-turn').count(), 1);
        assert.equal(await page.locator('[data-apply]').isDisabled(), true);
        await page.locator('.test-popup:not([hidden]) .test-cancel').click();
        assert.deepEqual(errors, []);
        await page.evaluate(() => window.seedRecentGeneration());
        await page.evaluate(() => window.resumeGeneration());
        assert.equal(await page.locator('[data-generation-recent]').count(), 5);
        assert.equal(await page.locator('[data-generation-saved]').count(), 1);
        assert.equal(await page.locator('[data-generation-recent]').first().innerText(), '#50 ~ #59');
        await page.screenshot({ path: fileURLToPath(new URL(`generation-archive-${width}.png`, output)), fullPage: true });
        await page.locator('[data-generation-recent]').first().click();
        await page.waitForSelector('[data-history]');
        await page.locator('.test-popup:not([hidden]) .test-cancel').click();
        await page.locator('.stsm-generation-archive-row').first().getByLabel('자동 보관 원본 삭제').click();
        await page.locator('.test-popup:not([hidden]) .test-submit').click();
        assert.equal(await page.locator('[data-generation-recent]').count(), 4);
        assert.equal(await page.locator('[data-generation-saved]').count(), 1);
        assert.deepEqual(errors, []);
        await page.close();
        console.log(`UI checks passed: ${width}px`);
    }
} finally { await browser.close(); }
