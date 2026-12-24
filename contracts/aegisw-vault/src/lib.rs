#![no_std]

mod auth;
mod types;

#[cfg(test)]
mod test;

use soroban_sdk::{contract, contractimpl, token, Address, BytesN, Env, MuxedAddress, Vec};

pub use types::{
    AgentPolicyUpdatedEvent, AuthProof, DataKey, DepositEvent, HybridProof, PqKeyRotatedEvent,
    PqProof, QDayLockdownEvent, SubPolicy, SubRegisteredEvent, VaultConfig, VaultError,
    WithdrawEvent, ED25519_PK_LEN, ED25519_SIG_LEN, ML_DSA_65_PK_LEN, ML_DSA_65_SIG_LEN,
    PQ_CONTEXT,
};

const INSTANCE_TTL_THRESHOLD: u32 = 100_000;
const INSTANCE_TTL_BUMP: u32 = 500_000;
const PERSISTENT_TTL_THRESHOLD: u32 = 100_000;
const PERSISTENT_TTL_BUMP: u32 = 500_000;
const MIN_WINDOW_TEMP_TTL: u32 = 17_280; // ~1 day at 5s/ledger
const MAX_WINDOW_TEMP_TTL: u32 = 500_000;
const DEFAULT_WINDOW_SECS: u64 = 86_400;

pub(crate) mod storage {
    use soroban_sdk::{Env, Vec};

    use crate::{
        types::{DataKey, SubPolicy, VaultConfig, VaultError},
        INSTANCE_TTL_BUMP, INSTANCE_TTL_THRESHOLD, MAX_WINDOW_TEMP_TTL, MIN_WINDOW_TEMP_TTL,
        PERSISTENT_TTL_BUMP, PERSISTENT_TTL_THRESHOLD,
    };

    pub fn extend_instance(env: &Env) {
        env.storage()
            .instance()
            .extend_ttl(INSTANCE_TTL_THRESHOLD, INSTANCE_TTL_BUMP);
    }

    pub fn extend_persistent(env: &Env, key: &DataKey) {
        env.storage()
            .persistent()
            .extend_ttl(key, PERSISTENT_TTL_THRESHOLD, PERSISTENT_TTL_BUMP);
    }

    pub fn get_config(env: &Env) -> Result<VaultConfig, VaultError> {
        env.storage()
            .instance()
            .get(&DataKey::Config)
            .ok_or(VaultError::NotInitialized)
    }

    pub fn get_sub_policy(env: &Env, sub_id: u64) -> Option<SubPolicy> {
        let key = DataKey::SubPolicy(sub_id);
        env.storage().persistent().get(&key)
    }

    pub fn get_window_spent_for(env: &Env, sub_id: u64, window_id: u64) -> i128 {
        let key = DataKey::WindowSpent(sub_id, window_id);
        env.storage().temporary().get(&key).unwrap_or(0)
    }

    pub fn set_window_spent_for(
        env: &Env,
        sub_id: u64,
        window_id: u64,
        new_spent: i128,
        window_secs: u64,
    ) {
        let key = DataKey::WindowSpent(sub_id, window_id);
        env.storage().temporary().set(&key, &new_spent);
        let approx_ledgers = (window_secs / 5).saturating_add(2_000);
        let extend_to = (approx_ledgers.min(MAX_WINDOW_TEMP_TTL as u64) as u32)
            .max(MIN_WINDOW_TEMP_TTL);
        let threshold = extend_to / 2;
        env.storage()
            .temporary()
            .extend_ttl(&key, threshold, extend_to);
    }

    pub fn record_sub_account(env: &Env, sub_id: u64) {
        let mut list: Vec<u64> = env
            .storage()
            .instance()
            .get(&DataKey::SubList)
            .unwrap_or_else(|| Vec::new(env));

        if !list.contains(sub_id) {
            list.push_back(sub_id);
            env.storage().instance().set(&DataKey::SubList, &list);
        }
    }
}

#[contract]
pub struct AegisWVault;

#[contractimpl]
impl AegisWVault {
    /// Initializes the omnibus vault with the master classical Ed25519 public key,
    /// the SHA-256 commitment of the FIPS 204 ML-DSA-65 public key, and the
    /// default per-sub-account hot-lane spending limit.
    pub fn init(
        env: Env,
        ed25519_pk: BytesN<ED25519_PK_LEN>,
        pq_pk_hash: BytesN<32>,
        default_hot_limit: i128,
    ) -> Result<(), VaultError> {
        if env.storage().instance().has(&DataKey::Config) {
            return Err(VaultError::AlreadyInitialized);
        }
        if default_hot_limit < 0 {
            return Err(VaultError::InvalidAmount);
        }

        let config = VaultConfig {
            ed25519_pk,
            pq_pk_hash,
            default_hot_limit,
            pq_only_mode: false,
        };

        env.storage().instance().set(&DataKey::Config, &config);
        env.storage()
            .instance()
            .set(&DataKey::SubList, &Vec::<u64>::new(&env));
        storage::extend_instance(&env);
        Ok(())
    }

