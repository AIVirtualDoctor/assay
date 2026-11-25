# Threat model

## What Assay claims

1. **Verification:** the submitted source, with the recorded compiler and settings, produces the code at
   an address. Anyone can re-run this from the published bundle with `assay check`, which recompiles it,
   recomputes the source hash and compares both with the live code and the on-chain attestations.
2. **Attestation:** the holder of the ML-DSA-87 key registered to an account signed that exact code hash
   and source hash.

Assay does **not** claim that a contract is safe, that a publisher is honest, or that a publisher wrote
the code. An attestation means "this account vouches for this source".

## Assets and actors

| Asset | Why it matters |
|---|---|
| Attestation records | Users rely on them to decide who stands behind a contract |
| Publisher ML-DSA-87 key | Authorises attest and revoke |
| Owner ML-DSA-87 key | Authorises changes to the verifier set |
| Verifier account | May submit attestations |
| Stored source bundles | Shown to users, and processed by the compiler |

Attackers considered: a holder of a stolen classical key, a malicious submitter, a compromised relayer
or service, and a future quantum adversary who can derive secp256k1 keys from public keys.

## Threats and mitigations

### 1. Stolen classical key of a publisher

The attacker can sign as the publisher's EVM account, but cannot produce an ML-DSA-87 signature.
`attest` needs a verifier caller and the publisher's signature. `revoke` needs the signature.
**Test:** `leaked classical key`; run `demo:leaked-key` for the side-by-side with a control registry: the control
accepts both a forged attestation and a forged revoke, `AssayRegistry` refuses both (`InvalidSignature`).

### 2. Stolen classical key of the relayer

Bounded by what the key is allowed to do:

- **Scoped window:** the only allowed target is the registry, with limits on blocks, transactions and value.
- **Smart-account key:** the account's spending rule lists only the registry's `attest`, `revoke` and
  `setVerifier` selectors (`allowed_evm_calls`), with limits of 1 uqor and an expiry. Each of the three needs an
  ML-DSA-87 signature (the publisher's, or the owner's for `setVerifier`), so the key can only relay them.
- **Deploy key:** the key with the `deploy` permission was linked for one day and unlinked after the deploys.

It still cannot forge a publisher signature. It can withhold submissions, which is a liveness problem.

### 3. Stolen project seed phrase

The seed phrase gives the project account (owner, publisher, first verifier) and the EVM-lane verifier of the
same phrase, with both their ML-DSA-87 keys. It can link keys, open windows, change the verifier set and attest.
**Residual risk:** in this demonstration owner, publisher and both verifiers come from one phrase. A production
setup keeps the owner key in a wallet such as QoreX, off the machine that relays, and uses a separate account
for the verifier.

### 4. Dishonest or compromised verification service

The contract cannot recompile, so it cannot prove a match. A compromised service could display a false
result or ask a publisher to sign a wrong source hash. Mitigations: the digest binds the on-chain code hash,
the CLI recomputes the code hash and signs locally, and anyone can reproduce the result from the bundle.
A willing publisher can still attest to a wrong `matchType`. **Residual risk, accepted:** an attestation
is the publisher's claim. A verifier co-signature is not implemented.

### 5. Malicious compiler input

| Attack | Mitigation |
|---|---|
| Oversized input | 8 MiB input limit, source-file limit, HTTP body limit |
| CPU or memory exhaustion | One compile at a time, bounded queue, per-client rate limit, process timeout, output limit |
| Reading host files through imports | No import callback, empty working directory, base path set to that directory. Tested |
| Reading host secrets | Compiler processes receive no inherited environment |
| Fetching URLs | Sources must be inline. URLs are refused |
| Unbounded analysis | `modelChecker` settings are removed |
| Tampered compiler | Official builds only, keccak256 checked before execution. A failed check never falls back |
| Compiler crash | Separate process, so the API survives |

**Residual risk:** native `solc` runs without a kernel sandbox or a memory cap. A public deployment should run in
a container with memory and CPU limits and no secrets.

### 6. Partial matches shown as exact

`exact_match` and `match` are separate labels in the API, on chain and in the UI. A partial match cannot replace an
exact match for the same code. A `match` requires equal-length metadata, so extra bytes cannot hide in the trailer.

### 7. Code that changes after attestation

The attested code hash is bound at signing time. `statusOf` compares it with the current code and returns
`CodeChanged`. The contract page re-checks on every load.

A proxy's implementation can change while the proxy's own code stays the same, so an attestation of a proxy
covers the proxy code only. Assay detects EIP-1967 proxies (implementation and beacon slots), EIP-1822 (UUPS)
and EIP-1167 clones on every page load, in the CLI (`status`, `check`), the MCP tool and the API, and points to
the implementation and whether it is verified. **Limit:** a contract that delegates in a way none of these
patterns cover is reported as "none detected", not as "not a proxy". The registry itself does not follow
proxies: an attestation still names one address and one code hash.

### 8. Signature replay

The digest binds chain id, registry, target, code hash, source hash, match type, publisher, per-signer nonce and
deadline, with a separate type hash per action. The QoreSign prefix separates these messages from other ML-DSA uses.

### 9. Unproven or rotated keys

The registry requires `registered`, algorithm 1, `possessionProven` and a 2,592-byte key. It stores the hash of the
signing key, and pages show "key rotated since" when the current key differs. A rotation does not invalidate
earlier attestations.

### 10. Precompile deactivated or testnet reset

An inactive precompile returns success with empty data. The registry enforces return lengths and reverts with
`PrecompileInactive`. Signatures remain checkable off chain, and the service shows them as "signed, not yet recorded".

### 11. Stored source rendered in a browser

Source, ABI and names are rendered as text by React. No stored value is inserted as HTML.

### 12. Wallet signs different bytes

The web app checks every QoreX signature locally against the registered key before submitting it, so a wallet that
signs other bytes or another chain id produces an error and no submission.

## Known limits

- **Events of smart-account calls.** Calls made through `MsgExecuteEVM` change state, but their events are not
  returned by `eth_getLogs` on this network. Assay never relies on logs: every check reads state (`statusOf`,
  `getAttestation`, `verifiers`), and `assay status` shows it.
- **No creation check for smart-account deploys.** A contract created through `MsgExecuteEVM` has no EVM
  transaction hash, so `--deploy-tx` cannot compare the creation code and constructor arguments; the runtime code
  is still compared byte for byte.
- The registry owner is immutable. If the owner's key is lost, the verifier set is frozen.
- `publisherAt` enumeration grows only through verifier-submitted, publisher-signed attestations.
- The API's default rate limit is one shared bucket unless a trusted proxy header is configured.
- The hosted read-only snapshot is static. Its verified-contract list and badges show the state at export time;
  live code, proxy slots and attestations are read from the chain by the browser on every load.
