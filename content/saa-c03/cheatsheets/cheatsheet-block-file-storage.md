---
id: cheatsheet-block-file-storage
title: EBS・EFS・FSx・インスタンスストアの使い分け
order: 40
taskStatements:
  - "3.1"
  - "4.1"
services:
  - Amazon EBS
  - Amazon EFS
  - Amazon FSx
  - Amazon EC2
  - Amazon S3
createdBy: x
---

ストレージは、まず「ブロック（ディスク）」「ファイル（共有フォルダー）」「オブジェクト（HTTP で読み書きする）」のどれが必要かを決めます。次に、何台から同時に使うか、どの OS やプロトコルで使うかでサービスを選びます。

## 一言でいうと

| サービス | 種類 | 一言でいうと | 同時に使えるもの |
|---|---|---|---|
| インスタンスストア | ブロック | EC2 のホストに物理的についた一時的なディスク | 接続先のインスタンス 1 台だけ |
| Amazon EBS | ブロック | EC2 インスタンスにつないで使うディスク。通常は、インスタンスを停止してもデータが残る | 原則 1 台（単一 AZ のボリュームは、同じ AZ のインスタンスだけ） |
| Amazon EFS | ファイル | Linux 向けの、容量が自動で増減する NFS のファイルシステム | 同じリージョンの複数の AZ にある、複数の EC2 インスタンス、コンテナ、イベントで動く Lambda の関数（Fargate と Lambda の条件は表の下） |
| Amazon FSx | ファイル | Windows File Server、Lustre、NetApp ONTAP、OpenZFS のマネージドなファイルシステム | 複数のクライアント |
| Amazon S3 | オブジェクト | 容量の上限を気にせず使えるオブジェクトストレージ | アクセスを許可された複数のクライアント（HTTP の API） |

EFS を AWS Fargate のタスクで使うには、Linux のプラットフォームバージョン 1.4.0 以降が必要です。イベントや API の呼び出しに応じて動く Lambda の関数から EFS を使うには、関数の設定でアクセスポイントとローカルマウントパスを指定します。関数は VPC を通してファイルシステムに接続します。

## Amazon EBS のボリュームタイプ

| タイプ | 種類 | 向いている用途 |
|---|---|---|
| gp3 | 汎用 SSD | ほとんどのワークロード。容量に関係なく 3,000 IOPS・125 MiB/秒が基本で、IOPS とスループットを、容量とは別に追加できる |
| gp2 | 汎用 SSD | 基本の IOPS が容量に比例して増える（下限は 100、上限は 16,000）。新しく作るなら、1 GiB あたりの料金が低い gp3 |
| io2 Block Express・io1 | プロビジョンド IOPS SSD | 高い IOPS を安定して必要とするデータベース。一貫したミリ秒未満のレイテンシーなら、単一 AZ の io2 |
| io2a | プロビジョンド IOPS アダプティブ SSD | 高い性能が要る処理で、確保した容量ではなく、保存しているデータの量に応じて保存の料金を払いたいとき（汎用 SSD なら gp3a） |
| st1 | スループット最適化 HDD | 大きなデータを頻繁に順に読み書きする処理（ビッグデータ、ログ） |
| sc1 | コールド HDD | アクセスの少ない大量のデータを、順に読み書きする処理（EBS の HDD で最も低コスト） |

- HDD のタイプ（st1、sc1）は起動ボリュームに使えません。
- スナップショットは、ふつう増分で保存されます。リージョンに保存したものからは、同じリージョンのどの AZ にもボリュームを作れます。別のリージョンでは、コピーしてから使います。

## Amazon FSx の 4 種類

| 種類 | プロトコル | 向いている用途 |
|---|---|---|
| Amazon FSx for Windows File Server | SMB | Windows のアプリケーション、Active Directory と連携した共有フォルダー |
| Amazon FSx for Lustre | Lustre（Linux） | HPC、機械学習、動画の処理など、高速なストレージが必要な処理。S3 のデータと連携できる |
| Amazon FSx for NetApp ONTAP | NFS・SMB・iSCSI | オンプレミスの NetApp ONTAP からの移行、同じデータに NFS と SMB で同時にアクセスする |
| Amazon FSx for OpenZFS | NFS | オンプレミスの ZFS や Linux のファイルサーバーからの移行 |

