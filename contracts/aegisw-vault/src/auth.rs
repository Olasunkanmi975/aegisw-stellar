use soroban_sdk::{
    auth::{Context, CustomAccountInterface},
    contractimpl,
    crypto::Hash,
    symbol_short, Bytes, BytesN, Env, Map, TryFromVal, Vec,
};

use crate::{
    storage,
    types::{
        AuthProof, DataKey, SubPolicy, VaultConfig, VaultError, ED25519_SIG_LEN, ML_DSA_65_PK_LEN,
        ML_DSA_65_SIG_LEN, PQ_CONTEXT,
    },
    AegisWVault, AegisWVaultArgs, AegisWVaultClient,
};

/// Verifies the SHA-256 commitment of the supplied ML-DSA-65 public key against
/// `expected_hash`, then invokes the Protocol 30 CAP-87 `ml_dsa_65_verify` host function.
fn verify_ml_dsa_65(
    env: &Env,
    expected_hash: &BytesN<32>,
    pq_pk: &BytesN<ML_DSA_65_PK_LEN>,
    pq_sig: &BytesN<ML_DSA_65_SIG_LEN>,
    payload_bytes: &Bytes,
) -> Result<(), VaultError> {
    let pk_bytes: Bytes = pq_pk.clone().into();
    let computed_hash: BytesN<32> = env.crypto().sha256(&pk_bytes).into();
    if &computed_hash != expected_hash {
        return Err(VaultError::InvalidPqKeyCommitment);
    }

    let context = Bytes::from_slice(env, PQ_CONTEXT);
    env.crypto()
        .ml_dsa_65_verify(pq_pk, payload_bytes, pq_sig, &context);
    Ok(())
}

/// Validates and authorizes a Classical Hot Lane (`HotEd25519`) agent withdrawal.
///
/// Rules:
/// - `pq_only_mode` MUST be `false`.
/// - `auth_contexts` MUST be non-empty.
/// - Every context MUST be a `withdraw(sub_id, asset, to, amount)` call on THIS vault contract.
/// - Each `sub_id` MUST have an active `SubPolicy` (`expires_at != 0 && now <= expires_at`, `window_secs > 0`).
/// - The Ed25519 signature MUST verify against that `sub_id`'s scoped `agent_ed25519_pk`.
/// - Cumulative spend across transactions in the current rolling window (`now / window_secs`)
///   MUST NOT exceed `policy.window_limit`.
/// - Updated `window_spent` is persisted inside `__check_auth` so split transactions cannot bypass the cap.
fn authorize_agent_hot_lane(
    env: &Env,
    config: &VaultConfig,
    payload_bytes: &Bytes,
    ed25519_sig: &BytesN<ED25519_SIG_LEN>,
    auth_contexts: &Vec<Context>,
) -> Result<(), VaultError> {
    if config.pq_only_mode {
        return Err(VaultError::PqOnlyModeActive);
    }

    if auth_contexts.is_empty() {
        return Err(VaultError::Unauthorized);
    }

    let self_addr = env.current_contract_address();
    let withdraw_fn = symbol_short!("withdraw");
    let mut sub_totals: Map<u64, i128> = Map::new(env);

    for context in auth_contexts.iter() {
        let contract_ctx = match context {
            Context::Contract(ctx) => ctx,
            _ => return Err(VaultError::Unauthorized),
        };

        if contract_ctx.contract != self_addr || contract_ctx.fn_name != withdraw_fn {
            return Err(VaultError::Unauthorized);
        }

        // withdraw(sub_id: u64, asset: Address, to: Address, amount: i128)
        if contract_ctx.args.len() != 4 {
            return Err(VaultError::InvalidAuthPayload);
        }

        let sub_id_val = contract_ctx
            .args
            .get(0)
            .ok_or(VaultError::InvalidAuthPayload)?;
        let amount_val = contract_ctx
            .args
            .get(3)
            .ok_or(VaultError::InvalidAuthPayload)?;

        let sub_id =
            u64::try_from_val(env, &sub_id_val).map_err(|_| VaultError::InvalidAuthPayload)?;
        let amount =
            i128::try_from_val(env, &amount_val).map_err(|_| VaultError::InvalidAuthPayload)?;

        if amount <= 0 {
            return Err(VaultError::InvalidAmount);
        }

        let prior = sub_totals.get(sub_id).unwrap_or(0);
        let new_total = prior
            .checked_add(amount)
            .ok_or(VaultError::ThresholdExceeded)?;
        sub_totals.set(sub_id, new_total);
    }

    let now = env.ledger().timestamp();

    for (sub_id, requested_total) in sub_totals.iter() {
        let policy: SubPolicy =
            storage::get_sub_policy(env, sub_id).ok_or(VaultError::Unauthorized)?;

        if policy.expires_at == 0 || now > policy.expires_at {
            return Err(VaultError::SessionExpired);
        }
        if policy.window_secs == 0 {
            return Err(VaultError::InvalidPolicy);
        }

        let window_id = now / policy.window_secs;
        let spent = storage::get_window_spent_for(env, sub_id, window_id);
        let new_spent = spent
            .checked_add(requested_total)
            .ok_or(VaultError::ThresholdExceeded)?;

        if new_spent > policy.window_limit {
            return Err(VaultError::ThresholdExceeded);
        }

        // Verify signature against this sub-account's scoped agent session key.
        env.crypto()
            .ed25519_verify(&policy.agent_ed25519_pk, payload_bytes, ed25519_sig);

        // Persist updated window spend inside __check_auth to block split-tx bypasses.
        storage::set_window_spent_for(env, sub_id, window_id, new_spent, policy.window_secs);
    }

    Ok(())
}

#[contractimpl]
impl CustomAccountInterface for AegisWVault {
    type Signature = AuthProof;
    type Error = VaultError;

    #[allow(non_snake_case)]
    fn __check_auth(
        env: Env,
        signature_payload: Hash<32>,
        signature: Self::Signature,
        auth_contexts: Vec<Context>,
    ) -> Result<(), Self::Error> {
        let config: VaultConfig = env
            .storage()
            .instance()
            .get(&DataKey::Config)
            .ok_or(VaultError::NotInitialized)?;

        let payload_bytes: Bytes = signature_payload.into();

        match signature {
            AuthProof::HotEd25519(ed25519_sig) => {
                authorize_agent_hot_lane(&env, &config, &payload_bytes, &ed25519_sig, &auth_contexts)
            }
            AuthProof::Hybrid(proof) => {
                // Both classical master Ed25519 AND post-quantum ML-DSA-65 must verify.
                env.crypto().ed25519_verify(
                    &config.ed25519_pk,
                    &payload_bytes,
                    &proof.ed25519_sig,
                );
                verify_ml_dsa_65(
                    &env,
                    &config.pq_pk_hash,
                    &proof.pq_pk,
                    &proof.pq_sig,
                    &payload_bytes,
                )
            }
            AuthProof::PqOnly(proof) => verify_ml_dsa_65(
                &env,
                &config.pq_pk_hash,
                &proof.pq_pk,
                &proof.pq_sig,
                &payload_bytes,
            ),
        }
    }
}
