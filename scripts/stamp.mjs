// Stamps index.html with the content hash of every module (`npm run stamp`, after changing any file
// under src/). Each module is loaded as /src/x.js?v=<hash> through an import map, so the browser can
// keep it forever (_headers) and still gets the new file the moment its content changes.
// tests/static checks index.html is stamped.
import { createHash } from "node:crypto";
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const START = "<!-- modules: written by npm run stamp -->";
const END = "<!-- /modules -->";

const sourceFiles = (dir) =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? sourceFiles(join(dir, e.name)) : e.name.endsWith(".js") ? [join(dir, e.name)] : [],
  );
const hash = (data, encoding) => createHash("sha256").update(data).digest(encoding);

/** index.html as it must be for the current sources. */
export function stampedHtml(html = readFileSync(join(ROOT, "index.html"), "utf8")) {
  const versioned = Object.fromEntries(
    sourceFiles(join(ROOT, "src"))
      .map((path) => `/${relative(ROOT, path)}`)
      .sort((a, b) => (a === "/src/main.js" ? -1 : b === "/src/main.js" ? 1 : a.localeCompare(b)))
      .map((url) => [url, `${url}?v=${hash(readFileSync(join(ROOT, url)), "hex").slice(0, 12)}`]),
  );
  const importMap = `\n${JSON.stringify({ imports: versioned }, null, 2)}\n`;
  const block = [
    START,
    `  <script type="importmap">${importMap}</script>`,
    ...Object.values(versioned).map((url) => `  <link rel="modulepreload" href="${url}">`),
    `  ${END}`,
  ].join("\n");
  const before = html.indexOf(START);
  const after = html.indexOf(END) + END.length;
  if (before < 0 || after < END.length) throw new Error(`index.html needs the markers ${START} and ${END}`);
  return (html.slice(0, before) + block + html.slice(after))
    // An inline import map runs only if the Content-Security-Policy names its hash.
    .replace(/script-src 'self' https:\/\/esm\.sh[^;]*;/, `script-src 'self' https://esm.sh 'sha256-${hash(importMap, "base64")}';`)
    .replace(/<script type="module" src="[^"]*"><\/script>/, `<script type="module" src="${versioned["/src/main.js"]}"></script>`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  writeFileSync(join(ROOT, "index.html"), stampedHtml());
  console.log("index.html stamped");
}
