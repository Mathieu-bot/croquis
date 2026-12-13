// The picture of a drawing saved from the home page: a file that must look right on its own.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createEditor } from "../../src/adapters/editor.js";

const scene = (elements) => JSON.stringify({ elements, appState: { viewBackgroundColor: "#123456" }, files: {} });

test("an exported picture carries the drawing's fonts and its background", async (t) => {
  const asked = [];
  const libraries = Promise.resolve({
    loadFromBlob: async (blob) => JSON.parse(await blob.text()),
    exportScene: async (options) => (asked.push(options), options.type === "svg" ? { setAttribute() {} } : new Blob(["png"], { type: "image/png" })),
  });
  globalThis.XMLSerializer = class { serializeToString() { return "<svg/>"; } };
  t.after(() => delete globalThis.XMLSerializer);
  const editor = createEditor({ libraries });
  const json = scene([{ id: "a" }, { id: "b", isDeleted: true }]);

  const svg = await editor.exportPicture(json, "svg");
  assert.deepEqual([svg.type, await svg.text()], ["image/svg+xml", "<svg/>"]);
  assert.equal((await editor.exportPicture(json, "png")).type, "image/png");
  for (const { data, config } of asked) {
    assert.deepEqual(data.elements.map((e) => e.id), ["a"]);
    assert.equal(config.canvasBackgroundColor, "#123456");
    assert.ok(!config.skipInliningFonts);
  }
  assert.equal(asked[1].config.scale, 2);
});

test("a drawing with nothing on it says so instead of saving a blank file", async () => {
  const libraries = Promise.resolve({ loadFromBlob: async (blob) => JSON.parse(await blob.text()), exportScene: async () => assert.fail("nothing to draw") });
  await assert.rejects(createEditor({ libraries }).exportPicture(scene([{ id: "b", isDeleted: true }]), "png"), /error\.emptyExport/);
});
