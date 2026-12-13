import { test } from "node:test";
import assert from "node:assert/strict";
import { buildZip, crc32 } from "../../src/adapters/zip.js";
import { buildPptx } from "../../src/adapters/pptx.js";

// A reader of the central directory, to check what a real reader will find.
function readZip(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
  const end = bytes.length - 22;
  assert.equal(view.getUint32(end, true), 0x06054b50);
  const count = view.getUint16(end + 10, true);
  let at = view.getUint32(end + 16, true);
  const files = new Map();
  for (let i = 0; i < count; i++) {
    assert.equal(view.getUint32(at, true), 0x02014b50);
    const [crc, size, nameLength, local] = [view.getUint32(at + 16, true), view.getUint32(at + 24, true), view.getUint16(at + 28, true), view.getUint32(at + 42, true)];
    const name = new TextDecoder().decode(bytes.subarray(at + 46, at + 46 + nameLength));
    assert.equal(view.getUint32(local, true), 0x04034b50);
    const start = local + 30 + view.getUint16(local + 26, true);
    const data = bytes.subarray(start, start + size);
    assert.equal(crc32(data), crc, name);
    files.set(name, data);
    at += 46 + nameLength;
  }
  return files;
}
const text = (bytes) => new TextDecoder().decode(bytes);

test("crc32 gives the known value", () => assert.equal(crc32(new TextEncoder().encode("123456789")), 0xcbf43926));

test("a zip keeps names, order and bytes", () => {
  const jpeg = Uint8Array.of(0xff, 0xd8, 1, 2, 0xff, 0xd9);
  const files = readZip(buildZip([{ name: "b.txt", data: "héllo" }, { name: "dir/a.bin", data: jpeg }]));
  assert.deepEqual([...files.keys()], ["b.txt", "dir/a.bin"]);
  assert.equal(text(files.get("b.txt")), "héllo");
  assert.deepEqual([...files.get("dir/a.bin")], [...jpeg]);
});

const picture = (n) => ({ jpeg: Uint8Array.of(0xff, 0xd8, n, 0xff, 0xd9), width: 1600, height: 900 });

test("a presentation has its required parts, and every relationship points at a part that exists", () => {
  const files = readZip(buildPptx([{ ...picture(1), notes: "Say hello" }, picture(2)]));
  for (const name of ["[Content_Types].xml", "_rels/.rels", "ppt/presentation.xml", "ppt/slides/slide1.xml", "ppt/slides/slide2.xml", "ppt/media/image1.jpg", "ppt/media/image2.jpg", "ppt/notesSlides/notesSlide1.xml"]) assert.ok(files.has(name), name);
  assert.ok(!files.has("ppt/notesSlides/notesSlide2.xml")); // no notes, no notes page
  for (const [name, data] of files) {
    if (!name.endsWith(".rels")) continue;
    const base = name.replace("_rels/", "").replace(/\.rels$/, "").split("/").slice(0, -1);
    for (const [, target] of text(data).matchAll(/Target="([^"]+)"/g)) {
      const path = [...base];
      for (const part of target.split("/")) (part === ".." ? path.pop() : path.push(part));
      assert.ok(files.has(path.join("/")), `${name} -> ${target}`);
    }
  }
  const types = text(files.get("[Content_Types].xml"));
  for (const name of files.keys()) if (name.endsWith(".xml") && name !== "[Content_Types].xml") assert.ok(types.includes(`PartName="/${name}"`) || !name.startsWith("ppt/") || name.includes("_rels"), name);
  assert.match(text(files.get("ppt/presentation.xml")), /cx="12192000" cy="6858000"/); // the shape of the first picture
});

test("notes are escaped, and the pictures are intact", () => {
  const files = readZip(buildPptx([{ ...picture(7), notes: "a < b & \"c\"\nsecond line" }]));
  const notes = text(files.get("ppt/notesSlides/notesSlide1.xml"));
  assert.ok(notes.includes("a &lt; b &amp; &quot;c&quot;") && notes.includes("second line"));
  assert.deepEqual([...files.get("ppt/media/image1.jpg")], [0xff, 0xd8, 7, 0xff, 0xd9]);
});

test("a slide of another shape keeps it, centred, instead of being stretched", () => {
  const files = readZip(buildPptx([{ ...picture(1), width: 1600, height: 900 }, { ...picture(2), width: 900, height: 900 }, { ...picture(3), width: 3200, height: 900 }]));
  const placed = (n) => text(files.get(`ppt/slides/slide${n}.xml`)).match(/<a:off x="(\d+)" y="(\d+)"\/><a:ext cx="(\d+)" cy="(\d+)"\/>/).slice(1).map(Number);
  assert.deepEqual(placed(1), [0, 0, 12192000, 6858000]);
  assert.deepEqual(placed(2), [2667000, 0, 6858000, 6858000]);
  assert.deepEqual(placed(3), [0, 1714500, 12192000, 3429000]);
});

test("the bands around a slide of another shape take the drawing's background", () => {
  const files = readZip(buildPptx([{ ...picture(1), background: "#1e1e2e" }, { ...picture(2), background: "transparent" }]));
  assert.match(text(files.get("ppt/slides/slide1.xml")), /<p:cSld><p:bg><p:bgPr><a:solidFill><a:srgbClr val="1e1e2e"\/>/);
  assert.doesNotMatch(text(files.get("ppt/slides/slide2.xml")), /<p:bg>/);
});
