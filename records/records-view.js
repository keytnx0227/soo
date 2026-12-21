import { Popup, POPUP_TYPE } from '../ui/extension-popup.js';
import { isLegacyAppearance } from '../ui/appearance.js';
import { bindManualRecordView } from './manual-record-view.js';
import { compareRecordPosition, hasMessageRange, recordRangeLabel } from '../summary/record-placement.js';
import { getTokenCount } from '../../../../../scripts/tokenizers.js';
import { copyText } from '../../../../../scripts/utils.js';
import { openSummaryRecordDetail } from './record-detail-view.js';
import { buildSummaryContextDetails } from '../summary/summary-context.js';
import { getSummaryRecordSourceStatuses, SOURCE_STATES } from '../summary/source-tracking.js';
import {
    filterLlmVisibleSummaryRecords,
    getSummaryRecordIndex,
    getSummaryRecords,
    getSummaryRecordSourceIndex,
    updateSummaryRecordLlmHidden,
    updateSummaryRecordPinned,
} from '../summary/summary-store.js';
import { addExtensionErrorLog } from '../diagnostics/summary-error-state.js';
import { escapeHtml } from '../core/utils.js';
import { getRecordTags } from './record-tags.js';
import { openRecordTagEditor, renderRecordTagSummary } from './record-tags-view.js';
import { renderRecordMemoryUpdateBadge } from './record-memory-updates-view.js';
import { getExtensionState, subscribeExtensionState } from '../core/extension-state.js';
import { bindRecordSectionBreakdown, renderTokenUsageBar } from '../ui/token-usage-view.js';
import { renderExtensionControls } from '../ui/extension-status-view.js';
import { renderRecordSearchControls } from '../ui/popup-template.js';
import { renderLongTermRetrievalPreview } from '../memory/long-term-retrieval-view.js';
import { openMemoryConversation } from '../memory/conversation-view.js';
import { createSummaryReadingView } from './summary-combined-reading-view.js';
import { openSummaryAudit } from './summary-audit-view.js';

export function bindRecordsView(root, bindRecordEvents, initialContextDetails = null) {
    root.querySelector('#stsm-memory-conversation').addEventListener('click', () => {
        openMemoryConversation().catch(error => toastr.error(error.message));
    });
    root.querySelector('#stsm-preview-summary-context').addEventListener('click', async () => {
        try {
            await showSummaryContextPreview();
        } catch (error) {
            logRecordViewError(error, '요약 조립 결과 미리보기 실패', '요약 조립 결과를 열지 못했습니다.');
        }
    });
    root.querySelector('#stsm-record-sort').addEventListener('change', () => {
        renderSummaryRecords(root, bindRecordEvents);
    });
    bindRecordSearch(root, () => renderSummaryRecords(root, bindRecordEvents));
    bindMemoryTabs(root, () => renderSummaryRecords(root, bindRecordEvents));
    bindPinnedFilter(root, () => renderSummaryRecords(root, bindRecordEvents));
    root.querySelector('#stsm-records-fullscreen').addEventListener('click', () => {
        showRecordsFullscreen(
            root.querySelector('#stsm-record-sort').value,
            getSelectedMemoryView(root),
            getRecordSearchState(root),
            getPinnedFilter(root),
            bindRecordEvents,
            searchState => {
                setRecordSearchState(root, searchState);
                renderSummaryRecords(root, bindRecordEvents);
            },
            pinnedFilter => {
                setPinnedFilter(root, pinnedFilter);
                renderSummaryRecords(root, bindRecordEvents);
            },
        ).catch(error => {
            logRecordViewError(error, '요약 기록 전체 화면 열기 실패', '요약 기록 전체 화면을 열지 못했습니다.');
        });
    });
    let initialStateNotification = true;
    const renderContextUsage = event => {
        const contextDetails = initialStateNotification ? initialContextDetails : event?.detail || null;
        initialStateNotification = false;
        renderSummaryContextTokenUsage(root, contextDetails);
    };
    const unsubscribeExtensionState = subscribeExtensionState(renderContextUsage);
    window.addEventListener('stsm:long-term-retrieval-changed', renderContextUsage);
    renderSummaryRecords(root, bindRecordEvents, { renderContextUsage: false });
    return () => {
        unsubscribeExtensionState();
        window.removeEventListener('stsm:long-term-retrieval-changed', renderContextUsage);
    };
}

export function renderSummaryRecords(root, bindRecordEvents, {
    renderContextUsage = true,
    contextDetails = null,
} = {}) {
    const list = root.querySelector('#stsm-record-list');
    const direction = root.querySelector('#stsm-record-sort').value;
    renderRecordList(
        list,
        direction,
        getSelectedMemoryView(root),
        getRecordSearchState(root),
        getPinnedFilter(root),
        bindRecordEvents,
    );
    if (renderContextUsage) renderSummaryContextTokenUsage(root, contextDetails);
    root.dispatchEvent(new CustomEvent('stsm:records-rendered'));
}

