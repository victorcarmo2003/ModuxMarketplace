#!/usr/bin/env bash
# Deploy SEM root: Node em ~/.local/node, app em ~/modux/app, dados em ~/modux/data,
# serviço systemd de usuário (precisa de `loginctl enable-linger <user>` uma vez).
# Uso (Git Bash, da raiz do repo): deploy/deploy-user.sh [user@host] [porta]
set -euo pipefail

TARGET="${1:-${MODUX_HOST:-hakor@147.15.47.157}}"
PORT="${2:-${MODUX_PORT:-8080}}"
KEY="${MODUX_KEY:-$HOME/.ssh/modux_vm}"
SSH=(ssh -i "$KEY" -o StrictHostKeyChecking=accept-new "$TARGET")
TMP="$(mktemp -d)"

git archive --format=tar.gz -o "$TMP/app.tgz" HEAD
scp -i "$KEY" "$TMP/app.tgz" "$TARGET:/tmp/modux-app.tgz"
rm -rf "$TMP"

"${SSH[@]}" "PORT=$PORT bash -s" <<'REMOTE'
set -euo pipefail
export PATH="$HOME/.local/node/bin:$PATH"
mkdir -p ~/modux/app ~/modux/data ~/.config/systemd/user
# Substitui o código (dados ficam em ~/modux/data).
find ~/modux/app -mindepth 1 -maxdepth 1 ! -name node_modules -exec rm -rf {} +
tar -xzf /tmp/modux-app.tgz -C ~/modux/app && rm /tmp/modux-app.tgz
cd ~/modux/app && npm ci --omit=dev --no-audit --no-fund --loglevel=error

cat > ~/.config/systemd/user/modux.service <<EOF
[Unit]
Description=Modux Library
After=network-online.target

[Service]
WorkingDirectory=%h/modux/app
Environment=NODE_ENV=production
Environment=PORT=$PORT
Environment=HOST=0.0.0.0
Environment=DATA_DIR=%h/modux/data
Environment=COOKIE_SECURE=${COOKIE_SECURE:-0}
Environment=TRUST_PROXY=${TRUST_PROXY:-0}
ExecStart=%h/.local/node/bin/node server/index.js
Restart=always
RestartSec=3

[Install]
WantedBy=default.target
EOF
systemctl --user daemon-reload
systemctl --user enable modux >/dev/null 2>&1
systemctl --user restart modux
sleep 2
systemctl --user is-active modux
curl -fsS -o /dev/null -w "local http %{http_code}\n" "http://127.0.0.1:$PORT/robots.txt"
REMOTE
