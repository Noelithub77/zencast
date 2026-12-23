// The contract between Zencast and a site extension. Extensions run inside the page's content
// process with full privileges; everything they add through `SiteApi` is undone when they stop.

/** A key handler; returning false lets the key through to the page. */
export type KeyHandler = (event: KeyboardEvent) => boolean | void

/**
 * What a site extension gets to change a page. Grows by namespace (storage, messaging, browser calls)
 * as extensions need more; add to it here and in `runtime/api.ts`.
 */
export interface SiteApi {
  /**
   * The page's window and document, seen through Xray wrappers; `window.wrappedJSObject` is the page's own
   * view. The window has the page's constructors: `new site.window.PointerEvent(…)`.
   */
  readonly window: Window & typeof globalThis
  readonly document: Document
  /** The page's host, without "www.". */
  readonly host: string
  /** Adds CSS to the page as an author sheet, which the page's CSP cannot block. Returns a remover. */
  style(css: string): () => void
  /** Binds keys ("shift+up") before the page sees them, even in its text fields. */
  keys(bindings: Record<string, KeyHandler>): () => void
  /** addEventListener that is removed when the extension stops. */
  listen(target: EventTarget, type: string, handler: (event: Event) => void, options?: AddEventListenerOptions): () => void
  /**
   * Evaluates `expression` as a module script in the page's own realm, where its modules and React
   * state are live (a sandbox gets fresh copies), and resolves with its value as a string, or
   * "error: …" if it throws. Carries the page's CSP nonce; rejects after `timeoutMs`.
   */
  runInPage(expression: string, timeoutMs?: number): Promise<string>
  /** Puts text on the clipboard, at any time: no click or key press has to be recent. */
  copy(text: string): void
  /** Puts an image on the clipboard, replacing what's there; Windows' clipboard history keeps the last one. */
  copyImage(image: SavedImage): void
  /** Saves images under `Downloads/Zencast/<folder>`; resolves with their paths in order, null for one that wasn't saved. */
  saveImages(folder: string, images: SavedImage[]): Promise<Array<string | null>>
  /** Confirms an action in the browser with Zen's own toast. */
  notify(text: string): void
  /** Calls back at most once per frame while `target` changes; stops with the extension. */
  observe(target: Node, callback: () => void, options?: MutationObserverInit): () => void
  /** Runs when the extension is turned off or the page goes away. */
  onCleanup(cleanup: () => void): void
}

export interface SavedImage {
  name: string
  /** Its media type, such as "image/png". */
  type: string
  data: ArrayBuffer
}

export interface SiteKey {
  /** Display form, as the key sheet shows it ("shift+up"). */
  keys: string
  title: string
}

/** A built-in site extension: one file in `src/sites/<site>/` exporting `extension`. */
export interface SiteExtension {
  id: string
  title: string
  /** One short line for settings. */
  description?: string
  /** Hosts it runs on: "chatgpt.com" also covers its subdomains; "*" is every site. */
  matches: string[]
  keys?: SiteKey[]
  css?: string
  start?(site: SiteApi): void
}
