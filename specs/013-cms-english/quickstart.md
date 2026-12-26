# #345 日英独立の受け入れ確認

移行検証CMSの /cms/blog/new から開始。検証用の新規記事を使い、公開後は /ja/blog/ と /en/blog/ で照合する。実施結果はPR #654 に記載。

| 操作 | 期待結果 |
| --- | --- |
| 新規で英語だけを保存・公開 | 日本語行なし。管理一覧には英語タイトル。英語詳細のみ200 |
| 後から日本語を追加 | 同じ記事IDに保存し、英語公開版は変化しない |
| 保存済み日本語の下書きから英訳 | タブ移動で依頼0回、翻訳選択で1回。英訳は非公開の下書き |
| 日英双方に入力し片方を公開 | 切り替えても未保存入力が残り、他方の本文を公開しない |
| 原文変更、再翻訳の中止・失敗・競合 | 原文の変更を知らせ、英訳の手直しや公開版を消さない |
| 両言語公開後に一方を編集・プレビュー | 公開版は更新操作まで維持し、認証外から下書きは見えない |
| 日本語・英語をそれぞれ単独で停止 | 停止した詳細は404、他方は200。対象一覧から消え、両側の相互リンクとhreflangを除去 |
| 再公開、二重送信、配備結果の再照合 | 当該言語だけを更新し、他方の状態を巻き戻さない |

## ローカルでの確認

リポジトリ直下で `pnpm --dir cms run preview:editions` を起動し、[新規記事](http://127.0.0.1:8788/cms/blog/new) を開く。別ターミナルで `node cms/scripts/seed-edition-preview.mjs` を実行すると、日英を公開後に両言語とカテゴリを変更した記事が毎回1件作成され、編集URLが表示される。公開確認で日本語の選択を外し、カテゴリだけを反映すると、どちらの本文も公開版に変化がないことを確認できる。

データは cms/.wrangler/blog-preview に残る。同じコマンドで再起動できる。ローカルでは AI を接続しない。翻訳処理は固定応答で試験する。Chromium 導入済みの環境では起動後に `CMS_EDITION_E2E=1 pnpm --dir cms exec playwright test editions.spec.ts` で確認する。

## 移行検証CMSへの配備

cms ディレクトリで認証先を確認後、次の順で実行する。対象は paf-cms-migration-db と paf-cms-migration のみ。未適用が 0027_blog_editions.sql だけの場合に適用し、適用済みなら2行目を省く。他の未適用分があれば内容を確認するまで停止する。

```sh
pnpm exec wrangler d1 migrations list DB --remote --config wrangler.migration.jsonc
pnpm exec wrangler d1 migrations apply DB --remote --config wrangler.migration.jsonc
pnpm exec wrangler deploy --config wrangler.migration.jsonc --keep-vars
```

Access 認証後に上表を実施する。CMS 内の公開版を確認するための配備で、公開サイトの生成・本番切替は含まない。
