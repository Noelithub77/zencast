// Where ChatGPT's own virtual list places each turn, rendered or not: its guess until a turn first
// renders, exact after. Read from the list's React state, a private internal: when it changes, this
// returns null and the navigator estimates from the turns on screen.
const TURN = "data-turn-key"

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null

/** The page's own view of a node, past the Xray wrapper that hides its React fields. */
const pageView = (node: Element): unknown => Reflect.get(node, "wrappedJSObject")

/** The component that renders the turns: its `entries` prop lists every loaded one. */
function transcript(doc: Document): Record<string, unknown> | null {
  const turn = doc.querySelector(`[${TURN}]`)
  const page = turn && pageView(turn)
  if (!isRecord(page)) return null
  const fiberKey = Object.keys(page).find((name) => name.startsWith("__reactFiber"))
  let fiber: unknown = fiberKey ? page[fiberKey] : null
  while (isRecord(fiber)) {
    const props = fiber.memoizedProps
    if (isRecord(props) && "historyLoadingContent" in props) return fiber
    fiber = fiber.return
  }
  return null
}

/** The chat's last turn in the page, by key; null when it can't be read. */
export function lastTurn(doc: Document): string | null {
  const props = transcript(doc)?.memoizedProps
  const entries = isRecord(props) ? props.entries : null
  const last: unknown = Array.isArray(entries) ? entries[entries.length - 1] : null
  return isRecord(last) && typeof last.turnKey === "string" ? last.turnKey : null
}

/** The transcript's list API (`getEntryGeometry`, `scrollToKey`), kept in one of its hooks. */
function listApi(doc: Document): Record<string, unknown> | null {
  const fiber = transcript(doc)
  if (!fiber) return null
  for (let hook = fiber.memoizedState; isRecord(hook); hook = hook.next) {
    const value = hook.memoizedState
    if (isRecord(value) && typeof value.getEntryGeometry === "function") return value
  }
  return null
}

/** Each turn's top in ChatGPT's list, by turn key; null when the list can't be read. */
export function turnTops(doc: Document): ((key: string) => number | null) | null {
  const api = listApi(doc)
  const geometry = api?.getEntryGeometry
  if (typeof geometry !== "function") return null
  return (key) => {
    try {
      const entry: unknown = Reflect.apply(geometry, api, [key])
      return isRecord(entry) && typeof entry.startPx === "number" ? entry.startPx : null
    } catch {
      return null
    }
  }
}
