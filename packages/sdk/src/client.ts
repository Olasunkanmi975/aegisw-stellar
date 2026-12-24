import {
  Account,
  Address,
  BASE_FEE,
  Keypair,
  Networks,
  Operation,
  TransactionBuilder,
  authorizeEntry,
  inspectAuthEntry,
  nativeToScVal,
  rpc,
  scValToNative,
  xdr,
} from "@stellar/stellar-sdk";
import { deriveSubAccountAddress, ensureBaseContractId } from "./muxed.js";
import {
  ED25519_PK_BYTES,
  ED25519_SIG_BYTES,
  ML_DSA_65_PK_BYTES,
  ML_DSA_65_SIG_BYTES,
  type MlDsa65Keypair,
  bytesToHex,
  hexToBytes,
  signMlDsa65,
} from "./pq.js";

export const TESTNET_RPC_URL = "https://soroban-testnet.stellar.org";
export const TESTNET_FRIENDBOT_URL = "https://friendbot.stellar.org";
export const TESTNET_NATIVE_XLM_SAC =
  "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC";
export const AEGISW_TESTNET_WASM_HASH =
  "1e27c05cb2b04eb600b0ea7af884f3b309c6bb94c27afd1b959f886785120996";
export const STROOPS_PER_XLM = 10_000_000n;

const DUMMY_READ_ACCOUNT =
  "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF";

export type VaultAuthSigner =
  | {
      mode: "HotEd25519";
      agentKeypair: Keypair;
    }
  | {
      mode: "Hybrid";
      masterKeypair: Keypair;
      pqKeypair: MlDsa65Keypair;
    }
  | {
      mode: "PqOnly";
      pqKeypair: MlDsa65Keypair;
    };

export interface VaultTxResult {
  hash: string;
  ledger: number;
  cpuInstructions: number;
  pass1CpuInstructions: number;
  minResourceFee: string;
  authMode: "HotEd25519" | "Hybrid" | "PqOnly" | "SourceAccount";
  signatureBytes: number;
  explorerUrl: string;
}

export interface VaultConfigView {
  ed25519Pk: Uint8Array;
  ed25519PkHex: string;
  pqPkHash: Uint8Array;
  pqPkHashHex: string;
  defaultHotLimit: bigint;
  pqOnlyMode: boolean;
}

export interface SubPolicyView {
  agentEd25519Pk: Uint8Array;
  agentEd25519PkHex: string;
  windowLimit: bigint;
  windowSecs: bigint;
  expiresAt: bigint;
}

export interface DeployVaultResult {
  contractId: string;
  txHash: string;
  ledger: number;
  cpuInstructions: number;
  explorerUrl: string;
}

export interface SignedWithdrawAuthPayload {
  vaultContractId: string;
  subId: string;
  authTier: VaultAuthSigner["mode"];
  signatureExpirationLedger: number;
  pass1CpuInstructions: number;
  signatureBytes: number;
  authEntryXdr: string;
}

export class VaultSimulationError extends Error {
  readonly phase: "record" | "enforce";
  readonly rpcError: string;
  readonly pass1CpuInstructions?: number;

  constructor(phase: "record" | "enforce", rpcError: string, pass1CpuInstructions?: number) {
    super(`Soroban ${phase} simulation failed: ${rpcError}`);
    this.name = "VaultSimulationError";
    this.phase = phase;
    this.rpcError = rpcError;
    this.pass1CpuInstructions = pass1CpuInstructions;
  }
}

export function xlmToStroops(xlm: number | string): bigint {
  const str = typeof xlm === "number" ? xlm.toFixed(7) : xlm;
  const [whole, frac = ""] = str.split(".");
  const paddedFrac = (frac + "0000000").slice(0, 7);
  return BigInt(whole) * STROOPS_PER_XLM + BigInt(paddedFrac);
}

export function stroopsToXlm(stroops: bigint): string {
  const negative = stroops < 0n;
  const abs = negative ? -stroops : stroops;
  const whole = abs / STROOPS_PER_XLM;
  const frac = (abs % STROOPS_PER_XLM).toString().padStart(7, "0").replace(/0+$/, "");
  return `${negative ? "-" : ""}${whole}${frac ? `.${frac}` : ""}`;
}

