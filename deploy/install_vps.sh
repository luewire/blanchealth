#!/usr/bin/env bash
set -euo pipefail

SRC_DIR="/home/vibeadmin/blanchealth-src"
APP_DIR="/opt/blanchealth"
ENV_DIR="/etc/blanchealth"
ENV_FILE="${ENV_DIR}/blanchealth.env"

if ! id -u blanchealth >/dev/null 2>&1; then
  useradd --system --no-create-home --shell /usr/sbin/nologin blanchealth
fi

install -d -m 755 "${APP_DIR}"
install -d -m 700 -o blanchealth -g blanchealth "${APP_DIR}/data"
install -m 755 -o root -g blanchealth "${SRC_DIR}/target/release/blanchealth" "${APP_DIR}/blanchealth"
install -m 644 "${SRC_DIR}/deploy/blanchealth.service" /etc/systemd/system/blanchealth.service

install -d -m 750 -o root -g blanchealth "${ENV_DIR}"
if [[ ! -f "${ENV_FILE}" ]]; then
  cat > "${ENV_FILE}" <<'EOF'
TELEGRAM_BOT_TOKEN=
ALLOWED_TELEGRAM_USERS=
GEMINI_API_KEY=
GEMINI_MODEL=gemini-3.5-flash-lite
DATABASE_PATH=/opt/blanchealth/data/blanchealth.db
CONVEX_SITE_URL=
BLANCHEALTH_WORKER_TOKEN=
BLANCHEALTH_MASTER_KEY=
BLANCHEALTH_ASYMMETRIC_PRIVATE_KEY_PATH=/opt/blanchealth/data/keys/blanchealth_asymmetric_key.pem
BLANCHEALTH_ASYMMETRIC_KEY_VERSION=1
EOF
  chown root:blanchealth "${ENV_FILE}"
  chmod 640 "${ENV_FILE}"
  echo "Created ${ENV_FILE}. Fill in TELEGRAM_BOT_TOKEN and GEMINI_API_KEY before starting the service."
else
  echo "Keeping existing ${ENV_FILE}."
fi

systemctl daemon-reload
echo "Installed BlancHealth binary and systemd unit."
