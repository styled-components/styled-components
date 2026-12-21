import { SC_VERSION } from '../constants';
import {
  buildHashCSS,
  buildInterpKey,
  evaluateForFastPath,
  FastPathFragment,
  hasAnyFragment,
} from '../parser/compile';
import { Source, synthesizeSourceForRuleSet } from '../parser/source';
import StyleSheet from '../sheet';
import { Compiler, ExecutionContext, RuleSet } from '../types';
import { LIMIT as TOO_MANY_CLASSES_LIMIT } from '../utils/createWarnTooManyClasses';
import { EMPTY_ARRAY } from '../utils/empties';
import { fifoSet } from '../utils/fifoMap';
import generateName from '../utils/generateAlphabeticName';
import { hash, phash } from '../utils/hash';
import { IS_RSC } from '../utils/isRsc';
import { joinStrings } from '../utils/joinStrings';
import { getRscRequestState } from '../utils/rscCache';
import { warnOnce } from '../utils/warnOnce';
import { type CompiledKeyframes, flushKeyframes } from './Keyframes';

const SEED = hash(SC_VERSION);
const EMPTY_LIST: never[] = [];

/**
 * Per-cache upper bound. Free-form string interpolations would otherwise
 * leak for the component's lifetime. Shared with the
 * warn-too-many-classes threshold so the dev warning fires before
 * eviction starts.
 */
const MAX_DYNAMIC_NAME_CACHE = TOO_MANY_CLASSES_LIMIT;

type TupleCacheEntry = {
  /** Cached single-level `GeneratedStyle` when `!baseStyle && keyframes.length === 0`, avoiding per-render allocations on cache hits. */
  cachedResult?: GeneratedStyle | undefined;
  name: string;
  /** Compiled rules, or `null` when a post-eviction hit skipped compilation on a sheet that already held `name`. */
  rules: string[] | null;
};

/** Per-level output of `generate()`; one entry per link in the inheritance chain. */
export type GeneratedLevel = {
  componentId: string;
  /**
   * Deferred RSC emitter for a dynamic cache miss once `tupleCache` is at
   * capacity and the request element map is populated; `rscStyleElement` hits
   * skip invoking it, while misses compile from the evaluated values and
   * backfill `tupleCache`.
   * @internal
   */
  emit?: (() => string[]) | undefined;
  name: string;
  rules: string[];
};

export type GeneratedStyle = {
  /** Space-joined class name chain (base first, `this` last). */
  className: string;
  /**
   * Compiled keyframes referenced via `${kf}` interpolation, including those
   * collected by base styles. Order is base-first -> this-last so injection
   * preserves the v6 sheet-ordering invariant. Empty when no `${kf}` refs.
   */
  keyframes: CompiledKeyframes[];
  /**
   * Inheritance chain output, base first, `this` last.
   * @internal
   */
  levels: GeneratedLevel[];
};

/** CSS-side state for one styled component (parallel to the React-side `StyledComponent`). */
export default class WebStyle {
  /** @internal */
  baseHash: number;
  /** @internal */
  baseStyle: WebStyle | null | undefined;
  componentId: string;
  /**
   * Reused scratch buffers `[filled, fragments, keyframes]` allocated lazily on the first dynamic
   * render so warm renders avoid fresh array allocations.
   * @internal
   */
  private filledBuffer: [string[], (FastPathFragment | null)[], CompiledKeyframes[]] | undefined;
  /**
   * Space-joined ids of the chain, base first and `componentId` last.
   * @internal
   */
  ids: string;
  /**
   * Lazy `getSource(rules)` cache; once read, future renders skip the symbol slot lookup.
   * @internal
   */
  private resolvedSource: Source | null | undefined;
  // biome-ignore lint/suspicious/noExplicitAny: public through `IStyledStatics.webStyle`; each component stores rules of its own props shape, and `RuleSet<never>` changes the emitted .d.ts of the exposed property
  rules: RuleSet<any>;
  /** @internal */
  private staticCompiler: Compiler | undefined;
  /** @internal */
  staticResult: GeneratedStyle | undefined;
  /**
   * Unified interp-tuple -> `{ name, rules }` cache (FIFO-bounded). Serves warm
   * client re-renders, same-pass concurrent siblings, multi-request SSR, and RSC
   * without cross-request 32-bit hash collision poisoning.
   * @internal
   */
  tupleCache: Map<string, TupleCacheEntry> | undefined;

  // biome-ignore lint/suspicious/noExplicitAny: same public class as `rules` above; changing the parameter changes the emitted .d.ts
  constructor(rules: RuleSet<any>, componentId: string, baseStyle?: WebStyle | undefined) {
    this.rules = rules;
    this.componentId = componentId;
    this.ids = baseStyle ? baseStyle.ids + ' ' + componentId : componentId;
    this.baseHash = phash(SEED, componentId);
    this.baseStyle = baseStyle;
    StyleSheet.registerId(componentId, baseStyle?.componentId);
  }

