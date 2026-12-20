import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, test, vi } from 'vitest';
import { releasedCmsBlogs } from './released-cms-blogs';
import { emptyBlogDraft } from '../../../cms/src/features/blog/draft';
import snapshot from '../../data/wordpress-export.json';
let directory: string | undefined;
afterEach(async () => {
  vi.unstubAllEnvs();
  if (directory) await rm(directory, { recursive: true, force: true });
});
async function release(overrides = {}, duplicate = false) {
  const source = snapshot.content.blogs.find((post) => post.id === 18053);
  if (!source) throw new Error('missing_fixture');
  const entry = {
    path: '/moved/',
    publishedAt: source.published,
    content: {
      ...emptyBlogDraft(),
      slug: 'moved',
      title: source.title,
      categoryId: '2879',
    },
    legacy: {
      id: source.id,
      slug: source.name,
      publishedAt: source.published,
      ...overrides,
    },
  };
  directory = await mkdtemp(join(tmpdir(), 'paf-legacy-render-'));
  const file = join(directory, 'blogs.json');
  await writeFile(
    file,
    JSON.stringify({ blogs: duplicate ? [entry, entry] : [entry], assets: [] }),
  );
  vi.stubEnv('CMS_BLOG_RELEASE_SNAPSHOT', file);
}
test('a verified legacy source can use a new canonical URL while keeping its old date', async () => {
  await release();
  expect(await releasedCmsBlogs()).toMatchObject([
    { slug: 'moved', legacySourceId: 18053, published: '2026/07/02' },
  ]);
});
test.each([{ id: 999999 }, { slug: 'unrelated' }, { publishedAt: '2026/11/22' }])(
  'rejects a mismatched legacy claim %j',
  async (bad) => {
    await release(bad);
    await expect(releasedCmsBlogs()).rejects.toThrow('invalid_legacy_blog_release');
  },
);
test('rejects two released articles claiming the same legacy source', async () => {
  await release({}, true);
  await expect(releasedCmsBlogs()).rejects.toThrow('invalid_legacy_blog_release');
});

test('renders discretionary breaks in place without inserting forced breaks or spaces', async () => {
  await release();
  const { readCmsRelease } = await import('./released-cms-blogs');
  const { render } = await readCmsRelease();
  expect(
    render({
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          content: [
            { type: 'text', text: 'before' },
            { type: 'wordBreak' },
            { type: 'text', text: 'after' },
          ],
        },
      ],
    }),
  ).toBe('<p>before<wbr>after</p>');
});

test('retains link target and title while escaping attributes and adding safe rel', async () => {
  await release();
  const { readCmsRelease } = await import('./released-cms-blogs');
  const { render } = await readCmsRelease();
  const link = (attrs: Record<string, unknown>) =>
    render({ type: 'text', text: '<案内>', marks: [{ type: 'link', attrs }] });
  expect(
    link({
      href: 'https://example.com/?a=1&b=2',
      target: '_blank',
      title: '資料 "案内"',
    }),
  ).toBe(
    '<a href="https://example.com/?a=1&amp;b=2" target="_blank" rel="noopener noreferrer" title="資料 &quot;案内&quot;">&lt;案内&gt;</a>',
  );
  expect(link({ href: 'https://example.com/', target: '_self' })).toBe(
    '<a href="https://example.com/" target="_self">&lt;案内&gt;</a>',
  );
  expect(link({ href: 'mailto:info@example.com' })).toBe(
    '<a href="mailto:info@example.com">&lt;案内&gt;</a>',
  );
});

test.each([
  { href: 'javascript:alert(1)' },
  { href: 'https://user:secret@example.com/' },
  { href: 'https://example.com/\n' },
  { href: '/unverified-relative/' },
  { href: 'https://example.com/', target: 'unexpected-window' },
  { href: 'https://example.com/', title: { unsafe: true } },
])(
  'rejects invalid released link attributes instead of silently changing a link: %j',
  async (attrs) => {
    await release();
    const { readCmsRelease } = await import('./released-cms-blogs');
    const { render } = await readCmsRelease();
    expect(() => render({ type: 'text', text: '案内', marks: [{ type: 'link', attrs }] })).toThrow(
      'invalid_blog_release_link',
    );
  },
);

test('emits only allowed link attributes and preserves escaped text and nested formatting', async () => {
  await release();
  const { readCmsRelease } = await import('./released-cms-blogs');
  const { render } = await readCmsRelease();
  expect(
    render({
      type: 'text',
      text: '本文',
      marks: [
        { type: 'bold' },
        {
          type: 'link',
          attrs: {
            href: 'https://example.com/',
            target: '_blank',
            title: '',
            rel: 'opener',
            onclick: 'alert(1)',
            'data-href': 'https://other.example/',
          },
        },
      ],
    }),
  ).toBe(
    '<a href="https://example.com/" target="_blank" rel="noopener noreferrer" title=""><strong>本文</strong></a>',
  );
});

