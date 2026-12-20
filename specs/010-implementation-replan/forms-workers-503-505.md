# #503 / #505 購入・問い合わせ用 Worker

検証環境では移行サイトのAccessを維持し、問い合わせと購入はサイトのWorkerからFORMSサービスバインディングで paf-forms-test に渡す。外部から直接受け付けるのは TEST_WEBHOOK_ORIGIN の /stripe/notify_payment_succeeded.php だけ。専用サンドボックスの署名を検証し、テスト入金のみを処理する。テスト中は管理者通知、自動返信、銀行振込通知の宛先を TEST_RECIPIENT に限定する。

移行用GitHub Environmentの変数 MIGRATION_TURNSTILE_SITE_KEY はビルド時に PUBLIC_TURNSTILE_SITE_KEY として渡す。初回は固定ページを含めてビルドし、プライバシーポリシーの付録リンクと両フォームの動作を確認する。既存の静的ファイルを保持したWorker単独の更新では、以前のルーティング設定が残り、通常URLのPOSTが405になる。

## 本番フォームの配備

astro/wrangler.forms.production.jsonc で paf-forms-production と専用D1 paf-forms-production-db を使用する。workers.dev とプレビューは無効にし、配備設定に公開ルートを含めない。本番サイトのWorkerから FORMS で同Workerに接続する。www の /api/contact、/api/stripe/checkout、/stripe/notify_payment_succeeded.php へのPOSTだけを転送する。Webhookは署名と未加工の本文を渡す。接続できない場合は503を返す。

- 送信元は開発用Gmailの認証と一致する MAIL_FROM を本番WorkerのSecretに登録する。管理者通知と銀行振込通知は info@petiteadventurefilms.com に送る。管理者通知への返信先は問い合わせた人、自動返信への返信先は info@petiteadventurefilms.com とする。
- TEST_RECIPIENT と TEST_WEBHOOK_ORIGIN は検証専用。本番に設定すると処理を拒否する。Stripeの本番と検証の鍵を共用しない。本番の STRIPE_SECRET_KEY には Customers と Checkout Sessions の書き込みを選択した制限付きキー（rk_live_）を使う。既存のWebhook署名は STRIPE_WEBHOOK_SECRET に分けて登録する。
- 本番用Turnstileは www.petiteadventurefilms.com を指定し、公開キーは GitHub Environment の paf-production-publication に PUBLIC_TURNSTILE_SITE_KEY として保存する。PRODUCTION_PUBLICATION の有効化は別操作。
- 公開前にWorkerのSecrets名、D1の送信履歴テーブル、外部公開先がないこと、既存の通知先URLと購読イベントを照合する。接続試験だけでは本番の実送信や決済の完了としない。

## 配備前に用意するもの

- astro/wrangler.forms.jsonc は検証サイト専用。paf-forms-test-db を指定済み。本番には別DBを使う。環境別にWorker名、D1の DELIVERY_DB、SITE_ORIGIN（末尾スラッシュなし）、MAIL_FROM、テスト専用 TEST_RECIPIENT を設定。各DBに worker/forms/schema.sql を適用する。CMSのDBと共用しない。
- 各環境で TURNSTILE_SECRET、STRIPE_SECRET_KEY、STRIPE_WEBHOOK_SECRET、GOOGLE_CLIENT_ID、GOOGLE_CLIENT_SECRET、GOOGLE_REFRESH_TOKEN を Workers Secrets に登録。Google は送信専用 gmail.send 権限を使う。失効時は送信者が再認可し、該当環境のみトークンを入れ替えて確認する。
- テストは承認された宛先だけを使う。実運用の SITE_ORIGIN は https://www.petiteadventurefilms.com 。テストと本番でキー・Webhook・DBを分離。ブラウザには公開用 PUBLIC_TURNSTILE_SITE_KEY のみをビルド時に渡す。Invisible設定とプライバシー表示を確認。未設定ビルドは従来のBotID経路に残る。
- 本番切替時は同一オリジンの /api/contact、/api/stripe/checkout、/stripe/notify_payment_succeeded.php がサイトのWorkerから FORMS 経由で届き、静的サイトに吸収されないことを確認。最後の経路は既存Stripe通知URLを保持。Stripeからの到達にブラウザ認証を要求しない。共有用サイト全体のAccessは解除しない。

## 確認と復旧

1. 切替前に既存URL・ルートと配備版を保存。テストモードでカード決済・取消・失敗、国内銀行振込の未入金・入金、Stripe標準通知と独自通知の重複を確認する。独自通知は checkout.session.async_payment_succeeded の支払済み銀行振込のみ。過去の未入金注文も確認する。
2. 問い合わせの管理者通知の返信先と自動返信の到達を確認。管理者通知の成功後に自動返信を拒否させ、再試行時に後者だけ届くことを確認。実送信は許可された送信者と宛先で行う。
3. D1には本文やメールアドレスを残さず、受付の識別子・送信状態・時刻を記録する。同一画面で同一内容を再試行する間は同じIDを使う。編集・再読込後は新規扱い。Gmailの応答喪失時は pending のまま再送を抑止。送信済みメールと照合し、配信済みなら該当行を sent に訂正、未送信を確定できた場合だけ該当行の保留を解除して再試行する。照合できないときは自動解除しない。滞留監視・保管期間は運用前に決める。
4. 受付停止時は旧WebとAPIルートを一緒に戻す。Stripeで切替中の成功・未入金・Webhook未達を照合し、発送済み注文の二重処理を避ける。メールは送信済み履歴とD1の保留を照合してから再送判断する。旧PHPの監視イベントは現行Stripe設定と一致しないため、戻すだけで通知復旧とは判定しない。

## ローカル検証

astro で node_modules/.bin/vitest run を実行する。署名検証、送信状態、Accessの認証ヘッダーを転送しないこと、テスト用通知先からのフォーム拒否を確認する。

astro と cms の依存を導入後、astro から以下を実行する。ローカルの workerd と一時D1で、管理者通知の成功後に自動返信が429になった場合の再送、同一注文の価格・送料・冪等キーと戻り先、署名済み銀行振込通知の重複配信を検査する。外部サービスは模擬する。

```sh
out=$(mktemp -d)
pnpm exec wrangler deploy --dry-run -c wrangler.forms.jsonc --outdir "$out" &&
  node scripts/check-forms-runtime.mjs "$out/index.js"
```

本番向けバンドルでも外部通信を模擬して実行できる。テスト用の一時D1のみを使う。

```sh
out=$(mktemp -d)
pnpm exec wrangler deploy --dry-run -c wrangler.forms.production.jsonc --outdir "$out" &&
  node scripts/check-forms-runtime.mjs "$out/index.js" --production-fixture
```

本番想定の検証で `--production-fixture` の後に予行で生成した `site.worker.mjs` のパスを渡すと、サイトとフォームの両Workerをローカルで接続し、同じ試験を実行する。外部APIは模擬する。
