// Theme configuration
const LIGHT_THEMES = [
  { id: 'github', label: 'GitHub 浅色' },
  { id: 'catppuccinLatte', label: 'Catppuccin Latte' },
  { id: 'ayuLight', label: 'Ayu Light' },
  { id: 'vsLight', label: 'VS 浅色' },
  { id: 'oneLight', label: 'One 浅色' },
  { id: 'gruvboxMaterialLight', label: 'Gruvbox Material 浅色' },
  { id: 'nightOwlLight', label: 'Night Owl 浅色' },
  { id: 'duotoneLight', label: 'Duotone 浅色' },
  { id: 'jettwaveLight', label: 'Jettwave 浅色' },
];

const DARK_THEMES = [
  { id: 'vsDark', label: 'VS 深色' },
  { id: 'githubDark', label: 'GitHub Dark' },
  { id: 'githubDarkDimmed', label: 'GitHub Dark Dimmed' },
  { id: 'catppuccinMocha', label: 'Catppuccin Mocha' },
  { id: 'tokyoNight', label: 'Tokyo Night' },
  { id: 'ayuMirage', label: 'Ayu Mirage' },
  { id: 'oneDark', label: 'One 深色' },
  { id: 'palenight', label: 'Palenight' },
  { id: 'oceanicNext', label: 'Oceanic Next' },
  { id: 'gruvboxMaterialDark', label: 'Gruvbox Material 深色' },
  { id: 'nightOwl', label: 'Night Owl' },
  { id: 'dracula', label: 'Dracula' },
  { id: 'shadesOfPurple', label: 'Shades of Purple' },
  { id: 'synthwave84', label: 'Synthwave 84' },
  { id: 'duotoneDark', label: 'Duotone 深色' },
  { id: 'jettwaveDark', label: 'Jettwave 深色' },
  { id: 'okaidia', label: 'Okaidia' },
  { id: 'ultramin', label: 'Ultramin' },
];

// Built-in themes don't require CSS management

type SyntaxThemeOption = (typeof LIGHT_THEMES | typeof DARK_THEMES)[number];

export const getThemesForResolvedTheme = (theme: 'light' | 'dark') =>
  theme === 'light' ? LIGHT_THEMES : DARK_THEMES;

export const isSyntaxThemeForResolvedTheme = (syntaxTheme: string, theme: 'light' | 'dark') =>
  getThemesForResolvedTheme(theme).some((themeOption) => themeOption.id === syntaxTheme);

export const getFallbackSyntaxTheme = (theme: 'light' | 'dark'): SyntaxThemeOption | undefined =>
  getThemesForResolvedTheme(theme)[0];