export async function fundWithFriendbot(
  publicKey: string,
  friendbotUrl: string = TESTNET_FRIENDBOT_URL,
): Promise<void> {
  const res = await fetch(`${friendbotUrl}?addr=${encodeURIComponent(publicKey)}`);
  if (!res.ok) {
    const body = await res.text();
    const lower = body.toLowerCase();
    // Ignore already-funded account responses on repeated runs or pre-funded accounts.
    if (
      res.status === 400 &&
      (lower.includes("createaccountalreadyexist") ||
        lower.includes("already funded") ||
        lower.includes("already exists"))
    ) {
      return;
    }
    throw new Error(`Friendbot funding failed (${res.status}): ${body}`);
  }
}

function toUint8Array(value: Uint8Array | ArrayLike<number>): Uint8Array {
  return value instanceof Uint8Array ? value : new Uint8Array(value);
}

function extractCpuInstructions(sim: rpc.Api.SimulateTransactionSuccessResponse): number {
  const data = sim.transactionData.build();
  return Number(data.resources.instructions);
}

async function sleepMs(ms: number): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, ms));
}

async function simulateWithRetry(
  server: rpc.Server,
  tx: Parameters<rpc.Server["simulateTransaction"]>[0],
  authMode?: "record" | "enforce",
): Promise<rpc.Api.SimulateTransactionResponse> {
  const maxAttempts = 5;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return authMode
        ? await server.simulateTransaction(tx, undefined, authMode)
        : await server.simulateTransaction(tx);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const isTransient =
        msg.includes("preflight queue full") ||
        msg.includes("-32004") ||
        msg.includes("429") ||
        msg.includes("503");
      if (!isTransient || attempt === maxAttempts) {
        throw err;
      }
      await sleepMs(1000 * attempt);
    }
  }
  throw new Error("simulateWithRetry exhausted attempts");
}

function signaturePayloadBytes(mode: VaultAuthSigner["mode"]): number {
  switch (mode) {
    case "HotEd25519":
      return ED25519_SIG_BYTES;
    case "Hybrid":
      return ED25519_SIG_BYTES + ML_DSA_65_PK_BYTES + ML_DSA_65_SIG_BYTES;
    case "PqOnly":
      return ML_DSA_65_PK_BYTES + ML_DSA_65_SIG_BYTES;
  }
}

/**
 * Encodes `AuthProof` into the exact Soroban `ScVal` layout expected by `AegisWVault::__check_auth`.
 * Note: ScMap keys are strictly ordered lexicographically (`ed25519_sig` < `pq_pk` < `pq_sig`).
 */
export function buildAuthProofScVal(signer: VaultAuthSigner, payload: Uint8Array): xdr.ScVal {
  if (signer.mode === "HotEd25519") {
    const sig = toUint8Array(signer.agentKeypair.sign(payload as never));
    return xdr.ScVal.scvVec([
      xdr.ScVal.scvSymbol("HotEd25519"),
      xdr.ScVal.scvBytes(sig),
    ]);
  }

  if (signer.mode === "Hybrid") {
    const edSig = toUint8Array(signer.masterKeypair.sign(payload as never));
    const pqSig = signMlDsa65(payload, signer.pqKeypair.secretKey);
    return xdr.ScVal.scvVec([
      xdr.ScVal.scvSymbol("Hybrid"),
      xdr.ScVal.scvMap([
        new xdr.ScMapEntry({
          key: xdr.ScVal.scvSymbol("ed25519_sig"),
          val: xdr.ScVal.scvBytes(edSig),
        }),
        new xdr.ScMapEntry({
          key: xdr.ScVal.scvSymbol("pq_pk"),
          val: xdr.ScVal.scvBytes(signer.pqKeypair.publicKey),
        }),
        new xdr.ScMapEntry({
          key: xdr.ScVal.scvSymbol("pq_sig"),
          val: xdr.ScVal.scvBytes(pqSig),
        }),
      ]),
    ]);
  }

  const pqSig = signMlDsa65(payload, signer.pqKeypair.secretKey);
  return xdr.ScVal.scvVec([
    xdr.ScVal.scvSymbol("PqOnly"),
    xdr.ScVal.scvMap([
      new xdr.ScMapEntry({
        key: xdr.ScVal.scvSymbol("pq_pk"),
        val: xdr.ScVal.scvBytes(signer.pqKeypair.publicKey),
      }),
      new xdr.ScMapEntry({
        key: xdr.ScVal.scvSymbol("pq_sig"),
        val: xdr.ScVal.scvBytes(pqSig),
      }),
    ]),
  ]);
}

