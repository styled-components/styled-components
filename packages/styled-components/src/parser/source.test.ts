import css, { cssWithInterpolations } from '../constructors/css';
import { expectLinearGrowth } from '../test/growth';
import { InterpolationKind, NodeKind, TemplateValue } from './ast';
import { ensureAst } from './parser';
import { getSource, parseSource } from './source';

// Helper to make tagged-template test inputs feel natural.
const tagged = (strings: ReadonlyArray<string>, ...interps: unknown[]) =>
  parseSource(strings, interps);

// Convert the readable `{<n>}` slot form into the TemplateValue chunks+slots
// structure the parser produces. Lets test fixtures stay legible while asserting the
// AST shape directly.
function tv(s: string): TemplateValue {
  const re = /\{(\d+)\}/g;
  const chunks: string[] = [];
  const slots: number[] = [];
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(s)) !== null) {
    chunks.push(s.substring(last, m.index));
    slots.push(parseInt(m[1], 10));
    last = m.index + m[0].length;
  }
  chunks.push(s.substring(last));
  return { chunks, slots };
}

describe('parseSource', () => {
  describe('slot classification cost', () => {
    it.each<[string, string]>([
      ['declarations', ';\n  top: 0;\n'],
      ['commented declarations', ';\n  top: 0; /* note */\n'],
      ['a value slot in each statement', ';\n  top: 0px '],
      ['glued property names', '-top: 0;\n'],
      ['glued tokens without colons', 'x;\n'],
    ])('reads a template of many slots between %s in linear time', (_title, gap) => {
      const template = (slots: number) => ({
        interpolations: Array.from({ length: slots }, () => () => ''),
        strings: ['', ...Array.from({ length: slots }, () => gap)],
      });

      expectLinearGrowth(20_000, template, ({ interpolations, strings }) =>
        parseSource(strings, interpolations)
      );
    });

    it('finishes reading a template with an unquoted NUL character', () => {
      const src = parseSource(['top: 0 \0 1px;\n', ';\nleft: 0;'], [() => '']);
      expect(src.interpolations).toHaveLength(1);
    });
  });

  describe('static templates (no interpolations)', () => {
    it('parses an empty template', () => {
      const src = parseSource([''], []);
      expect(ensureAst(src)).toEqual([]);
      expect(src.interpolations).toEqual([]);
    });

    it('parses a simple decl', () => {
      const src = parseSource(['color: red;'], []);
      expect(ensureAst(src)).toEqual([{ kind: NodeKind.Decl, prop: 'color', value: 'red' }]);
    });
  });

  describe('value-position interpolations', () => {
    it('embeds sentinel when slot follows a colon', () => {
      const src = tagged`color: ${'red'};`;
      // The slot rides inside the value as a TemplateValue; no Interpolation node.
      expect(ensureAst(src)).toEqual([
        { dyn: true, kind: NodeKind.Decl, prop: 'color', value: tv('{0}') },
      ]);
      expect(src.interpolations).toEqual(['red']);
    });

    it('embeds sentinel when slot is wedged between value tokens', () => {
      const src = tagged`padding: 0 ${10}px;`;
      expect(ensureAst(src)).toEqual([
        { dyn: true, kind: NodeKind.Decl, prop: 'padding', value: tv('0 {0}px') },
      ]);
    });

    it('keeps both slots embedded when value has two space-separated slots before `;`', () => {
      const src = tagged`padding: ${'8px'} ${'16px'};`;
      expect(ensureAst(src)).toEqual([
        { dyn: true, kind: NodeKind.Decl, prop: 'padding', value: tv('{0} {1}') },
      ]);
    });
  });

  // Shorthand patterns whose trailing slot must stay embedded in the value, not
  // read as a standalone block-level interpolation (`${a} ${b};` is one decl).
  // These cover the common multi-value CSS shorthand surface area.
  describe('multi-slot decl values stay embedded', () => {
    it('padding 4-value shorthand', () => {
      const src = tagged`padding: ${'1px'} ${'2px'} ${'3px'} ${'4px'};`;
      expect(ensureAst(src)).toEqual([
        {
          dyn: true,
          kind: NodeKind.Decl,
          prop: 'padding',
          value: tv('{0} {1} {2} {3}'),
        },
      ]);
    });

    it('margin 3-value shorthand', () => {
      const src = tagged`margin: ${'1px'} ${'2px'} ${'3px'};`;
      expect(ensureAst(src)).toEqual([
        {
          dyn: true,
          kind: NodeKind.Decl,
          prop: 'margin',
          value: tv('{0} {1} {2}'),
        },
      ]);
    });

    it('border shorthand: width style color', () => {
      const src = tagged`border: ${'1px'} solid ${'#000'};`;
      expect(ensureAst(src)).toEqual([
        { dyn: true, kind: NodeKind.Decl, prop: 'border', value: tv('{0} solid {1}') },
      ]);
    });

    it('box-shadow with x y blur color', () => {
      const src = tagged`box-shadow: ${'0'} ${'2px'} ${'4px'} ${'rgba(0,0,0,0.1)'};`;
      expect(ensureAst(src)).toEqual([
        {
          dyn: true,
          kind: NodeKind.Decl,
          prop: 'box-shadow',
          value: tv('{0} {1} {2} {3}'),
        },
      ]);
    });

    it('multi box-shadow separated by commas', () => {
      const src = tagged`box-shadow: ${'0'} ${'1px'} ${'2px'} ${'red'}, ${'0'} ${'4px'} ${'8px'} ${'blue'};`;
      expect(ensureAst(src)).toEqual([
        {
          dyn: true,
          kind: NodeKind.Decl,
          prop: 'box-shadow',
          value: tv('{0} {1} {2} {3}, {4} {5} {6} {7}'),
        },
      ]);
    });

    it('transition shorthand: prop dur ease', () => {
      const src = tagged`transition: ${'opacity'} ${'200ms'} ${'ease-in'};`;
      expect(ensureAst(src)).toEqual([
        {
          dyn: true,
          kind: NodeKind.Decl,
          prop: 'transition',
          value: tv('{0} {1} {2}'),
        },
      ]);
    });

    it('animation shorthand: name dur ease', () => {
      const src = tagged`animation: ${'fadeIn'} ${'1s'} ${'ease-out'};`;
      expect(ensureAst(src)).toEqual([
        {
          dyn: true,
          kind: NodeKind.Decl,
          prop: 'animation',
          value: tv('{0} {1} {2}'),
        },
      ]);
    });

    it('font shorthand with slash for line-height', () => {
      const src = tagged`font: ${'14px'}/${'1.4'} ${'system-ui'};`;
      expect(ensureAst(src)).toEqual([
        {
          dyn: true,
          kind: NodeKind.Decl,
          prop: 'font',
          value: tv('{0}/{1} {2}'),
        },
      ]);
    });

    it('grid-template with slash separator', () => {
      const src = tagged`grid-template: ${'auto 1fr'} / ${'1fr 2fr'};`;
      expect(ensureAst(src)).toEqual([
        {
          dyn: true,
          kind: NodeKind.Decl,
          prop: 'grid-template',
          value: tv('{0} / {1}'),
        },
      ]);
    });

    it('background shorthand: color image position', () => {
      const src = tagged`background: ${'#fff'} ${'url(/x.png)'} ${'center'};`;
      expect(ensureAst(src)).toEqual([
        {
          dyn: true,
          kind: NodeKind.Decl,
          prop: 'background',
          value: tv('{0} {1} {2}'),
        },
      ]);
    });

    it('transform with multiple function calls', () => {
      const src = tagged`transform: translate(${'10px'}, ${'20px'}) rotate(${'45deg'});`;
      expect(ensureAst(src)).toEqual([
        {
          dyn: true,
          kind: NodeKind.Decl,
          prop: 'transform',
          value: tv('translate({0}, {1}) rotate({2})'),
        },
      ]);
    });

    it('calc with two operand slots', () => {
      const src = tagged`width: calc(${'100%'} - ${'2rem'});`;
      expect(ensureAst(src)).toEqual([
        {
          dyn: true,
          kind: NodeKind.Decl,
          prop: 'width',
          value: tv('calc({0} - {1})'),
        },
      ]);
    });

    it('clamp with three slots', () => {
      const src = tagged`font-size: clamp(${'14px'}, ${'2vw'}, ${'24px'});`;
      expect(ensureAst(src)).toEqual([
        {
          dyn: true,
          kind: NodeKind.Decl,
          prop: 'font-size',
          value: tv('clamp({0}, {1}, {2})'),
        },
      ]);
    });

    it('linear-gradient with direction and color stops', () => {
      const src = tagged`background: linear-gradient(${'to right'}, ${'red'}, ${'blue'});`;
      expect(ensureAst(src)).toEqual([
        {
          dyn: true,
          kind: NodeKind.Decl,
          prop: 'background',
          value: tv('linear-gradient({0}, {1}, {2})'),
        },
      ]);
    });

    it('color-mix with slots in arms', () => {
      const src = tagged`color: color-mix(in srgb, ${'red'} 50%, ${'blue'});`;
      expect(ensureAst(src)).toEqual([
        {
          dyn: true,
          kind: NodeKind.Decl,
          prop: 'color',
          value: tv('color-mix(in srgb, {0} 50%, {1})'),
        },
      ]);
    });

    it('multiple decls with multi-slot values do not cross-contaminate', () => {
      const src = tagged`padding: ${'8px'} ${'16px'}; margin: ${'4px'} ${'8px'};`;
      expect(ensureAst(src)).toEqual([
        { dyn: true, kind: NodeKind.Decl, prop: 'padding', value: tv('{0} {1}') },
        { dyn: true, kind: NodeKind.Decl, prop: 'margin', value: tv('{2} {3}') },
      ]);
    });
  });

  describe('selector-position interpolations', () => {
    it('embeds sentinel inside a selector that ends in `{`', () => {
      const otherComponent = { sentinel: true };
      const src = tagged`${otherComponent} & { color: red; }`;
      // Selector text contains `{0} &`; the sentinel passes through and the
      // compiler resolves it at fill time. No Interpolation node.
      expect(ensureAst(src)).toEqual([
        {
          dyn: true,
          kind: NodeKind.Rule,
          selectors: [tv('{0} &')],
          children: [{ kind: NodeKind.Decl, prop: 'color', value: 'red' }],
        },
      ]);
      expect(src.interpolations).toEqual([otherComponent]);
    });

    it('embeds sentinel inside an attribute selector', () => {
      const src = tagged`&[${'aria-pressed'}='true'] { color: red; }`;
      expect(ensureAst(src)).toEqual([
        {
          dyn: true,
          kind: NodeKind.Rule,
          selectors: [tv(`&[{0}='true']`)],
          children: [{ kind: NodeKind.Decl, prop: 'color', value: 'red' }],
        },
      ]);
    });

    it('embeds sentinel when slot prefix terminates a statement and suffix starts a selector', () => {
      // A slot whose prefix ends in `;` (statement terminator) but whose suffix starts
      // with a selector-continuation char is embedded, because the slot is a selector
      // prefix (`${Foo} & { ... }`), not a block-level interpolation. Otherwise the rule's
      // selector collapses to `&` and the descendant prefix evaporates.
      const otherComponent = { sentinel: true };
      const src = tagged`color: green; ${otherComponent} & { color: red; }`;
      expect(ensureAst(src)).toEqual([
        { kind: NodeKind.Decl, prop: 'color', value: 'green' },
        {
          dyn: true,
          kind: NodeKind.Rule,
          selectors: [tv('{0} &')],
          children: [{ kind: NodeKind.Decl, prop: 'color', value: 'red' }],
        },
      ]);
    });

    it('embeds sentinel for the `${Foo} > &` child-combinator form after `;`', () => {
      const otherComponent = { sentinel: true };
      const src = tagged`color: green; ${otherComponent} > & { color: red; }`;
      expect(ensureAst(src)).toEqual([
        { kind: NodeKind.Decl, prop: 'color', value: 'green' },
        {
          dyn: true,
          kind: NodeKind.Rule,
          selectors: [tv('{0} > &')],
          children: [{ kind: NodeKind.Decl, prop: 'color', value: 'red' }],
        },
      ]);
    });

    it('embeds sentinel for the `${Foo} { ... }` selector-only form after `;`', () => {
      const otherComponent = { sentinel: true };
      const src = tagged`color: green; ${otherComponent} { color: red; }`;
      expect(ensureAst(src)).toEqual([
        { kind: NodeKind.Decl, prop: 'color', value: 'green' },
        {
          dyn: true,
          kind: NodeKind.Rule,
          selectors: [tv('{0}')],
          children: [{ kind: NodeKind.Decl, prop: 'color', value: 'red' }],
        },
      ]);
    });
  });

  describe('block-position interpolations', () => {
    it('emits Interpolation node when slot follows `;`', () => {
      const fn = () => 'background: blue;';
      const src = tagged`color: red; ${fn} margin: 0;`;
      expect(ensureAst(src)).toEqual([
        { kind: NodeKind.Decl, prop: 'color', value: 'red' },
        { dyn: true, kind: NodeKind.Interpolation, index: 0 },
        { kind: NodeKind.Decl, prop: 'margin', value: '0' },
      ]);
      expect(src.interpolations).toEqual([fn]);
    });

    it('emits Interpolation node when slot is the entire template', () => {
      const fn = () => 'color: red;';
      const src = tagged`${fn}`;
      expect(ensureAst(src)).toEqual([{ dyn: true, kind: NodeKind.Interpolation, index: 0 }]);
      expect(src.interpolations).toEqual([fn]);
    });

    it('emits Interpolation nodes for slots that follow `{`', () => {
      const fn = () => 'color: red;';
      const src = tagged`& { ${fn} }`;
      expect(ensureAst(src)).toEqual([
        {
          dyn: true,
          kind: NodeKind.Rule,
          selectors: ['&'],
          children: [{ dyn: true, kind: NodeKind.Interpolation, index: 0 }],
        },
      ]);
    });

    it('emits Interpolation nodes for slots that follow `}`', () => {
      const fn = () => 'margin: 0;';
      const src = tagged`& { color: red; } ${fn}`;
      expect(ensureAst(src)).toEqual([
        {
          kind: NodeKind.Rule,
          selectors: ['&'],
          children: [{ kind: NodeKind.Decl, prop: 'color', value: 'red' }],
        },
        { dyn: true, kind: NodeKind.Interpolation, index: 0 },
      ]);
    });
  });

  describe('mixed interpolations', () => {
    it('disambiguates value vs block in the same template', () => {
      const fn = () => 'background: blue;';
      const src = tagged`color: ${'red'}; ${fn} margin: 0;`;
      expect(ensureAst(src)).toEqual([
        { dyn: true, kind: NodeKind.Decl, prop: 'color', value: tv('{0}') },
        { dyn: true, kind: NodeKind.Interpolation, index: 1 },
        { kind: NodeKind.Decl, prop: 'margin', value: '0' },
      ]);
      expect(src.interpolations).toEqual(['red', fn]);
    });

    it('treats consecutive standalone slots as siblings', () => {
      const a = () => 'color: red;';
      const b = () => 'background: blue;';
      const src = tagged`${a} ${b}`;
      expect(ensureAst(src)).toEqual([
        { dyn: true, kind: NodeKind.Interpolation, index: 0 },
        { dyn: true, kind: NodeKind.Interpolation, index: 1 },
      ]);
    });
  });

  describe('single-pass classification', () => {
    const STANDALONE = InterpolationKind.Standalone;
    const MASK = InterpolationKind.Mask;

    it('packs the standalone flag into the kind of a block-position slot', () => {
      const fn = () => 'background: blue;';
      const src = tagged`color: ${'red'}; ${fn} margin: ${10}px; ${css`top: 0;`}`;
      expect(src.kinds.map(kind => kind & MASK)).toEqual([
        InterpolationKind.Static,
        InterpolationKind.StatelessFn,
        InterpolationKind.Static,
        InterpolationKind.Fragment,
      ]);
      expect(src.kinds.map(kind => (kind & STANDALONE) !== 0)).toEqual([false, true, false, true]);
    });

    it('keeps the staticValues of a slot parallel to kinds', () => {
      const src = tagged`padding: ${1}px ${'2px'}; ${() => ''}`;
      expect(src.staticValues).toEqual(['1', '2px', '']);
      expect(src.kinds).toHaveLength(3);
    });

    it('shares one empty kinds and staticValues array across templates with no slots', () => {
      const first = parseSource(['color: red;'], []);
      const second = parseSource(['top: 0;'], []);
      expect(first.kinds).toEqual([]);
      expect(first.staticValues).toEqual([]);
      expect(second.kinds).toBe(first.kinds);
      expect(second.staticValues).toBe(first.staticValues);
    });

    it('keeps a slot inside a string or parentheses embedded', () => {
      const src = tagged`content: "${'a'};"; width: calc(${1}px; ${2}px);`;
      expect(src.kinds.map(kind => kind & STANDALONE)).toEqual([0, 0, 0]);
    });

    it('reads a shallow-frozen css product without throwing on first getSource()', () => {
      const rules = Object.freeze(css`color: red;`);
      const src = getSource(rules);
      expect(src && ensureAst(src)).toEqual([{ kind: NodeKind.Decl, prop: 'color', value: 'red' }]);
    });

    it('classifies bigint slots statically with stringified values', () => {
      const src = tagged`z-index: ${10n};`;
      expect(src.kinds).toEqual([InterpolationKind.Static]);
      expect(src.staticValues).toEqual(['10']);
    });
  });

  describe('cssWithInterpolations RuleSet contract', () => {
    it('preserves flattened array shape and attached Source across 0-slot, 1-slot, and nested inputs', () => {
      const empty = css``;
      expect([...empty]).toEqual([]);
      const emptySrc = getSource(empty);
      expect(emptySrc && ensureAst(emptySrc)).toEqual([]);

      const plain = css`color: red;`;
      expect([...plain]).toEqual(['color: red;']);
      const plainSrc = getSource(plain);
      expect(plainSrc && ensureAst(plainSrc)).toEqual([
        { kind: NodeKind.Decl, prop: 'color', value: 'red' },
      ]);

      const fn = () => 'blue';
      const single = css`color: ${fn};`;
      expect([...single]).toEqual(['color: ', fn, ';']);
      expect(getSource(single)?.interpolations).toEqual([fn]);

      const child = css`margin: 0;`;
      const nested = cssWithInterpolations(
        ['a: ', '; ', ''],
        [['1px', false, null, undefined, '', ['2px']], child]
      );
      expect([...nested]).toEqual(['a: ', '1px', '2px', '; ', child]);
      expect(getSource(nested)).toBeDefined();
    });
  });
});
