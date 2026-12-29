import React, { useContext, useMemo } from 'react';
import type { ColorSchemeName, EmitterSubscription, NativeEventSubscription } from 'react-native';
import { splitTopLevelCommas } from '../parser/scan';
import { fifoSet } from '../utils/fifoMap';
import type { AnimatedApi, ReactNativeModule } from './animation/animatedTypes';
import {
  evalBoolCondition,
  findMatchingParen,
  splitTopLevelKeyword,
  startsWithBoolKeyword,
  type Tri,
} from './boolCondition';
import type { MediaQueryEnv } from './resolverTypes';

export type { MediaQueryEnv };

/** Extended media environment including RN 0.85 accessibility and pointer/hover capabilities. */
export interface ExtendedMediaQueryEnv extends MediaQueryEnv {
  anyHover?: 'hover' | 'none';
  anyPointer?: 'coarse' | 'fine' | 'none';
  customProperties?: ReadonlyMap<string, string> | null;
  hasContainerSize?: boolean;
  hover?: 'hover' | 'none';
  invertColors?: boolean;
  isContainerQuery?: boolean;
  pointer?: 'coarse' | 'fine' | 'none';
  prefersContrast?: 'more' | 'no-preference';
  reduceTransparency?: boolean;
}

const CUSTOM_MEDIA_KEY = Symbol.for('styled-components.native.customMedia');
type CustomMediaHost = { [CUSTOM_MEDIA_KEY]?: Map<string, string> };

function getCustomMediaRegistry(): Map<string, string> {
  const g = globalThis as CustomMediaHost;
  let map = g[CUSTOM_MEDIA_KEY];
  if (map === undefined) {
    map = new Map<string, string>();
    g[CUSTOM_MEDIA_KEY] = map;
  }
  return map;
}

const customMediaRegistry = getCustomMediaRegistry();

/** Registers a `@custom-media` alias (`--name`) for expansion in media queries. */
export function registerCustomMedia(name: string, query: string): void {
  const key = name.trim();
  if (!key.startsWith('--') || key.length <= 2) return;
  customMediaRegistry.set(key, query.trim());
  queryCache.clear();
}

/** Test utility: clears all registered `@custom-media` definitions. */
export function resetCustomMediaForTest(): void {
  customMediaRegistry.clear();
  queryCache.clear();
}

/** Evaluates a `@when` / `@else` boolean condition combining `media()` and `supports()` leaves. */
export function matchWhenCondition(
  condition: string,
  env: ExtendedMediaQueryEnv,
  evalSupports?: (condition: string) => boolean
): boolean {
  return evalWhenExpr(condition.trim(), env, evalSupports) === true;
}

function evalWhenExpr(
  input: string,
  env: ExtendedMediaQueryEnv,
  evalSupports?: (condition: string) => boolean
): Tri {
  return evalBoolCondition(input, term => evalWhenTerm(term, env, evalSupports));
}

function evalWhenTerm(
  input: string,
  env: ExtendedMediaQueryEnv,
  evalSupports?: (condition: string) => boolean
): Tri {
  const s = input.trim();
  if (s.length === 0) return null;

  if (startsWithBoolKeyword(s, 'not')) {
    const inner = evalWhenTerm(s.slice(3).trim(), env, evalSupports);
    return inner === null ? null : !inner;
  }

  if (s.charCodeAt(0) === 0x28 && findMatchingParen(s, 0) === s.length - 1) {
    return evalWhenExpr(s.slice(1, -1), env, evalSupports);
  }

  const open = s.indexOf('(');
  if (open > 0 && findMatchingParen(s, open) === s.length - 1) {
    const fn = s.slice(0, open).trim().toLowerCase();
    const inner = s.slice(open + 1, -1).trim();
    if (fn === 'media') return matchMedia(inner, env);
    if (fn === 'supports') return evalSupports ? evalSupports(inner) : false;
  }

  return null;
}

type AppThemeChangedEvent = boolean | { isHighContrast?: boolean } | undefined;

type AppThemeApi = {
  addListener?: (
    eventName: 'highContrastChanged',
    handler: (event?: AppThemeChangedEvent) => void
  ) => EmitterSubscription;
  isHighContrast?: boolean;
};

type RNModuleWithAppTheme = ReactNativeModule & {
  AppTheme?: AppThemeApi;
};

type RNApis = {
  AccessibilityInfo: ReactNativeModule['AccessibilityInfo'] | undefined;
  Animated: AnimatedApi | undefined;
  Appearance: ReactNativeModule['Appearance'] | undefined;
  AppTheme: AppThemeApi | undefined;
  Dimensions: ReactNativeModule['Dimensions'] | undefined;
  PixelRatio: ReactNativeModule['PixelRatio'] | undefined;
  Platform: ReactNativeModule['Platform'] | undefined;
  processColor: ReactNativeModule['processColor'] | undefined;
};

let rnModule: RNModuleWithAppTheme | null = null;
let rnApis: RNApis | null = null;

/** Lazily caches core `react-native` runtime references so subscriptions survive Jest teardown. */
export function getRN(): RNApis {
  if (!rnApis) {
    try {
      const rn: RNModuleWithAppTheme = require('react-native');
      rnModule = rn;
      rnApis = {
        AccessibilityInfo: rn.AccessibilityInfo,
        Animated: rn.Animated,
        Appearance: rn.Appearance,
        AppTheme: rn.AppTheme,
        Dimensions: rn.Dimensions,
        PixelRatio: rn.PixelRatio,
        Platform: rn.Platform,
        processColor: rn.processColor,
      };
    } catch {
      rnApis = {
        AccessibilityInfo: undefined,
        Animated: undefined,
        Appearance: undefined,
        AppTheme: undefined,
        Dimensions: undefined,
        PixelRatio: undefined,
        Platform: undefined,
        processColor: undefined,
      };
    }
  }
  return rnApis;
}