export interface AegisWClientOptions {
  contractId: string;
  rpcUrl?: string;
  networkPassphrase?: string;
}

export class AegisWClient {
  readonly contractId: string;
  readonly rpcUrl: string;
  readonly networkPassphrase: string;
  readonly server: rpc.Server;

  constructor(options: AegisWClientOptions) {
    // Always normalize to base C... contract ID — never W... for RPC/auth!
    this.contractId = ensureBaseContractId(options.contractId);
    this.rpcUrl = options.rpcUrl ?? TESTNET_RPC_URL;
    this.networkPassphrase = options.networkPassphrase ?? Networks.TESTNET;
    this.server = new rpc.Server(this.rpcUrl);
  }

  deriveMuxedAddress(subId: bigint | number | string): string {
    return deriveSubAccountAddress(this.contractId, subId);
  }

  private explorerUrl(hash: string): string {
    const net = this.networkPassphrase === Networks.PUBLIC ? "public" : "testnet";
    return `https://stellar.expert/explorer/${net}/tx/${hash}`;
  }

  private async invokeReadOnly(
    fnName: string,
    args: xdr.ScVal[],
    sourcePublicKey: string = DUMMY_READ_ACCOUNT,
  ): Promise<xdr.ScVal> {
    const source = new Account(sourcePublicKey, "0");
    const tx = new TransactionBuilder(source, {
      fee: BASE_FEE,
      networkPassphrase: this.networkPassphrase,
    })
      .addOperation(
        Operation.invokeContractFunction({
          contract: this.contractId,
          function: fnName,
          args,
        }),
      )
      .setTimeout(30)
      .build();

    const sim = await simulateWithRetry(this.server, tx);
    if (!rpc.Api.isSimulationSuccess(sim) || !sim.result) {
      const errMsg = rpc.Api.isSimulationError(sim) ? sim.error : "missing simulation result";
      throw new VaultSimulationError("record", errMsg);
    }
    return sim.result.retval;
  }

