// Drawing a diagram from a sentence with the user's own AI key. The key goes from this page straight to the
// provider's host (the page's Content-Security-Policy lists only these four), in a header, and nowhere else.
import { UserError } from "../domain/errors.js";

const DIAGRAM = "You turn a request into one Mermaid diagram (flowchart, sequenceDiagram, classDiagram, stateDiagram-v2 or erDiagram). Reply with only the diagram inside a ```mermaid code block, no explanation. Keep labels short and write them in the language of the request.";

const chat = (key, model, prompt, system) => ({
  headers: { Authorization: `Bearer ${key}` },
  body: { model, messages: [{ role: "system", content: system }, { role: "user", content: prompt }] },
});
const fromChat = (reply) => reply?.choices?.[0]?.message?.content;

/** Per provider: its host, a model to start from (editable), how to ask and where the text is in the answer. */
export const PROVIDERS = {
  anthropic: {
    name: "Anthropic (Claude)", host: "api.anthropic.com", model: "claude-haiku-5-5", path: () => "/v1/messages",
    request: (key, model, prompt, system) => ({
      headers: { "x-api-key": key, "anthropic-version": "2023-06-01", "anthropic-dangerous-direct-browser-access": "true" },
      body: { model, max_tokens: 2048, system, messages: [{ role: "user", content: prompt }] },
    }),
    text: (reply) => reply?.content?.find((part) => part.type === "text")?.text,
  },
  openai: { name: "OpenAI", host: "api.openai.com", model: "gpt-5-mini", path: () => "/v1/chat/completions", request: chat, text: fromChat },
  gemini: {
    name: "Google Gemini", host: "generativelanguage.googleapis.com", model: "gemini-2.5-flash", path: (model) => `/v1beta/models/${encodeURIComponent(model)}:generateContent`,
    request: (key, model, prompt, system) => ({
      headers: { "x-goog-api-key": key },
      body: { systemInstruction: { parts: [{ text: system }] }, contents: [{ role: "user", parts: [{ text: prompt }] }] },
    }),
    text: (reply) => reply?.candidates?.[0]?.content?.parts?.find((part) => typeof part.text === "string")?.text,
  },
  openrouter: { name: "OpenRouter", host: "openrouter.ai", model: "google/gemma-3-27b-it:free", path: () => "/api/v1/chat/completions", request: chat, text: fromChat },
};

/** The diagram in an answer: the fenced block when there is one, else the text if it starts like a diagram. */
export function mermaidIn(text) {
  if (typeof text !== "string") return null;
  const fenced = text.match(/```(?:mermaid)?\s*\n([\s\S]*?)```/);
  const body = (fenced ? fenced[1] : text).trim();
  return /^(flowchart|graph|sequenceDiagram|classDiagram|stateDiagram(-v2)?|erDiagram|journey|gantt|pie|mindmap|timeline)\b/.test(body) ? body : null;
}

const SLIDES = 'You turn a topic into a slide outline. Reply with only JSON inside a ```json code block, shaped {"slides":[{"title":"...","bullets":["..."],"notes":"..."}]}: as many slides as the topic asks for (4 to 8 when it does not say, never more than 12), at most 5 short bullets each, notes being one or two sentences for the speaker, all written in the language of the topic.';
const SUMMARY = "You summarise the text of a drawing (labels of its shapes, in no particular order). Reply with 4 to 8 short bullet points starting with a dash, in the language of the text, no introduction.";

const TIMEOUT = 120_000; // a free model can take a minute
const MAX_SLIDES = 12;
const MAX_BULLETS = 6;
const fenced = (text) => text.match(/```(?:json|mermaid)?\s*\n([\s\S]*?)```/)?.[1] ?? text;

/** The outline in an answer: a list of { title, bullets, notes? }, cut to sizes a slide can hold; null when there is none. */
export function slidesIn(text) {
  if (typeof text !== "string") return null;
  let outline;
  try {
    outline = JSON.parse(fenced(text).trim());
  } catch {
    return null;
  }
  const list = Array.isArray(outline) ? outline : outline?.slides;
  if (!Array.isArray(list)) return null;
  const slides = list.slice(0, MAX_SLIDES).filter((s) => typeof s?.title === "string" && s.title.trim()).map((s) => ({
    title: s.title.trim().slice(0, 80),
    bullets: (Array.isArray(s.bullets) ? s.bullets : []).filter((b) => typeof b === "string" && b.trim()).slice(0, MAX_BULLETS).map((b) => b.trim().slice(0, 120)),
    ...(typeof s.notes === "string" && s.notes.trim() && { notes: s.notes.trim().slice(0, 600) }),
  }));
  return slides.length ? slides : null;
}

/** A summary as plain text, without code fences; null when empty. */
export function noteIn(text) {
  const note = typeof text === "string" ? text.replace(/```[a-z]*\n?/g, "").trim().slice(0, 4000) : "";
  return note || null;
}

/** What each kind of request tells the model, and how its answer is read. */
export const TASKS = {
  diagram: { system: DIAGRAM, parse: mermaidIn },
  slides: { system: SLIDES, parse: slidesIn },
  summary: { system: SUMMARY, parse: noteIn },
};

/** The same request as one message to paste into any chat (ChatGPT, Claude, Gemini...), for those without a key. */
export const webPrompt = (task, prompt) => `${TASKS[task].system}\n\n${prompt.trim()}`;

/** An answer pasted back from a chat, read like an answer from a provider. */
export function readAnswer(task, text) {
  const result = TASKS[task].parse(text);
  if (!result) throw new UserError("error.ai.empty");
  return result;
}

/** @returns {Promise<unknown>} the answer read for `task`: Mermaid text, an outline or a note */
export async function askAi({ task = "diagram", provider, key, model, prompt, fetchFn = (...args) => fetch(...args) }) {
  const spec = PROVIDERS[provider];
  if (!spec) throw new Error(`unknown provider: ${provider}`);
  if (!key?.trim()) throw new UserError("error.ai.key");
  if (!prompt?.trim()) throw new UserError("error.ai.noPrompt");
  const { headers, body } = spec.request(key.trim(), model.trim() || spec.model, prompt.trim(), TASKS[task].system);
  let response;
  try {
    response = await fetchFn(`https://${spec.host}${spec.path(model.trim() || spec.model)}`, {
      method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(body), credentials: "omit", referrerPolicy: "no-referrer", signal: AbortSignal.timeout(TIMEOUT),
    });
  } catch (err) {
    throw new UserError(err?.name === "TimeoutError" ? "error.ai.slow" : "error.ai.offline");
  }
  if (response.status === 401 || response.status === 403) throw new UserError("error.ai.key");
  if (response.status === 429) throw new UserError("error.ai.limit");
  if (!response.ok) throw new UserError("error.ai.failed", { status: response.status });
  return readAnswer(task, spec.text(await response.json().catch(() => null)));
}

export const askForDiagram = (options) => askAi({ ...options, task: "diagram" });
