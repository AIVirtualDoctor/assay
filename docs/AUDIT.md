# QCAI audit

**Status: not run yet.** No finding, score or report below exists until the tables are filled in from the exported PDFs.

The audit uses the Contract Auditor at `dashboard.qorechain.io/audit`, with the same "Ethereum (EVM/Solidity)" setting
for both stages. The reports go in `docs/audit/`.

| Stage | Date (UTC) | Source commit | Report | Score | Risk level |
|---|---|---|---|---|---|
| 1 | pending | pending | `docs/audit/stage-1.pdf` (pending) | pending | pending |
| 2 | pending | pending | `docs/audit/stage-2.pdf` (pending) | pending | pending |

Audited source: `packages/registry/contracts/AssayRegistry.sol`. Stage 2 must cover the source that is deployed.

## Stage 1 findings

Each finding gets one outcome: a fix (commit), a test that covers it, or a reasoned false positive.

| # | Severity | Finding | Outcome | Fix or test |
|---|---|---|---|---|
| | | *pending stage 1* | | |

## Stage 2 result

*Pending.*

## Where the PQC precompiles are called

| Precompile | Call site | What it protects | Tests |
|---|---|---|---|
| `pqcKeyStatus` (`0x…0a02`) | `AssayRegistry._requireSignature` | Only a registered ML-DSA-87 key with proof of possession can authorise `attest`, `revoke` or `setVerifier` | `refuses an unregistered key`, `refuses a key without proof of possession`, `refuses the wrong algorithm`, `refuses a public key of the wrong length`, `fails closed when pqcKeyStatus is empty`, `... reverting`, `... short` |
| `pqcVerify` (`0x…0a01`) | `AssayRegistry._requireSignature` | The signature covers the prefixed digest of this exact action | `refuses a bad signature`, `refuses a signature from a different key`, `refuses a signature over the unprefixed digest`, `refuses a replayed signature`, `refuses a signature bound to other code`, `cannot reuse an attest signature as a revoke`, `fails closed when pqcVerify is empty`, `... reverting`, `... short`, `... long` |

Fuzz and invariant tests are in `packages/registry/test/solidity/AssayRegistry.t.sol`.

These tests use mock precompiles. The signing format is checked against the live `pqcVerify` by
`packages/registry/scripts/live-check.ts` (read-only `eth_call`).
