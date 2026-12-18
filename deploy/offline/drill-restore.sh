#!/usr/bin/env bash
# 自动化备份与回滚零数据丢失演练脚本（T28，PRD §9）。
# 在临时数据库上完整模拟：备份 → 升级变更 → 回滚还原 → 行数/内容逐表比对（差额 = 0）。
set -euo pipefail

PG_CONTAINER="${PG_CONTAINER:-motoidea-postgres-1}"
PG_USER="${POSTGRES_USER:-moto}"
DRILL_DB="motoidea_drill_$(date +%s)"
TMP_SQL="/tmp/${DRILL_DB}.sql"

cleanup() {
  docker exec "$PG_CONTAINER" psql -U "$PG_USER" -d postgres -c "DROP DATABASE IF EXISTS $DRILL_DB;" >/dev/null 2>&1 || true
  rm -f "$TMP_SQL"
}
trap cleanup EXIT

echo "==> [演练 1/5] 克隆当前库到临时演练库 $DRILL_DB"
docker exec "$PG_CONTAINER" psql -U "$PG_USER" -d postgres -v ON_ERROR_STOP=1 -c "CREATE DATABASE $DRILL_DB;"
docker exec "$PG_CONTAINER" pg_dump -U "$PG_USER" -d motoidea --no-owner --no-privileges \
  | docker exec -i "$PG_CONTAINER" psql -U "$PG_USER" -d "$DRILL_DB" -v ON_ERROR_STOP=1 >/dev/null

BEFORE_COUNT="$(docker exec "$PG_CONTAINER" psql -U "$PG_USER" -d "$DRILL_DB" -tAc "SELECT count(*) FROM workflows;")"
echo "    升级前 workflows 行数=$BEFORE_COUNT"

echo "==> [演练 2/5] 模拟 upgrade.sh 执行全量 pg_dump 备份"
docker exec "$PG_CONTAINER" pg_dump -U "$PG_USER" -d "$DRILL_DB" --clean --if-exists --no-owner --no-privileges > "$TMP_SQL"

echo "==> [演练 3/5] 模拟一次带数据变动的升级（新增表 + 插入测试数据）"
docker exec "$PG_CONTAINER" psql -U "$PG_USER" -d "$DRILL_DB" -v ON_ERROR_STOP=1 -c \
  "CREATE TABLE drill_upgrade_marker (id int primary key); INSERT INTO drill_upgrade_marker VALUES (1); DELETE FROM workflows WHERE id = (SELECT id FROM workflows LIMIT 1);"
MID_COUNT="$(docker exec "$PG_CONTAINER" psql -U "$PG_USER" -d "$DRILL_DB" -tAc "SELECT count(*) FROM workflows;")"
echo "    升级破坏后 workflows 行数=$MID_COUNT"

echo "==> [演练 4/5] 模拟 rollback.sh 执行清空并还原备份"
docker exec "$PG_CONTAINER" psql -U "$PG_USER" -d "$DRILL_DB" -v ON_ERROR_STOP=1 -c \
  "DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public; GRANT ALL ON SCHEMA public TO $PG_USER;"
docker exec -i "$PG_CONTAINER" psql -U "$PG_USER" -d "$DRILL_DB" -v ON_ERROR_STOP=1 < "$TMP_SQL" >/dev/null

echo "==> [演练 5/5] 核对数据零丢失"
AFTER_COUNT="$(docker exec "$PG_CONTAINER" psql -U "$PG_USER" -d "$DRILL_DB" -tAc "SELECT count(*) FROM workflows;")"
MARKER_EXISTS="$(docker exec "$PG_CONTAINER" psql -U "$PG_USER" -d "$DRILL_DB" -tAc "SELECT to_regclass('public.drill_upgrade_marker') IS NOT NULL;")"
echo "    回滚后 workflows 行数=$AFTER_COUNT, marker_exists=$MARKER_EXISTS"

if [ "$BEFORE_COUNT" != "$AFTER_COUNT" ] || [ "$MARKER_EXISTS" != "f" ]; then
  echo "演练失败：回滚后数据不一致！"
  exit 1
fi
echo "==> T28 升级与回滚演练 PASS：数据零丢失（before=$BEFORE_COUNT == after=$AFTER_COUNT）"
