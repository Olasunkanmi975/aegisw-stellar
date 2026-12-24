import type { IncomingMessage, ServerResponse } from "node:http";
import { Keypair, Networks } from "@stellar/stellar-sdk";
import {
  AEGISW_PQ_CONTEXT_STRING,
  AegisWClient,
  TESTNET_NATIVE_XLM_SAC,
  TESTNET_RPC_URL,
  VaultSimulationError,
  type VaultAuthSigner,
  deriveSubAccountAddress,
  ensureBaseContractId,
  fundWithFriendbot,
  stroopsToXlm,
} from "@aegisw/sdk";

export const DEFAULT_VERIFIED_CONTRACT_ID =
  "CB73UNTEBAGL67QDOPMYOH2NQ3MHWIYJSCQVSJ4K25J5GFPJMPO6N7W6";

export type SignalTier = "standard" | "deep-audit";

interface TierConfig {
  tier: SignalTier;
  amountStroops: bigint;
  priceXlm: string;
  description: string;
}

const TIERS: Record<SignalTier, TierConfig> = {
  standard: {
    tier: "standard",
    amountStroops: 150_000_000n, // 15 XLM
    priceXlm: "15",
    description: "AegisW Institutional Treasury Signal (Standard Tier — 15 XLM)",
  },
  "deep-audit": {
    tier: "deep-audit",
    amountStroops: 600_000_000n, // 60 XLM
    priceXlm: "60",
    description: "AegisW Quantum Risk & Liquidity Deep Audit (High-Value Tier — 60 XLM)",
  },
};

export interface X402PaymentSignatureHeader {
  x402Version?: number;
  subId: string;
  authTier: VaultAuthSigner["mode"];
  vaultContractId: string;
  signatureExpirationLedger: number;
  pass1CpuInstructions?: number;
  authEntryXdr: string;
}

let cachedFacilitatorPromise: Promise<Keypair> | null = null;

async function getFacilitatorKeypair(): Promise<Keypair> {
  if (!cachedFacilitatorPromise) {
    cachedFacilitatorPromise = (async () => {
      const envSecret = process.env.FACILITATOR_SECRET_KEY?.trim();
      const kp = envSecret ? Keypair.fromSecret(envSecret) : Keypair.random();
      await fundWithFriendbot(kp.publicKey());
      return kp;
    })().catch((err) => {
      cachedFacilitatorPromise = null;
      throw err;
    });
  }
  return cachedFacilitatorPromise;
}

function encodeBase64Json(obj: unknown): string {
  return Buffer.from(JSON.stringify(obj), "utf8").toString("base64");
}

function decodeBase64Json<T>(headerValue: string): T {
  const json = Buffer.from(headerValue.trim(), "base64").toString("utf8");
  return JSON.parse(json) as T;
}

function setCommonHeaders(res: ServerResponse) {
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, PAYMENT-SIGNATURE");
  res.setHeader("Access-Control-Expose-Headers", "PAYMENT-REQUIRED, PAYMENT-RESPONSE");
  res.setHeader("Cache-Control", "no-store");
}

function buildPaymentRequiredPayload(opts: {
  resourceUrl: string;
  tierCfg: TierConfig;
  payTo: string;
  vaultContractId: string;
}) {
  return {
    x402Version: 2,
    resource: {
      url: opts.resourceUrl,
      description: opts.tierCfg.description,
      mimeType: "application/json",
    },
    accepts: [
      {
        scheme: "aegisw-exact",
        network: "stellar:testnet",
        asset: TESTNET_NATIVE_XLM_SAC,
        amount: opts.tierCfg.amountStroops.toString(),
        payTo: opts.payTo,
        maxTimeoutSeconds: 60,
        extra: {
          areFeesSponsored: true,
          vaultContractId: opts.vaultContractId,
          authContext: AEGISW_PQ_CONTEXT_STRING,
        },
      },
    ],
  };
}

function buildProtectedSignal(tierCfg: TierConfig, txHash: string, payerSubAccount: string) {
  const generatedAt = new Date().toISOString();
  if (tierCfg.tier === "standard") {
    return {
      tier: "standard",
      title: "Stellar Protocol 30 Liquidity & Treasury Pulse",
      generatedAt,
      settledTx: txHash,
      payerSubAccount,
      metrics: {
        xlmUsdcDepthSpreadBps: 4.2,
        sorobanBaseFeeStroops: 100,
        recommendedHotWindowXlm: 40,
        quantumMigrationReadiness: "STAGE_1_ACTIVE_CAP87",
        signal: "ACCUMULATE_RWA_TBILL_POOL",
        confidence: 0.91,
      },
    };
  }

  return {
    tier: "deep-audit",
    title: "Institutional Post-Quantum Custody & Counterparty Deep Audit",
    generatedAt,
    settledTx: txHash,
    payerSubAccount,
    metrics: {
      fips204ParameterSet: "ML-DSA-65 (NIST Category 3)",
      signatureOverheadBytes: 3309,
      commitmentStorageSavingsPct: 98.36,
      splitTxWindowAuditStatus: "ENFORCED_IN_CHECK_AUTH",
      counterpartyRiskScore: "AA+ (LOW_QUANTUM_EXPOSURE)",
      rebalanceAllocation: [
        { pool: "Stellar Native XLM Reserve", weightPct: 45 },
        { pool: "Tokenized T-Bill SAC Vault", weightPct: 40 },
        { pool: "Autonomous x402 Agent Float", weightPct: 15 },
      ],
    },
  };
}

