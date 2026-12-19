# CMS からの本番公開（#616）

## 初期状態

version-4 へのワークフロー追加時は登録用ジョブだけが動く。CMS の公開操作、配備、メール送信は有効化しない。既存サイトのルートや DNS は変更しない。移行用トークンやフックは流用しない。

## 有効化前の確認

1. 非公開の paf-site-production を先に用意し、本番 D1・R2 の整合、復旧手順、CMS の Access 制限、Turnstile を確認する。公開ドメインを割り当てる作業は別に行う。
2. cms/wrangler.production-builds.jsonc の PRODUCTION_SITE を確認する。公開処理を中継する Worker に専用の PRODUCTION_BUILD_SECRET（32 文字以上）を設定する。初期設定では workers.dev と cron は無効。接続試験時に中継 Worker のみ指定の workers.dev ホストで受け付ける。認証なしのリクエストが拒否されることを確認する。
3. GitHub Environment の paf-production-publication を version-4 に限定し、専用の PRODUCTION_CLOUDFLARE_API_TOKEN と中継用の PRODUCTION_BUILD_SECRET を Secrets に、PUBLIC_TURNSTILE_SITE_KEY を Variables に設定する。メールは #596 の送信確認まで PRODUCTION_ALERTS を無効にしておく。
4. 公開承認後に中継 Worker と Environment で PRODUCTION_PUBLICATION を enabled にし、リポジトリ変数 PRODUCTION_DISPATCH を enabled にする。対象ブランチからの workflow_dispatch が受理されるか、キューが空の状態で確認する。CMS には専用の PRODUCTION_ACTIONS_TOKEN を設定し、最後に CMS の PRODUCTION_PUBLICATION を enabled にする。
5. 初回は 1 件だけ操作し、Actions、配備バージョン、サービスバインディング経由の __release.json、CMS の公開履歴を照合する。失敗時は CMS と GitHub の起動を止め、進行中のジョブと実際の配備先を確認する。起動停止では既存の配備は戻らない。

## 記録と再試行

本番の候補は R2 の production-publication/ 配下に内容の SHA-256 を含むキーで保管する。D1 で取得と有効化をそれぞれ一度だけ許可する。配備応答が失われた場合は再配備せず、配備一覧と対象バージョンのマーカーを照合する。照合できない場合は結果を未確定のまま保つ。手動再実行前に操作 ID、試行番号、候補と成果物のハッシュを確認する。

## 配備を伴わない接続試験

version-4 の production-publication.yml を workflow_dispatch で起動し、connection_test を true にする。connection だけが成功し、register と publish がスキップされることを確認する。対象は本番サイト Worker の配備履歴の読み取り。公開キューの取得、サイトの更新、通知は行わない。CMS の通常の起動要求はこの入力を省略する。
