import type { Dict } from '../../../types';
import { warnOnce } from '../dev';

/** Sentinel prefix emitted for inherited CSS-wide keyword resolution via `NativeStyleContext`. */
export const INHERIT_SENTINEL_PREFIX = '\0inh:';

/** Inherited properties carried by `NativeCascadeValues` and `ResolveEnv`. */
export const INHERITED_CASCADE_KEYS: ReadonlySet<string> = new Set([
  'color',
  'colorScheme',
  'direction',
  'fontFamily',
  'fontSize',
  'fontStyle',
  'fontWeight',
  'letterSpacing',
  'lineHeight',
  'textAlign',
  'textTransform',
]);

/**
 * Spec-backed initial values for RN-expressible properties. Keys whose initial
 * behavior is omission (such as `zIndex: auto`) map to `undefined`.
 */
export const INITIAL_VALUES: Readonly<Record<string, unknown>> = {
  alignContent: 'stretch',
  alignItems: 'stretch',
  alignSelf: 'auto',
  backgroundColor: 'transparent',
  borderBottomColor: 'currentColor',
  borderBottomLeftRadius: 0,
  borderBottomRightRadius: 0,
  borderBottomWidth: 0,
  borderColor: 'currentColor',
  borderEndWidth: 0,
  borderLeftColor: 'currentColor',
  borderLeftWidth: 0,
  borderRadius: 0,
  borderRightColor: 'currentColor',
  borderRightWidth: 0,
  borderStartWidth: 0,
  borderStyle: 'solid',
  borderTopColor: 'currentColor',
  borderTopLeftRadius: 0,
  borderTopRightRadius: 0,
  borderTopWidth: 0,
  borderWidth: 0,
  bottom: 'auto',
  boxShadow: 'none',
  color: '#000000',
  display: 'flex',
  filter: 'none',
  flexBasis: 'auto',
  flexDirection: 'row',
  flexGrow: 0,
  flexShrink: 1,
  flexWrap: 'nowrap',
  fontSize: 16,
  fontStyle: 'normal',
  fontWeight: 'normal',
  gap: 0,
  height: 'auto',
  isolation: 'auto',
  justifyContent: 'flex-start',
  left: 'auto',
  letterSpacing: 0,
  margin: 0,
  marginBottom: 0,
  marginHorizontal: 0,
  marginLeft: 0,
  marginRight: 0,
  marginTop: 0,
  marginVertical: 0,
  maxHeight: 'none',
  maxWidth: 'none',
  minHeight: 0,
  minWidth: 0,
  mixBlendMode: 'normal',
  opacity: 1,
  overflow: 'visible',
  padding: 0,
  paddingBottom: 0,
  paddingHorizontal: 0,
  paddingLeft: 0,
  paddingRight: 0,
  paddingTop: 0,
  paddingVertical: 0,
  pointerEvents: 'auto',
  position: 'static',
  right: 'auto',
  textAlign: 'auto',
  textTransform: 'none',
  top: 'auto',
  transform: 'none',
  width: 'auto',
  zIndex: undefined,
};

const ALL_EXCLUDED_KEYS: ReadonlySet<string> = new Set(['direction', 'unicodeBidi']);

/** Keys expanded by `all: initial | unset | inherit`. */
const ALL_SHORTHAND_KEYS: ReadonlyArray<string> = [
  'alignContent',
  'alignItems',
  'alignSelf',
  'backgroundColor',
  'borderBottomLeftRadius',
  'borderBottomRightRadius',
  'borderBottomWidth',
  'borderColor',
  'borderLeftWidth',
  'borderRadius',
  'borderRightWidth',
  'borderStyle',
  'borderTopLeftRadius',
  'borderTopRightRadius',
  'borderTopWidth',
  'borderWidth',
  'boxShadow',
  'color',
  'display',
  'filter',
  'flexBasis',
  'flexDirection',
  'flexGrow',
  'flexShrink',
  'flexWrap',
  'fontFamily',
  'fontSize',
  'fontStyle',
  'fontWeight',
  'gap',
  'isolation',
  'justifyContent',
  'letterSpacing',
  'lineHeight',
  'marginBottom',
  'marginLeft',
  'marginRight',
  'marginTop',
  'mixBlendMode',
  'opacity',
  'overflow',
  'paddingBottom',
  'paddingLeft',
  'paddingRight',
  'paddingTop',
  'pointerEvents',
  'position',
  'textAlign',
  'textTransform',
  'transform',
];

