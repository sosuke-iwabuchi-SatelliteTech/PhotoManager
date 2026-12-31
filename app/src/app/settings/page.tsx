"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";

interface UserInfo {
  id: string;
  username: string;
  display_name: string;
  role: "admin" | "user";
}

interface TokenRow {
  id: string;
  device_name: string;
  token_prefix: string;
  last_synced_at: string | null;
  sync_cursor: string | null;
  last_used_at: string | null;
  revoked_at: string | null;
  created_at: string;
}

interface AdminUserRow extends UserInfo {
  media_count: number;
  created_at: string;
}

function formatDate(iso: string | null) {
  if (!iso) return "-";
  return new Date(iso).toLocaleString("ja-JP", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

function isoToLocalInput(iso: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(
    d.getHours(),
  )}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

function localInputToIso(val: string): string | null {
  if (!val.trim()) return null;
  const d = new Date(val);
  if (Number.isNaN(d.getTime())) return null;
  return d.toISOString();
}

export default function SettingsPage() {
  const router = useRouter();
  const [user, setUser] = useState<UserInfo | null>(null);
  const [tokens, setTokens] = useState<TokenRow[]>([]);
  const [deviceName, setDeviceName] = useState("");
  const [newPlainToken, setNewPlainToken] = useState<string | null>(null);
  const [tokenError, setTokenError] = useState<string | null>(null);
  const [editingTokenId, setEditingTokenId] = useState<string | null>(null);
  const [editLastSynced, setEditLastSynced] = useState("");
  const [editSyncCursor, setEditSyncCursor] = useState("");
  const [editMessage, setEditMessage] = useState<string | null>(null);

  const [adminUsers, setAdminUsers] = useState<AdminUserRow[]>([]);
  const [newUsername, setNewUsername] = useState("");
  const [newDisplayName, setNewDisplayName] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [newRole, setNewRole] = useState<"user" | "admin">("user");
  const [userError, setUserError] = useState<string | null>(null);
  const [userSuccess, setUserSuccess] = useState<string | null>(null);

  const loadTokens = useCallback(async () => {
    const res = await fetch("/api/v1/tokens");
    if (res.ok) {
      const data = await res.json();
      setTokens(data.tokens || []);
    }
  }, []);

  const loadAdminUsers = useCallback(async () => {
    const res = await fetch("/api/v1/admin/users");
    if (res.ok) {
      const data = await res.json();
      setAdminUsers(data.users || []);
    }
  }, []);

  useEffect(() => {
    fetch("/api/v1/auth/me")
      .then((r) => r.json())
      .then((data) => {
        if (!data.user) {
          router.replace("/login");
          return;
        }
        setUser(data.user);
        void loadTokens();
        if (data.user.role === "admin") {
          void loadAdminUsers();
        }
      });
  }, [router, loadTokens, loadAdminUsers]);

  async function handleCreateToken(e: React.FormEvent) {
    e.preventDefault();
    setTokenError(null);
    setNewPlainToken(null);
    const res = await fetch("/api/v1/tokens", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ device_name: deviceName }),
    });
    const data = await res.json();
    if (!res.ok) {
      setTokenError(data.message || "トークンの発行に失敗しました。");
      return;
    }
    setNewPlainToken(data.token.plain_token);
    setDeviceName("");
    void loadTokens();
  }

  async function handleRevokeToken(id: string) {
    const res = await fetch(`/api/v1/tokens/${id}`, { method: "DELETE" });
    if (res.ok) {
      void loadTokens();
    }
  }

  function startEditToken(t: TokenRow) {
    setTokenError(null);
    setEditMessage(null);
    setEditingTokenId(t.id);
    setEditLastSynced(isoToLocalInput(t.last_synced_at));
    setEditSyncCursor(isoToLocalInput(t.sync_cursor));
  }

  async function handleSaveTokenDates(e: React.FormEvent) {
    e.preventDefault();
    if (!editingTokenId) return;
    setTokenError(null);
    setEditMessage(null);

    const res = await fetch(`/api/v1/tokens/${editingTokenId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        last_synced_at: editLastSynced ? localInputToIso(editLastSynced) : null,
        sync_cursor: editSyncCursor ? localInputToIso(editSyncCursor) : null,
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      setTokenError(data.message || "日時の更新に失敗しました。");
      return;
    }
    setEditMessage("同期日時・カーソルを更新しました。");
    setEditingTokenId(null);
    void loadTokens();
  }

  async function handleCreateUser(e: React.FormEvent) {
    e.preventDefault();
    setUserError(null);
    setUserSuccess(null);
    const res = await fetch("/api/v1/admin/users", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        username: newUsername,
        display_name: newDisplayName || newUsername,
        password: newPassword,
        role: newRole,
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      setUserError(data.message || "ユーザーの作成に失敗しました。");
      return;
    }
    setUserSuccess(`ユーザー「${data.user.username}」を作成しました。`);
    setNewUsername("");
    setNewDisplayName("");
    setNewPassword("");
    setNewRole("user");
    void loadAdminUsers();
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
        <Link href="/" className="brand" style={{ textDecoration: "none" }}>
          PhotoManager
        </Link>
        <div className="nav-group">
          <Link href="/" className="btn">
            ギャラリーへ戻る
          </Link>
        </div>
      </header>

      <main className="container">
        <section className="card">
          <h2>スマホ送信用 API トークン</h2>
          <p className="muted" style={{ marginTop: 0 }}>
            iOS ショートカットや Android アプリの <code>Authorization: Bearer ...</code> に設定します。{" "}
            <a href="/ios-shortcut-manual.html" target="_blank" rel="noopener noreferrer">
              iOS ショートカット設定マニュアルを開く ↗
            </a>
          </p>

          {tokenError && <div className="error-box">{tokenError}</div>}
          {editMessage && <div className="success-box">{editMessage}</div>}
          {newPlainToken && (
            <div className="success-box">
              トークンを発行しました。<strong>再表示されないため、今すぐコピーして保存してください。</strong>
              <span className="token-value">{newPlainToken}</span>
            </div>
          )}

          <form onSubmit={handleCreateToken} className="row-inline" style={{ marginBottom: 16 }}>
            <div className="field" style={{ marginBottom: 0 }}>
              <label htmlFor="deviceName">端末名</label>
              <input
                id="deviceName"
                type="text"
                value={deviceName}
                onChange={(e) => setDeviceName(e.target.value)}
                placeholder="iPhone 15 Pro"
                required
              />
            </div>
            <button type="submit" className="btn btn-primary" style={{ height: 38 }}>
              トークン発行
            </button>
          </form>

          <table className="table">
            <thead>
              <tr>
                <th>端末名</th>
                <th>先頭ID</th>
                <th>最終同期日時</th>
                <th>カーソル</th>
                <th>API最終利用</th>
                <th>状態</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {tokens.length === 0 ? (
                <tr>
                  <td colSpan={7} className="muted">
                    トークンはまだ発行されていません。
                  </td>
                </tr>
              ) : (
                tokens.map((t) => (
                  <tr key={t.id}>
                    <td>{t.device_name}</td>
                    <td>
                      <code>{t.token_prefix}...</code>
                    </td>
                    <td title={t.last_synced_at || ""}>{formatDate(t.last_synced_at)}</td>
                    <td title={t.sync_cursor || ""}>{formatDate(t.sync_cursor)}</td>
                    <td title={t.last_used_at || ""}>{formatDate(t.last_used_at)}</td>
                    <td>{t.revoked_at ? "失効" : "有効"}</td>
                    <td>
                      <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                        <button
                          type="button"
                          className="btn"
                          onClick={() => startEditToken(t)}
                        >
                          日時編集
                        </button>
                        {!t.revoked_at && (
                          <button
                            type="button"
                            className="btn btn-danger"
                            onClick={() => void handleRevokeToken(t.id)}
                          >
                            失効
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>

          {editingTokenId && (
            <form
              onSubmit={handleSaveTokenDates}
              style={{
                marginTop: 16,
                padding: 14,
                border: "1px solid var(--border, #2e3440)",
                borderRadius: 10,
              }}
            >
              <div style={{ fontWeight: 600, marginBottom: 10 }}>
                同期日時・カーソルを編集（ローカル時刻）
              </div>
              <div className="row-inline" style={{ alignItems: "flex-end", flexWrap: "wrap" }}>
                <div className="field" style={{ marginBottom: 0 }}>
                  <label htmlFor="editLastSynced">最終同期日時 (last_synced_at)</label>
                  <div style={{ display: "flex", gap: 6 }}>
                    <input
                      id="editLastSynced"
                      type="datetime-local"
                      step="1"
                      value={editLastSynced}
                      onChange={(e) => setEditLastSynced(e.target.value)}
                    />
                    <button
                      type="button"
                      className="btn"
                      onClick={() => setEditLastSynced("")}
                    >
                      クリア
                    </button>
                  </div>
                </div>
                <div className="field" style={{ marginBottom: 0 }}>
                  <label htmlFor="editSyncCursor">カーソル (sync_cursor)</label>
                  <div style={{ display: "flex", gap: 6 }}>
                    <input
                      id="editSyncCursor"
                      type="datetime-local"
                      step="1"
                      value={editSyncCursor}
                      onChange={(e) => setEditSyncCursor(e.target.value)}
                    />
                    <button
                      type="button"
                      className="btn"
                      onClick={() => setEditSyncCursor("")}
                    >
                      クリア
                    </button>
                  </div>
                </div>
                <button type="submit" className="btn btn-primary" style={{ height: 38 }}>
                  保存
                </button>
                <button
                  type="button"
                  className="btn"
                  style={{ height: 38 }}
                  onClick={() => setEditingTokenId(null)}
                >
                  キャンセル
                </button>
              </div>
              <p className="muted" style={{ fontSize: 12, marginBottom: 0, marginTop: 8 }}>
                ※ <code>last_synced_at</code> はアップロード実行時刻、<code>sync_cursor</code> は撮影日時ベースのカーソルです。
              </p>
            </form>
          )}
        </section>

        {user.role === "admin" && (
          <section className="card">
            <h2>ユーザー管理（管理者のみ）</h2>
            {userError && <div className="error-box">{userError}</div>}
            {userSuccess && <div className="success-box">{userSuccess}</div>}

            <form onSubmit={handleCreateUser} className="row-inline" style={{ marginBottom: 16 }}>
              <div className="field" style={{ marginBottom: 0 }}>
                <label htmlFor="nu">ユーザー名</label>
                <input
                  id="nu"
                  type="text"
                  value={newUsername}
                  onChange={(e) => setNewUsername(e.target.value)}
                  placeholder="hanako"
                  required
                />
              </div>
              <div className="field" style={{ marginBottom: 0 }}>
                <label htmlFor="nd">表示名</label>
                <input
                  id="nd"
                  type="text"
                  value={newDisplayName}
                  onChange={(e) => setNewDisplayName(e.target.value)}
                  placeholder="花子"
                />
              </div>
              <div className="field" style={{ marginBottom: 0 }}>
                <label htmlFor="np">パスワード（8文字以上）</label>
                <input
                  id="np"
                  type="password"
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  required
                />
              </div>
              <div className="field" style={{ marginBottom: 0 }}>
                <label htmlFor="nr">権限</label>
                <select
                  id="nr"
                  value={newRole}
                  onChange={(e) => setNewRole(e.target.value as "user" | "admin")}
                >
                  <option value="user">一般ユーザー</option>
                  <option value="admin">管理者</option>
                </select>
              </div>
              <button type="submit" className="btn btn-primary" style={{ height: 38 }}>
                ユーザー追加
              </button>
            </form>

            <table className="table">
              <thead>
                <tr>
                  <th>ユーザー名</th>
                  <th>表示名</th>
                  <th>権限</th>
                  <th>保存件数</th>
                  <th>作成日</th>
                </tr>
              </thead>
              <tbody>
                {adminUsers.map((u) => (
                  <tr key={u.id}>
                    <td>{u.username}</td>
                    <td>{u.display_name}</td>
                    <td>{u.role === "admin" ? "管理者" : "一般"}</td>
                    <td>{u.media_count} 件</td>
                    <td>{formatDate(u.created_at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        )}
      </main>
    </>
  );
}
