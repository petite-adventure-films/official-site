# 公開サイト品質評価の初回記録（#475）

2026-12-07、正式取込データで生成したローカルの公開配備候補 `93bda199-9fda-4ca5-a7e1-eb7c141d5f71-1`（release hash `b194f248538e03c0a684d2da5ff001cc143f77afc3e60b1f13e235f045ab5d95`）を検査した。この記録の件数は当該候補のHTMLを指す。

## 静的HTMLで確認した範囲

| 確認項目 | 結果 | 残る確認 |
| --- | --- | --- |
| ページタイトルと言語指定（3.1.1、2.4.2） | 724ページすべてで `title` と `html[lang]` が空でない | ページ内容を識別できるタイトルと、本文に合った言語・部分言語の指定 |
| 画像の代替テキスト（1.1.1） | 6,289画像すべてに `alt` 属性あり。そのうち空は278ページの6,186画像 | 本文の記録写真・資料・画像リンクを優先し、周辺文で情報を伝えられているか確認。装飾画像の空の `alt` は維持 |
| 見出しと主領域（1.3.1、2.4.6） | 724ページすべてに `main` が1つ。723ページの `main` 内に `h1` がなく、例外の73号棟はサイト名と本文にそれぞれ1つある | ブログ・作品・お知らせ・トップ・73号棟で、見出し一覧からページの主題と構造を把握できるか確認 |
| 記事アンカーとDOM ID | `/news/archive/2020/` の2記事に `id="tweet-text"` がある | 記事アンカーと区別し、当該IDが参照されているか確認。WCAG 2.2では 4.1.1 は削除済み |
| 検索メタ情報 | 724ページすべてに description と canonical がある | 本文と description・canonical・構造化データの意味の一致、公開範囲とサイトマップの照合 |

空の `alt` の確認は、例えば本文内に写真が多数ある `/20170406/` と、装飾用の画像があるトップを比較して進める。空の件数は改修件数の見積もりには使わない。共通ヘッダーではサイト名を `h1` にしている。例えば `/blog/` および `/news/archive/2020/` の本文タイトルは `h2` から始まる。

配備候補を生成した後、リポジトリルートで次を実行する。レポートには確認対象のパスと各所見の件数が出る。

```sh
python3 astro/scripts/audit-public-html.py PATH_TO_RELEASE > audit.json
```

## 既存の確認と次に進める評価

| 確認対象 | 再利用する証拠 | #475で残る評価 |
| --- | --- | --- |
| 公開記事・お知らせの移植と到達経路 | [#394](https://github.com/petite-adventure-films/official-site/issues/394) の描画・URL・アンカー照合、[#497](https://github.com/petite-adventure-films/official-site/issues/497) の配備照合 | メタ情報・構造化データと本文の確認、読み上げでの到達と操作 |
| サイト全体の外観・ページ構造 | [#449](https://github.com/petite-adventure-films/official-site/issues/449) の限定照合 | トップ・ブログ・お知らせ・イベント・作品・73号棟・ショップ・問い合わせを入口に、PCとスマートフォンで主要操作を確認 |
| CMS管理画面・非公開データ | [#498](https://github.com/petite-adventure-films/official-site/issues/498) の正式データでの除外確認 | 匿名でCMS、下書きURL、配布ファイルへ到達できないかを、本番相当の配備で確認。新規添付は [#512](https://github.com/petite-adventure-films/official-site/issues/512) と接続 |
| WCAG 2.2 A・AA | この記録のHTML集計 | 自動検査を主要テンプレートへ追加し、キーボード・フォーカス・読み上げ・拡大・コントラスト・動画やPDF・入力エラーなどを達成基準ごとに確認。該当なしの根拠と未確認を記録 |

現段階では達成基準ごとの適合判定は保留。確認した不適合は修正Issueにし、評価結果と未解決事項を [#389](https://github.com/petite-adventure-films/official-site/issues/389) に渡す。[WCAG 2.2](https://www.w3.org/TR/WCAG22/)
