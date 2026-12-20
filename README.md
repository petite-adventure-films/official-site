# Petite Adventure Films

[公式サイト・SHOP](https://www.petiteadventurefilms.com/) と記事管理用CMSのリポジトリです。開発と公開の基準ブランチは `main` です。

## 新サイトとCMSをローカルで動かす

Node.js 24.x と pnpm 10.28.2 を使用します。以下はリポジトリのルートで実行します。

```sh
pnpm --dir site install --frozen-lockfile
pnpm --dir cms install --frozen-lockfile
```

| 目的 | 起動コマンド | ブラウザで開く場所 |
| --- | --- | --- |
| サイト・SHOPの画面を開発する | `pnpm --dir site dev` | [Astro](http://localhost:4321/) |
| 記事を編集する | `pnpm --dir cms dev` | [ブログ](http://127.0.0.1:5174/cms/blog)・[イベント](http://127.0.0.1:5174/cms/events) |
| CMSで公開した記事を確認する | CMSの起動を継続 | [ローカル公開先](http://127.0.0.1:4327/) |

両方を起動する場合はターミナルを分けます。CMSの起動時にローカルDBのマイグレーションが実行され、API（8787）と公開処理（8789）も起動します。記事を公開したら、処理の完了後にポート4327で確認してください。ポート4321はAstroの開発画面です。

### テストとビルド

```sh
pnpm --dir site test
pnpm --dir cms test
pnpm --dir site build
pnpm --dir cms build
```

ブラウザでの検証方法は[開発・実装ルール](docs/development-rules.md)を参照してください。ローカルでのビルドは本番への配備を行いません。

### 変更・運用の参照先

- [共通ルールと品質基準](docs/README.md)・[機能別の仕様と検証記録](specs/)
- [開発・運用の進捗](https://github.com/orgs/petite-adventure-films/projects/5)（閲覧権限が必要）
- [移行環境の記事公開](.github/workflows/migration-publication.yml)・[本番環境の記事公開](.github/workflows/production-publication.yml)

管理画面、契約・復旧担当は共有の運用ドキュメントを参照してください。ログイン情報や秘密鍵をリポジトリやIssueに書き込まないでください。

## 配信と旧環境

日本語サイトはAstroで生成し、Cloudflare Workersで配信します。記事の公開にはCMSと本番環境の記事公開ワークフローを使います。PRのマージだけでは記事は公開されません。

旧Nuxtのソースと配備履歴は `legacy/nuxt` と `develop` に残しています。旧配備は停止しています。旧WordPress・PHP・Docker構成は削除前の [32268744](https://github.com/petite-adventure-films/official-site/tree/32268744f2310f8281794533343b91d5d04f7be4) で参照できます。英語版と旧サーバーは別途管理します。
