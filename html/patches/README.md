# node-pre-gyp / tar の互換性パッチ

`@mapbox/node-pre-gyp@2.0.3` の tar 呼び出しを、固定した `tar@8.1.8` のAPIへ対応させる。作成はPromiseの完了を待ち、展開は `input` を渡して書き込み完了を待つ。ローカル・HTTP・認証付きS3の展開と `testpackage` を対象にする。

`npm ci` / `bun install --frozen-lockfile` のpostinstallで `patch-package --error-on-fail` を実行する。パッチ適用に失敗したインストールを成功扱いにしない。`--ignore-scripts` ではパッチが適用されないため、その状態でビルド・配布しない。開発依存も含めてインストールする（既存のNuxtビルドと同じ条件）。

親のバージョンは `overrides` で2.0.3に固定する。親がtar 8へ対応したら、tar呼び出しを確認し、このパッチ・親の固定・不要になったpatch-packageを削除する。npmとBunの両lockfileを更新し、両方のクリーンインストール、`test:dependency-overrides`、型検査、ビルド、脆弱性監査を再実行する。

互換性テストはインストール済みの親パッケージを実行する。HTTP/S3の通信とネイティブバイナリのロードはスタブに置き換え、アーカイブ作成・展開・ファイル内容・エラー伝播を検証する。外部S3や実際のネイティブバイナリ配布の動作確認ではない。

対象と検証結果: [PR #610](https://github.com/petite-adventure-films/official-site/pull/610)
