import type { Dict } from '../../../types';
import { getAnchorRect } from '../../anchorRegistry';
import { skipQuotedString } from '../../boolCondition';
import { warnOnce } from '../dev';
import { tokenize } from '../tokenize';
import { Token, TokenKind } from '../tokens';
import type { ResolveEnv, Resolver } from './resolvers';

const ANCHOR_SIDES = new Set([
  'bottom',
  'center',
  'end',
  'left',
  'right',
  'self-end',
  'self-start',
  'start',
  'top',
]);

const SIZE_KEYWORDS = new Set(['block', 'height', 'inline', 'self-block', 'self-inline', 'width']);

function isVerticalInset(prop: string): boolean {
  return prop === 'top' || prop === 'bottom';
}

function isWidthProp(prop: string): boolean {
  return prop === 'width' || prop === 'minWidth' || prop === 'maxWidth';
}

function isHeightProp(prop: string): boolean {
  return prop === 'height' || prop === 'minHeight' || prop === 'maxHeight';
}

function fallbackValue(raw: string | null): number | string | null {
  if (raw === null || raw === '') return null;
  const toks = tokenize(raw);
  if (toks.length === 1) {
    const t = toks[0];
    if (t.kind === TokenKind.Length && (t.unit === 'px' || t.unit === '')) return t.value;
    if (t.kind === TokenKind.Number) return t.value;
    if (t.kind === TokenKind.Percent) return t.value + '%';
  }
  return raw;
}

/** Split `attr`-style head/fallback at the first top-level comma. */
function splitArgs(argsRaw: string): { head: Token[]; fallbackRaw: string | null } {
  let depth = 0;
  for (let i = 0; i < argsRaw.length; i++) {
    const c = argsRaw.charCodeAt(i);
    if (c === 0x22 || c === 0x27) {
      i = skipQuotedString(argsRaw, i, c);
      continue;
    }
    if (c === 0x28) depth++;
    else if (c === 0x29) depth--;
    else if (c === 0x2c && depth === 0) {
      return { fallbackRaw: argsRaw.slice(i + 1).trim(), head: tokenize(argsRaw.slice(0, i)) };
    }
  }
  return { fallbackRaw: null, head: tokenize(argsRaw) };
}

/**
 * Build the resolver for `anchor( <anchor-name>? && <anchor-side>,
 * <length-percentage>? )` or `anchor-size( [ <anchor-name> || <anchor-size> ]?,
 * <length-percentage>? )` used in property `prop`.
 */
