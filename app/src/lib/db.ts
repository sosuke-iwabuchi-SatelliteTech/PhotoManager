import Database from "better-sqlite3";
import { ensureDataDirs } from "./env";

let dbInstance: Database.Database | null = null;

function initSchema(db: Database.Database) {
  db.pragma("busy_timeout = 5000");
  db.pragma("foreign_keys = ON");

  // Docker + exFAT などでは WAL が不安定な場合があるため、既定は DELETE（環境変数で切替可）
  const journalMode = process.env.SQLITE_JOURNAL_MODE || "DELETE";
  db.pragma(`journal_mode = ${journalMode}`);

  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      username TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      display_name TEXT NOT NULL,
      role TEXT NOT NULL CHECK (role IN ('admin', 'user')),
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS api_tokens (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      device_name TEXT NOT NULL,
      token_hash TEXT NOT NULL UNIQUE,
      token_prefix TEXT NOT NULL,
      last_synced_at TEXT,
      sync_cursor TEXT,
      last_used_at TEXT,
      revoked_at TEXT,
      created_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS media_items (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      uploaded_token_id TEXT,
      sha256 TEXT NOT NULL,
      relative_path TEXT NOT NULL,
      thumb_relative_path TEXT,
      original_filename TEXT NOT NULL,
      mime_type TEXT NOT NULL,
      media_type TEXT NOT NULL CHECK (media_type IN ('image', 'video')),
      file_size INTEGER NOT NULL,
      width INTEGER,
      height INTEGER,
      duration_sec REAL,
      captured_at TEXT,
      captured_source TEXT NOT NULL CHECK (captured_source IN ('exif', 'video_meta', 'client', 'mtime', 'upload_time', 'unknown')),
      latitude REAL,
      longitude REAL,
      altitude REAL,
      camera_make TEXT,
      camera_model TEXT,
      lens_model TEXT,
      iso INTEGER,
      f_number REAL,
      exposure_time TEXT,
      focal_length REAL,
      exif_json TEXT,
      is_favorite INTEGER NOT NULL DEFAULT 0,
      deleted_at TEXT,
      created_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (uploaded_token_id) REFERENCES api_tokens(id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS albums (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      name TEXT NOT NULL,
      description TEXT,
      cover_media_id TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (cover_media_id) REFERENCES media_items(id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS album_media (
      album_id TEXT NOT NULL,
      media_id TEXT NOT NULL,
      sort_order INTEGER NOT NULL DEFAULT 0,
      added_at TEXT NOT NULL,
      PRIMARY KEY (album_id, media_id),
      FOREIGN KEY (album_id) REFERENCES albums(id) ON DELETE CASCADE,
      FOREIGN KEY (media_id) REFERENCES media_items(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS tags (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      name TEXT NOT NULL,
      created_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS media_tags (
      media_id TEXT NOT NULL,
      tag_id TEXT NOT NULL,
      created_at TEXT NOT NULL,
      PRIMARY KEY (media_id, tag_id),
      FOREIGN KEY (media_id) REFERENCES media_items(id) ON DELETE CASCADE,
      FOREIGN KEY (tag_id) REFERENCES tags(id) ON DELETE CASCADE
    );

    CREATE UNIQUE INDEX IF NOT EXISTS idx_media_user_sha256 ON media_items(user_id, sha256);
    CREATE INDEX IF NOT EXISTS idx_media_user_captured ON media_items(user_id, captured_at DESC);
    CREATE INDEX IF NOT EXISTS idx_media_user_favorite ON media_items(user_id, is_favorite, captured_at DESC);
    CREATE INDEX IF NOT EXISTS idx_api_tokens_hash ON api_tokens(token_hash);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_tags_user_name ON tags(user_id, name);
  `);

  migrateMediaMetaColumns(db);
  migrateCapturedAtNullable(db);
  db.exec(
    "CREATE INDEX IF NOT EXISTS idx_media_user_location ON media_items(user_id, latitude, longitude);",
  );
}

function migrateCapturedAtNullable(db: Database.Database) {
  const cols = db.prepare("PRAGMA table_info(media_items)").all() as Array<{
    name: string;
    notnull: number;
  }>;
  const capturedCol = cols.find((c) => c.name === "captured_at");
  if (!capturedCol || capturedCol.notnull === 0) {
    return;
  }

  db.pragma("foreign_keys = OFF");
  const tx = db.transaction(() => {
    db.exec(`
      CREATE TABLE media_items_new (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        uploaded_token_id TEXT,
        sha256 TEXT NOT NULL,
        relative_path TEXT NOT NULL,
        thumb_relative_path TEXT,
        original_filename TEXT NOT NULL,
        mime_type TEXT NOT NULL,
        media_type TEXT NOT NULL CHECK (media_type IN ('image', 'video')),
        file_size INTEGER NOT NULL,
        width INTEGER,
        height INTEGER,
        duration_sec REAL,
        captured_at TEXT,
        captured_source TEXT NOT NULL CHECK (captured_source IN ('exif', 'video_meta', 'client', 'mtime', 'upload_time', 'unknown')),
        latitude REAL,
        longitude REAL,
        altitude REAL,
        camera_make TEXT,
        camera_model TEXT,
        lens_model TEXT,
        iso INTEGER,
        f_number REAL,
        exposure_time TEXT,
        focal_length REAL,
        exif_json TEXT,
        is_favorite INTEGER NOT NULL DEFAULT 0,
        deleted_at TEXT,
        created_at TEXT NOT NULL,
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
        FOREIGN KEY (uploaded_token_id) REFERENCES api_tokens(id) ON DELETE SET NULL
      );

      INSERT INTO media_items_new (
        id, user_id, uploaded_token_id, sha256, relative_path, thumb_relative_path,
        original_filename, mime_type, media_type, file_size, width, height, duration_sec,
        captured_at, captured_source,
        latitude, longitude, altitude,
        camera_make, camera_model, lens_model,
        iso, f_number, exposure_time, focal_length, exif_json,
        is_favorite, deleted_at, created_at
      )
      SELECT
        id, user_id, uploaded_token_id, sha256, relative_path, thumb_relative_path,
        original_filename, mime_type, media_type, file_size, width, height, duration_sec,
        CASE WHEN captured_source = 'upload_time' THEN NULL ELSE captured_at END,
        CASE WHEN captured_source = 'upload_time' THEN 'unknown' ELSE captured_source END,
        latitude, longitude, altitude,
        camera_make, camera_model, lens_model,
        iso, f_number, exposure_time, focal_length, exif_json,
        is_favorite, deleted_at, created_at
      FROM media_items;

      DROP TABLE media_items;
      ALTER TABLE media_items_new RENAME TO media_items;

      CREATE UNIQUE INDEX IF NOT EXISTS idx_media_user_sha256 ON media_items(user_id, sha256);
      CREATE INDEX IF NOT EXISTS idx_media_user_captured ON media_items(user_id, captured_at DESC);
      CREATE INDEX IF NOT EXISTS idx_media_user_favorite ON media_items(user_id, is_favorite, captured_at DESC);
    `);
  });
  try {
    tx();
  } finally {
    db.pragma("foreign_keys = ON");
  }
}

function migrateMediaMetaColumns(db: Database.Database) {
  const existingCols = new Set(
    (
      db.prepare("PRAGMA table_info(media_items)").all() as Array<{ name: string }>
    ).map((c) => c.name),
  );

  const additions: Array<[string, string]> = [
    ["latitude", "REAL"],
    ["longitude", "REAL"],
    ["altitude", "REAL"],
    ["camera_make", "TEXT"],
    ["camera_model", "TEXT"],
    ["lens_model", "TEXT"],
    ["iso", "INTEGER"],
    ["f_number", "REAL"],
    ["exposure_time", "TEXT"],
    ["focal_length", "REAL"],
    ["exif_json", "TEXT"],
  ];

  for (const [col, type] of additions) {
    if (!existingCols.has(col)) {
      db.exec(`ALTER TABLE media_items ADD COLUMN ${col} ${type};`);
    }
  }
}

export function getDb(): Database.Database {
  if (!dbInstance) {
    const paths = ensureDataDirs();
    dbInstance = new Database(paths.dbFile);
    initSchema(dbInstance);
  }
  return dbInstance;
}

export function nowIso(): string {
  return new Date().toISOString();
}
