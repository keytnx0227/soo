export function createSummaryReadingView(blocks) {
    const root = document.createElement('div');
    root.className = 'stsm-summary-reading';
    const parts = [];
    const sections = [];
    let offset = 0;
    let marked = [];

    for (const block of blocks) {
        const section = document.createElement('section');
        section.className = 'stsm-summary-reading-block';
        section.dataset.kind = block.kind;
        const heading = document.createElement('h3');
        heading.textContent = block.name;
        section.append(heading);
        const addPart = (text, kind) => {
            if (!text) return;
            if (parts.length) offset += 2; // Blocks and entries use the same double newline separator.
            const element = document.createElement('div');
            element.className = `stsm-summary-reading-${kind}`;
            element.textContent = text;
            parts.push({ element, text, start: offset, end: offset + text.length });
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
        return target;
    }

    return { root, sections, highlight };
}
