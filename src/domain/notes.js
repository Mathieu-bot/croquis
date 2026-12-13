// What the AI assistant reads of a drawing: the reader's own words, and how they are arranged. A model never
// sees the page, so the order of columns, what a box holds and where the arrows go are told in text.

const isFrame = (e) => e.type === "frame" || e.type === "magicframe";
const SHAPES = ["rectangle", "ellipse", "diamond"];
const spoken = (e) => (typeof e.customData?.notes === "string" ? e.customData.notes.trim() : "");
const wordsOf = (e) => (isFrame(e) ? `${e.name ?? ""}\n${spoken(e)}` : (e.originalText ?? e.text ?? ""));
// Drawn by the assistant and left as it was: not to be taken for notes. What the reader rewrote is theirs.
const made = (e) => Boolean(e.customData?.ai) && (e.customData.said === undefined || e.customData.said === wordsOf(e));

/** An element marked as drawn by the assistant, with the words it was given. */
export const byAssistant = (e) => ({ ...e, customData: { ...e.customData, ai: true, said: wordsOf(e), aiState: assistantState(e) } });
// History metadata may change on restore/undo without changing the drawing itself.
const HISTORY = new Set(["version", "versionNonce", "updated", "index", "ai", "said", "aiState"]);
const assistantState = (e) => JSON.stringify({ ...e, customData: e.customData ?? {} }, (key, value) => {
  if (HISTORY.has(key)) return undefined;
  return value && typeof value === "object" && !Array.isArray(value) ? Object.fromEntries(Object.keys(value).sort().map((k) => [k, value[k]])) : value;
});
// The editor rewrites the empty bindings it saved as null into an empty list when it loads a drawing.
const emptyBindings = (state) => (typeof state === "string" ? state.replace(/"boundElements":null/g, '"boundElements":[]') : "");
export const unchangedAssistant = (e) => Boolean(e.customData?.ai) && emptyBindings(e.customData.aiState) === emptyBindings(assistantState(e));
const written = (e) => (e.type === "text" && e.text?.trim()) || (isFrame(e) && e.name?.trim()) || spoken(e);

const NEAR = 24; // an arrow ending this close to something is taken to point at it
const BIG = 1.3; // a text this many times the usual size is a heading

/**
 * With a selection, the selected words and nothing else. Without one, everything the reader wrote, or (a drawing
 * made by the assistant alone) everything.
 * @param {object[]} elements   the drawing's elements, without the deleted ones
 * @param {Record<string, boolean>} [selectedIds]
 * @returns {{ text: string, count: number, selected: boolean }}   `count` is how many texts are read
 */
export function notesOf(elements, selectedIds = {}) {
  const chosen = (e) => selectedIds[e.id] || selectedIds[e.containerId] || selectedIds[e.frameId];
  const selected = elements.some((e) => selectedIds[e.id]);
  let read = elements.filter(selected ? chosen : (e) => !made(e));
  if (!selected && !elements.some((e) => !e.customData?.ai && written(e))) read = elements;
  const count = read.reduce((n, e) => n + (e.type === "text" && e.text?.trim() ? 1 : 0) + (isFrame(e) && e.name?.trim() ? 1 : 0) + (spoken(e) ? 1 : 0), 0);
  return { text: count ? outline(elements, read).slice(0, 60_000) : "", count, selected };
}

const area = (n) => n.width * n.height;
const inside = (outer, x, y, margin = 0) => x >= outer.x - margin && x <= outer.x + outer.width + margin && y >= outer.y - margin && y <= outer.y + outer.height + margin;
const boxOf = (e) => ({ x: e.x, y: e.y, width: e.width ?? 0, height: e.height ?? 0 });
const firstLine = (words) => words.split("\n")[0].slice(0, 60);

// The nodes are the texts, the boxes that hold them and the frames; each goes into the smallest one around it.
function nodesOf(elements, read) {
  const byId = new Map(elements.map((e) => [e.id, e]));
  const nodes = new Map(); // element id → node
  const sizes = read.filter((e) => e.type === "text" && e.fontSize).map((e) => e.fontSize).sort((a, b) => a - b);
  const usual = sizes[Math.floor((sizes.length - 1) / 2)];
  for (const e of read) {
    if (e.type !== "text" || !e.text?.trim()) continue;
    const words = e.fontSize >= usual * BIG && /[\p{L}\p{N}]/u.test(e.text) ? `# ${e.text.trim()}` : e.text.trim();
    const holder = byId.get(e.containerId);
    if (holder?.type === "arrow") continue; // the label of a link
    const own = holder ?? e;
    nodes.set(own.id, { ...boxOf(own), head: words, extra: "", element: own, anchors: [own.id, e.id] });
  }
  for (const e of read) {
    if (isFrame(e)) nodes.set(e.id, { ...boxOf(e), head: e.name?.trim() ? `[${e.name.trim()}]` : "", extra: spoken(e), element: e, anchors: [e.id] });
    else if (spoken(e) && nodes.has(e.id)) nodes.get(e.id).extra = spoken(e);
  }
  for (const e of elements) if (SHAPES.includes(e.type) && !nodes.has(e.id) && !made(e)) nodes.set(e.id, { ...boxOf(e), head: "", extra: "", element: e, anchors: [e.id] });

  const all = [...nodes.values()];
  const holders = all.filter((n) => isFrame(n.element) || SHAPES.includes(n.element.type));
  for (const node of all) {
    const framed = nodes.get(node.element.frameId);
    const around = holders.filter((h) => h !== node && area(h) > area(node) && inside(h, node.x + node.width / 2, node.y + node.height / 2));
    node.parent = around.sort((a, b) => area(a) - area(b))[0] ?? framed ?? null;
    node.children = [];
  }
  // A background wider than its frame belongs to it and surrounds it too: that loop is cut at the frame.
  const loops = (node) => {
    const seen = new Set();
    for (let up = node.parent; up && !seen.has(up); up = up.parent) {
      if (up === node) return true;
      seen.add(up);
    }
    return false;
  };
  for (const node of all) if (isFrame(node.element) && loops(node)) node.parent = null;
  for (const node of all) node.parent?.children.push(node);
  // A shape with no words of its own groups two things or more; with fewer it says nothing by itself.
  for (const node of [...all].sort((a, b) => area(a) - area(b))) {
    if (node.head || node.extra || isFrame(node.element) || node.children.length >= 2) continue;
    for (const child of node.children) child.parent = node.parent;
    if (node.parent) node.parent.children.splice(node.parent.children.indexOf(node), 1, ...node.children);
    node.heir = node.children[0] ?? null; // an arrow to the empty shape means what was in it
    node.dropped = true;
  }
  for (const node of all) if (!node.dropped && !node.head && !node.extra && isFrame(node.element) && !node.children.length) node.dropped = true;
  return all;
}

