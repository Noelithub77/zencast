import type { Command, CommandContext } from "@/commands/types"
import { comboFromEvent, hasModifier } from "@/shared/keys"
import type { BindingIndex } from "./bindings"

const CHORD_TIMEOUT_MS = 1500

export interface ChordHint {
  prefix: string
  options: Array<{ next: string; command: Command }>
}

interface EngineOptions {
  index: () => BindingIndex
  context: () => CommandContext
  /** True while the palette is open or the settings page is recording a shortcut. */
  paused: () => boolean
  /** True when the focused web page sees this key first and may use it as its own shortcut. */
  pageFirst: (event: KeyboardEvent, combo: string) => boolean
  /** True when the focused site keeps this key whether or not it uses it, so Zencast leaves it alone. */
  siteKeeps: (event: KeyboardEvent, combo: string) => boolean
  dispatch: (command: Command, event: KeyboardEvent) => void
  onChord: (hint: ChordHint | null) => void
}

function consume(event: KeyboardEvent) {
  event.preventDefault()
  event.stopImmediatePropagation()
  // Keeps the key from also reaching the web page in the content process.
  event.stopCrossProcessForwarding?.()
}

/**
 * Window-level keybinding engine. It listens in the capture phase so it runs before Zen's <key>
 * elements. A web page's own shortcuts win: a bound key goes to the page first and runs here only
 * when it comes back unused, except keys Firefox never gives pages, such as Ctrl+T, which run at once.
 */
export function startKeyEngine(win: Window, options: EngineOptions): () => void {
  let pending: string | null = null
  let timer: ReturnType<typeof setTimeout> | null = null
  // Firefox's <key> shortcuts run on keypress, which the page sends back separately from keydown, so a
  // key taken here after the page let it go would also run Firefox's (Alt+1 would open an essential).
  let swallowPress = false

  const clearPending = () => {
    if (timer) clearTimeout(timer)
    timer = null
    if (pending !== null) {
      pending = null
      options.onChord(null)
    }
  }

  const take = (event: KeyboardEvent) => {
    // Read first: consuming the reply clears its flag.
    swallowPress = event.isReplyEventFromRemoteContent
    consume(event)
  }

  const onKeyDown = (event: KeyboardEvent) => {
    if (!event.isReplyEventFromRemoteContent) swallowPress = false
    if (event.defaultPrevented || event.isComposing || options.paused()) return
    const combo = comboFromEvent(event)
    if (!combo) return
    // Fast path: plain typing never matches unless a chord is pending.
    if (pending === null && !hasModifier(combo) && !/^f\d/.test(combo)) return
    if (pending === null && options.siteKeeps(event, combo)) return

    const sequence = pending === null ? combo : `${pending} ${combo}`
    const index = options.index()
    const candidates = index.exact.get(sequence)
    const context = candidates && options.context()
    const command = context && candidates.find(
      (candidate) => (!candidate.when || candidate.when(context)) && (!candidate.keysWhen || candidate.keysWhen(context)),
    )
    const continuations = index.prefixes.get(sequence)
    // The page gets the key first; Gecko sends it back as a reply, marked default-prevented if the page used it.
    if ((command || continuations) && pending === null && !event.isReplyEventFromRemoteContent && options.pageFirst(event, combo)) {
      event.requestReplyFromRemoteContent()
      return
    }

    if (command) {
      take(event)
      clearPending()
      options.dispatch(command, event)
      return
    }

    if (continuations) {
      take(event)
      pending = sequence
      if (timer) clearTimeout(timer)
      timer = setTimeout(clearPending, CHORD_TIMEOUT_MS)
      options.onChord({ prefix: sequence, options: continuations })
      return
    }

    // An unknown key after a chord prefix is swallowed so it does not leak into the page.
    if (pending !== null) {
      consume(event)
      clearPending()
    }
  }

  const onKeyPress = (event: KeyboardEvent) => {
    if (!swallowPress) return
    swallowPress = false
    consume(event)
  }

  win.addEventListener("keydown", onKeyDown, { capture: true })
  win.addEventListener("keypress", onKeyPress, { capture: true })
  return () => {
    clearPending()
    win.removeEventListener("keydown", onKeyDown, { capture: true })
    win.removeEventListener("keypress", onKeyPress, { capture: true })
  }
}
