import { Popup, POPUP_TYPE, POPUP_RESULT } from '../ui/extension-popup.js';
import { generateSummary } from '../connection/generation.js';
import { beginOperation, endOperation, getExtensionState } from '../core/extension-state.js';
import { getSummaryRecordIndex } from '../summary/summary-store.js';
import { buildSummaryContextDetails } from '../summary/summary-context.js';
import { openSummaryRecordEditor } from './record-detail-view.js';
import { showAuditComparison, highlightAuditChanges } from './audit-comparison.js';
import { createAuditEditing, checkAuditProposal, applyAuditProposals, auditLabels, auditSavings } from './audit-proposals.js';
import { showAuditHistory } from './audit-history-view.js';
import { auditEntryCounts, auditSelectionCounts, renderAuditCounts } from './audit-token-preview.js';
import { auditProjection } from './audit-history.js';
import { getGenerationOwner, checkGenerationOwner } from './generation-conversation.js';
import { buildAuditRequest, createAuditConversation, deleteAuditConversation, readAuditConversations, saveAuditConversation } from './summary-audit.js';

const DEFAULT_QUESTION = '합본의 중복, 길이, 내부 불일치와 부족한 맥락을 점검하고 우선순위대로 제안해줘.';
let opened = false;

export async function openSummaryAudit() {
    if (opened) return;
    if (!SillyTavern.getContext().chatId) {
        toastr.info('먼저 채팅을 열어주세요.');
        return;
    }
    opened = true;
    try { return await showSummaryAudit(getGenerationOwner()); }
    finally { opened = false; }
}

