#!/bin/sh
# Cloud volumes (Fly /data, Render disks) are mounted root-owned at runtime, which a
# build-time chown cannot fix. Take ownership as root, then drop to the unprivileged
# `node` user for the actual server process.
set -e
DATA_PATH="${DATA_DIR:-/data}"
if [ "$(id -u)" = "0" ]; then
  mkdir -p "$DATA_PATH"
  chown -R node:node "$DATA_PATH"
  if command -v setpriv >/dev/null 2>&1; then
    exec setpriv --reuid=node --regid=node --init-groups -- "$@"
  fi
  exec su node -s /bin/sh -c 'exec "$0" "$@"' -- "$@"
fi
exec "$@"
