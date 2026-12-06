import { Button, Chip } from '@mui/material';
import { useState } from 'react';
import { StatusDialog } from '../../../components/StatusDialog';
import { type PublicationAction, type usePublication } from '../hooks/usePublication';

export function PublicationControls({ publication, title, blocked }: {
  publication: ReturnType<typeof usePublication>;
  title: string;
  blocked: boolean;
}) {
  const [action, setAction] = useState<PublicationAction | null>(null);
  const published = publication.state?.published;
  const disabled = blocked || publication.busy || publication.processing ||
    publication.hasPendingRequest || !publication.state?.enabled;
  const withdrawing = action === 'withdraw';

  return <>
    <div className="flex flex-wrap items-center gap-cms-actions">
      <Chip size="small" label={published ? '公開済' : '下書き'} />
      <Button variant="outlined" color="success" disabled={disabled} onClick={() => setAction('publish')}>公開</Button>
      {published && <Button variant="outlined" disabled={disabled} onClick={() => setAction('withdraw')}>公開停止</Button>}
    </div>
    <StatusDialog
      open={action !== null}
      title={withdrawing ? 'この記事の公開を停止しますか？' : 'この記事を公開しますか？'}
      subject={title || '（タイトル未入力）'}
      description={withdrawing ? '記事をサイトから取り下げ、下書きとして残します。' : '現在の内容をサイトに公開します。'}
      confirmLabel={withdrawing ? '公開を停止する' : '公開する'}
      confirmColor={withdrawing ? 'primary' : 'success'}
      onCancel={() => setAction(null)}
      onConfirm={() => {
        setAction(null);
        if (action) void publication.submit(action);
      }}
    />
  </>;
}
