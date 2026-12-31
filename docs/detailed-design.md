# PhotoManager 詳細設計ドキュメント（DB・同期API・スマホ連携）

> **ステータス:** 初版ドラフト  
> **関連ドキュメント:** [overview.md](./overview.md)  
> **対象スタック:** Next.js (App Router / TypeScript) + SQLite + Docker

---

## 1. データベーススキーマ設計（SQLite想定）

すべてのテーブルで日時は **ISO 8601 UTC文字列**（例: `2026-12-31T00:52:00Z`）で統一し、ファイルパスは外付けHDD内の `data/` ルート基準の**相対パス**のみを保持する。

### 1.1 ER図

```mermaid
erDiagram
    users ||--o{ api_tokens : "has"
    users ||--o{ media_items : "owns"
    users ||--o{ albums : "owns"
    users ||--o{ tags : "owns"
    api_tokens ||--o{ media_items : "uploaded_via"
    albums ||--o{ album_media : "contains"
    media_items ||--o{ album_media : "in"
    tags ||--o{ media_tags : "labels"
    media_items ||--o{ media_tags : "has"

    users {
        text id PK
        text username UK
        text password_hash
        text display_name
        text role
        text created_at
        text updated_at
    }

    api_tokens {
        text id PK
        text user_id FK
        text device_name
        text token_hash UK
        text token_prefix
        text last_synced_at
        text sync_cursor
        text last_used_at
        text revoked_at
        text created_at
    }

    media_items {
        text id PK
        text user_id FK
        text uploaded_token_id FK
        text sha256
        text relative_path
        text thumb_relative_path
        text original_filename
        text mime_type
        text media_type
        integer file_size
        integer width
        integer height
        real duration_sec
        text captured_at
        text captured_source
        integer is_favorite
        text deleted_at
        text created_at
    }

    albums {
        text id PK
        text user_id FK
        text name
        text description
        text cover_media_id FK
        text created_at
        text updated_at
    }

    album_media {
        text album_id PK,FK
        text media_id PK,FK
        integer sort_order
        text added_at
    }

    tags {
        text id PK
        text user_id FK
        text name
        text created_at
    }

    media_tags {
        text media_id PK,FK
        text tag_id PK,FK
        text created_at
    }
```

### 1.2 主要テーブル定義の補足

#### `users`
- `id`: UUID / ULID 等（フォルダ名 `{user_id}` にも使用するため、URLセーフで変更されないID）
- `role`: `'admin' | 'user'`
  - `admin` はWebUIおよび管理APIから全ユーザーの `media_items` を参照可能。
  - `user` は自身の `user_id` のデータのみ参照・操作可能。

#### `api_tokens`（デバイス別APIトークン）
- **平文のトークンはDBに保存しない。** 発行時に1回だけユーザーへ表示し、DBには `token_hash`（SHA-256）を保存する。
- `token_prefix`: 管理画面で識別しやすくする先頭数文字（例: `pm_a1b2c3...`）。
- `sync_cursor`: 過去分バックフィル等の進捗日時（スマホ側が「ここまで送った」と更新する任意のカーソル）。
- `last_synced_at`: そのトークンから最後にアップロードが成功した日時（サーバー受信時刻）。
- `revoked_at`: NULLなら有効。端末紛失時はここへ日時を入れて即座に無効化する。

#### `media_items`（写真・動画メタデータ）
- **重複防止制約:** `UNIQUE(user_id, sha256)`
  - 同一ユーザー内での完全一致ファイルの重複登録をDBレベルでも防ぐ。
  - 家族の別ユーザー同士が同じ写真を持っている場合は、各ユーザーのフォルダにそれぞれ独立して保存できる。
- `captured_source`: `'exif' | 'video_meta' | 'client' | 'mtime' | 'upload_time'`（どこから撮影日時を取得したかを記録しておくと、後から調査・再整理しやすい）
- `media_type`: `'image' | 'video'`
  - **Live Photos の扱い:** 動画部分（MOV）は不要とし、**静止画（HEIC / JPG）のみを保存**する。iOS ショートカット側で静止画として取り出して送信する運用を基本とする（通常の動画ファイルは引き続き `video` として保存する）。
