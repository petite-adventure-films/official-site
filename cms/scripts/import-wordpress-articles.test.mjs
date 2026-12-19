import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, writeFile, readFile, rm } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
const root = fileURLToPath(new URL('../../.local/', import.meta.url));
const cli = fileURLToPath(
  new URL('./import-wordpress-articles.mjs', import.meta.url),
);
test('CLI rejects unsafe paths, reused output and wrong hash before connecting, without leaking source', async () => {
  await mkdir(root, { recursive: true, mode: 0o700 });
  const dir = await mkdtemp(join(root, 'article-import-test-'));
  try {
    const input = join(dir, 'input.json'),
      output = join(dir, 'output.json');
    await writeFile(input, '{"private":"private-canary-do-not-print"}', {
      mode: 0o600,
    });
    await writeFile(output, 'keep', { mode: 0o600 });
    for (const args of [
      [input, output, '0'.repeat(64)],
      [input, join(dir, 'bad-hash.json'), '0'.repeat(64)],
      [input, '/tmp/paf-outside-private-test.json', '0'.repeat(64)],
      [input, output, '0'.repeat(64), '--apply'],
    ]) {
      try {
        execFileSync(process.execPath, [cli, ...args], { stdio: 'pipe' });
        assert.fail('must reject');
      } catch (e) {
        assert.equal(e.status, 1);
        assert.ok(!String(e.stderr).includes('private-canary'));
        assert.ok(!String(e.stderr).includes(input));
      }
    }
    assert.equal(await readFile(output, 'utf8'), 'keep');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
