import { Popup, POPUP_TYPE } from './ui/extension-popup.js';
import { copyText } from '../../../../scripts/utils.js';
import { bindConnectionSettings, renderConnectionSettings } from './connection/connection-settings-view.js';
import { bindCoverageMap } from './records/coverage-map-view.js';
import {
    beginOperation,
    endOperation,
    getExtensionState,
    isExtensionEnabled,
    updateOperation,
} from './core/extension-state.js';
import { bindExtensionStatus } from './ui/extension-status-view.js';
import { bindRegenerationPending } from './ui/regeneration-pending-view.js';
import { getPendingRegenerations, queueRegeneration } from './records/regeneration-review.js';
import { bindDataTransfer } from './ui/data-transfer-view.js';
import { buildPopup } from './ui/popup-template.js';
import { applyVisualTheme, getVisualTheme } from './ui/appearance.js';
import { bindSectionNavigation } from './ui/section-navigation.js';
import { bindSectionTooltips } from './ui/section-tooltip.js';
import { bindPeopleMemoryView, renderPeopleMemory } from './memory/people-memory-view.js';
import { bindItemMemoryView, renderItemMemory } from './memory/item-memory-view.js';
import { invalidateAtlasProjection } from './memory/atlas-projection-service.js';
import { bindCommitmentMemoryView, renderCommitmentMemory } from './memory/commitment-memory-view.js';
import { bindEventMemoryView, renderEventMemory } from './memory/event-memory-view.js';
import { bindAtlasFullscreenView } from './memory/atlas-fullscreen-view.js';
import { bindManualAtlasEntryButtons } from './memory/atlas-manual-editor.js';
import { bindWorldMemoryView, renderWorldMemory } from './memory/world-memory-view.js';
import { bindAtlasReview } from './memory/atlas-review-view.js';
import { bindAtlasLayerView } from './memory/atlas-layer-view.js';
import { bindPerceptionMemoryView, renderPerceptionMemory } from './memory/perception-memory-view.js';
import {
    bindLongTermRetrievalSettings,
    renderLongTermRetrievalSettings,
} from './memory/long-term-retrieval-view.js';
import {
    hideAllSummarizedMessages,
    initializeMessageVisibility,
    releaseUncoveredSummarizedMessages,
    syncSummarizedMessageVisibility,
    unhideAllSummarizedMessages,
} from './visibility/message-visibility.js';
import { bindPromptSettings, renderPromptEditor } from './prompts/prompt-settings-view.js';
import { bindPromptInspector } from './prompts/prompt-inspector.js';
import { bindRangeAdjustment } from './records/range-adjustment-view.js';
import { bindRangeDeletion } from './records/range-deletion-view.js';
import { openStructuredSummaryEditor } from './records/structured-summary-editor.js';
import { bindManualRecordView } from './records/manual-record-view.js';
import { getCoveredRanges } from './summary/range-utils.js';
import { openStructuredCompressionEditor } from './records/structured-compression-editor.js';
import { showSummaryRegenerationPreview } from './records/summary-regeneration-preview.js';
import { captureGenerationConversation, getGenerationOwner, getRecordGenerationConversation, hasRecordGenerationConversation, saveRecentGenerationConversation } from './records/generation-conversation.js';
import { createAutoTranslationQueue } from './translation/auto-translation-queue.js';
import { openGeneratedConversations, openSavedGenerationConversation, openGenerationConversation } from './records/generation-conversation-view.js';
import {
    bindRecordsView,
    refreshSummaryRecordSourceStates,
    renderSummaryRecords,
} from './records/records-view.js';
import {
    clearRevisionSession,
    openRevisionChat,
    synchronizeRevisionSessionRanges,
} from './records/revision-chat-view.js';
import {
    getSettings,
    setAutoHideSummarizedMessages,
    setChunkSize,
    setCompressionGroupSize,
    setCompressionOutputSectionEnabled,
    setMemorySectionEnabled,
    setSummaryOutputSectionEnabled,
    setSummarySectionEnabled,
    setSummarizationSettings,
    setTranslationSettings,
} from './core/settings.js';
import {
    buildSummaryContextDetails,
    initializeSummaryContext,
    refreshSummaryInjection,
} from './summary/summary-context.js';
import { bindContextBlockSettings, renderContextBlockSettings } from './summary/context-block-settings-view.js';
import {
    bindSummaryRecordTemplateSettings,
    renderSummaryRecordTemplateSettings,
} from './summary/summary-record-template-view.js';
import {
    bindCompressionTemplateSettings,
    renderCompressionTemplateSettings,
} from './summary/compression-template-view.js';
import { bindCompressionView } from './summary/compression-view.js';
import {
    applySummaryRegenerationDraft,
    createSummaryRegenerationDraft,
    regenerateSummaryRecord,
    summarizeRange,
} from './summary/summary-service.js';
import {
    deleteSummaryRecord,
    deleteIntegratedCompressionData,
    getCompressionMode,
    getIntegratedCompressionCleanupPlan,
    getSummaryRecord,
    getSummaryRecordDeletionPlan,
    getSummaryRecordIndex,
    initializeSummaryRecordStorage,
    setCompressionMode,
    updateSummaryRecordContent,
} from './summary/summary-store.js';
import { renderSummaryStatus } from './summary/summary-status-view.js';
import { addExtensionErrorLog } from './diagnostics/summary-error-state.js';
import { bindSummaryErrorView } from './diagnostics/summary-error-view.js';
import {
    deleteAllSummaryTranslations,
    translateAllSummaryRecords,
    translateSummaryRecord,
} from './translation/translation-service.js';
import { translateAllAtlasEntities } from './translation/atlas-translation-service.js';

let isMenuReady = false;
let popup = null;
let currentRoot = null;
let isSummarizing = false;
let isTranslating = false;
let summaryAbortController = null;
let translationAbortController = null;
let translationOperationToken = null;
let summaryOperationToken = null;
const busyRecordIds = new Set();

function addMenuItem() {
    if (isMenuReady || document.getElementById('stsm-open-button')) return;

    const container = document.querySelector('#extensionsMenu');
    if (!container) return;

    const button = document.createElement('div');
    button.id = 'stsm-open-button';
    button.className = 'list-group-item flex-container flexGap5';
    button.tabIndex = 0;
    button.title = '요약 관리하기';
    button.innerHTML = `
        <div class="fa-solid fa-file-lines extensionsMenuExtensionButton"></div>
        <span>요약 관리하기</span>
    `;
    button.addEventListener('click', openSummarizerPopup);
    button.addEventListener('keydown', event => {
        if (event.key !== 'Enter' && event.key !== ' ') return;
        event.preventDefault();
        openSummarizerPopup();
    });

    container.append(button);
    document.querySelector('#extensionsMenuButton')?.style.setProperty('display', 'flex');
    isMenuReady = true;
}

async function openSummarizerPopup() {
    if (popup) return;

    getSettings();
    try {
        await initializeSummaryRecordStorage();
    } catch (error) {
        console.error('[Chat Summarizer] Failed to initialize summary record storage:', error);
        addExtensionErrorLog(error, {
            operation: 'record-storage-initialization',
            title: '요약 저장 구조 정리 실패',
            message: '구조화 데이터는 유지되지만 기존 렌더링 문자열을 저장소에서 정리하지 못했습니다.',
        });
    }
    try {
        await applyVisualTheme(getVisualTheme());
    } catch (error) {
        toastr.error(error.message);
        return;
    }
    if (popup) return;
    const root = buildPopup({ onThemeChange });
    currentRoot = root;
    let cleanup = bindEvents(root);
    const isLegacy = view => view.dataset.layout === 'legacy';

    popup = new Popup(root, POPUP_TYPE.TEXT, '', {
        wide: true,
        large: isLegacy(root),
        okButton: '닫기',
    });
    let cleanupNavigation = !isLegacy(root) ? bindSectionNavigation(root, popup.buttonControls) : null;

    async function onThemeChange(theme, previous) {
        const replacingLayout = isLegacy(previous) !== (theme === 'legacy');
        const shell = popup;
        const applied = await applyVisualTheme(theme, () => {
            if (popup !== shell || currentRoot !== previous) return false;
            if (replacingLayout && getExtensionState().operation) {
                throw new Error('작업이 끝난 뒤 화면 스타일을 바꿔주세요.');
            }
            return true;
        });
        if (!applied || !replacingLayout) return applied;
        if (popup !== shell || currentRoot !== previous) return false;

        const next = buildPopup({ theme, onThemeChange });
        const preservedControls = [
            '#stsm-range-start', '#stsm-range-end', '#stsm-generation-chat', '#stsm-record-sort',
            '.stsm-record-search-mode', '.stsm-record-search-input', '[data-user-edited-only]',
        ];
        for (const selector of preservedControls) {
            const source = previous.querySelector(selector);
            const target = next.querySelector(selector);
            if (source.type === 'checkbox') target.checked = source.checked;
            else target.value = source.value;
        }
        cleanup();
        cleanupNavigation?.();
        previous.replaceWith(next);
        shell.dlg.classList.toggle('large_dialogue_popup', isLegacy(next));
        shell.dlg.classList.toggle('stsm-dialog-shell', !isLegacy(next));
        currentRoot = next;
        cleanup = bindEvents(next);
        setActiveTab(next, previous.dataset.activeTab);
        cleanupNavigation = !isLegacy(next) ? bindSectionNavigation(next, shell.buttonControls) : null;
        next.querySelector('[data-stsm-theme]').focus();
        return true;
    }

    try {
        await popup.show();
    } finally {
        cleanupNavigation?.();
        cleanup();
        currentRoot = null;
        popup = null;
    }
}