export function renderSummaryContextTokenUsage(root, contextDetails = null) {
    const host = root.querySelector('#stsm-summary-context-token-usage');
    if (!host) return;
    const breakdownOpen = host.querySelector('.stsm-token-breakdown')?.open || false;
    const recordSectionsOpen = host.querySelector('.stsm-record-section-breakdown')?.open || false;
    try {
        const details = contextDetails || buildSummaryContextDetails();
        host.innerHTML = `
            ${renderTokenUsageBar({
                label: '{{sumiSummary}} 합본',
                blocks: details.blocks || [],
                used: details.outputTokenCount,
                max: details.budget,
                enabled: details.enabled,
            })}
            ${details.truncated ? `<div class="stsm-summary-context-token-note"><i class="fa-solid fa-scissors" aria-hidden="true"></i><span>원본 ${details.originalTokenCount.toLocaleString()} tokens에서 일부 항목이 제외됐어요.</span></div>` : ''}
        `;
        const breakdown = host.querySelector('.stsm-token-breakdown');
        if (breakdown) breakdown.open = breakdownOpen;
        bindRecordSectionBreakdown(host, details.blocks, { open: breakdownOpen && recordSectionsOpen });
    } catch (error) {
        host.innerHTML = '<div class="stsm-summary-context-token-note stsm-summary-context-token-error">합본 토큰을 계산하지 못했어요.</div>';
        console.error('[Chat Summarizer] Failed to render summary context token usage:', error);
    }
}

function renderRecordList(list, direction, memoryView, searchState, pinnedFilter, bindRecordEvents) {
    const allRecords = getSummaryRecords();
    const memoryRecords = allRecords.filter(record => memoryView === 'long-term'
        ? Boolean(record.compressedBy)
        : !record.compressedBy);
    const pinnedRecords = memoryView === 'long-term' && pinnedFilter === 'pinned'
        ? memoryRecords.filter(record => record.pinned)
        : memoryRecords;
    const records = filterRecords(pinnedRecords, searchState).sort((left, right) => {
        const difference = compareRecordPosition(left, right);
        return direction === 'id-asc' ? difference : -difference;
    });
    const sourceStatuses = getSummaryRecordSourceStatuses(allRecords);
    const llmVisibleIds = new Set(filterLlmVisibleSummaryRecords(allRecords).map(record => String(record.id)));
    updateRecordSearchCount(list, records.length, pinnedRecords.length, searchState.query);

    list.innerHTML = records.length
        ? records.map(record => renderSummaryRecord(
            record,
            sourceStatuses.get(record.id),
            llmVisibleIds.has(String(record.id)),
        )).join('')
        : `<div class="stsm-empty">${searchState.query || searchState.editedOnly
            ? '검색 결과가 없습니다.'
            : memoryView === 'long-term' ? '저장된 장기기억이 없습니다.' : '저장된 상시기억이 없습니다.'}</div>`;
    list.querySelectorAll('.stsm-record').forEach(recordElement => {
        recordElement.querySelector('.stsm-record-detail').addEventListener('click', () => {
            openSummaryRecordDetail(recordElement.dataset.recordId).catch(error => {
                logRecordViewError(error, '요약 레코드 자세히 보기 실패', '요약 레코드의 상세 내용을 열지 못했습니다.', {
                    range: getElementRecordRange(recordElement),
                });
            });
        });
        recordElement.querySelector('.stsm-record-tag-edit')?.addEventListener('click', () => {
            openRecordTagEditor(recordElement.dataset.recordId)
                .then(saved => {
                    if (saved) renderRecordList(list, direction, memoryView, searchState, pinnedFilter, bindRecordEvents);
                })
                .catch(error => {
                    logRecordViewError(error, '장기기억 검색 태그 수정 실패', '검색 태그를 저장하지 못했습니다.', {
                        range: getElementRecordRange(recordElement),
                    });
                });
        });
        recordElement.querySelector('.stsm-record-pin')?.addEventListener('click', async event => {
            const button = event.currentTarget;
            const record = getSummaryRecordIndex().find(item => item.id === recordElement.dataset.recordId);
            if (!record || button.disabled) return;
            button.disabled = true;
            try {
                const updated = await updateSummaryRecordPinned(record.id, !record.pinned);
                if (!updated) throw new Error('고정 상태를 변경할 장기기억 레코드를 찾지 못했습니다.');
                toastr.success(updated.pinned ? '장기기억을 고정했습니다.' : '장기기억 고정을 해제했습니다.');
                renderRecordList(list, direction, memoryView, searchState, pinnedFilter, bindRecordEvents);
            } catch (error) {
                logRecordViewError(error, '장기기억 고정 변경 실패', '장기기억 고정 상태를 변경하지 못했습니다.', {
                    range: getElementRecordRange(recordElement),
                });
                button.disabled = false;
            }
        });
        recordElement.querySelector('.stsm-record-llm-visibility')?.addEventListener('click', async event => {
            const button = event.currentTarget;
            const record = getSummaryRecordIndex().find(item => item.id === recordElement.dataset.recordId);
            if (!record || button.disabled) return;
            button.disabled = true;
            try {
                const updated = await updateSummaryRecordLlmHidden(record.id, !record.llmHidden);
                if (!updated) throw new Error('눈 감기기 상태를 변경할 요약 레코드를 찾지 못했습니다.');
                toastr.success(updated.llmHidden ? '이 기억을 LLM에서 감췄습니다.' : '이 기억을 LLM에 다시 표시합니다.');
                renderRecordList(list, direction, memoryView, searchState, pinnedFilter, bindRecordEvents);
            } catch (error) {
                logRecordViewError(error, '요약 레코드 눈 감기기 실패', '눈 감기기 상태를 변경하지 못했습니다.', {
                    range: getElementRecordRange(recordElement),
                });
                button.disabled = false;
            }
        });
        bindRecordEvents(recordElement);
    });
}