const hasOwn = Object.prototype.hasOwnProperty;

/**
 * Resolve a CSS-wide keyword (`initial`, `inherit`, `unset`, `revert`,
 * `revert-layer`) for `camel` (or `all`). Returns a style partial dict, or
 * `{}` after emitting `native-css-wide-keyword` when unsupported.
 */
export function resolveCssWideKeyword(prop: string, camel: string, keyword: string): Dict<unknown> {
  if (camel === 'all') {
    if (keyword === 'revert' || keyword === 'revert-layer') {
      warnUnsupportedWide(prop, camel, keyword);
      return {};
    }
    const out: Dict<unknown> = {};
    for (let i = 0; i < ALL_SHORTHAND_KEYS.length; i++) {
      const k = ALL_SHORTHAND_KEYS[i];
      if (ALL_EXCLUDED_KEYS.has(k)) continue;
      if (keyword === 'initial') {
        const init = INITIAL_VALUES[k];
        if (init !== undefined) out[k] = init;
      } else if (keyword === 'inherit') {
        if (INHERITED_CASCADE_KEYS.has(k)) {
          out[k] = INHERIT_SENTINEL_PREFIX + k;
        }
      } else if (keyword === 'unset') {
        if (INHERITED_CASCADE_KEYS.has(k)) {
          out[k] = INHERIT_SENTINEL_PREFIX + k;
        } else {
          const init = INITIAL_VALUES[k];
          if (init !== undefined) out[k] = init;
        }
      }
    }
    return out;
  }

  if (keyword === 'revert' || keyword === 'revert-layer') {
    warnUnsupportedWide(prop, camel, keyword);
    return {};
  }

  if (keyword === 'inherit') {
    if (camel === 'direction') return { direction: 'inherit', writingDirection: 'inherit' };
    if (INHERITED_CASCADE_KEYS.has(camel)) {
      return { [camel]: INHERIT_SENTINEL_PREFIX + camel };
    }
    warnUnsupportedWide(prop, camel, keyword);
    return {};
  }

  if (keyword === 'unset') {
    if (INHERITED_CASCADE_KEYS.has(camel)) {
      if (camel === 'direction') return { direction: 'inherit', writingDirection: 'inherit' };
      return { [camel]: INHERIT_SENTINEL_PREFIX + camel };
    }
    return resolveInitial(prop, camel);
  }

  return resolveInitial(prop, camel);
}

function resolveInitial(prop: string, camel: string): Dict<unknown> {
  if (camel === 'flex') {
    return { flexBasis: 'auto', flexGrow: 0, flexShrink: 1 };
  }
  if (camel === 'margin') {
    return { marginBottom: 0, marginLeft: 0, marginRight: 0, marginTop: 0 };
  }
  if (camel === 'padding') {
    return { paddingBottom: 0, paddingLeft: 0, paddingRight: 0, paddingTop: 0 };
  }
  if (camel === 'colorScheme') {
    return { colorScheme: null };
  }
  if (hasOwn.call(INITIAL_VALUES, camel)) {
    const val = INITIAL_VALUES[camel];
    return val === undefined ? {} : { [camel]: val };
  }
  warnUnsupportedWide(prop, camel, 'initial');
  return {};
}

function warnUnsupportedWide(prop: string, camel: string, keyword: string): void {
  if (__DEV__) {
    warnOnce(
      'native-css-wide-keyword',
      '`' +
        prop +
        ': ' +
        keyword +
        '` is a CSS-wide keyword; React Native has no cascade to resolve it against, and its style defaults can differ from the CSS initial values, so the declaration was ignored. Set an explicit value instead.',
      camel + ':' + keyword
    );
  }
}
