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

Production CSS maps and the malformed unused CSS paths remain outside the verified result. The palette's separate CSS-hoisting and script-rewriting plugin was not tested here; do not extend these settings-build conclusions to it without separate checks.
