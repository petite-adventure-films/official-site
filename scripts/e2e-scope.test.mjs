import { test } from 'node:test';
import assert from 'node:assert/strict';
import { needsE2E, e2eTargets } from './e2e-scope.mjs';

test('CMS and public applications run only their relevant suites', () => {
  assert.deepEqual(e2eTargets(['cms/src/main.tsx']), ['cms']);
  assert.deepEqual(e2eTargets(['cms/worker/auth.ts']), ['cms']);
  assert.deepEqual(e2eTargets(['cms/migrations/0001.sql']), ['cms']);
  assert.deepEqual(e2eTargets(['cms/pnpm-lock.yaml']), ['cms']);
  assert.deepEqual(e2eTargets(['site/src/pages/index.astro']), ['site']);
  assert.deepEqual(e2eTargets(['packages/event-presentation/src/EventBody.tsx']), ['site', 'cms']);
  assert.deepEqual(e2eTargets(['scripts/e2e-scope.mjs']), ['site', 'cms']);
  assert.deepEqual(e2eTargets(['cms/README.md']), []);
});

test('documentation-only changes skip browser tests', () => {
  assert.equal(needsE2E(['docs/development-rules.md', 'specs/001/spec.md', 'AGENTS.md', '.gitignore', 'site/e2e/README.md', 'packages/content-schema/README.md']), false);
  assert.equal(needsE2E([]), false);
});

test('application inputs and test infrastructure trigger browser tests', () => {
  for (const file of ['site/src/pages/index.astro', 'site/src/content/article.md', 'site/public/readme.md', 'site/data/wordpress-export.json', 'site/worker/forms/checkout.ts', 'site/package.json', 'site/pnpm-lock.yaml', 'site/astro.config.mjs', 'site/playwright.config.ts', 'site/e2e/events.spec.ts', 'packages/content-schema/schemas/content.schema.json', 'lefthook.yml', '.github/workflows/astro-e2e.yml', 'scripts/e2e-scope.mjs']) {
    assert.equal(needsE2E(['docs/README.md', file]), true, file);
  }
});
