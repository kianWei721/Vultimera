[简体中文](SECURITY.md) · **English**

# Security policy

## Report a vulnerability

[Send a private vulnerability report on GitHub](https://github.com/kianWei721/Vultimera/security/advisories/new). If the form is unavailable, [open an issue](https://github.com/kianWei721/Vultimera/issues) asking only for a private contact channel. Keep vulnerability details out of public issues, comments, and pull requests.

Include the affected commit, test environment, expected behavior, impact, and minimal steps to reproduce the problem with synthetic data. Remove tokens, connection strings, verification codes, phone numbers, medical information, and original images.

Test only in isolated environments that you control and have permission to assess. If you encounter a real credential, stop using it and notify the owner so they can revoke or rotate it.

## Supported versions

Maintenance focuses on `main`. There is no guaranteed security update schedule for older releases. Please report issues such as cross-tenant data exposure, missing authorization checks, reusable verification codes, invalid download signatures being accepted, or duplicate charges.

## Deployment checklist

- Separate testing, staging, and production resources. Use `pnpm setup:local` only for local development. Keep the generated connection settings out of production.
- Separate privileges for migrations, data initialization, and runtime access. Confirm that runtime connections support role switching and that global identity queries work with the assigned privileges. After enabling row-level security, run the [tenant isolation tests with HTTP checks](README.en.md#local-tests).
- Give each process only the credentials it needs. Limit SMS permissions and spending. Review container environments, proxy configuration, and logs for cookies, signed URLs, SMS query parameters, and verification codes.
- Configure HTTPS, rate limits, private object storage, and tested backups. Restrict outbound connections and remote image domains. Review model providers' data retention policies before exposing the service publicly.
- Obtain permission before collecting images. Define who can access them, how long they are retained, and how they are deleted. Keep real user data out of public reports and support tickets.