async function diagnoseRejectionReason(
  client: AegisWClient,
  subId: bigint,
  amount: bigint,
  authTier: VaultAuthSigner["mode"],
): Promise<{ reason: string; escalationRequired: boolean }> {
  try {
    const [config, policy, windowSpent, subBalance] = await Promise.all([
      client.getConfig(),
      client.getSubPolicy(subId),
      client.getWindowSpent(subId),
      client.getSubBalance(TESTNET_NATIVE_XLM_SAC, subId),
    ]);

    if (subBalance < amount) {
      return {
        reason: `Insufficient Sub-Account #${subId} balance (${stroopsToXlm(subBalance)} XLM available < ${stroopsToXlm(amount)} XLM required). Deposit Testnet XLM to W... first.`,
        escalationRequired: false,
      };
    }

    if (config.pqOnlyMode && authTier === "HotEd25519") {
      return {
        reason:
          "Q-Day Circuit Breaker is active (pq_only_mode = true). Classical Ed25519 agent session keys are frozen on-chain; ML-DSA-65 authorization is required.",
        escalationRequired: true,
      };
    }

    if (authTier === "HotEd25519") {
      if (!policy) {
        return {
          reason: `No active agent session policy configured for Sub-Account #${subId}. Co-sign with Hybrid ML-DSA-65.`,
          escalationRequired: true,
        };
      }
      const nowSecs = BigInt(Math.floor(Date.now() / 1000));
      if (policy.expiresAt === 0n || nowSecs > policy.expiresAt) {
        return {
          reason: `Agent session key for Sub-Account #${subId} is expired or disabled. Co-sign with Hybrid ML-DSA-65.`,
          escalationRequired: true,
        };
      }
      if (windowSpent + amount > policy.windowLimit) {
        return {
          reason: `Rolling window cap exceeded (${stroopsToXlm(windowSpent)} + ${stroopsToXlm(amount)} = ${stroopsToXlm(windowSpent + amount)} XLM > ${stroopsToXlm(policy.windowLimit)} XLM limit). Escalate to Post-Quantum ML-DSA-65 Hybrid co-signature.`,
          escalationRequired: true,
        };
      }
    }

    return {
      reason:
        "Vault __check_auth rejected the signature or key commitment. Verify ML-DSA-65 key rotation status or re-sign with Hybrid ML-DSA-65.",
      escalationRequired: authTier === "HotEd25519",
    };
  } catch {
    return {
      reason:
        "Soroban enforcing simulation rejected __check_auth (rolling window cap, Q-Day lockdown, or invalid signature).",
      escalationRequired: authTier === "HotEd25519",
    };
  }
}

