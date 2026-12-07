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

## Optimizer internals: root causes

The owner requested a deeper trace into the optimizer. Two separate mechanisms explain the observed failures.

### Absolute paths become relative without a usable root

Lightning CSS 1.32.0's [Node transform](https://github.com/parcel-bundler/lightningcss/blob/v1.32.0/napi/src/lib.rs#L781-L788) loads the incoming map using a root of `/`, composes it, and serializes with `to_json(None)`. Its [lockfile](https://github.com/parcel-bundler/lightningcss/blob/v1.32.0/Cargo.lock#L938-L942) identifies `parcel_sourcemap` 2.1.1.

In that map library, [`add_source`](https://github.com/parcel-bundler/source-map/blob/v2.1.1/parcel_sourcemap/src/lib.rs#L199-L212) makes source paths relative to the map's project root. Its [path helper](https://github.com/parcel-bundler/source-map/blob/v2.1.1/parcel_sourcemap/src/utils.rs#L53-L78) turns `/fixture/settings.css` relative to `/` into `fixture/settings.css`. Serialization without a source root leaves the consumer no indication that the path was relative to the filesystem root rather than the map file. Vite's later relative-path resolution then adds the project path again.

The tiny fixture below reproduces this even with entirely ASCII CSS; it is independent of the column defect.

### Generated columns use inconsistent string units

[ECMA-426 defines CSS source-map columns in UTF-16 code units](https://tc39.es/ecma426/#sec-terms-and-definitions). Lightning CSS 1.32.0's [printer](https://github.com/parcel-bundler/lightningcss/blob/v1.32.0/src/printer.rs) increments its generated column by Rust string byte length in `write_str` and `write_str_with_newlines`. `write_char` increments it by one instead. These are not consistently UTF-16 column counts when output includes non-ASCII characters.

In the captured stylesheet, two Unicode minus signs (`−`) occur on the minified line before the final `body` rule. Each occupies three UTF-8 bytes but one UTF-16 code unit. The printer's mapping for the next rule is therefore four columns to the right of its actual position. The query at the selector falls back to the preceding font rule.

This is not merely a source-map consumer disagreement: Tailwind's second optimization pass consumes the shifted first-pass map. The [Node transform's composition call](https://github.com/parcel-bundler/lightningcss/blob/v1.32.0/napi/src/lib.rs#L781-L788) then propagates the incorrect source into the next map. Tailwind deliberately [runs Lightning CSS twice](https://github.com/tailwindlabs/tailwindcss/blob/v4.3.3/packages/%40tailwindcss-node/src/optimize.ts#L54-L57), with its second call at line 115.

### Minimal reproduction

Run from the repository root. This uses the existing transitive dependencies through Tailwind's own resolution context and changes no files:

```sh
node --input-type=module <<'JS'
import { createRequire } from 'node:module'

const requireTailwind = createRequire(import.meta.resolve('@tailwindcss/vite'))
const requireNode = createRequire(requireTailwind.resolve('@tailwindcss/node'))
const { transform } = requireNode('lightningcss')
const { SourceMapConsumer, SourceMapGenerator } = requireNode('source-map-js')

for (const character of ['-', '−']) {
  let code = `a::before { content: "${character}"; }\nbody { background: black; }\n`
  const input = new SourceMapGenerator()
  for (const [line, source, originalLine] of [
    [1, '/fixture/fonts.css', 10],
    [2, '/fixture/settings.css', 20],
  ]) {
    input.addMapping({
      generated: { line, column: 0 },
      original: { line: originalLine, column: 0 },
      source,
    })
  }
  let map = input.toString()
  for (let pass = 1; pass <= 2; pass++) {
    const output = transform({
      filename: 'input.css', code: Buffer.from(code),
      sourceMap: true, inputSourceMap: map, minify: true,
    })
    code = output.code.toString()
    map = output.map.toString()
    const consumer = new SourceMapConsumer(JSON.parse(map))
    const body = code.indexOf('body')
    console.log(character, pass, {
      selector: consumer.originalPositionFor({ line: 1, column: body }),
      declaration: consumer.originalPositionFor({ line: 1, column: body + 5 }),
    })
  }
}
JS
```

Expected correct result: both locations point to `/fixture/settings.css`, line 20, after either pass.

Observed with Lightning CSS 1.32.0:

- ASCII `-`: both locations point to `fixture/settings.css`, line 20, on both passes. The missing root remains visible.
- Unicode `−`, first pass: the selector points to `fixture/fonts.css`, line 10; the declaration still points to `fixture/settings.css`, line 20.
- Unicode `−`, second pass: both locations point to `fixture/fonts.css`, line 10.

Controls that passed:

- Replacing only the two Unicode minus signs with ASCII hyphens in the captured full stylesheet makes the `body` rule map to `settings.css`, line 6, after both passes. This was a diagnostic copy, not an application edit.
- In the two-rule fixture, converting the emitted map's generated byte columns to UTF-16 columns after each pass restores correct selector and declaration attribution through both passes. This validates the column-unit cause for the fixture; it is not a general production patch, especially because the printer's character and string write paths use different counting methods.

The project has no local fix applied to either dependency. Keep production code and CSS unchanged. For reliable transform-level investigation, use the unoptimized Tailwind map as described above. A proper upstream repair must preserve path-root semantics and count generated columns consistently; fixing only the path strings would not repair the wrong-source composition.
