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
5. 受付用の専用秘密値を登録し、認証拒否を確認。配備はGitHub Actionsの `migration-publication.yml`、実行ブランチは `version-4` に固定する。pushでは登録用ジョブだけを実行し、配備はworkflow_dispatchだけで行う。
6. ビルドコマンドは既存のNode 24/ffmpeg手順を使い、公開コマンドは `PUBLICATION_TARGET=migration node cms/scripts/run-hosted-staging.mjs`。専用配備資格情報、受付キー、サイトService AuthをGitHubの `paf-migration-publication` environmentに設定する。同環境は `version-4` ブランチだけを許可する。CMSと受付の起動認証は対象リポジトリのActions writeだけを持つ `MIGRATION_ACTIONS_TOKEN` とする。既存stagingのDeploy Hookは維持する。
7. 候補なしのidle実行で接続を確認してから、専用CMSに常設公開を有効化する。直前DB保全の後、元publish代表だけで公開・再公開・結果照合を行う。

既存の候補固定・単回配備許可・unknown時停止を維持する。一般公開の代替としてAccessを外さない。添付の既存直接URL公開は合意済みの別経路であり、今回変更しない。

## 残条件

専用サイトは記事を含まない初期ページで作成し（初回version `e491450b-6b1a-464c-98c8-57aa0871c4f0`、外部経路無効）、2026-12-05の利用者承認後にAccessを保存した。アプリID `e7a0a751-f816-48d7-81da-d94b83847b3c`。一覧と再読込した編集画面で対象Worker `paf-site-migration`、既存の監督・開発担当2人限定Allow、One-time PINのみ、24時間を確認。共有ポリシーは変更していない。Bypassは追加していない。サイト専用Service Authは下記のとおり追加済み。

保存済み保護を確認後、記事なしの同じ初期ページでworkers.dev経路だけを有効化した。previewは無効を維持。稼働version `3d6c4895-0094-43b7-a86e-1db968c8e35b`。匿名の `/`・`/__release.json`・`/migration-target-check/` はすべてHTTP 302で所定のAccessログインへ転送された。Git対象外0600の `site-access-anonymous-20261205.json` に集計を保全。合成記事のビルド出力や実記事は配備していない。開発担当でCMS閲覧済みの同じブラウザーから専用サイトを開くと、既存の認証セッションで「移行検証準備中」が表示された。新しいPIN入力や監督のログイン確認を代用しない。

受付Worker `paf-publication-migration` を専用D1/R2・migration選択で配置済み（version `603e48fb-8199-4588-91ea-2384b35f3065`）。専用受付キーとサイトService Authを登録後、workers_devだけを有効化した（version `084cd105-5159-491d-a141-4777421c3fb5`）。previewは無効。匿名・不正キーのPOST /claimは401、正しいキーは200/null（候補なし）を確認。直前の公開操作・待機ジョブは各0件。集計はGit対象外0600の `migration-coordinator-check-20261205.json` に保全。サイト専用Service Token `paf-migration-publication` は利用者承認後、有効期限720時間（30日）で発行済み。専用サイトだけにService Authポリシー `cc7bf58d-bd26-4135-bcb9-10135771d52d` を関連付け、Includeはこの個別トークンだけとした。既存の2人限定Allowは維持。秘密値はGit対象外・0600で保管した。

アプリ設定の保存完了後、curlで匿名302（所定のAccessログイン）、正しいサービス認証200（記事なし初期ページ）、不正secret401、同じサービス認証によるCMSアクセス403を確認。Git対象外0600の `site-service-auth-check-20261205.json` に集計を保存。初回のポリシー作成だけではアプリへの関連付けが保存されておらず403となったため、関連付けを保存し直して4条件を再検証した。受付の秘密値登録と候補なし応答確認は完了。Builds接続と代表記事公開は未実施。T038/T039およびT036全体は未完了。許可済み2人の専用サイト実ログインと許可外実アカウント拒否も別途必要。問題があれば専用サイトのworkers_devをfalseに戻して初期ページで再配備し、Accessを外さず経路を閉じる。

40MiBのmanifest制限、元公開日/旧URLの公開経路接続、最終入力確定・差分同期、本番配備と画面受入はこの環境分離では解消しない。設定を閉じたまま保つことと実接続成功を区別する。

