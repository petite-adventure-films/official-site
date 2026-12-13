import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { maxCodeBytes, publicationCode } from '../../packages/content-schema/publication-code.ts';

const digest = bytes => createHash('sha256').update(bytes).digest('hex');

export async function stagePublicationCode(output, files, put, probe) {
  for (const { path, hash } of files) {
    const code = publicationCode(path);
    if (!code) throw Error('publication_asset_compatibility_required');
    const bytes = await readFile(join(output, path));
    if (!bytes.length || bytes.length > maxCodeBytes || digest(bytes) !== hash)
      throw Error('publication_code_invalid');
    if (!(await put(path, bytes, hash)).ok) throw Error('publication_code_store_failed');
  }
  // Probe only after all imported chunks are available.
  for (const { path, hash } of files) {
    const response = await probe(path);
    const mime = response.headers.get('content-type')?.split(';')[0];
    if (response.status !== 200 || mime !== publicationCode(path).mime ||
        digest(Buffer.from(await response.arrayBuffer())) !== hash)
      throw Error('publication_code_probe_failed');
  }
}
