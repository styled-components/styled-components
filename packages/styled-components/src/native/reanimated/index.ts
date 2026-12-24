/**
 * Opt-in reanimated adapter for styled-components on React Native.
 *
 * Activation is a side-effect import: pulling this module in once at
 * the consumer's app entry replaces the default `Animated`-based adapter
 * with one that targets reanimated 4's CSS animations + transitions
 * layer. Transitions map directly from descriptors. `animationName` is
 * built as Reanimated keyframe objects from `compiled.keyframes` (plain
 * string names never pass Reanimated's CSS animation prop filter).
 *
 * `@starting-style` with `transition` uses a two-phase paint: one frame
 * merges the starting snapshot onto the resolved base, then the next frame
 * drops the overlay so Reanimated's transition manager sees a value change.
 *
 * ```ts
 * // Anywhere in your app entry, ONCE:
 * import 'styled-components/native/reanimated';
 * ```
 *
 * Floor: reanimated 4 + RN New Architecture (Fabric). Reanimated 4 is
 * Fabric-only. Reanimated 3 is not supported here; use the default
 * Animated adapter or migrate.
 *
 * Peer dependency: `react-native-reanimated@^4` is a peer that the
 * consumer must install themselves. The require below throws a clear
 * error at module load if the package can't be resolved.
 */
import * as React from 'react';
import type { NativeTarget } from '../../types';
import { registerAnimationShorthands } from '../animation/parse-shorthand';
import {
  AnimatedStyleInput,
  AnimatedStyleOutput,
  AnimationAdapter,
  passthroughOutput,
  setAnimationAdapter,
} from '../animation/types';
import { mapDescriptorsToCSSLayer, type ReanimatedCSSLayerHost } from './mapDescriptorsToCSSLayer';
import { mergeReanimatedResolvedStyle } from './mergeReanimatedResolvedStyle';

/** The slice of `react-native-reanimated` this adapter reads. */
type Reanimated = ReanimatedCSSLayerHost & {
  default: { createAnimatedComponent: (component: NativeTarget) => NativeTarget };
};

let reanimated: Reanimated;
try {
  reanimated = require('react-native-reanimated');
} catch (e) {
  throw new Error(
    '`styled-components/native/reanimated` requires `react-native-reanimated@^4` ' +
      'as a peer dependency. Install it with `npm install react-native-reanimated` ' +
      "or remove the `import 'styled-components/native/reanimated'` line."
  );
}

const animatedComponentCache = new WeakMap<object, NativeTarget>();

function wrapTarget(target: NativeTarget): NativeTarget {
  if (typeof target === 'string') return target;
  const cached = animatedComponentCache.get(target);
  if (cached) return cached;
  // reanimated 4 exposes `Animated.createAnimatedComponent` like core
  // RN, so the wrapping API matches.
  try {
    const wrapped = reanimated.default.createAnimatedComponent(target);
    animatedComponentCache.set(target, wrapped);
    return wrapped;
  } catch {
    return target;
  }
}

const reanimatedAdapter: AnimationAdapter = {
  id: 'reanimated',
  useAnimatedStyle(input: AnimatedStyleInput): AnimatedStyleOutput {
    const { compiled, resolved, target, env } = input;

    const hasStartingTransition =
      compiled.startingStyle !== undefined && compiled.transitions !== undefined;

    const [startingPass, setStartingPass] = React.useState(0);

    // biome-ignore lint/plugin/no-effects: carve-out. Drives the @starting-style two-pass flip, so scheduling a state update one frame later is the entire point, which rules out useInsertionEffect. A ref callback may set state, but an adapter returns a style object rather than props, so there is no element to attach one to, and hanging the flip on a composed target's ref would freeze an element that drops the ref on its starting overlay for good. Retire this only if the flip stops needing a frame boundary.
    React.useLayoutEffect(() => {
      if (!hasStartingTransition) {
        setStartingPass(prev => (prev === 0 ? prev : 0));
        return;
      }
      setStartingPass(0);
      const id = requestAnimationFrame(() => {
        setStartingPass(1);
      });
      return () => cancelAnimationFrame(id);
    }, [hasStartingTransition]);

    const hasMotion = compiled.transitions !== undefined || compiled.animations !== undefined;
    const mergeStartingOverlay = hasStartingTransition && startingPass === 0;
    const resolvedIsFn = typeof resolved === 'function';

    const flatResolved = React.useMemo(
      () =>
        !hasMotion || resolvedIsFn
          ? null
          : mergeReanimatedResolvedStyle(resolved, compiled, env, mergeStartingOverlay),
      [hasMotion, resolvedIsFn, resolved, compiled, env, mergeStartingOverlay]
    );

    const cssLayerProps = React.useMemo(
      () =>
        hasMotion
          ? mapDescriptorsToCSSLayer(reanimated, compiled.animations, compiled.transitions, {
              keyframes: compiled.keyframes,
              env,
              reduceMotion: env.media.reduceMotion,
            })
          : null,
      [hasMotion, compiled.animations, compiled.transitions, compiled.keyframes, env]
    );

    const merged = React.useMemo(() => {
      if (!hasMotion || cssLayerProps === null) return null;
      if (resolvedIsFn) {
        const resolvedFn = resolved as (state: unknown) => unknown;
        return (state: unknown) => ({
          ...mergeReanimatedResolvedStyle(resolvedFn(state), compiled, env, mergeStartingOverlay),
          ...cssLayerProps,
        });
      }
      return { ...flatResolved, ...cssLayerProps };
    }, [
      hasMotion,
      resolvedIsFn,
      resolved,
      compiled,
      env,
      mergeStartingOverlay,
      flatResolved,
      cssLayerProps,
    ]);

    if (!hasMotion) {
      return passthroughOutput(input);
    }

    return {
      style: merged,
      elementType: wrapTarget(target),
    };
  },
};

registerAnimationShorthands();
setAnimationAdapter(reanimatedAdapter);

export {};
