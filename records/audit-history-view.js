import { Popup, POPUP_TYPE } from '../ui/extension-popup.js';
import { beginOperation, endOperation } from '../core/extension-state.js';
import { getGenerationOwner, checkGenerationOwner } from './generation-conversation.js';
import { auditPath } from './audit-history.js';
import { switchAuditVersion, auditSavings } from './audit-proposals.js';
import { showAuditComparison } from './audit-comparison.js';

export async function showAuditHistory(groupId, focusSeq, owner = getGenerationOwner()) {
    checkGenerationOwner(owner);
    const history = () => owner.store?.auditHistory;
    const groups = history()?.groups;
    if (!groups?.length) {
        toastr.info('새로 적용한 AI 수정안부터 변경 이력이 남아요.');
        return false;
    }
    const root = document.createElement('section');
    root.className = 'stsm-audit-history';
    root.innerHTML = '<strong>AI 변경 이력</strong><select class="text_pole" aria-label="변경 대화"></select>'
        + '<div role="status"></div><div class="stsm-audit-versions"></div>';
    const select = root.querySelector('select');
    const list = root.lastElementChild;
    const status = root.querySelector('[role="status"]');
    for (const group of groups) {
        const first = new Date(group.versions[0].at).toLocaleString('ko-KR');
        select.add(new Option(group.title + ' · ' + first, group.id));
    }
    if (groups.some(group => group.id === groupId)) select.value = groupId;
    let busy = false;
    let changed = false;
    function render(focus) {
        const current = history();
        const group = current.groups.find(entry => entry.id === select.value);
        const active = auditPath(group);
        const number = seq => group.versions.find(v => v.seq === seq)?.number || 0;
        list.replaceChildren();
        for (const version of [...group.versions].reverse().concat({ seq: 0, number: 0, changes: [] })) {
            const currentHead = version.seq === group.head;
            const row = document.createElement('article');
            row.dataset.seq = version.seq;
            row.classList.toggle('is-current', currentHead);
            row.innerHTML = '<header><b></b><small></small><button type="button" class="menu_button"></button></header>';
            row.querySelector('b').textContent = version.seq ? 'v' + version.number : '적용 전';
            row.querySelector('small').textContent = version.seq
                ? 'v' + number(version.parent) + '에서 · ' + version.changes.length + '건' : '이 대화만 해제';
            const button = row.querySelector('button');
            button.disabled = currentHead;
            button.textContent = currentHead ? '현재' : version.seq ? '이 버전으로' : '모두 되돌리기';
            button.onclick = async () => {
                if (busy) return;
                busy = true;
                list.inert = select.disabled = true;
                let operation;
                try {
                    const label = version.seq ? 'v' + version.number + '으로 전환할까요?' : '이 대화의 변경을 모두 되돌릴까요?';
                    if (!await Popup.show.confirm(label, '다른 대화와 직접 수정은 유지됩니다. 이전 버전도 다시 선택할 수 있어요.')) return;
                    checkGenerationOwner(owner);
                    if (history() !== current) throw new Error('변경 이력을 다시 열어주세요.');
                    operation = beginOperation('audit-checkout', 'AI 변경 이력 전환 중');
                    await switchAuditVersion(owner, group.id, version.seq);
                    changed = true;
                    status.textContent = version.seq ? '현재 버전: v' + version.number : '이 대화의 변경이 비활성화됐어요.';
                    render(version.seq);
                } catch (error) { status.textContent = error.message; }
                finally {
                    if (operation) endOperation(operation);
                    busy = list.inert = select.disabled = false;
                }
            };
            if (version.seq) {
                const detail = document.createElement('details');
                const summary = document.createElement('summary');
                const delta = version.changes.reduce((sum, item) => sum + auditSavings(item), 0);
                summary.textContent = (active.has(version.seq) ? '활성' : '비활성') + ' · '
                    + new Date(version.at).toLocaleString('ko-KR') + ' · ' + (delta > 0 ? '−' : '+') + Math.abs(delta) + ' tok';
                detail.append(summary);
                const review = [];
                for (const item of version.changes) {
                    const line = document.createElement('div');
                    const name = document.createElement('span');
                    name.textContent = item.label;
                    line.append(name);
                    if (item.action === 'edit') {
                        const index = review.push({ item, check: { disabled: true, checked: false } }) - 1;
                        const compare = document.createElement('button');
                        compare.type = 'button';
                        compare.className = 'menu_button';
                        compare.textContent = '변경 비교';
                        compare.onclick = () => showAuditComparison(review, index, owner);
                        line.append(compare);
                    } else line.append(item.action === 'hide' ? '숨김' : '표시');
                    detail.append(line);
                }
                detail.open = version.seq === (focus ?? group.head);
                row.append(detail);
            }
            list.append(row);
        }
        requestAnimationFrame(() => list.querySelector('details[open]')?.closest('article').scrollIntoView({ block: 'nearest' }));
    }
    select.onchange = () => { status.textContent = ''; render(); };
    render(focusSeq);
    await new Popup(root, POPUP_TYPE.TEXT, '', { okButton: '닫기', wide: true, large: true,
        allowVerticalScrolling: true, onClosing: () => !busy }).show();
    return changed;
}