async function showSummaryAudit(owner) {
    let archive = readAuditConversations(owner);
    let session = archive.length ? structuredClone(archive.at(-1)) : createAuditConversation();
    let pending = null;
    let busy = false;
    let changed = false;
    const root = document.createElement('div');
    root.className = 'stsm-memory-chat stsm-summary-audit';
    root.innerHTML = `
        <header><strong>합본 AI 점검</strong></header>
        <div class="stsm-summary-audit-archive">
            <button type="button" class="menu_button stsm-summary-audit-picker" data-audit-archive
                aria-label="저장한 점검 대화" aria-describedby="stsm-audit-current-title" aria-expanded="false">
                <i class="fa-solid fa-thumbtack" data-audit-current-pin aria-hidden="true" hidden></i>
                <span id="stsm-audit-current-title" data-audit-title></span>
                <i class="fa-solid fa-chevron-down" aria-hidden="true"></i>
            </button>
            <nav class="stsm-summary-audit-menu" data-audit-menu aria-label="점검 대화 목록" hidden></nav>
            <button type="button" class="menu_button menu_button_icon" data-audit-history title="AI 변경 이력" aria-label="AI 변경 이력">
                <i class="fa-solid fa-clock-rotate-left" aria-hidden="true"></i>
            </button>
            <button type="button" class="menu_button menu_button_icon" data-audit-pin title="대화 고정" aria-label="대화 고정" aria-pressed="false">
                <i class="fa-solid fa-thumbtack" aria-hidden="true"></i>
            </button>
            <button type="button" class="menu_button menu_button_icon" data-audit-delete title="대화 삭제" aria-label="대화 삭제">
                <i class="fa-solid fa-trash" aria-hidden="true"></i>
            </button>
        </div>
        <div class="stsm-memory-messages" aria-live="polite"></div>
        <textarea data-audit-question class="text_pole" rows="2" aria-label="합본 점검 질문" placeholder="집중해서 보고 싶은 부분이 있나요?"></textarea>
        <div data-status role="status"></div>
        <footer><button type="button" class="menu_button stsm-run-button" data-audit-send>
            <i class="fa-solid fa-paper-plane" aria-hidden="true"></i><span>점검하기</span>
        </button></footer>`;
    const $ = selector => root.querySelector(selector);
    const archiveBar = $('.stsm-summary-audit-archive');
    const picker = $('[data-audit-archive]');
    const menu = $('[data-audit-menu]');
    const pin = $('[data-audit-pin]');
    const remove = $('[data-audit-delete]');
    const messages = $('.stsm-memory-messages');
    const input = $('[data-audit-question]');
    const send = $('[data-audit-send]');
    const status = $('[data-status]');

    const setMenuOpen = (open, focus = false) => {
        menu.hidden = !open;
        picker.setAttribute('aria-expanded', String(open));
        if (focus) {
            if (open) (menu.querySelector('[aria-current="true"]') || menu.querySelector('button'))?.focus();
            else picker.focus();
        }
    };
    const getTitle = item => item?.turns[0]?.text || '새 점검 대화';
    const renderArchive = () => {
        const saved = archive.find(item => item.id === session.id);
        picker.querySelector('[data-audit-title]').textContent = getTitle(saved);
        picker.querySelector('[data-audit-current-pin]').hidden = !saved?.pinned;
        menu.replaceChildren(createArchiveRow(null, getTitle(null), !saved));
        for (const [pinned, title] of [[true, '고정'], [false, '최근']]) {
            const sessions = [...archive].reverse().filter(item => Boolean(item.pinned) === pinned);
            if (!sessions.length) continue;
            const group = document.createElement('section');
            group.dataset.auditGroup = pinned ? 'pinned' : 'recent';
            const heading = document.createElement('strong');
            heading.textContent = title;
            group.append(heading);
            for (const item of sessions) group.append(createArchiveRow(item, getTitle(item), item.id === saved?.id));
            menu.append(group);
        }
        pin.setAttribute('aria-pressed', String(Boolean(saved?.pinned)));
        pin.title = saved?.pinned ? '대화 고정 해제' : '대화 고정';
        pin.setAttribute('aria-label', pin.title);
        pin.disabled = remove.disabled = busy || !saved;
        $('[data-audit-history]').disabled = busy;
        picker.disabled = input.disabled = busy;
        if (busy) setMenuOpen(false);
    };
    const renderSend = () => {
        send.disabled = busy || (session.turns.length > 0 && !input.value.trim());
        send.querySelector('span').textContent = session.turns.length ? '질문하기' : '점검하기';
    };
    const renderMessages = (queuedQuestion = '') => {
        messages.replaceChildren();
        const turns = queuedQuestion ? [...session.turns, { role: 'user', text: queuedQuestion }] : session.turns;
        const references = new Map(session.references.map(reference => [reference.key, reference]));
        for (const turn of turns) {
            const article = renderAuditTurn(turn, references);
            if (turn.warning) {
                const note = document.createElement('p');
                note.textContent = turn.warning;
                article.append(note);
            }
            if (turn.proposals?.length) article.append(proposalPanel(turn.proposals, runProposalTask, owner, session));
            messages.append(article);
        }
        messages.scrollTop = messages.scrollHeight;
    };
    const render = (queuedQuestion = '') => {
        renderArchive();
        renderSend();
        renderMessages(queuedQuestion);
    };
    const changeArchive = async callback => {
        if (busy) return;
        busy = true;
        renderArchive();
        renderSend();
        try {
            await callback();
            archive = readAuditConversations(owner);
            status.textContent = '';
        } catch (error) {
            status.textContent = error.message || '대화를 저장하지 못했습니다.';
        } finally {
            busy = false;
            renderArchive();
            renderSend();
        }
    };
    const sendQuestion = async () => {
        if (busy || send.disabled) return;
        const question = input.value.trim() || DEFAULT_QUESTION;
        let operation;
        busy = true;
        render(question);
        status.textContent = '현재 합본으로 점검 중…';
        try {
            checkGenerationOwner(owner);
            operation = beginOperation('summary-audit', '합본 AI 점검 중');
            const details = buildSummaryContextDetails({ includePreviewBlocks: true });
            const liveIds = new Set(getSummaryRecordIndex().map(record => String(record.id)));
            const editing = createAuditEditing(session, details.previewBlocks, owner.store.auditHistory);
            const request = buildAuditRequest(details, session, question, id => liveIds.has(id), editing);
            const answer = (await generateSummary(request.prompt)).trim();
            if (!answer) throw new Error('점검 답변이 비어 있습니다. 다시 시도해주세요.');
            checkGenerationOwner(owner);
            session = {
                ...session, references: request.references, atlasReferences: editing.refs, fingerprint: request.fingerprint,
                turns: [...session.turns, { role: 'user', text: question },
                    { role: 'assistant', ...editing.parse(answer), available: request.available }],
            };
            input.value = '';
            try {
                await saveAuditConversation(owner, session);
                archive = readAuditConversations(owner);
                status.textContent = request.changed ? '합본이 달라져 현재 출력으로 다시 확인했어요.' : '';
            } catch (error) {
                status.textContent = `답변은 받았지만 대화를 저장하지 못했어요. ${error.message || ''}`;
            }
        } catch (error) {
            status.textContent = error.message || '합본 점검에 실패했습니다.';
        } finally {
            if (operation) endOperation(operation);
            busy = false;
            render();
        }
    };
    const startTask = task => {
        if (pending) return;
        pending = task().finally(() => { pending = null; });
    };
    function runProposalTask(items, refresh, draft) {
        if (busy || pending || !items.length) return;
        startTask(async () => {
            let operation;
            busy = true;
            messages.inert = true;
            renderArchive();
            renderSend();
            try {
                checkGenerationOwner(owner);
                if (getExtensionState().operation) throw new Error('진행 중인 작업이 끝난 뒤 다시 시도해주세요.');
                if (draft) {
                    checkAuditProposal(draft);
                    const previous = items[0].fields;
                    items[0].fields = draft.fields;
                    try { await saveAuditConversation(owner, session); }
                    catch (error) { items[0].fields = previous; throw error; }
                    status.textContent = '제안만 저장했어요. 원본은 그대로예요.';
                } else {
                    operation = beginOperation('summary-audit-apply', '점검 수정안 적용 중');
                    await applyAuditProposals(owner, session, items);
                    changed = true;
                    status.textContent = items.length + '건을 한 버전으로 적용했어요.';
                }
                archive = readAuditConversations(owner);
                refresh();
            } catch (error) {
                status.textContent = error.message;
            } finally {
                if (operation) endOperation(operation);
                busy = messages.inert = false;
                renderArchive();
                renderSend();
            }
        });
    }

    $('[data-audit-history]').onclick = async () => {
        try {
            if (await showAuditHistory(session.id, undefined, owner)) {
                changed = true;
                render();
                status.textContent = '변경 이력을 반영했어요.';
            }
        } catch (error) { status.textContent = error.message; }
    };
    picker.addEventListener('click', () => setMenuOpen(menu.hidden, menu.hidden));
    menu.addEventListener('click', event => {
        const option = event.target.closest('[data-audit-session]');
        if (!option || busy) return;
        const saved = archive.find(item => item.id === option.dataset.auditSession);
        setMenuOpen(false, true);
        if (saved?.id === session.id || (!saved && !session.turns.length)) return;
        session = saved ? structuredClone(saved) : createAuditConversation();
        input.value = '';
        status.textContent = '';
        render();
    });
    archiveBar.addEventListener('keydown', event => {
        if (event.key === 'Escape' && !menu.hidden) {
            event.preventDefault();
            event.stopPropagation();
            setMenuOpen(false, true);
        } else if (['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key) && !busy) {
            if (menu.hidden && !['ArrowUp', 'ArrowDown'].includes(event.key)) return;
            event.preventDefault();
            if (menu.hidden) {
                setMenuOpen(true, true);
                return;
            }
            const rows = [...menu.querySelectorAll('button')];
            const index = rows.indexOf(document.activeElement);
            const step = event.key === 'ArrowUp' ? -1 : 1;
            const next = event.key === 'Home' ? 0 : event.key === 'End' ? rows.length - 1
                : index < 0 ? (step > 0 ? 0 : rows.length - 1) : (index + step + rows.length) % rows.length;
            rows[next]?.focus();
        }
    });
    root.addEventListener('pointerdown', event => {
        if (!menu.hidden && !archiveBar.contains(event.target)) setMenuOpen(false);
    });
    archiveBar.addEventListener('focusout', event => {
        if (!menu.hidden && event.relatedTarget && !archiveBar.contains(event.relatedTarget)) setMenuOpen(false);
    });
    pin.addEventListener('click', () => startTask(() => changeArchive(async () => {
        const next = { ...session, pinned: !session.pinned };
        await saveAuditConversation(owner, next);
        session = next;
    })));
    remove.addEventListener('click', () => startTask(() => changeArchive(async () => {
        const confirm = document.createElement('p');
        confirm.textContent = '저장된 점검 대화를 삭제할까요? 요약 기록은 그대로 유지됩니다.';
        if (await new Popup(confirm, POPUP_TYPE.CONFIRM, '', { okButton: '삭제', cancelButton: '취소' }).show() !== POPUP_RESULT.AFFIRMATIVE) return;
        await deleteAuditConversation(owner, session.id);
        session = createAuditConversation();
        renderMessages();
    })));
    input.addEventListener('input', renderSend);
    send.addEventListener('click', () => startTask(sendQuestion));
    messages.addEventListener('click', async event => {
        const button = event.target.closest('[data-audit-reference]');
        if (!button || button.disabled) return;
        button.disabled = true;
        try {
            checkGenerationOwner(owner);
            if (getExtensionState().operation) throw new Error('진행 중인 작업이 끝난 뒤 레코드를 수정해주세요.');
            const reference = session.references.find(item => item.key === button.dataset.auditReference);
            if (reference) await openSummaryRecordEditor(reference.recordId);
        } catch (error) { toastr.error(error.message || '수정창을 열지 못했습니다.'); }
        finally { button.disabled = false; }
    });

    render();
    await new Popup(root, POPUP_TYPE.TEXT, '', { okButton: '닫기', wide: true, large: true, allowVerticalScrolling: true }).show();
    await pending;
    return changed;
}

function createArchiveRow(item, title, current) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'menu_button stsm-summary-audit-option';
    button.dataset.auditSession = item?.id || '';
    if (current) button.setAttribute('aria-current', 'true');
    const icon = document.createElement('i');
    icon.className = `fa-solid ${item ? item.pinned ? 'fa-thumbtack' : 'fa-message' : 'fa-plus'}`;
    icon.setAttribute('aria-hidden', 'true');
    const label = document.createElement('span');
    label.textContent = title;
    label.title = title;
    const check = document.createElement('i');
    check.className = 'fa-solid fa-check';
    check.setAttribute('aria-hidden', 'true');
    check.hidden = !current;
    button.append(icon, label, check);
    return button;
}

