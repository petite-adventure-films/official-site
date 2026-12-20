import { readFile, readdir, realpath, writeFile } from 'node:fs/promises';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';

const decode = (path) => decodeURIComponent(path);
function* links(value) {
  if (Array.isArray(value)) { for (const item of value) yield* links(item); }
  else if (value && typeof value === 'object') {
    for (const [key, item] of Object.entries(value)) {
      if (key === 'href' && typeof item === 'string') yield item;
      else yield* links(item);
    }
  }
}

// A static-output audit, not proof of deployed HTTP behavior or access control.
export function auditInternalLinks(report, pages, redirects) {
  const available = new Set(pages.map(decode));
  const moves = new Map();
  for (const { from, to } of redirects) {
    const key = decode(from), target = decode(to);
    if (moves.has(key) && moves.get(key) !== target) throw Error('conflicting_redirect');
    moves.set(key, target);
  }
  const sourceStates = new Map(report.rows.filter(r => r.source.path)
    .map(r => [decode(r.source.path), r.source.status]));
  const rows = [], counts = {};
  for (const row of report.rows) for (const href of links(row.candidate)) {
    const url = new URL(href, 'https://petiteadventurefilms.com');
    if (!['petiteadventurefilms.com', 'www.petiteadventurefilms.com'].includes(url.hostname)) continue;
    const path = decode(url.pathname), target = moves.get(path) ?? path;
    const targetUrl = new URL(target, 'https://petiteadventurefilms.com');
    let classification;
    if (['p', 'page_id', 'attachment_id', 'post_type'].some(key => url.searchParams.has(key))) classification = 'wordpress-query';
    else if (targetUrl.hash || url.hash) classification = 'fragment-unverified';
    else if (available.has(decode(targetUrl.pathname))) classification = 'generated';
    else if (moves.has(path + '/') || available.has(path + '/')) classification = 'slash-variant-unverified';
    else if (['private', 'draft'].includes(sourceStates.get(path))) classification = 'nonpublic-target';
    else classification = 'unresolved';
    rows.push({ sourceId: row.legacyId, sourceStatus: row.source.status, href, target, classification });
    const byState = counts[row.source.status] ??= {};
    byState[classification] = (byState[classification] ?? 0) + 1;
  }
  return { schemaVersion: 'wordpress-internal-link-audit/v1', counts, rows };
}

async function htmlPaths(directory, base = directory) {
  const paths = [];
  for (const item of await readdir(directory, { withFileTypes: true })) {
    const path = join(directory, item.name);
    if (item.isDirectory()) paths.push(...await htmlPaths(path, base));
    else if (item.isFile() && item.name.endsWith('.html')) {
      paths.push('/' + relative(base, path).split(sep).join('/').replace(/index\.html$/, ''));
    }
  }
  return paths;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    if (process.argv.length !== 6) throw Error('usage');
    const local = await realpath(fileURLToPath(new URL('../../.local', import.meta.url)));
    const [reportPath, buildPath, plansPath] = await Promise.all(process.argv.slice(2, 5).map(p => realpath(resolve(p))));
    const output = resolve(process.argv[5]);
    const parent = await realpath(dirname(output));
    if (![reportPath, buildPath, plansPath, parent].every(p => p.startsWith(local + sep))) throw Error('local_paths_required');
    const [bytes, planBytes, staticText] = await Promise.all([
      readFile(reportPath), readFile(plansPath), readFile(join(buildPath, '_redirects'), 'utf8'),
    ]);
    const redirects = staticText.trim().split('\n').filter(Boolean).map(line => {
      const [from, to, status, extra] = line.trim().split(/\s+/);
      if (status !== '301' || extra || !from.startsWith('/') || !to.startsWith('/')) throw Error('invalid_redirect');
      return { from, to };
    });
    redirects.push(...JSON.parse(planBytes).flatMap(plan => plan.redirects));
    const result = auditInternalLinks(JSON.parse(bytes), await htmlPaths(buildPath), redirects);
    result.sourceHash = createHash('sha256').update(bytes).digest('hex');
    result.routePlansHash = createHash('sha256').update(planBytes).digest('hex');
    await writeFile(output, JSON.stringify(result, null, 2) + '\n', { mode: 0o600, flag: 'wx' });
    console.log(JSON.stringify(result.counts));
  } catch {
    console.error('Internal link audit failed; check local inputs and unused output path.');
    process.exitCode = 1;
  }
}
