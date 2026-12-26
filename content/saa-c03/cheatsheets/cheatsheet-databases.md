---
id: cheatsheet-databases
title: RDS・Aurora・DynamoDB・ElastiCache の使い分け
order: 20
taskStatements:
  - "2.2"
  - "3.3"
  - "4.3"
services:
  - Amazon RDS
  - Amazon Aurora
  - Amazon Aurora Serverless
  - Amazon DynamoDB
  - Amazon DynamoDB Accelerator (DAX)
  - Amazon ElastiCache
  - Amazon RDS Proxy
  - Amazon Redshift
  - Amazon DocumentDB (with MongoDB compatibility)
  - Amazon Neptune
  - Amazon Keyspaces (for Apache Cassandra)
  - Amazon Timestream
  - Amazon OpenSearch Service
createdBy: x
---

データベースは、まず「データの形（表、キーと値、グラフなど）」と「使い方（日々の取引か、集計・分析か、キャッシュか）」で種類を決め、次に可用性・性能・コストの要件で構成を決めます。

## 一言でいうと

| サービス | 種類 | 一言でいうと | 典型的な用途 |
|---|---|---|---|
| Amazon RDS | リレーショナル | MySQL、PostgreSQL、MariaDB、Oracle、SQL Server、Db2 のマネージドなデータベース | テーブルを結合する処理、取引処理（OLTP） |
| Amazon Aurora | リレーショナル | MySQL・PostgreSQL と互換性があり、性能と可用性が高いデータベース | 高い性能と可用性が必要な取引処理、複数リージョンの構成 |
| Amazon DynamoDB | キーバリュー・ドキュメント | サーバーレスで、どんな規模でも 1 桁ミリ秒で応答する NoSQL | セッション、ショッピングカート、ゲームなど、大きな規模でも一定の性能が必要なアプリケーション |
| Amazon ElastiCache | インメモリ | Valkey、Redis OSS、Memcached のマネージドなキャッシュ | データベースの前のキャッシュ、セッションストア、ランキング（Valkey・Redis OSS） |
| Amazon Redshift | データウェアハウス | 列指向で大量のデータを集計するデータベース | 分析、BI、レポート（OLAP） |

このほか、目的別のデータベースや検索エンジンがあります。

| サービス | 向いているデータ |
|---|---|
| Amazon DocumentDB (with MongoDB compatibility) | JSON のドキュメント。対応する MongoDB API を使うアプリケーション（MongoDB 互換） |
| Amazon Neptune | グラフ（つながり）。ソーシャルネットワークの友人関係、レコメンド、不正検知 |
| Amazon Keyspaces (for Apache Cassandra) | Apache Cassandra 互換のワイドカラム |
| Amazon Timestream | 時系列データ。IoT のセンサー値、メトリクス（新しく使うなら Timestream for InfluxDB） |
| Amazon OpenSearch Service | 全文検索、ログの検索と分析 |

## 可用性とスケーリングの比較

| 観点 | Amazon RDS | Amazon Aurora | Amazon DynamoDB |
|---|---|---|---|
| 障害への備え | マルチ AZ 配置（障害時は自動で切り替え）。DB インスタンス配置は、別の AZ のスタンバイ 1 台へ同期で複製。DB クラスター配置（MySQL と PostgreSQL の、対応するバージョンとリージョンで使える）は、別々の AZ にある、読み取りもできる 2 台へ準同期で複製 | データを 3 つの AZ に 6 つ保存。別の AZ に Aurora レプリカがあれば、障害時に自動で切り替え | 既定でリージョン内の 3 つの AZ に自動で保存 |
| 読み取りを増やす | リードレプリカ（非同期で複製） | Aurora レプリカ（通常の DB クラスターで最大 15 台。ストレージを共有するので遅延は通常小さい） | オンデマンドなら需要の増加に自動で対応。プロビジョンドなら自動スケーリングで容量を増減。どちらも、急激な増加では要求が制限されることがある（スロットリング）。結果整合性の読み取りを速くするなら DAX |
| 書き込みを増やす | より大きなインスタンスに変える（垂直スケーリング） | プロビジョニングしたライターを、より大きなインスタンスに変える。負荷が変わるなら Aurora serverless（Aurora Serverless v2 とも呼びます） | オンデマンドモード、またはプロビジョンドモードと自動スケーリング |
| 別のリージョン | リージョンをまたぐリードレプリカ（昇格は利用者が実行） | Aurora Global Database（書き込みは 1 つのリージョン。非同期の複製の遅延は通常 1 秒未満） | グローバルテーブル（複数のリージョンで読み書きできる） |
| バックアップ | 自動バックアップ（最大 35 日）とスナップショット。保持期間内の指定した時点への復元 | 自動バックアップ（保持期間は 1〜35 日）とスナップショット。保持期間内の指定した時点への復元 | ポイントインタイムリカバリ（PITR。有効にして使う）とオンデマンドバックアップ |

RDS のリードレプリカを作るには、対応するエンジンとエディションで、複製元の自動バックアップを有効にしている必要があります（別のリージョンに作る場合も、この条件は必要です）。DAX で読み取りが速くなるのは、データをキャッシュから返せる場合です。同じデータが繰り返し読まれる用途では、キャッシュの効果を得やすくなります。

