import { compileWebFilled } from '../parser/compile';
import { compileWebString } from '../parser/web-compile';
import type { Compiler } from '../types';
import { rewriteBridgeValue, rewriteDisabledTokens, wrapComponentNots } from './bridgeRewrites';
import { EMPTY_ARRAY, EMPTY_OBJECT } from './empties';
import throwStyledError from './error';
import { SEED, phash } from './hash';
import { createNamespaceTransform, namespaceForm } from './namespace';
import { warnOnce } from './warnOnce';

export { normalize } from '../parser/scan';

/** One rewritten declaration pair. */
export type DeclResult = { prop: string; value: string };

/**
 * Declaration transform: return `{prop, value}` to override, an array to
 * expand one authored declaration into several, or undefined to pass.
 * Keep monomorphic on the pass-through path (return undefined, never allocate).
 */
export type DeclTransform = (
  prop: string,
  value: string
) => DeclResult | DeclResult[] | undefined | void;

/** Selector rewrite: a string replaces the selector; an array emits one rule per entry. */
export type SelectorTransform = (selector: string) => string | string[];

/**
 * Plugin shape: opt-in markers with optional `rw` (selector rewrite,
 * post namespace + `&` resolution) and `decl` (declaration rewrite) hooks.
 * Shipping transforms inside the plugin object lets bundlers tree-shake
 * implementations out of builds that don't import them.
 */
export interface SCPlugin {
  /** Contributes to the compiler hash so plugin sets get distinct caches. Throws #15 if missing. */
  name: string;
  rw?: SelectorTransform | undefined;
  decl?: DeclTransform | undefined;
}

export type ICreateCompiler = {
  options?: { namespace?: string | undefined } | undefined;
  plugins?: ReadonlyArray<SCPlugin> | undefined;
};

function composeDecl(prev: DeclTransform, next: DeclTransform): DeclTransform {
  return (p, v) => {
    const first = prev(p, v);
    if (!first) return next(p, v);
    if (!Array.isArray(first)) return next(first.prop, first.value) || first;
    const out = first.flatMap(d => next(d.prop, d.value) || d);
    return out.length === 1 ? out[0] : out;
  };
}

/**
 * Plugins already seen in this process, keyed by name plus namespace.
 * Allocated on first use inside the dev branch so a production bundle does
 * not build it.
 */
let seenPluginsByName: Map<string, SCPlugin> | undefined;

/**
 * Class names hash a plugin's `name` and nothing else about it, and the
 * server and the client both have to reproduce that hash. Two different
 * plugins with one name therefore share a class, and whichever subtree
 * renders first supplies the CSS for every subtree using the name. Object
 * identity is the right check for a warning and the wrong input for the
 * hash: a plugin object on the server is never the one on the client, and
 * function source is not stable across the two builds. The namespace also
 * feeds the hash, so the same name under two namespaces is no collision.
 */
function notePluginName(plugin: SCPlugin, namespace: string | undefined): void {
  if (__DEV__) {
    const name = plugin.name;
    /** NUL cannot appear in a CSS selector, so no name/namespace pair aliases another. */
    const key = namespace ? name + '\0' + namespace : name;
    let seen = seenPluginsByName;
    if (seen === undefined) {
      seen = new Map();
      seenPluginsByName = seen;
    }
    const prior = seen.get(key);
    if (prior === undefined) {
      seen.set(key, plugin);
    } else if (prior !== plugin) {
      warnOnce(
        'plugin-name-collision',
        `plugin name "${name}" is used by two different plugins. Every subtree using that name gets the same class, and the first one to render supplies the CSS for all of them. Give each plugin a distinct name.`,
        key
      );
    }
  }
}

/** Test-only. Clears the dev registry of plugins seen by name. */
export function resetSeenPlugins(): void {
  seenPluginsByName = undefined;
}

function composeRw(prev: SelectorTransform, next: SelectorTransform): SelectorTransform {
  return s => {
    const first = prev(s);
    if (!Array.isArray(first)) return next(first);
    const out = first.flatMap(x => next(x));
    return out.length === 1 ? out[0] : out;
  };
}

function compileCss(
  css: string,
  selector: string,
  prefix: string,
  componentId: string,
  rw?: SelectorTransform,
  decl?: DeclTransform
): string[] {
  return compileWebString(css, prefix && selector ? prefix + ' ' + selector : prefix || selector, {
    componentId,
    decl,
    rw,
    selfRefSelector: selector,
  });
}

