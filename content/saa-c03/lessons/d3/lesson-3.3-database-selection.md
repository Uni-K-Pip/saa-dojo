---
id: lesson-3.3-database-selection
title: データベースの種類・エンジン・配置の選び方
domain: 3
taskStatement: "3.3"
order: 30
knowledgeRefs:
  - 3.3-K1
  - 3.3-K6
  - 3.3-K8
  - 3.3-S2
  - 3.3-S3
  - 3.3-S4
services:
  - Amazon RDS
  - Amazon Aurora
  - Amazon Aurora Serverless
  - Amazon DynamoDB
  - Amazon Redshift
  - AWS Database Migration Service (AWS DMS)
  - AWS Schema Conversion Tool (AWS SCT)
estimatedMinutes: 15
createdBy: w2a
---

高性能なデータベースを選ぶ第一歩は、データの形とアクセスのパターンに合う「種類」と「エンジン」を決めることです。このレッスンでは、主なデータベースサービスの特徴、エンジンの選び方、リージョンをまたぐ配置、異種間の移行を学びます。

## 基礎

### データベースの種類

| 種類 | サービス | 得意なこと |
|---|---|---|
| リレーショナル | Amazon RDS、Amazon Aurora | テーブルと SQL、結合、トランザクション |
| キーバリュー／ドキュメント | Amazon DynamoDB | キーによる単純な読み書きを大規模に。1 桁ミリ秒 |
| データウェアハウス | Amazon Redshift | 大量データの集計・分析（列指向） |
| インメモリ | Amazon ElastiCache | キャッシュ、セッション、ランキング（Valkey／Redis OSS のソート済みセットで作る） |
| グラフ | Amazon Neptune | つながりをたどる検索 |
| 時系列・ドキュメント・ワイドカラムなど | Timestream、DocumentDB、Keyspaces | 用途特化 |

### RDS と Aurora

- **Amazon RDS**: MySQL、PostgreSQL、MariaDB、Oracle、SQL Server、Db2 のマネージドサービス。
- **Amazon Aurora**: MySQL 互換と PostgreSQL 互換。ストレージが 3 つのアベイラビリティーゾーンに 6 つのコピーで保存され、自動で拡張される（エンジンのバージョンにより最大 256 TiB）。リードレプリカ（Aurora レプリカ）は通常の DB クラスターで最大 15 台（Aurora Global Database のセカンダリクラスターでは最大 16 台のリーダー）で、同じストレージを共有するので、レプリカラグは通常小さい。
- **Aurora serverless（Aurora Serverless v2 とも呼びます）**: 負荷に応じて Aurora キャパシティーユニット（ACU）が細かく自動で増減する。利用が変動するワークロード向け。

## 使い分け

### エンジンの選び方

| 状況 | 選択 |
|---|---|
| 既存のアプリケーションが MySQL／PostgreSQL | 同じ互換の RDS または Aurora（変更を最小限にできる） |
| PostGIS（PostgreSQL の空間データ用の拡張機能）が必要 | PostgreSQL 互換（RDS for PostgreSQL／Aurora PostgreSQL） |
| Oracle や SQL Server から、オープンソース互換のデータベースへ移りたい（SQL Server のライセンス費用を減らしたい、など） | Aurora（MySQL／PostgreSQL 互換）へ異種移行（SCT＋DMS。SCT は RDS for SQL Server を移行元にできない）。Aurora は商用データベースの性能・可用性に、オープンソースの簡便さ・費用対効果を兼ね備える |
| 高い性能とスケーラビリティが要る RDB | Aurora（最大 15 台のレプリカ、自動で拡張されるストレージ） |

### グローバルな配置

| 要件 | 選択 |
|---|---|
| 複数のリージョンのどこでも、低レイテンシーで書き込む。ほかのリージョンの古いデータが読まれることを許容でき、目標復旧時点（RPO）は 0 より大きくてよい | 現行版（バージョン 2019.11.21）の DynamoDB グローバルテーブル（マルチリージョン、マルチアクティブ）の、マルチリージョン結果整合性（MREC） |
| 別のリージョンに読み取り用のコピー、災害対策（RDB） | Aurora Global Database（書き込みはプライマリリージョンのみ、通常 1 秒未満のレプリケーション） |
| リージョン内の可用性 | マルチ AZ |

Aurora Global Database でプライマリを別のリージョンへ移す操作は、2 つに区別します。Global Database が正常なときの計画的な切り替え（リージョンのローテーションなど）は **Switchover** で、セカンダリが同期してから切り替えるので、データを失いません。プライマリリージョンの計画外の障害からの復旧は **Failover** で、複製が非同期のため、一部の更新を失うことがあります。災害対策で推奨される Failover の方式は、利用者がセカンダリリージョンを選んで始めると、Aurora がそのクラスターを新しいプライマリに昇格させる**マネージドフェイルオーバー**です。Switchover やマネージドフェイルオーバーのあとは、旧プライマリのクラスターエンドポイントに直接つないでいたアプリケーションでは、書き込みの接続先を新しいプライマリのクラスターエンドポイントに変えます。グローバルライターエンドポイント（プライマリが替わっても変わらない接続先）を使っていれば、変更は要りません。

