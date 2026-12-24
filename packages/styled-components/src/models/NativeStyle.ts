import { InterpolationKind } from '../parser/ast';
import {
  buildInterpKey,
  evaluateForFastPath,
  FastPathFragment,
  fillAst,
  hasAnyFragment,
} from '../parser/compile';
import { ensureAst } from '../parser/parser';
import type { Source } from '../parser/source';
import { getSource, synthesizeSourceForRuleSet } from '../parser/source';
import {
  ExecutionContext,
  INativeStyle,
  INativeStyleConstructor,
  RuleSet,
  StyleSheet,
} from '../types';
import { LIMIT as TOO_MANY_CLASSES_LIMIT } from '../utils/createWarnTooManyClasses';
import { fifoSet } from '../utils/fifoMap';
import isStyledComponent from '../utils/isStyledComponent';
import { substituteThemeText } from '../native/transform/polyfills/resolvers';
import {
  toNativeStyles,
  astToNativeStyles,
  hasResponsiveOutput,
  NativeStyles,
  resetNativeStyleCache,
  RN_UNSUPPORTED_VALUES,
} from './compileNative';

export { RN_UNSUPPORTED_VALUES };
export type { NativeStyles };

/** Clear the cached CSS-to-style-object mappings. Useful in tests or long-running RN apps with highly dynamic styles. */
export const resetStyleCache = resetNativeStyleCache;