function bindEvents(root) {
    const unbindRegenerationPending = bindRegenerationPending(root, reviewPendingRegeneration);
    const unbindSummaryErrorView = bindSummaryErrorView(root);
    const unbindSectionTooltips = bindSectionTooltips();
    const unbindExtensionStatus = bindExtensionStatus(root, async enabled => {
        refreshSummaryInjection();
        if (!enabled) return;

        try {
            await syncSummarizedMessageVisibility();
        } catch (error) {
            console.error('[Chat Summarizer] Failed to synchronize message visibility after enabling:', error);
            addExtensionErrorLog(error, {
                operation: 'message-visibility',
                title: '확장 활성화 후 자동 숨김 동기화 실패',
                message: '확장은 켜졌지만 요약 메시지 자동 숨김 동기화에 실패했습니다.',
            });
            toastr.warning('확장은 켜졌지만 요약 메시지 자동 숨김 동기화에 실패했습니다.');
        }
    });

    root.querySelectorAll('.stsm-tab').forEach(tab => {
        tab.addEventListener('click', () => setActiveTab(root, tab.dataset.tab));
    });

    const chunkSize = root.querySelector('#stsm-chunk-size');
    chunkSize.value = getSettings().summarization.chunkSize;
    chunkSize.addEventListener('input', event => {
        const normalized = setChunkSize(event.target.value);
        if (event.target.value !== '') event.target.value = normalized;
        renderChunkRangeActions(root);
    });
    bindSummarizationSettings(root);
    bindContextBlockSettings(root);
    const initialContextDetails = buildSummaryContextDetails();
    const unbindLongTermRetrieval = bindLongTermRetrievalSettings(root, initialContextDetails);
    bindSummaryRecordTemplateSettings(root);
    bindCompressionTemplateSettings(root);
    bindRangeActions(root);
    bindCoverageMap(root);

    root.querySelector('#stsm-summarize').addEventListener('click', () => runSummarization(root));
    root.querySelector('#stsm-generation-resume')?.addEventListener('click', () => {
        openSavedGenerationConversation(() => renderSummaryRecords(root, bindRecordEvents))
            .catch(error => toastr.error(error.message));
    });
    root.querySelector('#stsm-cancel-summary').addEventListener('click', cancelSummarization);
    bindTranslationSettings(root);
    root.querySelector('#stsm-translate-all').addEventListener('click', () => translateAllRecords(root));
    root.querySelector('#stsm-cancel-translation').addEventListener('click', cancelTranslation);
    root.querySelector('#stsm-delete-all-translations').addEventListener('click', () => deleteAllTranslations(root));
    root.querySelector('#stsm-translate-all-atlas').addEventListener('click', () => translateAllAtlas(root));
    root.querySelector('#stsm-cancel-atlas-translation').addEventListener('click', cancelTranslation);

    bindConnectionSettings(root);
    bindPromptSettings(root);
    bindPromptInspector(root);
    const unbindRecordsView = bindRecordsView(root, bindRecordEvents, initialContextDetails);
    bindManualRecordView(root, () => renderSummaryRecords(root, bindRecordEvents));
    bindCompressionView(root, {
        onCreated: () => {
            renderSummaryRecords(root, bindRecordEvents, { renderContextUsage: false });
            setActiveTab(root, 'records');
        },
    });
    bindDataTransfer(root, {
        onChatDataChanged: () => {
            clearRevisionSession();
            renderCompressionModeControls(root);
            renderSummaryRecords(root, bindRecordEvents);
        },
        onGlobalSettingsChanged: () => applyImportedGlobalSettings(root),
    });
    root.querySelector('#stsm-delete-integrated-compressions').addEventListener('click', () => {
        deleteIntegratedCompressions(root).catch(error => {
            addExtensionErrorLog(error, {
                operation: 'compression-cleanup',
                title: '통합형 압축 데이터 삭제 실패',
                message: '현재 채팅의 통합형 압축 데이터를 삭제하지 못했습니다.',
            });
            toastr.error(error.message || '통합형 압축 데이터 삭제에 실패했습니다.');
        });
    });
    bindPeopleMemoryView(root, initialContextDetails);
    bindItemMemoryView(root);
    bindCommitmentMemoryView(root);
    bindEventMemoryView(root, initialContextDetails);
    bindWorldMemoryView(root);
    bindAtlasFullscreenView(root);
    bindManualAtlasEntryButtons(root);
    bindAtlasReview(root);
    bindAtlasLayerView(root);
    bindPerceptionMemoryView(root);
    bindRangeAdjustment(root, {
        onApplied: async updatedRecords => {
            synchronizeRevisionSessionRanges(updatedRecords);
            renderSummaryRecords(root, bindRecordEvents);
            renderRangeActions(root);
            renderSummaryStatus(root);
            await syncSummarizedMessageVisibility();
        },
    });
    bindRangeDeletion(root, {
        onApplied: async () => {
            clearRevisionSession();
            renderSummaryRecords(root, bindRecordEvents);
            renderRangeActions(root);
            renderSummaryStatus(root);
            await releaseUncoveredSummarizedMessages();
            await syncSummarizedMessageVisibility();
        },
    });
    renderSummaryStatus(root);
    return () => {
        unbindRecordsView?.();
        unbindLongTermRetrieval?.();
        unbindSummaryErrorView();
        unbindExtensionStatus();
        unbindRegenerationPending();
        unbindSectionTooltips();
    };
}

async function deleteIntegratedCompressions(root) {
    if (getCompressionMode() !== 'segmented') {
        toastr.info('세그먼트형(v3)으로 전환한 뒤 삭제할 수 있습니다.');
        return;
    }
    const plan = getIntegratedCompressionCleanupPlan();
    if (!plan.count) {
        toastr.info('삭제할 통합형(v2) 압축 데이터가 없습니다.');
        return;
    }
    const first = plan.ranges[0];
    const last = plan.ranges.at(-1);
    const confirmed = await Popup.show.confirm(
        `통합형(v2) 압축본 ${plan.count}개를 영구 삭제할까요?`,
        `범위 #${first.startId} ~ #${last.endId}의 통합형 압축 내용, 번역과 사용자 수정이 삭제됩니다. 상세 원본과 세그먼트형(v3) 데이터는 유지됩니다.`,
    );
    if (!confirmed) return;
    const result = await deleteIntegratedCompressionData();
    clearRevisionSession();
    renderSummaryRecords(root, bindRecordEvents);
    renderRangeActions(root);
    renderSummaryStatus(root);
    renderCompressionModeControls(root);
    refreshSummaryInjection();
    toastr.success(`통합형(v2) 압축본 ${result.count}개를 삭제했습니다.`);
}

