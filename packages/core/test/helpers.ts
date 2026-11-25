import type { ChainReader, ChainReceipt, ChainTx } from "../src/index.ts";

export function fakeChain(opts: { code?: Record<string, string>; txs?: Record<string, ChainTx>; receipts?: Record<string, ChainReceipt> }): ChainReader {
  const lower = <T>(m: Record<string, T> = {}) => Object.fromEntries(Object.entries(m).map(([k, v]) => [k.toLowerCase(), v]));
  const code = lower(opts.code);
  const txs = lower(opts.txs);
  const receipts = lower(opts.receipts);
  return {
    getCode: async (a) => code[a.toLowerCase()] ?? "0x",
    getTransaction: async (h) => txs[h.toLowerCase()] ?? null,
    getReceipt: async (h) => receipts[h.toLowerCase()] ?? null,
    call: async () => "0x",
  };
}

export const VAULT_SOURCE = `// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

library Fees {
    function half(uint256 v) external pure returns (uint256) {
        return v / 2;
    }
}

contract Vault {
    address public immutable owner;
    uint256 public immutable cap;
    string public label;

    constructor(address owner_, uint256 cap_, string memory label_) {
        owner = owner_;
        cap = cap_;
        label = label_;
    }

    function halfCap() external view returns (uint256) {
        return Fees.half(cap);
    }
}

contract Plain {
    uint256 public value = 7;

    function set(uint256 v) external {
        value = v;
    }
}
`;

export const standardInput = (content: string = VAULT_SOURCE, settings: Record<string, unknown> = {}) => ({
  language: "Solidity" as const,
  sources: { "src/Vault.sol": { content } },
  settings: { optimizer: { enabled: true, runs: 200 }, evmVersion: "paris", ...settings },
});

export const ADDR = "0x1111111111111111111111111111111111111111";
export const LIB = "0x2222222222222222222222222222222222222222";
