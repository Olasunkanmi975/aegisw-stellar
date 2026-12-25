import { Keypair, Networks } from "@stellar/stellar-sdk";
import {
  AEGISW_TESTNET_WASM_HASH,
  AegisWClient,
  TESTNET_NATIVE_XLM_SAC,
  TESTNET_RPC_URL,
  type MlDsa65Keypair,
  type VaultTxResult,
  bytesToHex,
  deployVaultFromWasmHash,
  deriveSubAccountAddress,
  fundWithFriendbot,
  generateMlDsa65Keypair,
  hexToBytes,
  xlmToStroops,
} from "@aegisw/sdk";

export const SANDBOX_STORAGE_KEY = "aegisw_testnet_sandbox_v1";

export interface SandboxSession {
  contractId: string;
  rpcUrl: string;
  feePayerSecret: string;
  masterEdSecret: string;
  agentEdSecret: string;
  pqSeedHex: string;
  pqGeneration: number;
  subId: number;
  windowLimitXlm: number;
  windowSecs: number;
  createdAt: string;
}

export interface HydratedSandbox {
  session: SandboxSession;
  client: AegisWClient;
  feePayer: Keypair;
  masterEd: Keypair;
  agentEd: Keypair;
  pqKeypair: MlDsa65Keypair;
  muxedAddress: string;
}

export interface WireEvent {
  id: string;
  timestamp: string;
  kind: "http-402" | "http-200" | "http-402-rejected" | "onchain-tx";
  title: string;
  subtitle: string;
  statusCode?: number;
  authMode?: string;
  cpuInstructions?: number;
  pass1CpuInstructions?: number;
  signatureBytes?: number;
  txHash?: string;
  explorerUrl?: string;
  headers?: Record<string, unknown>;
  body?: unknown;
}

