**简体中文** · [English](README.en.md)

![Vultimera · A studio for AI image workflows](docs/cover.svg)

[![CI](https://github.com/kianWei721/Vultimera/actions/workflows/ci.yml/badge.svg)](https://github.com/kianWei721/Vultimera/actions/workflows/ci.yml)
[![License](https://img.shields.io/badge/License-Apache_2.0-5146bc)](LICENSE)
[![Node.js](https://img.shields.io/badge/Node.js-24-277551)](package.json)

# Vultimera · AI 影像工作台

把一次图像生成拆成可以逐步确认、替换参考图和回看结果的工作流。适合需要批量制作人像、商品和场景素材的团队，也适合研究多租户 AI 应用的开发者。

**Vultimera is a self-hosted studio for multi-step image generation.** Review each result, select the next reference, and trace an asset back to its workflow.

[快速开始](#快速开始) · [本地验收](#本地验收) · [服务配置](#服务配置) · [贡献指南](CONTRIBUTING.md) · [安全反馈](SECURITY.md)

![开源版登录页，带有动态光环、水珠和验证码登录入口](docs/login.webp)

## 一个工作流如何运行

以 [日光头像](packages/db/seed/workflow-steps.json) 为例，第一步用获得授权的参考图确定构图。确认后，第二步用选中的画面改变视角。第三步可以沿用上一步的结果，也可以手动替换参考图，最终输出侧光特写。

| 能力 | 实现 |
| --- | --- |
| 工作流 | 15 条示例、73 个步骤、16 套生成模板。按依赖解锁，记录步骤、来源和参考图 |
| 异步生成 | Web 提交任务，Redis 和 BullMQ 分发任务，Worker 适配模型服务并处理失败 |
| 账号和团队 | 密码、短信或邮件验证码，注册与找回密码，工作空间和成员权限 |
| 素材库 | 本地文件或 S3 兼容存储，收藏、下载和生成内容标识 |
| 积分 | 提交预扣，成功结算，失败解冻，按流水核对余额 |

示例数据覆盖人像、青瓷、建筑等摄影主题。商城默认留空，部署者可以自行添加有权分发的商品。仓库不提供模型权重、短信额度、商户凭据或预置登录账号。

## 快速开始

准备 Node.js 24、pnpm 9.12.0 和支持 `--wait` 的 Docker Compose v2。在**新的本地开发环境**执行以下命令。先确认终端里的 `DATABASE_URL` 和 `REDIS_URL` 没有指向已有服务。直接执行下方初始化命令，无需预先复制 `.env.example`。

```sh
git clone https://github.com/kianWei721/Vultimera.git
cd Vultimera
pnpm install --frozen-lockfile
pnpm setup:local
docker compose up -d --wait postgres redis
pnpm db:generate
pnpm db:init
pnpm dev:web
```

打开 [登录页](http://localhost:3000/login)，右上角可切换简体中文和英文。登录、注册和找回密码表单重新加载后默认显示中文。工作台和示例工作流目前主要使用中文。

无云服务凭据时可以预览登录、注册、找回密码和协议页面，并按下节运行模拟流程。真实注册需要已配置的验证码通道，短信仅支持中国大陆手机号。新账号还需生成权限和积分才能出图。接好模型后，在另一个终端执行 `pnpm dev:worker` 消费队列，或使用 `pnpm dev` 同时启动两个进程。

- `pnpm setup:local` 生成随机数据库口令和会话密钥，写入 Git 忽略的 `.env` 与 `packages/db/.env`。遇到已有配置会退出。更换数据库口令时须同步两份连接配置和数据库角色。
- PostgreSQL 16 和 Redis 7 仅在本机的 `55432`、`56379` 端口提供服务。默认文件目录为 `.local-uploads/`。
- `pnpm db:init` 执行迁移、行级安全策略和示例初始化，会写入目标数据库。先核对连接，勿指向现有业务库。停止开发服务后可用 `docker compose stop postgres redis` 保留数据。

## 本地验收

单元测试、类型、SQL 一致性、示例数据和素材预算均可用 `pnpm check` 检查。`pnpm build` 执行生产构建，构建后再运行 `pnpm check:assets` 可检查浏览器脚本体积。

要模拟一次完整的生成，保持上面的 Web 服务和独立测试库运行，**先停用独立 Worker**，在仓库根目录另开终端。测试会创建临时账号和账本数据，通过本地模拟器处理验证码邮件与生成结果，无需外部服务密钥。

```sh
pnpm test:credits
pnpm test:e2e
```

`pnpm test:isolation` 运行租户隔离测试。先将终端环境变量 `ISOLATION_BASE_URL` 设为 `http://127.0.0.1:3000` 可以包含 HTTP 用例。自定义 Web 端口时同步设置 `E2E_BASE_URL`。[CI 工作流](.github/workflows/ci.yml) 展示了完整顺序。

## 服务配置

下表适用于宿主机直接运行 Web 与 Worker。修改环境变量后重启相应进程。按需选择服务，真实请求可能计费。

| 需求 | 配置位置 | 关键变量 |
| --- | --- | --- |
| 阿里云号码认证 | `apps/web/.env.local` | `VERIFICATION_SMS_PROVIDER=aliyun`，`ALIYUN_PNVS_ACCESS_KEY_ID`、`ALIYUN_PNVS_ACCESS_KEY_SECRET`、`ALIYUN_PNVS_SIGN_NAME` |
| 腾讯云短信 | `apps/web/.env.local` | `VERIFICATION_SMS_PROVIDER=tencent`，`RECOVERY_TENCENT_SECRET_ID`、`RECOVERY_TENCENT_SECRET_KEY`、`RECOVERY_SMS_APP_ID`、`RECOVERY_SMS_SIGN` 和三个短信模板 ID |
| 腾讯云邮件 | `apps/web/.env.local` | 上述腾讯云密钥、`RECOVERY_EMAIL_FROM` 和三个邮件模板 ID |
| 模型 | `apps/worker/.env` | 按[适配器](apps/worker/src/providers/index.ts)设置服务密钥、模型和线路，确认账号有该模型权限 |
| 对象存储 | Web 和 Worker | `STORAGE_DRIVER=s3`，配置 `S3_ENDPOINT`、`S3_REGION`、`S3_BUCKET`、`S3_ACCESS_KEY_ID`、`S3_SECRET_ACCESS_KEY` |

阿里云适配器采用 `100001` 和 `100003` 模板，签名和模板需在服务账号可用。可参考[发送权限示例](deploy/aliyun-pnvs/send-only-policy.json)。腾讯云模板变量名由 `REGISTER_`、`LOGIN_`、`RECOVERY_` 分别加上 `SMS_TEMPLATE_ID` 或 `EMAIL_TEMPLATE_ID` 组成。仓库附带 [HTML 邮件示例](deploy/tencent-ses)，域名验证、模板审核与实际投递由部署者完成。

## 代码导航

| 路径 | 职责 |
| --- | --- |
| [apps/web](apps/web) | Next.js 15、React 19、工作台和 API |
| [apps/worker](apps/worker) | 队列消费者、模型适配与路由 |
| [packages/domain](packages/domain) | 工作流、积分、提示词等领域逻辑 |
| [packages/db](packages/db) | Prisma、PostgreSQL、租户隔离与示例数据 |
| [packages/shared](packages/shared) | 公共类型、错误码与界面文案 |
| [tests](tests) | 账本、隔离、端到端和负载测试 |
| [deploy](deploy) | Docker、Helm、离线部署脚本和可选服务配置 |

## 使用边界

当前版本面向开发与评估。本地数据库使用初始化账号，租户事务通过 `SET LOCAL ROLE app_rw` 执行。生产环境需单独规划数据库角色、最小权限、私有存储、网络隔离、备份和密钥管理。部署目录中的镜像名为本地构建示例，未提供预构建镜像。支付、外部模型和离线部署需按实际环境另行验收。

请仅处理获得使用授权的素材。生成人像用于创意预览，不能作为医疗诊断或效果证明。上线前请根据具体业务审阅站内协议和隐私文案。

## 贡献与许可

欢迎阅读 [贡献指南](CONTRIBUTING.md) 并提交改进。涉及账号、密钥或跨租户数据的问题请使用 [私密报告渠道](SECURITY.md)。

项目采用 [Apache License 2.0](LICENSE)，相关声明见 [NOTICE](NOTICE)。第三方依赖和外部服务各自适用其许可或服务条款。
