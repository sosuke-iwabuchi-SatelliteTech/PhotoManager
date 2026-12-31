"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";

const PAGE_SIZE = 40;
const MAX_ITEMS_IN_MEMORY = 100;

interface UserInfo {
  id: string;
  username: string;
  display_name: string;
  role: "admin" | "user";
}

interface AdminUserRow extends UserInfo {
  media_count: number;
  created_at: string;
}

interface MediaItem {
  id: string;
  user_id: string;
  username: string;
  display_name: string;
  original_filename: string;
  media_type: "image" | "video";
  file_size: number;
  captured_at: string | null;
  captured_source: string;
  latitude?: number | null;
  longitude?: number | null;
  altitude?: number | null;
  camera_make?: string | null;
  camera_model?: string | null;
  lens_model?: string | null;
  iso?: number | null;
  f_number?: number | null;
  exposure_time?: string | null;
  focal_length?: number | null;
  is_favorite: number;
}

function formatMonthLabel(ym: string) {
  const [y, m] = ym.split("-");
  return `${y}年${Number(m)}月`;
}

function formatDate(iso: string | null | undefined, withSeconds = false) {
  if (!iso) return "-";
  return new Date(iso).toLocaleString("ja-JP", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    ...(withSeconds ? { second: "2-digit" } : {}),
  });
}

function formatCapturedAt(iso: string | null | undefined, withSeconds = false) {
  if (!iso) return "撮影日不明";
  return formatDate(iso, withSeconds);
}