## ローカル確認

CMS型検査・ビルド、配信adapter 6件・受付サービス6件、Nodeの候補検査/ジョブ/対象選択18件に成功。受付WorkerのWrangler dry-runは専用D1/R2とmigration選択を確認した。受付Workerの実配備と認証必須の外部経路の確認は上記のとおり完了。CMS回帰は分割実行で169成功・3skip、実公開統合2件成功（計171成功・3skip）。Node運用検査は34成功。初回の制限環境ではローカルlistenが拒否されたため、対象検査を許可済みの制限外環境で再実行した。全体コマンドの待機を成功扱いせず、分割した各検査の終了を確認した。合成記事1件のmigration用実ビルドも成功し、専用出力先・canonical origin・本文・リリースマーカーを照合した。

## Builds接続の準備

`codex/issue-496-migration-build-connect` は PR #527 統合後の最新 `version-4` から分岐。専用サイトのGit接続フォームで `petite-adventure-films/official-site` と `version-4` を確認した。Disable buildsでの接続はCloudflareの内部エラーとなり、未保存。自動トークンはアカウントのD1/R2等にも編集権限が及ぶため発行せずキャンセルした。Worker設定には単一Workerに配備できるアカウントAPIトークンの作成機能があり、これを先に準備する。利用者から専用Worker限定トークンの発行・設定承認を得たが、Create tokenを開くとCloudflareが「No access」「You don’t have permission to view this page」を返し、発行フォームへ進めなかった。トークンは未発行。アカウント管理者による対応が必要であり、広い権限の自動トークンへ切り替えない。Hook・ビルド変数・CMS有効化は未設定。受付だけの候補なし応答をBuildsのidle成功とは扱わない。

## GitHub Actionsへの切替（利用者承認済み）

