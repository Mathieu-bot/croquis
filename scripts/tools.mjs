// Downloads the TLA+ tools (TLC) into .tools/, once. Run with `npm run tools`; Java 11 or later runs them.
import { existsSync, mkdirSync, writeFileSync, readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";

const SOURCE = "https://github.com/tlaplus/tlaplus/releases/download/v1.8.0/tla2tools.jar";
const JAR = fileURLToPath(new URL("../.tools/tla2tools.jar", import.meta.url));
// The digest GitHub publishes for this release asset.
const SHA256 = "28db9aefb82351b746c3d87cfab58a9c82ae704ebcc9ee7544b79e68462d6f1b";

const digest = (bytes) => createHash("sha256").update(bytes).digest("hex");

if (existsSync(JAR)) {
  if (digest(readFileSync(JAR)) !== SHA256) throw new Error(`${JAR} does not match the pinned checksum: delete it and run again`);
  console.log(`already there: ${JAR}`);
} else {
  const response = await fetch(SOURCE);
  if (!response.ok) throw new Error(`download failed: HTTP ${response.status} for ${SOURCE}`);
  const bytes = Buffer.from(await response.arrayBuffer());
  if (digest(bytes) !== SHA256) throw new Error(`checksum mismatch for ${SOURCE}: got ${digest(bytes)}`);
  mkdirSync(new URL("../.tools/", import.meta.url), { recursive: true });
  writeFileSync(JAR, bytes);
  console.log(`downloaded ${SOURCE} (${bytes.length} bytes, sha256 ${digest(bytes)})`);
}
