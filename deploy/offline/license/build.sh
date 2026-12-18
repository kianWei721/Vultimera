#!/usr/bin/env bash
# 编译离线静态 License 验签二进制（需 Go 1.22+，构建时将公钥内嵌至二进制，不联网回调）
# 用法：LICENSE_PUBLIC_KEY_FILE=/path/to/public.pem ./build.sh
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
PUB_FILE="${LICENSE_PUBLIC_KEY_FILE:?请通过 LICENSE_PUBLIC_KEY_FILE 指定 RSA 公钥 PEM 路径}"
PUB_CONTENT="$(cat "$PUB_FILE")"

cd "$HERE"
CGO_ENABLED=0 GOOS=linux GOARCH=amd64 go build \
  -trimpath \
  -ldflags "-s -w -X 'main.embeddedPublicKeyPEM=$PUB_CONTENT'" \
  -o "$HERE/verify" \
  ./cmd/verify

echo "==> 已编译静态离线验签二进制: $HERE/verify"