function renderAuditTurn(turn, references) {
    const article = document.createElement('article');
    const assistant = turn.role === 'assistant';
    article.className = 'stsm-memory-message';
    article.dataset.role = assistant ? 'assistant' : 'user';
    const label = document.createElement('strong');
    label.textContent = assistant ? '점검 도우미' : '나';
    const body = document.createElement('div');
    article.append(label, body);
    const text = String(turn.text || '');
    if (!assistant || !Array.isArray(turn.available)) {
        body.textContent = text;
        return article;
    }
    const available = new Set(turn.available);
    let cursor = 0;
    for (const match of text.matchAll(/\[(R\d+)\]/g)) {
        const reference = references.get(match[1]);
        if (!reference || !available.has(match[1])) continue;
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'menu_button stsm-audit-reference';
        button.dataset.auditReference = reference.key;
        button.textContent = reference.label || match[0];
        button.title = '레코드 수정';
        button.setAttribute('aria-label', `${button.textContent} 레코드 수정`);
        body.append(text.slice(cursor, match.index), button);
        cursor = match.index + match[0].length;
    }
    body.append(text.slice(cursor));
    return article;
}

function proposalPanel(items, run, owner, session) {
    const panel = document.createElement('section');
    panel.className = 'stsm-audit-proposals';
    const selected = new Set();
    const labelFor = { edit: '내용 수정', hide: '숨김', show: '숨김 해제' };
    const format = value => Array.isArray(value) ? value.join('\n') : value;
    function refresh() {
        selected.clear();
        panel.innerHTML = '<header><strong>수정 제안</strong><button type="button" class="menu_button">전체 선택</button></header>';
        const all = panel.querySelector('button');
        const pending = items.filter(item => !item.applied);
        const totals = document.createElement('div');
        totals.className = 'stsm-audit-counts';
        totals.title = '현재 템플릿 기준 · 합본 전체는 예산 제한 전, 실제 출력은 회상과 토큰 제한 반영 후';
        let timer;
        let readerTotal;
        const syncReader = () => {
            if (!readerTotal) return;
            readerTotal.hidden = !selected.size;
            readerTotal.textContent = '';
            if (totals.lastElementChild) {
                const final = totals.lastElementChild.cloneNode(true);
                final.firstChild.textContent = '선택 ' + selected.size + '건 · 합본';
                readerTotal.append(final);
            } else readerTotal.textContent = totals.textContent;
        };
        const bindReader = node => { readerTotal = node; syncReader(); };
        const footer = document.createElement('footer');
        footer.innerHTML = '<small></small><button type="button" class="menu_button stsm-run-button">선택 적용</button>';
        const apply = footer.querySelector('button');
        const update = () => {
            all.hidden = !pending.length;
            all.textContent = selected.size === pending.length ? '선택 해제' : '전체 선택';
            footer.hidden = !pending.length;
            apply.disabled = !selected.size;
            apply.textContent = selected.size ? selected.size + '건 적용' : '선택 적용';
            footer.querySelector('small').textContent = selected.size ? '합본 예상 토큰' : '변경 부분 기준';
            clearTimeout(timer);
            totals.hidden = !selected.size;
            totals.textContent = '합본 계산 중…';
            syncReader();
            if (selected.size) timer = setTimeout(() => {
                if (!totals.isConnected) return;
                renderAuditCounts(totals, () => auditSelectionCounts(pending.filter(item => selected.has(item)), owner, session));
                syncReader();
            }, 200);
        };
        const checks = [];
        const review = [];
        all.onclick = () => {
            const checked = selected.size !== pending.length;
            for (const check of checks) {
                check.checked = checked;
                check.onchange();
            }
        };
        apply.onclick = () => run(pending.filter(item => selected.has(item)), refresh);
        for (const item of items) {
            const row = document.createElement('section');
            row.innerHTML = '<label><input type="checkbox"><span></span><small></small></label>';
            const check = row.querySelector('input');
            const delta = auditSavings(item);
            row.querySelector('span').textContent = item.label;
            const inactive = item.versionSeq && (!owner.store.auditHistory || !auditProjection(owner.store.auditHistory).active.has(item.versionSeq));
            row.querySelector('small').textContent = labelFor[item.action] + ' · ' + (inactive ? '비활성' : item.applied ? '적용됨' : (delta > 0 ? '−' : '+') + Math.abs(delta) + ' tok');
            check.hidden = check.disabled = Boolean(item.applied);
            if (!item.applied) checks.push(check);
            check.onchange = () => {
                if (check.checked) selected.add(item);
                else selected.delete(item);
                update();
            };
            if (item.action === 'edit') {
                const expand = document.createElement('button');
                expand.type = 'button';
                expand.className = 'menu_button stsm-audit-expand';
                expand.innerHTML = '<i class="fa-solid fa-expand" aria-hidden="true"></i>크게 보기';
                const index = review.push({ item, check, inactive }) - 1;
                expand.onclick = () => showAuditComparison(review, index, owner, bindReader);
                const details = document.createElement('details');
                details.innerHTML = '<summary>변경 비교</summary><div class="stsm-audit-counts" title="항목 전체는 기본 템플릿의 모든 섹션, 현재 설정은 사용 중인 출력 옵션 기준"></div>';
                details.ontoggle = () => {
                    if (details.open && !details.dataset.highlighted) {
                        renderAuditCounts(details.querySelector('.stsm-audit-counts'), () => auditEntryCounts(item, owner));
                        for (const diff of details.querySelectorAll('.stsm-audit-diff')) {
                            const [before, after] = diff.querySelectorAll('p');
                            if (after) highlightAuditChanges(before, after);
                        }
                        details.dataset.highlighted = 'true';
                    }
                    if (details.open) row.scrollIntoView({ block: 'nearest' });
                };
                const draft = structuredClone(item);
                for (const [key, value] of Object.entries(item.fields)) {
                    const diff = document.createElement('section');
                    diff.innerHTML = '<b></b><div class="stsm-audit-diff"><div><small>기존</small><p></p></div><div><small>제안</small><p></p></div></div>';
                    const name = auditLabels[key.split('.').at(-1)] || key;
                    diff.querySelector('b').textContent = name;
                    const [before, after] = diff.querySelectorAll('p');
                    before.textContent = format(item.before[key]);
                    after.textContent = format(value) || '비움';
                    details.append(diff);
                }
                if (!item.applied) {
                    const edit = document.createElement('button');
                    edit.type = 'button';
                    edit.className = 'menu_button';
                    edit.textContent = '제안 편집';
                    edit.onclick = () => {
                        const comparisons = details.querySelectorAll('.stsm-audit-diff');
                        for (const [index, [key, value]] of Object.entries(item.fields).entries()) {
                            const input = document.createElement('textarea');
                            input.className = 'text_pole';
                            input.value = format(value);
                            input.rows = Math.min(12, Math.max(3, input.value.split('\n').length + 1));
                            input.setAttribute('aria-label', '제안 편집 ' + key);
                            input.oninput = () => {
                                draft.fields[key] = Array.isArray(value) ? input.value.split('\n').map(line => line.trim()).filter(Boolean) : input.value.trim();
                            };
                            comparisons[index].lastElementChild.querySelector('p').replaceWith(input);
                        }
                        panel.querySelectorAll('button,input').forEach(control => { control.disabled = true; });
                        edit.disabled = false;
                        edit.textContent = '제안 저장';
                        edit.onclick = () => run([item], refresh, draft);
                        const cancel = document.createElement('button');
                        cancel.type = 'button';
                        cancel.className = 'menu_button';
                        cancel.textContent = '취소';
                        cancel.onclick = refresh;
                        edit.after(cancel);
                        details.querySelector('textarea').focus();
                    };
                    details.append(edit);
                }
                row.append(expand, details);
            } else if (item.kind === 'records' && item.action === 'hide') {
                const note = document.createElement('small');
                note.textContent = '연결된 기억과 도감 출력에도 영향을 줄 수 있어요.';
                row.append(note);
            }
            panel.append(row);
        }
        panel.append(totals, footer);
        update();
    }
    refresh();
    return panel;
}
