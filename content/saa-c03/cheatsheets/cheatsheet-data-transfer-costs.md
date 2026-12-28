---
id: cheatsheet-data-transfer-costs
title: データ転送料金の考え方
order: 100
taskStatements:
  - "4.4"
services:
  - Amazon VPC
  - NAT gateway
  - VPC endpoints
  - Amazon CloudFront
  - AWS Direct Connect
  - AWS Site-to-Site VPN
  - AWS Transit Gateway
  - Amazon S3
  - AWS DataSync
  - AWS Snow Family
createdBy: x
---

AWS では、データが「どこからどこへ」流れるかで料金が変わります。具体的な単価はサービスや送信元のリージョンによって異なることがあるので、ここでは試験で問われる「料金がかかるか」「どちらが安いか」の考え方をまとめます。

## 基本のルール

| 通信の向き | 料金 |
|---|---|
| インターネットから AWS への受信 | かからない |
| AWS からインターネットへの送信 | 通常はかかる（量に応じた段階制）。毎月 100 GB までは無料で、中国と GovCloud を除く、対象のサービスとリージョンの分を合計して数える（CloudFront の従量課金は、別の決まりに従う）。対象の利用者が AWS や特定のサービスから全データを移し出すときは、無料の転送もある |
| 同じ AZ の中の、プライベート IP アドレスどうしの通信（EC2、RDS、ElastiCache など） | かからない（Transit Gateway などを通すと、処理の料金はかかる） |
| 同じ AZ の中でも、EC2 などの間をパブリック IPv4 アドレスや Elastic IP アドレスでつなぐ通信 | かかる（別の VPC の IPv6 アドレスとの通信もかかる。ただし、同じ AZ にとどまる VPC ピアリング経由の転送は無料） |
| 同じリージョンの別の AZ への通信（EC2 など） | EC2 側の送信と受信の両方に、原則としてかかる。同じ VPC の EC2 と ALB・CLB の間を、プライベート IP アドレスで通信する分は無料 |
| 別のリージョンへの通信 | かかる（送り出す側のリージョンで課金） |
| Amazon CloudFront が AWS のオリジン（S3、ALB、API Gateway など）からコンテンツを取得するときの、オリジンからの転送 | かからない |
| 同じリージョンの Amazon S3 と EC2 の間の直接の通信 | かからない（NAT ゲートウェイなどを通すと、処理の料金はかかる） |

## 通信の経路にかかる料金

| 経路・サービス | 料金のかかり方 |
|---|---|
| NAT ゲートウェイ | 時間あたりの料金と、通ったデータ量に応じたデータ処理料金。別の AZ から使うと、AZ 間のデータ転送料金も加わる |
| ゲートウェイ型 VPC エンドポイント（S3、DynamoDB） | かからない |
| インターフェイス型 VPC エンドポイント | AZ ごとの時間料金と、処理したデータ量の料金 |
| VPC ピアリング | 接続の作成に料金はかからない。AZ やリージョンをまたぐ通信にはデータ転送料金がかかる |
| AWS Transit Gateway | アタッチメントごとの時間料金と、VPC、Direct Connect、VPN などから Transit Gateway へ送ったデータ量の料金 |
| AWS Site-to-Site VPN | 接続ごとの時間料金と、AWS から送信したデータ量の料金 |
| AWS Direct Connect | 従量課金では、ポートの時間料金と、AWS から送信したデータ量の料金（送信の単価が低く、インターネット経由の接続より費用を下げられる場合がある）。専用接続には、定額のプランもある |

このほか、自分のアカウントのパブリック IPv4 アドレスには、使っているかどうかにかかわらず時間あたりの料金がかかります（BYOIP で持ち込んだアドレスや、無料利用枠の分は除きます）。

## コストを下げる設計

