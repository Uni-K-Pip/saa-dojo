---
id: lesson-3.1-hybrid-storage
title: ハイブリッドストレージとデータ移行・転送
domain: 3
taskStatement: "3.1"
order: 20
knowledgeRefs:
  - 3.1-K1
  - 3.1-K2
services:
  - AWS Storage Gateway
  - AWS DataSync
  - AWS Transfer Family
  - Amazon FSx
  - Amazon S3
  - Amazon EFS
  - AWS Snow Family
  - AWS Direct Connect
estimatedMinutes: 15
createdBy: w2c
---

すべてのシステムを一度にクラウドへ移せるとは限りません。オンプレミスと AWS のストレージを組み合わせる構成を、ここでは「ハイブリッドストレージ」と呼びます。同じ「社内のファイルを S3 に移す」という相談でも、移行後にアプリケーションがどこを読み書きするかで、選ぶサービスが変わります。

## 基礎

### まず2つの目的を分ける

- **使い続ける**。アプリケーションがこれまでと同じ方法でファイル共有、ブロックボリューム、テープを使うなら、AWS Storage Gateway を検討します。
- **運ぶ**。既存のファイルをまとめてコピーし、切り替えまで毎晩差分を同期するなら AWS DataSync です。取引先の SFTP クライアントからファイルを受け取るなら AWS Transfer Family です。

接続方法も手がかりです。たとえば Linux から Amazon EFS をマウントするときは NFS、Windows アプリケーションから Amazon FSx for Windows File Server の共有を使うときは SMB を使えます。iSCSI で接続する例には、ブロックボリュームと仮想テープライブラリがあります。

### AWS Storage Gateway

ゲートウェイの種類に応じて配置先を選びます。候補にはオンプレミスの仮想マシンやハードウェアアプライアンス、AWS 上の Amazon EC2 インスタンスがあります。まず、アプリケーションからの見え方と、主データを置く場所を確認します。

| ゲートウェイ | アプリケーションからの見え方 | データの置き場所 |
|---|---|---|
| S3 File Gateway | NFS または SMB のファイル共有 | Amazon S3 のオブジェクト。ファイルとオブジェクトは 1 対 1 |
| Volume Gateway（キャッシュ型） | iSCSI のブロックボリューム | 主データは S3。よく使うデータをローカルにキャッシュ |
| Volume Gateway（保管型） | iSCSI のブロックボリューム | 主データはオンプレミス。AWS へ非同期にバックアップ |
| Tape Gateway | iSCSI の仮想テープライブラリ | 仮想テープ。アーカイブ先は S3 Glacier Flexible Retrieval または S3 Glacier Deep Archive |