export function buildAnchorResolver(value: string, prop: string, isSize: boolean): Resolver | null {
  const toks = tokenize(value);
  if (toks.length !== 1 || toks[0].kind !== TokenKind.Function) return null;
  const fn = toks[0];
  const { head, fallbackRaw } = splitArgs(fn.args || '');
  const fallback = fallbackValue(fallbackRaw);

  let name: string | null = null;
  let keyword: string | null = null;
  let percent: number | null = null;
  for (let i = 0; i < head.length; i++) {
    const t = head[i];
    if (!isSize && t.kind === TokenKind.Percent) {
      if (keyword !== null || percent !== null) return null;
      percent = t.value;
      continue;
    }
    if (t.kind !== TokenKind.Ident) return null;
    if (t.raw.startsWith('--')) {
      if (name !== null) return null;
      name = t.raw;
    } else if ((isSize ? SIZE_KEYWORDS : ANCHOR_SIDES).has(t.name)) {
      if (keyword !== null || percent !== null) return null;
      keyword = t.name;
    } else {
      if (__DEV__) {
        warnOnce(
          isSize ? 'native-anchor-size-keyword-unsupported' : 'native-anchor-side-unsupported',
          `\`${t.raw}\` in \`${isSize ? 'anchor-size()' : 'anchor()'}\` is not supported on React Native yet. Supported: ${isSize ? 'width, height, inline, block, self-inline, self-block' : 'top, right, bottom, left, start, end, self-start, self-end, center, or a percentage'}, with an optional --name and fallback. The fallback value is used instead.`,
          t.raw
        );
      }
      return () => fallback;
    }
  }

  if (isSize && keyword === null) {
    if (isWidthProp(prop)) keyword = 'width';
    else if (isHeightProp(prop)) keyword = 'height';
    else return () => fallback;
  }

  if (!isSize && keyword === null && percent === null) return () => fallback;

  const vertical = isVerticalInset(prop);
  const farEdge = prop === 'bottom' || prop === 'right';
  if (!isSize && keyword !== null) {
    const isPhysical =
      keyword === 'top' || keyword === 'bottom' || keyword === 'left' || keyword === 'right';
    if (isPhysical) {
      const keywordVertical = keyword === 'top' || keyword === 'bottom';
      if (keywordVertical !== vertical) return () => fallback;
    }
  }

  const side = keyword;
  const pct = percent;
  return (env: ResolveEnv) => {
    const anchorName = name ?? env.positionAnchor ?? null;
    if (anchorName === null) return fallback;
    const rect = getAnchorRect(anchorName);
    if (rect === undefined) return fallback;
    if (isSize) {
      return side === 'width' || side === 'inline' || side === 'self-inline'
        ? rect.width
        : rect.height;
    }

    if (farEdge) {
      const parentSize =
        prop === 'bottom'
          ? (rect.parentHeight ??
            (env.container && env.container.height > 0 ? env.container.height : undefined))
          : (rect.parentWidth ??
            (env.container && env.container.width > 0 ? env.container.width : undefined));
      if (parentSize === undefined) {
        if (__DEV__) {
          warnOnce(
            'native-anchor-inset-edge-unsupported',
            `\`anchor()\` in the \`${prop}\` inset needs parent size (\`${prop === 'bottom' ? 'parentHeight' : 'parentWidth'}\` on publishAnchorRect). The fallback value is used instead.`,
            prop
          );
        }
        return fallback;
      }
      const edge = computeAnchorEdge(rect, env.direction, vertical, side, pct);
      return parentSize - edge;
    }

    return computeAnchorEdge(rect, env.direction, vertical, side, pct);
  };
}

function computeAnchorEdge(
  rect: { height: number; width: number; x: number; y: number },
  direction: 'ltr' | 'rtl',
  vertical: boolean,
  side: string | null,
  pct: number | null
): number {
  if (pct !== null) {
    return vertical ? rect.y + (pct / 100) * rect.height : rect.x + (pct / 100) * rect.width;
  }
  if (side === 'center') {
    return vertical ? rect.y + rect.height * 0.5 : rect.x + rect.width * 0.5;
  }
  if (side === 'start' || side === 'self-start') {
    if (vertical) return rect.y;
    return direction === 'rtl' ? rect.x + rect.width : rect.x;
  }
  if (side === 'end' || side === 'self-end') {
    if (vertical) return rect.y + rect.height;
    return direction === 'rtl' ? rect.x : rect.x + rect.width;
  }
  if (side === 'top') return rect.y;
  if (side === 'bottom') return rect.y + rect.height;
  if (side === 'left') return rect.x;
  return rect.x + rect.width;
}

type AxisSlot = 'start' | 'center' | 'end' | 'span-start' | 'span-end' | 'span-all';

function classifyAreaKeyword(kw: string): { axis: 'x' | 'y' | 'both'; slot: AxisSlot } | null {
  switch (kw) {
    case 'top':
    case 'block-start':
    case 'y-start':
      return { axis: 'y', slot: 'start' };
    case 'bottom':
    case 'block-end':
    case 'y-end':
      return { axis: 'y', slot: 'end' };
    case 'span-top':
    case 'span-block-start':
    case 'span-y-start':
      return { axis: 'y', slot: 'span-start' };
    case 'span-bottom':
    case 'span-block-end':
    case 'span-y-end':
      return { axis: 'y', slot: 'span-end' };
    case 'left':
    case 'inline-start':
    case 'x-start':
      return { axis: 'x', slot: 'start' };
    case 'right':
    case 'inline-end':
    case 'x-end':
      return { axis: 'x', slot: 'end' };
    case 'span-left':
    case 'span-inline-start':
    case 'span-x-start':
      return { axis: 'x', slot: 'span-start' };
    case 'span-right':
    case 'span-inline-end':
    case 'span-x-end':
      return { axis: 'x', slot: 'span-end' };
    case 'start':
    case 'self-start':
      return { axis: 'both', slot: 'start' };
    case 'end':
    case 'self-end':
      return { axis: 'both', slot: 'end' };
    case 'span-start':
      return { axis: 'both', slot: 'span-start' };
    case 'span-end':
      return { axis: 'both', slot: 'span-end' };
    case 'center':
      return { axis: 'both', slot: 'center' };
    case 'span-all':
      return { axis: 'both', slot: 'span-all' };
    default:
      return null;
  }
}

