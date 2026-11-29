#!/usr/bin/env bash
# Prepara a VM (Ubuntu/Debian) uma única vez: Node 24, Caddy, usuário de serviço e systemd.
# Uso: sudo bash setup-vm.sh [dominio]
set -euo pipefail

DOMAIN="${1:-}"
APP_DIR=/opt/modux
DATA_DIR=/var/lib/modux

apt-get update -y
apt-get install -y curl ca-certificates gnupg debian-keyring debian-archive-keyring apt-transport-https ufw

# Node.js 24 LTS (traz node:sqlite estável)
if ! command -v node >/dev/null || [ "$(node -p 'process.versions.node.split(".")[0]')" -lt 22 ]; then
  curl -fsSL https://deb.nodesource.com/setup_24.x | bash -
  apt-get install -y nodejs
fi

# Caddy (HTTPS automático quando houver domínio)
if ! command -v caddy >/dev/null; then
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' > /etc/apt/sources.list.d/caddy-stable.list
  apt-get update -y && apt-get install -y caddy
fi

id modux >/dev/null 2>&1 || useradd --system --home "$DATA_DIR" --shell /usr/sbin/nologin modux
mkdir -p "$APP_DIR" "$DATA_DIR"
chown -R modux:modux "$DATA_DIR"

COOKIE_SECURE=0
SITE=":80"
if [ -n "$DOMAIN" ]; then SITE="$DOMAIN"; COOKIE_SECURE=1; fi

cat > /etc/systemd/system/modux.service <<EOF
[Unit]
Description=Modux Library
After=network.target

[Service]
User=modux
Group=modux
WorkingDirectory=$APP_DIR
Environment=NODE_ENV=production
Environment=PORT=3000
Environment=HOST=127.0.0.1
Environment=DATA_DIR=$DATA_DIR
Environment=TRUST_PROXY=1
Environment=COOKIE_SECURE=$COOKIE_SECURE
ExecStart=/usr/bin/node server/index.js
Restart=always
RestartSec=3
NoNewPrivileges=true
ProtectSystem=strict
ProtectHome=true
ReadWritePaths=$DATA_DIR
PrivateTmp=true

[Install]
WantedBy=multi-user.target
EOF

cat > /etc/caddy/Caddyfile <<EOF
$SITE {
  encode zstd gzip
  request_body {
    max_size 350MB
  }
  reverse_proxy 127.0.0.1:3000
}
EOF

ufw allow OpenSSH >/dev/null
ufw allow 80/tcp >/dev/null
ufw allow 443/tcp >/dev/null
ufw --force enable >/dev/null

systemctl daemon-reload
systemctl enable modux caddy >/dev/null
systemctl reload caddy || systemctl restart caddy
echo "VM pronta. Site: ${DOMAIN:-http://<ip>}"
