import { Popup, POPUP_TYPE } from '../ui/extension-popup.js';
import { translateReviewText } from '../translation/atlas-review-translation-service.js';
import { checkGenerationOwner } from './generation-conversation.js';
import { auditLabels } from './audit-proposals.js';
import { auditEntryCounts, renderAuditCounts } from './audit-token-preview.js';

// Match words, not spaces. Bound the alignment table for unusually long memory entries.
export function changedRanges(left, right) {
    const words = text => [...text.matchAll(/[\p{L}\p{M}\p{N}]+|[^\s]/gu)];
    const a = words(left);
    const b = words(right);
    let start = 0;
    let endA = a.length;
    let endB = b.length;
    while (start < endA && start < endB && a[start][0] === b[start][0]) start++;
    while (endA > start && endB > start && a[endA - 1][0] === b[endB - 1][0]) { endA--; endB--; }
    const width = endB - start + 1;
    const size = (endA - start + 1) * width;
    const ranges = [[], []];
    let i = start;
    let j = start;
    function consume(toA, toB) {
        if (i < toA) ranges[0].push([a[i].index, a[toA - 1].index + a[toA - 1][0].length]);
        if (j < toB) ranges[1].push([b[j].index, b[toB - 1].index + b[toB - 1][0].length]);
        i = toA + 1;
        j = toB + 1;
    }
    if (size <= 1000000 && i < endA && j < endB) {
        const lengths = new Uint16Array(size);
        const at = (x, y) => (x - start) * width + y - start;
        for (let x = endA - 1; x >= start; x--) {
            for (let y = endB - 1; y >= start; y--) {
                lengths[at(x, y)] = a[x][0] === b[y][0] ? 1 + lengths[at(x + 1, y + 1)]
                    : Math.max(lengths[at(x + 1, y)], lengths[at(x, y + 1)]);
            }
        }
        let x = start;
        let y = start;
        while (x < endA && y < endB) {
            if (a[x][0] === b[y][0]) consume(x++, y++);
            else if (lengths[at(x + 1, y)] >= lengths[at(x, y + 1)]) x++;
            else y++;
        }
    }
    consume(endA, endB);
    return ranges;
}

export function highlightAuditChanges(before, after) {
    const changes = changedRanges(before.textContent, after.textContent);
    [before, after].forEach((node, side) => {
        const text = node.textContent;
        node.replaceChildren();
        let cursor = 0;
        for (const [start, end] of changes[side]) {
            const mark = document.createElement(side ? 'ins' : 'del');
            mark.textContent = text.slice(start, end);
            node.append(text.slice(cursor, start), mark);
            cursor = end;
        }
        node.append(text.slice(cursor));
    });
}

