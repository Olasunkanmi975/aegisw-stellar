#![cfg(test)]
extern crate std;

use std::string::ToString;

use ed25519_dalek::{Signer as _, SigningKey as EdSigningKey};
use ml_dsa::{ExpandedSigningKey, MlDsa65};
use sha2::{Digest, Sha256};
use soroban_sdk::{
    auth::{Context, ContractContext},
    symbol_short,
    testutils::{Address as _, BytesN as _, Ledger as _, MuxedAddress as _},
    token::{Client as TokenClient, StellarAssetClient},
    vec,
    xdr::{ScErrorCode, ScErrorType},
    Address, BytesN, Env, Error, IntoVal, MuxedAddress, Symbol, Val, Vec,
};

use crate::{
    AegisWVault, AegisWVaultClient, AuthProof, HybridProof, PqProof, SubPolicy, VaultError,
    ED25519_PK_LEN, ED25519_SIG_LEN, ML_DSA_65_PK_LEN, ML_DSA_65_SIG_LEN, PQ_CONTEXT,
};

fn generate_pq_keypair(seed_byte: u8) -> ExpandedSigningKey<MlDsa65> {
    ExpandedSigningKey::from_seed(&[seed_byte; 32].into())
}

fn generate_ed25519_keypair(seed_byte: u8) -> EdSigningKey {
    EdSigningKey::from_bytes(&[seed_byte; 32])
}

fn pq_public_key(env: &Env, signer: &ExpandedSigningKey<MlDsa65>) -> BytesN<ML_DSA_65_PK_LEN> {
    BytesN::<ML_DSA_65_PK_LEN>::from_array(env, &signer.verifying_key().encode().into())
}

fn pq_pk_hash(env: &Env, signer: &ExpandedSigningKey<MlDsa65>) -> BytesN<32> {
    let encoded: [u8; ML_DSA_65_PK_LEN] = signer.verifying_key().encode().into();
    let digest: [u8; 32] = Sha256::digest(encoded).into();
    BytesN::from_array(env, &digest)
}

fn ed25519_public_key(env: &Env, signer: &EdSigningKey) -> BytesN<ED25519_PK_LEN> {
    BytesN::from_array(env, signer.verifying_key().as_bytes())
}

fn sign_ed25519(env: &Env, signer: &EdSigningKey, payload: &BytesN<32>) -> BytesN<ED25519_SIG_LEN> {
    let sig = signer.sign(&payload.to_array());
    BytesN::from_array(env, &sig.to_bytes())
}

fn sign_pq(
    env: &Env,
    signer: &ExpandedSigningKey<MlDsa65>,
    payload: &BytesN<32>,
    context: &[u8],
) -> BytesN<ML_DSA_65_SIG_LEN> {
    let sig = signer
        .sign_deterministic(payload.to_array().as_slice(), context)
        .unwrap();
    BytesN::<ML_DSA_65_SIG_LEN>::from_array(env, &sig.encode().into())
}

fn hot_proof(env: &Env, agent_sk: &EdSigningKey, payload: &BytesN<32>) -> Val {
    AuthProof::HotEd25519(sign_ed25519(env, agent_sk, payload)).into_val(env)
}

fn hybrid_proof(
    env: &Env,
    master_ed_sk: &EdSigningKey,
    pq_sk: &ExpandedSigningKey<MlDsa65>,
    payload: &BytesN<32>,
    context: &[u8],
) -> Val {
    AuthProof::Hybrid(HybridProof {
        ed25519_sig: sign_ed25519(env, master_ed_sk, payload),
        pq_pk: pq_public_key(env, pq_sk),
        pq_sig: sign_pq(env, pq_sk, payload, context),
    })
    .into_val(env)
}

fn pq_only_proof(
    env: &Env,
    pq_sk: &ExpandedSigningKey<MlDsa65>,
    payload: &BytesN<32>,
    context: &[u8],
) -> Val {
    AuthProof::PqOnly(PqProof {
        pq_pk: pq_public_key(env, pq_sk),
        pq_sig: sign_pq(env, pq_sk, payload, context),
    })
    .into_val(env)
}

