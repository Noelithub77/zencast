# Settings source-map investigation

Investigated on 2026-12-07 with Vite 8.3.5 and `@tailwindcss/vite` 4.3.3.

## Finding

`vite build --mode settings --sourcemap` succeeds but reports `SOURCEMAP_BROKEN` for `@tailwindcss/vite:generate:build`. This does not establish that the JavaScript map is broken.

Tailwind's [versioned plugin source](https://github.com/tailwindlabs/tailwindcss/blob/v4.3.3/packages/%40tailwindcss-vite/src/index.ts#L168-L176) enables its compiler's maps from `css.devSourcemap`, which is off by default, even when the build requests source maps. Its [CSS transform](https://github.com/tailwindlabs/tailwindcss/blob/v4.3.3/packages/%40tailwindcss-vite/src/index.ts#L619-L626) returns no map when that flag is off. The installed plugin has the same behavior. Vite's [`build.sourcemap` option](https://v8.vite.dev/config/build-options#build-sourcemap) controls production map output separately.

The mismatch explains why requesting production maps alone emits the warning. It is not a normal-build failure or evidence of a rendering defect.

## Reproduction and bounded workaround

Run from the repository root. Both commands write only to temporary output directories:

```sh
pnpm exec vite build --mode settings --sourcemap --outDir /tmp/zencast-sourcemap-check
```

To let Tailwind supply its transform map as well:

```sh
node --input-type=module <<'JS'
import { build } from 'vite'
await build({
  mode: 'settings',
  css: { devSourcemap: true },
  build: { sourcemap: true, outDir: '/tmp/zencast-sourcemap-enabled' },
})
JS
```

The first command emits the warning; the second completes without it. This is a diagnostic invocation, not a new project operator command.

## Verification

Compared the two builds:

- JavaScript is byte-identical after removing the trailing `sourceMappingURL` comment: 671,932 bytes, SHA-256 `ce7513628c2085b911b7b14d3d37ee9c8a370906916dcb97a7f3750255118e99`.
- CSS is byte-identical: 211,022 bytes, SHA-256 `104c181bc092923e0a3a3a17591800b579c4daea5e3805ffa21c808ff83fe4c7`.
- Decoding the source-map segments gives the same 146,030 generated-to-original mappings in both builds. All 261 referenced source paths and their embedded contents match.
- Enabling the flag adds seven unused CSS entries to the JavaScript map's source list. Inserting those entries shifts source indexes, so the raw mapping strings differ even though the decoded mappings match. An initial assertion of raw-map identity failed for that reason; decoded comparison passed.
- Several added CSS source paths contain duplicated absolute path prefixes. None is referenced by the JavaScript mappings.
- Neither build emits a standalone `.css.map`. Removing the warning therefore does not demonstrate usable production CSS debugging.

## Scope and disposition

The settings JavaScript map remains usable for mapping and attribution despite this warning. An estimate based only on original source-file lengths is still not an emitted bundle-size measurement.

Leave normal builds unchanged: they do not request source maps, and both diagnostic builds produce the same application code and CSS. Keep the invocation above for future settings JavaScript analysis. No dependency update, warning suppression, runtime change, or profile install is needed for this investigation.

The palette's separate CSS-hoisting and script-rewriting plugin was not tested here; do not extend these settings-build conclusions to it without separate checks. The CSS-path follow-up below narrows the remaining CSS limitation.


## CSS-path follow-up

The owner requested investigation of the malformed CSS paths as well.

### Where the paths change

Captured the Tailwind build transform's returned CSS and map before Vite's CSS processing, once with default optimization and once with `tailwindcss({ optimize: false })`. This used temporary in-memory plugin instrumentation, without editing installed dependencies or project configuration.

- Without Tailwind optimization, the compiler returns six absolute CSS source paths. They resolve to real files, including `/home/noel/Projects/hobby/zencast/src/settings/settings.css`.
- With optimization, the map contains a synthetic `input.css` entry and the six original paths without their leading `/`.
- Vite/Rolldown then treats those paths as relative to the module directory. This explains the duplicated prefix in the final JavaScript map: `.../zencast/home/noel/Projects/hobby/zencast/...`.
- In the emitted JavaScript map, none of the seven optimized CSS paths resolves to a file; all six unoptimized CSS paths resolve correctly. These are still unused by the JavaScript mapping segments.

Tailwind's [build hook](https://github.com/tailwindlabs/tailwindcss/blob/v4.3.3/packages/%40tailwindcss-vite/src/index.ts#L395-L400) passes its compiler map into `optimize()`. The [optimizer](https://github.com/tailwindlabs/tailwindcss/blob/v4.3.3/packages/%40tailwindcss-node/src/optimize.ts#L26-L57) invokes Lightning CSS with `filename: 'input.css'` by default and forwards the input map. The raw compiler-map serializer [passes through the original source URLs](https://github.com/tailwindlabs/tailwindcss/blob/v4.3.3/packages/%40tailwindcss-node/src/source-maps.ts#L27-L36).

A direct call to the installed Lightning CSS 1.32.0 with the captured compiler CSS and map reproduces the lost leading slash on its first pass. Vite is not needed to reproduce it. The already-installed Lightning CSS 1.33.0 also reproduces the path behavior. Setting an absolute `filename`, setting `projectRoot`, or converting the input sources to `file:///` URLs did not preserve absolute source paths in these probes. No dependency version was changed.

### Mapping accuracy beyond paths

Queried the captured raw maps using the installed `source-map-js` consumer:

- The unoptimized final `body` selector maps to `src/settings/settings.css`, line 6; its background declaration maps to line 7, as expected.
- The optimized selector maps to Nunito's `index.css`, line 25, and the checked declarations map to that font stylesheet's line 33. These locations are wrong.
- A direct first Lightning CSS pass already maps the selector to Nunito's line 33; a second pass maps it to line 25. This reproduces inaccurate CSS positions before Vite's map composition.

The mapping defect is demonstrated for this concrete rule. It does not imply that every CSS mapping is wrong, or that the generated CSS is wrong.

### Diagnostic workaround and remaining boundary

For inspecting Tailwind's generated CSS, enable `css.devSourcemap` and disable **Tailwind's** optimizer using `tailwindcss({ optimize: false })`. Capture the transform's returned CSS and map together before Vite processes it. This preserves the source paths and the checked rule's source locations. Disabling only Vite's `build.cssMinify` is not the same thing: Tailwind still runs its optimizer.

Do not attach that transform map to the final emitted CSS: Vite subsequently rewrites asset URLs and minifies the CSS, so the generated positions can change. Vite's [CSS asset emission](https://github.com/vitejs/vite/blob/v8.3.5/packages/vite/src/node/plugins/css.ts#L873-L889) finalizes and emits the CSS string without an accompanying CSS map in this tested pipeline. Both optimized and unoptimized settings builds still emit no `.css.map`.

Leave normal builds unchanged. This investigation establishes an upstream optimizer boundary and a limited transform-level diagnostic workaround; it does not implement final production CSS source maps or justify changing production optimization.
