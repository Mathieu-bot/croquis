// Pinned versions and the Content-Security-Policy (docs/06-architecture.md, version policy).
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { ROOT, sourceFiles, read, rel } from "./source.js";

// Every esm.sh URL, with ${NAME} replaced by the value of `const NAME = "..."` in the same file.
function esmUrls() {
  const urls = [];
  for (const file of [...sourceFiles(), join(ROOT, "index.html")]) {
    const code = read(file);
    const constants = Object.fromEntries([...code.matchAll(/const (\w+) = "([^"]+)"/g)].map((m) => [m[1], m[2]]));
    for (const [url] of code.matchAll(/https:\/\/esm\.sh\/[^"'`)\s]+/g)) {
      urls.push({ file: rel(file), url: url.replace(/\$\{(\w+)\}/g, (_, name) => constants[name] ?? `\${${name}}`) });
    }
  }
  return urls;
}

// "@excalidraw/excalidraw@0.18.0-02fbf77/dist" and "deps=react@18.3.1,react-dom@18.3.1" -> [name, version] pairs
const packagesIn = (url) => [...url.matchAll(/(@?[a-z][\w.-]*(?:\/[a-z][\w.-]*)?)@([^/?,&]+)/g)].map((m) => [m[1].replace(/^\/|^=/, ""), m[2]]);

test("every esm.sh URL names exact versions", () => {
  const urls = esmUrls();
  assert.ok(urls.length >= 4, "the esm.sh URLs were found");
  for (const { file, url } of urls) {
    const packages = packagesIn(url.replace(/^https:\/\/esm\.sh\//, ""));
    assert.ok(packages.length, `${file}: ${url} names no version`);
    for (const [name, version] of packages) assert.match(version, /^\d+\.\d+\.\d+(-[0-9a-z]+)?$/, `${file}: ${name}@${version} is not an exact version`);
  }
});

test("one version per package across the page", () => {
  const versions = new Map();
  for (const { file, url } of esmUrls()) {
    for (const [name, version] of packagesIn(url.replace(/^https:\/\/esm\.sh\//, ""))) {
      if (!versions.has(name)) versions.set(name, new Set());
      versions.get(name).add(`${version} (${file})`);
    }
  }
  for (const [name, seen] of versions) assert.equal(new Set([...seen].map((v) => v.split(" ")[0])).size, 1, `${name}: ${[...seen].join(", ")}`);
});

test("the Content-Security-Policy allows only this site, esm.sh, the GitHub API, GitHub profile pictures, the library catalog the five AI providers and Cloudflare's page counter", () => {
  const csp = read(join(ROOT, "index.html")).match(/http-equiv="Content-Security-Policy" content="([^"]+)"/)[1];
  const hosts = new Set(csp.split(/[\s;]+/).filter((s) => /^https?:/.test(s)));
  assert.deepEqual([...hosts].sort(), ["https://api.anthropic.com", "https://api.deepseek.com", "https://api.github.com", "https://api.openai.com", "https://avatars.githubusercontent.com", "https://cloudflareinsights.com", "https://esm.sh", "https://generativelanguage.googleapis.com", "https://libraries.excalidraw.com", "https://openrouter.ai", "https://static.cloudflareinsights.com"]);
  assert.match(csp, /img-src 'self' data: blob: https:\/\/avatars\.githubusercontent\.com;/, "profile pictures are images only");
  assert.match(csp, /connect-src 'self' https:\/\/api\.github\.com https:\/\/esm\.sh https:\/\/libraries\.excalidraw\.com https:\/\/api\.anthropic\.com https:\/\/api\.openai\.com https:\/\/api\.deepseek\.com https:\/\/generativelanguage\.googleapis\.com https:\/\/openrouter\.ai https:\/\/cloudflareinsights\.com wss:\/\/skizz-live\.hei-tafita-2\.workers\.dev;/, "the page talks only to its own server, GitHub, esm.sh, the library catalog, the AI providers and the live relay");
  assert.ok(!/'unsafe-eval'|\*/.test(csp), "no eval, no wildcard");
  assert.match(csp, /script-src 'self' https:\/\/esm\.sh https:\/\/static\.cloudflareinsights\.com 'sha256-[A-Za-z0-9+/]+=*';/, "scripts: this site, esm.sh, Cloudflare's counter and the import map's hash only");
});

test("index.html is stamped with the current hash of every module (run npm run stamp)", async () => {
  const { stampedHtml } = await import("../../scripts/stamp.mjs");
  const html = read(join(ROOT, "index.html"));
  assert.ok(html === stampedHtml(html), "index.html is out of date: run npm run stamp");
  const preloaded = [...html.matchAll(/<link rel="modulepreload" href="\/([^"?]+)\?v=[0-9a-f]{12}">/g)].map((m) => m[1]).sort();
  assert.deepEqual(preloaded, sourceFiles().map(rel).sort(), "every module is preloaded, at a versioned address");
});

test("the page keeps no inline style, and links every stylesheet once at a versioned address", () => {
  const html = read(join(ROOT, "index.html"));
  assert.doesNotMatch(html, /<style[\s>]/, "styles live in src/styles");
  const linked = [...html.matchAll(/<link rel="stylesheet" href="\/(src\/[^"?]+\.css)\?v=[0-9a-f]{12}">/g)].map((m) => m[1]);
  assert.equal(new Set(linked).size, linked.length, "no stylesheet linked twice");
  assert.deepEqual(linked.slice().sort(), ["base", "comments", "dialog", "editor", "home", "login", "present"].map((n) => `src/styles/${n}.css`));
});
