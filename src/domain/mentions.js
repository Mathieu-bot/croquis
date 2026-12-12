// @mentions in a comment: a name with its spaces written as underscores ("@Loutre_Agile"), matched without case.
// A mention only highlights and counts; nothing is sent to anyone (Skizz has no e-mail).

const TOKEN = /(^|[^\p{L}\p{N}_@])@([\p{L}\p{N}_.-]*[\p{L}\p{N}_-])/gu;

/** The form of a name that a mention and a name are compared in. */
export const normalized = (name) => name.trim().replace(/\s+/g, "_").toLowerCase();

/** What to write after the "@" for `name`. */
export const asMention = (name) => name.trim().replace(/\s+/g, "_");

/** The text cut in pieces: `{ text }` as written, `{ text, mention }` for each @name. */
export function pieces(text) {
  const out = [];
  let last = 0;
  for (const match of text.matchAll(TOKEN)) {
    const start = match.index + match[1].length;
    if (start > last) out.push({ text: text.slice(last, start) });
    out.push({ text: `@${match[2]}`, mention: match[2] });
    last = start + 1 + match[2].length;
  }
  if (last < text.length) out.push({ text: text.slice(last) });
  return out;
}

/** Whether `text` mentions `name`: the whole name, so "@ann" is not "@anna". */
export const mentions = (text, name) => Boolean(name) && pieces(text).some((p) => p.mention && normalized(p.mention) === normalized(name));

/** The names a mention can offer: each author on the threads once, the closest to `query` first. */
export function candidates(threads, query = "") {
  const names = new Map();
  for (const thread of threads) for (const entry of [thread, ...thread.replies]) if (entry.author) names.set(normalized(entry.author), entry.author);
  const wanted = normalized(query);
  return [...names.entries()]
    .filter(([key]) => key.includes(wanted))
    .sort(([a], [b]) => Number(b.startsWith(wanted)) - Number(a.startsWith(wanted)) || a.localeCompare(b))
    .map(([, name]) => name);
}
