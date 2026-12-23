import { Dict } from '../../../types';
import { warnOnce } from '../dev';
import { register } from '../shorthands';
import { Token, TokenKind } from '../tokens';
import { tokenizeFunctionArgs } from '../tokenize';

/** Single parsed track entry for a static grid template. */
export type GridTrack = { kind: 'fr'; value: number } | { kind: 'px'; value: number };

/** Structured grid column template emitted via `__scGridTemplate`. */
export type GridTemplate =
  | { kind: 'auto'; minPx: number; mode: 'auto-fill' | 'auto-fit' }
  | { kind: 'tracks'; tracks: GridTrack[] };

const GRID_TEMPLATE_SUPPORTED =
  '`grid-template-columns: repeat(N, 1fr)`, `repeat(auto-fill|auto-fit, minmax(<px>, 1fr))`, `fr` track lists (e.g. `1fr 2fr`), or mixed fixed `px` + `fr` tracks (e.g. `200px 1fr 2fr`).';

/**
 * Compute an item's pixel width for a given grid template, container width,
 * column gap, zero-based column index, and column span.
 */
export function computeGridItemWidth(
  template: GridTemplate,
  containerWidth: number,
  colGap: number,
  itemIndex: number,
  span = 1
): number {
  if (template.kind === 'auto') {
    const step = template.minPx + colGap;
    const count = step > 0 ? Math.max(1, Math.floor((containerWidth + colGap) / step)) : 1;
    const clampedSpan = Math.max(1, Math.min(span, count));
    const single = Math.max(template.minPx, (containerWidth - colGap * (count - 1)) / count);
    return Math.round((single * clampedSpan + colGap * (clampedSpan - 1)) * 100) / 100;
  }

  const tracks = template.tracks;
  const count = tracks.length;
  if (count === 0) return 0;

  let fixedSum = 0;
  let frSum = 0;
  for (let i = 0; i < count; i++) {
    const t = tracks[i];
    if (t.kind === 'px') fixedSum += t.value;
    else frSum += t.value;
  }
  const leftover = Math.max(0, containerWidth - colGap * (count - 1) - fixedSum);
  const startCol = ((itemIndex % count) + count) % count;
  const clampedSpan = Math.max(1, Math.min(span, count - startCol));

  let total = colGap * (clampedSpan - 1);
  for (let i = startCol; i < startCol + clampedSpan; i++) {
    const t = tracks[i];
    if (t.kind === 'px') total += t.value;
    else if (frSum > 0) total += (leftover * t.value) / frSum;
  }
  return Math.round(total * 100) / 100;
}

function isPositiveFr(tok: Token): boolean {
  return tok.kind === TokenKind.Length && tok.unit === 'fr' && tok.value > 0;
}

function isPxLength(tok: Token): boolean {
  return (
    tok.kind === TokenKind.Length && (tok.unit === 'px' || (tok.unit === '' && tok.value === 0))
  );
}

function parseTrackToken(tok: Token): GridTrack | null {
  if (isPositiveFr(tok) && tok.kind === TokenKind.Length) {
    return { kind: 'fr', value: tok.value };
  }
  if (isPxLength(tok) && tok.kind === TokenKind.Length && tok.value >= 0) {
    return { kind: 'px', value: tok.value };
  }
  return null;
}