type Dimension = 'width' | 'height' | 'resolution';

type RangeBound = { value: number; inclusive: boolean } | null;

type Feature =
  | { kind: 'minWidth'; value: number }
  | { kind: 'maxWidth'; value: number }
  | { kind: 'minHeight'; value: number }
  | { kind: 'maxHeight'; value: number }
  | { kind: 'range'; dim: Dimension; lower: RangeBound; upper: RangeBound }
  | { kind: 'orientation'; value: 'portrait' | 'landscape' }
  | { kind: 'colorScheme'; value: 'light' | 'dark' }
  | { kind: 'reduceMotion'; value: 'reduce' | 'no-preference' }
  | { kind: 'reduceTransparency'; value: 'reduce' | 'no-preference' }
  | { kind: 'invertedColors'; value: 'inverted' | 'none' }
  | { kind: 'prefersContrast'; value: 'more' | 'no-preference' | 'less' | 'custom' }
  | { kind: 'resolution'; min?: number; max?: number; exact?: number }
  | { kind: 'hover'; value: 'hover' | 'none'; any?: boolean }
  | { kind: 'pointer'; value: 'coarse' | 'fine' | 'none'; any?: boolean }
  | { kind: 'aspectRatio'; min?: number; max?: number; exact?: number }
  | { kind: 'boolAspectRatio' }
  | { kind: 'style'; prop: string; value?: string }
  | { kind: 'not'; feature: Feature }
  | { kind: 'or'; terms: Feature[] }
  | { kind: 'and'; terms: Feature[] }
  | { kind: 'unknown' }
  | { kind: 'never' }
  | { kind: 'any' };

type Clause = Feature[];
type Query = Clause[];

const QUERY_CACHE_LIMIT = 200;
const queryCache = new Map<string, Query>();

export function parseMediaQuery(raw: string): Query {
  const cached = queryCache.get(raw);
  if (cached) return cached;
  const parsed = compileQuery(raw, new Set());
  fifoSet(queryCache, raw, parsed, QUERY_CACHE_LIMIT);
  return parsed;
}

function compileQuery(raw: string, visited: Set<string>): Query {
  const clauses = splitTopLevelCommas(raw, true);
  const out: Query = [];
  for (let i = 0; i < clauses.length; i++) {
    const features = parseClause(clauses[i], visited);
    if (features.length > 0) out.push(features);
  }
  return out;
}

function isMediaTypeKeyword(s: string): boolean {
  const lower = s.toLowerCase();
  return lower === 'all' || lower === 'screen' || lower === 'print';
}

function isDisallowedNotOperand(rawTerm: string): boolean {
  if (!startsWithBoolKeyword(rawTerm, 'not')) return false;
  const after = rawTerm.slice(3).trim().toLowerCase();
  return after.startsWith('(') || after.startsWith('style(');
}

function parseClause(clause: string, visited: Set<string>): Feature[] {
  const s = clause.trim();
  if (s.length === 0) return [];

  const split = splitTopLevelKeyword(s);
  if (split === null) return [];

  if (split.op === 'or') {
    const terms: Feature[] = [];
    for (let i = 0; i < split.terms.length; i++) {
      const rawTerm = split.terms[i].trim();
      if (isDisallowedNotOperand(rawTerm)) return [];
      const f = parseTerm(rawTerm, visited, false);
      if (f === null) return [];
      terms.push(f);
    }
    return [{ kind: 'or', terms }];
  }

  if (split.op === 'and') {
    const first = split.terms[0].trim();
    const startsWithNot = startsWithBoolKeyword(first, 'not');
    const afterNot = startsWithNot ? first.slice(3).trim() : '';
    const isMediaTypeNot = startsWithNot && isMediaTypeKeyword(afterNot);
    if (startsWithNot && !isMediaTypeNot) return [];
    const terms: Feature[] = [];
    for (let i = 0; i < split.terms.length; i++) {
      const rawTerm = i === 0 && isMediaTypeNot ? afterNot : split.terms[i].trim();
      if (i > 0 && isDisallowedNotOperand(rawTerm)) return [];
      const f = parseTerm(rawTerm, visited, i === 0);
      if (f === null) return [];
      terms.push(f);
    }
    if (isMediaTypeNot) {
      return [
        {
          kind: 'not',
          feature: terms.length === 1 ? terms[0] : { kind: 'and', terms },
        },
      ];
    }
    return terms;
  }

  const single = parseTerm(s, visited, true);
  return single === null ? [] : [single];
}

function parseNestedCondition(raw: string, visited: Set<string>): Feature | null {
  const s = raw.trim();
  if (s.length === 0) return null;
  const split = splitTopLevelKeyword(s);
  if (split === null) return null;
  if (split.op !== null) {
    const terms: Feature[] = [];
    for (let i = 0; i < split.terms.length; i++) {
      const rawTerm = split.terms[i].trim();
      if (isDisallowedNotOperand(rawTerm)) return null;
      const f = parseTerm(rawTerm, visited, false);
      if (f === null) return null;
      terms.push(f);
    }
    return split.op === 'or' ? { kind: 'or', terms } : { kind: 'and', terms };
  }
  return parseTerm(s, visited, false);
}

