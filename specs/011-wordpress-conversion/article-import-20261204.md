# 再開可能な未公開記事取込（ #495 ）

> 現在の終了範囲・受領済み確認・残作業は[12/06の結果引渡し](rehearsal-handoff-20261206.md)を正本とする。以下の未完了表記は実施当時の記録であり、監督の非公開閲覧/許可外拒否や後続の旧URL照合を未確認へ戻さない。


実施・レビュー: Codex。受入・実行承認: 依頼者（2026-12-01続行指示、専用環境と未公開取込の合意を継続）。ブランチ `codex/issue-495-resumable-article-import`、分岐元・統合先 `version-4`。全件リハーサルは #496 、本番移行・独立バックアップは別の受入工程とする。

## 契約

- CLIは専用 `paf-cms-migration-db` だけへ接続する。既存stagingや本番の接続先を引数で受け取らない。
- 入力は前工程の統合事前検証JSON。呼出し時にファイルのSHA-256を明示し、全行の旧ID・原文hash・元状態・候補schema・資産/分類参照・重複と既存コピーを検査してから書き込む。
- 既定は読み取り専用。`--apply --limit N` は入力の**先頭N行**を固定した取込範囲とする。同じ引数の再送で次のN行へ進めない。上限を拡大した再実行で未登録行だけを追加する。
- 0015の `wordpress_import_reports` は入力hashとmetadata（元入力hash・添付宣言等）を保持し、`wordpress_article_imports` は旧IDを一意キーとして原文付き変換行・行hash・元状態・CMS ID・初回取込日時を保持する。既存の原本ファイルも保全し、DBだけから元ファイルのbyte表現を復元できるとはしない。
- 行台帳INSERTのtrigger内でCMS下書きを作成する。失敗時は台帳と記事の双方をロールバックする。応答消失/並行実行では保存済み行hashを照合して同じIDを返す。原文または候補が変われば自動更新せず停止する。
- CMSで編集した記事は同じ入力の再送で上書きしない。既存の旧ID紐付け・同タイプの同slug記事を正式記事へ付け替えない。本文が似ているだけの別コピーの自動同定は行わない。
- 記事の作成日は取込日時。WordPressの元日付・URL・状態は原文付き台帳へ残す。公開処理、旧URL所有権、`legacy_blog_links` の割当は行わない。一般公開は引き続き別工程。
- 成果・診断は `.local/` 配下の新規0600ファイルへ出力する。認証情報・非公開原文・タイトル・URL・DBの例外詳細を端末や公開Issueへ出さない。詳細診断にも私的情報を含み得るため、Git対象外から持ち出さない。

## 保全・復旧

専用D1に0001〜0014が適用済みであることを直前SQL書出しから確認した。本番の適用状態をこの確認で代用しない。`migration-before-articles-20261201.sql` は11,903,193 bytes、SHA-256 `3a5c56aed93b8fc49bfb6aea8601b76b60459af29b8ad9949a0d844c12fc1914`。独立インメモリSQLiteへ復元しintegrity_check=ok、外部キー違反0、記事/公開状態/公開操作0、添付6,472・URL台帳6,820を照合した。0015は専用環境だけに適用。

復旧では原本JSON・DB書出し・添付台帳/取得実体の組を残し、まず空の隔離DBへSQLを復元して件数・原文hash・assetIdを照合する。稼働DBを直接巻き戻さず、復元先・切替範囲を確認してから適用する。自動削除や既存記事への上書き復旧は実装しない。独立した外部保管、リモートD1/R2への復元、バックアップの定期運用受入は #474 の残条件。

## 実行方法

Node 24.22.3。入力・出力は `.local/wordpress-conversion/` 内、出力は未使用名にする。

