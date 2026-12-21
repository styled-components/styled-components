import { interpolateBuPu, interpolatePurples, interpolateRdPu } from 'd3-scale-chromatic';
import React from 'react';
import { BenchmarkType } from '../app/Benchmark';

const targetSize = 10;

/** Deterministic pseudo-random in [0, 1) from an integer seed (mulberry32). */
const mulberry32 = (seed: number) => {
  let t = (seed + 0x6d2b79f5) | 0;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

type ISierpinskiTriangle = {
  components: {
    Dot: React.FC<any>;
  };
  depth: number;
  renderCount: number;
  s: number;
  x: number;
  y: number;
};

/**
 * Sierpinski triangle update benchmark.
 *
 * Colors are derived deterministically from `(renderCount, depth, x, y)` so
 * every library receives identical inputs across runs. Note that `Dot` writes
 * `color` to inline `style` (`borderBottomColor`) rather than generating a new
 * class per leaf color.
 */
export default function SierpinskiTriangle({
  components,
  s,
  x,
  y,
  depth = 0,
  renderCount = 0,
}: ISierpinskiTriangle) {
  const { Dot } = components;

  if (Dot) {
    if (s <= targetSize) {
      let fn;
      switch (depth) {
        case 1:
          fn = interpolatePurples;
          break;
        case 2:
          fn = interpolateBuPu;
          break;
        case 3:
        default:
          fn = interpolateRdPu;
      }

      const seed =
        (Math.imul(renderCount | 0, 0x9e3779b1) ^
          Math.imul(depth | 0, 0x85ebca6b) ^
          Math.imul(Math.round(x * 100), 0xc2b2ae35) ^
          Math.imul(Math.round(y * 100), 0x27d4eb2f)) |
        0;
      const color = fn((renderCount * mulberry32(seed)) / 20);
      return <Dot color={color} size={targetSize} x={x - targetSize / 2} y={y - targetSize / 2} />;
    }

    s /= 2;

    return (
      <React.Fragment>
        <SierpinskiTriangle
          components={components}
          depth={1}
          renderCount={renderCount}
          s={s}
          x={x}
          y={y - s / 2}
        />
        <SierpinskiTriangle
          components={components}
          depth={2}
          renderCount={renderCount}
          s={s}
          x={x - s}
          y={y + s / 2}
        />
        <SierpinskiTriangle
          components={components}
          depth={3}
          renderCount={renderCount}
          s={s}
          x={x + s}
          y={y + s / 2}
        />
      </React.Fragment>
    );
  } else {
    return <span style={{ color: 'white' }}>No implementation available</span>;
  }
}

SierpinskiTriangle.displayName = 'SierpinskiTriangle';
SierpinskiTriangle.benchmarkType = BenchmarkType.UPDATE;
