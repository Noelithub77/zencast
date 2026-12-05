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

## Medium uppercase hint follow-up

The medium uppercase hint styling passes typecheck, focused lint, build and the focused Ctrl/Alt modifier scenario. A later 301-tab benchmark collected 155 search samples, with search p95 3.89 ms (pass), open p95 45.5 ms (budget 33.4 ms), and keystroke p95 17.48 ms (budget 16.7 ms). The focused modifier check ran concurrently, so this run does not isolate the styling's effect.

**[chosen]** Accept and record these small absolute overruns for this UI change; do not expand into performance optimization or raise the budgets. The owner chose to finish without another benchmark run.

## Smaller-capitals trial

Reduced the hint capitals to 20 px, preserving weight 600 and their 34 px layout slot. Typecheck, focused lint and build pass. The isolated 301-tab benchmark recorded open p95 34.44 ms (budget 33.4 ms), search p95 3.73 ms over 157 samples (pass), and keystroke p95 19.86 ms (budget 16.7 ms). First-open time was 161.58 ms. These measurements are not evidence that the font-size change caused a regression.

**[chosen]** Keep the styling trial scoped, record the timing overruns and leave budgets unchanged. Installed after a dry run; visual review remains with the owner after restarting Zen.

## Relaxed failure ceilings

**[chosen]** Raise open p95 to 50 ms and keystroke p95 to 25 ms; keep search at 4 ms and reject metrics with no samples. This later decision replaces the earlier instruction to keep all budgets unchanged. It changes benchmark acceptance only; browser runtime behaviour is unchanged. Updated the source comment to distinguish the one-frame typing goal from the failure ceiling.

Verification: both `node --test scripts/ops/e2e.test.ts` regressions, `pnpm typecheck` and focused lint pass. The isolated 301-tab benchmark passes with open p95 28.87 ms (39 samples), search p95 3.02 ms (156 samples) and keystroke p95 16.27 ms (63 samples). No browser rebuild or profile install is needed for this operator-only change.