export function encodeBrowserBase64Json(obj: unknown): string {
  const bytes = new TextEncoder().encode(JSON.stringify(obj));
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

export function decodeBrowserBase64Json<T>(b64: string): T {
  const binary = atob(b64.trim());
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  const text = new TextDecoder().decode(bytes);
  return JSON.parse(text) as T;
}

export function loadSavedSandbox(): SandboxSession | null {
  try {
    const raw = localStorage.getItem(SANDBOX_STORAGE_KEY);
    if (!raw) return null;
    return JSON.parse(raw) as SandboxSession;
  } catch {
    return null;
  }
}

export function saveSandbox(session: SandboxSession): void {
  localStorage.setItem(SANDBOX_STORAGE_KEY, JSON.stringify(session));
}

export function clearSavedSandbox(): void {
  localStorage.removeItem(SANDBOX_STORAGE_KEY);
}

export function hydrateSandbox(session: SandboxSession): HydratedSandbox {
  const feePayer = Keypair.fromSecret(session.feePayerSecret);
  const masterEd = Keypair.fromSecret(session.masterEdSecret);
  const agentEd = Keypair.fromSecret(session.agentEdSecret);
  const pqKeypair = generateMlDsa65Keypair(hexToBytes(session.pqSeedHex));
  const client = new AegisWClient({
    contractId: session.contractId,
    rpcUrl: session.rpcUrl,
    networkPassphrase: Networks.TESTNET,
  });
  const muxedAddress = deriveSubAccountAddress(session.contractId, BigInt(session.subId));

  return {
    session,
    client,
    feePayer,
    masterEd,
    agentEd,
    pqKeypair,
    muxedAddress,
  };
}

export interface SpinUpResult {
  hydrated: HydratedSandbox;
  initialConfig: {
    ed25519Pk: Uint8Array;
    ed25519PkHex: string;
    pqPkHash: Uint8Array;
    pqPkHashHex: string;
    defaultHotLimit: bigint;
    pqOnlyMode: boolean;
  };
  events: WireEvent[];
  lastHybridTx: VaultTxResult;
}

export async function spinUpFreshSandboxVault(
  rpcUrl: string = TESTNET_RPC_URL,
  onStatus?: (stepText: string) => void,
): Promise<SpinUpResult> {
  // Always clear any stale localStorage sandbox / lockdown state before provisioning a new vault.
  clearSavedSandbox();

  const events: WireEvent[] = [];
  const makeId = () => `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const nowStr = () => new Date().toLocaleTimeString();

  onStatus?.("1/5 Generating ephemeral Ed25519 and FIPS 204 ML-DSA-65 keys, funding via Friendbot...");
  const feePayer = Keypair.random();
  const masterEd = Keypair.random();
  const agentEd = Keypair.random();
  const pqKeypair = generateMlDsa65Keypair();
  await fundWithFriendbot(feePayer.publicKey());

  onStatus?.("2/5 Deploying fresh AegisWVault instance on Stellar Testnet from Protocol 30 Wasm...");
  const deployed = await deployVaultFromWasmHash({
    feePayer,
    wasmHashHex: AEGISW_TESTNET_WASM_HASH,
    rpcUrl,
    networkPassphrase: Networks.TESTNET,
  });

  events.unshift({
    id: makeId(),
    timestamp: nowStr(),
    kind: "onchain-tx",
    title: "Deployed Fresh AegisWVault (CAP-84 + CAP-87)",
    subtitle: `Contract ${deployed.contractId}`,
    authMode: "SourceAccount",
    cpuInstructions: deployed.cpuInstructions,
    txHash: deployed.txHash,
    explorerUrl: deployed.explorerUrl,
    body: {
      contractId: deployed.contractId,
      wasmHash: AEGISW_TESTNET_WASM_HASH,
      ledger: deployed.ledger,
    },
  });

  const client = new AegisWClient({
    contractId: deployed.contractId,
    rpcUrl,
    networkPassphrase: Networks.TESTNET,
  });

  const subId = 1042;
  const windowLimitXlm = 40;
  const windowSecs = 3600;
  const windowLimitStroops = xlmToStroops(windowLimitXlm);

  onStatus?.("3/5 Initializing vault with Master Ed25519 and SHA-256 ML-DSA-65 commitment...");
  const initTx = await client.init({
    ed25519Pk: new Uint8Array(masterEd.rawPublicKey()),
    pqPkHash: pqKeypair.commitment,
    defaultHotLimit: windowLimitStroops,
    feePayer,
  });
  events.unshift({
    id: makeId(),
    timestamp: nowStr(),
    kind: "onchain-tx",
    title: "Initialized Vault Config (32 B SHA-256 PQ Commitment)",
    subtitle: `PQ Commitment ${pqKeypair.commitmentHex.slice(0, 18)}...`,
    authMode: initTx.authMode,
    cpuInstructions: initTx.cpuInstructions,
    pass1CpuInstructions: initTx.pass1CpuInstructions,
    signatureBytes: initTx.signatureBytes,
    txHash: initTx.hash,
    explorerUrl: initTx.explorerUrl,
  });

  onStatus?.("4/5 Binding Sub-Account #1042 AI Agent Session Key (40 XLM / 1h cap) via ML-DSA-65 Hybrid...");
  const nowSecs = BigInt(Math.floor(Date.now() / 1000));
  const policyTx = await client.setAgentPolicy({
    subId,
    agentEd25519Pk: new Uint8Array(agentEd.rawPublicKey()),
    windowLimit: windowLimitStroops,
    windowSecs,
    expiresAt: nowSecs + 86400n,
    feePayer,
    signer: {
      mode: "Hybrid",
      masterKeypair: masterEd,
      pqKeypair,
    },
  });
  events.unshift({
    id: makeId(),
    timestamp: nowStr(),
    kind: "onchain-tx",
    title: "Bound Agent Session Policy #1042 (40 XLM / 1h Rolling Cap)",
    subtitle: "Signed with Hybrid (Ed25519 + FIPS 204 ML-DSA-65)",
    authMode: policyTx.authMode,
    cpuInstructions: policyTx.cpuInstructions,
    pass1CpuInstructions: policyTx.pass1CpuInstructions,
    signatureBytes: policyTx.signatureBytes,
    txHash: policyTx.hash,
    explorerUrl: policyTx.explorerUrl,
  });

  onStatus?.("5/5 Depositing 120 Testnet XLM into Sub-Account #1042 CAP-84 W... address...");
  const depositTx = await client.deposit({
    from: feePayer,
    subId,
    asset: TESTNET_NATIVE_XLM_SAC,
    amount: xlmToStroops(120),
    feePayer,
  });
  events.unshift({
    id: makeId(),
    timestamp: nowStr(),
    kind: "onchain-tx",
    title: "CAP-84 Deposit: 120 XLM to Sub-Account #1042 (W...)",
    subtitle: depositTx.muxedAddress,
    authMode: depositTx.authMode,
    cpuInstructions: depositTx.cpuInstructions,
    pass1CpuInstructions: depositTx.pass1CpuInstructions,
    signatureBytes: depositTx.signatureBytes,
    txHash: depositTx.hash,
    explorerUrl: depositTx.explorerUrl,
  });

  const session: SandboxSession = {
    contractId: deployed.contractId,
    rpcUrl,
    feePayerSecret: feePayer.secret(),
    masterEdSecret: masterEd.secret(),
    agentEdSecret: agentEd.secret(),
    pqSeedHex: bytesToHex(pqKeypair.seed),
    pqGeneration: 1,
    subId,
    windowLimitXlm,
    windowSecs,
    createdAt: new Date().toISOString(),
  };
  saveSandbox(session);

  const masterPkBytes = new Uint8Array(masterEd.rawPublicKey());
  return {
    hydrated: hydrateSandbox(session),
    initialConfig: {
      ed25519Pk: masterPkBytes,
      ed25519PkHex: bytesToHex(masterPkBytes),
      pqPkHash: pqKeypair.commitment,
      pqPkHashHex: pqKeypair.commitmentHex,
      defaultHotLimit: windowLimitStroops,
      pqOnlyMode: false,
    },
    events,
    lastHybridTx: policyTx,
  };
}
