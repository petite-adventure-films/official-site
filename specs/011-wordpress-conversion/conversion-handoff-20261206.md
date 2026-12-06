# 正式変換の再現・リンク照合と引渡し（ #338 / #492 / #471 ）

2026-12-06、最新 `version-4`（ PR #542 ）から `codex/issue-338-conversion-handoff` で実施。実装・検証・レビュー: Codex。実行承認・受入: 利用者。 #391 を基準に #338 / #339 / #471 を進める指示に基づく。

## 確認済みの成果

11/25公開837件、11/27非公開intake27件、11/28確定asset対応を用いて、現在の正式adapterで2回再変換した。864候補・停止0、元publish837/private24/draft3。2回の全出力は11/28の確定成果ともbyte単位で同一（SHA-256 `c84c529cd89af07efbc7755789da435ecc4d31e80c013dac84c05627a41a295d`）。全件 `publish:false` を維持する。CMS保存形式・実asset対応の実入力検査3件成功。

入力/出力/ログのhashは [機械可読記録](conversion-handoff-20261206.json)。実データはGit対象外 `.local/wordpress-conversion/` へ0600で保全する。これは新しい取込・公開・最終同期ではない。 #489 の12/06公開再取得は差分0だが、非公開27件の最新再取得は未実施。

## 本文内リンク

`audit-wordpress-internal-links.mjs` を追加。変換候補内のhrefを再帰的に調べ、本体サイトの生成HTMLと登録済み経路の転送先を照合する。画像asset参照、リンクではない平文URL、外部サイト、サイト全体のナビゲーションを検査済みとは扱わない。詳細には非公開情報を含むためローカル新規0600出力のみ、標準出力は状態別集計に限定する。

以前の全件HTML検査はcanonicalページを検査したもので、検証用出力には記事別の転送設定を追加していなかった。保全DBを読取専用で開き、正式 `PublicationUrls.plan` を使って591記事の経路を再生成。お知らせ246件は年別一覧のアンカーであり、この詳細経路数には含めない。

転送を含むローカルWorkers Static Assetsで、公開本文の339参照・160種類のURLを実HTTP検査した。初回144種類200/16種類404。末尾スラッシュのない旧イベントURL10種類は転送元に一致せず404となったため、保持済み旧経路から現在経路への転送にスラッシュなしも含めた。経路所有者・canonical・記事内容は変更しない。スラッシュ修正後154種類200/6種類404。旧10種類は一段301→200。既存HTMLへのスラッシュ自動補正と、HTMLのない旧転送元を区別する。

スラッシュ修正後に残った6種類（公開本文26参照）は `/contact_jp/`、`/order_jp/`、`/online_shop.php`、`/films/13599/`、`/制作日誌/`、`/index.php?lang=en`。旧サイトを実HTTPで再確認した結果、作品13599は `/films/atarashikimura/` への301→200だったため、この転送を追加し、移行先でも301→200を確認。残る5種類は旧サイトでも404。利用者は2026-12-06に元リンクを保持して既知の不達として記録する扱いを承認した。最終結果は155種類200/5種類既知404。存在未確認の転送先や外部ショップを推測しない。`en.petiteadventurefilms.com` の移行を再開する根拠にも使わない。

非公開本文から元非公開記事への57参照は、非公開対象の存在まで照合。公開HTMLに生成して到達検査を通さない。2026-12-06に利用者が「CMSの該当記事へつなぐ」方針を承認。認証下での接続は追加 #544 で実装・検証済み。元URLは原本に保持する。非公開本文から公開ページへの4参照、下書きから公開ページへの2参照は生成先を静的照合した。非公開の個別URL・IDはGitに記録しない。

## 再現

Node 24を使用。以下の出力名は未使用名へ変更する。

```sh
node astro/scripts/prepare-wordpress-nonpublic.mjs \
  .local/wordpress-conversion/public-20261125.json \
  .local/wordpress-conversion/nonpublic-intake-20261127.json \
  .local/wordpress-conversion/handoff-new.json \
  .local/wordpress-conversion/asset-map-20261128-a.json
node astro/scripts/audit-wordpress-internal-links.mjs \
  .local/wordpress-conversion/handoff-new.json .local/full-year-archive-build \
  .local/wordpress-conversion/handoff-route-plans-20261206.json \
  .local/wordpress-conversion/handoff-links-new.json
```

経路計画は保全SQL `all-routes-after-20261206.sql` を独立SQLiteへ復元したDBと、正式公開validatorを通した全件生成入力から作成。再生成用の `handoff-route-plans-20261206.ts`、HTTP前後結果、ログもローカル保全。静的監査のslash-variant-unverifiedはHTTP結果と区別する。今回は95参照が既存HTMLの自動補正で到達した。公開先への配備検査ではない。

## 親Issueへの引渡しと残作業

- #338 / #492: 正式変換・schema・再現性は確認済み。公開旧経路は到達/既知不達を整理済み。追加 #544 の非公開参照57箇所のCMS接続と専用環境の実操作まで完了し、変換成果の引渡し条件を満たした。[実装・実確認](nonpublic-links.md)。確定入力・成果・検証記録を #471 へ渡す。
- #339 / #494: 6,472実体・6,820 URLの登録と配信照合は既存証拠で完了。旧添付URL転送と原本・実体・台帳の[引渡し](media-handoff-20261206.md)も完了。旧/新HTMLと資産の互換性は #498 / #499 、独立保管・復元試験の実施は #509 が担当する。
- #471 / #495 / #496: 864件取込・再送、5種類の再編集/公開/復元は既存証拠で確認。監督ログイン/非公開閲覧・許可外拒否は利用者報告で確認済み。[取込結果の引渡し](rehearsal-handoff-20261206.md)で環境差・未測定・再実行/復元手順も整理済み。独立復旧の実施は #509 、本番同期は #510 / #389 / #332 で継続。CMS認証の確認を専用公開サイトの2人の受入完了へ拡張しない。
- #543: 初回取込後の更新差分の安全な適用は追加Issueへ分離。 #391 配下・Project 4「1 データ移行」で管理し、 #495 / #496 の当初範囲を黙って増やさない。切替直前の実行は #510 。

作業順は #338 → #339 → #471 の残条件を確認・処理し、追加作業は #391 とProjectに明示する。全件公開配備・表示受入は #394 、容量と単記事公開は #499 の既存計画との依存を記録する。本番・DNS・公開状態は変更していない。残時間の見積は未確定。

## 検証・レビュー

本文変換/入力差分/リンク監査53件、経路所有権/全5種類の実生成15件、配備manifest6件、実864件の保存形式3件が成功。CMS型検査、監査スクリプトのlint、diff検査成功。初回の配備検査ではスラッシュなし転送元を既存validatorが拒否したため、転送元だけを対応し、転送先/canonicalの制約と外部・query・fragment・wildcardの拒否を維持した。権限制限下で待機した隔離DBテストを終了し、権限付きで再実行した結果を採用。ローカルHTTP160種類の結果は上記のとおり。専用環境への今回コードの配備は未実施。
