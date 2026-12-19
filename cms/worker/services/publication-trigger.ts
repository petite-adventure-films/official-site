import { publicationTarget } from './publication-target';

export type TriggerEnvironment = {
  PUBLICATION_TARGET?: string;
  STAGING_DEPLOY_HOOK?: string;
  MIGRATION_ACTIONS_TOKEN?: string;
  PRODUCTION_ACTIONS_TOKEN?: string;
  PRODUCTION_PUBLICATION?: string;
};

// Neither repository, workflow nor ref is caller-controlled.
export function publicationTrigger(env: TriggerEnvironment): Request | null {
  const production = env.PUBLICATION_TARGET === 'production';
  if (!production) publicationTarget(env.PUBLICATION_TARGET);
  if (production || env.PUBLICATION_TARGET === 'migration') {
    const token = production ? env.PRODUCTION_ACTIONS_TOKEN : env.MIGRATION_ACTIONS_TOKEN;
    if (!token || (production && env.PRODUCTION_PUBLICATION !== 'enabled')) return null;
    const workflow = production ? 'production-publication' : 'migration-publication';
    return new Request(`https://api.github.com/repos/petite-adventure-films/official-site/actions/workflows/${workflow}.yml/dispatches`, {
      method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(15_000),
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json',
        'Content-Type': 'application/json', 'X-GitHub-Api-Version': '2022-11-28', 'User-Agent': `paf-${workflow}` },
      body: JSON.stringify({ ref: 'version-4' }),
    });
  }
  const hook = env.STAGING_DEPLOY_HOOK;
  if (!hook || !/^https:\/\/api\.cloudflare\.com\/client\/v4\/workers\/builds\/deploy_hooks\/[a-zA-Z0-9_-]+$/.test(hook)) return null;
  return new Request(hook, { method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(15_000) });
}