## 選び方

| 問題文の要件 | 選ぶもの |
|---|---|
| Oracle や SQL Server をそのまま移したい | Amazon RDS（同じエンジン） |
| MySQL・PostgreSQL で、高い性能と可用性、自動で増えるストレージが必要 | Amazon Aurora |
| 負荷が予測できない・断続的な、MySQL・PostgreSQL 互換のリレーショナルのワークロード | Aurora serverless |
| 複数のリージョンにまたがる災害対策（RPO・RTO が小さい） | MySQL・PostgreSQL 互換のリレーショナルなら Aurora Global Database（複製は非同期。フェイルオーバーの RPO は通常は数秒で、RTO は分単位になり得る）、キーで読み書きするなら DynamoDB のグローバルテーブル（ほかのリージョンの古いデータが読まれてもよく、RPO が 0 より大きくてよければ、既定の整合性モード MREC。リージョンをまたぐ強い整合性の読み取りか、成功した書き込みの RPO 0 が必要で、リージョン間の遅延が増えてもよいなら MRSC） |
| キーで読み書きする大量のアクセス、スキーマが柔軟、運用負荷を最小に | Amazon DynamoDB |
| DynamoDB の読み取りをマイクロ秒にしたい（結果整合性でよい） | DynamoDB Accelerator（DAX） |
| 読み取りの多いリレーショナルデータベースの負荷を下げたい | ElastiCache（キャッシュ）か、リードレプリカ |
| 多数の AWS Lambda 関数から接続して、接続数があふれる | Amazon RDS Proxy（接続をプールして共有。使えるエンジンは決まっている） |
| 大量のデータを集計・分析したい | Amazon Redshift |

RDS のリードレプリカを作るには、対応するエンジンとエディションで、複製元の自動バックアップを有効にしている必要があります。データをキャッシュ（DAX、ElastiCache）から返せると、応答が速くなり、データベースへの読み取りが減ります。同じデータが繰り返し読まれる用途では、キャッシュの効果を得やすくなります。

> **試験のポイント**
> 「高可用性」「AZ の障害に備えて自動で切り替える」は、RDS ならマルチ AZ 配置です。「読み取りの性能を上げる」は、リードレプリカかキャッシュです。自動の切り替えと読み取りの両方なら、MySQL と PostgreSQL の対応するバージョンとリージョンでは、読み取りもできるマルチ AZ DB クラスター配置も候補です。目的が違うので、問題文がどちらを求めているかを先に確かめます。

> **試験のポイント**
> 「数百万人のユーザー」「予測できないトラフィック」「サーバーの管理なし」と書かれた、キーで引くデータなら DynamoDB のオンデマンドモードです。アクセスが安定して予測できるなら、プロビジョンドモードのほうが安くなることがあります。

> **試験のポイント**
> 「セッション情報を複数の EC2 インスタンスで共有したい」は、ElastiCache か DynamoDB に置きます。インスタンスのメモリに置くと、スケールインや障害でセッションが失われます。

## ひっかけ注意

> **ひっかけ注意**
> RDS のマルチ AZ 配置（DB インスタンス）のスタンバイは、読み取りに使えません。読み取りを分散したいなら、リードレプリカ（対応するエンジンとエディションで、元の DB の自動バックアップを有効にして作る）か、マルチ AZ DB クラスター配置（RDS for MySQL と RDS for PostgreSQL の、対応するバージョンとリージョンで使える）です。逆に、リードレプリカは非同期の複製なので、それだけでは障害時にデータを失わない構成になりません。

> **ひっかけ注意**
> DAX は DynamoDB 専用のキャッシュです。RDS や Aurora の前に置くキャッシュには、ElastiCache を使えます。

> **ひっかけ注意**
> ノードベースの ElastiCache for Memcached には複製や永続化（バックアップと復元）の機能がありません（サーバーレスの Memcached は複数 AZ に複製され、バックアップと復元も使えます）。ノードの障害でキャッシュを失うと困る場合や、自動で切り替えたい場合は、ノードベースなら Valkey か Redis OSS を使い、別の AZ にレプリカを置いてマルチ AZ を有効にします。

> **ひっかけ注意**
> Amazon Redshift は分析用で、1 件ずつの取引処理（OLTP）には向きません。逆に、RDS で大量のデータを集計すると、本番の取引処理を遅くすることがあります。

## 出典

- [Amazon RDS ユーザーガイド](https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/Welcome.html)
- [Amazon Aurora ユーザーガイド](https://docs.aws.amazon.com/AmazonRDS/latest/AuroraUserGuide/CHAP_AuroraOverview.html)
- [Amazon DynamoDB デベロッパーガイド](https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/Introduction.html)
- [Amazon ElastiCache ユーザーガイド](https://docs.aws.amazon.com/AmazonElastiCache/latest/dg/WhatIs.html)
- [Amazon Redshift 管理ガイド](https://docs.aws.amazon.com/redshift/latest/mgmt/welcome.html)
- [AWS のデータベース（目的別データベース）](https://aws.amazon.com/products/databases/)
