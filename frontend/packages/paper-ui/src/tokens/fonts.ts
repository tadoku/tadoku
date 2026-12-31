/**
 * The characters in every `-latin` file: English, Western European letters and the macron vowels of romanised Japanese.
 * It has no combining accents, because a browser would then build a letter it lacks, such as ď, from two characters
 * instead of loading the full file that draws it properly.
 */
const latin = [
  'U+0000-00FF, U+0100-0101, U+0112-0113, U+012A-012B, U+0131, U+014C-014D, U+0152-0153, U+016A-016B, U+02BB-02BC',
  'U+02C6, U+02DA, U+02DC, U+2000-206F, U+20AC, U+2122, U+2190-2193, U+2212, U+2215, U+FEFF, U+FFFD',
].join(', ')

/**
 * What Merriweather draws beyond `latin`. It leaves out the letters in `latin`, because a browser that is still loading
 * the Latin file would load the full one for them too, and the characters Merriweather lacks, so Japanese text never
 * loads it.
 */
const merriweatherRest = [
  'U+102-111, U+114-129, U+12C-130, U+132-148, U+14A-14B, U+14E-151, U+154-169, U+16C-183, U+186-18C, U+18E-194',
  'U+196-1A1, U+1A4-1A6, U+1A9, U+1AC-1B9, U+1C0-1F5, U+1F8-220, U+222-223, U+226-233, U+237, U+23A-23E, U+241-251',
  'U+253-254, U+256-259, U+25B-25C, U+260, U+263-266, U+268-26C, U+26F, U+271-272, U+274-275, U+27D-27E, U+280',
  'U+283, U+287-28C, U+28E, U+292, U+294-295, U+298, U+29D, U+2B0, U+2B7-2BA, U+2BD-2C1, U+2C7-2CC, U+2D7-2D9',
  'U+2DB, U+2DD, U+2EC, U+2EE, U+2FB-2FC, U+300-304, U+306-30D, U+30F-313, U+315, U+31B, U+320, U+323-329',
  'U+32D-332, U+334-338, U+358, U+35C-35D, U+35F, U+361-362, U+394, U+39B-39C, U+3A7, U+3A9, U+3BB-3BC, U+3C0',
  'U+3C7, U+400-467, U+46A-46B, U+46E-46F, U+472-479, U+480-482, U+488-513, U+51A-51D, U+524-529, U+52E-52F, U+58F',
  'U+E3F, U+1D05, U+1D3A, U+1D43, U+1D49, U+1D4B, U+1D4D, U+1D52-1D53, U+1D58, U+1D5B, U+1D7B, U+1D7D-1D7E, U+1D91',
  'U+1DA4, U+1DB6, U+1DBB, U+1DBF, U+1DC4-1DCA, U+1E00-1E9B, U+1E9E, U+1EA0-1EF9, U+2070-2071, U+2074-2079',
  'U+207F-2089, U+20A1-20AB, U+20AD-20AE, U+20B1-20B2, U+20B4-20B5, U+20B8-20BA, U+20BC-20BF, U+2100-2101',
  'U+2105-2106, U+2113, U+2116-2117, U+2126, U+212E, U+2144, U+2150-2156, U+2158-215E, U+2183-2184, U+2194-2199',
  'U+2202, U+2205-2206, U+220F, U+2211, U+2219-221A, U+221E, U+222B, U+2236, U+2248, U+2260, U+2264-2267, U+2317',
  'U+24B6, U+24D0, U+25A0-25A1, U+25AA-25AB, U+25B2-25B9, U+25BC-25C3, U+25C6-25C7, U+25C9-25CC, U+25CF, U+25E6',
  'U+25FC, U+2611-2612, U+2661, U+2665, U+27A1, U+27E8-27E9, U+2B05-2B0B, U+2B1B-2B1C, U+2B98-2B9F, U+2C60-2C66',
  'U+2C6D-2C6F, U+2C72-2C73, U+2E17, U+2E38, U+3003, U+A69C-A69E, U+A717-A71A, U+A726-A727, U+A740-A741',
  'U+A789-A78D, U+A792-A793, U+A7A8-A7AB, U+A7AD-A7AE, U+A7B2-A7B9, U+A7C7-A7C8, U+A7CB-A7CD, U+AB53, U+FB01-FB02',
].join(', ')

