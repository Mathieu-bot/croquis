// Searchable words only: no files, links, comments or deleted elements. Pure.
export function textsOf(json) {
  const drawing = JSON.parse(json);
  if (!Array.isArray(drawing?.elements)) throw new Error("Invalid drawing elements");
  return drawing.elements.filter((e) => e && !e.isDeleted).flatMap((e) => [
    e.type === "text" ? (e.originalText ?? e.text) : undefined,
    e.type === "frame" || e.type === "magicframe" ? e.name : undefined,
    e.customData?.notes,
  ]).filter((text) => typeof text === "string" && text.trim()).join("\n");
}

const normalized = (text) => text.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();
export const matches = (index, query) => normalized(index).includes(normalized(query.trim()));
