\# AegisW — Agent Build Specification (Stellar Hacks: Full Orbit)



\## 0. Project Vision \& Non-Negotiable Rules

\*\*AegisW\*\* is a \*\*Protocol 30 Post-Quantum Omnibus Vault \& Hybrid Sub-Account Engine\*\* on Stellar Soroban.

One deployed vault contract (`C...`) issues unlimited deterministic \*\*CAP-84 `W...` muxed contract deposit addresses\*\* (keyed by `u64` sub-account ID), routes fast everyday spends through a \*\*Classical Hot Lane\*\* (Ed25519 / session key under a per-sub-account threshold), and gates high-value spends, admin/key updates, and an emergency \*\*Q-Day Circuit Breaker\*\* behind \*\*CAP-87 NIST FIPS 204 ML-DSA-65 hybrid verification\*\*.



\### Agent Operating Rules

1\. \*\*Work strictly ONE task at a time.\*\* Do not start Task `N+1` until all verification checks for Task `N` pass and you have checked off `- \[x]` in this file.

2\. \*\*Never fabricate contract IDs, transaction hashes, or test passes.\*\* Every Testnet hash written into `README.md` or UI defaults MUST come from an actual executed Stellar Testnet transaction.

3\. \*\*Never commit secrets or private keys.\*\* Keep deployer keys in Stellar CLI local storage and secrets in `.env.local` (gitignored).