function parseTerm(raw: string, visited: Set<string>, allowMediaType = false): Feature | null {
  let s = raw.trim();
  if (s.length === 0) return null;

  if (startsWithBoolKeyword(s, 'not')) {
    const rest = s.slice(3).trim();
    if (startsWithBoolKeyword(rest, 'not') || startsWithBoolKeyword(rest, 'only')) return null;
    const inner = parseTerm(rest, visited, allowMediaType);
    if (inner === null) return null;
    return { kind: 'not', feature: inner };
  }

  if (startsWithBoolKeyword(s, 'only')) {
    if (!allowMediaType) return null;
    s = s.slice(4).trim();
    if (s.length === 0 || !isMediaTypeKeyword(s)) return null;
  }

  if (
    s.length > 6 &&
    s.slice(0, 6).toLowerCase() === 'style(' &&
    findMatchingParen(s, 5) === s.length - 1
  ) {
    return parseStyleExpr(s.slice(6, -1).trim());
  }

  if (s.charCodeAt(0) === 0x28 && findMatchingParen(s, 0) === s.length - 1) {
    const inner = s.slice(1, -1).trim();
    if (inner.length === 0 || isMediaTypeKeyword(inner)) return null;
    if (
      startsWithBoolKeyword(inner, 'not') ||
      inner.charCodeAt(0) === 0x28 ||
      inner.slice(0, 6).toLowerCase() === 'style(' ||
      hasTopLevelBool(inner)
    ) {
      return parseNestedCondition(inner, visited);
    }
    return parseSingleFeature(inner, visited);
  }

  if (isMediaTypeKeyword(s)) {
    if (!allowMediaType) return null;
    return s.toLowerCase() === 'print' ? { kind: 'never' } : { kind: 'any' };
  }
  return parseSingleFeature(s, visited);
}

function parseStyleExpr(raw: string): Feature | null {
  const s = raw.trim();
  if (s.length === 0) return { kind: 'unknown' };

  const split = splitTopLevelKeyword(s);
  if (split === null) return { kind: 'unknown' };
  if (split.op !== null) {
    const terms: Feature[] = [];
    for (let i = 0; i < split.terms.length; i++) {
      const f = parseStyleTerm(split.terms[i]);
      if (f === null) return { kind: 'unknown' };
      terms.push(f);
    }
    return split.op === 'or' ? { kind: 'or', terms } : { kind: 'and', terms };
  }
  return parseStyleTerm(s);
}

function parseStyleTerm(raw: string): Feature | null {
  let s = raw.trim();
  if (s.length === 0) return { kind: 'unknown' };
  if (startsWithBoolKeyword(s, 'not')) {
    const inner = parseStyleTerm(s.slice(3).trim());
    return inner === null ? { kind: 'unknown' } : { kind: 'not', feature: inner };
  }
  if (s.charCodeAt(0) === 0x28 && findMatchingParen(s, 0) === s.length - 1) {
    return parseStyleExpr(s.slice(1, -1).trim());
  }
  const colon = s.indexOf(':');
  if (colon === -1) {
    if (!s.startsWith('--')) return { kind: 'unknown' };
    return { kind: 'style', prop: s };
  }
  const prop = s.substring(0, colon).trim();
  if (!prop.startsWith('--')) return { kind: 'unknown' };
  const value = s.substring(colon + 1).trim();
  return { kind: 'style', prop, value };
}

