# AegisW

**Post-Quantum Agentic Treasury & x402 Spend-Cap Gateway on Stellar Protocol 30 (CAP-84 W-Addresses + CAP-87 ML-DSA-65 + Rolling Session Keys).**

> **Live Demo (Stellar Testnet):** https://aegisw-stellar.vercel.app  
> **Verified Testnet Contract:** [`CB73UNTEBAGL67QDOPMYOH2NQ3MHWIYJSCQVSJ4K25J5GFPJMPO6N7W6`](https://stellar.expert/explorer/testnet/contract/CB73UNTEBAGL67QDOPMYOH2NQ3MHWIYJSCQVSJ4K25J5GFPJMPO6N7W6)  
> **Built for:** Stellar Hacks: Full Orbit (Protocol 30)

---

## Who This Is For

- **Autonomous AI Agent Platforms (x402):** Give every agent its own deterministic CAP-84 `W...` treasury sub-account and scoped Ed25519 session key with a strict on-chain rolling time-window budget—so a compromised agent can never drain the treasury, while high-value API purchases automatically escalate to human/HSM post-quantum co-signing.
- **RWA Issuers, Anchors & Exchanges:** Consolidate thousands of customer or fund deposit addresses behind one Soroban omnibus vault (`C...` → unlimited `W...` sub-accounts) without deploying per-user contracts or paying per-account base reserves.
- **Corporate & Institutional Treasuries:** Adopt NIST FIPS 204 ML-DSA-65 quantum-resistant custody *today* on Protocol 30 Stage 1 without sacrificing sub-second hot-lane operations or paying ledger rent on 1,952-byte public keys.

---

## Why AegisW Stands Out

| Capability | Typical Smart Account / Basic PQ Vault | **AegisW (CAP-84 + CAP-87 + x402)** |
| --- | --- | --- |
| **Omnibus Sub-Account Routing** | One contract per account or off-chain memos | Deterministic **CAP-84 `W...`** muxed contract addresses (`u64 sub_id`) credited directly in Soroban storage |
| **Multi-Tx Split-Spend Defense** | Per-tx limit (bypassable via 100 small txs) | **Rolling time-window cap** (`DataKey::WindowSpent(sub_id, timestamp / window_secs)`) persisted **inside `__check_auth`** |
| **Agent Session Scoping** | Single global hot key | Per-`sub_id` **scoped `agent_ed25519_pk`** with expiry (`expires_at`) and rolling window cap |
| **x402 Machine-to-Machine Payments** | Manual transfers only | Live **x402 v2 HTTP 402 paywall** (`/api/x402/signal`) with gas-sponsored settlement & automatic **ML-DSA-65 escalation** |
| **PQ Storage Efficiency** | Stores raw 1,952 B public key on-chain | Stores **32 B SHA-256 key commitment** (98.36% storage savings); full key travels only in auth proof |
| **Emergency & Lifecycle Ops** | Static signer, no kill switch | **Q-Day Circuit Breaker** (`pq_only_mode` freezes all Ed25519 hot lanes instantly) + on-chain **`rotate_pq_key`** |

### Architecture Overview

```text
  [AI Agent / Institutional Dashboard]
        │
        ├─ 1. GET /api/x402/signal?tier=standard (15 XLM) or deep-audit (60 XLM)
        │        └─◄ HTTP 402 + PAYMENT-REQUIRED (Base64-JSON x402 v2 quote)
        │
        ├─ 2. Pass 1 Record Simulation + In-Browser Auth Signing
        │        ├─ Under rolling cap  ──► AuthProof::HotEd25519 (64 B scoped agent session key)
        │        └─ Over cap / Q-Day   ──► AuthProof::Hybrid (Ed25519 + FIPS 204 ML-DSA-65, 5,325 B)
        │
        └─ 3. Retry with PAYMENT-SIGNATURE ──► Self-Hosted x402 Facilitator
                 ├─ Verifies SorobanAuthorizationEntry binds exact (vault, withdraw, sub_id, asset, payTo, amount)
                 ├─ Pass 2 Enforce Simulation (budgets ~2.65M–5.38M CPU + WindowSpent temp write)
                 ├─ Sponsors fee envelope & submits to Stellar Protocol 30 Testnet
                 └─► HTTP 200 + PAYMENT-RESPONSE + Protected Institutional Signal JSON
```

---

## Live Stellar Testnet Verification

All hashes below are **real, settled Stellar Protocol 30 Testnet transactions** (see [`deployments/testnet.json`](deployments/testnet.json)):

- **Vault Contract ID (`C...`):** [`CB73UNTEBAGL67QDOPMYOH2NQ3MHWIYJSCQVSJ4K25J5GFPJMPO6N7W6`](https://stellar.expert/explorer/testnet/contract/CB73UNTEBAGL67QDOPMYOH2NQ3MHWIYJSCQVSJ4K25J5GFPJMPO6N7W6)
- **Sub-Account `#1042` CAP-84 Address (`W...`):** `WB73UNTEBAGL67QDOPMYOH2NQ3MHWIYJSCQVSJ4K25J5GFPJMPO6MAAAAAAAAAAECL6N4`
- **Native XLM SAC (Testnet):** `CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC`
- **Uploaded Protocol 30 Wasm Hash:** `1e27c05cb2b04eb600b0ea7af884f3b309c6bb94c27afd1b959f886785120996`
- **FIPS 204 Domain Separation Context:** `aegisw/v1/hybrid-vault`

### Core Vault E2E Transactions (`deployments/testnet.json`)

| # | Scenario | Auth Mode | Proof Bytes | Pass 1 → Pass 2 CPU | Ledger | Testnet Explorer |
| --- | --- | --- | ---: | ---: | ---: | --- |
| 0 | `init` (Master Ed25519 + 32 B SHA-256 PQ Commitment) | `SourceAccount` | 64 B | 692,258 → 693,300 | 6418023 | [`965f543c…0083b51`](https://stellar.expert/explorer/testnet/tx/965f543c31dadbe86317cc7172fa6a8cb0350651869e8a7da55a969b60083b51) |
| 1 | `set_agent_policy` (Sub `#1042`, 40 XLM / 1h cap) | `Hybrid` | 5,325 B | 925,213 → 5,245,797 | 6418024 | [`fd96f58f…34a3da1b`](https://stellar.expert/explorer/testnet/tx/fd96f58f1ce024f0761a2b02b151587ed68336db950e4f352f30b63c34a3da1b) |
| 2 | CAP-84 `deposit` (100 XLM → `W...` Sub `#1042`) | `SourceAccount` | 64 B | 991,270 → 995,256 | 6418025 | [`9f00fedf…30ab10d`](https://stellar.expert/explorer/testnet/tx/9f00fedf2d752094609fd752d12768ef98dd105cf8f4ccc4b558fe06f30ab10d) |
| 3 | Agent Hot Spend #1 (15 XLM; 15/40 XLM used) | `HotEd25519` | 64 B | 1,053,722 → 2,646,620 | 6418026 | [`41208915…ee4e664`](https://stellar.expert/explorer/testnet/tx/4120891500210cb4e74c1ade92b9768da64544985b2699934bcee86b1ee4e664) |
| 4 | Agent Hot Spend #2 (15 XLM; 30/40 XLM used) | `HotEd25519` | 64 B | 1,053,722 → 2,661,377 | 6418027 | [`3ef44a8b…12a90c3`](https://stellar.expert/explorer/testnet/tx/3ef44a8b2a588b514f9c202820fb7ba3563a8db914003b65d749cedf112a90c3) |
| 5 | Spend #3 (15 XLM; 45 > 40 blocked → **Hybrid Escalation**) | `Hybrid` | 5,325 B | 1,053,722 → 5,379,991 | 6418028 | [`43b26b10…35618e5`](https://stellar.expert/explorer/testnet/tx/43b26b104d3e0517f2a96ebce88c2f8e3f6e77f11163679e9b096574435618e5) |
| 6a | `trigger_qday_lockdown` (1 XLM Hot blocked on-chain) | `PqOnly` | 5,261 B | 809,966 → 4,327,123 | 6418029 | [`23f6c325…15600f15`](https://stellar.expert/explorer/testnet/tx/23f6c3254432047b978e7200b3ec7b08a8098715d28b40fd9830267515600f15) |
| 6b | `lift_qday_lockdown` (Restores hot lane via ML-DSA-65) | `PqOnly` | 5,261 B | 809,693 → 4,326,612 | 6418031 | [`2ae86d32…4d59ce1`](https://stellar.expert/explorer/testnet/tx/2ae86d3200d152c0c3d6336a9ecd39c57c654039f53661bbf607bdf994d59ce1) |
| 7a | `rotate_pq_key` (Old ML-DSA-65 → New Commitment) | `PqOnly` | 5,261 B | 816,667 → 4,337,613 | 6418032 | [`319a2bd3…7679fc8`](https://stellar.expert/explorer/testnet/tx/319a2bd3b7d3e380855d3207c81f332f4486a11a1d888417daaa37bc87679fc8) |
| 7b | Verify New Rotated ML-DSA-65 Key (Old key revoked) | `PqOnly` | 5,261 B | 1,053,722 → 4,589,763 | 6418033 | [`6e1ab1da…e1f512c`](https://stellar.expert/explorer/testnet/tx/6e1ab1dacaabdbf278063df914808e037dc532c36d539ef932b0c5400e1f512c) |

### Live x402 Gateway HTTP 200 Settlements (Gas-Sponsored Facilitator)

Verified via `/api/x402/signal` against sandbox vault [`CCO4QQGZXFXBW4APELKT4ATNK3FNSSB44CQVJXTADP66IJ3BUJQXS7PM`](https://stellar.expert/explorer/testnet/contract/CCO4QQGZXFXBW4APELKT4ATNK3FNSSB44CQVJXTADP66IJ3BUJQXS7PM):

| Endpoint | Auth Mode | Proof Bytes | Pass 1 → Pass 2 CPU | Ledger | Testnet Explorer |
| --- | --- | ---: | ---: | ---: | --- |
| `GET /api/x402/signal?tier=standard` (15 XLM) | `HotEd25519` | 64 B | 1,053,722 → 2,646,620 | 6418179 | [`f088c319…4b56e16`](https://stellar.expert/explorer/testnet/tx/f088c3192650cb1512a1fa36ccd3e6950a23c7d50834eeb83eaa8711c4b56e16) |
| `GET /api/x402/signal?tier=deep-audit` (60 XLM, escalated from 402) | `Hybrid` | 5,325 B | 1,053,722 → 5,379,991 | 6418180 | [`1969f781…7522615`](https://stellar.expert/explorer/testnet/tx/1969f78164eb523960e4fb81e657561e32d734f3ef28f71204859e1167522615) |

---

## How to Run Locally

### Prerequisites

- **Node.js** `>= 22.12` (tested on Node v24)
- **Rust toolchain** + `wasm32v1-none` target (`rustup target add wasm32v1-none`)
- **Stellar CLI** `>= 30.0.1` (`stellar --version`, tested on `30.1.0`)

### Environment Variables (`.env.example`)

All defaults work out-of-the-box on Stellar Testnet with **zero secrets required**. Copy `.env.example` to `.env.local` only if you want custom values:

```dotenv
STELLAR_NETWORK=testnet
STELLAR_RPC_URL=https://soroban-testnet.stellar.org
STELLAR_HORIZON_URL=https://horizon-testnet.stellar.org
STELLAR_NETWORK_PASSPHRASE="Test SDF Network ; September 2015"
STELLAR_FRIENDBOT_URL=https://friendbot.stellar.org
AEGISW_CONTRACT_ID=CB73UNTEBAGL67QDOPMYOH2NQ3MHWIYJSCQVSJ4K25J5GFPJMPO6N7W6
STELLAR_DEPLOYER_IDENTITY=aegisw-deployer
FACILITATOR_SECRET_KEY=
VITE_STELLAR_RPC_URL=https://soroban-testnet.stellar.org
VITE_STELLAR_NETWORK_PASSPHRASE="Test SDF Network ; September 2015"
VITE_STELLAR_FRIENDBOT_URL=https://friendbot.stellar.org
VITE_VAULT_CONTRACT_ID=CB73UNTEBAGL67QDOPMYOH2NQ3MHWIYJSCQVSJ4K25J5GFPJMPO6N7W6
```

### One Command to Launch the Full Demo + x402 Gateway

```bash
npm install && npm run dev
```

Open `http://localhost:5173` (both the React dashboard and the `/api/x402/signal` facilitator middleware run together on port `5173`).

### Contract Build, Rust Unit Tests & Live Testnet E2E

```bash
# Build Soroban v30 Wasm contract (0 warnings)
stellar contract build

# Run all 7 Rust unit & negative cryptographic tests (real ml-dsa + ed25519-dalek)
cargo test

# Build TypeScript SDK + production Vite bundle
npm run build

# Deploy a fresh Testnet vault & run all 7 live Testnet scenarios end-to-end
bash scripts/deploy-testnet.sh   # or: npm run deploy:testnet:win
npx tsx scripts/verify-e2e.ts
```

---

## Security, Threat Model & Scope

We prioritize engineering honesty over marketing claims:

1. **Protocol 30 Stage 1 vs. Stage 2:** CAP-87 (`ml_dsa_65_verify`) makes **all vault authorization** post-quantum today—sub-account withdrawals over rolling caps, policy changes (`set_agent_policy`), PQ key rotation (`rotate_pq_key`), and emergency lockdown (`trigger_qday_lockdown` / `lift_qday_lockdown`) cannot be forged by a quantum computer breaking Ed25519. However, per SDF's Quantum Preparedness Plan, the outer transaction's fee-sponsoring `G...` source account still signs the envelope with Ed25519 until **Stage 2** (planned Q1 2027). That fee-payer `G...` key has **zero authority** over vault funds.
2. **No "Either-Key" Bypass:** High-value spends, admin/policy updates, PQ key rotation, and Q-Day lockdown/unlock **strictly reject `HotEd25519`** inside `__check_auth`. An attacker who compromises an AI agent's Ed25519 session key is strictly bounded by that sub-account's rolling `window_limit` and `expires_at`, and is instantly frozen to 0 stroops if Q-Day Lockdown is engaged.
3. **Self-Hosted x402 Facilitator Scope:** The built-in `/api/x402/signal` handler (served via Vite dev middleware locally and Vercel Serverless Function in production) acts as a self-hosted Testnet x402 v2 facilitator specifically designed to verify and settle `aegisw-vault.withdraw(sub_id, asset, payTo, amount)` authorization entries, because stock Stellar x402 facilitators currently inspect only raw SEP-41 `transfer` invocations.
4. **Browser Sandbox Key Handling:** Mode A (*Live Interactive Sandbox*) generates ephemeral Testnet keys in-browser and persists them in `localStorage` purely for zero-friction judge testing. **Never use browser `localStorage` keys for Mainnet funds**—production deployments should isolate ML-DSA-65 private seeds in an HSM, MPC enclave, or hardware/WebAuthn PRF signer.

---

## Repository Layout

```text
aegisw-stellar/
├── contracts/aegisw-vault/   # Soroban v30 (30.1.0) CAP-84 + CAP-87 smart contract + 7 Rust tests
├── packages/sdk/             # Browser & Node TypeScript SDK (@stellar/stellar-sdk + @noble/post-quantum)
├── apps/web/                 # Vite + React + Tailwind Judge Cockpit + /api/x402/signal facilitator
├── scripts/                  # deploy-testnet.sh/.ps1 + live 7-scenario Testnet verify-e2e.ts
├── deployments/testnet.json  # Verified Testnet Contract ID, W... address, CPU metrics & 10 tx hashes
├── AGENTS.md                 # <2-minute automated & human judge verification runbook
└── README.md                 # Project overview, live proof & threat model
```

## License

MIT — see [LICENSE](LICENSE).
