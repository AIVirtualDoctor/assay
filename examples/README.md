# Example bundles

Compiler-input bundles for the two contracts Assay has attested on `qorechain-diana`. With them,
`assay check` re-runs each verification on a fresh clone, with no `.env`, no API and no key.

| File | Contract | Address | Source hash |
|---|---|---|---|
| `assay-registry.bundle.json` | `AssayRegistry` (this repository) | `0x23f35f7923CE63F9A67cdC4443d1Bc9e3Bea82d5` | `0x4dd38e05…a1ac` |
| `asset-kit-guard/bundle.json` | `QoreChainHybridHolderGuard`, QoreChain Asset Kit v0.1.0 | `0xE750A3F49186e3deA84F1cd88879DBD4BCE747e6` | `0xc9b4e004…f402` |

```sh
pnpm assay check --address 0x23f35f7923CE63F9A67cdC4443d1Bc9e3Bea82d5 --bundle examples/assay-registry.bundle.json --require-attestation
pnpm assay check --address 0xE750A3F49186e3deA84F1cd88879DBD4BCE747e6 --bundle examples/asset-kit-guard/bundle.json --require-attestation
```

Each bundle holds the exact standard JSON input that was compiled and deployed (`input`), the unit and
contract name, the compiler version, and the source hash the publisher signed. `check` never trusts that
hash: it recomputes it from `input` and compares it with the hash recorded on chain.

## Licences

- `assay-registry.bundle.json` is a Hardhat build input. It holds Assay's own contracts (MIT, see
  `LICENSE` at the root) and forge-std 1.17.0 (MIT OR Apache-2.0, copyright Contributors to Forge
  Standard Library; licence text in `third-party/forge-std-LICENSE-MIT`), which the test file imports.
- `asset-kit-guard/bundle.json` holds source from the QoreChain Asset Kit v0.1.0
  (https://github.com/qorechain/qorechain-asset-kit), copyright 2026 QoreChain Association, licensed
  under the Apache License 2.0. Its `LICENSE` and `NOTICE` are kept unmodified in `asset-kit-guard/`.
  It also holds OpenZeppelin Contracts 5.5.0 (MIT, copyright Zeppelin Group Ltd; licence text in
  `third-party/OpenZeppelin-LICENSE`). The source files are unmodified; only line endings were
  normalised to LF before compiling, as deployed.
