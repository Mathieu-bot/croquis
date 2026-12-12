// "Diagram from a sentence": the user's own key, kept in memory unless they ask to keep it on this device.
import { $, runBusy } from "./dom.js";
import { describeError } from "./shell.js";
import { enhanceSelect } from "./select.js";
import { t } from "./i18n.js";

export const AI_STORE = "skizz-ai"; // { provider, model, key? }: the key is stored only when asked

/**
 * @param {object} deps
 * @param {{ id: string, name: string, model: string }[]} deps.providers
 * @param {(request: { provider: string, key: string, model: string, prompt: string }) => Promise<string>} deps.ask   the Mermaid text
 * @param {{ insertMermaid: (definition: string) => Promise<void> }} deps.editor
 */
export function createAiDialog({ providers, ask, editor }) {
  let memoryKey = ""; // lives until the page closes
  const saved = () => {
    try {
      return JSON.parse(localStorage.getItem(AI_STORE)) ?? {};
    } catch {
      return {};
    }
  };

  $("aiProvider").replaceChildren(...providers.map((p) => new Option(p.name, p.id)));
  enhanceSelect($("aiProvider"));
  const defaultModel = () => providers.find((p) => p.id === $("aiProvider").value)?.model ?? "";
  $("aiProvider").addEventListener("change", () => ($("aiModel").value = defaultModel()));

  function keep({ provider, model, key }) {
    memoryKey = key;
    localStorage.setItem(AI_STORE, JSON.stringify({ provider, model, ...($("aiRemember").checked && { key }) }));
  }

  $("aiForget").addEventListener("click", () => {
    memoryKey = "";
    localStorage.removeItem(AI_STORE);
    $("aiKey").value = "";
    $("aiRemember").checked = false;
  });

  $("aiGo").addEventListener("click", () => runBusy($("aiGo"), t("ai.working"), async () => {
    $("aiError").textContent = "";
    const request = { provider: $("aiProvider").value, key: $("aiKey").value || memoryKey, model: $("aiModel").value, prompt: $("aiPrompt").value };
    try {
      await editor.insertMermaid(await ask(request));
      keep(request);
      $("aiPrompt").value = "";
      $("aiDialog").close();
    } catch (err) {
      console.error(err);
      $("aiError").textContent = describeError(err);
    }
  }));

  return {
    open() {
      const { provider, model, key } = saved();
      memoryKey ||= key ?? "";
      $("aiProvider").value = providers.some((p) => p.id === provider) ? provider : providers[0].id;
      $("aiProvider").dispatchEvent(new Event("change")); // the list shows the choice
      $("aiModel").value = model || defaultModel();
      $("aiKey").value = ""; // never shown again: a key in use is "kept", not displayed
      $("aiKey").placeholder = memoryKey ? t("ai.keyKept") : t("ai.keyHint");
      $("aiRemember").checked = Boolean(key);
      $("aiError").textContent = "";
      $("aiDialog").showModal();
      $("aiPrompt").focus();
    },
  };
}
