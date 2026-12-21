# Rちゃん3号

Donation Trackerで匿名のコメント無し寄付を自動承認する

Tracker の API v2 を使う（未処理の寄付を `/api/v2/events/<イベントID>/donations/unprocessed/` で取り、
`PATCH /api/v2/donations/<id>/approve_comment/` で承認する）。認証は管理画面へのログインで得たセッションと CSRF トークン。

## Config

- 環境変数に以下を指定
  - .envではクオートで括る

```
TRACKER_URL=Donation TrackerのURL
TRACKER_USERNAME=Trackerの作業ユーザ名
TRACKER_PASSWORD=Trackerの作業ユーザパスワード
TRACKER_EVENT_ID=TrackerのイベントID
TRACKER_ANONYMOUSENAME=匿名寄付の際に入る名前（API v2 が返す "(Anonymous)" は設定に関わらず匿名として扱う）
CHECK_INTERVAL=チェック間隔(ミリ秒)
```

## 実行

- 環境変数設定済みの場合

```bash
npm run start
```

- .envから環境変数を読み込んで実行する場合

```bash
npx dotenv -- npm run start
```

## 開発

- Node.js 26 系
- TypeScript 7 系
- Lint: [oxlint](https://oxc.rs/docs/guide/usage/linter) (型情報を使うルールは `oxlint-tsgolint` で実行)
- フォーマッタ: [oxfmt](https://oxc.rs/docs/guide/usage/formatter)
- 改行コードは LF に統一 (`.gitattributes` / `.editorconfig`)

```bash
npm ci                # 依存パッケージのインストール
npm run devstart      # .env を読み込んで tsx で実行
npm run build         # TypeScript(tsc)でビルド
npm run lint          # Lint
npm run lint:fix      # Lintの自動修正
npm run format        # フォーマット
npm run format:check  # フォーマットのチェック
```

## リリース

GitHub Actions の `Release` ワークフローで、タグ・GitHub Release の作成と Docker イメージの push を行う。

- 以下のどちらかで実行する
  - semver のタグ (`1.2.3` / `v1.2.3` / `1.2.3-rc.1`) を push する
  - Actions の `Release` を `workflow_dispatch` で実行し、バージョンを入力する (実行したブランチの最新コミットにタグを作成する)
- Docker イメージは `linux/amd64` と `linux/arm64` の両方をビルドし、`ghcr.io/rtainjapan/<リポジトリ名>` に以下のタグで push する
  - 正式版: `1.2.3`, `1.2`, `1` (0.x を除く), `latest`
  - プレリリース: `1.2.3-rc.1` のみ (`latest` は更新しない)
- 同じバージョンの Release が既に存在する場合はエラーになる

## Docker で起動

`compose.yaml` の環境変数を設定して起動する。

```bash
docker compose up -d
```