function parseGridTemplateColumns(
  tokens: Token[]
): { columns?: number; template: GridTemplate } | null {
  if (tokens.length === 1 && tokens[0].kind === TokenKind.Function && tokens[0].name === 'repeat') {
    const args = tokenizeFunctionArgs(tokens[0]);
    if (args.length === 3 && args[1].kind === TokenKind.Comma) {
      // repeat(<count>, <track>)
      if (
        args[0].kind === TokenKind.Number &&
        Number.isInteger(args[0].value) &&
        args[0].value >= 1
      ) {
        const track = parseTrackToken(args[2]);
        if (track !== null) {
          const count = args[0].value;
          const tracks: GridTrack[] = [];
          for (let i = 0; i < count; i++) tracks.push({ kind: track.kind, value: track.value });
          const isEqualOneFr = track.kind === 'fr' && track.value === 1;
          return {
            ...(isEqualOneFr ? { columns: count } : {}),
            template: { kind: 'tracks', tracks },
          };
        }
      }
      // repeat(auto-fill|auto-fit, minmax(<px>, 1fr))
      if (
        args[0].kind === TokenKind.Ident &&
        (args[0].name === 'auto-fill' || args[0].name === 'auto-fit') &&
        args[2].kind === TokenKind.Function &&
        args[2].name === 'minmax'
      ) {
        const mmArgs = tokenizeFunctionArgs(args[2]);
        if (
          mmArgs.length === 3 &&
          mmArgs[1].kind === TokenKind.Comma &&
          isPxLength(mmArgs[0]) &&
          mmArgs[0].kind === TokenKind.Length &&
          mmArgs[0].value > 0 &&
          mmArgs[2].kind === TokenKind.Length &&
          mmArgs[2].unit === 'fr' &&
          mmArgs[2].value === 1
        ) {
          return {
            template: {
              kind: 'auto',
              minPx: mmArgs[0].value,
              mode: args[0].name,
            },
          };
        }
      }
    }
    return null;
  }

  if (tokens.length === 0) return null;
  const tracks: GridTrack[] = [];
  let allOneFr = true;
  for (let i = 0; i < tokens.length; i++) {
    const track = parseTrackToken(tokens[i]);
    if (track === null) return null;
    if (track.kind !== 'fr' || track.value !== 1) allOneFr = false;
    tracks.push(track);
  }
  return {
    ...(allOneFr ? { columns: tracks.length } : {}),
    template: { kind: 'tracks', tracks },
  };
}

function gridTemplateColumnsHandler(tokens: Token[], rawValue: string): Dict<unknown> | null {
  const parsed = parseGridTemplateColumns(tokens);
  if (parsed !== null) {
    const out: Dict<unknown> = { __scGridTemplate: parsed.template };
    if (parsed.columns !== undefined) out.__scGridColumns = parsed.columns;
    return out;
  }
  if (__DEV__) {
    warnOnce(
      'native-grid-template-unsupported',
      `the \`grid-template-columns\` value "${rawValue}" is not in scope of React Native's grid subset, which supports ${GRID_TEMPLATE_SUPPORTED} The declaration was ignored and the container falls back to a wrapping flex row.`,
      rawValue
    );
  }
  return {};
}

function gridTemplateRowsHandler(tokens: Token[], rawValue: string): Dict<unknown> | null {
  if (tokens.length === 1 && tokens[0].kind === TokenKind.Function && tokens[0].name === 'repeat') {
    const args = tokenizeFunctionArgs(tokens[0]);
    if (
      args.length === 3 &&
      args[0].kind === TokenKind.Number &&
      Number.isInteger(args[0].value) &&
      args[0].value >= 1 &&
      args[1].kind === TokenKind.Comma &&
      isPxLength(args[2]) &&
      args[2].kind === TokenKind.Length &&
      args[2].value >= 0
    ) {
      const rows: number[] = [];
      for (let i = 0; i < args[0].value; i++) rows.push(args[2].value);
      return { __scGridRows: rows };
    }
  } else if (tokens.length > 0) {
    const rows: number[] = [];
    let ok = true;
    for (let i = 0; i < tokens.length; i++) {
      const tok = tokens[i];
      if (isPxLength(tok) && tok.kind === TokenKind.Length && tok.value >= 0) {
        rows.push(tok.value);
      } else {
        ok = false;
        break;
      }
    }
    if (ok) return { __scGridRows: rows };
  }
  if (__DEV__) {
    warnOnce(
      'native-grid-template-rows-unsupported',
      `the \`grid-template-rows\` value "${rawValue}" is not supported on React Native. Only fixed \`px\` track sizes (e.g. \`40px 80px\` or \`repeat(2, 40px)\`) are supported. The declaration was ignored.`,
      rawValue
    );
  }
  return {};
}

function isPositiveInteger(tok: Token): boolean {
  return tok.kind === TokenKind.Number && Number.isInteger(tok.value) && tok.value >= 1;
}

