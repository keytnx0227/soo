import { Popup, POPUP_TYPE, POPUP_RESULT } from '../ui/extension-popup.js';
import { generateSummary } from '../connection/generation.js';
import { beginOperation, endOperation, getExtensionState } from '../core/extension-state.js';
import { getSummaryRecordIndex } from '../summary/summary-store.js';
import { buildSummaryContextDetails } from '../summary/summary-context.js';
import { openSummaryRecordEditor } from './record-detail-view.js';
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
    try { await showSummaryAudit(getGenerationOwner()); }
    finally { opened = false; }
}

async function showSummaryAudit(owner) {
    let archive = readAuditConversations(owner);
    let session = archive.length ? structuredClone(archive.at(-1)) : createAuditConversation();
    let pending = null;
    let busy = false;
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
        for (const turn of turns) messages.append(renderAuditTurn(turn, references));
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
            const request = buildAuditRequest(details, session, question, id => liveIds.has(id));
            const answer = (await generateSummary(request.prompt)).trim();
            if (!answer) throw new Error('점검 답변이 비어 있습니다. 다시 시도해주세요.');
            checkGenerationOwner(owner);
            session = {
                ...session, references: request.references, fingerprint: request.fingerprint,
                turns: [...session.turns, { role: 'user', text: question },
                    { role: 'assistant', text: answer, available: request.available }],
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
