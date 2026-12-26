// Only exercises the local preview Worker. No AI requests and no remote bindings.
import { randomUUID } from 'node:crypto';
const origin = 'http://127.0.0.1:8788';
const session = await (
  await fetch(origin + '/api/session', { redirect: 'error' })
).json();
if (session.user?.id !== 'local-editor') throw Error('Local preview only');
const id = randomUUID();
const slug = 'video-workshop-' + id.slice(0, 8);
let version = 0;
async function send(action, body) {
  const response = await fetch(origin + '/api/editions/' + id, {
    method: 'POST',
    redirect: 'error',
    headers: { 'content-type': 'application/json', origin },
    body: JSON.stringify({ action, version, operation: randomUUID(), ...body }),
  });
  const result = await response.json();
  if (!response.ok) throw Error(result.error);
  version = result.version;
  return result;
}
function copy(title, lines) {
  return {
    title,
    body: {
      schemaVersion: 2,
      doc: {
        type: 'doc',
        content: lines.map((line) => ({
          type: 'paragraph',
          content: [{ type: 'text', text: line }],
        })),
      },
    },
  };
}
const fields = {
  slug,
  categoryId: '2879',
  isRecommended: false,
  isWorkshopReport: false,
  filmTagIds: [],
  eventTagIds: [],
};
const ja = copy('映像ワークショップのお知らせ', [
  '映像づくりが初めての方も、撮影から編集まで少しずつ学べる講座です。',
  '短い作品の構成を考え、実際に撮影・編集してみましょう。',
  '日程とお申し込み方法は、案内をご覧ください。',
]);
const en = copy('Video Workshop', [
  'New to filmmaking? We will guide you through filming and editing, one step at a time.',
  'Plan a short film, shoot your footage and edit it together.',
]);
await send('save', { draft: { ja, en, fields } });
await send('publish', { selected: ['ja', 'en'] });
const draft = {
  ja: copy('映像ワークショップのご案内', [
    '短いドキュメンタリーを一緒に作りましょう。',
    '撮影から編集まで、初めての方も参加できます。',
  ]),
  en: copy('Video Workshop', [
    'Join us for a hands-on introduction to documentary filmmaking.',
  ]),
  fields: { ...fields, categoryId: '2631' },
};
await send('save', { draft });
console.log(origin + '/cms/blog/' + id + '/edit');
console.log(origin + '/en/' + slug + '/');