function parseSingleFeature(s: string, visited: Set<string>): Feature | null {
  if (s.indexOf('<') !== -1 || s.indexOf('>') !== -1 || s.indexOf('=') !== -1) {
    return parseRange(s) ?? { kind: 'unknown' };
  }

  const colon = s.indexOf(':');
  if (colon === -1) {
    if (s.startsWith('--')) {
      return expandCustomMedia(s, visited);
    }
    const lower = s.trim().toLowerCase();
    switch (lower) {
      case 'all':
      case 'screen':
      case 'color':
        return { kind: 'any' };
      case 'print':
        return { kind: 'never' };
      case 'prefers-reduced-motion':
        return { kind: 'reduceMotion', value: 'reduce' };
      case 'prefers-reduced-transparency':
        return { kind: 'reduceTransparency', value: 'reduce' };
      case 'inverted-colors':
        return { kind: 'invertedColors', value: 'inverted' };
      case 'prefers-contrast':
        return { kind: 'not', feature: { kind: 'prefersContrast', value: 'no-preference' } };
      case 'hover':
        return { kind: 'hover', value: 'hover' };
      case 'any-hover':
        return { any: true, kind: 'hover', value: 'hover' };
      case 'pointer':
        return { kind: 'not', feature: { kind: 'pointer', value: 'none' } };
      case 'any-pointer':
        return { kind: 'not', feature: { any: true, kind: 'pointer', value: 'none' } };
      case 'orientation':
      case 'prefers-color-scheme':
        return { kind: 'any' };
      case 'width':
      case 'inline-size':
        return { dim: 'width', kind: 'range', lower: { inclusive: false, value: 0 }, upper: null };
      case 'height':
      case 'block-size':
        return {
          dim: 'height',
          kind: 'range',
          lower: { inclusive: false, value: 0 },
          upper: null,
        };
      case 'resolution':
        return {
          dim: 'resolution',
          kind: 'range',
          lower: { inclusive: false, value: 0 },
          upper: null,
        };
      case 'aspect-ratio':
        return { kind: 'boolAspectRatio' };
      default:
        return { kind: 'unknown' };
    }
  }

  const name = s.substring(0, colon).trim().toLowerCase();
  const value = s.substring(colon + 1).trim();
  const lowerVal = value.toLowerCase();

  switch (name) {
    case 'min-width':
    case 'min-inline-size': {
      const v = parseLength(value);
      return Number.isFinite(v) ? { kind: 'minWidth', value: v } : { kind: 'unknown' };
    }
    case 'max-width':
    case 'max-inline-size': {
      const v = parseLength(value);
      return Number.isFinite(v) ? { kind: 'maxWidth', value: v } : { kind: 'unknown' };
    }
    case 'width':
    case 'inline-size': {
      const v = parseLength(value);
      return Number.isFinite(v)
        ? {
            dim: 'width',
            kind: 'range',
            lower: { inclusive: true, value: v },
            upper: { inclusive: true, value: v },
          }
        : { kind: 'unknown' };
    }
    case 'min-height':
    case 'min-block-size': {
      const v = parseLength(value);
      return Number.isFinite(v) ? { kind: 'minHeight', value: v } : { kind: 'unknown' };
    }
    case 'max-height':
    case 'max-block-size': {
      const v = parseLength(value);
      return Number.isFinite(v) ? { kind: 'maxHeight', value: v } : { kind: 'unknown' };
    }
    case 'height':
    case 'block-size': {
      const v = parseLength(value);
      return Number.isFinite(v)
        ? {
            dim: 'height',
            kind: 'range',
            lower: { inclusive: true, value: v },
            upper: { inclusive: true, value: v },
          }
        : { kind: 'unknown' };
    }
    case 'orientation':
      return lowerVal === 'portrait' || lowerVal === 'landscape'
        ? { kind: 'orientation', value: lowerVal }
        : { kind: 'unknown' };
    case 'prefers-color-scheme':
      return lowerVal === 'light' || lowerVal === 'dark'
        ? { kind: 'colorScheme', value: lowerVal }
        : { kind: 'unknown' };
    case 'prefers-reduced-motion':
      return lowerVal === 'reduce' || lowerVal === 'no-preference'
        ? { kind: 'reduceMotion', value: lowerVal }
        : { kind: 'unknown' };
    case 'prefers-reduced-transparency':
      return lowerVal === 'reduce' || lowerVal === 'no-preference'
        ? { kind: 'reduceTransparency', value: lowerVal }
        : { kind: 'unknown' };
    case 'inverted-colors':
      return lowerVal === 'inverted' || lowerVal === 'none'
        ? { kind: 'invertedColors', value: lowerVal }
        : { kind: 'unknown' };
    case 'prefers-contrast':
      return lowerVal === 'more' ||
        lowerVal === 'no-preference' ||
        lowerVal === 'less' ||
        lowerVal === 'custom'
        ? { kind: 'prefersContrast', value: lowerVal }
        : { kind: 'unknown' };
    case 'resolution': {
      const r = parseResolution(value);
      return r === null ? { kind: 'unknown' } : { exact: r, kind: 'resolution' };
    }
    case 'min-resolution': {
      const r = parseResolution(value);
      return r === null ? { kind: 'unknown' } : { kind: 'resolution', min: r };
    }
    case 'max-resolution': {
      const r = parseResolution(value);
      return r === null ? { kind: 'unknown' } : { kind: 'resolution', max: r };
    }
    case 'hover':
      return lowerVal === 'hover' || lowerVal === 'none'
        ? { kind: 'hover', value: lowerVal }
        : { kind: 'unknown' };
    case 'any-hover':
      return lowerVal === 'hover' || lowerVal === 'none'
        ? { any: true, kind: 'hover', value: lowerVal }
        : { kind: 'unknown' };
    case 'pointer':
      return lowerVal === 'coarse' || lowerVal === 'fine' || lowerVal === 'none'
        ? { kind: 'pointer', value: lowerVal }
        : { kind: 'unknown' };
    case 'any-pointer':
      return lowerVal === 'coarse' || lowerVal === 'fine' || lowerVal === 'none'
        ? { any: true, kind: 'pointer', value: lowerVal }
        : { kind: 'unknown' };
    case 'aspect-ratio': {
      const r = parseRatio(value);
      return r === null ? { kind: 'unknown' } : { exact: r, kind: 'aspectRatio' };
    }
    case 'min-aspect-ratio': {
      const r = parseRatio(value);
      return r === null ? { kind: 'unknown' } : { kind: 'aspectRatio', min: r };
    }
    case 'max-aspect-ratio': {
      const r = parseRatio(value);
      return r === null ? { kind: 'unknown' } : { kind: 'aspectRatio', max: r };
    }
    default:
      return { kind: 'unknown' };
  }
}

function expandCustomMedia(name: string, visited: Set<string>): Feature {
  const def = customMediaRegistry.get(name);
  if (def === undefined || visited.has(name)) return { kind: 'unknown' };
  const lower = def.toLowerCase();
  if (lower === 'true') return { kind: 'any' };
  if (lower === 'false') return { kind: 'never' };
  const nextVisited = new Set(visited);
  nextVisited.add(name);
  const compiled = compileQuery(def, nextVisited);
  if (compiled.length === 0) return { kind: 'unknown' };
  if (compiled.length === 1) {
    const clause = compiled[0];
    return clause.length === 1 ? clause[0] : { kind: 'and', terms: clause };
  }
  const branches: Feature[] = [];
  for (let i = 0; i < compiled.length; i++) {
    const clause = compiled[i];
    branches.push(clause.length === 1 ? clause[0] : { kind: 'and', terms: clause });
  }
  return { kind: 'or', terms: branches };
}

const RESOLUTION_RE = /^([+-]?(?:\d+(?:\.\d+)?|\.\d+))(dppx|x|dpi|dpcm)$/i;

function parseResolution(raw: string): number | null {
  const m = RESOLUTION_RE.exec(raw.trim());
  if (m === null) return null;
  const num = parseFloat(m[1]);
  if (!Number.isFinite(num) || num < 0) return null;
  const unit = m[2].toLowerCase();
  if (unit === 'dppx' || unit === 'x') return num;
  if (unit === 'dpi') return num / 96;
  return (num * 2.54) / 96;
}