| よくある状況 | 安くする方法 |
|---|---|
| プライベートサブネットの EC2 から、NAT ゲートウェイ経由で、同じリージョンの S3 に大量のデータを送っている | S3 のゲートウェイ型エンドポイントを使い、NAT ゲートウェイを通さない |
| 世界中の利用者に、S3 や EC2 から直接ファイルを配信している | CloudFront を使う（AWS のオリジンからコンテンツを取得するときの転送は無料。従量課金では、無料枠が適用される分を除き、利用者への送信と HTTP・HTTPS リクエストに料金がかかる。キャッシュでオリジンの負荷と遅延も減る） |
| オンプレミスとの間で、毎月大量のデータを送受信している | AWS Direct Connect を検討する（AWS から送る分の料金が下がる場合がある。従量課金なら、ポートの時間料金も足して比べる） |
| 別の AZ の NAT ゲートウェイを使っている | ゾーン型（AZ ごとに作る種類）なら、各 AZ に置いて同じ AZ のものを使う（可用性も上がる。増える時間料金と、避けられる AZ 間の転送料金を比べる） |
| アプリケーションのサーバーとキャッシュの間で、AZ をまたぐ通信が多い | 可用性の要件を満たす範囲で、よく通信する EC2 と ElastiCache を同じ AZ に置き、プライベート IP アドレスで通信する |

NAT ゲートウェイには、対応する AZ を自動で増減させて可用性を保つ、リージョン型の自動モードもあります（時間料金は AZ ごとにかかります）。

> **試験のポイント**
> 「NAT ゲートウェイの料金が高い」原因が「同じリージョンの S3 への通信」なら、まずゲートウェイ型エンドポイントを考えます。追加料金なしで、その通信のデータ処理料金をなくせます。

> **試験のポイント**
> 「世界中の利用者」への配信で「データ転送のコストを下げたい」なら CloudFront を考えます。CloudFront が AWS のオリジンからコンテンツを取得するときの転送には、料金がかかりません。従量課金では、無料枠が適用される分を除き、利用者への送信と HTTP・HTTPS リクエストに料金がかかります（定額のプランもあります）。

## ひっかけ注意

> **ひっかけ注意**
> 高可用性のために、同じリージョンの複数の AZ に分けると、AZ をまたぐ通信では、EC2 側の送信と受信に、原則としてデータ転送料金がかかります。それでも、AZ が 1 つ止まっても動き続けることが要件なら、コストのために 1 つの AZ に寄せてはいけません。コストは要件を満たした上で比べます。

> **ひっかけ注意**
> インターネットからの受信は無料でも、送信には通常、料金がかかります（毎月の無料分や、対象の利用者が AWS や特定のサービスから全データを移し出すときの無料転送を除く）。「インターネット経由で、オンプレミスへ毎日大量のデータを戻す」構成では、送信の料金も見積もりに入れます。

> **ひっかけ注意**
> S3 Transfer Acceleration は、クライアントとバケットの間の長距離の転送（アップロードなど）を速くする機能で、追加の料金がかかる場合があります。コストを下げる目的では使いません。

> **ひっかけ注意**
> AWS Snowball Edge は、大量のデータをオンラインで移すには回線の帯域が足りないときに使う、データを入れて送り返すデバイスです。ただし、Snowball Edge は新規の顧客の受け付けを終了しており、商用リージョンでのサポートは 2026 年 12 月 31 日までです。新しく設計するなら、AWS DataSync などで回線を使って送る方法を考えます。帯域が足りなければ、AWS Direct Connect のホスト型接続を組み合わせる方法もあります。物理的に運ぶ方法には、AWS Data Transfer Terminal（自分のストレージ機器を持ち込んでアップロードする AWS の施設）と、AWS パートナーのオフライン転送サービスがあります。Data Transfer Terminal を使えるのは、いまは AWS Enterprise Support のお客様だけです（それ以外のお客様が使いたい場合は、AWS Support に問い合わせます）。

## 出典

- [Amazon EC2 オンデマンド料金（データ転送）](https://aws.amazon.com/ec2/pricing/on-demand/)
- [Amazon VPC の料金（NAT ゲートウェイなど）](https://aws.amazon.com/vpc/pricing/)
- [Amazon CloudFront の料金](https://aws.amazon.com/cloudfront/pricing/pay-as-you-go/)
- [AWS Direct Connect の料金（従量課金）](https://aws.amazon.com/directconnect/pricing/pay-as-you-go/)
- [AWS Direct Connect の料金（定額プラン）](https://aws.amazon.com/directconnect/pricing/flat-rate/)
- [データ転送の料金の見方（AWS Data Exports）](https://docs.aws.amazon.com/cur/latest/userguide/cur-data-transfers-charges.html)
- [AWS Data Transfer Terminal ユーザーガイド](https://docs.aws.amazon.com/datatransferterminal/latest/userguide/what-is-dtt.html)
- [AWS Snowball Edge デベロッパーガイド（提供状況のお知らせ）](https://docs.aws.amazon.com/snowball/latest/developer-guide/whatisedge.html)
