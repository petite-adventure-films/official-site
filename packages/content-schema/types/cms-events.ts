import type { EventPublication } from './event-publication';
export type ImportedRoute = { sourceId: number; contentId: string; type: string; path: string | null; anchor: string | null };
export type CmsEventRecord = { imported?: ImportedRoute; id: string; publishedAt: string; payload: EventPublication };
export type CmsEventTag = { id: string; name: string };
export type CmsEventSnapshot = {
  schemaVersion: 'cms-events/v1';
  events: CmsEventRecord[];
  filmTags: CmsEventTag[];
  eventTags: CmsEventTag[];
};
