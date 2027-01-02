import { phash } from './hash';

const UNITLESS_SEED = 2038;
const UNITLESS_DELTAS =
  "9x)Z.I N$:+1 .$b*'$@&];u2[&Z)' L J(V*{%n#P(=As=E$0#h-N { i$:,=&5,>#lDa&4$j7)*Q(.,XY9 q/a/: f,[/L!-!Y @wn n,z#$>x+G";
let unitlessSet: Set<number> | undefined;

function isUnitless(name: string): boolean {
  if (!unitlessSet) {
    unitlessSet = new Set();
    for (let acc = 0, i = 0; i < UNITLESS_DELTAS.length; ) {
      acc += 93 * (UNITLESS_DELTAS.charCodeAt(i++) - 32) + (UNITLESS_DELTAS.charCodeAt(i++) - 32);
      unitlessSet.add(acc);
    }
  }
  return unitlessSet.has(phash(UNITLESS_SEED, name.replace(/-/g, '').toLowerCase()) & 0xffff);
}

/** Append `px` to non-zero numeric values for CSS properties that take a length unit. */
export default function addUnitIfNeeded(name: string, value: unknown): string {
  if (
    value == null ||
    typeof value === 'boolean' ||
    value === '' ||
    (typeof value === 'number' && !Number.isFinite(value))
  )
    return '';
  if (typeof value === 'number' && value !== 0 && !name.startsWith('--') && !isUnitless(name)) {
    return value + 'px';
  }
  return String(value).trim();
}