4\. \*\*Honesty over mocks.\*\* If anything is simplified (e.g., Stage 1 fee-payer `G...` still using Ed25519 per SDF's Protocol 30 architecture), document it transparently.



\---



\## 1. Verified Protocol 30 Technical Constraints (READ BEFORE CODING)

Fetch and consult Stellar's official Protocol 30 references if needed:

\- `https://github.com/stellar/stellar-dev-skill/blob/main/skills/stellar-post-quantum/SKILL.md`

\- `https://developers.stellar.org/docs/build/smart-contracts/example-contracts/ml-dsa-account`



\### Hard Constraints \& Gotchas

1\. \*\*Versions:\*\*

&#x20;  - `soroban-sdk = "30.1.0"` (requires `stellar-cli >= 30.0.0`)

&#x20;  - `@stellar/stellar-sdk` `^17.4.0`

&#x20;  - `@noble/post-quantum` `^0.7.1`

2\. \*\*Soroban v30 Breaking Changes:\*\*

&#x20;  - `#\[contract]` only accepts unit structs (`pub struct AegisWVault;`) or empty structs (`pub struct AegisWVault {}`).

&#x20;  - Error enums passed to `panic\_with\_error!` MUST use `#\[contracterror]` (not `#\[contracttype]`).

3\. \*\*CAP-84 (`W...` Muxed Contract Addresses):\*\*

&#x20;  - `MuxedAddress` CANNOT be used directly as a Soroban storage key. Always extract `to.id()` (`Option<u64>`) and store balances under a tuple/enum key like `DataKey::SubBalance(Address /\* asset \*/, u64 /\* sub\_id \*/)`.

&#x20;  - In `@stellar/stellar-sdk` v17.4.0:

&#x20;    - Use `encodeMuxedContractAddress(contractId, subId)` (or `StrKey.encodeMuxedContract`) to derive `W...` addresses.

&#x20;    - Use `W...` ONLY for `MuxedAddress` arguments (e.g., `deposit` destination or SAC transfer `to`).

&#x20;    - NEVER pass `W...` to `authorizeEntry()`, `getContractData()`, `getAssetBalance()`, or `getSACBalance()` — always pass the base `C...` contract address.

4\. \*\*CAP-87 (`ml\_dsa\_65\_verify`):\*\*

&#x20;  - Exact Soroban v30 signature:

&#x20;    ```rust

&#x20;    env.crypto().ml\_dsa\_65\_verify(

&#x20;        \&public\_key, // \&BytesN<1952>

&#x20;        \&message,    // \&Bytes (32-byte signature\_payload in \_\_check\_auth)

&#x20;        \&signature,  // \&BytesN<3309>

&#x20;        \&context,    // \&Bytes (0..=255 bytes; MUST match signer byte-for-byte)

&#x20;    );

&#x20;    ```

&#x20;  - \*\*Domain separation context string:\*\* Fix to `b"aegisw/v1/hybrid-vault"` everywhere (Rust contract + TypeScript client).

&#x20;  - \*\*Pure ML-DSA only:\*\* Use FIPS 204 pure ML-DSA-65 (`ml\_dsa65.sign(msg, sk, { context })` in `@noble/post-quantum`), NOT HashML-DSA.

&#x20;  - \*\*SHA-256 Key Commitment:\*\* Do NOT store the raw 1,952-byte ML-DSA-65 public key in ledger storage. Store `sha256(public\_key)` (`BytesN<32>`). At auth time, the signature payload supplies `{ public\_key: BytesN<1952>, signature: BytesN<3309> }`, the contract verifies `env.crypto().sha256(\&public\_key.into()) == stored\_commitment`, and then calls `env.crypto().ml\_dsa\_65\_verify(...)`.

&#x20;  - \*\*Trap Behavior:\*\* `ml\_dsa\_65\_verify` traps with `Error(Crypto, InvalidInput)` on invalid signatures/keys/contexts (in `try\_invoke\_contract\_check\_auth` tests). On live simulation/network, failed `require\_auth` reports `Error(Auth, InvalidAction)`.

&#x20;  - \*\*No "Either-Key" Bypass:\*\* High-value actions, config updates, and Q-Day unlocks MUST require hybrid (Ed25519 + ML-DSA-65) or ML-DSA-65—never allow Ed25519 alone to mutate thresholds, keys, or unlock Q-Day mode.

&#x20;  - \*\*Two-Pass Simulation Budget:\*\* One ML-DSA-65 verification costs \~3.16M CPU instructions. Initial `simulateTransaction` without populated `\_\_check\_auth` credentials underestimates CPU instructions and fails with `INVOKE\_HOST\_FUNCTION\_RESOURCE\_LIMIT\_EXCEEDED`. The TS SDK MUST populate signed (or realistically sized) auth credentials and re-simulate/assemble resources before submission.



\---



\## 2. Target Repository Layout

```text

aegisw-stellar/

├── AGENT\_TASKS.md          # This build plan \& progress tracker

├── AGENTS.md               # Concise runbook for hackathon judges \& AI reviewers

├── README.md               # Public project docs, live link, Testnet Contract ID \& tx hashes

├── contracts/

│   └── aegisw-vault/

│       ├── Cargo.toml

│       └── src/

│           ├── lib.rs      # Vault state, CAP-84 deposit/withdraw, policy \& Q-Day breaker

│           ├── auth.rs     # CustomAccountInterface (\_\_check\_auth) + Hybrid/ML-DSA-65 logic

│           ├── types.rs    # Storage keys, SignaturePayload, Policy, Error (#\[contracterror])

│           └── test.rs     # Comprehensive unit \& negative tests (incl. RustCrypto ml-dsa)

├── packages/

│   └── sdk/                # Reusable TypeScript SDK (@stellar/stellar-sdk + @noble/post-quantum)

│       ├── package.json

│       ├── tsconfig.json

│       └── src/

│           ├── index.ts

│           ├── muxed.ts    # CAP-84 W... address encoder/decoder helpers

│           ├── pq.ts       # FIPS 204 ML-DSA-65 keygen, SHA-256 commitment, signing

│           └── client.ts   # Two-pass simulation \& Testnet contract invocation helpers

├── scripts/

│   ├── deploy-testnet.sh   # Build, optimize, deploy, initialize on Stellar Testnet

│   └── verify-e2e.ts       # Executes all 6 judge scenarios on Testnet \& prints tx hashes

└── apps/

&#x20;   └── web/                # Vite + React + TypeScript + Tailwind dark-mode institutional UI

```



\---



\## 3. Sequential Task Breakdown



\### Task 0: Workspace Bootstrap \& Toolchain Check

\- \[x] Verify `stellar --version` (>= 30.0.0), `rustc --version`, `wasm32v1-none` target, and `node -v` (>= 22.12).

\- \[x] Initialize root `package.json` (workspaces: `packages/sdk`, `apps/web`), root `Cargo.toml` workspace, `.gitignore`, and `.env.example`.

\- \[x] \*\*Verification:\*\* `cargo --version \&\& stellar --version \&\& node -v` succeed cleanly and repo tree matches layout.



\### Task 1: Soroban v30 Smart Contract (`contracts/aegisw-vault`)

\- \[x] Implement `types.rs`:

&#x20; - `#\[contracterror]` `VaultError` (`AlreadyInitialized`, `NotInitialized`, `MissingSubAccountId`, `InsufficientSubBalance`, `InvalidAmount`, `PqOnlyModeActive`, `ThresholdExceeded`, `InvalidPqKeyCommitment`, `InvalidAuthPayload`, `Unauthorized`).

&#x20; - `#\[contracttype]` `DataKey` (`Config`, `SubBalance(Address, u64)`, `SubPolicy(u64)`, `SubList`).

&#x20; - `#\[contracttype]` `VaultConfig { ed25519\_pk: BytesN<32>, pq\_pk\_hash: BytesN<32>, default\_hot\_limit: i128, pq\_only\_mode: bool }`.

&#x20; - `#\[contracttype]` `AuthProof`:

&#x20;   - `HotEd25519(BytesN<64>)`

&#x20;   - `Hybrid { ed25519\_sig: BytesN<64>, pq\_pk: BytesN<1952>, pq\_sig: BytesN<3309> }`

&#x20;   - `PqOnly { pq\_pk: BytesN<1952>, pq\_sig: BytesN<3309> }`

\- \[x] Implement `lib.rs`:

&#x20; - `init(env, ed25519\_pk: BytesN<32>, pq\_pk\_hash: BytesN<32>, default\_hot\_limit: i128)`

&#x20; - `register\_sub\_account(env, sub\_id: u64, hot\_limit: i128)` (requires vault auth -> Hybrid/PQ)

&#x20; - `deposit(env, from: Address, to: MuxedAddress, asset: Address, amount: i128)`:

&#x20;   - Requires `from.require\_auth()`.

&#x20;   - Verifies `to.address() == env.current\_contract\_address()`.

&#x20;   - Extracts `sub\_id = to.id().ok\_or(VaultError::MissingSubAccountId)?`.

&#x20;   - Transfers `amount` via `token::Client` from `from` into `env.current\_contract\_address()`.

&#x20;   - Credits `DataKey::SubBalance(asset, sub\_id)` and emits a `deposit` event with `(sub\_id, asset, amount)`.

&#x20; - `withdraw(env, sub\_id: u64, asset: Address, to: Address, amount: i128)`:

&#x20;   - Calls `env.current\_contract\_address().require\_auth()` (routes into `\_\_check\_auth`!).

&#x20;   - Checks sufficient `SubBalance`, debits it, transfers token to `to`, emits `withdraw` event.

&#x20; - `trigger\_qday\_lockdown(env)` (requires vault auth -> verified as PQ-only or Hybrid; sets `pq\_only\_mode = true`, emits `qday\_lockdown` event).

&#x20; - `lift\_qday\_lockdown(env)` (requires vault auth -> MUST contain valid ML-DSA-65 signature; sets `pq\_only\_mode = false`).

&#x20; - Read-only getters: `get\_config`, `get\_sub\_balance`, `get\_sub\_policy`, `list\_sub\_accounts`.

\- \[x] Implement `auth.rs` (`CustomAccountInterface` `\_\_check\_auth`):

&#x20; - Inspect `auth\_contexts: Vec<Context>` to determine whether every invoked function is a `withdraw` strictly within the sub-account's `hot\_limit` (when `!pq\_only\_mode`).

&#x20; - If `pq\_only\_mode == true` OR any context is `trigger\_qday\_lockdown`, `lift\_qday\_lockdown`, `register\_sub\_account`, or a `withdraw` exceeding `hot\_limit`: \*\*reject `HotEd25519`\*\* and require valid ML-DSA-65 verification (verifying `sha256(pq\_pk) == config.pq\_pk\_hash` + `env.crypto().ml\_dsa\_65\_verify(\&pq\_pk, \&signature\_payload.into(), \&pq\_sig, \&Bytes::from\_slice(\&env, b"aegisw/v1/hybrid-vault"))`).

&#x20; - For `Hybrid`, ALSO verify `env.crypto().ed25519\_verify(\&config.ed25519\_pk, \&signature\_payload.into(), \&ed25519\_sig)`.

\- \[x] \*\*Verification:\*\* `stellar contract build` compiles to Wasm with zero errors and zero warnings.



\### Task 1.5: Per-Sub-Account AI Agent Session Keys, Rolling Window Cap \& PQ Key Rotation

\- \[x] Upgrade `SubPolicy` per `sub\_id` (`agent\_ed25519\_pk`, `window\_limit`, `window\_secs`, `expires\_at`) and track cumulative rolling-window spend under `DataKey::WindowSpent(sub\_id, window\_id)` (`window\_id = timestamp / window\_secs`) persisted inside `\_\_check\_auth` to block multi-tx split-spend bypasses.

\- \[x] Add `set\_agent\_policy`, `rotate\_pq\_key` (both strictly requiring ML-DSA-65 via `Hybrid` or `PqOnly`, never `HotEd25519`), and read-only `get\_window\_spent(sub\_id) -> i128`.

\- \[x] \*\*Verification:\*\* `stellar contract build` compiles cleanly with 0 errors and 0 warnings (14 exported functions).



\### Task 2: Comprehensive Rust Unit \& Negative Tests

\- \[x] Add dev-dependencies (`ml-dsa`, `ed25519-dalek`, `sha2`) in `contracts/aegisw-vault/Cargo.toml` to generate real FIPS 204 ML-DSA-65 and Ed25519 signatures inside Rust tests.

\- \[x] Write tests in `src/test.rs` covering:

&#x20; 1. CAP-84 `MuxedAddress` deposit routing across multiple `sub\_id`s + rejection when `id()` is missing.

&#x20; 2. Scoped agent session key withdrawal within `window\_limit` succeeds, and a second small withdrawal in the same window pushing cumulative spend over `window\_limit` fails on-chain.

&#x20; 3. Advancing `env.ledger().timestamp()` to the next window resets the agent's spend allowance; advancing past `expires\_at` rejects the agent session key (`SessionExpired`).

&#x20; 4. High-value withdrawal over `window\_limit` succeeds with valid `Hybrid` (Ed25519 + ML-DSA-65) proof.

&#x20; 5. Negative PQ tests: wrong ML-DSA-65 key commitment, tampered signature byte, and mismatched FIPS 204 context string all fail/trap cleanly (`try\_invoke\_contract\_check\_auth`).

&#x20; 6. `trigger\_qday\_lockdown` blocks even a 1-stroop agent `HotEd25519` withdrawal, while `PqOnly` / `Hybrid` withdrawal and `lift\_qday\_lockdown` succeed.

&#x20; 7. `rotate\_pq\_key` fails with `HotEd25519`, succeeds with ML-DSA-65, and rejects the old PQ key afterward.

\- \[x] \*\*Verification:\*\* `cargo test` passes 100% of test cases (7/7 passing, 0 warnings).



\### Task 3: TypeScript SDK (`packages/sdk`) \& Testnet Deployment

\- \[x] Implement `packages/sdk`:

&#x20; - `muxed.ts`: `deriveSubAccountAddress(contractId, subId)` using `@stellar/stellar-sdk` v17.4.0 `encodeMuxedContractAddress`, plus validation \& base address extraction.

&#x20; - `pq.ts`: Browser- and Node-compatible ML-DSA-65 keypair generation (`ml\_dsa65.keygen()`), SHA-256 key commitment, and signing with exact context `new TextEncoder().encode("aegisw/v1/hybrid-vault")`.

&#x20; - `client.ts`: Builds `deposit`, `withdraw`, `set\_agent\_policy`, `rotate\_pq\_key`, `trigger\_qday\_lockdown`, `lift\_qday\_lockdown`, and getter invocations (`get\_window\_spent`, `get\_sub\_policy`), signs Soroban `SorobanAuthorizationEntry` with scoped agent `HotEd25519`, master `Hybrid`, or `PqOnly`, and runs \*\*two-pass resource simulation\*\* so ML-DSA-65's \~3.16M CPU instructions are cleanly budgeted.

\- \[x] Write `scripts/deploy-testnet.sh` and deploy `aegisw-vault` to \*\*Stellar Testnet\*\*.

\- \[x] Write and run `scripts/verify-e2e.ts` against the live Testnet contract to execute all scenarios (CAP-84 deposits, agent rolling-window spend + split-tx cap block, Hybrid over-limit withdrawal, Q-Day lockdown + unlock, and PQ key rotation) and record real Testnet transaction hashes + CPU instruction metrics.

\- \[x] \*\*Verification:\*\* `scripts/verify-e2e.ts` runs end-to-end on Stellar Testnet with real verified transaction hashes (save them to `deployments/testnet.json`).



\### Task 4: Interactive Judge Dashboard \& Agent x402 Gateway (`apps/web`)

\- \[x] Build a crisp, dark-mode institutional treasury \& AI Agent x402 Gateway dashboard (Vite + React + TypeScript + Tailwind CSS) that works out-of-the-box on \*\*Stellar Testnet\*\* with zero wallet extension friction (plus optional Freighter/Varial support):

&#x20; - \*\*One-Click Demo Sandbox:\*\* Auto-generates or loads an ephemeral Testnet fee-payer funded via Friendbot, plus browser-generated master Ed25519 key, per-sub-account AI agent Ed25519 session keys, and FIPS 204 ML-DSA-65 post-quantum keypair (or connects to the pre-deployed demo vault).

&#x20; - \*\*Panel 1 — CAP-84 Omnibus Sub-Accounts \& Scoped Agent Policies:\*\* Provision `sub\_id` (e.g. `#1042`, `#2048`), display the deterministic `W...` address, copy button, 1-click "Deposit Testnet XLM to `W...`", and bind an AI agent session key with rolling `window\_limit`, `window\_secs`, and `expires\_at` (signed via ML-DSA-65).

&#x20; - \*\*Panel 2 — Live Agent x402 Gateway (HTTP 402 Payment Required) \& Tiered Hybrid Policy:\*\*

&#x20;   - Live local HTTP 402 Payment Required demo endpoint served by `apps/web` (Vite dev middleware + interactive simulator): an AI agent requests a paid resource, receives `402 Payment Required` with Stellar invoice headers, and pays autonomously using its `W...` sub-account scoped session key (`HotEd25519`) within its rolling window budget.

&#x20;   - Repeat small spends or request an over-limit spend to prove the on-chain rolling window cap blocks the agent (`ThresholdExceeded`).

&#x20;   - Click \*\*"Co-Sign with Post-Quantum ML-DSA-65"\*\* -> signs in-browser with `@noble/post-quantum`, settles on Testnet, unlocks the HTTP 200 payload, and displays the clickable Stellar Expert Testnet tx link.

&#x20; - \*\*Panel 3 — Red "Q-Day Circuit Breaker" \& PQ Key Rotation:\*\* Trigger on-chain lockdown with ML-DSA-65; visually lock all agent hot-lane controls; prove 1-stroop agent spends fail on-chain until unlocked with ML-DSA-65; plus live `rotate\_pq\_key` flow.

&#x20; - \*\*Panel 4 — Live Telemetry Drawer:\*\* Real-time comparison card of Classical Ed25519 vs. CAP-87 ML-DSA-65 (public key bytes: `32 B` vs `1,952 B` stored as `32 B` SHA-256 commitment; signature bytes: `64 B` vs `3,309 B`; live simulated CPU instructions from Soroban RPC; live rolling window spend meter).

\- \[x] \*\*Verification:\*\* `npm run build` succeeds with zero TypeScript errors, and `npm run dev` launches cleanly with all flows (including the live HTTP 402 Agent x402 Gateway endpoint) working against live Stellar Testnet.



\### Task 5: Judge Documentation (`README.md` \& `AGENTS.md`) \& Clean-Clone Audit

\- \[ ] Write a crisp, scannable `README.md` containing:

&#x20; - What `AegisW` does, who it is for (RWA issuers, anchors, exchanges, corporate/agent treasuries), and why CAP-84 + CAP-87 matters.

&#x20; - Live Testnet Contract ID + clickable Stellar Expert links for all 6 verified transaction hashes from `deployments/testnet.json`.

&#x20; - \*\*How to run:\*\* Exact prerequisites, `.env.example` variables (no secrets), and \*\*one command\*\* to start the demo (`npm install \&\& npm run dev`).

&#x20; - Honest \*\*Security \& Threat Model\*\* section (explicitly explaining Protocol 30 Stage 1 contract-account PQ authorization vs. Stage 2 Ed25519 transaction fee-payer).

\- \[ ] Write `AGENTS.md` with exact setup, build, test, and verification commands for automated judge evaluation.

\- \[ ] Perform a clean-clone dry run in `/tmp/aegisw-audit` to confirm a fresh clone builds and runs cleanly.

\- \[ ] \*\*Verification:\*\* Fresh clone passes `cargo test`, `npm install`, `npm run build`, and starts the UI with one command.