  /**
   * Produce per-level compiled CSS without writing any rules to the tag.
   * Reuses `{ name, rules }` via `tupleCache` across client re-renders,
   * concurrent siblings, SSR sheets, and RSC requests; the CSSOM write happens
   * in {@link inject}.
   */
  generate(
    executionContext: ExecutionContext,
    styleSheet: StyleSheet,
    compiler: Compiler
  ): GeneratedStyle {
    if (this.staticResult !== undefined && this.staticCompiler === compiler) {
      return this.staticResult;
    }

    const { baseStyle, componentId } = this;
    const baseGenerated = baseStyle
      ? baseStyle.generate(executionContext, styleSheet, compiler)
      : null;

    const source =
      this.resolvedSource !== undefined
        ? this.resolvedSource
        : (this.resolvedSource = synthesizeSourceForRuleSet(this.rules));
    const noInterps = !!source && !source.interpolations.length;
    const isStatic = noInterps && (!baseStyle || baseStyle.staticResult !== undefined);
    let fastFilled: ReadonlyArray<string> | null = null;
    let fastFragments: (FastPathFragment | null)[] | null = null;
    let interpKey = compiler.hash;
    let localKf: ReadonlyArray<CompiledKeyframes> = EMPTY_LIST;

    if (noInterps) {
      fastFilled = EMPTY_ARRAY;
    } else if (source) {
      const bufs = this.filledBuffer || (this.filledBuffer = [[], [], []]);
      bufs[2].length = 0;
      const filled = evaluateForFastPath(
        source,
        executionContext,
        bufs[0],
        compiler,
        bufs[1],
        bufs[2]
      );
      if (filled) {
        fastFilled = filled;
        fastFragments = hasAnyFragment(bufs[1]) ? bufs[1] : null;
        interpKey = buildInterpKey(filled, fastFragments, compiler.hash);
      }
      if (bufs[2].length) localKf = bufs[2];
    }

    if (!fastFilled && __DEV__) {
      warnOnce(
        'no-styles',
        'this component has no usable styles. Define styles with the css helper or a tagged template (e.g. styled.div`...`).',
        componentId
      );
    }

    const baseKf = baseGenerated?.keyframes ?? EMPTY_LIST;
    const keyframes = baseKf.length || localKf.length ? baseKf.concat(localKf) : EMPTY_LIST;

    const cached = source && fastFilled ? this.tupleCache?.get(interpKey) : undefined;
    if (cached?.cachedResult && !baseStyle && !keyframes.length) return cached.cachedResult;

    const levels = baseGenerated ? baseGenerated.levels.slice() : [];
    let className = baseGenerated ? baseGenerated.className : '';

    if (!source || !fastFilled) {
      return { className, keyframes, levels };
    }

    let name: string | undefined;
    let rules: string[] = EMPTY_LIST;
    let emit: (() => string[]) | undefined;
    let entry = cached;

    if (cached !== undefined) {
      name = cached.name;
      rules =
        cached.rules ??
        (styleSheet.hasNameForId(componentId, name)
          ? EMPTY_LIST
          : (cached.rules = this.emitCss(source, fastFilled, fastFragments, name, compiler)));
    } else {
      const css = buildHashCSS(source.strings, fastFilled, fastFragments);
      if (css) {
        name = generateName(phash(phash(this.baseHash, compiler.hash), css) >>> 0);
        if (
          IS_RSC &&
          source.interpolations.length > 0 &&
          this.tupleCache !== undefined &&
          this.tupleCache.size >= MAX_DYNAMIC_NAME_CACHE &&
          getRscRequestState !== null &&
          getRscRequestState().styleElements.size > 0
        ) {
          const capturedFilled = fastFilled.slice();
          const capturedFragments = fastFragments ? fastFragments.slice() : null;
          const capturedKey = interpKey;
          const classNameForEmit = name;
          emit = () => {
            const emitted = this.emitCss(
              source,
              capturedFilled,
              capturedFragments,
              classNameForEmit,
              compiler
            );
            fifoSet(
              this.tupleCache || (this.tupleCache = new Map()),
              capturedKey,
              { name: classNameForEmit, rules: emitted },
              MAX_DYNAMIC_NAME_CACHE
            );
            level.rules = emitted;
            level.emit = undefined;
            return emitted;
          };
        } else {
          const needsRules = IS_RSC || isStatic || !styleSheet.hasNameForId(componentId, name);
          if (needsRules) rules = this.emitCss(source, fastFilled, fastFragments, name, compiler);
          if (!isStatic || this.staticCompiler !== undefined) {
            entry = { name, rules: needsRules ? rules : null };
            fifoSet(
              this.tupleCache || (this.tupleCache = new Map()),
              interpKey,
              entry,
              MAX_DYNAMIC_NAME_CACHE
            );
          }
        }
      }
    }

    let level: GeneratedLevel;
    if (name !== undefined) {
      level = { componentId, name, rules };
      if (emit !== undefined) level.emit = emit;
      levels.push(level);
      className = joinStrings(className, name);
    }

    const result: GeneratedStyle = { className, keyframes, levels };
    if (entry?.rules && !baseStyle && !keyframes.length) entry.cachedResult = result;
    return isStatic ? ((this.staticCompiler = compiler), (this.staticResult = result)) : result;
  }

  /** @internal */
  private emitCss(
    source: Source,
    filled: ReadonlyArray<string>,
    fragments: (FastPathFragment | null)[] | null,
    name: string,
    compiler: Compiler
  ): string[] {
    return compiler.emit(source, filled, '.' + name, {
      componentId: this.componentId,
      fragments,
      ids: this.ids,
    });
  }

  inject(styleSheet: StyleSheet, generated: GeneratedStyle): string {
    if (generated.keyframes.length > 0) flushKeyframes(styleSheet, generated.keyframes);
    const levels = generated.levels;
    for (let i = 0; i < levels.length; i++) {
      const level = levels[i];
      if (level.rules.length > 0 && !styleSheet.hasNameForId(level.componentId, level.name)) {
        styleSheet.insertRules(level.componentId, level.name, level.rules);
      }
    }
    return generated.className;
  }

  /** Compute the inheritance plan and write any new rules to the sheet in one call. */
  flush(executionContext: ExecutionContext, styleSheet: StyleSheet, compiler: Compiler): string {
    return this.inject(styleSheet, this.generate(executionContext, styleSheet, compiler));
  }
}
