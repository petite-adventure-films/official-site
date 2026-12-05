import { publicationTarget } from './publication-target';

export type TriggerEnvironment = {
  PUBLICATION_TARGET?: string;
  STAGING_DEPLOY_HOOK?: string;
  MIGRATION_ACTIONS_TOKEN?: string;
};

// Neither repository, workflow nor ref is caller-controlled.
export function publicationTrigger(env: TriggerEnvironment): Request | null {
  publicationTarget(env.PUBLICATION_TARGET);
  if (env.PUBLICATION_TARGET === 'migration') {
    if (!env.MIGRATION_ACTIONS_TOKEN) return null;
    return new Request('https://api.github.com/repos/petite-adventure-films/official-site/actions/workflows/migration-publication.yml/dispatches', {
      method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(15_000),
      headers: { Authorization: `Bearer ${env.MIGRATION_ACTIONS_TOKEN}`, Accept: 'application/vnd.github+json',
        'Content-Type': 'application/json', 'X-GitHub-Api-Version': '2022-11-28', 'User-Agent': 'paf-migration-publication' },
      body: JSON.stringify({ ref: 'version-4' }),
    });
  }
  const hook = env.STAGING_DEPLOY_HOOK;
  if (!hook || !/^https:\/\/api\.cloudflare\.com\/client\/v4\/workers\/builds\/deploy_hooks\/[a-zA-Z0-9_-]+$/.test(hook)) return null;
  return new Request(hook, { method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(15_000) });
}
