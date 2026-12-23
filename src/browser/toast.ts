// Confirmations use Zen's own toast (the one behind "Copied current URL"). It only shows Fluent
// messages, so a one-message Fluent file carries our text as an argument.

import containerStyles from "./container-toast.css?raw"
import type { Container } from "./containers"

const SOURCE = "zencast"
const RESOURCE = "zencast.ftl"
const MESSAGE = "zencast-toast"
const CONTAINER = "zencast-container-toast"
const ACTION = "zencast-toast-action"
const BASE = "chrome://sine/content/zencast/locales/"

/** Makes the toast message available in a window. Returns the cleanup for unload. */
export function registerToasts(win: Window): () => void {
  const registry = L10nRegistry.getInstance()
  const sources = [new L10nFileSource(SOURCE, "app", ["en-US"], `${BASE}{locale}/`, {}, [`${BASE}en-US/${RESOURCE}`])]
  // The registry outlives windows and caches the file, so a window opened after a mod update would
  // run new code against old messages and show blank toasts.
  if (registry.hasSource(SOURCE)) registry.updateSources(sources)
  else registry.registerSources(sources)
  win.document.l10n.addResourceIds([RESOURCE])
  const style = win.document.createElementNS("http://www.w3.org/1999/xhtml", "style")
  style.textContent = containerStyles
  win.document.documentElement.appendChild(style)
  return () => {
    style.remove()
    win.document.l10n.removeResourceIds([RESOURCE])
  }
}

export interface ToastAction {
  label: string
  run: () => void
}

export function notify(win: Window, text: string, action?: ToastAction) {
  const doc = win.document
  // Zen reuses a visible toast with the same id rather than stacking a new one, keeping its old
  // label and button, so refresh the label and drop the button before showing.
  const label = doc.querySelector(`.zen-toast label[data-l10n-id="${MESSAGE}"]`)
  if (label) doc.l10n.setAttributes(label, MESSAGE, { text })
  doc.getElementById(ACTION)?.remove()

  void win.gZenUIManager.showToast(MESSAGE, {
    l10nArgs: { text },
    timeout: action ? 5000 : undefined,
    button: action && { id: ACTION, command: action.run },
  })
  const button = action && doc.getElementById(ACTION)
  if (action && button) doc.l10n.setAttributes(button, ACTION, { label: action.label })
}

export function notifyContainer(win: Window, status: "Opened in" | "Already in", container: Container) {
  const text = `${status} ${container.name}`
  void win.gZenUIManager.showToast(CONTAINER, { l10nArgs: { text } })
  // Zen inserts the toast synchronously, then awaits its entrance animation.
  const label = win.document.querySelector(`.zen-toast label[data-l10n-id="${CONTAINER}"]`)
  if (!label) return
  win.document.l10n.setAttributes(label, CONTAINER, { text })
  const toast = label.closest<HTMLElement>(".zen-toast")
  toast?.style.setProperty("--zencast-container-color", container.color)
  const sidebar = win.document.getElementById("navigator-toolbox")
  if (sidebar) toast?.parentElement?.style.setProperty("--zencast-sidebar-width", `${sidebar.getBoundingClientRect().width}px`)
}
