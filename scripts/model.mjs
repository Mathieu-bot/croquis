// Checks models/tla/SaveSync.tla with TLC (`npm run model`; `npm run tools` downloads TLC first).
// The protocol as implemented must satisfy every property; each bug variant must break one,
// or the properties would be too weak to mean anything.
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const DIR = fileURLToPath(new URL("../models/tla/", import.meta.url));
const JAR = fileURLToPath(new URL("../.tools/tla2tools.jar", import.meta.url));

const CASES = [
  { config: "SaveSync.cfg", violates: null },
  { config: "SaveSyncNoQueue.cfg", violates: ["AtMostOneInFlight"] },
  { config: "SaveSyncNoVersion.cfg", violates: ["NoSilentOverwrite"] },
  { config: "SaveSyncClearAfterAck.cfg", violates: ["NoFalseSaved", "EditNeverLost"] },
  { config: "SaveSyncNoDrafts.cfg", violates: ["NoFalseSaved", "EditNeverLost"] },
];

if (!existsSync(JAR)) {
  console.error("TLC is missing: run `npm run tools` first.");
  process.exit(1);
}

function runTlc(config) {
  const metadir = mkdtempSync(join(tmpdir(), "tlc-"));
  try {
    // -noGenerateSpecTE: no counterexample trace files left in models/tla/
    const { stdout, stderr, status, error } = spawnSync(
      "java",
      ["-Xmx512m", "-XX:+UseParallelGC", "-jar", JAR, "-noGenerateSpecTE", "-config", config, "-workers", "2", "-metadir", metadir, "SaveSync.tla"],
      { cwd: DIR, encoding: "utf8" },
    );
    if (error) throw new Error(`cannot run java (${error.message}): install Java 11 or later.`);
    return { output: stdout + stderr, status };
  } finally {
    rmSync(metadir, { recursive: true, force: true });
  }
}

let failed = false;
for (const { config, violates } of CASES) {
  const { output, status } = runTlc(config);
  const passed = status === 0 && output.includes("No error has been found");
  const violated = (p) => output.includes(`Invariant ${p} is violated`) || output.includes(`Temporal property ${p} was violated`);
  const broken = violates?.find(violated);
  const ok = violates ? broken !== undefined && !passed : passed;
  console.log(`${ok ? "ok  " : "FAIL"} ${config}: ${passed ? "every property holds" : `violation reported${broken ? ` (${broken})` : ""}`}`);
  if (!ok) {
    failed = true;
    console.log(output.split("\n").slice(-30).join("\n"));
  }
}
process.exit(failed ? 1 : 0);
