/**
 * Enkripsi asimetris sisi browser (WebCrypto RSA-OAEP-SHA256) memakai public key VPS.
 * Dashboard dan Convex hanya pernah menerima ciphertext; hanya VPS yang punya private key.
 */

function pemToArrayBuffer(pem: string): ArrayBuffer {
  const b64 = pem
    .replace(/-----BEGIN PUBLIC KEY-----/g, "")
    .replace(/-----END PUBLIC KEY-----/g, "")
    .replace(/\s+/g, "");
  const bin = atob(b64);
  const buf = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    buf[i] = bin.charCodeAt(i);
  }
  return buf.buffer;
}

export async function verifyPublicKeyFingerprint(
  spkiBuffer: ArrayBuffer,
  expectedSha256Hex?: string,
): Promise<void> {
  if (!expectedSha256Hex) return;
  const digest = await crypto.subtle.digest("SHA-256", spkiBuffer);
  const actualHex = Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
  if (actualHex !== expectedSha256Hex.trim().toLowerCase()) {
    throw new Error(
      "Fingerprint public key VPS tidak cocok! Kemungkinan kunci berubah atau dimanipulasi.",
    );
  }
}

export async function sealSecretForVps(
  plaintext: string,
  publicKeyPem: string,
  expectedFingerprintHex?: string,
): Promise<string> {
  const spki = pemToArrayBuffer(publicKeyPem);
  await verifyPublicKeyFingerprint(spki, expectedFingerprintHex);

  const key = await crypto.subtle.importKey(
    "spki",
    spki,
    { name: "RSA-OAEP", hash: "SHA-256" },
    false,
    ["encrypt"],
  );
  const encoded = new TextEncoder().encode(plaintext.trim());
  const encrypted = await crypto.subtle.encrypt({ name: "RSA-OAEP" }, key, encoded);
  const bytes = new Uint8Array(encrypted);
  let bin = "";
  for (let i = 0; i < bytes.length; i++) {
    bin += String.fromCharCode(bytes[i]);
  }
  return btoa(bin);
}

export function maskSecret(raw: string): string {
  const s = raw.trim();
  if (s.length <= 8) return "••••••••";
  return `${s.slice(0, 4)}••••${s.slice(-4)}`;
}
