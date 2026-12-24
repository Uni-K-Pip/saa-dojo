---
id: cheatsheet-messaging-streaming
title: SQS・SNS・EventBridge・Kinesis の使い分け
order: 10
taskStatements:
  - "2.1"
  - "3.5"
services:
  - Amazon SQS
  - Amazon SNS
  - Amazon EventBridge
  - Amazon Kinesis Data Streams
  - Amazon Data Firehose
  - Amazon MQ
  - AWS Step Functions
  - Amazon MSK
createdBy: x
---

システムを疎結合にするサービスは、メッセージを「1 つの処理に渡す」のか、「多数に配る」のか、「イベントの内容で振り分ける」のか、「流れ続けるデータを保持期間内に何度も読む（直接読めば、順序はシャードの中で保たれる）」のかで選びます。

## 一言でいうと

| サービス | 一言でいうと | 受け取り方 | 典型的な用途 |
|---|---|---|---|
| Amazon SQS | メッセージをためておくキュー | 受信側が取りに行く（プル） | 処理の待ち行列、急な負荷の吸収、処理の分離 |
| Amazon SNS | 1 つのメッセージを多数に配るトピック | 送り先へ届ける（プッシュ） | ファンアウト、メールや SMS での通知 |
| Amazon EventBridge | イベントを内容で振り分けるイベントバス | ルールに合った送り先へ届ける（プッシュ。既定のバスと Custom Event Bus - Classic の場合） | AWS のサービスや SaaS のイベントへの反応、スケジュール実行（EventBridge Scheduler） |
| Amazon Kinesis Data Streams | データの流れを保存するストリーム（直接読めば、順序はシャードの中で保たれる） | 複数の受信側がそれぞれ読む | リアルタイムの分析、クリックストリーム、ログの収集 |
| Amazon Data Firehose（旧称 Amazon Kinesis Data Firehose） | ストリームのデータを保存先へ届ける | 自動で配信する | Amazon S3、Amazon Redshift、Amazon OpenSearch Service への取り込み |
| Amazon MQ | Apache ActiveMQ と RabbitMQ のマネージドなブローカー | JMS、AMQP、MQTT など標準のプロトコルで | 既存のメッセージングを使うアプリケーションの移行 |

## 比較表

| 観点 | SQS 標準キュー | SQS FIFO キュー | SNS | EventBridge | Kinesis Data Streams |
|---|---|---|---|---|---|
| 届く相手 | 通常は 1 つの受信側が処理して削除 | 通常は 1 つの受信側が処理して削除 | すべての購読者（フィルターで絞れる） | ルールに合ったターゲット（1 ルールに 5 つまで） | 複数の受信側がそれぞれ読む |
| 順序 | ベストエフォート（入れ替わることがある） | メッセージグループ内で保証 | 標準トピックはベストエフォート。FIFO トピックと SQS FIFO キューの組なら、メッセージグループ内で保証 | 保証しない | ストリームを直接読めば、シャード内で保証（同じパーティションキーは同じシャード） |
| 重複 | 重複して届くことがある（少なくとも 1 回） | 同じ重複排除 ID の送り直しを排除（5 分間） | 標準は少なくとも 1 回。FIFO トピックと SQS FIFO キューの組なら、送り直しの重複を排除（削除されなければ、また受信されることはある） | 少なくとも 1 回（重複がありうる） | 重複がありうる（受信側で防ぐ） |
| データの保存 | 1 分〜14 日（既定 4 日） | 1 分〜14 日（既定 4 日） | 通常の配信では保存しない（FIFO トピックは、アーカイブを有効にすると最長 365 日） | アーカイブを作れば、保存して再送（リプレイ）できる | 24 時間（既定）〜365 日 |
| 読み直し | できない（処理したら削除） | できない（処理したら削除） | FIFO トピックでアーカイブを有効にすれば再生できる | アーカイブから再送 | 保存期間内なら何度でも |
| スループット | ほぼ無制限 | 既定はキュー内部の区画（パーティション）・API ごとに毎秒 300 回（バッチで 3,000 件）。高スループットモードで増やせる | 標準トピックはほぼ無制限 | — | オンデマンド（Standard）は増減に自動で対応（書き込みが 15 分以内に過去 30 日間のピークの 2 倍を超えて増えると、制限されることがある）。プロビジョンドはシャード 1 つで書き込みが毎秒 1 MB かつ 1,000 レコードまで |

EventBridge の列は、ルールで振り分けるバスの話です。

SQS のメッセージは最大 1 MiB です。可視性タイムアウト（受信したメッセージをほかの受信側から隠しておく時間）は既定 30 秒・最大 12 時間、配信を遅らせる遅延キューは最大 15 分です。

## 選び方

