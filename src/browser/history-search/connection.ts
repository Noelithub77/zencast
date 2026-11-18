import workerUrl from "./worker?worker&url"

import type { Visit, WorkerCommand, WorkerReply, WorkerRequest } from "./types"

export class HistoryWorker {
  #worker = new ChromeWorker(workerUrl)
  #nextId = 0
  #pending = new Map<number, { resolve: (visits: Visit[]) => void; reject: (error: Error) => void }>()
  #error: Error | null = null

  constructor() {
    this.#worker.addEventListener("message", ({ data }: MessageEvent<WorkerReply>) => {
      const pending = this.#pending.get(data.id)
      if (!pending) return
      this.#pending.delete(data.id)
      if ("error" in data) pending.reject(new Error(data.error))
      else pending.resolve(data.visits)
    })
    this.#worker.addEventListener("error", (event) => this.close(new Error(event.message || "History worker failed")))
  }

  request(command: WorkerCommand): Promise<Visit[]> {
    if (this.#error) return Promise.reject(this.#error)
    const request: WorkerRequest = { ...command, id: ++this.#nextId }
    return new Promise((resolve, reject) => {
      this.#pending.set(request.id, { resolve, reject })
      try {
        this.#worker.postMessage(request)
      } catch (error) {
        this.#pending.delete(request.id)
        reject(error)
      }
    })
  }

  close(error: Error = new DOMException("History worker stopped", "AbortError")) {
    if (this.#error) return
    this.#error = error
    this.#worker.terminate()
    for (const request of this.#pending.values()) request.reject(error)
    this.#pending.clear()
  }
}
