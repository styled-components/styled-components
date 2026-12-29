/**
 * Property names a minifier never renames on its own. Every name here is
 * internal to one bundle (an AST field, a Source slot, a per-component cache,
 * a sheet bookkeeping member) and no public type, option, prop, or React
 * field shares the spelling. Names that double as public API (`componentId`,
 * `name`, `prop`, `value`, `children`, `options`, `sheet`, `rules`) or as a
 * builtin (`index`, `length`, `insertRule`) must never appear here. A listed
 * member of a class or type a public type reaches carries `@internal`, which
 * `stripInternal` removes from the emitted declarations. A field that crosses
 * a bundle boundary stays out: `kind`, `stops` and `frames` ride on the
 * keyframes, easing and timeline descriptors the native bundle hands the
 * reanimated adapter bundle, and jest-styled-components resets
 * `mainSheet.names` and calls `.clearTag()` and `.toString()` (the
 * ecosystem-contract tests in `src/test/dist-behavior.test.js` replay it).
 * The server component props `chain`, `id`, `keyframes`, `outers`, `rules` and `seq` cross
 * Flight from the server bundle to the browser bundle, which minify separately, so none is ever
 * listed. The shim (`styled-components/server-styles`) reads `ScStyle` and `ScGlobalStyle` from the
 * main entry by their export names, so those names stay out as well.
 *
 * `rollup.config.mjs` builds the mangle regex from this list;
 * `src/test/dist-behavior.test.js` checks the published declarations and the
 * reanimated sources against it.
 */
const INTERNAL_PROPERTY_NAMES = [
  // parser AST + Source + native plan
  '_css',
  '_src',
  'ancestorId',
  'ast',
  'chunks',
  'dyn',
  'filled',
  'fragments',
  'interpolations',
  'kinds',
  'members',
  'prelude',
  'pseudos',
  'selectors',
  'slots',
  'spec',
  'staticValues',
  'strings',
  // parse context + emit options
  'depth',
  'dyns',
  'emBody',
  'emDropBodiless',
  'emMode',
  'emOther',
  'emPending',
  'emSelector',
  'emWalk',
  'isSourceRoot',
  'len',
  'onAtRule',
  'onDecl',
  'onRule',
  'onSlot',
  'selfRefSelector',
  'slotCount',
  // WebStyle / generated style / Keyframes
  'baseHash',
  'baseStyle',
  'cachedResult',
  'compiledCache',
  'emitCss',
  'filledBuffer',
  'flush',
  'fragmentsBuffer',
  'generate',
  'generated',
  'ids',
  'inject',
  'levels',
  'resolvedSource',
  'staticCompiler',
  'staticResult',
  'tupleCache',
  // sheet, order, and streaming flush internals
  '_cGroup',
  '_cIndex',
  '_grouped',
  '_groups',
  '_order',
  '_vg',
  'adoptedThisTurn',
  'afterMove',
  'attachGroups',
  'beforeMove',
  'clearGroup',
  'clearNames',
  'clearRules',
  'detachGroups',
  'detachedRules',
  'edgeSeeds',
  'edges',
  'floorAfter',
  'flushed',
  'getGroup',
  'getTag',
  'globals',
  'groupSizes',
  'hits',
  'indexOfGroup',
  'isSettled',
  'keyOfArr',
  'layerGroups',
  'learn',
  'moveListener',
  'onEdge',
  'posList',
  'posOf',
  'recordFlush',
  'recordKind',
  'reemitFor',
  'registerId',
  'registerName',
  'rehydrate',
  'rehydrated',
  'streamFlush',
  // global style
  'computeRules',
  'isStatic',
  'placement',
  'removeStyles',
  'renderStyles',
  // NativeStyle caches + native condition matching
  '__ofCache',
  'compileMissed',
  'compileSlots',
  'compileThemed',
  'holdsThemeText',
  'interpKeyCache',
  'lastStyles',
  'prevStyles',
  'prevTheme',
  'recordInterpKey',
  'staticCSS',
  'themedKeyCache',
  'themedStyles',
];

module.exports = { INTERNAL_PROPERTY_NAMES };
