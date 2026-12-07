import assert from "node:assert/strict"
import { test } from "node:test"

import { uniquePages } from "../../src/browser/page-url.ts"

test("history collapses page fragments and excludes a page already open in a tab", () => {
  const page = "https://portwatch.example/fps/"
  const visits = [{ url: page + "#build=large" }, { url: page + "#build=small" }, { url: page + "?mode=compare" }]
  assert.deepEqual(uniquePages(visits), [visits[0], visits[2]])
  assert.deepEqual(uniquePages(visits, [page + "#build=current"]), [visits[2]])
})

test("web results exclude fragment variants of pages already supplied by history", () => {
  const history = ["https://example.com/article#intro"]
  const web = [{ url: "https://example.com/article#summary" }, { url: "https://example.com/other" }]
  assert.deepEqual(uniquePages(web, history), [web[1]])
})