```sh
# 読み取り専用の全件事前検証
node cms/scripts/import-wordpress-articles.mjs \
  .local/wordpress-conversion/exceptions-final-c-20261128.json \
  .local/wordpress-conversion/articles-preflight-new.json \
  c84c529cd89af07efbc7755789da435ecc4d31e80c013dac84c05627a41a295d
# 専用D1の保全・復元検査後、先頭5件だけを未公開取込
node cms/scripts/import-wordpress-articles.mjs \
  .local/wordpress-conversion/exceptions-final-c-20261128.json \
  .local/wordpress-conversion/articles-first5-new.json \
  c84c529cd89af07efbc7755789da435ecc4d31e80c013dac84c05627a41a295d \
  --apply --limit 5
```

同じ入力hash・上限で別の出力名へ再送する。失敗成果を成功成果として読まず、台帳と記事を再照合して続ける。入力差分は別の同期判断とし、既存行hashを書き換えて通さない。

## 検証

ローカルD1で原子的確定・失敗時rollback・応答消失・同時取込・固定上限の再送・編集済み保護・差分/未知資産/未知分類/公開要求/既存コピー拒否を検証した。取得済み全864件を5件→残り859件の順で取込、再実行で追加0件、全行の原文付き台帳と候補が入力に一致した。公開操作・公開状態・旧ID紐付けは0。実データをfixtureとしてGitへ複製していない。

取込専用7テスト（実入力検証含む）、CMS回帰168テスト（環境変数待ち3件skip）、運用スクリプト21テスト、型検査が成功。実入力検証は別実行で確認した。UI変更なし。2人での実ログイン・5タイプの画面再編集は #496 で未確認。

リモートの初回試行はmetadata書込み前に `ECONNRESET` で停止した。直接照会で記事・行台帳・入力台帳・公開状態がすべて0を確認。合成値1,000〜250,000文字のSELECTは成功し、サイズだけを原因とはしない。参照キャッシュhitでもproxyのprepare/bindが発生していた処理を取り除き、CPU処理の間にNodeのイベントループへ制御を返すよう修正した。[公式proxy APIの注意](https://developers.cloudflare.com/workers/wrangler/api/#getplatformproxy) と [D1の制限](https://developers.cloudflare.com/d1/platform/limits/) を確認。SDK内部の通信切断の根本原因を確定したとは扱わない。

## 専用D1での少数実行結果（2026-12-04）

修正後の `articles-first5-fixed-20261204.json` で先頭5件を作成。同じ入力・上限の `articles-first5-replay-20261204.json` は追加0件・既存5件でCMS IDが全件一致した。対象は元公開記事5件で、新CMSでは未公開。この少数試験後、残り859件（非公開27件を含む）の実取込を [全件リハーサル](rehearsal-20261204.md) で実施した。全864件の参照検証は専用D1の実asset/分類に対して成功した。

取込後書出し `migration-after-first5-20261204.sql` は12,296,113 bytes、SHA-256 `3a85b0300333af42cfb4c76d10a829850a8ed528f2ab4c8a0744d9a93c842442`。別SQLiteへの復元で、台帳5件・記事5件・入力metadata1件、公開操作/公開状態/旧ID紐付け0件を確認した。5件の原文付き行・行hash・原文hash・保存payloadが入力に一致し、version=1のまま。integrity_check=ok、外部キー違反0。添付6,472件・URL台帳6,820件も維持した。添付Workerの `/api/contents` は匿名HTTP 404。これは2人の実ログイン・非公開記事の認証境界確認の代わりにはしない。集計は `articles-first5-audit-20261204.json` に保存。いずれもGit対象外・0600。

参照キャッシュ修正後の実入力込み7テストは19.77秒で成功。修正前の113.29秒と同一端末で比較した参考値で、別環境や本番の所要時間保証ではない。通信切断の診断を残し、成功した再送と混同しない。

## 未完了

全件未公開取込の結果は [全件リハーサル](rehearsal-20261204.md) を参照。専用CMSの到達経路と許可済み2人の認証境界、5種類の代表再編集、旧URLと元公開日を公開経路へ接続する受入、最終同期・英語等、40MiB公開manifest制限、独立バックアップ/復元。本番環境の適用と移行可否判定は未実施。残作業・外部待ちの時間見積は未確認。
