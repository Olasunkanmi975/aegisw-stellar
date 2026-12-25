import { useState } from "react";
import {
  ArrowSquareOut,
  Broadcast,
  CaretDown,
  CaretRight,
  Check,
  Pulse,
  Warning,
} from "@phosphor-icons/react";
import type { WireEvent } from "../lib/sandbox";

interface WireInspectorProps {
  events: WireEvent[];
  onClear?: () => void;
}

export function WireInspector({ events, onClear }: WireInspectorProps) {
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});

  const toggle = (id: string) =>
    setExpanded((prev) => ({
      ...prev,
      [id]: !prev[id],
    }));

  return (
    <section className="rounded border border-[#232A36] bg-[#12151B] p-5">
      <div className="flex items-center justify-between gap-2 border-b border-[#232A36] pb-3.5">
        <div className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 items-center justify-center rounded border border-[#232A36] bg-[#1A1F28] text-[#9AA4B2]">
            <Pulse size={16} weight="regular" />
          </div>
          <div>
            <h2 className="text-sm font-semibold tracking-tight text-[#E8ECF1]">
              Live HTTP 402 and On-Chain Wire Inspector
            </h2>
            <p className="text-xs text-[#6B7585]">
              x402 v2 headers: PAYMENT-REQUIRED, PAYMENT-SIGNATURE, PAYMENT-RESPONSE
            </p>
          </div>
        </div>
        {events.length > 0 && onClear && (
          <button
            type="button"
            onClick={onClear}
            className="rounded border border-[#232A36] bg-[#1A1F28] px-2.5 py-1 text-[11px] text-[#9AA4B2] transition-colors duration-150 hover:border-[#343E4F] hover:text-[#E8ECF1]"
          >
            Clear Log
          </button>
        )}
      </div>

      {events.length === 0 ? (
        <div className="mt-4 flex flex-col items-center justify-center rounded border border-dashed border-[#232A36] bg-[#0E1117] px-4 py-10 text-center">
          <Broadcast size={20} weight="regular" className="text-[#6B7585]" />
          <p className="mt-2 text-xs font-medium text-[#9AA4B2]">Awaiting live Testnet traffic</p>
          <p className="mt-1 max-w-xs text-[11px] text-[#6B7585]">
            Provision a fresh Testnet vault or run an x402 agent signal request to inspect live HTTP
            402 headers and Soroban Testnet settlements.
          </p>
        </div>
      ) : (
        <div className="mt-4 max-h-[520px] space-y-2 overflow-y-auto pr-1">
          {events.map((ev) => {
            const isOpen = Boolean(expanded[ev.id]);
            const badgeClass =
              ev.kind === "http-200"
                ? "border-[#1F4A3A] bg-[#0F241D] text-[#6EE7B7]"
                : ev.kind === "http-402-rejected"
                  ? "border-[#523E19] bg-[#251D0F] text-[#F2C36B]"
                  : ev.kind === "http-402"
                    ? "border-[#2A3342] bg-[#1A1F28] text-[#E8ECF1]"
                    : "border-[#2A3342] bg-[#1A1F28] text-[#9AA4B2]";

            return (
              <div
                key={ev.id}
                className="rounded border border-[#232A36] bg-[#0E1117] transition-colors duration-150 hover:border-[#343E4F]"
              >
                <div className="flex items-start justify-between gap-3 p-3">
                  <button
                    type="button"
                    onClick={() => toggle(ev.id)}
                    className="flex flex-1 items-start gap-2 text-left"
                  >
                    <span className="mt-0.5 text-[#6B7585]">
                      {isOpen ? (
                        <CaretDown size={14} weight="regular" />
                      ) : (
                        <CaretRight size={14} weight="regular" />
                      )}
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          className={`inline-flex items-center gap-1 rounded-[2px] border px-1.5 py-0.5 font-mono text-[10px] font-medium ${badgeClass}`}
                        >
                          {ev.kind === "http-200" && <Check size={11} weight="regular" />}
                          {ev.kind === "http-402-rejected" && <Warning size={11} weight="regular" />}
                          {ev.statusCode ? `HTTP ${ev.statusCode}` : "ON-CHAIN TX"}
                        </span>
                        {ev.authMode && (
                          <span className="rounded-[2px] border border-[#232A36] bg-[#1A1F28] px-1.5 py-0.5 font-mono text-[10px] text-[#9AA4B2]">
                            {ev.authMode}
                          </span>
                        )}
                        {ev.cpuInstructions && (
                          <span className="font-mono text-[10px] text-[#9AA4B2]">
                            {ev.cpuInstructions.toLocaleString()} CPU
                          </span>
                        )}
                        <span className="ml-auto font-mono text-[10px] text-[#6B7585]">
                          {ev.timestamp}
                        </span>
                      </div>
                      <p className="mt-1 text-xs font-medium text-[#E8ECF1]">{ev.title}</p>
                      <p className="mt-0.5 truncate font-mono text-[11px] text-[#6B7585]">
                        {ev.subtitle}
                      </p>
                    </div>
                  </button>

                  {ev.explorerUrl && (
                    <a
                      href={ev.explorerUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex shrink-0 items-center gap-1 rounded border border-[#2A3342] bg-[#1A1F28] px-2 py-1 font-mono text-[10px] text-[#9AA4B2] transition-colors duration-150 hover:border-[#3A4659] hover:text-[#E8ECF1]"
                    >
                      Stellar Expert
                      <ArrowSquareOut size={12} weight="regular" />
                    </a>
                  )}
                </div>

                {isOpen && Boolean(ev.headers || ev.body !== undefined) && (
                  <div className="border-t border-[#232A36] bg-[#0B0D10] p-3 font-mono text-[11px]">
                    {ev.headers && (
                      <div className="mb-2.5">
                        <div className="mb-1 text-[10px] font-medium uppercase tracking-wider text-[#9AA4B2]">
                          Decoded x402 Headers
                        </div>
                        <pre className="max-h-52 overflow-auto rounded border border-[#232A36] bg-[#12151B] p-2 text-[#C4CDD8]">
                          {JSON.stringify(ev.headers, null, 2)}
                        </pre>
                      </div>
                    )}
                    {ev.body !== undefined && (
                      <div>
                        <div className="mb-1 text-[10px] font-medium uppercase tracking-wider text-[#6EE7B7]">
                          Payload / Receipt
                        </div>
                        <pre className="max-h-60 overflow-auto rounded border border-[#232A36] bg-[#12151B] p-2 text-[#C4CDD8]">
                          {JSON.stringify(ev.body, null, 2)}
                        </pre>
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
