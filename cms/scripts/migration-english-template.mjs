// Only the Access-protected migration CMS uses this empty Astro article shell.
import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
const site = fileURLToPath(new URL('../../site/', import.meta.url));
const dir = await mkdtemp(join(tmpdir(), 'migration-template-'));
try {
  const out = join(dir, 'out');
  const blogs = join(dir, 'blogs.json'),
    events = join(dir, 'events.json');
  await writeFile(
    events,
    JSON.stringify({
      schemaVersion: 'cms-events/v1',
      events: [],
      filmTags: [],
      eventTags: [],
    }),
  );
  await writeFile(
    blogs,
    JSON.stringify({
      blogs: [
        {
          path: '/cms-preview/',
          publishedAt: '2020-01-02T00:00:00Z',
          content: {
            slug: 'cms-preview',
            title: 'PAFEN_TITLE',
            categoryId: null,
            filmTagIds: [],
            eventTagIds: [],
            isRecommended: false,
            isWorkshopReport: false,
            body: {
              schemaVersion: 2,
              doc: {
                type: 'doc',
                content: [
                  {
                    type: 'paragraph',
                    content: [{ type: 'text', text: 'PAFEN_BODY' }],
                  },
                ],
              },
            },
          },
        },
      ],
      assets: [],
      preview: {
        title: 'PAFEN_TITLE',
        publishedAt: '2020-01-02T00:00:00Z',
        body: {
          doc: {
            type: 'doc',
            content: [
              {
                type: 'paragraph',
                content: [{ type: 'text', text: 'PAFEN_BODY' }],
              },
            ],
          },
        },
      },
    }),
  );
  execFileSync(
    process.execPath,
    ['node_modules/astro/bin/astro.mjs', 'build', '--outDir', out],
    {
      cwd: site,
      env: {
        ...process.env,
        CMS_LOCAL_ENGLISH: '1',
        CMS_RELEASE_SNAPSHOT: events,
        CMS_BLOG_RELEASE_SNAPSHOT: blogs,
        CMS_SITE_ORIGIN:
          'https://paf-cms-migration.petiteadventurefilms2.workers.dev',
        TZ: 'Asia/Tokyo',
      },
    },
  );
  for (const [lang, dir] of [
    ['english', 'en'],
    ['japanese', ''],
  ]) {
    let html = await readFile(join(out, dir, 'cms-preview/index.html'), 'utf8');
    for (const [tag, file] of html.matchAll(
      /<link[^>]*href="\/(_astro\/[a-z0-9._-]+\.css)"[^>]*>/gi,
    )) {
      const css = await readFile(join(out, file), 'utf8');
      html = html.replace(tag, () => '<style>' + css + '</style>');
    }
    html = html
      .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '')
      .replace(/<link\b[^>]*>/gi, '')
      .replace(/<meta[^>]*PAFEN_BODY[^>]*>/gi, '')
      .replace('<p>PAFEN_BODY</p>', 'PAFEN_CONTENT')
      .replace(/<time\b[^>]*>[^<]*<\/time>/, 'PAFEN_TIME');
    for (const token of [
      'PAFEN_TITLE',
      'PAFEN_CONTENT',
      'PAFEN_TIME',
      '<style',
    ])
      if (!html.includes(token)) throw Error('Missing ' + token);
    await writeFile(
      new URL('../dist/' + lang + '-shell.txt', import.meta.url),
      html,
    );
  }
} finally {
  await rm(dir, { recursive: true, force: true });
}
