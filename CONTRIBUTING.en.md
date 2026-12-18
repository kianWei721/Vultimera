[简体中文](CONTRIBUTING.md) · **English**

# Contributing to Vultimera

We welcome bug fixes, tests, documentation improvements, and original example workflows. For a reproducible bug, [open an issue](https://github.com/kianWei721/Vultimera/issues/new/choose). If the issue could expose accounts, data, or credentials, follow the [security policy](SECURITY.en.md) to report it privately.

## Getting started

1. Fork the repository and follow the [quick start](README.en.md#quick-start) to set up an isolated development database.
2. Create a branch from the latest `main`. Keep each pull request focused on a single problem.
3. Reuse existing modules and test tools where possible. Before adding a dependency, public API, or database migration, open an issue describing the use case, compatibility implications, and migration cost.
4. Review `git diff --cached` before committing. Include only files relevant to the change.

## Code conventions

- Keep TypeScript strict. HTTP routes handle validation, authentication, and dispatch. Put business rules in the domain layer and database access in the data layer.
- Access tenant data through `withTenant`. Test access by the owning tenant, a different tenant, and a request with no tenant context.
- Process generation jobs asynchronously. Credit operations must be idempotent and release reserved credits when a job fails. Keep server-side prompts, credentials, and user contact details out of client responses and logs.
- When changing a sample workflow, check dependencies, step counts, and input slots. Only contribute code and assets you have permission to redistribute. Include any required third-party notices.
- When updating the README or contributor and security guides, check both language versions and their links.

## Testing a change

Run `pnpm check`, `pnpm build`, and `pnpm check:assets` in an isolated development environment. Include the results in the pull request and note anything you could not verify.

| Change | Additional checks |
| --- | --- |
| Web interface | Check desktop and mobile layouts, keyboard navigation, and reduced motion. Attach screenshots with personal data removed. |
| Permissions, tenant access, or credits | Run `pnpm test:credits` and `pnpm test:isolation` with the [HTTP checks enabled](README.en.md#local-tests). |
| Generation, assets, or registration | Run `pnpm test:e2e` with the web app, an isolated database, and Redis. Stop the standalone worker first. |
| External integrations | Simulate timeouts, failures, and retries. Keep live accounts out of CI. |

[CI](.github/workflows/ci.yml) starts with a fresh database. Use synthetic data throughout. Never include real user images, production data, or live delivery credentials in tests. The optional `pnpm verify:providers` command can incur charges.

By contributing, you confirm that you have the right to submit your changes under the project's [Apache-2.0 license](LICENSE).