fn withdraw_context(
    env: &Env,
    vault_id: &Address,
    sub_id: u64,
    asset: &Address,
    to: &Address,
    amount: i128,
) -> Vec<Context> {
    vec![
        env,
        Context::Contract(ContractContext {
            contract: vault_id.clone(),
            fn_name: symbol_short!("withdraw"),
            args: vec![
                env,
                sub_id.into_val(env),
                asset.into_val(env),
                to.into_val(env),
                amount.into_val(env),
            ],
        }),
    ]
}

fn fn_context(env: &Env, contract: &Address, fn_name: &str, args: Vec<Val>) -> Vec<Context> {
    vec![
        env,
        Context::Contract(ContractContext {
            contract: contract.clone(),
            fn_name: Symbol::new(env, fn_name),
            args,
        }),
    ]
}

fn crypto_invalid_input_error() -> Error {
    Error::from_type_and_code(ScErrorType::Crypto, ScErrorCode::InvalidInput)
}

struct Harness {
    env: Env,
    vault_id: Address,
    token_id: Address,
    master_ed_sk: EdSigningKey,
    agent_ed_sk: EdSigningKey,
    pq_sk: ExpandedSigningKey<MlDsa65>,
}

impl Harness {
    fn new() -> Self {
        let env = Env::default();
        env.ledger().with_mut(|li| {
            li.timestamp = 1_000;
            li.sequence_number = 100;
        });

        let master_ed_sk = generate_ed25519_keypair(1);
        let agent_ed_sk = generate_ed25519_keypair(2);
        let pq_sk = generate_pq_keypair(10);

        let vault_id = env.register(AegisWVault, ());
        let client = AegisWVaultClient::new(&env, &vault_id);
        client.init(
            &ed25519_public_key(&env, &master_ed_sk),
            &pq_pk_hash(&env, &pq_sk),
            &1_000,
        );

        let token_admin = Address::generate(&env);
        let sac = env.register_stellar_asset_contract_v2(token_admin);
        let token_id = sac.address();

        Self {
            env,
            vault_id,
            token_id,
            master_ed_sk,
            agent_ed_sk,
            pq_sk,
        }
    }

    fn client(&self) -> AegisWVaultClient<'_> {
        AegisWVaultClient::new(&self.env, &self.vault_id)
    }

    fn set_agent_policy_mocked(
        &self,
        sub_id: u64,
        agent_sk: &EdSigningKey,
        window_limit: i128,
        window_secs: u64,
        expires_at: u64,
    ) {
        self.env.mock_all_auths();
        self.client().set_agent_policy(
            &sub_id,
            &ed25519_public_key(&self.env, agent_sk),
            &window_limit,
            &window_secs,
            &expires_at,
        );
    }
}

#[test]
fn test_cap84_muxed_deposits_and_missing_id_rejection() {
    let h = Harness::new();
    let depositor = Address::generate(&h.env);
    let sac_admin = StellarAssetClient::new(&h.env, &h.token_id);
    let token = TokenClient::new(&h.env, &h.token_id);

    h.env.mock_all_auths();
    sac_admin.mint(&depositor, &10_000);

    // Build CAP-84 W... muxed contract addresses for two distinct sub-accounts.
    let muxed_1042 = MuxedAddress::new(h.vault_id.clone(), 1042);
    let muxed_2048 = MuxedAddress::new(h.vault_id.clone(), 2048);

    // Confirm W... strkey prefix and extracted IDs.
    assert!(muxed_1042.to_strkey().to_string().starts_with('W'));
    assert!(muxed_2048.to_strkey().to_string().starts_with('W'));
    assert_eq!(muxed_1042.id(), Some(1042));
    assert_eq!(muxed_2048.id(), Some(2048));

    let client = h.client();
    client.deposit(&depositor, &muxed_1042, &h.token_id, &3_500);
    client.deposit(&depositor, &muxed_2048, &h.token_id, &4_500);
    client.deposit(&depositor, &muxed_1042, &h.token_id, &500);

    assert_eq!(client.get_sub_balance(&h.token_id, &1042), 4_000);
    assert_eq!(client.get_sub_balance(&h.token_id, &2048), 4_500);
    assert_eq!(token.balance(&h.vault_id), 8_500);
    assert_eq!(token.balance(&depositor), 1_500);

    let subs = client.list_sub_accounts();
    assert_eq!(subs.len(), 2);
    assert!(subs.contains(1042));
    assert!(subs.contains(2048));

    // Unmuxed C... address (MuxedAddress::id() == None) MUST be rejected.
    let unmuxed = MuxedAddress::from(h.vault_id.clone());
    assert_eq!(unmuxed.id(), None);
    let err = client.try_deposit(&depositor, &unmuxed, &h.token_id, &100);
    assert_eq!(err, Err(Ok(VaultError::MissingSubAccountId)));

    // Muxed address targeting a different contract MUST be rejected.
    let other_contract = Address::generate(&h.env);
    let wrong_target = MuxedAddress::new(other_contract, 1042);
    let err_wrong_target = client.try_deposit(&depositor, &wrong_target, &h.token_id, &100);
    assert_eq!(err_wrong_target, Err(Ok(VaultError::Unauthorized)));
}

