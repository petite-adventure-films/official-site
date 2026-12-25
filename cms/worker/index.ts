import { publicationTrigger } from './services/publication-trigger';
import { publicationTarget } from './services/publication-target';
import { HostedStaging } from './services/hosted-staging';
import { CloudflareStagingPublication, stagingCmsOrigin, stagingRunner } from './adapters/cloudflare-staging-publication';
import { authenticate, type AuthConfig } from './auth';
import { handleAuthenticated, errorResponse, secureResponse, type AppEnvironment } from './app';
export default {
  async fetch(request: Request, env: Partial<AuthConfig> & AppEnvironment & {
    PUBLICATION_TARGET?: string;
    STAGING_HOSTED_PUBLICATION?: string;
    MIGRATION_ENGLISH?: string;
    MIGRATION_INCREMENTAL_PUBLICATION?: string;
    STAGING_DEPLOY_HOOK?: string;
    MIGRATION_ACTIONS_TOKEN?: string;
    PRODUCTION_ACTIONS_TOKEN?: string;
    PRODUCTION_PUBLICATION?: string;
    STAGING_RUNNER_URL?: string;
    STAGING_RUNNER_SECRET?: string;
    STAGING_SITE_ACCESS_ID?: string;
    STAGING_SITE_ACCESS_SECRET?: string;
    MEDIA_ACCOUNT_ID?: string; MEDIA_BUCKET_NAME?: string; MEDIA_ACCESS_KEY_ID?: string; MEDIA_SECRET_ACCESS_KEY?: string;
  } = {}): Promise<Response> {
    try {
      const actor = await authenticate(request, env);
      const signing = env.MEDIA_ACCOUNT_ID && env.MEDIA_BUCKET_NAME && env.MEDIA_ACCESS_KEY_ID && env.MEDIA_SECRET_ACCESS_KEY ? {
        accountId: env.MEDIA_ACCOUNT_ID, bucket: env.MEDIA_BUCKET_NAME, accessKeyId: env.MEDIA_ACCESS_KEY_ID, secretAccessKey: env.MEDIA_SECRET_ACCESS_KEY,
      } : undefined;
      const access = env.STAGING_SITE_ACCESS_ID && env.STAGING_SITE_ACCESS_SECRET ?
        { id: env.STAGING_SITE_ACCESS_ID, secret: env.STAGING_SITE_ACCESS_SECRET } : undefined;
      // Keep production editing independent of both non-production publication runners.
      if (env.PUBLICATION_TARGET === 'production') {
        if (signing && (signing.bucket !== 'paf-cms-production-media' ||
          signing.accountId !== '53b7ac20e59cefa91e5b88831768a248')) {
          return secureResponse(Response.json({ error: 'invalid_media_target' }, { status: 503 }));
        }
        const publication = env.CMS_ORIGIN === 'https://cms.petiteadventurefilms.com' &&
          env.DB && env.MEDIA && publicationTrigger(env)
          ? new HostedStaging({ PUBLICATION_TARGET: 'production', DB: env.DB, MEDIA: env.MEDIA,
              PRODUCTION_PUBLICATION: env.PRODUCTION_PUBLICATION, PRODUCTION_ACTIONS_TOKEN: env.PRODUCTION_ACTIONS_TOKEN }).productionAdapter()
          : undefined;
        return secureResponse(await handleAuthenticated(request, {
          PUBLICATION: publication,
          DB: env.DB, ASSETS: env.ASSETS, MEDIA: env.MEDIA, LOCAL_MEDIA: false, MEDIA_SIGNING: signing,
        }, actor, env.CMS_ORIGIN!));
      }
      const target = publicationTarget(env.PUBLICATION_TARGET);
      if (env.PUBLICATION_TARGET === 'migration' && env.CMS_ORIGIN === target.cmsOrigin && env.DB && env.ASSETS && env.MIGRATION_ENGLISH === 'true') {
        const { MigrationEnglish } = await import('./adapters/migration-english');
        const english = new MigrationEnglish(env.DB, env.ASSETS);
        if (new URL(request.url).pathname.startsWith('/en/')) return secureResponse(await english.page(request));
        env = { ...env, ENGLISH_DRAFTS: true, ENGLISH_PUBLICATION: english };
      }
      const temporaryRunner = target.cmsOrigin === stagingCmsOrigin && env.CMS_ORIGIN === stagingCmsOrigin && env.STAGING_RUNNER_URL && env.STAGING_RUNNER_SECRET && access ?
        stagingRunner(env.STAGING_RUNNER_URL, env.STAGING_RUNNER_SECRET) : null;
      const runner = env.CMS_ORIGIN === target.cmsOrigin && env.STAGING_HOSTED_PUBLICATION === 'true' && env.DB && env.MEDIA && access && publicationTrigger(env)
        ? new HostedStaging({ ...env, DB: env.DB, MEDIA: env.MEDIA }) : temporaryRunner;
      const publication = runner && access && env.DB && env.MEDIA ?
        new CloudflareStagingPublication(env.DB, env.MEDIA, runner, access, undefined, env.PUBLICATION_TARGET,
          env.PUBLICATION_TARGET === 'migration' && env.MIGRATION_INCREMENTAL_PUBLICATION === 'true') : undefined;
      return secureResponse(await handleAuthenticated(request, { ...env, PUBLICATION: publication, LOCAL_MEDIA: false, MEDIA_SIGNING: signing }, actor, env.CMS_ORIGIN!));
    } catch (error) { return secureResponse(errorResponse(error)); }
  },
};
