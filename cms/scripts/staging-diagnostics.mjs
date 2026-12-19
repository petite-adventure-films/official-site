// Allowlist only. Never serialize error.message, command, stdout or stderr.
export function stagingDiagnostic(error) {
  const result = {};
  if (Number.isInteger(error?.httpStatus)) result.httpStatus = error.httpStatus;
  if (Number.isInteger(error?.code)) result.exitCode = error.code;
  const providerCode = error?.stderr?.match(/\[code:\s*(\d+)\]/)?.[1];
  if (providerCode) result.providerCode = Number(providerCode);
  if (['ETIMEDOUT', 'ECONNRESET', 'ENOTFOUND', 'ECONNREFUSED'].includes(error?.cause?.code ?? error?.code)) {
    result.network = error.cause?.code ?? error.code;
  }
  if (['Active version mismatch', 'Release marker unavailable', 'Release marker mismatch',
    'Coordinator rejected request', 'Missing uploaded version', 'Access protection missing',
    'Access authentication failed', 'Invalid prepared release'].includes(error?.message)) result.check = error.message;
  if (error?.name === 'TimeoutError' || error?.killed) result.timeout = true;
  if ([...codes.values(), 'invalid_publication_delta_base', 'release_artifact_base_mismatch',
    'release_artifact_missing', 'release_artifact_chunk_mismatch', 'release_artifact_file_mismatch',
    'release_artifact_store_failed', 'display_read_failed', 'display_write_failed',
    'publication_code_invalid', 'publication_code_store_failed', 'publication_code_probe_failed',
    'unexpected_candidate_for_artifact_mode'].includes(error?.message)) result.reason = error.message;
  return Object.keys(result).length ? result : { reason: 'unknown' };
}

// Private exit codes only for the hosted prepare subprocess.
const codes = new Map([
  [81, 'invalid_publication_input'],
  [82, 'incompatible_publication_base'],
  [83, 'publication_base_integrity_failed'],
  [84, 'publication_build_failed'],
  [85, 'publication_asset_compatibility_required'],
  [86, 'publication_output_invalid'],
  [87, 'publication_prepare_unknown'],
]);

export function prepareExitCode(error) {
  for (const [code, reason] of codes) if (error?.message === reason) return code;
  return 87;
}

export function prepareFailure(error) {
  // Never pass the child's buffers to the provider diagnostic parser.
  return Object.assign(new Error(codes.get(error.code) ?? codes.get(87)), {
    code: error.code, killed: error.killed,
  });
}

export function publicationReporter(log, runId) {
  const run = /^\d+$/.test(runId ?? '') ? runId : 'local';
  let failure;
  let mode = 'unknown';
  return {
    mode(value) {
      if (['legacy', 'incremental', 'seed', 'full'].includes(value)) mode = value;
    },
    observe(event) {
      log(JSON.stringify({ run, mode, ...event }));
      if (event.event === 'error' && event.stage !== 'fail') failure = event;
    },
    finish(status) {
      if (status === 'idle' || status === 'succeeded') return;
      const { stage, attempt, reason } = failure ?? {};
      log('::error title=CMS publication::' + JSON.stringify({
        run, mode, status, stage, attempt, reason: reason ?? 'unknown',
      }));
      return { stage, attempt, mode, status, reason };
    },
  };
}

// Construct the notification from fixed values only, even if a caller passes a raw error.
export function publicationNotice(failure, runId) {
  if (!/^[1-9]\d*$/.test(runId)) throw new Error('invalid_run_id');
  const { stage, reason, attempt, mode, status } = failure ?? {};
  const step = ['claim', 'checkProtection', 'prepare', 'upload', 'authorizeActivation',
    'activate', 'verify', 'succeed'].includes(stage) ? stage : 'unknown';
  const diagnostic = stagingDiagnostic({ message: reason?.reason, httpStatus: reason?.httpStatus,
    code: reason?.network, killed: reason?.timeout === true });
  const cause = diagnostic.reason ?? diagnostic.network ?? (diagnostic.timeout ? 'timeout' :
    diagnostic.httpStatus >= 100 && diagnostic.httpStatus <= 599 ? 'HTTP ' + diagnostic.httpStatus : 'unknown');
  const result = status === 'failed' ? 'CMS公開失敗' : 'CMS公開結果の確認が必要です';
  const render = ['legacy', 'incremental', 'seed', 'full'].includes(mode) ? mode : 'unknown';
  const count = Number.isSafeInteger(attempt) && attempt > 0 ? attempt : 'unknown';
  return [result, '工程 ' + step + ' / 生成 ' + render + ' / 試行 ' + count + ' / 理由 ' + cause,
    'https://github.com/petite-adventure-films/official-site/actions/runs/' + runId].join('\n');
}
