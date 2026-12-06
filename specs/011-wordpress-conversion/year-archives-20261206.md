# 年別一覧と番号付き旧URL（ #497 / #492 / #499 ）

実施・レビュー: Codex。実行承認・受入担当: 依頼者。PR #537 統合後の `version-4` から `codex/issue-497-numbered-routes` を作成し、同じ統合先へ戻す。合意済みの [一覧・転送方針](../008-incremental-publication/spec.md) を実装する。

## 画面と公開経路

イベント・ブログ・お知らせで `YearArchiveLinks` を共有する。ブログは全体・カテゴリ・おすすめ・ワークショップの分類を保った年別一覧、お知らせは本文を含む年別一覧を生成する。一覧トップは新着10件と年別リンク。ブログの本文URLは変更しない。イベントの既存年別経路・対象年は維持する。

Figmaの [共通部品](https://www.figma.com/design/KOXqODf4v4aBYzNOyFipMO?node-id=139-74)、[広い画面512px](https://www.figma.com/design/KOXqODf4v4aBYzNOyFipMO?node-id=139-109)、[狭い画面328px](https://www.figma.com/design/KOXqODf4v4aBYzNOyFipMO?node-id=141-53) を用いる。2026-12-06に利用者から基本形の了承と「幅の差の理由・イベントも対象では」の指摘を受けた。幅は画面サイズの違いであり記事種別ごとに変えない。3種類を同幅で並べ、画面サイズ別に見本を分離して反映した。

YearArchiveLinkのDefault/Current/Focusと、既存の色・余白変数を使用。見本6個はすべて同一Navigationのインスタンス（広い画面は512、狭い画面は328）。内部の年リンクも共通部品のインスタンス。コードでは共通Tailwindトークン、aria-current、フォーカス表示を適用した。実画面の3種類×2画面幅で、折返し・横はみ出しなし・キーボードでの年別ページ移動を確認。新しい確認依頼で「同じ幅」を再承認待ちにせず、指摘の修正として扱う。

お知らせの正式リンクは `/news/archive/{元公開年}/#cms-{記事ID}`。新着記事の増減で古い記事のURLがずれない。CMSの公開リンクとmanifest、本文marker、旧IDの補助アンカーを年別ページに揃える。旧保存データの読み取り互換は残す。

## 番号付きURL

`astro/data/numbered-list-routes.json` は取得済み公開データからの候補を実HTTPで照合した93経路。ブログ全体32・おすすめ3・WS2・カテゴリ31、お知らせ25。全93件で2026-12-06の旧サイトHTTP 200を確認した。原本にあるUncategorizedから候補になった3経路は実HTTP 404だったため転送台帳に含めない。記事そのものは全体/年別一覧で維持する。

各経路は同じ分類の一覧トップへ301。転送元にHTMLが残る・転送先がない・その分類の年別リンク先がない場合は生成を停止する。番号付きHTMLは生成せず、静的ホスティングの `_redirects` を使う。通常ビルド・正式配備準備・ローカル公開処理で同じ転送ルールを保持する。サイトマップに旧番号URLを入れない。

## 全件表示検査

取得済みDB保全（SHA-256 `79a50b83e333c5864eceea6c41f8b689b5f8968cf9421f37c322b6598f7e1957`）を独立SQLiteへ復元し、読取専用で元publish837件を正式公開validatorへ通した。DBの公開操作は行わない。

動画12568は元のID欄がYouTube watch URLだったため公開validatorで停止した。原文付き台帳の値と未編集の保存値が完全一致する場合だけ、https・既知ホスト・watch・単一vパラメータ・有効な11文字IDという限定条件で公開候補のIDを正規化する。元URL・保存記事・台帳は変更しない。開始時刻等の追加情報、改変値、台帳なし、未知ホストは拒否し、推測や情報の削除で通さない。

修正後は837件（blog311/news246/event236/pressCoverage23/video21）の公開候補を作り、724ページをローカル生成。全837件の対象HTML・タイトル、お知らせ246件のCMS/旧IDアンカーの一意性を独立照合した。ローカルのWorkers Static Assetsで旧93経路すべての一段HTTP 301→対応トップ200も確認した。全837記事のページがsitemapに含まれ、旧番号URLは0件。全724 HTMLに元draft/private27件のCMS IDが出現しないことも確認した。

この検査はDBを公開状態へ変更しない表示検査。素材のbytesを含む正式manifestの全件配備ではない。画像/PDFの表示実体、検索導線、WP直接参照撤廃、専用環境での新コードの配信確認、全体のWCAG適合・正式受入は未完了。

## 全件配備の容量条件

元publish837件の保存candidateが参照する登録済みassetIdは5,919件、重複を除く実体容量2,045,431,936 bytes（約2.05GB）。1記事の最大参照量111,938,255 bytesも現行の40MiB（41,943,040 bytes）を超える。架空assetIdや代替URLで通さず、 #499 の資産搬送/配備方式の課題として残す。制限を引き上げていない。登録済み6,472資産の全てを今回の参照件数と混同しない。

証拠はGit対象外の `full-build-preflight-20261206.json`、`full-render-source/entry/events/blogs-20261206.*`、`numbered-sources-http-20261206.json`、`uncategorized-sources-http-20261206.json`、`year-pages-audit-20261206.json`、`.local/year-ui-result.json` と画面画像。実データ・SQL・ログはローカル保全。残時間は未見積。

検証: 経路/元公開日/公開API13件、動画URL正規化2件、転送/manifest/配信Node10件、年別/ブログデータ5件が成功。CMS型検査・変更した公開側ファイルのlint成功。最初の表示検査は検査入力に正式なslug補完を通していなかったため失敗し、正式公開validatorを利用して再実行した。既存の番号付きURL期待を元公開年に更新したテスト2件を含む。UI6条件と全件HTML/HTTP照合は上記のとおり。レビューでローカル配信の日本語URLをデコードしたまま比較する不具合を見つけ、エンコードした経路の保持と実HTTPの回帰検査を追加した。
