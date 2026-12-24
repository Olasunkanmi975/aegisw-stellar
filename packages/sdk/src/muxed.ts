import {
  StrKey,
  encodeMuxedContractAddress,
  extractBaseAddress,
} from "@stellar/stellar-sdk";

export interface ParsedMuxedContractAddress {
  muxedAddress: string;
  contractId: string;
  subId: bigint;
}

/**
 * Derives a deterministic CAP-84 `W...` muxed contract deposit address for a
 * base Soroban contract ID (`C...`) and `u64` sub-account ID.
 *
 * IMPORTANT: Use the returned `W...` address ONLY for `MuxedAddress` arguments
 * (such as `deposit` destinations or SAC transfers). Never pass `W...` to
 * `authorizeEntry()`, `inspectAuthEntry()`, or contract storage queries.
 */
export function deriveSubAccountAddress(
  contractId: string,
  subId: bigint | number | string,
): string {
  const baseContractId = ensureBaseContractId(contractId);
  const parsedId = typeof subId === "bigint" ? subId : BigInt(subId);
  if (parsedId < 0n || parsedId > 0xffff_ffff_ffff_ffffn) {
    throw new RangeError(`subId must be an unsigned 64-bit integer, got ${parsedId}`);
  }
  return encodeMuxedContractAddress(baseContractId, parsedId.toString());
}

/**
 * Checks whether a string is a valid CAP-84 `W...` muxed contract strkey.
 */
export function isValidMuxedContractAddress(address: string): boolean {
  return StrKey.isValidMuxedContract(address);
}

/**
 * Parses a CAP-84 `W...` muxed contract address into its base `C...` contract ID
 * and `u64` sub-account ID.
 */
export function parseSubAccountAddress(muxedAddress: string): ParsedMuxedContractAddress {
  if (!StrKey.isValidMuxedContract(muxedAddress)) {
    throw new Error(`Expected a valid CAP-84 W... muxed contract address, got: ${muxedAddress}`);
  }
  const raw = StrKey.decodeMuxedContract(muxedAddress);
  if (raw.length !== 40) {
    throw new Error(`Unexpected decoded muxed contract payload length: ${raw.length}`);
  }
  const view = new DataView(raw.buffer, raw.byteOffset + 32, 8);
  const subId = view.getBigUint64(0, false);
  const contractId = extractBaseAddress(muxedAddress);
  return {
    muxedAddress,
    contractId,
    subId,
  };
}

/**
 * Normalizes a `C...` or `W...` contract address to its base `C...` contract ID.
 * Guarantees `W...` addresses are never accidentally passed to auth or RPC queries.
 */
export function ensureBaseContractId(address: string): string {
  if (StrKey.isValidContract(address)) {
    return address;
  }
  if (StrKey.isValidMuxedContract(address)) {
    return extractBaseAddress(address);
  }
  throw new Error(`Expected a valid C... contract ID or W... muxed contract address, got: ${address}`);
}
