# Tadoku Paper brand assets

`cut-meter.svg` is the canonical monochrome mark; its geometry is pinned by
`src/foundations/foundations.test.ts`. The reversed and accent exports are
secondary variants: the violet bar never carries information the monochrome
silhouette lacks.

The accent and reversed wordmarks are the original artwork from
`frontend/packages/ui/components/logo.svg` and `logo-light.svg`; keep them
byte-identical apart from the trailing newline. These assets are covered by the
repository's MIT license.

`favicon.svg` is the scalable source. The sized favicons and
`apple-touch-icon.svg` use the approved small-size adjustment (15/16/15-pixel
bars and a 10-unit cut), not the canonical geometry. Applications may rasterize
these sources without altering their view boxes.
