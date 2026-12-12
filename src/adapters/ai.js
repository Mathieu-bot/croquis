// Drawing a diagram from a sentence with the user's own AI key. The key goes from this page straight to the
// provider's host (the page's Content-Security-Policy lists only these four), in a header, and nowhere else.
import { UserError } from "../domain/errors.js";

const SYSTEM = "You turn a request into one Mermaid diagram (flowchart, sequenceDiagram, classDiagram, stateDiagram-v2 or erDiagram). Reply with only the diagram inside a ```mermaid code block, no explanation. Keep labels short and write them in the language of the request.";

const chat = (key, model, prompt) => ({
  headers: { Authorization: `Bearer ${key}` },
  body: { model, messages: [{ role: "system", content: SYSTEM }, { role: "user", content: prompt }] },
});
const fromChat = (reply) => reply?.choices?.[0]?.message?.content;

/** Per provider: its host, a model to start from (editable), how to ask and where the text is in the answer. */
export const PROVIDERS = {
  anthropic: {
    name: "Anthropic (Claude)", host: "api.anthropic.com", model: "claude-haiku-5-5", path: () => "/v1/messages",
    request: (key, model, prompt) => ({
      headers: { "x-api-key": key, "anthropic-version": "2023-06-01", "anthropic-dangerous-direct-browser-access": "true" },
      body: { model, max_tokens: 2048, system: SYSTEM, messages: [{ role: "user", content: prompt }] },
    }),
    text: (reply) => reply?.content?.find((part) => part.type === "text")?.text,
  },
  openai: { name: "OpenAI", host: "api.openai.com", model: "gpt-5-mini", path: () => "/v1/chat/completions", request: chat, text: fromChat },
  gemini: {
    name: "Google Gemini", host: "generativelanguage.googleapis.com", model: "gemini-2.5-flash", path: (model) => `/v1beta/models/${encodeURIComponent(model)}:generateContent`,
    request: (key, model, prompt) => ({
      headers: { "x-goog-api-key": key },
      body: { systemInstruction: { parts: [{ text: SYSTEM }] }, contents: [{ role: "user", parts: [{ text: prompt }] }] },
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

/** @returns {Promise<string>} the Mermaid text */
export async function askForDiagram({ provider, key, model, prompt, fetchFn = (...args) => fetch(...args) }) {
  const spec = PROVIDERS[provider];
  if (!spec) throw new Error(`unknown provider: ${provider}`);
  if (!key?.trim()) throw new UserError("error.ai.key");
  if (!prompt?.trim()) throw new UserError("error.ai.noPrompt");
  const { headers, body } = spec.request(key.trim(), model.trim() || spec.model, prompt.trim());
  let response;
  try {
    response = await fetchFn(`https://${spec.host}${spec.path(model.trim() || spec.model)}`, {
      method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(body), credentials: "omit", referrerPolicy: "no-referrer",
    });
  } catch {
    throw new UserError("error.ai.offline");
  }
  if (response.status === 401 || response.status === 403) throw new UserError("error.ai.key");
  if (response.status === 429) throw new UserError("error.ai.limit");
  if (!response.ok) throw new UserError("error.ai.failed", { status: response.status });
  const diagram = mermaidIn(spec.text(await response.json().catch(() => null)));
  if (!diagram) throw new UserError("error.ai.empty");
  return diagram;
}