// Reading order: cut the page along its widest gap, between columns or between lines, and read each part in turn.
function inOrder(nodes) {
  if (nodes.length < 2) return nodes;
  const gapAlong = (at, size) => {
    const sorted = [...nodes].sort((a, b) => a[at] - b[at]);
    let end = sorted[0][at] + sorted[0][size];
    let best = { gap: 0, cut: 0, sorted };
    for (let i = 1; i < sorted.length; i++) {
      if (sorted[i][at] - end > best.gap) best = { gap: sorted[i][at] - end, cut: i, sorted };
      end = Math.max(end, sorted[i][at] + sorted[i][size]);
    }
    return best;
  };
  const columns = gapAlong("x", "width");
  const lines = gapAlong("y", "height");
  const best = columns.gap > lines.gap ? columns : lines;
  if (!best.gap) return lines.sorted; // overlapping things: from the top
  return [...inOrder(best.sorted.slice(0, best.cut)), ...inOrder(best.sorted.slice(best.cut))];
}

const nameOf = (node) => (node.head ? firstLine(node.head.replace(/^# /, "")) : node.children.length ? `(box with ${nameOf(inOrder(node.children)[0])})` : "");

function linksOf(elements, nodes) {
  const drawn = nodes.some((n) => made(n.element)); // the assistant's drawing is read, so are its arrows
  const anchored = new Map(nodes.flatMap((n) => n.anchors.map((id) => [id, n])));
  const kept = (node) => (node?.dropped ? node.heir : node);
  const near = (x, y) => kept(nodes.filter((n) => !n.dropped && inside(n, x, y, NEAR)).sort((a, b) => area(a) - area(b))[0]);
  return elements.filter((e) => e.type === "arrow" && (drawn || !made(e)) && e.points?.length).flatMap((arrow) => {
    const end = (binding, [dx, dy]) => (binding ? kept(anchored.get(binding.elementId)) : near(arrow.x + dx, arrow.y + dy));
    let from = end(arrow.startBinding, arrow.points[0]);
    let to = end(arrow.endBinding, arrow.points.at(-1));
    if (!from || !to || from === to || !nameOf(from) || !nameOf(to)) return [];
    const head = arrow.endArrowhead !== null;
    const tail = Boolean(arrow.startArrowhead);
    if (tail && !head) [from, to] = [to, from];
    const label = elements.find((e) => e.containerId === arrow.id && e.type === "text")?.text?.trim();
    return [{ arrow: arrow.id, line: `- ${nameOf(from)} ${head === tail ? "—" : "->"} ${nameOf(to)}${label ? ` (${label.replace(/\n/g, " ")})` : ""}` }];
  });
}

function outline(elements, read) {
  const nodes = nodesOf(elements, read);
  const lines = [];
  const tell = (node, depth) => {
    const pad = "  ".repeat(depth);
    const head = node.head || (isFrame(node.element) ? "" : node.children.length ? "(box)" : "");
    const shown = Boolean(head);
    if (head) lines.push(...head.split("\n").map((line) => pad + line));
    if (node.extra) lines.push(`${pad}${shown ? "  " : ""}(notes) ${node.extra}`);
    for (const child of inOrder(node.children)) tell(child, depth + (shown ? 1 : 0));
  };
  for (const root of inOrder(nodes.filter((n) => !n.parent && !n.dropped))) tell(root, 0);
  const links = linksOf(elements, nodes);
  // The label of an arrow that makes no link is still one of the reader's words.
  const linked = new Set(links.map((link) => link.arrow));
  const arrows = new Set(elements.filter((e) => e.type === "arrow" && !linked.has(e.id)).map((e) => e.id));
  lines.push(...read.filter((e) => e.type === "text" && e.text?.trim() && arrows.has(e.containerId)).map((e) => e.text.trim()));
  return [...lines, ...(links.length ? ["Links:", ...links.map((link) => link.line)] : [])].join("\n");
}
