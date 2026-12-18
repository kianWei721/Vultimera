[简体中文](README.md) · **English**

![Vultimera · A studio for AI image workflows](docs/cover.svg)

[![CI](https://github.com/kianWei721/Vultimera/actions/workflows/ci.yml/badge.svg)](https://github.com/kianWei721/Vultimera/actions/workflows/ci.yml)
[![License](https://img.shields.io/badge/License-Apache_2.0-5146bc)](LICENSE)
[![Node.js](https://img.shields.io/badge/Node.js-24-277551)](package.json)

# Vultimera

Vultimera is a self-hosted studio for multi-step image generation. Teams can review each result, choose a reference for the next step, and trace a finished image back to the workflow that produced it.

[Quick start](#quick-start) · [Local tests](#local-tests) · [Service configuration](#service-configuration) · [Contributing](CONTRIBUTING.en.md) · [Security](SECURITY.en.md)

![Vultimera sign-in screen in English, with password and verification code options](docs/login.en.webp)

## How a workflow works

The [Daylight Portrait example](packages/db/seed/workflow-steps.json) starts with a reference image you have permission to use. Approve the composition, then use that result to render a different camera angle. For the final close-up, keep the previous result or supply a new reference to guide the side lighting.

| Feature | How it works |
| --- | --- |
| Workflows | 15 examples with 73 steps and 16 generation templates. Dependencies determine when a step unlocks. Each result retains its source and reference information. |
| Background jobs | The web app submits jobs to a BullMQ queue backed by Redis. A worker calls the model provider and handles failures. |
| Accounts and teams | Sign in with a password or a code sent by SMS or email. Manage workspace membership and permissions. |
| Asset library | Save files locally or in S3-compatible storage, mark favorites, and download images with AI content metadata. |
| Credits | Reserve credits on submission, settle the charge on success, and release the reservation on failure. Reconcile the balance against the ledger. |

The examples cover portraits, ceramics, architecture, and other photography subjects. The store starts empty. Add only products you have permission to distribute. You supply your own model access, messaging services, and merchant credentials.

## Quick start

Use Node.js 24, pnpm 9.12.0, and Docker Compose v2 with support for `--wait`. Start in a fresh development environment. Check that your shell does not point `DATABASE_URL` or `REDIS_URL` at an existing service. The initialization commands write to the target database. Run `pnpm setup:local` directly, without copying `.env.example` first.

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

Open [the sign-in page](http://localhost:3000/login) and choose **English** from the language menu in the upper right. The sign-in, registration, and password reset forms default to Simplified Chinese on a fresh page load. The terms, privacy policy, and AI guidelines also support English through `?lang=en`. The main workspace and sample workflows are primarily in Chinese.

You can preview the account pages and run the [local tests](#local-tests) without any cloud credentials. There is no default user account. To register through the UI, configure an SMS or email provider. Phone verification currently accepts mainland China numbers. Use email for other regions. New accounts need generation permissions and credits to create images.

Once you have configured a model provider, run `pnpm dev:worker` in a second terminal. You can also start both services together with `pnpm dev`.

### What the setup commands do

- `pnpm setup:local` generates a database password and a session secret. It writes shared settings to `.env` and the database URL to `packages/db/.env`. Git ignores both files. Setup stops if either file already exists. When rotating the database password, update the database role and both connection strings.
- Docker Compose exposes PostgreSQL 16 on `127.0.0.1:55432` and Redis 7 on `127.0.0.1:56379`. The default local upload directory is `.local-uploads/`.
- `pnpm db:init` applies migrations and row-level security policies, then loads the example data.
- To finish a session, stop the web and worker processes, then run `docker compose stop postgres redis`. This preserves the data for your next session.

## Local tests

Run `pnpm check` for type checks, unit tests, SQL consistency checks, example validation, and asset size checks. Run `pnpm build` followed by `pnpm check:assets` to check the production build and browser bundle sizes.

For integration tests, keep the web app and isolated PostgreSQL and Redis instances running. **Stop the standalone worker** so it cannot consume test jobs. Open another terminal in the repository root.

```sh
pnpm test:credits
pnpm test:e2e
```

The tests create temporary accounts and ledger entries. The end-to-end test simulates email delivery and model output locally.

Run `pnpm test:isolation` to check tenant boundaries. Set `ISOLATION_BASE_URL` to `http://127.0.0.1:3000` in your terminal to include the HTTP checks. If you use a different port, set both `ISOLATION_BASE_URL` and `E2E_BASE_URL` to the web app's local URL. The [CI workflow](.github/workflows/ci.yml) shows the full sequence.

## Service configuration

These settings apply when the web app and worker run directly on the host. Configure only the services you need and restart the affected process. Live requests may incur charges.

| Service | Configuration file | Settings |
| --- | --- | --- |
| Alibaba Cloud phone verification | `apps/web/.env.local` | `VERIFICATION_SMS_PROVIDER=aliyun`, `ALIYUN_PNVS_ACCESS_KEY_ID`, `ALIYUN_PNVS_ACCESS_KEY_SECRET`, `ALIYUN_PNVS_SIGN_NAME` |
| Tencent Cloud SMS | `apps/web/.env.local` | `VERIFICATION_SMS_PROVIDER=tencent`, `RECOVERY_TENCENT_SECRET_ID`, `RECOVERY_TENCENT_SECRET_KEY`, `RECOVERY_SMS_APP_ID`, `RECOVERY_SMS_SIGN` and three SMS template IDs |
| Tencent Cloud email | `apps/web/.env.local` | The same Tencent Cloud secret ID and key, `RECOVERY_EMAIL_FROM` and three email template IDs |
| Image generation | `apps/worker/.env` | Choose a [provider adapter](apps/worker/src/providers/index.ts), set its credentials and model, and confirm that your account has access to that model. |
| S3-compatible storage | Both processes | `STORAGE_DRIVER=s3`, `S3_ENDPOINT`, `S3_REGION`, `S3_BUCKET`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY` |

The Alibaba Cloud adapter uses template `100001` for registration and sign-in and `100003` for password recovery. Verify that your account can use the SMS signature and templates. See the [send-only permission policy](deploy/aliyun-pnvs/send-only-policy.json).

For Tencent Cloud, set the template IDs for each operation. The [sample HTML emails](deploy/tencent-ses) are in Chinese. You are responsible for domain verification, template approval, and delivery testing.

| Operation | SMS | Email |
| --- | --- | --- |
| Registration | `REGISTER_SMS_TEMPLATE_ID` | `REGISTER_EMAIL_TEMPLATE_ID` |
| Sign-in | `LOGIN_SMS_TEMPLATE_ID` | `LOGIN_EMAIL_TEMPLATE_ID` |
| Password recovery | `RECOVERY_SMS_TEMPLATE_ID` | `RECOVERY_EMAIL_TEMPLATE_ID` |

## Repository layout

| Directory | Contents |
| --- | --- |
| [apps/web](apps/web) | Next.js 15 and React 19 workspace, account pages, and API routes |
| [apps/worker](apps/worker) | Queue consumers, provider adapters, and model routing |
| [packages/domain](packages/domain) | Workflow, credit, and prompt logic |
| [packages/db](packages/db) | Prisma, PostgreSQL, tenant isolation, and example data |
| [packages/shared](packages/shared) | Shared types, error codes, and interface copy |
| [tests](tests) | Ledger, isolation, end-to-end, and load tests |
| [deploy](deploy) | Docker, Helm, offline deployment scripts, and optional service configuration |

## Before deployment

This version is intended for development and evaluation. The local setup uses the database initialization account. Tenant transactions switch roles with `SET LOCAL ROLE app_rw`. Before production use, review database privileges, private storage, network isolation, backups, and secret management. See the [security checklist](SECURITY.en.md#deployment-checklist).

The deployment examples reference locally built images. The repository does not ship prebuilt images. Validate payment processing, external model providers, and offline installation in your own environment.

Use only images you have permission to process. Generated portraits are creative previews and cannot establish a medical diagnosis or treatment outcome. Review the terms and privacy notices for your use case before launch.

## Contributing and license

Read the [contribution guide](CONTRIBUTING.en.md) to get started. Report security concerns through the [private reporting channel](SECURITY.en.md).

Vultimera is distributed under the [Apache License 2.0](LICENSE). See [NOTICE](NOTICE) for attribution. Third-party dependencies and services are subject to their own licenses and terms.