#[test]
fn test_agent_session_key_rolling_window_cap_blocks_split_tx_bypass() {
    let h = Harness::new();
    let recipient = Address::generate(&h.env);

    // Configure sub-account #1042 with scoped agent session key:
    // window_limit = 1_000, window_secs = 3_600, expires_at = 10_000.
    h.set_agent_policy_mocked(1042, &h.agent_ed_sk, 1_000, 3_600, 10_000);

    let policy = h.client().get_sub_policy(&1042).unwrap();
    assert_eq!(
        policy,
        SubPolicy {
            agent_ed25519_pk: ed25519_public_key(&h.env, &h.agent_ed_sk),
            window_limit: 1_000,
            window_secs: 3_600,
            expires_at: 10_000,
        }
    );
    assert_eq!(h.client().get_window_spent(&1042), 0);

    // 1st withdrawal: 600 (within 1_000 window cap) -> succeeds and persists window_spent = 600.
    let payload1 = BytesN::random(&h.env);
    let ctx1 = withdraw_context(&h.env, &h.vault_id, 1042, &h.token_id, &recipient, 600);
    assert_eq!(
        h.env.try_invoke_contract_check_auth::<VaultError>(
            &h.vault_id,
            &payload1,
            hot_proof(&h.env, &h.agent_ed_sk, &payload1),
            &ctx1,
        ),
        Ok(())
    );
    assert_eq!(h.client().get_window_spent(&1042), 600);

    // Master Ed25519 key (not the scoped agent key for #1042) MUST NOT pass HotEd25519!
    let payload_wrong_key = BytesN::random(&h.env);
    let ctx_small = withdraw_context(&h.env, &h.vault_id, 1042, &h.token_id, &recipient, 100);
    assert_eq!(
        h.env.try_invoke_contract_check_auth::<Error>(
            &h.vault_id,
            &payload_wrong_key,
            hot_proof(&h.env, &h.master_ed_sk, &payload_wrong_key),
            &ctx_small,
        ),
        Err(Ok(crypto_invalid_input_error()))
    );
    // Failed auth did not increment window_spent.
    assert_eq!(h.client().get_window_spent(&1042), 600);

    // 2nd small withdrawal in SAME window: 500 (cumulative 600 + 500 = 1_100 > 1_000) -> FAILS!
    let payload2 = BytesN::random(&h.env);
    let ctx2 = withdraw_context(&h.env, &h.vault_id, 1042, &h.token_id, &recipient, 500);
    assert_eq!(
        h.env.try_invoke_contract_check_auth::<VaultError>(
            &h.vault_id,
            &payload2,
            hot_proof(&h.env, &h.agent_ed_sk, &payload2),
            &ctx2,
        ),
        Err(Ok(VaultError::ThresholdExceeded))
    );
    assert_eq!(h.client().get_window_spent(&1042), 600);

    // Remaining exact allowance (400 -> cumulative 1_000) succeeds.
    let payload3 = BytesN::random(&h.env);
    let ctx3 = withdraw_context(&h.env, &h.vault_id, 1042, &h.token_id, &recipient, 400);
    assert_eq!(
        h.env.try_invoke_contract_check_auth::<VaultError>(
            &h.vault_id,
            &payload3,
            hot_proof(&h.env, &h.agent_ed_sk, &payload3),
            &ctx3,
        ),
        Ok(())
    );
    assert_eq!(h.client().get_window_spent(&1042), 1_000);

    // Even 1 more stroop in the same window is blocked.
    let payload4 = BytesN::random(&h.env);
    let ctx4 = withdraw_context(&h.env, &h.vault_id, 1042, &h.token_id, &recipient, 1);
    assert_eq!(
        h.env.try_invoke_contract_check_auth::<VaultError>(
            &h.vault_id,
            &payload4,
            hot_proof(&h.env, &h.agent_ed_sk, &payload4),
            &ctx4,
        ),
        Err(Ok(VaultError::ThresholdExceeded))
    );
}

