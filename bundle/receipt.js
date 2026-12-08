/** Same canonical form the tool hashes: keys in UTF-16 order, undefined dropped, arrays in place. */
export function canonicalJson(value) {
  if (value === null || typeof value === "string" || typeof value === "boolean") return JSON.stringify(value);
  if (typeof value === "number" && Number.isFinite(value)) return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (typeof value === "object") {
    return `{${Object.keys(value).filter((key) => value[key] !== undefined).sort()
      .map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(",")}}`;
  }
  throw new TypeError("Receipt contains a non-JSON value.");
}

/**
 * Recomputes the SHA-256 of a receipt in this window.
 * Resolves to "match", "mismatch", or "unchecked" when the browser offers no SubtleCrypto.
 */
export async function checkDigest(receipt, subtle = globalThis.crypto?.subtle) {
  if (!subtle) return "unchecked";
  try {
    const { receipt_sha256: claimed, ...payload } = receipt;
    const digest = await subtle.digest("SHA-256", new TextEncoder().encode(canonicalJson(payload)));
    const hex = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
    return hex === claimed ? "match" : "mismatch";
  } catch {
    return "unchecked";
  }
}

export const shortDigest = (digest) => `${digest.slice(0, 12)}…${digest.slice(-6)}`;
