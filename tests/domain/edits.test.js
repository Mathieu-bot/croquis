import { test } from "node:test";
import assert from "node:assert/strict";
import fc from "fast-check";
import { byAssistant } from "../../src/domain/notes.js";
import { editableElements, describeForEdit, readEdits } from "../../src/domain/edits.js";

const text = (id, extra = {}) => byAssistant({ id, type: "text", text: "hello", originalText: "hello", x: 0, y: 0, width: 100, height: 20, version: 1, ...extra });
const ids = { e1: "real-a", e2: "real-b" };
const read = (ops) => readEdits(JSON.stringify({ ops }), ids);

test("only unchanged assistant elements in the selection, with short ids and no comments or notes", () => {
  const a = text("real-a", { customData: { notes: "private", comments: "private" } });
  const b = text("real-b");
  const user = { ...text("user"), customData: {} };
  const changed = { ...text("changed"), x: 2 };
  const legacy = { ...text("legacy"), customData: { ai: true, said: "hello" } };
  const all = [a, b, user, changed, legacy, text("locked", { locked: true }), text("gone", { isDeleted: true })];
  assert.deepEqual(describeForEdit(all, {}), [{ id: "e1", kind: "text", text: "hello" }, { id: "e2", kind: "text", text: "hello" }]);
  assert.deepEqual(editableElements(all, { "real-b": true }).map((e) => e.id), ["real-b"]);
  assert.deepEqual(describeForEdit(all, { user: true }), []);
  for (const patch of [{ text: "mine" }, { strokeColor: "red" }, { width: 5 }, { customData: { ai: true, said: "hello" } }]) assert.deepEqual(editableElements([{ ...b, ...patch }]), []);
  assert.equal(editableElements([{ ...b, version: 2, versionNonce: 3, updated: 9, index: "a1" }]).length, 1);
});

test("an assistant element stays retouchable after the editor emptied its bindings on load", () => {
  // Excalidraw rewrites the empty bindings it saved as null into an empty list; the drawing itself is unchanged.
  const arrow = byAssistant({ id: "arrow", type: "arrow", points: [[0, 0], [10, 0]], x: 0, y: 0, width: 10, height: 0, boundElements: null });
  assert.deepEqual(editableElements([{ ...arrow, boundElements: [] }, text("label")]).map((e) => e.id), ["arrow", "label"]);
});

test("bound text follows selected shapes, but a protected bound element protects its whole pair", () => {
  const box = byAssistant({ id: "box", type: "rectangle", boundElements: [{ id: "label", type: "text" }] });
  const label = text("label", { containerId: "box" });
  assert.deepEqual(editableElements([box, label], { box: true }).map((e) => e.id), ["box", "label"]);
  assert.deepEqual(editableElements([box, label], { label: true }), []);
  assert.deepEqual(editableElements([box, { ...label, locked: true }]), []);
  assert.deepEqual(editableElements([box, { ...label, customData: {} }]), []);
  assert.deepEqual(editableElements([box]), []);
  const arrow = byAssistant({ id: "arrow", type: "arrow", boundElements: [{ id: "arrowLabel", type: "text" }] });
  assert.deepEqual(editableElements([arrow, text("arrowLabel", { containerId: "arrow" })]), []);
  const frame = byAssistant({ id: "frame", type: "frame", name: "Title", customData: { notes: "private" } });
  assert.deepEqual(describeForEdit([frame, text("child", { frameId: "frame" })], { frame: true }), [{ id: "e1", kind: "frame", text: "Title" }, { id: "e2", kind: "text", text: "hello" }]);
  const child = text("child", { frameId: "frame" });
  assert.deepEqual(editableElements([frame, { ...child, customData: {} }]), []);
  const nested = byAssistant({ id: "nested", type: "frame", frameId: "frame", name: "Nested" });
  assert.deepEqual(editableElements([child, frame, nested, { ...text("private", { frameId: "nested" }), customData: {} }]), []);
  assert.deepEqual(describeForEdit([text("empty", { text: "stale wrapped text", originalText: "" })]), [{ id: "e1", kind: "text", text: "" }]);
});

