/** Paper's bundled font files, shipped in `paper-ui/assets/fonts`. */
export const fontFaces = [
  { family: 'Merriweather', weight: 700, file: 'merriweather-700.woff2' },
  { family: 'Open Sans', weight: 400, file: 'open-sans-400.woff2' },
  { family: 'Open Sans', weight: 600, file: 'open-sans-600.woff2' },
  { family: 'Open Sans', weight: 700, file: 'open-sans-700.woff2' },
] as const

/**
 * Local fonts resized to take the space of the bundled ones, so text keeps its place when those arrive. The font
 * directory's README says how the percentages are calculated. A bold local font also stands in for semibold.
 */
export const fallbackFaces = [
  { family: 'Open Sans Fallback', weight: 400, local: ['Arial', 'ArialMT', 'Liberation Sans', 'LiberationSans'], size: '105.76%', ascent: '101.06%', descent: '27.7%' },
  { family: 'Open Sans Fallback', weight: 600, local: ['Arial Bold', 'Arial-BoldMT', 'Liberation Sans Bold', 'LiberationSans-Bold'], size: '101.51%', ascent: '105.3%', descent: '28.86%' },
  { family: 'Open Sans Fallback', weight: 700, local: ['Arial Bold', 'Arial-BoldMT', 'Liberation Sans Bold', 'LiberationSans-Bold'], size: '105.18%', ascent: '101.62%', descent: '27.85%' },
  { family: 'Merriweather Fallback', weight: 700, local: ['Georgia Bold', 'Georgia-Bold'], size: '96.5%', ascent: '101.97%', descent: '28.29%' },
  // For Linux, which has no Georgia. Its own family, because one family can't hold two faces of the same weight.
  { family: 'Merriweather Fallback Times', weight: 700, local: ['Times New Roman Bold', 'TimesNewRomanPS-BoldMT', 'Liberation Serif Bold', 'LiberationSerif-Bold'], size: '115.99%', ascent: '84.83%', descent: '23.54%' },
] as const

/** What the bundled fonts cover, so a character they lack, such as an arrow, still comes from the system font. */
export const fallbackRange = 'U+20-7E, U+A0-17F, U+400-467, U+2013-2014, U+2018-201D, U+2022, U+2026'
