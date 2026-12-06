import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { getPlatformProxy } from 'wrangler';

const [action, id, total, added, ...extra] = process.argv.slice(2);
const queue = action === '--queue' && /^[1-9]\d*$/.test(total ?? '') && /^[1-9]\d*$/.test(added ?? '');
const cancel = action === '--cancel' && total === undefined;
if ((!queue && !cancel) || extra.length || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(id ?? '')) {
  console.error('Usage: node cms/scripts/queue-migration-publication.mjs --queue <uuid> <total> <new> | --cancel <uuid>');
  process.exit(2);
}

const directory = await mkdtemp(join(tmpdir(), 'paf-migration-publication-'));
let proxy;
try {
  const { outputFiles } = await build({
    entryPoints: [fileURLToPath(new URL('../worker/services/migration-publication-batch.ts', import.meta.url))],
    bundle: true, write: false, format: 'cjs', platform: 'node', target: 'node24',
  });
  const path = join(directory, 'migration-publication.cjs');
  await writeFile(path, outputFiles[0].contents, { mode: 0o600 });
  const { default: service } = await import(pathToFileURL(path).href);
  // No configurable target. Only the dedicated migration D1 and R2 are remote.
  proxy = await getPlatformProxy({
    configPath: fileURLToPath(new URL('../wrangler.migration-import.jsonc', import.meta.url)),
    envFiles: [], persist: false, remoteBindings: true,
  });
  const result = queue
    ? await service.queueMigrationPublication(proxy.env.DB, proxy.env.MEDIA, id, Number(total), Number(added))
    : await service.cancelUnqueuedMigrationPublication(proxy.env.DB, id);
  console.log(JSON.stringify(result));
} catch (error) {
  // Service-defined codes contain no user data. Provider error text can include bound values.
  const code = error instanceof Error && /^(?:invalid_migration_publication_\w+|unexpected_migration_publication_count|migration_draft_changed)$/.test(error.message)
    ? error.message : 'operation_failed';
  console.error(JSON.stringify({ operationId: id, error: code }));
  process.exitCode = 1;
} finally {
  await proxy?.dispose();
  await rm(directory, { recursive: true, force: true });
}