**S3 File Gateway** は、[書き込みを先にローカルのディスクに保存](#/services/storage-gateway?f=local-cache)し、非同期に S3 に送ります。読み取りでは、キャッシュにないデータを S3 から取得します。S3 に保存されたデータは AWS 上の分析サービスからも直接読めます。バケットのライフサイクルポリシーやバージョニングも利用できます。

**Volume Gateway** は、どちらの型でも増分スナップショットを Amazon EBS のスナップショットとして保存できます。キャッシュ型の主データは S3 にありますが、S3 の API やコンソールから直接は見えません。

**Tape Gateway** は既存のバックアップソフトウェアから仮想テープを扱えるようにします。アーカイブしたテープから復元するときは、先に仮想テープライブラリへ取り出します。

> **FSx File Gateway について**　Amazon FSx File Gateway は 2024 年 10 月 28 日から新規の利用者には提供されていません。既存の利用者は引き続き使えます。オンプレミスのゲートウェイから FSx for Windows File Server の共有への SMB 接続には Direct Connect または VPN が必要です。新しい設計では、[Direct Connect や Site-to-Site VPN で VPC に接続](#/services/fsx?f=windows-on-premises-access)し、オンプレミスからファイルシステムにアクセスする方法があります。

### AWS DataSync

DataSync はファイルやオブジェクトをネットワーク経由で転送するマネージドサービスです。オンプレミスの NFS、SMB、HDFS、オブジェクトストレージや、他社クラウドのストレージが転送対象になります。AWS 側では S3、Amazon EFS、Amazon FSx などが対象です。

- **接続の準備**。オンプレミスのストレージと AWS の間の転送には、ストレージ環境に仮想マシンの[エージェント](#/services/datasync?f=agent-requirements)を置きます。同じアカウントの同じリージョン内で、対応する AWS のストレージサービス間を転送する例では不要です。
- **転送の設定**。タスクで転送元と転送先のロケーションを指定します。スケジュール、帯域の上限、初回の全体転送後に変更分だけを転送する設定を選べます。転送中の整合性の検証に加えて、転送の最後にチェックサムを照合する設定も選べます。
- **経路**。エージェントはインターネット経由でパブリックサービスエンドポイントに接続できます。公衆インターネットを通さない要件では、AWS Direct Connect で VPC へ接続し、DataSync の VPC エンドポイントを使う構成を検討します。

### AWS Transfer Family

取引先が使う対応プロトコルを Transfer Family のサーバーで有効にすれば、既存のクライアントを使いながら、サーバー基盤の運用を AWS に任せられます。[SFTP、FTPS、FTP のいずれかを単独で使うサーバー](#/services/transfer-family?f=server-storage)では、保存先に S3 または Amazon EFS を選べます。平文の FTP は VPC ホスト型の内部アクセスで使います。AS2 を含む場合は VPC ホスト型で、保存先は S3 です。

相手側の SFTP サーバーを SFTP コネクタに関連付けると、そのサーバーから S3 へファイルを取得したり、S3 からそのサーバーへ送信したりできます。

### Amazon FSx for NetApp ONTAP

オンプレミスで NetApp ONTAP を使っている場合は、ファイルベースのアプリケーションの移行先として Amazon FSx for NetApp ONTAP が候補です。NFS と SMB のファイルアクセス、SnapMirror によるレプリケーション、ONTAP CLI や REST API による管理に対応します。

ブロックアクセスには構成条件があります。高可用性（HA）ペアが 6 以下なら iSCSI を使えます。NVMe/TCP は HA ペアが 6 以下の第 2 世代と第 3 世代で利用できます。Auto 階層化ポリシーでは、冷却期間や SSD の利用率の条件に従い、アクセス頻度の低いユーザーデータとスナップショットデータが容量プール層への移動対象になります。

### AWS Snowball Edge

AWS Snowball Edge は、オンライン転送に使える帯域が足りないときに、物理デバイスで大量のデータを運ぶ手段です。新規の利用者には提供されていません。AWS は新規の利用者に対して、オンライン転送には DataSync、物理的な転送には AWS Data Transfer Terminal やパートナーのソリューション、エッジでの計算には AWS Outposts を案内しています。

## 使い分け

| 要件のキーワード | 選ぶサービス |
|---|---|
| NFS／SMB のまま保存し、S3 のオブジェクトとしても読みたい | S3 File Gateway |
| iSCSI でブロックボリュームを使い続け、全データをローカルに置いて AWS にバックアップ | Volume Gateway（保管型） |
| iSCSI でブロックボリュームを使い続け、ローカル容量の増設を抑えたい | Volume Gateway（キャッシュ型） |
| iSCSI のテープライブラリに対応した既存のバックアップソフトウェアを使い続け、保管先を AWS に | Tape Gateway |
| 大量のファイルを移行し、スケジュール、帯域制限、検証が必要 | DataSync |
| 取引先が SFTP や FTPS で送信。平文の FTP は VPC ホスト型の内部アクセスに限る | Transfer Family |
| NetApp の運用（SnapMirror、ONTAP CLI）と NFS、SMB の利用を引き継ぐ | FSx for NetApp ONTAP |

迷ったら、「運ぶか、使い続けるか」「アプリケーションの接続方法は何か」「S3 のオブジェクトとして読みたいか」「全データをローカルに置く必要があるか」の順に確認します。

## 設計パターン

### NAS の容量不足を S3 で解消する

NAS の NFS 共有が満杯に近い場合は、S3 File Gateway を用意して、アプリケーションの保存先をゲートウェイの共有に変えます。キャッシュにあるファイルはローカルから読めます。新しい書き込みやキャッシュのためのローカルディスクは必要です。

### 既存データの一括移行と、切り替えまでの差分同期

DataSync で[変更されたデータだけを転送する設定](#/services/datasync?f=incremental-transfer)を選びます。初回は全体をコピーし、その後は毎晩タスクを実行するようにスケジュールを設定します。2 回目以降は、転送元と転送先で差のあるデータとメタデータが転送対象になります。保持できるメタデータは転送元と転送先の組み合わせで変わります。S3 とオブジェクトストレージ間の差分転送では、2 回目以降、オブジェクトの内容やユーザーメタデータが変わらなければ、システムメタデータはコピーされません。業務に使う回線に合わせて帯域の上限を設定し、転送後の検証も有効にします。

### テープバックアップのクラウド化

バックアップソフトウェアが iSCSI のテープライブラリにしか書き出せない場合は、Tape Gateway を接続先にします。仮想テープを作るときに[取り出し頻度でプールを選びます](#/services/storage-gateway?f=tape-pool-selection)。定期的に取り出すなら Glacier Pool、ほとんど取り出さず低コストで長期保管するなら Deep Archive Pool が候補です。復元計画には取り出しの待ち時間を含めます。

### 回線が止まったときの読み書きとバックアップ

データベースで使う全データをオンプレミスに置きたいなら、Volume Gateway の保管型を検討します。AWS へのバックアップは非同期です。回線が止まったときは、ローカルで処理できるかと、最新の変更が AWS に届いたかを分けて考えます。

ボリュームの状態も確認します。たとえば、アップロードバッファーが満杯になり、Pass Through 状態になった場合、読み書きは続けられます。この状態での新しい書き込みは、その間アップロードバッファーに記録されず、AWS にも送られません。保留中や予定されたスナップショットは失敗します。

## 試験のポイント

> **試験のポイント**
> 「NFS／SMB の共有を通じて S3 を使う」は S3 File Gateway、「大量データの移行、定期同期、帯域制限、整合性の検証」は DataSync です。

> **試験のポイント**
> iSCSI のブロックボリュームが必要な場合、全データにローカルで低レイテンシーにアクセスし、AWS にもバックアップするなら Volume Gateway の保管型、ローカル容量の増設を抑えるならキャッシュ型です。

> **試験のポイント**
> NFS と SMB の両方が必要で、SnapMirror も使うなら FSx for NetApp ONTAP、「取引先が SFTP で送る」は Transfer Family です。

## ひっかけ注意

> **ひっかけ注意**
> キャッシュ型ボリュームの主データが S3 にあっても、S3 の API で直接読む要件には合いません。NFS／SMB の共有に書いたファイルを S3 のオブジェクトとして直接読みたいなら S3 File Gateway を選びます。

> **ひっかけ注意**
> DataSync で既存ファイルをコピーする計画では、新しいファイルをどこに書くかも確認します。NFS で S3 に保存し、ローカルキャッシュも使う要件には S3 File Gateway が合います。

> **ひっかけ注意**
> AWS Snowball Edge と Amazon FSx File Gateway は新規の利用者には提供されていません。ネットワーク経由でデータを移行するなら DataSync、オンプレミスから FSx for Windows File Server の共有を使い続けるなら Direct Connect または Site-to-Site VPN で VPC に接続する方法を検討します。

## 確認問題

- `saa-3.1-g6-001`: NFS の NAS の保存先を、アプリを変えずに S3 に移して S3 のオブジェクトとしても使う
- `saa-3.1-w2c-001`: テープ前提のバックアップソフトウェアのまま、長期保管先を AWS に移す
- `saa-3.1-w2c-002`: iSCSI のデータベースを全データローカルで動かしつつ、AWS にバックアップを持つ
- `saa-3.1-w2c-003`: NFS の大量データを EFS へ移行し、帯域を制限しながら差分を同期する
- `saa-3.1-w2c-008`: NetApp の NFS／SMB 環境を、複製や運用を変えずに AWS へ移す
