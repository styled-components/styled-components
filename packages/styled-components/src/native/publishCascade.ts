import { createElement, type ReactNode } from 'react';
import type { Dict } from '../types';
import {
  type ContainerContextValue,
  type NativeCascadeValues,
  NativeStyleContext,
  type NativeStyleContextValue,
} from './NativeStyleContext';

/** The leaf name React Native's `Pressable` goes by, the one host that hands interaction state to a `style` function. */
export const PRESSABLE_TARGET = 'Pressable';

/** The interaction state React Native's `Pressable` hands to a `style` or `children` function. */
export type InteractionState = {
  focused?: boolean;
  hovered?: boolean;
  pressed?: boolean;
};

/** A function React Native calls with a `Pressable`'s interaction state: its `style` (returns a style) or its `children` (returns a node). */
export function isStateFunction<Result = unknown>(
  test: unknown
): test is (state: InteractionState) => Result {
  return typeof test === 'function';
}

/** The state a `Pressable` is in before any press: what a custom component's function style publishes. */
export const REST_STATE: Readonly<InteractionState> = Object.freeze({ pressed: false });

/**
 * Per-instance scratch and identity caches for the cascade a component
 * publishes. Allocated on first use, so a component that never publishes
 * allocates nothing.
 */
interface CascadeSlot {
  /** The object last built for `cascadeBase`; reused while its values still equal the walk's. */
  cascade: NativeCascadeValues | null;
  cascadeBase: NativeCascadeValues | null;
  /** The walk's result for each key, valid after {@link resolveCascadeKeys}. */
  color: string | undefined;
  direction: NativeCascadeValues['direction'];
  fontFamily: string | undefined;
  fontSize: number;
  fontStyle: string | undefined;
  fontWeight: string | number | undefined;
  letterSpacing: number | undefined;
  lineHeight: number;
  /** Keys the walk has settled, as a bit mask. */
  seen: number;
  textAlign: string | undefined;
  textTransform: string | undefined;
  /** The context value last built over `valueContainer` and `valueCascade`. */
  value: NativeStyleContextValue | null;
  valueCascade: NativeCascadeValues | null;
  valueContainer: ContainerContextValue | null;
}

/** Anything that carries a {@link CascadeSlot}: the render-state cache of a component body. */
export interface CascadeHolder {
  cascadeSlot: CascadeSlot | null;
}

const FONT_SIZE = 1;
const LINE_HEIGHT = 2;
const DIRECTION = 4;
const COLOR = 8;
const FONT_FAMILY = 16;
const FONT_STYLE = 32;
const FONT_WEIGHT = 64;
const LETTER_SPACING = 128;
const TEXT_ALIGN = 256;
const TEXT_TRANSFORM = 512;
const ALL_KEYS =
  FONT_SIZE |
  LINE_HEIGHT |
  DIRECTION |
  COLOR |
  FONT_FAMILY |
  FONT_STYLE |
  FONT_WEIGHT |
  LETTER_SPACING |
  TEXT_ALIGN |
  TEXT_TRANSFORM;

function createCascadeSlot(): CascadeSlot {
  return {
    cascade: null,
    cascadeBase: null,
    color: undefined,
    direction: 'ltr',
    fontFamily: undefined,
    fontSize: 0,
    fontStyle: undefined,
    fontWeight: undefined,
    letterSpacing: undefined,
    lineHeight: 0,
    seen: 0,
    textAlign: undefined,
    textTransform: undefined,
    value: null,
    valueCascade: null,
    valueContainer: null,
  };
}

/**
 * Settle each key from the last layer that sets it, walking right to left so a
 * later array entry wins (React Native's merge order). A number sets a size, and
 * a present `undefined` or `null` unsets it to `base`'s value, as `flattenStyle`
 * keeps either and leaves the host with no value of its own. Anything else (an animated value, a string) is
 * not a layer's answer, so a layer underneath can still win. Returns true when
 * every key is settled.
 */
