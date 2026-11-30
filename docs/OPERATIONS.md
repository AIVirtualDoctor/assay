# Operations

Every command that sends a transaction needs **both** the `--broadcast` flag and `ASSAY_ALLOW_BROADCAST=yes`.
Without them it stops before sending. Commands below are for PowerShell, run from `packages/registry` unless noted.

## Before you start

1. Copy `.env.example` to `.env` at the repository root and set `QORE_MNEMONIC` to a testnet-only phrase.
   By default it stands for the account QoreX shows (m/44'/118', `QORE_ACCOUNT_DERIVATION=native`): the
   project account, which owns the registry and signs as publisher. Its ML-DSA-87 key must already be
   registered (QoreX does this).
2. Fund that `qor1` address at `dashboard.qorechain.io/faucet`.
3. Build and check:

```powershell
pnpm install
pnpm exec hardhat build
pnpm relayer status
pnpm run deploy plan
pnpm exec tsx scripts/live-check.ts
```

## Deploy

A native account cannot sign EVM-lane transactions, so it deploys through `MsgExecuteEVM` with a short-lived key
that has the `deploy` permission. The contract is created from the account's own EVM address.

```powershell
$env:ASSAY_ALLOW_BROADCAST = "yes"
pnpm relayer keygen --deployer                   # ASSAY_DEPLOY_KEY in .env, never printed
pnpm relayer link --deployer --broadcast         # 1 day; the account rule allows no contract call yet
pnpm run deploy demo --broadcast                 # NaiveRegistry, the control for the leaked-key demo
pnpm run deploy all --broadcast                  # AssayRegistry(owner, first verifier = the project account)
pnpm run deploy artifact <guard.json> QoreChainHybridHolderGuard <owner> --broadcast
pnpm relayer unlink --deployer --broadcast
```

Each deploy is written to `deployments.testnet.json`. Put the registry address in `.env` as
`ASSAY_REGISTRY_ADDRESS`, then link the relayer key (below) and restart the API. With
`QORE_ACCOUNT_DERIVATION=unified` the same commands deploy through an unscoped EVM window instead
(`pnpm window open` first).

## Smart-account relayer

The relayer key acts for the project account through `MsgExecuteEVM`, needs no EVM window, and is bound by the
account's spending rule: only `attest`, `revoke` and `setVerifier` on the registry, with no value.

```powershell
pnpm relayer keygen                  # ASSAY_RELAYER_KEY in .env, never printed (--new replaces it)
pnpm relayer link --broadcast        # also sets the account rule for the registry
pnpm relayer status
pnpm relayer submit <dir>\signed.json --smart-account --broadcast
```

A failed `MsgExecuteEVM` can appear as a successful transaction. `relayer submit` reads the events and reports it.

## EVM-lane verifier and scoped window

The scoped window needs an account that signs EVM-lane transactions: the m/44'/60' account of the same phrase. It
gets its own ML-DSA-87 key, and the owner adds it as a verifier (see setVerifier below). The window scripts always
act for this account.

```powershell
pnpm relayer fund 1000000 --broadcast   # 1 QOR from the project account to the EVM-lane account
pnpm window register --broadcast        # its own key; must be its first transaction
pnpm window scoped --broadcast          # only the registry is an allowed target
pnpm window evidence                    # read-only: allowed_targets as the chain reports them
pnpm relayer submit <dir>\signed.json --window --broadcast
pnpm window close --broadcast
```

## Verify and attest

Run `pnpm exec tsx scripts/deploy.ts input` to get the `--input`, `--file` and `--contract` values. Then, from the
repository root, using absolute paths:

```powershell
pnpm assay verify --address <registry> --input <build-info> --file project/contracts/AssayRegistry.sol --contract AssayRegistry --out <dir>\result.json
pnpm assay sign --result <dir>\result.json --out <dir>\signed.json
pnpm assay publish --signed <dir>\signed.json --api http://127.0.0.1:8791
```

`--deploy-tx` (the creation check) needs an EVM transaction hash; a contract created through `MsgExecuteEVM` has
none, so only the runtime code is compared. Record the signature with `relayer submit`, through the smart account
or the scoped window (above).

A signature made in QoreX is held by the API. Save it for submission first:

```powershell
pnpm relayer pending http://127.0.0.1:8791 <target> <dir>\signed.json
```

## Re-check a verification

Anyone can re-run a verification without the API or a key. `assay check` recompiles the bundle, recomputes the
source hash, and compares both with the live code and with every attestation on chain. It exits 0 when they all
agree and 3 when anything differs. Without `.env`, the registry comes from `deployments.testnet.json`.

```powershell
pnpm assay check --address <contract> --input <build-info> --file <unit> --contract <name>
pnpm assay check --address <contract> --bundle <bundle.json>      # {input, file, contract, compiler[, sourceHash]}
pnpm assay check --address <contract> --api http://127.0.0.1:8791 # the bundle the API serves; its hash is re-checked
```

`--publisher <address>` checks one publisher's attestation, `--require-attestation` fails when there is none.

The bundles of the two attested contracts are committed under `examples/`; `pnpm judge` checks both with
`--require-attestation`.

