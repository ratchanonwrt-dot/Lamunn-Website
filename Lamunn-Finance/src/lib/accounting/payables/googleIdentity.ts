import { createPublicKey, verify, type JsonWebKey } from "node:crypto";

export type GoogleKey = JsonWebKey & { kid?: string };

async function fetchGoogleKeys(): Promise<GoogleKey[]> {
  const response = await fetch("https://www.googleapis.com/oauth2/v3/certs", { cache: "no-store", signal: AbortSignal.timeout(10_000) });
  if (!response.ok) throw new Error(`ดึงกุญแจของ Google ไม่ได้ (${response.status})`);
  return (await response.json()).keys;
}

const decode = (part: string) => JSON.parse(Buffer.from(part, "base64url").toString("utf8"));

/** ตรวจบัตรประจำตัว (ID token) ที่ Google ออกให้สคริปต์ Gmail ว่ามาจากบัญชีและสคริปต์ของเราจริง
 * ใช้แทนรหัสลับร่วม จึงไม่มีรหัสให้พนักงานคัดลอกหรือหลุดออกไป และแต่ละใบหมดอายุใน 1 ชั่วโมง
 * ต้องเช็ค clientId ด้วย เพราะเว็บอื่นที่บัญชีนี้เคย "ลงชื่อเข้าใช้ด้วย Google" ก็ได้ token ที่มีอีเมลเดียวกัน */
export async function isOurGmailScript(
  authorization: string | null,
  expected: { email?: string; clientId?: string },
  loadKeys: () => Promise<GoogleKey[]> = fetchGoogleKeys
): Promise<boolean> {
  const parts = authorization?.match(/^Bearer (.+)$/)?.[1].split(".") ?? [];
  const email = expected.email?.trim().toLowerCase();
  const clientId = expected.clientId?.trim();
  if (parts.length !== 3 || !email || !clientId) return false;
  let header, claims;
  try {
    [header, claims] = [decode(parts[0]), decode(parts[1])];
  } catch {
    return false;
  }
  // เช็คข้อมูลก่อนดึงกุญแจ คำขอมั่วจะได้ไม่ทำให้ระบบยิงไปหา Google
  const now = Date.now() / 1000;
  const claimsMatch =
    header?.alg === "RS256" &&
    ["accounts.google.com", "https://accounts.google.com"].includes(claims?.iss) &&
    claims.aud === clientId &&
    claims.email_verified === true &&
    String(claims.email).toLowerCase() === email &&
    typeof claims.exp === "number" && claims.exp > now &&
    typeof claims.iat === "number" && claims.iat < now + 300;
  if (!claimsMatch) return false;
  const key = (await loadKeys()).find((k) => k.kid === header.kid);
  if (!key) return false;
  return verify("RSA-SHA256", Buffer.from(`${parts[0]}.${parts[1]}`), createPublicKey({ key, format: "jwk" }), Buffer.from(parts[2], "base64url"));
}
