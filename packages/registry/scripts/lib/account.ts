// Loads the operator account from the environment. Key material is never logged.
import { deriveUnifiedAccount, type UnifiedAccount } from "@qorechain/sdk";
import { deriveProjectAccount, parseDerivation, type ProjectAccount } from "@assay/core";
import { createPublicClient, createWalletClient, defineChain, http, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";

export const NET = {
  chainId: "qorechain-diana",
  evmChainId: 9800,
  rest: "https://api-testnet.qore.host",
  rpc: "https://rpc-testnet.qore.host",
  evmRpc: "https://evm-testnet.qore.host",
} as const;

export const diana = defineChain({
  id: NET.evmChainId,
  name: "QoreChain Testnet",
  nativeCurrency: { name: "QOR", symbol: "QOR", decimals: 18 },
  rpcUrls: { default: { http: [NET.evmRpc] } },
});

/**
 * The project account: owner of the registry and default publisher. By default the account QoreX shows
 * for the phrase (m/44'/118'); QORE_ACCOUNT_DERIVATION=unified selects m/44'/60'.
 */
export async function loadAccount(variable = "QORE_MNEMONIC"): Promise<ProjectAccount> {
  const mnemonic = process.env[variable]?.trim();
  if (!mnemonic) throw new Error(`${variable} is not set`);
  return deriveProjectAccount(mnemonic, parseDerivation(process.env.QORE_ACCOUNT_DERIVATION));
}

/**
 * The EVM-lane account of the same phrase (m/44'/60'): it signs EVM transactions through a scoped
 * window, as a verifier the owner added with setVerifier. A native (44'/118') account cannot.
 */
export async function loadEvmLaneAccount(variable = "QORE_MNEMONIC"): Promise<UnifiedAccount> {
  const mnemonic = process.env[variable]?.trim();
  if (!mnemonic) throw new Error(`${variable} is not set`);
  return deriveUnifiedAccount(mnemonic, 0);
}

export const publicClient = () => createPublicClient({ chain: diana, transport: http(NET.evmRpc) });

export function walletClient(acc: UnifiedAccount) {
  return createWalletClient({ account: privateKeyToAccount(acc.privateKey as Hex), chain: diana, transport: http(NET.evmRpc) });
}

/** Refuses to continue unless the endpoint really is the QoreChain testnet. */
export async function assertTestnet(): Promise<void> {
  const id = await publicClient().getChainId();
  if (id !== NET.evmChainId) throw new Error(`expected EVM chain ${NET.evmChainId}, endpoint reports ${id}`);
}
