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

- **使い続ける**。ファイル共有、ブロックボリューム、テープの接続方法を保ち、ゲートウェイ経由で AWS を使うなら AWS Storage Gateway が候補です。
- **運ぶ**。一括移行や定期同期には AWS DataSync、取引先の SFTP クライアントからの受け取りには AWS Transfer Family が候補です。

接続例は、Linux から Amazon EFS へは NFS、Windows から Amazon FSx for Windows File Server へは SMB、ブロックボリュームや仮想テープライブラリへは iSCSI です。

### AWS Storage Gateway

AWS Storage Gateway は、NFS、SMB、iSCSI などの標準プロトコルで、既存のアプリケーションを変更せずに AWS のストレージを使えるサービスです。ゲートウェイを新しく置く場所の候補は、オンプレミスの仮想マシンと AWS 上の Amazon EC2 インスタンスです。まず、アプリケーションからの見え方と、主データを置く場所を確認します。

| ゲートウェイ | アプリケーションからの見え方 | データの置き場所 |
|---|---|---|
| S3 File Gateway | NFS または SMB のファイル共有 | Amazon S3 のオブジェクト。ファイルとオブジェクトは 1 対 1 |
| Volume Gateway（キャッシュ型） | iSCSI のブロックボリューム | 主データは S3。よく使うデータをローカルにキャッシュ |
| Volume Gateway（保管型） | iSCSI のブロックボリューム | 主データはオンプレミス。AWS へ非同期にバックアップ |
| Tape Gateway | iSCSI の仮想テープライブラリ | 仮想テープは S3 に保存。アーカイブ先は S3 Glacier Flexible Retrieval または S3 Glacier Deep Archive |

