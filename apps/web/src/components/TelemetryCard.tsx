import { Cpu, Info, ShieldCheck } from "@phosphor-icons/react";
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
    <section className="rounded border border-[#232A36] bg-[#12151B] p-5">
      <div className="flex items-center justify-between gap-2 border-b border-[#232A36] pb-3.5">
        <div className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 items-center justify-center rounded border border-[#232A36] bg-[#1A1F28] text-[#9AA4B2]">
            <Cpu size={16} weight="regular" />
          </div>
          <div>
            <h2 className="text-sm font-semibold tracking-tight text-[#E8ECF1]">
              Cryptography and Soroban CPU Telemetry
            </h2>
            <p className="text-xs text-[#6B7585]">
              Protocol 30 comparison: {telemetry.lastUpdatedLabel}
            </p>
          </div>
        </div>
        <span className="shrink-0 whitespace-nowrap rounded-[2px] border border-[#2A3342] bg-[#1A1F28] px-2 py-0.5 font-mono text-[11px] text-[#9AA4B2]">
          CAP-87 FIPS 204
        </span>
      </div>

      {/* Size Comparison Table */}
      <div className="mt-4 overflow-hidden rounded border border-[#232A36] bg-[#0E1117]">
        <table className="w-full text-left text-xs">
          <thead>
            <tr className="border-b border-[#232A36] text-[11px] uppercase tracking-wider text-[#6B7585]">
              <th className="px-3 py-2 font-medium">Metric</th>
              <th className="px-3 py-2 font-medium text-[#6EE7B7]">Ed25519 (Hot)</th>
              <th className="px-3 py-2 font-medium text-[#F2C36B]">ML-DSA-65 (PQ)</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#1D232E] font-mono">
            <tr>
              <td className="px-3 py-2 font-sans text-[#9AA4B2]">Public Key</td>
              <td className="px-3 py-2 text-[#E8ECF1]">32 B</td>
              <td className="px-3 py-2 text-[#E8ECF1]">1,952 B</td>
            </tr>
            <tr>
              <td className="px-3 py-2 font-sans text-[#9AA4B2]">On-Chain Storage</td>
              <td className="px-3 py-2 text-[#E8ECF1]">32 B</td>
              <td className="px-3 py-2 text-[#6EE7B7]">32 B (SHA-256)</td>
            </tr>
            <tr>
              <td className="px-3 py-2 font-sans text-[#9AA4B2]">Signature Bytes</td>
              <td className="px-3 py-2 text-[#E8ECF1]">64 B</td>
              <td className="px-3 py-2 text-[#E8ECF1]">3,309 B</td>
            </tr>
            <tr>
              <td className="px-3 py-2 font-sans text-[#9AA4B2]">Auth Proof Payload</td>
              <td className="px-3 py-2 text-[#E8ECF1]">64 B</td>
              <td className="px-3 py-2 text-[#E8ECF1]">5,261 / 5,325 B</td>
            </tr>
          </tbody>
        </table>
      </div>

      {/* Live CPU Bars */}
      <div className="mt-4 space-y-3">
        <div>
          <div className="mb-1 flex items-center justify-between text-xs">
            <span className="text-[#9AA4B2]">Agent HotEd25519 (Pass 2 Enforce)</span>
            <span className="font-mono text-[#6EE7B7]">
              {telemetry.hotCpu.toLocaleString()} CPU
            </span>
          </div>
          <div className="h-1.5 w-full overflow-hidden rounded-[2px] bg-[#1A1F28]">
            <div
              className="h-full rounded-[2px] bg-[#10B981] transition-all duration-150"
              style={{ width: `${pct(telemetry.hotCpu)}%` }}
            />
          </div>
          <p className="mt-1 font-mono text-[10px] text-[#6B7585]">
            Pass 1 record: {telemetry.hotPass1Cpu.toLocaleString()} CPU (includes WindowSpent temp write)
          </p>
        </div>

        <div>
          <div className="mb-1 flex items-center justify-between text-xs">
            <span className="text-[#9AA4B2]">PqOnly ML-DSA-65 (Pass 2 Enforce)</span>
            <span className="font-mono text-[#E8ECF1]">
              {telemetry.pqOnlyCpu.toLocaleString()} CPU
            </span>
          </div>
          <div className="h-1.5 w-full overflow-hidden rounded-[2px] bg-[#1A1F28]">
            <div
              className="h-full rounded-[2px] bg-[#64748B] transition-all duration-150"
              style={{ width: `${pct(telemetry.pqOnlyCpu)}%` }}
            />
          </div>
        </div>

        <div>
          <div className="mb-1 flex items-center justify-between text-xs">
            <span className="text-[#9AA4B2]">Hybrid Ed25519 + ML-DSA-65 (Pass 2 Enforce)</span>
            <span className="font-mono text-[#F2C36B]">
              {telemetry.hybridCpu.toLocaleString()} CPU
            </span>
          </div>
          <div className="h-1.5 w-full overflow-hidden rounded-[2px] bg-[#1A1F28]">
            <div
              className="h-full rounded-[2px] bg-[#D99B26] transition-all duration-150"
              style={{ width: `${pct(telemetry.hybridCpu)}%` }}
            />
          </div>
          <p className="mt-1 font-mono text-[10px] text-[#6B7585]">
            Pass 1 record: {telemetry.hybridPass1Cpu.toLocaleString()} CPU (two-pass budgets ML-DSA-65)
          </p>
        </div>
      </div>

      {/* Domain Separation & Active Key Commitment */}
      <div className="mt-4 space-y-2 rounded border border-[#232A36] bg-[#0E1117] p-3 text-[11px]">
        <div className="flex items-center justify-between gap-2">
          <span className="flex items-center gap-1.5 text-[#6B7585]">
            <ShieldCheck size={14} weight="regular" className="text-[#9AA4B2]" />
            FIPS 204 Context
          </span>
          <code className="rounded-[2px] border border-[#232A36] bg-[#1A1F28] px-1.5 py-0.5 text-[#E8ECF1]">
            {AEGISW_PQ_CONTEXT_STRING}
          </code>
        </div>
        {pqCommitmentHex && (
          <div className="flex items-center justify-between gap-2">
            <span className="text-[#6B7585]">
              PQ Key Commitment {pqGeneration ? `(Gen #${pqGeneration})` : ""}
            </span>
            <code className="truncate font-mono text-[#9AA4B2]" title={pqCommitmentHex}>
              0x{pqCommitmentHex.slice(0, 12)}...{pqCommitmentHex.slice(-8)}
            </code>
          </div>
        )}
      </div>

      {/* Protocol 30 Stage 1 Transparency Note */}
      <div className="mt-3 flex items-start gap-2 rounded border border-[#232A36] bg-[#0E1117] p-2.5 text-[11px] leading-relaxed text-[#6B7585]">
        <Info size={14} weight="regular" className="mt-0.5 shrink-0 text-[#9AA4B2]" />
        <span>
          <strong className="font-medium text-[#9AA4B2]">Protocol 30 Stage 1 Scope:</strong> Vault
          custody and policy authorization use ML-DSA-65 verification inside{" "}
          <code className="font-mono text-[#E8ECF1]">__check_auth</code>. The gas-sponsoring
          facilitator <code className="font-mono text-[#E8ECF1]">G...</code> envelope uses Ed25519
          and holds no vault withdrawal authority pending Stellar Stage 2 classic-account PQ signers.
        </span>
      </div>
    </section>
  );
}
