export interface Visit {
  url: string
  title: string
  /** Last visit, in milliseconds. */
  visited: number
}

export interface HistoryPage extends Visit {
  description: string
  siteName: string
  frecency: number
}

export interface HistoryQuery {
  text: string
  grouped: boolean
  limit: number
}

export type WorkerCommand =
  | { type: "update"; pages: HistoryPage[]; removed: string[] }
  | { type: "search"; query: HistoryQuery }

export type WorkerRequest = { id: number } & WorkerCommand
export type WorkerReply = { id: number; visits: Visit[] } | { id: number; error: string }
