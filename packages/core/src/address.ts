import { validateAddress } from "./vendor/custody-kit/address.ts";

export { validateAddress };

/**
 * Validates a qor1 or 0x account address with the custody kit and returns its
 * EIP-55 hex form. Throws on anything else.
 */
export function requireEvmAddress(input: string): `0x${string}` {
  const check = validateAddress(input);
  if (!check.valid) throw new AddressInputError(`invalid address (${check.error}): ${check.detail}`);
  return check.hex as `0x${string}`;
}

export function toBech32(input: string): string {
  const check = validateAddress(input);
  if (!check.valid) throw new AddressInputError(`invalid address (${check.error}): ${check.detail}`);
  return check.bech32;
}

export class AddressInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AddressInputError";
  }
}
