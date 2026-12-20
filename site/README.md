# Petite Adventure Films 公式サイト

[起動・テスト手順](../README.md) はリポジトリのルートで実行します。ブラウザテストは [E2Eの手順](e2e/README.md) を参照してください。

| ディレクトリ | 内容 |
| --- | --- |
| `src/` | Astroのページ、Reactコンポーネント、スタイル |
| `public/` | そのまま配信する静的ファイル |
| `data/` | 移行元データと素材の記録 |
| `worker/` | 配信、問い合わせ、Stripe決済・通知 |
| `scripts/` | 記事の変換、画像処理、配信ファイルの検証 |

Cloudflareの `official-site` のビルドルートは `site` です。本番の記事公開は [CMS](../cms/) と [公開ワークフロー](../.github/workflows/production-publication.yml) が担当します。生成アセットのURL接頭辞 `/_astro/` はリポジトリのディレクトリ名とは独立しています。