#[test]
fn test_rolling_window_reset_and_session_expiry() {
    let h = Harness::new();
    let recipient = Address::generate(&h.env);

    // Window 0: timestamp 1_000..3_599, window_secs = 3_600, expires_at = 10_000.
    h.set_agent_policy_mocked(1042, &h.agent_ed_sk, 1_000, 3_600, 10_000);

    // Exhaust window 0 completely.
    let p1 = BytesN::random(&h.env);
    let ctx_full = withdraw_context(&h.env, &h.vault_id, 1042, &h.token_id, &recipient, 1_000);
    assert_eq!(
        h.env.try_invoke_contract_check_auth::<VaultError>(
            &h.vault_id,
            &p1,
            hot_proof(&h.env, &h.agent_ed_sk, &p1),
            &ctx_full,
        ),
        Ok(())
    );
    assert_eq!(h.client().get_window_spent(&1042), 1_000);

    // Advance ledger timestamp to window 1 (timestamp = 3_600).
    h.env.ledger().with_mut(|li| {
        li.timestamp = 3_600;
    });
    assert_eq!(h.client().get_window_spent(&1042), 0);

    // Agent can spend again in the new window!
    let p2 = BytesN::random(&h.env);
    let ctx_next = withdraw_context(&h.env, &h.vault_id, 1042, &h.token_id, &recipient, 750);
    assert_eq!(
        h.env.try_invoke_contract_check_auth::<VaultError>(
            &h.vault_id,
            &p2,
            hot_proof(&h.env, &h.agent_ed_sk, &p2),
            &ctx_next,
        ),
        Ok(())
    );
    assert_eq!(h.client().get_window_spent(&1042), 750);

    // Advance ledger timestamp past expires_at (10_001 > 10_000) -> SessionExpired!
    h.env.ledger().with_mut(|li| {
        li.timestamp = 10_001;
    });
    let p3 = BytesN::random(&h.env);
    let ctx_expired = withdraw_context(&h.env, &h.vault_id, 1042, &h.token_id, &recipient, 1);
    assert_eq!(
        h.env.try_invoke_contract_check_auth::<VaultError>(
            &h.vault_id,
            &p3,
            hot_proof(&h.env, &h.agent_ed_sk, &p3),
            &ctx_expired,
        ),
        Err(Ok(VaultError::SessionExpired))
    );

    // Sub-account with expires_at == 0 (disabled) is also rejected with SessionExpired.
    h.set_agent_policy_mocked(2048, &h.agent_ed_sk, 1_000, 3_600, 0);
    let p4 = BytesN::random(&h.env);
    let ctx_disabled = withdraw_context(&h.env, &h.vault_id, 2048, &h.token_id, &recipient, 1);
    assert_eq!(
        h.env.try_invoke_contract_check_auth::<VaultError>(
            &h.vault_id,
            &p4,
            hot_proof(&h.env, &h.agent_ed_sk, &p4),
            &ctx_disabled,
        ),
        Err(Ok(VaultError::SessionExpired))
    );
}

