/**
 * Project facts shown on the Project, Examples and Demo pages. Addresses and deploy transactions come from
 * `deployments.testnet.json` at build time; the on-chain evidence mirrors the README's evidence table.
 */
import deployments from "../../../deployments.testnet.json";

export const REPO = "https://github.com/AIVirtualDoctor/assay";
export const blob = (path: string) => `${REPO}/blob/master/${path}`;
export const EXPLORER = "https://explore.qore.network";
export const explorerAddress = (a: string) => `${EXPLORER}/address/${a}`;
export const explorerTx = (hash: string) => `${EXPLORER}/tx/${hash}`;

/** YouTube video id of the demo, set once it is uploaded. Empty: the Demo page shows the cover instead. */
export const DEMO_VIDEO_ID = "YdhJTcxAl5c";

export const NETWORK = { chainId: deployments.network, evmChainId: deployments.evmChainId };

export const CONTRACTS = [
  { name: "AssayRegistry", role: "The registry: attestations signed with ML-DSA-87, checked by pqcKeyStatus and pqcVerify", ...deployments.AssayRegistry },
  { name: "QoreChainHybridHolderGuard", role: "Asset Kit guard v0.1.0, attested by Assay (revoked, then attested again)", ...deployments.QoreChainHybridHolderGuard },
  { name: "NaiveRegistry", role: "Control for the leaked-key demo: trusts msg.sender, so a stolen classical key can forge", ...deployments.NaiveRegistry },
] as const;

export const REGISTRY = deployments.AssayRegistry.address;
export const GUARD = deployments.QoreChainHybridHolderGuard.address;

export const ACCOUNTS = [
  { role: "Project account: registry owner, publisher and first verifier; signs in QoreX (m/44'/118')", qor: "qor1l93e3ss6frqq4d9txeqsemwam693jsks4l82r4", evm: "0xF96398c21a48c00AB4aB36410ceddDde8b1942D0" },
  { role: "Verifier that submits through the scoped EVM window (m/44'/60')", qor: "qor1xzzmgulu7495hma4d8lw7j8vqxxd5xc9egjlep", evm: "0x3085b473fcf54B4BEFb569FeEF48EC018CdA1b05" },
  { role: "Relayer key, linked to the project account; may call only attest, revoke and setVerifier", qor: null, evm: "0x33A7D74F276cce2f16d34677d807844d8b51F83A" },
] as const;

/** `cosmos` hashes open on the explorer; EVM hashes are shown to copy. */
export const EVIDENCE: { what: string; tx: string; cosmos: boolean; result: string }[] = [
  { what: "AssayRegistry created through MsgExecuteEVM", tx: deployments.AssayRegistry.deployTx, cosmos: true, result: "owner() = the project account" },
  { what: "ML-DSA-87 key registered with proof of possession: project account", tx: "7D1D942902D84A8B76A35A84FE12164F41D20E96D6F6E88E516870DD37BA8D72", cosmos: true, result: "MsgRegisterPQCKey; pqcKeyStatus reads this key for every signature check" },
  { what: "ML-DSA-87 key registered with proof of possession: verifier", tx: "9A16D8F2F57E99FE44922FEDCD15E06655931397EAEBCC07E97B025CE24D10DC", cosmos: true, result: "Registered; the verifier's transactions carry hybrid signatures" },
  { what: "Owner-signed setVerifier through the smart account", tx: "9A9D41D1E0C7986701490F503D1C662414226EC5DBCFFC3E9C1F3F6225F70E3B", cosmos: true, result: "Verifier added; pqcVerify checked the owner's ML-DSA-87 signature" },
  { what: "Scoped EVM window, allowed target = AssayRegistry only", tx: "9342A8CFD3D7E01A92B8D8431596E0638D9D052EA9AEF8F1EF4DDA244BC3ECE7", cosmos: true, result: "An out-of-scope call through it was refused" },
  { what: "First attestation (the registry attests itself), through the scoped window", tx: "0xecbdcd994a33a29a3ab0b72626ac3dbe2977518ef3bccb55e30cf24592929694", cosmos: false, result: "Active, exact_match; pqcVerify and pqcKeyStatus checked on chain" },
  { what: "The same attestation, native side of the EVM transaction", tx: "C7EF8215FB41AAEBF85154B9357AB862A48E1AD6DD4A4577EAE9C37D138FD04B", cosmos: true, result: "Opens on the explorer" },
  { what: "Asset Kit guard attested through the smart account", tx: "C8367CD4291DE7894158F8CBB48F0B2CD8B122C2569FDB8CC56723323E79578A", cosmos: true, result: "Active, exact_match" },
  { what: "Publisher revokes the guard attestation (ML-DSA-87)", tx: "DFF132D1275969BE21F7A216E044E816AA2C5EB08DF60658F358FAE5C48644AC", cosmos: true, result: "statusOf: revoked" },
  { what: "Guard attested again (next nonce)", tx: "230358A7BE481AA952DD5C4FC42099C2CB8C49D063864BE44D93A79A5F068ED6", cosmos: true, result: "Active; assay check --require-attestation exits 0" },
];

export const AUDIT = [
  { stage: 1, date: "25 Nov 2026", score: 85, findings: 4, pdf: "docs/audit/stage-1-2026-11-25.pdf" },
  { stage: 2, date: "26 Nov 2026", score: 82, findings: 4, pdf: "docs/audit/stage-2-2026-11-26.pdf" },
] as const;

export const DOCS = [
  { slug: "readme", title: "Overview (README)", path: "README.md" },
  { slug: "threat-model", title: "Threat model", path: "docs/THREAT_MODEL.md" },
  { slug: "audit", title: "QCAI audit", path: "docs/AUDIT.md" },
  { slug: "operations", title: "Operations", path: "docs/OPERATIONS.md" },
  { slug: "ai-usage", title: "AI usage", path: "AI_USAGE.md" },
] as const;
