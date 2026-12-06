import {
  legacyMediaRedirect,
  type LegacyMediaEnvironment,
} from '../../cms/worker/legacy-media-redirect';
type Environment = LegacyMediaEnvironment & {
  ASSETS: { fetch(request: Request): Promise<Response> };
};
export default {
  async fetch(request: Request, env: Environment): Promise<Response> {
    if (new URL(request.url).pathname.startsWith('/wp/wp-content/uploads/'))
      return legacyMediaRedirect(request, env);
    return env.ASSETS.fetch(request);
  },
};
