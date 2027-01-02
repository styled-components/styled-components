const GROWTH = 8;

/** Costs below this are timer noise, so they count as this much. */
const MIN_COST_US = 100;

/** The first runs are slower than the rest until the engine has optimized the code, so none of them decides. */
const MIN_ATTEMPTS = 5;
const HOPELESS_MIN_ATTEMPTS = 8;
const HOPELESS_STALE_RUNS = 3;
const MAX_ATTEMPTS = 20;

const ORDERS = {
  linear: GROWTH,
  quadratic: GROWTH ** 2,
};

function expectGrowth<T>(
  order: keyof typeof ORDERS,
  size: number,
  createInput: (size: number) => T,
  work: (input: T) => unknown
): void {
  const maxRatio = 2 * ORDERS[order];
  const hopelessRatio = 3 * maxRatio;
  let runs = 0;

  const costOf = (inputSize: number): number => {
    const input = createInput(inputSize + runs++);
    const start = process.cpuUsage();
    work(input);
    const { system, user } = process.cpuUsage(start);

    return Math.max(system + user, MIN_COST_US);
  };

  const smallSize = Math.ceil(size / GROWTH);
  let small = Infinity;
  let large = Infinity;
  let staleLarge = 0;

  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    small = Math.min(small, costOf(smallSize));
    const largeCost = costOf(size);
    if (largeCost < large) {
      large = largeCost;
      staleLarge = 0;
    } else {
      staleLarge++;
    }
    if (attempt < MIN_ATTEMPTS) continue;

    const ratio = large / small;
    if (ratio <= maxRatio) return;
    if (
      ratio > hopelessRatio &&
      attempt >= HOPELESS_MIN_ATTEMPTS &&
      staleLarge >= HOPELESS_STALE_RUNS
    ) {
      break;
    }
  }

  throw new Error(
    `Expected ${order} growth, but an input ${GROWTH}x larger cost ${(large / small).toFixed(1)}x the CPU time (${small}us to ${large}us, limit ${maxRatio}x).`
  );
}

/**
 * Asserts that `work` scales linearly: an input 8 times larger may cost at most 16 times the CPU time.
 * Compares the cheapest runs of two sizes in the same process instead of using a time limit, so a busy
 * machine only adds attempts. Every run gets an input of a slightly different size, so a cache cannot
 * hide the cost. `size` is the larger input. A regression shows only when that input then costs well
 * over 1.6 ms, so pick a size at which a quadratic version would.
 */
export function expectLinearGrowth<T>(
  size: number,
  createInput: (size: number) => T,
  work: (input: T) => unknown
): void {
  expectGrowth('linear', size, createInput, work);
}

/** `expectLinearGrowth` for work that is quadratic by design: rejects cubic growth. */
export function expectQuadraticGrowth<T>(
  size: number,
  createInput: (size: number) => T,
  work: (input: T) => unknown
): void {
  expectGrowth('quadratic', size, createInput, work);
}