async function showRecordsFullscreen(
    initialDirection,
    initialMemoryView,
    initialSearchState,
    initialPinnedFilter,
    bindRecordEvents,
    onSearchChange,
    onPinnedFilterChange,
) {
    const content = document.createElement('div');
    content.className = 'stsm-records-fullscreen';
    const legacy = isLegacyAppearance();
    content.innerHTML = `
        <div class="stsm-records-fullscreen-toolbar">
            ${legacy ? '<strong>요약 기록</strong><label class="stsm-field stsm-sort-field">' : '<h3>요약 기록</h3>'}
            <select class="stsm-records-fullscreen-sort text_pole" aria-label="요약 기록 정렬">
                <option value="id-desc">ID 높은 순</option>
                <option value="id-asc">ID 낮은 순</option>
            </select>
            ${legacy ? '</label>' : ''}
        </div>
        <div class="stsm-record-memory-browser">
            <div class="stsm-record-memory-tabs" role="tablist" aria-label="기억 종류">
                <button class="stsm-record-memory-tab menu_button interactable" type="button" data-memory-view="active" role="tab">상시기억</button>
                <button class="stsm-record-memory-tab menu_button interactable" type="button" data-memory-view="long-term" role="tab">장기기억</button>
            </div>
            ${renderRecordSearchControls()}
            <div class="stsm-record-list" role="region" aria-label="요약 기록 목록" tabindex="0"></div>
        </div>
    `;

    const sort = content.querySelector('.stsm-records-fullscreen-sort');
    const list = content.querySelector('.stsm-record-list');
    sort.value = initialDirection === 'id-asc' ? 'id-asc' : 'id-desc';
    setSelectedMemoryView(content, initialMemoryView);
    setRecordSearchState(content, initialSearchState);
    setPinnedFilter(content, initialPinnedFilter);
    const render = () => {
        renderRecordList(
            list,
            sort.value,
            getSelectedMemoryView(content),
            getRecordSearchState(content),
            getPinnedFilter(content),
            bindRecordEvents,
        );
        renderExtensionControls(content, getExtensionState());
    };
    const handleRecordsChanged = () => render();
    bindManualRecordView(content, render);
    const unsubscribeExtensionState = subscribeExtensionState(state => renderExtensionControls(content, state));
    sort.addEventListener('change', render);
    bindRecordSearch(content, () => {
        render();
        onSearchChange?.(getRecordSearchState(content));
    });
    bindMemoryTabs(content, render);
    bindPinnedFilter(content, () => {
        render();
        onPinnedFilterChange?.(getPinnedFilter(content));
    });
    window.addEventListener('stsm:records-changed', handleRecordsChanged);
    render();

    try {
        await new Popup(content, POPUP_TYPE.TEXT, '', {
            okButton: '닫기',
            wide: legacy,
            large: legacy,
            allowVerticalScrolling: false,
        }).show();
    } finally {
        unsubscribeExtensionState();
        window.removeEventListener('stsm:records-changed', handleRecordsChanged);
    }
}

