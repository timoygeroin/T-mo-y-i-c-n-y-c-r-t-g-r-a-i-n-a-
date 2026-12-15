# Security boundary hardening, 2026-12-15

## OAuth deployment prerequisite

Populate `MONDAYID_OAUTH_REDIRECT_ALLOWLIST` with a JSON array of **exact, canonical HTTPS callback URIs** obtained from the authorized client configuration. Do not use a prefix or wildcard. An absent, malformed or empty list now disables authorization and redemption; configure and verify the true client callback before deploying. Existing authorization codes for removed callbacks will be denied before durable redemption. Example is intentionally synthetic:

```json
["https://example.test/connector/oauth/callback"]
```

Dynamic registration is currently an experimental stateless helper, not a durable client registry. Exact global matching closes the prefix flaw but does not establish per-client redirect registration or production-compliant dynamic registration. Introduce an authoritative client registry (or delegate OAuth to an external IdP) before claiming that property. Existing owner approval, PKCE, audience pinning, default-deny MCP authorization and durable redemption remain intact.

## Computer execution boundary

The plain process executor now checks the physical working directory and avoids inheriting ambient credentials by default. It remains explicitly a CWD-bound process, not an OS sandbox. Only host-trusted code may call it; supplied explicit environment overrides are host-trusted configuration. A process may still access resources available to its operating-system user, and realpath alone cannot prevent concurrent filesystem replacement. Do not accept arbitrary untrusted requests through it. Deploy an isolated unprivileged sandbox worker with separate filesystem mounts (read-only base, only task directory writable), externally enforced CPU/memory/PID/time limits, no inherited credentials, deny-by-default network, and tests for child-process cleanup and filesystem boundary. This environment could not initialize the user-namespace sandbox (bwrap probe: Operation not permitted). No claim of OS isolation.

The native browser driver retains an unconditional Chromium sandbox disable flag and does not enforce all network egress. It still requires independent isolation/egress policy and a real browser acceptance run. Browser tests currently fail because the Chromium wrapper exists but its executable is missing.

No production rollout is implied.
