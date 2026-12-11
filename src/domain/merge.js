// Merging two versions of one drawing, element by element, for people drawing together (R10). Pure.

// The editor's own rule: the higher version wins; at a tie the lower nonce, so everyone picks the same one.
export const wins = (a, b) => a.version > b.version || (a.version === b.version && a.versionNonce < b.versionNonce);

// Front-to-back order is the elements' fractional index; elements without one keep their place.
const ordered = (elements) => elements.sort((a, b) => (!a.index || !b.index || a.index === b.index ? 0 : a.index < b.index ? -1 : 1));

const byId = (elements) => new Map(elements.map((el) => [el.id, el]));

/**
 * The live scene after another person's changes arrived. Deleted elements stay, marked as such.
 * @param {Set<string>} [held]   elements being drawn or typed here right now: this side keeps them
 */
export function reconcile(local, remote, held = new Set()) {
  const merged = byId(local);
  for (const element of remote) {
    const mine = merged.get(element.id);
    if (!mine || (!held.has(element.id) && wins(element, mine))) merged.set(element.id, element);
  }
  return ordered([...merged.values()]);
}

function parse(text) {
  try {
    const drawing = JSON.parse(text);
    return Array.isArray(drawing?.elements) ? drawing : null;
  } catch {
    return null;
  }
}

const same = (a, b) => JSON.stringify([a.elements, a.appState, a.files]) === JSON.stringify([b.elements, b.appState, b.files]);

/**
 * Whether two saved texts hold the same drawing. Each person's file also carries their own settings (grid,
 * and such): those alone are never worth a save, or people drawing together would keep rewriting each other.
 */
export function sameDrawing(a, b) {
  if (a === b) return true;
  const [x, y] = [a, b].map(parse);
  const content = (d) => JSON.stringify([d.elements, d.appState?.viewBackgroundColor, Object.keys(d.files ?? {}).sort()]);
  return Boolean(x && y) && content(x) === content(y);
}

/**
 * Two saved versions that both started from `base`. A saved file holds no deleted elements, so one that is
 * in `base` and gone on one side was deleted there, unless the other side changed it since.
 * Returns `mine` or `theirs` itself when the result equals it, and null when a version is not a drawing.
 */
export function mergeDrawings(base, mine, theirs) {
  const [o, m, t] = [base, mine, theirs].map(parse);
  if (!o || !m || !t) return null;
  const [before, ours, others] = [o, m, t].map((d) => byId(d.elements));
  const elements = [];
  for (const id of new Set([...others.keys(), ...ours.keys()])) {
    const a = ours.get(id);
    const b = others.get(id);
    if (a && b) elements.push(wins(b, a) ? b : a);
    else {
      const only = a ?? b;
      const old = before.get(id);
      if (!old || old.version !== only.version || old.versionNonce !== only.versionNonce) elements.push(only);
    }
  }
  const background = m.appState?.viewBackgroundColor !== o.appState?.viewBackgroundColor ? m : t;
  const merged = {
    ...t,
    elements: ordered(elements),
    appState: { ...t.appState, viewBackgroundColor: background.appState?.viewBackgroundColor },
    files: { ...t.files, ...m.files },
  };
  if (same(merged, t)) return theirs;
  if (same(merged, m)) return mine;
  return JSON.stringify(merged, null, 2);
}
