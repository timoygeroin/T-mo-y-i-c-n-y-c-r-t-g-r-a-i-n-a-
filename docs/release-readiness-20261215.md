# MondayID release candidate — 2026-12-15

Base: `511d61289e556d83dfaf364a886528083f4ba1d4`. All 374 tracked blobs were independently matched to the current Git tree before edits. This is a hardening candidate for the existing product, not a replacement runtime.

## Verified strengths

- Event-sourced Worldline with revision and causal lineage, reconciliation and explicit verification contracts.
- Production alias currently points to a READY deployment of the base commit; the public MCP, discovery, health and bounded boot readbacks responded. Boot imported seven trusted-stream events and fulfilled the bounded host proof.
- Host adapters separate planning, capability availability and verified execution; the UI includes encrypted portable archives and per-thread local drafts.

## Changes and scope

- Worldline copies event payload/evidence and rejects inconsistent duplicate event IDs; snapshot replay is idempotent and rejects a changed snapshot under the same identity.
- Snapshot reads now require HTTPS without credentials in the URL, refuse redirects, constrain request limits, time and streamed response size, and do not expose rejected payloads.
- OAuth HTTPS callback allowlist uses exact matches instead of prefix fallback; revoked callback invalidates code redemption. This is global allowlisting, not per-client DCR.
- Workspace executor validates resolved cwd and reduces inherited environment. This does **not** sandbox arbitrary commands.
- Local file journal uses a persistent SQLite sidecar lock, atomic JSON replacement and fsync; tested with parallel processes and killed lock-holder. Requires local filesystem, supported Node 22+ node:sqlite, upgraded writers; not a distributed journal or exactly-once effect protocol.
- Command receipt verification rejects vacuous or malformed acceptance criteria. It does not make arbitrary caller-controlled readback independent.
- Root UI detects stale local data before a save; Surface 02 invalidates proof after changed goal criteria. Local-storage guard is not atomic cross-tab CAS.
- Health reports liveness and configuration separately from actual dependency readiness; no new network I/O introduced in health.

## Mandatory promotion gates (not met at candidate creation)

1. Configure exact, verified, currently registered OAuth callback URLs for all intended clients in `MONDAYID_OAUTH_REDIRECT_ALLOWLIST`; the variable was absent in production metadata. Exercise authenticated OAuth in a preview before promotion. Never publish secrets in source or logs.
2. Run the four Chromium-dependent tests on a provisioned browser host; do not waive failing tests. Confirm supported Node version and SQLite locking on actual target.
3. Demonstrate genuine OS-isolated execution with minimal secrets and host-owned egress policy. Do not expose arbitrary interpreter commands to untrusted clients until this is proven.
4. Demonstrate independent, authorization-bound Worldline writer/readback and replay protection on an approved synthetic target; transport guards do not provide cryptographic attestation. Keep sharedWrite unverified until that proof.
5. Use a transactional shared persistence mechanism for serverless/multi-host deployment; the local journal is not currently wired to a production API. Prove cross-device sync and conflict handling separately from local UI.
6. Verify native iPhone and actual model runtime; current server status explicitly reports standalone model execution disabled and general executor unavailable.
7. Run CI from this candidate and ensure exact source SHA is the deployed preview; production promotion only after independent readback, owner/client acceptance and a proven rollback path.
8. Harden production log retention, alerting, dependency monitoring and endpoint latency measurement. Empty short-window logs alone do not prove healthy traffic.

The changes are intended for review and testing on a separate branch; main and production remain unchanged.

## Integrated test record

Node 24.24.0; 706 core tests: 702 passed, four failed because the installed Chromium wrapper points at a missing binary. No other failures on the integrated rerun. The previous unchanged baseline was 675 passed / 4 failed (679 total). The crash test was corrected to read through another journal instance while a write is pending; it now verifies the independent reader rather than waiting on its own write queue.

Additional execution finding: two independent WorklessRuntimeV2 workers can resume one job and invoke a provider twice. The local journal lock serializes storage only, not external effects. Require durable job claim/lease, fencing and provider idempotency with reconciliation before treating the local worker as exactly-once.

Companion agent-receipts is a separate repository, not imported by the current main runtime. Its hardened candidate passed 24/24 tests; integration remains pending.