export default function makeNativeStyleClass<Props extends object>(styleSheet: StyleSheet) {
  const NativeStyle: INativeStyleConstructor<Props> = class NativeStyle
    implements INativeStyle<Props>
  {
    rules: RuleSet<Props>;
    private staticCSS: string | null;
    private interpKeyCache: Map<string, NativeStyles> | undefined;
    private resolvedSource: Source | null | undefined = undefined;
    private filledBuffer: string[] | undefined;
    private fragmentsBuffer: (FastPathFragment | null)[] | undefined;
    private holdsThemeText = false;
    private themedKeyCache: Map<string, ThemedStyles> | undefined;
    private themedStyles: ThemedStyles | undefined;
    staticEligible = false;
    staticCompiled: NativeStyles | null = null;
    usesAnchorFunctions = false;
    usesAnimations = false;
    usesFixedPosition = false;
    usesFocusWithin = false;
    usesKeyboardInsets = false;
    usesSafeAreaInsets = false;
    usesSafeAreaInsetsStatically = false;
    usesSnapped = false;

    constructor(rules: RuleSet<Props>) {
      this.rules = rules;
      synthesizeSourceForRuleSet(rules);
      const scan: RuleScan = {
        allStatic: true,
        anchor: false,
        animations: false,
        fixed: false,
        fn: false,
        focusWithin: false,
        keyboardInsets: false,
        pendingEnvOpen: false,
        plain: '',
        safeArea: false,
        snapped: false,
      };
      scanRules(rules, scan);
      this.staticCSS = scan.allStatic ? scan.plain : null;
      const hasFn = scan.fn;
      if (scan.anchor || hasFn) {
        this.usesAnchorFunctions = true;
      }
      this.usesAnimations = scan.animations;
      // Gates the SafeAreaProvider subscription for env(safe-area-inset-*).
      // Same lifetime-constant rule as usesAnchorFunctions: opaque function
      // interpolations may emit env(), so they opt in conservatively.
      this.usesSafeAreaInsets = scan.safeArea || hasFn;
      // Certain usage: a static env(safe-area-inset-*) literal. Gates the dev
      // "no inset source" warning so a function interpolation that never emits
      // env() does not trigger a false "install the peer" nudge.
      this.usesSafeAreaInsetsStatically = scan.safeArea;
      // useFixedPortalHost() only reads a React context (no store subscription),
      // so dynamic interpolations can safely opt in without re-render cost.
      this.usesFixedPosition = scan.fixed || hasFn;
      // Lifetime-constant gates that intentionally do NOT opt in on opaque
      // function interpolations, so ordinary dynamic components do not
      // subscribe to Keyboard, focus-within, or snap stores.
      this.usesFocusWithin = scan.focusWithin;
      this.usesKeyboardInsets = scan.keyboardInsets;
      this.usesSnapped = scan.snapped;
      // A template of only text and createTheme values: no user code runs, so the theme object alone decides the output.
      this.holdsThemeText =
        this.staticCSS !== null &&
        this.staticCSS.indexOf('\0') !== -1 &&
        substituteThemeText(this.staticCSS, undefined, false) !== this.staticCSS;
      if (this.staticCSS !== null && !this.holdsThemeText) {
        // A string value is still a value: joined text would read it as authored CSS.
        const compiled = getSource(rules)?.interpolations.length
          ? this.compile({} as ExecutionContext & Props)
          : toNativeStyles(this.staticCSS, styleSheet);
        this.staticCompiled = compiled;
        // Static rendering is hookless, so live outputs must stay on the dynamic
        // path. Custom property declarations and var() references publish /
        // consume cascade values, so they also disqualify a component from the
        // hookless static fast path. A font-size, line-height or direction
        // declaration does not: the static path publishes its own.
        this.staticEligible =
          !hasResponsiveOutput(compiled) &&
          compiled.startingStyle === undefined &&
          compiled.animations === undefined &&
          compiled.transitions === undefined &&
          compiled.customProperties === undefined &&
          compiled.varDeferred === undefined &&
          compiled.important === undefined &&
          compiled.importantResolvers === undefined &&
          // The anchor rect publisher needs the dynamic path's hooks.
          compiled.anchorName === undefined &&
          // View timeline registration uses a layout/ref hook and context.
          compiled.viewTimeline === undefined &&
          // Sticky elements translate via a hook-built Animated node.
          compiled.sticky === undefined &&
          // Grid containers publish a measured cascade entry and grid
          // items read it; both require the dynamic path's hooks.
          compiled.gridInfo === undefined &&
          compiled.gridSpan === undefined &&
          compiled.gridColumnStart === undefined &&
          compiled.gridColumnEnd === undefined;
      }
    }

    compile(executionContext: ExecutionContext & Props): NativeStyles {
      if (this.staticCompiled !== null) {
        return this.staticCompiled;
      }
      if (this.holdsThemeText) return this.compileThemed(executionContext);

      return this.compileSlots(executionContext);
    }

    private compileThemed(executionContext: ExecutionContext & Props): NativeStyles {
      const theme = executionContext.theme;
      const slots = this.themedStyles ?? (this.themedStyles = new ThemedStyles());
      const hit = slots.read(theme);
      if (hit !== null) return hit;

      const compiled = this.compileSlots(executionContext);
      slots.write(theme, compiled);
      return compiled;
    }

    private compileSlots(executionContext: ExecutionContext & Props): NativeStyles {
      if (this.resolvedSource === undefined) {
        this.resolvedSource = getSource(this.rules) ?? null;
      }
      const source = this.resolvedSource;
      if (source === null) return toNativeStyles('', styleSheet);

      // `evaluateForFastPath` writes slots 0..n-1 sequentially, keeping these PACKED_ELEMENTS.
      const filledBuffer = this.filledBuffer ?? (this.filledBuffer = []);
      const fragmentsBuffer = this.fragmentsBuffer ?? (this.fragmentsBuffer = []);
      const filled = evaluateForFastPath(
        source,
        executionContext,
        filledBuffer,
        undefined,
        fragmentsBuffer
      );
      if (filled === null) return toNativeStyles('', styleSheet);

      const fragments = hasAnyFragment(fragmentsBuffer) ? fragmentsBuffer : null;
      const interpKey = buildInterpKey(filled, fragments);
      const cached = this.interpKeyCache && this.interpKeyCache.get(interpKey);
      if (cached !== undefined) return cached;

      return this.compileMissed(source, filled, fragments, interpKey, executionContext.theme);
    }

    /**
     * Only a render that missed `interpKeyCache` scans for theme placeholders, so a
     * template without them pays nothing per render. A text holding one is never
     * stored in `interpKeyCache` under its own key, since the theme changes what
     * it reads as; `themedKeyCache` holds it per theme object instead.
     */
    private compileMissed(
      source: Source,
      filled: string[],
      fragments: (FastPathFragment | null)[] | null,
      interpKey: string,
      theme: ExecutionContext['theme'] | undefined
    ): NativeStyles {
      const themed = this.themedKeyCache && this.themedKeyCache.get(interpKey);
      if (themed !== undefined) {
        const hit = themed.read(theme);
        if (hit !== null) return hit;
      } else if (!holdsPlaceholder(filled, fragments)) {
        const compiled = astToNativeStyles(
          fillAst(ensureAst(source), filled, fragments),
          styleSheet
        );
        this.recordInterpKey(interpKey, compiled);
        return compiled;
      }

      substituteThemeSlots(filled, source.kinds, fragments, theme);
      const readKey = buildInterpKey(filled, fragments);
      const known = this.interpKeyCache && this.interpKeyCache.get(readKey);
      const compiled =
        known !== undefined
          ? known
          : astToNativeStyles(fillAst(ensureAst(source), filled, fragments), styleSheet);
      // A placeholder left in place (an object value) reads differently under another theme.
      if (known === undefined && !holdsPlaceholder(filled, fragments)) {
        this.recordInterpKey(readKey, compiled);
      }

      const slots = themed ?? new ThemedStyles();
      slots.write(theme, compiled);
      if (themed === undefined) {
        if (!this.themedKeyCache) this.themedKeyCache = new Map();
        fifoSet(this.themedKeyCache, interpKey, slots, TOO_MANY_CLASSES_LIMIT);
      }
      return compiled;
    }

    private recordInterpKey(key: string, compiled: NativeStyles): void {
      if (!this.interpKeyCache) this.interpKeyCache = new Map();
      fifoSet(this.interpKeyCache, key, compiled, TOO_MANY_CLASSES_LIMIT);
    }
  };

  return NativeStyle;
}