const RATIO_RE = /^([+-]?(?:\d+(?:\.\d+)?|\.\d+))(?:\s*\/\s*([+-]?(?:\d+(?:\.\d+)?|\.\d+)))?$/;

function parseRatio(r: string): number | null {
  const m = RATIO_RE.exec(r.trim());
  if (m === null) return null;
  const num = parseFloat(m[1]);
  const den = m[2] === undefined ? 1 : parseFloat(m[2]);
  if (!Number.isFinite(num) || !Number.isFinite(den)) return null;
  if (num <= 0 || den <= 0) return null;
  return num / den;
}

const RANGE_TOKEN_RE = /<=|>=|<|>|=/g;

function parseRange(s: string): Feature | null {
  const tokens: string[] = [];
  const operators: string[] = [];
  let last = 0;
  RANGE_TOKEN_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = RANGE_TOKEN_RE.exec(s)) !== null) {
    tokens.push(s.substring(last, match.index).trim());
    operators.push(match[0]);
    last = match.index + match[0].length;
  }
  tokens.push(s.substring(last).trim());

  if (operators.length === 0) return null;
  if (operators.length > 2) return null;

  const found = findDimension(tokens);
  if (!found) return null;
  const { dim, tokenIndex } = found;
  const parseBound = (raw: string): number =>
    dim === 'resolution' ? (parseResolution(raw) ?? Number.NaN) : parseLength(raw);

  let lower: RangeBound = null;
  let upper: RangeBound = null;

  if (operators.length === 1) {
    const [a, b] = tokens;
    const op = operators[0];
    if (tokenIndex === 0) {
      const v = parseBound(b);
      if (!Number.isFinite(v)) return null;
      if (op === '=') {
        lower = { inclusive: true, value: v };
        upper = { inclusive: true, value: v };
      } else if (op === '>' || op === '>=') lower = { inclusive: op === '>=', value: v };
      else upper = { inclusive: op === '<=', value: v };
    } else if (tokenIndex === 1) {
      const v = parseBound(a);
      if (!Number.isFinite(v)) return null;
      if (op === '=') {
        lower = { inclusive: true, value: v };
        upper = { inclusive: true, value: v };
      } else if (op === '<' || op === '<=') lower = { inclusive: op === '<=', value: v };
      else upper = { inclusive: op === '>=', value: v };
    } else {
      return null;
    }
  } else {
    if (tokenIndex !== 1) return null;
    const lo = parseBound(tokens[0]);
    const hi = parseBound(tokens[2]);
    if (!Number.isFinite(lo) || !Number.isFinite(hi)) return null;
    const [op1, op2] = operators;
    if ((op1 === '<' || op1 === '<=') && (op2 === '<' || op2 === '<=')) {
      lower = { inclusive: op1 === '<=', value: lo };
      upper = { inclusive: op2 === '<=', value: hi };
    } else if ((op1 === '>' || op1 === '>=') && (op2 === '>' || op2 === '>=')) {
      lower = { inclusive: op2 === '>=', value: hi };
      upper = { inclusive: op1 === '>=', value: lo };
    } else {
      return null;
    }
  }

  return { dim, kind: 'range', lower, upper };
}

function findDimension(tokens: string[]): { dim: Dimension; tokenIndex: number } | null {
  for (let i = 0; i < tokens.length; i++) {
    const lower = tokens[i].toLowerCase();
    if (lower === 'width' || lower === 'inline-size') return { dim: 'width', tokenIndex: i };
    if (lower === 'height' || lower === 'block-size') return { dim: 'height', tokenIndex: i };
    if (lower === 'resolution') return { dim: 'resolution', tokenIndex: i };
  }
  return null;
}

const LENGTH_RE = /^([+-]?(?:\d+(?:\.\d+)?|\.\d+))(px|em|rem)?$/i;

function parseLength(v: string): number {
  const m = LENGTH_RE.exec(v.trim());
  if (m === null) return Number.NaN;
  const num = parseFloat(m[1]);
  const unit = m[2]?.toLowerCase();
  if (unit === 'em' || unit === 'rem') return num * 16;
  return num;
}

function hasTopLevelBool(s: string): boolean {
  const split = splitTopLevelKeyword(s);
  return split !== null && split.op !== null;
}

export function matchMedia(query: string, env: ExtendedMediaQueryEnv): boolean {
  const q = parseMediaQuery(query);
  if (q.length === 0) return false;
  for (let i = 0; i < q.length; i++) {
    if (matchClause(q[i], env) === true) return true;
  }
  return false;
}

function matchClause(clause: Clause, env: ExtendedMediaQueryEnv): Tri {
  let hasUnknown = false;
  for (let i = 0; i < clause.length; i++) {
    const r = matchFeature(clause[i], env);
    if (r === false) return false;
    if (r === null) hasUnknown = true;
  }
  return hasUnknown ? null : true;
}