  /**
   * Executes a contract invocation using Protocol 30's two-pass simulation pipeline:
   *  - Pass 1 (record): simulates with empty auth entries to obtain the invocation tree.
   *  - Auth signing: signs vault `C...` entries with `AuthProof` (`HotEd25519` / `Hybrid` / `PqOnly`).
   *  - Pass 2 (enforce): re-simulates with signed auth entries so Soroban runs `__check_auth`,
   *    budgets ML-DSA-65 CPU instructions (~3.16M+) AND captures `WindowSpent` temporary writes.
   *  - Assemble, sign envelope with fee payer, submit, and poll to confirmation.
   */
  private async invokeWithTwoPassAuth(opts: {
    fnName: string;
    args: xdr.ScVal[];
    feePayer: Keypair;
    vaultSigner?: VaultAuthSigner;
    extraEd25519Signers?: Keypair[];
    validForLedgers?: number;
  }): Promise<VaultTxResult> {
    const call = {
      contract: this.contractId,
      function: opts.fnName,
      args: opts.args,
    };

    const feePayerAccount = await this.server.getAccount(opts.feePayer.publicKey());

    const buildTx = (auth?: xdr.SorobanAuthorizationEntry[]) => {
      // Clone Account sequence so Pass 1 and Pass 2 share the exact same sequence number.
      const source = new Account(
        feePayerAccount.accountId(),
        feePayerAccount.sequenceNumber(),
      );
      return new TransactionBuilder(source, {
        fee: BASE_FEE,
        networkPassphrase: this.networkPassphrase,
      })
        .addOperation(Operation.invokeContractFunction(auth ? { ...call, auth } : call))
        .setTimeout(120)
        .build();
    };

    // Pass 1: Recording simulation (empty auth entries).
    const pass1Tx = buildTx();
    const recorded = await simulateWithRetry(this.server, pass1Tx);
    if (!rpc.Api.isSimulationSuccess(recorded)) {
      const errMsg = rpc.Api.isSimulationError(recorded)
        ? recorded.error
        : "simulation requires state restoration";
      throw new VaultSimulationError("record", errMsg);
    }
    const pass1CpuInstructions = extractCpuInstructions(recorded);

    const recordedAuth = recorded.result?.auth ?? [];
    const { sequence } = await this.server.getLatestLedger();
    const validUntil = sequence + (opts.validForLedgers ?? 100);

    const extraByPub = new Map<string, Keypair>();
    for (const kp of opts.extraEd25519Signers ?? []) {
      extraByPub.set(kp.publicKey(), kp);
    }

    const signedAuth = await Promise.all(
      recordedAuth.map(async (entry) => {
        const info = inspectAuthEntry(entry);
        // Never sign source-account entries; only sign address-credential entries.
        if (info.address === this.contractId) {
          if (!opts.vaultSigner) {
            throw new Error(
              `Transaction requires authorization from vault ${this.contractId}, but no vaultSigner was provided`,
            );
          }
          const signer = opts.vaultSigner;
          return authorizeEntry(
            entry,
            async (_preimage, payload) => ({
              signatureScVal: buildAuthProofScVal(signer, payload),
            }),
            validUntil,
            this.networkPassphrase,
          );
        }

        const extraSigner = info.address ? extraByPub.get(info.address) : undefined;
        if (extraSigner) {
          return authorizeEntry(entry, extraSigner, validUntil, this.networkPassphrase);
        }

        return entry;
      }),
    );

    // Pass 2: Enforcing simulation with signed auth entries attached.
    // Executes `__check_auth`, meters ML-DSA-65 (~3.16M+ CPU), and captures `WindowSpent` writes.
    const signedTx = buildTx(signedAuth);
    const enforced = await simulateWithRetry(this.server, signedTx, "enforce");
    if (!rpc.Api.isSimulationSuccess(enforced)) {
      const errMsg = rpc.Api.isSimulationError(enforced)
        ? enforced.error
        : "enforcing simulation requires state restoration";
      throw new VaultSimulationError("enforce", errMsg, pass1CpuInstructions);
    }

    const cpuInstructions = extractCpuInstructions(enforced);
    const minResourceFee = enforced.minResourceFee;

    const assembled = rpc.assembleTransaction(signedTx, enforced).build();
    assembled.sign(opts.feePayer);

    const sent = await this.server.sendTransaction(assembled);
    if (sent.status !== "PENDING") {
      throw new Error(
        `sendTransaction failed (${sent.status}): ${JSON.stringify(sent.errorResult ?? sent)}`,
      );
    }

    const polled = await this.server.pollTransaction(sent.hash);
    if (polled.status !== rpc.Api.GetTransactionStatus.SUCCESS) {
      throw new Error(`Transaction ${sent.hash} failed on-chain with status ${polled.status}`);
    }

    return {
      hash: sent.hash,
      ledger: polled.ledger,
      cpuInstructions,
      pass1CpuInstructions,
      minResourceFee,
      authMode: opts.vaultSigner ? opts.vaultSigner.mode : "SourceAccount",
      signatureBytes: opts.vaultSigner ? signaturePayloadBytes(opts.vaultSigner.mode) : ED25519_SIG_BYTES,
      explorerUrl: this.explorerUrl(sent.hash),
    };
  }

  async init(params: {
    ed25519Pk: Uint8Array;
    pqPkHash: Uint8Array;
    defaultHotLimit: bigint;
    feePayer: Keypair;
  }): Promise<VaultTxResult> {
    if (params.ed25519Pk.length !== ED25519_PK_BYTES) {
      throw new Error(`ed25519Pk must be ${ED25519_PK_BYTES} bytes`);
    }
    if (params.pqPkHash.length !== 32) {
      throw new Error("pqPkHash must be 32 bytes");
    }

    return this.invokeWithTwoPassAuth({
      fnName: "init",
      args: [
        xdr.ScVal.scvBytes(params.ed25519Pk),
        xdr.ScVal.scvBytes(params.pqPkHash),
        nativeToScVal(params.defaultHotLimit, { type: "i128" }),
      ],
      feePayer: params.feePayer,
    });
  }

