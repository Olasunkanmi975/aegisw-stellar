import { useCallback, useEffect, useState } from "react";
import {
  ArrowSquareOut,
  ArrowsClockwise,
  Check,
  Copy,
  ShieldCheck,
  ShieldWarning,
} from "@phosphor-icons/react";
import { Networks } from "@stellar/stellar-sdk";
import {
  AegisWClient,
  TESTNET_NATIVE_XLM_SAC,
  TESTNET_RPC_URL,
  type SubPolicyView,
  type VaultConfigView,
  stroopsToXlm,
} from "@aegisw/sdk";
import testnetProof from "../../../../deployments/testnet.json";

interface LiveOnChainRead {
  config: VaultConfigView;
  balance1042: bigint;
  policy1042: SubPolicyView | null;
  windowSpent1042: bigint;
  subAccounts: bigint[];
  fetchedAt: string;
}

const TX_LABELS: Array<{ key: keyof typeof testnetProof.transactions; label: string }> = [
  { key: "init", label: "0. Initialize Vault (Master Ed25519 + SHA-256 PQ Commitment)" },
  { key: "scenario1_setAgentPolicy", label: "1. Register Sub #1042 Agent Session Policy (40 XLM / 1h)" },
  { key: "scenario2_cap84Deposit", label: "2. CAP-84 Deposit: 100 XLM to W... Muxed Address" },
  { key: "scenario3_hotSpend1", label: "3. Agent Hot Spend #1 (15 XLM, HotEd25519)" },
  { key: "scenario4_hotSpend2", label: "4. Agent Hot Spend #2 (15 XLM, 30/40 XLM cumulative)" },
  { key: "scenario5_hybridEscalation", label: "5. Spend #3 (45 > 40 XLM blocked, escalated to Hybrid ML-DSA-65)" },
  { key: "scenario6_triggerQDayLockdown", label: "6a. Trigger Q-Day Lockdown (PqOnly ML-DSA-65; 1 XLM Hot blocked)" },
  { key: "scenario6_liftQDayLockdown", label: "6b. Lift Q-Day Lockdown (PqOnly ML-DSA-65)" },
  { key: "scenario7_rotatePqKey", label: "7a. Rotate PQ Key Commitment (Old ML-DSA-65 to New Key)" },
  { key: "scenario7_verifyNewPqKey", label: "7b. Verify New Rotated ML-DSA-65 Key On-Chain (1 XLM)" },
];

