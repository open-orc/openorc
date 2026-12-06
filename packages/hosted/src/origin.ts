import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";

/** A paired phone can scope private data to a server without learning the Mac’s server address. */
export function originFingerprint(url: string): string {
  return bytesToHex(sha256(new TextEncoder().encode(new URL(url).origin)));
}

export function hostedSender(scope: { apiOrigin: string; accountId: string; spaceId: string }): string {
  return JSON.stringify([originFingerprint(scope.apiOrigin), scope.accountId, scope.spaceId]);
}
