import { test } from "node:test";
import assert from "node:assert/strict";
import { toBase64 } from "../github.js";

test("toBase64 encodes UTF-8 text", () => {
  assert.equal(toBase64("é💡"), Buffer.from("é💡", "utf8").toString("base64"));
  const big = "à".repeat(100000);
  assert.equal(toBase64(big), Buffer.from(big, "utf8").toString("base64"));
});