**S3 File Gateway** は、[書き込みを先にローカルのディスクに保存](#/services/storage-gateway?f=local-cache)し、非同期に S3 に送ります。ローカルキャッシュにあれば低レイテンシーで読め、なければ S3 から取得します。S3 に保存されたデータは AWS 上の分析サービスからも直接読めます。反対に、S3 へ直接置いた新しいファイルは、共有のうち一覧を取得済みのディレクトリには自動では現れないので、一覧を更新する操作（RefreshCache）か、自動更新の設定が要ります。バケットのライフサイクルポリシーやバージョニングも利用できます。ただし、ライフサイクルで S3 Glacier Flexible Retrieval に移したファイルが、キャッシュ経由でファイル共有のクライアントに見えている場合は、更新すると I/O エラーになります。S3 で復元すると更新できます。

**Volume Gateway** は、どちらの型でも増分スナップショットを Amazon EBS のスナップショットとして保存できます。キャッシュ型の主データは S3 にありますが、S3 の API やコンソールから直接は見えません。

**Tape Gateway** は既存のバックアップソフトウェアから仮想テープを扱えるようにします。アーカイブしたテープから復元するときは、先に仮想テープライブラリへ取り出します。

> **FSx File Gateway について**　Amazon FSx File Gateway は 2024 年 10 月 28 日から新規の利用者には提供されていません。既存の利用者は引き続き使えます。オンプレミスの FSx File Gateway から FSx for Windows File Server の共有への SMB 接続には Direct Connect または VPN が必要です。新しい設計では、[Direct Connect や Site-to-Site VPN で VPC に接続](#/services/fsx?f=windows-on-premises-access)し、オンプレミスからファイルシステムにアクセスする方法があります。

### AWS DataSync

DataSync はファイルやオブジェクトをネットワーク経由で転送するマネージドサービスです。オンプレミスの NFS、SMB、HDFS、オブジェクトストレージや、他社クラウドのストレージが転送対象になります。AWS 側では S3、Amazon EFS、Amazon FSx などが対象です。

- **接続の準備**。オンプレミスのストレージと AWS の間の転送には、ストレージ環境に仮想マシンの[エージェント](#/services/datasync?f=agent-requirements)を置きます。同じアカウントの対応する AWS ストレージ間なら、同一リージョンでも別リージョンでも不要です。
- **転送の設定**。タスクで転送元と転送先のロケーションを指定します。スケジュール、帯域の上限、初回の全体転送後に変更分だけを転送する設定を選べます。転送中の整合性の検証に加えて、転送の最後にチェックサムを照合する設定も選べます。
- **経路**。エージェントはインターネット経由でパブリックサービスエンドポイントに接続できます。公衆インターネットを通さない要件では、AWS Direct Connect で VPC へ接続し、DataSync の VPC エンドポイントを使う構成を検討します。大規模移行で帯域が足りないときは、DataSync と Direct Connect の併用で信頼性と速度を高められます。

### AWS Transfer Family

AWS Transfer Family はファイル転送サーバーの運用を AWS に任せるサービスです。対応プロトコルを有効にして接続条件を満たせば、既存のクライアントや設定を維持できます。サーバーで使えるプロトコルは SFTP、FTPS、FTP、AS2 です。

- **保存先**。AS2 を含めなければ S3 か Amazon EFS です。
- **FTPS と FTP**。VPC ホスト型で、[認証方式に制限があります](#/services/transfer-family?f=ftp-ftps-setup)。FTPS は AWS Certificate Manager（ACM）の証明書も必要です。
- **平文の FTP**。内部アクセス構成で使い、インターネット向けは不可です。
- **AS2**。サーバーのプロトコルに含める場合は VPC ホスト型で、保存先は S3 です。

SFTP コネクタは相手の SFTP サーバーに接続を確立し、そのサーバーと S3 の間で送受信します。取引先が接続してくる Transfer Family のサーバーとは、接続の向きが逆です。

### Amazon FSx for NetApp ONTAP

オンプレミスで NetApp ONTAP を使っている場合は、ファイルベースのアプリケーションの移行先として Amazon FSx for NetApp ONTAP が候補です。NFS と SMB のファイルアクセス、SnapMirror によるレプリケーション、ONTAP CLI や REST API による管理に対応します。

ブロックアクセスには構成条件があります。高可用性（HA）ペアが 6 以下なら iSCSI を使えます。NVMe/TCP は HA ペアが 6 以下の第 2 世代と第 3 世代で利用できます。容量プール層は、アクセス頻度の低いデータ向けの低コストの階層です。Auto 階層化ポリシーでは、冷却期間や SSD の利用率の条件に従い、アクセス頻度の低いユーザーデータとスナップショットデータが容量プール層への移動対象になります。

### AWS Snowball Edge

AWS Snowball Edge は、オンライン転送に使える帯域が足りないときに、物理デバイスで大量のデータを運ぶ手段です。新規の利用者には提供されていません。すべての AWS 商用リージョンでのサポートは 2026 年 12 月 31 日までです。AWS は新規の利用者に対して、オンライン転送には DataSync、物理的な転送には AWS Data Transfer Terminal（自分のストレージ機器を持ち込んでアップロードする AWS の施設。現時点の対象は AWS Enterprise Support の利用者）や AWS パートナーのソリューション、エッジでの計算には AWS Outposts を案内しています。

## 使い分け

| 要件のキーワード | 選ぶサービス |
|---|---|
| NFS／SMB のまま保存し、S3 のオブジェクトとしても読みたい | S3 File Gateway |
| iSCSI でブロックボリュームを使い続け、全データをローカルに置いて AWS にバックアップ | Volume Gateway（保管型） |
| iSCSI でブロックボリュームを使い続け、ローカル容量の増設を抑えたい | Volume Gateway（キャッシュ型） |
| iSCSI のテープライブラリに対応した既存のバックアップソフトウェアを使い続け、保管先を AWS に | Tape Gateway |
| 大量のファイルを移行し、スケジュール、帯域制限、検証が必要 | DataSync |
| 取引先から SFTP、FTPS、FTP で受信。FTPS と FTP は VPC ホスト型で認証方式に制限あり。FTPS は ACM 証明書、FTP は内部アクセスが必要 | Transfer Family |
| NFS と SMB で同じデータに同時アクセスする。または SnapMirror や ONTAP CLI を引き継ぐ | FSx for NetApp ONTAP |

目的、接続方法、S3 オブジェクトとして読むか、全データをローカルに置くかの順に確認します。

## 設計パターン

### NAS の容量不足を S3 で解消する

NAS の NFS 共有が満杯に近い場合、DataSync でコピーしても元のファイルを残せば空きは増えません。NAS の使用量の増加を抑えるには、アプリの書き込み先を S3 File Gateway の NFS 共有に変えます。キャッシュ内のファイルはローカルから読めます。書き込みとキャッシュ用のローカルディスクは必要です。

### 既存データの一括移行と、切り替えまでの差分同期

DataSync で[変更されたデータだけを転送する設定](#/services/datasync?f=incremental-transfer)を選びます。初回は全体をコピーし、その後は毎晩タスクを実行するようにスケジュールを設定します。2 回目以降は、転送元と転送先で差のあるデータとメタデータが転送対象になります。保持できるメタデータは転送元と転送先の組み合わせで変わります。S3 とオブジェクトストレージ間の差分転送では、2 回目以降、オブジェクトの内容やユーザーメタデータが変わらなければ、システムメタデータはコピーされません。業務に使う回線に合わせて帯域の上限を設定し、転送後の検証も有効にします。

### テープバックアップのクラウド化

バックアップソフトウェアが iSCSI のテープライブラリにしか書き出せない場合は、Tape Gateway を接続先にします。仮想テープを作るときに[取り出し頻度でプールを選びます](#/services/storage-gateway?f=tape-pool-selection)。定期的に取り出すなら Glacier Pool、ほとんど取り出さず低コストで長期保管するなら Deep Archive Pool が候補です。復元計画には取り出しの待ち時間を含めます。

### 回線が止まったときの読み書きとバックアップ

AWS への回線が止まっても、データベースの全データを手元で読み書きしたいなら、Volume Gateway の保管型を検討します。読み書きはボリュームに割り当てたオンプレミスのディスクで行い、AWS へのバックアップは非同期です。最新の変更が AWS に届いたかは別に確認します。

キャッシュ型は、書き込みをローカルキャッシュに保存してから S3 に送ります。キャッシュにないデータは S3 から読むため、AWS への回線停止中は取得できません。

回線とは別に、アップロードバッファーの空きにも注意します。満杯になると Pass Through 状態になり、読み書きは可能ですが、キャッシュ型でキャッシュにないデータを読むには引き続き S3 への接続が必要です。保留中や予定されたスナップショットは失敗します。この間の書き込みはキャッシュに残り、バッファーには記録されず、AWS にも送られません。Bootstrapping 状態に入ると、このデータの送信が始まります。

## 試験のポイント

> **試験のポイント**
> 「NFS／SMB の共有を通じて S3 を使う」は S3 File Gateway、「大量データの移行、定期同期、帯域制限、整合性の検証」は DataSync です。

> **試験のポイント**
> オンプレミスのアプリケーションが iSCSI のブロックボリュームを使い続ける場合、「AWS への回線停止に備えて全データの読み書き先を手元に置きたい」または「全データにローカルで低レイテンシーにアクセスし、AWS にもバックアップしたい」なら Volume Gateway の保管型、ローカル容量の増設を抑えるならキャッシュ型です。

> **試験のポイント**
> 「NFS と SMB の両方で同じデータに同時アクセス」「SnapMirror」はどちらも FSx for NetApp ONTAP の手がかりです。「取引先が SFTP で送る」は Transfer Family です。

## ひっかけ注意

> **ひっかけ注意**
> キャッシュ型の主データを S3 API で直接読むことはできません。NFS／SMB の共有に書いたファイルを S3 オブジェクトとして読むなら S3 File Gateway です。

> **ひっかけ注意**
> 既存ファイルを NAS に残してコピーするだけでは空きは増えません。NAS の使用量の増加を抑えるには、アプリの書き込み先を S3 File Gateway の NFS 共有に変えます。

> **ひっかけ注意**
> FSx File Gateway は新規受付を停止し、既存の利用者は引き続き使えます。新しい設計でオンプレミスから FSx for Windows File Server の共有を使うなら、Direct Connect や Site-to-Site VPN で VPC に接続する方法を検討します。

> **ひっかけ注意**
> Snowball Edge は新規受付を停止し、全 AWS 商用リージョンでのサポートは 2026 年 12 月 31 日までです。オンライン移行には DataSync を使い、必要なら Direct Connect と組み合わせます。

## 確認問題

- `saa-3.1-g6-001`: NFS の NAS の保存先を、アプリを変えずに S3 に移して S3 のオブジェクトとしても使う
- `saa-3.1-w2c-001`: テープ前提のバックアップソフトウェアのまま、長期保管先を AWS に移す
- `saa-3.1-w2c-002`: iSCSI のデータベースを全データローカルで動かしつつ、AWS にバックアップを持つ
- `saa-3.1-w2c-003`: NFS の大量データを EFS へ移行し、帯域を制限しながら差分を同期する
- `saa-3.1-w2c-008`: NetApp の NFS／SMB 環境を、複製や運用を変えずに AWS へ移す
