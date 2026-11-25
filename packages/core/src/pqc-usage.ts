// Does a contract's runtime code reference the QoreChain PQC precompiles? A bytecode heuristic.
//
// The code is walked opcode by opcode (push data is skipped, the CBOR metadata tail is cut) and every
// PUSH value is compared with the precompile addresses. Solidity pushes an address constant this way,
// so a direct call to a precompile shows up. It is a heuristic, not a proof:
// - a hit means the address appears as a constant; it does not prove the call is reached, or checked;
// - an address built at run time, read from storage, or reached through another contract is missed;
// - any other constant equal to 0xa01 or 0xa02 (2561, 2562) also counts as a hit.
// The idea of reporting precompile use per contract comes from Hallmark, which reports which functions
// call the precompiles.
import { hexToBytes, type Hex } from "viem";

export const PQC_PRECOMPILES = { pqcVerify: 0xa01n, pqcKeyStatus: 0xa02n } as const;

export interface PqcUsage {
  /** The runtime code pushes 0x…0a01 as a constant. */
  pqcVerify: boolean;
  /** The runtime code pushes 0x…0a02 as a constant. */
  pqcKeyStatus: boolean;
  method: "bytecode-constant";
}

/** Length of the code without the trailing CBOR metadata, when a well-formed tail is present. */
export function withoutMetadata(code: Uint8Array): Uint8Array {
  if (code.length < 2) return code;
  const len = (code[code.length - 2]! << 8) | code[code.length - 1]!;
  const start = code.length - 2 - len;
  if (len > 0 && start >= 0 && code[start]! >= 0xa1 && code[start]! <= 0xa7) return code.subarray(0, start);
  return code;
}

export function pqcUsage(runtime: Hex): PqcUsage {
  const code = withoutMetadata(hexToBytes(runtime));
  const found = { pqcVerify: false, pqcKeyStatus: false };
  for (let i = 0; i < code.length; i++) {
    const op = code[i]!;
    if (op < 0x60 || op > 0x7f) continue;
    const n = op - 0x5f;
    let v = 0n;
    // Push data cut off by the end of the code reads as zero bytes, as in the EVM.
    for (let k = 1; k <= n; k++) v = (v << 8n) | BigInt(i + k < code.length ? code[i + k]! : 0);
    if (v === PQC_PRECOMPILES.pqcVerify) found.pqcVerify = true;
    else if (v === PQC_PRECOMPILES.pqcKeyStatus) found.pqcKeyStatus = true;
    i += n;
  }
  return { ...found, method: "bytecode-constant" };
}
