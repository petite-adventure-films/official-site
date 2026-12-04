import targets from '../publication-targets.json' with { type: 'json' };

export function publicationTarget(value) {
  if (value === undefined || value === 'staging') return targets.staging;
  if (value === 'migration') return targets.migration;
  throw new Error('invalid_publication_target');
}
