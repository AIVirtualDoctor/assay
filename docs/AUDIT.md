# QCAI audit

**Status: both stages done (25 and 26 Nov 2026).** Every finding is answered below. No change to the contract was needed, so the deployed source is the audited source in both stages.

The audit uses the Contract Auditor at `dashboard.qorechain.io/audit`, with the same "Ethereum (EVM/Solidity)" setting
for both stages. The reports go in `docs/audit/`.

| Stage | Date (UTC) | Source commit | Report | Score | Risk level |
|---|---|---|---|---|---|
| 1 | 2026-11-25, 10:38 UTC | `2e69702` (`AssayRegistry.sol` unchanged since deployment) | [`docs/audit/stage-1-2026-11-25.pdf`](audit/stage-1-2026-11-25.pdf) | 85/100 | Medium (4 findings) |
| 2 | 2026-11-26, 12:04 UTC | `2e69702` (same source, as deployed) | [`docs/audit/stage-2-2026-11-26.pdf`](audit/stage-2-2026-11-26.pdf) | 82/100 | Medium (4 findings) |

Audited source: `packages/registry/contracts/AssayRegistry.sol`, the source that is deployed (`pnpm judge` reports an exact match with the code on chain).

## Stage 1 findings

Each finding gets one outcome: a fix (commit), a test that covers it, or a reasoned false positive.

| # | Severity | Finding | Outcome | Fix or test |
|---|---|---|---|---|
| 1 | High | "Missing ownership checks in critical functions" (reported at line 177; the verifier update is `setVerifier`, line 150) | False positive | `setVerifier` accepts a change only with the **owner's ML-DSA-87 signature** over `(chainId, registry, who, allowed, owner, nonce, deadline)`, checked on chain by `pqcKeyStatus` and `pqcVerify` (lines 154-155). That is the ownership check, and it is stronger than `msg.sender == owner`, which a stolen classical key would pass. Line 177 is the last line of `isAttested` (lines 175-177), a view. Tests: `adds and removes a verifier with the owner's signature`, `refuses another key, a flipped flag, a replay and a zero address`, `a removed verifier can no longer attest`. |
| 2 | Medium | "Potential front-running in attest" (line 102) | False positive | Only a verifier may submit (line 108). The stored record is the publisher's signed content, so submitting a copied signature first gives the same result and no advantage. The nonce is part of the signed digest and is incremented in the same transaction; the signature check uses only `staticcall` (no state change, no re-entry) and any failure reverts the whole transaction, so moving the increment earlier changes nothing. Tests: `refuses a replayed signature`, `refuses a non-verifier caller`, `testFuzz_NonVerifierReverts`, `invariant_NoncesMatchSuccessfulActions`. |
| 3 | Low | "Unbounded array access in publisher list" (line 44; the list is `_publishers`, line 59) | Acknowledged, no change | A publisher is added at most once per target (line 121), and only through a verifier-submitted attestation signed by a registered, possession-proven ML-DSA-87 key. No on-chain code loops over the list; `publisherAt` reads one index. Listed under "Known limits" in the threat model. Tests: `does not list a publisher twice on re-attestation`, `invariant_PublisherListHasNoDuplicates`. |
| 4 | Info | "No ERC compliance required" | No action | The report confirms no standard is needed. |

## Stage 2 result

Stage 2 ran on 26 Nov on the deployed source, with the same setting. Because nothing was fixed, the source is identical to stage 1. It reports the same four issues; the score (82 against 85) and some line numbers differ between runs because the auditor is not deterministic.

| # | Severity | Finding | Same as stage 1 | Outcome |
|---|---|---|---|---|
| 1 | High | "Missing Access Control on Owner Functions" (line 154): restrict `setVerifier` to the owner | #1 | False positive. Lines 154-155 are the owner check itself: `_requireSignature(owner, hashSetVerifier(...), ownerPqSignature)` accepts the change only with the owner's ML-DSA-87 signature, checked by `pqcKeyStatus` and `pqcVerify`. Anyone may relay that signature, which is deliberate: the owner never needs a classical key. Relaying gives no power of its own: the signature covers `(chainId, registry, who, allowed, owner, nonce, deadline)`, so a relayer can only make the exact change the owner signed, on this registry, once, before the deadline. Same tests as stage 1 #1. |
| 2 | Medium | "Potential Front-Running Vulnerability in Attestation Process" (line 101) | #2 | False positive, as in stage 1 #2: only a verifier may submit, the record is the publisher's signed content, and the nonce stops replay. |
| 3 | Low | "Unbounded Array Growth in Publisher Tracking" (line 46) | #3 | Acknowledged, no change, as in stage 1 #3: at most one entry per signed, possession-proven publisher key, and no on-chain loop over the list. |
| 4 | Info | "No Explicit ERC Compliance" | #4 | No action: the registry is not a token, and no ERC applies. |

## Where the PQC precompiles are called

| Precompile | Call site | What it protects | Tests |
|---|---|---|---|
| `pqcKeyStatus` (`0x…0a02`) | `AssayRegistry._requireSignature` | Only a registered ML-DSA-87 key with proof of possession can authorise `attest`, `revoke` or `setVerifier` | `refuses an unregistered key`, `refuses a key without proof of possession`, `refuses the wrong algorithm`, `refuses a public key of the wrong length`, `fails closed when pqcKeyStatus is empty`, `... reverting`, `... short` |
| `pqcVerify` (`0x…0a01`) | `AssayRegistry._requireSignature` | The signature covers the prefixed digest of this exact action | `refuses a bad signature`, `refuses a signature from a different key`, `refuses a signature over the unprefixed digest`, `refuses a replayed signature`, `refuses a signature bound to other code`, `cannot reuse an attest signature as a revoke`, `fails closed when pqcVerify is empty`, `... reverting`, `... short`, `... long` |

Fuzz and invariant tests are in `packages/registry/test/solidity/AssayRegistry.t.sol`.

These tests use mock precompiles. The signing format is checked against the live `pqcVerify` by
`packages/registry/scripts/live-check.ts` (read-only `eth_call`).
