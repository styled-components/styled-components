import React from 'react';
import type { AnyComponent } from '../types';

const REACT_FORWARD_REF_TYPE = Symbol.for('react.forward_ref');
const REACT_MEMO_TYPE = Symbol.for('react.memo');

const KNOWN_STATICS_RE =
  /^(\$\$(async|bound|id|typeof)|arguments|arity|calle[er]|length|name|prototype)$/;
const COMMON_STATICS_RE = /^(defaultProps|displayName|propTypes)$/;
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

function isComponentStatic(component: OmniComponent, key: string): boolean {
  if (!('$$typeof' in component)) return COMMON_STATICS_RE.test(key) || REACT_STATICS_RE.test(key);
  const type = component.$$typeof;
  return type === REACT_FORWARD_REF_TYPE
    ? COMMON_STATICS_RE.test(key) || key === 'render'
    : type === REACT_MEMO_TYPE &&
        (COMMON_STATICS_RE.test(key) || key === 'compare' || key === 'type');
}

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
    const inheritedComponent = Object.getPrototypeOf(sourceComponent);
    if (
      inheritedComponent &&
      inheritedComponent !== Object.prototype &&
      inheritedComponent !== Function.prototype
    ) {
      hoistNonReactStatics(targetComponent, inheritedComponent, excludelist);
    }

    const keys = Reflect.ownKeys(sourceComponent);

    for (let i = 0; i < keys.length; ++i) {
      const key = keys[i];
      if (
        typeof key === 'string' &&
        (excludelist?.[key] ||
          key in Object.prototype ||
          KNOWN_STATICS_RE.test(key) ||
          isComponentStatic(sourceComponent, key) ||
          isComponentStatic(targetComponent, key))
      ) {
        continue;
      }

      const descriptor = Object.getOwnPropertyDescriptor(sourceComponent, key);

      if (descriptor !== undefined) {
        try {
          Object.defineProperty(targetComponent, key, descriptor);
        } catch {
          /* ignore */
        }
      }
    }
  }

  return targetComponent as T & NonReactStatics<S, C>;
}
