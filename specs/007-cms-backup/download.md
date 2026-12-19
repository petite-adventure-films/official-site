# CMSからのバックアップ取得（#513）

## 画面と適用条件

[取得可能時の画面](https://www.figma.com/design/hk5yiH5HW5Es7RMSzzJIIa?node-id=245-3201) と [サイドナビ案](https://www.figma.com/design/hk5yiH5HW5Es7RMSzzJIIa?node-id=245-3179) を参照。CMSLayout（26:477）、Section（23:611）、MUI Typography と Button を使用する。1440px・ライトモードで5状態のFigma上の表示と構造を確認し、利用者確認済み。実装上は絵文字を読み上げ対象から外す。共通メニューのコンテンツ5項目をまとめ、バックアップを区切る。

認証後、非公開サービス BACKUPS がある場合のみ /api/session が backups=true を返す。未接続時はメニューに表示せず、/cms/backups への直接アクセスには利用不可と表示する。接続と実データ検証は #593。監督向けの[手順案](external-drive.md)は使用端末と媒体を確認してから確定する。

## APIの取り決め

- GET /api/backups は本人の現在の状態を返す。POST /api/backups は同一オリジンからJSONで作成を依頼する。いずれも認証済みの利用者IDを使用する。サービス側は同じ利用者の処理中の依頼を重複実行しない。
- empty（初回）、preparing（準備中、HTTP 202）、failed（作成失敗）、expired（期限切れ）では lastCreatedAt に前回成功日時か null を返す。準備中は5秒間隔で再取得し、再訪時も状態を読み直す。通信エラー後はGETで状態を確認し、POSTを自動再送しない。
- ready は id、dataAt（対象日時）、createdAt（ファイル作成日時）、expiresAt、bytes を返す。日時はタイムゾーン付きISO形式で渡し、画面は日本時間を使う。取得期限はサービスの値を使う。Figmaの7日間は例。対象日時を世代確定日時から推測しない。
- GET /api/backups/{id}/download は現在のIDと期限を再確認し、本人のtarを添付としてストリームで返す。状態・配信は no-store。無効な世代や期限切れは410。認証情報、保管先URLは画面へ返さない。
- 非公開サービスの status、requestBackup、openArchive は worker/routes/backups.ts に定義。openArchive は取得開始時にも本人・世代・期限を照合する。永続化、検証済みファイルの生成、期限後の一時保管解除は #593。サービス接続前に #509 の同一時点の入力と #591 の書き出しを組み合わせ、独立復元を検査する。取得開始を外付け保存完了として記録しない。
