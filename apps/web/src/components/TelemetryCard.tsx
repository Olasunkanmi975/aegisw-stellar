import { Cpu, ShieldCheck, Info } from "lucide-react";
import { AEGISW_PQ_CONTEXT_STRING } from "@aegisw/sdk";

export interface TelemetrySnapshot {
  hotCpu: number;
  hotPass1Cpu: number;
  pqOnlyCpu: number;
  hybridCpu: number;
  hybridPass1Cpu: number;
  lastUpdatedLabel: string;
}

interface TelemetryCardProps {
  telemetry: TelemetrySnapshot;
  pqCommitmentHex?: string;
  pqGeneration?: number;
}

export function TelemetryCard({
  telemetry,
  pqCommitmentHex,
  pqGeneration,
}: TelemetryCardProps) {
  const maxCpu = Math.max(telemetry.hybridCpu, telemetry.pqOnlyCpu, telemetry.hotCpu, 5_500_000);
  const pct = (val: number) => Math.min(100, Math.round((val / maxCpu) * 100));

  return (
    <section className="rounded-2xl border border-slate-800/90 bg-[#0C1322]/90 p-5 shadow-xl shadow-black/30">
      <div className="flex items-center justify-between gap-2 border-b border-slate-800/80 pb-3.5">
        <div className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-cyan-500/15 text-cyan-400">
            <Cpu className="h-4 w-4" />
          </div>
          <div>
            <h2 className="text-sm font-semibold tracking-tight text-slate-100">
              Cryptography &amp; Soroban CPU Telemetry
            </h2>
            <p className="text-xs text-slate-400">
              Live Protocol 30 comparison · {telemetry.lastUpdatedLabel}
            </p>
          </div>
        </div>
        <span className="rounded-full border border-cyan-500/30 bg-cyan-500/10 px-2.5 py-0.5 font-mono text-[11px] text-cyan-300">
          CAP-87 FIPS 204
        </span>
      </div>

      {/* Size Comparison Table */}
      <div className="mt-4 overflow-hidden rounded-xl border border-slate-800/90 bg-slate-950/60">
        <table className="w-full text-left text-xs">
          <thead>
            <tr className="border-b border-slate-800/80 text-[11px] uppercase tracking-wider text-slate-400">
              <th className="px-3 py-2 font-medium">Metric</th>
              <th className="px-3 py-2 font-medium text-emerald-400">Ed25519 (Hot)</th>
              <th className="px-3 py-2 font-medium text-amber-400">ML-DSA-65 (PQ)</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-800/60 font-mono">
            <tr>
              <td className="px-3 py-2 font-sans text-slate-300">Public Key</td>
              <td className="px-3 py-2 text-slate-200">32 B</td>
              <td className="px-3 py-2 text-amber-200">1,952 B</td>
            </tr>
            <tr>
              <td className="px-3 py-2 font-sans text-slate-300">On-Chain Storage</td>
              <td className="px-3 py-2 text-slate-200">32 B</td>
              <td className="px-3 py-2 text-cyan-300">32 B (SHA-256)</td>
            </tr>
            <tr>
              <td className="px-3 py-2 font-sans text-slate-300">Signature Bytes</td>
              <td className="px-3 py-2 text-slate-200">64 B</td>
              <td className="px-3 py-2 text-amber-200">3,309 B</td>
            </tr>
            <tr>
              <td className="px-3 py-2 font-sans text-slate-300">Auth Proof Payload</td>
              <td className="px-3 py-2 text-slate-200">64 B</td>
              <td className="px-3 py-2 text-amber-200">5,261 / 5,325 B</td>
            </tr>
          </tbody>
        </table>
      </div>

      {/* Live CPU Bars */}
      <div className="mt-4 space-y-3">
        <div>
          <div className="mb-1 flex items-center justify-between text-xs">
            <span className="text-slate-300">Agent HotEd25519 (Pass 2 Enforce)</span>
            <span className="font-mono text-emerald-400">
              {telemetry.hotCpu.toLocaleString()} CPU
            </span>
          </div>
          <div className="h-2 w-full overflow-hidden rounded-full bg-slate-900">
            <div
              className="h-full rounded-full bg-emerald-500 transition-all duration-500"
              style={{ width: `${pct(telemetry.hotCpu)}%` }}
            />
          </div>
          <p className="mt-0.5 font-mono text-[10px] text-slate-500">
            Pass 1 record: {telemetry.hotPass1Cpu.toLocaleString()} → includes WindowSpent temp write
          </p>
        </div>

        <div>
          <div className="mb-1 flex items-center justify-between text-xs">
            <span className="text-slate-300">PqOnly ML-DSA-65 (Pass 2 Enforce)</span>
            <span className="font-mono text-cyan-400">
              {telemetry.pqOnlyCpu.toLocaleString()} CPU
            </span>
          </div>
          <div className="h-2 w-full overflow-hidden rounded-full bg-slate-900">
            <div
              className="h-full rounded-full bg-cyan-500 transition-all duration-500"
              style={{ width: `${pct(telemetry.pqOnlyCpu)}%` }}
            />
          </div>
        </div>

        <div>
          <div className="mb-1 flex items-center justify-between text-xs">
            <span className="text-slate-300">Hybrid Ed25519 + ML-DSA-65 (Pass 2 Enforce)</span>
            <span className="font-mono text-amber-400">
              {telemetry.hybridCpu.toLocaleString()} CPU
            </span>
          </div>
          <div className="h-2 w-full overflow-hidden rounded-full bg-slate-900">
            <div
              className="h-full rounded-full bg-amber-500 transition-all duration-500"
              style={{ width: `${pct(telemetry.hybridCpu)}%` }}
            />
          </div>
          <p className="mt-0.5 font-mono text-[10px] text-slate-500">
            Pass 1 record: {telemetry.hybridPass1Cpu.toLocaleString()} → two-pass prevents resource limit error
          </p>
        </div>
      </div>

      {/* Domain Separation & Active Key Commitment */}
      <div className="mt-4 space-y-2 rounded-xl border border-slate-800/80 bg-slate-950/50 p-3 text-[11px]">
        <div className="flex items-center justify-between gap-2">
          <span className="flex items-center gap-1.5 text-slate-400">
            <ShieldCheck className="h-3.5 w-3.5 text-cyan-400" />
            FIPS 204 Context
          </span>
          <code className="rounded bg-slate-900 px-1.5 py-0.5 text-cyan-300">
            {AEGISW_PQ_CONTEXT_STRING}
          </code>
        </div>
        {pqCommitmentHex && (
          <div className="flex items-center justify-between gap-2">
            <span className="text-slate-400">
              PQ Key Commitment {pqGeneration ? `(Gen #${pqGeneration})` : ""}
            </span>
            <code className="truncate font-mono text-slate-300" title={pqCommitmentHex}>
              0x{pqCommitmentHex.slice(0, 12)}…{pqCommitmentHex.slice(-8)}
            </code>
          </div>
        )}
      </div>

      {/* Protocol 30 Stage 1 Transparency Note */}
      <div className="mt-3 flex items-start gap-2 rounded-xl border border-slate-800/70 bg-slate-900/40 p-2.5 text-[11px] leading-relaxed text-slate-400">
        <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-400" />
        <span>
          <strong className="text-slate-200">Protocol 30 Stage 1 Architecture:</strong> Vault custody
          &amp; policy authorization are ML-DSA-65 quantum-resistant inside{" "}
          <code className="text-slate-300">__check_auth</code>. The gas-sponsoring facilitator{" "}
          <code className="text-slate-300">G...</code> envelope still uses Ed25519 (cannot authorize
          vault withdrawals) pending SDF Stage 2 classic-account PQ signers.
        </span>
      </div>
    </section>
  );
}
