import { KEYFRAMES_ID_PREFIX } from '../constants';
import StyleSheet from '../sheet';
import { groupForId } from '../sheet/GroupIDAllocator';
import type { Placement } from '../sheet/Order';
import { Compiler, Keyframes as KeyframesType } from '../types';
import styledError from '../utils/error';
import generateAlphabeticName from '../utils/generateAlphabeticName';
import { KEYFRAMES_SYMBOL } from '../utils/isKeyframes';
import { mainCompiler } from './StyleSheetManager';

/**
 * Pure compile output for a keyframes interpolation. `id` is the
 * KEYFRAMES_ID_PREFIX-prefixed sheet group ID; `name` is the compiler-resolved
 * keyframes name (used as both the @keyframes identifier and the dedup key);
 * `rules` is the compiled CSS ready for `StyleSheet.insertRules`.
 */
export interface CompiledKeyframes {
  id: string;
  name: string;
  rules: string[];
}

export default class Keyframes implements KeyframesType {
  readonly [KEYFRAMES_SYMBOL]: true;

  /** @internal */
  private compiledCache: WeakMap<Compiler, CompiledKeyframes> | undefined;
  id: string;
  name: string;
  rules: string;

  constructor(name: string, rules: string) {
    this[KEYFRAMES_SYMBOL] = true;
    this.name = name;
    this.id = KEYFRAMES_ID_PREFIX + name;
    this.rules = rules;

    // Registered at definition, so keyframes follow definition order among the global tier,
    // which sorts before every component. Uses groupForId directly (not StyleSheet.registerId)
    // because GroupIDAllocator is pure JS; safe for native builds.
    groupForId(this.id);
  }

  /**
   * Refuses string interpolation. A prototype method rather than an own
   * property: assigning an own `toString` throws when the built-ins are frozen.
   */
  toString(): string {
    throw styledError(12, String(this.name));
  }

  /**
   * Pure: produce the compiled CSS without touching any sheet. Callers carry
   * the result through their own generate→inject pipeline so the parser stays
   * side-effect-free. Memoized per compiler so repeated SSR requests and dynamic
   * renders reuse the compiled rules.
   */
  compile(compiler: Compiler = mainCompiler): CompiledKeyframes {
    const cache = this.compiledCache || (this.compiledCache = new WeakMap());
    let compiled = cache.get(compiler);
    if (!compiled) {
      const name = this.getName(compiler);
      cache.set(
        compiler,
        (compiled = { id: this.id, name, rules: compiler.compile(this.rules, name, '@keyframes') })
      );
    }
    return compiled;
  }

  getName(compiler: Compiler = mainCompiler): string {
    return compiler.hash ? this.name + generateAlphabeticName(+compiler.hash >>> 0) : this.name;
  }
}

/**
 * Write a batch of compiled keyframes to the sheet. Idempotent via
 * `hasNameForId`. Shared by `WebStyle.inject` and `WebGlobalStyle.renderStyles`
 * so both callers route through one bytecode path.
 */
export function flushKeyframes(
  styleSheet: StyleSheet,
  compiled: ReadonlyArray<CompiledKeyframes>,
  placement?: Placement
): void {
  for (let i = 0; i < compiled.length; i++) {
    const kf = compiled[i];
    if (!styleSheet.hasNameForId(kf.id, kf.name)) {
      styleSheet.insertRules(kf.id, kf.name, kf.rules, placement);
    }
  }
}