  async setAgentPolicy(params: {
    subId: bigint | number;
    agentEd25519Pk: Uint8Array;
    windowLimit: bigint;
    windowSecs: bigint | number;
    expiresAt: bigint | number;
    feePayer: Keypair;
    signer: VaultAuthSigner;
  }): Promise<VaultTxResult> {
    if (params.agentEd25519Pk.length !== ED25519_PK_BYTES) {
      throw new Error(`agentEd25519Pk must be ${ED25519_PK_BYTES} bytes`);
    }

    return this.invokeWithTwoPassAuth({
      fnName: "set_agent_policy",
      args: [
        nativeToScVal(BigInt(params.subId), { type: "u64" }),
        xdr.ScVal.scvBytes(params.agentEd25519Pk),
        nativeToScVal(params.windowLimit, { type: "i128" }),
        nativeToScVal(BigInt(params.windowSecs), { type: "u64" }),
        nativeToScVal(BigInt(params.expiresAt), { type: "u64" }),
      ],
      feePayer: params.feePayer,
      vaultSigner: params.signer,
    });
  }

  async deposit(params: {
    from: Keypair;
    subId: bigint | number;
    asset: string;
    amount: bigint;
    feePayer?: Keypair;
  }): Promise<VaultTxResult & { muxedAddress: string }> {
    const muxedAddress = this.deriveMuxedAddress(params.subId);
    const feePayer = params.feePayer ?? params.from;
    const extraEd25519Signers =
      feePayer.publicKey() === params.from.publicKey() ? [] : [params.from];

    const res = await this.invokeWithTwoPassAuth({
      fnName: "deposit",
      args: [
        Address.fromString(params.from.publicKey()).toScVal(),
        Address.fromString(muxedAddress).toScVal(),
        Address.fromString(params.asset).toScVal(),
        nativeToScVal(params.amount, { type: "i128" }),
      ],
      feePayer,
      extraEd25519Signers,
    });

    return {
      ...res,
      muxedAddress,
    };
  }

  async withdraw(params: {
    subId: bigint | number;
    asset: string;
    to: string;
    amount: bigint;
    feePayer: Keypair;
    signer: VaultAuthSigner;
  }): Promise<VaultTxResult> {
    return this.invokeWithTwoPassAuth({
      fnName: "withdraw",
      args: [
        nativeToScVal(BigInt(params.subId), { type: "u64" }),
        Address.fromString(params.asset).toScVal(),
        Address.fromString(params.to).toScVal(),
        nativeToScVal(params.amount, { type: "i128" }),
      ],
      feePayer: params.feePayer,
      vaultSigner: params.signer,
    });
  }

  async triggerQDayLockdown(params: {
    feePayer: Keypair;
    signer: VaultAuthSigner;
  }): Promise<VaultTxResult> {
    return this.invokeWithTwoPassAuth({
      fnName: "trigger_qday_lockdown",
      args: [],
      feePayer: params.feePayer,
      vaultSigner: params.signer,
    });
  }

  async liftQDayLockdown(params: {
    feePayer: Keypair;
    signer: VaultAuthSigner;
  }): Promise<VaultTxResult> {
    return this.invokeWithTwoPassAuth({
      fnName: "lift_qday_lockdown",
      args: [],
      feePayer: params.feePayer,
      vaultSigner: params.signer,
    });
  }

  async rotatePqKey(params: {
    newPqPkHash: Uint8Array;
    feePayer: Keypair;
    signer: VaultAuthSigner;
  }): Promise<VaultTxResult> {
    if (params.newPqPkHash.length !== 32) {
      throw new Error("newPqPkHash must be 32 bytes");
    }
    return this.invokeWithTwoPassAuth({
      fnName: "rotate_pq_key",
      args: [xdr.ScVal.scvBytes(params.newPqPkHash)],
      feePayer: params.feePayer,
      vaultSigner: params.signer,
    });
  }