function matchFeature(f: Feature, env: ExtendedMediaQueryEnv): Tri {
  switch (f.kind) {
    case 'minWidth':
      if (env.hasContainerSize === false) return null;
      return env.width >= f.value;
    case 'maxWidth':
      if (env.hasContainerSize === false) return null;
      return env.width <= f.value;
    case 'minHeight':
      if (env.hasContainerSize === false) return null;
      return env.height >= f.value;
    case 'maxHeight':
      if (env.hasContainerSize === false) return null;
      return env.height <= f.value;
    case 'range': {
      if (f.dim === 'resolution' && env.isContainerQuery) return null;
      if (f.dim !== 'resolution' && env.hasContainerSize === false) return null;
      const current =
        f.dim === 'width' ? env.width : f.dim === 'height' ? env.height : env.pixelRatio;
      if (f.lower) {
        if (f.lower.inclusive ? current < f.lower.value - 1e-9 : current <= f.lower.value + 1e-9) {
          return false;
        }
      }
      if (f.upper) {
        if (f.upper.inclusive ? current > f.upper.value + 1e-9 : current >= f.upper.value - 1e-9) {
          return false;
        }
      }
      return true;
    }
    case 'orientation':
      if (env.hasContainerSize === false) return null;
      return (env.height >= env.width ? 'portrait' : 'landscape') === f.value;
    case 'colorScheme':
      if (env.isContainerQuery) return null;
      return env.colorScheme === f.value;
    case 'reduceMotion':
      if (env.isContainerQuery) return null;
      return f.value === 'reduce' ? env.reduceMotion : !env.reduceMotion;
    case 'reduceTransparency': {
      if (env.isContainerQuery) return null;
      const enabled = env.reduceTransparency === true;
      return f.value === 'reduce' ? enabled : !enabled;
    }
    case 'invertedColors': {
      if (env.isContainerQuery) return null;
      const enabled = env.invertColors === true;
      return f.value === 'inverted' ? enabled : !enabled;
    }
    case 'prefersContrast': {
      if (env.isContainerQuery) return null;
      const current = env.prefersContrast ?? 'no-preference';
      return current === f.value;
    }
    case 'resolution': {
      if (env.isContainerQuery) return null;
      const ratio = env.pixelRatio;
      if (f.exact !== undefined && Math.abs(ratio - f.exact) > 1e-9) return false;
      if (f.min !== undefined && ratio < f.min - 1e-9) return false;
      if (f.max !== undefined && ratio > f.max + 1e-9) return false;
      return true;
    }
    case 'hover': {
      if (env.isContainerQuery) return null;
      const current = f.any ? (env.anyHover ?? 'none') : (env.hover ?? 'none');
      return current === f.value;
    }
    case 'pointer': {
      if (env.isContainerQuery) return null;
      const current = f.any ? (env.anyPointer ?? 'coarse') : (env.pointer ?? 'coarse');
      return current === f.value;
    }
    case 'aspectRatio': {
      if (env.hasContainerSize === false) return null;
      if (env.height <= 0) return false;
      const ratio = env.width / env.height;
      if (f.exact !== undefined && Math.abs(ratio - f.exact) > 1e-9) return false;
      if (f.min !== undefined && ratio < f.min) return false;
      if (f.max !== undefined && ratio > f.max) return false;
      return true;
    }
    case 'boolAspectRatio':
      if (env.hasContainerSize === false) return null;
      return env.width > 0 && env.height > 0;
    case 'style': {
      if (env.customProperties === undefined) return null;
      if (env.customProperties === null) return false;
      const actual = env.customProperties.get(f.prop);
      if (actual === undefined) return false;
      const trimmed = actual.trim();
      if (f.value === undefined) {
        return trimmed.length > 0 && trimmed.toLowerCase() !== 'initial';
      }
      return trimmed === f.value;
    }
    case 'not': {
      const inner = matchFeature(f.feature, env);
      return inner === null ? null : !inner;
    }
    case 'or': {
      let hasUnknown = false;
      for (let i = 0; i < f.terms.length; i++) {
        const r = matchFeature(f.terms[i], env);
        if (r === true) return true;
        if (r === null) hasUnknown = true;
      }
      return hasUnknown ? null : false;
    }
    case 'and': {
      let hasUnknown = false;
      for (let i = 0; i < f.terms.length; i++) {
        const r = matchFeature(f.terms[i], env);
        if (r === false) return false;
        if (r === null) hasUnknown = true;
      }
      return hasUnknown ? null : true;
    }
    case 'unknown':
      return null;
    case 'never':
      return false;
    case 'any':
      return true;
  }
}

function safeReadDimensions(RN: RNApis): { width: number; height: number; fontScale: number } {
  try {
    const win = RN.Dimensions?.get?.('window');
    if (win && typeof win.width === 'number') {
      return {
        width: win.width,
        height: win.height,
        fontScale: win.fontScale ?? 1,
      };
    }
  } catch {}
  return { width: 0, height: 0, fontScale: 1 };
}

/** RN also reports `'unspecified'`; `MediaQueryEnv` models only the two schemes a query can match. */
function toColorScheme(scheme: ColorSchemeName | null | undefined): 'light' | 'dark' | null {
  return scheme === 'light' || scheme === 'dark' ? scheme : null;
}

function safeReadColorScheme(RN: RNApis): 'light' | 'dark' | null | undefined {
  try {
    return toColorScheme(RN.Appearance?.getColorScheme?.());
  } catch {
    return null;
  }
}

let mediaSnapshot: ExtendedMediaQueryEnv | null = null;
const mediaListeners = new Set<() => void>();
let mediaInitialized = false;
let dimsSub: EmitterSubscription | null | undefined = null;
let appearanceSub: NativeEventSubscription | null | undefined = null;
let reduceSub: EmitterSubscription | null | undefined = null;
let reduceTransparencySub: EmitterSubscription | null | undefined = null;
let invertColorsSub: EmitterSubscription | null | undefined = null;
let darkerColorsSub: EmitterSubscription | null | undefined = null;
let highContrastSub: EmitterSubscription | null | undefined = null;
let highTextContrastEnabled = false;
let darkerSystemColorsEnabled = false;
let appThemeHighContrastEnabled = false;

const noop = (): void => {};

function observeQuery(
  query: (() => Promise<boolean>) | undefined,
  onValue: (enabled: boolean) => void
): void {
  try {
    query?.()?.then?.(onValue, noop);
  } catch {}
}