function walkLayers(style: unknown, slot: CascadeSlot, base: NativeCascadeValues): boolean {
  if (style === null || typeof style !== 'object') return false;

  if (Array.isArray(style)) {
    for (let i = style.length - 1; i >= 0; i--) {
      if (walkLayers(style[i], slot, base)) return true;
    }
    return false;
  }

  if ((slot.seen & FONT_SIZE) === 0 && 'fontSize' in style) {
    const value = style.fontSize;
    if (typeof value === 'number') {
      slot.fontSize = value;
      slot.seen |= FONT_SIZE;
    } else if (value == null) {
      slot.fontSize = base.fontSize;
      slot.seen |= FONT_SIZE;
    }
  }

  if ((slot.seen & LINE_HEIGHT) === 0 && 'lineHeight' in style) {
    const value = style.lineHeight;
    if (typeof value === 'number') {
      slot.lineHeight = value;
      slot.seen |= LINE_HEIGHT;
    } else if (value == null) {
      slot.lineHeight = base.lineHeight;
      slot.seen |= LINE_HEIGHT;
    }
  }

  if ((slot.seen & DIRECTION) === 0 && 'direction' in style) {
    const value = style.direction;
    if (value === 'ltr' || value === 'rtl') {
      slot.direction = value;
      slot.seen |= DIRECTION;
    } else if (value == null || value === 'inherit') {
      slot.direction = base.direction;
      slot.seen |= DIRECTION;
    }
  }

  if ((slot.seen & COLOR) === 0 && 'color' in style) {
    const value = style.color;
    if (typeof value === 'string') {
      slot.color = value;
      slot.seen |= COLOR;
    } else if (value == null) {
      slot.color = base.color;
      slot.seen |= COLOR;
    }
  }

  if ((slot.seen & FONT_FAMILY) === 0 && 'fontFamily' in style) {
    const value = style.fontFamily;
    if (typeof value === 'string') {
      slot.fontFamily = value;
      slot.seen |= FONT_FAMILY;
    } else if (value == null) {
      slot.fontFamily = base.fontFamily;
      slot.seen |= FONT_FAMILY;
    }
  }

  if ((slot.seen & FONT_STYLE) === 0 && 'fontStyle' in style) {
    const value = style.fontStyle;
    if (typeof value === 'string') {
      slot.fontStyle = value;
      slot.seen |= FONT_STYLE;
    } else if (value == null) {
      slot.fontStyle = base.fontStyle;
      slot.seen |= FONT_STYLE;
    }
  }

  if ((slot.seen & FONT_WEIGHT) === 0 && 'fontWeight' in style) {
    const value = style.fontWeight;
    if (typeof value === 'string' || typeof value === 'number') {
      slot.fontWeight = value;
      slot.seen |= FONT_WEIGHT;
    } else if (value == null) {
      slot.fontWeight = base.fontWeight;
      slot.seen |= FONT_WEIGHT;
    }
  }

  if ((slot.seen & LETTER_SPACING) === 0 && 'letterSpacing' in style) {
    const value = style.letterSpacing;
    if (typeof value === 'number') {
      slot.letterSpacing = value;
      slot.seen |= LETTER_SPACING;
    } else if (value == null) {
      slot.letterSpacing = base.letterSpacing;
      slot.seen |= LETTER_SPACING;
    }
  }

  if ((slot.seen & TEXT_ALIGN) === 0 && 'textAlign' in style) {
    const value = style.textAlign;
    if (typeof value === 'string') {
      slot.textAlign = value;
      slot.seen |= TEXT_ALIGN;
    } else if (value == null) {
      slot.textAlign = base.textAlign;
      slot.seen |= TEXT_ALIGN;
    }
  }

  if ((slot.seen & TEXT_TRANSFORM) === 0 && 'textTransform' in style) {
    const value = style.textTransform;
    if (typeof value === 'string') {
      slot.textTransform = value;
      slot.seen |= TEXT_TRANSFORM;
    } else if (value == null) {
      slot.textTransform = base.textTransform;
      slot.seen |= TEXT_TRANSFORM;
    }
  }

  return slot.seen === ALL_KEYS;
}

/**
 * Walk `style` and leave the winning inheritable cascade values on `slot`; a
 * key no layer sets takes `base`'s value. The publish gate lives at the call
 * site (`cascadeWalkStyle`), which keeps this three-argument call monomorphic.
 */
function resolveCascadeKeys(slot: CascadeSlot, base: NativeCascadeValues, style: unknown): void {
  slot.seen = 0;
  slot.color = base.color;
  slot.direction = base.direction;
  slot.fontFamily = base.fontFamily;
  slot.fontSize = base.fontSize;
  slot.fontStyle = base.fontStyle;
  slot.fontWeight = base.fontWeight;
  slot.letterSpacing = base.letterSpacing;
  slot.lineHeight = base.lineHeight;
  slot.textAlign = base.textAlign;
  slot.textTransform = base.textTransform;
  walkLayers(style, slot, base);
}

/**
 * The cascade to publish for the values {@link resolveCascadeKeys} left on `slot`:
 * `base` itself when all values equal its own, else an object identity-stable
 * for equal values. Custom properties, colorScheme, and the grid entry carry over from `base`.
 */
