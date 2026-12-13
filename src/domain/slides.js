// A drawing's slides: its frames, in the order one reads them.

const isFrame = (element) => !element.isDeleted && (element.type === "frame" || element.type === "magicframe");

/**
 * The frames in the order one reads them: rows from top to bottom, left to right inside a row. A frame joins the
 * row of the one above when its top is within half the height of that row's first frame.
 */
export function framesInOrder(elements) {
  const rows = [];
  for (const frame of elements.filter(isFrame).sort((a, b) => a.y - b.y || a.x - b.x)) {
    const row = rows.find((r) => Math.abs(frame.y - r.top) < r.height / 2);
    if (row) row.frames.push(frame);
    else rows.push({ top: frame.y, height: frame.height, frames: [frame] });
  }
  return rows.flatMap((row) => row.frames.sort((a, b) => a.x - b.x));
}

/**
 * The frames of a drawing as slides, in that order.
 * `version` changes whenever the frame or something inside it does, so a picture of it can be reused until then.
 * @param {object[]} elements
 * @returns {{ id: string, name: string | null, number: number, version: number, notes: string }[]}
 */
export function slidesOf(elements) {
  const sums = new Map(); // frame id → the versions of what is inside it, in one pass
  for (const e of elements) if (!e.isDeleted && e.frameId) sums.set(e.frameId, (sums.get(e.frameId) ?? 0) + (e.versionNonce ?? 0));
  return framesInOrder(elements).map((frame, i) => ({
    id: frame.id,
    name: frame.name?.trim() || null,
    number: i + 1,
    notes: typeof frame.customData?.notes === "string" ? frame.customData.notes : "", // the speaker's notes travel in the frame
    version: (frame.versionNonce ?? 0) + (sums.get(frame.id) ?? 0),
  }));
}

/**
 * A slide one place earlier or later: the two frames trade places, each taking what is inside it along.
 * Returns the elements unchanged when there is no slide that way.
 * shortcut: frames of very different sizes may overlap after the trade; lay the row out again if people hit it.
 */
export function moveSlide(elements, id, by) {
  const slides = slidesOf(elements);
  const from = slides.findIndex((s) => s.id === id);
  const to = from + by;
  if (from < 0 || to < 0 || to >= slides.length) return elements;
  const [a, b] = [from, to].map((i) => elements.find((e) => e.id === slides[i].id));
  const shifts = new Map([[a.id, { dx: b.x - a.x, dy: b.y - a.y }], [b.id, { dx: a.x - b.x, dy: a.y - b.y }]]);
  // What was drawn on a frame before it existed, or put there by the AI, belongs to no frame: it goes by where it lies.
  const under = (e) => {
    if (e.frameId || isFrame(e)) return undefined;
    const x = e.x + (e.width ?? 0) / 2;
    const y = e.y + (e.height ?? 0) / 2;
    const frame = [a, b].find((f) => x >= f.x && x <= f.x + f.width && y >= f.y && y <= f.y + f.height);
    return frame && shifts.get(frame.id);
  };
  return elements.map((e) => {
    const shift = shifts.get(e.id) ?? shifts.get(e.frameId) ?? under(e);
    return shift ? { ...e, x: e.x + shift.dx, y: e.y + shift.dy, version: (e.version ?? 0) + 1, versionNonce: Math.floor(Math.random() * 2 ** 31), updated: Date.now() } : e;
  });
}
