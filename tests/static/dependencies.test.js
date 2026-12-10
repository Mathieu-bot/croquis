// The dependency rule of docs/06-architecture.md: an import may only point inward.
import { test } from "node:test";
import assert from "node:assert/strict";
import { dirname, resolve } from "node:path";
import { ROOT, sourceFiles, read, rel, withoutComments } from "./source.js";

const MAY_IMPORT = {
  domain: [],
  ports: [],
  app: ["domain", "ports"],
  adapters: ["domain", "ports"],
  ui: ["domain", "app", "ports"],
};

// "src/app/x.js" -> "app"; src/main.js -> "main"
const layerOf = (path) => rel(path).split("/")[1].replace(/\.js$/, "");

export function importsOf(code) {
  const specifiers = [];
  for (const m of withoutComments(code).matchAll(/\bimport\s*(?:[\w*{}\s,]+from\s*)?\(?\s*["'`]([^"'`]+)["'`]/g)) specifiers.push(m[1]);
  return specifiers;
}

export function violations(files) {
  const found = [];
  for (const [file, code] of files) {
    const layer = layerOf(file);
    if (layer === "main") continue; // the composition root wires everything
    for (const spec of importsOf(code)) {
      if (/^https?:/.test(spec)) {
        if (layer !== "adapters") found.push(`${rel(file)} loads ${spec}: only adapters reach the network`);
        continue;
      }
      const target = resolve(dirname(file), spec);
      if (!target.startsWith(`${ROOT}src/`)) {
        found.push(`${rel(file)} imports ${spec}, outside src/`);
        continue;
      }
      const to = layerOf(target);
      if (to !== layer && !MAY_IMPORT[layer].includes(to)) found.push(`${rel(file)} (${layer}) imports ${rel(target)} (${to})`);
    }
  }
  return found;
}

test("every import under src/ points inward", () => {
  const files = sourceFiles().map((f) => [f, read(f)]);
  assert.ok(files.length > 10, "the source files were found");
  assert.deepEqual(violations(files), []);
});

test("the check catches forbidden imports (static, dynamic, network) and ignores comments", () => {
  const at = (path) => `${ROOT}${path}`;
  const found = violations([
    [at("src/domain/x.js"), 'import { a } from "../ports/storage.js";'],
    [at("src/app/x.js"), 'const m = await import("../ui/home.js");\n// import { b } from "../ui/home.js";'],
    [at("src/ui/x.js"), 'import "https://esm.sh/react@19.3.1";\n/** @param {import("../adapters/editor.js").X} y */'],
    [at("src/app/y.js"), 'import { c } from "../domain/paths.js";\nimport { d } from "./workspace.js";'],
  ]);
  assert.equal(found.length, 3, found.join("\n"));
});
