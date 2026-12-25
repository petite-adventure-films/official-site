# #345 現行実装の確認と判断

基準は main の a868931e7。以下の英語対応は設計案。

- [下書きの初期定義](../../cms/migrations/0001_content_drafts.sql) と [公開履歴](../../cms/migrations/0004_publication_history.sql) は記事ID中心。日本語本文に英訳を埋めると英訳の修正でも日本語の版が変わる。英語の記録を同じ記事IDに関連付けて分ける。
- [公開停止と履歴整理](../../cms/migrations/0019_publication_withdrawals.sql) では、公開を止めても publication_state が残り、公開履歴は直近3版に整理される。公開判定は active_publications を使い、比較用原文を別途保持する。
- [公開処理](../../cms/worker/services/publication.ts) は配備結果が不明な場合に再照合する。翻訳は成功確定後に依頼し、再照合時も同一依頼を二重作成しない。現在の publication_single_active は既存テーブルにしか効かないため、英語配備に独立したロックを作ると日英を同時配備できてしまう。共通の配備受付で直列化する。
- [ブログ](../../cms/src/features/blog/draft.ts) と [記事3種](../../cms/src/features/articles/draft.ts) は構造化本文を使い、[イベント](../../cms/src/features/events/draft.ts) は専用項目を持つ。種別ごとに翻訳対象の抽出と書き戻しを対で定義する。
- [差分公開](../008-incremental-publication/spec.md) と #344 の試訳は接続前。試訳のWordPress数値IDやslugを英訳の主キーにしない。移行後のCMS記事IDへの対応が一意に確認できない記事は対象から外し、照合してから再開する。
