import { prepareExitCode } from './staging-diagnostics.mjs';

try {
  await import('./prepare-staging-release.mjs');
} catch (error) {
  process.exitCode = prepareExitCode(error);
}
