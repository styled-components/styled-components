/**
 * App-global registry of custom property registrations from @property
 * rules (CSS Properties and Values API). Registration happens at style
 * compile time; var() resolution consults it for typed initial values
 * and the inherits flag. The rule's document-global scope maps to a
 * module-level map on RN (there is no per-document scoping).
 */

export interface CssPropertyRegistration {
  /** Normalized syntax string, quotes stripped (e.g. `<length>`, `*`). */
  syntax: string;
  inherits: boolean;
  /** `null` = the guaranteed-invalid value (universal syntax only). */
  initialValue: string | null;
}

const PROPERTY_REGISTRY_KEY = Symbol.for('styled-components.native.propertyRegistry');
type PropertyRegistryHost = { [PROPERTY_REGISTRY_KEY]?: Map<string, CssPropertyRegistration> };

function getPropertyRegistry(): Map<string, CssPropertyRegistration> {
  const g = globalThis as PropertyRegistryHost;
  let map = g[PROPERTY_REGISTRY_KEY];
  if (map === undefined) {
    map = new Map<string, CssPropertyRegistration>();
    g[PROPERTY_REGISTRY_KEY] = map;
  }
  return map;
}

const registry = getPropertyRegistry();

export function registerCssProperty(name: string, reg: CssPropertyRegistration): void {
  registry.set(name, reg);
}

export function getCssPropertyRegistration(name: string): CssPropertyRegistration | undefined {
  return registry.get(name);
}

/** Test-only: clear all registrations. */
export function resetCssPropertiesForTest(): void {
  registry.clear();
}