#[test]
fn test_high_value_withdrawal_with_hybrid_ml_dsa_65() {
    let h = Harness::new();
    let depositor = Address::generate(&h.env);
    let recipient = Address::generate(&h.env);
    let sac_admin = StellarAssetClient::new(&h.env, &h.token_id);
    let token = TokenClient::new(&h.env, &h.token_id);

    h.set_agent_policy_mocked(1042, &h.agent_ed_sk, 1_000, 3_600, 10_000);
    sac_admin.mint(&depositor, &100_000);
    let muxed_1042 = MuxedAddress::new(h.vault_id.clone(), 1042);
    h.client()
        .deposit(&depositor, &muxed_1042, &h.token_id, &50_000);

    // High-value withdrawal (25_000 > window_limit 1_000):
    let ctx_high = withdraw_context(&h.env, &h.vault_id, 1042, &h.token_id, &recipient, 25_000);

    // 1. HotEd25519 MUST fail with ThresholdExceeded.
    let p_hot = BytesN::random(&h.env);
    assert_eq!(
        h.env.try_invoke_contract_check_auth::<VaultError>(
            &h.vault_id,
            &p_hot,
            hot_proof(&h.env, &h.agent_ed_sk, &p_hot),
            &ctx_high,
        ),
        Err(Ok(VaultError::ThresholdExceeded))
    );

    // 2. Hybrid (master Ed25519 + FIPS 204 ML-DSA-65) MUST succeed!
    let p_hybrid = BytesN::random(&h.env);
    assert_eq!(
        h.env.try_invoke_contract_check_auth::<VaultError>(
            &h.vault_id,
            &p_hybrid,
            hybrid_proof(&h.env, &h.master_ed_sk, &h.pq_sk, &p_hybrid, PQ_CONTEXT),
            &ctx_high,
        ),
        Ok(())
    );

    // Verify withdraw token transfer and sub-account accounting end-to-end.
    h.env.mock_all_auths();
    h.client().withdraw(&1042, &h.token_id, &recipient, &25_000);
    assert_eq!(h.client().get_sub_balance(&h.token_id, &1042), 25_000);
    assert_eq!(token.balance(&recipient), 25_000);
}

#[test]
fn test_negative_pq_commitment_tampered_sig_and_context_mismatch() {
    let h = Harness::new();
    let recipient = Address::generate(&h.env);
    let ctx = withdraw_context(&h.env, &h.vault_id, 1042, &h.token_id, &recipient, 50_000);

    // 1. Wrong ML-DSA-65 key (SHA-256 commitment mismatch) -> InvalidPqKeyCommitment.
    let attacker_pq_sk = generate_pq_keypair(99);
    let p1 = BytesN::random(&h.env);
    assert_eq!(
        h.env.try_invoke_contract_check_auth::<VaultError>(
            &h.vault_id,
            &p1,
            pq_only_proof(&h.env, &attacker_pq_sk, &p1, PQ_CONTEXT),
            &ctx,
        ),
        Err(Ok(VaultError::InvalidPqKeyCommitment))
    );

    // 2. Tampered signature byte -> host traps with Error(Crypto, InvalidInput).
    let p2 = BytesN::random(&h.env);
    let mut sig_bytes = sign_pq(&h.env, &h.pq_sk, &p2, PQ_CONTEXT).to_array();
    sig_bytes[0] ^= 0x01;
    let tampered_proof = AuthProof::PqOnly(PqProof {
        pq_pk: pq_public_key(&h.env, &h.pq_sk),
        pq_sig: BytesN::from_array(&h.env, &sig_bytes),
    })
    .into_val(&h.env);
    assert_eq!(
        h.env.try_invoke_contract_check_auth::<Error>(
            &h.vault_id,
            &p2,
            tampered_proof,
            &ctx,
        ),
        Err(Ok(crypto_invalid_input_error()))
    );

    // 3. Mismatched FIPS 204 context string (empty context instead of b"aegisw/v1/hybrid-vault")
    //    -> host traps with Error(Crypto, InvalidInput).
    let p3 = BytesN::random(&h.env);
    assert_eq!(
        h.env.try_invoke_contract_check_auth::<Error>(
            &h.vault_id,
            &p3,
            pq_only_proof(&h.env, &h.pq_sk, &p3, b""),
            &ctx,
        ),
        Err(Ok(crypto_invalid_input_error()))
    );

    // 4. Mismatched non-empty context string -> host traps with Error(Crypto, InvalidInput).
    let p4 = BytesN::random(&h.env);
    assert_eq!(
        h.env.try_invoke_contract_check_auth::<Error>(
            &h.vault_id,
            &p4,
            hybrid_proof(
                &h.env,
                &h.master_ed_sk,
                &h.pq_sk,
                &p4,
                b"aegisw/v1/wrong-context"
            ),
            &ctx,
        ),
        Err(Ok(crypto_invalid_input_error()))
    );

    // 5. Hybrid with valid ML-DSA-65 but wrong Ed25519 key -> host traps with Error(Crypto, InvalidInput).
    let p5 = BytesN::random(&h.env);
    assert_eq!(
        h.env.try_invoke_contract_check_auth::<Error>(
            &h.vault_id,
            &p5,
            hybrid_proof(&h.env, &h.agent_ed_sk, &h.pq_sk, &p5, PQ_CONTEXT),
            &ctx,
        ),
        Err(Ok(crypto_invalid_input_error()))
    );
}

