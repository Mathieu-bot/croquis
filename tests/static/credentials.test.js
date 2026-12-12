// F8: a credential goes only to its owner, in a header, never to a URL or a log.
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { sourceFiles, read, rel, withoutComments, ROOT } from "./source.js";

const code = sourceFiles().map((path) => ({ file: rel(path), text: withoutComments(read(path)) }));

test("only the GitHub request module and the AI module build an Authorization header", () => {
  const building = code.filter(({ text }) => /Authorization/.test(text)).map(({ file }) => file);
  assert.deepEqual(building, ["src/adapters/ai.js", "src/adapters/github-api.js"]); // ai.js: the user's own key, to the provider alone
});

test("only the GitHub modules touch the session tokens", () => {
  const touching = code.filter(({ text }) => /access_?token|refresh_?token|accessToken\(/i.test(text)).map(({ file }) => file).sort();
  assert.deepEqual(touching, ["src/adapters/github-session.js", "src/main.js"]);
  // main.js only hands the token getter to the request module, it never reads a token itself.
  const main = code.find(({ file }) => file === "src/main.js").text;
  assert.match(main, /createGitHubApi\(\(\) => session\.accessToken\(\)\)/);
  assert.equal(main.match(/accessToken/g).length, 1);
});

test("no token appears in a URL or a console call", () => {
  for (const { file, text } of code) {
    assert.ok(!/[?&](access_token|refresh_token|token)=/.test(text), `${file}: token in a URL`);
    assert.ok(!/console\.\w+\([^)]*(token|session)/i.test(text), `${file}: token in a log`);
  }
});

test("the app secret lives only on the server, read from its environment", () => {
  for (const { file, text } of code) assert.ok(!/client_secret|CLIENT_SECRET/.test(text), `${file}: app secret in the page`);
  const server = read(join(ROOT, "functions/api/github/token.js"));
  assert.match(server, /client_secret: env\.GITHUB_CLIENT_SECRET/);
  assert.ok(!/console\./.test(server), "the server logs nothing");
});

test("only the server client talks to the spaces API", () => {
  const talking = code.filter(({ text }) => text.includes("/api/spaces")).map(({ file }) => file);
  assert.deepEqual(talking, ["src/adapters/server-client.js"]);
});

test("only the statistics adapter sends a usage report", () => {
  assert.deepEqual(code.filter(({ text }) => text.includes("/api/stats")).map(({ file }) => file), ["src/adapters/usage-stats.js"]);
});
