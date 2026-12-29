# Rendering Flow

Update this diagram as the library is edited.

```mermaid
sequenceDiagram
    participant User
    participant styled
    participant createStyledComponent
    participant WebStyle
    participant React
    participant RenderInner
    participant StyleSheetManager
    participant StyleSheet
    participant GroupedTag
    participant DOM

    Note over User,styled: 1. COMPONENT CREATION
    User->>styled: styled.div with CSS rules
    styled->>createStyledComponent: createStyledComponent(target, options, rules)
    createStyledComponent->>WebStyle: new WebStyle(rules, componentId)
    WebStyle->>StyleSheet: StyleSheet.registerId(componentId)
    StyleSheet-->>WebStyle: group allocated
    createStyledComponent-->>User: StyledComponent (wraps RenderInner directly)

    Note over User,React: 2. COMPONENT RENDER
    User->>React: render StyledComponent
    React->>RenderInner: RenderInner(props)
    RenderInner->>StyleSheetManager: useStyleSheetContext()
    StyleSheetManager-->>RenderInner: styleSheet, compiler (shared via compilerFor), shouldForwardProp

    Note over RenderInner,WebStyle: 3. STYLE PROCESSING (render)
    Note over RenderInner: interpolations + attrs run every render (React.memo bails equal-props re-renders)
    alt componentAttrs non-empty
        RenderInner->>RenderInner: resolveContext(attrs, props, theme)
    else componentAttrs empty
        Note over RenderInner: skip resolveContext; buildPropsForElement gets props;<br/>executionContext clones { ...props, className: incomingClassName, theme }<br/>when staticResult is undefined and (props.theme !== theme or rawClassName !== incomingClassName)
    end
    RenderInner->>WebStyle: generate(context, styleSheet, compiler)

    alt warm 0-slot static chain hit
        Note over WebStyle: return cached staticResult with zero allocations<br/>in browser, SSR, and RSC when staticCompiler === compiler
    else cache lookup / compile
        WebStyle->>WebStyle: getSource (parseSource: classify slots, store _css, mark Standalone via readBlock; no AST)
        WebStyle->>WebStyle: evaluateForFastPath (reuses filledBuffer; Keyframes.compile memoized per Compiler)
        WebStyle->>WebStyle: buildInterpKey -> tupleCache lookup

        alt tupleCache miss
            WebStyle->>WebStyle: generateName(phash(phash(baseHash, compiler.hash), buildHashCSS(strings, filled, fragments)) >>> 0)
            Note over WebStyle: compiler.emit -> compileWebSource (zero-AST push-grammar pass);<br/>under IS_RSC with dynamic slots, full tupleCache, and populated styleElements map, defer via level.emit
            WebStyle->>WebStyle: fifoSet tupleCache { name, rules }
        end
    end

    WebStyle-->>RenderInner: GeneratedStyle (className + levels + keyframes)

    Note over RenderInner,DOM: 4. STYLE INJECTION
    alt Browser client (buffered)
        Note over RenderInner,React: commit: direct React.useInsertionEffect in RenderInner (no extra child fiber)
        RenderInner->>WebStyle: inject(styleSheet, generated) + learnOuters
        WebStyle->>StyleSheet: insertRules (hasNameForId dedupes; Order plain object + module functions with EdgeBit graph)
        StyleSheet->>GroupedTag: makeBrowserGroupedTag().insertRules(groupId, rules)
        GroupedTag->>DOM: CSSStyleSheet.insertRule(rule, index)
    else ServerStyleSheet / sync server path
        RenderInner->>WebStyle: flush (generate + inject in one call) + learnOuters
        WebStyle->>StyleSheet: insertRules
        StyleSheet->>GroupedTag: makeServerGroupedTag appends to per-group (string[] | undefined)[] bucket
    else RSC Mode
        RenderInner->>WebStyle: rscFlush (delegates to webStyle.generate; does not mutate mainSheet.names)
        RenderInner->>RenderInner: render Fragment(ScStyle, element)
        Note over RenderInner: ScStyle is a client reference: SSR inserts its rules<br/>into the registry sheet, which flushes them in order
    end

    Note over RenderInner,DOM: 5. ELEMENT CREATION
    RenderInner->>RenderInner: buildPropsForElement + classString (foldedIds + styledId + generated + props className)
    RenderInner->>RenderInner: createElement(type, props)
    React-->>User: DOM element with injected styles
```

## Hot-path notes

