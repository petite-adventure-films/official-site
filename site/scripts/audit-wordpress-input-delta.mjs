// Read-only #489 intake comparison. Detailed IDs stay in an exclusive .local file.
import { createHash } from 'node:crypto';
import { readFile, realpath, writeFile } from 'node:fs/promises';
import { resolve, dirname, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex');
const requireValue = (value, code) => {
  if (!value) throw Error(code);
};
const types = {
  blogs: 'blog',
  news: 'news',
  events: 'event',
  media: 'pressCoverage',
  channels: 'video',
};
function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object')
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map((k) => [k, canonical(value[k])]),
    );
  return value;
}
const same = (a, b) => JSON.stringify(canonical(a)) === JSON.stringify(canonical(b));
function withoutCounts(raw) {
  const copy = structuredClone(raw);
  for (const key of ['categories', 'film_tags', 'event_tags']) {
    if (Array.isArray(copy[key]))
      copy[key] = copy[key].map((term) => {
        if (!term || typeof term !== 'object') return term;
        const result = { ...term };
        delete result.count;
        return result;
      });
  }
  return copy;
}
function input(data) {
  const origin = new URL(data?.source?.baseUrl);
  requireValue(
    ['www.petiteadventurefilms.com', 'petiteadventurefilms.com'].includes(origin.hostname) &&
      origin.protocol === 'https:' &&
      !origin.username &&
      !origin.password &&
      !origin.port &&
      !origin.search &&
      !origin.hash &&
      origin.pathname.replace(/\/$/, '') === '/wp/wp-json/wp/v2',
    'invalid_origin',
  );
  const records = new Map();
  const add = (id, type, status, raw) => {
    requireValue(
      Number.isSafeInteger(id) &&
        id > 0 &&
        Object.values(types).includes(type) &&
        ['publish', 'private', 'draft'].includes(status) &&
        raw &&
        typeof raw === 'object' &&
        !Array.isArray(raw),
      'invalid_record',
    );
    requireValue((raw.id ?? raw.legacyId) === id, 'raw_id_mismatch');
    requireValue(
      (raw.sourceStatus === undefined || raw.sourceStatus === status) &&
        (raw.restRecord?.status === undefined || raw.restRecord.status === status),
      'raw_status_mismatch',
    );
    requireValue(!records.has(id), 'duplicate_id');
    records.set(id, { id, type, status, raw });
  };
  let coverage;
  if (data.schemaVersion === 1 && data.content) {
    requireValue(
      Object.keys(data.content).every((key) => key in types),
      'unknown_content_group',
    );
    for (const [group, type] of Object.entries(types)) {
      const rows = data.content[group];
      requireValue(Array.isArray(rows) && data.counts?.[group] === rows.length, 'count_mismatch');
      for (const raw of rows) add(raw.id, type, 'publish', raw);
    }
    coverage = ['publish'];
  } else {
    requireValue(
      data.schemaVersion === 'wordpress-combined-preflight/v1' &&
        Array.isArray(data.rows) &&
        data.summary?.total === data.rows.length,
      'invalid_combined_input',
    );
    for (const row of data.rows) {
      requireValue(
        row.source?.raw && hash(JSON.stringify(row.source.raw)) === row.source.recordHash,
        'raw_hash_mismatch',
      );
      add(row.legacyId, row.type, row.source.status, row.source.raw);
    }
    coverage = ['publish', 'private', 'draft'];
  }
  return { records, coverage, source: data.source };
}
export function compareInputs(beforeData, afterData) {
  const before = input(beforeData),
    after = input(afterData);
  const summary = {
    before: before.records.size,
    after: after.records.size,
    added: 0,
    changed: 0,
    metadataOnly: 0,
    unchanged: 0,
    notObserved: 0,
    notCompared: 0,
    stateChanged: 0,
  };
  const rows = [];
  for (const id of [...new Set([...before.records.keys(), ...after.records.keys()])].sort(
    (a, b) => a - b,
  )) {
    const a = before.records.get(id),
      b = after.records.get(id);
    let classification;
    if (!b) classification = after.coverage.includes(a.status) ? 'notObserved' : 'notCompared';
    else if (!a) classification = before.coverage.includes(b.status) ? 'added' : 'notCompared';
    else if (
      a.type !== b.type ||
      a.status !== b.status ||
      !same(withoutCounts(a.raw), withoutCounts(b.raw))
    )
      classification = 'changed';
    else classification = same(a.raw, b.raw) ? 'unchanged' : 'metadataOnly';
    summary[classification]++;
    if (a && b && a.status !== b.status) summary.stateChanged++;
    const changedFields =
      a && b
        ? [...new Set([...Object.keys(a.raw), ...Object.keys(b.raw)])]
            .filter((k) => !same(a.raw[k], b.raw[k]))
            .sort()
        : [];
    rows.push({
      id,
      type: b?.type ?? a.type,
      beforeType: a?.type ?? null,
      beforeStatus: a?.status ?? null,
      afterStatus: b?.status ?? null,
      classification,
      changedFields,
      beforeHash: a ? hash(JSON.stringify(a.raw)) : null,
      afterHash: b ? hash(JSON.stringify(b.raw)) : null,
    });
  }
  const stripCatalogCounts = (catalog) =>
    Object.fromEntries(
      Object.entries(catalog).map(([key, terms]) => [
        key,
        Array.isArray(terms)
          ? terms.map((term) => {
              const copy = { ...term };
              delete copy.count;
              return copy;
            })
          : terms,
      ]),
    );
  summary.taxonomies =
    !beforeData.taxonomies || !afterData.taxonomies
      ? 'notCompared'
      : same(beforeData.taxonomies, afterData.taxonomies)
        ? 'unchanged'
        : same(stripCatalogCounts(beforeData.taxonomies), stripCatalogCounts(afterData.taxonomies))
          ? 'metadataOnly'
          : 'changed';
  return {
    schemaVersion: 'wordpress-input-delta/v1',
    coverage: { before: before.coverage, after: after.coverage },
    source: { before: before.source, after: after.source },
    summary,
    rows,
    limitations: [
      'Not observed does not mean deleted. Reconcile authenticated records and acquisition completeness.',
      'Source metadata is retained; combined input may contain older private records. Unchanged does not certify a fresh private intake.',
      'This audit neither applies updates nor certifies attachment bytes at unchanged URLs.',
    ],
  };
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    requireValue(process.argv.length === 5, 'usage');
    const local = await realpath(fileURLToPath(new URL('../../.local', import.meta.url)));
    const [before, after] = await Promise.all(
      process.argv.slice(2, 4).map((p) => realpath(resolve(p))),
    );
    const output = resolve(process.argv[4]),
      parent = await realpath(dirname(output));
    requireValue(
      [before, after, parent].every((p) => p === local || p.startsWith(local + sep)),
      'local_paths_required',
    );
    const bytes = await Promise.all([before, after].map((p) => readFile(p, 'utf8')));
    const report = compareInputs(...bytes.map((b) => JSON.parse(b)));
    report.inputHashes = { before: hash(bytes[0]), after: hash(bytes[1]) };
    await writeFile(output, JSON.stringify(report, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
    console.log(JSON.stringify(report.summary));
  } catch {
    console.error(
      'Input delta audit failed; inspect local inputs and choose an unused .local output path.',
    );
    process.exitCode = 1;
  }
}
