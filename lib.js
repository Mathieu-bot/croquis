// Pure helpers (no DOM, no network) so they can be tested with `node --test`.

export const EXT = ".excalidraw";

export const isDrawing = (path) => path.endsWith(EXT);

export const joinPath = (dir, name) => (dir ? `${dir}/${name}` : name);

const baseName = (path) => path.slice(path.lastIndexOf("/") + 1);

export function validName(name) {
  const n = name.trim();
  return n !== "" && !/[\\/]/.test(n) && !n.startsWith(".") && !n.includes("..");
}

// Turns the flat GitHub tree into { name, path, folders: [...], drawings: [{ name, path }] }.
export function buildTree(entries) {
  const root = { name: "", path: "", folders: [], drawings: [] };
  const folders = new Map([["", root]]);
  const parentOf = (path) => folders.get(path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "");
  const sorted = [...entries].sort((a, b) => a.path.localeCompare(b.path));
  for (const e of sorted) {
    if (e.path.split("/").some((part) => part.startsWith("."))) continue;
    const parent = parentOf(e.path);
    if (!parent) continue;
    if (e.type === "tree") {
      const folder = { name: baseName(e.path), path: e.path, folders: [], drawings: [] };
      folders.set(e.path, folder);
      parent.folders.push(folder);
    } else if (isDrawing(e.path)) {
      parent.drawings.push({ name: baseName(e.path).slice(0, -EXT.length), path: e.path });
    }
  }
  const byName = (a, b) => a.name.localeCompare(b.name, "fr");
  for (const f of folders.values()) f.folders.sort(byName), f.drawings.sort(byName);
  return root;
}

// Every file to move when `from` (a drawing or a folder) becomes `to`.
export function movePaths(entries, from, to) {
  if (to === from || to.startsWith(`${from}/`)) throw new Error("Impossible de déplacer un dossier dans lui-même.");
  const blobs = entries.filter((e) => e.type === "blob");
  const changes = blobs
    .filter((e) => e.path === from || e.path.startsWith(`${from}/`))
    .map((e) => ({ from: e.path, to: to + e.path.slice(from.length), sha: e.sha }));
  if (!changes.length) throw new Error(`« ${from} » introuvable.`);
  const taken = new Set(entries.map((e) => e.path));
  if (taken.has(to) || changes.some((c) => taken.has(c.to))) throw new Error(`« ${to} » existe déjà.`);
  return changes;
}

export function toBase64(text) {
  const bytes = new TextEncoder().encode(text);
  let bin = "";
  // Chunked: spreading a huge array into fromCharCode overflows the call stack.
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

export function conflictPath(path, date = new Date()) {
  const p = (n) => String(n).padStart(2, "0");
  // Seconds included: two conflicts on the same drawing within a minute must not collide.
  const stamp = `${date.getFullYear()}-${p(date.getMonth() + 1)}-${p(date.getDate())} ${p(date.getHours())}h${p(date.getMinutes())}m${p(date.getSeconds())}s`;
  return `${path.slice(0, -EXT.length)} (conflit ${stamp})${EXT}`;
}
