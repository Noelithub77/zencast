// Copies the open ChatGPT chat on Ctrl+Alt+C: every prompt and answer, with its images.
import { copyChatOn } from "../copy-chat"
import type { SiteApi, SiteExtension } from "../types"
import { conversationId, fetchFile, fetchRaw } from "./conversation"
import { lastTurn } from "./geometry"
import { parseTranscript } from "./transcript"

function start(site: SiteApi) {
  copyChatOn(site, "ctrl+alt+c", {
    assistant: "ChatGPT",
    chatId: () => conversationId(site.window.location.pathname),
    read: async (id) => {
      const last = lastTurn(site.document)
      return parseTranscript(await fetchRaw(site.window, id), last)
    },
    image: (id, chat) => fetchFile(site.window, id, chat),
  })
}

export const extension: SiteExtension = {
  id: "chatgpt.copy",
  title: "Copy chat",
  description: "Copy every prompt and answer, with images, as Markdown",
  matches: ["chatgpt.com", "chat.openai.com"],
  keys: [{ keys: "ctrl+alt+c", title: "Copy chat" }],
  start,
}
