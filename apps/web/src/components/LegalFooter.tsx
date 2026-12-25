import { useState } from "react";
import { X } from "@phosphor-icons/react";

type ModalKind = "terms" | "privacy" | null;

export function LegalFooter() {
  const [openModal, setOpenModal] = useState<ModalKind>(null);

  return (
    <>
      <footer className="mt-10 border-t border-[#232A36] bg-[#0B0D10]">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-4 text-xs text-[#6B7585] sm:px-6">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span className="font-medium text-[#9AA4B2]">AegisW</span>
            <span>Stellar Protocol 30 Testnet Prototype (MIT License)</span>
          </div>
          <div className="flex items-center gap-4">
            <button
              type="button"
              onClick={() => setOpenModal("terms")}
              className="text-[#9AA4B2] transition-colors duration-150 hover:text-[#E8ECF1]"
            >
              Terms of Use
            </button>
            <button
              type="button"
              onClick={() => setOpenModal("privacy")}
              className="text-[#9AA4B2] transition-colors duration-150 hover:text-[#E8ECF1]"
            >
              Privacy Notice
            </button>
            <a
              href="https://github.com/Olasunkanmi975/aegisw-stellar"
              target="_blank"
              rel="noreferrer"
              className="text-[#9AA4B2] transition-colors duration-150 hover:text-[#E8ECF1]"
            >
              Source
            </a>
          </div>
        </div>
      </footer>

      {openModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="legal-modal-title"
          onClick={() => setOpenModal(null)}
        >
          <div
            className="w-full max-w-lg rounded border border-[#232A36] bg-[#12151B] p-5 text-[#E8ECF1]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-[#232A36] pb-3">
              <h2 id="legal-modal-title" className="text-sm font-semibold text-[#E8ECF1]">
                {openModal === "terms" ? "Terms of Use" : "Privacy Notice"}
              </h2>
              <button
                type="button"
                onClick={() => setOpenModal(null)}
                aria-label="Close modal"
                className="rounded border border-transparent p-1 text-[#9AA4B2] transition-colors duration-150 hover:border-[#232A36] hover:bg-[#1A1F28] hover:text-[#E8ECF1]"
              >
                <X size={16} weight="regular" />
              </button>
            </div>

            {openModal === "terms" ? (
              <div className="mt-4 space-y-3 text-xs leading-relaxed text-[#9AA4B2]">
                <p>
                  AegisW is an open-source research and hackathon prototype released under the MIT
                  License for demonstration on the Stellar Testnet network.
                </p>
                <p>
                  <strong className="font-medium text-[#E8ECF1]">Testnet Only:</strong> All
                  balances, deposits, withdrawals, and x402 settlements use Stellar Testnet XLM with
                  no monetary value. Do not use this interface or its browser-generated keys with
                  Mainnet accounts or real funds.
                </p>
                <p>
                  <strong className="font-medium text-[#E8ECF1]">No Warranty:</strong> The smart
                  contract, SDK, and dashboard are provided as is, without warranty of any kind, and
                  have not undergone a third-party security audit. Nothing in this application
                  constitutes financial, custody, or legal advice.
                </p>
              </div>
            ) : (
              <div className="mt-4 space-y-3 text-xs leading-relaxed text-[#9AA4B2]">
                <p>
                  AegisW collects no personal identifiable information (PII), uses no analytics
                  trackers, and sets no advertising or tracking cookies.
                </p>
                <p>
                  <strong className="font-medium text-[#E8ECF1]">Client-Side Sandbox Keys:</strong>{" "}
                  Ephemeral Testnet Ed25519 and FIPS 204 ML-DSA-65 sandbox keys are generated
                  locally in your browser and stored exclusively in your browser{" "}
                  <code className="font-mono text-[#E8ECF1]">localStorage</code>. Private seeds are
                  never transmitted to any AegisW backend.
                </p>
                <p>
                  <strong className="font-medium text-[#E8ECF1]">Public Network Requests:</strong>{" "}
                  Contract reads, simulations, and settlements communicate directly with public
                  Stellar Testnet RPC, Stellar Friendbot, and the embedded{" "}
                  <code className="font-mono text-[#E8ECF1]">/api/x402/signal</code> Testnet
                  facilitator endpoint. All Testnet transactions are recorded on the public Stellar
                  Testnet ledger.
                </p>
              </div>
            )}

            <div className="mt-5 flex justify-end border-t border-[#232A36] pt-3">
              <button
                type="button"
                onClick={() => setOpenModal(null)}
                className="rounded border border-[#2A3342] bg-[#1A1F28] px-3 py-1.5 text-xs font-medium text-[#E8ECF1] transition-colors duration-150 hover:border-[#3A4659] hover:bg-[#232A36]"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
