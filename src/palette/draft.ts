import type { Engine } from "@/browser/engines"
import type { Scope } from "./scopes"

/** What was typed in the root list, kept when the palette closes before anything runs. */
export interface Draft {
  query: string
  scope: Scope | null
  engine: Engine | null
}

const EMPTY: Draft = { query: "", scope: null, engine: null }
let draft = EMPTY

export const readDraft = () => draft

export function saveDraft(next: Draft) {
  draft = next
}

export function clearDraft() {
  draft = EMPTY
}

// Search recall lives only in this browser window, alongside the unfinished draft.
const recent: Draft[] = []
let position = -1
let buffer = EMPTY

export function rememberDraft() {
  if (!draft.query.trim()) return
  const existing = recent.findIndex((entry) => entry.query === draft.query && entry.scope?.id === draft.scope?.id && entry.engine?.name === draft.engine?.name)
  if (existing >= 0) recent.splice(existing, 1)
  recent.unshift({ ...draft })
  recent.length = Math.min(recent.length, 50)
  resetRecall()
}

export function resetRecall() {
  position = -1
  buffer = EMPTY
}

/** Down past the newest search returns the input from before recall began. */
export function recallDraft(direction: -1 | 1, current: Draft): Draft | null {
  if (!recent.length || (position === -1 && direction === 1)) return null
  if (position === -1) buffer = { ...current }
  position = Math.max(-1, Math.min(recent.length - 1, position - direction))
  return position === -1 ? buffer : recent[position]
}
