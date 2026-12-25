# 作業時の参照先

作業前に以下を読み、対象のIssueと依頼された作業範囲を確認する。

- 原則: `.specify/memory/constitution.md`
- 品質基準: `docs/quality-criteria.md`
- 開発・実装ルール: `docs/development-rules.md`
- CMSの画面設計・実装・レビューでは、`docs/cms-ui-rules.md` とそこから参照するFigma共通定義も読む。

Figmaに定義のないUIは独自に実装しない。Figmaへの追加前に必ず李さんに確認し、明示的な承認を得る。[事前確認手順](docs/development-rules.md#figmaに定義がない場合の事前確認)に従う。

ファイルの変更前に、`docs/development-rules.md` のブランチ運用に従って作業ブランチと統合先を確認する。

ローカルに残る過去の計画・試行資料を、現在の採用方針や実装開始の指示として扱わない。

Spec Kitの標準手順より、上記文書に記載したプロジェクト固有の合意を優先する。原則は本文のみを保つ。仕様・設計・タスクは `specs/` でGit管理し、`docs/` は現在の運用・共通ルールを簡潔に保つ。変更の経緯はGitの差分・コミット・PRでたどる。
