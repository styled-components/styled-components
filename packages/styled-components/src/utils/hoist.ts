import React from 'react';
import type { AnyComponent } from '../types';

const REACT_FORWARD_REF_TYPE = Symbol.for('react.forward_ref');
export const REACT_MEMO_TYPE = Symbol.for('react.memo');

const KNOWN_STATICS_RE =
  /^(\$\$(async|bound|id|typeof)|arguments|arity|calle[er]|defaultProps|displayName|length|name|propTypes|prototype)$/;
const REACT_STATICS_RE = /^(contextType|getDerivedStateFrom(Error|Props)|type)$/;

type CommonStatics = 'defaultProps' | 'displayName' | 'propTypes';
type ReactStatics =
  | CommonStatics
  | 'contextType'
  | 'getDerivedStateFromError'
  | 'getDerivedStateFromProps'
  | 'type';
type KnownStatics =
  | '$$async'
  | '$$bound'
  | '$$id'
  | '$$typeof'
  | 'arguments'
  | 'arity'
  | 'callee'
  | 'caller'
  | 'length'
  | 'name'
  | 'prototype';
type ForwardRefStatics = CommonStatics | 'render';
type MemoStatics = CommonStatics | 'compare' | 'type';

type OmniComponent = AnyComponent;

type ExcludeList = {
  [key: string]: true;
};

export type NonReactStatics<S extends OmniComponent, C extends ExcludeList = {}> = {
  [key in Exclude<
    keyof S,
    // biome-ignore lint/suspicious/noExplicitAny: public through `withTheme`'s return type; `MemoExoticComponent<ComponentType<never>>` fails with "Type 'ComponentType<never>' does not satisfy the constraint 'ComponentType<any>'"
    S extends React.MemoExoticComponent<any>
      ? MemoStatics | '$$typeof' | keyof C
      : // biome-ignore lint/suspicious/noExplicitAny: same probe as above for forwardRef components; `never` compiles but changes the emitted .d.ts of the public `NonReactStatics`
        S extends React.ForwardRefExoticComponent<any>
        ? ForwardRefStatics | '$$typeof' | keyof C
        : ReactStatics | KnownStatics | keyof C
  >]: S[key];
};

export default function hoistNonReactStatics<
  T extends OmniComponent,
  S extends OmniComponent,
  C extends ExcludeList = {},
>(targetComponent: T, sourceComponent: S, excludelist?: C | undefined) {
  if (typeof sourceComponent !== 'string') {
    const type = (sourceComponent as { $$typeof?: symbol }).$$typeof;
    const targetType = (targetComponent as { $$typeof?: symbol }).$$typeof;
    for (
      let cur: object | null = sourceComponent;
      cur && cur !== Object.prototype && cur !== Function.prototype;
      cur = Object.getPrototypeOf(cur)
    ) {
      for (const key of Reflect.ownKeys(cur)) {
        if (
          key in targetComponent ||
          (typeof key === 'string' &&
            (excludelist?.[key] ||
              KNOWN_STATICS_RE.test(key) ||
              (!targetType && REACT_STATICS_RE.test(key)) ||
              (type === REACT_FORWARD_REF_TYPE
                ? key === 'render'
                : type === REACT_MEMO_TYPE
                  ? key === 'compare' || key === 'type'
                  : !type && REACT_STATICS_RE.test(key))))
        ) {
          continue;
        }

        const descriptor = Object.getOwnPropertyDescriptor(cur, key);

        if (descriptor) {
          try {
            Object.defineProperty(targetComponent, key, descriptor);
          } catch {}
        }
      }
    }
  }

  return targetComponent as T & NonReactStatics<S, C>;
}