    /// Registers a sub-account with a default disabled agent policy (`expires_at = 0`).
    /// Use `set_agent_policy` to bind a scoped AI agent session key and rolling window cap.
    /// Requires vault authorization (strictly ML-DSA-65: Hybrid or PqOnly).
    pub fn register_sub_account(
        env: Env,
        sub_id: u64,
        hot_limit: i128,
    ) -> Result<(), VaultError> {
        let config = storage::get_config(&env)?;
        if hot_limit < 0 {
            return Err(VaultError::InvalidAmount);
        }

        env.current_contract_address().require_auth();

        let policy = SubPolicy {
            agent_ed25519_pk: config.ed25519_pk,
            window_limit: hot_limit,
            window_secs: DEFAULT_WINDOW_SECS,
            expires_at: 0,
        };
        let policy_key = DataKey::SubPolicy(sub_id);
        env.storage().persistent().set(&policy_key, &policy);
        storage::extend_persistent(&env, &policy_key);
        storage::record_sub_account(&env, sub_id);
        storage::extend_instance(&env);

        SubRegisteredEvent { sub_id, hot_limit }.publish(&env);
        Ok(())
    }

    /// Configures a per-sub-account scoped AI agent Ed25519 session key with a
    /// rolling time-window spend cap and expiry timestamp (`expires_at = 0` disables).
    /// Requires vault authorization (strictly ML-DSA-65: Hybrid or PqOnly).
    pub fn set_agent_policy(
        env: Env,
        sub_id: u64,
        agent_ed25519_pk: BytesN<ED25519_PK_LEN>,
        window_limit: i128,
        window_secs: u64,
        expires_at: u64,
    ) -> Result<(), VaultError> {
        let _config = storage::get_config(&env)?;
        if window_limit < 0 {
            return Err(VaultError::InvalidAmount);
        }
        if window_secs == 0 {
            return Err(VaultError::InvalidPolicy);
        }

        env.current_contract_address().require_auth();

        let policy = SubPolicy {
            agent_ed25519_pk: agent_ed25519_pk.clone(),
            window_limit,
            window_secs,
            expires_at,
        };

        let policy_key = DataKey::SubPolicy(sub_id);
        env.storage().persistent().set(&policy_key, &policy);
        storage::extend_persistent(&env, &policy_key);
        storage::record_sub_account(&env, sub_id);
        storage::extend_instance(&env);

        AgentPolicyUpdatedEvent {
            sub_id,
            agent_ed25519_pk,
            window_limit,
            window_secs,
            expires_at,
        }
        .publish(&env);
        Ok(())
    }

    /// Rotates the vault's post-quantum ML-DSA-65 public key SHA-256 commitment.
    /// Requires vault authorization with the CURRENT ML-DSA-65 key (Hybrid or PqOnly;
    /// never HotEd25519).
    pub fn rotate_pq_key(env: Env, new_pq_pk_hash: BytesN<32>) -> Result<(), VaultError> {
        let mut config = storage::get_config(&env)?;
        env.current_contract_address().require_auth();

        config.pq_pk_hash = new_pq_pk_hash.clone();
        env.storage().instance().set(&DataKey::Config, &config);
        storage::extend_instance(&env);

        PqKeyRotatedEvent { new_pq_pk_hash }.publish(&env);
        Ok(())
    }

    /// Deposits tokens into a specific omnibus sub-account addressed via a
    /// CAP-84 `W...` muxed contract address (`MuxedAddress`).
    pub fn deposit(
        env: Env,
        from: Address,
        to: MuxedAddress,
        asset: Address,
        amount: i128,
    ) -> Result<(), VaultError> {
        let _config = storage::get_config(&env)?;
        if amount <= 0 {
            return Err(VaultError::InvalidAmount);
        }

        from.require_auth();

        let self_addr = env.current_contract_address();
        if to.address() != self_addr {
            return Err(VaultError::Unauthorized);
        }

        let sub_id = to.id().ok_or(VaultError::MissingSubAccountId)?;

        let token_client = token::Client::new(&env, &asset);
        token_client.transfer(&from, &self_addr, &amount);

        let balance_key = DataKey::SubBalance(asset.clone(), sub_id);
        let current: i128 = env
            .storage()
            .persistent()
            .get(&balance_key)
            .unwrap_or(0);
        let updated = current
            .checked_add(amount)
            .ok_or(VaultError::InvalidAmount)?;

        env.storage().persistent().set(&balance_key, &updated);
        storage::extend_persistent(&env, &balance_key);
        storage::record_sub_account(&env, sub_id);
        storage::extend_instance(&env);

        DepositEvent {
            sub_id,
            asset,
            amount,
        }
        .publish(&env);
        Ok(())
    }

