# PhotoManager

自宅Wi-Fi（LAN）内でスマートフォンの写真・動画を**外付けHDD完結**でバックアップ・整理・閲覧するためのセルフホスト型システムです。

- **概要ドキュメント:** [docs/overview.md](docs/overview.md)
- **詳細設計ドキュメント:** [docs/detailed-design.md](docs/detailed-design.md)
- **iOS ショートカット設定マニュアル:** [docs/ios-shortcut-manual.html](docs/ios-shortcut-manual.html)

## クイックスタート（Docker）

Docker がインストールされている環境であれば、以下だけで起動できます（証明書インストールやルーター設定は不要です）。

```bash
# Windows (PowerShell)
.\start.ps1

# macOS / Linux
sh ./start.sh
```

起動するとコンソールに URL（例: `http://192.168.1.50`）が表示されます。ブラウザで開いて、初回の管理者アカウントを作成してください。

> **ポート 80 が使用中の場合:**  
> `.env.example` を `.env` にコピーし、`PORT=3000` など空きポートに変更してください。

> **データ保存先（外付けHDD等）を変更する場合:**  
> `.env.example` を `.env` にコピーし、`DATA_HOST_PATH` にマウント先のパスを指定してください（未設定時は `./data`）。  
> Windows で指定する場合はスラッシュ区切り（例: `DATA_HOST_PATH=D:/photo`）を推奨します。

> **Windows ファイアウォールについて:**  
> スマホからアクセスできない場合は、Windows ファイアウォールで TCP **80**（または `.env` で指定したポート）の受信を許可してください。

> **外付けHDDを取り外す前の注意:**  
> データの破損を防ぐため、HDDを抜く前に必ず以下でコンテナを停止してください。
> ```bash
> docker compose down
> ```

## スマホ送信（API）

1. WebUI の「設定・トークン」画面から端末用の API トークンを発行します。
2. 送信前に `GET /api/v1/sync/status`（`Authorization: Bearer <token>`）で `media_summary.latest_captured_at` や `device.sync_cursor` を確認します。
3. 未送信の写真・動画を `POST /api/v1/upload`（`multipart/form-data`、`file` 必須）で1ファイルずつ送信します。
   - Live Photos の短い動画部分（MOV）は送らず、静止画のみ送信する運用を基本としています。
   - サーバー側で SHA-256 重複チェック・Exif/動画メタデータからの撮影日時取得・年/月フォルダ整理・サムネイル生成を行います。

## ディレクトリ構成

- `app/` — Next.js (App Router / TypeScript) 本体と `Dockerfile`
- `data/` — 外付けHDD上に集約される永続データ（DB / 原本 / サムネイルキャッシュ / 一時領域）
- `docs/` — 概要・詳細設計ドキュメント
