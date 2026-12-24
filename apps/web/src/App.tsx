import { useCallback, useEffect, useMemo, useState } from "react";
import {
  AlertOctagon,
  AlertTriangle,
  Bot,
  CheckCircle2,
  Copy,
  ExternalLink,
  KeyRound,
  Layers,
  Loader2,
  Lock,
  RefreshCw,
  Rocket,
  RotateCcw,
  Shield,
  ShieldAlert,
  Sparkles,
  Unlock,
  Wallet,
} from "lucide-react";
import {
  TESTNET_NATIVE_XLM_SAC,
  TESTNET_RPC_URL,
  type SubPolicyView,
  type VaultConfigView,
  bytesToHex,
  deriveSubAccountAddress,
  fundWithFriendbot,
  generateMlDsa65Keypair,
  stroopsToXlm,
  xlmToStroops,
} from "@aegisw/sdk";
import testnetProof from "../../../deployments/testnet.json";
import { ProofInspectorMode } from "./components/ProofInspectorMode";
import { TelemetryCard, type TelemetrySnapshot } from "./components/TelemetryCard";
import { WireInspector } from "./components/WireInspector";
import {
  type HydratedSandbox,
  type WireEvent,
  clearSavedSandbox,
  decodeBrowserBase64Json,
  encodeBrowserBase64Json,
  hydrateSandbox,
  loadSavedSandbox,
  saveSandbox,
  spinUpFreshSandboxVault,
} from "./lib/sandbox";

type DashboardMode = "sandbox" | "proof";
type SignalTier = "standard" | "deep-audit";

interface PendingEscalation {
  tier: SignalTier;
  priceXlm: string;
  amountStroops: bigint;
  payTo: string;
  reason: string;
  sorobanError: string;
}

interface X402Accept {
  scheme: string;
  network: string;
  asset: string;
  amount: string;
  payTo: string;
  maxTimeoutSeconds: number;
  extra: {
    areFeesSponsored: boolean;
    vaultContractId: string;
    authContext: string;
  };
}

interface X402PaymentRequiredHeader {
  x402Version: number;
  resource: { url: string; description: string; mimeType: string };
  accepts: X402Accept[];
}

interface X402PaymentResponseHeader {
  success: boolean;
  network: string;
  transaction: string;
  ledger: number;
  authTier: "HotEd25519" | "Hybrid" | "PqOnly";
  cpuInstructions: number;
  pass1CpuInstructions?: number;
  minResourceFee: string;
  signatureBytes: number;
  payerSubAccount: string;
  explorerUrl: string;
}

const DEFAULT_TELEMETRY: TelemetrySnapshot = {
  hotCpu: testnetProof.transactions.scenario3_hotSpend1.cpuInstructions,
  hotPass1Cpu: testnetProof.transactions.scenario3_hotSpend1.pass1CpuInstructions,
  pqOnlyCpu: testnetProof.transactions.scenario7_verifyNewPqKey.cpuInstructions,
  hybridCpu: testnetProof.transactions.scenario5_hybridEscalation.cpuInstructions,
  hybridPass1Cpu: testnetProof.transactions.scenario5_hybridEscalation.pass1CpuInstructions,
  lastUpdatedLabel: "Baseline from deployments/testnet.json",
};

