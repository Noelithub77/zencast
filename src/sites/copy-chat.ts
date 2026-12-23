// Copies a chat to the clipboard as Markdown, shared by every site's copy extension. Its images are
// saved to Downloads and linked by path, and each is put on the clipboard before the text, so
// Windows' clipboard history (Win+V) offers them one by one while a paste gives the text.
import { chatMarkdown, type ChatMessage } from "./markdown"
import type { SavedImage, SiteApi } from "./types"

export interface Chat {
  title: string
  messages: ChatMessage[]
}

interface ChatSite {
  /** How the site names its side of a chat. */
  assistant: string
  /** The open chat's id; null when none is open. */
  chatId(): string | null
  read(id: string): Promise<Chat | null>
  /** Downloads one of the chat's images; null when the site no longer has it. */
  image(id: string, chat: string): Promise<{ type: string; data: ArrayBuffer } | null>
}

// Clipboard history drops entries replaced faster than this.
const CLIPBOARD_GAP_MS = 400

const count = (number: number, noun: string) => `${number} ${noun}${number === 1 ? "" : "s"}`

export function copyChatOn(site: SiteApi, combo: string, source: ChatSite) {
  let busy = false

  async function loadImages(chat: Chat, id: string): Promise<{ ids: string[]; images: SavedImage[] }> {
    const ids: string[] = []
    const images: SavedImage[] = []
    for (const image of chat.messages.flatMap((message) => message.images)) {
      if (ids.includes(image.id)) continue
      const loaded = await source.image(image.id, id).catch((error: unknown) => console.warn("[zencast] a chat image couldn't be downloaded", error))
      if (!loaded) continue
      ids.push(image.id)
      images.push({ ...loaded, name: image.name })
    }
    return { ids, images }
  }

  async function copy(id: string) {
    const chat = await source.read(id)
    if (!chat?.messages.length) return site.notify("This chat couldn't be read")
    const total = new Set(chat.messages.flatMap((message) => message.images.map((image) => image.id))).size
    if (total) site.notify(`Copying chat with ${count(total, "image")}`)
    const { ids, images } = await loadImages(chat, id)
    const saved = images.length ? await site.saveImages(chat.title || "Chat", images) : []
    const paths = new Map(ids.flatMap((image, i) => (saved[i] ? [[image, saved[i]]] : [])))
    for (const image of images) {
      try {
        site.copyImage(image)
        await new Promise((done) => site.window.setTimeout(done, CLIPBOARD_GAP_MS))
      } catch (error) {
        console.warn("[zencast] a chat image couldn't be put on the clipboard", error)
      }
    }
    site.copy(chatMarkdown(chat.title, source.assistant, chat.messages, paths))
    const prompts = count(chat.messages.filter((message) => message.role === "prompt").length, "prompt")
    const missing = total - paths.size
    site.notify(`Copied chat: ${prompts}${total ? `, ${count(paths.size, "image")}` : ""}${missing ? ` (${missing} missing)` : ""}`)
  }

  site.keys({
    [combo]: () => {
      const id = source.chatId()
      if (!id) return false
      if (busy) return
      busy = true
      void copy(id)
        .catch((error: unknown) => {
          console.warn("[zencast] copying a chat", error)
          site.notify(String(error).includes(": 429") ? `${source.assistant} is limiting requests, try again later` : "Couldn't copy this chat")
        })
        .finally(() => (busy = false))
    },
  })
}
