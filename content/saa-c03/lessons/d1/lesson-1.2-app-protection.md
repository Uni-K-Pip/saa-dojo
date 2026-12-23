---
id: lesson-1.2-app-protection
title: アプリケーションの保護（認証情報・利用者の認証・WAF・Shield・検出サービス）
domain: 1
taskStatement: "1.2"
order: 30
knowledgeRefs:
  - 1.2-K1
  - 1.2-K4
  - 1.2-K5
  - 1.2-K6
  - 1.2-S3
services:
  - AWS Secrets Manager
  - AWS Systems Manager
  - Amazon Cognito
  - Elastic Load Balancing
  - AWS IAM Identity Center
  - AWS WAF
  - AWS Shield
  - AWS Firewall Manager
  - Amazon GuardDuty
  - Amazon Macie
  - Amazon Inspector
  - Amazon Detective
  - AWS Security Hub
estimatedMinutes: 20
createdBy: g2
---

アプリケーションを守るには、ネットワークの設計に加えて「秘密の情報をどう扱うか」「利用者をどう確かめるか」「外からの攻撃をどう防ぐか」「異常にどう気づくか」を考える必要があります。このレッスンでは、それぞれに使う AWS のサービスと、その選び方を学びます。

## 基礎

### 認証情報を安全に扱う

パスワードやアクセスキーを、ソースコード、設定ファイル、EC2 のユーザーデータに書くのは避けます。アプリケーションやその構成要素を調べられる人（ソースコードを見られる人など）に知られ、悪用されるおそれがあるためです。EC2 のユーザーデータは、認証や暗号化の方法では保護されていません。インスタンスに直接アクセスできる人が閲覧できます。必要な権限があれば、EC2 の API でも取得できます。

- **AWS の API を呼ぶ権限**: IAM ロールで渡します。EC2 でインスタンスプロファイルを使うと、アプリケーションは一時的な認証情報を取得して API を呼び出せるので、認証情報を配って更新する必要がありません。AWS Lambda では、呼び出しのたびに、Lambda が実行ロールを自動で引き受けます。
- **データベースのパスワードや外部サービスの API キー**: AWS Secrets Manager に保存し、アプリケーションが実行時に取得します。

| 項目 | AWS Secrets Manager | AWS Systems Manager Parameter Store |
|---|---|---|
| 主な用途 | データベースの認証情報、API キーなどのシークレット | 設定値 |
| 暗号化 | AWS KMS で暗号化 | SecureString を選ぶと AWS KMS で暗号化 |
| 自動ローテーション | あり（RDS などとの連携機能あり） | なし |
| 料金 | シークレットごとの月額と API 呼び出しの料金 | 標準パラメーターは追加料金なし |

### 利用者を確かめる

| 仕組み | 役割 |
|---|---|
| Amazon Cognito ユーザープール | アプリケーションの利用者のサインアップ・サインインを受け持つユーザーディレクトリ。外部の ID プロバイダー（SAML・OIDC・ソーシャル）との連携もできる |
| Amazon Cognito ID プール | 信頼する IdP の認証結果を一時的で権限を限定した AWS 認証情報に交換し、アプリケーションから S3 などを直接呼び出せるようにする |
| ALB の認証アクション | HTTPS リスナーで、OIDC 準拠の IdP か Cognito ユーザープールによるサインインを必須にする。認証の処理を ALB に任せられる（Cognito との統合は対応するリージョンで利用できる） |
| AWS IAM Identity Center | 従業員が、割り当てられた複数の AWS アカウントやアプリケーションにシングルサインオンする。既存の ID プロバイダーとの連携もできる |

### 外からの脅威と AWS WAF・AWS Shield

| 脅威 | 主な対策 |
|---|---|
| 最も一般的で頻発する、ネットワーク層・トランスポート層の DDoS 攻撃（SYN フラッドなど） | AWS Shield Standard（自動・追加料金なし） |
| HTTP リクエストのフラッド攻撃 | AWS WAF のレートベースのルール、Anti-DDoS マネージドルールグループ |
| SQL インジェクション、クロスサイトスクリプティング | AWS WAF の SQL インジェクションや XSS の一致条件を使うルール（一般的な Web アプリケーションの脆弱性への防御にはマネージドルールグループも使える） |

AWS WAF は、HTTP リクエストのヘッダーや本文などをルールで検査して、許可・ブロック・カウントなどを決める Web アプリケーションファイアウォールです。ルールをまとめた「ウェブ ACL」を、Amazon CloudFront、Application Load Balancer、Amazon API Gateway の REST API、AWS AppSync の GraphQL API、Amazon Cognito ユーザープールなどに関連付けて使います。

AWS Shield Advanced は有料の DDoS 対策で、保護対象のリソースについて、アプリケーションの可用性に影響する DDoS 攻撃の最中の Shield Response Team（SRT）の支援、DDoS 攻撃による料金の急増に対する、サービスクレジットの形のある程度の補填（コスト保護）などを追加します。SRT の利用には、対象の AWS サポートプランの契約も必要です（公式の文書は、Business Support+、ビジネスサポート、エンタープライズサポートを挙げています。このうちビジネスサポートは、AWS GovCloud (US) リージョンを除き、2027 年 1 月 1 日からは提供されません）。

### 異常に気づくサービス

