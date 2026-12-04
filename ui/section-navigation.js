const sectionSelectors = {
    summary: '.stsm-summary-toolbar, .stsm-summary-status, .stsm-summary-config, .stsm-long-term-retrieval',
    records: '.stsm-record-memory-browser, .stsm-translation-settings',
    memory: '.stsm-atlas-section',
    settings: '.stsm-appearance, .stsm-settings-top-groups > details, .stsm-settings-section',
};
const sectionScrollDuration = 160;

function getSectionName(section) {
    const heading = section.querySelector(':scope > summary, :scope > h3, :scope > .stsm-section-title, .stsm-summary-status-title h3, .stsm-long-term-heading strong, .stsm-atlas-section-heading strong');
    return section.dataset.navigationLabel || heading?.textContent.trim() || section.querySelector(':scope > span')?.textContent.trim();
}

export function bindSectionNavigation(root, footer) {
    if (!footer) return;
    const menu = document.createElement('details');
    menu.className = 'stsm-section-navigation';
    menu.innerHTML = `<summary title="이 탭의 목차"><i class="fa-solid fa-list-ul" aria-hidden="true"></i><span>목차</span></summary>
        <nav aria-label="탭 목차"></nav>`;
    const list = menu.querySelector('nav');
    let scrollFrame;
    const stopScroll = () => cancelAnimationFrame(scrollFrame);

    const scrollToSection = (panel, section) => {
        stopScroll();
        const start = panel.scrollTop;
        const target = start + section.getBoundingClientRect().top - panel.getBoundingClientRect().top - panel.clientTop;
        const end = Math.max(0, Math.min(target, panel.scrollHeight - panel.clientHeight));
        const scroll = top => panel.scrollTo({ top, behavior: 'instant' });
        if (Math.abs(end - start) <= 1 || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
            scroll(end);
            return;
        }
        const startedAt = performance.now();
        const step = now => {
            const progress = Math.min(1, (now - startedAt) / sectionScrollDuration);
            const eased = 1 - (1 - progress) ** 3;
            scroll(start + (end - start) * eased);
            if (progress < 1) scrollFrame = requestAnimationFrame(step);
        };
        scrollFrame = requestAnimationFrame(step);
    };

    const refresh = () => {
        stopScroll();
        menu.open = false;
        list.replaceChildren();
        const tab = root.dataset.activeTab;
        const panel = root.querySelector(`#stsm-panel-${tab}`);
        const selector = sectionSelectors[tab];
        if (panel && selector) {
            for (const section of panel.querySelectorAll(selector)) {
                const label = getSectionName(section);
                if (!label) continue;
                const item = document.createElement('button');
                item.type = 'button';
                item.textContent = label;
                item.addEventListener('click', () => {
                    for (let parent = section; parent && parent !== panel; parent = parent.parentElement) {
                        if (parent.tagName === 'DETAILS') parent.open = true;
                    }
                    menu.open = false;
                    const heading = section.querySelector(':scope > summary, :scope > .stsm-section-title, :scope > label') || section;
                    if (!heading.hasAttribute('tabindex') && heading.tagName !== 'SUMMARY') heading.tabIndex = -1;
                    heading.focus({ preventScroll: true });
                    scrollToSection(panel, section);
                });
                list.append(item);
            }
        }
        menu.hidden = list.children.length === 0;
    };
    menu.addEventListener('keydown', event => {
        if (event.key !== 'Escape' || !menu.open) return;
        event.preventDefault();
        event.stopPropagation();
        menu.open = false;
        menu.querySelector('summary').focus();
    });
    const dialog = footer.closest('dialog');
    const closeOutside = event => {
        if (menu.open && !menu.contains(event.target)) menu.open = false;
    };
    dialog?.addEventListener('pointerdown', closeOutside);
    root.addEventListener('wheel', stopScroll, { passive: true });
    root.addEventListener('touchstart', stopScroll, { passive: true });
    root.addEventListener('stsm:tab-changed', refresh);
    footer.prepend(menu);
    refresh();
    return () => {
        stopScroll();
        dialog?.removeEventListener('pointerdown', closeOutside);
        root.removeEventListener('wheel', stopScroll);
        root.removeEventListener('touchstart', stopScroll);
        root.removeEventListener('stsm:tab-changed', refresh);
        menu.remove();
    };
}
