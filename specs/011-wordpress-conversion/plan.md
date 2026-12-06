# 実装方針

対象 #338 / #490 / #491 / #492。作業ブランチ `codex/issue-338-complete-conversion`、分岐元/統合先 `version-4`。

現在は本文/イベント対応を先行し、入力と正式assetIdを受領して正式変換を完成させる。開催形式は`unknown`を単独で保持し、未入力と分ける。新規記事の既定値や既存online/offlineの挙動は維持する。不明の会場情報は公開候補にも残し、開催形式の構造化データを出さない。

画面は既存EventFormとField/Outlined（Figma `hk5yiH5HW5Es7RMSzzJIIa`、`17:2247` / `23:678`、2026-11-25 MCPでコード・画像確認済み）とMUI Chipを再利用する。独自の色・寸法・配置は追加しない。本文の新形式はBodyEditorに接続し、共有rendererまで検証する。

イベントは既存文字列と`schemaVersion:2`のテキスト専用JSONの和型で互換を保つ。共有schema `event-text/v1` は現行本文のテキスト構造を限定した定義で、画像・動画・asset参照を許可しない。リンクの意味検証・深さ制限を保存時にも行い、検索はJSONのキーやURLではなくtext値を使う。書式付き項目だけ既存BodyEditor（Figma `153:166`、MCP画像/定義確認済み、利用者の外観受入は未完）をテキスト専用モードで再利用する。

旧書式はblog-draftの許可ノードへ追加する。preservedInline/preservedTextBlock/preservedBlock、legacyTextStyle、inlineExternalVideoとparagraph/headingの意味属性を、変換器・保存・エディター・公開rendererで扱う。コピー元属性は許可リストで原文へ保全し変換記録を付ける。未知属性は引き続き停止する。文字単位のスタイル、lang/dir/idとその対象テキスト、コンテナ数、リンク属性、既存構造、JSON往復を照合する。画像・PDFを含む全記事の最終比較は正式assetId受領後に再実行する。

新形式を含む成果を取り込む前に、CMS・公開ビルド双方へ対応版を適用する。schema IDは既存形式への許可値追加で互換を保つが、旧実行版は新しいノードやunknownを受理できない。配備・取込はこのローカル検証の成功と区別する。

`astro/scripts/prepare-wordpress-conversion.mjs`をNode 24で実行する。既存のjsdomを静的HTML解析に使い、スクリプト/外部資産は実行・取得しない。CMSのStarterKitからProseMirror構造検証、既存JSON Schemaから下書き検証を再利用する。対応外は記事単位で停止し原文を保全する。画像/PDFに架空assetIdを採番しない。

現行の5タイプの下書きフィールドと公開スナップショットを明示的に対応づける。イベントのHTMLからプレーンテキストへの変換は単純段落/改行のみとし、リンク・装飾などは停止する。ブログの旧装飾・埋込・コンテナを勝手に簡略化しない。旧日付/URL/状態はpayloadへ混ぜずsourceに保持する。旧公開状態から新CMSを自動公開しない。

単体テストは情報落ち・未知値・衝突・決定的出力を検査する。全件実行で件数を検査し、候補はCMS現行validatorでも照合する。生成物は`.local/`、再現手順と集計は本仕様内に保存する。画面・DB・公開環境を変更しないためUI/E2Eは対象外。

## タグ不足・外部PDFの修正

同じ#338と未マージPR #477の続行。0013は既存作品対応表から不足2行のみ追加する。実環境適用は本作業に含めず、#336の環境適用時・#471取込前に確認する。外部PDFは`specs/006-blog-cms/contracts/body-storage.md`の通常リンク方針を使い、自サイト添付のasset解決とは分ける。

旧文字色は移行時に補正し、CMS保存値とCMS/公開表示を一致させる。原HTMLはsource.rawにバックアップとして保持する。補正値・合意・検証はspec.mdとverification-20261125.mdを参照。

## 非公開adapterの実装単位（2026-11-28）

 #373 / #489 / #492 の取得済み入力を既存変換器へ接続した。原本・状態を保持し、公開入力との衝突を共通検査する。空slugのdraftのみ既存のslug省略を許可し、URL生成はしない。詳細と再現手順は [非公開変換](nonpublic-conversion.md)。正式資産対応・取込は後続。

## 添付照合・登録（ #494 ）

