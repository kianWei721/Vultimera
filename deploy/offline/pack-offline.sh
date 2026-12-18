#!/usr/bin/env bash
# 构建私有化离线交付包（images.tar + compose + 脚本），输出目录不入 Git 仓库
# 用法：MOTO_VERSION=1.0.0 ./deploy/offline/pack-offline.sh [输出目录]
set -euo pipefail

VERSION="${MOTO_VERSION:-1.0.0}"
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
OUT="${1:-$ROOT/dist-offline}"
STAGE="$OUT/motoidea-offline-$VERSION"

mkdir -p "$STAGE/license"
echo "==> 构建 web / worker 镜像 (version=$VERSION)"
docker build -f "$ROOT/apps/web/Dockerfile" -t "motoidea/web:$VERSION" "$ROOT"
docker build -f "$ROOT/apps/worker/Dockerfile" -t "motoidea/worker:$VERSION" "$ROOT"

echo "==> 拉取基础镜像并打包 images.tar"
docker pull postgres:16-alpine
docker pull redis:7-alpine
docker save \
  "motoidea/web:$VERSION" \
  "motoidea/worker:$VERSION" \
  "postgres:16-alpine" \
  "redis:7-alpine" \
  -o "$STAGE/images.tar"

echo "==> 组装离线部署包"
cp -r "$ROOT/deploy/compose" "$STAGE/compose"
cp "$ROOT/deploy/offline/install.sh" "$STAGE/install.sh"
cp "$ROOT/deploy/offline/upgrade.sh" "$STAGE/upgrade.sh"
cp "$ROOT/deploy/offline/rollback.sh" "$STAGE/rollback.sh"
cp "$ROOT/README.md" "$ROOT/LICENSE" "$ROOT/NOTICE" "$STAGE/"
cp "$ROOT/.env.example" "$STAGE/.env.example"
chmod +x "$STAGE/install.sh" "$STAGE/upgrade.sh" "$STAGE/rollback.sh"

if [ -x "$ROOT/deploy/offline/license/verify" ]; then
  cp "$ROOT/deploy/offline/license/verify" "$STAGE/license/verify"
fi

echo "==> 压缩归档"
tar -czf "$OUT/motoidea-offline-$VERSION.tar.gz" -C "$OUT" "motoidea-offline-$VERSION"
echo "==> 交付包生成完毕: $OUT/motoidea-offline-$VERSION.tar.gz"
