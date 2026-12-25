import { Dict } from '../../../types';
import { getReactNativePlatformOS, warnOnce } from '../dev';
import { CORNER_SQUARE_SENTINEL_KEY, register } from '../shorthands';
export { CORNER_SQUARE_SENTINEL_KEY };
import { tokenizeFunctionArgs } from '../tokenize';
import { Token, TokenKind } from '../tokens';
import { TokenStream } from '../tokenStream';

type Curve = 'circular' | 'continuous';
type Treatment = Curve | 'square';

const CIRCULAR_MIN = 0.75;
const CIRCULAR_MAX = 1.25;
const CONTINUOUS_MIN = 1.5;
const CONTINUOUS_MAX = 2.5;

const KEYWORD_TREATMENT: Record<string, Treatment> = Object.create(null);
KEYWORD_TREATMENT.round = 'circular';
KEYWORD_TREATMENT.squircle = 'continuous';
KEYWORD_TREATMENT.square = 'square';

const UNSUPPORTED_KEYWORDS = new Set(['scoop', 'bevel', 'notch']);

function warnUnsupported(raw: string): void {
  if (!__DEV__) return;
  warnOnce(
    'native-corner-shape-unsupported',
    '`corner-shape: ' +
      raw +
      '` has no React Native equivalent. Concave and beveled contours cannot be drawn; the reachable shapes are `round`, `squircle`, and `square`.',
    raw
  );
}

function warnUnsupportedContinuousCurve(): void {
  if (!__DEV__) return;
  const os = getReactNativePlatformOS();
  if (os !== 'android' && os !== 'windows' && os !== 'gtk' && os !== 'linux') return;
  const platform =
    os === 'windows'
      ? 'Windows'
      : os === 'gtk'
        ? 'Linux (GTK)'
        : os === 'linux'
          ? 'Linux'
          : 'Android';
  warnOnce(
    `native-corner-shape-${os}`,
    `The Apple-smooth corner curve (\`corner-shape: squircle\`, or a \`superellipse()\` value near 2) renders as an ordinary circular corner on ${platform}. Use \`corner-shape: square\` for a contour ${platform} draws, or accept the circular fallback.`
  );
}

function resolveValue(t: Token): Treatment | null {
  if (t.kind === TokenKind.Ident) {
    const treatment = KEYWORD_TREATMENT[t.name];
    if (treatment !== undefined) return treatment;
    return null;
  }
  if (t.kind === TokenKind.Function && t.name === 'superellipse') {
    const args = tokenizeFunctionArgs(t);
    if (args.length !== 1) return null;
    const arg = args[0];
    if (arg.kind === TokenKind.Ident && arg.name === 'infinity') return 'square';
    if (arg.kind !== TokenKind.Number) return null;
    const k = arg.value;
    if (k >= CONTINUOUS_MIN && k <= CONTINUOUS_MAX) return 'continuous';
    if (k >= CIRCULAR_MIN && k <= CIRCULAR_MAX) return 'circular';
    return null;
  }
  return null;
}

/** Expands `corner-shape` into `borderCurve` and a four-bit square-corner mask. */
export function cornerShapeShorthand(tokens: Token[]): Dict<unknown> | null {
  const stream = new TokenStream(tokens);
  const values: Token[] = [];
  while (!stream.eof()) {
    const t = stream.consume();
    if (!t) return null;
    const isValueToken =
      t.kind === TokenKind.Ident || (t.kind === TokenKind.Function && t.name === 'superellipse');
    if (!isValueToken) return null;
    values.push(t);
  }
  if (values.length === 0 || values.length > 4) return null;

  const raw = values.map(t => t.raw).join(' ');

  const resolved: Treatment[] = [];
  let hasUnsupportedCorner = false;
  for (let i = 0; i < values.length; i++) {
    const t = values[i];
    if (t.kind === TokenKind.Ident) {
      if (KEYWORD_TREATMENT[t.name] === undefined && !UNSUPPORTED_KEYWORDS.has(t.name)) return null;
    }
    const treatment = resolveValue(t);
    if (treatment === null) hasUnsupportedCorner = true;
    else resolved.push(treatment);
  }

  if (hasUnsupportedCorner) {
    warnUnsupported(raw);
    return {};
  }

  const a = resolved[0];
  const b = resolved.length >= 2 ? resolved[1] : a;
  const c = resolved.length >= 3 ? resolved[2] : a;
  const d = resolved.length === 4 ? resolved[3] : b;
  const corners: Treatment[] = [a, b, c, d];

  let squareMask = 0;
  let curve: Curve | null = null;
  for (let i = 0; i < 4; i++) {
    const t = corners[i];
    if (t === 'square') {
      squareMask |= 1 << i;
      continue;
    }
    if (curve === null) {
      curve = t;
      continue;
    }
    if (curve !== t) {
      if (__DEV__) {
        warnOnce(
          'native-corner-shape-mixed',
          '`corner-shape: ' +
            raw +
            '` gives two corners different curves, but React Native applies one curve to the whole view. Use one curve for every non-`square` corner, or split the corners onto separate wrapping Views.',
          raw
        );
      }
      return {};
    }
  }

  const out: Dict<unknown> = {};
  if (squareMask !== 0) out[CORNER_SQUARE_SENTINEL_KEY] = squareMask;
  if (curve !== null) {
    out.borderCurve = curve;
    if (curve === 'continuous') warnUnsupportedContinuousCurve();
  }
  return out;
}

register('cornerShape', cornerShapeShorthand);
