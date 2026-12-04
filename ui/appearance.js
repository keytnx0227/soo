const STORAGE_KEY = 'stsm.visual-theme';
const THEMES = new Set([
    'light', 'classic-blue', 'sage', 'rose', 'blue', 'rose-mist', 'linen', 'blue-candy',
    'dark', 'iris', 'night-pop', 'graphite', 'legacy',
]);
const sheets = new Map();
let activeSheet;

export function getVisualTheme() {
    let saved;
    try { saved = localStorage.getItem(STORAGE_KEY); } catch { /* Storage can be unavailable. */ }
    const theme = document.documentElement.dataset.stsmTheme || saved;
    return THEMES.has(theme) ? theme : 'light';
}

export function isLegacyAppearance() {
    return getVisualTheme() === 'legacy';
}

function prepareVisualTheme(theme) {
    const variant = theme === 'legacy' ? 'legacy' : 'modern';
    if (sheets.has(variant)) return sheets.get(variant);

    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.media = 'not all';
    link.href = new URL(variant === 'legacy' ? '../style-legacy.css' : '../style.css', import.meta.url).href;
    const ready = new Promise((resolve, reject) => {
        link.onload = () => resolve(link);
        link.onerror = () => {
            link.remove();
            sheets.delete(variant);
            reject(new Error('화면 테마 스타일을 불러오지 못했습니다.'));
        };
    });
    sheets.set(variant, ready);
    document.head.append(link);
    return ready;
}

export async function applyVisualTheme(theme, beforeApply = () => true) {
    if (!THEMES.has(theme)) return false;
    const link = await prepareVisualTheme(theme);
    if (!beforeApply()) return false;
    if (activeSheet && activeSheet !== link) activeSheet.media = 'not all';
    link.media = 'all';
    activeSheet = link;
    document.documentElement.dataset.stsmTheme = theme;
    try { localStorage.setItem(STORAGE_KEY, theme); } catch { /* The current window still uses this theme. */ }
    return true;
}