function bindSummarizationSettings(root) {
    const maxTokens = root.querySelector('#stsm-injection-max-tokens');
    const eventMaxTokens = root.querySelector('#stsm-event-injection-max-tokens');
    const personMaxTokens = root.querySelector('#stsm-person-injection-max-tokens');
    const personMessageCount = root.querySelector('#stsm-person-search-message-count');
    const worldMode = root.querySelector('#stsm-world-retrieval-mode');
    const worldMaxTokens = root.querySelector('#stsm-world-injection-max-tokens');
    const worldMessageCount = root.querySelector('#stsm-world-search-message-count');
    const worldOutputMode = root.querySelector('#stsm-world-output-mode');
    const worldInfoPosition = root.querySelector('#stsm-world-info-position');
    const outputLanguage = root.querySelector('#stsm-summary-output-language');
    const mode = root.querySelector('#stsm-injection-mode');
    const depth = root.querySelector('#stsm-injection-depth');
    const role = root.querySelector('#stsm-injection-role');
    const position = root.querySelector('#stsm-injection-position');
    const autoHide = root.querySelector('#stsm-auto-hide-summarized');
    const compressionGroupSize = root.querySelector('#stsm-compression-group-size');
    const compressionMode = root.querySelector('#stsm-compression-mode');
    const summarySectionToggles = root.querySelectorAll('[data-summary-section]');
    const summaryOutputSectionToggles = root.querySelectorAll('[data-summary-output-section]');
    const compressionOutputSectionToggles = root.querySelectorAll('[data-compression-output-section]');
    const memorySectionToggles = root.querySelectorAll('[data-memory-section]');

    renderSummarizationSettings(root);
    compressionGroupSize.addEventListener('change', event => {
        event.target.value = setCompressionGroupSize(event.target.value);
        root.dispatchEvent(new CustomEvent('stsm:prompt-settings-changed'));
    });
    compressionMode.addEventListener('change', async event => {
        const previous = getCompressionMode();
        const nextMode = event.target.value;
        const nextModeLabel = nextMode === 'segmented' ? '세그먼트형(v3)' : '통합형(v2)';
        let operationToken = null;
        event.target.disabled = true;
        try {
            operationToken = beginOperation(
                'compression-mode',
                `압축 기억을 ${nextModeLabel}으로 전환 중`,
                { requiresEnabled: false },
            );
            await waitForUiPaint();
            await setCompressionMode(nextMode);
            updateOperation(operationToken, `${nextModeLabel} 기록 다시 계산 중`);
            await waitForUiPaint();
            clearRevisionSession();
            renderCompressionModeControls(root);
            renderSummaryRecords(root, bindRecordEvents);
            renderRangeActions(root);
            renderSummaryStatus(root);
            refreshSummaryInjection();
            root.dispatchEvent(new CustomEvent('stsm:prompt-settings-changed'));
            toastr.success(nextMode === 'segmented'
                ? '세그먼트형(v3) 압축 기억으로 전환했습니다.'
                : '통합형(v2) 압축 기억으로 전환했습니다.');
        } catch (error) {
            event.target.value = previous;
            addExtensionErrorLog(error, {
                operation: 'compression-mode',
                title: '압축 기억 방식 변경 실패',
                message: '현재 채팅의 압축 기억 방식을 변경하지 못했습니다.',
            });
            toastr.error(error.message || '압축 기억 방식 변경에 실패했습니다.');
        } finally {
            event.target.disabled = false;
            if (operationToken) endOperation(operationToken);
        }
    });
    summarySectionToggles.forEach(toggle => {
        toggle.addEventListener('change', event => {
            setSummarySectionEnabled(event.target.dataset.summarySection, event.target.checked);
            renderPromptEditor(root, 'summary');
            root.dispatchEvent(new CustomEvent('stsm:prompt-settings-changed'));
        });
    });
    summaryOutputSectionToggles.forEach(toggle => {
        toggle.addEventListener('change', event => updateSummaryOutputSection(event.target));
    });
    compressionOutputSectionToggles.forEach(toggle => {
        toggle.addEventListener('change', event => updateCompressionOutputSection(event.target));
    });
    memorySectionToggles.forEach(toggle => {
        toggle.addEventListener('change', event => {
            setMemorySectionEnabled(event.target.dataset.memorySection, event.target.checked);
            renderPromptEditor(root, 'summary');
            root.dispatchEvent(new CustomEvent('stsm:prompt-settings-changed'));
        });
    });

    maxTokens.addEventListener('change', event => setSummarizationSettings({ injectionMaxTokens: event.target.value }));
    eventMaxTokens.addEventListener('change', event => setSummarizationSettings({ eventInjectionMaxTokens: event.target.value }));
    personMaxTokens.addEventListener('change', event => setSummarizationSettings({
        personRetrieval: { ...getSettings().summarization.personRetrieval, maxTokens: event.target.value },
    }));
    personMessageCount.addEventListener('change', event => setSummarizationSettings({
        personRetrieval: { ...getSettings().summarization.personRetrieval, messageCount: event.target.value },
    }));
    root.querySelectorAll('[data-atlas-injection-max-tokens]').forEach(input => {
        input.addEventListener('change', () => {
            const kind = input.dataset.atlasInjectionMaxTokens;
            const settings = setSummarizationSettings({
                atlasInjectionMaxTokens: { ...getSettings().summarization.atlasInjectionMaxTokens, [kind]: input.value },
            });
            input.value = settings.atlasInjectionMaxTokens[kind] ?? '';
        });
    });
    worldMode.addEventListener('change', event => setSummarizationSettings({
        worldRetrieval: { ...getSettings().summarization.worldRetrieval, mode: event.target.value },
    }));
    worldMaxTokens.addEventListener('change', event => setSummarizationSettings({
        worldRetrieval: { ...getSettings().summarization.worldRetrieval, maxTokens: event.target.value },
    }));
    worldMessageCount.addEventListener('change', event => setSummarizationSettings({
        worldRetrieval: { ...getSettings().summarization.worldRetrieval, messageCount: event.target.value },
    }));
    worldOutputMode.addEventListener('change', event => {
        setSummarizationSettings({
            worldOutput: { ...getSettings().summarization.worldOutput, mode: event.target.value },
        });
        renderWorldOutputFields(root);
    });
    worldInfoPosition.addEventListener('change', event => setSummarizationSettings({
        worldOutput: { ...getSettings().summarization.worldOutput, worldInfoPosition: event.target.value },
    }));
    outputLanguage.addEventListener('change', event => {
        setSummarizationSettings({ outputLanguage: event.target.value });
        root.dispatchEvent(new CustomEvent('stsm:prompt-settings-changed'));
    });
    mode.addEventListener('change', event => {
        setSummarizationSettings({ injection: { ...getSettings().summarization.injection, mode: event.target.value } });
        renderInjectionFields(root);
    });
    depth.addEventListener('change', event => setSummarizationSettings({ injection: { ...getSettings().summarization.injection, depth: event.target.value } }));
    role.addEventListener('change', event => setSummarizationSettings({ injection: { ...getSettings().summarization.injection, role: event.target.value } }));
    position.addEventListener('change', event => setSummarizationSettings({ injection: { ...getSettings().summarization.injection, position: event.target.value } }));
    autoHide.addEventListener('change', async event => {
        const enabled = setAutoHideSummarizedMessages(event.target.checked);
        if (!enabled) return;

        try {
            const result = await syncSummarizedMessageVisibility();
            if (result.hidden) toastr.success(`${result.hidden}개의 요약된 메시지를 숨겼습니다.`);
        } catch (error) {
            console.error('[Chat Summarizer] Failed to enable automatic message hiding:', error);
            addExtensionErrorLog(error, {
                operation: 'message-visibility',
                title: '자동 숨김 적용 실패',
                message: '요약 메시지 자동 숨김 적용에 실패했습니다.',
            });
            toastr.error('요약 메시지 자동 숨김 적용에 실패했습니다.');
        }
    });
    root.querySelector('#stsm-hide-all-summarized').addEventListener('click', () => hideSummarizedMessages());
    root.querySelector('#stsm-unhide-all-summarized').addEventListener('click', () => unhideSummarizedMessages());
}

function waitForUiPaint() {
    return new Promise(resolve => setTimeout(resolve, 0));
}

function renderSummarizationSettings(root) {
    const settings = getSettings().summarization;
    root.querySelector('#stsm-injection-max-tokens').value = settings.injectionMaxTokens;
    root.querySelector('#stsm-event-injection-max-tokens').value = settings.eventInjectionMaxTokens;
    root.querySelector('#stsm-person-injection-max-tokens').value = settings.personRetrieval.maxTokens;
    root.querySelector('#stsm-person-search-message-count').value = settings.personRetrieval.messageCount;
    root.querySelectorAll('[data-atlas-injection-max-tokens]').forEach(input => {
        input.value = settings.atlasInjectionMaxTokens[input.dataset.atlasInjectionMaxTokens] ?? '';
    });
    root.querySelector('#stsm-world-retrieval-mode').value = settings.worldRetrieval.mode;
    root.querySelector('#stsm-world-injection-max-tokens').value = settings.worldRetrieval.maxTokens;
    root.querySelector('#stsm-world-search-message-count').value = settings.worldRetrieval.messageCount;
    root.querySelector('#stsm-world-output-mode').value = settings.worldOutput.mode;
    root.querySelector('#stsm-world-info-position').value = settings.worldOutput.worldInfoPosition;
    root.querySelector('#stsm-summary-output-language').value = settings.outputLanguage;
    root.querySelector('#stsm-injection-mode').value = settings.injection.mode;
    root.querySelector('#stsm-injection-depth').value = settings.injection.depth;
    root.querySelector('#stsm-injection-role').value = settings.injection.role;
    root.querySelector('#stsm-injection-position').value = settings.injection.position;
    root.querySelector('#stsm-auto-hide-summarized').checked = settings.autoHideSummarizedMessages;
    root.querySelector('#stsm-compression-group-size').value = settings.compressionGroupSize;
    renderCompressionModeControls(root);
    root.querySelectorAll('[data-summary-section]').forEach(toggle => {
        toggle.checked = Boolean(settings.summarySections[toggle.dataset.summarySection]);
    });
    root.querySelectorAll('[data-summary-output-section]').forEach(toggle => {
        toggle.checked = Boolean(settings.summaryOutputSections[toggle.dataset.summaryOutputSection]);
    });
    root.querySelectorAll('[data-compression-output-section]').forEach(toggle => {
        toggle.checked = Boolean(settings.compressionOutputSections[toggle.dataset.compressionOutputSection]);
    });
    renderOutputSectionDependencies(root);
    root.querySelectorAll('[data-memory-section]').forEach(toggle => {
        toggle.checked = Boolean(settings.memorySections[toggle.dataset.memorySection]);
    });
    renderInjectionFields(root);
    renderWorldOutputFields(root);
}

