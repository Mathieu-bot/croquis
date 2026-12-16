// The share and live choice cards are wired by id at startup: one missing leaves the dialog broken.
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { ROOT, read } from "./source.js";

test("every choice card of the share dialog has its elements", () => {
  const html = read(join(ROOT, "index.html"));
  for (const prefix of ["share", "live"]) {
    for (const suffix of ["Mode", "ModeCard", "ModeName", "ModeHelp", "ModeIcon", "Comments", "CommentsCard", "CommentsName", "CommentsHelp"]) {
      assert.match(html, new RegExp(`id="${prefix}${suffix}"`), `${prefix}${suffix} is missing`);
    }
  }
  for (const suffix of ["Expiry", "ExpiryCard", "ExpiryName", "ExpiryHelp"]) {
    assert.match(html, new RegExp(`id="share${suffix}"`), `share${suffix} is missing`);
  }
});
