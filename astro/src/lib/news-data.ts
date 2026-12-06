import { wpGetList } from './wp-api';
import type { News } from '@/types/news';
export async function getAllNews(): Promise<News[]> {
  const { data } = await wpGetList<News>('news', { per_page: -1 });
  return data.sort(
    (a, b) => b.published.localeCompare(a.published) || String(a.id).localeCompare(String(b.id)),
  );
}