function bindRecordSearch(root, onChange) {
    const mode = root.querySelector('.stsm-record-search-mode');
    const input = root.querySelector('.stsm-record-search-input');
    const clear = root.querySelector('.stsm-record-search-clear');
    if (!mode || !input || !clear || mode.dataset.bound) return;
    mode.dataset.bound = 'true';
    root.querySelector('[data-user-edited-only]')?.addEventListener('change', onChange);
    mode.addEventListener('change', () => {
        updateRecordSearchControls(root);
        onChange();
    });
    input.addEventListener('input', () => {
        updateRecordSearchControls(root);
        onChange();
    });
    clear.addEventListener('click', () => {
        input.value = '';
        updateRecordSearchControls(root);
        onChange();
        input.focus();
    });
    updateRecordSearchControls(root);
}

function getRecordSearchState(root) {
    return {
        mode: ['number', 'all', 'tags'].includes(root.querySelector('.stsm-record-search-mode')?.value)
            ? root.querySelector('.stsm-record-search-mode').value
            : 'number',
        query: String(root.querySelector('.stsm-record-search-input')?.value || '').trim(),
        editedOnly: Boolean(root.querySelector('[data-user-edited-only]')?.checked),
    };
}

function setRecordSearchState(root, state = {}) {
    const mode = root.querySelector('.stsm-record-search-mode');
    const input = root.querySelector('.stsm-record-search-input');
    if (!mode || !input) return;
    mode.value = ['number', 'all', 'tags'].includes(state.mode) ? state.mode : 'number';
    input.value = String(state.query || '');
    const edited = root.querySelector('[data-user-edited-only]');
    if (edited) edited.checked = Boolean(state.editedOnly);
    updateRecordSearchControls(root);
}

function updateRecordSearchControls(root) {
    const { mode, query } = getRecordSearchState(root);
    const input = root.querySelector('.stsm-record-search-input');
    const clear = root.querySelector('.stsm-record-search-clear');
    if (!input || !clear) return;
    input.inputMode = mode === 'number' ? 'numeric' : 'search';
    input.placeholder = mode === 'number' ? '메시지 ID' : mode === 'tags' ? '태그 검색' : '기억 전체 검색';
    clear.classList.toggle('stsm-record-search-clear-hidden', !query);
    clear.disabled = !query;
    clear.setAttribute('aria-hidden', String(!query));
}

function filterRecords(records, { mode, query, editedOnly = false }) {
    if (editedOnly) records = records.filter(record => Boolean(record.userEditedAt));
    const normalizedQuery = normalizeSearchText(query);
    if (!normalizedQuery) return [...records];

    if (mode === 'number') {
        const messageId = Number(query);
        if (!Number.isInteger(messageId) || messageId < 0) return [];
        return records.filter(record => hasMessageRange(record) && record.startId <= messageId && messageId <= record.endId);
    }

    return records.filter(record => {
        const tags = getRecordTags(record).flatMap(tag => [tag.canonical, ...tag.matchTerms]);
        const values = mode === 'tags'
            ? tags
            : [
                record.content,
                record.translation?.content,
                record.structuredSummary?.data?.title,
                ...tags,
            ];
        return values.some(value => normalizeSearchText(value).includes(normalizedQuery));
    });
}

function normalizeSearchText(value) {
    return String(value || '').trim().toLocaleLowerCase();
}

function updateRecordSearchCount(list, visibleCount, totalCount, query) {
    const count = list.closest('.stsm-record-memory-browser')?.querySelector('.stsm-record-search-count');
    if (count) count.textContent = query ? `${visibleCount}/${totalCount}개` : `${totalCount}개`;
}

function bindMemoryTabs(root, onChange) {
    root.querySelectorAll('.stsm-record-memory-tab').forEach(tab => {
        tab.addEventListener('click', () => {
            const nextView = tab.dataset.memoryView;
            if (nextView === getSelectedMemoryView(root)) return;
            setSelectedMemoryView(root, nextView);
            onChange();
        });
    });
    setSelectedMemoryView(root, getSelectedMemoryView(root));
}

function bindPinnedFilter(root, onChange) {
    root.querySelectorAll('[data-pin-filter]').forEach(button => {
        if (button.dataset.bound) return;
        button.dataset.bound = 'true';
        button.addEventListener('click', () => {
            const next = button.dataset.pinFilter === 'pinned' ? 'pinned' : 'all';
            if (next === getPinnedFilter(root)) return;
            setPinnedFilter(root, next);
            onChange();
        });
    });
    setPinnedFilter(root, getPinnedFilter(root));
}

function getPinnedFilter(root) {
    return root.dataset.recordPinFilter === 'pinned' ? 'pinned' : 'all';
}

function setPinnedFilter(root, filter) {
    const normalized = filter === 'pinned' ? 'pinned' : 'all';
    root.dataset.recordPinFilter = normalized;
    const longTerm = getSelectedMemoryView(root) === 'long-term';
    root.querySelectorAll('.stsm-record-pin-filter').forEach(group => {
        group.hidden = !longTerm;
    });
    root.querySelectorAll('[data-pin-filter]').forEach(button => {
        const selected = button.dataset.pinFilter === normalized;
        button.classList.toggle('stsm-record-pin-filter-active', selected);
        button.setAttribute('aria-pressed', String(selected));
    });
}

