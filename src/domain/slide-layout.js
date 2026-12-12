// A slide an AI described, laid out by Skizz: the model picks a layout, words and an emoji per idea, never a
// position. Every text is wrapped and shrunk to its own box, so nothing leaves the frame or covers its neighbour;
// what does not fit goes on to a further slide. `measure` gives a text's width for a font size of 1.

export const SLIDE = { width: 960, height: 540 };
export const LAYOUTS = ["cover", "cards", "steps", "list"];
export const MAX_ITEMS = { cards: 6, steps: 5, list: 5, cover: 0 };

const MARGIN = 48;
const GAP = 20;
const LINE = 1.25; // Excalidraw's line height
const CHAR = 0.6; // average width of a letter for a font size of 1, a little generous on purpose
const INK = "#1e1e1e";
const PALETTE = [["#e7f5ff", "#1971c2"], ["#ebfbee", "#2f9e44"], ["#fff9db", "#f08c00"], ["#fff0f6", "#c2255c"], ["#f3f0ff", "#6741d9"], ["#e6fcf5", "#0c8599"]];

// By what is seen: an emoji is several code points and still one picture.
const segmenter = new Intl.Segmenter();
const characters = (text) => Array.from(segmenter.segment(text), (s) => s.segment);
const estimate = (text) => characters(text).reduce((sum, c) => sum + (c.codePointAt(0) > 0x2e80 || /\p{Extended_Pictographic}/u.test(c) && c.length > 1 ? 1.4 : CHAR), 0);

function wrap(text, size, width, measure) {
  const lines = [];
  for (const paragraph of String(text).split("\n")) {
    let line = "";
    for (const word of paragraph.split(/\s+/).filter(Boolean)) {
      const next = line ? `${line} ${word}` : word;
      if (measure(next) * size <= width) {
        line = next;
        continue;
      }
      if (line) lines.push(line);
      line = word;
      while (measure(line) * size > width && characters(line).length > 1) { // one word wider than the box
        const letters = characters(line);
        let n = letters.length - 1;
        while (n > 1 && measure(letters.slice(0, n).join("")) * size > width) n--;
        lines.push(letters.slice(0, n).join(""));
        line = letters.slice(n).join("");
      }
    }
    if (line) lines.push(line);
  }
  return lines;
}

/** `text` wrapped for a box: the largest size from `size` down to `min` that fits, cut with … past that. */
export function fit(text, { width, height, size, min = 12, measure = estimate }) {
  for (let s = size; s >= min; s -= 2) {
    const lines = wrap(text, s, width, measure);
    if (lines.length * s * LINE <= height) return { text: lines.join("\n"), size: s, lines: lines.length, cut: false };
  }
  const lines = wrap(text, min, width, measure);
  const room = Math.max(1, Math.floor(height / (min * LINE)));
  const kept = lines.slice(0, room);
  if (lines.length > room) kept[room - 1] = `${[...kept[room - 1]].slice(0, -1).join("")}…`;
  return { text: kept.join("\n"), size: min, lines: kept.length, cut: lines.length > room };
}

/**
 * The elements of one slide, as skeletons for Excalidraw, inside a frame whose corner is (x, y).
 * @param {{ layout?: string, icon?: string, title: string, subtitle?: string, items?: { icon?: string, title?: string, text?: string }[] }} slide
 * @param {{ x: number, y: number, key: string, measure?: (text: string) => number, onCut?: () => void }} at
 *   `key` makes the ids unique; `onCut` is told when a text did not fit
 */