export async function showAuditComparison(review, index, owner, bindReader) {
    const root = document.createElement('section');
    root.className = 'stsm-audit-reader';
    root.innerHTML = '<header><b>변경 비교</b>'
        + '<button type="button" class="menu_button" data-layout title="상하·좌우 전환" aria-label="상하·좌우 전환"><i class="fa-solid fa-table-columns" aria-hidden="true"></i></button>'
        + '<button type="button" class="menu_button" data-lang><i class="fa-solid fa-language"></i><span>번역</span></button>'
        + '<button type="button" class="menu_button" aria-label="이전 제안"><i class="fa-solid fa-chevron-left"></i></button><small></small>'
        + '<button type="button" class="menu_button" aria-label="다음 제안"><i class="fa-solid fa-chevron-right"></i></button></header>'
        + '<div class="stsm-audit-reader-title"><strong></strong><label><input type="checkbox">선택</label></div>'
        + '<div class="stsm-audit-counts" data-entry-tokens title="항목 전체는 기본 템플릿의 모든 섹션, 현재 설정은 사용 중인 출력 옵션 기준"></div>'
        + '<div class="stsm-audit-counts" data-selected-tokens hidden></div>'
        + '<small role="status"></small><section class="stsm-audit-reader-body" tabindex="0"></section>';
    const [layout, lang, prev, next] = root.querySelectorAll('button');
    const body = root.lastElementChild;
    const status = root.querySelector('[role="status"]');
    const select = root.querySelector('input');
    const cache = new Map();
    const counts = new Map();
    bindReader?.(root.querySelector('[data-selected-tokens]'));
    const format = value => Array.isArray(value) ? value.join('\n') : value;
    let translated = false;
    let preferTranslation = false;
    let loading = false;
    function setLayout(columns) {
        root.dataset.layout = columns ? 'columns' : 'rows';
        layout.title = columns ? '상하로 보기' : '좌우로 보기';
        layout.setAttribute('aria-label', layout.title);
    }
    const resize = new ResizeObserver(([entry]) => setLayout(entry.contentRect.width >= 490));
    resize.observe(body);
    layout.onclick = () => {
        resize.disconnect();
        setLayout(root.dataset.layout !== 'columns');
    };
    function render() {
        const { item, check, inactive } = review[index];
        renderAuditCounts(root.querySelector('[data-entry-tokens]'), () => {
            if (!counts.has(index)) counts.set(index, auditEntryCounts(item, owner));
            return counts.get(index);
        });
        root.querySelector('strong').textContent = item.label + (inactive ? ' · 비활성' : item.applied ? ' · 적용됨' : '');
        root.querySelector('header small').textContent = (index + 1) + ' / ' + review.length;
        select.parentElement.hidden = check.disabled;
        select.checked = check.checked;
        prev.disabled = loading || !index;
        next.disabled = loading || index === review.length - 1;
        lang.disabled = loading;
        lang.querySelector('span').textContent = loading ? '번역 중' : translated ? '원문' : '번역';
        status.textContent = translated ? '번역 미리보기 · 적용 시 원문 사용' : '';
        body.replaceChildren();
        for (const [key, value] of Object.entries(item.fields)) {
            const section = document.createElement('section');
            section.innerHTML = '<b></b><div class="stsm-audit-diff"><div><small>− 기존</small><p></p></div><div><small>＋ 제안</small><p></p></div></div>';
            section.querySelector('b').textContent = auditLabels[key.split('.').at(-1)] || key;
            const [before, after] = section.querySelectorAll('p');
            const display = text => !text ? '비움' : translated ? cache.get(text) : text;
            before.textContent = display(format(item.before[key]));
            after.textContent = display(format(value));
            highlightAuditChanges(before, after);
            body.append(section);
        }
        body.scrollTop = 0;
    }
    select.onchange = () => {
        const { check } = review[index];
        check.checked = select.checked;
        check.onchange();
    };
    prev.onclick = () => { index--; showCurrent(); };
    next.onclick = () => { index++; showCurrent(); };
    lang.onclick = () => {
        preferTranslation = !translated;
        showCurrent();
    };
    async function showCurrent() {
        translated = false;
        if (!preferTranslation) { render(); return; }
        loading = true;
        render();
        let errorMessage;
        try {
            const { item } = review[index];
            for (const key of Object.keys(item.fields)) {
                for (const text of [format(item.before[key]), format(item.fields[key])]) {
                    if (!text || cache.has(text)) continue;
                    if (!root.isConnected) return;
                    checkGenerationOwner(owner);
                    const result = await translateReviewText(text);
                    checkGenerationOwner(owner);
                    cache.set(text, result.content);
                }
            }
            translated = true;
        } catch (error) {
            errorMessage = error.message || '번역에 실패했어요.';
        } finally {
            loading = false;
            render();
            if (errorMessage) status.textContent = errorMessage;
        }
    }
    render();
    try {
        await new Popup(root, POPUP_TYPE.TEXT, '', { okButton: '닫기', wide: true, large: true }).show();
    } finally {
        resize.disconnect();
        bindReader?.(null);
    }
}
