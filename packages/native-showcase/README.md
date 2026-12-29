# native-showcase

Cross-platform fidget catalog for styled-components v7. Same source runs on iOS, Android, macOS, Windows, Linux (via `packages/native-showcase-linux`), and in the browser via react-native-web.

## Run

```sh
pnpm install
pnpm --filter native-showcase web       # browser at localhost:8081
pnpm --filter native-showcase ios       # iOS simulator (via local dev client)
pnpm --filter native-showcase android   # Android emulator/device (via local dev client)
pnpm --filter native-showcase macos     # macOS desktop app (run `pod install` in macos/ first)
pnpm --filter native-showcase windows   # Windows desktop app (react-native-windows)
```

### Deep-linking to a widget by slug

With the showcase running, jump directly to any widget slug from `src/widgets/registry.ts`:

```sh
# macOS desktop app
open "native-showcase:///?focus=<slug>"

# iOS simulator
xcrun simctl openurl booted "native-showcase:///?focus=<slug>"

# Android emulator
adb shell am start -W -a android.intent.action.VIEW -d "native-showcase:///?focus=<slug>"
```

The `ios` and `android` scripts wrap `expo run:<platform>`, which generates a local native project and builds a local dev client (`expo start --dev-client`, not Expo Go). The `macos` script builds and opens the Xcode workspace with `xcodebuild` and `open`, and the `windows` script runs `react-native run-windows`. First run is slow (prebuild + dep install + native build); subsequent runs are incremental.

Requirements for iOS:

- macOS with Xcode 16+ and iOS 18+ simulator runtime
- Ruby + Bundler (`brew install rbenv && rbenv install 3.3.5`) for CocoaPods

Requirements for Android:

- Android Studio, whose bundled JDK is at `/Applications/Android Studio.app/Contents/jbr/Contents/Home` on macOS (set as `JAVA_HOME` for the build session). Gradle does not download a JDK (`org.gradle.java.installations.auto-download=false`), so a local JDK is required.
- The Android SDK platform, build-tools, NDK, and CMake versions that the installed React Native and Expo versions ask for (Gradle installs missing ones on first build)
- An emulator or attached device. Create a Pixel-class AVD via Android Studio and boot it before running.
- The Gradle wrapper is pinned to 9.3.1 in `android/gradle/wrapper/gradle-wrapper.properties`.

If `ios/` or `android/` doesn't exist yet, run `pnpm --filter native-showcase prebuild` once to generate them.

The showcase loads styled-components straight from the library source, so no library build is needed and edits to the library reload through Metro.

### Android dev-client connection

`expo run:android` boots Metro on `0.0.0.0:8081`; the dev client inside the emulator reaches it via `10.0.2.2:8081` (the emulator's NAT alias for the host loopback). If you see "Couldn't connect to ws://10.0.2.2:8081", make sure Metro is not bound only to localhost (don't pass `--localhost`).

## Adding a fidget

1. Create a new file in `src/widgets/` exporting a default React component.
2. Append an entry to `src/widgets/registry.ts` with a `category` from the `FidgetCategory` union. The catalog page groups by category automatically.

Each widget should focus on one engine feature and stay under ~120 lines.

- **Omniplatform JSX only**: no `Platform.OS`, `Platform.select`, or `__NATIVE_WEB__` in showcase app code; platform fixes belong in `packages/styled-components`.
- **No raw DOM tags**: never use `<select>`, `<a>`, `<input>`, or similar DOM elements; compose from React Native primitives or cross-platform libraries.
- **Visual obviousness and color schemes**: maximize macro layout, color, or glyph differences so results are glanceable at arm's length, and support both light and dark modes (default to `light-dark()`).
- **Zero fake demos**: exercise the real library path, let unsupported platforms fail loudly rather than mocking spec output, and never hardcode `t.colors.pass` or `t.colors.fail` as a stand-in for a polyfill firing.

## Categories

Each entry sits in one broad CSS category. Add new categories to `FidgetCategory` and `CATEGORY_ORDER` in `src/widgets/registry.ts`.

- Color: oklch / lab / color-mix / light-dark
- Visual effects: filter / box-shadow / gradient / transform / mix-blend-mode
- Animation: transition / @keyframes / animation-timeline
- Layout: grid / aspect-ratio / @container / logical spacing
- Math & units: vw / cqw / calc / min / max / clamp
- Typography: font-variant / line-clamp / text-decoration
- Responsive environment: env() / @media / prefers-\*
- Selectors & state: &:hover / &[attr] / @media + :state
- Theming: createTheme + ThemeProvider

## Harness notes

- **Deep-link re-triggering**: A link to the running app jumps only when its slug differs from the current `focus` param; send a different slug in between to return to one.
- **Nested scrollers on Android**: Styled scrollers default `nestedScrollEnabled: true` (user props win); check that an inner widget has not overridden it to `false` if gestures fail.
- **Source consumption**: Metro resolves `styled-components` and `styled-components/native` directly to library TypeScript source via `metro.config.js`, and `babel.config.js` substitutes `__SERVER__`, `__NATIVE__`, `__NATIVE_WEB__`, `__DEV__`, and `__VERSION__`. No `pnpm build` step is needed between library edits and Metro reloads.
- **Theme tokens**: `t.space.*` / `t.fontSize.*` from `@/theme/tokens` are `createTheme` sentinels (CSS calc strings) that string-coerce silently in JS arithmetic. For raw RN style objects (`contentContainerStyle`, `StyleSheet.create`, third-party renderer styles), import `lightTheme` / `darkTheme` directly and pick via `useColorScheme()`.
- **Markdown captions**: `src/components/Markdown.tsx` wraps `markdown-to-jsx/native`. Use `<InlineMarkdown variant="brief">` for one-line summaries and `<Markdown variant="hint">` for caption blocks. Style inline `code` / `strong` / `b` / `em` / `i` via `variantStyles()` (the native renderer dispatches them through `h(Text, { style })`, bypassing the overrides map).
- **iOS Fast Refresh + forced view materialization**: Do not put `collapsable={false}` on ancestors of per-frame-transformed scenes (e.g. `PlatonicLogo`'s `SceneOrigin`); on iOS Fabric, Fast Refresh remounts land on recycled host views whose transform state is not reliably reset. Use `isolation: isolate` for blend-group scoping.