### 異種間の移行

エンジンが違う移行（例: Oracle → Aurora PostgreSQL）では、まずスキーマを移行先のエンジン用に変換します。変換の方法は 2 つあります。**DMS Schema Conversion** は、DMS コンソールから始めるフルマネージドの機能で、対応する変換経路なら、スキーマとストアドプロシージャなどのコードを変換します。もう 1 つの **AWS SCT** は、ソフトウェアをダウンロードして、手元の環境で同様の評価と変換を行う方法です。SCT は、Oracle から Aurora PostgreSQL などへの移行で、スキーマに加えてデータベースのコードオブジェクトも変換できます。自動で変換できない部分には、手作業で対応する手引きを示します。データは **AWS DMS** で移行します。DMS はフルロードに加えて、変更データキャプチャ（CDC）で継続的に同期し、切り替え時の停止時間を最小限にします。DMS は、対応するソースとターゲットの間なら、同じエンジンへの移行にも使えます。たとえばセルフマネージドの MySQL から Aurora MySQL への移行は、SCT を使わなくても、スキーマとデータを移行できます。DMS の同種データ移行は、セルフマネージドのオンプレミスのデータベースを、対応する Amazon RDS の同等のエンジンへ移す作業を簡単にする機能で、データベースのネイティブのツールを使います。また、RDS の外の MySQL から Aurora MySQL へ移すときは、mysqldump ユーティリティでダンプを作って取り込むこともできます（移行元が InnoDB か MyISAM のテーブルスペースに対応している場合に限ります）。

### 分析用のデータ連携（zero-ETL）

zero-ETL 統合に対応するエンジン・構成の Aurora や RDS なら、**zero-ETL 統合**で、ETL パイプラインを自分で保守せずに、データをほぼリアルタイムに Redshift へ複製できます。複数の Aurora クラスター（または複数の RDS データベース）を 1 つの Redshift に集められ、ソースでデータの更新やクエリを続けながら分析できます。

## 設計パターン

- **変動が大きい負荷**: Aurora serverless（Aurora Serverless v2 とも呼びます）や DynamoDB のオンデマンドモード。
- **分析用のデータ**: トランザクション用のデータベースから、Redshift（または S3＋Athena）へ移して分析クエリを分離する。
- **グローバルなゲーム・アプリ**: プレイヤーのデータを DynamoDB グローバルテーブルで複数リージョンに持つ。

## 試験のポイント

> **試験のポイント**
> 「複数のリージョンで書き込み」は DynamoDB グローバルテーブル、「書き込みは 1 つのリージョン、ほかは読み取り・災害対策」は Aurora Global Database です。

> **試験のポイント**
> 「異なるエンジンへの移行」は、移行元と移行先の組み合わせが対応していれば、SCT（または DMS Schema Conversion）でスキーマを変換し、DMS でデータを移行します。

> **試験のポイント**
> 「負荷の変動が大きく、MySQL 互換」は Aurora serverless（Aurora Serverless v2 とも呼びます）です。

## ひっかけ注意

> **ひっかけ注意**
> 分析クエリのために RDS のインスタンスを大きくし続けるのは根本的な解決になりません。分析にはデータウェアハウス（Redshift）を使います。

> **ひっかけ注意**
> Aurora Serverless v1 は非推奨で、終了日は 2025 年 3 月 31 日と告知されており、2025 年 1 月 8 日以降は新しい v1 のクラスターを作成できません。名前が似ていても、現在の Aurora serverless（Aurora Serverless v2 とも呼びます）とは別のアーキテクチャです。サーバーレスの Aurora が要件のときは、v1 ではなく Aurora serverless を選びます。

> **ひっかけ注意**
> 異なるエンジンへの移行では、DMS のデータ移行だけではストアドプロシージャなどのコードの変換はできません。異種間の移行では、移行元と移行先に対応する SCT か DMS Schema Conversion を使います。

## 確認問題

- `saa-3.3-g7-001`: 複数リージョンで書き込むデータベースを選ぶ問題
- `saa-3.3-g7-006`: Oracle から Aurora への移行方法を選ぶ問題
- `saa-3.3-g7-008`: 変動の大きい MySQL 互換データベースを選ぶ問題
- `saa-3.3-g7-010`: 複数の Aurora のデータを ETL なしで分析する構成を選ぶ問題
- `saa-3.3-g7-011`: PostGIS を使うデータベースの移行先を選ぶ問題
- `saa-3.3-g7-012`: キーによる読み書きを大規模に行うデータベースを選ぶ問題
