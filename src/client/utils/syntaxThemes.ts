import { type PrismTheme, themes } from 'prism-react-renderer';

interface ClientReviewThemePalette {
  text: string;
  background: string;
  comment: string;
  punctuation: string;
  keyword: string;
  operator: string;
  string: string;
  number: string;
  functionColor: string;
  type: string;
  property: string;
  constant: string;
  tag: string;
  attr: string;
  regex: string;
  inserted: string;
  deleted: string;
}

// Lightweight Prism adaptations of popular GitHub-hosted editor themes. We keep
// only token colors so CodeEye avoids pulling full VS Code theme packages into the
// browser bundle.
const CLIENT_REVIEW_THEME_PALETTES: Record<string, ClientReviewThemePalette> = {
  githubDark: {
    text: '#c9d1d9',
    background: '#0d1117',
    comment: '#8b949e',
    punctuation: '#c9d1d9',
    keyword: '#ff7b72',
    operator: '#ff7b72',
    string: '#a5d6ff',
    number: '#79c0ff',
    functionColor: '#d2a8ff',
    type: '#ffa657',
    property: '#79c0ff',
    constant: '#79c0ff',
    tag: '#7ee787',
    attr: '#d2a8ff',
    regex: '#a5d6ff',
    inserted: '#aff5b4',
    deleted: '#ffdcd7',
  },
  githubDarkDimmed: {
    text: '#adbac7',
    background: '#22272e',
    comment: '#768390',
    punctuation: '#adbac7',
    keyword: '#f47067',
    operator: '#f47067',
    string: '#96d0ff',
    number: '#6cb6ff',
    functionColor: '#dcbdfb',
    type: '#f69d50',
    property: '#6cb6ff',
    constant: '#6cb6ff',
    tag: '#8ddb8c',
    attr: '#dcbdfb',
    regex: '#96d0ff',
    inserted: '#b4f1b4',
    deleted: '#ffd8d3',
  },
  catppuccinLatte: {
    text: '#4c4f69',
    background: '#eff1f5',
    comment: '#8c8fa1',
    punctuation: '#5c5f77',
    keyword: '#8839ef',
    operator: '#04a5e5',
    string: '#40a02b',
    number: '#fe640b',
    functionColor: '#1e66f5',
    type: '#df8e1d',
    property: '#179299',
    constant: '#d20f39',
    tag: '#d20f39',
    attr: '#df8e1d',
    regex: '#ea76cb',
    inserted: '#40a02b',
    deleted: '#d20f39',
  },
  catppuccinMocha: {
    text: '#cdd6f4',
    background: '#1e1e2e',
    comment: '#6c7086',
    punctuation: '#bac2de',
    keyword: '#cba6f7',
    operator: '#89dceb',
    string: '#a6e3a1',
    number: '#fab387',
    functionColor: '#89b4fa',
    type: '#f9e2af',
    property: '#94e2d5',
    constant: '#f38ba8',
    tag: '#f38ba8',
    attr: '#f9e2af',
    regex: '#f5c2e7',
    inserted: '#a6e3a1',
    deleted: '#f38ba8',
  },
  tokyoNight: {
    text: '#c0caf5',
    background: '#1a1b26',
    comment: '#565f89',
    punctuation: '#a9b1d6',
    keyword: '#bb9af7',
    operator: '#89ddff',
    string: '#9ece6a',
    number: '#ff9e64',
    functionColor: '#7aa2f7',
    type: '#2ac3de',
    property: '#7dcfff',
    constant: '#ff9e64',
    tag: '#f7768e',
    attr: '#e0af68',
    regex: '#b4f9f8',
    inserted: '#9ece6a',
    deleted: '#f7768e',
  },
  ayuLight: {
    text: '#5c6773',
    background: '#fafafa',
    comment: '#abb0b6',
    punctuation: '#5c6773',
    keyword: '#fa8d3e',
    operator: '#ed9366',
    string: '#86b300',
    number: '#a37acc',
    functionColor: '#f2ae49',
    type: '#55b4d4',
    property: '#f07171',
    constant: '#a37acc',
    tag: '#55b4d4',
    attr: '#f2ae49',
    regex: '#4cbf99',
    inserted: '#86b300',
    deleted: '#f07171',
  },
  ayuMirage: {
    text: '#cccac2',
    background: '#1f2430',
    comment: '#5c6773',
    punctuation: '#cccac2',
    keyword: '#ffa759',
    operator: '#f29e74',
    string: '#bae67e',
    number: '#ffcc66',
    functionColor: '#ffd580',
    type: '#73d0ff',
    property: '#d4bfff',
    constant: '#ffae57',
    tag: '#5ccfe6',
    attr: '#ffd580',
    regex: '#95e6cb',
    inserted: '#bae67e',
    deleted: '#f28779',
  },
};

