import fs from "node:fs";
import path from "node:path";

/**
 * すべてのデータは DATA_DIR（既定: /data）配下に集約し、
 * DBには DATA_DIR 基準の相対パスのみ保存する。
 */
export function getDataDir(): string {
  return path.resolve(process.env.DATA_DIR || path.join(process.cwd(), "..", "data"));
}

export function getDataPaths() {
  const root = getDataDir();
  return {
    root,
    dbDir: path.join(root, "db"),
    dbFile: path.join(root, "db", "photomanager.sqlite"),
    sessionSecretFile: path.join(root, "db", ".session-secret"),
    mediaDir: path.join(root, "media"),
    cacheDir: path.join(root, "cache"),
    tmpDir: path.join(root, "tmp"),
    trashDir: path.join(root, "trash"),
    logsDir: path.join(root, "logs"),
  };
}

export function ensureDataDirs(): ReturnType<typeof getDataPaths> {
  const paths = getDataPaths();
  for (const dir of [
    paths.root,
    paths.dbDir,
    paths.mediaDir,
    paths.cacheDir,
    paths.tmpDir,
    paths.trashDir,
    paths.logsDir,
  ]) {
    fs.mkdirSync(dir, { recursive: true });
  }
  return paths;
}

/**
 * 相対パスを絶対パスへ解決し、DATA_DIR 外へのパストラバーサルを防ぐ。
 */
export function resolveSafeDataPath(relativePath: string): string {
  const root = getDataDir();
  const normalized = relativePath.replace(/\\/g, "/");
  if (normalized.startsWith("/") || normalized.includes("..")) {
    throw new Error("Invalid relative path");
  }
  const resolved = path.resolve(root, normalized);
  if (!resolved.startsWith(root + path.sep)) {
    throw new Error("Path escapes data directory");
  }
  return resolved;
}