function getSelectedMemoryView(root) {
    return root.dataset.recordMemoryView === 'long-term' ? 'long-term' : 'active';
}

function setSelectedMemoryView(root, memoryView) {
    const normalized = memoryView === 'long-term' ? 'long-term' : 'active';
    root.dataset.recordMemoryView = normalized;
    root.querySelectorAll('.stsm-record-memory-tab').forEach(tab => {
        const selected = tab.dataset.memoryView === normalized;
        tab.classList.toggle('stsm-record-memory-tab-active', selected);
        tab.setAttribute('aria-selected', String(selected));
    });
    setPinnedFilter(root, getPinnedFilter(root));
}

function logRecordViewError(error, title, message, context = null) {
    console.error(`[Chat Summarizer] ${title}:`, error);
    addExtensionErrorLog(error, {
        operation: 'record-inspection',
        title,
        message,
        context,
    });
    toastr.error(message);
}

function getElementRecordRange(recordElement) {
    const record = getSummaryRecordIndex().find(item => item.id === recordElement.dataset.recordId);
    return record ? { startId: record.startId, endId: record.endId } : null;
}

export function refreshSummaryRecordSourceStates(root) {
    const records = getSummaryRecordSourceIndex();
    const sourceStatuses = getSummaryRecordSourceStatuses(records);
    root.querySelectorAll('.stsm-record').forEach(recordElement => {
        const slot = recordElement.querySelector('.stsm-record-source-state-slot');
        if (!slot) return;
        const record = records.find(item => item.id === recordElement.dataset.recordId);
        slot.innerHTML = renderSourceState(sourceStatuses.get(recordElement.dataset.recordId), record);
    });
}

async function showSummaryContextPreview() {
    const content = document.createElement('div');
    renderPreview();
    await new Popup(content, POPUP_TYPE.TEXT, '', {
        okButton: '닫기',
        wide: true,
        large: true,
        allowVerticalScrolling: true,
    }).show();

    function renderPreview() {
        const reading = content.querySelector('.stsm-summary-mode-toggle')?.getAttribute('aria-pressed') === 'true';
        renderSummaryContextPreview(content, renderPreview);
        if (reading) content.querySelector('.stsm-summary-mode-toggle')?.click();
    }
}

