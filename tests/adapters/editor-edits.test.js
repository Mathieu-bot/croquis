import { test } from "node:test";
import assert from "node:assert/strict";
import { createEditor } from "../../src/adapters/editor.js";
import { byAssistant } from "../../src/domain/notes.js";

const note = (id, extra = {}) => byAssistant({ id, type: "text", text: "before", originalText: "before", x: 0, y: 0, width: 100, height: 20, fontSize: 20, version: 1, ...extra });
async function setup(elements, readOnly = false) {
  const calls = [], restored = [];
  const state = { selectedElementIds: {}, viewModeEnabled: false };
  const api = { getSceneElements: () => elements.filter((e) => !e.isDeleted), getSceneElementsIncludingDeleted: () => elements, getAppState: () => state, updateScene: (change) => { calls.push(change); elements = change.elements; } };
  const libraries = {
    loadFromBlob: async () => ({ elements }), CaptureUpdateAction: { IMMEDIATELY: "now" },
    restoreElements: (es, _, options) => {
      restored.push(options);
      const ids = new Set(es.map((e) => e.id));
      return es.map((e) => ({ ...e, width: e.type === "text" ? Math.max(...e.text.split("\n").map((line) => line.length * 10)) : e.width,
        ...(e.type === "text" && { height: e.text.split("\n").length * e.fontSize * 1.25 }),
        ...(e.frameId && { frameId: ids.has(e.frameId) ? e.frameId : null }),
        ...(e.boundElements && { boundElements: e.boundElements.filter((b) => ids.has(b.id)) }),
        ...(e.startBinding && { startBinding: ids.has(e.startBinding.elementId) ? e.startBinding : null }),
      }));
    },
    convertToExcalidrawElements: (es) => es.map((e, i) => ({ id: `new${i}`, width: 150, height: 30, version: 1, ...e })),
    React: { createElement: (type, props, ...children) => ({ type, props, children }), cloneElement: (e) => e },
    MainMenu: { DefaultItems: {} },
    createRoot: () => ({ render: (tree) => tree?.props.onExcalidrawAPI(api) }), languages: [],
  };
  const editor = createEditor({ libraries: Promise.resolve(libraries), getLanguage: () => "en", getTheme: () => "light" });
  const scene = await editor.parse("{}");
  await editor.mount("test", scene, { readOnly });
  return { editor, calls, restored, state, api, replace: (next) => { elements = next; } };
}

test("edits are one captured update, preserve deleted and user elements, refresh dimensions, mark new assistant state", async () => {
  const user = { ...note("user"), customData: {} }, deleted = note("deleted", { isDeleted: true });
  const { editor, calls, restored } = await setup([note("a"), user, deleted]);
  const scope = editor.readForEdit();
  assert.deepEqual(scope.ids, { e1: "a" });
  editor.applyEdits([{ op: "text", id: "a", text: "after" }, { op: "scale", id: "a", factor: 2 }, { op: "color", id: "a", color: "#abc" }, { op: "add", after: "a", text: "next" }], scope);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].captureUpdate, "now");
  const [a, keptUser, keptDeleted, added] = calls[0].elements;
  assert.deepEqual([a.text, a.originalText, a.fontSize, a.strokeColor, a.version], ["after", "after", 40, "#abc", 2]);
  assert.equal(keptUser, user); assert.equal(keptDeleted, deleted);
  assert.ok(added.x >= Math.max(...calls[0].elements.slice(0, -1).map((e) => e.x + e.width)) + 80);
  assert.equal(added.customData.ai, true);
  assert.equal(restored[0].refreshDimensions, true);
  assert.equal(editor.readForEdit().elements.length, 2);
});