function formatBytes(bytes: number) {
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export default function GalleryPage() {
  const router = useRouter();
  const [user, setUser] = useState<UserInfo | null>(null);
  const [allUsers, setAllUsers] = useState<AdminUserRow[]>([]);
  const [selectedUserId, setSelectedUserId] = useState<string>("");
  const [favoriteOnly, setFavoriteOnly] = useState(false);
  const [mediaType, setMediaType] = useState<"all" | "image" | "video">("all");
  const [selectedYm, setSelectedYm] = useState<string>("");
  const [availableMonths, setAvailableMonths] = useState<string[]>([]);
  const [unknownCount, setUnknownCount] = useState(0);
  const [items, setItems] = useState<MediaItem[]>([]);
  const [total, setTotal] = useState(0);
  const [windowStart, setWindowStart] = useState(0);
  const [summary, setSummary] = useState<{
    latest_captured_at: string | null;
    latest_created_at: string | null;
    last_synced_at: string | null;
  }>({
    latest_captured_at: null,
    latest_created_at: null,
    last_synced_at: null,
  });
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [loadingPrev, setLoadingPrev] = useState(false);
  const [active, setActive] = useState<MediaItem | null>(null);
  const sentinelRef = useRef<HTMLDivElement | null>(null);
  const topSentinelRef = useRef<HTMLDivElement | null>(null);
  const windowStartRef = useRef(0);
  const windowEndRef = useRef(0);
  const busyRef = useRef(false);

  const hasMore = windowEndRef.current < total;
  const hasPrev = windowStart > 0;

  useEffect(() => {
    fetch("/api/v1/auth/me")
      .then((r) => r.json())
      .then(async (data) => {
        if (!data.user) {
          router.replace("/login");
          return;
        }
        setUser(data.user);
        setSelectedUserId(data.user.role === "admin" ? "all" : data.user.id);
        if (data.user.role === "admin") {
          const res = await fetch("/api/v1/admin/users");
          if (res.ok) {
            const uData = await res.json();
            setAllUsers(uData.users || []);
          }
        }
      });
  }, [router]);

  const loadMedia = useCallback(
    async (direction: "reset" | "down" | "up" = "reset") => {
      if (!selectedUserId) return;
      if (direction !== "reset" && busyRef.current) return;
      busyRef.current = true;

      if (direction === "reset") {
        setLoading(true);
        windowStartRef.current = 0;
        windowEndRef.current = 0;
        setWindowStart(0);
      } else if (direction === "down") {
        setLoadingMore(true);
      } else {
        setLoadingPrev(true);
      }

      try {
        let reqOffset = 0;
        let reqLimit = PAGE_SIZE;

        if (direction === "down") {
          reqOffset = windowEndRef.current;
        } else if (direction === "up") {
          reqOffset = Math.max(0, windowStartRef.current - PAGE_SIZE);
          reqLimit = windowStartRef.current - reqOffset;
          if (reqLimit <= 0) return;
        }

        const qs = new URLSearchParams({
          user_id: selectedUserId,
          limit: String(reqLimit),
          offset: String(reqOffset),
        });
        if (favoriteOnly) qs.set("favorite", "true");
        if (mediaType !== "all") qs.set("type", mediaType);
        if (selectedYm) qs.set("ym", selectedYm);

        const res = await fetch(`/api/v1/media?${qs.toString()}`);
        if (!res.ok) return;
        const data = await res.json();
        const fetched: MediaItem[] = data.items || [];
        const totalCount: number = data.total || 0;

        setTotal(totalCount);
        if (data.summary) setSummary(data.summary);
        if (Array.isArray(data.months)) setAvailableMonths(data.months);
        if (typeof data.unknown_count === "number") setUnknownCount(data.unknown_count);

        if (direction === "reset") {
          setItems(fetched);
          windowStartRef.current = 0;
          windowEndRef.current = fetched.length;
          setWindowStart(0);
        } else if (direction === "down") {
          if (fetched.length === 0) return;
          setItems((prev) => {
            const seen = new Set(prev.map((m) => m.id));
            const uniqueNew = fetched.filter((m) => !seen.has(m.id));
            let merged = [...prev, ...uniqueNew];
            let nextStart = windowStartRef.current;
            if (merged.length > MAX_ITEMS_IN_MEMORY) {
              const dropCount = merged.length - MAX_ITEMS_IN_MEMORY;
              merged = merged.slice(dropCount);
              nextStart += dropCount;
            }
            windowStartRef.current = nextStart;
            windowEndRef.current = nextStart + merged.length;
            setWindowStart(nextStart);
            return merged;
          });
        } else {
          if (fetched.length === 0) return;
          setItems((prev) => {
            const seen = new Set(prev.map((m) => m.id));
            const uniquePrev = fetched.filter((m) => !seen.has(m.id));
            let merged = [...uniquePrev, ...prev];
            if (merged.length > MAX_ITEMS_IN_MEMORY) {
              merged = merged.slice(0, MAX_ITEMS_IN_MEMORY);
            }
            windowStartRef.current = reqOffset;
            windowEndRef.current = reqOffset + merged.length;
            setWindowStart(reqOffset);
            return merged;
          });
        }
      } finally {
        busyRef.current = false;
        if (direction === "reset") {
          setLoading(false);
        } else if (direction === "down") {
          setLoadingMore(false);
        } else {
          setLoadingPrev(false);
        }
      }
    },
    [selectedUserId, favoriteOnly, mediaType, selectedYm],
  );

  useEffect(() => {
    void loadMedia("reset");
  }, [loadMedia]);

  useEffect(() => {
    const el = sentinelRef.current;
    if (!el || !hasMore || loading || loadingMore || loadingPrev) return;

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) {
          void loadMedia("down");
        }
      },
      { rootMargin: "400px" },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [hasMore, loading, loadingMore, loadingPrev, loadMedia]);

  useEffect(() => {
    const el = topSentinelRef.current;
    if (!el || !hasPrev || loading || loadingMore || loadingPrev) return;

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) {
          void loadMedia("up");
        }
      },
      { rootMargin: "200px" },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [hasPrev, loading, loadingMore, loadingPrev, loadMedia]);

  async function toggleFavorite(item: MediaItem) {
    const nextVal = item.is_favorite !== 1;
    const res = await fetch(`/api/v1/media/${item.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ is_favorite: nextVal }),
    });
    if (!res.ok) return;

    setItems((prev) =>
      prev.map((m) =>
        m.id === item.id ? { ...m, is_favorite: nextVal ? 1 : 0 } : m,
      ),
    );
    if (active?.id === item.id) {
      setActive({ ...active, is_favorite: nextVal ? 1 : 0 });
    }
  }

  const activeIndex = active ? items.findIndex((m) => m.id === active.id) : -1;
  const canGoPrev = activeIndex > 0;
  const canGoNext = activeIndex >= 0 && activeIndex < items.length - 1;

  const goPrev = useCallback(() => {
    if (activeIndex > 0) {
      setActive(items[activeIndex - 1]);
    }
  }, [activeIndex, items]);

  const goNext = useCallback(() => {
    if (activeIndex >= 0 && activeIndex < items.length - 1) {
      setActive(items[activeIndex + 1]);
    }
  }, [activeIndex, items]);

  useEffect(() => {
    if (!active) return;

    function handleKeyDown(e: KeyboardEvent) {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT")
      ) {
        return;
      }

      if (e.key === "Escape") {
        e.preventDefault();
        setActive(null);
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        goPrev();
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        goNext();
      }
    }

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [active, goPrev, goNext]);

  async function handleLogout() {
    await fetch("/api/v1/auth/logout", { method: "POST" });
    router.replace("/login");
  }

  if (!user) {
    return (
      <div className="auth-wrap">
        <div className="muted">読み込み中...</div>
      </div>
    );
  }

  return (
    <>
      <header className="topbar">
        <div className="brand">PhotoManager</div>
        <div className="nav-group">
          <span className="muted">
            {user.display_name}（{user.role === "admin" ? "管理者" : "ユーザー"}）
          </span>
          <Link href="/settings" className="btn">
            設定・トークン
          </Link>
          <button className="btn" onClick={handleLogout}>
            ログアウト
          </button>
        </div>
      </header>

      <main className="container">
        <div className="filters">
          {user.role === "admin" && (
            <select
              className="inline"
              value={selectedUserId}
              onChange={(e) => setSelectedUserId(e.target.value)}
            >
              <option value="all">全ユーザー</option>
              {allUsers.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.display_name} ({u.username}) - {u.media_count}件
                </option>
              ))}
            </select>
          )}

          <select
            className="inline"
            value={mediaType}
            onChange={(e) =>
              setMediaType(e.target.value as "all" | "image" | "video")
            }
          >
            <option value="all">すべて</option>
            <option value="image">写真のみ</option>
            <option value="video">動画のみ</option>
          </select>

          <select
            className="inline"
            value={selectedYm}
            onChange={(e) => setSelectedYm(e.target.value)}
            aria-label="撮影年月で絞り込み"
          >
            <option value="">全期間</option>
            {availableMonths.map((ym) => (
              <option key={ym} value={ym}>
                {formatMonthLabel(ym)}
              </option>
            ))}
            {unknownCount > 0 && (
              <option value="unknown">撮影日不明 ({unknownCount}件)</option>
            )}
          </select>

          <button
            className={`btn ${favoriteOnly ? "btn-primary" : ""}`}
            onClick={() => setFavoriteOnly((v) => !v)}
          >
            ★ お気に入りのみ
          </button>

          <button className="btn" onClick={() => void loadMedia("reset")}>
            更新
          </button>

          <span className="muted" style={{ marginLeft: "auto", fontSize: 13 }}>
            {summary.latest_created_at && (
              <span title={summary.latest_created_at}>
                最終更新: {formatDate(summary.latest_created_at, true)} ・{" "}
              </span>
            )}
            {summary.latest_captured_at && (
              <span title={summary.latest_captured_at}>
                最新撮影: {formatDate(summary.latest_captured_at, true)} ・{" "}
              </span>
            )}
            {total} 件
          </span>
        </div>

        {loading ? (
          <div className="empty">読み込み中...</div>
        ) : items.length === 0 ? (
          <div className="empty">
            <p style={{ marginTop: 0 }}>まだ写真・動画がありません。</p>
            <p className="muted">
              <Link href="/settings">設定・トークン</Link> から端末用 API トークンを発行し、
              iOS ショートカット等から送信してください。
            </p>
          </div>
        ) : (
          <>
            {hasPrev && (
              <div
                ref={topSentinelRef}
                style={{ textAlign: "center", padding: "12px 0" }}
              >
                {loadingPrev ? (
                  <span className="muted">前の画像を読み込み中...</span>
                ) : (
                  <button className="btn" onClick={() => void loadMedia("up")}>
                    前の画像を読み込む（先頭まで残り {windowStart} 件）
                  </button>
                )}
              </div>
            )}

            <div className="grid">
              {items.map((item) => (
                <div
                  key={item.id}
                  className="tile"
                  onClick={() => setActive(item)}
                  title={`${item.original_filename} (${formatCapturedAt(item.captured_at)})`}
                >
                  <img
                    src={`/api/v1/media/${item.id}/thumbnail`}
                    alt={item.original_filename}
                    loading="lazy"
                    decoding="async"
                  />
                  {item.media_type === "video" && (
                    <span className="tile-badge">VIDEO</span>
                  )}
                  {item.is_favorite === 1 && <span className="tile-fav">★</span>}
                </div>
              ))}
            </div>

            <div
              ref={sentinelRef}
              style={{ textAlign: "center", padding: "20px 0" }}
            >
              {loadingMore && <span className="muted">読み込み中...</span>}
              {!loadingMore && hasMore && (
                <button className="btn" onClick={() => void loadMedia("down")}>
                  さらに読み込む（残り {Math.max(total - (windowStart + items.length), 0)} 件）
                </button>
              )}
              {!hasMore && total > PAGE_SIZE && (
                <span className="muted">
                  全 {total} 件中 {windowStart + 1}〜{windowStart + items.length} 件を表示中（最大 {MAX_ITEMS_IN_MEMORY} 件保持）
                </span>
              )}
            </div>
          </>
        )}
      </main>

      {active && (
        <div className="modal-backdrop" onClick={() => setActive(null)}>
          <div className="modal-content" onClick={(e) => e.stopPropagation()}>
            <div style={{ position: "relative" }}>
              {active.media_type === "video" ? (
                <video
                  src={`/api/v1/media/${active.id}/file`}
                  controls
                  autoPlay
                />
              ) : (
                <img
                  src={`/api/v1/media/${active.id}/file?preview=1`}
                  alt={active.original_filename}
                />
              )}
              {canGoPrev && (
                <button
                  type="button"
                  aria-label="前の写真"
                  onClick={goPrev}
                  style={{
                    position: "absolute",
                    left: 12,
                    top: "50%",
                    transform: "translateY(-50%)",
                    background: "rgba(0,0,0,0.55)",
                    color: "#fff",
                    border: "none",
                    borderRadius: "50%",
                    width: 44,
                    height: 44,
                    fontSize: 22,
                    cursor: "pointer",
                  }}
                >
                  ‹
                </button>
              )}
              {canGoNext && (
                <button
                  type="button"
                  aria-label="次の写真"
                  onClick={goNext}
                  style={{
                    position: "absolute",
                    right: 12,
                    top: "50%",
                    transform: "translateY(-50%)",
                    background: "rgba(0,0,0,0.55)",
                    color: "#fff",
                    border: "none",
                    borderRadius: "50%",
                    width: 44,
                    height: 44,
                    fontSize: 22,
                    cursor: "pointer",
                  }}
                >
                  ›
                </button>
              )}
            </div>
            <div className="modal-meta">
              <div>
                <div>
                  <strong>{active.original_filename}</strong> ・{" "}
                  {formatCapturedAt(active.captured_at, true)} ・ {formatBytes(active.file_size)}
                  {user.role === "admin" && ` ・ ${active.display_name}`}
                </div>
                {(active.camera_model ||
                  active.f_number ||
                  active.exposure_time ||
                  active.iso ||
                  active.focal_length ||
                  (active.latitude != null && active.longitude != null)) && (
                  <div className="muted" style={{ fontSize: 12, marginTop: 4 }}>
                    {[
                      active.camera_model,
                      active.f_number ? `f/${active.f_number}` : null,
                      active.exposure_time ? `${active.exposure_time}s` : null,
                      active.iso ? `ISO ${active.iso}` : null,
                      active.focal_length ? `${active.focal_length}mm` : null,
                    ]
                      .filter(Boolean)
                      .join(" ・ ")}
                    {active.latitude != null && active.longitude != null && (
                      <>
                        {active.camera_model ||
                        active.f_number ||
                        active.exposure_time ||
                        active.iso ||
                        active.focal_length
                          ? " ・ "
                          : ""}
                        <a
                          href={`https://www.google.com/maps?q=${active.latitude},${active.longitude}`}
                          target="_blank"
                          rel="noopener noreferrer"
                        >
                          📍 {active.latitude.toFixed(5)}, {active.longitude.toFixed(5)}
                        </a>
                      </>
                    )}
                  </div>
                )}
              </div>
              <div className="nav-group">
                <button
                  type="button"
                  className="btn"
                  onClick={goPrev}
                  disabled={!canGoPrev}
                  title="前の写真 (←)"
                >
                  ← 前へ
                </button>
                <button
                  type="button"
                  className="btn"
                  onClick={goNext}
                  disabled={!canGoNext}
                  title="次の写真 (→)"
                >
                  次へ →
                </button>
                <a
                  className="btn"
                  href={`/api/v1/media/${active.id}/file`}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  原本
                </a>
                <button
                  className={`btn ${active.is_favorite === 1 ? "btn-primary" : ""}`}
                  onClick={() => void toggleFavorite(active)}
                >
                  {active.is_favorite === 1 ? "★ お気に入り解除" : "☆ お気に入り"}
                </button>
                <button
                  className="btn"
                  onClick={() => setActive(null)}
                  title="閉じる (Esc)"
                >
                  閉じる
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
