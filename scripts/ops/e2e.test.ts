/// <reference lib="dom" />

import assert from "node:assert/strict"
import { test } from "node:test"

import { perfSnapshot, record } from "../../src/palette/perf.ts"
import { runBench } from "./e2e.ts"

test("a metric with no samples cannot pass its latency budget", async () => {
  for (const missing of ["opens", "searches", "keystrokes"] as const) {
    const samples = { opens: [1, 2], searches: [1], keystrokes: [1] }
    samples[missing] = []
    const result = await runBench({ run: async () => ({ tabs: 1, ...samples }) }, { tabs: 1, opens: 2 })
    const metric = { opens: "open", searches: "search", keystrokes: "keystroke" } as const
    assert.equal(result.metrics[metric[missing]].ok, false, missing)
  }
})

test("reset discards a saturated timing buffer before the next benchmark phase", () => {
  for (let i = 0; i < 250; i++) record("search", i)
  assert.equal(perfSnapshot().search.length, 200)
  perfSnapshot(true)
  record("search", 0.5)
  assert.deepEqual(perfSnapshot().search, [0.5])
  perfSnapshot(true)
})
