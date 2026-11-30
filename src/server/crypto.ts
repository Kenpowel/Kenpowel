// AES-256-GCM encryption for connector tokens at rest, and HMAC-signed session cookies.
import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { config } from "./config.js";

const key = () => createHash("sha256").update(config.encryptionKey).digest();

export function encryptSecret(plain: string): string {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", key(), iv);
  const enc = Buffer.concat([c.update(plain, "utf8"), c.final()]);
  return `v1.${iv.toString("base64url")}.${c.getAuthTag().toString("base64url")}.${enc.toString("base64url")}`;
}

export function decryptSecret(blob: string): string {
  const [v, iv, tag, data] = blob.split(".");
  if (v !== "v1") throw new Error("Unknown ciphertext version");
  const d = createDecipheriv("aes-256-gcm", key(), Buffer.from(iv, "base64url"));
  d.setAuthTag(Buffer.from(tag, "base64url"));
  return Buffer.concat([d.update(Buffer.from(data, "base64url")), d.final()]).toString("utf8");
}

export function signSession(userId: string): string {
  const payload = Buffer.from(JSON.stringify({ u: userId, iat: Date.now() })).toString("base64url");
  return `${payload}.${createHmac("sha256", config.sessionSecret).update(payload).digest("base64url")}`;
}

export function verifySession(token: string | undefined): string | null {
  if (!token) return null;
  const [payload, sig] = token.split(".");
  if (!payload || !sig) return null;
  const expected = createHmac("sha256", config.sessionSecret).update(payload).digest();
  const got = Buffer.from(sig, "base64url");
  if (got.length !== expected.length || !timingSafeEqual(got, expected)) return null;
  try {
    const { u, iat } = JSON.parse(Buffer.from(payload, "base64url").toString()) as { u: string; iat: number };
    if (Date.now() - iat > 7 * 86400_000) return null;
    return u;
  } catch {
    return null;
  }
}
