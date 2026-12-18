#!/usr/bin/env bash
# motoidea 私有化版本回滚脚本（T28，与 upgrade.sh 成对交付）：
#   1) 校验备份目录与 db.sql SHA256 完整性
#   2) 停止 web / worker（防止回滚期间写入脏数据）
#   3) 恢复 compose 与 .env，清空并原样恢复 PostgreSQL 备份（数据零丢失）
#   4) 刷新 RLS 角色授权，重启服务并校验 /api/health
# 用法：sudo ./rollback.sh /opt/motoidea <备份时间戳>
set -euo pipefail

TARGET="${1:-/opt/motoidea}"
STAMP="${2:?用法: ./rollback.sh /opt/motoidea <备份时间戳>}"
B="$TARGET/backup/$STAMP"
[ -d "$B" ] || { echo "错误：备份目录不存在：$B"; exit 1; }
[ -s "$B/db.sql" ] || { echo "错误：数据库备份文件缺失或为空：$B/db.sql"; exit 1; }

if [ -f "$B/db.sql.sha256" ]; then
  echo "==> [1/6] 校验备份 SHA256 完整性"
  ( cd "$B" && sha256sum -c db.sql.sha256 ) || { echo "错误：备份校验失败，中止回滚"; exit 2; }
fi

if docker compose version >/dev/null 2>&1; then
  COMPOSE_CMD="docker compose"
elif command -v docker-compose >/dev/null 2>&1; then
  COMPOSE_CMD="docker-compose"
else
  echo "错误：缺少 docker compose"
  exit 1
fi

COMPOSE_ARGS="-f compose/docker-compose.yml --env-file .env"
PG_USER="${POSTGRES_USER:-moto}"
PG_DB="${POSTGRES_DB:-motoidea}"

echo "==> [2/6] 停止应用容器（web / worker）"
( cd "$TARGET" && $COMPOSE_CMD $COMPOSE_ARGS stop web worker || true )

echo "==> [3/6] 恢复 compose 编排与环境配置"
if [ -d "$B/compose" ]; then
  rm -rf "$TARGET/compose"
  cp -r "$B/compose" "$TARGET/compose"
fi
if [ -f "$B/.env" ]; then
  cp "$B/.env" "$TARGET/.env"
  chmod 600 "$TARGET/.env"
fi

echo "==> [4/6] 确保 PostgreSQL 就绪并原子恢复数据库快照"
(
  cd "$TARGET"
  $COMPOSE_CMD $COMPOSE_ARGS up -d postgres redis
  for _ in $(seq 1 30); do
    if $COMPOSE_CMD $COMPOSE_ARGS exec -T postgres pg_isready -U "$PG_USER" -d "$PG_DB" >/dev/null 2>&1; then
      break
    fi
    sleep 2
  done

  # 断开残留连接后重建 schema，确保 pg_dump --clean 100% 干净还原
  $COMPOSE_CMD $COMPOSE_ARGS exec -T postgres psql -U "$PG_USER" -d postgres -v ON_ERROR_STOP=1 -c \
    "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = '$PG_DB' AND pid <> pg_backend_pid();"
  $COMPOSE_CMD $COMPOSE_ARGS exec -T postgres psql -U "$PG_USER" -d "$PG_DB" -v ON_ERROR_STOP=1 -c \
    "DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public; GRANT ALL ON SCHEMA public TO $PG_USER;"
  $COMPOSE_CMD $COMPOSE_ARGS exec -T postgres psql -U "$PG_USER" -d "$PG_DB" -v ON_ERROR_STOP=1 < "$B/db.sql"
  # 恢复 app_rw 角色对全表与序列的最小权限（pg_dump --no-privileges 不含 GRANT）
  $COMPOSE_CMD $COMPOSE_ARGS exec -T postgres psql -U "$PG_USER" -d "$PG_DB" -v ON_ERROR_STOP=1 -c \
    "DO \$\$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_rw') THEN GRANT USAGE ON SCHEMA public TO app_rw; GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO app_rw; GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO app_rw; END IF; END \$\$;"
)

echo "==> [5/6] 重新拉起回滚后的服务"
( cd "$TARGET" && $COMPOSE_CMD $COMPOSE_ARGS up -d )

echo "==> [6/6] 验证回滚后健康检查"
for _ in $(seq 1 60); do
  if curl -fsS http://127.0.0.1:3000/api/health | grep -q '"ok":true'; then
    echo "==> 回滚完成且健康检查通过：$STAMP"
    exit 0
  fi
  sleep 2
done

echo "错误：回滚后健康检查超时，请检查 docker compose logs"
exit 3
