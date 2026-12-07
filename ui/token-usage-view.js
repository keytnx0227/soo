import { escapeHtml } from '../core/utils.js';

const SECTION_COLORS = {
    records: '#3685c5', events: '#d78728', people: '#329b80',
    items: '#aa70b5', commitments: '#d36778', world: '#879842', perceptions: '#3b9c9b',
};
const RECORD_SECTIONS = [
    ['title', '제목', '#879842'], ['context', '문맥 흐름', '#329b80'],
    ['plot', '플롯', '#3685c5'], ['continuity', '연속성 변화', '#d78728'],
    ['emotions', '감정', '#d36778'], ['quotes', '주요 대사', '#aa70b5'],
    ['tags', '검색 태그', '#3b9c9b'], ['other', '분류되지 않은 본문', '#888888'],
];

export function renderTokenUsageBar({ label, used, max, enabled = true, blocks = null }) {
    const usedTokens = Math.max(0, Number(used) || 0);
    const maximum = Number(max);
    const hasLimit = Number.isFinite(maximum) && maximum > 0;
    const percentage = hasLimit ? (usedTokens / maximum) * 100 : 0;
    const displayPercentage = Math.min(100, Math.max(0, percentage));
    const level = percentage >= 90 ? 'critical' : percentage >= 75 ? 'warning' : 'normal';
    const maximumLabel = hasLimit ? maximum.toLocaleString() : '제한 없음';
    const status = enabled ? `${Math.round(percentage)}%` : '전송 꺼짐';
    const sections = (blocks || []).filter(block => block.enabled).map(block => ({
        name: block.name,
        tokens: enabled ? Math.max(0, Number(block.outputTokenCount) || 0) : 0,
        color: SECTION_COLORS[block.kind] || '#888888',
        recordBreakdown: enabled ? block.recordTokenBreakdown : null,
    }));
    const sectionTotal = sections.reduce((sum, section) => sum + section.tokens, 0);
    const fill = enabled ? (hasLimit ? displayPercentage : usedTokens > 0 ? 100 : 0) : 0;
    const difference = usedTokens - sectionTotal;
    const segmentLabel = section => `${section.name}: ${section.tokens.toLocaleString()} tokens`;

    return `
        <div class="stsm-token-usage" data-level="${level}"${enabled ? '' : ' data-disabled="true"'}>
            <div class="stsm-token-usage-heading">
                <strong>${escapeHtml(label)}</strong>
                <span>${usedTokens.toLocaleString()} / ${maximumLabel} tokens · ${status}</span>
            </div>
            <div class="stsm-token-usage-track" role="progressbar" aria-label="${escapeHtml(label)}" aria-valuemin="0" aria-valuemax="${hasLimit ? maximum : 0}" aria-valuenow="${usedTokens}">
                ${blocks ? `<div class="stsm-token-segments" style="width: ${fill}%">${sections.filter(section => section.tokens > 0).map(section => `
                    <span style="flex-grow: ${section.tokens}; background-color: ${section.color}" title="${escapeHtml(segmentLabel(section))}"></span>
                `).join('')}</div>` : `<span style="width: ${enabled ? displayPercentage : 0}%"></span>`}
            </div>
            ${blocks ? `
                <details class="stsm-token-breakdown">
                    <summary>섹션별 토큰 <span>${sections.filter(section => section.tokens > 0).length}개 섹션</span></summary>
                    <div class="stsm-token-breakdown-list">
                        ${sections.map(section => `<div class="stsm-token-breakdown-row">
                            <span class="stsm-token-swatch" style="background-color: ${section.color}" aria-hidden="true"></span>
                            <span>${escapeHtml(section.name)}</span>
                            <span class="stsm-token-breakdown-value">${section.tokens.toLocaleString()} <small>tokens · ${sectionTotal ? (section.tokens / sectionTotal * 100).toFixed(1) : '0.0'}%</small></span>
                        </div>${renderRecordTokenBreakdown(section)}`).join('')}
                        ${difference ? `<div class="stsm-token-breakdown-adjustment"><span>합본 결합 차이</span><span>${difference > 0 ? '+' : ''}${difference.toLocaleString()} tokens</span></div>` : ''}
                    </div>
                </details>
            ` : ''}
        </div>
    `;
}

