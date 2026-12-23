import assert from "node:assert/strict"
import { test } from "node:test"

import { collapseVisits, uniquePages } from "../../src/browser/page-url.ts"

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

test("history collapses repeated titles on the same host and keeps the most recent visit", () => {
  const visits = [
    { url: "https://study-hub.example/old", title: "Study Hub", visited: 100 },
    { url: "https://study-hub.example/console", title: "Calicut Study Space", visited: 400 },
    { url: "https://www.study-hub.example/latest?tab=1", title: "study hub ", visited: 300 },
    { url: "https://study-hub.example/mid", title: "Study Hub", visited: 200 },
  ]
  const collapsed = collapseVisits(visits)
  assert.deepEqual(
    collapsed.map((group) => group.visit),
    [visits[2], visits[1]],
  )
  assert.deepEqual(collapsed[0].urls, [
    "https://study-hub.example/old",
    "https://www.study-hub.example/latest?tab=1",
    "https://study-hub.example/mid",
  ])
})

test("history keeps untitled pages distinct while collapsing their fragments to the latest visit", () => {
  const visits = [
    { url: "https://example.com/a#first", title: "", visited: 100 },
    { url: "https://example.com/a#second", title: "", visited: 250 },
    { url: "https://example.com/b", title: "", visited: 150 },
  ]
  const collapsed = collapseVisits(visits)
  assert.deepEqual(
    collapsed.map((group) => group.visit),
    [visits[1], visits[2]],
  )
})
