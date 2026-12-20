import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { test } from 'node:test';

// Resolve through the real Astro -> SVGO dependency, including pnpm overrides.
const fromAstro = createRequire(import.meta.resolve('astro'));
const { optimize } = fromAstro('svgo');

test('SVGO preserves selector matching and inlines styles with css-what 8', () => {
  const svg = '<svg xmlns="http://www.w3.org/2000/svg"><style>g > rect.mark[data-kind="film"] { fill: red } circle:not(.muted) { stroke: blue }</style><g><rect class="mark" data-kind="film" width="10" height="10"/><rect width="5" height="5"/></g><circle r="2"/></svg>';
  const result = optimize(svg, { plugins: ['inlineStyles'] });
  assert.match(result.data, /<rect[^>]*style="fill:red"/);
  assert.match(result.data, /<circle[^>]*style="stroke:blue"/);
  assert.match(result.data, /<rect width="5" height="5"\s*\/>/);
  assert.doesNotMatch(result.data, /<style/);
});
