// Main popup layout from before the visual refresh.
export function renderLegacyOpening() {
    return `
        <div class="stsm-tabs" role="tablist">
            ${renderTab('summary', '요약', true)}
            ${renderTab('records', '기록')}
            ${renderTab('memory', '도감')}
            ${renderTab('connection', '연결 설정')}
            ${renderTab('settings', '요약 설정')}
        </div>

        <div class="stsm-extension-status" role="status" aria-live="polite">
            <span class="stsm-extension-status-face" aria-hidden="true">◕‿◕</span>
            <div class="stsm-extension-status-copy">
                <strong class="stsm-extension-status-enabled">켜짐</strong>
                <span class="stsm-extension-status-operation">작업 없음</span>
            </div>
            <div class="stsm-extension-status-actions">
                <div class="stsm-error-popover-wrap">
                    <button id="stsm-error-toggle" class="menu_button menu_button_icon interactable" type="button" title="확장 오류 로그" aria-label="확장 오류 로그" aria-expanded="false">
                        <i class="fa-solid fa-triangle-exclamation" aria-hidden="true"></i>
                    </button>
                    <div id="stsm-error-popover" class="stsm-error-popover" hidden>
                        <div class="stsm-error-popover-title">확장 오류 로그</div>
                        <button id="stsm-clear-errors" class="menu_button interactable" type="button">전부 지우기</button>
                        <button id="stsm-close-errors" class="menu_button menu_button_icon interactable" type="button" title="닫기" aria-label="닫기">
                            <i class="fa-solid fa-xmark" aria-hidden="true"></i>
                        </button>
                        <div id="stsm-error-list" class="stsm-error-list"></div>
                    </div>
                </div>
                <label class="stsm-switch" title="요약 확장 켜기/끄기">
                    <input id="stsm-extension-enabled" type="checkbox" />
                    <span></span>
                </label>
            </div>
        </div>

        <section id="stsm-panel-summary" class="stsm-panel" role="tabpanel">
            <div class="stsm-summary-status" aria-label="요약 현황">
                <div class="stsm-summary-status-title">
                    <span>요약 현황</span>
                    <button id="stsm-open-coverage-map" class="menu_button interactable" type="button" title="채팅방 요약 현황 보기">
                        <i class="fa-solid fa-chart-simple" aria-hidden="true"></i>
                        <span>현황 보기</span>
                    </button>
                </div>
                <div class="stsm-summary-status-metrics">
                    <div class="stsm-summary-status-item">
                        <span>전체 메시지 개수</span>
                        <strong id="stsm-status-total">0</strong>
                    </div>
                    <div class="stsm-summary-status-item">
                        <span>요약된 메시지 수</span>
                        <strong id="stsm-status-summarized">0</strong>
                    </div>
                    <div class="stsm-summary-status-item">
                        <span>마지막 요약 ID</span>
                        <strong id="stsm-status-last-id">-</strong>
                    </div>
                </div>
            </div>
            <div class="stsm-summary-toolbar">
                <div class="stsm-range-field">
                    <span>요약 범위 지정</span>
                    <div class="stsm-summary-input-row">
                        <div class="stsm-range-inputs">
                            <div class="stsm-range-column">
                                <input id="stsm-range-start" class="text_pole" type="number" min="0" placeholder="시작 ID" aria-label="요약 시작 채팅 ID" />
                                <button id="stsm-range-after-last" class="menu_button interactable" type="button">최근 요약 다음</button>
                            </div>
                            <span class="stsm-range-separator" aria-hidden="true">~</span>
                            <div class="stsm-range-column">
                                <input id="stsm-range-end" class="text_pole" type="number" min="0" placeholder="종료 ID" aria-label="요약 종료 채팅 ID" />
                                <div class="stsm-range-chunk-actions">
                                    <button id="stsm-range-chunk-minus" class="menu_button interactable" type="button">− 청크</button>
                                    <button id="stsm-range-chunk-plus" class="menu_button interactable" type="button">+ 청크</button>
                                </div>
                            </div>
                        </div>
                        <div class="stsm-summary-execution-actions">
                            <button id="stsm-summarize" class="menu_button interactable" type="button">요약하기</button>
                            <button id="stsm-cancel-summary" class="menu_button interactable" type="button" hidden>
                                <i class="fa-solid fa-stop" aria-hidden="true"></i>
                                <span>중단</span>
                            </button>
                        </div>
                    </div>
                </div>
            </div>
            <div class="stsm-generation-options">
                <label title="최근 요약 5개는 체크 여부와 관계없이 채팅별로 자동 보관됩니다. 체크하면 생성 후 대화창을 바로 엽니다. 상담 내역은 나중에 이어가기로 별도 저장해주세요."><input id="stsm-generation-chat" type="checkbox" /> 생성 후 바로 대화 열기</label>
                <button id="stsm-generation-resume" class="menu_button" type="button" title="자동 보관된 최근 5개 요약과 직접 저장한 대화"><i class="fa-solid fa-comments" aria-hidden="true"></i> 이어가기</button>
            </div>
    `;
}

function renderTab(name, label, active = false) {
    return `
        <button
            class="stsm-tab${active ? ' stsm-tab-active' : ''}"
            type="button"
            role="tab"
            data-tab="${name}"
            aria-controls="stsm-panel-${name}"
            aria-selected="${String(active)}"
        >${label}</button>
    `;
}
