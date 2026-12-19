# 本番URLでの生成予行（#616・#510・#573）

## 実行範囲

本番向けの完全な公開候補をローカルでビルドし、静的ファイルと添付の配信Workerを同じ世代にまとめる。production-rehearsal はビルド専用で、公開受付先・配備先・認証情報を持たない。既存の配備処理はこの値を拒否する。公開サイトのDNS、CMSの公開ボタン、本番D1/R2は変更しない。フォーム・Stripe・Webhookは #613 の別経路。

## 手順

1. 旧WPの変換結果と添付の照合を済ませる。空の隔離DBで現行の全マイグレーションを適用し、確認済みの旧添付台帳と対象の原本を揃える。移行環境にある試験記事・履歴・未確定ファイルは移さない。
2. importWordpressArticles の適用と再実行で追加0を確認。公開記事だけに linkImportedRoute を適用。queueMigrationPublication は隔離DBとローカルの保存先で実行し、候補ID集合を公開対象と全件照合する。既存の移行用リモートCLIを本番に向けない。
3. 完全な候補ファイルと受け渡し時のSHA-256を使い、リポジトリ直下から次を実行する。差分候補と出力先の上書きは拒否する。生成結果の output にある site の親ディレクトリ名が世代ID。

```sh
umask 077
PUBLICATION_TARGET=production-rehearsal PAF_CANDIDATE_SHA256="$expected" node cms/scripts/prepare-staging-release.mjs "$manifest"
node scripts/verify-production-rehearsal.mjs "$generation"
```

4. .local/production-rehearsal 配下の各世代には site、site.worker.mjs、site.publication.json、receipt.json がある。静的ファイルと配信Workerの組合せを固定し、検査で不一致があれば停止する。実行には ASSETS・DB・MEDIA の隔離バインディングを使い、旧添付とCMS画像、APIを静的配信に吸収させない。静的サイト単独で配備しない。

## 2026-12-19 のローカル結果

- 12月6日の変換済み864件の取込と再実行（追加0）。公開837件のみを選択し、非公開24件と下書き3件を除外。公開候補と記事ID集合一致。724 HTML・654転送、事前検査の指摘0。
- 本文の添付5,919件は候補と一致し、全件のサイズとSHA-256を照合。旧添付の登録済み6,496経路は同じ本番ホストへ301、確定6,472実体は直接閲覧可能。旧添付のうち公開候補外553件はCMS添付経路では404。旧URLの直接閲覧は [既存の合意](../011-wordpress-conversion/legacy-media-routes.md) に従う。移行CMSだけの原本登録17件は両経路とも404。
- ローカルworkerdで代表4ページ、画像取得、未許可と内部索引の拒否、破損時503と復旧後200を確認。DB・添付の全件検査は復元SQLiteとローカル原本を使用。
- 更新停止後の最終同期、移行CMS追加分の保全、実Access、実配備と公開・停止・再公開の照合、Turnstileと実送信・決済は別途確認する。ここで生成したものは予行用。

## 公開操作を含む隔離予行（#616）

停止したローカル Miniflare のテスト用データを使う。入力ディレクトリはリポジトリ直下の `.local/` の内側で、`d1/` と `r2/` はそれぞれ D1 と R2 の永続化先とする。両方のローカル識別子は `isolated510`。入力には CMS のマイグレーション、公開用コンテンツ、添付台帳と対応するオブジェクトが必要。リンクや特殊ファイルを含む入力は使わない。

```sh
umask 077
node cms/scripts/rehearse-isolated-publication.mjs .local/<テスト用ディレクトリ>
```

- 作業コピーへのイベント保存、公開、試行番号の不一致による停止失敗、現行版維持、再試行での公開停止、再公開を順に実行する。成功時の出力は published、withdrawn_after_failed_attempt、republished の順。
- CMS の完全生成用入力を使い、候補・Worker・静的ファイルと配信結果の一致を検査する。合格時だけプロセス内の配信先を入れ替える。イベント詳細は 200 → 404 → 200 とタイトルを照合する。
- 通信先を持たないローカル予行で、実際の Cloudflare 配備、キャッシュ、Access、署名付きアップロード、フォームや決済は検査しない。プロセス終了時に作業コピーを破棄する。生成物は従来どおり非公開の `.local/production-rehearsal/` に残る。テスト記事を含むため本番配備には使用しない。