test('blog and the three article types use the same preserved link output', async () => {
  await release();
  const file = process.env.CMS_BLOG_RELEASE_SNAPSHOT;
  if (!file) throw new Error('missing_test_release');
  const data = JSON.parse(await readFile(file, 'utf8')) as {
    blogs: { content: { body: unknown } }[];
    articles: unknown[];
  };
  const body = {
    schemaVersion: 2,
    doc: {
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          content: [
            {
              type: 'text',
              text: '案内',
              marks: [
                {
                  type: 'link',
                  attrs: {
                    href: 'https://example.com/',
                    target: '_blank',
                    title: '説明',
                  },
                },
              ],
            },
          ],
        },
      ],
    },
  };
  data.blogs[0].content.body = body;
  data.articles = ['news', 'pressCoverage', 'video'].map((type) => ({
    type,
    path: `/${type}/#cms-sample`,
    publishedAt: '2026/11/22',
    content: { ...emptyBlogDraft(), body, articleBody: body },
  }));
  await writeFile(file, JSON.stringify(data));
  const expected =
    '<p><a href="https://example.com/" target="_blank" rel="noopener noreferrer" title="説明">案内</a></p>';
  expect((await releasedCmsBlogs())[0].content).toBe(expected);
  const { releasedCmsArticles } = await import('./released-cms-articles');
  for (const type of ['news', 'pressCoverage', 'video'] as const) {
    const articles = await releasedCmsArticles(type);
    expect(articles[0].content).toBe(expected);
    expect(articles[0].article_contents).toBe(expected);
  }
});

test('renders only validated video URLs and preserves Vimeo access parameters, dimensions and titles', async () => {
  await release();
  const { readCmsRelease } = await import('./released-cms-blogs');
  const { render } = await readCmsRelease();
  const attrs = {
    provider: 'vimeo',
    videoId: '50026595',
    sourceUrl: 'https://player.vimeo.com/video/50026595?h=abcdef1234',
    width: 640,
    height: 512,
    title: '資料 "動画"',
  };
  const html = render({ type: 'externalVideo', attrs });
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const iframe = doc.querySelector('iframe');
  expect(iframe?.getAttribute('src')).toBe(attrs.sourceUrl);
  expect(iframe?.getAttribute('width')).toBe('640');
  expect(iframe?.getAttribute('height')).toBe('512');
  expect(iframe?.getAttribute('title')).toBe(attrs.title);
  expect(doc.querySelector('div')?.style.aspectRatio).toBe('640/512');
  expect(() =>
    render({
      type: 'externalVideo',
      attrs: { ...attrs, videoId: 'different' },
    }),
  ).toThrow('invalid_blog_release_video');
  expect(() =>
    render({
      type: 'externalVideo',
      attrs: { ...attrs, sourceUrl: 'javascript:alert(1)' },
    }),
  ).toThrow('invalid_blog_release_video');
});

test('renders inline image attributes, responsive asset paths and attachment click target', async () => {
  const { createBodyRenderer } = await import('./released-cms-blogs');
  const render = createBodyRenderer((id) => `/__cms-media/${String(id)}.png`);
  const html = render({
    type: 'paragraph',
    content: [
      { type: 'text', text: '前' },
      {
        type: 'inlineAssetImage',
        attrs: {
          assetId: 'one',
          alt: '説明"',
          title: '写真',
          width: 200,
          height: 150,
          sources: [{ assetId: 'two', width: 400 }],
          sizes: '(max-width: 400px) 100vw, 400px',
        },
        marks: [
          {
            type: 'assetLink',
            attrs: {
              assetId: 'three',
              assetKind: 'image',
              target: '_blank',
              title: '拡大',
            },
          },
        ],
      },
      { type: 'text', text: '後' },
    ],
  });
  expect(html).toContain(
    '<p>前<a href="/__cms-media/three.png" target="_blank" title="拡大" rel="noopener noreferrer"><img',
  );
  expect(html).toContain('srcset="/__cms-media/two.png 400w"');
  expect(html).toContain('width="200" height="150"');
  expect(html).toContain('style="display:inline"');
  expect(html).toContain('alt="説明&quot;"');
  expect(html).toContain('</a>後</p>');
});