function renderSummaryContextPreview(content, refresh) {
    const details = buildSummaryContextDetails({ includePreviewBlocks: true });
    const readingBlocks = details.previewBlocks || [];
    content.className = 'stsm-prompt-preview stsm-summary-combined-preview';

    if (!details.enabled || !details.sourceUnitCount) {
        const message = details.enabled
            ? '활성화된 블록에 전송할 요약 또는 도감 항목이 없습니다.'
            : '요약 확장이 꺼져 있어 매크로 결과가 비어 있습니다.';
        content.innerHTML = `
            <div class="stsm-summary-combined-heading">
                <span class="stsm-section-title">{{sumiSummary}} 미리보기</span>
                <div class="stsm-summary-combined-actions"></div>
            </div>
            ${renderTokenUsageBar({
                label: '요약 합본',
                blocks: details.blocks || [],
                used: details.outputTokenCount,
                max: details.budget,
                enabled: details.enabled,
            })}
            <div class="stsm-empty">${message}</div>
        `;
    } else {
        const preview = details.content
            ? '<div class="stsm-summary-combined-text" tabindex="0" aria-label="요약 합본 본문"></div>'
            : '<div class="stsm-empty">토큰 제한 또는 레코드 포맷 설정으로 실제 전송 결과가 비어 있습니다.</div>';
        content.innerHTML = `
            <div class="stsm-field">
                <div class="stsm-summary-combined-heading">
                    <span class="stsm-section-title" title="{{sumiSummary}} 미리보기">합본</span>
                    <div class="stsm-summary-combined-actions">
                        ${details.content && readingBlocks.length ? `
                            <button class="menu_button interactable stsm-summary-mode-toggle" type="button" aria-pressed="false">편하게 보기</button>
                            <label class="stsm-summary-toc-button" title="목차 이동" hidden>
                                <i class="fa-solid fa-list-ul" aria-hidden="true"></i>
                                <select class="stsm-summary-reading-toc" aria-label="합본 목차">
                                    <option value="">목차 이동</option>
                                    ${readingBlocks.map((block, index) => `<option value="${index}">${escapeHtml(block.name)}</option>`).join('')}
                                </select>
                            </label>` : ''}
                        <details class="stsm-summary-combined-stats">
                            <summary title="합본 토큰 정보" aria-label="합본 토큰 정보"><i class="fa-solid fa-chart-simple" aria-hidden="true"></i></summary>
                            <div class="stsm-field stsm-summary-combined-info">
                                ${renderTokenUsageBar({
                                    label: '요약 합본',
                                    blocks: details.blocks || [],
                                    used: details.outputTokenCount,
                                    max: details.budget,
                                    enabled: details.enabled,
                                })}
                                ${renderContextTokenStatus(details)}
                                ${renderLongTermRetrievalPreview(details.retrieval)}
                            </div>
                        </details>
                        ${details.content ? `
                            ${renderIconButton('preview-find', 'fa-magnifying-glass', '합본에서 찾기')}
                            ${renderIconButton('preview-copy', 'fa-copy', '합본 전체 복사')}
                        ` : ''}
                    </div>
                </div>
                ${details.content ? `<div class="stsm-summary-combined-search" hidden>
                    <input class="text_pole" type="search" aria-label="합본 검색어" placeholder="합본에서 찾기" />
                    <span role="status"></span>
                    ${renderIconButton('preview-previous', 'fa-chevron-up', '이전 결과')}
                    ${renderIconButton('preview-next', 'fa-chevron-down', '다음 결과')}
                </div>` : ''}
                ${preview}
            </div>
        `;
        const stats = content.querySelector('.stsm-summary-combined-stats');
        content.onpointerdown = event => {
            if (stats.open && !stats.contains(event.target)) stats.open = false;
        };
        stats.addEventListener('keydown', event => {
            if (event.key !== 'Escape' || !stats.open) return;
            event.preventDefault();
            event.stopPropagation();
            stats.open = false;
            stats.querySelector('summary').focus();
        });
        if (details.content) bindSummaryPreviewActions(content, details.content, readingBlocks);
    }

    const actions = content.querySelector('.stsm-summary-combined-actions');
    actions.insertAdjacentHTML('beforeend', '<button type="button" class="menu_button interactable stsm-record-preview-audit">AI로 점검</button>');
    actions.querySelector('.stsm-record-preview-audit').addEventListener('click', () => {
        openSummaryAudit().then(changed => {
            if (changed && content.isConnected) refresh();
        }).catch(error => toastr.error(error.message || '합본 점검을 열지 못했습니다.'));
    });
    bindRecordSectionBreakdown(content, details.blocks);
}

function bindSummaryPreviewActions(content, text, blocks) {
    const body = content.querySelector('.stsm-summary-combined-text');
    const toolbar = content.querySelector('.stsm-summary-combined-search');
    const input = toolbar.querySelector('input');
    const status = toolbar.querySelector('[role="status"]');
    const find = content.querySelector('.stsm-record-preview-find');
    const previous = toolbar.querySelector('.stsm-record-preview-previous');
    const next = toolbar.querySelector('.stsm-record-preview-next');
    const toggleMode = content.querySelector('.stsm-summary-mode-toggle');
    const toc = content.querySelector('.stsm-summary-reading-toc');
    const scrollPositions = { raw: 0, reading: 0 };
    let mode = 'raw';
    let reading = null;
    let matches = [];
    let selected = 0;
    let matchLength = 0;

    const renderMatch = () => {
        const scrollTop = body.scrollTop;
        const index = matches[selected];
        status.textContent = matches.length ? `${selected + 1} / ${matches.length}` : input.value ? '결과 없음' : '';
        previous.disabled = next.disabled = matches.length < 2;
        let mark = null;
        if (mode === 'reading') {
            mark = reading.highlight(index, matchLength);
        } else if (index === undefined) body.textContent = text;
        else {
            mark = document.createElement('mark');
            mark.textContent = text.slice(index, index + matchLength);
            body.replaceChildren(text.slice(0, index), mark, text.slice(index + matchLength));
        }
        body.scrollTop = scrollTop;
        if (!mark) return;
        const match = mark.getBoundingClientRect();
        const bounds = body.getBoundingClientRect();
        if (match.top < bounds.top || match.bottom > bounds.bottom) {
            body.scrollTop += match.top - bounds.top - body.clientHeight / 3;
        }
    };
    const refresh = () => {
        const query = input.value;
        matchLength = query.length;
        const literal = query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        matches = query ? Array.from(text.matchAll(new RegExp(literal, 'giu')), match => match.index) : [];
        selected = 0;
        renderMatch();
    };
    const move = step => {
        if (matches.length < 2) return;
        selected = (selected + step + matches.length) % matches.length;
        renderMatch();
    };
    const showSearch = open => {
        toolbar.hidden = !open;
        find.setAttribute('aria-expanded', String(open));
        if (open) input.focus();
        else {
            input.value = '';
            refresh();
            find.focus();
        }
    };
    toggleMode?.addEventListener('click', () => {
        scrollPositions[mode] = body.scrollTop;
        mode = mode === 'raw' ? 'reading' : 'raw';
        const readable = mode === 'reading';
        body.classList.toggle('stsm-summary-combined-readable', readable);
        toc.parentElement.hidden = !readable;
        toggleMode.setAttribute('aria-pressed', String(readable));
        toggleMode.textContent = readable ? '원문 보기' : '편하게 보기';
        if (readable) {
            reading ??= createSummaryReadingView(blocks);
            body.replaceChildren(reading.root);
        } else body.textContent = text;
        body.scrollTop = scrollPositions[mode];
        renderMatch();
    });
    toc?.addEventListener('change', () => {
        if (toc.value === '') return;
        const section = reading?.sections[Number(toc.value)];
        if (section) body.scrollTo({
            top: body.scrollTop + section.getBoundingClientRect().top - body.getBoundingClientRect().top - 6,
            behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth',
        });
        toc.value = '';
    });
    find.setAttribute('aria-expanded', 'false');
    find.addEventListener('click', () => showSearch(toolbar.hidden));
    input.addEventListener('input', event => { if (!event.isComposing) refresh(); });
    input.addEventListener('compositionend', refresh);
    input.addEventListener('keydown', event => {
        if (event.isComposing) return;
        if (event.key === 'Enter') {
            event.preventDefault();
            move(event.shiftKey ? -1 : 1);
        } else if (event.key === 'Escape') {
            event.preventDefault();
            event.stopPropagation();
            showSearch(false);
        }
    });
    previous.addEventListener('click', () => move(-1));
    next.addEventListener('click', () => move(1));
    content.querySelector('.stsm-record-preview-copy').addEventListener('click', async () => {
        try {
            await copyText(text);
            toastr.success('합본 전체를 복사했어요.');
        } catch {
            toastr.error('합본을 복사하지 못했어요.');
        }
    });
    refresh();
}

