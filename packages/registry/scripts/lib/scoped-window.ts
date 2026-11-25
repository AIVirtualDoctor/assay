import { openEvmWindowMsg } from "@qorechain/sdk";
import { evmWindowCost } from "@qorechain/evm";

/** Builds a window that admits transactions to `registry` only, sized for attestation fees. */
export function scopedWindowMsg(sender: string, registry: string, opts: { blocks?: bigint; maxTxs?: bigint } = {}) {
  const blocks = opts.blocks ?? BigInt(process.env.QORE_WINDOW_BLOCKS ?? "2400");
  const maxTxs = opts.maxTxs ?? BigInt(process.env.QORE_WINDOW_TXS ?? "10");
  const perTx = evmWindowCost({ gas: 900_000n, maxFeePerGas: 250_000_000_000n });
  return openEvmWindowMsg({ sender, blocks, maxTxs, maxValue: perTx * maxTxs, allowedTargets: [registry] });
}
