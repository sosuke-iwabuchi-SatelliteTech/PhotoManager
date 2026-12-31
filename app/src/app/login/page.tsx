"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";

export default function LoginPage() {
  const router = useRouter();
  const [checking, setChecking] = useState(true);
  const [needsSetup, setNeedsSetup] = useState(false);
  const [username, setUsername] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    fetch("/api/v1/auth/me")
      .then((r) => r.json())
      .then((data) => {
        if (data.user) {
          router.replace("/");
          return;
        }
        setNeedsSetup(Boolean(data.needs_setup));
      })
      .finally(() => setChecking(false));
  }, [router]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);

    try {
      const endpoint = needsSetup ? "/api/v1/auth/setup" : "/api/v1/auth/login";
      const payload = needsSetup
        ? { username, display_name: displayName || username, password }
        : { username, password };

      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.message || "認証に失敗しました。");
        return;
      }
      router.replace("/");
      router.refresh();
    } catch {
      setError("通信エラーが発生しました。");
    } finally {
      setSubmitting(false);
    }
  }

  if (checking) {
    return (
      <div className="auth-wrap">
        <div className="muted">読み込み中...</div>
      </div>
    );
  }

  return (
    <div className="auth-wrap">
      <div className="auth-card">
        <h1>PhotoManager</h1>
        <p className="muted" style={{ marginTop: 0, marginBottom: 20 }}>
          {needsSetup
            ? "初回セットアップ: 管理者アカウントを作成してください。"
            : "アカウントでログインして写真・動画を管理します。"}
        </p>

        {error && <div className="error-box">{error}</div>}

        <form onSubmit={handleSubmit}>
          <div className="field">
            <label htmlFor="username">ユーザー名（半角英数字）</label>
            <input
              id="username"
              type="text"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              placeholder="admin"
              required
              autoFocus
            />
          </div>

          {needsSetup && (
            <div className="field">
              <label htmlFor="displayName">表示名</label>
              <input
                id="displayName"
                type="text"
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                placeholder="管理者"
              />
            </div>
          )}

          <div className="field">
            <label htmlFor="password">パスワード</label>
            <input
              id="password"
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder={needsSetup ? "8文字以上" : ""}
              required
            />
          </div>

          <button
            className="btn btn-primary btn-block"
            type="submit"
            disabled={submitting}
          >
            {submitting
              ? "処理中..."
              : needsSetup
                ? "管理者を作成して開始"
                : "ログイン"}
          </button>
        </form>
      </div>
    </div>
  );
}
