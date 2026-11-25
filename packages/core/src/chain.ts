// Read-only chain access. This client cannot send a transaction.

export const TESTNET = {
  network: "testnet",
  chainId: "qorechain-diana",
  evmChainId: 9800,
  evmRpc: "https://evm-testnet.qore.host",
  rest: "https://api-testnet.qore.host",
  rpc: "https://rpc-testnet.qore.host",
} as const;

export const PQC_VERIFY_ADDRESS = "0x0000000000000000000000000000000000000a01";
export const PQC_KEY_STATUS_ADDRESS = "0x0000000000000000000000000000000000000a02";

const READ_ONLY = new Set([
  "eth_call",
  "eth_getCode",
  "eth_chainId",
  "eth_blockNumber",
  "eth_getTransactionByHash",
  "eth_getTransactionReceipt",
  "eth_getLogs",
  "eth_getBlockByNumber",
  "eth_getStorageAt",
]);

export interface ChainTx {
  from: string;
  to: string | null;
  input: string;
  blockNumber: string | null;
}

export interface ChainReceipt {
  status: string;
  contractAddress: string | null;
}

export interface ChainReader {
  getCode(address: string): Promise<string>;
  getTransaction(hash: string): Promise<ChainTx | null>;
  getReceipt(hash: string): Promise<ChainReceipt | null>;
  call(to: string, data: string): Promise<string>;
  /** Needed for proxy detection. */
  getStorageAt?(address: string, slot: string): Promise<string>;
}

export function createChainReader(url: string = TESTNET.evmRpc, fetchImpl: typeof fetch = fetch): ChainReader & { rpc<T>(method: string, params: unknown[]): Promise<T> } {
  let id = 0;
  async function rpc<T>(method: string, params: unknown[]): Promise<T> {
    if (!READ_ONLY.has(method)) throw new Error(`read-only client refuses ${method}`);
    const res = await fetchImpl(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: ++id, method, params }),
    });
    const text = await res.text();
    let body: { result?: T; error?: { message: string } };
    try {
      body = JSON.parse(text) as typeof body;
    } catch {
      throw new Error(`RPC HTTP ${res.status}: ${text.slice(0, 200)}`);
    }
    if (body.error) throw new Error(body.error.message);
    return body.result as T;
  }
  return {
    rpc,
    getCode: (address) => rpc<string>("eth_getCode", [address, "latest"]),
    getTransaction: (hash) => rpc<ChainTx | null>("eth_getTransactionByHash", [hash]),
    getReceipt: (hash) => rpc<ChainReceipt | null>("eth_getTransactionReceipt", [hash]),
    call: (to, data) => rpc<string>("eth_call", [{ to, data }, "latest"]),
    getStorageAt: (address, slot) => rpc<string>("eth_getStorageAt", [address, slot, "latest"]),
  };
}
