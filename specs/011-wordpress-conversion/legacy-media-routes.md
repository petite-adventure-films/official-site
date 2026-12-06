# 旧添付URL転送（ #339 / #494 ）

## 契約

移行対象は本体WordPressの登録済み添付URL。元URL・記事・添付実体・assetIdは変更しない。添付の直接閲覧は許可する既存合意を維持し、専用検証サイトは引き続き許可済み2人だけが閲覧する。本番ドメイン・DNSの切替は対象外。

`wordpress_media_routes` は `/wp/wp-content/uploads/` 以下の正規化パスから既存source台帳への索引。各パス要素を一度だけ復号し、日本語・percent escapeの大小文字を同一視する。境界を変えるencoded slash/backslash、空要素、制御文字、不正escapeは拒否する。Unicode正規化・大文字小文字の置換・末尾スラッシュの補完は行わない。

複数の元URLが同じパスになる場合は同一hashの確定資産だけを許可する。別実体・除外との衝突、既存索引との相違は書込前に停止する。索引は変更不可とし、再送は追加0件。途中停止後は同じ入力hash・予定件数で残りだけを登録する。原本台帳は残す。

GET/HEADは確認済み資産の固定配信先へ301を1回返す。転送先を入力URLから組み立てず、queryを転送先へコピーしない。未知・承認済み除外・台帳上で未確定/登録のない資産は404で転送せず、台帳異常・DB障害は503。書込HTTPは405。資産本体の既存配信処理がR2実体のsize/hashを確認してから返し、実体欠損/不一致なら503にする。

移行サイトの該当パスだけWorkerを先に実行する。その他のページ・既存静的転送はASSETSを継続する。添付配信Workerにも同じ解決処理を配置する。経路の一覧APIや記事の外部公開は追加しない。

## 実行手順

Node 24を使用。全件事前検査は読み取り専用、書込には検査結果のhashと件数が必要。CLIの接続先は専用移行D1に固定し、結果は `.local/` の新規ファイル（0600）へ保存する。

```sh
node cms/scripts/register-wordpress-media-routes.mjs .local/wordpress-conversion/media-routes-preflight.json
node cms/scripts/register-wordpress-media-routes.mjs .local/wordpress-conversion/media-routes-applied.json --apply <inputHash> <paths>
```

書込前に専用D1をexportし、独立ローカルSQLiteで復元・integrity・全件事前検査/登録/再送を検証する。0017適用後、実D1の事前検査が同じ結果であることを確認して登録する。登録後のexportと復元で、索引とmigration管理以外の全テーブル不変を検査する。

サイトのコードだけを更新する場合も、手元の別版成果物で現在の公開物を上書きしない。今回の稼働版の確定済みmanifestをR2から読み取り、その配備に使用したcommit `f1332bc4e916f2ae4bc8418d8fe18ba021a09135` で再生成した。CSSの生成名の差は稼働中の参照名・CSS本体へ揃え、全1,173ファイルのHTTP内容hashと既存3転送ルールの一致を確認した成果物に今回のWorkerだけを接続する。以後の通常配備は `astro/wrangler.migration.jsonc` を使う。

`keep_assets` による旧静的サイトからの移行は、稼働時の資産ルーティング設定まで保持されて今回のWorkerが起動しなかったため採用していない。試行版は元の版へ戻した後、上記の内容照合済み成果物による配備へ変更した。[Cloudflareの資産保持API](https://developers.cloudflare.com/workers/static-assets/direct-upload/) の指定だけで挙動確認を省略しない。

## 2026-12-06の検証

- 元URL 6,820件、転送対象6,819 URL、正規化6,496経路、除外1 URL、衝突0。
- ローカル復元と実D1の入力hash一致。実登録6,496、再送追加0。
- 実登録前後で既存20テーブル一致。記事・原本・資産・公開履歴は変更なし。
- 実6,820 URLをローカルの実DBと解決処理で照合。確定資産へ301、除外404。
- 単体検証: Unicode/escape、別実体/除外の衝突、未確定資産、途中停止・再送、入力変化、GET/HEAD/POST、固定転送先、未知URL、DB障害、静的ページへの委譲。CMS型検査と書式検査も実施。
- 専用サイトの実HTTPで6,820元URLを照合: 6,819は正しい配信URLへ301、除外1件は404。不一致0。
- 全6,472実体のHEADで200・size/MIME/ETag一致（配信Worker内部で実体hash確認）。代表画像/PDFはGETしたbytesのSHA-256も一致。
- 匿名のサイト旧添付経路はAccessログインへ302、直接配信の未知添付は404。公開版マーカー不変、既存3転送一致。
- 全件HTTP確認は2026-12-06 14:06〜14:13 JSTに実施（約7分）。サイト版 `d75efa37-fbec-436c-9695-90cfc6441127`、添付配信版 `9a57943b-ab17-4fea-8771-ceb45e190e5c`。

| 証拠（Git対象外） | SHA-256 |
| --- | --- |
| 登録前SQL | `79a50b83e333c5864eceea6c41f8b689b5f8968cf9421f37c322b6598f7e1957` |
| 登録入力 | `d6807607f0064e8e1cdb51f789d042ee955f782718f5bcd291d81cc0b1fd20c6` |
| 登録後SQL | `238f08a0b225f87e7e9bda31d5969ef2c7f3cb5df2b20599fc202e8bc55f7a22` |

実HTTP集計 `media-routes-http-20261206.json` のSHA-256は `9931dbb931e9d58e029be84c915af8748d6813469a1fca4e648edee5680b5860`。

非公開由来の個別URLはGit・Issueに記載せず、元台帳と照合結果をローカル保全する。

## 残条件

本番の旧ドメインへの接続は切替時に行う。検証ホストでの到達を本番の転送完了と扱わない。全記事の画像の見え方・全件公開・HTMLと資産の版を戻すリハーサルは表示受入/公開計画へ引き継ぐ。 #339 / #494 の原本・実体・台帳の引渡しは[引渡し記録](media-handoff-20261206.md)で完了。独立保管・リモート復元試験の実施は #474 / #509 が担当し、今回のローカル復元をその完了と扱わない。
