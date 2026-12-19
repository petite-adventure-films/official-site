import { pathToFileURL } from 'node:url';
import { publicationNotice } from './staging-diagnostics.mjs';

// Invoke only from the failure step, isolated from build and deployment credentials.
export async function sendPublicationEmail(env, request = fetch) {
  const { CMS_ALERT_TO: to, CMS_ALERT_FROM: from, CMS_ALERT_CLIENT_ID: client_id,
    CMS_ALERT_CLIENT_SECRET: client_secret, CMS_ALERT_REFRESH_TOKEN: refresh_token } = env;
  if (!to) return 'disabled';
  if (![to, from].every(s => typeof s === 'string' && s.length <= 254 &&
    /^[a-z0-9_+.!%'-]+@[a-z0-9.-]+\.[a-z]{2,}$/i.test(s)) || !client_id || !client_secret || !refresh_token)
    return 'invalid_config';
  try {
    const failure = JSON.parse(env.CMS_ALERT_FAILURE || '{}');
    if (['idle', 'succeeded'].includes(failure.status)) return 'skipped';
    const notice = publicationNotice(failure, env.GITHUB_RUN_ID);
    const base64 = text => Buffer.from(text).toString('base64');
    const mime = ['From: ' + from, 'To: ' + to,
      'Subject: =?UTF-8?B?' + base64('[PAF] ' + notice.split('\n')[0]) + '?=',
      'MIME-Version: 1.0', 'Content-Type: text/plain; charset=UTF-8', 'Content-Transfer-Encoding: base64',
      '', base64(notice).match(/.{1,76}/g).join('\r\n')].join('\r\n');
    const post = (url, body, headers) => request(url, {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(10000), body, headers,
    });
    const token = await post('https://oauth2.googleapis.com/token',
      new URLSearchParams({ client_id, client_secret, refresh_token, grant_type: 'refresh_token' }));
    if (!token.ok) return 'authorization_failed';
    const { access_token } = await token.json();
    if (!access_token) return 'authorization_failed';
    const response = await post('https://gmail.googleapis.com/gmail/v1/users/me/messages/send',
      JSON.stringify({ raw: Buffer.from(mime).toString('base64url') }),
      { Authorization: 'Bearer ' + access_token, 'Content-Type': 'application/json' });
    return response.ok ? 'accepted' : 'delivery_failed';
  } catch {
    // Never log credentials or provider errors, or automatically resend an ambiguous delivery.
    return 'unconfirmed';
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const result = await sendPublicationEmail(process.env);
  console.log('CMS alert: ' + result);
  if (!['accepted', 'skipped'].includes(result)) process.exitCode = 1;
}