/** The compiled styles of one template for the two theme objects it last read, so an app that switches between two themes (light and dark) keeps hitting. */
class ThemedStyles {
  private lastStyles: NativeStyles | null = null;
  private lastTheme: object | undefined = undefined;
  private prevStyles: NativeStyles | null = null;
  private prevTheme: object | undefined = undefined;

  read(theme: object | undefined): NativeStyles | null {
    if (this.lastStyles !== null && this.lastTheme === theme) return this.lastStyles;
    if (this.prevStyles === null || this.prevTheme !== theme) return null;

    const hit = this.prevStyles;
    this.write(theme, hit);
    return hit;
  }

  write(theme: object | undefined, styles: NativeStyles): void {
    this.prevStyles = this.lastStyles;
    this.prevTheme = this.lastTheme;
    this.lastStyles = styles;
    this.lastTheme = theme;
  }
}

/** True when any slot of a template, or of a fragment spliced into it, holds a NUL: the start of a createTheme placeholder. */
function holdsPlaceholder(
  filled: ReadonlyArray<string>,
  fragments: ReadonlyArray<FastPathFragment | null> | null
): boolean {
  for (let i = 0; i < filled.length; i++) {
    if (filled[i].indexOf('\0') !== -1) return true;
  }
  if (fragments === null) return false;

  for (let i = 0; i < fragments.length; i++) {
    const fragment = fragments[i];
    if (fragment && holdsPlaceholder(fragment.filled, fragment.fragments)) return true;
  }
  return false;
}

/**
 * {@link substituteThemeText} over every filled slot of a template and of the
 * fragments spliced into it, in place. A slot is the placeholder's whole
 * boundary only when its text is a static value; any other slot's text may
 * have been joined around it. Lives here, not beside the text helper, because
 * that file ships in the reanimated bundle, which cannot read these field names.
 */
export function substituteThemeSlots(
  filled: string[],
  kinds: ReadonlyArray<number>,
  fragments: ReadonlyArray<FastPathFragment | null> | null,
  theme: ExecutionContext['theme'] | undefined
): void {
  for (let i = 0; i < filled.length; i++) {
    const text = filled[i];
    if (text.indexOf('\0') !== -1) {
      filled[i] = substituteThemeText(
        text,
        theme,
        (kinds[i] & InterpolationKind.Mask) !== InterpolationKind.Static
      );
    }
  }
  if (fragments === null) return;

  // A spliced fragment's slot holds no text of its own in `filled`.
  for (let i = 0; i < fragments.length; i++) {
    const fragment = fragments[i];
    if (fragment) {
      substituteThemeSlots(fragment.filled, fragment.source.kinds, fragment.fragments, theme);
    }
  }
}

interface RuleScan {
  /** Whether every rule is a string or a nested array of them. */
  allStatic: boolean;
  /** Whether any string rule holds an `anchor()` or `anchor-size()` call. */
  anchor: boolean;
  /** Whether any rule declares CSS animations, transitions, `@keyframes`, or `@starting-style`. */
  animations: boolean;
  /** Whether any string or object rule declares `position: fixed`. */
  fixed: boolean;
  /** Whether any function interpolation is present. */
  fn: boolean;
  /** Whether any string or object rule references `:focus-within`. */
  focusWithin: boolean;
  /** Whether any string or object rule references `keyboard-inset-*`. */
  keyboardInsets: boolean;
  /** Whether the last non-whitespace string chunk ended with an open `env(` call. */
  pendingEnvOpen: boolean;
  /** String rules joined with no separator. */
  plain: string;
  /** Whether any string rule holds an `env(safe-area-inset-*)` call. */
  safeArea: boolean;
  /** Whether any string or object rule references `:snapped`, `:snapped-x`, or `:snapped-y`. */
  snapped: boolean;
}

