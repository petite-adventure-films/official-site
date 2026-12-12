# #509 B2へ指定世代を転送する試験

[ローカルの世代管理](generations.md)で作った世代を1つずつ扱う。外部接続は手動の push / pull 実行時のみ。自動実行、通知、削除、公開処理は含まない。模擬応答で検査済み。B2での実機試験は未実施。

## 試験前の確認

1. 監督との契約・費用・データ保管地域の確認後、開発側で専用の非公開バケットを用意する。適用中のライフサイクル規則、暗号化、権限、世代削除の保護を確認する。通常の上書きや消失に備える独立保管の設計は別途必要。プログラムは削除要求を送らないが、鍵自体の削除権限制限を保証しない。
2. 環境変数 B2_REGION と B2_BUCKET にバケットのリージョンと名前、B2_KEY_ID と B2_APPLICATION_KEY に専用アプリケーションキーのIDと秘密値を渡す。秘密値は開発側のシークレット管理から注入し、コマンド引数、チャット、Issue、Gitに残さない。バケットACLとオブジェクトの読み取り、送信側のみ書き込みが必要。対象バケットに限定し、復旧用の読み取り権限は分離する。
3. 最初は非公開記事や実データを含まないダミー世代を使う。リージョンは us-west-004 のような形式、バケット名は小文字英数字とハイフンの6〜50文字。転送対象は1ファイル128 MiB以下。保存場所は paf/offline-v1/ 固定。同じ保存先への同時書き込みは避ける。大容量の分割転送は未対応。

## 手動での往復確認

リポジトリ直下で実行する。GENERATION_ID は取得時に別保管した目録のSHA-256。転送前に対象を照合し、復旧試験では別の作業場所に空の親ディレクトリを用意する。

```sh
umask 077
node cms/scripts/backup/generations.mjs verify .local/backup/store "$GENERATION_ID"
node cms/scripts/backup/b2.mjs push .local/backup/store "$GENERATION_ID"
```

送信前にローカルの全実体を検証し、B2のバケットACLが所有者のみの形であることを確認する。既存オブジェクトはGETして照合し、404のものだけPUTする。新規実体を読み戻してから最後に目録を送る。uploaded は新規実体数、committed は今回目録を新規送信したかを示す。失敗時は終了コード1。送信結果不明の場合も同じIDで再試行し、終了コード0と取得時のIDを照合する。既存の破損は上書きしない。

```sh
node cms/scripts/backup/b2.mjs pull .local/recovery/store "$GENERATION_ID"
node cms/scripts/backup/generations.mjs restore .local/recovery/store "$GENERATION_ID" .local/recovery/files
```

pull は取得元のローカルファイルを参照しない。目録と実体の全ハッシュ一致後にだけ復元用ストアを確定する。ストア・復元先はいずれも新規パスを使う。DBと添付の整合は[復元検査](spec.md)で別途照合する。

既存分も読み戻すため通信量・API回数が発生する。日次実行の前に費用・時間・失敗通知・独立した復元経路を実測すること。ファイルが正しく転送できても、取得時に含まれなかった生成入力や設定は復旧できない。

## 参照

- [B2 S3互換APIとACL](https://www.backblaze.com/docs/cloud-storage-s3-compatible-api)
- [Get Bucket ACL](https://www.backblaze.com/apidocs/s3-get-bucket-acl)
- [Put Object](https://www.backblaze.com/apidocs/s3-put-object)
- [B2の権限との対応](https://www.backblaze.com/docs/cloud-storage-map-iam-policies-and-s3-acls-to-backblaze-b2-access-controls)
