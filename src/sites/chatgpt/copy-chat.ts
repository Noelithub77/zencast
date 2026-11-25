// Copies the open ChatGPT chat, every prompt and answer, as Markdown on Ctrl+Alt+C.
import { chatMarkdown } from "../markdown"
import type { SiteApi, SiteExtension } from "../types"
import { conversationId, fetchRaw } from "./conversation"
import { lastTurn } from "./geometry"
import { parseTranscript } from "./transcript"

function start(site: SiteApi) {
  let busy = false

  async function copyChat(id: string) {
    if (busy) return
    busy = true
    try {
      const last = lastTurn(site.document)
      const chat = parseTranscript(await fetchRaw(site.window, id), last)
      if (!chat?.messages.length) return site.notify("This chat couldn't be read")
      site.copy(chatMarkdown(chat.title, "ChatGPT", chat.messages))
      const prompts = chat.messages.filter((message) => message.role === "prompt").length
      site.notify(`Copied chat: ${prompts} ${prompts === 1 ? "prompt" : "prompts"}`)
    } catch (error) {
      console.warn("[zencast] copying a ChatGPT chat", error)
      site.notify(String(error).includes(": 429") ? "ChatGPT is limiting requests, try again later" : "Couldn't copy this chat")
    } finally {
      busy = false
    }
  }

  site.keys({
    "ctrl+alt+c": () => {
      const id = conversationId(site.window.location.pathname)
      if (!id) return false
      void copyChat(id)
    },
  })
}

export const extension: SiteExtension = {
  id: "chatgpt.copy",
  title: "Copy chat",
  description: "Copy every prompt and answer as Markdown",
  matches: ["chatgpt.com", "chat.openai.com"],
  keys: [{ keys: "ctrl+alt+c", title: "Copy chat" }],
  start,
}
