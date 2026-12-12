// What the AI assistant reads of a drawing: the reader's own words, in reading order.

const isFrame = (e) => e.type === "frame" || e.type === "magicframe";
const made = (e) => Boolean(e.customData?.ai); // drawn by the assistant: not to be taken for notes
const written = (e) => (e.type === "text" && e.text?.trim()) || (isFrame(e) && e.name?.trim()) || (typeof e.customData?.notes === "string" && e.customData.notes.trim());

/**
 * With a selection, the selected words and nothing else. Without one, everything the reader wrote, or (a drawing
 * made by the assistant alone) everything.
 * @param {object[]} elements   the drawing's elements, without the deleted ones
 * @param {Record<string, boolean>} [selectedIds]
 * @returns {{ text: string, count: number, selected: boolean }}
 */
export function notesOf(elements, selectedIds = {}) {
  const chosen = (e) => selectedIds[e.id] || selectedIds[e.containerId] || selectedIds[e.frameId];
  const selected = elements.some((e) => selectedIds[e.id]);
  let read = elements.filter(selected ? chosen : (e) => !made(e));
  if (!selected && !read.some(written)) read = elements;
  read = read.filter(written).sort((a, b) => a.y - b.y || a.x - b.x); // reading order, not drawing order
  const words = read.flatMap((e) => [
    ...(e.type === "text" && e.text?.trim() ? [e.text.trim()] : []),
    ...(isFrame(e) && e.name?.trim() ? [`[${e.name.trim()}]`] : []),
    ...(typeof e.customData?.notes === "string" && e.customData.notes.trim() ? [`(notes) ${e.customData.notes.trim()}`] : []),
  ]);
  return { text: words.join("\n").slice(0, 60_000), count: words.length, selected };
}
