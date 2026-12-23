// Content-process half of the site extensions actor, one per top-level web page. It starts the
// extensions that match the page and keeps them in step with the state the browser publishes.
import type { SiteState } from "@/shared/config"
import { entriesFor, type SiteEntry } from "@/sites/catalog"
import { createSiteApi, type SiteHost, type SiteRun } from "./api"
import { NOTIFY_MESSAGE, SAVE_IMAGES_MESSAGE, SITES_STATE_KEY } from "./names"

function isSiteState(value: unknown): value is SiteState {
  return typeof value === "object" && value !== null && "off" in value && Array.isArray(value.off) && "custom" in value && Array.isArray(value.custom)
}

function readState(): SiteState | null {
  const value = Services.cpmm.sharedData.get(SITES_STATE_KEY)
  return isSiteState(value) ? value : null
}

/** Changes when a running extension has to restart: custom code edited in settings. */
const signature = (entry: SiteEntry) => (entry.kind === "custom" ? JSON.stringify([entry.custom.css, entry.custom.js]) : entry.kind)

/**
 * Custom JS runs in a system-principal sandbox whose prototype is the page: it has the page's DOM
 * through Xrays, Zencast's `site` API, and the browser's full privileges.
 */
function runScript(win: Window, run: SiteRun, title: string, source: string) {
  const sandbox = Cu.Sandbox(Services.scriptSecurityManager.getSystemPrincipal(), {
    sandboxPrototype: win,
    wantXrays: true,
    sandboxName: `Zencast site extension: ${title}`,
  })
  Reflect.set(sandbox, "site", run)
  run.onCleanup(() => Cu.nukeSandbox(sandbox))
  Cu.evalInSandbox(source, sandbox, "latest", `zencast-site:${encodeURIComponent(title)}`, 1)
}

function start(entry: SiteEntry, win: Window & typeof globalThis, host: SiteHost): SiteRun {
  const run = createSiteApi(win, host)
  try {
    if (entry.kind === "builtin") {
      if (entry.extension.css) run.style(entry.extension.css)
      entry.extension.start?.(run)
    } else {
      if (entry.custom.css.trim()) run.style(entry.custom.css)
      if (entry.custom.js.trim()) runScript(win, run, entry.title, entry.custom.js)
    }
  } catch (error) {
    console.error(`[zencast] site extension "${entry.title}"`, error)
  }
  return run
}

export class ZencastSitesChild extends JSWindowActorChild {
  #running = new Map<string, { signature: string; run: SiteRun }>()
  #watching = false
  #onStateChange = (event: Event) => {
    if ("changedKeys" in event && Array.isArray(event.changedKeys) && event.changedKeys.includes(SITES_STATE_KEY)) this.#sync()
  }

  /** DOMContentLoaded. */
  handleEvent() {
    this.#sync()
  }

  /** The browser asks pages that loaded before it registered the actor to start. */
  receiveMessage() {
    this.#sync()
  }

  didDestroy() {
    if (this.#watching) Services.cpmm.sharedData.removeEventListener("change", this.#onStateChange)
    for (const { run } of this.#running.values()) run.stop()
    this.#running.clear()
  }

  #sync() {
    const win = this.contentWindow
    if (!win || !/^https?:$/.test(win.location.protocol)) return
    if (!this.#watching) {
      this.#watching = true
      Services.cpmm.sharedData.addEventListener("change", this.#onStateChange)
    }
    const state = readState()
    const wanted = new Map((state ? entriesFor(win.location.hostname, state) : []).filter((entry) => entry.on).map((entry) => [entry.id, entry]))
    for (const [id, running] of this.#running) {
      const entry = wanted.get(id)
      if (entry && signature(entry) === running.signature) continue
      running.run.stop()
      this.#running.delete(id)
    }
    const host: SiteHost = {
      keyTarget: this.docShell.chromeEventHandler ?? win,
      notify: (text) => this.sendAsyncMessage(NOTIFY_MESSAGE, text),
      saveImages: async (folder, images) => {
        const paths = await this.sendQuery(SAVE_IMAGES_MESSAGE, { folder, images })
        return Array.isArray(paths) ? paths.map((path) => (typeof path === "string" ? path : null)) : images.map(() => null)
      },
    }
    for (const [id, entry] of wanted) {
      if (!this.#running.has(id)) this.#running.set(id, { signature: signature(entry), run: start(entry, win, host) })
    }
  }
}
