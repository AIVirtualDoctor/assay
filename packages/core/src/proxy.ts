// Proxy detection. A proxy's own code can stay the same while the logic it runs changes, so an
// attestation of the proxy says nothing about its implementation. Read-only.
import { getAddress, type Address, type Hex } from "viem";
import type { ChainReader } from "./chain.ts";

/** bytes32(uint256(keccak256("eip1967.proxy.implementation")) - 1) */
export const EIP1967_IMPLEMENTATION_SLOT = "0x360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc";
/** bytes32(uint256(keccak256("eip1967.proxy.beacon")) - 1) */
export const EIP1967_BEACON_SLOT = "0xa3f0ad74e5423aebfd80d3ef4346578335a9a72aeaee59ff6cb3582b35133d50";
/** bytes32(uint256(keccak256("eip1967.proxy.admin")) - 1) */
export const EIP1967_ADMIN_SLOT = "0xb53127684a568b3173ae13b9f8a6016e243e63b6e8ee1178d6a717850b5d6103";
/** keccak256("PROXIABLE"), the EIP-1822 (UUPS) logic slot. */
export const EIP1822_LOGIC_SLOT = "0xc5f16f0fcc639fa48a6947836d9850f504798523bf8c9a3a87d5876cf622bcf7";
/** implementation() on an EIP-1967 beacon. */
const IMPLEMENTATION_SELECTOR = "0x5c60da1b";

const EIP1167_PREFIX = "363d3d373d3d3d363d73";
const EIP1167_SUFFIX = "5af43d82803e903d91602b57fd5bf3";

export type ProxyKind = "none" | "eip1167" | "eip1967" | "eip1967-beacon" | "eip1822";

export interface ProxyInfo {
  kind: ProxyKind;
  /** Where the logic runs from. Null when the proxy has not been initialised. */
  implementation: Address | null;
  beacon: Address | null;
  admin: Address | null;
}

const NONE: ProxyInfo = { kind: "none", implementation: null, beacon: null, admin: null };

/** The address in the low 20 bytes of a storage word, or null for zero. */
function slotAddress(word: string | null | undefined): Address | null {
  if (!word) return null;
  const hex = word.replace(/^0x/, "").padStart(64, "0");
  if (!/^[0-9a-fA-F]{64}$/.test(hex) || /^0+$/.test(hex)) return null;
  // A slot that holds more than an address is not a proxy pointer.
  if (!/^0{24}/.test(hex)) return null;
  return getAddress(`0x${hex.slice(24)}`);
}

/** EIP-1167 minimal proxy: the implementation is part of the runtime code itself. */
export function minimalProxyTarget(code: string): Address | null {
  const c = code.replace(/^0x/, "").toLowerCase();
  if (c.length !== (10 + 20 + 15) * 2) return null;
  if (!c.startsWith(EIP1167_PREFIX) || !c.endsWith(EIP1167_SUFFIX)) return null;
  return getAddress(`0x${c.slice(EIP1167_PREFIX.length, EIP1167_PREFIX.length + 40)}`);
}

/**
 * Detects the common proxy patterns: EIP-1167 clones from the code, and EIP-1967 (implementation or
 * beacon) and EIP-1822 from their storage slots. A contract may still delegate in a way none of these
 * cover; "none" means "none of these patterns", not "not a proxy".
 */
export async function detectProxy(chain: ChainReader, address: string, code?: string): Promise<ProxyInfo> {
  const runtime = code ?? (await chain.getCode(address));
  if (!runtime || runtime === "0x") return NONE;
  const clone = minimalProxyTarget(runtime);
  if (clone) return { kind: "eip1167", implementation: clone, beacon: null, admin: null };
  if (!chain.getStorageAt) throw new Error("this chain reader cannot read storage");

  const read = (slot: string) => chain.getStorageAt!(address, slot);
  const [impl, beacon, admin] = await Promise.all([read(EIP1967_IMPLEMENTATION_SLOT), read(EIP1967_BEACON_SLOT), read(EIP1967_ADMIN_SLOT)]);
  const implementation = slotAddress(impl);
  const adminAddress = slotAddress(admin);
  if (implementation) return { kind: "eip1967", implementation, beacon: null, admin: adminAddress };

  const beaconAddress = slotAddress(beacon);
  if (beaconAddress) {
    let target: Address | null = null;
    try {
      const ret = await chain.call(beaconAddress, IMPLEMENTATION_SELECTOR);
      target = ret && ret.length >= 66 ? slotAddress(ret.slice(0, 66) as Hex) : null;
    } catch {
      target = null;
    }
    return { kind: "eip1967-beacon", implementation: target, beacon: beaconAddress, admin: adminAddress };
  }

  const uups = slotAddress(await read(EIP1822_LOGIC_SLOT));
  if (uups) return { kind: "eip1822", implementation: uups, beacon: null, admin: null };
  return { ...NONE, admin: adminAddress };
}