test('retains a named symbol, strong container and explicit video loading', async () => {
  const { createBodyRenderer } = await import('./released-cms-blogs');
  const render = createBodyRenderer();
  const html = render({
    type: 'paragraph',
    content: [
      {
        type: 'preservedStrong',
        content: [
          { type: 'text', text: '前' },
          {
            type: 'text',
            text: '中',
            marks: [
              {
                type: 'link',
                attrs: { href: 'https://example.org/', legacyBoundary: 1 },
              },
            ],
          },
          { type: 'text', text: '後' },
        ],
      },
      {
        type: 'preservedInline',
        attrs: { ariaLabel: '記号' },
        content: [{ type: 'text', text: '#' }],
      },
    ],
  });
  expect(html).toContain('<strong>前<a href="https://example.org/">中</a>後</strong>');
  expect(html).toContain('<span role="img" aria-label="記号">#</span>');
  expect(html).not.toContain('legacyBoundary');
  const video = render({
    type: 'externalVideo',
    attrs: {
      provider: 'youtube',
      videoId: 'abcdefghijk',
      sourceUrl: 'https://www.youtube.com/embed/abcdefghijk',
      loading: 'eager',
    },
  });
  expect(video.match(/loading=/g)).toHaveLength(1);
  expect(video).toContain('loading="eager"');
});

test.skipIf(!process.env.WP_COMBINED_REPORT)(
  'preserves actual public strong and adjacent-link boundaries in rendered HTML',
  async () => {
    const { createBodyRenderer } = await import('./released-cms-blogs');
    const file = process.env.WP_COMBINED_REPORT;
    if (!file) throw new Error('missing_combined_report');
    const report = JSON.parse(await readFile(file, 'utf8')) as {
      rows: {
        legacyId: number;
        source: { raw: { content: string } };
        candidate: { body: { doc: Parameters<ReturnType<typeof createBodyRenderer>>[0] } };
      }[];
    };
    for (const id of [18043, 4318]) {
      const row = report.rows.find((r: { legacyId: number }) => r.legacyId === id);
      if (!row) throw new Error('missing_public_fixture');
      const source = new DOMParser().parseFromString(row.source.raw.content, 'text/html');
      const output = new DOMParser().parseFromString(
        createBodyRenderer((id) => `/__cms-media/${String(id)}`)(row.candidate.body.doc),
        'text/html',
      );
      for (const selector of ['strong', 'a'])
        expect(output.querySelectorAll(selector).length).toBe(
          source.querySelectorAll(selector).length,
        );
    }
  },
);

test('retains link marks on explicit and discretionary breaks', async () => {
  const { createBodyRenderer } = await import('./released-cms-blogs');
  for (const [type, tag] of [
    ['hardBreak', 'br'],
    ['wordBreak', 'wbr'],
  ]) {
    expect(
      createBodyRenderer()({
        type,
        marks: [
          {
            type: 'link',
            attrs: { href: 'https://example.org/', legacyBoundary: 1 },
          },
        ],
      }),
    ).toBe(`<a href="https://example.org/"><${tag}></a>`);
  }
});

test('display WebP preserves the fallback URL, link and alt text', async () => {
  const { createBodyRenderer } = await import('./released-cms-blogs');
  const render = createBodyRenderer(id => '/' + String(id) + '.png', new Map([['a','/display.webp']]));
  const html = render({type:'doc',content:[{type:'assetImage',attrs:{assetId:'a',alt:'チラシ'},
    marks:[{type:'assetLink',attrs:{assetId:'a'}}]}]});
  expect(html).toContain('<a href="/a.png"><picture><source type="image/webp" srcset="/display.webp"><img src="/a.png" alt="チラシ"></picture></a>');
});

test('display images preserve explicit links and never add zoom links', async () => {
  const { createBodyRenderer } = await import('./released-cms-blogs');
  const render = createBodyRenderer(() => '/saved.webp', new Map([['a','/display.webp']]));
  const image = { type: 'assetImage', attrs: { assetId: 'a', alt: '上映会' } };
  expect(render(image)).toContain('<picture>');
  expect(render(image)).not.toContain('<a ');
  expect(createBodyRenderer(() => '/saved.webp')(image)).not.toContain('<a ');
  expect(render({ ...image, attrs: { assetId: 'a', alt: '' } })).not.toContain('<a ');
  const linked = render({ ...image, marks: [{ type: 'link', attrs: { href: 'https://example.com/' } }] });
  expect(linked).toContain('<a href="https://example.com/"><picture>');
  expect(linked.match(/<a /g)).toHaveLength(1);
});

test('empty press text leaves no article frame and keeps the introduction', async () => {
  await release();
  const file = process.env.CMS_BLOG_RELEASE_SNAPSHOT!;
  const data = JSON.parse(await readFile(file, 'utf8'));
  const { emptyArticleDraft } = await import('../../../cms/src/features/articles/draft');
  const content = emptyArticleDraft('pressCoverage');
  content.body.doc.content = [{ type: 'paragraph', content: [{ type: 'text', text: '紹介文' }] }];
  data.articles = [
    { type: 'pressCoverage', path: '/media/test/', publishedAt: '2026/12/19', content },
  ];
  await writeFile(file, JSON.stringify(data));
  const { releasedCmsArticles } = await import('./released-cms-articles');
  const [item] = await releasedCmsArticles('pressCoverage');
  expect(item.content).toBe('<p>紹介文</p>');
  expect(item.article_contents).toBe('');
});