## Revoke an attestation

The publisher signs locally; a relayer submits it. The relayer rule already allows `revoke`.

```powershell
pnpm assay revoke --target <contract> --out <dir>\revoke.signed.json
cd packages/registry
pnpm relayer submit <dir>\revoke.signed.json --smart-account --broadcast
```

`pnpm assay status --address <contract>` then shows `revoked`. To attest again, verify and `assay sign` as above:
the new signature uses the next nonce.

## Change who may submit (setVerifier)

Only the registry owner's ML-DSA-87 key can sign `setVerifier`; anyone may relay it. The relayer rule lists it.

```powershell
pnpm assay set-verifier --who <account> --allowed true --out <dir>\set-verifier.signed.json
cd packages/registry
pnpm relayer submit <dir>\set-verifier.signed.json --smart-account               # simulation only
pnpm relayer submit <dir>\set-verifier.signed.json --smart-account --broadcast
```

The owner's nonce is shared with its attestations and revocations, so a signed file is valid only until the owner
signs anything else. Removing the last verifier stops new attestations until the owner adds one again.

## Events of smart-account calls

State changes made through `MsgExecuteEVM` (deploys, `attest`, `revoke`, `setVerifier` sent by the relayer key)
are real, but their events are not returned by `eth_getLogs` on this network. Check records by reading state:
`statusOf`, `getAttestation` and `verifiers` on the registry, or `pnpm assay status --address <contract>`.

## Finish a session

```powershell
pnpm window close --broadcast
Remove-Item Env:ASSAY_ALLOW_BROADCAST
```

## Leaked-key demonstration

Local, on a simulated chain:

```powershell
pnpm demo:leaked-key
```

Against deployed contracts, with `eth_call` only, so nothing is sent:

```powershell
pnpm run deploy demo --broadcast   # deploys the control registry
$env:ASSAY_DEMO_LIVE = "1"; $env:ASSAY_NAIVE_ADDRESS = "<control>"; $env:ASSAY_DEMO_TARGET = "<contract>"
$env:ASSAY_DEMO_PUBLISHER = "<publisher>"; $env:ASSAY_DEMO_VERIFIER = "<verifier>"; $env:ASSAY_REGISTRY_ADDRESS = "<registry>"
pnpm exec tsx scripts/leaked-key-demo.ts
```

## Badge

With the API running, `GET /badge/<address>.svg` returns a badge that re-reads the live code and the registry
on every request. The contract page shows the Markdown to copy.

## Hosted read-only snapshot

A static build of the web app that needs no API. Verified contracts come from JSON written by the export
script. Live code, proxy slots and attestations are read from the chain by the browser on every load. Verifying
and signing show "run locally". Source text and the CBOM are republished only when every source file declares MIT
or Apache-2.0 (SPDX identifier) and is covered by a licence notice with a copyright line. The notices go with the
source: full licence text, copyright, origin repository and commit, shown on the Source tab. They come from a
provenance file outside the repository (`ASSAY_PROVENANCE`, `{ "<address>": { repo, commit, notices } }`). A
contract with any file not covered is shown with its result, and its source is withheld.

```powershell
$env:ASSAY_PROVENANCE = "<provenance.json>"
pnpm --filter @assay/api snapshot          # reads apps/api/data/assay.sqlite; writes apps/web/snapshot/
pnpm --filter @assay/web build:snapshot    # writes apps/web/dist-snapshot/ with the data copied in
pnpm --filter @assay/web preview:snapshot  # serves it on http://127.0.0.1:5192 to check it locally
```

Deploy to GitHub Pages: publish the contents of `apps/web/dist-snapshot/` as the Pages site, for example by pushing
them to a `gh-pages` branch and choosing that branch under Settings, Pages. The build uses relative paths and hash
routes, so it works under a repository sub-path. `apps/web/snapshot/` and `dist-snapshot/` are git-ignored: the
snapshot is built locally and published, not committed. Re-run the three commands after new verifications. The
badges in the snapshot show the state at export time.

## Contracts from other teams

`apps/api/scripts/cross-team.ts` re-verifies recorded compiler inputs against live code, read-only, one compile at
a time. Inputs live outside the repository; each file is `{name, address, file, contract, compiler, input}` with
optional `team` and `repo`.

```powershell
$env:ASSAY_CROSS_TEAM_DIR = "<folder of inputs>"
pnpm --filter @assay/api cross-team                    # writes apps/web/public/fest-checks.json
pnpm --filter @assay/api cross-team -- --save          # also stores matches in the API store, for the snapshot
pnpm --filter @assay/api fest-pqc                      # only refreshes the PQC-precompile column, no compile
```

The PQC-precompile column is a bytecode heuristic (`packages/core/src/pqc-usage.ts`): it reports whether the live
code pushes `0x…0a01` (`pqcVerify`) or `0x…0a02` (`pqcKeyStatus`) as a constant. It cannot tell whether the call
is reached or its result checked, and it misses addresses computed at run time.

## Refusal codes

Codespace `pqc`: 26 no window or no key, 27 window exhausted or out of scope, 28 invalid bounds.