function scanObjectRule(obj: Record<string, unknown>, out: RuleScan): void {
  for (const k in obj) {
    const v = obj[k];
    if (!out.anchor && k === 'positionArea') out.anchor = true;
    if (
      !out.animations &&
      (k.startsWith('animation') || k.startsWith('transition') || ANIMATION_PROP_RE.test(k))
    ) {
      out.animations = true;
    }
    if (!out.fixed && k === 'position' && v === 'fixed') out.fixed = true;
    if (!out.focusWithin && FOCUS_WITHIN_RE.test(k)) out.focusWithin = true;
    if (!out.snapped && SNAPPED_RE.test(k)) out.snapped = true;
    if (typeof v === 'string') {
      if (!out.anchor && ANCHOR_FN_RE.test(v)) out.anchor = true;
      if (!out.keyboardInsets && KEYBOARD_INSET_RE.test(v)) out.keyboardInsets = true;
      if (!out.fixed && FIXED_RE.test(v)) out.fixed = true;
      if (!out.focusWithin && FOCUS_WITHIN_RE.test(v)) out.focusWithin = true;
      if (!out.safeArea && SAFE_AREA_ENV_RE.test(v)) out.safeArea = true;
      if (!out.snapped && SNAPPED_RE.test(v)) out.snapped = true;
    } else if (v !== null && typeof v === 'object' && !Array.isArray(v)) {
      scanObjectRule(v as Record<string, unknown>, out);
    }
  }
}

function scanRules(rules: ReadonlyArray<unknown>, out: RuleScan): void {
  for (let i = 0; i < rules.length; i++) {
    const r = rules[i];
    if (typeof r === 'string') {
      if (out.allStatic) out.plain += r;
      if (!out.anchor && ANCHOR_FN_RE.test(r)) out.anchor = true;
      if (!out.animations && ANIMATION_PROP_RE.test(r)) out.animations = true;
      if (!out.fixed && FIXED_RE.test(r)) out.fixed = true;
      if (!out.focusWithin && FOCUS_WITHIN_RE.test(r)) out.focusWithin = true;
      if (!out.keyboardInsets && KEYBOARD_INSET_RE.test(r)) out.keyboardInsets = true;
      if (!out.snapped && SNAPPED_RE.test(r)) out.snapped = true;
      if (!out.safeArea) {
        if (SAFE_AREA_ENV_RE.test(r) || (out.pendingEnvOpen && SAFE_AREA_INSET_HEAD_RE.test(r))) {
          out.safeArea = true;
        } else if (r.trim().length > 0) {
          out.pendingEnvOpen = ENV_OPEN_TAIL_RE.test(r);
        }
      }
    } else if (Array.isArray(r)) {
      scanRules(r, out);
    } else if (r === null || r === undefined || typeof r === 'boolean' || typeof r === 'number') {
      if (out.allStatic && typeof r === 'number') out.plain += String(r);
      out.pendingEnvOpen = false;
    } else if (isStyledComponent(r)) {
      const id = (r as { styledComponentId?: string }).styledComponentId;
      if (out.allStatic && id !== undefined) out.plain += '.' + id;
      out.pendingEnvOpen = false;
    } else {
      out.allStatic = false;
      out.pendingEnvOpen = false;
      if (typeof r === 'function') {
        out.fn = true;
      } else if (typeof r === 'object') {
        scanObjectRule(r as Record<string, unknown>, out);
      }
    }
  }
}

const ANCHOR_FN_RE = /\b(?:anchor(?:-size)?\(|position-area\s*:)/i;
const ANIMATION_PROP_RE =
  /\b(?:animation|transition)(?:-[a-z]+)*\s*:|@keyframes\b|@starting-style\b/i;
const FIXED_RE = /position\s*:\s*fixed\b/i;
const FOCUS_WITHIN_RE = /:focus-within\b/i;
const KEYBOARD_INSET_RE = /keyboard-inset-/i;
const SNAPPED_RE = /:snapped(?:-x|-y)?\b/i;

const SAFE_AREA_ENV_RE = /\benv\(\s*safe-area-inset-(?:top|right|bottom|left)\b/i;
const ENV_OPEN_TAIL_RE = /\benv\(\s*$/i;
const SAFE_AREA_INSET_HEAD_RE = /^\s*safe-area-inset-(?:top|right|bottom|left)\b/i;