function renderCompressionModeControls(root) {
    const mode = getCompressionMode();
    const select = root.querySelector('#stsm-compression-mode');
    const cleanup = root.querySelector('#stsm-delete-integrated-compressions');
    if (select) select.value = mode;
    root.querySelectorAll('[data-compression-output-mode]').forEach(element => {
        element.hidden = element.dataset.compressionOutputMode !== mode;
    });
    if (!cleanup) return;
    const plan = getIntegratedCompressionCleanupPlan();
    cleanup.disabled = mode !== 'segmented' || plan.count === 0;
    cleanup.title = mode !== 'segmented'
        ? '세그먼트형(v3)으로 전환한 뒤 삭제할 수 있습니다.'
        : plan.count
            ? `현재 채팅의 통합형(v2) 압축본 ${plan.count}개를 삭제합니다.`
            : '삭제할 통합형(v2) 압축 데이터가 없습니다.';
}

function renderOutputSectionDependencies(root) {
    root.querySelectorAll('[data-summary-output-requires]').forEach(container => {
        const parent = root.querySelector(`[data-summary-output-section="${container.dataset.summaryOutputRequires}"]`);
        const toggle = container.querySelector('[data-summary-output-section]');
        const disabled = !parent?.checked;
        if (toggle) toggle.disabled = disabled;
        container.classList.toggle('stsm-control-disabled', disabled);
    });
    root.querySelectorAll('[data-compression-output-requires]').forEach(container => {
        const parent = root.querySelector(`[data-compression-output-section="${container.dataset.compressionOutputRequires}"]`);
        const toggle = container.querySelector('[data-compression-output-section]');
        const disabled = !parent?.checked;
        if (toggle) toggle.disabled = disabled;
        container.classList.toggle('stsm-control-disabled', disabled);
    });
}

function updateSummaryOutputSection(toggle) {
    const section = toggle.dataset.summaryOutputSection;
    const next = toggle.checked;
    const previous = !next;
    try {
        setSummaryOutputSectionEnabled(section, next);
        renderOutputSectionDependencies(toggle.closest('#stsm-root'));
        window.dispatchEvent(new CustomEvent('stsm:record-content-template-applied'));
        toastr.success('요약 출력 항목을 변경했습니다.');
    } catch (error) {
        setSummaryOutputSectionEnabled(section, previous);
        toggle.checked = previous;
        renderOutputSectionDependencies(toggle.closest('#stsm-root'));
        console.error('[Chat Summarizer] Failed to apply summary output sections:', error);
        addExtensionErrorLog(error, {
            operation: 'summary-output-settings',
            title: '요약 출력 항목 적용 실패',
            message: '요약 출력 항목을 기존 레코드에 적용하지 못했습니다.',
        });
        toastr.error(error.message || '요약 출력 항목 적용에 실패했습니다.');
    }
}

function updateCompressionOutputSection(toggle) {
    const section = toggle.dataset.compressionOutputSection;
    const next = toggle.checked;
    const previous = !next;
    try {
        setCompressionOutputSectionEnabled(section, next);
        renderOutputSectionDependencies(toggle.closest('#stsm-root'));
        window.dispatchEvent(new CustomEvent('stsm:record-content-template-applied'));
        toastr.success('압축 요약 출력 항목을 변경했습니다.');
    } catch (error) {
        setCompressionOutputSectionEnabled(section, previous);
        toggle.checked = previous;
        renderOutputSectionDependencies(toggle.closest('#stsm-root'));
        console.error('[Chat Summarizer] Failed to apply compression output sections:', error);
        addExtensionErrorLog(error, {
            operation: 'compression-output-settings',
            title: '압축 요약 출력 항목 적용 실패',
            message: '압축 요약 출력 항목을 기존 레코드에 적용하지 못했습니다.',
        });
        toastr.error(error.message || '압축 요약 출력 항목 적용에 실패했습니다.');
    }
}

async function applyImportedGlobalSettings(root) {
    root.querySelector('#stsm-chunk-size').value = getSettings().summarization.chunkSize;
    renderSummarizationSettings(root);
    renderConnectionSettings(root);
    renderTranslationSettings(root);
    renderPromptEditor(root, 'summary');
    renderPromptEditor(root, 'revision');
    renderPromptEditor(root, 'compression');
    renderContextBlockSettings(root);
    renderLongTermRetrievalSettings(root);
    renderSummaryRecordTemplateSettings(root);
    renderCompressionTemplateSettings(root);
    renderChunkRangeActions(root);
    renderRangeActions(root);
    root.dispatchEvent(new CustomEvent('stsm:prompt-settings-changed'));
    refreshSummaryInjection();

    try {
        renderSummaryRecords(root, bindRecordEvents);
        await syncSummarizedMessageVisibility();
    } catch (error) {
        console.error('[Chat Summarizer] Failed to apply imported summary settings:', error);
        addExtensionErrorLog(error, {
            operation: 'settings-import',
            title: '전역 설정 가져오기 후 요약 상태 적용 실패',
            message: '전역 설정은 가져왔지만 기존 요약 출력 또는 자동 숨김 상태를 적용하지 못했습니다.',
        });
        toastr.warning('전역 설정은 가져왔지만 일부 요약 상태를 적용하지 못했습니다.');
    }
}

async function hideSummarizedMessages() {
    let operationToken = null;
    try {
        operationToken = beginOperation('hiding', '요약 메시지 숨김 처리 중');
        const result = await hideAllSummarizedMessages();
        if (result.hidden) toastr.success(`${result.hidden}개의 요약된 메시지를 숨겼습니다.`);
        else toastr.info('새로 숨길 요약 메시지가 없습니다.');
    } catch (error) {
        console.error('[Chat Summarizer] Failed to hide summarized messages:', error);
        addExtensionErrorLog(error, {
            operation: 'message-visibility',
            title: '메시지 일괄 숨김 실패',
            message: '요약 메시지 일괄 숨김에 실패했습니다.',
        });
        toastr.error('요약 메시지 일괄 숨김에 실패했습니다.');
    } finally {
        if (operationToken) endOperation(operationToken);
    }
}

async function unhideSummarizedMessages() {
    try {
        const result = await unhideAllSummarizedMessages();
        if (result.unhidden) toastr.success(`${result.unhidden}개의 요약 메시지 숨김을 해제했습니다.`);
        else toastr.info('이 확장이 숨긴 메시지가 없습니다.');
    } catch (error) {
        console.error('[Chat Summarizer] Failed to unhide summarized messages:', error);
        addExtensionErrorLog(error, {
            operation: 'message-visibility',
            title: '메시지 숨김 해제 실패',
            message: '요약 메시지 숨김 해제에 실패했습니다.',
        });
        toastr.error('요약 메시지 숨김 해제에 실패했습니다.');
    }
}

function bindRangeActions(root) {
    const startInput = root.querySelector('#stsm-range-start');
    const endInput = root.querySelector('#stsm-range-end');
    const afterLast = root.querySelector('#stsm-range-after-last');
    const minus = root.querySelector('#stsm-range-chunk-minus');
    const plus = root.querySelector('#stsm-range-chunk-plus');

    afterLast.addEventListener('click', () => {
        const records = getCoveredRanges(getSummaryRecordIndex());
        if (!records.length) return;
        const nextId = Math.max(...records.map(record => record.endId)) + 1;
        if (nextId > getLastChatId()) return;
        startInput.value = nextId;
        emitRangeInput(startInput);
    });
    plus.addEventListener('click', () => {
        const start = parseRangeValue(startInput.value);
        const end = parseRangeValue(endInput.value);
        const chunkSize = getSettings().summarization.chunkSize;
        const lastChatId = getLastChatId();
        if (lastChatId < 0) return;

        if (end !== null) endInput.value = Math.min(end + chunkSize, lastChatId);
        else if (start !== null && start <= lastChatId) endInput.value = Math.min(start - 1 + chunkSize, lastChatId);
        else return;
        emitRangeInput(endInput);
    });
    minus.addEventListener('click', () => {
        const start = parseRangeValue(startInput.value);
        const end = parseRangeValue(endInput.value);
        const chunkSize = getSettings().summarization.chunkSize;
        if (start === null || end === null || end - start + 1 <= chunkSize) return;
        endInput.value = Math.max(start + chunkSize - 1, end - chunkSize);
        emitRangeInput(endInput);
    });

    [startInput, endInput].forEach(input => input.addEventListener('input', () => renderChunkRangeActions(root)));
    renderRangeActions(root);
}

function renderRangeActions(root) {
    renderNextSummaryAction(root);
    renderChunkRangeActions(root);
}

function renderNextSummaryAction(root) {
    const lastChatId = getLastChatId();
    const records = getCoveredRanges(getSummaryRecordIndex());
    const nextSummaryId = records.length ? Math.max(...records.map(record => record.endId)) + 1 : null;
    setButtonDisabled(root.querySelector('#stsm-range-after-last'), nextSummaryId === null || nextSummaryId > lastChatId);
}