- `thumb_relative_path`: サムネイル未生成時は `NULL`（非同期生成後に更新）。
- `deleted_at`: ソフトデリート（ゴミ箱機能）用。`NULL` が通常表示対象。

#### 推奨インデックス
```sql
CREATE UNIQUE INDEX idx_media_user_sha256 ON media_items(user_id, sha256);
CREATE INDEX idx_media_user_captured ON media_items(user_id, captured_at DESC);
CREATE INDEX idx_media_user_favorite ON media_items(user_id, is_favorite, captured_at DESC);
CREATE INDEX idx_api_tokens_hash ON api_tokens(token_hash);
CREATE UNIQUE INDEX idx_tags_user_name ON tags(user_id, name);
```

---

## 2. 同期・アップロードAPI 詳細仕様

### 2.1 共通仕様
- **認証ヘッダー（スマホ送信用API）:**
  ```http
  Authorization: Bearer pm_xxxxxxxxxxxxxxxxxxxxxxxx
  ```
- **エラーレスポンス共通形式:**
  ```json
  {
    "status": "error",
    "code": "INVALID_TOKEN",
    "message": "APIトークンが無効または失効しています。"
  }
  ```

---

### 2.2 `GET /api/v1/health`
サーバー稼働・外付けHDDマウント確認用（認証不要）。

**レスポンス例 (`200 OK`):**
```json
{
  "status": "ok",
  "storage_ready": true,
  "timestamp": "2026-12-31T00:52:00Z"
}
```

---

### 2.3 `GET /api/v1/sync/status`
スマホ側がアップロード前に呼び出し、「どこまで保存済みか」を確認するためのエンドポイント。

**クエリパラメータ（任意）:**
- `scope`: `device`（既定: このトークンで送られた分）または `user`（このユーザー全体の保存済みデータ）

**レスポンス例 (`200 OK`):**
```json
{
  "status": "ok",
  "scope": "user",
  "user": {
    "id": "u_01JXYZ...",
    "username": "taro"
  },
  "device": {
    "id": "t_01JXYZ...",
    "device_name": "iPhone 15 Pro",
    "last_synced_at": "2026-12-30T21:15:10Z",
    "sync_cursor": "2024-06-15T08:30:00Z"
  },
  "media_summary": {
    "total_count": 4820,
    "latest_captured_at": "2026-12-30T19:42:11Z",
    "oldest_captured_at": "2021-04-02T09:10:05Z"
  }
}
```

#### 日時の使い分け
| 項目 | 用途 |
| --- | --- |
| `media_summary.latest_captured_at` | **通常の日次バックアップ用。** これより新しい撮影日時の写真をスマホで抽出して送る。初回（0件）は `null`。 |
| `media_summary.oldest_captured_at` | **過去分バックフィル参考値。** サーバーに入っている最も古い撮影日時。 |
| `device.sync_cursor` | **端末ごとの進捗カーソル（任意）。** バッチで過去から順に送るとき「どこまで送ったか」をサーバーに覚えておかせる。 |

---

### 2.4 `POST /api/v1/upload/check`（任意・転送量節約用）
ファイルを実際に送る前に、ハッシュ値だけで重複確認できるエンドポイント。  
（※iOSショートカットでは計算が重い場合があるため、通常は省略して直接 `/upload` してもよい。）

**リクエスト (`application/json`):**
```json
{
  "hashes": [
    "e3b0c44298fc1c149afbf4c8996fb924...",
    "9f86d081884c7d659a2feaa0c55ad015..."
  ]
}
```

**レスポンス (`200 OK`):**
```json
{
  "status": "ok",
  "existing": ["e3b0c44298fc1c149afbf4c8996fb924..."],
  "missing": ["9f86d081884c7d659a2feaa0c55ad015..."]
}
```

---

### 2.5 `POST /api/v1/upload`
写真・動画を1ファイルずつアップロードするメインエンドポイント。

