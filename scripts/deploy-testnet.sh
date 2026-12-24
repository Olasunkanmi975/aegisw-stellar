#!/usr/bin/env bash
set -euo pipefail

IDENTITY="${STELLAR_DEPLOYER_IDENTITY:-aegisw-deployer}"
NETWORK="${STELLAR_NETWORK:-testnet}"
RPC_URL="${STELLAR_RPC_URL:-https://soroban-testnet.stellar.org}"
WASM_PATH="target/wasm32v1-none/release/aegisw_vault.wasm"

echo "=== AegisW Vault Deployment (Stellar ${NETWORK}) ==="

if ! stellar keys address "${IDENTITY}" >/dev/null 2>&1; then
  echo "Generating and funding Testnet identity '${IDENTITY}' in Stellar CLI keystore..."
  stellar keys generate "${IDENTITY}" --network "${NETWORK}" --fund
fi

DEPLOYER_ADDR="$(stellar keys address "${IDENTITY}")"
echo "Deployer: ${DEPLOYER_ADDR}"

echo "Building aegisw-vault Wasm..."
stellar contract build

if [[ ! -f "${WASM_PATH}" ]]; then
  echo "ERROR: Expected compiled Wasm at ${WASM_PATH}" >&2
  exit 1
fi

echo "Deploying aegisw-vault to Stellar ${NETWORK}..."
CONTRACT_ID="$(stellar contract deploy \
  --wasm "${WASM_PATH}" \
  --source-account "${IDENTITY}" \
  --network "${NETWORK}" | tail -n 1 | tr -d '\r')"

echo "Deployed Contract ID: ${CONTRACT_ID}"

# Optional initialization if public keys are provided via environment variables.
if [[ -n "${AEGISW_MASTER_ED25519_PK_HEX:-}" && -n "${AEGISW_PQ_PK_HASH_HEX:-}" ]]; then
  DEFAULT_HOT_LIMIT="${AEGISW_DEFAULT_HOT_LIMIT:-400000000}"
  echo "Initializing vault with default_hot_limit=${DEFAULT_HOT_LIMIT} stroops..."
  stellar contract invoke \
    --id "${CONTRACT_ID}" \
    --source-account "${IDENTITY}" \
    --network "${NETWORK}" \
    -- init \
    --ed25519_pk "${AEGISW_MASTER_ED25519_PK_HEX}" \
    --pq_pk_hash "${AEGISW_PQ_PK_HASH_HEX}" \
    --default_hot_limit "${DEFAULT_HOT_LIMIT}"
fi

mkdir -p deployments
cat > deployments/testnet.json <<EOF
{
  "network": "${NETWORK}",
  "rpcUrl": "${RPC_URL}",
  "contractId": "${CONTRACT_ID}",
  "deployerAddress": "${DEPLOYER_ADDR}",
  "deployedAt": "$(date -u +"%Y-%m-%dT%H:%M:%SZ")"
}
EOF

echo "Saved deployment metadata to deployments/testnet.json"
echo "Explorer: https://stellar.expert/explorer/testnet/contract/${CONTRACT_ID}"