function renderChunkRangeActions(root) {
    const start = parseRangeValue(root.querySelector('#stsm-range-start').value);
    const end = parseRangeValue(root.querySelector('#stsm-range-end').value);
    const chunkSize = getSettings().summarization.chunkSize;
    const lastChatId = getLastChatId();

    setButtonDisabled(
        root.querySelector('#stsm-range-chunk-minus'),
        start === null || end === null || end - start + 1 <= chunkSize,
    );
    setButtonDisabled(
        root.querySelector('#stsm-range-chunk-plus'),
        lastChatId < 0 || (end !== null ? end >= lastChatId : start === null || start > lastChatId),
    );
}

function setButtonDisabled(button, disabled) {
    if (button.disabled !== disabled) button.disabled = disabled;
}

function getLastChatId() {
    const chat = SillyTavern.getContext().chat;
    return Array.isArray(chat) ? chat.length - 1 : -1;
}

function parseRangeValue(value) {
    const text = String(value ?? '').trim();
    const number = Number(text);
    return text && Number.isInteger(number) && number >= 0 ? number : null;
}

function emitRangeInput(input) {
    input.dispatchEvent(new Event('input', { bubbles: true }));
}

function renderInjectionFields(root) {
    const mode = root.querySelector('#stsm-injection-mode').value;
    root.querySelector('.stsm-injection-depth').hidden = mode !== 'depth';
    root.querySelector('.stsm-injection-role').hidden = mode !== 'depth';
    root.querySelector('.stsm-injection-position').hidden = mode !== 'prompt';
}

function renderWorldOutputFields(root) {
    const usesWorldInfo = root.querySelector('#stsm-world-output-mode').value === 'worldInfo';
    root.querySelector('#stsm-world-info-position').disabled = !usesWorldInfo;
}

async function runSummarization(root) {
    if (isSummarizing) return;

    const conversationEnabled = root.querySelector('#stsm-generation-chat')?.checked;
    const conversations = [];
    const sourceChat = SillyTavern.getContext().chat;

    const startId = root.querySelector('#stsm-range-start').value;
    const endId = root.querySelector('#stsm-range-end').value;

    let operationToken = null;
    const abortController = new AbortController();
    let translationQueue;
    let summaryLabel = '요약 준비 중';
    let translationState;
    const renderProgress = () => {
        const translationLabel = translationState
            ? ` · 번역 ${translationState.completed}/${translationState.total}${translationState.failed ? ` (실패 ${translationState.failed})` : ''}`
            : '';
        updateOperation(operationToken, summaryLabel + translationLabel);
    };
    try {
        const initialLabel = startId.trim() && endId.trim()
            ? `#${startId.trim()} ~ #${endId.trim()} 요약 중`
            : '요약 준비 중';
        operationToken = beginOperation('summarizing', initialLabel);
        summaryAbortController = abortController;
        summaryOperationToken = operationToken;
        setSummarizing(root, true);
        const records = await summarizeRange({
            startId,
            endId,
            signal: abortController.signal,
            onGenerated: async generation => {
                const session = captureGenerationConversation(generation);
                if (conversationEnabled) conversations.push(session);
                try { await saveRecentGenerationConversation(getGenerationOwner(), session); }
                catch (error) {
                    console.error('[Chat Summarizer] Conversation snapshot save failed:', error);
                    toastr.warning('요약은 생성됐지만 상담용 원본 자동 보관에 실패했습니다.');
                }
                if (SillyTavern.getContext().chat === sourceChat) renderSummaryRecords(root, bindRecordEvents);
            },
            onProgress: ({ current, total, chunk }) => {
                summaryLabel = `#${chunk.startId} ~ #${chunk.endId} 요약 중`;
                renderProgress();
                setSummarizeLabel(root, `요약 중 ${current}/${total}`);
            },
            onRecord: record => {
                if (!abortController.signal.aborted && isExtensionEnabled() && getSettings().translation.autoTranslate) {
                    if (!translationQueue) {
                        const context = SillyTavern.getContext();
                        const owner = { chat: context.chat, metadata: context.chatMetadata, store: context.chatMetadata.sumi_chat_summarizer };
                        const shouldContinue = () => {
                            const current = SillyTavern.getContext();
                            return !abortController.signal.aborted && isExtensionEnabled()
                                && current.chat === owner.chat && current.chatMetadata === owner.metadata
                                && current.chatMetadata.sumi_chat_summarizer === owner.store;
                        };
                        translationQueue = createAutoTranslationQueue({
                            shouldContinue,
                            translate: async item => {
                                await translateSummaryRecord(item.id, { signal: abortController.signal, expectedContent: item.content, expectedOwner: owner });
                                if (shouldContinue()) renderSummaryRecords(root, bindRecordEvents);
                            },
                            onChange: state => { translationState = state; renderProgress(); },
                            onError: (error, item) => reportAutoTranslationError(error, item),
                        });
                    }
                    translationQueue.enqueue(record);
                }
                renderSummaryRecords(root, bindRecordEvents);
            },
        });
        setActiveTab(root, 'records');
        summaryLabel = '요약 완료';
        renderProgress();
        toastr.success(`${records.length}개의 요약 블록을 생성했습니다.${translationQueue ? ' 남은 자동 번역을 마무리합니다.' : ''}`);
    } catch (error) {
        if (error?.code === 'STSM_SUMMARY_CANCELLED') {
            const completedCount = error.summaryCancellation?.completedChunks?.length || 0;
            const suffix = completedCount ? ` 완료된 ${completedCount}개 청크는 유지됩니다.` : '';
            toastr.info(`요약 작업을 중단했어요.${suffix}`);
            return;
        }
        console.error('[Chat Summarizer] Summarization failed:', error);
        if (error?.summaryBatch) {
            addExtensionErrorLog(error, {
                operation: 'summarization',
                title: '요약 배치 실패',
            });
            toastr.error(error.message, '요약 작업 중단', {
                closeButton: true,
                timeOut: 12000,
                extendedTimeOut: 3000,
            });
        } else {
            toastr.error(error.message || '요약 생성에 실패했습니다.');
        }
    } finally {
        if (translationQueue) {
            summaryLabel = abortController.signal.aborted ? '중단 처리 중' : '요약 종료 · 번역 마무리 중';
            renderProgress();
            try {
                const result = await translationQueue.drain();
                if (!abortController.signal.aborted && SillyTavern.getContext().chat === sourceChat) {
                    toastr.info(`자동 번역 완료: ${result.completed}개${result.failed ? ` · 실패 ${result.failed}개` : ''}${result.skipped ? ` · 제외 ${result.skipped}개` : ''}`);
                }
            } catch (error) { console.error('[Chat Summarizer] Translation queue failed:', error); }
        }
        if (summaryAbortController === abortController) summaryAbortController = null;
        if (summaryOperationToken === operationToken) summaryOperationToken = null;
        if (operationToken) {
            setSummarizing(root, false);
            endOperation(operationToken);
        }
        renderRangeActions(root);
        if (conversations.length && SillyTavern.getContext().chat === sourceChat) {
            try {
                await openGeneratedConversations(conversations, () => renderSummaryRecords(root, bindRecordEvents));
            } catch (error) { toastr.error(error.message || '요약 대화창을 열지 못했습니다.'); }
        }
    }
}

function cancelSummarization() {
    if (!isSummarizing || !summaryAbortController || summaryAbortController.signal.aborted) return;
    summaryAbortController.abort();
    if (summaryOperationToken) {
        updateOperation(summaryOperationToken, '현재 요청 완료 후 중단', 'cancelling-summary');
    }
}

function setSummarizing(root, value) {
    isSummarizing = value;
    root.querySelectorAll('button, input, select, textarea').forEach(element => {
        if (element.classList.contains('stsm-tab')
            || element.id === 'stsm-records-fullscreen'
            || element.id === 'stsm-cancel-summary'
            || element.matches('.stsm-record-translate, .stsm-record-translation-toggle, #stsm-translate-all')) return;
        if (value) {
            element.dataset.stsmWasDisabled = String(element.disabled);
            element.disabled = true;
        } else {
            element.disabled = element.dataset.stsmWasDisabled === 'true';
            delete element.dataset.stsmWasDisabled;
        }
    });
    setSummarizeLabel(root, value ? '요약 중...' : '요약하기');
}

function setSummarizeLabel(root, label) {
    const button = root.querySelector('#stsm-summarize');
    (button.querySelector('span') || button).textContent = label;
}

function setActiveTab(root, tabName) {
    root.dataset.activeTab = tabName;
    root.querySelectorAll('.stsm-tab').forEach(tab => {
        const active = tab.dataset.tab === tabName;
        tab.classList.toggle('stsm-tab-active', active);
        tab.setAttribute('aria-selected', String(active));
    });
    root.querySelectorAll('.stsm-panel').forEach(panel => {
        panel.hidden = panel.id !== `stsm-panel-${tabName}`;
    });
    root.dispatchEvent(new Event('stsm:tab-changed'));
    if (tabName === 'settings') root.dispatchEvent(new CustomEvent('stsm:settings-tab-opened'));
}