function createClientReviewTheme(palette: ClientReviewThemePalette): PrismTheme {
  return {
    plain: {
      color: palette.text,
      backgroundColor: palette.background,
    },
    styles: [
      {
        types: ['comment', 'prolog', 'doctype', 'cdata'],
        style: { color: palette.comment, fontStyle: 'italic' },
      },
      { types: ['punctuation', 'namespace'], style: { color: palette.punctuation } },
      { types: ['operator', 'entity', 'url'], style: { color: palette.operator } },
      { types: ['keyword', 'atrule', 'rule'], style: { color: palette.keyword } },
      { types: ['string', 'char', 'attr-value'], style: { color: palette.string } },
      { types: ['number', 'boolean'], style: { color: palette.number } },
      { types: ['function', 'function-name'], style: { color: palette.functionColor } },
      { types: ['class-name', 'maybe-class-name', 'builtin'], style: { color: palette.type } },
      { types: ['property'], style: { color: palette.property } },
      { types: ['constant', 'symbol', 'variable'], style: { color: palette.constant } },
      { types: ['tag', 'selector'], style: { color: palette.tag } },
      { types: ['attr-name'], style: { color: palette.attr } },
      { types: ['regex'], style: { color: palette.regex } },
      { types: ['inserted'], style: { color: palette.inserted } },
      { types: ['deleted'], style: { color: palette.deleted } },
      { types: ['important'], style: { color: palette.keyword, fontWeight: 'bold' } },
    ],
  };
}

const CUSTOM_THEMES: Record<string, PrismTheme> = Object.fromEntries(
  Object.entries(CLIENT_REVIEW_THEME_PALETTES).map(([id, palette]) => [
    id,
    createClientReviewTheme(palette),
  ]),
);

const BUILTIN_THEMES: Record<string, PrismTheme> = {
  github: themes.github,
  vsLight: themes.vsLight,
  oneLight: themes.oneLight,
  gruvboxMaterialLight: themes.gruvboxMaterialLight,
  nightOwlLight: themes.nightOwlLight,
  duotoneLight: themes.duotoneLight,
  jettwaveLight: themes.jettwaveLight,
  vsDark: themes.vsDark,
  oneDark: themes.oneDark,
  gruvboxMaterialDark: themes.gruvboxMaterialDark,
  nightOwl: themes.nightOwl,
  dracula: themes.dracula,
  okaidia: themes.okaidia,
  duotoneDark: themes.duotoneDark,
  jettwaveDark: themes.jettwaveDark,
  oceanicNext: themes.oceanicNext,
  palenight: themes.palenight,
  shadesOfPurple: themes.shadesOfPurple,
  synthwave84: themes.synthwave84,
  ultramin: themes.ultramin,
};

// Helper function to remove background colors from theme
function removeBackgrounds(theme: PrismTheme) {
  return {
    ...theme,
    styles: theme.styles.map((style: PrismTheme['styles'][number]) => ({
      ...style,
      style: {
        ...style.style,
        background: undefined,
        backgroundColor: undefined,
      },
    })),
  };
}

export function getSyntaxTheme(syntaxTheme: string) {
  const baseTheme = CUSTOM_THEMES[syntaxTheme] ?? BUILTIN_THEMES[syntaxTheme] ?? themes.vsDark;
  return removeBackgrounds(baseTheme);
}
