import { isCustomProperty } from '../parser/parser';

/** Convert a kebab-case CSS prop to its camelCase form (no allocation when already camel); a custom property (`--x`) stays verbatim. */
export function camelizeProp(prop: string): string {
  if (isCustomProperty(prop)) return prop;
  if (prop.indexOf('-') === -1) return prop;
  let out = '';
  let toUpper = false;
  for (let i = 0; i < prop.length; i++) {
    const c = prop[i];
    if (c === '-') {
      toUpper = true;
      continue;
    }
    out += toUpper ? c.toUpperCase() : c;
    toUpper = false;
  }
  return out;
}