function bindRecordEvents(record) {
    if (hasRecordGenerationConversation(record.dataset.recordId) && !record.querySelector('.stsm-record-generation-chat')) {
        const button = document.createElement('button');
        button.type = 'button'; button.className = 'menu_button stsm-record-generation-chat';
        button.title = '생성 당시 맥락으로 상담'; button.setAttribute('aria-label', button.title);
        button.innerHTML = '<i class="fa-solid fa-comments" aria-hidden="true"></i>';
        button.addEventListener('click', () => {
            const session = getRecordGenerationConversation(record.dataset.recordId);
            if (!session) { toastr.info('자동 보관 기간이 지나 이 대화의 원본이 없습니다.'); return; }
            openGenerationConversation(session, () => {
                if (currentRoot) renderSummaryRecords(currentRoot, bindRecordEvents);
            }).catch(error => toastr.error(error.message));
        });
        record.querySelector('.stsm-record-actions')?.append(button);
    }
    record.querySelector('.stsm-record-copy').addEventListener('click', () => copyRecordContent(record));
    record.querySelector('.stsm-record-edit').addEventListener('click', () => editRecord(record));
    record.querySelector('.stsm-record-translate').addEventListener('click', () => translateRecord(record));
    record.querySelector('.stsm-record-translation-toggle')?.addEventListener('click', () => toggleRecordTranslation(record));
    record.querySelector('.stsm-record-cancel').addEventListener('click', () => cancelRecordEdit(record));
    record.querySelector('.stsm-record-save').addEventListener('click', () => saveRecordEdit(record));
    record.querySelector('.stsm-record-reroll')?.addEventListener('click', () => rerollRecord(record));
    record.querySelector('.stsm-record-chat')?.addEventListener('click', () => {
        openRevisionChat(record.dataset.recordId, {
            onApplied: () => {
                if (currentRoot) renderSummaryRecords(currentRoot, bindRecordEvents);
            },
        }).catch(error => {
            console.error('[Chat Summarizer] Failed to open revision chat:', error);
            addExtensionErrorLog(error, {
                operation: 'revision-chat',
                title: '요약 수정 대화 열기 실패',
                message: '요약 수정 대화 화면을 열지 못했습니다.',
                context: { range: getRecordRange(record) },
            });
            toastr.error('요약 수정 대화 화면을 열지 못했습니다.');
        });
    });
    record.querySelector('.stsm-record-delete')?.addEventListener('click', () => showDeleteConfirmation(record));
}

async function editRecord(recordElement) {
    const record = getSummaryRecord(recordElement.dataset.recordId);
    if (record?.type === 'compressed' && record.compression?.data && !record.contentEdited) {
        try {
            const updated = await openStructuredCompressionEditor(record.id);
            if (!updated) return;
            if (currentRoot) renderSummaryRecords(currentRoot, bindRecordEvents);
            toastr.success('압축 요약을 수정했습니다.');
        } catch (error) {
            console.error('[Chat Summarizer] Failed to update structured compression:', error);
            addExtensionErrorLog(error, {
                operation: 'record-update',
                title: '구조화 압축 요약 수정 실패',
                message: '구조화 압축 요약 수정 내용을 저장하지 못했습니다.',
            });
            toastr.error(error.message || '구조화 압축 요약 수정에 실패했습니다.');
        }
        return;
    }
    if (record?.type !== 'summary' || !record.structuredSummary?.data) {
        enterRecordEditMode(recordElement);
        return;
    }
    try {
        const updated = await openStructuredSummaryEditor(record.id);
        if (!updated) return;
        if (currentRoot) renderSummaryRecords(currentRoot, bindRecordEvents);
        toastr.success('요약을 수정했습니다.');
    } catch (error) {
        console.error('[Chat Summarizer] Failed to update structured summary:', error);
        addExtensionErrorLog(error, {
            operation: 'record-update',
            title: '구조화 요약 수정 실패',
            message: '구조화 요약 수정 내용을 저장하지 못했습니다.',
            context: { range: getRecordRange(record) },
        });
        toastr.error(error.message || '요약 수정에 실패했습니다.');
    }
}

async function copyRecordContent(record) {
    const visibleContent = [...record.querySelectorAll('.stsm-record-content')]
        .find(element => !element.hidden);
    if (!visibleContent) {
        toastr.warning('복사할 요약 내용이 없습니다.');
        return;
    }

    try {
        await copyText(visibleContent.textContent);
        toastr.success('복사 완료!');
    } catch (error) {
        console.error('[Chat Summarizer] Failed to copy summary:', error);
        addExtensionErrorLog(error, {
            operation: 'clipboard',
            title: '요약 복사 실패',
            message: '요약 복사에 실패했습니다.',
        });
        toastr.error('요약 복사에 실패했습니다.');
    }
}

function bindTranslationSettings(root) {
    const method = root.querySelector('#stsm-translation-method');
    const provider = root.querySelector('#stsm-translation-provider');
    const targetLanguage = root.querySelector('#stsm-translation-language');
    const autoTranslate = root.querySelector('#stsm-auto-translation');

    renderTranslationSettings(root);

    method.addEventListener('change', event => setTranslationSettings({ method: event.target.value }));
    provider.addEventListener('change', event => setTranslationSettings({ provider: event.target.value }));
    targetLanguage.addEventListener('change', event => setTranslationSettings({ targetLanguage: event.target.value }));
    autoTranslate.addEventListener('change', event => setTranslationSettings({ autoTranslate: event.target.checked }));
}

function renderTranslationSettings(root) {
    const settings = getSettings().translation;
    root.querySelector('#stsm-translation-method').value = settings.method;
    root.querySelector('#stsm-translation-provider').value = settings.provider;
    root.querySelector('#stsm-translation-language').value = settings.targetLanguage;
    root.querySelector('#stsm-auto-translation').checked = settings.autoTranslate;
}

function toggleRecordTranslation(recordElement) {
    const original = recordElement.querySelector('.stsm-record-original');
    const translated = recordElement.querySelector('.stsm-record-translation');
    const toggle = recordElement.querySelector('.stsm-record-translation-toggle');
    const showTranslation = translated.hidden;
    translated.hidden = !showTranslation;
    original.hidden = showTranslation;
    toggle.setAttribute('aria-pressed', String(showTranslation));
}

async function translateRecord(recordElement) {
    if (isTranslating) return;

    const translated = recordElement.querySelector('.stsm-record-translation');
    if (translated.textContent.trim()) {
        const confirmed = await showConfirmation('번역을 재생성하시겠습니까? 기존 번역은 덮어씌워집니다.', '재생성');
        if (!confirmed) return;
    }

    const button = recordElement.querySelector('.stsm-record-translate');
    const record = getSummaryRecord(recordElement.dataset.recordId);
    let operationToken = null;
    try {
        operationToken = beginOperation(
            'translating',
            record ? `#${record.startId} ~ #${record.endId} 번역 중` : '요약 번역 중',
        );
        button.disabled = true;
        await translateSummaryRecord(recordElement.dataset.recordId);
        if (currentRoot) renderSummaryRecords(currentRoot, bindRecordEvents);
        toastr.success('요약을 번역했습니다.');
    } catch (error) {
        console.error('[Chat Summarizer] Translation failed:', error);
        addExtensionErrorLog(error, {
            operation: 'translation',
            title: '요약 번역 실패',
            message: '요약 번역에 실패했습니다.',
            context: { range: getRecordRange(record) },
        });
        toastr.error(error.message || '요약 번역에 실패했습니다.');
    } finally {
        if (operationToken) {
            button.disabled = false;
            endOperation(operationToken);
        }
    }
}

function enterRecordEditMode(record) {
    if (record.querySelector('.stsm-record-editor')) return;
    const content = record.querySelector('.stsm-record-original');
    const translation = record.querySelector('.stsm-record-translation');
    record.dataset.stsmTranslationWasVisible = String(!translation.hidden);
    const editor = document.createElement('textarea');
    editor.className = 'stsm-record-editor text_pole';
    editor.rows = 8;
    editor.value = content.textContent.trim();
    content.hidden = true;
    translation.hidden = true;
    content.after(editor);
    record.querySelectorAll('.stsm-record-actions button').forEach(button => {
        button.disabled = true;
    });
    record.querySelector('.stsm-record-edit-actions').hidden = false;
    editor.focus();
}

function cancelRecordEdit(record) {
    const content = record.querySelector('.stsm-record-original');
    const translation = record.querySelector('.stsm-record-translation');
    const editor = record.querySelector('.stsm-record-editor');
    if (!editor) return;
    editor.remove();
    const translationWasVisible = record.dataset.stsmTranslationWasVisible === 'true';
    content.hidden = translationWasVisible;
    translation.hidden = !translationWasVisible;
    delete record.dataset.stsmTranslationWasVisible;
    record.querySelectorAll('.stsm-record-actions button').forEach(button => {
        button.disabled = false;
    });
    record.querySelector('.stsm-record-edit-actions').hidden = true;
}

