// Every command that sends a transaction passes through this gate.

export const BROADCAST_FLAG = "--broadcast";
export const BROADCAST_ENV = "ASSAY_ALLOW_BROADCAST";

export class BroadcastRefused extends Error {
  constructor(what: string) {
    super(`${what}: not sent. Sending needs both the ${BROADCAST_FLAG} flag and ${BROADCAST_ENV}=yes in the environment.`);
    this.name = "BroadcastRefused";
  }
}

export function broadcastAllowed(argv: readonly string[] = process.argv, env: Record<string, string | undefined> = process.env): boolean {
  return argv.includes(BROADCAST_FLAG) && env[BROADCAST_ENV] === "yes";
}

export function assertBroadcastAllowed(what: string, argv: readonly string[] = process.argv, env: Record<string, string | undefined> = process.env): void {
  if (!broadcastAllowed(argv, env)) throw new BroadcastRefused(what);
}
