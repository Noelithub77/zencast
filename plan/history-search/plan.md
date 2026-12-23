# Fuzzy history search

- **[chosen]** One MiniSearch worker shared across Zen windows. The prototype found 39 of 40 expected pages in the top five at 100,000 synthetic pages. The most forgiving `uFuzzy` configuration tested found 34 of 40 and used less heap. FlexSearch answered fastest and missed more targets.
- **[chosen]** Match errors in the history results while keeping the query as typed. Use Places titles, URLs, descriptions, and site names. Root search groups by title and hostname and opens the newest matching visit. The History scope shows individual visits by day.
- Build the in-memory index in recent-first batches. Apply visit, title, removal, and clear events. Places in Zen 1.24.1b saved descriptions and site names without emitting a metadata-only notification, so recheck those fields after visits.
- The Windows ESM benchmark import was repaired with a relative import. Windows profile discovery, commands, and cleanup landed in `52f2231`. The shipped worker uses a registered chrome URL since Zen rejected `file://` in isolation. The operator drains timing samples between phases and rejects missing samples.
- The lockfile contains only the MiniSearch additions. A frozen install passed after removing unrelated optional-peer rewrites from pnpm 12.
- Isolated Zen confirmed a match after the first batch, one shared index across two windows, and clearing the index when Places history is cleared. It also found metadata saved after the initial visit refresh, including when the visit arrived before the worker started.
- The Windows build, lint, and all 58 headless scenarios passed. The default benchmark with 301 tabs measured a 2.13 ms palette-search p95 across 154 samples and a 13.49 ms keystroke p95.
