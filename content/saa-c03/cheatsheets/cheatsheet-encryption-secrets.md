---
id: cheatsheet-encryption-secrets
title: KMS・CloudHSM・Secrets Manager・Parameter Store・ACM の使い分け
order: 120
taskStatements:
  - "1.3"
  - "1.2"
services:
  - AWS Key Management Service (AWS KMS)
  - AWS CloudHSM
  - AWS Secrets Manager
  - AWS Systems Manager
  - AWS Certificate Manager (ACM)
  - Amazon S3
  - Amazon EBS
  - Amazon RDS
createdBy: x
---

データを守る仕組みは、「暗号化の鍵を管理する」「パスワードなどの秘密情報を保管する」「通信を暗号化する証明書を管理する」の 3 つに分けて考えます。

## 一言でいうと

| サービス | 一言でいうと | 典型的な用途 |
|---|---|---|
| AWS KMS | 暗号化の鍵を作り、管理するマネージドなサービス。鍵の利用は CloudTrail で監査できる（AWS 所有のキーは監査できない） | S3、EBS、RDS などの保存時の暗号化、鍵の利用の監査 |
| AWS CloudHSM | 自分だけが使える専用のハードウェアセキュリティモジュール（HSM） | 鍵を自分だけで管理する規制への対応、TLS の処理の一部の肩代わり、データベースの透過的データ暗号化（TDE）の鍵の保管 |
| AWS Secrets Manager | データベースのパスワードや API キーを保管する。自動ローテーションを設定できる | アプリケーションの認証情報の管理 |
| AWS Systems Manager Parameter Store | 設定値や秘密情報を階層的に保管する。SecureString の値は暗号化される | 設定値、暗号化した文字列（SecureString） |
| AWS Certificate Manager（ACM） | SSL/TLS 証明書を発行する。DNS 検証で発行したパブリック証明書は、ACM の連携サービスで使用中で、検証用の CNAME レコードをすべて公開 DNS から引ければ、自動で更新される | Elastic Load Balancing、CloudFront、API Gateway（カスタムドメイン名）の HTTPS |

## KMS と CloudHSM

| 観点 | AWS KMS | AWS CloudHSM |
|---|---|---|
| HSM | 標準では、AWS が管理する HSM を、ほかの利用者と共用する（特定の利用者専用ではない） | 自分の VPC にある、1 つの利用者専用の HSM |
| 鍵の管理 | AWS が運用し、利用者はキーポリシーで利用を制御する（IAM ポリシーでの許可は、キーポリシーで IAM ポリシーの利用を認めた場合に効く） | 利用者が HSM のユーザーと鍵を管理する。AWS は鍵にアクセスできない |
| AWS のサービスとの連携 | 多くのサービスと連携している | 独自のアプリケーションからは標準の API（PKCS #11 など）で使う。EBS、S3、RDS などのサーバー側の暗号化に使うには、KMS のカスタムキーストアを設定する |
| 運用の手間 | 少ない | 多い（クラスターの構成、ユーザーの管理、可用性の設計） |

KMS の鍵には、AWS が自分のサービスのために持つ AWS 所有のキー、サービスが利用者のアカウントに作る AWS マネージドキー、利用者が作って管理するカスタマーマネージドキーがあります。キーポリシーや、自動ローテーションの有無と間隔を自分で決めたいなら、カスタマーマネージドキーです。このうち、自動ローテーションを有効にできるのは、キーマテリアルを AWS KMS が生成した対称暗号キーです。

## Secrets Manager と Parameter Store

| 観点 | AWS Secrets Manager | Parameter Store |
|---|---|---|
| 主な用途 | 秘密情報（パスワード、API キー） | 設定値と秘密情報 |
| 自動ローテーション | 組み込みの機能がある（RDS などのデータベースの認証情報に対応） | 組み込みの機能はない |
| 料金 | 秘密情報の数と API の呼び出しに応じてかかる | 標準パラメーターは保管に追加料金がかからず、API の操作も標準のスループットなら追加料金なし（高スループットを有効にすると有料）。高度のパラメーターは、保管も API の操作も有料 |

秘密情報を、指定した別のリージョンへ自動で複製する要件なら、Secrets Manager を選びます。

## S3 の保存時の暗号化

