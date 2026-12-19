import { publish } from './production-publication.mjs';
import { publicationReporter } from './staging-diagnostics.mjs';
import { appendFile } from 'node:fs/promises';
const reporter = publicationReporter(
  (line) => console.log(line),
  process.env.GITHUB_RUN_ID,
);
reporter.mode('full');
let status = 'unknown';
try {
  ({ status } = await publish(process.env, reporter.observe));
} catch {
  console.error('Production job unavailable');
}
const failure = reporter.finish(status);
if (failure) {
  process.exitCode = 1;
  if (process.env.GITHUB_OUTPUT)
    await appendFile(
      process.env.GITHUB_OUTPUT,
      'failure=' + JSON.stringify(failure) + '\n',
    );
}
