const GROWTH = 8;

/** Twice linear growth (8x) and a quarter of quadratic growth (64x). */
const MAX_COST_RATIO = 16;

/** Costs below this are timer noise, so they count as this much. */
const MIN_COST_US = 100;

const MIN_ATTEMPTS = 5;
const MAX_ATTEMPTS = 20;

/**
 * Asserts that `work` scales linearly: an input 8 times larger may cost at most 16 times the CPU time.
 * Compares the cheapest runs of two sizes in the same process instead of using a time limit, so a busy
 * machine only adds attempts. Every run gets an input of a slightly different size, so a cache cannot
 * hide the cost. `size` is the larger input, and must be big enough that a quadratic scan takes far
 * longer than a linear one.
 */
export function expectLinearGrowth<T>(
  size: number,
  createInput: (size: number) => T,
  work: (input: T) => unknown
): void {
  let runs = 0;

  const costOf = (inputSize: number): number => {
    const input = createInput(inputSize + runs++);
    const start = process.cpuUsage();
    work(input);
    const { system, user } = process.cpuUsage(start);

    return Math.max(system + user, MIN_COST_US);
  };

  const smallSize = Math.ceil(size / GROWTH);
  let small = Math.min(costOf(smallSize), costOf(smallSize));
  let large = Infinity;

  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    small = Math.min(small, costOf(smallSize));
    large = Math.min(large, costOf(size));

    const ratio = large / small;
    if (ratio <= MAX_COST_RATIO) return;

    const worseThanQuadratic = ratio > GROWTH ** 2;
    if (worseThanQuadratic && attempt >= MIN_ATTEMPTS) break;
  }

  throw new Error(
    `Expected linear growth, but an input ${GROWTH}x larger cost ${(large / small).toFixed(1)}x the CPU time (${small}us to ${large}us, limit ${MAX_COST_RATIO}x).`
  );
}