Cloudflare Buildsはuser tokenのみ対応し、単一Worker限定のaccount tokenを選択できない（[公式仕様](https://developers.cloudflare.com/workers/ci-cd/builds/configuration/)）。管理者Chromeで `paf-migration-builds` を発行済み。スコープは `paf-site-migration`、Individual Workers Editor、30日。秘密値はGit対象外0600で保全。発行前に止まっていたNo accessは管理者ログインで解消した。Cloudflare BuildsのGit接続は未保存で、自動発行の広いトークンや既存サイトのトークンは使用しない。

`codex/issue-496-migration-actions` は PR #528 統合後の `version-4` から分岐。既存の候補固定・単回配備・不明時停止を再利用する。migrationだけ起動先をGitHubの固定repo/workflow/refへ切り替え、トークン不足時にstaging Hookへfallbackしない。起動失敗時も待機候補を保持し、既存60秒抑制後に再試行する。失敗応答本文・認証・候補本文はログへ出さない。

GitHub environment `paf-migration-publication` は `version-4` ブランチだけを許可し、専用の配備トークン・受付キー・サイトService Authを登録済み。GITHUB_TOKENはcontents readだけ、checkout資格情報は永続化しない。依存インストールには配備用秘密値を渡さず、候補処理ステップだけに渡す。push登録ジョブは秘密値に触れず配備もしない。実行の並行中断を禁止し、結果不明の配備を再実行しない。

初回登録後にAPI/CLIから `version-4` へdispatchできることを実確認する（[GitHubイベント仕様](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#workflow_dispatch)）。default branchへの変更は行わない。CMS/受付の `MIGRATION_ACTIONS_TOKEN` とCMS公開有効化は完了。代表記事の公開・再公開は[代表検証](publication-rehearsal-20261205.md)で完了。Actionsの空実行は成功（下記）。


## Actions実接続の確認

 PR #529 統合コミット `5b1dfbeaa95e82b3b7d35a92d2598a35ba91ef1f` で登録ジョブ [47512878689](https://github.com/petite-adventure-films/official-site/actions/runs/47512878689) が成功。mainへファイルを追加せず、APIのworkflow名指定とref=version-4でdispatchした [47512911323](https://github.com/petite-adventure-films/official-site/actions/runs/47512911323) は27秒で成功し、claim完了後 `Hosted staging publication: idle` を確認した。直前DBは公開操作0・待機ジョブ0。候補がないためビルド生成・upload/activate・リリース照合は実行されず、空実行を配備成功と扱わない。

専用account tokenのWorkers versions API参照は対象サイト200、専用CMS403。Node 24.23.0で型検査・CMSビルド、起動/候補保持10検査、Node運用15検査成功。GitHub environmentのブランチ制限はversion-4だけ、秘密値4名を再照合した。

## CMS起動認証と専用経路の有効化

2026-12-05、本人確認後に利用者の承認を得てfine-grained token `paf-migration-actions` を発行した。resource ownerはpetite-adventure-films、対象はofficial-siteだけ、Actions read/writeと必須Metadata read-only、有効期限2027-01-04。リポジトリ内の他Actions操作にも権限が及ぶ点を説明済み。秘密値はGit対象外0600で保全し、専用CMSと受付だけに登録した。サイトService Authも専用CMSへ登録した。配備トークンはActions環境だけに保持する。

 PR #530 統合後の最新version-4から `codex/issue-496-actions-trigger` を分岐。既存 `publicationTrigger` をbundleして新規認証情報で呼び出し、HTTP 204を確認。[47513604118](https://github.com/petite-adventure-films/official-site/actions/runs/47513604118) は成功し `Hosted staging publication: idle` で終了した。初回のNode直接実行は拡張子なしimportの解決で通信前に失敗したため、実装をbundleして再実行した。

Node 24.23.0でCMS型検査・ビルド、起動と候補保持の10検査成功。制限環境の検査待機を成功扱いせず、ローカル通信を許可した再実行の終了を確認した。既知のビルドサイズ警告は残る。

受付をversion `df0a024a-423d-4682-b208-45c0224c3c9a`、CMSをversion `762eca7f-1745-44fb-8b3d-88359b8d4392` へ更新。CMSの `STAGING_HOSTED_PUBLICATION=true` を有効化した。専用D1/R2・migration選択・preview無効を維持し、秘密値名を再照合した。

配備後の実HTTP検査はCMS匿名API302、サイト匿名302、受付匿名/不正キー401、正しい受付キー200/null、サイトService Auth200（記事なし初期ページ）。集計はGit対象外0600の `migration-actions-trigger-check-20261205.json`。公開操作・待機ジョブ・公開状態は配備前後とも各0件で、記事公開は行っていない。

T038の設定・空実行は完了。CMSで実候補を作成してからの起動・配備・履歴確定は[代表検証](publication-rehearsal-20261205.md)で完了。許可済み2人の実ログインと許可外実アカウント拒否の受入も未完了のため、T038のチェックは未完了を維持する。T039は完了。資格情報は期限前に更新し、不要になれば失効させる。有効化を戻す場合は専用CMSのフラグをfalseにして再配備し、Accessを外さない。

## 専用環境の初回一括公開（#499）

元publishの既存公開版を基準にし、まだ公開していない取込記事をひとつの候補に固定する。通常公開と同じ排他制御を使う。取込時の版から編集された未公開記事、旧URL台帳の欠落、公開件数やURL所有権の不一致がある場合はキューに入らない。確定済みの公開履歴と非公開・下書きは保持する。

専用移行D1のマイグレーションと保全、公開件数・未完了ジョブ・現配信版の確認後、認証済みのNode.js 24で以下を実行する。UUIDは作業記録に残し、件数は直前集計と一致させる。CLIの接続先は専用移行D1/R2に固定する。

```sh
node cms/scripts/queue-migration-publication.mjs --queue <uuid> 837 832
gh workflow run migration-publication.yml --ref version-4
```

配備は既存ワークフローの単回活性化とマーカー照合を通す。マーカーの一致後に新規公開履歴・公開状態・URLを同一のDBトランザクションで確定し、公開総数837件と元private/draftの公開0件を照合する。確定したマーカーを #498 の全件照合に渡す。

応答を失ったときはUUIDでDBの操作とジョブを確認する。ジョブ作成前の中断は同じUUIDで `--cancel <uuid>` を実行して排他を解放できる。キューに入った後は既存の配備結果確認を使い、結果不明の活性化を再実行しない。