function cascadeWith(slot: CascadeSlot, base: NativeCascadeValues): NativeCascadeValues {
  const {
    color,
    direction,
    fontFamily,
    fontSize,
    fontStyle,
    fontWeight,
    letterSpacing,
    lineHeight,
    textAlign,
    textTransform,
  } = slot;
  if (
    fontSize === base.fontSize &&
    lineHeight === base.lineHeight &&
    direction === base.direction &&
    color === base.color &&
    fontFamily === base.fontFamily &&
    fontStyle === base.fontStyle &&
    fontWeight === base.fontWeight &&
    letterSpacing === base.letterSpacing &&
    textAlign === base.textAlign &&
    textTransform === base.textTransform
  ) {
    return base;
  }

  const cached = slot.cascade;
  if (
    cached !== null &&
    slot.cascadeBase === base &&
    cached.fontSize === fontSize &&
    cached.lineHeight === lineHeight &&
    cached.direction === direction &&
    cached.color === color &&
    cached.fontFamily === fontFamily &&
    cached.fontStyle === fontStyle &&
    cached.fontWeight === fontWeight &&
    cached.letterSpacing === letterSpacing &&
    cached.textAlign === textAlign &&
    cached.textTransform === textTransform
  ) {
    return cached;
  }

  const next: NativeCascadeValues = {
    fontSize,
    lineHeight,
    rootFontSize: base.rootFontSize,
    direction,
  };
  if (color !== undefined) next.color = color;
  if (base.colorScheme !== undefined) next.colorScheme = base.colorScheme;
  if (fontFamily !== undefined) next.fontFamily = fontFamily;
  if (fontStyle !== undefined) next.fontStyle = fontStyle;
  if (fontWeight !== undefined) next.fontWeight = fontWeight;
  if (letterSpacing !== undefined) next.letterSpacing = letterSpacing;
  if (textAlign !== undefined) next.textAlign = textAlign;
  if (textTransform !== undefined) next.textTransform = textTransform;
  if (base.customProperties !== undefined) next.customProperties = base.customProperties;
  // Grid items size against the nearest grid container's entry; keep it through a rebuild.
  if (base.grid !== undefined) next.grid = base.grid;

  slot.cascade = next;
  slot.cascadeBase = base;
  return next;
}

/** The cascade a component publishes over `inherited` once `style`'s layers are read; `inherited` itself when none sets a key. */
export function publishCascade(
  holder: CascadeHolder,
  inherited: NativeCascadeValues,
  style: unknown
): NativeCascadeValues {
  const slot = holder.cascadeSlot ?? (holder.cascadeSlot = createCascadeSlot());
  resolveCascadeKeys(slot, inherited, style);
  return cascadeWith(slot, inherited);
}

/**
 * The context value that carries `cascade` over `ctx`'s container entry. The
 * parent's own `ctx` when `cascade` is the parent's, so React's identity check
 * stops propagation and a component that adds nothing costs its consumers nothing.
 */
export function contextValueFor(
  holder: CascadeHolder,
  ctx: NativeStyleContextValue,
  cascade: NativeCascadeValues
): NativeStyleContextValue {
  if (cascade === ctx.cascade) return ctx;

  const slot = holder.cascadeSlot ?? (holder.cascadeSlot = createCascadeSlot());
  const cached = slot.value;
  if (cached !== null && slot.valueContainer === ctx.container && slot.valueCascade === cascade) {
    return cached;
  }

  const value: NativeStyleContextValue = { container: ctx.container, cascade };
  slot.value = value;
  slot.valueCascade = cascade;
  slot.valueContainer = ctx.container;
  return value;
}

/** The value a `Pressable`'s descendants read at `state`: what `here` carries, with the font size, line height and direction `stateStyle` sets at that state. */
function stateValue(
  holder: CascadeHolder,
  here: NativeStyleContextValue,
  stateStyle: StateStyle | null,
  state: InteractionState
): NativeStyleContextValue {
  if (stateStyle === null) return here;
  return contextValueFor(holder, here, publishCascade(holder, here.cascade, stateStyle(state)));
}

/** A `Pressable`'s function `style`. */
export type StateStyle = (state: InteractionState) => unknown;

/**
 * Put a `NativeStyleContext` provider between a `Pressable` and its children, so
 * the descendants read what its `style` function publishes at the current press
 * state. `stateStyle` is that function, or null when the style cannot change with
 * state. `owner` holds the wrap's own cascade holder (allocated on first use), so
 * the values it builds at rest and pressed never replace the body's cached ones.
 *
 * The children become a function only when React Native already tracks presses
 * (the style or the children are one already), so a style that cannot change
 * with state costs no press tracking. Either way the slot holds the same element
 * type, so a caller's style flipping between an object and a function keeps
 * every descendant mounted. The provider builds on the value above it, so a
 * container or grid entry published there survives. With no children there is
 * nothing to keep mounted, so `props` return unchanged.
 */
export function withStateCascade(
  props: Dict<unknown>,
  owner: { stateHolder: CascadeHolder | null },
  stateStyle: StateStyle | null
): Dict<unknown> {
  const original = props.children;
  if (original == null) return props;

  const renderOriginal = isStateFunction<ReactNode>(original) ? original : null;

  if (renderOriginal === null && stateStyle === null) {
    return {
      ...props,
      children: createElement(NativeStyleContext.Consumer, {
        children: here =>
          createElement(NativeStyleContext.Provider, {
            children: original as ReactNode,
            value: here,
          }),
      }),
    };
  }

  const holder = owner.stateHolder ?? (owner.stateHolder = { cascadeSlot: null });
  const children = (state: InteractionState) =>
    createElement(NativeStyleContext.Consumer, {
      children: here =>
        createElement(NativeStyleContext.Provider, {
          children: renderOriginal === null ? (original as ReactNode) : renderOriginal(state),
          value: stateValue(holder, here, stateStyle, state),
        }),
    });
  return { ...props, children };
}
