// https://www.figma.com/design/hk5yiH5HW5Es7RMSzzJIIa?node-id=245-3201
import { useEffect, useState } from 'react';
import { Alert, Button, CircularProgress, Typography } from '@mui/material';
import { Section } from '../../components/Layout';
import { api } from '../../lib/api-client';
import type { BackupStatus } from './status';

const titles = {
  empty: '初めてのバックアップ',
  preparing: 'バックアップを作成しています',
  ready: 'ダウンロードできます',
  failed: '作成できませんでした',
  expired: 'ダウンロード期限が切れました',
};
const date = (value: string) =>
  new Date(value).toLocaleString('ja-JP', {
    timeZone: 'Asia/Tokyo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }) + '（日本時間）';
const size = (n: number) =>
  n >= 1e9
    ? (n / 1e9).toFixed(2) + ' GB'
    : n >= 1e6
      ? (n / 1e6).toFixed(2) + ' MB'
      : n.toLocaleString('ja-JP') + ' バイト';

export function BackupPage() {
  const [status, setStatus] = useState<BackupStatus>();
  const [error, setError] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    const read = () =>
      api<BackupStatus>('/api/backups', { signal: controller.signal, cache: 'no-store' })
        .then((next) => {
          if (!controller.signal.aborted) setStatus(next);
        })
        .catch(() => {
          if (!controller.signal.aborted) setError(true);
        });
    let timer: number | undefined;
    if (!busy && !error) {
      if (!status) void read();
      else if (status.state === 'preparing') timer = window.setTimeout(read, 5000);
      else if (status.state === 'ready') {
        const delay = Date.parse(status.expiresAt) - Date.now();
        timer =
          delay > 2147483647
            ? window.setTimeout(read, 2147483647)
            : window.setTimeout(
                () => setStatus({ state: 'expired', lastCreatedAt: status.createdAt }),
                Math.max(0, delay),
              );
      }
    }
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [busy, status, error]);
  async function create() {
    if (busy) return;
    setBusy(true);
    try {
      setStatus(await api<BackupStatus>('/api/backups', { method: 'POST', body: '{}' }));
    } catch {
      setError(true);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="flex flex-col gap-cms-section">
      <div className="flex flex-col gap-cms-heading">
        <Typography component="h1" variant="subtitle2">
          バックアップ
        </Typography>
        <Typography variant="body2">
          月に1回を目安に、記事や画像、PDFなどをまとめて外付けドライブに保存してください。
        </Typography>
      </div>
      {error ? (
        <Alert
          severity="error"
          action={
            <Button
              onClick={() => {
                setStatus(undefined);
                setError(false);
              }}
            >
              状態を確認
            </Button>
          }
        >
          作成状況を確認できませんでした。通信を確認して、もう一度状態を確認してください。
        </Alert>
      ) : !status ? (
        <CircularProgress aria-label="作成状況を確認中" />
      ) : (
        <Section label={titles[status.state]}>
          <div className="flex flex-col gap-cms-list-y items-start">
            <Typography component="h2" variant="subtitle2">
              <span role="status">{busy ? '作成を依頼しています' : titles[status.state]}</span>
            </Typography>
            {status.state === 'ready' ? (
              <>
                <dl className="grid grid-cols-[auto_1fr] gap-x-cms-content gap-y-cms-heading m-0">
                  {Object.entries({
                    データの対象日時: status.dataAt,
                    ファイル作成日時: status.createdAt,
                    ダウンロード期限: status.expiresAt,
                  }).map(([key, value]) => (
                    <div key={key} className="contents">
                      <Typography variant="body2" component="dt">
                        {key}
                      </Typography>
                      <Typography variant="body2" component="dd">
                        {date(value)}
                      </Typography>
                    </div>
                  ))}
                </dl>
                <div className="flex flex-wrap gap-cms-list-x">
                  <Button
                    component="a"
                    disabled={busy}
                    variant="contained"
                    href={`/api/backups/${encodeURIComponent(status.id)}/download`}
                    download
                  >
                    ダウンロード（{size(status.bytes)}）
                  </Button>
                  <Button disabled={busy} onClick={create}>
                    新しく作成
                  </Button>
                </div>
              </>
            ) : (
              <>
                <Typography variant="body2">
                  {
                    {
                      empty: '作成には時間がかかります。準備ができたら、この画面からダウンロードできます。',
                      preparing:
                        'この画面を閉じても作成は続きます。しばらくしてから、もう一度この画面を開いてください。',
                      failed:
                        '時間をおいてからもう一度お試しください。繰り返し失敗する場合は、管理担当者にご連絡ください。',
                      expired: '保存するには、もう一度バックアップを作成してください。',
                    }[status.state]
                  }
                </Typography>
                {status.state !== 'preparing' && (
                  <Button variant="contained" disabled={busy} onClick={create}>
                    {status.state === 'failed'
                      ? 'もう一度作成'
                      : status.state === 'empty'
                        ? 'バックアップを作成'
                        : '新しく作成'}
                  </Button>
                )}
                <Typography variant="caption">
                  前回の作成日時　
                  {status.lastCreatedAt ? date(status.lastCreatedAt) : 'まだ作成されていません'}
                </Typography>
              </>
            )}
          </div>
        </Section>
      )}
      <Section label="外付けドライブに保存する手順">
        <div className="flex flex-col gap-cms-heading">
          <Typography component="h2" variant="subtitle2">
            外付けドライブに保存する手順
          </Typography>
          <ol className="m-0 pl-cms-content list-decimal flex flex-col gap-cms-heading">
            {[
              'ダウンロードが終わったら、保存先のフォルダーを開きます。',
              '日付の入ったファイルを、解凍せずに外付けドライブへコピーします。',
              'コピー先で、ファイル名とサイズが元のファイルと同じか確認します。',
              'パソコンで取り出し操作をしてから、ドライブを外します。',
            ].map((step) => (
              <Typography component="li" variant="body2" key={step}>
                {step}
              </Typography>
            ))}
          </ol>
          <Typography variant="caption">
            CMSでは外付けドライブへのコピー完了を確認できません。非公開の記事も含まれるため、ドライブは安全な場所に保管してください。
          </Typography>
        </div>
      </Section>
    </div>
  );
}