test("strict JSON, allowlisted operations, real ids, limits and one question", () => {
  assert.deepEqual(read([{ op: "text", id: "e1", text: "x".repeat(2001) }, { op: "scale", id: "e2", factor: 0.25 }, { op: "scale", id: "e1", factor: 4 }, { op: "color", id: "e1", color: "#AbC" }, { op: "color", id: "e2", color: "blue" }, { op: "add", after: "e1", text: "next" }]), { ops: [{ op: "text", id: "real-a", text: "x".repeat(2000) }, { op: "scale", id: "real-b", factor: 0.25 }, { op: "scale", id: "real-a", factor: 4 }, { op: "color", id: "real-a", color: "#abc" }, { op: "color", id: "real-b", color: "#1971c2" }, { op: "add", after: "real-a", text: "next" }] });
  assert.deepEqual(readEdits('```json\n{"question":"Which colour?"}\n```', ids), { question: "Which colour?" });
  assert.deepEqual(readEdits(JSON.stringify({ question: "q".repeat(2000) }), ids), { question: "q".repeat(2000) });
  assert.throws(() => readEdits(JSON.stringify({ question: "q".repeat(2001) }), ids), /error.ai.edits/);
  assert.throws(() => readEdits('{"ops":[{"op":"text","id":"e1","text":"x"}]}', { e1: 5 }), /error.ai.edits/);
  assert.throws(() => readEdits('[{"question":"q"}]', ids), /error.ai.edits/);
  assert.equal(read(Array.from({ length: 50 }, () => ({ op: "text", id: "e1", text: "" }))).ops.length, 50);
  for (const answer of [null, "bad", "null", "[]", "{}", '{"question":""}', '{"question":5}', '{"question":"q","ops":[]}', '{"ops":[],"extra":1}', JSON.stringify({ ops: Array(51).fill({ op: "text", id: "e1", text: "x" }) })]) assert.throws(() => readEdits(answer, ids), /error.ai.edits/);
  for (const op of [null, { op: "delete", id: "e1" }, { op: "delete", id: "e1", text: "x" }, { op: "text", id: "real-a", text: "x" }, { op: "text", id: "toString", text: "x" }, { op: "text", id: "e1", text: 3 }, { op: "text", id: "e1", text: "x", isDeleted: true }, { op: "scale", id: "e1", factor: 0.24 }, { op: "scale", id: "e1", factor: 4.01 }, { op: "scale", id: "e1", factor: "2" }, { op: "color", id: "e1", color: "url(evil)" }, { op: "add", after: "unknown", text: "x" }]) assert.throws(() => read([{ op: "text", id: "e1", text: "valid first" }, op]), /error.ai.edits/);
});

test("arbitrary answers can neither escape the allowlist nor delete anything", () => {
  fc.assert(fc.property(fc.oneof(fc.jsonValue(), fc.string()), (answer) => {
    try {
      const result = readEdits(typeof answer === "string" ? answer : JSON.stringify(answer), ids);
      for (const op of result.ops ?? []) {
        assert.ok(["text", "scale", "color", "add"].includes(op.op));
        assert.ok(Object.values(ids).includes(op.id ?? op.after));
        assert.ok(!Object.hasOwn(op, "isDeleted"));
      }
    } catch (err) { assert.match(err.message, /error.ai.edits/); }
  }), { numRuns: 500 });
  fc.assert(fc.property(fc.string(), fc.constantFrom("text", "scale", "color", "add", "delete"), (id, op) => {
    const answer = JSON.stringify({ ops: [{ op, id, after: id, text: "x", factor: 2, color: "red" }] });
    assert.throws(() => readEdits(answer, ids), /error.ai.edits/);
  }));
  fc.assert(fc.property(fc.array(fc.boolean(), { minLength: 1, maxLength: 30 }), (assistant) => {
    const elements = assistant.map((yes, i) => yes ? text(`id${i}`) : { ...text(`id${i}`), customData: {} });
    const selected = Object.fromEntries(elements.filter((_, i) => i % 2 === 0).map((e) => [e.id, true]));
    const eligible = editableElements(elements, selected);
    assert.ok(eligible.every((e) => e.customData.ai && selected[e.id]));
  }));
  const operation = fc.oneof(
    fc.record({ op: fc.constant("text"), id: fc.constantFrom("e1", "e2"), text: fc.string() }),
    fc.record({ op: fc.constant("add"), after: fc.constantFrom("e1", "e2"), text: fc.string() }),
    fc.record({ op: fc.constant("scale"), id: fc.constantFrom("e1", "e2"), factor: fc.double({ min: 0.25, max: 4, noNaN: true }) }),
    fc.record({ op: fc.constant("color"), id: fc.constantFrom("e1", "e2"), color: fc.constant("blue") }),
  );
  fc.assert(fc.property(fc.array(operation, { maxLength: 50 }), (ops) => {
    const result = read(ops);
    assert.equal(result.ops.length, ops.length);
    assert.ok(result.ops.every((op) => Object.values(ids).includes(op.id ?? op.after) && op.op !== "delete"));
    const outside = { ...ops[0], op: "text", id: "user", text: "x" };
    assert.throws(() => read([...ops, outside]), /error.ai.edits/);
  }));
});
