$ErrorActionPreference = "Stop"

$Identity = if ($env:STELLAR_DEPLOYER_IDENTITY) { $env:STELLAR_DEPLOYER_IDENTITY } else { "aegisw-deployer" }
$Network = if ($env:STELLAR_NETWORK) { $env:STELLAR_NETWORK } else { "testnet" }
$RpcUrl = if ($env:STELLAR_RPC_URL) { $env:STELLAR_RPC_URL } else { "https://soroban-testnet.stellar.org" }
$WasmPath = "target/wasm32v1-none/release/aegisw_vault.wasm"

Write-Host "=== AegisW Vault Deployment (Stellar $Network) ==="

$existing = $null
try {
  $existing = (stellar keys address $Identity 2>$null)
} catch {}

if (-not $existing) {
  Write-Host "Generating and funding Testnet identity '$Identity' in Stellar CLI keystore..."
  stellar keys generate $Identity --network $Network --fund
  if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
}

$DeployerAddr = (stellar keys address $Identity).Trim()
Write-Host "Deployer: $DeployerAddr"

Write-Host "Building aegisw-vault Wasm..."
stellar contract build
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

if (-not (Test-Path $WasmPath)) {
  throw "Expected compiled Wasm at $WasmPath"
}

Write-Host "Deploying aegisw-vault to Stellar $Network..."
$DeployOut = stellar contract deploy --wasm $WasmPath --source-account $Identity --network $Network
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
$ContractId = ($DeployOut | Select-Object -Last 1).Trim()

Write-Host "Deployed Contract ID: $ContractId"

if ($env:AEGISW_MASTER_ED25519_PK_HEX -and $env:AEGISW_PQ_PK_HASH_HEX) {
  $DefaultHotLimit = if ($env:AEGISW_DEFAULT_HOT_LIMIT) { $env:AEGISW_DEFAULT_HOT_LIMIT } else { "400000000" }
  Write-Host "Initializing vault with default_hot_limit=$DefaultHotLimit stroops..."
  stellar contract invoke --id $ContractId --source-account $Identity --network $Network -- init --ed25519_pk $env:AEGISW_MASTER_ED25519_PK_HEX --pq_pk_hash $env:AEGISW_PQ_PK_HASH_HEX --default_hot_limit $DefaultHotLimit
  if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
}

New-Item -ItemType Directory -Force -Path "deployments" | Out-Null
$DeploymentObj = [ordered]@{
  network         = $Network
  rpcUrl          = $RpcUrl
  contractId      = $ContractId
  deployerAddress = $DeployerAddr
  deployedAt      = (Get-Date).ToUniversalTime().ToString("yyyy-MM-ddTHH:mm:ssZ")
}
$Json = $DeploymentObj | ConvertTo-Json -Depth 4
[System.IO.File]::WriteAllText((Join-Path (Get-Location) "deployments/testnet.json"), $Json + "`n", [System.Text.UTF8Encoding]::new($false))

Write-Host "Saved deployment metadata to deployments/testnet.json"
Write-Host "Explorer: https://stellar.expert/explorer/testnet/contract/$ContractId"