function safeReadAppThemeHighContrast(RN: RNApis): boolean {
  try {
    return RN.AppTheme?.isHighContrast === true;
  } catch {
    return false;
  }
}

function currentPrefersContrast(): 'more' | 'no-preference' {
  return highTextContrastEnabled || darkerSystemColorsEnabled || appThemeHighContrastEnabled
    ? 'more'
    : 'no-preference';
}

function updatePrefersContrast(): void {
  updateMediaSnapshot({ prefersContrast: currentPrefersContrast() });
}

function defaultPointerCaps(RN: RNApis): {
  anyHover: 'hover' | 'none';
  anyPointer: 'coarse' | 'fine';
  hover: 'hover' | 'none';
  pointer: 'coarse' | 'fine';
} {
  const os: string | undefined = RN.Platform?.OS;
  if (os === 'macos' || os === 'windows' || os === 'gtk' || os === 'linux') {
    return { anyHover: 'hover', anyPointer: 'fine', hover: 'hover', pointer: 'fine' };
  }
  return { anyHover: 'none', anyPointer: 'coarse', hover: 'none', pointer: 'coarse' };
}

function readSnapshot(
  prev: ExtendedMediaQueryEnv | null,
  override?: Partial<ExtendedMediaQueryEnv>
): ExtendedMediaQueryEnv {
  const RN = getRN();
  let width: number;
  let height: number;
  let fontScale: number;
  if (override && override.width !== undefined && override.height !== undefined) {
    width = override.width;
    height = override.height;
    fontScale = override.fontScale ?? prev?.fontScale ?? 1;
  } else {
    const dims = safeReadDimensions(RN);
    width = dims.width;
    height = dims.height;
    fontScale = dims.fontScale;
  }
  const colorScheme =
    override && 'colorScheme' in override
      ? override.colorScheme
      : prev !== null
        ? prev.colorScheme
        : safeReadColorScheme(RN);
  const reduceMotion =
    typeof override?.reduceMotion === 'boolean'
      ? override.reduceMotion
      : prev !== null
        ? prev.reduceMotion
        : false;
  const reduceTransparency =
    typeof override?.reduceTransparency === 'boolean'
      ? override.reduceTransparency
      : (prev?.reduceTransparency ?? false);
  const invertColors =
    typeof override?.invertColors === 'boolean'
      ? override.invertColors
      : (prev?.invertColors ?? false);
  if (prev === null) {
    appThemeHighContrastEnabled = safeReadAppThemeHighContrast(RN);
  }
  const prefersContrast =
    override?.prefersContrast !== undefined
      ? override.prefersContrast
      : (prev?.prefersContrast ?? currentPrefersContrast());
  const caps = prev
    ? {
        anyHover: prev.anyHover ?? 'none',
        anyPointer: prev.anyPointer ?? 'coarse',
        hover: prev.hover ?? 'none',
        pointer: prev.pointer ?? 'coarse',
      }
    : defaultPointerCaps(RN);
  const pixelRatio = RN.PixelRatio?.get?.() ?? 1;
  return Object.freeze({
    anyHover: override?.anyHover ?? caps.anyHover,
    anyPointer: override?.anyPointer ?? caps.anyPointer,
    colorScheme,
    fontScale,
    height,
    hover: override?.hover ?? caps.hover,
    invertColors,
    pixelRatio,
    pointer: override?.pointer ?? caps.pointer,
    prefersContrast,
    reduceMotion,
    reduceTransparency,
    width,
  });
}

function snapshotsEqual(a: ExtendedMediaQueryEnv, b: ExtendedMediaQueryEnv): boolean {
  return (
    a.width === b.width &&
    a.height === b.height &&
    a.colorScheme === b.colorScheme &&
    a.reduceMotion === b.reduceMotion &&
    a.reduceTransparency === b.reduceTransparency &&
    a.invertColors === b.invertColors &&
    a.prefersContrast === b.prefersContrast &&
    a.hover === b.hover &&
    a.anyHover === b.anyHover &&
    a.pointer === b.pointer &&
    a.anyPointer === b.anyPointer &&
    a.fontScale === b.fontScale &&
    a.pixelRatio === b.pixelRatio
  );
}

function updateMediaSnapshot(override?: Partial<ExtendedMediaQueryEnv>): void {
  const next = readSnapshot(mediaSnapshot, override);
  if (mediaSnapshot !== null && snapshotsEqual(mediaSnapshot, next)) return;
  mediaSnapshot = next;
  for (const l of mediaListeners) l();
}

