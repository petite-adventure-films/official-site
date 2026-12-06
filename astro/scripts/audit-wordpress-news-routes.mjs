import { createRequire } from 'node:module';
import { readFile, writeFile, mkdir, realpath } from 'node:fs/promises';
import { resolve, sep, dirname } from 'node:path';
import { createHash } from 'node:crypto';
const { JSDOM } = createRequire(import.meta.url)('jsdom');
const origin = 'https://www.petiteadventurefilms.com';
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const text = value => value.replace(/\s+/gu, ' ').trim();
const fragmentText = html => text(new JSDOM(html).window.document.body.textContent);
export function matchNewsPage(html, records) {
  const document = new JSDOM(html).window.document;
  const entries = [...document.querySelectorAll('main h3')].map(h => h.closest('li'));
  if (entries.length !== records.length || entries.some(e => !e)) throw Error('news_page_count_mismatch');
  return records.map((record, i) => {
    const entry = entries[i];
    const h = entry.querySelector('h3');
    if (text(h.textContent) !== fragmentText(record.title) ||
      text(h.nextElementSibling?.textContent ?? '') !== fragmentText(record.content) ||
      text(entry.querySelector('time')?.textContent ?? '') !== record.published)
      throw Error('news_page_content_mismatch');
    return { sourceId: record.id, position: i + 1, observedAnchor: (entry.id === `news-${record.id}` || entry.querySelector(`[id="news-${record.id}"]`)) ? `news-${record.id}` : null };
  });
}
async function main() {
  const [inputArg, directoryArg] = process.argv.slice(2);
  if (!inputArg || !directoryArg || process.argv.length !== 4) throw Error('usage: <local-input.json> <new-local-directory>');
  const local = await realpath('.local');
  const inputPath = await realpath(inputArg), directory = resolve(directoryArg);
  if (!inputPath.startsWith(local + sep) || !directory.startsWith(local + sep)) throw Error('local_paths_required');
  const parent = await realpath(dirname(directory));
  if (parent !== local && !parent.startsWith(local + sep)) throw Error('local_paths_required');
  await mkdir(directory, { recursive: false, mode: 0o700 });
  const inputBytes = await readFile(inputPath);
  const expected = JSON.parse(inputBytes);
  const expectedById = new Map(expected.map(r => [r.id, r.raw]));
  if (!expected.length || expectedById.size !== expected.length) throw Error('invalid_expected_news');
  const evidence = [];
  async function fetchSaved(path, name) {
    const response = await fetch(origin + path, { redirect: 'error', signal: AbortSignal.timeout(45000) });
    if (!response.ok) throw Error('news_fetch_failed');
    const bytes = Buffer.from(await response.arrayBuffer());
    await writeFile(resolve(directory, name), bytes, { flag: 'wx', mode: 0o600 });
    evidence.push({ path, file: name, status: response.status, sha256: hash(bytes), observedAt: new Date().toISOString() });
    return bytes.toString('utf8');
  }
  const first = JSON.parse(await fetchSaved('/wp/wp-json/wp/v2/news?page=1', 'api-1.json'));
  const count = Number(first.total_pages);
  if (!Number.isInteger(count) || count < 1 || count > 100 || !Array.isArray(first.data)) throw Error('invalid_news_pagination');
  const rows = [];
  for (let page = 1; page <= count; page++) {
    const api = page === 1 ? first : JSON.parse(await fetchSaved(`/wp/wp-json/wp/v2/news?page=${page}`, `api-${page}.json`));
    if (Number(api.total_pages) !== count || !Array.isArray(api.data) || !api.data.length) throw Error('news_pages_changed');
    for (const record of api.data) {
      const old = expectedById.get(record.id);
      if (!old || ['title','content','published','updated'].some(k => old[k] !== record[k])) throw Error('news_source_changed');
    }
    const path = page === 1 ? '/news/' : `/news/page/${page}/`;
    const html = await fetchSaved(path, `page-${page}.html`);
    const matches = matchNewsPage(html, api.data);
    if (page === 1) matchNewsPage(await fetchSaved('/news/page/1/', 'page-1-alias.html'), api.data);
    rows.push(...matches.map(r => ({ ...r, page, path, aliases: page === 1 ? ['/news/page/1/'] : [] })));
  }
  if (rows.length !== expected.length || new Set(rows.map(r => r.sourceId)).size !== expected.length) throw Error('news_coverage_mismatch');
  // Detect changes while traversing the pagination, not just at the first request.
  const final = JSON.parse(await fetchSaved('/wp/wp-json/wp/v2/news?per_page=1000&page=1', 'api-final.json'));
  const actual = new Map(final.data.map(r => [r.id, r]));
  if (actual.size !== expected.length || expected.some(({id,raw}) => !actual.has(id) || ['title','content','published','updated'].some(k => raw[k] !== actual.get(id)[k]))) throw Error('news_source_changed');
  const result = { schemaVersion: 'wordpress-news-route-audit/v1', inputSha256: hash(inputBytes), origin, pages: count,
    count: rows.length, anchorsObserved: rows.filter(r => r.observedAnchor).length, rows, evidence };
  await writeFile(resolve(directory, 'result.json'), JSON.stringify(result, null, 2)+'\n', { flag: 'wx', mode: 0o600 });
  console.log(JSON.stringify({ pages: count, count: rows.length, anchorsObserved: result.anchorsObserved, inputSha256: result.inputSha256 }));
}
if (process.argv[1] && resolve(process.argv[1]) === resolve(new URL(import.meta.url).pathname)) {
  main().catch(() => { console.error('News route audit failed; partial local evidence retained, no completed result asserted.'); process.exitCode = 1; });
}
