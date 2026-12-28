---
id: cheatsheet-load-balancers
title: ELB の 3 種類（ALB・NLB・GWLB）
order: 70
taskStatements:
  - "2.1"
  - "2.2"
  - "3.4"
services:
  - Elastic Load Balancing
  - Amazon EC2 Auto Scaling
  - AWS Global Accelerator
  - AWS PrivateLink
  - AWS WAF
  - AWS Certificate Manager (ACM)
  - Amazon Cognito
createdBy: x
---

Elastic Load Balancing（ELB）は、受け取った通信を複数のターゲット（EC2 インスタンス、コンテナ、IP アドレスなど）に分散し、通常は、ヘルスチェックで異常なターゲットを外します。どの層（レイヤー）で通信を見るかで、3 種類を使い分けます。

## 比較表

| 観点 | Application Load Balancer（ALB） | Network Load Balancer（NLB） | Gateway Load Balancer（GWLB） |
|---|---|---|---|
| 層 | レイヤー 7（アプリケーション） | レイヤー 4（トランスポート） | レイヤー 3（ネットワーク） |
| プロトコル | HTTP・HTTPS・gRPC（gRPC は HTTPS リスナー。WebSocket も可だが、一部の設定を除く） | TCP・UDP・TLS | IP パケット（GENEVE でアプライアンスへ渡す） |
| 振り分けの条件 | パス、ホスト名、HTTP ヘッダー、クエリ文字列など | 接続単位で転送する（HTTP の中身は見ない） | 全ポートの IP パケットを受けて、アプライアンスへ渡す |
| ターゲット | EC2 インスタンス、IP アドレス、AWS Lambda 関数（gRPC は Lambda 不可） | EC2 インスタンス、IP アドレス、ALB | 他社のファイアウォールなどの仮想アプライアンス |
| 固定 IP アドレス | なし（DNS 名で使う） | AZ ごとに固定 IP。インターネット向きなら Elastic IP アドレスも可 | なし |
| 特徴 | AWS WAF との連携、Amazon Cognito（対応リージョン）などによる認証（HTTPS リスナー）、リダイレクト、固定の応答 | 非常に高いスループットと低いレイテンシー、送信元 IP アドレスの保持（既定では、インスタンスを登録したターゲットグループは有効、IP アドレスを登録した TCP・TLS のターゲットグループは無効。PrivateLink を経由する通信と、NLB からターゲットまで Transit Gateway を通る構成では不可）、AWS PrivateLink のエンドポイントサービス | ファイアウォールや侵入検知の装置を、通信の経路に透過的に挟む |
| 向いている用途 | Web アプリケーション、マイクロサービス、コンテナ | HTTP 以外の TCP・UDP（IoT、DNS など）、固定 IP が必要な通信 | 通信の検査（別の VPC に置いたアプライアンスにも通せる） |

Classic Load Balancer（CLB）は前の世代のロードバランサーです。新しく設計するなら、上の 3 種類から選びます。

## 選び方

| 問題文の要件 | 選ぶもの |
|---|---|
| URL のパス（`/api`、`/images`）やホスト名で、別々のサービスに振り分けたい | ALB |
| 1 つのロードバランサーで、複数のコンテナやマイクロサービスへ振り分けたい | ALB |
| SQL インジェクションなどの Web の攻撃を防ぎたい | ALB と AWS WAF |
| 利用者のログインをロードバランサーで処理したい | ALB の認証機能（OIDC、対応リージョンでは Amazon Cognito。HTTPS リスナー） |
| 1 秒に数百万のリクエスト、非常に低いレイテンシー | NLB |
| UDP を使う。または、HTTP ではない TCP の通信を受ける | NLB |
| 取引先がこちらへ接続する宛先として、固定の IP アドレスを伝える必要がある | インターネット向きの NLB（Elastic IP アドレス）、または AWS Global Accelerator |
| 自社のサービスを AWS PrivateLink で別の VPC に公開したい | NLB |
| 他社（サードパーティー）のファイアウォールで、VPC に出入りする通信をすべて検査したい | GWLB（検査する通信の経路を GWLB エンドポイントに向ける） |

![質問に答えてロードバランサーを選ぶ](#/diagrams/dg-elb-choice)

## 一緒に使う機能

- **ヘルスチェック**: 通常は、異常なターゲットに通信を送りません。Amazon EC2 Auto Scaling のグループで ELB のヘルスチェックを有効にすると、異常なインスタンスを自動で置き換えます。
- **複数の AZ への配置**: ロードバランサーとターゲットを 2 つ以上の AZ に置くと、1 つの AZ が使えなくても、ほかの AZ の正常なターゲットへ振り分けられます。
- **HTTPS の終端**: AWS Certificate Manager（ACM）の証明書を ALB の HTTPS リスナーや NLB の TLS リスナーに設定して、暗号化の処理をロードバランサーに任せます。
- **スティッキーセッション**: ALB では、Cookie を使って同じ利用者の通信を同じターゲットへ送れます（クライアントの Cookie 対応が必要）。ただし、セッションの情報は ElastiCache や DynamoDB に置くほうが、スケールに強くなります。
- **登録解除の遅延**: ターゲットを外すとき、決めた時間（ALB の既定は 300 秒）まで、処理中の通信の終了を待ちます（CLB では Connection Draining）。

> **試験のポイント**
> 「パス」「ホスト名」「HTTP ヘッダー」で振り分けるのは ALB、「固定 IP」「UDP」「超低レイテンシー」は NLB、「サードパーティーのアプライアンスによる通信の検査」は GWLB です。

## ひっかけ注意

> **ひっかけ注意**
> ALB には固定の IP アドレスがありません。「取引先が、接続先となるこちらの IP アドレスを許可リストに登録したい」という要件では、ALB だけでは足りません。前に Global Accelerator を置くか、NLB を使います（ALB の振り分けも要るなら、ALB を NLB のターゲットに）。

> **ひっかけ注意**
> ALB は 2 つ以上の AZ のサブネットが必須です。NLB と GWLB は 1 つの AZ でも作れますが、AZ の障害に備えるなら 2 つ以上を指定します。

## 出典

- [Elastic Load Balancing ユーザーガイド](https://docs.aws.amazon.com/elasticloadbalancing/latest/userguide/what-is-load-balancing.html)
- [Application Load Balancer とは](https://docs.aws.amazon.com/elasticloadbalancing/latest/application/introduction.html)
- [Network Load Balancer とは](https://docs.aws.amazon.com/elasticloadbalancing/latest/network/introduction.html)
- [Gateway Load Balancer とは](https://docs.aws.amazon.com/elasticloadbalancing/latest/gateway/introduction.html)
- [Elastic Load Balancing の機能の比較](https://aws.amazon.com/elasticloadbalancing/features/)
