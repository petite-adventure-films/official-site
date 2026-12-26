# #345 検証実装と合意仕様の差

PR #654 の旧版（9211b9d8）は日本語公開版を前提とする旧試作。英語だけの記事を扱うには以下の変更が必要。

- [下書き](../../cms/worker/repositories/english-drafts.ts) は日本語公開版から原文を取得している。保存済み下書きも翻訳元にし、手入力は原文不要にする。
- [公開処理](../../cms/worker/services/english-publication.ts) の日本語公開チェックを選択言語の検証に置き換える。URLは共通記事で管理する。
- [0026](../../cms/migrations/0026_blog_english_publications.sql) の連動取り下げを後続の移行で解消する。適用済みの定義は直接編集しない。
- [検証表示](../../cms/worker/adapters/migration-english.ts) と [静的生成](../../site/src/i18n/site.ts) の日本語公開集合への依存を外す。

移行済み記事のID・既存日本語URL・公開状態を保ち、既存履歴を削除しない。
