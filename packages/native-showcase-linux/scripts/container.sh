#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
APP_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"
REPO_ROOT="$(cd "${APP_DIR}/../.." && pwd)"

CLI="${CONTAINER_CLI:-container}"
IMAGE="${SC_LINUX_IMAGE:-sc-native-linux}"
CONTAINER_NAME="${SC_LINUX_CONTAINER:-sc-native-linux-dev}"
DEPS_VOL="${SC_LINUX_DEPS_VOL:-sc-native-linux-deps}"
BUILD_VOL="${SC_LINUX_BUILD_VOL:-sc-native-linux-build}"

ensure_volumes() {
  if [ "${CLI}" = "container" ]; then
    "${CLI}" volume inspect "${DEPS_VOL}" >/dev/null 2>&1 || "${CLI}" volume create "${DEPS_VOL}" >/dev/null
    "${CLI}" volume inspect "${BUILD_VOL}" >/dev/null 2>&1 || "${CLI}" volume create "${BUILD_VOL}" >/dev/null
  fi
}

ensure_running() {
  ensure_volumes
  if "${CLI}" inspect "${CONTAINER_NAME}" >/dev/null 2>&1; then
    local state
    state="$("${CLI}" inspect "${CONTAINER_NAME}" 2>/dev/null | grep -ioE '"(state|status)"[[:space:]]*:[[:space:]]*"running"' | head -n 1 || true)"
    if [ -n "${state}" ]; then
      return 0
    fi
    "${CLI}" rm -f "${CONTAINER_NAME}" >/dev/null 2>&1 || true
  fi
  if [ "${CLI}" = "container" ]; then
    "${CLI}" run -d --name "${CONTAINER_NAME}" --arch amd64 --memory 4G --cpus 4 \
      --volume "${REPO_ROOT}:/workspace" \
      --volume "${DEPS_VOL}:/workspace/packages/native-showcase-linux/node_modules" \
      --volume "${BUILD_VOL}:/workspace/packages/native-showcase-linux/build" \
      "${IMAGE}" sleep infinity >/dev/null
  else
    "${CLI}" run -d --name "${CONTAINER_NAME}" --platform linux/amd64 \
      -v "${REPO_ROOT}:/workspace" \
      -v "${DEPS_VOL}:/workspace/packages/native-showcase-linux/node_modules" \
      -v "${BUILD_VOL}:/workspace/packages/native-showcase-linux/build" \
      "${IMAGE}" sleep infinity >/dev/null
  fi
}

cmd="${1:-help}"
shift || true

case "${cmd}" in
  build)
    if [ "${CLI}" = "container" ]; then
      "${CLI}" build --arch amd64 -t "${IMAGE}" -f "${APP_DIR}/container/Containerfile" "${APP_DIR}/container"
    else
      "${CLI}" build --platform linux/amd64 -t "${IMAGE}" -f "${APP_DIR}/container/Containerfile" "${APP_DIR}/container"
    fi
    ;;
  start)
    ensure_running
    echo "Container ${CONTAINER_NAME} is running."
    ;;
  stop)
    "${CLI}" rm -f "${CONTAINER_NAME}" >/dev/null 2>&1 || true
    echo "Container ${CONTAINER_NAME} stopped."
    ;;
  install)
    ensure_running
    "${CLI}" exec "${CONTAINER_NAME}" sh -lc '
      set -eu
      cd /workspace/packages/native-showcase-linux
      pnpm install --ignore-workspace --store-dir /opt/linux-deps/pnpm-store
      GTK_DIR="$(node -e "console.log(require(\"path\").dirname(require.resolve(\"@react-native-gtk/gtk/package.json\")))")"
      PREBUILT="$(node -e "console.log(require(\"path\").dirname(require.resolve(\"@react-native-gtk/host-linux-x64/package.json\", { paths: [process.argv[1]] })))" "${GTK_DIR}")"
      APP_PROJECT="${GTK_DIR}/host/app"
      rm -rf build/system/debug
      cmake -S "${APP_PROJECT}" -B build/system/debug -G Ninja \
        -DRNGTK_APP_DIR=/workspace/packages/native-showcase-linux \
        -DCMAKE_C_COMPILER=clang -DCMAKE_CXX_COMPILER=clang++ \
        -DCMAKE_BUILD_TYPE=Debug \
        -DRNGTK_APPLICATION_ID_SUFFIX=.Devel \
        -DRNGTK_PREBUILT_DIR="${PREBUILT}"
    '
    ;;
  exec)
    ensure_running
    "${CLI}" exec "${CONTAINER_NAME}" "$@"
    ;;
  drive)
    ensure_running
    "${CLI}" exec "${CONTAINER_NAME}" sh -lc '
      set -eu
      mkdir -p "${XDG_RUNTIME_DIR}"
      cd /workspace/packages/native-showcase-linux
      exec npx react-native drive-gtk "$@"
    ' -- "$@"
    ;;
  shell)
    ensure_running
    "${CLI}" exec -it "${CONTAINER_NAME}" bash
    ;;
  *)
    echo "Usage: $0 {build|start|stop|install|exec <cmd>|drive <args>|shell}"
    exit 1
    ;;
esac
