import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { prepareExitCode, prepareFailure, publicationReporter, stagingDiagnostic } from './staging-diagnostics.mjs';

test('prepare child returns a fixed code without echoing input', () => {
  const path = name => fileURLToPath(new URL(name, import.meta.url));
  const child = spawnSync(process.execPath, [path('prepare-hosted-release.mjs'), path('staging-diagnostics.test.mjs')]);
  assert.equal(child.status, 81);
  assert.equal(child.stdout.length + child.stderr.length, 0);
});

test('diagnostics pass fixed categories only across the process boundary', () => {
  for (const reason of ['invalid_publication_input', 'incompatible_publication_base',
    'publication_base_integrity_failed', 'publication_build_failed', 'publication_output_invalid', 'private article']) {
    const code = prepareExitCode(Error(reason));
    const safe = prepareFailure({ code, stderr: 'signed URL [code: 123]', stdout: 'private' });
    assert.deepEqual(stagingDiagnostic(safe), { exitCode: code,
      reason: reason === 'private article' ? 'publication_prepare_unknown' : reason });
  }
});

test('only terminal failures produce annotations and cleanup does not mask the cause', () => {
  const lines = [];
  const reporter = publicationReporter(line => lines.push(line), '123');
  reporter.mode('incremental');
  reporter.observe({ stage: 'prepare', attempt: 1, event: 'error', reason: stagingDiagnostic(Error('publication_build_failed')) });
  reporter.observe({ stage: 'fail', attempt: 2, event: 'error', reason: stagingDiagnostic(Error('secret')) });
  reporter.finish('succeeded');
  reporter.finish('idle');
  assert.equal(lines.length, 2);
  reporter.finish('unknown');
  assert.match(lines[2], /^::error .*123.*incremental.*prepare.*publication_build_failed/);
  assert.doesNotMatch(lines.join(''), /secret/);
});
