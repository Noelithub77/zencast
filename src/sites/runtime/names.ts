/** The JSWindowActor that runs site extensions in pages. */
export const SITES_ACTOR = "ZencastSites"

/** The shared-data key the browser publishes `SiteState` under for every content process. */
export const SITES_STATE_KEY = "zencast:sites"

/** Asks of the page's browser window, answered by `mod/site-extensions-parent.sys.mjs`. */
export const NOTIFY_MESSAGE = "notify"
export const SAVE_IMAGES_MESSAGE = "save-images"