function renderRecordTokenBreakdown(section) {
    const data = section.recordBreakdown;
    if (!data) return '';
    const total = data.always + data.longTerm;
    const difference = section.tokens - total;
    const percentage = tokens => total ? (tokens / total * 100).toFixed(1) : '0.0';
    const groups = [
        { name: '상시기억', tokens: data.always, color: '#3685c5' },
        { name: '장기기억', tokens: data.longTerm, color: '#d78728' },
    ];
    return `<div class="stsm-record-token-breakdown">
        <div class="stsm-record-token-track" role="img" aria-label="상시기억 ${percentage(data.always)}%, 장기기억 ${percentage(data.longTerm)}%">
            ${groups.filter(group => group.tokens > 0).map(group => `<span style="flex-grow: ${group.tokens}; background-color: ${group.color}" title="${group.name}: ${group.tokens.toLocaleString()} tokens"></span>`).join('')}
        </div>
        ${groups.map(group => `<div class="stsm-token-breakdown-row">
            <span class="stsm-token-swatch" style="background-color: ${group.color}" aria-hidden="true"></span>
            <span>${group.name}</span>
            <span class="stsm-token-breakdown-value">${group.tokens.toLocaleString()} <small>tokens · ${percentage(group.tokens)}%</small></span>
        </div>`).join('')}
        <div class="stsm-record-token-note">장기기억 중 고정 ${data.pinned.toLocaleString()} tokens</div>
        ${difference ? `<div class="stsm-record-token-note">공통 포맷·결합 차이 ${difference > 0 ? '+' : ''}${difference.toLocaleString()} tokens</div>` : ''}
        ${data.getSections ? `<details class="stsm-record-section-breakdown">
            <summary>기억별 항목 상세</summary>
            <div class="stsm-record-section-groups" aria-live="polite"></div>
        </details>` : ''}
    </div>`;
}

export function bindRecordSectionBreakdown(container, blocks, { open = false } = {}) {
    const panel = container.querySelector('.stsm-record-section-breakdown');
    const breakdown = blocks?.find(block => block.kind === 'records')?.recordTokenBreakdown;
    if (!panel || !breakdown?.getSections) return;
    const output = panel.querySelector('.stsm-record-section-groups');
    let pending = false;
    const render = async () => {
        if (!panel.open || pending) return;
        pending = true;
        output.textContent = '항목별 토큰 계산 중…';
        try {
            const sections = await breakdown.getSections();
            output.innerHTML = [
                renderRecordSectionGroup('상시기억', breakdown.always, sections.always),
                renderRecordSectionGroup('장기기억', breakdown.longTerm, sections.longTerm),
            ].filter(Boolean).join('') + '<div class="stsm-record-token-note">항목별 추정치 · 토큰화 경계에 따라 합계가 달라질 수 있어요.</div>';
            panel.removeEventListener('toggle', render);
        } catch {
            output.textContent = '토큰을 계산하지 못했어요. 접었다가 다시 열어주세요.';
        } finally {
            pending = false;
        }
    };
    panel.open = open;
    panel.addEventListener('toggle', render);
    if (open) void render();
}

function renderRecordSectionGroup(name, total, counts) {
    if (!total) return '';
    const rows = RECORD_SECTIONS.map(([key, label, color]) => ({ label, color, tokens: counts[key] || 0 }))
        .filter(row => row.tokens > 0);
    const measured = rows.reduce((sum, row) => sum + row.tokens, 0);
    const difference = total - measured;
    if (difference > 0) rows.push({ label: '포맷·결합 차이', tokens: difference, color: '#a2a6ae' });
    const percent = tokens => (tokens * 100 / Math.max(total, measured)).toFixed(1);
    return `<div class="stsm-record-section-group">
        <strong>${name}</strong>
        <div class="stsm-record-token-track" aria-hidden="true">
            ${rows.map(({ label, tokens, color }) => `<span style="flex-grow: ${tokens}; background-color: ${color}" title="${label}: ${tokens.toLocaleString()} tokens"></span>`).join('')}
        </div>
        ${rows.map(({ label, color, tokens }) => `<div class="stsm-token-breakdown-row">
            <span class="stsm-token-swatch" style="background-color: ${color}" aria-hidden="true"></span>
            <span>${label}</span>
            <span class="stsm-token-breakdown-value">${tokens.toLocaleString()} <small>tokens · ${percent(tokens)}%</small></span>
        </div>`).join('')}
        ${difference < 0 ? `<div class="stsm-record-token-note">포맷·결합 차이 ${difference.toLocaleString()} tokens</div>` : ''}
    </div>`;
}