function renderContextTokenStatus(details) {
    const budget = Number.isFinite(details.budget) ? details.budget.toLocaleString() : '제한 없음';
    const tokenSummary = `${details.outputTokenCount.toLocaleString()} / ${budget} tokens`;
    if (!details.truncated) {
        return `
            <div class="stsm-context-token-status">
                <i class="fa-solid fa-circle-check" aria-hidden="true"></i>
                <span>${tokenSummary} · 잘림 없음</span>
            </div>
        `;
    }

    const omitted = details.blocks
        .filter(block => block.omittedItems.length)
        .map(block => `<div><strong>${escapeHtml(block.name)}:</strong> ${block.omittedItems.map(item => escapeHtml(item.label)).join(', ')} 제외</div>`)
        .join('');
    return `
        <div class="stsm-context-token-status stsm-context-token-status-warning">
            <div class="stsm-context-token-heading">
                <i class="fa-solid fa-triangle-exclamation" aria-hidden="true"></i>
                <strong>토큰 제한에 따라 일부 항목을 제외했어요.</strong>
            </div>
            <div>원본 ${details.originalTokenCount.toLocaleString()} tokens → 전송 ${tokenSummary}</div>
            ${omitted}
        </div>
    `;
}

function renderSummaryRecord(summary, sourceStatus, llmVisible) {
    const hasTranslation = Boolean(summary.translation?.content);
    const tokenCount = getTokenCount(String(summary.content || ''));
    const compressedChild = Boolean(summary.compressedBy);
    const compressionLevel = Number(summary.compression?.level) || 0;
    const compressionModeLabel = summary.compression?.mode === 'segmented' ? '세그먼트형(v3)' : '통합형(v2)';
    return `
        <article class="stsm-record${compressedChild ? ' stsm-record-compressed-child stsm-record-long-term' : ''}${summary.pinned ? ' stsm-record-pinned' : ''}${!llmVisible ? ' stsm-record-llm-hidden' : ''}${compressionLevel ? ' stsm-record-compression' : ''}" data-record-id="${escapeHtml(summary.id)}">
            <header class="stsm-record-header">
                <div class="stsm-record-range">
                    <strong>${recordRangeLabel(summary)}</strong>
                    ${summary.manual ? '<span class="stsm-record-manual-badge" data-manual-marker><i class="fa-solid fa-user-pen" aria-hidden="true"></i> 직접 추가</span>' : ''}
                    ${summary.userEditedAt ? '<span class="stsm-record-manual-badge" data-user-edit-marker title="사용자가 직접 내용을 수정한 이력이 있습니다."><i class="fa-solid fa-pen" aria-hidden="true"></i> 직접 수정</span>' : ''}
                    <span>${tokenCount.toLocaleString()} tokens</span>
                    ${compressionLevel ? `<span class="stsm-record-compression-badge">압축 Lv.${compressionLevel} · ${compressionModeLabel}</span>` : ''}
                    ${compressedChild ? '<span class="stsm-record-compressed-child-badge">장기기억</span>' : ''}
                    ${summary.llmHidden
        ? '<span class="stsm-llm-hidden-badge"><i class="fa-solid fa-eye-slash" aria-hidden="true"></i> LLM 비공개</span>'
        : !llmVisible ? '<span class="stsm-llm-hidden-badge"><i class="fa-solid fa-eye-slash" aria-hidden="true"></i> 상위 기억 비공개</span>' : ''}
                    ${summary.type === 'summary' ? renderRecordMemoryUpdateBadge(summary) : ''}
                    <span class="stsm-record-source-state-slot">${renderSourceState(sourceStatus, summary)}</span>
                </div>
                <div class="stsm-record-actions">
                    ${renderIconButton('detail', 'fa-magnifying-glass', '자세히 보기')}
                    ${renderIconButton('llm-visibility', summary.llmHidden ? 'fa-eye' : 'fa-eye-slash', summary.llmHidden ? 'LLM에 다시 보이기' : 'LLM에서 감추기', Boolean(summary.llmHidden))}
                    ${compressedChild ? renderIconButton('pin', 'fa-thumbtack', summary.pinned ? '장기기억 고정 해제' : '장기기억 고정', Boolean(summary.pinned)) : ''}
                    ${compressedChild ? renderIconButton('tag-edit', 'fa-tags', '검색 태그 편집') : ''}
                    ${renderIconButton('copy', 'fa-copy', '복사')}
                    ${renderIconButton('edit', 'fa-pen', '수정')}
                    ${renderIconButton('translate', 'fa-language', hasTranslation ? '번역 재생성' : '번역')}
                    ${hasTranslation ? renderIconButton('translation-toggle', 'fa-right-left', '원문/번역 전환', true) : ''}
                    ${compressedChild ? '' : renderIconButton('chat', 'fa-comments', summary.llmHidden ? '눈 감기기를 해제한 뒤 수정 대화를 사용할 수 있습니다.' : '요약 수정 대화', null, summary.llmHidden)}
                    ${compressedChild ? '' : renderIconButton('reroll', 'fa-rotate-right', summary.manual ? '직접 추가한 레코드는 재생성할 수 없습니다.' : summary.llmHidden ? '눈 감기기를 해제한 뒤 재생성할 수 있습니다.' : '재생성', null, summary.llmHidden || Boolean(summary.manual))}
                    ${compressedChild ? '' : renderIconButton('delete', 'fa-trash', '삭제')}
                </div>
            </header>
            <div class="stsm-record-content stsm-record-original"${hasTranslation ? ' hidden' : ''}>${escapeHtml(summary.content)}</div>
            <div class="stsm-record-content stsm-record-translation"${hasTranslation ? '' : ' hidden'}>${hasTranslation ? escapeHtml(summary.translation.content) : ''}</div>
            ${renderRecordTagSummary(summary, { showEmpty: compressedChild, prominent: compressedChild })}
            <div class="stsm-record-edit-actions" hidden>
                <button class="stsm-record-save menu_button interactable" type="button">수정</button>
                <button class="stsm-record-cancel menu_button interactable" type="button">취소</button>
            </div>
        </article>
    `;
}

