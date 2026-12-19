import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readPublicationBase } from '../cms/scripts/publication-artifacts.mjs';
import { checkCutover } from './check-cutover.mjs';

const id = process.argv[2];
if (!/^[0-9a-f]{64}$/.test(id ?? '')) throw Error('invalid_rehearsal_id');
const root = fileURLToPath(new URL('../.local/production-rehearsal/' + id + '/', import.meta.url));
const read = path => readFile(join(root, path));
const hash = data => createHash('sha256').update(data).digest('hex');
const receipt = JSON.parse(await read('receipt.json'));
const { releaseId, releaseHash, artifactsHash, workerHash } = receipt;
if (hash(artifactsHash + workerHash + releaseId) !== id || hash(await read('site.worker.mjs')) !== workerHash)
  throw Error('invalid_rehearsal_worker');
const state = JSON.parse(await read('site.publication.json'));
const site = join(root, 'site');
await readPublicationBase(site, { releaseId, hash: releaseHash, artifactsHash }, state.code);
const { pages, redirects, errors } = checkCutover(site);
if (errors.length) throw Error('invalid_rehearsal_site');
console.log(JSON.stringify({ releaseId, pages, redirects, verified: true }));
