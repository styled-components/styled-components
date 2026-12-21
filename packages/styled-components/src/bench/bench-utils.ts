import { performance } from 'perf_hooks';

const gc = typeof globalThis.gc === 'function' ? globalThis.gc : null;

/**
 * Optional scaling for `bench` / `compareBench` inner-loop iterations (e.g. CI
 * or quick local runs that were timing out). Set `SC_BENCH_ITER_SCALE=0.2` to
 * use 20% of the nominal count (minimum 1). Default 1.
 */
const BENCH_ITER_SCALE: number = (() => {
  const raw = process.env.SC_BENCH_ITER_SCALE;
  if (raw == null || raw === '') return 1;
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return 1;
  return n;
})();

/**
 * Optional override for the number of timed sample runs (median reported).
 * Example: `SC_BENCH_RUNS=3` with `SC_BENCH_ITER_SCALE=0.25` for fast suites.
 */
const BENCH_RUNS_OVERRIDE: number | null = (() => {
  const raw = process.env.SC_BENCH_RUNS;
  if (raw == null || raw === '') return null;
  const n = parseInt(raw, 10);
  if (!Number.isFinite(n) || n < 1) return null;
  return n;
})();

/** Module sink to keep V8 from dead-code-eliminating timed expressions. */
let benchSink: unknown = 0;

/** Records `value` in {@link benchSink} so timed calls stay observable. */
export function consume(value: unknown): void {
  benchSink = value;
}

/** Scales nominal iterations by `SC_BENCH_ITER_SCALE` (minimum 1). */
export function scaleIterations(iterations: number): number {
  return Math.max(1, Math.floor(iterations * BENCH_ITER_SCALE));
}

/**
 * Robust dispersion as a % of the median. Median absolute deviation scaled
 * by 1.4826 (the consistency constant that makes MAD a robust estimator of
 * Gaussian σ), divided by the median. A single GC stall in N samples can
 * push peak-to-peak past 500%; MAD shrugs it off and reports the typical
 * sample-to-median deviation.
 *
 * Caller must pass an already-sorted ascending samples array.
 */
function madPercent(sortedSamples: number[], median: number): number {
  const n = sortedSamples.length;
  if (n === 0 || median === 0) return 0;
  const deviations = new Array<number>(n);
  for (let i = 0; i < n; i++) deviations[i] = Math.abs(sortedSamples[i] - median);
  deviations.sort((a, b) => a - b);
  const mad = deviations[Math.floor(n / 2)];
  return (mad * 1.4826 * 100) / median;
}

export interface BenchOptions {
  runs?: number;
  nameWidth?: number;
  precision?: number;
  warmupMax?: number;
  beforeIteration?: () => void;
}

export function bench(
  name: string,
  iterations: number,
  fn: (i: number) => void,
  options: BenchOptions = {}
): number {
  let { runs = 5, nameWidth = 55, precision = 1, warmupMax = 1000, beforeIteration } = options;
  if (BENCH_RUNS_OVERRIDE !== null) {
    runs = BENCH_RUNS_OVERRIDE;
  }

  const nIter = scaleIterations(iterations);
  if (gc) gc();

  const warmup = Math.min(Math.max(nIter / 10, 10), warmupMax);
  for (let i = 0; i < warmup; i++) {
    if (beforeIteration) beforeIteration();
    fn(i);
  }

  const samples: number[] = [];
  for (let run = 0; run < runs; run++) {
    if (gc) gc();
    const t0 = performance.now();
    for (let i = 0; i < nIter; i++) {
      if (beforeIteration) beforeIteration();
      fn(i);
    }
    samples.push(performance.now() - t0);
  }

  samples.sort((a, b) => a - b);
  const median = samples[Math.floor(runs / 2)];
  const ops = (nIter / median) * 1000;
  const opsStr =
    ops >= 1e6
      ? (ops / 1e6).toFixed(1) + 'M/s'
      : ops >= 1e3
        ? (ops / 1e3).toFixed(1) + 'K/s'
        : ops.toFixed(0) + '/s';
  const spread = madPercent(samples, median).toFixed(0);
  console.log(
    `  ${name.padEnd(nameWidth)} ${median.toFixed(precision).padStart(6 + precision)}ms  ${opsStr.padStart(10)}  ±${spread}%`
  );
  return median;
}

export interface CompareBenchOptions extends BenchOptions {
  /** How many iterations per sample run. */
  iterations: number;
  /** How many sample runs to take. Median reported. Default 9. */
  runs?: number;
  /** Max warmup iterations before measurement begins. Default 5000. */
  warmupMax?: number;
  /** Label for the comparison block (printed once). */
  label?: string;
}

