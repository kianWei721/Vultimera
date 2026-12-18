#!/usr/bin/env bash
# motoidea 私有化版本升级脚本（T28）：
#   1) 升级前自动备份（pg_dump --clean --if-exists + SHA256 + compose 目录 + .env + 镜像清单）
#   2) 解包新版本并导入离线镜像（若存在 images.tar）
#   3) 执行 Prisma 迁移 + RLS 刷新 + 工作流、模板与商城种子（失败自动回滚）
#   4) 重启服务并等待 /api/health 返回 ok:true
# 用法：sudo ./upgrade.sh /opt/motoidea motoidea-offline-1.1.0.tar.gz
set -euo pipefail

TARGET="${1:-/opt/motoidea}"
PKG="${2:?用法: ./upgrade.sh /opt/motoidea motoidea-offline-x.y.z.tar.gz}"
[ -d "$TARGET/compose" ] || { echo "错误：未找到 $TARGET/compose"; exit 1; }
[ -f "$PKG" ] || { echo "错误：升级包不存在：$PKG"; exit 1; }

if docker compose version >/dev/null 2>&1; then
  COMPOSE_CMD="docker compose"
elif command -v docker-compose >/dev/null 2>&1; then
  COMPOSE_CMD="docker-compose"
else
  echo "错误：缺少 docker compose"
  exit 1
fi

COMPOSE_ARGS="-f compose/docker-compose.yml --env-file .env"
STAMP="$(date +%Y%m%d-%H%M%S)"
BACKUP_DIR="$TARGET/backup/$STAMP"
PG_USER="${POSTGRES_USER:-moto}"
PG_DB="${POSTGRES_DB:-motoidea}"

echo "==> [1/6] 升级前备份至 $BACKUP_DIR"
mkdir -p "$BACKUP_DIR"
(
  cd "$TARGET"
  $COMPOSE_CMD $COMPOSE_ARGS exec -T postgres \
    pg_dump -U "$PG_USER" -d "$PG_DB" --clean --if-exists --no-owner --no-privileges \
    > "$BACKUP_DIR/db.sql"
  $COMPOSE_CMD $COMPOSE_ARGS images --format json > "$BACKUP_DIR/images.json" 2>/dev/null || true
)
[ -s "$BACKUP_DIR/db.sql" ] || { echo "错误：数据库备份文件为空，中止升级"; exit 2; }
sha256sum "$BACKUP_DIR/db.sql" > "$BACKUP_DIR/db.sql.sha256"
cp -r "$TARGET/compose" "$BACKUP_DIR/compose"
[ -f "$TARGET/.env" ] && cp "$TARGET/.env" "$BACKUP_DIR/.env"
echo "$STAMP" > "$TARGET/backup/LATEST_STAMP"

STAGE_DIR="$(mktemp -d)"
cleanup() { rm -rf "$STAGE_DIR"; }
trap cleanup EXIT

echo "==> [2/6] 解包新版本至临时目录"
tar -xzf "$PKG" -C "$STAGE_DIR" --strip-components=1

if [ -f "$STAGE_DIR/images.tar" ]; then
  echo "==> [3/6] 导入新版本离线镜像"
  docker load -i "$STAGE_DIR/images.tar"
else
  echo "==> [3/6] 未包含 images.tar，跳过镜像导入"
fi

echo "==> [4/6] 更新编排文件并执行数据库迁移 / RLS / 种子灌库"
echo "    模板和商城种子只补缺失项，保留已有数据"
[ -d "$STAGE_DIR/compose" ] && { rm -rf "$TARGET/compose" && cp -r "$STAGE_DIR/compose" "$TARGET/compose"; }
[ -f "$STAGE_DIR/rollback.sh" ] && cp "$STAGE_DIR/rollback.sh" "$TARGET/rollback.sh" && chmod +x "$TARGET/rollback.sh"

set +e
(
  cd "$TARGET"
  $COMPOSE_CMD $COMPOSE_ARGS run --rm web pnpm --filter @moto/db exec prisma migrate deploy || exit $?
  for step in db:rls seed:workflows seed:templates seed:store; do
    $COMPOSE_CMD $COMPOSE_ARGS run --rm web pnpm "$step" || {
      rc=$?
      echo "错误：$step 执行失败（exit=$rc）" >&2
      exit "$rc"
    }
  done
)
MIG_RC=$?
set -e

if [ "$MIG_RC" -ne 0 ]; then
  echo "错误：数据库初始化失败（exit=$MIG_RC），正在自动回滚至 $STAMP ..." >&2
  "$(dirname "$0")/rollback.sh" "$TARGET" "$STAMP"
  exit 3
fi

echo "==> [5/6] 滚动重启 web / worker"
( cd "$TARGET" && $COMPOSE_CMD $COMPOSE_ARGS up -d )

echo "==> [6/6] 验证升级后健康检查"
for _ in $(seq 1 60); do
  if curl -fsS http://127.0.0.1:3000/api/health | grep -q '"ok":true'; then
    echo "==> 升级完成！备份点：$STAMP（如需回滚执行：./rollback.sh $TARGET $STAMP）"
    exit 0
  fi
  sleep 2
done

echo "错误：升级后健康检查超时，请执行：./rollback.sh $TARGET $STAMP"
exit 4
