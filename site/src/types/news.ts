export type News = {
  id: number | string;
  cmsPath?: string;
  legacyAnchor?: string;
  cmsMarker?: string;
  title: string;
  content: string;
  published: string;
};
