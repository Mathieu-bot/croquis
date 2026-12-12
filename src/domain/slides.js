// A drawing's slides: its frames, in the order one reads them.

const isFrame = (element) => !element.isDeleted && (element.type === "frame" || element.type === "magicframe");

/**
 * The frames of a drawing as slides: rows from top to bottom, left to right inside a row. A frame joins the
 * row of the one above when its top is within half the height of that row's first frame.
 * `version` changes whenever the frame or something inside it does, so a picture of it can be reused until then.
 * @param {object[]} elements
 * @returns {{ id: string, name: string | null, number: number, version: number, notes: string }[]}
 */
export function slidesOf(elements) {
  const frames = elements.filter(isFrame).sort((a, b) => a.y - b.y || a.x - b.x);
  const rows = [];
  for (const frame of frames) {
    const row = rows.find((r) => Math.abs(frame.y - r.top) < r.height / 2);
    if (row) row.frames.push(frame);
    else rows.push({ top: frame.y, height: frame.height, frames: [frame] });
  }
  const sums = new Map(); // frame id → the versions of what is inside it, in one pass
  for (const e of elements) if (!e.isDeleted && e.frameId) sums.set(e.frameId, (sums.get(e.frameId) ?? 0) + (e.versionNonce ?? 0));
  return rows.flatMap((row) => row.frames.sort((a, b) => a.x - b.x)).map((frame, i) => ({
    id: frame.id,
    name: frame.name?.trim() || null,
    number: i + 1,
    notes: typeof frame.customData?.notes === "string" ? frame.customData.notes : "", // the speaker's notes travel in the frame
    version: (frame.versionNonce ?? 0) + (sums.get(frame.id) ?? 0),
  }));
}
