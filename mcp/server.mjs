#!/usr/bin/env node
// Skizz for AI assistants: a Model Context Protocol server over stdio (one JSON message per line).
// It reads and writes the drawings repository with the person's own GitHub token, on their machine; nothing else is contacted.
import { createInterface } from "node:readline";
import { pathToFileURL } from "node:url";
import { createRepo } from "./github.mjs";
import { createTools } from "./tools.mjs";

const SUPPORTED = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];

/** The answer to one message, or null when none is due (a notification). */
export function createServer({ tools, name = "skizz", version = "0.1.0" }) {
  const fail = (id, code, message) => ({ jsonrpc: "2.0", id, error: { code, message } });
  return async function handle(message) {
    if (Array.isArray(message)) return fail(null, -32600, "Batches are not supported"); // MCP does not use them
    if (message?.jsonrpc !== "2.0" || typeof message.method !== "string") return message?.id === undefined ? null : fail(message.id, -32600, "Invalid request");
    if (message.id === undefined) return null; // a notification, such as notifications/initialized
    const { id, method, params } = message;
    if (method === "initialize") {
      const wanted = params?.protocolVersion;
      return { jsonrpc: "2.0", id, result: { protocolVersion: SUPPORTED.includes(wanted) ? wanted : SUPPORTED[0], capabilities: { tools: {} }, serverInfo: { name, version } } };
    }
    if (method === "ping") return { jsonrpc: "2.0", id, result: {} };
    if (method === "tools/list") return { jsonrpc: "2.0", id, result: { tools: tools.definitions } };
    if (method === "tools/call") {
      const result = await tools.call(params?.name, params?.arguments);
      return result ? { jsonrpc: "2.0", id, result } : fail(id, -32602, `Unknown tool: ${params?.name}`);
    }
    return fail(id, -32601, `Method not found: ${method}`);
  };
}

async function main() {
  let handle;
  try {
    handle = createServer({ tools: createTools(createRepo({ repo: process.env.SKIZZ_REPO, token: process.env.SKIZZ_GITHUB_TOKEN })) });
  } catch (err) {
    process.stderr.write(`skizz-mcp: ${err.message}\n`);
    process.exit(1);
  }
  for await (const line of createInterface({ input: process.stdin })) {
    if (!line.trim()) continue;
    let message;
    try {
      message = JSON.parse(line);
    } catch {
      process.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } })}\n`);
      continue;
    }
    const answer = await handle(message);
    if (answer) process.stdout.write(`${JSON.stringify(answer)}\n`);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
