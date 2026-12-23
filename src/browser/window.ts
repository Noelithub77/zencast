// Helpers shared by every browser operation. Operations take the target window explicitly so the
// palette (its own window) and the settings tab (most recent browser window) reuse them.

export function browserWindow(): Window {
  if ("gBrowser" in window && window.gBrowser) return window
  const recent = Services.wm.getMostRecentWindow("navigator:browser")
  if (!recent) throw new Error("No browser window is open")
  return recent
}

function isCommandElement(element: Element | null): element is XULCommandElement {
  return !!element && "doCommand" in element && typeof element.doCommand === "function"
}

/** Runs a XUL <command> or <key> by id. Returns false when it does not exist in this window. */
export function runCommandElement(win: Window, id: string): boolean {
  const element = win.document.getElementById(id)
  if (!isCommandElement(element)) return false
  element.doCommand()
  return true
}

const SELECTION_TIMEOUT_MS = 250

/**
 * The text selected in the page, including inside a focused field; Firefox's finder cuts it at 150
 * characters. Null when the page does not answer in time.
 */
export function selectedText(win: Window): Promise<string | null> {
  const finder = win.gBrowser.selectedBrowser.finder
  return new Promise((resolve) => {
    const listener: FinderListener = {
      onCurrentSelection(selection) {
        settle(selection)
      },
    }
    const timer = win.setTimeout(() => settle(null), SELECTION_TIMEOUT_MS)
    const settle = (value: string | null) => {
      win.clearTimeout(timer)
      finder.removeResultListener(listener)
      resolve(value)
    }
    finder.addResultListener(listener)
    finder.getInitialSelection()
  })
}

const SIDEBAR_PEEK_MS = 1200

/** Slides a sidebar hidden by compact mode into view for a moment, so a tab change is visible. */
export function peekSidebar(win: Window) {
  const compact = win.gZenCompactModeManager
  if (compact.preference) compact.flashSidebar(SIDEBAR_PEEK_MS)
}

export function systemPrincipal(): nsIPrincipal {
  return Services.scriptSecurityManager.getSystemPrincipal()
}

export function openUrl(
  win: Window,
  url: string,
  where: "current" | "tab",
  userContextId?: number,
) {
  win.openTrustedLinkIn(url, where, userContextId === undefined ? {} : { userContextId })
}
