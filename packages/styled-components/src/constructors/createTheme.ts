import { IS_BROWSER } from '../constants';
import * as $ from '../utils/charCodes';
import { warnOnce } from '../utils/warnOnce';
import createGlobalStyle from './createGlobalStyle';
import type { Dict } from '../types';
import { isThemeBranch, walkTheme } from './createTheme.shared';
import type { CSSVarTheme, ThemeContract } from './createTheme.types';

function mapTheme<R>(obj: Dict<unknown>, leafFn: (fullPath: string, val: unknown) => unknown): R {
  const result: Dict<unknown> = {};
  walkTheme(obj, '-', result, leafFn);
  return result as R;
}

/** Walk `shape` (not `theme`) so only keys in the original contract emit declarations. */
function emitVarDeclarations(
  shape: Dict<unknown>,
  theme: Dict<unknown>,
  varPrefix: string,
  path?: string
): string {
  let css = '';
  for (const key in shape) {
    const shapeVal = shape[key];
    const themeVal = theme[key];
    const fullPath = path ? path + '-' + key : key;
    if (isThemeBranch(shapeVal)) {
      if (isThemeBranch(themeVal)) {
        css += emitVarDeclarations(shapeVal, themeVal, varPrefix, fullPath);
      }
    } else if (themeVal !== undefined && typeof themeVal !== 'function') {
      css += varPrefix + fullPath + ':' + themeVal + ';';
    }
  }
  return css;
}

interface CreateThemeOptions {
  /**
   * Prefix for CSS variable names. Defaults to `"sc"`.
   * Useful for isolation when multiple design systems or microfrontends
   * coexist on the same page.
   *
   * @example
   * createTheme(theme, { prefix: 'ds' })
   * // -> var(--ds-colors-primary, #0070f3)
   */
  prefix?: string;

  /**
   * CSS selector for the variable declarations. Defaults to `":root"`.
   * Use `":host"` for web components / Shadow DOM, or a class selector
   * for scoped theming.
   *
   * @example
   * createTheme(theme, { selector: ':host' })
   * // -> :host { --sc-colors-primary: #0070f3; }
   */
  selector?: string;
}

/**
 * Create a theme backed by CSS custom properties, bridging `ThemeProvider` and CSS variables.
 *
 * Returns an object with the same shape as the input theme, but every leaf value
 * is a `var(--prefix-*, fallback)` CSS string. Use these in styled component
 * templates; they work in both client and RSC contexts.
 *
 * Mount the returned `GlobalStyle` component inside your `ThemeProvider` to emit
 * the CSS variables. When the theme changes (e.g. light -> dark), the variables
 * update automatically.
 *
 * @example
 * ```tsx
 * const theme = createTheme({
 *   colors: { primary: '#0070f3', text: '#111' },
 * });
 *
 * // Root layout (client):
 * <ThemeProvider theme={themes[preset]}>
 *   <theme.GlobalStyle />
 *   {children}
 * </ThemeProvider>
 *
 * // Any RSC file:
 * const Card = styled.div`
 *   color: ${theme.colors.primary};
 *   // -> "var(--sc-colors-primary, #0070f3)"
 * `;
 * ```
 */
// biome-ignore lint/suspicious/noExplicitAny: public constraint. `Record<string, unknown>` rejects every interface-typed theme: `createTheme<AppTheme>(...)` fails with "Index signature for type 'string' is missing in type 'AppTheme'"
export default function createTheme<T extends Record<string, any>>(
  defaultTheme: T,
  options?: CreateThemeOptions
): ThemeContract<T> {
  const varPrefix = '--' + (options?.prefix ?? 'sc') + '-';
  const vars = mapTheme<CSSVarTheme<T>>(defaultTheme, fullPath => varPrefix + fullPath);
  const varRefs = mapTheme<CSSVarTheme<T>>(defaultTheme, (fullPath, val) => {
    if (__DEV__) {
      const str = String(val);
      let depth = 0;
      for (let i = 0; i < str.length; i++) {
        if (str.charCodeAt(i) === $.OPEN_PAREN) depth++;
        else if (str.charCodeAt(i) === $.CLOSE_PAREN) depth--;
        if (depth < 0) break;
      }
      if (depth !== 0) {
        warnOnce(
          'theme-unbalanced',
          `value "${str}" at "${fullPath}" contains unbalanced parentheses and may break the var() fallback. Balance the parentheses in the value.`,
          fullPath
        );
      }
    }
    return 'var(' + varPrefix + fullPath + ', ' + val + ')';
  });

  const GlobalStyle = createGlobalStyle`
    ${options?.selector ?? ':root'} {
      ${(p: { theme: object }) =>
        isThemeBranch(p.theme) ? emitVarDeclarations(defaultTheme, p.theme, varPrefix) : ''}
    }
  `;

  return Object.assign(varRefs, {
    GlobalStyle,
    raw: defaultTheme,
    resolve(el?: Element): T {
      if (!IS_BROWSER) throw new Error('createTheme.resolve() is client-only');
      const styles = getComputedStyle(el ?? document.documentElement);
      return mapTheme<T>(
        defaultTheme,
        (fullPath, val) => styles.getPropertyValue(varPrefix + fullPath).trim() || val
      );
    },
    vars,
  }) as ThemeContract<T>;
}