#[test]
fn test_qday_lockdown_blocks_agent_until_lifted_with_ml_dsa_65() {
    let h = Harness::new();
    let recipient = Address::generate(&h.env);

    h.set_agent_policy_mocked(1042, &h.agent_ed_sk, 1_000, 3_600, 10_000);

    // Triggering Q-Day lockdown with HotEd25519 MUST fail.
    let trigger_ctx = fn_context(&h.env, &h.vault_id, "trigger_qday_lockdown", vec![&h.env]);
    let p_bad_trigger = BytesN::random(&h.env);
    assert_eq!(
        h.env.try_invoke_contract_check_auth::<VaultError>(
            &h.vault_id,
            &p_bad_trigger,
            hot_proof(&h.env, &h.agent_ed_sk, &p_bad_trigger),
            &trigger_ctx,
        ),
        Err(Ok(VaultError::Unauthorized))
    );

    // Triggering Q-Day lockdown with PqOnly (ML-DSA-65) succeeds.
    let p_trigger = BytesN::random(&h.env);
    assert_eq!(
        h.env.try_invoke_contract_check_auth::<VaultError>(
            &h.vault_id,
            &p_trigger,
            pq_only_proof(&h.env, &h.pq_sk, &p_trigger, PQ_CONTEXT),
            &trigger_ctx,
        ),
        Ok(())
    );

    // Engage Q-Day lockdown on state.
    h.env.mock_all_auths();
    h.client().trigger_qday_lockdown();
    assert!(h.client().get_config().pq_only_mode);

    // Even a 1-stroop HotEd25519 agent withdrawal MUST fail with PqOnlyModeActive!
    let ctx_one_stroop = withdraw_context(&h.env, &h.vault_id, 1042, &h.token_id, &recipient, 1);
    let p_blocked = BytesN::random(&h.env);
    assert_eq!(
        h.env.try_invoke_contract_check_auth::<VaultError>(
            &h.vault_id,
            &p_blocked,
            hot_proof(&h.env, &h.agent_ed_sk, &p_blocked),
            &ctx_one_stroop,
        ),
        Err(Ok(VaultError::PqOnlyModeActive))
    );

    // PqOnly withdrawal STILL works during Q-Day lockdown.
    let p_pq_withdraw = BytesN::random(&h.env);
    assert_eq!(
        h.env.try_invoke_contract_check_auth::<VaultError>(
            &h.vault_id,
            &p_pq_withdraw,
            pq_only_proof(&h.env, &h.pq_sk, &p_pq_withdraw, PQ_CONTEXT),
            &ctx_one_stroop,
        ),
        Ok(())
    );

    // Lifting lockdown with HotEd25519 MUST fail.
    let lift_ctx = fn_context(&h.env, &h.vault_id, "lift_qday_lockdown", vec![&h.env]);
    let p_bad_lift = BytesN::random(&h.env);
    assert_eq!(
        h.env.try_invoke_contract_check_auth::<VaultError>(
            &h.vault_id,
            &p_bad_lift,
            hot_proof(&h.env, &h.agent_ed_sk, &p_bad_lift),
            &lift_ctx,
        ),
        Err(Ok(VaultError::PqOnlyModeActive))
    );

    // Lifting lockdown with ML-DSA-65 succeeds.
    let p_lift = BytesN::random(&h.env);
    assert_eq!(
        h.env.try_invoke_contract_check_auth::<VaultError>(
            &h.vault_id,
            &p_lift,
            pq_only_proof(&h.env, &h.pq_sk, &p_lift, PQ_CONTEXT),
            &lift_ctx,
        ),
        Ok(())
    );

    h.env.mock_all_auths();
    h.client().lift_qday_lockdown();
    assert!(!h.client().get_config().pq_only_mode);

    // Agent 1-stroop withdrawal succeeds again after lockdown is lifted.
    let p_restored = BytesN::random(&h.env);
    assert_eq!(
        h.env.try_invoke_contract_check_auth::<VaultError>(
            &h.vault_id,
            &p_restored,
            hot_proof(&h.env, &h.agent_ed_sk, &p_restored),
            &ctx_one_stroop,
        ),
        Ok(())
    );
    assert_eq!(h.client().get_window_spent(&1042), 1);
}

