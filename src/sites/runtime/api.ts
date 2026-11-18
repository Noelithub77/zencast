// The SiteApi one running extension gets. Everything it adds is tracked so `stop` undoes it all.
import { bareHost } from "@/sites/catalog"
import { comboFromEvent, normalizeCombo } from "@/shared/keys"
import type { KeyHandler, SiteApi } from "../types"

export interface SiteRun extends SiteApi {
  stop(): void
}

const isKeyboardEvent = (event: Event): event is KeyboardEvent => "key" in event && "shiftKey" in event

/**
 * `keyTarget` is the tab's chrome event handler: listening there in the capture phase sees keys
 * before any listener the page registered.
 */
export function createSiteApi(win: Window, keyTarget: EventTarget): SiteRun {
  const cleanups = new Set<() => void>()
  let stopped = false

  const track = (cleanup: () => void): (() => void) => {
    if (stopped) {
      cleanup()
      return () => {}
    }
    cleanups.add(cleanup)
    return () => {
      if (cleanups.delete(cleanup)) cleanup()
    }
  }

  const listen: SiteApi["listen"] = (target, type, handler, options) => {
    target.addEventListener(type, handler, options)
    return track(() => target.removeEventListener(type, handler, options))
  }

  return {
    window: win,
    document: win.document,
    host: bareHost(win.location.hostname),
    style(css) {
      const url = `data:text/css;charset=utf-8,${encodeURIComponent(css)}`
      const utils = win.windowUtils
      utils.loadSheetUsingURIString(url, utils.AUTHOR_SHEET)
      return track(() => {
        try {
          utils.removeSheetUsingURIString(url, utils.AUTHOR_SHEET)
        } catch {
          // The page is already gone.
        }
      })
    },
    keys(bindings: Record<string, KeyHandler>) {
      const table = new Map(Object.entries(bindings).map(([combo, handler]) => [normalizeCombo(combo), handler]))
      return listen(
        keyTarget,
        "keydown",
        (event) => {
          if (!isKeyboardEvent(event) || event.defaultPrevented) return
          const combo = comboFromEvent(event)
          const handler = combo ? table.get(combo) : undefined
          if (!handler || handler(event) === false) return
          event.preventDefault()
          event.stopPropagation()
        },
        { capture: true },
      )
    },
    listen,
    observe(target, callback, options = { childList: true, subtree: true }) {
      let frame = 0
      const observer = new win.MutationObserver(() => {
        if (!frame) {
          frame = win.requestAnimationFrame(() => {
            frame = 0
            callback()
          })
        }
      })
      observer.observe(target, options)
      return track(() => {
        observer.disconnect()
        if (frame) win.cancelAnimationFrame(frame)
      })
    },
    onCleanup(cleanup) {
      track(cleanup)
    },
    stop() {
      if (stopped) return
      stopped = true
      for (const cleanup of [...cleanups].reverse()) {
        try {
          cleanup()
        } catch (error) {
          console.error("[zencast] stopping a site extension", error)
        }
      }
      cleanups.clear()
    },
  }
}