function gridColumnHandler(tokens: Token[], rawValue: string): Dict<unknown> | null {
  // `span N`
  if (
    tokens.length === 2 &&
    tokens[0].kind === TokenKind.Ident &&
    tokens[0].name === 'span' &&
    isPositiveInteger(tokens[1]) &&
    tokens[1].kind === TokenKind.Number
  ) {
    return { __scGridSpan: tokens[1].value };
  }
  // `<start> / <end>`
  if (
    tokens.length === 3 &&
    isPositiveInteger(tokens[0]) &&
    tokens[0].kind === TokenKind.Number &&
    tokens[1].kind === TokenKind.Slash &&
    isPositiveInteger(tokens[2]) &&
    tokens[2].kind === TokenKind.Number
  ) {
    const start = tokens[0].value;
    const end = tokens[2].value;
    if (end > start) {
      return {
        __scGridColumnEnd: end,
        __scGridColumnStart: start,
        __scGridSpan: end - start,
      };
    }
  }
  // `<start> / span N`
  if (
    tokens.length === 4 &&
    isPositiveInteger(tokens[0]) &&
    tokens[0].kind === TokenKind.Number &&
    tokens[1].kind === TokenKind.Slash &&
    tokens[2].kind === TokenKind.Ident &&
    tokens[2].name === 'span' &&
    isPositiveInteger(tokens[3]) &&
    tokens[3].kind === TokenKind.Number
  ) {
    return {
      __scGridColumnStart: tokens[0].value,
      __scGridSpan: tokens[3].value,
    };
  }
  if (__DEV__) {
    warnOnce(
      'native-grid-placement-unsupported',
      `the \`grid-column\` value "${rawValue}" is not supported on React Native. Only \`grid-column: span N\`, \`<start> / <end>\`, and \`<start> / span N\` are implemented. The declaration was ignored.`,
      `grid-column:${rawValue}`
    );
  }
  return {};
}

function gridColumnEdgeHandler(
  tokens: Token[],
  rawValue: string,
  cssName: 'grid-column-start' | 'grid-column-end',
  lineKey: '__scGridColumnStart' | '__scGridColumnEnd'
): Dict<unknown> | null {
  if (tokens.length === 1 && isPositiveInteger(tokens[0]) && tokens[0].kind === TokenKind.Number) {
    return { [lineKey]: tokens[0].value };
  }
  if (
    tokens.length === 2 &&
    tokens[0].kind === TokenKind.Ident &&
    tokens[0].name === 'span' &&
    isPositiveInteger(tokens[1]) &&
    tokens[1].kind === TokenKind.Number
  ) {
    return { __scGridSpan: tokens[1].value };
  }
  if (__DEV__) {
    warnOnce(
      'native-grid-placement-unsupported',
      `the \`${cssName}\` value "${rawValue}" is not supported on React Native. Use a positive integer line or \`span N\`. The declaration was ignored.`,
      `${cssName}:${rawValue}`
    );
  }
  return {};
}

function gridPlacementUnsupportedHandler(rawValue: string, cssName: string): Dict<unknown> | null {
  if (__DEV__) {
    warnOnce(
      'native-grid-placement-unsupported',
      `the \`${cssName}\` property is not supported on React Native. Place grid items with \`grid-column: span N\` (integer N >= 1) instead. The declaration was ignored.`,
      `${cssName}:${rawValue}`
    );
  }
  return {};
}

function gridAutoFlowHandler(tokens: Token[], rawValue: string): Dict<unknown> | null {
  if (tokens.length === 1 && tokens[0].kind === TokenKind.Ident && tokens[0].name === 'row') {
    return {};
  }
  if (__DEV__) {
    warnOnce(
      'native-grid-auto-flow-unsupported',
      `the \`grid-auto-flow\` value "${rawValue}" is not supported on React Native, which auto-places items in row order only. Remove the declaration or set \`grid-auto-flow: row\`. The declaration was ignored.`,
      rawValue
    );
  }
  return {};
}

register('gridTemplateColumns', gridTemplateColumnsHandler);
register('gridTemplateRows', gridTemplateRowsHandler);
register('gridColumn', gridColumnHandler);
register('gridColumnStart', (tokens, rawValue) =>
  gridColumnEdgeHandler(tokens, rawValue, 'grid-column-start', '__scGridColumnStart')
);
register('gridColumnEnd', (tokens, rawValue) =>
  gridColumnEdgeHandler(tokens, rawValue, 'grid-column-end', '__scGridColumnEnd')
);
register('gridRow', (_tokens, rawValue) => gridPlacementUnsupportedHandler(rawValue, 'grid-row'));
register('gridArea', (_tokens, rawValue) => gridPlacementUnsupportedHandler(rawValue, 'grid-area'));
register('gridAutoFlow', gridAutoFlowHandler);
