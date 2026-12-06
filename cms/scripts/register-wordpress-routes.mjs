import {
  readFile,
  realpath,
  open,
  mkdtemp,
  writeFile,
  rm,
} from 'node:fs/promises';
import { dirname, resolve, sep, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { retryingRouteReads } from './retrying-route-reads.mjs';

// No caller-supplied target: this CLI only opens the dedicated migration bindings.
let proxy, runtime, failureOutput;
let phase = 'bootstrap';
try {
  const [inputArg, outputArg, expectedHash, ...options] = process.argv.slice(2);
  const apply = options[0] === '--apply';
  if (
    !inputArg ||
    !outputArg ||
    !/^[a-f0-9]{64}$/.test(expectedHash ?? '') ||
    !(
      options.length === 0 ||
      (apply &&
        options.length === 3 &&
        options[1] === '--limit' &&
        /^[1-9]\d*$/.test(options[2]))
    )
  )
    throw Error('usage');
  const local = await realpath(
    fileURLToPath(new URL('../../.local', import.meta.url)),
  );
  const input = await realpath(resolve(inputArg)),
    output = resolve(outputArg);
  if (
    ![input, await realpath(dirname(output))].every((p) =>
      p === local || p.startsWith(local + sep),
    )
  )
    throw Error('local_paths_required');
  const handle = await open(output, 'wx', 0o600);
  await handle.close();
  failureOutput = output;
  const bytes = await readFile(input, 'utf8');
  const { createHash } = await import('node:crypto');
  if (createHash('sha256').update(bytes).digest('hex') !== expectedHash)
    throw Error('report_hash_mismatch');
  runtime = await mkdtemp(join(local, 'wordpress-routes-runtime-'));
  const bundle = await build({
    entryPoints: [
      fileURLToPath(
        new URL('../worker/services/imported-routes.ts', import.meta.url),
      ),
    ],
    bundle: true,
    write: false,
    format: 'cjs',
    platform: 'node',
    target: 'node24',
  });
  const modulePath = join(runtime, 'import.cjs');
  await writeFile(modulePath, bundle.outputFiles[0].text, { mode: 0o600 });
  const { registerImportedRoutes } = await import(
    pathToFileURL(modulePath).href
  );
  const { getPlatformProxy } = await import('wrangler');
  proxy = await getPlatformProxy({
    configPath: fileURLToPath(
      new URL('../wrangler.migration-import.jsonc', import.meta.url),
    ),
    envFiles: [],
    persist: false,
    remoteBindings: true,
  });
  const result = await registerImportedRoutes({
    db: retryingRouteReads(proxy.env.DB),
    bytes,
    apply,
    limit: apply ? Number(options[2]) : 0,
    progress: value => { phase = value; console.error(JSON.stringify({ phase })); },
  });
  await writeFile(
    output,
    JSON.stringify({ ...result, target: 'paf-cms-migration-db' }, null, 2) +
      '\n',
    { mode: 0o600 },
  );
  const { mappings, ...summary } = result;
  console.log(JSON.stringify(summary));
} catch (error) {
  // Private diagnostics stay in the newly reserved 0600 local artifact, never stdout.
  if (failureOutput) {
    const describe = (e) =>
      e instanceof Error
        ? {
            name: e.name,
            message: e.message,
            cause:
              e.cause instanceof Error
                ? { name: e.cause.name, message: e.cause.message }
                : undefined,
          }
        : { name: 'unknown' };
    await writeFile(
      failureOutput,
      JSON.stringify(
        {
          schemaVersion: 'wordpress-route-registration-failure/v1',
          phase,
          error: describe(error),
        },
        null,
        2,
      ) + '\n',
      { mode: 0o600 },
    );
  }
  // Database/runtime errors may contain private values; never print their details.
  console.error(
    'WordPress route registration failed. Committed rows are retained; resume with the same verified input and a new output path.',
  );
  process.exitCode = 1;
} finally {
  await proxy?.dispose();
  if (runtime) await rm(runtime, { recursive: true, force: true });
}
