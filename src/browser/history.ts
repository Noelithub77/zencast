// The shared browsing history service and the tabs SessionStore can still reopen.
import { entryOf } from "./tabs"

export const historySearch = () => ChromeUtils.importESModule("chrome://sine/content/zencast/history-search.sys.mjs")
export type { HistoryQuery, Visit } from "./history-search/types"

export interface ClosedTab {
  /** SessionStore's id, which reopens the tab with its back history and container. */
  id: number
  url: string
  title: string
  closed: number
}

/** Tabs closed in any window, most recent first. */
export function closedTabs(win: Window): ClosedTab[] {
  const tabs: ClosedTab[] = []
  for (const data of win.SessionStore.getClosedTabData()) {
    const entry = entryOf(data.state)
    if (!entry) continue
    tabs.push({ id: data.closedId, url: entry.url, title: data.title || entry.title || entry.url, closed: data.closedAt })
  }
  return tabs.sort((a, b) => b.closed - a.closed)
}

export function reopenClosedTab(win: Window, id: number) {
  win.SessionStore.undoCloseById(id, true, win)
}