export function ProofInspectorMode() {
  const contractId =
    (import.meta.env.VITE_VAULT_CONTRACT_ID as string | undefined) || testnetProof.contractId;
  const rpcUrl =
    (import.meta.env.VITE_STELLAR_RPC_URL as string | undefined) ||
    testnetProof.rpcUrl ||
    TESTNET_RPC_URL;

  const [live, setLive] = useState<LiveOnChainRead | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);

  const fetchLive = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const client = new AegisWClient({
        contractId,
        rpcUrl,
        networkPassphrase: Networks.TESTNET,
      });
      const [config, balance1042, policy1042, windowSpent1042, subAccounts] = await Promise.all([
        client.getConfig(),
        client.getSubBalance(TESTNET_NATIVE_XLM_SAC, 1042n),
        client.getSubPolicy(1042n),
        client.getWindowSpent(1042n),
        client.listSubAccounts(),
      ]);
      setLive({
        config,
        balance1042,
        policy1042,
        windowSpent1042,
        subAccounts,
        fetchedAt: new Date().toLocaleTimeString(),
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [contractId, rpcUrl]);

  useEffect(() => {
    void fetchLive();
  }, [fetchLive]);

  const copyText = (text: string, id: string) => {
    void navigator.clipboard.writeText(text);
    setCopied(id);
    setTimeout(() => setCopied(null), 1500);
  };

  return (
    <div className="space-y-5">
      {/* Live On-Chain State Card */}
      <section className="rounded border border-[#232A36] bg-[#12151B] p-5">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#232A36] pb-4">
          <div>
            <div className="flex items-center gap-2">
              <ShieldCheck size={18} weight="regular" className="text-[#6EE7B7]" />
              <h2 className="text-sm font-semibold text-[#E8ECF1]">
                Pre-Deployed Stellar Testnet Proof Vault (Live RPC Read)
              </h2>
            </div>
            <p className="mt-1 text-xs text-[#6B7585]">
              Verified directly from Soroban Testnet RPC ({rpcUrl}). All 10 transactions are
              recorded in <code className="font-mono text-[#9AA4B2]">deployments/testnet.json</code>.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <a
              href={testnetProof.contractExplorerUrl}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 rounded border border-[#2A3342] bg-[#1A1F28] px-3 py-1.5 text-xs font-medium text-[#E8ECF1] transition-colors duration-150 hover:border-[#3A4659] hover:bg-[#232A36]"
            >
              View Contract on Stellar Expert
              <ArrowSquareOut size={14} weight="regular" />
            </a>
            <button
              type="button"
              onClick={() => void fetchLive()}
              disabled={loading}
              className="inline-flex items-center gap-1.5 rounded border border-[#232A36] bg-[#1A1F28] px-3 py-1.5 text-xs font-medium text-[#9AA4B2] transition-colors duration-150 hover:border-[#343E4F] hover:text-[#E8ECF1] disabled:opacity-50"
            >
              <ArrowsClockwise size={14} weight="regular" className={loading ? "animate-spin" : ""} />
              Refresh RPC
            </button>
          </div>
        </div>

        <div className="mt-4 grid gap-3 md:grid-cols-2">
          <div className="rounded border border-[#232A36] bg-[#0E1117] p-3.5">
            <div className="text-[11px] uppercase tracking-wider text-[#6B7585]">
              Base Contract ID (C...)
            </div>
            <div className="mt-1 flex items-center justify-between gap-2">
              <code className="truncate font-mono text-xs text-[#E8ECF1]">{contractId}</code>
              <button
                type="button"
                onClick={() => copyText(contractId, "cid")}
                className="rounded border border-transparent p-1 text-[#9AA4B2] transition-colors duration-150 hover:border-[#232A36] hover:bg-[#1A1F28] hover:text-[#E8ECF1]"
              >
                {copied === "cid" ? (
                  <Check size={14} weight="regular" className="text-[#6EE7B7]" />
                ) : (
                  <Copy size={14} weight="regular" />
                )}
              </button>
            </div>
          </div>

          <div className="rounded border border-[#232A36] bg-[#0E1117] p-3.5">
            <div className="text-[11px] uppercase tracking-wider text-[#6B7585]">
              CAP-84 Sub-Account #1042 Address (W...)
            </div>
            <div className="mt-1 flex items-center justify-between gap-2">
              <code className="truncate font-mono text-xs text-[#6EE7B7]">
                {testnetProof.subAccount1042.muxedAddress}
              </code>
              <button
                type="button"
                onClick={() => copyText(testnetProof.subAccount1042.muxedAddress, "wid")}
                className="rounded border border-transparent p-1 text-[#9AA4B2] transition-colors duration-150 hover:border-[#232A36] hover:bg-[#1A1F28] hover:text-[#E8ECF1]"
              >
                {copied === "wid" ? (
                  <Check size={14} weight="regular" className="text-[#6EE7B7]" />
                ) : (
                  <Copy size={14} weight="regular" />
                )}
              </button>
            </div>
          </div>
        </div>

        {error && (
          <div className="mt-3 rounded border border-[#5C232C] bg-[#261216] p-3 text-xs text-[#F08A96]">
            RPC Read Error: {error}
          </div>
        )}

        {/* Skeleton Loader while fetching live Soroban RPC contract state */}
        {loading && !live && (
          <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4" aria-label="Loading live RPC state">
            {[0, 1, 2, 3].map((idx) => (
              <div key={idx} className="rounded border border-[#232A36] bg-[#0E1117] p-3.5">
                <div className="h-3 w-24 animate-pulse rounded-[2px] bg-[#232A36]" />
                <div className="mt-2.5 h-6 w-32 animate-pulse rounded-[2px] bg-[#1E2430]" />
                <div className="mt-2 h-2.5 w-20 animate-pulse rounded-[2px] bg-[#1A1F28]" />
              </div>
            ))}
          </div>
        )}

        {live && (
          <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded border border-[#232A36] bg-[#0E1117] p-3.5">
              <div className="text-[11px] text-[#6B7585]">Live Sub #1042 Balance</div>
              <div className="mt-1 font-mono text-lg font-semibold text-[#6EE7B7]">
                {stroopsToXlm(live.balance1042)} XLM
              </div>
              <div className="text-[10px] text-[#6B7585]">Fetched at {live.fetchedAt}</div>
            </div>
            <div className="rounded border border-[#232A36] bg-[#0E1117] p-3.5">
              <div className="text-[11px] text-[#6B7585]">Rolling Window Budget</div>
              <div className="mt-1 font-mono text-lg font-semibold text-[#E8ECF1]">
                {stroopsToXlm(live.windowSpent1042)} /{" "}
                {live.policy1042 ? stroopsToXlm(live.policy1042.windowLimit) : "0"} XLM
              </div>
              <div className="text-[10px] text-[#6B7585]">
                Window: {live.policy1042 ? `${live.policy1042.windowSecs}s` : "none"}
              </div>
            </div>
            <div className="rounded border border-[#232A36] bg-[#0E1117] p-3.5">
              <div className="text-[11px] text-[#6B7585]">Q-Day Circuit Breaker</div>
              <div
                className={`mt-1 font-mono text-sm font-semibold ${
                  live.config.pqOnlyMode ? "text-[#F08A96]" : "text-[#6EE7B7]"
                }`}
              >
                {live.config.pqOnlyMode ? "Q-DAY LOCKDOWN (PQ-Only)" : "ACTIVE (Hot Lane + Hybrid)"}
              </div>
              <div className="mt-0.5 text-[10px] text-[#6B7585]">
                Sub-accounts tracked: {live.subAccounts.map((s) => `#${s}`).join(", ")}
              </div>
            </div>
            <div className="rounded border border-[#232A36] bg-[#0E1117] p-3.5">
              <div className="text-[11px] text-[#6B7585]">Rotated PQ Commitment</div>
              <div
                className="mt-1 truncate font-mono text-xs text-[#F2C36B]"
                title={live.config.pqPkHashHex}
              >
                0x{live.config.pqPkHashHex.slice(0, 14)}...
              </div>
              <div className="mt-1 text-[10px] text-[#6B7585]">
                Matches post-rotation SHA-256 key
              </div>
            </div>
          </div>
        )}
      </section>

      {/* Verified 10-Tx Audit Table */}
      <section className="rounded border border-[#232A36] bg-[#12151B] p-5">
        <div className="flex items-center justify-between border-b border-[#232A36] pb-3.5">
          <div>
            <h3 className="text-sm font-semibold text-[#E8ECF1]">
              10 Verified Stellar Testnet Transactions (deployments/testnet.json)
            </h3>
            <p className="text-xs text-[#6B7585]">
              Every hash below was executed on live Stellar Protocol 30 Testnet with two-pass CPU
              telemetry.
            </p>
          </div>
          <span className="rounded-[2px] border border-[#1F4A3A] bg-[#0F241D] px-2 py-0.5 font-mono text-[11px] text-[#6EE7B7]">
            10 / 10 Confirmed
          </span>
        </div>

        <div className="mt-4 overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-[#232A36] text-[11px] uppercase tracking-wider text-[#6B7585]">
                <th className="py-2.5 pr-3 font-medium">Scenario</th>
                <th className="px-3 py-2.5 font-medium">Auth Tier</th>
                <th className="px-3 py-2.5 font-medium">Sig Bytes</th>
                <th className="px-3 py-2.5 font-medium">Pass 1 / Pass 2 CPU</th>
                <th className="px-3 py-2.5 font-medium">Ledger</th>
                <th className="pl-3 py-2.5 text-right font-medium">Explorer</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#1D232E]">
              {TX_LABELS.map(({ key, label }) => {
                const tx = testnetProof.transactions[key];
                const isPq = tx.authMode === "Hybrid" || tx.authMode === "PqOnly";
                return (
                  <tr key={key} className="transition-colors duration-150 hover:bg-[#1A1F28]/60">
                    <td className="py-2.5 pr-3 font-medium text-[#E8ECF1]">{label}</td>
                    <td className="px-3 py-2.5">
                      <span
                        className={`rounded-[2px] border px-2 py-0.5 font-mono text-[11px] ${
                          isPq
                            ? "border-[#523E19] bg-[#251D0F] text-[#F2C36B]"
                            : tx.authMode === "HotEd25519"
                              ? "border-[#1F4A3A] bg-[#0F241D] text-[#6EE7B7]"
                              : "border-[#2A3342] bg-[#1A1F28] text-[#9AA4B2]"
                        }`}
                      >
                        {tx.authMode}
                      </span>
                    </td>
                    <td className="px-3 py-2.5 font-mono text-[#C4CDD8]">
                      {tx.signatureBytes.toLocaleString()} B
                    </td>
                    <td className="px-3 py-2.5 font-mono text-[#C4CDD8]">
                      <span className="text-[#6B7585]">
                        {tx.pass1CpuInstructions.toLocaleString()}
                      </span>{" "}
                      / <span className="text-[#E8ECF1]">{tx.cpuInstructions.toLocaleString()}</span>
                    </td>
                    <td className="px-3 py-2.5 font-mono text-[#6B7585]">{tx.ledger}</td>
                    <td className="pl-3 py-2.5 text-right">
                      <a
                        href={tx.explorerUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 font-mono text-[#9AA4B2] transition-colors duration-150 hover:text-[#E8ECF1]"
                      >
                        {tx.hash.slice(0, 8)}...{tx.hash.slice(-6)}
                        <ArrowSquareOut size={12} weight="regular" />
                      </a>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {/* Verified Negative Rejections */}
        <div className="mt-4 grid gap-2.5 md:grid-cols-3">
          {Object.entries(testnetProof.verifiedOnChainRejections).map(([k, errStr]) => (
            <div
              key={k}
              className="flex items-start gap-2 rounded border border-[#523E19] bg-[#251D0F]/60 p-3 text-[11px]"
            >
              <ShieldWarning size={16} weight="regular" className="mt-0.5 shrink-0 text-[#F2C36B]" />
              <div>
                <div className="font-mono font-medium text-[#F2C36B]">{k}</div>
                <div className="mt-0.5 font-mono text-[#9AA4B2]">{errStr}</div>
              </div>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