**リクエスト (`multipart/form-data`):**

| フィールド | 必須 | 型 | 説明 |
| --- | --- | --- | --- |
| `file` | 必須 | File | 写真・動画ファイル本体 |
| `captured_at` | 任意 | string (ISO 8601) | スマホ側で取得した撮影日時（Exif/動画メタデータが無い場合のフォールバック） |
| `client_filename` | 任意 | string | 元のファイル名（例: `IMG_1234.HEIC`） |
| `sync_cursor` | 任意 | string (ISO 8601) | 成功時に `api_tokens.sync_cursor` を更新したい場合に指定 |

**サーバー側の処理手順:**
1. Bearerトークン検証 → `user_id`, `token_id` 特定。
2. 受信ストリームを `data/tmp/{uuid}.part` へ書き出しながら **SHA-256** を計算。
3. DBで `(user_id, sha256)` の既存レコードを検索。
   - **存在する場合:** 一時ファイルを削除し、`200 OK`（`result: "duplicate"`）を返却。
4. ファイル種別判定・メタデータ抽出（画像: Exif / 動画: `ffprobe`）。
   - 撮影日時の優先順位: **Exif / 動画メタデータ → `captured_at`（リクエスト） → 受信日時**。
5. 保存先パスを決定: `data/media/{user_id}/YYYY/MM/{sanitized_name}`。
   - 同名ファイルが存在する場合は `_1`, `_2`... のように連番付与して衝突回避。
6. `data/tmp/` から本番パスへ原子的リネーム/移動。
7. `media_items` へINSERT、`api_tokens.last_synced_at`（および指定があれば `sync_cursor`）を更新。
8. サムネイル生成ジョブをバックグラウンドで起動（`sharp` / `ffmpeg`）。
9. レスポンス返却。

**レスポンス例（新規保存: `201 Created`）:**
```json
{
  "status": "ok",
  "result": "created",
  "media": {
    "id": "m_01JXYZ...",
    "sha256": "9f86d081884c7d659a2feaa0c55ad015...",
    "relative_path": "media/u_01JXYZ.../2024/06/IMG_1234.HEIC",
    "captured_at": "2024-06-15T08:30:00Z",
    "captured_source": "exif",
    "file_size": 2451200
  },
  "sync": {
    "latest_captured_at": "2026-12-30T19:42:11Z",
    "sync_cursor": "2024-06-15T08:30:00Z"
  }
}
```

**レスポンス例（重複スキップ: `200 OK`）:**
```json
{
  "status": "ok",
  "result": "duplicate",
  "media": {
    "id": "m_01JABC...",
    "sha256": "9f86d081884c7d659a2feaa0c55ad015...",
    "captured_at": "2024-06-15T08:30:00Z"
  }
}
```

---

## 3. 差分同期・過去分バックフィルのシーケンス

```mermaid
sequenceDiagram
    participant Phone as スマホ (iOS / Android)
    participant Server as PhotoManager (Next.js)
    participant HDD as 外付けHDD

    Phone->>Server: GET /api/v1/sync/status (Bearer Token)
    Server-->>Phone: latest_captured_at / sync_cursor

    Phone->>Phone: 基準日時以降の未送信ファイルを抽出<br/>（古い順・例: 最大50件）

    loop 1ファイルずつ送信
        Phone->>Server: POST /api/v1/upload (file, captured_at, sync_cursor)
        Server->>HDD: tmpへ保存 & SHA-256計算
        alt 未登録ファイル
            Server->>HDD: media/{user_id}/YYYY/MM/ へ移動
            Server->>Server: DB登録 & sync_cursor更新
            Server-->>Phone: 201 Created (result: "created")
        else 既存ファイルと一致
            Server->>HDD: tmpファイル削除
            Server-->>Phone: 200 OK (result: "duplicate")
        end
    end
```