/**
 * Interleaved A/B comparison benchmark.
 *
 * Standard `bench()` runs A, then B sequentially; V8's tier-up behavior and
 * heap state diverge between the two, adding systemic bias. `compareBench`
 * alternates which side runs first across rounds, forcing parity on position,
 * warmup, heap pressure, and GC state. Takes median across samples.
 *
 * Returns { aMedian, bMedian } in ms.
 */
export function compareBench(
  name: string,
  iterations: number,
  a: { name: string; fn: (i: number) => void },
  b: { name: string; fn: (i: number) => void },
  options: Omit<CompareBenchOptions, 'iterations'> = {}
): { aMedian: number; bMedian: number } {
  let {
    beforeIteration,
    label,
    nameWidth = 50,
    precision = 2,
    runs = 9,
    warmupMax = 5000,
  } = options;
  if (BENCH_RUNS_OVERRIDE !== null) {
    runs = BENCH_RUNS_OVERRIDE;
  }

  const nIter = scaleIterations(iterations);

  // Shared warmup; both functions run the same number of warmup iterations
  // so V8 transitions to the same tier for both before measurement.
  const warmup = Math.min(Math.max(nIter / 10, 100), warmupMax);
  if (gc) gc();
  for (let i = 0; i < warmup; i++) {
    if (beforeIteration) beforeIteration();
    a.fn(i);
  }
  if (gc) gc();
  for (let i = 0; i < warmup; i++) {
    if (beforeIteration) beforeIteration();
    b.fn(i);
  }

  const aSamples: number[] = [];
  const bSamples: number[] = [];

  for (let run = 0; run < runs; run++) {
    const runAFirst = run % 2 === 0;
    const first = runAFirst ? a : b;
    const second = runAFirst ? b : a;
    const firstSamples = runAFirst ? aSamples : bSamples;
    const secondSamples = runAFirst ? bSamples : aSamples;

    if (gc) gc();
    const tFirst = performance.now();
    for (let i = 0; i < nIter; i++) {
      if (beforeIteration) beforeIteration();
      first.fn(i);
    }
    firstSamples.push(performance.now() - tFirst);

    if (gc) gc();
    const tSecond = performance.now();
    for (let i = 0; i < nIter; i++) {
      if (beforeIteration) beforeIteration();
      second.fn(i);
    }
    secondSamples.push(performance.now() - tSecond);
  }

  aSamples.sort((x, y) => x - y);
  bSamples.sort((x, y) => x - y);
  const aMedian = aSamples[Math.floor(runs / 2)];
  const bMedian = bSamples[Math.floor(runs / 2)];
  const aOps = (nIter / aMedian) * 1000;
  const bOps = (nIter / bMedian) * 1000;
  const fmtOps = (ops: number) =>
    ops >= 1e6
      ? (ops / 1e6).toFixed(1) + 'M/s'
      : ops >= 1e3
        ? (ops / 1e3).toFixed(1) + 'K/s'
        : ops.toFixed(0) + '/s';
  const aSpread = madPercent(aSamples, aMedian).toFixed(0);
  const bSpread = madPercent(bSamples, bMedian).toFixed(0);
  const pct = (((bMedian - aMedian) / aMedian) * 100).toFixed(1);

  if (label) console.log(`\n${label}`);
  console.log(
    `  ${a.name.padEnd(nameWidth)} ${aMedian.toFixed(precision).padStart(6 + precision)}ms  ${fmtOps(aOps).padStart(10)}  ±${aSpread}%`
  );
  console.log(
    `  ${b.name.padEnd(nameWidth)} ${bMedian.toFixed(precision).padStart(6 + precision)}ms  ${fmtOps(bOps).padStart(10)}  ±${bSpread}%  (${pct.startsWith('-') ? '' : '+'}${pct}%)`
  );

  return { aMedian, bMedian };
}

export const COLORS = [
  '#e63946',
  '#f1faee',
  '#a8dadc',
  '#457b9d',
  '#1d3557',
  '#264653',
  '#2a9d8f',
  '#e9c46a',
  '#f4a261',
  '#e76f51',
  '#606c38',
  '#283618',
  '#fefae0',
  '#dda15e',
  '#bc6c25',
  '#cdb4db',
  '#ffc8dd',
  '#ffafcc',
  '#bde0fe',
  '#a2d2ff',
  '#d8e2dc',
  '#ffe5d9',
  '#ffcad4',
  '#f4acb7',
  '#9d8189',
  '#ff6b6b',
  '#4ecdc4',
  '#45b7d1',
  '#96ceb4',
  '#ffeaa7',
];
