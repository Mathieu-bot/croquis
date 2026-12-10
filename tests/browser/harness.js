// Shared by the browser pages of this folder: the real app screens, without its script.
import { showLanguages } from "../../src/ui/shell.js";
import { setupDialogs } from "../../src/ui/dom.js";
import { translatePage, OWN_LANGUAGES } from "../../src/ui/i18n.js";

// The real page's markup and styles, so the grid is laid out exactly as in the app (its script is not run).
export async function loadAppMarkup() {
  const index = new URL("../../index.html", import.meta.url);
  const page = new DOMParser().parseFromString(await (await fetch(index)).text(), "text/html");
  for (const node of page.head.querySelectorAll("style, link[rel=stylesheet]")) document.head.append(node);
  for (const img of page.body.querySelectorAll("img[src]")) img.src = new URL(img.getAttribute("src"), index); // relative to index.html
  document.body.replaceWith(document.adoptNode(page.body));
  translatePage();
  setupDialogs();
  showLanguages(OWN_LANGUAGES);
}
