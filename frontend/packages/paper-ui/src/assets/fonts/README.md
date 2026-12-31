# Paper font assets

The WOFF2 faces are generated from variable TrueType sources in the Google Fonts
repository at immutable commit
`2d85e20401920891efb7cd6272d6339685df2820` (retrieved 2026-08-08).

| Input | SHA-256 |
| --- | --- |
| `ofl/merriweather/Merriweather[opsz,wdth,wght].ttf` | `d0ed0e359e396af7ad05e73dffd11a3a4c326ea0d0283c56bd9361cb2cc86a96` |
| `ofl/opensans/OpenSans[wdth,wght].ttf` | `36643644f318a812aab2d2ed3bb98f8cf0872527f835fe9398d95fe6b9adb878` |

Reproduce them from this directory in a temporary Python environment;
`--no-recalc-timestamp` keeps output deterministic:

```sh
font_commit=2d85e20401920891efb7cd6272d6339685df2820
curl -fsSL "https://raw.githubusercontent.com/google/fonts/$font_commit/ofl/merriweather/Merriweather%5Bopsz%2Cwdth%2Cwght%5D.ttf" -o merriweather-variable.ttf
curl -fsSL "https://raw.githubusercontent.com/google/fonts/$font_commit/ofl/opensans/OpenSans%5Bwdth%2Cwght%5D.ttf" -o open-sans-variable.ttf
curl -fsSL "https://raw.githubusercontent.com/google/fonts/$font_commit/ofl/merriweather/OFL.txt" -o OFL-Merriweather.txt
curl -fsSL "https://raw.githubusercontent.com/google/fonts/$font_commit/ofl/opensans/OFL.txt" -o OFL-Open-Sans.txt
python3 -m pip install 'fonttools[woff]==4.59.0'
fonttools varLib.instancer merriweather-variable.ttf opsz=18 wdth=100 wght=700 --no-recalc-timestamp -o merriweather-700.ttf
fonttools varLib.instancer open-sans-variable.ttf wdth=100 wght=400 --no-recalc-timestamp -o open-sans-400.ttf
fonttools varLib.instancer open-sans-variable.ttf wdth=100 wght=600 --no-recalc-timestamp -o open-sans-600.ttf
fonttools varLib.instancer open-sans-variable.ttf wdth=100 wght=700 --no-recalc-timestamp -o open-sans-700.ttf
fonttools ttLib.woff2 compress merriweather-700.ttf -o merriweather-700.woff2
fonttools ttLib.woff2 compress open-sans-400.ttf -o open-sans-400.woff2
fonttools ttLib.woff2 compress open-sans-600.ttf -o open-sans-600.woff2
fonttools ttLib.woff2 compress open-sans-700.ttf -o open-sans-700.woff2
latin='U+0000-00FF,U+0100-0101,U+0112-0113,U+012A-012B,U+0131,U+014C-014D,U+0152-0153,U+016A-016B,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+2000-206F,U+20AC,U+2122,U+2190-2193,U+2212,U+2215,U+FEFF,U+FFFD'
for face in merriweather-700 open-sans-400 open-sans-600 open-sans-700; do
  pyftsubset "$face.woff2" --unicodes="$latin" --layout-features+=tnum --flavor=woff2 --no-recalc-timestamp --output-file="$face-latin.woff2"
done
```

A `-latin` file keeps kerning, ligatures, fractions and tabular figures; the other OpenType features, such as small
caps, are only in the full file. `src/tokens/fonts.ts` holds the same `latin` list and, for each family, the characters
that load its full file.

Both families use the SIL Open Font License 1.1; the upstream license texts are
included unmodified.

## Fallback faces

Until these files arrive, text uses the local fonts that `fallbackFaces` in
`src/tokens/fonts.ts` resizes to match them. When a font file changes,
recalculate its rows:

- `size-adjust` = the bundled font's average width / the local font's average width
- `ascent-override` = ascent / units per em / `size-adjust`; `descent-override` likewise
- `line-gap-override` = 0%, the bundled fonts' own line gap

The average width is the advance width in em over English letter frequency, the
space included. Local widths were read from fonts with the same advance widths:
Liberation Sans for Arial, Gelasio for Georgia and Liberation Serif for Times New
Roman.

| Font | Units per em | Ascent | Descent | Average width |
| --- | --- | --- | --- | --- |
| Open Sans 400 | 2048 | 2189 | 600 | 0.4667 |
| Open Sans 600 | 2048 | 2189 | 600 | 0.4844 |
| Open Sans 700 | 2048 | 2189 | 600 | 0.5019 |
| Merriweather 700 | 2000 | 1968 | 546 | 0.4935 |
| Arial | | | | 0.4413 |
| Arial Bold | | | | 0.4772 |
| Georgia Bold | | | | 0.5114 |
| Times New Roman Bold | | | | 0.4255 |
| Roboto 400 | | | | 0.4428 |
| Roboto 600 | | | | 0.4474 |
| Roboto 700 | | | | 0.4486 |
| Noto Serif Bold | | | | 0.5079 |

For Android, measure [Roboto-Regular.ttf](https://android.googlesource.com/platform/external/roboto-fonts/+/4029d6e45cb3ed68e3141332f91ce6ea561c0e1d/Roboto-Regular.ttf)
at weights 400, 600 and 700 and [NotoSerif-Bold.ttf](https://android.googlesource.com/platform/external/noto-fonts/+/1763da7de494446263d6e6b7b9e9328eac8ecdd8/notoserif/NotoSerif-Bold.ttf)
from Android 15. Weight lowercase letters by English frequency and count 22
spaces per 100 letters. Use unrounded widths in the ratios.

For Roboto 600, round the adjusted 16px navigation text to 17px (106.25%).
At the calculated 108.32%, Chromium rounds individual letters up enough
to shift the first header link by 17px when Open Sans arrives at 1280px.
