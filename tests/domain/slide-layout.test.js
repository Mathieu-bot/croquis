// Nothing an AI writes, however long, leaves its slide or covers another text.
import { test } from "node:test";
import assert from "node:assert/strict";
import { fit, layoutSlide, paginate, LAYOUTS, SLIDE } from "../../src/domain/slide-layout.js";
import { contrast, THEMES } from "../../src/domain/slide-themes.js";

const box = (e) => {
  if (e.type !== "text") return { x: e.x, y: e.y, width: e.width, height: e.height };
  const lines = e.text.split("\n");
  const width = Math.max(...lines.map((l) => [...l].reduce((s, c) => s + (c.codePointAt(0) > 0x2e80 ? 1.8 : 0.6), 0))) * e.fontSize;
  return { x: e.textAlign === "center" ? e.x - width / 2 : e.x, y: e.y, width, height: lines.length * e.fontSize * 1.25 };
};
const overlap = (a, b) => a.x < b.x + b.width - 0.5 && b.x < a.x + a.width - 0.5 && a.y < b.y + b.height - 0.5 && b.y < a.y + a.height - 0.5;
const words = (n) => Array.from({ length: n }, (_, i) => ["idea", "memorable", "a", "extraordinairement", "🚀"][i % 5]).join(" ");

test("every layout keeps every element inside the frame and no text over another, short or endless", () => {
  for (const layout of LAYOUTS) for (const n of [0, 1, 2, 3, 4, 5, 6]) for (const long of [1, 8, 80]) {
    const slide = { layout, icon: "🌱", title: words(long), subtitle: words(long), items: Array.from({ length: n }, () => ({ icon: "⭐", title: words(long), text: words(long * 2) })) };
    const made = layoutSlide(slide, { x: 100, y: 200, key: "s" });
    const where = `${layout}, ${n} items, ${long} words`;
    for (const e of made) {
      const b = box(e);
      assert.ok(b.x >= 100 - 0.5 && b.y >= 200 - 0.5 && b.x + b.width <= 100 + SLIDE.width + 0.5 && b.y + b.height <= 200 + SLIDE.height + 0.5, `${where}: ${e.type} leaves the slide ${JSON.stringify(b)} ${e.text ?? ""}`);
    }
    const texts = made.filter((e) => e.type === "text");
    texts.forEach((a, i) => texts.slice(i + 1).forEach((b) => assert.ok(!overlap(box(a), box(b)), `${where}: "${a.text}" covers "${b.text}"`)));
    assert.equal(new Set(made.map((e) => e.id)).size, made.length);
  }
});

test("a text is shrunk before it is cut, and a word wider than its box is broken", () => {
  assert.equal(fit("short", { width: 400, height: 40, size: 24 }).size, 24);
  const squeezed = fit(words(30), { width: 300, height: 120, size: 32, min: 12 });
  assert.ok(squeezed.size < 32 && !squeezed.text.includes("…"));
  assert.match(fit(words(200), { width: 200, height: 40, size: 20, min: 14 }).text, /…$/);
  assert.ok(fit("x".repeat(200), { width: 100, height: 200, size: 20, min: 12 }).text.split("\n").every((l) => l.length * 0.6 * 12 <= 100 + 0.01));
});

test("an emoji is one picture: it keeps the size of its circle", () => {
  for (const icon of ["🌊", "🕸\uFE0F", "🛍\uFE0F", "👨‍👩‍👧"]) {
    const drawn = layoutSlide({ layout: "cover", icon, title: "T" }, { x: 0, y: 0, key: "s" }).find((e) => e.type === "text");
    assert.equal(drawn.text, icon);
    assert.equal(drawn.fontSize, 75, icon);
  }
});

test("a slide too full goes on over more slides: nothing is cut or left out", () => {
  const items = Array.from({ length: 11 }, (_, i) => ({ title: `Point ${i + 1}`, text: words(25) }));
  for (const layout of LAYOUTS) {
    const pages = paginate({ layout, title: "T", items, notes: "say" });
    assert.ok(pages.length > 1, layout);
    assert.deepEqual(pages.flatMap((p) => p.items), items, layout);
    assert.deepEqual(pages.map((p) => p.notes).filter(Boolean), ["say"], layout);
    pages.forEach((page) => {
      const texts = layoutSlide(page, { x: 0, y: 0, key: "s" }).filter((e) => e.type === "text");
      assert.ok(texts.every((e) => !e.text.includes("…")), layout);
    });
    assert.equal(new Set(pages.map((p) => p.name)).size, pages.length, `${layout}: frame names differ`);
  }
  assert.equal(paginate({ layout: "cards", title: "T", items: [{ title: "a" }] }).length, 1);
});

test("texts are wrapped by the measure given, such as the real font's", () => {
  const measure = (text) => text.length * 2; // a very wide font
  const made = layoutSlide({ layout: "cover", title: "A title long enough to wrap" }, { x: 0, y: 0, key: "s", measure });
  const title = made.find((e) => e.type === "text");
  assert.ok(title.text.split("\n").every((line) => measure(line) * title.fontSize <= SLIDE.width - 96));
});

