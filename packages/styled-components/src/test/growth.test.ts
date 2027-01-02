import { expectLinearGrowth, expectQuadraticGrowth } from './growth';

const spacesThenX = (size: number) => ' '.repeat(size) + 'x';
const backtracks = (input: string) => /\s+$/.test(input);

describe('expectLinearGrowth', () => {
  it('accepts a single pass', () => {
    expectLinearGrowth(40000, spacesThenX, input => {
      let found = 0;
      for (let i = 0; i < input.length; i++) if (input.charCodeAt(i) === 120) found++;

      return found;
    });
  });

  it('rejects a rescan from every position', () => {
    expect(() =>
      expectLinearGrowth(40000, spacesThenX, input => {
        let found = 0;
        for (let i = 0; i < input.length; i++) found += input.indexOf('x', i);

        return found;
      })
    ).toThrow('Expected linear growth');
  });

  it('rejects a regex that backtracks', () => {
    expect(() => expectLinearGrowth(8000, spacesThenX, backtracks)).toThrow(
      'Expected linear growth'
    );
  });

  it('rejects quadratic work behind a cache', () => {
    const cache = new Map<string, boolean>();

    expect(() =>
      expectLinearGrowth(8000, spacesThenX, input => {
        if (!cache.has(input)) cache.set(input, backtracks(input));

        return cache.get(input);
      })
    ).toThrow('Expected linear growth');
  });

  it('rejects quadratic work whose first runs are slow at every size', () => {
    const slowInput = spacesThenX(8000);
    let runs = 0;

    expect(() =>
      expectLinearGrowth(8000, spacesThenX, input => {
        if (runs++ < 4) backtracks(slowInput);

        return backtracks(input);
      })
    ).toThrow('Expected linear growth');
  });

  it('does not abort early when large warms up slowly before settling to linear', () => {
    const slowInput = spacesThenX(12000);
    let largeRuns = 0;

    expectLinearGrowth(40000, spacesThenX, input => {
      if (input.length >= 40000 && largeRuns++ < 5) backtracks(slowInput);

      let found = 0;
      for (let i = 0; i < input.length; i++) if (input.charCodeAt(i) === 120) found++;

      return found;
    });
  });

  it('does not abort early at attempt 8 while large is still improving across runs', () => {
    let largeRuns = 0;

    expectLinearGrowth(40000, spacesThenX, input => {
      if (input.length >= 40000 && largeRuns < 8) {
        // Strictly smaller slow work each run (still above hopelessRatio) so large keeps dropping.
        backtracks(spacesThenX(14000 - largeRuns * 500));
        largeRuns++;
      }

      let found = 0;
      for (let i = 0; i < input.length; i++) if (input.charCodeAt(i) === 120) found++;

      return found;
    });
  });
});

describe('expectQuadraticGrowth', () => {
  it('accepts quadratic work', () => {
    expectQuadraticGrowth(8000, spacesThenX, backtracks);
  });

  it('rejects cubic work', () => {
    expect(() =>
      expectQuadraticGrowth(
        600,
        size => size,
        size => {
          let steps = 0;
          for (let i = 0; i < size; i++)
            for (let j = 0; j < size; j++) for (let k = 0; k < size; k++) steps += k & 1;

          return steps;
        }
      )
    ).toThrow('Expected quadratic growth');
  });
});