export function layoutSlide(slide, { x, y, key, measure, onCut }) {
  const out = [];
  const push = (element) => out.push({ id: `${key}-${out.length}`, ...element });

  // A text in a box (from the frame's corner). Returns the height it takes.
  const write = (words, box, { size, min, color = INK, center = false, middle = false }) => {
    if (!words) return 0;
    const fitted = fit(words, { width: box.width, height: box.height, size, min, measure });
    if (fitted.cut) onCut?.();
    const height = fitted.lines * fitted.size * LINE;
    push({
      type: "text", text: fitted.text, fontSize: fitted.size, strokeColor: color, textAlign: center ? "center" : "left",
      x: x + box.x + (center ? box.width / 2 : 0), y: y + box.y + (middle ? (box.height - height) / 2 : 0),
    });
    return height;
  };
  const shape = (type, box, [fill, stroke], more = {}) => push({
    type, x: x + box.x, y: y + box.y, width: box.width, height: box.height, backgroundColor: fill, strokeColor: stroke, fillStyle: "solid", strokeWidth: 2, ...more,
  });
  // An emoji in a coloured circle: the picture one remembers the idea by.
  const badge = (icon, cx, cy, d, colors) => {
    shape("ellipse", { x: cx - d / 2, y: cy - d / 2, width: d, height: d }, colors);
    write(icon, { x: cx - d / 2, y: cy - d / 2, width: d, height: d }, { size: Math.round(d * 0.5), color: colors[1], center: true, middle: true });
  };
  const card = (box, colors) => shape("rectangle", box, colors, { roundness: { type: 3 } });

  const layout = LAYOUTS.includes(slide.layout) ? slide.layout : "list";
  const items = (slide.items ?? []).slice(0, MAX_ITEMS[layout]);
  const wide = SLIDE.width - 2 * MARGIN;

  if (layout === "cover") {
    if (slide.icon) badge(slide.icon, SLIDE.width / 2, 130, 150, PALETTE[4]);
    write(slide.title, { x: MARGIN, y: 230, width: wide, height: 150 }, { size: 60, min: 32, center: true, middle: true });
    shape("rectangle", { x: SLIDE.width / 2 - 60, y: 392, width: 120, height: 8 }, [PALETTE[4][1], PALETTE[4][1]]);
    write(slide.subtitle, { x: MARGIN, y: 420, width: wide, height: 80 }, { size: 28, min: 18, color: "#495057", center: true });
    return out;
  }

  const head = slide.icon ? 92 : 0;
  if (slide.icon) badge(slide.icon, MARGIN + 36, 80, 72, PALETTE[0]);
  write(slide.title, { x: MARGIN + head, y: 36, width: wide - head, height: 90 }, { size: 40, min: 24, middle: true });
  shape("rectangle", { x: MARGIN, y: 138, width: 96, height: 8 }, [PALETTE[0][1], PALETTE[0][1]]);
  const under = write(slide.subtitle, { x: MARGIN, y: 158, width: wide, height: 44 }, { size: 22, min: 16, color: "#495057" });
  const top = under ? 214 : 172;
  const room = SLIDE.height - MARGIN + 12 - top;
  if (!items.length) return out;

  if (layout === "list") {
    const h = Math.min(items.length < 3 ? 150 : 96, (room - (items.length - 1) * 10) / items.length);
    items.forEach((item, i) => {
      const colors = PALETTE[i % PALETTE.length];
      const at = top + i * (h + 10);
      const d = Math.min(52, h - 8);
      badge(item.icon || String((slide.from ?? 0) + i + 1), MARGIN + d / 2, at + h / 2, d, colors);
      const left = MARGIN + d + 18;
      const width = wide - d - 18;
      if (item.title && item.text) {
        write(item.title, { x: left, y: at, width, height: h * 0.5 }, { size: 24, min: 16, color: colors[1] });
        write(item.text, { x: left, y: at + h * 0.52, width, height: h * 0.48 }, { size: 18, min: 14 });
      } else write(item.title || item.text, { x: left, y: at, width, height: h }, { size: 26, min: 16, middle: true });
    });
    return out;
  }

  const columns = layout === "steps" ? items.length : items.length === 4 ? 2 : Math.min(3, items.length);
  const rows = Math.ceil(items.length / columns);
  const gap = layout === "steps" ? 44 : GAP;
  const w = (wide - (columns - 1) * gap) / columns;
  const h = (room - (rows - 1) * GAP) / rows;
  items.forEach((item, i) => {
    const colors = PALETTE[i % PALETTE.length];
    const cx = MARGIN + (i % columns) * (w + gap);
    const cy = top + Math.floor(i / columns) * (h + GAP);
    card({ x: cx, y: cy, width: w, height: h }, colors);
    const tall = rows === 1;
    const icon = item.icon || (layout === "steps" ? String((slide.from ?? 0) + i + 1) : "");
    const d = icon ? (tall ? Math.min(72, w - 24) : 44) : 0;
    if (icon) badge(icon, tall ? cx + w / 2 : cx + 12 + d / 2, tall ? cy + 16 + d / 2 : cy + 12 + d / 2, d, ["#ffffff", colors[1]]);
    const inner = { x: cx + 12, width: w - 24 };
    let at = cy + 14 + (tall ? d + (d ? 8 : 0) : 0);
    if (item.title) {
      const beside = !tall && d ? d + 10 : 0;
      const used = write(item.title, { x: inner.x + beside, y: at, width: inner.width - beside, height: tall ? 62 : 44 }, { size: 26, min: 16, color: colors[1], center: tall });
      at += (tall ? used : Math.max(used, d)) + 8;
    } else if (!tall) at += d + 6;
    write(item.text, { x: inner.x, y: at, width: inner.width, height: Math.max(16, cy + h - 10 - at) }, { size: 22, min: 14, center: tall });
    if (layout === "steps" && i < items.length - 1) {
      push({ type: "arrow", x: x + cx + w + 6, y: y + cy + h / 2, width: gap - 12, height: 0, points: [[0, 0], [gap - 12, 0]], strokeColor: "#495057", strokeWidth: 2 });
    }
  });
  return out;
}

/**
 * The slide as the slides it takes: one, or several when it holds more items or words than one can show.
 * Each keeps the title; `name` tells their frames apart and `from` carries the numbering on.
 */
export function paginate(slide, measure) {
  const layout = LAYOUTS.includes(slide.layout) ? slide.layout : "list";
  const parts = split({ ...slide, layout }, measure);
  return parts.map((part, i) => ({ ...part, name: i ? `${slide.title} (${i + 1})` : slide.title }));
}

function split(slide, measure) {
  const items = slide.items ?? [];
  if (slide.layout === "cover" && items.length) { // a cover shows none
    return [{ ...slide, items: [] }, ...split({ ...slide, layout: "list", subtitle: "", notes: undefined }, measure)];
  }
  const max = MAX_ITEMS[slide.layout];
  let cut = false;
  if (items.length <= max) layoutSlide(slide, { x: 0, y: 0, key: "p", measure, onCut: () => (cut = true) });
  if (items.length <= max && (!cut || items.length < 2)) return [slide];
  const count = items.length > max ? Math.ceil(items.length / max) : 2;
  const size = Math.ceil(items.length / count);
  return Array.from({ length: Math.ceil(items.length / size) }, (_, i) => split({
    ...slide, items: items.slice(i * size, (i + 1) * size), from: (slide.from ?? 0) + i * size, notes: i ? undefined : slide.notes,
  }, measure)).flat();
}
