// Storage on libSQL: a local file in development, a hosted database through ASSAY_DB_URL.
import { createClient, type Client, type InValue } from "@libsql/client";
import type { Hex } from "viem";
import { canonicalJson, type Cbom, type StandardJsonInput, type VerifyResult } from "@assay/core";

export interface ContractRow {
  address: string;
  status: "exact_match" | "match";
  runtimeCodeHash: Hex;
  sourceHash: Hex;
  compiler: string;
  file: string;
  contract: string;
  evmVersion: string | null;
  format: string;
  abi: unknown[];
  comparison: unknown;
  creation: unknown;
  hasCbom: boolean;
  verifiedAt: number;
}

export interface PendingAttestation {
  digest: Hex;
  target: string;
  publisher: string;
  sourceHash: Hex;
  matchType: number;
  nonce: string;
  deadline: string;
  signature: Hex;
  createdAt: number;
}

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS bundles (source_hash TEXT PRIMARY KEY, input TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS contracts (
     address TEXT PRIMARY KEY, status TEXT NOT NULL, runtime_code_hash TEXT NOT NULL, source_hash TEXT NOT NULL,
     compiler TEXT NOT NULL, file TEXT NOT NULL, contract TEXT NOT NULL, evm_version TEXT, format TEXT NOT NULL,
     abi TEXT NOT NULL, comparison TEXT NOT NULL, creation TEXT, cbom TEXT, verified_at INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS pending_attestations (
     digest TEXT PRIMARY KEY, target TEXT NOT NULL, publisher TEXT NOT NULL, source_hash TEXT NOT NULL,
     match_type INTEGER NOT NULL, nonce TEXT NOT NULL, deadline TEXT NOT NULL, signature TEXT NOT NULL, created_at INTEGER NOT NULL)`,
  `CREATE INDEX IF NOT EXISTS pending_target ON pending_attestations (target)`,
];

const key = (address: string) => address.toLowerCase();

export class Store {
  private constructor(private readonly db: Client) {}

  static async open(url: string, authToken?: string): Promise<Store> {
    const db = createClient(authToken ? { url, authToken } : { url });
    for (const sql of SCHEMA) await db.execute(sql);
    return new Store(db);
  }

  close(): void {
    this.db.close();
  }

  /** Saves a successful verification. A weaker result never replaces a stronger one for the same code. */
  async saveVerification(r: VerifyResult, now = Date.now()): Promise<{ saved: boolean }> {
    if (r.status === "mismatch") return { saved: false };
    const existing = await this.getContract(r.address);
    if (existing && existing.runtimeCodeHash === r.runtimeCodeHash && existing.status === "exact_match" && r.status === "match") {
      return { saved: false };
    }
    const args: InValue[] = [
      key(r.address), r.status, r.runtimeCodeHash, r.sourceHash, r.compiler, r.file, r.contract, r.evmVersion, r.format,
      JSON.stringify(r.abi), JSON.stringify(r.comparison), r.creation ? JSON.stringify(r.creation) : null, now,
    ];
    await this.db.batch(
      [
        { sql: `INSERT OR IGNORE INTO bundles (source_hash, input) VALUES (?, ?)`, args: [r.sourceHash, canonicalJson(r.input)] },
        {
          sql: `INSERT INTO contracts (address, status, runtime_code_hash, source_hash, compiler, file, contract, evm_version, format, abi, comparison, creation, cbom, verified_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?)
                ON CONFLICT(address) DO UPDATE SET status=excluded.status, runtime_code_hash=excluded.runtime_code_hash,
                  source_hash=excluded.source_hash, compiler=excluded.compiler, file=excluded.file, contract=excluded.contract,
                  evm_version=excluded.evm_version, format=excluded.format, abi=excluded.abi, comparison=excluded.comparison,
                  creation=excluded.creation, cbom=NULL, verified_at=excluded.verified_at`,
          args,
        },
      ],
      "write",
    );
    return { saved: true };
  }

  async saveCbom(address: string, sourceHash: Hex, cbom: Cbom): Promise<void> {
    await this.db.execute({ sql: `UPDATE contracts SET cbom = ? WHERE address = ? AND source_hash = ?`, args: [JSON.stringify(cbom), key(address), sourceHash] });
  }

  async getCbom(address: string): Promise<Cbom | null> {
    const r = await this.db.execute({ sql: `SELECT cbom FROM contracts WHERE address = ?`, args: [key(address)] });
    const v = r.rows[0]?.cbom;
    return typeof v === "string" ? (JSON.parse(v) as Cbom) : null;
  }

  async getContract(address: string): Promise<ContractRow | null> {
    const r = await this.db.execute({ sql: `SELECT * FROM contracts WHERE address = ?`, args: [key(address)] });
    return r.rows[0] ? toContract(r.rows[0] as unknown as Record<string, unknown>) : null;
  }

  async listContracts(limit = 100, offset = 0): Promise<ContractRow[]> {
    const r = await this.db.execute({ sql: `SELECT * FROM contracts ORDER BY verified_at DESC LIMIT ? OFFSET ?`, args: [limit, offset] });
    return r.rows.map((row) => toContract(row as unknown as Record<string, unknown>));
  }

  async counts(): Promise<{ total: number; exact: number; partial: number }> {
    const r = await this.db.execute(`SELECT status, COUNT(*) AS n FROM contracts GROUP BY status`);
    let exact = 0;
    let partial = 0;
    for (const row of r.rows) {
      if (row.status === "exact_match") exact = Number(row.n);
      else partial = Number(row.n);
    }
    return { total: exact + partial, exact, partial };
  }

  async getBundle(sourceHash: string): Promise<StandardJsonInput | null> {
    const r = await this.db.execute({ sql: `SELECT input FROM bundles WHERE source_hash = ?`, args: [sourceHash] });
    const v = r.rows[0]?.input;
    if (typeof v !== "string") return null;
    return JSON.parse(v) as StandardJsonInput;
  }

  async savePending(p: PendingAttestation): Promise<void> {
    await this.db.execute({
      sql: `INSERT OR REPLACE INTO pending_attestations (digest, target, publisher, source_hash, match_type, nonce, deadline, signature, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      args: [p.digest, key(p.target), key(p.publisher), p.sourceHash, p.matchType, p.nonce, p.deadline, p.signature, p.createdAt],
    });
  }

  async listPending(target: string): Promise<PendingAttestation[]> {
    const r = await this.db.execute({ sql: `SELECT * FROM pending_attestations WHERE target = ? ORDER BY created_at DESC LIMIT 25`, args: [key(target)] });
    return r.rows.map((x) => ({
      digest: String(x.digest) as Hex,
      target: String(x.target),
      publisher: String(x.publisher),
      sourceHash: String(x.source_hash) as Hex,
      matchType: Number(x.match_type),
      nonce: String(x.nonce),
      deadline: String(x.deadline),
      signature: String(x.signature) as Hex,
      createdAt: Number(x.created_at),
    }));
  }
}

function toContract(row: Record<string, unknown>): ContractRow {
  return {
    address: String(row.address),
    status: row.status as ContractRow["status"],
    runtimeCodeHash: String(row.runtime_code_hash) as Hex,
    sourceHash: String(row.source_hash) as Hex,
    compiler: String(row.compiler),
    file: String(row.file),
    contract: String(row.contract),
    evmVersion: row.evm_version === null ? null : String(row.evm_version),
    format: String(row.format),
    abi: JSON.parse(String(row.abi)) as unknown[],
    comparison: JSON.parse(String(row.comparison)),
    creation: row.creation ? JSON.parse(String(row.creation)) : null,
    hasCbom: row.cbom !== null && row.cbom !== undefined,
    verifiedAt: Number(row.verified_at),
  };
}
