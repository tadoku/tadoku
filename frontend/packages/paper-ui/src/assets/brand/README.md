# Tadoku Paper brand assets

`cut-meter.svg` is the canonical monochrome mark; its geometry is pinned by
`src/foundations/foundations.test.ts`. The reversed and accent exports are
secondary variants: the violet bar never carries information the monochrome
silhouette lacks.

`wordmark.svg` is the lowercase wordmark: the Cut Meter in violet and the word in
ink, in their light-theme colours. Applications render `Wordmark` from `paper-ui`
instead, which draws the same outlines from the theme's colour tokens; the same
test keeps the two alike. The email header logo is rendered from the file
(`services/tadoku-email/logo/render.sh`).

These assets are covered by the repository's MIT license.

`favicon.svg` is the scalable source. The sized favicons and
`apple-touch-icon.svg` use the approved small-size adjustment (15/16/15-pixel
bars and a 10-unit cut), not the canonical geometry. Applications may rasterize
these sources without altering their view boxes.
