import targets from '../publication-targets.json' with { type: 'json' };

export function publicationTarget(value) {
  if (value === undefined || value === 'staging') return targets.staging;
  if (value === 'migration') return targets.migration;
  throw new Error('invalid_publication_target');
}

// Build-only target. Never return a coordinator, deploy config or Worker name.
export function buildTarget(value) {
  if (value === 'production-bundle') return {
    siteOrigin: 'https://www.petiteadventurefilms.com',
    outputDirectory: '../.local/production-bundle/site',
  };
  if (value !== 'production-rehearsal') return publicationTarget(value);
  return {
    siteOrigin: 'https://www.petiteadventurefilms.com',
    outputDirectory: '../.local/production-rehearsal/site',
  };
}