async function saveRecordEdit(record) {
    if (busyRecordIds.has(record.dataset.recordId)) return;
    const editor = record.querySelector('.stsm-record-editor');
    if (!editor) return;

    try {
        setRecordBusy(record, true);
        const updatedRecord = await updateSummaryRecordContent(record.dataset.recordId, editor.value, {
            contentEdited: true,
            userEdit: true,
        });
        if (!updatedRecord) throw new Error('수정할 요약 기록을 찾지 못했습니다.');
        if (currentRoot) renderSummaryRecords(currentRoot, bindRecordEvents);
        toastr.success('요약을 수정했습니다.');
    } catch (error) {
        console.error('[Chat Summarizer] Failed to update summary:', error);
        addExtensionErrorLog(error, {
            operation: 'record-update',
            title: '요약 수정 저장 실패',
            message: '요약 수정 내용을 저장하지 못했습니다.',
            context: { range: getRecordRange(record) },
        });
        toastr.error(error.message || '요약 수정에 실패했습니다.');
    } finally {
        setRecordBusy(record, false);
    }
}

async function rerollRecord(record) {
    const recordId = record.dataset.recordId;
    if (busyRecordIds.has(recordId)) return;
    if (getPendingRegenerations().some(draft => draft.recordId === recordId)) {
        toastr.info('이 기록에는 검토 대기 중인 초안이 있어요. 먼저 적용하거나 버려주세요.');
        return;
    }

    const sourceRecord = getSummaryRecord(recordId);
    const confirmed = await showConfirmation(
        sourceRecord?.type === 'compressed'
            ? '정말 재생성하시겠습니까? 기존 압축 요약은 새 결과로 대체됩니다.'
            : '재생성 초안을 만들까요? 결과를 확인하고 적용하기 전까지 기존 요약과 도감은 변경되지 않습니다.',
        '재생성',
    );
    if (!confirmed) return;
    if (busyRecordIds.has(recordId)) return;

    let operationToken = null;
    try {
        operationToken = beginOperation(
            'rerolling',
            sourceRecord ? `#${sourceRecord.startId} ~ #${sourceRecord.endId} 재생성 중` : '요약 재생성 중',
        );
        setRecordBusy(record, true);
        let updatedRecord;
        if (sourceRecord?.type === 'compressed') {
            updatedRecord = await regenerateSummaryRecord(recordId);
        } else {
            const draft = await createSummaryRegenerationDraft(recordId);
            await queueRegeneration(draft);
            toastr.info('재생성이 완료됐어요. 상태바 아래에서 결과와 도감 연결을 검토해주세요.');
            return;
        }
        await autoTranslateRecord(updatedRecord, operationToken);
        if (currentRoot) renderSummaryRecords(currentRoot, bindRecordEvents);
        toastr.success('요약을 재생성했습니다.');
    } catch (error) {
        console.error('[Chat Summarizer] Failed to regenerate summary:', error);
        addExtensionErrorLog(error, {
            operation: 'regeneration',
            title: '요약 재생성 실패',
            message: '요약 재생성에 실패했습니다.',
            context: { range: getRecordRange(sourceRecord) },
        });
        toastr.error(error.message || '요약 재생성에 실패했습니다.');
    } finally {
        if (operationToken) {
            setRecordBusy(record, false);
            endOperation(operationToken);
        }
    }
}

async function reviewPendingRegeneration(pending) {
    const context = SillyTavern.getContext();
    const sourceChat = context.chat;
    await showSummaryRegenerationPreview(pending, async resolved => {
        if (SillyTavern.getContext().chat !== sourceChat) throw new Error('채팅방이 변경되었습니다.');
        if (!getPendingRegenerations().some(item => item.id === pending.id)) throw new Error('초안이 변경되거나 삭제되었습니다. 다시 검토해주세요.');
        const operationToken = beginOperation('rerolling', '재생성 검토 결과 저장 중');
        const previous = context.chatMetadata.stsmRegenerationDrafts;
        try {
            // Persist the record and removal of its pending draft in the same metadata save.
            context.chatMetadata.stsmRegenerationDrafts = previous.filter(item => item.id !== pending.id);
            let updated;
            try { updated = await applySummaryRegenerationDraft({ ...resolved, sourceChat }); }
            catch (error) { context.chatMetadata.stsmRegenerationDrafts = previous; throw error; }
            document.dispatchEvent(new Event('stsm:regeneration-pending'));
            await autoTranslateRecord(updated, operationToken);
            if (currentRoot) renderSummaryRecords(currentRoot, bindRecordEvents);
            toastr.success('재생성 결과를 적용했습니다.');
        } finally { endOperation(operationToken); }
    });
}

async function autoTranslateRecord(record, operationToken) {
    if (!isExtensionEnabled() || !getSettings().translation.autoTranslate) return;

    try {
        updateOperation(operationToken, `#${record.startId} ~ #${record.endId} 번역 중`);
        await translateSummaryRecord(record.id);
    } catch (error) {
        reportAutoTranslationError(error, record);
    }
}

function reportAutoTranslationError(error, record) {
    console.error('[Chat Summarizer] Automatic translation failed:', error);
    addExtensionErrorLog(error, {
        operation: 'translation',
        title: '자동 번역 실패',
        message: '요약 생성은 완료됐지만 자동 번역에 실패했습니다.',
        context: { range: getRecordRange(record) },
    });
    toastr.warning(`#${record.startId} ~ #${record.endId} 요약의 자동 번역에 실패했습니다.`);
}

function setRecordBusy(record, value) {
    const recordId = record.dataset.recordId;
    if (value) busyRecordIds.add(recordId);
    else busyRecordIds.delete(recordId);

    record.querySelectorAll('button, textarea').forEach(element => {
        element.disabled = value;
    });
}

function getRecordRange(recordOrElement) {
    const record = recordOrElement instanceof HTMLElement
        ? getSummaryRecord(recordOrElement.dataset.recordId)
        : recordOrElement;
    const startId = Number(record?.startId);
    const endId = Number(record?.endId);
    return Number.isInteger(startId) && Number.isInteger(endId) ? { startId, endId } : null;
}

async function showDeleteConfirmation(record) {
    const sourceRecord = getSummaryRecord(record.dataset.recordId);
    const plan = getSummaryRecordDeletionPlan([record.dataset.recordId]);
    const dependentDescription = plan.dependentRecords.length
        ? ` 이 원본을 사용하는 다른 압축본 ${plan.dependentRecords.length}개도 함께 삭제됩니다.`
        : '';
    const message = sourceRecord?.type === 'compressed'
        ? '이 압축본을 삭제하시겠습니까? 압축에 포함된 직계 원본 요약은 다시 활성화됩니다.'
        : `정말 삭제하시겠습니까? 삭제된 기록은 복구할 수 없습니다.${dependentDescription}`;
    const confirmed = await showConfirmation(message, '삭제');
    if (!confirmed) return;

    try {
        const deleted = await deleteSummaryRecord(record.dataset.recordId);
        if (!deleted) {
            toastr.warning('삭제할 요약 기록을 찾지 못했습니다.');
            return;
        }

        if (currentRoot) renderSummaryRecords(currentRoot, bindRecordEvents);
        toastr.success('요약 기록을 삭제했습니다.');
    } catch (error) {
        console.error('[Chat Summarizer] Failed to delete summary record:', error);
        addExtensionErrorLog(error, {
            operation: 'record-delete',
            title: '요약 기록 삭제 실패',
            message: '요약 기록 삭제에 실패했습니다.',
            context: { range: getRecordRange(getSummaryRecord(record.dataset.recordId)) },
        });
        toastr.error('요약 기록 삭제에 실패했습니다.');
    }
}

async function translateAllRecords(root) {
    if (isTranslating) return;
    const confirmed = await showConfirmation('모든 요약 기록을 일괄 번역하시겠습니까?', '번역');
    if (!confirmed) return;

    const button = root.querySelector('#stsm-translate-all');
    let operationToken = null;
    const abortController = new AbortController();
    try {
        operationToken = beginOperation('translating', '일괄 번역 준비 중');
        translationAbortController = abortController;
        translationOperationToken = operationToken;
        setTranslating(root, true);
        const result = await translateAllSummaryRecords({
            signal: abortController.signal,
            onProgress: ({ current, total, record }) => {
                updateOperation(operationToken, `#${record.startId} ~ #${record.endId} 번역 중 (${current}/${total})`);
                button.textContent = `번역 중 ${current}/${total}`;
            },
        });
        renderSummaryRecords(root, bindRecordEvents);

        if (result.cancelled) {
            toastr.info(`${result.translated}개 번역 완료, ${result.remaining}개 미시도`);
        } else if (!result.total) {
            toastr.info('번역할 요약 기록이 없습니다.');
        } else if (!result.translated && !result.failures.length) {
            toastr.info('모든 요약 기록이 현재 설정으로 이미 번역되어 있습니다.');
        } else if (result.failures.length) {
            toastr.warning(`${result.translated}개 번역 완료, ${result.failures.length}개 번역 실패`);
            result.failures.forEach(({ record, error }) => {
                console.error(`[Chat Summarizer] Failed to translate #${record.startId} ~ #${record.endId}:`, error);
                addExtensionErrorLog(error, {
                    operation: 'translation',
                    title: '일괄 번역 중 레코드 번역 실패',
                    message: '일괄 번역 중 일부 요약을 번역하지 못했습니다.',
                    context: { range: getRecordRange(record) },
                });
            });
        } else {
            toastr.success(`${result.translated}개의 요약 기록을 번역했습니다.`);
        }
    } catch (error) {
        console.error('[Chat Summarizer] Bulk translation failed:', error);
        addExtensionErrorLog(error, {
            operation: 'translation',
            title: '일괄 번역 처리 실패',
            message: '일괄 번역 처리에 실패했습니다.',
        });
        toastr.error('일괄 번역 처리에 실패했습니다.');
    } finally {
        if (translationAbortController === abortController) translationAbortController = null;
        if (translationOperationToken === operationToken) translationOperationToken = null;
        if (operationToken) {
            setTranslating(root, false);
            endOperation(operationToken);
        }
    }
}