test("a stale scope, protected target or malformed batch cannot change even the valid first target", async () => {
  for (const reason of ["readonly", "view", "locked", "modified", "foreign", "invalid", "deleted", "unmount", "remount"]) {
    const a = note("a");
    const { editor, calls, state, replace } = await setup([a], reason === "readonly");
    const scope = editor.readForEdit();
    if (reason === "view") state.viewModeEnabled = true;
    if (reason === "locked") replace([{ ...a, locked: true }]);
    if (reason === "modified") replace([{ ...a, x: 50 }]);
    if (reason === "deleted") replace([{ ...a, isDeleted: true }]);
    if (reason === "unmount") editor.unmount();
    if (reason === "remount") await editor.mount("other", { elements: [a] });
    const ops = [{ op: "text", id: "a", text: "after" }];
    if (reason === "foreign") ops.push({ op: "color", id: "unknown", color: "red" });
    if (reason === "invalid") ops.push({ op: "delete", id: "a" });
    assert.throws(() => editor.applyEdits(ops, scope), /error.ai.edits/, reason);
    assert.equal(calls.length, 0, reason);
  }
});

test("bound text and container are restored together, but protected bindings refuse the entire batch", async () => {
  const box = byAssistant({ id: "box", type: "rectangle", x: 0, y: 0, width: 100, height: 50, boundElements: [{ id: "label", type: "text" }], version: 1 });
  const label = note("label", { containerId: "box" });
  const { editor, calls, replace } = await setup([box, label]);
  let scope = editor.readForEdit();
  editor.applyEdits([{ op: "scale", id: "box", factor: 2 }], scope);
  assert.equal(calls[0].elements[0].width, 200);
  assert.equal(calls[0].elements[1].fontSize, 40);
  scope = editor.readForEdit();
  replace([box, { ...label, locked: true }]);
  assert.throws(() => editor.applyEdits([{ op: "text", id: "label", text: "new" }], scope), /error.ai.edits/);
  assert.equal(calls.length, 1);
});

test("restoration keeps frame and arrow context without changing unrelated elements", async () => {
  const frame = byAssistant({ id: "frame", type: "frame", name: "Slide", x: 0, y: 0, width: 500, height: 300 });
  const a = note("a", { frameId: "frame" });
  const box = byAssistant({ id: "box", type: "rectangle", x: 0, y: 0, width: 100, height: 100, boundElements: [{ id: "arrow", type: "arrow" }] });
  const arrow = byAssistant({ id: "arrow", type: "arrow", x: 100, y: 50, width: 100, height: 0, points: [[0, 0], [100, 0]], startBinding: { elementId: "box" } });
  const { editor, calls } = await setup([frame, a, box, arrow]);
  const scope = editor.readForEdit();
  editor.applyEdits([{ op: "text", id: "a", text: "after" }, { op: "color", id: "box", color: "red" }, { op: "color", id: "arrow", color: "blue" }], scope);
  assert.equal(calls[0].elements[0], frame);
  assert.equal(calls[0].elements[1].frameId, "frame");
  assert.deepEqual(calls[0].elements[2].boundElements, box.boundElements);
  assert.deepEqual(calls[0].elements[3].startBinding, arrow.startBinding);
});

test("multiline bound labels enlarge their eligible containers before being centred", async () => {
  for (const type of ["rectangle", "ellipse", "diamond"]) {
    const box = byAssistant({ id: "box", type, x: 0, y: 0, width: 100, height: 50, boundElements: [{ id: "label", type: "text" }], version: 1 });
    const { editor, calls } = await setup([box, note("label", { containerId: "box" })]);
    editor.applyEdits([{ op: "text", id: "label", text: Array(10).fill("long line").join("\n") }], editor.readForEdit());
    const [container, label] = calls[0].elements;
    const multiplier = type === "diamond" ? 2 : type === "ellipse" ? Math.SQRT2 : 1;
    assert.ok(container.width >= label.width * multiplier + 10);
    assert.ok(container.height >= label.height * multiplier + 10);
    assert.equal(label.x, container.x + (container.width - label.width) / 2);
    assert.equal(label.y, container.y + (container.height - label.height) / 2);
  }
});

test("added text stays outside even a rotated user shape", async () => {
  const user = { id: "user", type: "rectangle", x: 0, y: 0, width: 100, height: 1000, angle: Math.PI / 4 };
  const { editor, calls } = await setup([note("a"), user]);
  editor.applyEdits([{ op: "add", after: "a", text: "next" }], editor.readForEdit());
  assert.ok(calls[0].elements.at(-1).x >= user.x + user.width / 2 + Math.hypot(user.width, user.height) / 2 + 80);
  assert.equal(calls[0].elements[1], user);
});
