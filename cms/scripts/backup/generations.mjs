import { createHash, randomUUID } from 'node:crypto';
import {
  copyFileSync,
  constants,
  existsSync,
  linkSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
  chmodSync,
  openSync,
  closeSync,
  readSync,
} from 'node:fs';
import { dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

// Offline drill only. Never infer a complete cloud backup from this manifest.
const format = 'paf-offline-generation/v1';
const hex = /^[a-f0-9]{64}$/;
const digest = (bytes) => createHash('sha256').update(bytes).digest('hex');
function requireValue(value, code) {
  if (!value) throw new Error(code);
}
function validDate(value) {
  return (
    typeof value === 'string' &&
    Number.isFinite(Date.parse(value)) &&
    new Date(value).toISOString() === value &&
    value.length === 24
  );
}
function validateKey(key) {
  requireValue(
    typeof key === 'string' &&
      /^(cms\.sql|(objects|artifacts|settings)\/.+)$/.test(key) &&
      key
        .split('/')
        .every((part) => /^[a-zA-Z0-9_-][a-zA-Z0-9_.-]*$/.test(part)),
    'invalid_key',
  );
}
function folder(path) {
  if (!existsSync(path)) {
    folder(dirname(path));
    mkdirSync(path, { mode: 0o700 });
  }
  requireValue(lstatSync(path).isDirectory(), 'invalid_directory');
  requireValue(realpathSync(path) === path, 'linked_directory');
}
function inspect(path) {
  requireValue(
    lstatSync(path).isFile() && realpathSync(path) === path,
    'linked_or_invalid_file',
  );
  const hash = createHash('sha256');
  const fd = openSync(path, 'r');
  let size = 0;
  try {
    const buffer = Buffer.allocUnsafe(128 * 1024);
    let n;
    while ((n = readSync(fd, buffer, 0, buffer.length, null)) > 0) {
      hash.update(buffer.subarray(0, n));
      size += n;
    }
  } finally {
    closeSync(fd);
  }
  return { size, sha256: hash.digest('hex') };
}
function inventory(root) {
  requireValue(lstatSync(root).isDirectory(), 'invalid_source');
  const files = [];
  function visit(dir) {
    for (const entry of readdirSync(join(root, dir), { withFileTypes: true })) {
      const key = dir ? dir + '/' + entry.name : entry.name;
      requireValue(!entry.isSymbolicLink(), 'linked_input');
      if (entry.isDirectory()) {
        visit(key);
        continue;
      }
      validateKey(key);
      files.push({ key, ...inspect(join(root, key)) });
    }
  }
  visit('');
  requireValue(
    files.some((f) => f.key === 'cms.sql' && f.size > 0),
    'missing_sql',
  );
  files.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  return files;
}
function verify(path, file) {
  const actual = inspect(path);
  requireValue(
    actual.size === file.size && actual.sha256 === file.sha256,
    'file_mismatch',
  );
}
function blob(root, hash) {
  return join(root, 'blobs', hash.slice(0, 2), hash);
}
function publish(path, write, check) {
  folder(dirname(path));
  const temp = path + '.' + randomUUID() + '.tmp';
  try {
    write(temp);
    chmodSync(temp, 0o600);
    check(temp);
    // A completed object is immutable. Do not overwrite on collision.
    linkSync(temp, path);
  } finally {
    rmSync(temp, { force: true });
  }
}
function load(root, id) {
  requireValue(typeof id === 'string' && hex.test(id), 'invalid_generation');
  const path = join(root, 'generations', id + '.json');
  requireValue(realpathSync(path) === path, 'linked_manifest');
  return parseGeneration(readFileSync(path), id);
}
export function parseGeneration(bytes, id) {
  requireValue(digest(bytes) === id, 'manifest_mismatch');
  const data = JSON.parse(bytes);
  requireValue(
    data.format === format &&
      validDate(data.createdAt) &&
      Array.isArray(data.files),
    'invalid_manifest',
  );
  let previous = '';
  for (const file of data.files) {
    validateKey(file.key);
    requireValue(
      file.key > previous &&
        Number.isSafeInteger(file.size) &&
        file.size >= 0 &&
        typeof file.sha256 === 'string' &&
        hex.test(file.sha256),
      'invalid_entry',
    );
    previous = file.key;
  }
  requireValue(
    data.files.some((f) => f.key === 'cms.sql' && f.size > 0),
    'missing_sql',
  );
  return { ...data, id };
}
function history(root) {
  const dir = join(root, 'generations');
  if (!existsSync(dir)) return [];
  requireValue(realpathSync(dir) === dir, 'linked_directory');
  const names = readdirSync(dir).filter((n) => !n.endsWith('.tmp'));
  requireValue(
    names.every((n) => /^[0-9a-f]{64}\.json$/.test(n)),
    'invalid_history',
  );
  const list = names.map((n) => load(root, n.slice(0, -5)));
  list.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  for (let i = 1; i < list.length; i++)
    requireValue(list[i - 1].createdAt !== list[i].createdAt, 'ambiguous_time');
  return list;
}
function separate(a, b) {
  requireValue(
    a !== b && !a.startsWith(b + sep) && !b.startsWith(a + sep),
    'overlapping_paths',
  );
}
export function capture(source, store) {
  const input = realpathSync(source),
    root = resolve(store);
  separate(input, root);
  folder(root);
  const last = history(root).at(-1);
  const files = inventory(input);
  const unchanged =
    last && JSON.stringify(last.files) === JSON.stringify(files);
  const seen = new Set();
  let addedBytes = 0;
  for (const f of files) {
    if (seen.has(f.sha256)) continue;
    seen.add(f.sha256);
    const target = blob(root, f.sha256);
    if (existsSync(target)) {
      verify(target, f);
      continue;
    }
    publish(
      target,
      (tmp) => copyFileSync(join(input, f.key), tmp, constants.COPYFILE_EXCL),
      (tmp) => verify(tmp, f),
    );
    addedBytes += f.size;
  }
  requireValue(
    JSON.stringify(inventory(input)) === JSON.stringify(files),
    'source_changed',
  );
  requireValue(history(root).at(-1)?.id === last?.id, 'history_changed');
  if (unchanged) return { status: 'unchanged', id: last.id, addedBytes };
  const createdAt = new Date().toISOString();
  requireValue(!last || last.createdAt < createdAt, 'clock_not_advanced');
  const bytes = Buffer.from(JSON.stringify({ format, createdAt, files }));
  const id = digest(bytes);
  publish(
    join(root, 'generations', id + '.json'),
    (tmp) => writeFileSync(tmp, bytes, { flag: 'wx', mode: 0o600 }),
    (tmp) => verify(tmp, { size: bytes.length, sha256: id }),
  );
  return { status: 'captured', id, addedBytes, files: files.length };
}

export function verifyGeneration(store, id) {
  const root = realpathSync(store);
  const { files } = load(root, id);
  let bytes = 0;
  for (const file of files) {
    verify(blob(root, file.sha256), file);
    bytes += file.size;
  }
  return { status: 'verified', id, files: files.length, bytes };
}
export function restore(store, id, destination) {
  const root = realpathSync(store),
    out = resolve(destination);
  separate(root, out);
  requireValue(!existsSync(out), 'destination_exists');
  const { files } = load(root, id);
  requireValue(
    realpathSync(dirname(out)) === dirname(out),
    'linked_destination',
  );
  const temp = out + '.' + randomUUID() + '.tmp';
  mkdirSync(temp, { mode: 0o700 });
  try {
    for (const f of files) {
      const path = join(temp, f.key),
        source = blob(root, f.sha256);
      requireValue(realpathSync(source) === source, 'linked_object');
      folder(dirname(path));
      copyFileSync(source, path, constants.COPYFILE_EXCL);
      chmodSync(path, 0o600);
      verify(path, f);
    }
    requireValue(!existsSync(out), 'destination_exists');
    renameSync(temp, out);
    return { status: 'restored', id, files: files.length };
  } catch (error) {
    rmSync(temp, { recursive: true, force: true });
    throw error;
  }
}

// Read-only forecast, never a deletion command. The latest success in an
// unfinished month/year remains protected until a later success replaces it.
const jst = (iso) => new Date(Date.parse(iso) + 9 * 3600_000);
function anniversary(iso, years) {
  const date = jst(iso);
  const month = date.getUTCMonth();
  date.setUTCFullYear(date.getUTCFullYear() + years);
  if (date.getUTCMonth() !== month) date.setUTCDate(0);
  return date.getTime() - 9 * 3600_000;
}
export function retention(generations, asOf) {
  requireValue(validDate(asOf), 'invalid_as_of');
  const months = new Map(),
    years = new Map(),
    hashes = new Map();
  let last = '';
  for (const g of generations) {
    requireValue(
      validDate(g.createdAt) && last < g.createdAt && g.createdAt <= asOf,
      'invalid_chronology',
    );
    last = g.createdAt;
    const date = jst(g.createdAt).toISOString();
    months.set(date.slice(0, 7), g);
    years.set(date.slice(0, 4), g);
  }
  const annual = new Set(years.values()),
    monthly = new Set(months.values());
  const rows = generations.map((g) => {
    const tier = annual.has(g) ? 'year' : monthly.has(g) ? 'month' : 'ordinary';
    const until =
      tier === 'year'
        ? null
        : anniversary(g.createdAt, tier === 'month' ? 5 : 1);
    const keep = until === null || Date.parse(asOf) < until;
    if (keep) for (const file of g.files) hashes.set(file.sha256, file.size);
    return {
      id: g.id,
      createdAt: g.createdAt,
      tier,
      keep,
      until: until === null ? null : new Date(until).toISOString(),
    };
  });
  return {
    rows,
    retainedBlobs: hashes.size,
    retainedBytes: [...hashes.values()].reduce((a, b) => a + b, 0),
  };
}
export function plan(store) {
  const root = realpathSync(store);
  const generations = history(root);
  requireValue(generations.length, 'empty_history');
  return retention(generations, new Date().toISOString());
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    const [action, ...args] = process.argv.slice(2);
    const fn = new Map([
      ['capture', capture],
      ['verify', verifyGeneration],
      ['restore', restore],
      ['plan', plan],
    ]).get(action);
    requireValue(fn && args.length === fn.length, 'invalid_arguments');
    console.log(JSON.stringify(fn(...args)));
  } catch (error) {
    console.error(
      error.code ??
        (/^[a-z_]+$/.test(error.message) ? error.message : 'backup_failed'),
    );
    process.exitCode = 1;
  }
}
