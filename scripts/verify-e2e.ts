import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { Keypair, Networks } from "@stellar/stellar-sdk";
import {
  AEGISW_PQ_CONTEXT_STRING,
  AegisWClient,
  TESTNET_NATIVE_XLM_SAC,
  TESTNET_RPC_URL,
  VaultSimulationError,
  type VaultTxResult,
  bytesToHex,
  deriveSubAccountAddress,
  fundWithFriendbot,
  generateMlDsa65Keypair,
  parseSubAccountAddress,
  stroopsToXlm,
  xlmToStroops,
} from "../packages/sdk/dist/index.js";

const DEPLOYMENT_PATH = resolve(process.cwd(), "deployments/testnet.json");

function loadDeployment(): Record<string, unknown> {
  try {
    const raw = readFileSync(DEPLOYMENT_PATH, "utf8").replace(/^\uFEFF/, "");
    return JSON.parse(raw) as Record<string, unknown>;
  } catch {
    return {};
  }
}

function formatTx(label: string, tx: VaultTxResult) {
  console.log(
    `  [OK] ${label}\n` +
      `       tx: ${tx.hash}\n` +
      `       ledger: ${tx.ledger} | auth: ${tx.authMode} | sigBytes: ${tx.signatureBytes}\n` +
      `       CPU: pass1=${tx.pass1CpuInstructions.toLocaleString()} -> pass2(enforce)=${tx.cpuInstructions.toLocaleString()} | minFee=${tx.minResourceFee}\n` +
      `       explorer: ${tx.explorerUrl}`,
  );
  return {
    hash: tx.hash,
    ledger: tx.ledger,
    authMode: tx.authMode,
    signatureBytes: tx.signatureBytes,
    pass1CpuInstructions: tx.pass1CpuInstructions,
    cpuInstructions: tx.cpuInstructions,
    minResourceFee: tx.minResourceFee,
    explorerUrl: tx.explorerUrl,
  };
}

