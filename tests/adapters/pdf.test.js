import { test } from "node:test";
import assert from "node:assert/strict";
import { buildPdf } from "../../src/adapters/pdf.js";

const latin = (bytes) => Array.from(bytes, (b) => String.fromCharCode(b)).join("");

test("a PDF of pictures: its table points at every object, and the pictures come through untouched", () => {
  const first = Uint8Array.of(0xff, 0xd8, 1, 2, 3, 0xff, 0xd9);
  const second = Uint8Array.of(0xff, 0xd8, 9, 9, 0xff, 0xd9);
  const pdf = latin(buildPdf([{ jpeg: first, width: 1600, height: 900 }, { jpeg: second, width: 800, height: 800 }]));
  assert.ok(pdf.startsWith("%PDF-1.4"));
  assert.ok(pdf.endsWith("%%EOF\n"));
  assert.match(pdf, /\/Count 2 /);
  assert.match(pdf, /\/MediaBox \[0 0 960 540\]/); // the first picture's shape
  assert.match(pdf, /\/MediaBox \[0 0 960 960\]/);
  assert.ok(pdf.includes(latin(first)) && pdf.includes(latin(second)));

  const [, size] = pdf.match(/xref\n0 (\d+)\n/);
  const offsets = [...pdf.slice(pdf.indexOf("xref")).matchAll(/(\d{10}) 00000 n /g)].map((m) => Number(m[1]));
  assert.equal(offsets.length, Number(size) - 1);
  offsets.forEach((offset, i) => assert.ok(pdf.startsWith(`${i + 1} 0 obj`, offset), `object ${i + 1}`));
  assert.equal(Number(pdf.match(/startxref\n(\d+)/)[1]), pdf.indexOf("xref\n0 "));
});

test("no page, no trouble", () => assert.match(latin(buildPdf([])), /\/Count 0 /));
