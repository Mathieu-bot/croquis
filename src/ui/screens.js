// Which screen is visible: one of the views, or the loading screen.
import { $ } from "./dom.js";

export function showView(name) {
  $("loading").hidden = true;
  for (const menu of document.querySelectorAll(".menu:popover-open")) menu.hidePopover();
  for (const view of ["login", "home", "editorView", "remoteView"]) $(view).hidden = view !== name;
}

/** The loading screen, alone, with what is happening. */
export function showLoading(message) {
  showView(null);
  $("loading").hidden = false;
  $("loadingText").textContent = message;
}