  async getConfig(sourcePublicKey?: string): Promise<VaultConfigView> {
    const retval = await this.invokeReadOnly("get_config", [], sourcePublicKey);
    const native = scValToNative(retval) as {
      ed25519_pk: Uint8Array;
      pq_pk_hash: Uint8Array;
      default_hot_limit: bigint;
      pq_only_mode: boolean;
    };
    const ed25519Pk = toUint8Array(native.ed25519_pk);
    const pqPkHash = toUint8Array(native.pq_pk_hash);
    return {
      ed25519Pk,
      ed25519PkHex: bytesToHex(ed25519Pk),
      pqPkHash,
      pqPkHashHex: bytesToHex(pqPkHash),
      defaultHotLimit: BigInt(native.default_hot_limit),
      pqOnlyMode: native.pq_only_mode === true,
    };
  }

  async getSubBalance(
    asset: string,
    subId: bigint | number,
    sourcePublicKey?: string,
  ): Promise<bigint> {
    const retval = await this.invokeReadOnly(
      "get_sub_balance",
      [Address.fromString(asset).toScVal(), nativeToScVal(BigInt(subId), { type: "u64" })],
      sourcePublicKey,
    );
    return BigInt(scValToNative(retval));
  }

  async getSubPolicy(
    subId: bigint | number,
    sourcePublicKey?: string,
  ): Promise<SubPolicyView | null> {
    const retval = await this.invokeReadOnly(
      "get_sub_policy",
      [nativeToScVal(BigInt(subId), { type: "u64" })],
      sourcePublicKey,
    );
    const native = scValToNative(retval) as {
      agent_ed25519_pk: Uint8Array;
      window_limit: bigint;
      window_secs: bigint;
      expires_at: bigint;
    } | null;
    if (!native) {
      return null;
    }
    const agentEd25519Pk = toUint8Array(native.agent_ed25519_pk);
    return {
      agentEd25519Pk,
      agentEd25519PkHex: bytesToHex(agentEd25519Pk),
      windowLimit: BigInt(native.window_limit),
      windowSecs: BigInt(native.window_secs),
      expiresAt: BigInt(native.expires_at),
    };
  }

  async getWindowSpent(subId: bigint | number, sourcePublicKey?: string): Promise<bigint> {
    const retval = await this.invokeReadOnly(
      "get_window_spent",
      [nativeToScVal(BigInt(subId), { type: "u64" })],
      sourcePublicKey,
    );
    return BigInt(scValToNative(retval));
  }

  async listSubAccounts(sourcePublicKey?: string): Promise<bigint[]> {
    const retval = await this.invokeReadOnly("list_sub_accounts", [], sourcePublicKey);
    const list = scValToNative(retval) as Array<bigint | number>;
    return list.map((id) => BigInt(id));
  }

  /**
   * x402 Client Step: Runs Pass 1 (`record`) simulation for `withdraw(subId, asset, to, amount)`
   * and signs the vault's `SorobanAuthorizationEntry` locally (Ed25519 or FIPS 204 ML-DSA-65)
   * without submitting a transaction. Returns compact base64 XDR suitable for `PAYMENT-SIGNATURE`.
   */
  async prepareSignedWithdrawAuthEntry(params: {
    subId: bigint | number;
    asset: string;
    to: string;
    amount: bigint;
    signer: VaultAuthSigner;
    sourcePublicKey?: string;
    validForLedgers?: number;
  }): Promise<SignedWithdrawAuthPayload> {
    const source = new Account(params.sourcePublicKey ?? DUMMY_READ_ACCOUNT, "0");
    const tx = new TransactionBuilder(source, {
      fee: BASE_FEE,
      networkPassphrase: this.networkPassphrase,
    })
      .addOperation(
        Operation.invokeContractFunction({
          contract: this.contractId,
          function: "withdraw",
          args: [
            nativeToScVal(BigInt(params.subId), { type: "u64" }),
            Address.fromString(params.asset).toScVal(),
            Address.fromString(params.to).toScVal(),
            nativeToScVal(params.amount, { type: "i128" }),
          ],
        }),
      )
      .setTimeout(120)
      .build();

    const recorded = await simulateWithRetry(this.server, tx);
    if (!rpc.Api.isSimulationSuccess(recorded)) {
      const errMsg = rpc.Api.isSimulationError(recorded)
        ? recorded.error
        : "simulation requires state restoration";
      throw new VaultSimulationError("record", errMsg);
    }

    const pass1CpuInstructions = extractCpuInstructions(recorded);
    const recordedAuth = recorded.result?.auth ?? [];
    const vaultEntry = recordedAuth.find((e) => inspectAuthEntry(e).address === this.contractId);
    if (!vaultEntry) {
      throw new Error(`No vault authorization entry recorded for ${this.contractId}`);
    }

    const { sequence } = await this.server.getLatestLedger();
    const validUntil = sequence + (params.validForLedgers ?? 60);

    const signedEntry = await authorizeEntry(
      vaultEntry,
      async (_preimage, payload) => ({
        signatureScVal: buildAuthProofScVal(params.signer, payload),
      }),
      validUntil,
      this.networkPassphrase,
    );

    return {
      vaultContractId: this.contractId,
      subId: BigInt(params.subId).toString(),
      authTier: params.signer.mode,
      signatureExpirationLedger: validUntil,
      pass1CpuInstructions,
      signatureBytes: signaturePayloadBytes(params.signer.mode),
      authEntryXdr: signedEntry.toXDR("base64"),
    };
  }