function applyAxisSlot(out: Dict<unknown>, axis: 'x' | 'y', slot: AxisSlot): void {
  if (axis === 'y') {
    if (slot === 'start') out.bottom = 'anchor(top)';
    else if (slot === 'end') out.top = 'anchor(bottom)';
    else if (slot === 'span-start') out.bottom = 'anchor(bottom)';
    else if (slot === 'span-end') out.top = 'anchor(top)';
    else if (slot === 'span-all') {
      out.top = 0;
      out.bottom = 0;
    } else {
      out.top = 'anchor(top)';
      out.bottom = 'anchor(bottom)';
    }
    return;
  }
  if (slot === 'start') out.right = 'anchor(left)';
  else if (slot === 'end') out.left = 'anchor(right)';
  else if (slot === 'span-start') out.right = 'anchor(right)';
  else if (slot === 'span-end') out.left = 'anchor(left)';
  else if (slot === 'span-all') {
    out.left = 0;
    out.right = 0;
  } else {
    out.left = 'anchor(left)';
    out.right = 'anchor(right)';
  }
}

/**
 * Shorthand handler lowering `position-area` placement keywords to
 * `top` / `right` / `bottom` / `left` `anchor()` expressions.
 */
export function positionAreaHandler(tokens: Token[], rawValue: string): Dict<unknown> | null {
  if (tokens.length < 1 || tokens.length > 2) return null;
  const k1 = tokens[0];
  if (k1.kind !== TokenKind.Ident) return null;
  const c1 = classifyAreaKeyword(k1.name);
  if (c1 === null) {
    if (__DEV__) {
      warnOnce(
        'native-position-area-unsupported',
        `the \`position-area\` value "${rawValue}" is not supported on React Native. Use 3x3 placement keywords such as \`top center\`, \`bottom left\`, or \`span-all\`. The declaration was ignored.`,
        rawValue
      );
    }
    return {};
  }

  let xSlot: AxisSlot = 'center';
  let ySlot: AxisSlot = 'center';

  if (tokens.length === 1) {
    if (c1.axis === 'y') {
      ySlot = c1.slot;
      xSlot = 'span-all';
    } else if (c1.axis === 'x') {
      xSlot = c1.slot;
      ySlot = 'span-all';
    } else {
      xSlot = c1.slot;
      ySlot = c1.slot;
    }
  } else {
    const k2 = tokens[1];
    if (k2.kind !== TokenKind.Ident) return null;
    const c2 = classifyAreaKeyword(k2.name);
    if (c2 === null) return {};

    if (c1.axis === 'y' && c2.axis !== 'y') {
      ySlot = c1.slot;
      xSlot = c2.slot;
    } else if (c1.axis === 'x' && c2.axis !== 'x') {
      xSlot = c1.slot;
      ySlot = c2.slot;
    } else if (c1.axis === 'both' && c2.axis === 'y') {
      xSlot = c1.slot;
      ySlot = c2.slot;
    } else if (c1.axis === 'both' && c2.axis === 'x') {
      ySlot = c1.slot;
      xSlot = c2.slot;
    } else if (c1.axis === 'both' && c2.axis === 'both') {
      ySlot = c1.slot;
      xSlot = c2.slot;
    } else {
      return {};
    }
  }

  const out: Dict<unknown> = {};
  applyAxisSlot(out, 'y', ySlot);
  applyAxisSlot(out, 'x', xSlot);
  return out;
}