async function main() {
  const existing = loadDeployment();
  const contractId = process.env.AEGISW_CONTRACT_ID || (existing.contractId as string | undefined);
  if (!contractId) {
    throw new Error(
      "Missing contractId. Run scripts/deploy-testnet.ps1 (or scripts/deploy-testnet.sh) first or set AEGISW_CONTRACT_ID.",
    );
  }

  const rpcUrl = process.env.STELLAR_RPC_URL || (existing.rpcUrl as string) || TESTNET_RPC_URL;
  const client = new AegisWClient({
    contractId,
    rpcUrl,
    networkPassphrase: Networks.TESTNET,
  });

  console.log("==============================================================");
  console.log("  AegisW Protocol 30 — Live Stellar Testnet E2E Verification  ");
  console.log("==============================================================");
  console.log(`Contract ID : ${contractId}`);
  console.log(`RPC URL     : ${rpcUrl}`);
  console.log(`Native XLM  : ${TESTNET_NATIVE_XLM_SAC}`);
  console.log(`PQ Context  : "${AEGISW_PQ_CONTEXT_STRING}"`);

  // Generate ephemeral in-memory keys (NEVER written to disk or committed).
  const feePayer = Keypair.random();
  const recipient = Keypair.random();
  const masterEd = Keypair.random();
  const agentEd = Keypair.random();
  const pqInitial = generateMlDsa65Keypair();
  const pqRotated = generateMlDsa65Keypair();

  console.log("\n[Setup] Funding ephemeral Testnet fee payer & recipient via Friendbot...");
  await fundWithFriendbot(feePayer.publicKey());
  await fundWithFriendbot(recipient.publicKey());
  console.log(`  Fee Payer : ${feePayer.publicKey()}`);
  console.log(`  Recipient : ${recipient.publicKey()}`);

  const subId = 1042n;
  const muxed1042 = deriveSubAccountAddress(contractId, subId);
  const parsed = parseSubAccountAddress(muxed1042);
  if (parsed.contractId !== contractId || parsed.subId !== subId) {
    throw new Error("CAP-84 muxed contract address round-trip mismatch");
  }
  console.log(`  Sub #1042 : ${muxed1042}`);

  const windowLimit = xlmToStroops(40);
  const windowSecs = 3600n;
  const nowSecs = BigInt(Math.floor(Date.now() / 1000));
  const expiresAt = nowSecs + 86400n;

  // Initialize vault
  console.log("\n[0/7] Initializing AegisWVault on Testnet...");
  const initTx = await client.init({
    ed25519Pk: new Uint8Array(masterEd.rawPublicKey()),
    pqPkHash: pqInitial.commitment,
    defaultHotLimit: windowLimit,
    feePayer,
  });
  const txInit = formatTx("init (master Ed25519 + SHA-256 ML-DSA-65 commitment)", initTx);

  // Scenario 1: Register Sub-Account #1042 with scoped agent key + 40 XLM rolling window cap (ML-DSA-65 signed)
  console.log("\n[1/7] Registering Sub-Account #1042 scoped agent policy (40 XLM / 1h, ML-DSA-65 Hybrid)...");
  const setPolicyTx = await client.setAgentPolicy({
    subId,
    agentEd25519Pk: new Uint8Array(agentEd.rawPublicKey()),
    windowLimit,
    windowSecs,
    expiresAt,
    feePayer,
    signer: {
      mode: "Hybrid",
      masterKeypair: masterEd,
      pqKeypair: pqInitial,
    },
  });
  const txSetPolicy = formatTx("set_agent_policy (#1042, 40 XLM/1h)", setPolicyTx);

  // Scenario 2: Deposit Testnet Native XLM SAC to Sub-Account #1042 CAP-84 W... address
  console.log("\n[2/7] Depositing 100 XLM to Sub-Account #1042 CAP-84 W... address...");
  const depositTx = await client.deposit({
    from: feePayer,
    subId,
    asset: TESTNET_NATIVE_XLM_SAC,
    amount: xlmToStroops(100),
    feePayer,
  });
  const txDeposit = formatTx(`deposit 100 XLM -> ${depositTx.muxedAddress}`, depositTx);

  const balAfterDeposit = await client.getSubBalance(TESTNET_NATIVE_XLM_SAC, subId);
  console.log(`  Verified on-chain Sub #1042 balance: ${stroopsToXlm(balAfterDeposit)} XLM`);
  if (balAfterDeposit !== xlmToStroops(100)) {
    throw new Error(`Expected 100 XLM balance, got ${balAfterDeposit}`);
  }

  // Scenario 3: Hot-lane HotEd25519 spend #1 (15 XLM) succeeds
  console.log("\n[3/7] Hot-lane agent spend #1: 15 XLM via scoped HotEd25519...");
  const hot1Tx = await client.withdraw({
    subId,
    asset: TESTNET_NATIVE_XLM_SAC,
    to: recipient.publicKey(),
    amount: xlmToStroops(15),
    feePayer,
    signer: {
      mode: "HotEd25519",
      agentKeypair: agentEd,
    },
  });
  const txHot1 = formatTx("withdraw #1 (15 XLM, HotEd25519)", hot1Tx);
  const spent1 = await client.getWindowSpent(subId);
  console.log(`  On-chain rolling window spent: ${stroopsToXlm(spent1)} / 40 XLM`);

  // Scenario 4: Hot-lane HotEd25519 spend #2 (15 XLM, cumulative 30 XLM) succeeds
  console.log("\n[4/7] Hot-lane agent spend #2: 15 XLM (cumulative 30 XLM) via HotEd25519...");
  const hot2Tx = await client.withdraw({
    subId,
    asset: TESTNET_NATIVE_XLM_SAC,
    to: recipient.publicKey(),
    amount: xlmToStroops(15),
    feePayer,
    signer: {
      mode: "HotEd25519",
      agentKeypair: agentEd,
    },
  });
  const txHot2 = formatTx("withdraw #2 (15 XLM, cumulative 30 XLM, HotEd25519)", hot2Tx);
  const spent2 = await client.getWindowSpent(subId);
  console.log(`  On-chain rolling window spent: ${stroopsToXlm(spent2)} / 40 XLM`);

  // Scenario 5: Hot-lane HotEd25519 spend #3 (15 XLM, cumulative 45 > 40 XLM) FAILS -> escalate & settle via Hybrid
  console.log("\n[5/7] Hot-lane agent spend #3: 15 XLM (cumulative 45 > 40 XLM) — expecting on-chain rejection...");
  let splitTxRejectionError = "";
  try {
    await client.withdraw({
      subId,
      asset: TESTNET_NATIVE_XLM_SAC,
      to: recipient.publicKey(),
      amount: xlmToStroops(15),
      feePayer,
      signer: {
        mode: "HotEd25519",
        agentKeypair: agentEd,
      },
    });
    throw new Error("BUG: 3rd hot-lane spend exceeding 40 XLM window cap unexpectedly succeeded!");
  } catch (err) {
    if (!(err instanceof VaultSimulationError)) {
      throw err;
    }
    splitTxRejectionError = err.rpcError;
    console.log(`  [EXPECTED REJECTION] On-chain rolling cap blocked HotEd25519:\n       ${splitTxRejectionError}`);
  }

  console.log("  Escalating 15 XLM spend to Hybrid (Master Ed25519 + FIPS 204 ML-DSA-65)...");
  const hybridTx = await client.withdraw({
    subId,
    asset: TESTNET_NATIVE_XLM_SAC,
    to: recipient.publicKey(),
    amount: xlmToStroops(15),
    feePayer,
    signer: {
      mode: "Hybrid",
      masterKeypair: masterEd,
      pqKeypair: pqInitial,
    },
  });
  const txHybridEscalation = formatTx("withdraw #3 escalated (15 XLM, Hybrid Ed25519 + ML-DSA-65)", hybridTx);

  // Scenario 6: Trigger Q-Day Lockdown (ML-DSA-65) -> prove 1 XLM HotEd25519 fails -> Lift Q-Day Lockdown (ML-DSA-65)
  console.log("\n[6/7] Triggering Q-Day Circuit Breaker via ML-DSA-65 (PqOnly)...");
  const triggerQDayTx = await client.triggerQDayLockdown({
    feePayer,
    signer: {
      mode: "PqOnly",
      pqKeypair: pqInitial,
    },
  });
  const txTriggerQDay = formatTx("trigger_qday_lockdown (PqOnly ML-DSA-65)", triggerQDayTx);

  let qdayRejectionError = "";
  console.log("  Attempting 1 XLM HotEd25519 spend under Q-Day Lockdown — expecting rejection...");
  try {
    await client.withdraw({
      subId,
      asset: TESTNET_NATIVE_XLM_SAC,
      to: recipient.publicKey(),
      amount: xlmToStroops(1),
      feePayer,
      signer: {
        mode: "HotEd25519",
        agentKeypair: agentEd,
      },
    });
    throw new Error("BUG: 1 XLM HotEd25519 spend succeeded during Q-Day Lockdown!");
  } catch (err) {
    if (!(err instanceof VaultSimulationError)) {
      throw err;
    }
    qdayRejectionError = err.rpcError;
    console.log(`  [EXPECTED REJECTION] Q-Day Lockdown blocked 1 XLM HotEd25519:\n       ${qdayRejectionError}`);
  }

  console.log("  Lifting Q-Day Circuit Breaker via ML-DSA-65 (PqOnly)...");
  const liftQDayTx = await client.liftQDayLockdown({
    feePayer,
    signer: {
      mode: "PqOnly",
      pqKeypair: pqInitial,
    },
  });
  const txLiftQDay = formatTx("lift_qday_lockdown (PqOnly ML-DSA-65)", liftQDayTx);

  // Scenario 7: Rotate PQ Key (old ML-DSA-65 -> new ML-DSA-65 commitment) -> verify old key fails & new key works
  console.log("\n[7/7] Rotating PQ Key Commitment via old ML-DSA-65 (PqOnly)...");
  const rotateTx = await client.rotatePqKey({
    newPqPkHash: pqRotated.commitment,
    feePayer,
    signer: {
      mode: "PqOnly",
      pqKeypair: pqInitial,
    },
  });
  const txRotatePq = formatTx("rotate_pq_key (old ML-DSA-65 -> new SHA-256 commitment)", rotateTx);

  let oldKeyRejectionError = "";
  console.log("  Verifying old ML-DSA-65 key is rejected on-chain after rotation...");
  try {
    await client.withdraw({
      subId,
      asset: TESTNET_NATIVE_XLM_SAC,
      to: recipient.publicKey(),
      amount: xlmToStroops(1),
      feePayer,
      signer: {
        mode: "PqOnly",
        pqKeypair: pqInitial,
      },
    });
    throw new Error("BUG: Old ML-DSA-65 key still worked after rotate_pq_key!");
  } catch (err) {
    if (!(err instanceof VaultSimulationError)) {
      throw err;
    }
    oldKeyRejectionError = err.rpcError;
    console.log(`  [EXPECTED REJECTION] Old ML-DSA-65 key revoked:\n       ${oldKeyRejectionError}`);
  }

  console.log("  Verifying NEW rotated ML-DSA-65 key settles a 1 XLM PqOnly withdrawal on-chain...");
  const newKeyWithdrawTx = await client.withdraw({
    subId,
    asset: TESTNET_NATIVE_XLM_SAC,
    to: recipient.publicKey(),
    amount: xlmToStroops(1),
    feePayer,
    signer: {
      mode: "PqOnly",
      pqKeypair: pqRotated,
    },
  });
  const txNewPqVerify = formatTx("withdraw 1 XLM with rotated ML-DSA-65 key (PqOnly)", newKeyWithdrawTx);

  const finalConfig = await client.getConfig();
  const finalBalance = await client.getSubBalance(TESTNET_NATIVE_XLM_SAC, subId);

  const record = {
    network: "testnet",
    rpcUrl,
    contractId,
    contractExplorerUrl: `https://stellar.expert/explorer/testnet/contract/${contractId}`,
    deployerAddress: existing.deployerAddress ?? null,
    deployedAt: existing.deployedAt ?? null,
    verifiedAt: new Date().toISOString(),
    nativeXlmSac: TESTNET_NATIVE_XLM_SAC,
    pqContext: AEGISW_PQ_CONTEXT_STRING,
    subAccount1042: {
      subId: 1042,
      muxedAddress: muxed1042,
      windowLimitXlm: 40,
      windowSecs: 3600,
      finalBalanceXlm: stroopsToXlm(finalBalance),
    },
    publicKeys: {
      masterEd25519PkHex: bytesToHex(new Uint8Array(masterEd.rawPublicKey())),
      agentEd25519PkHex: bytesToHex(new Uint8Array(agentEd.rawPublicKey())),
      initialPqCommitmentHex: pqInitial.commitmentHex,
      rotatedPqCommitmentHex: pqRotated.commitmentHex,
      onChainPqCommitmentHex: finalConfig.pqPkHashHex,
    },
    transactions: {
      init: txInit,
      scenario1_setAgentPolicy: txSetPolicy,
      scenario2_cap84Deposit: txDeposit,
      scenario3_hotSpend1: txHot1,
      scenario4_hotSpend2: txHot2,
      scenario5_hybridEscalation: txHybridEscalation,
      scenario6_triggerQDayLockdown: txTriggerQDay,
      scenario6_liftQDayLockdown: txLiftQDay,
      scenario7_rotatePqKey: txRotatePq,
      scenario7_verifyNewPqKey: txNewPqVerify,
    },
    verifiedOnChainRejections: {
      scenario5_splitSpendCapBlocked: splitTxRejectionError,
      scenario6_qdayLockdownBlockedHotSpend: qdayRejectionError,
      scenario7_oldPqKeyRevoked: oldKeyRejectionError,
    },
  };

  mkdirSync(resolve(process.cwd(), "deployments"), { recursive: true });
  writeFileSync(DEPLOYMENT_PATH, JSON.stringify(record, null, 2) + "\n", "utf8");

  console.log("\n==============================================================");
  console.log("  ALL 7 LIVE STELLAR TESTNET SCENARIOS PASSED!                ");
  console.log(`  Final Sub #1042 Balance : ${stroopsToXlm(finalBalance)} XLM`);
  console.log(`  Saved verified proof to : deployments/testnet.json`);
  console.log("==============================================================");
}

main().catch((err) => {
  console.error("\n[FAILED]", err);
  process.exit(1);
});
