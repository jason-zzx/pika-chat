#!/usr/bin/env bash
# Runs an unpacked standalone server on a throwaway data directory.
# Usage: start-server.sh <serverDir> <port> <dataDir>
set -euo pipefail
mkdir -p "$3/files"
cd "$1"
exec env -i PATH="$PATH" HOME="$HOME" NODE_ENV=production HOSTNAME=0.0.0.0 PORT="$2" APP_URL="http://localhost:$2" \
  DATABASE_PATH="$3/pika-chat.db" FILE_STORAGE_DIR="$3/files" \
  BETTER_AUTH_SECRET="spike-bench-auth-secret-0123456789abcdef" \
  CREDENTIAL_ENCRYPTION_SECRET="spike-bench-cred-secret-0123456789abcdef" node server.js
