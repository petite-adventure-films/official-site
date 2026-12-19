import assert from 'node:assert/strict';
import test from 'node:test';
import { activeDeployment, recoverMigrationPublication } from './recover-migration-publication.mjs';

const operationId = '11111111-1111-4111-8111-111111111111';
const priorId = '22222222-2222-4222-8222-222222222222';
const versionId = '33333333-3333-4333-8333-333333333333';
const deploymentId = '44444444-4444-4444-8444-444444444444';
const token = '55555555-5555-4555-8555-555555555555';
const contentHash = 'a'.repeat(64);
const releaseHash = 'b'.repeat(64);
const artifactsHash = 'e'.repeat(64);

function fixture(overrides = {}) {
  const job = { attempt: 2, operation_state: 'unknown', state: 'building', version_id: null,
    release_hash: null, claim_token: token, content_hash: contentHash, ...overrides };
  const reports = [];
  const io = {
    readJob: async () => ({ ...job }),
    readDeployment: async () => ({ id: deploymentId, versionId }),
    readMarker: async () => ({ releaseId: priorId + '-1', hash: 'c'.repeat(64), artifactsHash: 'd'.repeat(64) }),
    readArchivedRelease: async releaseId => ({ state: { releaseId, releaseHash }, artifactsHash }),
    async report(action, input) {
      reports.push([action, input]);
      job.state = action === 'fail' ? 'failed' : 'succeeded';
      job.operation_state = job.state;
    },
  };
  return { io, reports };
}

test('inspection omits the claim token and makes no mutation', async () => {
  const { io, reports } = fixture();
  const result = await recoverMigrationPublication('inspect', operationId, io);
  assert.equal(result.jobState, 'building');
  assert.equal(JSON.stringify(result).includes(token), false);
  assert.deepEqual(reports, []);
});

test('an interrupted build reports failure against the same attempt', async () => {
  const { io, reports } = fixture();
  const result = await recoverMigrationPublication('fail-build', operationId, io);
  assert.equal(result.jobState, 'failed');
  assert.deepEqual(reports, [['fail', { operationId, attempt: 2, token, hash: contentHash }]]);
});

test('a job with an activation permit is not marked as a failed build', async () => {
  const { io, reports } = fixture({ state: 'activating', version_id: versionId, release_hash: releaseHash });
  await assert.rejects(recoverMigrationPublication('fail-build', operationId, io), /activation_cannot_be_ruled_out/);
  await assert.rejects(recoverMigrationPublication('confirm-activation', operationId, io), /intended_activation_not_verified/);
  assert.deepEqual(reports, []);
});

test('a lost activation response is settled using the existing deployment and matching marker', async () => {
  const { io, reports } = fixture({ state: 'activating', version_id: versionId, release_hash: releaseHash });
  io.readMarker = async () => ({ releaseId: operationId + '-2', hash: releaseHash, artifactsHash });
  const result = await recoverMigrationPublication('confirm-activation', operationId, io);
  assert.equal(result.jobState, 'succeeded');
  assert.deepEqual(reports, [['succeed', {
    operationId, attempt: 2, token, hash: contentHash, versionId, releaseHash, deploymentId,
  }]]);
});

test('a marker with the wrong archived artifacts cannot confirm activation', async () => {
  const { io, reports } = fixture({ state: 'activating', version_id: versionId, release_hash: releaseHash });
  io.readMarker = async () => ({ releaseId: operationId + '-2', hash: releaseHash, artifactsHash: 'f'.repeat(64) });
  await assert.rejects(recoverMigrationPublication('confirm-activation', operationId, io), /intended_artifacts_not_verified/);
  assert.deepEqual(reports, []);
});

test('split traffic cannot prove an active version', () => {
  const version = { version_id: versionId, percentage: 100 };
  assert.deepEqual(activeDeployment([{ id: deploymentId, created_on: '2026-12-07', versions: [version] }]),
    { id: deploymentId, versionId });
  assert.throws(() => activeDeployment([{ id: deploymentId, created_on: '2026-12-07',
    versions: [{ ...version, percentage: 50 }, { version_id: priorId, percentage: 50 }] }]),
    /active_deployment_not_single_version/);
});
