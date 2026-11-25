# @assay/registry

`AssayRegistry` records ML-DSA-87 publisher attestations for verified contracts on the QoreChain EVM.
This package was scaffolded with `create-qorechain-dapp` (hardhat template).

```sh
pnpm exec hardhat build
pnpm test                 # unit, fuzz, invariant and end-to-end tests on a simulated chain
pnpm demo:leaked-key      # what a stolen classical key can and cannot do
```

| Path | Contents |
|---|---|
| `contracts/AssayRegistry.sol` | The registry |
| `contracts/mocks/` | Mock precompiles and targets, for tests only |
| `contracts/demo/NaiveRegistry.sol` | Deliberately unsafe control for the leaked-key demonstration |
| `scripts/deploy.ts` | Deployment |
| `scripts/window.ts` | Key registration and EVM windows, including the scoped window |
| `scripts/relayer.ts` | Locked-down smart-account relayer and submission |
| `scripts/live-check.ts` | Read-only check of the signing format against the live `pqcVerify` |

Commands that send a transaction need `--broadcast` and `ASSAY_ALLOW_BROADCAST=yes`. See
[../../docs/OPERATIONS.md](../../docs/OPERATIONS.md).