function cancelTranslation() {
    if (!isTranslating || !translationAbortController || translationAbortController.signal.aborted) return;
    translationAbortController.abort();
    if (translationOperationToken) {
        updateOperation(translationOperationToken, '현재 번역 완료 후 중단', 'cancelling-translation');
    }
    currentRoot?.querySelectorAll('#stsm-cancel-translation, #stsm-cancel-atlas-translation').forEach(button => {
        button.disabled = true;
        button.querySelector('span').textContent = '중단 중';
    });
}

async function translateAllAtlas(root) {
    if (isTranslating) return;
    const confirmed = await showConfirmation('현재 설정으로 번역되지 않은 모든 도감 항목을 일괄 번역하시겠습니까?', '번역');
    if (!confirmed) return;

    const button = root.querySelector('#stsm-translate-all-atlas');
    const abortController = new AbortController();
    let operationToken = null;
    try {
        operationToken = beginOperation('translating', '도감 일괄 번역 준비 중');
        translationAbortController = abortController;
        translationOperationToken = operationToken;
        setTranslating(root, true);
        const result = await translateAllAtlasEntities({
            signal: abortController.signal,
            onProgress: ({ current, total, entity }) => {
                const label = entity.name || entity.title || entity.keys?.[0] || entity.id;
                updateOperation(operationToken, `${label} 도감 번역 중 (${current}/${total})`);
                button.querySelector('span').textContent = `번역 중 ${current}/${total}`;
            },
        });

        if (result.cancelled) {
            toastr.info(`${result.translated}개 도감 번역 완료, ${result.remaining}개 미시도`);
        } else if (!result.total) {
            toastr.info('번역할 도감 항목이 없습니다.');
        } else if (!result.targetCount) {
            toastr.info('모든 도감 항목이 현재 설정으로 이미 번역되어 있습니다.');
        } else if (result.failures.length) {
            toastr.warning(`${result.translated}개 번역 완료, ${result.failures.length}개 번역 실패`);
        } else {
            toastr.success(`${result.translated}개의 도감 항목을 번역했습니다.`);
        }

        for (const { category, entity, error } of result.failures) {
            console.error(`[Chat Summarizer] Failed to translate atlas entity ${category}:${entity.id}:`, error);
            addExtensionErrorLog(error, {
                operation: 'translation',
                title: '도감 일괄 번역 중 항목 번역 실패',
                message: '일괄 번역 중 일부 도감 항목을 번역하지 못했습니다.',
                context: { category, entityId: entity.id },
            });
        }
    } catch (error) {
        console.error('[Chat Summarizer] Bulk atlas translation failed:', error);
        addExtensionErrorLog(error, {
            operation: 'translation',
            title: '도감 일괄 번역 실패',
            message: '도감 일괄 번역 작업을 진행하지 못했습니다.',
        });
        toastr.error('도감 일괄 번역에 실패했습니다.');
    } finally {
        if (translationAbortController === abortController) translationAbortController = null;
        if (translationOperationToken === operationToken) translationOperationToken = null;
        if (operationToken) {
            setTranslating(root, false);
            endOperation(operationToken);
        }
    }
}

async function deleteAllTranslations(root) {
    if (isTranslating) return;
    const confirmed = await showConfirmation('모든 요약 기록의 번역을 삭제하시겠습니까? 원문 요약은 삭제되지 않습니다.', '번역 삭제');
    if (!confirmed) return;

    try {
        setTranslating(root, true);
        const deletedCount = await deleteAllSummaryTranslations();
        renderSummaryRecords(root, bindRecordEvents);
        if (deletedCount) toastr.success(`${deletedCount}개의 번역을 삭제했습니다.`);
        else toastr.info('삭제할 번역이 없습니다.');
    } catch (error) {
        console.error('[Chat Summarizer] Failed to delete translations:', error);
        addExtensionErrorLog(error, {
            operation: 'translation-delete',
            title: '번역 일괄 삭제 실패',
            message: '번역 삭제에 실패했습니다.',
        });
        toastr.error('번역 삭제에 실패했습니다.');
    } finally {
        setTranslating(root, false);
    }
}

function setTranslating(root, value) {
    isTranslating = value;
    root.querySelectorAll('.stsm-record-translate, .stsm-record-translation-toggle, #stsm-translate-all, #stsm-translate-all-atlas, #stsm-delete-all-translations').forEach(button => {
        button.disabled = value;
    });
    root.querySelectorAll('#stsm-cancel-translation, #stsm-cancel-atlas-translation').forEach(cancelButton => {
        cancelButton.hidden = !value;
        cancelButton.disabled = false;
        cancelButton.querySelector('span').textContent = '중단';
    });
    root.querySelector('#stsm-translate-all').textContent = '일괄 번역';
    root.querySelector('#stsm-translate-all-atlas span').textContent = '도감 일괄 번역';
}

async function showConfirmation(message, okButton) {
    const content = document.createElement('div');
    content.textContent = message;
    const confirmation = new Popup(content, POPUP_TYPE.CONFIRM, '', {
        okButton,
        cancelButton: '취소',
    });
    return await confirmation.show();
}

function initialize() {
    const context = SillyTavern.getContext();
    context.eventSource.on(context.eventTypes.APP_READY, addMenuItem);
    context.eventSource.on(context.eventTypes.CHAT_CHANGED, () => {
        clearRevisionSession();
        invalidateAtlasProjection();
        if (!currentRoot) return;
        currentRoot.querySelector('#stsm-range-start').value = '';
        currentRoot.querySelector('#stsm-range-end').value = '';
        renderSummaryRecords(currentRoot, bindRecordEvents, { renderContextUsage: false });
        renderPeopleMemory(currentRoot);
        renderItemMemory(currentRoot);
        renderCommitmentMemory(currentRoot);
        renderEventMemory(currentRoot);
        renderWorldMemory(currentRoot);
        renderPerceptionMemory(currentRoot);
        renderRangeActions(currentRoot);
        renderSummaryStatus(currentRoot);
    });
    window.addEventListener('stsm:records-changed', () => {
        invalidateAtlasProjection();
        if (!currentRoot) return;
        renderPeopleMemory(currentRoot);
        renderItemMemory(currentRoot);
        renderCommitmentMemory(currentRoot);
        renderEventMemory(currentRoot);
        renderWorldMemory(currentRoot);
        renderPerceptionMemory(currentRoot);
        renderRangeActions(currentRoot);
        renderSummaryStatus(currentRoot);
    });
    window.addEventListener('stsm:record-content-template-applied', () => {
        refreshSummaryInjection();
        if (currentRoot) renderSummaryRecords(currentRoot, bindRecordEvents);
    });
    window.addEventListener('stsm:atlas-changed', () => {
        invalidateAtlasProjection();
        if (!currentRoot) return;
        renderPeopleMemory(currentRoot);
        renderItemMemory(currentRoot);
        renderCommitmentMemory(currentRoot);
        renderEventMemory(currentRoot);
        renderWorldMemory(currentRoot);
        renderPerceptionMemory(currentRoot);
    });
    window.addEventListener('stsm:injection-settings-changed', () => {
        if (!currentRoot) return;
        renderPeopleMemory(currentRoot);
        renderEventMemory(currentRoot);
        renderWorldMemory(currentRoot);
        renderPerceptionMemory(currentRoot);
    });
    [
        context.eventTypes.MESSAGE_SENT,
        context.eventTypes.MESSAGE_RECEIVED,
        context.eventTypes.MESSAGE_DELETED,
        context.eventTypes.MESSAGE_EDITED,
        context.eventTypes.MESSAGE_UPDATED,
        context.eventTypes.MESSAGE_SWIPED,
    ]
        .forEach(eventType => context.eventSource.on(eventType, () => {
            if (!currentRoot) return;
            renderSummaryStatus(currentRoot);
            refreshSummaryRecordSourceStates(currentRoot);
            renderPeopleMemory(currentRoot);
            renderWorldMemory(currentRoot);
            renderPerceptionMemory(currentRoot);
        }));
    initializeSummaryContext();
    initializeMessageVisibility();
    applyVisualTheme(getVisualTheme()).catch(error => console.error('[Chat Summarizer]', error));
    addMenuItem();
}

if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initialize, { once: true });
} else {
    initialize();
}
