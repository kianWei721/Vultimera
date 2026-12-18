#!/usr/bin/env bash
# PostgreSQL 每日全量备份脚本（PRD §9：每日全量 + 保留最近 N 天 + SHA256 校验）
# 建议加入 crontab：0 3 * * * /opt/motoidea/backup.sh /opt/motoidea 14
set -euo pipefail

TARGET="${1:-/opt/motoidea}"
KEEP_DAYS="${2:-14}"
STAMP="$(date +%Y%m%d-%H%M%S)"
OUT_DIR="$TARGET/backup/daily-$STAMP"
PG_USER="${POSTGRES_USER:-moto}"
PG_DB="${POSTGRES_DB:-motoidea}"

mkdir -p "$OUT_DIR"
(
  cd "$TARGET"
  docker compose -f compose/docker-compose.yml --env-file .env exec -T postgres \
    pg_dump -U "$PG_USER" -d "$PG_DB" --clean --if-exists --no-owner --no-privileges \
    > "$OUT_DIR/db.sql"
)
sha256sum "$OUT_DIR/db.sql" > "$OUT_DIR/db.sql.sha256"

# 清理超出保留天数的历史每日备份
find "$TARGET/backup" -maxdepth 1 -type d -name "daily-*" -mtime +"$KEEP_DAYS" -exec rm -rf {} + 2>/dev/null || true
echo "==> 每日备份完成：$OUT_DIR/db.sql"
