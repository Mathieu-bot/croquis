// Local server for sharing: the app's files plus the real Pages Functions, on a SQLite stand-in for D1.
//   node scripts/dev.mjs [port]     then http://127.0.0.1:8137
// /dev/ticket?login=name&id=1 hands out an identity ticket, since GitHub sign-in needs the app secret.
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { handleSpaces } from "../functions/_lib/spaces.js";
import { signTicket } from "../functions/_lib/ticket.js";
import { createD1 } from "../tests/fakes/d1.js";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".webmanifest": "application/manifest+json", ".png": "image/png", ".svg": "image/svg+xml" };
const env = { DB: createD1(), TICKET_SECRET: crypto.randomUUID() };

async function answer(req, url) {
  if (url.pathname.startsWith("/api/spaces")) {
    const body = ["GET", "HEAD"].includes(req.method) ? undefined : Buffer.concat(await Array.fromAsync(req));
    return handleSpaces({ request: new Request(url, { method: req.method, headers: req.headers, body }), env });
  }
  if (url.pathname === "/dev/ticket") {
    return new Response(await signTicket(env.TICKET_SECRET, { id: Number(url.searchParams.get("id") ?? 1), login: url.searchParams.get("login") ?? "dev" }));
  }
  const path = decodeURIComponent(url.pathname);
  if (path.split("/").some((part) => part.startsWith("."))) return new Response(null, { status: 404 });
  try {
    const file = join(ROOT, path.endsWith("/") ? `${path}index.html` : path);
    return new Response(await readFile(file), { headers: { "Content-Type": TYPES[extname(file)] ?? "application/octet-stream", "Cache-Control": "no-store" } });
  } catch {
    return new Response(null, { status: 404 });
  }
}

const port = Number(process.argv[2] ?? 8137);
createServer(async (req, res) => {
  const reply = await answer(req, new URL(req.url, `http://${req.headers.host}`));
  res.writeHead(reply.status, Object.fromEntries(reply.headers));
  res.end(Buffer.from(await reply.arrayBuffer()));
}).listen(port, "127.0.0.1", () => console.log(`http://127.0.0.1:${port}`));