function renderSourceState(status, record) {
    if (record?.manual) return record.manual.includeInCompression === false ? '<span class="stsm-record-source-state">압축 제외</span>' : '';
    if (record?.type === 'compressed') return '';
    if (!status || status.state === SOURCE_STATES.CURRENT) return '';
    if (status.state === SOURCE_STATES.MOVED) {
        return `<span class="stsm-record-source-state stsm-record-source-moved" title="동일한 원본 메시지가 현재 #${status.startId} ~ #${status.endId}에 있습니다.">ID 이동</span>`;
    }
    if (status.state === SOURCE_STATES.STALE) {
        return '<span class="stsm-record-source-state stsm-record-source-stale" title="요약 당시의 원본 메시지를 현재 채팅에서 찾지 못했습니다.">원문 변경됨</span>';
    }
    return '<span class="stsm-record-source-state stsm-record-source-untracked" title="fingerprint 기능 추가 전에 만들어진 요약 기록입니다.">추적 전 기록</span>';
}

function renderIconButton(action, icon, title, pressed = null, disabled = false) {
    const pressedAttribute = pressed === null ? '' : ` aria-pressed="${String(pressed)}"`;
    return `
        <button class="stsm-record-${action} menu_button menu_button_icon interactable" type="button" title="${title}" aria-label="${title}"${pressedAttribute}${disabled ? ' disabled' : ''}>
            <i class="fa-solid ${icon}"></i>
        </button>
    `;
}
