import { Buffer } from 'node:buffer';

export interface MailEnv {
  GOOGLE_CLIENT_ID: string;
  GOOGLE_CLIENT_SECRET: string;
  GOOGLE_REFRESH_TOKEN: string;
  MAIL_FROM: string;
  DELIVERY_DB: {
    prepare(sql: string): {
      bind(id: string): {
        run(): Promise<{ meta: { changes: number } }>;
        first(): Promise<{ state: string } | null>;
      };
    };
  };
}
export type Letter = { to: string; reply: string; subject: string; body: string };
export function address(value: string) {
  return (
    typeof value === 'string' &&
    value.length <= 254 &&
    /^[a-z0-9_+.!%'-]+@[a-z0-9.-]+\.[a-z]{2,}$/i.test(value)
  );
}
export function encodeLetter(from: string, letter: Letter) {
  if (![from, letter.to, letter.reply].every(address)) throw new Error('Invalid address');
  const base64 = (s: string) => Buffer.from(s).toString('base64');
  const mime = [
    'From: ' + from,
    'To: ' + letter.to,
    'Reply-To: ' + letter.reply,
    'Subject: =?UTF-8?B?' + base64(letter.subject) + '?=',
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset=UTF-8',
    'Content-Transfer-Encoding: base64',
    '',
    base64(letter.body)
      .match(/.{1,76}/g)
      ?.join('\r\n'),
  ].join('\r\n');
  return Buffer.from(mime).toString('base64url');
}

export async function deliver(env: MailEnv, id: string, letter: Letter) {
  const query = (sql: string) => env.DELIVERY_DB.prepare(sql).bind(id);
  const current = await query('SELECT state FROM deliveries WHERE id=?').first();
  if (current) return current.state === 'sent';
  const raw = encodeLetter(env.MAIL_FROM, letter);
  const token = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    body: new URLSearchParams({
      client_id: env.GOOGLE_CLIENT_ID,
      client_secret: env.GOOGLE_CLIENT_SECRET,
      refresh_token: env.GOOGLE_REFRESH_TOKEN,
      grant_type: 'refresh_token',
    }),
  });
  if (!token.ok) return false;
  const { access_token } = (await token.json()) as { access_token?: string };
  if (!access_token) return false;
  const claim = await query(
    "INSERT INTO deliveries(id,state) VALUES(?,'pending') ON CONFLICT(id) DO NOTHING",
  ).run();
  if (!claim.meta.changes) return false;
  // A lost response may mean Gmail accepted the message. Leave pending for reconciliation.
  const response = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/messages/send', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + access_token, 'Content-Type': 'application/json' },
    body: JSON.stringify({ raw }),
  });
  if (!response.ok) {
    if ([400, 401, 403, 429].includes(response.status))
      await query("DELETE FROM deliveries WHERE id=? AND state='pending'").run();
    return false;
  }
  const result = await query(
    "UPDATE deliveries SET state='sent' WHERE id=? AND state='pending'",
  ).run();
  return result.meta.changes === 1;
}
