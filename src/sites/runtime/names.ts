/** The JSWindowActor that runs site extensions in pages. */
export const SITES_ACTOR = "ZencastSites"

/** The shared-data key the browser publishes `SiteState` under for every content process. */
export const SITES_STATE_KEY = "zencast:sites"

/** Asks the page's browser window for a toast; `mod/site-extensions-parent.sys.mjs` answers it. */
export const NOTIFY_MESSAGE = "notify"