FSx for NetApp ONTAP の iSCSI は、高可用性（HA）ペアが 6 以下のファイルシステムで使えます。

## 選び方

| 問題文の要件 | 選ぶもの |
|---|---|
| 1 台の EC2 インスタンスのデータベースやアプリケーション用のディスク | Amazon EBS（gp3） |
| 80,000 を超える IOPS が必要なデータベース | 単一 AZ の EBS io2 Block Express を検討する |
| 消えてもよい一時データを、とても速く読み書きしたい | インスタンスストア（SSD のもの） |
| 複数の Linux の EC2 インスタンスやコンテナで、同じファイルを共有したい | Amazon EFS |
| Windows のサーバーで共有フォルダーを使いたい（SMB、Active Directory） | Amazon FSx for Windows File Server |
| HPC で、S3 にあるデータを高速に処理したい | Amazon FSx for Lustre（S3 のバケットをリンクして使う。読み込めるオブジェクトには条件がある） |
| 画像や動画、バックアップなどのファイルを、容量の上限を気にせず保存し、あまり読まない物は安く置きたい | Amazon S3（アクセスの頻度に合うストレージクラスを選ぶ） |

EFS を AWS Fargate のタスクで使うには、Linux のプラットフォームバージョン 1.4.0 以降が必要です。

FSx for Lustre が S3 から取り込むのは、POSIX 準拠のオブジェクトキーを持つオブジェクトだけです。S3 Glacier Flexible Retrieval と S3 Glacier Deep Archive のオブジェクトは、ファイルシステムから読む前に、S3 側で復元しておく必要があります。

> **試験のポイント**
> 「複数の EC2 インスタンスから同時に読み書きする共有ファイルシステム」は、特別な要件がなければ、Linux なら Amazon EFS、Windows なら Amazon FSx for Windows File Server です。EBS はふつう 1 台にしかつなげません。

> **試験のポイント**
> EFS のライフサイクル管理を使うと、Standard ストレージクラスで最後にアクセスされてから、ポリシーで設定した期間がたったファイルを、低頻度アクセス（IA）やアーカイブへ自動で移し、保存のコストを最適化できます。アーカイブを使えるのは、Elastic スループットの Regional ファイルシステムです（One Zone では使えません）。

## ひっかけ注意

> **ひっかけ注意**
> インスタンスストアのデータは、インスタンスを停止・休止・終了するか、ディスクが故障すると消えます。残すデータは、S3 か、終了時に削除されない設定の EBS ボリュームに置きます。

> **ひっかけ注意**
> 単一 AZ の EBS ボリュームは、同じ AZ のインスタンスにつなぎます。同じリージョンの別の AZ で使いたいときは、リージョンに保存したスナップショットから、その AZ に新しいボリュームを作れます。2 つの AZ に複製するマルチ AZ ボリューム（gp3 と io2）もありますが、読み書きできるのは片方の AZ だけで、もう片方へは自動では切り替わりません。

> **ひっかけ注意**
> 複数のインスタンスにつなぐ Multi-Attach は、単一 AZ の io1・io2・io2a だけで使え、つなぐ先は同じ AZ の Nitro ベースのインスタンスに限られます。Windows のインスタンスでは io2 と io2a だけです。安全に共有するには、クラスター対応のファイルシステムが必要です。

> **ひっかけ注意**
> Amazon EFS は Linux 向けで、Windows のインスタンスからは使えません。Windows で共有ファイルが必要なら、特別な要件がなければ FSx for Windows File Server です。

## 出典

- [Amazon EBS ボリュームタイプ](https://docs.aws.amazon.com/ebs/latest/userguide/ebs-volume-types.html)
- [Amazon EC2 インスタンスストア](https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/InstanceStorage.html)
- [Amazon EFS ユーザーガイド](https://docs.aws.amazon.com/efs/latest/ug/whatisefs.html)
- [Amazon FSx](https://aws.amazon.com/fsx/)
