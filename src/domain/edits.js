// An untrusted answer can name only the assistant's unchanged elements in the announced scope.
import { unchangedAssistant } from "./notes.js";
import { UserError } from "./errors.js";

const PALETTE = { black: "#1e1e1e", white: "#ffffff", red: "#e03131", blue: "#1971c2", green: "#2f9e44", yellow: "#f08c00", orange: "#e8590c", purple: "#6741d9", gray: "#868e96" };
const bad = () => { throw new UserError("error.ai.edits"); };

export function editableElements(elements, selectedIds = {}) {
  const live = elements.filter((e) => !e.isDeleted);
  const selected = Object.values(selectedIds).some(Boolean);
  // shortcut: labelled arrows need the editor's curved-path label placement; exclude the pair until supported.
  const labelledArrow = (e) => e.type === "arrow" && e.boundElements?.some((b) => b.type === "text");
  const allowed = new Set(live.filter((e) => !e.locked && !labelledArrow(e) && unchangedAssistant(e) && (!selected || selectedIds[e.id] || selectedIds[e.containerId] || selectedIds[e.frameId])).map((e) => e.id));
  // Restoration of a bound text may resize its container: protect both ends, including missing ones.
  let removed;
  do {
    removed = false;
    for (const e of live) {
      const links = [e.containerId, e.frameId, ...(e.boundElements ?? []).filter((b) => b.type === "text").map((b) => b.id), ...live.filter((child) => child.frameId === e.id).map((child) => child.id)].filter(Boolean);
      if (allowed.has(e.id) && links.some((id) => !allowed.has(id))) {
        allowed.delete(e.id);
        removed = true;
      }
    }
  } while (removed);
  return live.filter((e) => allowed.has(e.id));
}

export const describeForEdit = (elements, selectedIds) => editableElements(elements, selectedIds).map((e, i) => ({ id: `e${i + 1}`, kind: e.type, text: e.type === "text" ? (e.originalText ?? e.text ?? "") : e.type === "frame" ? (e.name ?? "") : "" }));

/** Validate the entire batch before translating short ids. Never silently drop an invalid operation. */
export function readEdits(answer, ids = {}) {
  let result;
  try { result = JSON.parse(answer.replace(/^\s*```json\s*\n([\s\S]*?)\n```\s*$/, "$1")); } catch { bad(); }
  if (!result || typeof result !== "object" || Array.isArray(result) || Object.keys(result).length !== 1) bad();
  if (Object.hasOwn(result, "question")) {
    if (typeof result.question !== "string" || !result.question.trim() || result.question.length > 2000) bad();
    return { question: result.question.trim() };
  }
  if (!Array.isArray(result.ops) || result.ops.length > 50) bad();
  const known = (id) => typeof id === "string" && Object.hasOwn(ids, id) && typeof ids[id] === "string";
  const text = (value) => typeof value === "string" ? value.slice(0, 2000) : bad();
  const ops = result.ops.map((op) => {
    if (!op || typeof op !== "object") bad();
    const fields = { text: ["op", "id", "text"], scale: ["op", "id", "factor"], color: ["op", "id", "color"], add: ["op", "after", "text"] };
    if (!Object.hasOwn(fields, op.op) || Object.keys(op).length !== 3 || !Object.keys(op).every((key) => fields[op.op].includes(key))) bad();
    const target = op.op === "add" ? "after" : "id";
    if (!known(op[target])) bad();
    if (op.op === "text" || op.op === "add") return { op: op.op, [target]: ids[op[target]], text: text(op.text) };
    if (op.op === "scale") {
      if (!Number.isFinite(op.factor) || op.factor < 0.25 || op.factor > 4) bad();
      return { op: "scale", id: ids[op.id], factor: op.factor };
    }
    if (typeof op.color !== "string") bad();
    const color = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i.test(op.color) ? op.color.toLowerCase() : Object.hasOwn(PALETTE, op.color) ? PALETTE[op.color] : bad();
    return { op: "color", id: ids[op.id], color };
  });
  return { ops };
}
