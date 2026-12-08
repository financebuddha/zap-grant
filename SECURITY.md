# Security policy

`zap-grant` makes authorization decisions, so we treat vulnerabilities in it as high priority.

## Reporting a vulnerability

Please **do not** open a public issue, pull request or discussion for a security problem.

Report it privately through GitHub's private vulnerability reporting: open the repository's **Security** tab and choose
**Report a vulnerability** (<https://github.com/financebuddha/zap-grant/security/advisories/new>).

Include, where you can:

- the affected version or commit;
- the function, adapter or generated SQL involved;
- a minimal reproduction (schema, policy rows and the query or call that returns data it should not);
- the impact you expect (for example, rows or columns visible across orgs, or a write that bypasses a policy).

We aim to acknowledge a report within 5 business days and to agree a disclosure date with you once we have confirmed
the issue. We credit reporters in the advisory unless you ask us not to.

## Supported versions

| Version | Supported |
| --- | --- |
| 0.1.x | Yes |
| < 0.1 | No |

Until 1.0, only the latest minor release receives security fixes.

## Scope

In scope: the library source in this repository, the SQL it generates (row and column policies, user row policies,
masking views) and the migrations it ships.

Out of scope: the example app in `examples/` (a demo, not hardened for production), and vulnerabilities in your own
database configuration, such as running queries as a role that bypasses row-level security.
