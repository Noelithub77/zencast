// Runs site extensions in web pages: registers the content actor once per browser session and
// publishes the site state from config to every content process through shared data.
import { onConfigChange, readConfig, updateConfig, type SiteState } from "@/shared/config"
import { entriesFor, withSiteOn } from "@/sites/catalog"
import { SITES_ACTOR, SITES_STATE_KEY } from "@/sites/runtime/names"

const BASE = "chrome://sine/content/zencast/"

let published = ""

function publish(state: SiteState) {
  const json = JSON.stringify(state)
  if (json === published) return
  published = json
  Services.ppmm.sharedData.set(SITES_STATE_KEY, state)
  Services.ppmm.sharedData.flush()
}

const isWeb = (browser: XULBrowser | null) => !!browser && ["http", "https"].includes(browser.currentURI?.scheme ?? "")

/** Pages already loaded when the actor was registered never saw its DOMContentLoaded; wake them. */
function startOpenPages() {
  for (const win of Services.wm.getEnumerator("navigator:browser")) {
    for (const tab of win.gBrowser?.tabs ?? []) {
      const browser = tab.linkedBrowser
      if (!isWeb(browser)) continue
      try {
        browser?.browsingContext?.currentWindowGlobal?.getActor(SITES_ACTOR).sendAsyncMessage("sync")
      } catch {
        // The page is mid-navigation; its new document starts on DOMContentLoaded.
      }
    }
  }
}

function register(): boolean {
  try {
    ChromeUtils.registerWindowActor(SITES_ACTOR, {
      parent: { esModuleURI: `${BASE}site-extensions-parent.sys.mjs` },
      child: { esModuleURI: `${BASE}site-extensions.sys.mjs`, events: { DOMContentLoaded: {} } },
      matches: ["*://*/*"],
      messageManagerGroups: ["browsers"],
      safeForUntrustedWebProcess: true,
    })
    return true
  } catch {
    // Another window registered it.
    return false
  }
}

export function watchSiteExtensions(win: Window): () => void {
  publish(readConfig().sites)
  if (register()) startOpenPages()
  const stop = onConfigChange((config) => publish(config.sites))
  return () => {
    stop()
    const others = [...Services.wm.getEnumerator("navigator:browser")].some((other) => other !== win && !!other.Zencast)
    if (others) return
    try {
      ChromeUtils.unregisterWindowActor(SITES_ACTOR)
    } catch {
      // Never registered.
    }
    Services.ppmm.sharedData.delete(SITES_STATE_KEY)
    Services.ppmm.sharedData.flush()
    published = ""
  }
}

/** Extensions that match the tab's page, on or off; none outside the web. */
export function siteEntriesForTab(tab: XULTab) {
  const browser = tab.linkedBrowser
  if (!isWeb(browser)) return []
  const host = browser?.currentURI?.host ?? ""
  return host ? entriesFor(host, readConfig().sites) : []
}

export function setSiteOn(id: string, on: boolean) {
  updateConfig((config) => ({ ...config, sites: withSiteOn(config.sites, id, on) }))
}