| サービス | 役割 |
|---|---|
| Amazon GuardDuty | CloudTrail の管理イベント、EC2 の VPC フローログ、DNS クエリログ（EC2 が AWS の DNS リゾルバーを使う場合）などを分析し、不審な通信や認証情報の悪用などの脅威を検出する |
| Amazon Macie | S3 汎用バケットにある、対応するストレージクラスとファイル形式のオブジェクトから、個人情報などの機密データを検出する |
| Amazon Inspector | EC2、Amazon ECR のコンテナイメージ、Lambda 関数のソフトウェアの脆弱性と、EC2 の意図しないネットワークへの露出を検出する |
| Amazon Detective | 検出結果をきっかけにした調査と根本原因の特定を助ける |
| AWS Security Hub | GuardDuty、Inspector、Macie などの検出結果を受け取り、相関付けして優先順位を付ける（設定のチェックは Security Hub CSPM） |

## 使い分け

- 「シークレットを自動でローテーションする」→ Secrets Manager。「設定値を安く一元管理する」→ Parameter Store（標準パラメーターは追加料金なし、高度パラメーターは有料）
- 「認証の処理をアプリケーションに持たせずにサインインを必須にする」→ ALB の認証アクション（HTTPS リスナーで使う）。「モバイルアプリから S3 に直接アクセスさせる」→ Cognito ID プール
- 「SQL インジェクションを防ぐ」「特定の送信元からの大量のリクエストを止める」→ AWS WAF
- 「DDoS で可用性に影響が出ているときの専門チームの支援」（対象のサポートプランの契約も必要）、「保護対象のリソースで DDoS により料金が急増したときの、サービスクレジットの形のある程度の補填」→ Shield Advanced
- 「組織の複数のアカウントに WAF や Shield Advanced の設定をまとめて適用する」→ AWS Firewall Manager（AWS Organizations の全機能の有効化が必要）

## 設計パターン

### 多層防御の Web アプリケーション

1. CloudFront や ALB に AWS WAF のウェブ ACL を関連付け、マネージドルールグループとレートベースのルールで攻撃を入り口で止めます。大きな DDoS 攻撃に備えるなら Shield Advanced で保護します。組織の複数のアカウントに同じ WAF や Shield Advanced の設定を適用するときは、Firewall Manager を使います。なお、Firewall Manager を置き換えていくサービスとして、別のサービスの AWS Network Security Manager が登場しています。Firewall Manager で作った既存のポリシーは、利用者が終了させないかぎり動き続けますが、Firewall Manager はいずれ販売と稼働を終えるとされています。
2. 従業員向けのアプリケーションなら、ALB の HTTPS リスナーの認証アクションでサインインを必須にします。
3. アプリケーションは IAM ロールで Secrets Manager からデータベースの認証情報を取得します。
4. GuardDuty、Macie、Inspector を有効にし、検出結果を Security Hub に集めて対応の優先順位を決めます。

## 試験のポイント

> **試験のポイント**
> 「ハードコードされたパスワードをなくし、自動でローテーションする」は Secrets Manager です。Parameter Store にはローテーションの機能がありません。

> **試験のポイント**
> 「SQL インジェクション」「クロスサイトスクリプティング」「HTTP フラッド」の対策は、アプリケーション層（レイヤー 7）で Web リクエストを検査する AWS WAF です。「SRT」「コスト保護」は Shield Advanced です。コスト保護は、保護対象のリソースで DDoS により料金が急増したときに、サービスクレジットの形である程度を補填するものです。SRT の支援は、アプリケーションの可用性に影響する DDoS 攻撃の最中に受けられます（対象のサポートプランの契約も必要です）。

> **試験のポイント**
> 「S3 の個人情報を見つける」は Macie（汎用バケットの対応するストレージクラスとファイル形式のオブジェクトが対象）、「不審な通信やインスタンスの侵害を示す活動を検出する」は GuardDuty、「ソフトウェアの脆弱性」は Inspector です。

## ひっかけ注意

> **ひっかけ注意**
> Cognito ID プールは一時的な AWS の認証情報を発行する仕組みです。Web アプリケーションのサインイン画面を用意したいときは、ユーザープールのマネージドログインを使います（ALB の認証アクションからユーザープールを使うこともできます。認証アクションは HTTPS リスナーでだけ使え、Cognito との統合は対応するリージョンで利用できます）。

> **ひっかけ注意**
> GuardDuty は脅威を検出して報告するサービスです。検出結果は、Amazon EventBridge を使って AWS Lambda などによる自動対応のきっかけにできます。通信の遮断には、AWS WAF やネットワーク ACL などの防御の仕組みを組み合わせます。

> **ひっかけ注意**
> セキュリティグループやネットワーク ACL のルールは、ポートや IP アドレスを指定するものです。HTTP リクエストの中身（SQL インジェクションなど）を検査して防ぐには、AWS WAF を使います。

> **ひっかけ注意**
> HTTP フラッド攻撃に対する既定の対策は、2026 年 3 月 26 日以降は AWS WAF の Anti-DDoS マネージドルールグループになりました。Shield Advanced の従来のアプリケーション層の自動緩和機能は、これに置き換わっています。既存の Shield Advanced の利用者は従来の方式も使えますが、AWS は Anti-DDoS マネージドルールグループへの移行を勧めています。

## 確認問題

- `saa-1.2-g2-001`: データベースのパスワードを自動でローテーションする問題
- `saa-1.2-g2-004`: コードを変えずに社内の IdP でのサインインを必須にする問題
- `saa-1.2-g2-005`: 機密データの発見と脅威の検出に使うサービスを選ぶ問題
- `saa-1.2-g2-006`: SQL インジェクションと大量のリクエストを入り口で止める問題
- `saa-1.2-g2-009`: DDoS 対策の専門チームの支援と料金の補填を受ける問題
