import { expectLinearGrowth } from './growth';

describe('expectLinearGrowth', () => {
  const spacesThenX = (size: number) => ' '.repeat(size) + 'x';
  const backtracks = (input: string) => /\s+$/.test(input);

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
    expect(() => expectLinearGrowth(20000, spacesThenX, backtracks)).toThrow(
      'Expected linear growth'
    );
  });

  it('rejects quadratic work behind a cache', () => {
    const cache = new Map<string, boolean>();

    expect(() =>
      expectLinearGrowth(20000, spacesThenX, input => {
        if (!cache.has(input)) cache.set(input, backtracks(input));

        return cache.get(input);
      })
    ).toThrow('Expected linear growth');
  });
});
