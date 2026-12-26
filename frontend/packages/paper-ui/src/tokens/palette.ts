/**
 * Primitive colours. Components and pages never use these directly: semantic colours in `theme.ts` pick from them
 * per theme, so a palette change moves every surface that shares a role.
 */
export const palette = {
  white: '#ffffff',
  /** Neutral greys for both themes: light surfaces and inks, and the dark Graphite theme. */
  graphite: {
    25: '#f4f4f4',
    100: '#e8e8e8',
    150: '#e2e2e2',
    175: '#d9d9d9',
    200: '#d2d2d2',
    250: '#c5c5c5',
    300: '#aeaeae',
    350: '#979797',
    400: '#808080',
    450: '#777777',
    500: '#5f5f5f',
    550: '#565656',
    600: '#444444',
    650: '#343434',
    700: '#2c2c2c',
    750: '#252525',
    850: '#1c1c1c',
    900: '#141414',
  },
  violet: {
    50: '#e8e4fa',
    100: '#cbc2f8',
    200: '#c0b4f5',
    300: '#a99cf0',
    350: '#9a8bea',
    400: '#8f80e8',
    475: '#7262dd',
    525: '#6656d4',
    550: '#5b4bc8',
    600: '#5747b8',
    700: '#49399f',
    725: '#40318c',
    750: '#3f3196',
    950: '#261c66',
  },
  /** Greyed violets: the sixth chart series and the dark selected tint, kept apart from the action ramp. */
  dusk: {
    300: '#b69ad0',
    600: '#6c568c',
    900: '#383646',
  },
  red: {
    300: '#d77171',
    400: '#c05050',
    450: '#b84a4a',
    500: '#a33333',
    600: '#892828',
  },
  green: {
    300: '#7fb488',
    600: '#3a6842',
  },
  amber: {
    300: '#ddb66f',
    600: '#8a5b16',
  },
  blue: {
    300: '#70acd0',
    600: '#2a6583',
  },
  teal: {
    300: '#83aaa3',
    600: '#4b6662',
  },
  rose: {
    /** 150 and 800 are Writing's steps: lighter and darker than teal's, which Listening has. */
    150: '#e7d0d5',
    300: '#c58e9b',
    600: '#83565d',
    800: '#5e2f39',
  },
  /** Leaderboard podium medals. */
  gold: { 100: '#f3e2a6', 300: '#f2d77c', 800: '#4d3f12', 900: '#5c4300' },
  silver: { 100: '#e3e3ea', 200: '#dcdce6', 800: '#565660', 850: '#3d3d4a' },
  bronze: { 100: '#f0d3bd', 300: '#eebc98', 800: '#4a2c1b', 850: '#6b3412' },
  /** Shadow and scrim bases. */
  shade: {
    ink: 'rgb(28 28 28 / 16%)',
    deep: '#111111',
    scrimLight: 'rgb(28 28 28 / 28%)',
    scrimDark: 'rgb(0 0 0 / 38%)',
    forcedScrim: 'rgb(0 0 0 / 50%)',
  },
} as const
