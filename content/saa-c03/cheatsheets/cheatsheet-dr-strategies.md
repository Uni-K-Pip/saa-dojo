---
id: cheatsheet-dr-strategies
title: 災害対策（DR）の 4 つの戦略と RPO・RTO
order: 80
taskStatements:
  - "2.2"
  - "4.1"
services:
  - AWS Backup
  - AWS Elastic Disaster Recovery
  - Amazon Route 53
  - Amazon Aurora
  - Amazon RDS
  - Amazon DynamoDB
  - Amazon S3
  - AWS CloudFormation
  - Amazon EC2 Auto Scaling
createdBy: x
---

災害対策（DR: Disaster Recovery）は、「どこまでのデータを失ってよいか（RPO）」と「どのくらいの時間で復旧すればよいか（RTO）」の要件から戦略を選びます。RPO と RTO を小さくするほど、コストは高くなります。

## RPO と RTO

| 用語 | 意味 | 例 |
|---|---|---|
| RPO（目標復旧時点） | 障害の発生から、さかのぼってどの時点までのデータを失ってよいか | RPO 1 時間 = 直近 1 時間分のデータは失ってもよい |
| RTO（目標復旧時間） | 障害の発生から、サービスを再開するまでに許される時間 | RTO 15 分 = 15 分以内にサービスを再開する |

## 4 つの戦略

| 戦略 | 平常時の DR 側 | RPO・RTO の目安 | コスト |
|---|---|---|---|
| バックアップと復元 | バックアップだけを別のリージョンに置く。インフラは障害が起きてから作る | RPO は数時間、RTO は最長 1 日ほど | 最も低い |
| パイロットライト | 中心となる部分は用意し、データは常に複製する。アプリケーションのサーバーは止めておくか、まだ作らない | RPO は数分、RTO は数十分 | 低い |
| ウォームスタンバイ | 規模を小さくした本番と同じ環境を、常に動かしておく | RPO は数秒、RTO は数分 | 高い |
| マルチサイト（アクティブ/アクティブ） | 複数のリージョンで環境を同時に動かし、どのリージョンでも通信を受ける | どちらもほぼゼロ（データが壊れたときは、バックアップから戻す） | 最も高い |

### 戦略ごとの構成の例

- **バックアップと復元**: AWS Backup でバックアップを取り、別のリージョンにコピーします。AWS CloudFormation などのテンプレートで、インフラをすぐに作り直せるようにしておきます。
- **パイロットライト**: データを別のリージョンに複製しておき（Aurora Global Database、RDS のリージョンをまたぐリードレプリカ、S3 のリージョン間レプリケーションなど）、障害時にアプリケーションのサーバーを起動して規模を広げます。
- **ウォームスタンバイ**: 別のリージョンで小さい構成のまま動かしておき、障害時に Amazon EC2 Auto Scaling で本番の規模まで広げ、Amazon Route 53 で通信を切り替えます。
- **マルチサイト（アクティブ/アクティブ）**: DynamoDB のグローバルテーブルなど、複数のリージョンで書き込めるデータストアを使い、Route 53 で複数のリージョンへ通信を振り分けます。

## 役立つサービス

| サービス | DR での役割 |
|---|---|
| AWS Backup | 複数のサービスのバックアップを、ポリシーで一元的に取り、別のリージョンや、同じ組織の別のアカウントにコピーする |
| AWS Elastic Disaster Recovery | サーバーをブロックの単位で継続的に複製し、障害時に AWS 上ですぐに起動する（RPO は秒単位、RTO は分単位） |
| Amazon Route 53 | ヘルスチェックとフェイルオーバールーティングで、正常なリージョンへ通信を切り替える |
| Aurora Global Database | 別のリージョンへ、通常 1 秒未満の遅延でデータを複製する |
| DynamoDB のグローバルテーブル | 複数のリージョンで読み書きできるテーブル |
| S3 のレプリケーション | 設定した後のオブジェクトを、別のリージョンのバケットへ自動でコピーする（両方のバケットでバージョニングが必要） |
| AWS CloudFormation | インフラをテンプレートから同じ構成で作り直す |

## 選び方

| 問題文の要件 | 選ぶ戦略 |
|---|---|
| 「最もコスト効率が高い」、RPO が数時間、RTO が最長 1 日ほどでもよい | バックアップと復元 |
| 失ってよいデータは数分ぶんまでで、復旧に数十分かかってもよく、平常時のコストは低く抑えたい | パイロットライト |
| 数分で復旧したい。平常時もある程度のコストは許される | ウォームスタンバイ |
| ダウンタイムもデータの損失もほぼゼロにしたい | マルチサイト（アクティブ/アクティブ） |
| オンプレミスなどのサーバーを、AWS を DR 先にして、分単位で復旧できるようにしたい | AWS Elastic Disaster Recovery |

> **試験のポイント**
> 問題文の RPO と RTO の数値を、それぞれ表に当てはめます。復旧（RTO）に数時間以上かかってもよいならバックアップと復元、数十分ならパイロットライト、数分ならウォームスタンバイです。RPO と RTO の両方を満たす戦略のうち、いちばん安いものを選びます。

## ひっかけ注意

> **ひっかけ注意**
> マルチ AZ の構成は、AZ の障害には強いですが、リージョン全体の障害には備えられません。「リージョンの障害」と書かれていたら、別のリージョンへの複製やバックアップが必要です。

> **ひっかけ注意**
> パイロットライトとウォームスタンバイの違いは、DR 側でアプリケーションが「動いているか」です。パイロットライトは、データの複製は動いていますが、サーバーの起動などの操作をしないと通信を受けられません。ウォームスタンバイは、小さい規模ですぐに通信を受けられます。

> **ひっかけ注意**
> バックアップを同じリージョンにしか置いていないと、リージョンの障害でバックアップも使えなくなることがあります。別のリージョンにコピーしておきます。

## 出典

- [AWS のワークロードの災害対策（ホワイトペーパー）: 災害対策の選択肢](https://docs.aws.amazon.com/whitepapers/latest/disaster-recovery-workloads-on-aws/disaster-recovery-options-in-the-cloud.html)
- [AWS Elastic Disaster Recovery](https://aws.amazon.com/disaster-recovery/)
- [AWS Backup デベロッパーガイド](https://docs.aws.amazon.com/aws-backup/latest/devguide/whatisbackup.html)
- [Amazon Route 53: DNS フェイルオーバーの設定](https://docs.aws.amazon.com/Route53/latest/DeveloperGuide/dns-failover-configuring.html)
- [AWS Well-Architected フレームワーク: 復旧の目標を満たす DR の戦略](https://docs.aws.amazon.com/wellarchitected/latest/framework/rel13-bp02.html)
