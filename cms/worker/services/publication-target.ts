import targets from '../../publication-targets.json';

export function publicationTarget(value: string | undefined) {
  if (value === undefined || value === 'staging') return targets.staging;
  if (value === 'migration') return targets.migration;
  throw new Error('invalid_publication_target');
}