  /**
   * x402 Facilitator Step: Verifies a client-signed `SorobanAuthorizationEntry` binds exact
   * `(contractId, "withdraw", subId, asset, to, amount)`, runs Pass 2 (`enforce`) simulation,
   * sponsors transaction fees with `feePayer`, submits to Stellar, and polls for confirmation.
   */
  async settleSignedWithdrawAuthEntry(params: {
    subId: bigint | number;
    asset: string;
    to: string;
    amount: bigint;
    authEntryXdr: string;
    authTier: VaultAuthSigner["mode"];
    feePayer: Keypair;
    pass1CpuInstructions?: number;
  }): Promise<VaultTxResult> {
    const entry = xdr.SorobanAuthorizationEntry.fromXDR(params.authEntryXdr, "base64");
    const info = inspectAuthEntry(entry);
    if (info.address !== this.contractId) {
      throw new Error(
        `Signed auth entry targets ${info.address ?? "unknown"}, expected vault ${this.contractId}`,
      );
    }

    const fnUnion = entry.rootInvocation.function;
    if (fnUnion.type !== "sorobanAuthorizedFunctionTypeContractFn") {
      throw new Error(`Unexpected authorized function type: ${fnUnion.type}`);
    }

    const contractFn = fnUnion.contractFn;
    const targetContract = Address.fromScAddress(contractFn.contractAddress).toString();
    const fnName = contractFn.functionName.toString();
    if (targetContract !== this.contractId || fnName !== "withdraw") {
      throw new Error(
        `Auth entry binds ${targetContract}.${fnName}, expected ${this.contractId}.withdraw`,
      );
    }

    if (contractFn.args.length !== 4) {
      throw new Error(`Expected 4 withdraw arguments, got ${contractFn.args.length}`);
    }

    const argSubId = BigInt(scValToNative(contractFn.args[0]));
    const argAsset = String(scValToNative(contractFn.args[1]));
    const argTo = String(scValToNative(contractFn.args[2]));
    const argAmount = BigInt(scValToNative(contractFn.args[3]));

    if (
      argSubId !== BigInt(params.subId) ||
      argAsset !== params.asset ||
      argTo !== params.to ||
      argAmount !== params.amount
    ) {
      throw new Error(
        `Auth entry argument mismatch: got (subId=${argSubId}, asset=${argAsset}, to=${argTo}, amount=${argAmount}), ` +
          `expected (subId=${params.subId}, asset=${params.asset}, to=${params.to}, amount=${params.amount})`,
      );
    }

    const feePayerAccount = await this.server.getAccount(params.feePayer.publicKey());
    const source = new Account(feePayerAccount.accountId(), feePayerAccount.sequenceNumber());

    const signedTx = new TransactionBuilder(source, {
      fee: BASE_FEE,
      networkPassphrase: this.networkPassphrase,
    })
      .addOperation(
        Operation.invokeContractFunction({
          contract: this.contractId,
          function: "withdraw",
          args: [
            nativeToScVal(BigInt(params.subId), { type: "u64" }),
            Address.fromString(params.asset).toScVal(),
            Address.fromString(params.to).toScVal(),
            nativeToScVal(params.amount, { type: "i128" }),
          ],
          auth: [entry],
        }),
      )
      .setTimeout(120)
      .build();

    const enforced = await simulateWithRetry(this.server, signedTx, "enforce");
    if (!rpc.Api.isSimulationSuccess(enforced)) {
      const errMsg = rpc.Api.isSimulationError(enforced)
        ? enforced.error
        : "enforcing simulation requires state restoration";
      throw new VaultSimulationError("enforce", errMsg, params.pass1CpuInstructions);
    }

    const cpuInstructions = extractCpuInstructions(enforced);
    const minResourceFee = enforced.minResourceFee;

    const assembled = rpc.assembleTransaction(signedTx, enforced).build();
    assembled.sign(params.feePayer);

    const sent = await this.server.sendTransaction(assembled);
    if (sent.status !== "PENDING") {
      throw new Error(
        `Facilitator sendTransaction failed (${sent.status}): ${JSON.stringify(sent.errorResult ?? sent)}`,
      );
    }

    const polled = await this.server.pollTransaction(sent.hash);
    if (polled.status !== rpc.Api.GetTransactionStatus.SUCCESS) {
      throw new Error(`Transaction ${sent.hash} failed on-chain with status ${polled.status}`);
    }

    return {
      hash: sent.hash,
      ledger: polled.ledger,
      cpuInstructions,
      pass1CpuInstructions: params.pass1CpuInstructions ?? cpuInstructions,
      minResourceFee,
      authMode: params.authTier,
      signatureBytes: signaturePayloadBytes(params.authTier),
      explorerUrl: this.explorerUrl(sent.hash),
    };
  }
}