公開/非公開の実参照を抽出し、WXR宣言サイズと完全URLで対応付ける。scheme差は双方の実体hashで確認する。合意済み復旧/除外を明示的な対応表にし、専用D1/R2で予約→実体照合→asset確定→URL台帳を実行する。再開時のID保持と既存実体の上書き拒否を検証する。記事の公開状態は変更しない。[実装・検証](media-migration-20261128.md)。

## 本文asset接続（ #492 、2026-11-28）

ブランチ `codex/issue-492-asset-body-conversion` は最新 `version-4` から分岐し、同じ統合先へ戻す。登録台帳を入力として、画像の元位置をblock/inlineノードで保持する。寸法・title・既知WordPress class・loading/decoding・srcset/sizesは記事ごとの属性として保持し、実体metadataと混ぜない。旧classは保全用の限定文字列として保持し、Tailwindとの衝突を避けるためHTML classには出さない。画像とPDFへのリンクはassetKind付き参照とし、target/titleを維持する。未登録URL・未知属性・不正な表示値は停止する。合意済み復旧/除外は元URLと記事IDの両方で制限する。

CMSは既存BodyEditorを継続する（Figma `153:166`、2026-11-28 MCPで定義・画像確認）。画像ボタンと代替テキストダイアログをinline画像にも接続する。外観・共通部品は追加しない。既存BodyEditor案の利用者受入とは区別して、保存・再読込と参照保持をブラウザで検証する。レスポンシブ候補も保存時・公開manifest作成時のasset検査に含める。40MiBの公開manifest制限、実記事の取込、旧URL移行と最終同期は別の残条件。

## 残12件の解消（ #492 、2026-11-28）

ブランチ `codex/issue-492-remaining-body-exceptions` は最新 `version-4` から分岐し同じ統合先へ戻す。strong内リンクはpreservedStrongノード、隣接リンクは保存用legacyBoundaryで境界を維持する。内部マーカーは公開HTMLへ出さない。記号の読み上げ名はpreservedInlineのariaLabelに保持し、role=img付きspanで出す。iframe loadingはlazy/eagerだけ許可する。未知属性・構造差の停止条件は維持する。CMSは既存BodyEditor（Figma `153:166`、2026-11-28 MCP確認）を継続し、操作部品や外観を追加しない。全件保存validatorと代表編集・再表示・ローカル公開で検証する。[結果と未完了](body-exceptions-20261128.md)。

## 記事取込（ #495 ）

`codex/issue-495-resumable-article-import` を最新 `version-4` から分岐し同じ統合先へ戻す。0015で原文付き行台帳と入力metadata台帳を追加する。記事作成は行台帳INSERTのtrigger内で行い、失敗時には双方をロールバックする。旧IDの一意制約と行hashで再送を判別する。CLIは実行対象hashを必須とし、既定はread-only事前検証、書込には明示applyと件数上限を要求する。現行CMSの保存・参照validatorを再利用する。リモート書込前に専用D1をSQL保全し、独立ローカル復元を検査する。CMSの外部経路は閉じたまま、既存stagingと本番には触れない。UI変更なし。

## 全件未公開リハーサル（ #496 ）

`codex/issue-496-migration-rehearsal` は最新 `version-4` から分岐し同じ統合先へ戻す。直前DB書出しの復元検査後、既存の固定範囲CLIで864行まで対象を拡大し、同じ範囲の再送で追加0件を確認する。取込後のDB書出しを独立SQLiteへ復元し、全原文・元状態・日時・URL・候補payload・添付参照と既存5件の不変を検査する。Web経路を閉じたDB取込と、Access/許可済み2人の実確認・代表画面再編集を別々の完了条件にする。認証設定が未確認のままWeb経路を開けない。

## 専用CMSの認証接続（ #496 ）

`codex/issue-496-migration-access` でT035を進める。既存実装の認証を用い、専用Workerを外部経路無効で配置してからWorker限定のAccessを設定する。許可対象は合意済み2人に限定し、既存stagingのルール・DBは変更しない。[順序と実環境確認](migration-access.md)。

## 専用公開経路（ #496 ）

`codex/issue-496-migration-publication` を最新 `version-4` から分岐。`PUBLICATION_TARGET` で固定したstaging/migrationのCMS・サイト・ビルド受付・生成先・Wrangler設定を一括選択する。未指定は既存staging互換、未知値は拒否。CMS originとの一致と明示有効化・秘密値が揃うまで公開adapterを作らない。一時ランナーはstagingだけに限定する。専用D1/R2をbindした受付Workerと、外部経路無効のサイト設定を用意する。

