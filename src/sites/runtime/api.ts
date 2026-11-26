// The SiteApi one running extension gets. Everything it adds is tracked so `stop` undoes it all.
import { bareHost } from "@/sites/catalog"
import { comboFromEvent, normalizeCombo } from "@/shared/keys"
import type { KeyHandler, SiteApi } from "../types"

export interface SiteRun extends SiteApi {
  stop(): void
}

const IMAGE_FLAVOR = "application/x-moz-nativeimage"

const isKeyboardEvent = (event: Event): event is KeyboardEvent => "key" in event && "shiftKey" in event

/** What the actor lends a running extension. */
export interface SiteHost {
  /**
   * The tab's chrome event handler: listening there in the capture phase sees keys before any
   * listener the page registered.
   */
  keyTarget: EventTarget
  /** Shows a toast in the page's browser window. */
  notify(text: string): void
  saveImages: SiteApi["saveImages"]
}

export function createSiteApi(win: Window & typeof globalThis, { keyTarget, notify, saveImages }: SiteHost): SiteRun {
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
    runInPage(expression, timeoutMs = 30_000) {
      const doc = win.document
      const event = `zencast-page-${Math.random().toString(36).slice(2)}`
      return new Promise<string>((resolve, reject) => {
        let timer = 0
        const unlisten = listen(win, event, (result) => {
          win.clearTimeout(timer)
          unlisten()
          resolve(String("detail" in result ? result.detail : ""))
        })
        timer = win.setTimeout(() => {
          unlisten()
          reject(new Error("The page script never answered (blocked by the page's CSP?)"))
        }, timeoutMs)
        const script = doc.createElement("script")
        script.type = "module"
        // Pages with a strict CSP only run scripts carrying their nonce, which Xrays can read.
        const nonce = [...doc.querySelectorAll("script")].map((existing) => existing.nonce).find(Boolean)
        if (nonce) script.nonce = nonce
        script.textContent = `Promise.resolve().then(async () => (${expression})).then((value) => String(value), (error) => "error: " + error).then((detail) => window.dispatchEvent(new CustomEvent(${JSON.stringify(event)}, { detail })))`
        doc.documentElement.append(script)
        script.remove()
      })
    },
    copy(text) {
      Cc["@mozilla.org/widget/clipboardhelper;1"].getService(Ci.nsIClipboardHelper).copyString(text)
    },
    copyImage({ type, data }) {
      const image = Cc["@mozilla.org/image/tools;1"].getService(Ci.imgITools).decodeImageFromArrayBuffer(data, type)
      const transferable = Cc["@mozilla.org/widget/transferable;1"].createInstance(Ci.nsITransferable)
      transferable.init(null)
      transferable.addDataFlavor(IMAGE_FLAVOR)
      transferable.setTransferData(IMAGE_FLAVOR, image)
      Services.clipboard.setData(transferable, null, Services.clipboard.kGlobalClipboard)
    },
    saveImages,
    notify(text) {
      if (!stopped) notify(text)
    },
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
