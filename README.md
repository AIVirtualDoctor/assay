<p align="center"><img src="brand/logo.svg" width="320" alt="Assay"></p>

**See the source. Know who signed it.**

[![assay: exact match · attested](docs/badges/assay-registry.svg)](#testnet-addresses)
[![CI](https://github.com/AIVirtualDoctor/assay/actions/workflows/ci.yml/badge.svg)](https://github.com/AIVirtualDoctor/assay/actions/workflows/ci.yml)
[![Live check](https://github.com/AIVirtualDoctor/assay/actions/workflows/live-check.yml/badge.svg)](https://github.com/AIVirtualDoctor/assay/actions/workflows/live-check.yml)

**Live demo:** [aivirtualdoctor.github.io/assay](https://aivirtualdoctor.github.io/assay/), a read-only build of the web app.
It includes worked examples, the docs and the on-chain evidence. Attestations are read from the chain in your browser.

**Video:** [a walkthrough on YouTube](https://youtu.be/YdhJTcxAl5c), under three minutes.

## Check it in 60 seconds

Node 22+ and pnpm 10. No `.env`, key, API or wallet needed:

```sh
git clone https://github.com/AIVirtualDoctor/assay.git && cd assay
pnpm install
pnpm judge
```

`pnpm judge` recompiles the two attested contracts from the bundles in [`examples/`](examples/) with an
official, checksum-verified `solc`, compares the result with the live code on `qorechain-diana`, and checks
that the ML-DSA-87-signed attestation on chain names the same code and source hash. It prints a line
starting `ok:` that ends "the bundle, the live code and the on-chain record agree" for each contract and exits 0. Any difference exits 3.
The first run downloads `solc` 0.8.28 once.

The same check runs every day on GitHub Actions ([`live-check.yml`](.github/workflows/live-check.yml)). CI
([`ci.yml`](.github/workflows/ci.yml)) runs the typecheck and all tests on Linux with no `.env`.

Assay verifies that published Solidity source matches the bytecode deployed on QoreChain, and records
a post-quantum (ML-DSA-87) publisher signature on chain.

> "The explorer has no source verification and no Etherscan-compatible API."
> (Build Before Q-Day FAQ)

Built for Build Before Q-Day: The QoreChain Developer Fest, Post-Quantum dApp category.

## Status

| Part | State |
|---|---|
| Verification engine, API, CLI, web app, MCP tools | Working against live testnet code |
| `AssayRegistry` | Deployed on `qorechain-diana` and verified by Assay itself (`exact_match`) |
| Project account | The account QoreX shows (m/44'/118'); it deploys and calls contracts through `MsgExecuteEVM` with linked keys |
| On-chain attestations | Two recorded: one through a scoped EVM window, one through the smart-account relayer |
| Revoke | Sent on chain: the Asset Kit guard's attestation was revoked, then attested again (see below) |
| setVerifier | Sent on chain: the owner added the EVM-lane verifier with its ML-DSA-87 signature, through the smart account |
| Re-check | `assay check` re-runs a verification locally against the live code and the on-chain record |
| Proxy detection | EIP-1967 (implementation, beacon), EIP-1822 and EIP-1167, on the contract page, CLI, API and MCP |
| Badge | `GET /badge/<address>.svg`, re-read on every request. The badge at the top is `AssayRegistry`'s, exported on 25 Nov 2026 |
| Hosted demo | Read-only build on GitHub Pages: https://aivirtualdoctor.github.io/assay/ (attestations are read from the chain in the browser) |
| Scoped window, relayer rule | The window admitted the registry call and refused an out-of-scope one; the relayer rule lists only three registry functions (see below) |
| QCAI audit | Both stages done: 25 Nov (85/100) and 26 Nov on the deployed source (82/100); 4 findings each, all answered, no contract change needed. See [docs/AUDIT.md](docs/AUDIT.md) |

## What it does

1. **Verify.** Submit the exact compiler input. Assay recompiles it with an official, checksum-verified
   `solc` and compares the result with the code on chain.
   - `exact_match`: identical, including the metadata hash.
   - `match`: the executable code is identical, the metadata differs.
   - Immutables, library links and constructor arguments are handled.
2. **Attest.** The publisher signs the result with the ML-DSA-87 key registered to their account, in
   the CLI. The web app also has a QoreX signing path, for wallet builds that can sign messages; the
   attestations on testnet were signed with the CLI. `AssayRegistry` reads that key with `pqcKeyStatus`
   and checks the signature with `pqcVerify`.
3. **Look up.** A public page shows the source, ABI, compiler settings, crypto inventory and who
   signed. The page re-checks the live code hash on every load, and says when the address is a proxy.
4. **Re-check.** `assay check` recompiles a published bundle and compares it with the live code and with
   what each publisher signed on chain. It needs no API and no key. Exit 0 when everything agrees, 3 otherwise.

A match proves that the source compiles to the deployed code. It does not prove the code is safe.

## What post-quantum protection covers

Three actions in `AssayRegistry` need an ML-DSA-87 signature from a registered key with proof of
possession:

| Action | Signer | A stolen classical key alone |
|---|---|---|
| `attest` | Publisher | Cannot record an attestation |
| `revoke` | Publisher | Cannot withdraw one |
| `setVerifier` | Owner | Cannot change who may submit (sent on chain, see below) |

Signatures bind the chain id, registry, target, code hash, source hash, match type, publisher, nonce
and deadline, under a separate type hash per action. If a precompile is inactive it returns empty data,
and the contract fails closed.

See it locally. A control registry that trusts `msg.sender` accepts a forged attestation and a forged
revoke. `AssayRegistry` refuses both:

```sh
pnpm --filter @assay/registry demo:leaked-key
```

The full analysis is in [docs/THREAT_MODEL.md](docs/THREAT_MODEL.md).

## Category requirements

| Requirement | Evidence |
|---|---|
| `pqcVerify` | [`AssayRegistry.sol`](packages/registry/contracts/AssayRegistry.sol), `_requireSignature`. Deployed at `0x23f35f7923CE63F9A67cdC4443d1Bc9e3Bea82d5`; first attestation `0xecbdcd99…9694` |
| Scoped EVM window | [`scripts/window.ts`](packages/registry/scripts/window.ts) `scoped`, limited to the registry. Opened in `9342A8CF…ECE7`; the attestation above went through it and an out-of-scope call was refused |
| Two-stage QCAI audit | [Stage 1 report](docs/audit/stage-1-2026-11-25.pdf), [stage 2 report](docs/audit/stage-2-2026-11-26.pdf), findings mapped in [docs/AUDIT.md](docs/AUDIT.md) |
| Hardhat tests | `pnpm --filter @assay/registry test`: unit, fuzz, invariant and end-to-end |

## Testnet addresses

Network `qorechain-diana`, EVM chain id 9800.

| Role | Address |
|---|---|
| Project account: registry owner, publisher, first verifier; the account QoreX shows | `qor1l93e3ss6frqq4d9txeqsemwam693jsks4l82r4` (EVM `0xF96398c21a48c00AB4aB36410ceddDde8b1942D0`) |
| Verifier that submits through the scoped EVM window (m/44'/60' account of the same phrase) | `qor1xzzmgulu7495hma4d8lw7j8vqxxd5xc9egjlep` (EVM `0x3085b473fcf54B4BEFb569FeEF48EC018CdA1b05`) |
| `AssayRegistry` | [`0x23f35f7923CE63F9A67cdC4443d1Bc9e3Bea82d5`](https://explore.qore.network/address/0x23f35f7923CE63F9A67cdC4443d1Bc9e3Bea82d5), deploy tx `AD2BB447…9909` |
| `NaiveRegistry` (control for the leaked-key demo) | `0x93A5d92AD47C6364eda623A6473A852BF6C63Ffc`, deploy tx `4BB5C261…39C3` |
| Asset Kit `QoreChainHybridHolderGuard` v0.1.0 | `0xE750A3F49186e3deA84F1cd88879DBD4BCE747e6`, deploy tx `79A67791…99DA` |
| Relayer key (linked to the project account; may call only `attest`, `revoke`, `setVerifier` on the registry) | `0x33A7D74F276cce2f16d34677d807844d8b51F83A` |

All deployments are also listed in [`deployments.testnet.json`](deployments.testnet.json).

The project account is the account QoreX shows for its seed phrase (m/44'/118'). Its EVM address is the same 20
bytes, and `pqcKeyStatus` answers for it with its registered ML-DSA-87 key. No secp256k1 key can sign EVM-lane
transactions for such an address, so it deploys and calls contracts through `MsgExecuteEVM`: a linked key signs,
the account pays, and the call runs from the account's EVM address. The contracts above were created that way, with
a deploy key that was unlinked afterwards.

### On-chain evidence

| What | Transaction | Result |
|---|---|---|
| ML-DSA-87 key of the project account registered with proof of possession (`MsgRegisterPQCKeyV2`) | `7D1D942902D84A8B76A35A84FE12164F41D20E96D6F6E88E516870DD37BA8D72` | Registered; `pqcKeyStatus` reads this key for every signature check |
| ML-DSA-87 key of the verifier registered with proof of possession (`MsgRegisterPQCKeyV2`) | `9A16D8F2F57E99FE44922FEDCD15E06655931397EAEBCC07E97B025CE24D10DC` | Registered; the verifier's transactions carry hybrid signatures |
| Deploy key linked (`evm` + `deploy`; the account rule allows no contract call) | `5EFC7CBF…EC5F` | Linked for one day |
| `NaiveRegistry`, `AssayRegistry` and the guard created through `MsgExecuteEVM` | `4BB5C261…39C3`, `AD2BB447…9909`, `79A67791…99DA` | Code at CREATE addresses of `0xF963…42D0`; `owner()` = `0xF963…42D0` |
| Deploy key unlinked | `EC74E086…519B` | Revoked |
| Relayer key linked; the account rule allows only `attest`, `revoke` and `setVerifier` on the registry | `E20ABEB2…A205` | Rule active |
| Owner-signed `setVerifier(0x3085…1b05, true)` through the smart account | `9A9D41D1E0C7986701490F503D1C662414226EC5DBCFFC3E9C1F3F6225F70E3B` | `verifiers` true; `pqcVerify` checked the owner's ML-DSA-87 signature |
| Scoped window of the verifier, allowed target = `AssayRegistry` only | `9342A8CF…ECE7` | `allowed_targets: ["0x23f3…82d5"]` |
| First attestation (the registry attests itself), sent by the verifier through the scoped window | `0xecbdcd994a33a29a3ab0b72626ac3dbe2977518ef3bccb55e30cf24592929694` | Active, `exact_match`; `pqcVerify` and `pqcKeyStatus` checked on chain |
| The same attestation, native side of the EVM transaction | `C7EF8215FB41AAEBF85154B9357AB862A48E1AD6DD4A4577EAE9C37D138FD04B` | `MsgEthereumTx` carrying `0xecbdcd99…9694`; opens on the explorer |
| Out-of-scope call through the scoped window | Not admitted | Refused: "the window does not list … as an allowed recipient" |
| Asset Kit guard attested through the smart account (no EVM window) | `C8367CD4291DE7894158F8CBB48F0B2CD8B122C2569FDB8CC56723323E79578A` | Active, `exact_match` |
| Leaked-key demo against the deployed contracts (`eth_call`) | None sent | Control registry accepts the forged attestation and the forged revoke; `AssayRegistry` refuses both (`InvalidSignature`) |
| Publisher revokes the guard attestation (ML-DSA-87 signature, smart account) | `DFF132D1275969BE21F7A216E044E816AA2C5EB08DF60658F358FAE5C48644AC` | `statusOf`: revoked |
| Guard attested again (next nonce) | `230358A7BE481AA952DD5C4FC42099C2CB8C49D063864BE44D93A79A5F068ED6` | Active; `assay check --require-attestation` exits 0 |

Calls made through the smart account (`MsgExecuteEVM`) change contract state, but their events are not returned by
`eth_getLogs`: on the registry, only the attestation sent through the EVM window shows a log. To check any record,
read the state: `statusOf` / `getAttestation` on the registry, or `pnpm assay status --address <contract>`.

## Contracts from other fest teams

Assay re-verified contracts that other fest projects list on their project pages, read-only. The source was taken
from each project's public repository on 2026-11-25; the last comparison with the live code ran on 2026-11-30:

**38 matched (13 `exact_match`, 25 `match`), 0 mismatched, 10 not reproduced, 3 with no public source.**

- `match` means the executable code is identical and only the metadata hash differs, usually because file
  paths or comments differ from the original build.
- "Not reproduced" means the current public source did not rebuild to the deployed code with the settings
  tried. The repository may have changed since deployment, so these are not claimed as mismatches.
- The compiler version comes from each contract's own metadata. Settings start from the project's config;
  a few common alternatives (optimizer, EVM version, IR pipeline) were tried. A match proves the settings used.

<details><summary>All 51 contracts</summary>

| Contract | Project | Address | Result | PQC precompiles* |
|---|---|---|---|---|
| MockAMM | [dca-guardian-agent](https://github.com/Ajengayukusu/dca-guardian-agent) | `0x7bb5bfe3b4baf711eaa6f4832296e31274b51f9d` | `exact_match` | none found |
| MockERC20 | [dca-guardian-agent](https://github.com/Ajengayukusu/dca-guardian-agent) | `0xb2bf86ad19480242afb45e883298139e011a7ebb` | `exact_match` | none found |
| GuardianVault | [dca-guardian-agent](https://github.com/Ajengayukusu/dca-guardian-agent) | `0xe60A81a25De2115837218D59745942e94aB38Ae8` | `exact_match` | `pqcVerify` + `pqcKeyStatus` |
| DeedLockEscrow | [deedlock-escrow](https://github.com/Ajengayukusu/deedlock-escrow) | `0xb6d7B326F44729772dbAD5B094B61E40C1a71b07` | `exact_match` | `pqcVerify` + `pqcKeyStatus` |
| HallmarkRegistry | [hallmark](https://github.com/agvswira/hallmark) | `0xa901ee7138266abc456c8d717fa94b043078b8c4` | `exact_match` | `pqcKeyStatus` |
| KavachColdVault | [kavach-vault](https://github.com/Abhishek222983101/kavach-vault) | `0x3fc71af5badd701ff7d718df932e0ddf8612149f` | `exact_match` | `pqcVerify` + `pqcKeyStatus` |
| KavachVault | [kavach-vault](https://github.com/Abhishek222983101/kavach-vault) | `0x10256edd0877436ffcba8a62b0598f4bad01514b` | `exact_match` | `pqcVerify` + `pqcKeyStatus` |
| OreVeilSettler | [oreveil](https://github.com/youngcrypton/Orveil) | `0xc6dcb4577c1b36b78721f9ac656df684f89a6e44` | `exact_match` | `pqcVerify` |
| PQTimelockVault | [pq-timelock-vault](https://github.com/b19bay/qore-timelock-vault) | `0x2dd1d8b68da66948dd34f0efaab1edc87440e533` | `exact_match` | `pqcVerify` + `pqcKeyStatus` |
| RescueRun | [q-day-rescue-run](https://github.com/Ajengayukusu/qday-rescue-run) | `0x2da829d9f363d4463c529d4c2170a80d13955301` | `exact_match` | `pqcKeyStatus` |
| QoreStamp | [qorestamp-2](https://github.com/cezo484/qorestamp) | `0x0edcf72466d381573d39919af1749ef3c91a4828` | `exact_match` | none found |
| SealedMedRegistry | [sealedmed-referral](https://github.com/Ajengayukusu/sealedmed-referral) | `0x9aa1ef27d14f46e5fbe399ce2402fdc0673b65c1` | `exact_match` | none found |
| VestCrossV2 | [vestcross](https://github.com/Ajengayukusu/vestcross) | `0x64ab1fabea011ca0395ad835ec38b590cf76c295` | `exact_match` | none found |
| CistaVerifier | [cista](https://github.com/phoenix-2203/cista) | `0xf26924d19029d1f1a253a3e079b16fd68b8519d8` | `match` | `pqcVerify` + `pqcKeyStatus` |
| CrossVMescrowLive | [cross-vm-escrow](https://github.com/tydavid5/cross-vm-escrow) | `0x2aae26e2a1d8397ac9341e5a936af1ae340b0c2b` | `match` | none found |
| DcaGuard | [dca-guard](https://github.com/tydavid5/dca-guard) | `0x5f2024c7802d656334d3e5a7315516eae2ae8cb6` | `match` | none found |
| PayoutGateV2 | [ledgerpump](https://github.com/lahdlahd/ledgerpump) | `0x706b8137f170ea31661ff1e6f4e0e2b75ecc416f` | `match` | `pqcVerify` + `pqcKeyStatus` |
| PayoutGateV3 | [ledgerpump](https://github.com/lahdlahd/ledgerpump) | `0xd89ea4d20f5e6a45f6b357bf2eaaf84d2d1d99ec` | `match` | `pqcVerify` |
| DianaDemoToken | [plinth](https://github.com/antarktier/plinth) | `0x51b21e24993802e47f26c7fff2a54b5d043de741` | `match` | `pqcVerify` |
| DianaDemoToken | [plinth](https://github.com/antarktier/plinth) | `0x980d3fec579efc005f882d30b5ac6cf34c1e0486` | `match` | `pqcVerify` |
| Settlement | [plinth](https://github.com/antarktier/plinth) | `0x59f93023192f023f041a088612c7ebf6217de452` | `match` | `pqcVerify` + `pqcKeyStatus` |
| PQ402Escrow | [pq-402](https://github.com/raldblox/pq-402) | `0xb7384fe171670fba5af74fc8f5aa99ef084025cd` | `match` | `pqcVerify` + `pqcKeyStatus` |
| PQCCertificate | [pqc-certificate](https://github.com/arya161100/pqc-certificate) | `0x48950af0197506a605bfdedaf553e795e08f28fb` | `match` | none found |
| PQCVerifier | [pqc-certificate](https://github.com/arya161100/pqc-certificate) | `0xebd4666c3795f4a563e65596d42713cb41437073` | `match` | `pqcVerify` + `pqcKeyStatus` |
| QDayPass | [q-day-pass](https://github.com/Mikey719-MI/qday-pass) | `0x50f6d1d359adc7607ff576e3eb123bfb2d3ee487` | `match` | none found |
| Qapsule | [qapsule](https://github.com/anpratama/qapsule) | `0xfe5ee7ee9c4820144d7c95f5916722bbcbc492cc` | `match` | none found |
| QNS | [qns-qore-name-service](https://github.com/Robotmac01/qns) | `0x6f23dc0ab6cb9dbe24dcf068b3ae424d8be19c3e` | `match` | `pqcVerify` + `pqcKeyStatus` |
| QoreStampRegistry | [qorestamp](https://github.com/binasalama12/qorestamp) | `0xbbfcc2956dc59fc38ffa9ac154f3ee81b1d64832` | `match` | none found |
| QuantumEscrowLive | [quantum-escrow](https://github.com/tydavid5/quantum-escrow) | `0xb014d1d21dee9536e66d12097a7ecf16df4cb506` | `match` | `pqcVerify` |
| QuantumSafeCertificate | [quantum-safe-certificate](https://github.com/zawaproust/quantum-safe-certificate) | `0x635ce52a842f305e862be82aa51f9de13f7c061c` | `match` | none found |
| EscrowVaultV5 | [redzone](https://github.com/ponram06/redzone) | `0x241767f1d799149060d133001cf4728d85ac41b7` | `match` | `pqcVerify` + `pqcKeyStatus` |
| RobotRegistryV4 | [redzone](https://github.com/ponram06/redzone) | `0xef521a3a178a344a5cdd6854271e1fca466fa115` | `match` | `pqcVerify` + `pqcKeyStatus` |
| PriceFeed | [sealed-scouts](https://github.com/AaroneGeorge/Sealed-Scouts) | `0x110a96a80c15b848e6eb2b2763b4edb0da8d9660` | `match` | `pqcVerify` + `pqcKeyStatus` |
| ScoutLend | [sealed-scouts](https://github.com/AaroneGeorge/Sealed-Scouts) | `0x22f08118c899a2b970268516ff6dd1447ad6f397` | `match` | none found |
| TheRecord | [the-record](https://github.com/0xaje/TheRecord) | `0x25721b3be0f24438da7daed4c800b073ef9bb802` | `match` | `pqcVerify` + `pqcKeyStatus` |
| TheRecordV2 | [the-record](https://github.com/0xaje/TheRecord) | `0xf2dba66fcb0e4e1aa619a2cea981935f5b38fd0f` | `match` | `pqcVerify` + `pqcKeyStatus` |
| PqcKeyCheck | [unyoke](https://github.com/phoenix-2203/unyoke) | `0xc4d2b554be4014656cf5938b5e2f0561011cb5f9` | `match` | `pqcKeyStatus` |
| QoreNames | [xore-names](https://github.com/taufikalmahdi87/xore-names) | `0x3263466de1f8d45db977eeed993c5e4fc03af051` | `match` | none found |
|  | [latticeward](https://github.com/Emmanuel-webDev/LatticeWard-protocol) | `0x9697a96058555b3a0c50b2338440c84b927cab29` | Not reproduced |  |
|  | [latticeward](https://github.com/Emmanuel-webDev/LatticeWard-protocol) | `0xaede5a3b09c9bdc749297c39826c6dddaf311c5c` | Not reproduced |  |
|  | [pq-402](https://github.com/raldblox/pq-402) | `0x496aaa4d585b97c8a26095d97af4bbfad473798c` | Not reproduced |  |
|  | [q-day-readiness-audit](https://github.com/apeirs/qday-readiness) | `0xfcdd726e5caeb40df793560f3fbbdbc669f0354a` | Not reproduced |  |
|  | [q-day-rescue-run](https://github.com/Ajengayukusu/qday-rescue-run) | `0xe589ec857101bf2ecd874edcc80ddf2f63fee59a` | Not reproduced |  |
|  | [qrow](https://github.com/Terhemba10/qrow) | `0xcf36b836872a0b277919eac1fb976722e32d824b` | Not reproduced |  |
|  | [sealed-disclosure](https://github.com/apeirs/sealed-disclosure) | `0x56b6706d009db5357ee076e62c7c7e317e45c353` | Not reproduced |  |
|  | [zerohour](https://github.com/Nixon-CSE/zerohour) | `0x81b12be5a2f4d7342bc329cdcc34ec02ed57f581` | Not reproduced |  |
|  | [zerohour](https://github.com/Nixon-CSE/zerohour) | `0x3494389a2c3bc5ea6cc0749f23c6a864aee9c250` | Not reproduced |  |
|  | [zerohour](https://github.com/Nixon-CSE/zerohour) | `0x5cf8c43c52483bf09f9a32d07a614250bd60f1aa` | Not reproduced |  |
| fBTC (test token) |  | `0x4604e7E45b2ecdbfbDc157103f5B2b62cb16451A` | No public source |  |
| fETH (test token) |  | `0x02292293c13880a26242690eb70a0e42B8E91c28` | No public source |  |
| fUSD (test token) |  | `0x97143B771D34ddb9130b807b135Ae675A5a963CA` | No public source |  |

</details>

\* PQC precompiles: whether the live code of a matched contract references `pqcVerify` (`0x…0a01`) or `pqcKeyStatus` (`0x…0a02`), read 2026-11-30. **A heuristic**: the runtime code is scanned for the precompile addresses pushed as constants ([`pqc-usage.ts`](packages/core/src/pqc-usage.ts)). A hit shows the address is in the code, not that the call is reached or its result checked; an address computed at run time or reached through another contract is missed. 24 of 38 matched contracts reference at least one. Reporting precompile use per contract is an idea from [Hallmark](https://github.com/agvswira/hallmark), which reports which functions call the precompiles.


The web app's home page shows the same list from `apps/web/public/fest-checks.json`, written by
`apps/api/scripts/cross-team.ts`. Compiler inputs are kept outside this repository.

## Assay and Hallmark

[Hallmark](https://github.com/agvswira/hallmark) (Quantum Pass category) also recompiles source and matches
it against code on diana, and keeps its own on-chain registry. Both projects start from the same gap. Assay
verified Hallmark's registry contract above (`exact_match`). The comparison below is based on Hallmark's
public README and `HallmarkRegistry.sol`, re-read on 25 Nov 2026 (the README is unchanged since 24 Nov).

| | Assay | Hallmark |
|---|---|---|
| Source match | Official native `solc`, checksum-verified; `exact_match` / `match`; immutables, libraries, constructor arguments | Official soljson builds, checksum-verified, matched with lib-sourcify; full / partial; immutables, libraries |
| Who writes a record | A verifier account submits; each attestation carries the **publisher's** ML-DSA-87 signature | One verifier account records results |
| On-chain PQC check | `pqcVerify` on every `attest`, `revoke` and `setVerifier`, over the message-signing v1 bytes; `pqcKeyStatus` for the signer's key | `pqcKeyStatus` on `claim` (the deployer must hold a registered ML-DSA-87 key); no `pqcVerify` call |
| Publishers per contract | Several, each revocable with a new signature | One record, plus one claim by the deployer |
| Signing | CLI with the account's key (used on testnet); a QoreX path for wallet builds that sign messages | QoreX for claims |
| Owner on a QoreX (coin-118) account | The owner deploys and signs `setVerifier` through `MsgExecuteEVM` with linked keys (done on chain, see above) | Its README says the owner functions are unreachable from QoreX for now |
| AI access | MCP tools `get_verification`, `list_attestations` | Not listed |
| Crypto inventory | CycloneDX CBOM per verified contract (QoreScan) | Report of which PQC precompiles the code calls |
| Re-check a record locally | `assay check`: recompiles, recomputes the source hash, compares with live code and every attestation | `check` command |
| Proxy detection | EIP-1967 (implementation, beacon), EIP-1822, EIP-1167 | Yes |
| README badge | `/badge/<address>.svg` | Yes |
| The other registry | Contract pages, `assay status` and MCP `get_verification` also show Hallmark's record for the address, read-only from its registry (`hallmarkOf`, `isCurrent`, `claimOf`), labelled as Hallmark's | |
| Features Assay does not have | | CLI on npm, hosted web app with verification (Assay's hosted demo is read-only) |

## Quick start

Needs Node 22 or later and pnpm.

```sh
pnpm install
pnpm test          # all packages
pnpm api           # API on http://127.0.0.1:8791
pnpm web           # web app on http://127.0.0.1:5191
```

A fresh clone starts with an empty local store, so the local web app lists only what you verify yourself. The
hosted demo shows the verified set as of its last export.

Verify from the command line:

```sh
pnpm assay verify --address 0x... --input /abs/path/build-info.json \
  --file contracts/Token.sol --contract Token --out /abs/path/result.json
pnpm assay sign --result /abs/path/result.json --registry 0x... --out /abs/path/signed.json
pnpm assay publish --signed /abs/path/signed.json --api http://127.0.0.1:8791
```

Re-check anything, with no `.env` (the registry address comes from `deployments.testnet.json`):

```sh
pnpm assay check --address 0x... --input /abs/path/build-info.json --file contracts/Token.sol --contract Token
pnpm assay status --address 0x...      # attestations and proxy information
pnpm assay revoke --target 0x...       # the publisher signs a revocation; a relayer submits it
```

Accepted inputs: Solidity standard JSON, Hardhat build-info and Foundry build-info.

Deployment and relayer steps are in [docs/OPERATIONS.md](docs/OPERATIONS.md). Every command that sends a
transaction needs both `--broadcast` and `ASSAY_ALLOW_BROADCAST=yes`.

## Layout

| Path | Contents |
|---|---|
| `packages/core` | Compile, compare, classify, attestation digests, chain reads, CBOM |
| `packages/registry` | `AssayRegistry`, mocks, Hardhat tests, deploy, window and relayer scripts |
| `apps/api` | Hono API with a compile queue and libSQL storage |
| `apps/cli` | `assay verify`, `sign`, `publish`, `status`, `check`, `revoke`, `set-verifier` |
| `apps/web` | Contract pages, submit form, QoreX signing, static read-only snapshot mode |
| `apps/mcp` | The QoreChain MCP server plus `get_verification` and `list_attestations` |

## QoreChain kits used

| Kit | Used for |
|---|---|
| [`create-qorechain-dapp`](https://www.npmjs.com/package/create-qorechain-dapp) 0.14.0 | Scaffold of `packages/registry`: `npx create-qorechain-dapp@0.14.0 assay --template hardhat --network testnet --yes --no-install` |
| `@qorechain/sdk` | Accounts (QoreX derivation), key registration, EVM windows, smart-account deploys and relayer |
| `@qorechain/evm` | Window status and cost |
| `@qorechain/pqc` | ML-DSA-87 signing and verification |
| `@qorechain/qoresign` | Message signing v1 bytes |
| `@qorechain/qorex-types` | QoreX detection and browser signing |
| `@qorechain/qorescan` | CycloneDX CBOM for each verified contract |
| `@qorechain/mcp` | Base MCP server for the Assay tools |
| `@qorechain/qore-cli` | `read-contract` behind the "Read contract" tab |
| Custody kit (vendored, Apache-2.0) | `validateAddress` on every address input. See [NOTICE](NOTICE) |

## Other open source

[solc](https://github.com/ethereum/solidity) (GPL-3.0, used as a separate program and npm dependency,
not included), [Hardhat](https://hardhat.org), [forge-std](https://github.com/foundry-rs/forge-std),
[viem](https://viem.sh), [CosmJS](https://github.com/cosmos/cosmjs) (`@cosmjs/stargate`, native transactions),
the Nomic Foundation Hardhat plugins (`@nomicfoundation/hardhat-toolbox-viem`, `hardhat-viem`,
`hardhat-viem-assertions`, `hardhat-node-test-runner`, `hardhat-network-helpers`, `hardhat-ignition`,
`hardhat-ignition-viem`, `ignition-core`, `hardhat-keystore`, `hardhat-verify`), [Hono](https://hono.dev) with
[`@hono/node-server`](https://github.com/honojs/node-server), [libSQL](https://github.com/tursodatabase/libsql-client-ts),
[React](https://react.dev), [Vite](https://vite.dev), [Model Context Protocol SDK](https://github.com/modelcontextprotocol/typescript-sdk),
[Zod](https://zod.dev), [Vitest](https://vitest.dev) and [tsx](https://tsx.is). The `exact_match` and `match` labels follow
[Sourcify](https://sourcify.dev)'s vocabulary. No Sourcify code is included.

## AI use

An AI coding assistant was used to build Assay. The workflow, the work it generated and the human contribution
are in [AI_USAGE.md](AI_USAGE.md).

## License

MIT. See [LICENSE](LICENSE) and [NOTICE](NOTICE).
