import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import exifr from "exifr";
import sharp from "sharp";
import { ensureDataDirs, resolveSafeDataPath } from "./env";

const execFileAsync = promisify(execFile);

const IMAGE_EXTS = new Set([
  ".jpg",
  ".jpeg",
  ".png",
  ".heic",
  ".heif",
  ".webp",
  ".gif",
  ".dng",
  ".tiff",
  ".tif",
]);

const VIDEO_EXTS = new Set([
  ".mp4",
  ".mov",
  ".m4v",
  ".webm",
  ".mkv",
  ".avi",
  ".3gp",
]);

export function sanitizeFilename(rawName: string): string {
  const base = path.basename(rawName || "upload.bin");
  const cleaned = base
    .replace(/[\x00-\x1f\x7f<>:"/\\|?*]+/g, "_")
    .replace(/\s+/g, "_")
    .replace(/^\.+/, "");
  return cleaned.length > 0 ? cleaned.slice(0, 120) : "upload.bin";
}

export function detectMediaType(filename: string, mimeType: string): "image" | "video" {
  if (mimeType.startsWith("video/")) return "video";
  if (mimeType.startsWith("image/")) return "image";
  const ext = path.extname(filename).toLowerCase();
  if (VIDEO_EXTS.has(ext)) return "video";
  if (IMAGE_EXTS.has(ext)) return "image";
  return "image";
}

export function guessMimeType(filename: string, fallback?: string): string {
  if (fallback && fallback !== "application/octet-stream") return fallback;
  const ext = path.extname(filename).toLowerCase();
  const map: Record<string, string> = {
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".png": "image/png",
    ".webp": "image/webp",
    ".gif": "image/gif",
    ".heic": "image/heic",
    ".heif": "image/heif",
    ".mp4": "video/mp4",
    ".mov": "video/quicktime",
    ".m4v": "video/x-m4v",
    ".webm": "video/webm",
  };
  return map[ext] || "application/octet-stream";
}

export function extFromMimeType(mimeType: string | null | undefined): string {
  if (!mimeType) return "";
  const normalized = mimeType.split(";")[0].trim().toLowerCase();
  const map: Record<string, string> = {
    "image/jpeg": ".jpg",
    "image/jpg": ".jpg",
    "image/png": ".png",
    "image/webp": ".webp",
    "image/gif": ".gif",
    "image/heic": ".heic",
    "image/heif": ".heif",
    "image/dng": ".dng",
    "image/tiff": ".tiff",
    "video/mp4": ".mp4",
    "video/quicktime": ".mov",
    "video/x-m4v": ".m4v",
    "video/webm": ".webm",
    "video/x-matroska": ".mkv",
    "video/x-msvideo": ".avi",
    "video/3gpp": ".3gp",
  };
  return map[normalized] || "";
}

export interface DetectedFileSignature {
  ext: string;
  mimeType: string;
  mediaType: "image" | "video";
}

/**
 * ファイル先頭のマジックバイトから実体フォーマット（拡張子・MIME・種別）を判定する。
 */
export function detectFileSignature(filePath: string): DetectedFileSignature | null {
  let fd: number | null = null;
  try {
    fd = fs.openSync(filePath, "r");
    const buf = Buffer.alloc(16);
    const bytesRead = fs.readSync(fd, buf, 0, 16, 0);
    if (bytesRead < 4) return null;

    // JPEG: FF D8 FF
    if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
      return { ext: ".jpg", mimeType: "image/jpeg", mediaType: "image" };
    }
    // PNG: 89 50 4E 47 0D 0A 1A 0A
    if (
      bytesRead >= 8 &&
      buf[0] === 0x89 &&
      buf[1] === 0x50 &&
      buf[2] === 0x4e &&
      buf[3] === 0x47
    ) {
      return { ext: ".png", mimeType: "image/png", mediaType: "image" };
    }
    // GIF: GIF8
    if (buf.subarray(0, 4).toString("ascii") === "GIF8") {
      return { ext: ".gif", mimeType: "image/gif", mediaType: "image" };
    }
    // WebP: RIFF....WEBP
    if (
      bytesRead >= 12 &&
      buf.subarray(0, 4).toString("ascii") === "RIFF" &&
      buf.subarray(8, 12).toString("ascii") === "WEBP"
    ) {
      return { ext: ".webp", mimeType: "image/webp", mediaType: "image" };
    }
    // ISO BMFF (HEIC / HEIF / MOV / MP4): ....ftyp<brand>
    if (bytesRead >= 12 && buf.subarray(4, 8).toString("ascii") === "ftyp") {
      const brand = buf.subarray(8, 12).toString("ascii").toLowerCase();
      if (["heic", "heix", "hevc", "hevx", "mif1", "msf1"].includes(brand)) {
        return { ext: ".heic", mimeType: "image/heic", mediaType: "image" };
      }
      if (brand === "heif") {
        return { ext: ".heif", mimeType: "image/heif", mediaType: "image" };
      }
      if (brand === "qt  ") {
        return { ext: ".mov", mimeType: "video/quicktime", mediaType: "video" };
      }
      if (["m4v "].includes(brand)) {
        return { ext: ".m4v", mimeType: "video/x-m4v", mediaType: "video" };
      }
      return { ext: ".mp4", mimeType: "video/mp4", mediaType: "video" };
    }
    return null;
  } catch {
    return null;
  } finally {
    if (fd !== null) {
      try {
        fs.closeSync(fd);
      } catch {
        // ignore
      }
    }
  }
}

export function ensureFilenameExtension(
  filename: string,
  fallbackFilename?: string | null,
  mimeType?: string | null,
  signature?: DetectedFileSignature | null,
): string {
  const safe = sanitizeFilename(filename);
  if (path.extname(safe)) return safe;

  const fromFallback = fallbackFilename ? path.extname(sanitizeFilename(fallbackFilename)) : "";
  const fromMime = extFromMimeType(mimeType);
  const ext = signature?.ext || fromFallback || fromMime;
  return ext ? `${safe}${ext.toLowerCase()}` : safe;
}

export interface ExtractedMeta {
  capturedAt: string | null;
  capturedSource: "exif" | "video_meta" | "client" | "unknown";
  width: number | null;
  height: number | null;
  durationSec: number | null;
  latitude: number | null;
  longitude: number | null;
  altitude: number | null;
  cameraMake: string | null;
  cameraModel: string | null;
  lensModel: string | null;
  iso: number | null;
  fNumber: number | null;
  exposureTime: string | null;
  focalLength: number | null;
  exifJson: string | null;
}

function normalizeDateString(input: string | Date | null | undefined): string | null {
  if (!input) return null;
  const date = input instanceof Date ? input : new Date(input);
  if (Number.isNaN(date.getTime())) return null;
  return date.toISOString();
}

function formatExposureTime(val: number | string | null | undefined): string | null {
  if (val === null || val === undefined) return null;
  if (typeof val === "string") return val.trim() || null;
  if (!Number.isFinite(val) || val <= 0) return null;
  if (val >= 1) return String(Math.round(val * 100) / 100);
  const denom = Math.round(1 / val);
  return denom > 0 ? `1/${denom}` : String(val);
}

function parseIso6709Location(raw: string | null | undefined): {
  latitude: number | null;
  longitude: number | null;
  altitude: number | null;
} {
  if (!raw) return { latitude: null, longitude: null, altitude: null };
  // QuickTime ISO 6709 例: "+35.6812+139.7671+012.34/"
  const m = raw.match(/^([+-]\d+(?:\.\d+)?)([+-]\d+(?:\.\d+)?)([+-]\d+(?:\.\d+)?)?/);
  if (!m) return { latitude: null, longitude: null, altitude: null };
  const lat = Number(m[1]);
  const lon = Number(m[2]);
  const alt = m[3] ? Number(m[3]) : null;
  return {
    latitude: Number.isFinite(lat) ? lat : null,
    longitude: Number.isFinite(lon) ? lon : null,
    altitude: alt !== null && Number.isFinite(alt) ? alt : null,
  };
}

async function probeVideo(filePath: string): Promise<{
  capturedAt: string | null;
  width: number | null;
  height: number | null;
  durationSec: number | null;
  latitude: number | null;
  longitude: number | null;
  altitude: number | null;
  cameraMake: string | null;
  cameraModel: string | null;
  exifJson: string | null;
}> {
  try {
    const { stdout } = await execFileAsync(
      "ffprobe",
      [
        "-v",
        "quiet",
        "-print_format",
        "json",
        "-show_format",
        "-show_streams",
        filePath,
      ],
      { timeout: 15000 },
    );
    const data = JSON.parse(stdout) as {
      format?: { duration?: string; tags?: Record<string, string> };
      streams?: Array<{
        codec_type?: string;
        width?: number;
        height?: number;
        tags?: Record<string, string>;
      }>;
    };
    const videoStream = data.streams?.find((s) => s.codec_type === "video");
    const tags = data.format?.tags || {};
    const creationTag =
      tags.creation_time ||
      videoStream?.tags?.creation_time ||
      null;
    const durationNum = data.format?.duration ? Number(data.format.duration) : NaN;
    const loc = parseIso6709Location(
      tags.location ||
        tags["com.apple.quicktime.location.ISO6709"] ||
        tags["location-eng"] ||
        null,
    );
    const cameraMake = tags["com.apple.quicktime.make"] || tags.make || null;
    const cameraModel = tags["com.apple.quicktime.model"] || tags.model || null;

    return {
      capturedAt: normalizeDateString(creationTag),
      width: videoStream?.width ?? null,
      height: videoStream?.height ?? null,
      durationSec: Number.isFinite(durationNum) ? durationNum : null,
      latitude: loc.latitude,
      longitude: loc.longitude,
      altitude: loc.altitude,
      cameraMake,
      cameraModel,
      exifJson: Object.keys(tags).length > 0 ? JSON.stringify(tags) : null,
    };
  } catch {
    return {
      capturedAt: null,
      width: null,
      height: null,
      durationSec: null,
      latitude: null,
      longitude: null,
      altitude: null,
      cameraMake: null,
      cameraModel: null,
      exifJson: null,
    };
  }
}

export async function extractMediaMeta(
  filePath: string,
  mediaType: "image" | "video",
  clientCapturedAt?: string | null,
): Promise<ExtractedMeta> {
  const clientDate = normalizeDateString(clientCapturedAt);

  if (mediaType === "video") {
    const probed = await probeVideo(filePath);
    return {
      capturedAt: probed.capturedAt || clientDate || null,
      capturedSource: probed.capturedAt
        ? "video_meta"
        : clientDate
          ? "client"
          : "unknown",
      width: probed.width,
      height: probed.height,
      durationSec: probed.durationSec,
      latitude: probed.latitude,
      longitude: probed.longitude,
      altitude: probed.altitude,
      cameraMake: probed.cameraMake,
      cameraModel: probed.cameraModel,
      lensModel: null,
      iso: null,
      fNumber: null,
      exposureTime: null,
      focalLength: null,
      exifJson: probed.exifJson,
    };
  }

  let width: number | null = null;
  let height: number | null = null;
  let exifDate: string | null = null;
  let latitude: number | null = null;
  let longitude: number | null = null;
  let altitude: number | null = null;
  let cameraMake: string | null = null;
  let cameraModel: string | null = null;
  let lensModel: string | null = null;
  let iso: number | null = null;
  let fNumber: number | null = null;
  let exposureTime: string | null = null;
  let focalLength: number | null = null;
  let exifJson: string | null = null;

  try {
    const exif = (await exifr.parse(filePath, {
      pick: [
        "DateTimeOriginal",
        "CreateDate",
        "ExifImageWidth",
        "ExifImageHeight",
        "Make",
        "Model",
        "LensModel",
        "ISO",
        "FNumber",
        "ExposureTime",
        "FocalLength",
        "Orientation",
        "GPSAltitude",
      ],
      gps: true,
    })) as
      | {
          DateTimeOriginal?: Date | string;
          CreateDate?: Date | string;
          ExifImageWidth?: number;
          ExifImageHeight?: number;
          Make?: string;
          Model?: string;
          LensModel?: string;
          ISO?: number;
          FNumber?: number;
          ExposureTime?: number | string;
          FocalLength?: number;
          Orientation?: number | string;
          GPSAltitude?: number;
          latitude?: number;
          longitude?: number;
        }
      | undefined;

    if (exif) {
      exifDate =
        normalizeDateString(exif.DateTimeOriginal) ||
        normalizeDateString(exif.CreateDate);
      width = exif.ExifImageWidth ?? null;
      height = exif.ExifImageHeight ?? null;
      latitude =
        typeof exif.latitude === "number" && Number.isFinite(exif.latitude)
          ? exif.latitude
          : null;
      longitude =
        typeof exif.longitude === "number" && Number.isFinite(exif.longitude)
          ? exif.longitude
          : null;
      altitude =
        typeof exif.GPSAltitude === "number" && Number.isFinite(exif.GPSAltitude)
          ? exif.GPSAltitude
          : null;
      cameraMake = typeof exif.Make === "string" ? exif.Make.trim() || null : null;
      cameraModel = typeof exif.Model === "string" ? exif.Model.trim() || null : null;
      lensModel = typeof exif.LensModel === "string" ? exif.LensModel.trim() || null : null;
      iso = typeof exif.ISO === "number" && Number.isFinite(exif.ISO) ? Math.round(exif.ISO) : null;
      fNumber = typeof exif.FNumber === "number" && Number.isFinite(exif.FNumber) ? exif.FNumber : null;
      exposureTime = formatExposureTime(exif.ExposureTime);
      focalLength =
        typeof exif.FocalLength === "number" && Number.isFinite(exif.FocalLength)
          ? exif.FocalLength
          : null;

      exifJson = JSON.stringify(exif);
    }
  } catch {
    // ignore exif parse failure
  }

  if (width === null || height === null) {
    try {
      const meta = await sharp(filePath).metadata();
      width = width ?? meta.width ?? null;
      height = height ?? meta.height ?? null;
    } catch {
      // ignore sharp metadata failure (e.g., HEIC / unsupported RAW)
    }
  }

  return {
    capturedAt: exifDate || clientDate || null,
    capturedSource: exifDate ? "exif" : clientDate ? "client" : "unknown",
    width,
    height,
    durationSec: null,
    latitude,
    longitude,
    altitude,
    cameraMake,
    cameraModel,
    lensModel,
    iso,
    fNumber,
    exposureTime,
    focalLength,
    exifJson,
  };
}

/**
 * 年/月フォルダ (media/{userId}/YYYY/MM/{filename}) の衝突しない相対パスを返す。
 * 撮影日不明 (null) の場合は media/{userId}/unknown/{filename} を使う。
 */
export function buildUniqueMediaRelativePath(
  userId: string,
  capturedAtIso: string | null | undefined,
  originalFilename: string,
): string {
  ensureDataDirs();
  const dt = capturedAtIso ? new Date(capturedAtIso) : null;
  const relDir =
    dt && !Number.isNaN(dt.getTime())
      ? path.posix.join(
          "media",
          userId,
          String(dt.getFullYear()),
          String(dt.getMonth() + 1).padStart(2, "0"),
        )
      : path.posix.join("media", userId, "unknown");

  const safeName = sanitizeFilename(originalFilename);
  const ext = path.extname(safeName);
  const base = path.basename(safeName, ext);

  const absDir = resolveSafeDataPath(relDir);
  fs.mkdirSync(absDir, { recursive: true });

  let candidate = safeName;
  let counter = 1;
  while (fs.existsSync(path.join(absDir, candidate))) {
    candidate = `${base}_${counter}${ext}`;
    counter += 1;
  }

  return path.posix.join(relDir, candidate);
}

// heif-convert の同時実行数を制限し、大量アクセス時の CPU 飽和を防ぐ
let activeHeifJobs = 0;
const heifWaitQueue: Array<() => void> = [];
const MAX_CONCURRENT_HEIF = 1;

async function withHeifLimit<T>(fn: () => Promise<T>): Promise<T> {
  if (activeHeifJobs >= MAX_CONCURRENT_HEIF) {
    await new Promise<void>((resolve) => heifWaitQueue.push(resolve));
  }
  activeHeifJobs += 1;
  try {
    return await fn();
  } finally {
    activeHeifJobs -= 1;
    const next = heifWaitQueue.shift();
    if (next) next();
  }
}

/**
 * 撮影年月で分割したキャッシュ相対パス (cache/{userId}/YYYY/MM/{mediaId}[_preview].webp) を返す。
 * 撮影日不明 (null) の場合は cache/{userId}/unknown/{mediaId}[_preview].webp を使う。
 */
export function buildCacheRelativePath(
  userId: string,
  capturedAtIso: string | null | undefined,
  mediaId: string,
  variant: "thumb" | "preview",
): string {
  const filename = variant === "preview" ? `${mediaId}_preview.webp` : `${mediaId}.webp`;
  if (capturedAtIso) {
    const dt = new Date(capturedAtIso);
    if (!Number.isNaN(dt.getTime())) {
      const year = String(dt.getFullYear());
      const month = String(dt.getMonth() + 1).padStart(2, "0");
      return path.posix.join("cache", userId, year, month, filename);
    }
  }
  return path.posix.join("cache", userId, "unknown", filename);
}

/**
 * heif-convert を使って HEIC / HEIF を JPEG に変換する。
 */
export async function convertHeicToJpeg(
  sourceAbs: string,
  destJpgAbs: string,
): Promise<boolean> {
  fs.mkdirSync(path.dirname(destJpgAbs), { recursive: true });
  return withHeifLimit(async () => {
    try {
      await execFileAsync("heif-convert", ["-q", "88", sourceAbs, destJpgAbs], {
        timeout: 30000,
      });
      return fs.existsSync(destJpgAbs);
    } catch (err) {
      console.error(
        `[heif-convert] failed for ${sourceAbs}:`,
        err instanceof Error ? err.message : err,
      );
      return false;
    }
  });
}

export function isHeicOrHeif(filePath: string, mimeType?: string | null): boolean {
  const normalizedMime = (mimeType || "").toLowerCase();
  if (normalizedMime === "image/heic" || normalizedMime === "image/heif") {
    return true;
  }
  const ext = path.extname(filePath).toLowerCase();
  if (ext === ".heic" || ext === ".heif") {
    return true;
  }
  const sig = detectFileSignature(filePath);
  return sig?.mimeType === "image/heic" || sig?.mimeType === "image/heif";
}

/**
 * 画像 / 動画のサムネイルを data/cache/{userId}/YYYY/MM/{mediaId}.webp へ生成する。
 */
export async function generateThumbnail(
  sourceRelativePath: string,
  userId: string,
  mediaId: string,
  mediaType: "image" | "video",
  capturedAtIso?: string | null,
): Promise<string | null> {
  const sourceAbs = resolveSafeDataPath(sourceRelativePath);
  const relThumb = buildCacheRelativePath(userId, capturedAtIso, mediaId, "thumb");
  const thumbAbs = resolveSafeDataPath(relThumb);
  fs.mkdirSync(path.dirname(thumbAbs), { recursive: true });

  try {
    if (mediaType === "image") {
      try {
        await sharp(sourceAbs)
          .rotate()
          .resize(480, 480, { fit: "cover", position: "attention" })
          .webp({ quality: 80 })
          .toFile(thumbAbs);
        return relThumb;
      } catch (sharpErr) {
        console.error(
          `[thumbnail] sharp failed for ${sourceRelativePath}:`,
          sharpErr instanceof Error ? sharpErr.message : sharpErr,
        );

        // HEIC / HEIF は heif-convert で JPEG に変換してから sharp でサムネイル化する
        if (isHeicOrHeif(sourceAbs)) {
          const paths = ensureDataDirs();
          const tmpJpg = path.join(paths.tmpDir, `heic_${mediaId}_${Date.now()}.jpg`);
          try {
            const converted = await convertHeicToJpeg(sourceAbs, tmpJpg);
            if (converted) {
              await sharp(tmpJpg)
                .rotate()
                .resize(480, 480, { fit: "cover", position: "attention" })
                .webp({ quality: 80 })
                .toFile(thumbAbs);
              return relThumb;
            }
          } finally {
            fs.rmSync(tmpJpg, { force: true });
          }
        }

        // その他の形式は ffmpeg でフォールバック
        await execFileAsync(
          "ffmpeg",
          [
            "-y",
            "-i",
            sourceAbs,
            "-frames:v",
            "1",
            "-vf",
            "scale=480:480:force_original_aspect_ratio=increase,crop=480:480",
            thumbAbs,
          ],
          { timeout: 20000 },
        );
        return fs.existsSync(thumbAbs) ? relThumb : null;
      }
    }

    // 動画は ffmpeg で先頭付近から1フレーム抽出して webp へ変換
    await execFileAsync(
      "ffmpeg",
      [
        "-y",
        "-ss",
        "00:00:01",
        "-i",
        sourceAbs,
        "-frames:v",
        "1",
        "-vf",
        "scale=480:480:force_original_aspect_ratio=increase,crop=480:480",
        thumbAbs,
      ],
      { timeout: 20000 },
    );
    return fs.existsSync(thumbAbs) ? relThumb : null;
  } catch (err) {
    console.error(
      `[thumbnail] failed for ${sourceRelativePath}:`,
      err instanceof Error ? err.message : err,
    );
    return null;
  }
}

/**
 * 詳細画面向けの中サイズプレビュー（長辺 1600px WebP）を
 * data/cache/{userId}/YYYY/MM/{mediaId}_preview.webp へ生成する。
 */
export async function generatePreview(
  sourceRelativePath: string,
  userId: string,
  mediaId: string,
  capturedAtIso?: string | null,
): Promise<string | null> {
  const sourceAbs = resolveSafeDataPath(sourceRelativePath);
  const relPreview = buildCacheRelativePath(userId, capturedAtIso, mediaId, "preview");
  const previewAbs = resolveSafeDataPath(relPreview);
  fs.mkdirSync(path.dirname(previewAbs), { recursive: true });

  const renderFromInput = async (inputPath: string) => {
    await sharp(inputPath)
      .rotate()
      .resize(1600, 1600, { fit: "inside", withoutEnlargement: true })
      .webp({ quality: 82 })
      .toFile(previewAbs);
  };

  try {
    try {
      await renderFromInput(sourceAbs);
      return relPreview;
    } catch (sharpErr) {
      if (isHeicOrHeif(sourceAbs)) {
        const paths = ensureDataDirs();
        const tmpJpg = path.join(paths.tmpDir, `heic_prev_${mediaId}_${Date.now()}.jpg`);
        try {
          const converted = await convertHeicToJpeg(sourceAbs, tmpJpg);
          if (converted) {
            await renderFromInput(tmpJpg);
            return relPreview;
          }
        } finally {
          fs.rmSync(tmpJpg, { force: true });
        }
      }
      throw sharpErr;
    }
  } catch (err) {
    console.error(
      `[preview] failed for ${sourceRelativePath}:`,
      err instanceof Error ? err.message : err,
    );
    return null;
  }
}