export default function App() {
  const rpcUrl =
    (import.meta.env.VITE_STELLAR_RPC_URL as string | undefined) || TESTNET_RPC_URL;

  const [mode, setMode] = useState<DashboardMode>("sandbox");
  const [sandbox, setSandbox] = useState<HydratedSandbox | null>(() => {
    const saved = loadSavedSandbox();
    return saved ? hydrateSandbox(saved) : null;
  });

  // Live on-chain state for Sandbox
  const [config, setConfig] = useState<VaultConfigView | null>(null);
  const [policy, setPolicy] = useState<SubPolicyView | null>(null);
  const [subBalance, setSubBalance] = useState<bigint>(0n);
  const [windowSpent, setWindowSpent] = useState<bigint>(0n);
  const [subIdInput, setSubIdInput] = useState<string>("1042");
  const [depositAmountXlm, setDepositAmountXlm] = useState<string>("50");

  // Operational state
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // x402 state
  const [pendingEscalation, setPendingEscalation] = useState<PendingEscalation | null>(null);
  const [lastSignal, setLastSignal] = useState<unknown>(null);

  // Wire & Telemetry
  const [wireEvents, setWireEvents] = useState<WireEvent[]>([]);
  const [telemetry, setTelemetry] = useState<TelemetrySnapshot>(DEFAULT_TELEMETRY);

  // Judge 6-step milestone checklist
  const [milestones, setMilestones] = useState({
    vaultReady: false,
    hotSpend1: false,
    hotSpend2: false,
    pqEscalated: false,
    qdayTested: false,
    pqRotated: false,
  });

  const activeSubId = useMemo(() => {
    const n = Number.parseInt(subIdInput, 10);
    return Number.isFinite(n) && n >= 0 ? n : 1042;
  }, [subIdInput]);

  const derivedWAddress = useMemo(() => {
    const baseContractId = sandbox?.session.contractId ?? testnetProof.contractId;
    try {
      return deriveSubAccountAddress(baseContractId, BigInt(activeSubId));
    } catch {
      return "";
    }
  }, [sandbox?.session.contractId, activeSubId]);

  const pushWireEvent = useCallback((ev: Omit<WireEvent, "id" | "timestamp">) => {
    const full: WireEvent = {
      ...ev,
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      timestamp: new Date().toLocaleTimeString(),
    };
    setWireEvents((prev) => [full, ...prev].slice(0, 40));
  }, []);

  const refreshSandboxOnChain = useCallback(
    async (target: HydratedSandbox, subIdToRead: number = activeSubId) => {
      try {
        const [cfg, bal, pol, spent] = await Promise.all([
          target.client.getConfig(),
          target.client.getSubBalance(TESTNET_NATIVE_XLM_SAC, BigInt(subIdToRead)),
          target.client.getSubPolicy(BigInt(subIdToRead)),
          target.client.getWindowSpent(BigInt(subIdToRead)),
        ]);
        setConfig(cfg);
        setSubBalance(bal);
        setPolicy(pol);
        setWindowSpent(spent);
        setMilestones((m) => ({
          ...m,
          vaultReady: true,
          hotSpend1: m.hotSpend1 || spent >= xlmToStroops(15),
          hotSpend2: m.hotSpend2 || spent >= xlmToStroops(30),
        }));
      } catch (err) {
        setErrorBanner(
          `On-chain state sync failed: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    },
    [activeSubId],
  );

  useEffect(() => {
    if (sandbox) {
      void refreshSandboxOnChain(sandbox, activeSubId);
    }
  }, [sandbox, activeSubId, refreshSandboxOnChain]);

  const copyToClipboard = (text: string, key: string) => {
    void navigator.clipboard.writeText(text);
    setCopiedId(key);
    setTimeout(() => setCopiedId(null), 1500);
  };

  // Step 1: Spin Up Fresh Testnet Vault
  const handleSpinUpVault = async () => {
    setBusyAction("spinup");
    setErrorBanner(null);
    setPendingEscalation(null);
    setLastSignal(null);
    // Clear any stale vault / lockdown state immediately before provisioning.
    clearSavedSandbox();
    setConfig(null);
    setPolicy(null);
    setSubBalance(0n);
    setWindowSpent(0n);
    try {
      const result = await spinUpFreshSandboxVault(rpcUrl, (msg) => setStatusMessage(msg));
      setSandbox(result.hydrated);
      setConfig(result.initialConfig);
      setSubIdInput(String(result.hydrated.session.subId));
      setWireEvents((prev) => [...result.events, ...prev].slice(0, 40));
      setTelemetry((prev) => ({
        ...prev,
        hybridCpu: result.lastHybridTx.cpuInstructions,
        hybridPass1Cpu: result.lastHybridTx.pass1CpuInstructions,
        lastUpdatedLabel: "Live from fresh Testnet vault deploy",
      }));
      setMilestones({
        vaultReady: true,
        hotSpend1: false,
        hotSpend2: false,
        pqEscalated: false,
        qdayTested: false,
        pqRotated: false,
      });
      await refreshSandboxOnChain(result.hydrated, result.hydrated.session.subId);
      setStatusMessage("Fresh Protocol 30 Testnet vault provisioned & funded with 120 XLM.");
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyAction(null);
    }
  };

  const handleResetSandbox = () => {
    clearSavedSandbox();
    setSandbox(null);
    setConfig(null);
    setPolicy(null);
    setSubBalance(0n);
    setWindowSpent(0n);
    setPendingEscalation(null);
    setLastSignal(null);
    setErrorBanner(null);
    setStatusMessage(null);
    setMilestones({
      vaultReady: false,
      hotSpend1: false,
      hotSpend2: false,
      pqEscalated: false,
      qdayTested: false,
      pqRotated: false,
    });
  };

  // CAP-84 Deposit to W...
  const handleDepositToMuxed = async () => {
    if (!sandbox) return;
    setBusyAction("deposit");
    setErrorBanner(null);
    try {
      const amtNum = Number.parseFloat(depositAmountXlm);
      if (!Number.isFinite(amtNum) || amtNum <= 0) {
        throw new Error("Enter a positive XLM deposit amount");
      }
      setStatusMessage(`Funding fee-payer (if needed) & depositing ${amtNum} XLM to ${derivedWAddress.slice(0, 14)}...`);
      await fundWithFriendbot(sandbox.feePayer.publicKey());
      const res = await sandbox.client.deposit({
        from: sandbox.feePayer,
        subId: BigInt(activeSubId),
        asset: TESTNET_NATIVE_XLM_SAC,
        amount: xlmToStroops(amtNum),
        feePayer: sandbox.feePayer,
      });
      pushWireEvent({
        kind: "onchain-tx",
        title: `CAP-84 Deposit: ${amtNum} XLM → Sub #${activeSubId}`,
        subtitle: res.muxedAddress,
        authMode: res.authMode,
        cpuInstructions: res.cpuInstructions,
        pass1CpuInstructions: res.pass1CpuInstructions,
        signatureBytes: res.signatureBytes,
        txHash: res.hash,
        explorerUrl: res.explorerUrl,
        body: {
          subId: activeSubId,
          muxedAddress: res.muxedAddress,
          amountXlm: amtNum,
          ledger: res.ledger,
        },
      });
      await refreshSandboxOnChain(sandbox, activeSubId);
      setStatusMessage(`Deposited ${amtNum} XLM to Sub-Account #${activeSubId} (${res.muxedAddress.slice(0, 14)}…).`);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyAction(null);
    }
  };

  // Bind Agent Policy for a newly chosen subId (e.g. #2048)
  const handleBindPolicyForCurrentSub = async () => {
    if (!sandbox) return;
    setBusyAction("bind-policy");
    setErrorBanner(null);
    try {
      setStatusMessage(`Signing set_agent_policy for Sub #${activeSubId} with ML-DSA-65 Hybrid...`);
      const nowSecs = BigInt(Math.floor(Date.now() / 1000));
      const res = await sandbox.client.setAgentPolicy({
        subId: BigInt(activeSubId),
        agentEd25519Pk: new Uint8Array(sandbox.agentEd.rawPublicKey()),
        windowLimit: xlmToStroops(40),
        windowSecs: 3600,
        expiresAt: nowSecs + 86400n,
        feePayer: sandbox.feePayer,
        signer: {
          mode: "Hybrid",
          masterKeypair: sandbox.masterEd,
          pqKeypair: sandbox.pqKeypair,
        },
      });
      pushWireEvent({
        kind: "onchain-tx",
        title: `Bound Scoped Agent Policy for Sub #${activeSubId} (40 XLM / 1h)`,
        subtitle: "Authorized via Hybrid (Ed25519 + ML-DSA-65)",
        authMode: res.authMode,
        cpuInstructions: res.cpuInstructions,
        pass1CpuInstructions: res.pass1CpuInstructions,
        signatureBytes: res.signatureBytes,
        txHash: res.hash,
        explorerUrl: res.explorerUrl,
      });
      setTelemetry((t) => ({
        ...t,
        hybridCpu: res.cpuInstructions,
        hybridPass1Cpu: res.pass1CpuInstructions,
        lastUpdatedLabel: `Live Hybrid set_agent_policy (${new Date().toLocaleTimeString()})`,
      }));
      await refreshSandboxOnChain(sandbox, activeSubId);
      setStatusMessage(`Agent session key bound to Sub-Account #${activeSubId}.`);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyAction(null);
    }
  };

  // Core x402 v2 Fetch & Settle Flow (HotEd25519 OR Escalated Hybrid ML-DSA-65)
  const executeX402Signal = async (
    tier: SignalTier,
    authMode: "HotEd25519" | "Hybrid",
    existingQuote?: { amountStroops: bigint; payTo: string },
  ) => {
    if (!sandbox) return;
    setBusyAction(`x402-${tier}-${authMode}`);
    setErrorBanner(null);
    if (authMode === "HotEd25519") {
      setPendingEscalation(null);
    }

    const endpoint = `/api/x402/signal?tier=${tier}&vault=${encodeURIComponent(sandbox.session.contractId)}`;

    try {
      let amountStroops: bigint;
      let payTo: string;

      if (existingQuote) {
        amountStroops = existingQuote.amountStroops;
        payTo = existingQuote.payTo;
      } else {
        // Step A: Unpaid GET -> HTTP 402 PAYMENT-REQUIRED
        setStatusMessage(`GET ${endpoint} — requesting x402 v2 payment quote...`);
        const initialRes = await fetch(endpoint);
        const paymentReqRaw = initialRes.headers.get("PAYMENT-REQUIRED");
        const initialBody = await initialRes.json();

        if (initialRes.status !== 402 || !paymentReqRaw) {
          throw new Error(`Expected HTTP 402 with PAYMENT-REQUIRED header, got ${initialRes.status}`);
        }

        const decodedReq = decodeBrowserBase64Json<X402PaymentRequiredHeader>(paymentReqRaw);
        const accept = decodedReq.accepts[0];
        amountStroops = BigInt(accept.amount);
        payTo = accept.payTo;

        pushWireEvent({
          kind: "http-402",
          statusCode: 402,
          title: `402 Payment Required — ${tier === "standard" ? "Standard Signal (15 XLM)" : "Deep Audit (60 XLM)"}`,
          subtitle: `GET ${endpoint}`,
          headers: { "PAYMENT-REQUIRED": decodedReq },
          body: initialBody,
        });
      }

      // Step B: Sign SorobanAuthorizationEntry locally in-browser
      setStatusMessage(
        authMode === "HotEd25519"
          ? `Signing withdraw(${activeSubId}, ${stroopsToXlm(amountStroops)} XLM) with scoped Agent Ed25519 key...`
          : `Co-signing withdraw(${activeSubId}, ${stroopsToXlm(amountStroops)} XLM) in-browser with FIPS 204 ML-DSA-65 (@noble/post-quantum)...`,
      );

      const signedPayload = await sandbox.client.prepareSignedWithdrawAuthEntry({
        subId: BigInt(activeSubId),
        asset: TESTNET_NATIVE_XLM_SAC,
        to: payTo,
        amount: amountStroops,
        signer:
          authMode === "HotEd25519"
            ? { mode: "HotEd25519", agentKeypair: sandbox.agentEd }
            : {
                mode: "Hybrid",
                masterKeypair: sandbox.masterEd,
                pqKeypair: sandbox.pqKeypair,
              },
      });

      const compactPaymentSigObj = {
        s: signedPayload.subId,
        t: signedPayload.authTier,
        v: signedPayload.vaultContractId,
        e: signedPayload.signatureExpirationLedger,
        p: signedPayload.pass1CpuInstructions,
        x: signedPayload.authEntryXdr,
      };
      const paymentSigHeader = encodeBrowserBase64Json(compactPaymentSigObj);

      // Step C: Retry with PAYMENT-SIGNATURE header (automatic POST fallback if edge proxy returns HTTP 431 for ~10 KB ML-DSA-65 Hybrid header)
      setStatusMessage(
        `Submitting PAYMENT-SIGNATURE (${authMode}, ${signedPayload.signatureBytes.toLocaleString()} B) to x402 Facilitator → Stellar Testnet...`,
      );
      let retryRes: Response;
      let transportNote = "GET + PAYMENT-SIGNATURE header";
      try {
        retryRes = await fetch(endpoint, {
          method: "GET",
          headers: {
            "PAYMENT-SIGNATURE": paymentSigHeader,
          },
        });
        if (retryRes.status === 431) {
          transportNote = "POST body fallback (edge proxy 431 on large ML-DSA-65 header)";
          retryRes = await fetch(endpoint, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ paymentSignature: paymentSigHeader }),
          });
        }
      } catch {
        transportNote = "POST body fallback (header transport error)";
        retryRes = await fetch(endpoint, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ paymentSignature: paymentSigHeader }),
        });
      }
      const retryBody = (await retryRes.json()) as Record<string, unknown>;

      if (retryRes.status === 200) {
        const paymentRespRaw = retryRes.headers.get("PAYMENT-RESPONSE");
        const decodedResp = paymentRespRaw
          ? decodeBrowserBase64Json<X402PaymentResponseHeader>(paymentRespRaw)
          : (retryBody.paymentResponse as X402PaymentResponseHeader);

        setPendingEscalation(null);
        setLastSignal(retryBody.signal);

        pushWireEvent({
          kind: "http-200",
          statusCode: 200,
          title: `200 OK — Settled ${stroopsToXlm(amountStroops)} XLM via ${decodedResp.authTier}`,
          subtitle: `Tx ${decodedResp.transaction}`,
          authMode: decodedResp.authTier,
          cpuInstructions: decodedResp.cpuInstructions,
          pass1CpuInstructions: decodedResp.pass1CpuInstructions,
          signatureBytes: decodedResp.signatureBytes,
          txHash: decodedResp.transaction,
          explorerUrl: decodedResp.explorerUrl,
          headers: {
            "PAYMENT-SIGNATURE (summary)": {
              subId: signedPayload.subId,
              authTier: signedPayload.authTier,
              headerChars: paymentSigHeader.length,
              signatureBytes: signedPayload.signatureBytes,
              transport: transportNote,
            },
            "PAYMENT-RESPONSE": decodedResp,
          },
          body: retryBody.signal,
        });

        setTelemetry((prev) => ({
          ...prev,
          ...(decodedResp.authTier === "HotEd25519"
            ? {
                hotCpu: decodedResp.cpuInstructions,
                hotPass1Cpu: decodedResp.pass1CpuInstructions ?? prev.hotPass1Cpu,
              }
            : {
                hybridCpu: decodedResp.cpuInstructions,
                hybridPass1Cpu: decodedResp.pass1CpuInstructions ?? prev.hybridPass1Cpu,
              }),
          lastUpdatedLabel: `Live x402 ${decodedResp.authTier} (${new Date().toLocaleTimeString()})`,
        }));

        if (decodedResp.authTier === "Hybrid") {
          setMilestones((m) => ({ ...m, pqEscalated: true }));
        }
        await refreshSandboxOnChain(sandbox, activeSubId);
        setStatusMessage(
          `x402 payment settled on Testnet (${decodedResp.cpuInstructions.toLocaleString()} CPU) — protected signal unlocked.`,
        );
        return;
      }

      // On-chain rejection -> HTTP 402 Escalation Required!
      const reason = String(retryBody.reason ?? "Soroban rejected agent authorization");
      const sorobanError = String(retryBody.sorobanError ?? "HostError: Error(Auth, InvalidAction)");
      const escalationRequired = Boolean(retryBody.escalationRequired);

      pushWireEvent({
        kind: "http-402-rejected",
        statusCode: 402,
        title: `402 Blocked On-Chain (${authMode}) — ${escalationRequired ? "ML-DSA-65 Escalation Required" : "Rejected"}`,
        subtitle: reason,
        authMode,
        headers: {
          "PAYMENT-SIGNATURE (rejected)": {
            subId: signedPayload.subId,
            authTier: signedPayload.authTier,
            signatureBytes: signedPayload.signatureBytes,
          },
        },
        body: retryBody,
      });

      if (escalationRequired) {
        setPendingEscalation({
          tier,
          priceXlm: stroopsToXlm(amountStroops),
          amountStroops,
          payTo,
          reason,
          sorobanError,
        });
      } else {
        setErrorBanner(reason);
      }
      setStatusMessage(null);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyAction(null);
    }
  };

  // Q-Day Circuit Breaker: Trigger / Lift
  const handleToggleQDayLockdown = async (engage: boolean) => {
    if (!sandbox) return;
    setBusyAction(engage ? "qday-lock" : "qday-lift");
    setErrorBanner(null);
    try {
      setStatusMessage(
        engage
          ? "Signing trigger_qday_lockdown with FIPS 204 ML-DSA-65 (PqOnly)..."
          : "Signing lift_qday_lockdown with FIPS 204 ML-DSA-65 (PqOnly)...",
      );
      const res = engage
        ? await sandbox.client.triggerQDayLockdown({
            feePayer: sandbox.feePayer,
            signer: { mode: "PqOnly", pqKeypair: sandbox.pqKeypair },
          })
        : await sandbox.client.liftQDayLockdown({
            feePayer: sandbox.feePayer,
            signer: { mode: "PqOnly", pqKeypair: sandbox.pqKeypair },
          });

      pushWireEvent({
        kind: "onchain-tx",
        title: engage
          ? "Q-DAY LOCKDOWN ENGAGED (pq_only_mode = true)"
          : "Q-Day Lockdown Lifted (pq_only_mode = false)",
        subtitle: `Authorized via PqOnly ML-DSA-65 (${res.cpuInstructions.toLocaleString()} CPU)`,
        authMode: res.authMode,
        cpuInstructions: res.cpuInstructions,
        pass1CpuInstructions: res.pass1CpuInstructions,
        signatureBytes: res.signatureBytes,
        txHash: res.hash,
        explorerUrl: res.explorerUrl,
      });

      setTelemetry((t) => ({
        ...t,
        pqOnlyCpu: res.cpuInstructions,
        lastUpdatedLabel: `Live Q-Day ${engage ? "Lockdown" : "Lift"} (${new Date().toLocaleTimeString()})`,
      }));
      setConfig((prev) => (prev ? { ...prev, pqOnlyMode: engage } : prev));
      setMilestones((m) => ({ ...m, qdayTested: true }));
      await refreshSandboxOnChain(sandbox, activeSubId);
      setStatusMessage(
        engage
          ? "Q-Day Circuit Breaker ACTIVE on Testnet. All classical Ed25519 agent spends are now blocked on-chain."
          : "Q-Day Circuit Breaker lifted via ML-DSA-65. Agent hot lane restored.",
      );
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyAction(null);
    }
  };

  // Rotate PQ Key
  const handleRotatePqKey = async () => {
    if (!sandbox) return;
    setBusyAction("rotate-pq");
    setErrorBanner(null);
    try {
      setStatusMessage("Generating fresh FIPS 204 ML-DSA-65 keypair & signing rotate_pq_key with CURRENT ML-DSA-65 key...");
      const nextPq = generateMlDsa65Keypair();
      const oldCommitment = sandbox.pqKeypair.commitmentHex;

      const res = await sandbox.client.rotatePqKey({
        newPqPkHash: nextPq.commitment,
        feePayer: sandbox.feePayer,
        signer: { mode: "PqOnly", pqKeypair: sandbox.pqKeypair },
      });

      const updatedSession = {
        ...sandbox.session,
        pqSeedHex: bytesToHex(nextPq.seed),
        pqGeneration: sandbox.session.pqGeneration + 1,
      };
      saveSandbox(updatedSession);
      const nextHydrated = hydrateSandbox(updatedSession);
      setSandbox(nextHydrated);

      pushWireEvent({
        kind: "onchain-tx",
        title: `Rotated ML-DSA-65 Key Commitment (Gen #${updatedSession.pqGeneration})`,
        subtitle: `Old 0x${oldCommitment.slice(0, 10)}… → New 0x${nextPq.commitmentHex.slice(0, 10)}…`,
        authMode: res.authMode,
        cpuInstructions: res.cpuInstructions,
        pass1CpuInstructions: res.pass1CpuInstructions,
        signatureBytes: res.signatureBytes,
        txHash: res.hash,
        explorerUrl: res.explorerUrl,
        body: {
          oldCommitmentHex: oldCommitment,
          newCommitmentHex: nextPq.commitmentHex,
          generation: updatedSession.pqGeneration,
          ledger: res.ledger,
        },
      });

      setTelemetry((t) => ({
        ...t,
        pqOnlyCpu: res.cpuInstructions,
        lastUpdatedLabel: `Live rotate_pq_key (${new Date().toLocaleTimeString()})`,
      }));
      setMilestones((m) => ({ ...m, pqRotated: true }));
      await refreshSandboxOnChain(nextHydrated, activeSubId);
      setStatusMessage(
        `PQ key rotated on Testnet to Gen #${updatedSession.pqGeneration} (0x${nextPq.commitmentHex.slice(0, 12)}…). Old key is permanently revoked.`,
      );
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyAction(null);
    }
  };

  const windowLimit = policy?.windowLimit ?? xlmToStroops(40);
  const windowPct =
    windowLimit > 0n
      ? Math.min(100, Number((windowSpent * 100n) / windowLimit))
      : 0;
  const isLockedDown = config?.pqOnlyMode === true;

  return (
    <div className="min-h-screen pb-14">
      {/* Top Institutional Bar */}
      <header className="sticky top-0 z-30 border-b border-slate-800/90 bg-[#070B14]/90 backdrop-blur-md">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4 px-4 py-3.5 sm:px-6">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-cyan-500/40 bg-gradient-to-br from-cyan-500/20 to-sky-600/10 text-cyan-300 shadow-lg shadow-cyan-950/50">
              <Shield className="h-5 w-5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-base font-bold tracking-tight text-white">AegisW</h1>
                <span className="rounded-md border border-cyan-500/30 bg-cyan-500/10 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-cyan-300">
                  PROTOCOL 30
                </span>
                <span className="hidden rounded-md border border-emerald-500/30 bg-emerald-500/10 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-emerald-300 sm:inline-block">
                  CAP-84 + CAP-87
                </span>
              </div>
              <p className="text-xs text-slate-400">
                Post-Quantum Omnibus Vault &amp; Autonomous AI Agent x402 Gateway
              </p>
            </div>
          </div>

          {/* Mode Selector */}
          <div className="flex items-center gap-1 rounded-xl border border-slate-800 bg-slate-950/90 p-1">
            <button
              type="button"
              onClick={() => setMode("sandbox")}
              className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                mode === "sandbox"
                  ? "bg-cyan-500/20 text-cyan-200 ring-1 ring-cyan-500/40"
                  : "text-slate-400 hover:text-slate-200"
              }`}
            >
              <Rocket className="h-3.5 w-3.5" />
              Live Interactive Sandbox
            </button>
            <button
              type="button"
              onClick={() => setMode("proof")}
              className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                mode === "proof"
                  ? "bg-emerald-500/20 text-emerald-200 ring-1 ring-emerald-500/40"
                  : "text-slate-400 hover:text-slate-200"
              }`}
            >
              <CheckCircle2 className="h-3.5 w-3.5" />
              Verified Testnet Proof
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-7xl px-4 pt-6 sm:px-6">
        {mode === "proof" ? (
          <ProofInspectorMode />
        ) : (
          <div className="space-y-5">
            {/* 6-Step Judge Cockpit Progress Bar */}
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
              {[
                { key: "vaultReady", step: "1", label: "Deploy & Fund W..." },
                { key: "hotSpend1", step: "2", label: "x402 Spend #1 (15)" },
                { key: "hotSpend2", step: "3", label: "x402 Spend #2 (30)" },
                { key: "pqEscalated", step: "4", label: "ML-DSA-65 Escalate" },
                { key: "qdayTested", step: "5", label: "Q-Day Breaker" },
                { key: "pqRotated", step: "6", label: "Rotate PQ Key" },
              ].map((item) => {
                const done = milestones[item.key as keyof typeof milestones];
                return (
                  <div
                    key={item.key}
                    className={`flex items-center gap-2 rounded-xl border px-3 py-2 text-xs transition ${
                      done
                        ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-200"
                        : "border-slate-800/90 bg-[#0C1322]/70 text-slate-400"
                    }`}
                  >
                    <span
                      className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full font-mono text-[10px] font-bold ${
                        done
                          ? "bg-emerald-500 text-slate-950"
                          : "border border-slate-700 bg-slate-900 text-slate-400"
                      }`}
                    >
                      {done ? "✓" : item.step}
                    </span>
                    <span className="truncate font-medium">{item.label}</span>
                  </div>
                );
              })}
            </div>

            {/* Status / Error Banners */}
            {statusMessage && (
              <div className="flex items-center gap-2.5 rounded-xl border border-cyan-500/30 bg-cyan-500/10 px-4 py-2.5 text-xs text-cyan-200">
                {busyAction ? (
                  <Loader2 className="h-4 w-4 shrink-0 animate-spin text-cyan-400" />
                ) : (
                  <CheckCircle2 className="h-4 w-4 shrink-0 text-cyan-400" />
                )}
                <span>{statusMessage}</span>
              </div>
            )}

            {errorBanner && (
              <div className="flex items-start justify-between gap-3 rounded-xl border border-red-500/40 bg-red-500/10 px-4 py-3 text-xs text-red-200">
                <div className="flex items-start gap-2">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-red-400" />
                  <span className="font-mono">{errorBanner}</span>
                </div>
                <button
                  type="button"
                  onClick={() => setErrorBanner(null)}
                  className="text-red-300 hover:text-white"
                >
                  Dismiss
                </button>
              </div>
            )}

            {/* Sandbox Launcher Banner (when no live sandbox yet) */}
            {!sandbox ? (
              <section className="rounded-2xl border border-cyan-500/30 bg-gradient-to-br from-[#0D172B] via-[#0C1322] to-[#0A101E] p-6 shadow-2xl shadow-black/40">
                <div className="flex flex-col justify-between gap-6 lg:flex-row lg:items-center">
                  <div className="max-w-2xl space-y-2">
                    <div className="inline-flex items-center gap-1.5 rounded-full border border-cyan-500/30 bg-cyan-500/10 px-3 py-1 text-[11px] font-medium text-cyan-300">
                      <Sparkles className="h-3.5 w-3.5" />
                      Zero-Friction Browser Sandbox · Stellar Protocol 30 Testnet
                    </div>
                    <h2 className="text-xl font-bold tracking-tight text-white">
                      Spin Up a Live Post-Quantum Omnibus Vault in One Click
                    </h2>
                    <p className="text-sm leading-relaxed text-slate-300">
                      Generates an ephemeral Friendbot-funded Testnet fee-payer, a scoped Ed25519
                      agent session key, and a real FIPS 204 ML-DSA-65 treasury keypair in-browser,
                      deploys a fresh <code className="text-cyan-300">AegisWVault</code> instance
                      on Stellar Testnet, binds Sub-Account <code className="text-cyan-300">#1042</code>{" "}
                      with a 40 XLM / 1h rolling cap, and deposits 120 XLM to its CAP-84{" "}
                      <code className="text-emerald-300">W...</code> address.
                    </p>
                  </div>
                  <div className="flex shrink-0 flex-col gap-2.5 sm:flex-row">
                    <button
                      type="button"
                      onClick={() => void handleSpinUpVault()}
                      disabled={Boolean(busyAction)}
                      className="inline-flex items-center justify-center gap-2 rounded-xl bg-cyan-500 px-5 py-3 text-sm font-semibold text-slate-950 shadow-lg shadow-cyan-500/25 transition hover:bg-cyan-400 disabled:cursor-not-allowed disabled:opacity-60"
                    >
                      {busyAction === "spinup" ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <Rocket className="h-4 w-4" />
                      )}
                      {busyAction === "spinup"
                        ? "Provisioning on Testnet…"
                        : "Spin Up Fresh Testnet Vault"}
                    </button>
                    <button
                      type="button"
                      onClick={() => setMode("proof")}
                      className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-700 bg-slate-900/80 px-4 py-3 text-sm font-medium text-slate-200 transition hover:border-slate-600 hover:bg-slate-800"
                    >
                      Inspect Pre-Deployed Proof
                    </button>
                  </div>
                </div>
              </section>
            ) : (
              /* Active Sandbox Session Header */
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-800/90 bg-[#0C1322]/90 px-4 py-3 text-xs">
                <div className="flex flex-wrap items-center gap-3">
                  <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-0.5 font-medium text-emerald-300">
                    <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
                    Live Testnet Sandbox
                  </span>
                  <div className="flex items-center gap-1.5 font-mono text-slate-300">
                    <span className="text-slate-500">Vault:</span>
                    <a
                      href={`https://stellar.expert/explorer/testnet/contract/${sandbox.session.contractId}`}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 text-cyan-300 hover:text-cyan-200"
                    >
                      {sandbox.session.contractId.slice(0, 10)}…
                      {sandbox.session.contractId.slice(-8)}
                      <ExternalLink className="h-3 w-3" />
                    </a>
                  </div>
                  <div className="hidden items-center gap-1.5 font-mono text-slate-400 md:flex">
                    <span>PQ Gen #{sandbox.session.pqGeneration}</span>
                    <span>·</span>
                    <span>0x{sandbox.pqKeypair.commitmentHex.slice(0, 10)}…</span>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void refreshSandboxOnChain(sandbox, activeSubId)}
                    disabled={Boolean(busyAction)}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1 text-[11px] text-slate-300 hover:border-slate-600"
                  >
                    <RefreshCw className="h-3 w-3" />
                    Sync RPC
                  </button>
                  <button
                    type="button"
                    onClick={handleResetSandbox}
                    disabled={Boolean(busyAction)}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1 text-[11px] text-slate-400 hover:border-red-500/40 hover:text-red-300"
                  >
                    <RotateCcw className="h-3 w-3" />
                    New Vault
                  </button>
                </div>
              </div>
            )}

            {/* Two-Column Institutional Cockpit */}
            <div className="grid gap-5 lg:grid-cols-12">
              {/* LEFT COLUMN — CONTROLS (7 cols) */}
              <div className="space-y-5 lg:col-span-7">
                {/* PANEL 1: CAP-84 Omnibus Sub-Account & Rolling Budget */}
                <section className="rounded-2xl border border-slate-800/90 bg-[#0C1322]/90 p-5 shadow-xl shadow-black/30">
                  <div className="flex items-center justify-between gap-2 border-b border-slate-800/80 pb-3.5">
                    <div className="flex items-center gap-2.5">
                      <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-emerald-500/15 text-emerald-400">
                        <Layers className="h-4 w-4" />
                      </div>
                      <div>
                        <h2 className="text-sm font-semibold text-slate-100">
                          Panel 1 — CAP-84 Omnibus Sub-Account &amp; Rolling Budget
                        </h2>
                        <p className="text-xs text-slate-400">
                          Deterministic <code className="text-emerald-300">W...</code> muxed
                          contract deposit routing (1 contract, unlimited sub-accounts)
                        </p>
                      </div>
                    </div>
                  </div>

                  <div className="mt-4 space-y-4">
                    {/* Sub-account selector + quick chips */}
                    <div className="flex flex-wrap items-end gap-3">
                      <div className="w-36">
                        <label className="mb-1 block text-[11px] font-medium text-slate-400">
                          Sub-Account ID (u64)
                        </label>
                        <input
                          type="number"
                          min={0}
                          value={subIdInput}
                          onChange={(e) => setSubIdInput(e.target.value)}
                          className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-slate-100 focus:border-cyan-500 focus:outline-none"
                        />
                      </div>
                      <div className="flex gap-1.5">
                        {[1042, 2048, 9001].map((preset) => (
                          <button
                            key={preset}
                            type="button"
                            onClick={() => setSubIdInput(String(preset))}
                            className={`rounded-lg border px-2.5 py-2 font-mono text-xs transition ${
                              activeSubId === preset
                                ? "border-cyan-500/50 bg-cyan-500/15 text-cyan-200"
                                : "border-slate-800 bg-slate-900 text-slate-400 hover:border-slate-700"
                            }`}
                          >
                            #{preset}
                          </button>
                        ))}
                      </div>
                      {sandbox && !policy && (
                        <button
                          type="button"
                          onClick={() => void handleBindPolicyForCurrentSub()}
                          disabled={Boolean(busyAction)}
                          className="ml-auto inline-flex items-center gap-1.5 rounded-xl border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs font-medium text-amber-200 hover:bg-amber-500/20 disabled:opacity-50"
                        >
                          <KeyRound className="h-3.5 w-3.5" />
                          Bind Agent Key (ML-DSA-65)
                        </button>
                      )}
                    </div>

                    {/* Derived W... address */}
                    <div className="rounded-xl border border-emerald-500/25 bg-slate-950/80 p-3">
                      <div className="flex items-center justify-between text-[11px] text-slate-400">
                        <span>Derived CAP-84 Deposit Address (Sub #{activeSubId})</span>
                        <span className="font-mono text-emerald-400">W... Muxed Contract</span>
                      </div>
                      <div className="mt-1.5 flex items-center justify-between gap-2">
                        <code className="break-all font-mono text-xs text-emerald-300">
                          {derivedWAddress}
                        </code>
                        <button
                          type="button"
                          onClick={() => copyToClipboard(derivedWAddress, "waddr")}
                          className="shrink-0 rounded-lg border border-slate-800 bg-slate-900 p-1.5 text-slate-300 hover:border-slate-700 hover:text-white"
                          title="Copy W... address"
                        >
                          {copiedId === "waddr" ? (
                            <CheckCircle2 className="h-4 w-4 text-emerald-400" />
                          ) : (
                            <Copy className="h-4 w-4" />
                          )}
                        </button>
                      </div>
                    </div>

                    {/* Balance + Rolling Window Meter */}
                    <div className="grid gap-3 sm:grid-cols-2">
                      <div className="rounded-xl border border-slate-800/90 bg-slate-950/60 p-3.5">
                        <div className="flex items-center justify-between text-xs text-slate-400">
                          <span className="flex items-center gap-1.5">
                            <Wallet className="h-3.5 w-3.5 text-emerald-400" />
                            Sub #{activeSubId} On-Chain Balance
                          </span>
                        </div>
                        <div className="mt-1.5 font-mono text-2xl font-bold text-white">
                          {sandbox ? `${stroopsToXlm(subBalance)} XLM` : "—"}
                        </div>
                        <div className="mt-2.5 flex items-center gap-2">
                          <input
                            type="number"
                            min={1}
                            value={depositAmountXlm}
                            onChange={(e) => setDepositAmountXlm(e.target.value)}
                            className="w-20 rounded-lg border border-slate-700 bg-slate-900 px-2 py-1.5 font-mono text-xs text-slate-100"
                          />
                          <button
                            type="button"
                            onClick={() => void handleDepositToMuxed()}
                            disabled={!sandbox || Boolean(busyAction)}
                            className="flex-1 rounded-lg bg-emerald-500/20 px-2.5 py-1.5 text-xs font-semibold text-emerald-300 ring-1 ring-emerald-500/40 transition hover:bg-emerald-500/30 disabled:cursor-not-allowed disabled:opacity-40"
                          >
                            {busyAction === "deposit" ? "Depositing…" : "Deposit XLM to W..."}
                          </button>
                        </div>
                      </div>

                      <div className="rounded-xl border border-slate-800/90 bg-slate-950/60 p-3.5">
                        <div className="flex items-center justify-between text-xs text-slate-400">
                          <span>Agent Rolling Window Cap</span>
                          <span className="font-mono text-[11px] text-slate-500">
                            {policy ? `${policy.windowSecs}s window` : "Not bound"}
                          </span>
                        </div>
                        <div className="mt-1.5 flex items-baseline justify-between font-mono">
                          <span className="text-xl font-bold text-cyan-300">
                            {sandbox ? stroopsToXlm(windowSpent) : "0"}
                          </span>
                          <span className="text-xs text-slate-400">
                            / {policy ? stroopsToXlm(policy.windowLimit) : "40"} XLM
                          </span>
                        </div>
                        <div className="mt-2.5 h-2.5 w-full overflow-hidden rounded-full bg-slate-900">
                          <div
                            className={`h-full rounded-full transition-all duration-500 ${
                              windowPct >= 100
                                ? "bg-red-500"
                                : windowPct >= 75
                                  ? "bg-amber-500"
                                  : "bg-cyan-500"
                            }`}
                            style={{ width: `${windowPct}%` }}
                          />
                        </div>
                        <p className="mt-1.5 text-[11px] text-slate-500">
                          Tracked inside <code className="text-slate-300">__check_auth</code> —
                          blocks split-tx cap bypasses.
                        </p>
                      </div>
                    </div>
                  </div>
                </section>

                {/* PANEL 2: Autonomous AI Agent x402 Gateway */}
                <section className="rounded-2xl border border-slate-800/90 bg-[#0C1322]/90 p-5 shadow-xl shadow-black/30">
                  <div className="flex items-center justify-between gap-2 border-b border-slate-800/80 pb-3.5">
                    <div className="flex items-center gap-2.5">
                      <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-sky-500/15 text-sky-400">
                        <Bot className="h-4 w-4" />
                      </div>
                      <div>
                        <h2 className="text-sm font-semibold text-slate-100">
                          Panel 2 — Autonomous AI Agent x402 Gateway
                        </h2>
                        <p className="text-xs text-slate-400">
                          Live HTTP 402 paywall at{" "}
                          <code className="text-sky-300">/api/x402/signal</code> · Facilitator
                          sponsors gas on Testnet
                        </p>
                      </div>
                    </div>
                    {isLockedDown && (
                      <span className="inline-flex items-center gap-1 rounded-full border border-red-500/40 bg-red-500/15 px-2.5 py-0.5 font-mono text-[10px] font-semibold text-red-300">
                        <Lock className="h-3 w-3" />
                        HOT LANE FROZEN
                      </span>
                    )}
                  </div>

                  <div className="mt-4 grid gap-3 sm:grid-cols-2">
                    <button
                      type="button"
                      onClick={() => void executeX402Signal("standard", "HotEd25519")}
                      disabled={!sandbox || Boolean(busyAction)}
                      className={`group flex flex-col items-start rounded-xl border p-4 text-left transition disabled:cursor-not-allowed disabled:opacity-45 ${
                        isLockedDown
                          ? "border-red-500/30 bg-red-950/20 hover:border-red-500/50"
                          : "border-slate-700/90 bg-slate-950/70 hover:border-cyan-500/50 hover:bg-slate-900"
                      }`}
                    >
                      <div className="flex w-full items-center justify-between">
                        <span className="rounded-md bg-emerald-500/15 px-2 py-0.5 font-mono text-[11px] font-semibold text-emerald-300">
                          15 XLM · HotEd25519
                        </span>
                        {busyAction === "x402-standard-HotEd25519" && (
                          <Loader2 className="h-4 w-4 animate-spin text-cyan-400" />
                        )}
                      </div>
                      <span className="mt-2.5 text-sm font-semibold text-white">
                        Fetch Standard Signal — 15 XLM
                      </span>
                      <span className="mt-1 text-xs text-slate-400">
                        {isLockedDown
                          ? "Click to prove Q-Day Lockdown rejects even 15 XLM HotEd25519 on-chain."
                          : "Calls #1 & #2 pass (15, 30 XLM). Call #3 (45 > 40 XLM) blocks & triggers ML-DSA-65 escalation."}
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={() => void executeX402Signal("deep-audit", "HotEd25519")}
                      disabled={!sandbox || Boolean(busyAction)}
                      className="group flex flex-col items-start rounded-xl border border-slate-700/90 bg-slate-950/70 p-4 text-left transition hover:border-amber-500/50 hover:bg-slate-900 disabled:cursor-not-allowed disabled:opacity-45"
                    >
                      <div className="flex w-full items-center justify-between">
                        <span className="rounded-md bg-amber-500/15 px-2 py-0.5 font-mono text-[11px] font-semibold text-amber-300">
                          60 XLM · Over Cap
                        </span>
                        {busyAction === "x402-deep-audit-HotEd25519" && (
                          <Loader2 className="h-4 w-4 animate-spin text-amber-400" />
                        )}
                      </div>
                      <span className="mt-2.5 text-sm font-semibold text-white">
                        Fetch Deep Audit — 60 XLM
                      </span>
                      <span className="mt-1 text-xs text-slate-400">
                        Exceeds 40 XLM agent cap immediately → proves on-chain rejection &amp;
                        surfaces ML-DSA-65 Hybrid co-sign.
                      </span>
                    </button>
                  </div>

                  {/* Inline Amber Escalation Callout */}
                  {pendingEscalation && (
                    <div className="mt-4 rounded-xl border border-amber-500/50 bg-amber-500/10 p-4">
                      <div className="flex items-start gap-3">
                        <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-amber-400" />
                        <div className="flex-1 space-y-2">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <h3 className="text-sm font-semibold text-amber-200">
                              HTTP 402 Escalation Required ({pendingEscalation.priceXlm} XLM)
                            </h3>
                            <code className="rounded bg-amber-950/80 px-2 py-0.5 font-mono text-[11px] text-amber-300">
                              {pendingEscalation.sorobanError}
                            </code>
                          </div>
                          <p className="text-xs leading-relaxed text-amber-100/90">
                            {pendingEscalation.reason}
                          </p>
                          <button
                            type="button"
                            onClick={() =>
                              void executeX402Signal(pendingEscalation.tier, "Hybrid", {
                                amountStroops: pendingEscalation.amountStroops,
                                payTo: pendingEscalation.payTo,
                              })
                            }
                            disabled={Boolean(busyAction)}
                            className="inline-flex items-center gap-2 rounded-xl bg-amber-500 px-4 py-2.5 text-xs font-bold text-slate-950 shadow-lg shadow-amber-500/20 transition hover:bg-amber-400 disabled:opacity-60"
                          >
                            {busyAction?.endsWith("-Hybrid") ? (
                              <Loader2 className="h-4 w-4 animate-spin" />
                            ) : (
                              <Shield className="h-4 w-4" />
                            )}
                            Co-Sign with Post-Quantum ML-DSA-65 (FIPS 204)
                          </button>
                        </div>
                      </div>
                    </div>
                  )}

                  {/* Unlocked Protected Signal Preview */}
                  {lastSignal !== null && (
                    <div className="mt-4 rounded-xl border border-emerald-500/30 bg-emerald-500/5 p-3.5">
                      <div className="mb-1.5 flex items-center gap-1.5 text-xs font-semibold text-emerald-300">
                        <CheckCircle2 className="h-4 w-4" />
                        HTTP 200 Unlocked Institutional Signal Payload
                      </div>
                      <pre className="max-h-48 overflow-auto rounded-lg border border-slate-800 bg-slate-950/90 p-2.5 font-mono text-[11px] text-slate-200">
                        {JSON.stringify(lastSignal, null, 2)}
                      </pre>
                    </div>
                  )}
                </section>

                {/* PANEL 3: Red Q-Day Circuit Breaker & PQ Key Rotation */}
                <section
                  className={`rounded-2xl border p-5 shadow-xl shadow-black/30 transition ${
                    isLockedDown
                      ? "border-red-500/70 bg-gradient-to-br from-red-950/50 via-[#190B12] to-[#0C1322]"
                      : "border-red-500/30 bg-[#0C1322]/90"
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-red-500/20 pb-3.5">
                    <div className="flex items-center gap-2.5">
                      <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-red-500/20 text-red-400">
                        <AlertOctagon className="h-4 w-4" />
                      </div>
                      <div>
                        <h2 className="text-sm font-semibold text-slate-100">
                          Panel 3 — Q-Day Circuit Breaker &amp; PQ Key Rotation
                        </h2>
                        <p className="text-xs text-slate-400">
                          Emergency global freeze of all Ed25519 hot lanes + post-quantum key
                          rotation (strictly ML-DSA-65)
                        </p>
                      </div>
                    </div>
                    <span
                      className={`rounded-full px-2.5 py-0.5 font-mono text-[10px] font-bold ${
                        isLockedDown
                          ? "bg-red-500 text-white"
                          : "border border-emerald-500/40 bg-emerald-500/10 text-emerald-300"
                      }`}
                    >
                      {isLockedDown ? "Q-DAY LOCKDOWN (PQ-Only)" : "ACTIVE (Hot Lane + Hybrid)"}
                    </span>
                  </div>

                  <div className="mt-4 flex flex-wrap gap-3">
                    {!isLockedDown ? (
                      <button
                        type="button"
                        onClick={() => void handleToggleQDayLockdown(true)}
                        disabled={!sandbox || Boolean(busyAction)}
                        className="inline-flex items-center gap-2 rounded-xl bg-red-600 px-4 py-2.5 text-xs font-bold text-white shadow-lg shadow-red-900/40 transition hover:bg-red-500 disabled:cursor-not-allowed disabled:opacity-45"
                      >
                        {busyAction === "qday-lock" ? (
                          <Loader2 className="h-4 w-4 animate-spin" />
                        ) : (
                          <Lock className="h-4 w-4" />
                        )}
                        Trigger Q-Day Lockdown (ML-DSA-65)
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => void handleToggleQDayLockdown(false)}
                        disabled={!sandbox || Boolean(busyAction)}
                        className="inline-flex items-center gap-2 rounded-xl bg-emerald-500 px-4 py-2.5 text-xs font-bold text-slate-950 transition hover:bg-emerald-400 disabled:opacity-45"
                      >
                        {busyAction === "qday-lift" ? (
                          <Loader2 className="h-4 w-4 animate-spin" />
                        ) : (
                          <Unlock className="h-4 w-4" />
                        )}
                        Lift Q-Day Lockdown (ML-DSA-65)
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => void handleRotatePqKey()}
                      disabled={!sandbox || Boolean(busyAction)}
                      className="inline-flex items-center gap-2 rounded-xl border border-cyan-500/40 bg-cyan-500/10 px-4 py-2.5 text-xs font-semibold text-cyan-200 transition hover:bg-cyan-500/20 disabled:cursor-not-allowed disabled:opacity-45"
                    >
                      {busyAction === "rotate-pq" ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <KeyRound className="h-4 w-4" />
                      )}
                      Rotate PQ Key Commitment (ML-DSA-65)
                    </button>
                  </div>
                </section>
              </div>

              {/* RIGHT COLUMN — LIVE WIRE & TELEMETRY (5 cols) */}
              <div className="space-y-5 lg:col-span-5">
                <WireInspector events={wireEvents} onClear={() => setWireEvents([])} />
                <TelemetryCard
                  telemetry={telemetry}
                  pqCommitmentHex={sandbox?.pqKeypair.commitmentHex ?? testnetProof.publicKeys.onChainPqCommitmentHex}
                  pqGeneration={sandbox?.session.pqGeneration}
                />
              </div>
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
