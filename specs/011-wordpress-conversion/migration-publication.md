# 専用公開経路（ #496 ）

2026-12-05利用者合意: 公開操作の出力も監督・開発担当の2人限定サイトで検証する。実装担当・差分レビューはCodex、受入担当は依頼者。既存stagingの変更や本番切替は含めない。

## 固定した対象

`cms/publication-targets.json` をCMS・受付とNodeビルドの共通の対応表とする。`PUBLICATION_TARGET=migration` を専用CMS/受付/ビルドへ設定する。未指定は従来staging、未知値は拒否する。任意URLやディレクトリは設定できない。

| 対象 | 専用構成 |
| --- | --- |
| CMS | paf-cms-migration |
| 公開検証サイト | paf-site-migration |
| ビルド受付 | paf-publication-migration |
| D1 / R2 | paf-cms-migration-db / paf-cms-migration-media |
| サイト出力 | astro/.wrangler/deploy/migration-site |
| サイト設定 / 受付設定 | astro/wrangler.migration.jsonc / cms/wrangler.migration-builds.jsonc |

CMS originが対象と一致し、有効化フラグと秘密値が揃ったときだけ常設公開処理を接続する。一時ランナーは従来stagingに限定。公開成功の報告時と履歴確定時は両方とも専用サイトのリリースマーカーを照合する。CIのWorker名と対象が違えば通信前に拒否する。

既存のSTAGINGで始まる変数名とジョブテーブル名は互換性のため維持するが、値は専用Worker/Buildsへ個別登録する。既存stagingの秘密値を複製して専用環境へ流用しない。対象選択だけでは公開を有効化しない。

## 実接続の順序

1. コードをレビュー・検証し `version-4` へ統合。
2. 専用サイトは記事を含まない初期ページ、受付は専用D1/R2 bindingで、外部経路無効のまま作成。
3. 専用サイトに2人限定Accessを設定。ビルドのマーカー照合にはサイト専用Service Authを設定する。資格情報・権限設定の確定はツールの確認ポリシーに従う。
4. Access保存と対象Workerを確認してからサイト経路を有効化し、匿名拒否・許可対象の閲覧・サービス認証を実確認。preview URLは無効を維持。
5. 受付用の専用秘密値を登録し、認証拒否を確認。専用サイトのBuildsは `version-4`、自動push/preview配備は無効、Deploy Hookだけを使用する。
6. ビルドコマンドは既存のNode 24/ffmpeg手順を使い、公開コマンドは `PUBLICATION_TARGET=migration node cms/scripts/run-hosted-staging.mjs`。専用配備資格情報、受付キー、サイトService Authを設定。CMSと受付のHookも専用値にする。
7. 候補なしのidle実行で接続を確認してから、専用CMSに常設公開を有効化する。直前DB保全の後、元publish代表だけで公開・再公開・結果照合を行う。

既存の候補固定・単回配備許可・unknown時停止を維持する。一般公開の代替としてAccessを外さない。添付の既存直接URL公開は合意済みの別経路であり、今回変更しない。

## 残条件

専用サイト・受付・Access/Buildsの実設定と、代表記事公開は未実施。T038/T039およびT036全体は未完了。監督の実ログインと許可外実アカウント拒否も別途必要。

40MiBのmanifest制限、元公開日/旧URLの公開経路接続、最終入力確定・差分同期、本番配備と画面受入はこの環境分離では解消しない。設定を閉じたまま保つことと実接続成功を区別する。

## ローカル確認

CMS型検査・ビルド、配信adapter 6件・受付サービス6件、Nodeの候補検査/ジョブ/対象選択18件に成功。受付WorkerのWrangler dry-runは専用D1/R2とmigration選択を確認した。実配備は行っていない。CMS回帰は分割実行で169成功・3skip、実公開統合2件成功（計171成功・3skip）。Node運用検査は34成功。初回の制限環境ではローカルlistenが拒否されたため、対象検査を許可済みの制限外環境で再実行した。全体コマンドの待機を成功扱いせず、分割した各検査の終了を確認した。合成記事1件のmigration用実ビルドも成功し、専用出力先・canonical origin・本文・リリースマーカーを照合した。