#[test]
fn test_rotate_pq_key_requires_ml_dsa_65_and_revokes_old_key() {
    let h = Harness::new();
    let new_pq_sk = generate_pq_keypair(77);
    let new_pq_hash = pq_pk_hash(&h.env, &new_pq_sk);

    h.set_agent_policy_mocked(1042, &h.agent_ed_sk, 1_000, 3_600, 10_000);

    let rotate_ctx = fn_context(
        &h.env,
        &h.vault_id,
        "rotate_pq_key",
        vec![&h.env, new_pq_hash.into_val(&h.env)],
    );

    // 1. HotEd25519 MUST fail to authorize rotate_pq_key (and set_agent_policy).
    let p_hot = BytesN::random(&h.env);
    assert_eq!(
        h.env.try_invoke_contract_check_auth::<VaultError>(
            &h.vault_id,
            &p_hot,
            hot_proof(&h.env, &h.agent_ed_sk, &p_hot),
            &rotate_ctx,
        ),
        Err(Ok(VaultError::Unauthorized))
    );

    let policy_ctx = fn_context(&h.env, &h.vault_id, "set_agent_policy", vec![&h.env]);
    let p_hot_policy = BytesN::random(&h.env);
    assert_eq!(
        h.env.try_invoke_contract_check_auth::<VaultError>(
            &h.vault_id,
            &p_hot_policy,
            hot_proof(&h.env, &h.agent_ed_sk, &p_hot_policy),
            &policy_ctx,
        ),
        Err(Ok(VaultError::Unauthorized))
    );

    // 2. Current ML-DSA-65 key authorizes rotate_pq_key cleanly.
    let p_rotate = BytesN::random(&h.env);
    assert_eq!(
        h.env.try_invoke_contract_check_auth::<VaultError>(
            &h.vault_id,
            &p_rotate,
            pq_only_proof(&h.env, &h.pq_sk, &p_rotate, PQ_CONTEXT),
            &rotate_ctx,
        ),
        Ok(())
    );

    // Execute state rotation.
    h.env.mock_all_auths();
    h.client().rotate_pq_key(&new_pq_hash);
    assert_eq!(h.client().get_config().pq_pk_hash, new_pq_hash);

    // 3. Old PQ key is now strictly rejected!
    let recipient = Address::generate(&h.env);
    let withdraw_ctx = withdraw_context(&h.env, &h.vault_id, 1042, &h.token_id, &recipient, 50_000);
    let p_old = BytesN::random(&h.env);
    assert_eq!(
        h.env.try_invoke_contract_check_auth::<VaultError>(
            &h.vault_id,
            &p_old,
            pq_only_proof(&h.env, &h.pq_sk, &p_old, PQ_CONTEXT),
            &withdraw_ctx,
        ),
        Err(Ok(VaultError::InvalidPqKeyCommitment))
    );

    // 4. New PQ key (both PqOnly and Hybrid) succeeds!
    let p_new_pq = BytesN::random(&h.env);
    assert_eq!(
        h.env.try_invoke_contract_check_auth::<VaultError>(
            &h.vault_id,
            &p_new_pq,
            pq_only_proof(&h.env, &new_pq_sk, &p_new_pq, PQ_CONTEXT),
            &withdraw_ctx,
        ),
        Ok(())
    );

    let p_new_hybrid = BytesN::random(&h.env);
    assert_eq!(
        h.env.try_invoke_contract_check_auth::<VaultError>(
            &h.vault_id,
            &p_new_hybrid,
            hybrid_proof(&h.env, &h.master_ed_sk, &new_pq_sk, &p_new_hybrid, PQ_CONTEXT),
            &withdraw_ctx,
        ),
        Ok(())
    );
}
