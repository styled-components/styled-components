import type { Dict } from '../../../types';
import { register } from '../shorthands';
import type { Token } from '../tokens';

/** Resolved scoped color scheme: `'light'` or `'dark'` overrides OS, `null` defers to OS. */
export type ResolvedColorScheme = 'light' | 'dark' | null;

/**
 * Parse a CSS `color-scheme` value (`light`, `dark`, `light dark`, `dark light`,
 * `only light`, `only dark`, `light only`, `dark only`, `normal`). Returns
 * `'light'` or `'dark'` when a single scheme is forced, `null` when both schemes
 * or `normal` defer to the OS, or `undefined` for an invalid value.
 */
export function parseColorScheme(rawValue: string): ResolvedColorScheme | undefined {
  const s = rawValue.trim().toLowerCase();
  if (s.length === 0) return undefined;
  if (s === 'normal') return null;
  const parts = s.split(/\s+/);
  let hasLight = false;
  let hasDark = false;
  let hasOnly = false;
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i];
    if (p === 'only') {
      if (hasOnly || i > 1) return undefined;
      hasOnly = true;
    } else if (p === 'light') {
      if (hasLight) return undefined;
      hasLight = true;
    } else if (p === 'dark') {
      if (hasDark) return undefined;
      hasDark = true;
    } else {
      return undefined;
    }
  }
  if (!hasLight && !hasDark) return undefined;
  if (hasLight && hasDark) return null;
  return hasLight ? 'light' : 'dark';
}

function colorSchemeHandler(_tokens: Token[], rawValue: string): Dict<unknown> | null {
  const resolved = parseColorScheme(rawValue);
  if (resolved === undefined) return null;
  return { colorScheme: resolved };
}

register('colorScheme', colorSchemeHandler);
