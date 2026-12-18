#!/usr/bin/env bash
# motoidea 私有化离线一键安装脚本（无外网可跑；兼容 CentOS 7 / Ubuntu 22 / 麒麟 V10）
# 用法：sudo ./install.sh /opt/motoidea
set -euo pipefail

TARGET="${1:-/opt/motoidea}"
HERE="$(cd "$(dirname "$0")" && pwd)"
COMPOSE_SRC="$HERE/../compose"
[ -d "$HERE/compose" ] && COMPOSE_SRC="$HERE/compose"

echo "==> [1/7] 检测宿主机环境与目录: $TARGET"
if [ -f /etc/os-release ]; then
  # shellcheck disable=SC1091
  . /etc/os-release
  echo "    OS: ${PRETTY_NAME:-unknown}"
fi
mkdir -p "$TARGET" "$TARGET/backup"

echo "==> [2/7] 检查容器运行时"
command -v docker >/dev/null 2>&1 || { echo "错误：缺少 docker，请先离线安装 Docker Engine"; exit 1; }
if docker compose version >/dev/null 2>&1; then
  COMPOSE_CMD="docker compose"
elif command -v docker-compose >/dev/null 2>&1; then
  COMPOSE_CMD="docker-compose"
else
  echo "错误：缺少 docker compose v2（或 docker-compose）"
  exit 1
fi

echo "==> [3/7] 导入离线镜像"
if [ -f "$HERE/images.tar" ]; then
  docker load -i "$HERE/images.tar"
else
  echo "    提示：未找到 $HERE/images.tar，将直接使用本机已有镜像"
fi

echo "==> [4/7] 拷贝编排配置与初始化 .env"
cp -r "$COMPOSE_SRC" "$TARGET/"
ENV_SRC="$HERE/.env.example"
[ ! -f "$ENV_SRC" ] && [ -f "$HERE/../../.env.example" ] && ENV_SRC="$HERE/../../.env.example"
if [ ! -f "$TARGET/.env" ] && [ -f "$ENV_SRC" ]; then
  (umask 077; cp "$ENV_SRC" "$TARGET/.env")
fi

# 仅补齐首次安装模板中的空字段，保留已有数据库口令和会话密钥。
for key in SESSION_SECRET POSTGRES_PASSWORD; do
  if grep -Eq "^$key=(CHANGE_ME_32_BYTES_RANDOM)?$" "$TARGET/.env"; then
    value="$(od -An -N32 -tx1 /dev/urandom | tr -d ' \n')"
    (umask 077; sed "s|^$key=.*|$key=$value|" "$TARGET/.env" > "$TARGET/.env.tmp")
    mv "$TARGET/.env.tmp" "$TARGET/.env"
  fi
done

if [ ! -f "$TARGET/license.lic" ] && [ -f "$HERE/license/license.lic" ]; then
  cp "$HERE/license/license.lic" "$TARGET/license.lic"
fi
[ ! -f "$TARGET/license.lic" ] && touch "$TARGET/license.lic"

echo "==> [5/7] 离线校验 License"
if [ -x "$HERE/license/verify" ]; then
  "$HERE/license/verify" --file "$TARGET/license.lic" || {
    echo "错误：License 离线校验失败，终止安装"
    exit 2
  }
elif [ -f "$HERE/license/verify.mjs" ] && command -v node >/dev/null 2>&1 && [ -s "$TARGET/license.lic" ]; then
  node "$HERE/license/verify.mjs" --file "$TARGET/license.lic" || {
    echo "错误：License 离线校验失败，终止安装"
    exit 2
  }
fi

echo "==> [6/7] 启动基础设施并执行数据库迁移 / RLS / 种子灌库"
(
  cd "$TARGET"
  $COMPOSE_CMD -f compose/docker-compose.yml --env-file .env up -d postgres redis
  for _ in $(seq 1 30); do
    if $COMPOSE_CMD -f compose/docker-compose.yml --env-file .env exec -T postgres pg_isready -U moto -d motoidea >/dev/null 2>&1; then
      break
    fi
    sleep 2
  done
  $COMPOSE_CMD -f compose/docker-compose.yml --env-file .env run --rm web pnpm --filter @moto/db exec prisma migrate deploy
  for step in db:rls seed:workflows seed:templates seed:store; do
    $COMPOSE_CMD -f compose/docker-compose.yml --env-file .env run --rm web pnpm "$step" || {
      echo "错误：$step 执行失败，终止安装" >&2
      exit 3
    }
  done
  $COMPOSE_CMD -f compose/docker-compose.yml --env-file .env up -d
)

echo "==> [7/7] 等待应用健康检查"
for _ in $(seq 1 60); do
  if curl -fsS http://127.0.0.1:3000/api/health | grep -q '"ok":true'; then
    echo "==> 安装完成！访问地址：http://127.0.0.1:3000"
    exit 0
  fi
  sleep 2
done

echo "错误：健康检查超时，请执行 docker compose logs web 查看日志"
exit 3
