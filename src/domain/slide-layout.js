// A slide an AI described, laid out by Skizz: the model picks a layout, words and an emoji per idea, never a
// position. Every text is wrapped and shrunk to its own box, so nothing leaves the frame or covers its neighbour;
// what does not fit goes on to a further slide. `measure` gives a text's width for a font size of 1.

import { FONTS, readable, shade, themeOf, tint } from "./slide-themes.js";

export const SLIDE = { width: 960, height: 540 };
export const LAYOUTS = ["cover", "cards", "steps", "list", "timeline", "stats", "mindmap", "quote", "cycle"];
export const MAX_ITEMS = { cards: 6, steps: 5, list: 5, timeline: 5, stats: 3, mindmap: 6, cover: 0, quote: 0, cycle: 6 };

const MARGIN = 48;
const GAP = 20;
const LINE = 1.25; // Excalidraw's line height
const CHAR = 0.6; // average width of a letter for a font size of 1, a little generous on purpose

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
  const longest = Math.max(0, ...String(text).split(/\s+/).map(measure));
  for (let s = size; s >= min; s -= 2) {
    if (longest * s > width && s - 2 >= min) continue; // smaller before a word is broken in two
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
  const { background, ink, muted, palette, font, round } = themeOf(slide.theme);
  // A card's fill, its border, and that colour as a text on it: pale ones are deepened until they read.
  const colorsOf = (i, asked) => {
    const [fill, stroke] = asked ? tint(asked, background) : palette[i % palette.length];
    return [fill, stroke, readable(stroke, fill, ink)];
  };

  // A text wrapped for a box, with the height it takes; null when there is none.
  const measured = (words, { width, height, size, min, header = false }) => {
    if (!words) return null;
    const fitted = fit(words, { width, height, size, min, measure });
    if (fitted.cut && !header) onCut?.(); // fewer items would not make a heading shorter
    return { ...fitted, height: fitted.lines * fitted.size * LINE };
  };
  // Draws it from its top left corner (from the frame's), in a column `width` wide.
  const put = (fitted, left, top, width, { color = ink, center = false } = {}) => {
    if (!fitted) return 0;
    push({
      type: "text", text: fitted.text, fontSize: fitted.size, fontFamily: FONTS[font], strokeColor: color, textAlign: center ? "center" : "left",
      x: x + left + (center ? width / 2 : 0), y: y + top,
    });
    return fitted.height;
  };
  const write = (words, box, { size, min, color, center, middle = false, header }) => {
    const fitted = measured(words, { ...box, size, min, header });
    return fitted ? put(fitted, box.x, box.y + (middle ? (box.height - fitted.height) / 2 : 0), box.width, { color, center }) : 0;
  };
  // A name over its explanation, measured first so that the pair can be centred wherever it goes.
  const block = (name, text, width, height, { title, body, color, center }) => {
    const head = measured(name, { width, height: text ? height * 0.5 : height, size: title, min: 16 });
    const under = head ? head.height + 8 : 0;
    const rest = measured(text, { width, height: height - under, size: head ? body : title, min: 14 });
    return {
      height: rest ? under + rest.height : head?.height ?? 0,
      draw: (left, top) => {
        put(head, left, top, width, { color, center });
        put(rest, left, top + under, width, { center });
      },
    };
  };
  const shape = (type, box, [fill, stroke], more = {}) => push({
    type, x: x + box.x, y: y + box.y, width: box.width, height: box.height, backgroundColor: fill, strokeColor: stroke, fillStyle: "solid", strokeWidth: 2, ...more,
  });
  // An emoji (or a number) in a coloured circle: the picture one remembers the idea by.
  const badge = (icon, cx, cy, d, [, stroke]) => {
    const fill = shade(stroke, background);
    shape("ellipse", { x: cx - d / 2, y: cy - d / 2, width: d, height: d }, [fill, stroke]);
    write(icon, { x: cx - d / 2, y: cy - d / 2, width: d, height: d }, { size: Math.round(d * 0.5), color: readable(stroke, fill, ink), center: true, middle: true });
  };
  // Its picture in a circle on the left of a card, its words beside: a pale emoji does not show among letters.
  const beside = (box, icon, name, text, colors, sizes) => {
    const d = icon ? 52 : 0;
    const gutter = d ? d + 20 : 12;
    const body = block(name, text, box.width - gutter - 12, box.height - 16, { ...sizes, color: colors[2], center: true });
    return {
      height: Math.max(d, body.height),
      draw: (at = box) => {
        card(at, colors);
        if (icon) badge(icon, at.x + 10 + d / 2, at.y + at.height / 2, d, colors);
        body.draw(at.x + gutter, at.y + (at.height - body.height) / 2);
      },
    };
  };
  const card = (box, colors) => shape("rectangle", box, colors, round ? { roundness: { type: 3 } } : {});
  // Ruled, not sketched: a hand-drawn connector looks doubled.
  const link = (type, from, to) => push({ type, x: x + from[0], y: y + from[1], width: Math.abs(to[0] - from[0]), height: Math.abs(to[1] - from[1]), points: [[0, 0], [to[0] - from[0], to[1] - from[1]]], strokeColor: muted, strokeWidth: 2, roughness: 0 });
  const rule = (box) => shape("rectangle", box, [palette[0][1], palette[0][1]]);
  if (background !== "#ffffff") shape("rectangle", { x: 0, y: 0, ...SLIDE }, [background, "transparent"]);

  const given = slide.items ?? [];
  const asked = LAYOUTS.includes(slide.layout) ? slide.layout : "list";
  const layout = asked === "cycle" && given.length < 3 ? "steps" : asked; // two stages make no loop
  const items = given.slice(0, MAX_ITEMS[layout]);
  const wide = SLIDE.width - 2 * MARGIN;

  if (layout === "cover") {
    const accent = palette[4 % palette.length];
    if (slide.icon) badge(slide.icon, SLIDE.width / 2, 130, 150, accent);
    write(slide.title, { x: MARGIN, y: 230, width: wide, height: 150 }, { size: 60, min: 32, center: true, middle: true });
    shape("rectangle", { x: SLIDE.width / 2 - 60, y: 392, width: 120, height: 8 }, [accent[1], accent[1]]);
    write(slide.subtitle, { x: MARGIN, y: 420, width: wide, height: 80 }, { size: 28, min: 18, color: muted, center: true });
    return out;
  }

  if (layout === "quote") {
    write("“", { x: MARGIN, y: 30, width: wide, height: 140 }, { size: 120, min: 60, color: colorsOf(0)[2], center: true });
    write(slide.title, { x: MARGIN + 40, y: 180, width: wide - 80, height: 220 }, { size: 44, min: 22, center: true, middle: true });
    rule({ x: SLIDE.width / 2 - 60, y: 416, width: 120, height: 8 });
    write(slide.subtitle, { x: MARGIN, y: 442, width: wide, height: 60 }, { size: 24, min: 16, color: muted, center: true });
    return out;
  }

  if (layout === "mindmap") { // the subject in the middle, its ideas around: right side first, then left
    const perSide = [Math.ceil(items.length / 2), Math.floor(items.length / 2)];
    const boxes = items.map((item, i) => {
      const side = i < perSide[0] ? 0 : 1;
      const count = perSide[side];
      const h = Math.min(count === 1 ? 300 : 150, (SLIDE.height - 2 * MARGIN - (count - 1) * 16) / count);
      const row = side ? i - perSide[0] : i;
      return { item, side, alone: count === 1, box: { x: side ? MARGIN : SLIDE.width - MARGIN - 260, y: (SLIDE.height - count * h - (count - 1) * 16) / 2 + row * (h + 16), width: 260, height: h } };
    });
    for (const { side, box } of boxes) link("line", [SLIDE.width / 2 + (side ? -112 : 112), SLIDE.height / 2], [side ? box.x + box.width : box.x, box.y + box.height / 2]);
    boxes.forEach(({ item, box, alone }, i) => {
      const one = beside(box, item.icon, item.title, item.text, colorsOf(i, item.color), { title: 24, body: 20 });
      // Alone on its side it has all the height: enough for its words, without a mostly empty card.
      const height = alone ? Math.min(box.height, Math.max(160, one.height + 40)) : box.height;
      one.draw({ ...box, y: box.y + (box.height - height) / 2, height });
    });
    shape("ellipse", { x: SLIDE.width / 2 - 112, y: SLIDE.height / 2 - 104, width: 224, height: 208 }, palette[0], { strokeWidth: 4 });
    write([slide.icon, slide.title].filter(Boolean).join("\n"), { x: SLIDE.width / 2 - 80, y: SLIDE.height / 2 - 72, width: 160, height: 144 }, { size: 30, min: 14, color: colorsOf(0)[2], center: true, middle: true });
    return out;
  }

  const head = slide.icon ? 92 : 0;
  if (slide.icon) badge(slide.icon, MARGIN + 36, 80, 72, palette[0]);
  write(slide.title, { x: MARGIN + head, y: 36, width: wide - head, height: 90 }, { size: 40, min: 24, middle: true, header: true });
  rule({ x: MARGIN, y: 138, width: 96, height: 8 });
  const under = write(slide.subtitle, { x: MARGIN, y: 158, width: wide, height: 64 }, { size: 22, min: 16, color: muted, header: true });
  const top = under ? 170 + Math.max(under, 44) : 172;
  const room = SLIDE.height - MARGIN + 12 - top;
  if (!items.length) return out;

  if (layout === "list") {
    const h = Math.min(items.length < 3 ? 150 : 96, (room - (items.length - 1) * 10) / items.length);
    const first = top + (room - items.length * h - (items.length - 1) * 10) / 2;
    items.forEach((item, i) => {
      const colors = colorsOf(i, item.color);
      const at = first + i * (h + 10);
      const d = Math.min(56, h - 8);
      badge(item.icon || String((slide.from ?? 0) + i + 1), MARGIN + d / 2, at + h / 2, d, colors);
      const body = block(item.title, item.text, wide - d - 18, h, { title: 26, body: 20, color: colors[2] });
      body.draw(MARGIN + d + 18, at + (h - body.height) / 2);
    });
    return out;
  }

  if (layout === "timeline") {
    const d = 76;
    const w = (wide - (items.length - 1) * 16) / items.length;
    const bodies = items.map((item, i) => block(item.title, item.text, w, room - d - 18, { title: 32, body: 24, color: colorsOf(i, item.color)[2], center: true }));
    const at = top + (room - d - 18 - Math.max(...bodies.map((b) => b.height))) / 2;
    const middle = (i) => MARGIN + i * (w + 16) + w / 2;
    if (items.length > 1) link("line", [middle(0), at + d / 2], [middle(items.length - 1), at + d / 2]);
    items.forEach((item, i) => {
      badge(item.icon || String((slide.from ?? 0) + i + 1), middle(i), at + d / 2, d, colorsOf(i, item.color));
      bodies[i].draw(MARGIN + i * (w + 16), at + d + 18);
    });
    return out;
  }

  if (layout === "stats") {
    const w = (wide - (items.length - 1) * GAP) / items.length;
    const bodies = items.map((item, i) => block(item.title, item.text, w - 48, room - 64, { title: 88, body: 26, color: colorsOf(i, item.color)[2], center: true }));
    const tallest = Math.max(...bodies.map((b) => b.height));
    const h = Math.min(room, Math.max(240, tallest + 64));
    const at = top + (room - h) / 2;
    items.forEach((item, i) => {
      const left = MARGIN + i * (w + GAP);
      card({ x: left, y: at, width: w, height: h }, colorsOf(i, item.color));
      bodies[i].draw(left + 24, at + (h - bodies[i].height) / 2);
    });
    return out;
  }

  if (layout === "cycle") { // along the top, then back along the bottom: an arrow from each stage to the next, and to the first
    const columns = Math.ceil(items.length / 2);
    const between = 56;
    const w = Math.min(360, (wide - (columns - 1) * between) / columns);
    const h = Math.min(170, (room - between) / 2);
    const rowTop = top + (room - 2 * h - between) / 2;
    const leftOf = (count, position) => MARGIN + (wide - count * w - (count - 1) * between) / 2 + position * (w + between);
    const boxes = items.map((item, i) => {
      const back = i - columns;
      return back < 0 ? { x: leftOf(columns, i), y: rowTop } : { x: leftOf(items.length - columns, items.length - columns - 1 - back), y: rowTop + h + between };
    });
    items.forEach((item, i) => {
      const colors = colorsOf(i, item.color);
      const at = boxes[i];
      const number = (slide.from ?? 0) + i + 1;
      const name = item.icon ? [`${number}.`, item.title].filter(Boolean).join(" ") : item.title;
      beside({ ...at, width: w, height: h }, item.icon || String(number), name, item.text, colors, { title: 28, body: 22 }).draw();
      const next = boxes[(i + 1) % items.length];
      if (next.y === at.y) {
        const right = next.x > at.x;
        link("arrow", [at.x + (right ? w + 6 : -6), at.y + h / 2], [next.x + (right ? -6 : w + 6), at.y + h / 2]);
      } else {
        const down = next.y > at.y;
        link("arrow", [at.x + w / 2, at.y + (down ? h + 6 : -6)], [next.x + w / 2, next.y + (down ? -6 : h + 6)]);
      }
    });
    return out;
  }

  // Cards side by side, or steps: all the same height, as high as the fullest one needs, in the middle of the room.
  const columns = layout === "steps" ? items.length : items.length === 4 ? 2 : Math.min(3, items.length);
  const rows = Math.ceil(items.length / columns);
  const gap = layout === "steps" ? 44 : GAP;
  const w = (wide - (columns - 1) * gap) / columns;
  const h = (room - (rows - 1) * GAP) / rows;
  const tall = rows === 1;
  const pad = tall ? 24 : 14;
  const inside = w - 24;
  const cards = items.map((item, i) => {
    const colors = colorsOf(i, item.color);
    const icon = item.icon || (layout === "steps" ? String((slide.from ?? 0) + i + 1) : "");
    const d = icon ? (tall ? Math.min(84, inside) : 44) : 0;
    if (tall) {
      const above = d ? d + 10 : 0;
      const body = block(item.title, item.text, inside, h - 2 * pad - above, { title: 30, body: 26, color: colors[2], center: true });
      return {
        colors, height: above + body.height,
        draw: (left, at) => {
          if (icon) badge(icon, left + w / 2, at + d / 2, d, colors);
          body.draw(left + 12, at + above);
        },
      };
    }
    const beside = d ? d + 10 : 0; // little height: the picture sits next to the name
    const name = measured(item.title, { width: inside - beside, height: 44, size: 26, min: 16 });
    const header = Math.max(d, name?.height ?? 0);
    const text = measured(item.text, { width: inside, height: h - 2 * pad - header - 8, size: 22, min: 14 });
    return {
      colors, height: header + (text ? 8 + text.height : 0),
      draw: (left, at) => {
        if (icon) badge(icon, left + 12 + d / 2, at + d / 2, d, colors);
        put(name, left + 12 + beside, at + (header - (name?.height ?? 0)) / 2, inside - beside, { color: colors[2] });
        put(text, left + 12, at + header + 8, inside);
      },
    };
  });
  const tallest = Math.max(...cards.map((c) => c.height));
  const high = Math.min(h, Math.max(tall ? 230 : 0, tallest + 2 * pad));
  const first = top + (room - rows * high - (rows - 1) * GAP) / 2;
  cards.forEach((one, i) => {
    const left = MARGIN + (i % columns) * (w + gap);
    const at = first + Math.floor(i / columns) * (high + GAP);
    card({ x: left, y: at, width: w, height: high }, one.colors);
    one.draw(left, at + (high - tallest) / 2); // one same top for all, so that pictures and names line up
    if (layout === "steps" && i < items.length - 1) link("arrow", [left + w + 6, at + high / 2], [left + w + gap - 6, at + high / 2]);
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
  if (!MAX_ITEMS[slide.layout] && items.length) { // a cover or a quote shows none
    return [{ ...slide, items: [] }, ...split({ ...slide, layout: "list", subtitle: "", notes: undefined }, measure)];
  }
  const max = MAX_ITEMS[slide.layout];
  let cut = false;
  if (items.length <= max) layoutSlide(slide, { x: 0, y: 0, key: "p", measure, onCut: () => (cut = true) });
  if (items.length <= max && (!cut || items.length < 2)) return [slide];
  const count = items.length > max ? Math.ceil(items.length / max) : 2;
  const size = Math.ceil(items.length / count);
  return Array.from({ length: Math.ceil(items.length / size) }, (_, i) => split({
    ...slide, layout: slide.layout === "cycle" ? "steps" : slide.layout, // half a loop is not a loop
    items: items.slice(i * size, (i + 1) * size), from: (slide.from ?? 0) + i * size, notes: i ? undefined : slide.notes,
  }, measure)).flat();
}
