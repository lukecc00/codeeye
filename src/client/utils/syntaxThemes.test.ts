import { describe, expect, it } from 'vitest';

import { getSyntaxTheme } from './syntaxThemes';
import {
  getFallbackSyntaxTheme,
  getThemesForResolvedTheme,
  isSyntaxThemeForResolvedTheme,
} from './themeLoader';

describe('syntax themes', () => {
  it('exposes popular client-review themes for dark and light appearances', () => {
    const darkThemeIds = getThemesForResolvedTheme('dark').map((theme) => theme.id);
    const lightThemeIds = getThemesForResolvedTheme('light').map((theme) => theme.id);

    expect(darkThemeIds).toEqual(
      expect.arrayContaining([
        'githubDark',
        'githubDarkDimmed',
        'catppuccinMocha',
        'tokyoNight',
        'ayuMirage',
        'palenight',
        'oceanicNext',
        'synthwave84',
      ]),
    );
    expect(lightThemeIds).toEqual(
      expect.arrayContaining(['catppuccinLatte', 'ayuLight', 'duotoneLight', 'jettwaveLight']),
    );
    expect(isSyntaxThemeForResolvedTheme('tokyoNight', 'dark')).toBe(true);
    expect(isSyntaxThemeForResolvedTheme('tokyoNight', 'light')).toBe(false);
    expect(getFallbackSyntaxTheme('dark')?.id).toBe('vsDark');
    expect(getFallbackSyntaxTheme('light')?.id).toBe('github');
  });

  it.each([
    ['githubDark', '#c9d1d9'],
    ['catppuccinMocha', '#cdd6f4'],
    ['tokyoNight', '#c0caf5'],
    ['ayuLight', '#5c6773'],
    ['palenight', '#bfc7d5'],
    ['synthwave84', '#f92aad'],
  ])('loads %s without token backgrounds', (themeId, expectedPlainColor) => {
    const theme = getSyntaxTheme(themeId);

    expect(theme.plain.color).toBe(expectedPlainColor);
    expect(theme.styles.length).toBeGreaterThan(0);
    for (const tokenStyle of theme.styles) {
      expect(tokenStyle.style.background).toBeUndefined();
      expect(tokenStyle.style.backgroundColor).toBeUndefined();
    }
  });

  it('falls back to VS Dark for an unknown theme id', () => {
    expect(getSyntaxTheme('unknown-theme').plain.color).toBe('#9CDCFE');
  });
});
