# 専用CMSの認証経路（ #496 ）

作業ブランチ `codex/issue-496-migration-access`、分岐元・統合先 `version-4`。取得済み864件を保持する専用D1/R2へ、既存CMSの認証付きWeb経路を接続する。実施: Codex、受入: 依頼者。2人の実ログイン確認と代表再編集の完了まではT035/T036を未完了とする。

## 確認済みの前提

2026-12-04、利用者のCloudflareログイン後に対象アカウントを確認。既存AccessアプリはCMS stagingとsite stagingの2件で、専用移行CMS用は未作成。共通の既存Allowポリシーは監督・開発担当のメール2件のみを含む。個別メールはこの文書へ複製しない。既存ルールは変更しない。

認証はCloudflare Accessの判定とWorkerの署名/issuer/audience/期限/許可済み2人の検査を組み合わせる。APIと静的画面の両方で先にWorkerを実行する。認証設定欠落は拒否し、preview URLは無効を維持する。公開処理のstaging用adapterは専用環境へ流用しない。

## 配置・検証の順序

1. ビルドと既存認証テストを実行する。
2. `wrangler.migration.jsonc` で専用Workerを配置する。workers.dev/previewとも無効のまま。
3. 対象Worker限定のAccessアプリを準備し、許可対象2人・認証方法・有効時間を確認する。ブラウザー操作で新しいアクセス権を確定する直前に、ツールの確認ポリシーに従い利用者確認を受ける。
4. 専用のissuer/audience/originと許可済み2人を設定し、Access保護の実在を確認してからWeb経路を有効にする。
5. 認証なし/不正トークンの拒否、許可済み2人のログイン、CMSの未公開記事閲覧を確認する。個人ごとのログインを自動テストで代用しない。

## 現在の結果

CMSビルド・型検査成功、既存認証15テスト成功。専用Workerを配置済み（version `f94e5edb-a2a4-4765-8189-6fdf62ed2e8f`）。配置結果は `No targets deployed`、専用D1/R2のbindingを確認した。

2026-12-05、利用者の保存承認を受けて `PAF CMS migration` を作成。保存成功後の一覧と編集画面の両方で対象Worker `paf-cms-migration` を確認した。AccessアプリIDは `6f8cf6d1-6ee7-475b-bdb6-4a10be9a6f93`。許可ルールは既存の2人限定Allowのみ、One-time PINのみ、セッション24時間。共通ポリシーの内容は変更していない。フォームのPreview欄には `No destinations assigned` が残るが、保存済みDestinationsのWorker指定と実HTTPのAccess遮断を確認済み。

CMSのorigin/issuer/audience/許可済み2人は専用Workerのsecretに登録し、Gitへ値を置かない。`workers_dev: true`、`preview_urls: false`、`run_worker_first: true` で配置した。稼働version `7b9ba5c0-7392-4ead-8336-eb9aa976a376`。専用DB/R2のbindingを確認。記事の公開処理・既存stagingの変更はしていない。

専用URL: `https://paf-cms-migration.petiteadventurefilms2.workers.dev`。

匿名の `/`、`/cms/blog`、`/api/contents` と不正JWT付き `/api/contents` はすべてHTTP 302で所定のAccessログインへ転送され、各応答は143 bytes。本文・API応答は取得できなかった。証拠はGit対象外の `access-anonymous-20261205.json` と対応するheaders/body（0600）。これは許可外の実アカウントや正しい署名を持つ別audienceの実トークンによる確認を代用しない。署名/issuer/audience/期限/許可対象のコード検証は既存認証15テストで確認。

## 未確認と復旧

開発担当の実ログイン、元draft記事1件の表示、5種類の代表タイトルの再編集・保存・再読込・原状復帰は確認済み（[保存値照合](editor-roundtrip-20261205.md)）。監督の実ログイン、許可外実アカウント拒否、元private記事の画面確認、再公開は未確認。T035/T036は未完了を維持する。現行の公開adapterはstaging用のみであり、専用環境の公開処理は未接続。実データの一般公開はしない。

問題があれば `workers_dev: false` へ戻して専用configで再配置し、外部経路を閉じる。Accessルールを削除して接続を通すことはしない。DB/R2の記事・原本は保持する。認証情報・個別メール・非公開本文をGitやIssueへ複製しない。