既存の候補固定・単回配備許可・結果不明時の停止・正式マーカー照合を再利用し、受付側の成功報告と履歴確定も専用サイトだけを見る。生成物は専用出力ディレクトリへ分離する。配備先のCI Worker名が対象と違えば通信前に停止する。実接続は2人限定Access・ビルド用サービス認証・専用Deploy Hookと配備資格情報を確認してから行う。40MiB制限・旧URL/元公開日の接続は別途残る。

専用移行サイトの配備は利用者承認によりGitHub Actionsへ変更。単一Worker限定account tokenを使い、固定repo/workflow/version-4へのdispatch、専用environment、公開候補の単回処理を用いる。既存stagingはCloudflare Buildsのまま。[現行構成と検証](migration-publication.md)。

## 元公開日の接続（ #497 / #492 ）

取込台帳の読取専用サービスで、元publishかつ現在の公開集合/候補に限定した日付対応を取得する。暦日を厳密に検査して既存スナップショットのISO表現へ変換し、イベントexport・5種類のmanifest・お知らせのページ計算へ渡す。台帳未適用環境と既存legacyブログ経路は互換を保つ。本文や公開履歴の保存値は変更しない。[検証](original-publication-dates.md)。

## 旧経路と重複表示（ #497 / #492 ）

0016に改変不可の旧経路リンクと原子的な所有権登録を追加する。専用CLIで全件事前検査→明示件数登録を行い、競合はtriggerでも拒否する。manifestの公開集合に旧ID対応を含め、既存の経路計画・転送を使う。公開表示の旧データ除外を一覧と詳細生成で揃える。[契約・検証・残条件](imported-routes.md)。

## 全件経路登録・旧お知らせ照合（ #497 / #492 ）

読取事前検査は最大4件を並行し、一時的な通信切断だけ最大3回まで再試行する。全件の成功を確認するまで書込を開始しない。登録は順次INSERTとし、triggerが確定時の競合を再検査する。書込失敗を自動再試行せず、保全された対応台帳と同じ入力・新しい出力先で再開する。件数だけの進捗を出力する。

旧お知らせは取得済み原本と公開中の旧API/HTMLを照合し、ページ番号・ページ内位置・実在アンカーをGit対象外に保全する。取得中の原本変化も検査する。観測時の掲載位置と、過去の全期間の位置・転送実装完了を区別する。[照合・適用記録](all-routes-news-audit-20261206.md)。

## 年別一覧の接続

共通YearArchiveLinksと分類別の静的getStaticPathsで年別一覧を生成する。Astro build完了時に転送元衝突・分類トップ・年別導線を検査し、旧番号URLのHTTPルールを出力する。正式公開候補のお知らせpathとCMS表示リンクを元公開年へ揃える。[実装と残条件](year-archives-20261206.md)。

## 通常記事の最終同期差分（ #489 ）

本体の既存公開exportと照合済み統合preflightを読み取り専用で比較する。旧ID・種別・元状態・原文を保持し、未取得と削除、未比較と同一を区別する。入力範囲・件数・重複・原文hashを検査し、行別結果はGit対象外0600、標準出力は集計のみ。更新差分の適用は既存取込器の拒否を維持したまま後続へ渡す。[実装・実入力検証と限界](input-delta-20261206.md)。

更新差分の安全な適用は追加 #543 、切替直前の実行は #510 が担当する。初回取込の #495 / #496 に新規実装条件を黙って追加しない。

## 正式変換の再確認と旧URL

 #338 / #492 の全件変換を同じ入力で再現し、 #471 へ入力・出力・検証ログのhashを渡す。本文hrefは生成HTMLと登録済み転送を照合し、静的結果と実HTTPの結果を区別する。保持済み旧URLは末尾スラッシュの有無をともに現在経路へ直接転送する。元の本文・canonical・経路所有権は変更しない。未解決の固定ページや非公開記事へのリンクは推測せず残項目とする。[検証・引渡し](conversion-handoff-20261206.md)。

非公開記事間の57参照は追加 #544 で、原文付き取込台帳と現在の記事を認証後に照合してCMS編集画面へ解決する。保存href・原文・公開rendererを変更せず、本文の別タブ操作から利用する。[契約と検証](nonpublic-links.md)。