    /// Withdraws tokens from a specific omnibus sub-account.
    /// Routes authorization through `__check_auth`:
    /// - Under rolling `window_limit` with active scoped agent session key (when not in Q-Day lockdown):
    ///   accepts `HotEd25519` signed by `sub_id`'s `agent_ed25519_pk`.
    /// - Over `window_limit`, expired session, or during Q-Day lockdown:
    ///   requires `Hybrid` or `PqOnly` (ML-DSA-65).
    pub fn withdraw(
        env: Env,
        sub_id: u64,
        asset: Address,
        to: Address,
        amount: i128,
    ) -> Result<(), VaultError> {
        let _config = storage::get_config(&env)?;
        if amount <= 0 {
            return Err(VaultError::InvalidAmount);
        }

        let self_addr = env.current_contract_address();
        self_addr.require_auth();

        let balance_key = DataKey::SubBalance(asset.clone(), sub_id);
        let current: i128 = env
            .storage()
            .persistent()
            .get(&balance_key)
            .unwrap_or(0);
        if current < amount {
            return Err(VaultError::InsufficientSubBalance);
        }

        let updated = current - amount;
        env.storage().persistent().set(&balance_key, &updated);
        storage::extend_persistent(&env, &balance_key);
        storage::extend_instance(&env);

        let token_client = token::Client::new(&env, &asset);
        token_client.transfer(&self_addr, &to, &amount);

        WithdrawEvent {
            sub_id,
            asset,
            to,
            amount,
        }
        .publish(&env);
        Ok(())
    }

    /// Engages the Q-Day Circuit Breaker (`pq_only_mode = true`), blocking all
    /// Classical Hot Lane (`HotEd25519`) agent withdrawals until lifted with
    /// a valid post-quantum ML-DSA-65 signature.
    pub fn trigger_qday_lockdown(env: Env) -> Result<(), VaultError> {
        let mut config = storage::get_config(&env)?;
        env.current_contract_address().require_auth();

        config.pq_only_mode = true;
        env.storage().instance().set(&DataKey::Config, &config);
        storage::extend_instance(&env);

        QDayLockdownEvent { pq_only_mode: true }.publish(&env);
        Ok(())
    }

    /// Disengages the Q-Day Circuit Breaker (`pq_only_mode = false`).
    /// Requires a valid ML-DSA-65 signature (`Hybrid` or `PqOnly`) via `__check_auth`.
    pub fn lift_qday_lockdown(env: Env) -> Result<(), VaultError> {
        let mut config = storage::get_config(&env)?;
        env.current_contract_address().require_auth();

        config.pq_only_mode = false;
        env.storage().instance().set(&DataKey::Config, &config);
        storage::extend_instance(&env);

        QDayLockdownEvent {
            pq_only_mode: false,
        }
        .publish(&env);
        Ok(())
    }

    /// Returns the vault configuration.
    pub fn get_config(env: Env) -> Result<VaultConfig, VaultError> {
        storage::get_config(&env)
    }

    /// Returns the token balance tracked for `(asset, sub_id)`.
    pub fn get_sub_balance(env: Env, asset: Address, sub_id: u64) -> i128 {
        env.storage()
            .persistent()
            .get(&DataKey::SubBalance(asset, sub_id))
            .unwrap_or(0)
    }

    /// Returns the `SubPolicy` configured for `sub_id`, if any.
    pub fn get_sub_policy(env: Env, sub_id: u64) -> Option<SubPolicy> {
        storage::get_sub_policy(&env, sub_id)
    }

    /// Returns the cumulative hot-lane amount spent by `sub_id`'s agent session key
    /// in the current rolling time window (`ledger.timestamp / policy.window_secs`).
    pub fn get_window_spent(env: Env, sub_id: u64) -> i128 {
        let policy = match storage::get_sub_policy(&env, sub_id) {
            Some(p) if p.window_secs > 0 => p,
            _ => return 0,
        };
        let window_id = env.ledger().timestamp() / policy.window_secs;
        storage::get_window_spent_for(&env, sub_id, window_id)
    }

    /// Lists all sub-account IDs registered or credited in this vault.
    pub fn list_sub_accounts(env: Env) -> Vec<u64> {
        env.storage()
            .instance()
            .get(&DataKey::SubList)
            .unwrap_or_else(|| Vec::new(&env))
    }
}