function bridgeHeadRw(base: SelectorTransform, head: string): SelectorTransform {
  if (!head) return base;
  return selector => {
    const first = base(selector);
    if (typeof first === 'string') return wrapComponentNots(first, head);
    const out = first.map(s => wrapComponentNots(s, head));
    return out.length === 1 ? out[0] : out;
  };
}

/**
 * The compiler with no namespace and no plugins. It is a plain object defined apart from
 * `createCompiler`, so a bundle that never builds a configured compiler drops `createCompiler`
 * and the namespace code. `__NATIVE_WEB__` is read on every call, since a test flips it after
 * this module loads.
 */
export const mainCompiler: Compiler = {
  hash: '',
  compile: (css, selector = '', prefix = '', componentId = '&') =>
    compileCss(
      css,
      selector,
      prefix,
      componentId,
      __NATIVE_WEB__ ? rewriteDisabledTokens : undefined,
      __NATIVE_WEB__ ? rewriteBridgeValue : undefined
    ),
  emit: (source, filled, parentSelector, { componentId, fragments, ids }) =>
    compileWebFilled(
      source,
      filled,
      parentSelector,
      __NATIVE_WEB__
        ? {
            componentId,
            decl: rewriteBridgeValue,
            ids,
            rw: bridgeHeadRw(rewriteDisabledTokens, parentSelector),
            selfRefSelector: parentSelector,
          }
        : { componentId, ids, selfRefSelector: parentSelector },
      fragments
    ),
};

export default function createCompiler({
  options = EMPTY_OBJECT,
  plugins = EMPTY_ARRAY,
}: ICreateCompiler = EMPTY_OBJECT) {
  const namespace = options.namespace ? namespaceForm(options.namespace) : undefined;
  const namespaceKey = namespace ? options.namespace : undefined;
  let postProcessSelector: SelectorTransform | undefined = namespace
    ? createNamespaceTransform(namespace)
    : undefined;
  let postProcessDecl: DeclTransform | undefined;
  let h = SEED;
  for (const plugin of plugins) {
    const name = plugin?.name;
    if (!name) throw throwStyledError(15);
    if (__DEV__) notePluginName(plugin, namespaceKey);
    h = phash(h, name);
    if (plugin.rw) {
      postProcessSelector = postProcessSelector
        ? composeRw(postProcessSelector, plugin.rw)
        : plugin.rw;
    }
    if (plugin.decl) {
      postProcessDecl = postProcessDecl ? composeDecl(postProcessDecl, plugin.decl) : plugin.decl;
    }
  }

  let bridgeSelector: SelectorTransform | undefined;
  const bridgeRw = (head: string): SelectorTransform =>
    bridgeHeadRw(
      bridgeSelector ||
        (bridgeSelector = postProcessSelector
          ? composeRw(postProcessSelector, rewriteDisabledTokens)
          : rewriteDisabledTokens),
      head
    );

  let bridgeDeclTransform: DeclTransform | undefined;
  const bridgeDecl = (): DeclTransform =>
    bridgeDeclTransform ||
    (bridgeDeclTransform = postProcessDecl
      ? composeDecl(postProcessDecl, rewriteBridgeValue)
      : rewriteBridgeValue);

  const headPrefix = namespace ? namespace.prefix : '';
  if (namespaceKey) h = phash(h, namespaceKey);

  return {
    hash: h !== SEED ? h.toString() : '',
    compile: (css: string, selector = '', prefix = '', componentId = '&') =>
      compileCss(
        css,
        selector,
        prefix,
        componentId,
        __NATIVE_WEB__ ? bridgeRw('') : postProcessSelector,
        __NATIVE_WEB__ ? bridgeDecl() : postProcessDecl
      ),
    emit: (source, filled, parentSelector, { componentId, fragments, ids }) =>
      compileWebFilled(
        source,
        filled,
        parentSelector,
        {
          componentId,
          decl: __NATIVE_WEB__ ? bridgeDecl() : postProcessDecl,
          ids,
          rw: __NATIVE_WEB__
            ? bridgeRw(parentSelector ? headPrefix + parentSelector : '')
            : postProcessSelector,
          selfRefSelector: parentSelector,
        },
        fragments
      ),
  } as Compiler;
}
