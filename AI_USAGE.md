# AI usage

This file documents how AI assistance was used to build Assay: the workflow, the work it generated and
the human contribution.

## Workflow

- An AI coding assistant was used throughout the project, for planning, code, tests and documentation.
- The team set the goals and the scope, made the design decisions and reviewed the output.
- Work was done in small steps. Each step ended with the test suite, a typecheck and a check of the tree
  for anything that does not belong in a public repository, before it was committed.
- Every testnet transaction was approved by the team before it was sent, within a fixed QOR budget. Each
  one was then read back from the chain (code, events, contract state) and logged with its hash and cost.
- Claims in the documentation were checked against the code and the live chain before they were written.
  Where something could not be verified, the documentation says so.

## Generated with AI assistance

- The verification engine (`packages/core`): recompilation, bytecode comparison, attestation digests,
  proxy detection, the precompile-use heuristic and the read-only views of other registries.
- `AssayRegistry` and its Hardhat tests, including fuzz and invariant tests, and the leaked-key demo.
- The CLI, the API, the MCP tools and the web app, with their tests.
- The deployment, window and relayer scripts, the CI workflows and the documentation.

## Human contribution

- The product idea, the choice of category and what to build first.
- Review of the design and of the code, and the decisions on trade-offs, such as which signing paths to
  support and what the registry should refuse.
- Approval of every on-chain action and of the spending budget, and verification of the results on the
  explorer and through the chain's endpoints.
- Final review of the documentation, the demo video and the submission.

## Boundaries

- Keys stay in a local, git-ignored `.env`. The scripts read them on the machine that signs and never
  print them; no key is in this repository.
- No other team's contract was attested with Assay's key. Their contracts were only re-verified,
  read-only, from their public repositories.

Repository author: AryaAVD.
