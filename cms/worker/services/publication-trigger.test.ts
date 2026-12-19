import { expect, test } from 'vitest';
import { publicationTrigger } from './publication-trigger';

test('migration dispatch is fixed to the repository, workflow and integration branch', async () => {
  const request = publicationTrigger({ PUBLICATION_TARGET: 'migration', MIGRATION_ACTIONS_TOKEN: 'dedicated', STAGING_DEPLOY_HOOK: 'https://untrusted.invalid' })!;
  expect(request.url).toBe('https://api.github.com/repos/petite-adventure-films/official-site/actions/workflows/migration-publication.yml/dispatches');
  expect(request.method).toBe('POST');
  expect(request.redirect).toBe('manual');
  expect(request.headers.get('Authorization')).toBe('Bearer dedicated');
  expect(await request.json()).toEqual({ ref: 'version-4' });
});
test('missing migration credential cannot fall back to the staging hook', () => {
  expect(publicationTrigger({ PUBLICATION_TARGET: 'migration', STAGING_DEPLOY_HOOK: 'https://api.cloudflare.com/client/v4/workers/builds/deploy_hooks/staging' })).toBeNull();
});
test('staging retains its hook and never receives the GitHub credential', () => {
  const url = 'https://api.cloudflare.com/client/v4/workers/builds/deploy_hooks/staging';
  for (const target of [undefined, 'staging']) {
    const request = publicationTrigger({ PUBLICATION_TARGET: target, STAGING_DEPLOY_HOOK: url, MIGRATION_ACTIONS_TOKEN: 'unused' })!;
    expect(request.url).toBe(url);
    expect(request.headers.has('Authorization')).toBe(false);
  }
  expect(publicationTrigger({ STAGING_DEPLOY_HOOK: 'https://untrusted.invalid' })).toBeNull();
  expect(() => publicationTrigger({ PUBLICATION_TARGET: 'unknown' })).toThrow();
});
test('production never falls back to migration credentials or staging hooks', () => {
  const e = { PUBLICATION_TARGET:'production', MIGRATION_ACTIONS_TOKEN:'migration',
    STAGING_DEPLOY_HOOK:'https://api.cloudflare.com/client/v4/workers/builds/deploy_hooks/staging' };
  expect(publicationTrigger({...e,PRODUCTION_PUBLICATION:'enabled'})).toBeNull();
  expect(publicationTrigger({...e,PRODUCTION_ACTIONS_TOKEN:'production'})).toBeNull();
});
