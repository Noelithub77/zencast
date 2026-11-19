// Where ChatGPT's own virtual list places each turn, rendered or not: its guess until a turn first
// renders, exact after. Read from the list's React state, a private internal: when it changes, this
// returns null and the navigator estimates from the turns on screen.
const TURN = "data-turn-key"

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null

/** The page's own view of a node, past the Xray wrapper that hides its React fields. */
const pageView = (node: Element): unknown => Reflect.get(node, "wrappedJSObject")

/** The transcript's list API (`getEntryGeometry`, `scrollToKey`), kept in a hook of the component that renders the turns. */
function listApi(doc: Document): Record<string, unknown> | null {
  const turn = doc.querySelector(`[${TURN}]`)
  const page = turn && pageView(turn)
  if (!isRecord(page)) return null
  const fiberKey = Object.keys(page).find((name) => name.startsWith("__reactFiber"))
  let fiber: unknown = fiberKey ? page[fiberKey] : null
  while (isRecord(fiber)) {
    const props = fiber.memoizedProps
    if (isRecord(props) && "historyLoadingContent" in props) break
    fiber = fiber.return
  }
  if (!isRecord(fiber)) return null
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
