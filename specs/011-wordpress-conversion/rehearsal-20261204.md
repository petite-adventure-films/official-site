# 全件未公開取込のリハーサル（ #496 ）

> 現在の終了範囲・受領済み確認・残作業は[12/06の結果引渡し](rehearsal-handoff-20261206.md)を正本とする。以下の未完了表記は実施当時の記録であり、監督の非公開閲覧/許可外拒否や後続の旧URL照合を未確認へ戻さない。


実施・差分レビュー: Codex。実行承認: 依頼者の続行指示。受入担当: 依頼者（認証・画面操作は未受入）。作業ブランチ `codex/issue-496-migration-rehearsal`、分岐元・統合先 `version-4`。対象は取得済み864件の専用環境への未公開取込。WordPressの最終スナップショットや本番切替の完了を意味しない。

## 入力・環境・実行

Node 24.22.3、取込処理は PR #521 の版。専用 `paf-cms-migration-db` と登録済み `paf-cms-migration-media` を使用。Web経路は `workers_dev: false` / `preview_urls: false` のまま。一般公開・旧URL所有権の割当は行っていない。

入力 `exceptions-final-c-20261128.json` のSHA-256は `c84c529cd89af07efbc7755789da435ecc4d31e80c013dac84c05627a41a295d`。元公開837件、元private24件、元draft3件。既存の5件を保持して859件を追加し、全864件をCMS下書きとして登録した。同じ入力・範囲の再実行は追加0件、全CMS IDが一致。元private/draftの区別は原文付き台帳に残る。

- 全件実行（全件事前検査を含む）: 115.97秒。
- 同じ入力の再実行: 5.24秒。
- 時間はこの環境での1回の実測。バックアップ・受入確認を含まず、本番や最終差分同期の見積へそのまま適用しない。

取込CLIの入力・hashは [取込契約](article-import-20261204.md) と同じ。上限を `--apply --limit 864` とし、毎回新しい出力名を指定する。私的成果は `.local/wordpress-conversion/` 内の `articles-all-20261204.json` と `articles-all-replay-20261204.json`、対応する `.log`。原本・診断・SQLはGit対象外、0600で保全する。

## 全件照合と復元

取込直前の `rehearsal-before-all-20261204.sql` と取込・再実行後の `rehearsal-after-all-retry-20261204.sql` を別々のインメモリSQLiteへ復元する。稼働D1を巻き戻す操作は行わない。初回SQLダウンロードは `terminated` で中断したため、部分ファイルを保持し、同じ署名付き書出しURLから別ファイルへ転送を再開した。部分ファイルを検証成功の根拠にしない。署名付きURLを含むログもGit対象外に保持する。

```sh
node cms/scripts/audit-wordpress-articles.mjs \
  .local/wordpress-conversion/exceptions-final-c-20261128.json \
  .local/wordpress-conversion/rehearsal-before-all-20261204.sql \
  .local/wordpress-conversion/rehearsal-after-all-retry-20261204.sql \
  .local/wordpress-conversion/rehearsal-audit-20261204.json \
  c84c529cd89af07efbc7755789da435ecc4d31e80c013dac84c05627a41a295d
```

検査は全旧IDの一意対応、原文と変換行のhash、元状態、CMS保存payload、作成metadata、既存5件の全列不変を確認する。原文内の元日付・URL、分類・本文・assetId・変換/除外記録を含む行全体を比較する。添付・URL台帳・分類・URL所有権など取込対象以外の全テーブルの不変、公開状態/操作/履歴/旧ID紐付け0、入力metadataの保持も確認する。実体の再ダウンロード検査は [添付検証](media-migration-20261128.md) に依拠し、今回は実D1参照validatorと保存値・台帳の不変を検証する。

## 検証結果

全864件一致（blog338・news246・event236・pressCoverage23・video21）。元publish837・private24・draft3を保持。既存5件と他17テーブルは不変、公開状態・操作・履歴・旧ID紐付け0。両SQLともintegrity_check=ok、外部キー違反0。添付6,472件とURL台帳6,820件を維持。

- 直前SQL: 12,296,113 bytes、SHA-256 `3a85b0300333af42cfb4c76d10a829850a8ed528f2ab4c8a0744d9a93c842442`。
- 完了SQL: 37,932,892 bytes、SHA-256 `1979c4f3088fcc59c18bf52a8e38bcdb7aef4cf0b999feda8e75ad0580b78984`。
- 集計: `rehearsal-audit-20261204.json`。非公開の個別値は含めず、全原文付きSQL・取得原本とともにローカル保全。

CMS回帰168成功・3skip（実入力等の環境変数待ち）、運用スクリプト32成功（新規照合11件を含む）、型検査成功。実入力は今回の専用D1取込・再実行とSQL復元照合で検証。照合テストでは本文欠損・状態/hash改変・記事欠落/追加・既存記事変更・添付変更・公開状態混入・入力hash違いを拒否した。UI変更なし、実環境ログイン・画面操作をこの自動検査で代用しない。

## 残条件と引き継ぎ

- 専用CMSのAccess設定・専用Worker接続・匿名/不正JWT遮断は [認証経路の確認](migration-access.md) で実施済み。開発担当の実ログインは確認済み。監督と許可外アカウントの実ログイン確認は未完了。コード上の認証テストと実環境確認を区別する。
- 専用環境で5種類の代表タイトルの再編集・保存・再読込・原状復帰を確認済み（[保存値照合と更新版数](editor-roundtrip-20261205.md)）。再公開は未実施。公開アダプターは既存staging用であり、専用環境へそのまま流用しない。非公開27件は公開テストの対象にしない。
- 元公開日・旧URLの公開経路への接続、英語等の範囲、40MiB manifest制限、最終スナップショットと差分同期、独立保管・リモート復元運用は未完了。
- #391 / #484 へは今回の取込実測と未完了を渡す。残作業の実作業時間・認証設定等の外部待ち・最終同期の見積は未確認。 #373 / #471 / #495 / #496 はOPENを維持する。
