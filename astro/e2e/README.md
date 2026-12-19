# ブラウザーでの検証

`astro/` で実行する。

```sh
pnpm install --frozen-lockfile
pnpm exec playwright install chromium
pnpm exec lefthook install
pnpm run test:e2e
pnpm run test:e2e:report
```

PR・push時のE2E自動実行は `docs/development-rules.md` に従い休止中。必要なときにローカルまたは手動CIで実行する。変更範囲判定のスクリプトは維持しているが、自動実行の再開済みとは扱わない。

通常の公開ページをビルドし、専用ポート4325でpreviewを起動する。既存サーバーは再利用しない。ビルド先は `.e2e-dist/` とし、通常の `dist/` と分ける。

日付依存の一覧を安定して確認するため、E2Eビルドだけ `fixed-date.mjs` で2026年11月7日（日本時間）に固定する。保存済みの `data/wordpress-export.json` を使用し、データ更新時には期待する内容も確認する。

ChromiumのPC・360px幅で月別タブ、キーボード操作、カードから詳細への遷移、年別一覧の折り返しを検証する。テストは見た目の完全一致やWCAG全項目の適合を保証しない。

Actionsの `Application E2E` は手動実行。`suite=application` は従来の公開サイト・CMS検査、`suite=public-quality` は公開サイトだけをFirefoxとWebKitの専用ヘッドレスプロセスで検査する。

```sh
gh workflow run astro-e2e.yml --ref <検証ブランチ> -f suite=public-quality
```

公開品質用の設定は `playwright.quality.config.ts`。1280pxと320pxのviewportで検査し、実機のモバイル端末や読み上げ音声の検証とは区別する。axe-core 4.10.3をCIの一時ディレクトリへ導入し、代表14経路の違反と判定保留を集計する。集計テストは違反があっても失敗しないため、CIの成否だけで適合を判断しない。ルート文字サイズの200%検査はイベントカードが対象で、全ページのブラウザズーム評価ではない。

`public-quality-firefox-webkit` 成果物にHTMLレポート、各経路のスクリーンショット・監査JSON、失敗時のトレースを14日間保存する。通常検査の `playwright-report` は7日間。ローカルでは `playwright-report/` と `test-results/` に出力する。

追加の `remaining-quality.spec.ts` は15経路で文字間隔（行高1.5、字間0.12em、単語間0.16em、段落後2em）とルート文字サイズ2倍を別々に検査する。横幅超過・overflowによる切り取り候補はログと画像へ記録し、候補の有無でテストを失敗させない。ブラウザズーム・実機回転・全要素の重なりを保証する検査ではない。

73号棟の単色・枠線なしの段落から先頭8件について、文字を一時的に透明にした要素画像の背景ピクセルと計算済み文字色を比較し、コントラストの保守的な下限を記録する。文字の実際の輪郭以外の領域も含むため、低い数値だけで不適合を確定しない。混在する子要素の色・状態・全背景の評価ではない。高さ16,000px以上のページは先頭viewportだけを撮影し、全体の寸法と候補はログに残す。画像は `public-quality-remaining` 成果物に14日間保存する。
