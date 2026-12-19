# 公開品質の残件と検証 #583

2026-12-13 JST、Codex。分岐元は `version-4` の `a31a5f092f9d1e46beec8865e42e6b88fe12eba1`。この文書と同じ変更でトップ動画・ナビ・320pxの横幅・PDF復帰時のフォーカス枠を修正した。開発側の部分確認であり、最終公開候補の指定、実機・支援技術による評価、サイト全体のAA適合は未確認。

## 今回の確認

- PR #600 の年タブと写真切替、PR #601 の白背景撤去が同じ統合版にある。`GoodbyeGallery.test.tsx` と `ImageCarousel.test.tsx` の18件が成功（Vitest 4.1.12）。左右矢印・Home・Endでの年の選択とフォーカス、Tab順、現在の写真だけを支援技術向けに公開する状態、写真切替後のフォーカス保持と枚数の status 更新を確認。DOMのテストであり実際の読み上げ音声の確認ではない。
- 固定日付のローカルデータでAstro 720ページを生成。静的監査は画像6,287件、JSON-LD 2,056件、本文との名前比較602件。以前の移行候補724ページとは別の母集団で、現在の配備内容を検証したものではない。
- Chromeは使用していない。当初はインストール済みのSafariで下記の修正を確認した。その後は利用者の指示に従い普段使いのブラウザ操作を停止し、明示的な許可を受けてGitHub Actions内の専用Firefox／WebKitで検査した。ローカルのブラウザは起動していない。以前のChromium結果を今回の検証結果として扱わない。

再現コマンド（`astro/` 内）:

```sh
node node_modules/vitest/vitest.mjs run src/components/GoodbyeGallery.test.tsx src/components/ImageCarousel.test.tsx
node --import ./e2e/fixed-date.mjs ./node_modules/astro/bin/astro.mjs build --outDir .issue-583-dist
```

生成先を引数に、リポジトリ直下の `python3 astro/scripts/audit-public-html.py <生成先>` で静的監査する。今回のローカル成果物は `.local/issue-583-verification/` に保存（Git管理外）。

## 修正と残件

