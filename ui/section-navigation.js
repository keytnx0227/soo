const sectionSelectors = {
    summary: '.stsm-summary-toolbar, .stsm-summary-status, .stsm-summary-config, .stsm-long-term-retrieval',
    records: '.stsm-record-memory-browser, .stsm-translation-settings',
    memory: '.stsm-atlas-section',
    settings: '.stsm-appearance, .stsm-settings-top-groups > details, .stsm-settings-section',
};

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

    const refresh = () => {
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
                    section.scrollIntoView({ block: 'start', inline: 'nearest' });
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
    root.addEventListener('stsm:tab-changed', refresh);
    footer.prepend(menu);
    refresh();
    return () => {
        dialog?.removeEventListener('pointerdown', closeOutside);
        root.removeEventListener('stsm:tab-changed', refresh);
        menu.remove();
    };
}
