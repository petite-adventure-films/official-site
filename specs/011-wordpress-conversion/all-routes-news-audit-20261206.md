# 全件経路登録と旧お知らせ掲載位置（ #497 / #492 ）

実施・検証: Codex。実行承認・受入担当: 依頼者。ブランチ `codex/issue-497-all-routes-news-audit` は PR #536 統合後の `version-4`（`a5886232aed5cfc40a257ab773557af5de26f794`）から分岐し、同じ統合先へ戻す。専用移行環境のみを対象とする。

## 旧お知らせの照合

2026-12-05 21:58:44–21:58:51 JSTに、旧サイトのお知らせ246件・25ページを取得済み原本と照合した。旧APIのtitle/content/published/updatedが一致し、各HTMLの見出し・本文の表示テキスト・日付と順序も一致。`/news/` と `/news/page/1/` の同一内容も確認した。取得後のAPI全件再取得でも変化なし。ページごとの旧ID・位置・取得日時・HTML/API hashを保全した。

旧実装の `html/src/pages/news/index.vue`、`html/src/pages/news/page/[page].vue`、`html/src/composables/use-wp-get-list.ts`、`html/src/components/news/list.vue`、`html/src/components/Pager.vue` と照合した。旧一覧は10件ずつ（最終ページ6件）。記事単位の `news-{旧ID}` アンカーは旧HTMLで0件、旧list実装にも存在しない。移行台帳にある同名アンカーは移行先の補助経路であり、旧ページで実在したアンカーの証明には使わない。

この結果は観測時点の旧記事掲載位置。過去の全期間に同じページ番号だったことを保証しない。CMS優先の現在の一覧順とは異なるため、番号付き一覧の転送と全件到達確認は未完了のまま残す。

再現: Node 24で `node astro/scripts/audit-wordpress-news-routes.mjs <原本から作成したlocal入力> <新しいlocal出力ディレクトリ>`。入力は `{id, raw}` の配列。固定旧originのみを読み、件数・内容差や取得失敗は成功結果を作らず停止する。

- 入力: `.local/wordpress-conversion/news-routes-input-20261205.json`、SHA-256 `dc86eb768f0a035729d0f9880712e6c63cc008bbc2e4fbe44ed88ef4b771030e`
- 結果: `.local/wordpress-conversion/news-pages-20261205/result.json`、SHA-256 `15a776a1064efe796ecb8deafdad3d404f1937725a94a0390e3dea14dca2151c`
- 生HTML/APIも同ディレクトリの0600ファイルで保持。Gitには集計と再現方法のみを記録する。

## 全件経路登録

登録入力: `.local/wordpress-conversion/route-registration-input-20261205.json`、公開837件、SHA-256 `212518aa5d75757bac12eac902c94920136798c1e7a92dc72106d837fd968d29`。

直前保全: `.local/wordpress-conversion/all-routes-before-20261206.sql`、SHA-256 `5c0f09667449ca1f45d0cb6827f7bbfad2dbe6075e447c4b232d041c59e74992`。独立SQLite復元のintegrity/外部キー正常。記事864・経路5・公開5。前回の通信切断後も書込は発生していなかった。

2026-12-05の実事前検査は通信切断で失敗し、登録は未実施。読み取りだけを有限再試行し、全件照合の完了を待ってから順次登録する処理へ改善した。書込応答が失われた場合は自動再試行せず停止し、同じ入力・新しい出力先で台帳から再開する。

実事前検査は837件成功・書込0。applyは新規832/既存5、同じ入力の再送は新規0/既存837。対象はブログ311・イベント236・お知らせ246・メディア23・動画21、旧slug591と補助アンカー246。元draft/privateの経路登録は0。

登録後保全: `.local/wordpress-conversion/all-routes-after-20261206.sql`、SHA-256 `79a50b83e333c5864eceea6c41f8b689b5f8968cf9421f37c322b6598f7e1957`。独立復元でintegrity/外部キー正常。全837行の旧ID・行hash・CMS記事対応が入力と一致。既存5対応を保持し、591経路すべての所有者が期待するCMS記事。対象外の経路所有者は不変。

全テーブルを比較し、変更は `wordpress_route_links` と対象 `event_url_owners` だけ。全864記事・原文/取込/資産台帳・公開状態/履歴/操作・現行canonicalなど20テーブルは行全体が完全一致。公開は5件のまま、元draft/privateの公開0、公開操作はsucceeded19/noop5、失敗/未解決0。記事の新規公開・再配備は行っていない。

再現: 固定入力hashを指定して専用CLIで事前検査→ `--apply --limit 837` →同じ入力/新しい出力先で再送。各段階の出力は `all-route-registration-{preflight,apply,replay}-20261206.json`、独立照合は `all-routes-final-audit-20261206.json` と同名日の再現スクリプトに保全。すべてGit対象外0600。全件登録の完了と、代表5件だけの配信検証を区別する。

## 検証と残条件

Node 24.23.0。旧経路サービス6検査（5種類の実サイト生成、事前拒否、事前検査後の所有権競合、書込済み応答消失後の再送を含む）、読取再試行2検査、旧お知らせ照合2検査、CMS型検査が成功。UI変更なし。

番号付き一覧転送、全件表示・検索/sitemap/メタ情報とWP直接参照なしの全ビルド、容量制限、最終入力/同期、正式受入と本番移行は未完了。残作業の所要時間は未確認。Issue全体の完了や新しい記事の公開とは区別する。
