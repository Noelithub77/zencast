# Benchmark sampling

The search timing buffer holds at most 200 samples. Repeated opens fill it before the typing phase; slicing from the previous length then returns no samples. The empty metric previously passed its budget.

- **[chosen]** Reset the existing in-memory timing buffers before each benchmark phase with `Zencast.perf(true)`. Calls without an argument keep their existing behavior.
- Require at least one sample before any metric can pass. Keep the existing latency budgets.
- Cover full-buffer reset and missing samples with fast, typed regression tests; verify actual search samples in isolated Zen.

## Verification

- The baseline `pnpm ops bench --json` returned zero search samples with `ok: true`; both regression tests failed before the repair.
- `node --test scripts/ops/e2e.test.ts`: both regressions now pass. The test imports the real browser timing module and references DOM types so the Node TypeScript project checks it without relaxing type safety.
- `pnpm ops build` and `pnpm lint`: pass. The pre-existing settings bundle size warning remains.
- Repaired `pnpm ops bench --json`, 301 tabs: 158 search samples, p95 4.22 ms against 4 ms; command correctly exits 1. Open p95 23.37 ms and keystroke p95 16.47 ms pass their existing budgets. **[chosen]** Record this overrun and finish the sampling repair; search optimization stays out of scope and budgets are unchanged.
- `pnpm ops e2e --json`: all 59 interaction scenarios pass, including first-open typing.
- Installed the rebuilt mod into the default profile after a dry run. The running browser was not restarted.
