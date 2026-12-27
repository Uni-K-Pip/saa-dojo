---
id: cheatsheet-cloudfront-global-accelerator
title: CloudFront と Global Accelerator の違い
order: 50
taskStatements:
  - "2.1"
  - "3.4"
  - "4.4"
services:
  - Amazon CloudFront
  - AWS Global Accelerator
  - Amazon Route 53
  - Elastic Load Balancing
  - AWS WAF
  - AWS Shield
  - AWS Certificate Manager (ACM)
createdBy: x
---

どちらも AWS のエッジロケーションと世界規模のネットワークを使って、遠くの利用者への通信を速くするサービスです。違いは、CloudFront がコンテンツをキャッシュして配信する CDN であることと、「どんな通信を運ぶか」です。

## 一言でいうと

| サービス | 一言でいうと |
|---|---|
| Amazon CloudFront | コンテンツをエッジロケーションにキャッシュして配信する CDN（HTTP・HTTPS） |
| AWS Global Accelerator（標準アクセラレーター） | 固定のエニーキャスト IP アドレス（IPv4 なら 2 つ）で受けた TCP・UDP の通信を、AWS のネットワーク経由で最適なリージョンのエンドポイントへ運ぶ |

## 比較表

| 観点 | Amazon CloudFront | AWS Global Accelerator（標準アクセラレーター） |
|---|---|---|
| エッジでの扱い | キャッシュして配信する（静的なコンテンツに強い。動的なコンテンツの配信も速くできる） | 通信を中継して、エンドポイントまで届ける（公開エンドポイントへの、キャッシュできない通信に使える） |
| プロトコル | HTTP・HTTPS・WebSocket | TCP・UDP |
| 料金 | AWS のオリジンを使う場合、オリジンから CloudFront へのデータ転送は無料で、従量課金では、無料枠が適用される分を除き、CloudFront から利用者へのデータ転送と HTTP・HTTPS のリクエストに課金される。定額のプランもある | アクセラレーターごとの時間料金（無効にしていてもかかる）と、通常のデータ転送料金とは別の追加料金（通信のうちデータ量が多い方向の通信量にかかる）など |
| 入口 | 通常は、ディストリビューションのドメイン名（DNS）。Anycast 静的 IP アドレスも、申請して使える（価格クラスは、すべてのエッジロケーションにする） | 固定の IP アドレス（エニーキャスト。IPv4 は 2 つ、デュアルスタックは IPv4 と IPv6 で 4 つ） |
| 送り先 | オリジン（Amazon S3、ALB、EC2 上や自社で管理する HTTP サーバーなど） | エンドポイント（ALB、NLB、EC2 インスタンス、Elastic IP アドレス） |
| 障害時の切り替え | オリジンフェイルオーバー（オリジングループ。GET・HEAD と、キャッシュ対象にした OPTIONS だけ） | ヘルスチェックで異常を見つけたとき、切り替え先になる正常なエンドポイントがあれば、新しい接続をそこへ振り向ける（別のリージョンも可）。異常なエンドポイントは 1 分未満で外せる |
| セキュリティ | AWS WAF、AWS Shield、署名付き URL・署名付き Cookie、地理的制限（国単位）、オリジンアクセスコントロール（OAC。S3 オリジン向けで、ウェブサイトエンドポイントは除く） | AWS Shield。エンドポイントの手前で通信を受ける |
| 向いている用途 | Web サイト、画像・動画の配信、API の高速化 | ゲーム（UDP）、IoT（MQTT）、音声通話などの HTTP 以外の通信。固定 IP や素早いリージョン切り替えが必要な HTTP の通信 |

## 選び方

| 問題文の要件 | 選ぶもの |
|---|---|
| 世界中の利用者に、静的なコンテンツ（画像、動画など）を低レイテンシーで届けたい | Amazon CloudFront |
| S3 バケットを公開せずに、CloudFront 経由でだけ配信したい | CloudFront とオリジンアクセスコントロール（OAC） |
| 閲覧を許可した利用者に、有料コンテンツを期限付きで配信したい | CloudFront の署名付き URL・署名付き Cookie（アプリケーションが発行する。配信に使うキャッシュビヘイビアに、署名を確かめる設定をする） |
| 世界中の利用者と、UDP を使うゲームや音声の通信を速く、安定させたい | AWS Global Accelerator |
| 取引先のファイアウォールに登録するため、固定の IP アドレスが必要 | AWS Global Accelerator（1 つのリージョンならインターネット向きの NLB の Elastic IP アドレス、HTTP・HTTPS のキャッシュ配信なら CloudFront の Anycast 静的 IP アドレスも可。これは申請して使い、価格クラスはすべてのエッジロケーションにする） |
| 複数のリージョンに置いたアプリケーションで、DNS のキャッシュに左右されずに、送り先のリージョンを素早く切り替えたい | AWS Global Accelerator |
| リージョンへの振り分けを DNS で決めたい（レイテンシー、地域） | Amazon Route 53 のルーティングポリシー |

> **試験のポイント**
> 「キャッシュ」「静的コンテンツ」「エッジでの配信」とあれば CloudFront、「世界中の利用者からの TCP・UDP」「非 HTTP」「リージョン間の素早いフェイルオーバー」とあれば Global Accelerator です。「固定 IP アドレス」は、まず Global Accelerator を考え、リージョンが 1 つか、通信が HTTP・HTTPS かどうか、キャッシュが要るかもあわせて確かめます。

> **試験のポイント**
> CloudFront で S3 のコンテンツを配信するときは、OAC を使い、バケットポリシーで CloudFront からのアクセスだけを許します。利用者が S3 の URL に直接アクセスするのを防げます。S3 のウェブサイトエンドポイントをオリジンにする場合、OAC は使えません。

## ひっかけ注意

> **ひっかけ注意**
> Global Accelerator は、通信をエッジで中継するサービスです。「キャッシュでオリジンの負荷を下げたい」「同じ画像を何度も配信する」なら CloudFront です。

> **ひっかけ注意**
> Route 53 のフェイルオーバーは DNS で切り替えるため、利用者側の DNS のキャッシュ（TTL）が切れるまで古い送り先に通信が向かうことがあります。IP アドレスを変えずに切り替えたいなら Global Accelerator です。

> **ひっかけ注意**
> CloudFront でも、アカウント専用の [Anycast 静的 IP アドレス](#/services/cloudfront?f=anycast-static-ip)を、申請して使えます。このアドレスは、許可リストに登録できます。価格クラスは、すべてのエッジロケーションにします。「固定 IP アドレス」という言葉だけで、Global Accelerator と決めないようにします。

> **ひっかけ注意**
> CloudFront の独自のドメイン名の HTTPS に AWS Certificate Manager（ACM）の証明書を使うときは、米国東部（バージニア北部）リージョンで発行（またはインポート）します。

## 出典

- [Amazon CloudFront デベロッパーガイド](https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/Introduction.html)
- [Amazon CloudFront デベロッパーガイド（Anycast 静的 IP の申請）](https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/request-static-ips.html)
- [AWS Global Accelerator デベロッパーガイド](https://docs.aws.amazon.com/global-accelerator/latest/dg/what-is-global-accelerator.html)
- [AWS Global Accelerator のよくある質問](https://aws.amazon.com/global-accelerator/faqs/)