|対象・基準|確認した事実と次の確認|
|---|---|
|73号棟・1.4.3 / 1.4.11|#601 で本文等の白背景を撤去し、年・月の背景は25%に戻った。#579 の70%白背景による最低コントラスト計算は現行版に適用できない。実際の背景写真、各幅と選択・フォーカス状態で再評価する。|
|トップ動画・2.2.2|`HomeOpening.astro` が背景とヒーローの動画をスクリプトで再生し、両動画は loop、controlsなし。関連実装に停止操作がなく、`prefers-reduced-motion: reduce` でも `skipOpening()` が再生を呼ぶ。今回、両動画をまとめて停止・再生する操作を追加し、reduce時の自動再生を抑止。Safariで操作を確認した。動画内容の評価は残る。[基準解説](https://www.w3.org/WAI/WCAG22/Understanding/pause-stop-hide.html)。|
|共通ナビ・4.1.2|`AppNav.astro` のボタンは `aria-haspopup="true"` だが、対応先は menu ではなく nav。ARIAの true は menu を意味するため指定が不整合。今回この属性を除去し、aria-expanded / aria-controlsを維持。Safariのアクセシビリティツリーで展開・折りたたみ、Escapeでのフォーカス復帰を確認した。[ARIA定義](https://www.w3.org/TR/wai-aria-1.2/#aria-haspopup)。|
|トップ320px・1.4.10|ヒーローを親幅以内に制限し、320:220の縦横比を維持。修正後の専用CIでFirefox・WebKitともにviewport / scrollWidthが320pxとなり、横超過を解消。|

## トップ動画・ナビの修正確認

- 中央映像の下に「背景動画を停止／背景動画を再生」を追加。停止中は勝手に再開しない。初回・再訪とも reduced motion では自動再生せず、明示操作による再生は可能。設定が途中でreduceに変わった場合も停止し、設定を戻すだけでは再開しない。自動再生拒否時は再試行可能とし、再生開始待ち中の停止も扱う。
- 既存の[枠付き操作の定義](https://www.figma.com/design/KOXqODf4v4aBYzNOyFipMO?node-id=139-74)と[共通トークン](https://www.figma.com/design/KOXqODf4v4aBYzNOyFipMO?node-id=14-51)をMCPで確認し、共通スタイル `paf-outline-control` に適用。既存のフォーカス抑制ルールに打ち消されない位置にフォーカス枠を定義した。
- `npm run dev -- --host 127.0.0.1 --port 4327` のトップとイベント一覧をMacのSafariで確認。動画停止・再生のボタン名変化、Option+Tabによる移動、Spaceでの操作、停止後のフォーカス保持と青い枠を確認。両ページでMENUの展開・折りたたみ状態とリンクへの移動、Escape後のMENUへのフォーカス復帰を確認。音声の読み上げ、モバイル、320px、拡大、色の数値評価はこの確認に含まない。
- `home-opening.test.ts` の6件（初回・再訪のreduce、停止・再開、設定変更、再生拒否、開始待ち中の停止）と既存ギャラリー18件、合計24件成功。ESLintエラー0、変更前からのクラス指定に警告4件。修正後の固定日付ビルド720ページ成功。
- 再発防止の `e2e/home-motion.spec.ts` を追加し、下記の専用CIでFirefox／WebKitの両幅で成功。Chrome/Chromiumは使っていない。

## 専用Firefox／WebKitでの検査

利用者の許可に基づき、GitHub ActionsのLinux環境でPlaywright専用Firefox／WebKitをヘッドレス実行。手動workflowの `suite=public-quality` だけを実行し、ChromiumとCMSのジョブはスキップした。実行方法は `astro/e2e/README.md` を参照。通常のPR・pushによるE2E自動実行は休止を維持する。

- [初回検査](https://github.com/petite-adventure-films/official-site/actions/runs/49089863842)は `d3323a2c7`、104件中94件成功・10件失敗。追加した年タブテストがEndの移動先を2014年と誤認していたため、実データの2015年へ訂正。初期化完了待ちも追加。失敗4件をサイトの不具合とは扱わない。
- [修正前検査](https://github.com/petite-adventure-films/official-site/actions/runs/49092342668)は `10873399e`、104件中98件成功・6件失敗（2.6分）。年タブの左右矢印・Home・End・端での循環、写真切替後のフォーカスとstatus更新は4プロジェクトすべて成功。失敗は下記の横幅超過4件とFirefoxのPDFフォーカス枠2件。
- 代表14経路×2エンジン×1280px/320pxの56件をaxe-core 4.10.3で集計し、違反検出0件。トップのvideo-captionは4件、写真等のcolor-contrastは20件の判定保留。違反0件は横幅超過や読み上げの問題がないことを意味しない。
- 動画の停止・再生、reduce時の自動再生抑止、ナビの開閉とEscape復帰、商品タブ、カート数量と送料、問い合わせの確認・再編集は両エンジン・両幅で成功。外部送信・決済は実行していない。
- イベントカードはルート文字サイズ16px→32pxで文字・行高が拡大し、カード内に収まることを検査。全ページの200%ブラウザズーム、実機の回転、読み上げ音声の検証ではない。
- トップは320pxで336pxに横超過（4プロジェクト）。FirefoxのPDF開閉では元リンクへのフォーカス復帰自体は成功したが、枠の `outline-style` が `none`（2プロジェクト）。この2件を修正し、下記で再検査した。
- `public-quality-firefox-webkit` 成果物に経路別スクリーンショット、監査JSON、HTMLレポートと失敗時トレースを14日間保存。初回の237MBの成果物はローカル取得がタイムアウトしたため、今回の結果は取得した実行ログに基づく。スクリーンショットを目視評価済みとは扱わない。

## 横幅・PDF復帰時の枠の修正確認

- `HomeHero.astro` の固定高さを縦横比16:11へ変更し、`max-w-full` で親幅に収める。320px時の左右余白を保持する。
- PDFリンクは `:focus-visible` だけでなく `:focus` で既存トークンの枠を表示する。Firefoxでネイティブdialogから復帰したリンクにfocus-visibleが付かない場合も、現在位置を示す。クリック時にも枠を表示する。
- [修正後の専用CI](https://github.com/petite-adventure-films/official-site/actions/runs/49093766442)、`8699fa640`：104件すべて成功（4.5分）。Firefox／WebKitの両幅で、320pxの横超過なし、PDF2リンクの開閉・元リンクへの復帰・solidの枠を確認。既存の合格条件は維持した。
- axeの56集計は違反0、字幕4・コントラスト20の判定保留。実機・読み上げ・映像内容・PDF内部の評価は代替しない。
- 修正箇所の画像を小さい別成果物 `public-quality-regressions` として14日間保存する。

## 手動評価と外部連携の残り

- 73号棟：年・月・日の選択、画像の現在位置・枚数・代替文、フォーカスを実際の読み上げで確認する。年タブ修正前のIssue記載は #600 で実装修正済みだが、実機確認は未完了。
- SHOP：「インド日記」の構成と2つの説明、「さようならUR」の選択中タブ・パネル、色とフォーカスを確認する。
- 代表経路：320px、200%拡大、文字間隔、縦横回転、フォーカスの遮蔽、読み飛ばし、ダイアログ・カート・動画からの離脱と状態通知を確認する。
- 映像：字幕・音声解説・代替文・単独映像の情報性・閃光・外部プレーヤーの操作を評価する。HTML内の track の有無だけで外部動画を判定しない。
- PDF：#582 の新聞3点と73号棟の資料について、本文の読み順・文字情報・拡大・キーボード操作を確認する。PDFを開閉できることと資料内部のアクセシビリティを分ける。
- #503 と #505 は2026-12-13のIssue確認時点で受入条件が未完了。決済の時間制限・訂正・認証、問い合わせの実送信・返信・失敗時の保持と通知は未検証として引き継ぐ。画像の代替文監修は #589。

#485・#389 に渡す結論は「開発側の部分確認を更新、公開品質の最終判定は保留」。実機評価と外部連携の結果がないため #583 は完了にしない。担当と残作業の所要時間は未確定。

追加の文字間隔・文字拡大・背景コントラスト・PDF機械検査と実機手順は [残件検査](public-quality-583-remaining.md) を参照。
