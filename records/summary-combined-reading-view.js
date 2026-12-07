export function createSummaryReadingView(blocks) {
    const root = document.createElement('div');
    root.className = 'stsm-summary-reading';
    const parts = [];
    const lines = [];
    const sections = [];
    let offset = 0;
    let marked = [];
    let syntaxMatch = null;

    for (const block of blocks) {
        const section = document.createElement('section');
        section.className = 'stsm-summary-reading-block';
        section.dataset.kind = block.kind;
        const heading = document.createElement('h3');
        heading.textContent = block.name;
        section.append(heading);
        const addPart = (text, kind) => {
            if (!text) return;
            if (lines.length) offset += 2; // Blocks and entries use the same double newline separator.
            const element = document.createElement('div');
            element.className = `stsm-summary-reading-${kind}`;
            renderReadingPart(element, text, block.kind, kind, (parent, line, index) => {
                lines.push({ element: parent, start: offset + index, end: offset + index + line.length });
                return (value, column = 0, className = '', tag = 'span') => {
                    if (!value) return;
                    const child = document.createElement(tag);
                    child.className = className;
                    child.textContent = value;
                    parent.append(child);
                    const start = offset + index + column;
                    parts.push({ element: child, text: value, start, end: start + value.length });
                };
            });
            offset += text.length;
            section.append(element);
        };
        addPart(block.prefix, 'boundary');
        for (const entry of block.entries) addPart(entry, 'entry');
        addPart(block.suffix, 'boundary');
        sections.push(section);
        root.append(section);
    }

    function highlight(start, length) {
        for (const { element, text } of marked) element.textContent = text;
        marked = [];
        syntaxMatch?.classList.remove('stsm-summary-reading-match');
        syntaxMatch = null;
        if (start === undefined) return null;
        let target = null;
        for (const part of parts) {
            if (part.start >= start + length) break;
            if (part.end <= start) continue;
            const left = Math.max(0, start - part.start);
            const right = Math.min(part.text.length, start + length - part.start);
            const mark = document.createElement('mark');
            mark.textContent = part.text.slice(left, right);
            part.element.replaceChildren(part.text.slice(0, left), mark, part.text.slice(right));
            marked.push(part);
            target ??= mark;
        }
        if (target) return target;
        // A match can consist only of formatting punctuation hidden by reading mode.
        syntaxMatch = lines.find(line => line.end > start && line.start < start + length)?.element;
        syntaxMatch?.classList.add('stsm-summary-reading-match');
        return syntaxMatch;
    }

    return { root, sections, highlight };
}

function renderReadingPart(container, text, blockKind, partKind, trackLine) {
    const add = (parent, tag, className = '') => {
        const node = document.createElement(tag);
        node.className = className;
        parent.append(node);
        return node;
    };
    const fields = ['people', 'items', 'commitments', 'events', 'perceptions'].includes(blockKind);
    let index = 0;
    let list = null;
    let quoteSection = false;
    let fence = '';
    let paragraphBreak = false;
    for (const raw of text.split('\n')) {
        const start = index;
        index += raw.length + 1;
        const line = raw.trimEnd();
        if (!line.trim()) {
            paragraphBreak = true;
            continue;
        }
        const afterBreak = paragraphBreak;
        paragraphBreak = false;
        const fenceMarker = line.match(/^\s*(`{3,}|~{3,})/);
        if (fence || fenceMarker) {
            if (fenceMarker) {
                if (!fence) fence = fenceMarker[1][0];
                else if (fence === fenceMarker[1][0]) fence = '';
            }
            list = null;
            trackLine(add(container, 'div', 'stsm-summary-reading-code'), raw, start)(line);
            continue;
        }
        const range = blockKind === 'records' && line.match(/^(?:#{1,6}\s+)?(?:\[((?:#\d+\s*(?:-|~)\s*#?\d+|Supplement)[^\]]*)\]|(#\d+\s*~\s*#\d+|Supplement))(?:\s+(?:-\s+)?(.*))?$/i);
        const sectionTitle = line.match(/^\s*(?:[-*+]\s+)?(Quotes|Key dialogue|Emotions?|Continuity(?: changes)?|Plot|주요 대사|감정|연속성 변화|플롯):\s*$/i);
        const heading = line.match(/^\s*#{1,6}\s+(.+)$/);
        const bullet = line.match(/^(\s*)([-*+]|\d{1,6}[.)])\s+(\S.*)$/);
        if (range) {
            list = null;
            quoteSection = false;
            const track = trackLine(add(container, 'div', 'stsm-summary-reading-record-title'), raw, start);
            const reference = range[1] ?? range[2];
            track(reference, line.indexOf(reference), 'stsm-summary-reading-range');
            if (range[3]) track(range[3], line.length - range[3].length, '', 'strong');
        } else if (sectionTitle || heading) {
            list = null;
            const label = sectionTitle?.[1] ?? heading[1];
            quoteSection = Boolean(sectionTitle && /quotes|key dialogue|주요 대사/i.test(label));
            const type = partKind === 'boundary' ? 'boundary-label' : sectionTitle ? 'label' : 'title';
            const column = sectionTitle ? line.indexOf(label) : line.length - label.length;
            trackLine(add(container, partKind === 'boundary' ? 'div' : 'h4', `stsm-summary-reading-${type}`), raw, start)(label, column);
        } else if (bullet) {
            const [, indent, marker, value] = bullet;
            const column = line.length - value.length;
            const speaker = quoteSection && value.match(/^([^:"]{1,60}):\s+["“]/);
            if (quoteSection) {
                list = null;
                const track = trackLine(add(container, 'blockquote', 'stsm-summary-reading-quote'), raw, start);
                if (speaker) {
                    track(speaker[1], column, 'stsm-summary-reading-field', 'strong');
                    track(value.slice(speaker[1].length), column + speaker[1].length);
                } else track(value, column);
                continue;
            }
            const ordered = /^\d/.test(marker);
            const listType = ordered ? 'ol' : 'ul';
            if (list?.tagName.toLowerCase() !== listType) list = add(container, listType, 'stsm-summary-reading-list');
            const row = add(list, 'li');
            if (ordered) row.value = parseInt(marker, 10);
            if (indent.length > 1) row.classList.add('stsm-summary-reading-indent');
            const track = trackLine(row, raw, start);
            const field = fields && value.match(/^([^:\s][^:]{0,34}:)\s+\S/);
            if (field) {
                track(field[1], column, 'stsm-summary-reading-field', 'strong');
                track(value.slice(field[1].length), column + field[1].length);
            } else track(value, column);
        } else {
            list = null;
            const paragraph = add(container, 'div', afterBreak ? 'stsm-summary-reading-paragraph' : '');
            trackLine(paragraph, raw, start)(line);
        }
    }
}
