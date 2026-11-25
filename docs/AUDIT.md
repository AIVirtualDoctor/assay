# QCAI audit

**Status: stage 1 done (25 Nov 2026); stage 2 pending.** Every stage 1 finding is answered below. No change to the contract was needed, so the deployed source is the audited source.

The audit uses the Contract Auditor at `dashboard.qorechain.io/audit`, with the same "Ethereum (EVM/Solidity)" setting
for both stages. The reports go in `docs/audit/`.

| Stage | Date (UTC) | Source commit | Report | Score | Risk level |
|---|---|---|---|---|---|
| 1 | 2026-11-25, 10:38 UTC | `2e69702` (`AssayRegistry.sol` unchanged since deployment) | [`docs/audit/stage-1-2026-11-25.pdf`](audit/stage-1-2026-11-25.pdf) | 85/100 | Medium (4 findings) |
| 2 | pending | pending | `docs/audit/stage-2-<date>.pdf` (pending) | pending | pending |

Audited source: `packages/registry/contracts/AssayRegistry.sol`. Stage 2 must cover the source that is deployed.

## Stage 1 findings

Each finding gets one outcome: a fix (commit), a test that covers it, or a reasoned false positive.

| # | Severity | Finding | Outcome | Fix or test |
|---|---|---|---|---|
| 1 | High | "Missing ownership checks in critical functions" (reported at line 177; the verifier update is `setVerifier`, line 150) | False positive | `setVerifier` accepts a change only with the **owner's ML-DSA-87 signature** over `(chainId, registry, who, allowed, owner, nonce, deadline)`, checked on chain by `pqcKeyStatus` and `pqcVerify` (lines 154-155). That is the ownership check, and it is stronger than `msg.sender == owner`, which a stolen classical key would pass. Line 177 is `isAttested`, a view. Tests: `adds and removes a verifier with the owner's signature`, `refuses another key, a flipped flag, a replay and a zero address`, `a removed verifier can no longer attest`. |
| 2 | Medium | "Potential front-running in attest" (line 102) | False positive | Only a verifier may submit (line 108). The stored record is the publisher's signed content, so submitting a copied signature first gives the same result and no advantage. The nonce is part of the signed digest and is incremented in the same transaction; the signature check uses only `staticcall` (no state change, no re-entry) and any failure reverts the whole transaction, so moving the increment earlier changes nothing. Tests: `refuses a replayed signature`, `refuses a non-verifier caller`, `testFuzz_NonVerifierReverts`, `invariant_NoncesMatchSuccessfulActions`. |
| 3 | Low | "Unbounded array access in publisher list" (line 44; the list is `_publishers`, line 59) | Acknowledged, no change | A publisher is added at most once per target (line 121), and only through a verifier-submitted attestation signed by a registered, possession-proven ML-DSA-87 key. No on-chain code loops over the list; `publisherAt` reads one index. Listed under "Known limits" in the threat model. Tests: `does not list a publisher twice on re-attestation`, `invariant_PublisherListHasNoDuplicates`. |
| 4 | Info | "No ERC compliance required" | No action | The report confirms no standard is needed. |

## Stage 2 result

*Pending: a second run on the same source and setting, on a later UTC day.*

## Where the PQC precompiles are called

| Precompile | Call site | What it protects | Tests |
|---|---|---|---|
| `pqcKeyStatus` (`0x…0a02`) | `AssayRegistry._requireSignature` | Only a registered ML-DSA-87 key with proof of possession can authorise `attest`, `revoke` or `setVerifier` | `refuses an unregistered key`, `refuses a key without proof of possession`, `refuses the wrong algorithm`, `refuses a public key of the wrong length`, `fails closed when pqcKeyStatus is empty`, `... reverting`, `... short` |
| `pqcVerify` (`0x…0a01`) | `AssayRegistry._requireSignature` | The signature covers the prefixed digest of this exact action | `refuses a bad signature`, `refuses a signature from a different key`, `refuses a signature over the unprefixed digest`, `refuses a replayed signature`, `refuses a signature bound to other code`, `cannot reuse an attest signature as a revoke`, `fails closed when pqcVerify is empty`, `... reverting`, `... short`, `... long` |

Fuzz and invariant tests are in `packages/registry/test/solidity/AssayRegistry.t.sol`.

These tests use mock precompiles. The signing format is checked against the live `pqcVerify` by
`packages/registry/scripts/live-check.ts` (read-only `eth_call`).