- **Source parsing and web emission (`src/parser/source.ts`, `src/parser/scan.ts`, `src/parser/web-compile.ts`)**: `parseSource` classifies each slot in `kinds`, pre-stringifies static primitives, empty values, opaque server references, and styled-component selector refs into `staticValues`, stores normalized `_css` (with `\0<n>\0` sentinels), and marks block-position slots (`InterpolationKind.Standalone`) via `readBlock` without building an AST. Web emission (`compiler.emit` -> `compileWebSource`) walks `_css` in one zero-AST push-grammar pass (`readBlock`, static `webVisitor`, and `EmitFrame`), relying on native `&` inside `@scope` and preserving authored comma and combinator whitespace. `parser.ts` (`ensureAst`) and `fillAst` (`src/parser/compile.ts`) serve React Native only and tree-shake out of web bundles.
- **Hashing and caching (`src/models/WebStyle.ts`, `src/parser/compile.ts`, `src/utils/hash.ts`)**: `WebStyle` reuses one lazily allocated `[filled, fragments, keyframes]` tuple buffer (`filledBuffer`), hashes `buildHashCSS(source.strings, fastFilled, fastFragments)` with `phash`, and emits rules through `compiler.emit`. Each `WebStyle` caches `{ name, rules }` in a single FIFO-bounded `tupleCache` keyed by `buildInterpKey`. The top-level 1-slot fast path returns `filled[0]` directly when there is no prefix, fragment, or embedded NUL; every other top-level key starts with `\0` followed by the escaped prefix and uses NUL-tagged delimiters (`\0{` fragment open, `\0;` fragment string, `\0:` slot value, `\0}` fragment close) with doubled embedded NULs for injectivity (recursive fragment calls pass `prefix = null` to omit the leading `\0` and prefix). Under `IS_RSC`, a dynamic `tupleCache` miss once `tupleCache` reaches capacity and the request's `styleElements` map is non-empty carries a deferred `level.emit` closure that compiles and backfills `tupleCache` only on an `rscStyleElement` cache miss. Warm 0-slot static chains short-circuit `generate()` with zero allocations in browser, SSR, and RSC when `staticCompiler === compiler`; when a static component renders under another compiler (`staticCompiler !== undefined`), `tupleCache` caches the entry so repeated renders across compilers reuse it.
- **Keyframes memoization (`src/models/Keyframes.ts`)**: `Keyframes.compile` memoizes compiled keyframes per `Compiler` in a `WeakMap`.
- **Direct insertion effect, attrs fast path, and shared compiler (`src/models/StyledComponent.ts`, `src/models/StyleSheetManager.tsx`)**: `RenderInner` is created directly inside `createStyledComponent`. Browser CSSOM writes and outer-edge learning run in a direct `React.useInsertionEffect` inside `RenderInner`, returning the target element directly with no wrapper `React.Fragment` or extra child fiber. When `componentAttrs` is empty, `RenderInner` skips `resolveContext` and passes `props` to `buildPropsForElement`; `executionContext` still clones `{ ...props, className: incomingClassName, theme }` when `webStyle.staticResult === undefined && (props.theme !== theme || rawClassName !== incomingClassName)`. Both RSC and client/SSR paths in `StyleSheetManager` share `compilerFor(namespace, plugins)`, and `rscFlush` delegates directly to `webStyle.generate` without mutating `mainSheet.names`.
- **Sheet order, browser tag, and SSR buckets (`src/sheet/Order.ts`, `src/sheet/GroupedTag.ts`, `src/sheet/Sheet.ts`, `src/sheet/serverOrder.ts`, `src/sheet/GroupIDAllocator.ts`)**: `Order` is a plain object (`createOrder`) operated on by module functions, storing 1-based group positions (`posOf`, `undefined` or `0` = unpositioned) in a dense `number[]` array, sort keys (`keyOfArr`) in a dense `number[]` array, and learned, pinned, and refused edges in one `EdgeBit` bitmask adjacency graph (`Order.edges`) with cycle refusal. `insertByKey(order, group, minAt, forceFloor)` scans `posList` backward from the end to place `group` after the last group whose key is not larger (unless `forceFloor` skips the key scan), floors the target by `minAt` and any flushed server-sheet floor, and reindexes `posOf`. For an unpositioned outer, `learnEdge` calls `insertByKey(order, outer, innerPos + 1, pinned)` so a pinned extension lands at the floor while a learned outer places by key at or past `innerPos + 1`. Browser sheets use `makeBrowserGroupedTag` backed directly by `CSSStyleSheet`; SSR sheets use `makeServerGroupedTag` with per-group `(string[] | undefined)[]` buckets and a `{ length: 0 }` tag (see [bundling.md](bundling.md) "Bundle size and property mangling" for browser-build DCE gating). `adoptGroupForId` caps direct marker group adoption to `1..65535`.
