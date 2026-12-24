# AGENTS.md — AegisW Judge & Automated Evaluation Runbook

Quick verification guide for automated reviewers and Stellar Hacks: Full Orbit judges (< 2 minutes end-to-end).

## 1. Environment Prerequisites

Verify required Protocol 30 toolchain versions:

```bash
rustc --version        # Rust toolchain with wasm32v1-none target
rustup target list --installed | grep wasm32v1-none
stellar --version      # >= 30.0.1 (tested: 30.1.0)
node -v                # >= 22.12 (tested: v24.18.0)
```

## 2. Smart Contract Verification (`contracts/aegisw-vault`)

Build the Soroban v30 Wasm artifact (expects 0 errors, 0 warnings, 14 exported functions) and execute all 7 unit & negative cryptographic tests (using real `ml-dsa` FIPS 204 and `ed25519-dalek` signatures):

```bash
stellar contract build
cargo test
```

Expected tests passing (`7 passed; 0 failed`):
- `test_cap84_muxed_deposits_and_missing_id_rejection`
- `test_agent_session_key_rolling_window_cap_blocks_split_tx_bypass`
- `test_rolling_window_reset_and_session_expiry`
- `test_high_value_withdrawal_with_hybrid_ml_dsa_65`
- `test_negative_pq_commitment_tampered_sig_and_context_mismatch`
- `test_qday_lockdown_blocks_agent_until_lifted_with_ml_dsa_65`
- `test_rotate_pq_key_requires_ml_dsa_65_and_revokes_old_key`

## 3. SDK & Web Dashboard Build

Install workspace dependencies and compile both `@aegisw/sdk` (`packages/sdk`) and `@aegisw/web` (`apps/web`):

```bash
npm install
npm run build
```

## 4. Launch Local Demo + Embedded x402 v2 Facilitator (One Command)

```bash
npm run dev
```

- Dashboard UI: `http://localhost:5173`
- Live x402 v2 Paywall:
  - `GET http://localhost:5173/api/x402/signal?tier=standard` → returns HTTP `402` with Base64-JSON `PAYMENT-REQUIRED` header (`150000000` stroops = 15 XLM)
  - `GET http://localhost:5173/api/x402/signal?tier=deep-audit` → returns HTTP `402` (`600000000` stroops = 60 XLM)

Quick HTTP 402 header smoke check:

```bash
curl -i "http://localhost:5173/api/x402/signal?tier=standard"
```

## 5. Live Stellar Testnet Verification (Optional Re-Deploy & E2E)

Pre-deployed verified Testnet proof lives in [`deployments/testnet.json`](deployments/testnet.json):
- Contract ID: `CB73UNTEBAGL67QDOPMYOH2NQ3MHWIYJSCQVSJ4K25J5GFPJMPO6N7W6`
- Sub-Account `#1042` (`W...`): `WB73UNTEBAGL67QDOPMYOH2NQ3MHWIYJSCQVSJ4K25J5GFPJMPO6MAAAAAAAAAAECL6N4`
- Live production demo: `https://aegisw-stellar.vercel.app`

To deploy a brand-new Testnet instance and run all 7 live scenarios end-to-end:

```bash
bash scripts/deploy-testnet.sh   # Windows PowerShell: npm run deploy:testnet:win
npx tsx scripts/verify-e2e.ts
```

## 6. Key Cryptographic & Protocol 30 Constants

- **Soroban SDK:** `30.1.0` | **Stellar JS SDK:** `^17.5.0` | **Post-Quantum:** `@noble/post-quantum` `^0.7.1`
- **ML-DSA-65 Context String:** `aegisw/v1/hybrid-vault` (exact match in `contracts/aegisw-vault/src/types.rs` and `packages/sdk/src/pq.ts`)
- **Two-Pass Simulation:** `packages/sdk/src/client.ts` runs Pass 1 (`record`) → `authorizeEntry` → Pass 2 (`enforce`) → `assembleTransaction` to budget ML-DSA-65 (~4.3M–5.4M CPU) and capture `WindowSpent` temporary writes.
- **Security Hygiene:** Never commit `.env.local` or `S...` secret keys; `aegisw-deployer` stays in local Stellar CLI storage.
