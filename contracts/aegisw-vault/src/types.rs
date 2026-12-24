use soroban_sdk::{contracterror, contractevent, contracttype, Address, BytesN};

/// Size in bytes of an Ed25519 public key.
pub const ED25519_PK_LEN: usize = 32;
/// Size in bytes of an Ed25519 signature.
pub const ED25519_SIG_LEN: usize = 64;
/// Size in bytes of an encoded FIPS 204 ML-DSA-65 public key.
pub const ML_DSA_65_PK_LEN: usize = 1952;
/// Size in bytes of an encoded FIPS 204 ML-DSA-65 signature.
pub const ML_DSA_65_SIG_LEN: usize = 3309;

/// Fixed FIPS 204 domain separation context string shared by the Rust contract
/// and TypeScript client. Must match byte-for-byte on every ML-DSA-65 signature.
pub const PQ_CONTEXT: &[u8] = b"aegisw/v1/hybrid-vault";

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum VaultError {
    AlreadyInitialized = 1,
    NotInitialized = 2,
    MissingSubAccountId = 3,
    InsufficientSubBalance = 4,
    InvalidAmount = 5,
    PqOnlyModeActive = 6,
    ThresholdExceeded = 7,
    InvalidPqKeyCommitment = 8,
    InvalidAuthPayload = 9,
    Unauthorized = 10,
    SessionExpired = 11,
    InvalidPolicy = 12,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum DataKey {
    Config,
    SubBalance(Address, u64),
    SubPolicy(u64),
    SubList,
    WindowSpent(u64, u64),
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct VaultConfig {
    pub ed25519_pk: BytesN<ED25519_PK_LEN>,
    pub pq_pk_hash: BytesN<32>,
    pub default_hot_limit: i128,
    pub pq_only_mode: bool,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct SubPolicy {
    pub agent_ed25519_pk: BytesN<ED25519_PK_LEN>,
    pub window_limit: i128,
    pub window_secs: u64,
    pub expires_at: u64,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct HybridProof {
    pub ed25519_sig: BytesN<ED25519_SIG_LEN>,
    pub pq_pk: BytesN<ML_DSA_65_PK_LEN>,
    pub pq_sig: BytesN<ML_DSA_65_SIG_LEN>,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PqProof {
    pub pq_pk: BytesN<ML_DSA_65_PK_LEN>,
    pub pq_sig: BytesN<ML_DSA_65_SIG_LEN>,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum AuthProof {
    HotEd25519(BytesN<ED25519_SIG_LEN>),
    Hybrid(HybridProof),
    PqOnly(PqProof),
}

#[contractevent(topics = ["deposit"])]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct DepositEvent {
    #[topic]
    pub sub_id: u64,
    pub asset: Address,
    pub amount: i128,
}

#[contractevent(topics = ["withdraw"])]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct WithdrawEvent {
    #[topic]
    pub sub_id: u64,
    pub asset: Address,
    pub to: Address,
    pub amount: i128,
}

#[contractevent(topics = ["sub_registered"])]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct SubRegisteredEvent {
    #[topic]
    pub sub_id: u64,
    pub hot_limit: i128,
}

#[contractevent(topics = ["agent_policy"])]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct AgentPolicyUpdatedEvent {
    #[topic]
    pub sub_id: u64,
    pub agent_ed25519_pk: BytesN<ED25519_PK_LEN>,
    pub window_limit: i128,
    pub window_secs: u64,
    pub expires_at: u64,
}

#[contractevent(topics = ["pq_key_rotated"])]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PqKeyRotatedEvent {
    pub new_pq_pk_hash: BytesN<32>,
}

#[contractevent(topics = ["qday_lockdown"])]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct QDayLockdownEvent {
    pub pq_only_mode: bool,
}
