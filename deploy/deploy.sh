#!/usr/bin/env bash
# Envia o código para a VM e reinicia o serviço. Rode da raiz do repo (Git Bash ou Linux).
# Uso: deploy/deploy.sh [user@host]
set -euo pipefail

TARGET="${1:-${MODUX_HOST:-hakor@147.15.47.157}}"
KEY="${MODUX_KEY:-$HOME/.ssh/modux_vm}"
SSH=(ssh -i "$KEY" -o StrictHostKeyChecking=accept-new "$TARGET")

tar --exclude=node_modules --exclude=data --exclude=.git --exclude=.claude -czf /tmp/modux-app.tgz .
scp -i "$KEY" /tmp/modux-app.tgz "$TARGET:/tmp/modux-app.tgz"
"${SSH[@]}" 'set -e
  sudo tar -xzf /tmp/modux-app.tgz -C /opt/modux
  cd /opt/modux && sudo npm ci --omit=dev --no-audit --no-fund >/dev/null 2>&1 || sudo npm install --omit=dev --no-audit --no-fund >/dev/null
  sudo systemctl restart modux
  sleep 1 && systemctl is-active modux'
echo "Deploy ok."