/** The same for Open Sans. */
const openSansRest = [
  'U+102-111, U+114-129, U+12C-130, U+132-14B, U+14E-151, U+154-169, U+16C-17F, U+192, U+1A0-1A1, U+1AF-1B0',
  'U+1EA-1ED, U+1F0, U+1FA-1FF, U+218-21B, U+237, U+259, U+2C7, U+2C9, U+2D8-2D9, U+2DB, U+2DD, U+2F3, U+300-304',
  'U+306-30C, U+30F, U+312, U+323, U+326-328, U+384-38A, U+38C, U+38E-3A1, U+3A3-3CE, U+3D1-3D2, U+3D6, U+400-486',
  'U+488-513, U+5B0-5BE, U+5C1-5C2, U+5C7, U+5D0-5EA, U+1E00-1E01, U+1E3E-1E3F, U+1E80-1E85, U+1E9E, U+1EA0-1EF9',
  'U+1F4D, U+1FDE, U+2070, U+2074-207A, U+207C-208A, U+208C-208E, U+2095-209C, U+20A3-20A4, U+20A7, U+20AA-20AB',
  'U+2105, U+2113, U+2116, U+2120, U+2126, U+212E, U+215B-215E, U+2202, U+2206, U+220F, U+2211, U+221A, U+221E',
  'U+222B, U+2248, U+2260, U+2264-2265, U+25CA, U+A7B3-A7B5, U+AB53, U+FB00-FB04, U+FB2A-FB36, U+FB38-FB3C, U+FB3E',
  'U+FB40-FB41, U+FB43-FB44, U+FB46-FB4B, U+FFFC',
].join(', ')

/**
 * Paper's bundled font files, shipped in `paper-ui/assets/fonts`. Every page needs the small Latin file of each weight;
 * a browser loads a full file only for a page with a character the Latin one lacks. The Latin file comes last, because
 * the last matching face draws a character that both list.
 */
export const fontFaces = [
  { family: 'Merriweather', weight: 700, file: 'merriweather-700.woff2', unicodeRange: merriweatherRest },
  { family: 'Merriweather', weight: 700, file: 'merriweather-700-latin.woff2', unicodeRange: latin },
  { family: 'Open Sans', weight: 400, file: 'open-sans-400.woff2', unicodeRange: openSansRest },
  { family: 'Open Sans', weight: 400, file: 'open-sans-400-latin.woff2', unicodeRange: latin },
  { family: 'Open Sans', weight: 600, file: 'open-sans-600.woff2', unicodeRange: openSansRest },
  { family: 'Open Sans', weight: 600, file: 'open-sans-600-latin.woff2', unicodeRange: latin },
  { family: 'Open Sans', weight: 700, file: 'open-sans-700.woff2', unicodeRange: openSansRest },
  { family: 'Open Sans', weight: 700, file: 'open-sans-700-latin.woff2', unicodeRange: latin },
] as const

/**
 * Local fonts resized to take the space of the bundled ones, so text keeps its place when those arrive. The font
 * directory's README says how the percentages are calculated. Where there is no semibold, bold stands in.
 */
export const fallbackFaces = [
  { family: 'Open Sans Fallback', weight: 400, local: ['Arial', 'ArialMT', 'Liberation Sans', 'LiberationSans'], size: '105.76%', ascent: '101.06%', descent: '27.7%' },
  { family: 'Open Sans Fallback', weight: 600, local: ['Arial Bold', 'Arial-BoldMT', 'Liberation Sans Bold', 'LiberationSans-Bold'], size: '101.51%', ascent: '105.3%', descent: '28.86%' },
  { family: 'Open Sans Fallback', weight: 700, local: ['Arial Bold', 'Arial-BoldMT', 'Liberation Sans Bold', 'LiberationSans-Bold'], size: '105.18%', ascent: '101.62%', descent: '27.85%' },
  // Android ships the Roboto weights in one variable font named Roboto-Regular. Older versions have a separate bold file.
  { family: 'Open Sans Fallback Roboto', weight: 400, local: ['Roboto', 'Roboto-Regular'], size: '105.44%', ascent: '101.37%', descent: '27.79%' },
  { family: 'Open Sans Fallback Roboto', weight: 600, local: ['Roboto Bold', 'Roboto-Bold', 'Roboto-Regular'], size: '106.25%', ascent: '100.6%', descent: '27.57%' },
  { family: 'Open Sans Fallback Roboto', weight: 700, local: ['Roboto Bold', 'Roboto-Bold', 'Roboto-Regular'], size: '111.92%', ascent: '95.5%', descent: '26.18%' },
  { family: 'Merriweather Fallback', weight: 700, local: ['Georgia Bold', 'Georgia-Bold'], size: '96.5%', ascent: '101.97%', descent: '28.29%' },
  // For Linux, which has no Georgia. Its own family, because one family can't hold two faces of the same weight.
  { family: 'Merriweather Fallback Times', weight: 700, local: ['Times New Roman Bold', 'TimesNewRomanPS-BoldMT', 'Liberation Serif Bold', 'LiberationSerif-Bold'], size: '115.99%', ascent: '84.83%', descent: '23.54%' },
  { family: 'Merriweather Fallback Noto', weight: 700, local: ['Noto Serif Bold', 'NotoSerif-Bold'], size: '97.18%', ascent: '101.25%', descent: '28.09%' },
] as const

/** What the bundled fonts cover, so a character they lack, such as an arrow, still comes from the system font. */
export const fallbackRange = 'U+20-7E, U+A0-17F, U+400-467, U+2013-2014, U+2018-201D, U+2022, U+2026'
