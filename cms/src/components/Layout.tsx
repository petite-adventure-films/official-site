import { contentSections, contentLabels, type ContentType } from '../features/articles/draft';
// Figma: https://www.figma.com/design/hk5yiH5HW5Es7RMSzzJIIa?node-id=26-477
// EditorLayout: node-id=26-339; Section: node-id=23-611; Field: node-id=23-663
import { useId, type ReactNode } from 'react';
import { Typography, Link } from '@mui/material';
// https://www.figma.com/design/hk5yiH5HW5Es7RMSzzJIIa?node-id=245-3179
const icons: Record<ContentType, string> = {news:'📢',event:'📅',blog:'📝',pressCoverage:'📰',video:'🎬'};
export function CMSLayout({ children, user, backups }: { backups?: boolean; children: ReactNode; user: string }) {
  const current = location.pathname.split('/')[2];
  const navigationOrder: ContentType[] = ['news', 'event', 'blog', 'pressCoverage', 'video'];
  return <div className="flex min-h-screen">
    <nav aria-label="管理メニュー" className="fixed inset-y-0 left-0 overflow-y-auto w-cms-nav shrink-0 bg-cms-navigation border-r border-cms-divider px-cms-content py-cms-section flex flex-col gap-cms-section">
      <Typography variant="body2">Petite Adventure Films<br />CMS</Typography>
      <div className="flex flex-col gap-cms-list-y">{navigationOrder.map(type => <Link key={type} href={`/cms/${contentSections[type]}`} underline="none" color="inherit" aria-current={current === contentSections[type] ? 'page' : undefined}><Typography variant={current === contentSections[type] ? 'subtitle2' : 'body2'}><span aria-hidden="true">{icons[type]}　</span>{contentLabels[type]}</Typography></Link>)}</div>
      {backups && <div className="border-t border-cms-divider pt-cms-content">
        <Link href="/cms/backups" underline="none" color="inherit" aria-current={current === 'backups' ? 'page' : undefined}>
          <Typography variant={current === 'backups' ? 'subtitle2' : 'body2'}><span aria-hidden="true">💾　</span>バックアップ</Typography>
        </Link>
      </div>}
      <Typography variant="body2" className="mt-auto break-all">{user}</Typography>
    </nav>
    <main className="ml-cms-nav min-w-0 flex-1 px-cms-page-x pt-cms-page-top pb-cms-page-bottom">{children}</main>
  </div>;
}
export function EditorLayout({ children, aside }: { children: ReactNode; aside: ReactNode }) {
  return <div className="flex gap-cms-section items-stretch min-h-[calc(100vh-var(--spacing-cms-page-top)-var(--spacing-cms-page-bottom))]"><div className="min-w-0 flex-1 flex flex-col gap-cms-section">{children}</div>
    <aside className="w-cms-aside shrink-0 border-l border-cms-divider pl-cms-content flex flex-col gap-cms-section">{aside}</aside></div>;
}
export function Section({ children, label }: { children: ReactNode; label: string }) {
  return <section aria-label={label} className="flex flex-col gap-cms-content">{children}</section>;
}
export function Field({ children, label, outlined = false, error, required = false }: { children: ReactNode; label: string; outlined?: boolean; error?: string; required?: boolean }) {
  const errorId = useId();
  return <fieldset aria-invalid={error ? true : undefined} aria-describedby={error ? errorId : undefined} tabIndex={error ? -1 : undefined} className={outlined ? 'relative rounded border border-cms-divider px-cms-input-x py-cms-input-y' : 'border-0 m-0 p-0'}>
    <legend className={outlined ? "absolute -top-cms-heading left-cms-heading bg-white px-cms-detail text-xs" : "text-sm mb-cms-heading"}>{label}{required && <Typography component="span" color="error" sx={{ fontSize: 'inherit' }}> *</Typography>}</legend><div className="flex flex-wrap items-center gap-cms-related">{children}</div>
    {error && <Typography id={errorId} variant="caption" color="error" className="mt-cms-detail block">{error}</Typography>}
  </fieldset>;
}