| 問題文の要件 | 選ぶもの |
|---|---|
| 処理を分離したい、急に増えるリクエストをためて自分のペースで処理したい（順序は問わない） | SQS 標準キュー |
| 注文の順序を守りたい、送り直しによる重複を避けたい | SQS FIFO キュー（順序は同じメッセージグループ内、重複排除は 5 分間の送り直しが対象） |
| 1 つのイベントを複数のシステムに同時に届けたい（ファンアウト） | SNS のトピックに複数の SQS キューをサブスクライブ |
| AWS のサービスや SaaS のイベントを、内容で振り分けたい | EventBridge のルール |
| 決まった時刻や間隔で処理を起動したい | EventBridge Scheduler（EventBridge のスケジュール） |
| 大量のデータをリアルタイムに、複数のアプリケーションで読みたい。読み直したい | Kinesis Data Streams |
| ストリームのデータを、配信用のアプリケーションを作らずに Redshift や OpenSearch Service などへ配信したい（Lambda 関数での変換やバッファリングも使いたい） | Amazon Data Firehose |
| JMS や AMQP、MQTT を使う既存のアプリケーションを、変更を少なく移したい | Amazon MQ |
| Apache Kafka を使い続けたい | Amazon MSK |
| 複数の手順を順番に実行し、失敗時の再試行や分岐を管理したい | AWS Step Functions |

> **試験のポイント**
> 「疎結合」「負荷の急増を吸収」「処理が追いつかなくてもリクエストを失わない」は SQS の典型です（ためておけるのは、キューに設定した保持期間内です）。受信側の Amazon EC2 Auto Scaling は、1 台あたりのキューのメッセージ数をもとに増減させます。

> **試験のポイント**
> 「1 つのメッセージを複数の処理に届け、それぞれが自分のペースで処理する」は、SNS と SQS を組み合わせたファンアウトです。SNS だけでは、受信側が止まっている間のメッセージを確実にはためておけません（再試行は有限で、尽きると、デッドレターキューがなければ破棄されます）。

> **試験のポイント**
> 「リアルタイム」「複数の受信側」「読み直し」なら Kinesis Data Streams です。ストリームのデータを「ほぼリアルタイムで S3 などに保存」したく、配信用のアプリケーションを作りたくない（運用負荷を小さくしたい）なら、Amazon Data Firehose が基本です。Firehose は、通常はデータをいったんためてから届けます。対応する宛先でバッファ間隔を 0 秒にしても、配信は数秒以内という単位なので、ミリ秒単位の処理には向きません。なお、オンデマンドモードの Kinesis Data Streams にも、同じリージョンの S3 汎用バケットへ直接配信する機能があるため、「コードを書かずに S3 へ」だけでは Firehose に決まりません。

## ひっかけ注意

> **ひっかけ注意**
> SQS 標準キューは、同じメッセージが複数回届いたり、順序が入れ替わったりすることがあります。順序と重複排除が要件なら FIFO キューです（順序は同じメッセージグループ内、重複排除は 5 分間の送り直しが対象）。どちらのキューでも、受信側の二重処理は、2 回実行しても結果が同じになる作りで防ぎます。既存の標準キューを FIFO キューに変えることはできず、新しく作ります（名前は `.fifo` で終わる）。

> **ひっかけ注意**
> 処理に時間がかかるのに可視性タイムアウトが短いと、処理中のメッセージがほかの受信側にも見えて、二重に処理されることがあります。可視性タイムアウトは処理時間より長くします。AWS Lambda で SQS を処理するときは、関数のタイムアウトの 6 倍以上が推奨されています（バッチウィンドウを使うなら、その秒数も足します）。

> **ひっかけ注意**
> 何度も処理に失敗するメッセージは、デッドレターキュー（DLQ）に移して調べます。失敗し続けるメッセージは、削除されないまま可視性タイムアウトが切れると、また受信できるようになり、ほかの処理を遅らせることがあります（FIFO キューでは、同じメッセージグループの後ろが待たされます）。ただし、FIFO キューで順序を厳密に守る必要がある処理には、DLQ を使いません。

## 出典

- [Amazon SQS デベロッパーガイド](https://docs.aws.amazon.com/AWSSimpleQueueService/latest/SQSDeveloperGuide/welcome.html)
- [Amazon SQS のメッセージのクォータ](https://docs.aws.amazon.com/AWSSimpleQueueService/latest/SQSDeveloperGuide/quotas-messages.html)
- [Amazon SQS、Amazon SNS、EventBridge の選び方（AWS の決定ガイド）](https://docs.aws.amazon.com/decision-guides/latest/decision-guides/sns-or-sqs-or-eventbridge.html)
- [Amazon SNS デベロッパーガイド](https://docs.aws.amazon.com/sns/latest/dg/welcome.html)
- [Amazon EventBridge ユーザーガイド](https://docs.aws.amazon.com/eventbridge/latest/userguide/eb-what-is.html)
- [Amazon Kinesis Data Streams のクォータと制限](https://docs.aws.amazon.com/streams/latest/dev/service-sizes-and-limits.html)
- [Amazon Data Firehose デベロッパーガイド](https://docs.aws.amazon.com/firehose/latest/dev/what-is-this-service.html)