function ensureMediaSubscriptions(): void {
  if (mediaInitialized) return;
  mediaInitialized = true;
  if (mediaSnapshot === null) mediaSnapshot = readSnapshot(null);
  const RN = getRN();
  try {
    dimsSub = RN.Dimensions?.addEventListener?.('change', change => {
      if (change?.window) {
        updateMediaSnapshot({
          fontScale: change.window.fontScale ?? 1,
          height: change.window.height,
          width: change.window.width,
        });
      }
    });
  } catch {}
  try {
    appearanceSub = RN.Appearance?.addChangeListener?.(prefs => {
      updateMediaSnapshot({ colorScheme: toColorScheme(prefs?.colorScheme) });
    });
  } catch {}
  const a11y = RN.AccessibilityInfo;
  observeQuery(a11y?.isReduceMotionEnabled, v => updateMediaSnapshot({ reduceMotion: v }));
  try {
    reduceSub = a11y?.addEventListener?.('reduceMotionChanged', (v: boolean) =>
      updateMediaSnapshot({ reduceMotion: v })
    );
  } catch {}
  observeQuery(a11y?.isReduceTransparencyEnabled, v =>
    updateMediaSnapshot({ reduceTransparency: v })
  );
  try {
    reduceTransparencySub = a11y?.addEventListener?.('reduceTransparencyChanged', (v: boolean) =>
      updateMediaSnapshot({ reduceTransparency: v })
    );
  } catch {}
  observeQuery(a11y?.isInvertColorsEnabled, v => updateMediaSnapshot({ invertColors: v }));
  try {
    invertColorsSub = a11y?.addEventListener?.('invertColorsChanged', (v: boolean) =>
      updateMediaSnapshot({ invertColors: v })
    );
  } catch {}
  observeQuery(a11y?.isHighTextContrastEnabled, v => {
    highTextContrastEnabled = v;
    updatePrefersContrast();
  });
  observeQuery(a11y?.isDarkerSystemColorsEnabled, v => {
    darkerSystemColorsEnabled = v;
    updatePrefersContrast();
  });
  try {
    darkerColorsSub = a11y?.addEventListener?.('darkerSystemColorsChanged', (v: boolean) => {
      darkerSystemColorsEnabled = v;
      updatePrefersContrast();
    });
  } catch {}
  if (safeReadAppThemeHighContrast(RN) !== appThemeHighContrastEnabled) {
    appThemeHighContrastEnabled = !appThemeHighContrastEnabled;
    updatePrefersContrast();
  }
  try {
    highContrastSub = RN.AppTheme?.addListener?.('highContrastChanged', event => {
      appThemeHighContrastEnabled =
        typeof event === 'boolean'
          ? event
          : typeof event?.isHighContrast === 'boolean'
            ? event.isHighContrast
            : safeReadAppThemeHighContrast(RN);
      updatePrefersContrast();
    });
  } catch {}
}

function subscribeMedia(listener: () => void): () => void {
  ensureMediaSubscriptions();
  mediaListeners.add(listener);
  return () => {
    mediaListeners.delete(listener);
  };
}

function getMediaSnapshot(): MediaQueryEnv {
  if (mediaSnapshot === null) mediaSnapshot = readSnapshot(null);
  return mediaSnapshot;
}

export function useMediaEnv(): MediaQueryEnv {
  return React.useSyncExternalStore(subscribeMedia, getMediaSnapshot, getMediaSnapshot);
}

export function useMediaQuery(query: string): boolean {
  const env = useMediaEnv();
  return matchMedia(query, env);
}

/** Largest breakpoint key whose value is ≤ the current width; undefined if none match. */
export function useBreakpoint<T extends Record<string, number>>(
  breakpoints: T
): keyof T | undefined {
  const env = useMediaEnv();
  const entries = useMemo(() => {
    const keys = Object.keys(breakpoints) as Array<keyof T>;
    keys.sort((a, b) => breakpoints[a] - breakpoints[b]);
    return keys;
  }, [breakpoints]);

  let active: keyof T | undefined;
  for (let i = 0; i < entries.length; i++) {
    const key = entries[i];
    if (env.width >= breakpoints[key]) active = key;
  }
  return active;
}

/**
 * Container query state is published by `ContainerPublisher` into the
 * consolidated {@link NativeStyleContext}; this hook reads the
 * `container` field. The standalone `ContainerContext` from earlier
 * v7 prereleases is gone; providers and consumers go through
 * `NativeStyleContext.Provider` / `useNativeStyleContext()`.
 *
 * `ContainerEntry` and `ContainerContextValue` are re-exported here
 * for backward-compat with code that imported them from `responsive`;
 * canonical home is `NativeStyleContext.ts`.
 */
export type { ContainerEntry, ContainerContextValue } from './NativeStyleContext';
import {
  type ContainerContextValue,
  type ContainerEntry,
  NativeStyleContext,
} from './NativeStyleContext';

function useContainerContext(): ContainerContextValue {
  return useContext(NativeStyleContext).container;
}

export function useContainer(name?: string): ContainerEntry | null {
  const ctx = useContainerContext();
  if (name) return ctx.named[name] ?? null;
  return ctx.nearest;
}

/** Returns false when a named container is absent or size queries lack a container. */
export function useContainerQuery(query: string, name?: string): boolean {
  const ctx = useContext(NativeStyleContext);
  const container = name ? (ctx.container.named[name] ?? null) : ctx.container.nearest;
  if (!container && name) return false;
  const env: ExtendedMediaQueryEnv = {
    colorScheme: undefined,
    customProperties: ctx.cascade.customProperties ?? null,
    fontScale: 1,
    hasContainerSize: container !== null,
    height: container ? container.height : 0,
    isContainerQuery: true,
    pixelRatio: 1,
    reduceMotion: false,
    width: container ? container.width : 0,
  };
  return matchMedia(query, env);
}

/** Test utility: clears caches and detaches RN listeners so the next subscriber re-registers. */
export function resetResponsiveCache(): void {
  queryCache.clear();
  mediaListeners.clear();
  if (mediaInitialized) {
    dimsSub?.remove?.();
    appearanceSub?.remove?.();
    reduceSub?.remove?.();
    reduceTransparencySub?.remove?.();
    invertColorsSub?.remove?.();
    darkerColorsSub?.remove?.();
    highContrastSub?.remove?.();
    dimsSub =
      appearanceSub =
      reduceSub =
      reduceTransparencySub =
      invertColorsSub =
      darkerColorsSub =
      highContrastSub =
        null;
    mediaInitialized = false;
  }
  if (rnApis && rnModule) {
    rnApis.AppTheme = rnModule.AppTheme;
  }
  highTextContrastEnabled = false;
  darkerSystemColorsEnabled = false;
  appThemeHighContrastEnabled = false;
  mediaSnapshot = null;
}
