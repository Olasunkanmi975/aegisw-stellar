import { useState } from "react";
import {
  Activity,
  ChevronDown,
  ChevronRight,
  ExternalLink,
  CheckCircle2,
  AlertTriangle,
  Radio,
} from "lucide-react";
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
    <section className="rounded-2xl border border-slate-800/90 bg-[#0C1322]/90 p-5 shadow-xl shadow-black/30">
      <div className="flex items-center justify-between gap-2 border-b border-slate-800/80 pb-3.5">
        <div className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-emerald-500/15 text-emerald-400">
            <Activity className="h-4 w-4" />
          </div>
          <div>
            <h2 className="text-sm font-semibold tracking-tight text-slate-100">
              Live HTTP 402 &amp; On-Chain Wire Inspector
            </h2>
            <p className="text-xs text-slate-400">
              x402 v2 headers (`PAYMENT-REQUIRED` → `PAYMENT-SIGNATURE` → `PAYMENT-RESPONSE`)
            </p>
          </div>
        </div>
        {events.length > 0 && onClear && (
          <button
            type="button"
            onClick={onClear}
            className="rounded-lg border border-slate-700/80 px-2.5 py-1 text-[11px] text-slate-400 transition hover:border-slate-600 hover:text-slate-200"
          >
            Clear Log
          </button>
        )}
      </div>

      {events.length === 0 ? (
        <div className="mt-4 flex flex-col items-center justify-center rounded-xl border border-dashed border-slate-800 bg-slate-950/40 px-4 py-10 text-center">
          <Radio className="h-6 w-6 text-slate-600" />
          <p className="mt-2 text-xs font-medium text-slate-300">Awaiting live Testnet traffic</p>
          <p className="mt-1 max-w-xs text-[11px] text-slate-500">
            Spin up a fresh Testnet vault or run an x402 Agent Signal request to watch live HTTP 402
            negotiation and Soroban Testnet settlements here.
          </p>
        </div>
      ) : (
        <div className="mt-4 max-h-[520px] space-y-2.5 overflow-y-auto pr-1">
          {events.map((ev) => {
            const isOpen = Boolean(expanded[ev.id]);
            const badgeClass =
              ev.kind === "http-200"
                ? "border-emerald-500/40 bg-emerald-500/15 text-emerald-300"
                : ev.kind === "http-402-rejected"
                  ? "border-amber-500/40 bg-amber-500/15 text-amber-300"
                  : ev.kind === "http-402"
                    ? "border-sky-500/40 bg-sky-500/15 text-sky-300"
                    : "border-cyan-500/40 bg-cyan-500/15 text-cyan-300";

            return (
              <div
                key={ev.id}
                className="rounded-xl border border-slate-800/90 bg-slate-950/70 transition hover:border-slate-700"
              >
                <div className="flex items-start justify-between gap-3 p-3">
                  <button
                    type="button"
                    onClick={() => toggle(ev.id)}
                    className="flex flex-1 items-start gap-2.5 text-left"
                  >
                    <span className="mt-0.5 text-slate-500">
                      {isOpen ? (
                        <ChevronDown className="h-4 w-4" />
                      ) : (
                        <ChevronRight className="h-4 w-4" />
                      )}
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          className={`inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 font-mono text-[10px] font-semibold ${badgeClass}`}
                        >
                          {ev.kind === "http-200" && <CheckCircle2 className="h-3 w-3" />}
                          {ev.kind === "http-402-rejected" && <AlertTriangle className="h-3 w-3" />}
                          {ev.statusCode ? `HTTP ${ev.statusCode}` : "ON-CHAIN TX"}
                        </span>
                        {ev.authMode && (
                          <span className="rounded bg-slate-800/90 px-1.5 py-0.5 font-mono text-[10px] text-slate-300">
                            {ev.authMode}
                          </span>
                        )}
                        {ev.cpuInstructions && (
                          <span className="font-mono text-[10px] text-cyan-400">
                            {ev.cpuInstructions.toLocaleString()} CPU
                          </span>
                        )}
                        <span className="ml-auto font-mono text-[10px] text-slate-500">
                          {ev.timestamp}
                        </span>
                      </div>
                      <p className="mt-1 text-xs font-medium text-slate-100">{ev.title}</p>
                      <p className="mt-0.5 truncate font-mono text-[11px] text-slate-400">
                        {ev.subtitle}
                      </p>
                    </div>
                  </button>

                  {ev.explorerUrl && (
                    <a
                      href={ev.explorerUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-cyan-500/30 bg-cyan-500/10 px-2 py-1 font-mono text-[10px] text-cyan-300 transition hover:bg-cyan-500/20"
                    >
                      Stellar Expert
                      <ExternalLink className="h-3 w-3" />
                    </a>
                  )}
                </div>

                {isOpen && Boolean(ev.headers || ev.body !== undefined) && (
                  <div className="border-t border-slate-800/80 bg-[#060911] p-3 font-mono text-[11px]">
                    {ev.headers && (
                      <div className="mb-2.5">
                        <div className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-sky-400">
                          Decoded x402 Headers
                        </div>
                        <pre className="max-h-52 overflow-auto rounded-lg border border-slate-800/80 bg-slate-950 p-2 text-slate-300">
                          {JSON.stringify(ev.headers, null, 2)}
                        </pre>
                      </div>
                    )}
                    {ev.body !== undefined && (
                      <div>
                        <div className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-emerald-400">
                          Payload / Receipt
                        </div>
                        <pre className="max-h-60 overflow-auto rounded-lg border border-slate-800/80 bg-slate-950 p-2 text-slate-300">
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