### 過去分をさかのぼって送る際の推奨パターン
- **初回〜過去分整理（バックフィル）:**
  1. 「期間指定（例: 2023年1月〜2023年12月）」または「`sync_cursor` より新しい（＝まだ送っていない）古い順N件」をバッチ送信する。
  2. 1回のショートカット実行で送る件数を **30〜50件程度** に制限すると、iOS側のタイムアウト・メモリ不足を避けやすい。
- **過去分を送り終えた後の通常運用（日次差分）:**
  - `latest_captured_at` より後の撮影日時の写真のみ抽出して送信する。

---

## 4. iOS ショートカット 実装フロー案

### 4.1 事前準備
1. PhotoManager WebUI にログインし、対象端末用のAPIトークンを発行してコピーする。
2. 自宅Wi-Fi上のサーバーURL（例: `http://192.168.1.50:3000`）を確認する。

### 4.2 アクション構成（日次差分アップロード例）
1. **テキスト / 辞書**
   - `BASE_URL`: `http://192.168.1.50:3000`
   - `API_TOKEN`: `pm_xxxx...`
2. **URLの内容を取得（GET）**
   - URL: `{BASE_URL}/api/v1/sync/status`
   - ヘッダー: `Authorization: Bearer {API_TOKEN}`
3. **辞書の値を取得**
   - `media_summary.latest_captured_at` を取得して変数 `LAST_DATE` に格納。
   - `IF` `LAST_DATE` が空（初回）の場合は、十分な過去日（例: `2000-01-01`）またはバックフィル開始日を代入。
4. **写真を検索**
   - 条件: **撮影日** が **`LAST_DATE` より後**
   - 並べ替え: **撮影日（古い順）**
   - 制限: ON（例: **50件**）
5. **各項目を繰り返す（Repeats）**
   - Live Photos の場合は、ショートカット側で静止画のみを取得して送信する（短い動画部分 `.MOV` は送らない）。
   - （必要に応じて `日付をフォーマット` で `captured_at` を ISO 8601 形式へ整形）
   - **URLの内容を取得（POST）**
     - URL: `{BASE_URL}/api/v1/upload`
     - メソッド: `POST`
     - ヘッダー: `Authorization: Bearer {API_TOKEN}`
     - 本文: `フォーム`
       - `file`: 繰り返し項目（ファイル）
       - `captured_at`: フォーマットした撮影日時
       - `client_filename`: 繰り返し項目の名前（拡張子付き）
       - `sync_cursor`: フォーマットした撮影日時
   - レスポンスの `result` を判定して、保存件数 / 重複スキップ件数をカウント（任意）。
6. **通知を表示**
   - 例: `バックアップ完了: 保存 42件 / 重複スキップ 3件`

> **Android側の置き換えポイント:**  
> 「HTTP Shortcuts」や「Tasker / MacroDroid」等で同じ2ステップ（`GET /api/v1/sync/status` → 未送信抽出 → `POST /api/v1/upload`）を組むだけで、サーバー側の変更なしに同一APIをそのまま利用できる。

---

## 5. Next.js (App Router) 実装上の注意点

- **大容量アップロード対応:** 動画ファイルを丸ごとメモリ（`await file.arrayBuffer()` 等）に載せないよう、Node.jsランタイムのストリーミングまたは適切なサイズ制限を設けて `data/tmp/` へ書き出す。
- **認証・認可ヘルパーの共通化:**
  - `requireApiToken(req)` — スマホ送信API用（`user_id`, `token_id` を返す）
  - `requireSession()` — WebギャラリーAPI用
  - `requireAdmin()` — 管理者API・他ユーザー参照用（`GET /api/v1/media?user_id=...` 等で必ず権限チェック）
- **サムネイル生成の非同期化:** アップロードAPIのレスポンスを待たせず、保存確定後にバックグラウンドキュー（インメモリの簡易キュー等）で `sharp` / `ffmpeg` を順番に実行すると、外付けHDDへの同時I/O負荷も抑えられる。
- **SQLite設定・HDD検証:** `busy_timeout`（例: `5000ms`）を設定する。Docker Desktop + exFAT での `WAL` モードの挙動は開発初期に必ず実機確認する。
