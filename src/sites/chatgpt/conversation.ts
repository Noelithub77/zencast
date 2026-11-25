// Reads a chat from ChatGPT's own backend, the same calls its web app makes, with the signed-in
// session. Private API: anything unexpected gives null, and the navigator keeps the page's list.

export interface Prompt {
  id: string
  text: string
}

export interface Conversation {
  /** User messages on the chat's current branch, oldest first. Some never show in the page. */
  prompts: Prompt[]
  /** Every message id on the branch to the id of the prompt it answers (a prompt maps to itself). */
  owners: Map<string, string>
}

const CHAT_PATH = /\/c\/([0-9a-f-]{36})/

/** The chat's id from a path like `/c/<id>` or `/g/<gpt>/c/<id>`; null on a new chat. */
export const conversationId = (path: string): string | null => CHAT_PATH.exec(path)?.[1] ?? null

type Json = Record<string, unknown>
export const isJson = (value: unknown): value is Json => typeof value === "object" && value !== null && !Array.isArray(value)
export const field = (value: unknown, key: string): unknown => (isJson(value) ? value[key] : undefined)

/** Fetches through the page so the request carries its cookies, and parses here, outside the page's compartment. */
async function getJson(win: Window, url: string, headers?: Record<string, string>): Promise<unknown> {
  const response = await win.fetch(url, { credentials: "include", headers })
  if (!response.ok) throw new Error(`${url}: ${response.status}`)
  return JSON.parse(await response.text())
}

/** The messages from the root to `current_node`, oldest first. */
export function branchOf(conversation: unknown): unknown[] | null {
  const mapping = field(conversation, "mapping")
  let node = field(conversation, "current_node")
  if (!isJson(mapping) || typeof node !== "string") return null
  const branch: unknown[] = []
  for (let guard = 0; typeof node === "string" && guard < 100_000; guard++) {
    const entry = mapping[node]
    branch.push(field(entry, "message"))
    node = field(entry, "parent")
  }
  return branch.reverse()
}

export const isHidden = (message: unknown) => field(field(message, "metadata"), "is_visually_hidden_from_conversation") === true

/** The branch's prompts and which prompt each message answers. */
function parseConversation(conversation: unknown): Conversation | null {
  const branch = branchOf(conversation)
  if (!branch) return null
  const prompts: Prompt[] = []
  const owners = new Map<string, string>()
  let owner: string | null = null
  for (const message of branch) {
    const id = field(message, "id")
    if (typeof id !== "string") continue
    if (field(field(message, "author"), "role") === "user" && !isHidden(message)) {
      const parts = field(field(message, "content"), "parts")
      const text = Array.isArray(parts) ? parts.filter((part): part is string => typeof part === "string").join(" ") : ""
      prompts.push({ id, text: text.replace(/\s+/g, " ").trim() })
      owner = id
    }
    if (owner) owners.set(id, owner)
  }
  return { prompts, owners }
}

/** The chat as ChatGPT's API returns it; null when signed out. */
export async function fetchRaw(win: Window, id: string): Promise<unknown> {
  const token = field(await getJson(win, "/api/auth/session"), "accessToken")
  if (typeof token !== "string") return null
  return getJson(win, `/backend-api/conversation/${id}`, { authorization: `Bearer ${token}` })
}

export async function fetchConversation(win: Window, id: string): Promise<Conversation | null> {
  return parseConversation(await fetchRaw(win, id))
}
