import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";
import { hash } from "@stellar/stellar-sdk";

/** Fixed FIPS 204 domain separation context string matching `contracts/aegisw-vault/src/types.rs`. */
export const AEGISW_PQ_CONTEXT_STRING = "aegisw/v1/hybrid-vault";
export const AEGISW_PQ_CONTEXT = new TextEncoder().encode(AEGISW_PQ_CONTEXT_STRING);

export const ML_DSA_65_PK_BYTES = 1952;
export const ML_DSA_65_SIG_BYTES = 3309;
export const ED25519_PK_BYTES = 32;
export const ED25519_SIG_BYTES = 64;
export const PQ_COMMITMENT_BYTES = 32;

export interface MlDsa65Keypair {
  seed: Uint8Array;
  publicKey: Uint8Array;
  secretKey: Uint8Array;
  commitment: Uint8Array;
  commitmentHex: string;
}

export function bytesToHex(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, "0");
  }
  return out;
}

export function hexToBytes(hex: string): Uint8Array {
  const clean = hex.startsWith("0x") ? hex.slice(2) : hex;
  if (clean.length % 2 !== 0) {
    throw new Error("Hex string must have even length");
  }
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = Number.parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

/**
 * Computes the 32-byte SHA-256 key commitment stored in `VaultConfig.pq_pk_hash`
 * instead of storing the raw 1,952-byte ML-DSA-65 public key on-chain.
 */
export function computePqKeyCommitment(publicKey: Uint8Array): Uint8Array {
  if (publicKey.length !== ML_DSA_65_PK_BYTES) {
    throw new Error(
      `Expected ${ML_DSA_65_PK_BYTES}-byte ML-DSA-65 public key, got ${publicKey.length} bytes`,
    );
  }
  return new Uint8Array(hash(publicKey));
}

/**
 * Generates a FIPS 204 ML-DSA-65 keypair in both Node.js and browsers.
 * If a 32-byte seed is supplied, derivation is deterministic.
 */
export function generateMlDsa65Keypair(seed?: Uint8Array): MlDsa65Keypair {
  const keySeed = seed ? new Uint8Array(seed) : new Uint8Array(32);
  if (!seed) {
    globalThis.crypto.getRandomValues(keySeed);
  } else if (keySeed.length !== 32) {
    throw new Error(`ML-DSA-65 seed must be 32 bytes, got ${keySeed.length}`);
  }

  const { publicKey, secretKey } = ml_dsa65.keygen(keySeed);
  const commitment = computePqKeyCommitment(publicKey);

  return {
    seed: keySeed,
    publicKey,
    secretKey,
    commitment,
    commitmentHex: bytesToHex(commitment),
  };
}

/**
 * Signs a message with pure FIPS 204 ML-DSA-65 using AegisW's fixed domain separation context.
 */
export function signMlDsa65(
  message: Uint8Array,
  secretKey: Uint8Array,
  context: Uint8Array = AEGISW_PQ_CONTEXT,
): Uint8Array {
  return ml_dsa65.sign(message, secretKey, { context });
}

/**
 * Verifies a pure FIPS 204 ML-DSA-65 signature locally before submitting to Soroban RPC.
 */
export function verifyMlDsa65(
  signature: Uint8Array,
  message: Uint8Array,
  publicKey: Uint8Array,
  context: Uint8Array = AEGISW_PQ_CONTEXT,
): boolean {
  return ml_dsa65.verify(signature, message, publicKey, { context });
}