export async function handleX402SignalRequest(
  req: IncomingMessage,
  res: ServerResponse,
): Promise<void> {
  setCommonHeaders(res);

  if (req.method === "OPTIONS") {
    res.statusCode = 204;
    res.end();
    return;
  }

  if (req.method !== "GET") {
    res.statusCode = 405;
    res.end(JSON.stringify({ error: "Method Not Allowed. Use GET." }));
    return;
  }

  try {
    const url = new URL(req.url ?? "/api/x402/signal", "http://localhost");
    const rawTier = (url.searchParams.get("tier") ?? "standard") as SignalTier;
    const tierCfg = TIERS[rawTier];
    if (!tierCfg) {
      res.statusCode = 400;
      res.end(
        JSON.stringify({
          error: `Unsupported tier '${rawTier}'. Use 'standard' (15 XLM) or 'deep-audit' (60 XLM).`,
        }),
      );
      return;
    }

    const defaultVault =
      process.env.VITE_VAULT_CONTRACT_ID ||
      process.env.AEGISW_CONTRACT_ID ||
      DEFAULT_VERIFIED_CONTRACT_ID;
    const requestedVault = url.searchParams.get("vault")?.trim() || defaultVault;
    const vaultContractId = ensureBaseContractId(requestedVault);
    const rpcUrl = process.env.STELLAR_RPC_URL || process.env.VITE_STELLAR_RPC_URL || TESTNET_RPC_URL;

    const facilitator = await getFacilitatorKeypair();
    const payTo = facilitator.publicKey();
    const resourceUrl = `${url.pathname}?tier=${tierCfg.tier}`;

    const paymentRequired = buildPaymentRequiredPayload({
      resourceUrl,
      tierCfg,
      payTo,
      vaultContractId,
    });
    const paymentRequiredB64 = encodeBase64Json(paymentRequired);

    const paymentSigRaw = req.headers["payment-signature"];
    const paymentSigHeader = Array.isArray(paymentSigRaw) ? paymentSigRaw[0] : paymentSigRaw;

    // 1. Unpaid request -> HTTP 402 Payment Required with spec-compliant x402 v2 header
    if (!paymentSigHeader) {
      res.statusCode = 402;
      res.setHeader("PAYMENT-REQUIRED", paymentRequiredB64);
      res.end(
        JSON.stringify({
          error: "Payment Required",
          x402Version: 2,
          tier: tierCfg.tier,
          priceXlm: tierCfg.priceXlm,
          paymentRequired,
        }),
      );
      return;
    }

    // 2. Paid retry -> decode PAYMENT-SIGNATURE, verify auth entry, run Pass 2 enforce sim, sponsor & submit
    let parsedSig: X402PaymentSignatureHeader;
    try {
      parsedSig = decodeBase64Json<X402PaymentSignatureHeader>(paymentSigHeader);
    } catch {
      res.statusCode = 400;
      res.setHeader("PAYMENT-REQUIRED", paymentRequiredB64);
      res.end(JSON.stringify({ error: "Invalid Base64-JSON in PAYMENT-SIGNATURE header" }));
      return;
    }

    if (!parsedSig.authEntryXdr || !parsedSig.subId || !parsedSig.authTier) {
      res.statusCode = 400;
      res.setHeader("PAYMENT-REQUIRED", paymentRequiredB64);
      res.end(
        JSON.stringify({
          error: "PAYMENT-SIGNATURE missing required fields (subId, authTier, authEntryXdr)",
        }),
      );
      return;
    }

    const sigVaultId = ensureBaseContractId(parsedSig.vaultContractId || vaultContractId);
    if (sigVaultId !== vaultContractId) {
      res.statusCode = 400;
      res.setHeader("PAYMENT-REQUIRED", paymentRequiredB64);
      res.end(
        JSON.stringify({
          error: `PAYMENT-SIGNATURE vaultContractId (${sigVaultId}) does not match quoted vault (${vaultContractId})`,
        }),
      );
      return;
    }

    const client = new AegisWClient({
      contractId: vaultContractId,
      rpcUrl,
      networkPassphrase: Networks.TESTNET,
    });
    const subId = BigInt(parsedSig.subId);

    try {
      const settled = await client.settleSignedWithdrawAuthEntry({
        subId,
        asset: TESTNET_NATIVE_XLM_SAC,
        to: payTo,
        amount: tierCfg.amountStroops,
        authEntryXdr: parsedSig.authEntryXdr,
        authTier: parsedSig.authTier,
        feePayer: facilitator,
        pass1CpuInstructions: parsedSig.pass1CpuInstructions,
      });

      const payerSubAccount = deriveSubAccountAddress(vaultContractId, subId);
      const paymentResponse = {
        success: true,
        network: "stellar:testnet",
        transaction: settled.hash,
        ledger: settled.ledger,
        authTier: settled.authMode,
        cpuInstructions: settled.cpuInstructions,
        pass1CpuInstructions: settled.pass1CpuInstructions,
        minResourceFee: settled.minResourceFee,
        signatureBytes: settled.signatureBytes,
        payerSubAccount,
        explorerUrl: settled.explorerUrl,
      };

      res.statusCode = 200;
      res.setHeader("PAYMENT-RESPONSE", encodeBase64Json(paymentResponse));
      res.end(
        JSON.stringify({
          settled: true,
          paymentResponse,
          signal: buildProtectedSignal(tierCfg, settled.hash, payerSubAccount),
        }),
      );
      return;
    } catch (err) {
      if (err instanceof VaultSimulationError) {
        const diagnosis = await diagnoseRejectionReason(
          client,
          subId,
          tierCfg.amountStroops,
          parsedSig.authTier,
        );
        res.statusCode = 402;
        res.setHeader("PAYMENT-REQUIRED", paymentRequiredB64);
        res.end(
          JSON.stringify({
            settled: false,
            escalationRequired: diagnosis.escalationRequired,
            reason: diagnosis.reason,
            sorobanError: err.rpcError,
            requiredAuth: "Hybrid (Ed25519 + ML-DSA-65)",
            paymentRequired,
          }),
        );
        return;
      }

      const msg = err instanceof Error ? err.message : String(err);
      res.statusCode = 402;
      res.setHeader("PAYMENT-REQUIRED", paymentRequiredB64);
      res.end(
        JSON.stringify({
          settled: false,
          escalationRequired: false,
          reason: msg,
          sorobanError: msg,
          requiredAuth: "Hybrid (Ed25519 + ML-DSA-65)",
        }),
      );
      return;
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    res.statusCode = 500;
    res.end(JSON.stringify({ error: `Facilitator internal error: ${msg}` }));
  }
}