| 方式 | 使う鍵 | 特徴 |
|---|---|---|
| SSE-S3 | Amazon S3 が管理する鍵 | 既定の暗号化。設定や管理の手間がない |
| SSE-KMS | バケットと同じリージョンにある AWS KMS のキー | KMS キーの使用を AWS CloudTrail で監査できる。カスタマーマネージドキー（対称暗号キー）なら、キーポリシーでアクセスを制御できる。S3 バケットキーで KMS へのリクエストの料金を減らせる |
| DSSE-KMS | 1 層目は AWS KMS が生成するデータキー、2 層目は Amazon S3 が管理する鍵 | 規制で多層の暗号化が求められる場合 |
| SSE-C | 汎用バケットで、暗号化や復号のリクエストのたびに利用者が渡す鍵 | 鍵を S3 に保存させたくない場合。新しい汎用バケットでは、SSE-C での新しい書き込みが既定で無効（一部のリージョンを除く） |
| クライアント側の暗号化 | 利用者が管理する鍵 | S3 に送る前にアプリケーションで暗号化する |

## 選び方

| 問題文の要件 | 選ぶもの |
|---|---|
| 鍵の利用を監査でき、鍵へのアクセスも細かく制御したい | KMS のカスタマーマネージドキー（S3 なら、バケットと同じリージョンの対称暗号キーを SSE-KMS で使う） |
| 「シングルテナントの HSM」「鍵を AWS にも触らせない」が規制の要件 | AWS CloudHSM |
| データベースのパスワードを、コードに書かずに、自動でローテーションしたい | AWS Secrets Manager |
| アプリケーションの設定値を、追加の料金をかけずに一元管理したい | Parameter Store（標準パラメーターを、標準のスループットで使う） |
| ALB や CloudFront で、証明書の更新の手間なく HTTPS を使いたい | ACM が DNS 検証で発行したパブリック証明書（ALB 用は ALB と同じリージョン、CloudFront の閲覧者側用は米国東部（バージニア北部）で発行する。使用中で、検証用の CNAME レコードをすべて公開 DNS から引ければ、自動で更新される） |
| S3 への通信を HTTPS だけに限りたい | バケットポリシーで `aws:SecureTransport` が false のリクエストを拒否する |

> **試験のポイント**
> 「パスワードの自動ローテーション」とあれば Secrets Manager です。Parameter Store には組み込みのローテーションがありません。

> **試験のポイント**
> 「暗号化されていない既存の EBS ボリュームや RDS の DB インスタンスを暗号化したい」は、暗号化した新しいものを作ります。既存のものを直接暗号化に切り替えることはできません。EBS は、スナップショットから暗号化した新しいボリュームを作ります。RDS の DB インスタンスの方法の 1 つは、暗号化してコピーしたスナップショットからの復元です（Multi-AZ DB クラスターには使えません）。RDS for MySQL や PostgreSQL をこの方法で暗号化するには、少なくとも書き込みを止める時間が要ります。長く止められないなら、AWS DMS でデータを移して変更を継続して複製するなど、別の方法を使います。

## ひっかけ注意

> **ひっかけ注意**
> CloudHSM は鍵を完全に自分で管理できますが、運用の手間が大きくなります。KMS と CloudHSM で迷う問題では、「運用上のオーバーヘッドを最小に」と書かれていて、専用の HSM が要件でないなら KMS です。

> **ひっかけ注意**
> KMS の鍵はリージョンごとのリソースです。別のリージョンで同じ鍵を使いたい場合は、マルチリージョンキーを使います。作成済みの単一リージョンのキーは、あとから変換できません。

> **ひっかけ注意**
> 閲覧者と CloudFront の間で使う ACM の証明書は、米国東部（バージニア北部）リージョンで用意します。ALB で使う証明書は、ALB と同じリージョンで用意します。

## 出典

- [AWS KMS デベロッパーガイド](https://docs.aws.amazon.com/kms/latest/developerguide/overview.html)
- [AWS CloudHSM ユーザーガイド](https://docs.aws.amazon.com/cloudhsm/latest/userguide/introduction.html)
- [AWS Secrets Manager ユーザーガイド](https://docs.aws.amazon.com/secretsmanager/latest/userguide/intro.html)
- [AWS Systems Manager Parameter Store](https://docs.aws.amazon.com/systems-manager/latest/userguide/systems-manager-parameter-store.html)
- [AWS Certificate Manager ユーザーガイド](https://docs.aws.amazon.com/acm/latest/userguide/acm-overview.html)
- [Amazon S3 のサーバー側の暗号化](https://docs.aws.amazon.com/AmazonS3/latest/userguide/serv-side-encryption.html)