/**
 * Deploys a fresh `AegisWVault` instance directly from the already-uploaded Protocol 30 Wasm hash
 * on Stellar Testnet (works in both browsers and Node.js with zero CLI required).
 */
export async function deployVaultFromWasmHash(params: {
  feePayer: Keypair;
  wasmHashHex?: string;
  rpcUrl?: string;
  networkPassphrase?: string;
}): Promise<DeployVaultResult> {
  const rpcUrl = params.rpcUrl ?? TESTNET_RPC_URL;
  const networkPassphrase = params.networkPassphrase ?? Networks.TESTNET;
  const wasmHash = hexToBytes(params.wasmHashHex ?? AEGISW_TESTNET_WASM_HASH);
  const salt = new Uint8Array(32);
  globalThis.crypto.getRandomValues(salt);

  const server = new rpc.Server(rpcUrl);
  const account = await server.getAccount(params.feePayer.publicKey());

  const tx = new TransactionBuilder(account, {
    fee: BASE_FEE,
    networkPassphrase,
  })
    .addOperation(
      Operation.createCustomContract({
        address: Address.fromString(params.feePayer.publicKey()),
        wasmHash,
        salt,
      }),
    )
    .setTimeout(120)
    .build();

  const sim = await simulateWithRetry(server, tx);
  if (!rpc.Api.isSimulationSuccess(sim)) {
    const errMsg = rpc.Api.isSimulationError(sim)
      ? sim.error
      : "simulation requires state restoration";
    throw new VaultSimulationError("record", errMsg);
  }

  const cpuInstructions = extractCpuInstructions(sim);
  const assembled = rpc.assembleTransaction(tx, sim).build();
  assembled.sign(params.feePayer);

  const sent = await server.sendTransaction(assembled);
  if (sent.status !== "PENDING") {
    throw new Error(`Vault deploy sendTransaction failed (${sent.status})`);
  }

  const polled = await server.pollTransaction(sent.hash);
  if (polled.status !== rpc.Api.GetTransactionStatus.SUCCESS || !polled.returnValue) {
    throw new Error(`Vault deploy transaction ${sent.hash} failed with status ${polled.status}`);
  }

  const contractId = String(scValToNative(polled.returnValue));
  const net = networkPassphrase === Networks.PUBLIC ? "public" : "testnet";
  return {
    contractId,
    txHash: sent.hash,
    ledger: polled.ledger,
    cpuInstructions,
    explorerUrl: `https://stellar.expert/explorer/${net}/tx/${sent.hash}`,
  };
}
