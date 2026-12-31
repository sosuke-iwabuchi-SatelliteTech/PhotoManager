#!/usr/bin/env sh
# PhotoManager 起動スクリプト（macOS / Linux）
# Docker を起動し、LAN 内からアクセスするための URL（http://<IP>）を表示します。

set -eu

SCRIPT_DIR="$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)"
cd "$SCRIPT_DIR"

detect_lan_ip() {
  if command -v ip >/dev/null 2>&1; then
    ip route get 1.1.1.1 2>/dev/null | awk '{for(i=1;i<=NF;i++) if($i=="src") {print $(i+1); exit}}'
    return
  fi

  if command -v ipconfig >/dev/null 2>&1; then
    for iface in en0 en1 en2; do
      ip="$(ipconfig getifaddr "$iface" 2>/dev/null || true)"
      if [ -n "$ip" ]; then
        printf '%s\n' "$ip"
        return
      fi
    done
  fi

  if command -v hostname >/dev/null 2>&1; then
    hostname -I 2>/dev/null | awk '{print $1}'
    return
  fi
}

PORT="80"
if [ -f ".env" ]; then
  env_port="$(grep -E '^PORT=[0-9]+' ".env" | head -n 1 | cut -d= -f2 || true)"
  if [ -n "$env_port" ]; then
    PORT="$env_port"
  fi
fi

printf "Docker コンテナを起動します...\n"
docker compose up -d

LAN_IP="$(detect_lan_ip || true)"
if [ "$PORT" = "80" ]; then
  SUFFIX=""
else
  SUFFIX=":$PORT"
fi

printf "\n起動完了！\n"
printf "  このPCから      : http://localhost%s\n" "$SUFFIX"
if [ -n "$LAN_IP" ]; then
  printf "  スマホ・他PCから: http://%s%s\n" "$LAN_IP" "$SUFFIX"
fi
printf "\n※ 外付けHDDを取り外す前は必ず 'docker compose down' を実行してください。\n"
