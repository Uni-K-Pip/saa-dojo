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

どちらも AWS のエッジロケーションと世界規模のネットワークを使って、遠くの利用者への通信を速くするサービスです。違いは「コンテンツをキャッシュするか」と「どんな通信を運ぶか」です。

## 一言でいうと

| サービス | 一言でいうと |
|---|---|
| Amazon CloudFront | コンテンツをエッジロケーションにキャッシュして配信する CDN（HTTP・HTTPS） |
| AWS Global Accelerator（標準アクセラレーター） | 固定のエニーキャスト IP アドレス（IPv4 なら 2 つ）で受けた TCP・UDP の通信を、AWS のネットワーク経由で最適なリージョンのエンドポイントへ運ぶ |

## 比較表

| 観点 | Amazon CloudFront | AWS Global Accelerator（標準アクセラレーター） |
|---|---|---|
| キャッシュ | する（静的なコンテンツに強い。動的なコンテンツの配信も速くできる） | エッジでは通信を中継して、エンドポイントまで届ける（キャッシュして返すのは CloudFront） |
| プロトコル | HTTP・HTTPS（WebSocket を含む） | TCP・UDP |
| 入口 | 通常は、ディストリビューションのドメイン名（DNS）。申請して承認されれば、Anycast 静的 IP アドレスも使える（価格クラスは、すべてのエッジロケーションにする） | 固定の IP アドレス（エニーキャスト。IPv4 は 2 つ、デュアルスタックは IPv4 と IPv6 で 4 つ） |
| 送り先 | オリジン（Amazon S3、ALB、EC2 上や自社で管理する HTTP サーバーなど） | エンドポイント（ALB、NLB、EC2 インスタンス、Elastic IP アドレス） |
| 障害時の切り替え | オリジンフェイルオーバー（オリジングループ。GET・HEAD と、キャッシュ対象にした OPTIONS だけ） | ヘルスチェックで異常を見つけると、新しい接続を、利用可能な別のエンドポイント（別のリージョンも可）へ切り替える。異常なエンドポイントは 1 分未満で外せる |
| セキュリティ | AWS WAF、AWS Shield、署名付き URL・署名付き Cookie、地理的制限（国単位）、オリジンアクセスコントロール（OAC） | AWS Shield。エンドポイントの手前で通信を受ける |
| 向いている用途 | Web サイト、画像・動画の配信、API の高速化 | ゲーム（UDP）、IoT（MQTT）、音声通話などの HTTP 以外の通信。固定 IP や素早いリージョン切り替えが必要な HTTP の通信 |

## 選び方

| 問題文の要件 | 選ぶもの |
|---|---|
| 世界中の利用者に、静的なコンテンツ（画像、動画、JavaScript）を低レイテンシーで届けたい | Amazon CloudFront |
| S3 バケットを公開せずに、CloudFront 経由でだけ配信したい | CloudFront とオリジンアクセスコントロール（OAC） |
| 有料コンテンツを、認証した利用者だけに配信したい | CloudFront の署名付き URL・署名付き Cookie |
| UDP を使うゲームや音声の通信を速く、安定させたい | AWS Global Accelerator |
| 取引先のファイアウォールに登録するため、固定の IP アドレスが必要 | AWS Global Accelerator（1 つのリージョンなら NLB の Elastic IP アドレスも可） |
| 複数のリージョンのアプリケーションに、DNS のキャッシュに左右されずに素早く切り替えたい | AWS Global Accelerator |
| リージョンへの振り分けを DNS で決めたい（レイテンシー、地域） | Amazon Route 53 のルーティングポリシー |

> **試験のポイント**
> 「キャッシュ」「静的コンテンツ」「エッジでの配信」とあれば CloudFront、「TCP・UDP」「非 HTTP」「すぐにフェイルオーバー」とあれば Global Accelerator です。「固定 IP アドレス」は、まず Global Accelerator を考え、通信が HTTP・HTTPS かどうかと、キャッシュが要るかもあわせて確かめます。

> **試験のポイント**
> CloudFront で S3 のコンテンツを配信するときは、OAC を使い、バケットポリシーで CloudFront からのアクセスだけを許します。利用者が S3 の URL に直接アクセスするのを防げます。S3 のウェブサイトエンドポイントをオリジンにする場合、OAC は使えません。

## ひっかけ注意

> **ひっかけ注意**
> Global Accelerator は、通信をエッジで中継するサービスです。コンテンツをキャッシュして「オリジンの負荷を下げたい」「同じ画像を何度も配信する」なら CloudFront です。

> **ひっかけ注意**
> Route 53 のフェイルオーバーは DNS で切り替えるため、利用者側の DNS のキャッシュ（TTL）が切れるまで古い送り先に通信が向かうことがあります。IP アドレスを変えずに切り替えたいなら Global Accelerator です。

> **ひっかけ注意**
> CloudFront でも、申請して承認されれば、アカウント専用の [Anycast 静的 IP アドレス](#/services/cloudfront?f=anycast-static-ip)を使えます。許可リストへの登録に使えます。価格クラスは、すべてのエッジロケーションにします。「固定 IP アドレス」という言葉だけで、Global Accelerator と決めないようにします。

> **ひっかけ注意**
> CloudFront の独自のドメイン名の HTTPS に AWS Certificate Manager（ACM）の証明書を使うときは、米国東部（バージニア北部）リージョンで発行（またはインポート）します。

## 出典

- [Amazon CloudFront デベロッパーガイド](https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/Introduction.html)
- [Amazon CloudFront デベロッパーガイド（Anycast 静的 IP の申請）](https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/request-static-ips.html)
- [AWS Global Accelerator デベロッパーガイド](https://docs.aws.amazon.com/global-accelerator/latest/dg/what-is-global-accelerator.html)
- [AWS Global Accelerator のよくある質問](https://aws.amazon.com/global-accelerator/faqs/)