test("the colours and font asked for are the ones drawn, readable on their background", () => {
  const theme = { background: "#000000", colors: ["#ff0000"], font: "code" };
  const made = layoutSlide({ layout: "cards", title: "T", theme, items: [{ title: "a" }, { title: "b", color: "#00ff00" }] }, { x: 0, y: 0, key: "s" });
  assert.equal(made[0].backgroundColor, "#000000");
  assert.equal(made[0].width, SLIDE.width);
  const texts = made.filter((e) => e.type === "text");
  assert.ok(texts.every((e) => e.fontFamily === 8));
  assert.equal(texts[0].strokeColor, "#f8f9fa"); // light ink on a dark background
  assert.deepEqual(made.filter((e) => e.type === "rectangle" && e.width > 300 && e.width < 900).map((e) => e.strokeColor), ["#ff0000", "#00ff00"]);
});

const items = (n, text = "A short explanation") => Array.from({ length: n }, (_, i) => ({ title: `Stage ${i + 1}`, text }));
const holds = (outer, inner) => inner.x >= outer.x - 0.5 && inner.y >= outer.y - 0.5 && inner.x + inner.width <= outer.x + outer.width + 0.5 && inner.y + inner.height <= outer.y + outer.height + 0.5;
const cardsOf = (made) => made.filter((e) => e.type === "rectangle" && e.height > 40 && e.width < SLIDE.width);

test("in every theme, each coloured text reads on what it sits on", () => {
  for (const name of Object.keys(THEMES)) for (const layout of LAYOUTS) {
    const made = layoutSlide({ layout, theme: { name }, title: "T", subtitle: "S", items: items(4) }, { x: 0, y: 0, key: "s" });
    made.forEach((e) => {
      if (e.type !== "text") return;
      const b = box(e);
      // The last filled shape drawn under the middle of the text, else the slide's background.
      const under = made.slice(0, made.indexOf(e)).findLast((s) => s.backgroundColor && holds(s, { x: b.x + b.width / 2, y: b.y + b.height / 2, width: 0, height: 0 }));
      assert.ok(contrast(e.strokeColor, under?.backgroundColor ?? THEMES[name].background) >= 4.5, `${name} ${layout}: "${e.text}" in ${e.strokeColor} on ${under?.backgroundColor}`);
    });
  }
});

test("cards and steps do not overlap, hold their texts, and sit in the middle of their room", () => {
  for (const layout of ["cards", "steps", "stats", "cycle"]) for (const n of [2, 3, 4, 6]) for (const long of [1, 12]) {
    const made = layoutSlide({ layout, title: "T", items: items(n, words(long)) }, { x: 0, y: 0, key: "s" });
    const cards = cardsOf(made);
    const where = `${layout}, ${n} items, ${long} words`;
    cards.forEach((a, i) => cards.slice(i + 1).forEach((b) => assert.ok(!overlap(a, b), `${where}: cards overlap`)));
    for (const e of made.filter((e) => e.type === "text" && box(e).y > 160)) assert.ok(cards.some((c) => holds(c, box(e))), `${where}: "${e.text}" leaves its card`);
    const above = Math.min(...cards.map((c) => c.y)) - 172;
    const below = SLIDE.height - 36 - Math.max(...cards.map((c) => c.y + c.height));
    assert.ok(Math.abs(above - below) <= 1, `${where}: ${above} above, ${below} below`);
  }
});

test("a cycle leads from each stage to the next and back to the first", () => {
  for (const n of [3, 4, 5, 6]) {
    const made = layoutSlide({ layout: "cycle", title: "T", items: items(n) }, { x: 0, y: 0, key: "s" });
    const cards = cardsOf(made);
    const arrows = made.filter((e) => e.type === "arrow");
    assert.equal(arrows.length, n);
    const nearest = (x, y) => cards.map((c, i) => [Math.hypot(Math.max(c.x - x, 0, x - c.x - c.width), Math.max(c.y - y, 0, y - c.y - c.height)), i]).sort((a, b) => a[0] - b[0])[0][1];
    arrows.forEach((a, i) => assert.deepEqual([nearest(a.x, a.y), nearest(a.x + a.points[1][0], a.y + a.points[1][1])], [i, (i + 1) % n], `${n} stages, arrow ${i}`));
  }
  assert.equal(layoutSlide({ layout: "cycle", title: "T", items: items(2) }, { x: 0, y: 0, key: "s" }).filter((e) => e.type === "arrow").length, 1);
});

test("a long subtitle does not break the points apart", () => {
  const items = Array.from({ length: 5 }, (_, i) => ({ title: `P${i}` }));
  const pages = paginate({ layout: "list", title: "T", subtitle: "mot ".repeat(60), items });
  assert.equal(pages.length, 1);
  const shown = layoutSlide(pages[0], { x: 0, y: 0, key: "p" }).map((e) => e.text ?? "").join(" ").replace(/\s+/g, " ");
  assert.equal(shown.match(/mot/g).length, 60); // and none of the subtitle is lost
  // A heading too long even so is cut: fewer points a slide would not shorten it.
  assert.equal(paginate({ layout: "list", title: "mot ".repeat(400), subtitle: "mot ".repeat(400), items }).length, 1);
});
