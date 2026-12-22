# saa-dojo(SAA Dojo)

AWS Certified Solutions Architect – Associate に向けた非公式の学習 PWA(Vite + React + TypeScript)。問題・レッスンなどの教材は content/ にある。

## 関連
- remote: `Uni-K-Pip/saa-dojo`(public)。main への push で GitHub Pages に公開される。
- `../saa-dojo-ops`: 非公開の関連リポジトリ(教材の制作と検証の道具、作業状態)

## 進め方
- ブランチ: develop が統合用の既定、main はリリース専用。
- 確認: `npm run check`(合格基準の保護、`npm run validate`、app か `scripts/lib/` を変えたときは app の型検査とテスト)。Claude Code と Codex は作業の終わりに同じ検査を自動で走らせ(このリポジトリの Stop hook。PC に共通の hook を登録した Claude Code では、そちらが代わる)、CI も同じコマンドを使う。
- 合格基準: 中核(`.github/`、`.codex/`、`.claude/settings.json`、`package.json`、`scripts/check.mjs`、`scripts/stop-check.mjs`)を変える作業は、名前に `harness` を含むブランチで行う。ほかのブランチで変えると check が失敗する。検証ロジック(`scripts/` のそのほか)、テストの設定、既存のテストを変えたら、変えたファイル、理由、合否の基準がどう変わるかを報告と PR に書く。
- 読む順: README.md、docs/content-guide.md、docs/app-spec.md
- 上流の設計(未実装を含む): docs/learning-design.md(目標、教材の体系、学習コース、網羅と受け入れの基準、計画)、docs/visual-materials-design.md(図解・操作型教材)。教材の種類や計画に関わる作業のときに読む。

## 引き継ぎ
- 教材の進み具合は `../saa-dojo-ops/catalog/wave1-plan.md` で確かめる。
- 1 つの作業ツリーに書き込むセッションは 1 つ。並行するときは worktree を分け、ブランチ名に担当を入れる(`claude/…`、`codex/…`)。
