import { createDecipheriv, createHash } from "node:crypto";
import { inflateSync } from "node:zlib";

/**
 * ปลดรหัส PDF ด้วยรหัสที่เจ้าของบิลให้มา เพราะ Claude ไม่รับไฟล์ติดรหัส
 * เขียนเองเพราะ pdfjs เปิดไฟล์ได้แต่บันทึกแบบไม่ติดรหัสไม่ได้ และดึงเฉพาะข้อความไม่พอ
 * (บิลห้างใช้ฟอนต์ไทยเข้ารหัสเฉพาะ ข้อความที่ได้อ่านไม่ออก ต้องให้ AI เห็นหน้าบิล)
 * รองรับ RC4 และ AES-128 ซึ่งบิลที่เจอใช้อยู่ ไฟล์ AES-256 จะแจ้งให้พิมพ์เอง
 */

type Dict = { dict: [string, Value][] };
type Value = string | { str: Buffer } | { arr: Value[] } | Dict;
type Cipher = "RC4" | "AES" | "NONE";

const PAD = Buffer.from("28BF4E5E4E758A4164004E56FFFA01082E2E00B6D0683E802F0CA9FE6453697A", "hex");
const ESCAPES: Record<string, number> = { n: 10, r: 13, t: 9, b: 8, f: 12 };

const md5 = (...parts: Buffer[]) => createHash("md5").update(Buffer.concat(parts)).digest();
const get = (value: Value | undefined, key: string): Value | undefined =>
  value && typeof value === "object" && "dict" in value ? value.dict.find(([k]) => k === key)?.[1] : undefined;
const bytesOf = (value: Value | undefined): Buffer => (value && typeof value === "object" && "str" in value ? value.str : Buffer.alloc(0));
const numberOf = (value: Value | undefined, fallback: number) => (typeof value === "string" && /^-?\d+$/.test(value) ? Number(value) : fallback);

// Node รุ่นใหม่ปิด RC4 ไว้ จึงต้องมีเอง
function rc4(key: Buffer, data: Buffer): Buffer {
  const s = Array.from({ length: 256 }, (_, i) => i);
  for (let i = 0, j = 0; i < 256; i++) {
    j = (j + s[i] + key[i % key.length]) & 255;
    [s[i], s[j]] = [s[j], s[i]];
  }
  const out = Buffer.allocUnsafe(data.length);
  for (let n = 0, i = 0, j = 0; n < data.length; n++) {
    i = (i + 1) & 255;
    j = (j + s[i]) & 255;
    [s[i], s[j]] = [s[j], s[i]];
    out[n] = data[n] ^ s[(s[i] + s[j]) & 255];
  }
  return out;
}

function aes(key: Buffer, data: Buffer): Buffer {
  const body = data.subarray(16, data.length - (data.length % 16));
  if (body.length === 0) return Buffer.alloc(0);
  const decipher = createDecipheriv("aes-128-cbc", key, data.subarray(0, 16)).setAutoPadding(false);
  const plain = Buffer.concat([decipher.update(body), decipher.final()]);
  const pad = plain[plain.length - 1];
  return pad >= 1 && pad <= 16 ? plain.subarray(0, plain.length - pad) : plain;
}

/** อ่านค่าหนึ่งค่าของ PDF ตั้งแต่ตำแหน่ง pos */
class Reader {
  constructor(readonly text: string, public pos = 0) {}

  skip(): void {
    for (;;) {
      while (this.pos < this.text.length && /[\s\0]/.test(this.text[this.pos])) this.pos++;
      if (this.text[this.pos] !== "%") return;
      while (this.pos < this.text.length && !/[\r\n]/.test(this.text[this.pos])) this.pos++;
    }
  }

  match(pattern: RegExp): string | null {
    pattern.lastIndex = this.pos;
    const found = pattern.exec(this.text)?.[0] ?? null;
    if (found !== null) this.pos += found.length;
    return found;
  }

  value(): Value {
    this.skip();
    if (this.pos >= this.text.length) throw new Error("โครงสร้าง PDF ไม่ครบ");
    if (this.match(/<</y)) {
      const dict: [string, Value][] = [];
      for (;;) {
        this.skip();
        if (this.match(/>>/y)) return { dict };
        const key = this.value();
        if (typeof key !== "string") throw new Error("โครงสร้าง PDF ผิดรูปแบบ");
        dict.push([key, this.value()]);
      }
    }
    if (this.match(/\[/y)) {
      const arr: Value[] = [];
      for (;;) {
        this.skip();
        if (this.match(/\]/y)) return { arr };
        arr.push(this.value());
      }
    }
    if (this.text[this.pos] === "(") return { str: this.literal() };
    const hex = this.match(/<[0-9A-Fa-f\s\0]*>/y);
    if (hex !== null) {
      const digits = hex.replace(/[^0-9A-Fa-f]/g, "");
      return { str: Buffer.from(digits.length % 2 ? `${digits}0` : digits, "hex") };
    }
    const token = this.match(/\d+\s+\d+\s+R(?![^\s\0()<>[\]{}/%])/y) ?? this.match(/\/?[^\s\0()<>[\]{}/%]*/y);
    if (!token) throw new Error("โครงสร้าง PDF ผิดรูปแบบ");
    return token;
  }

  private literal(): Buffer {
    const out: number[] = [];
    let depth = 0;
    while (this.pos < this.text.length) {
      const c = this.text[this.pos++];
      if (c === "(" && depth++ === 0) continue;
      if (c === ")" && --depth === 0) return Buffer.from(out);
      if (c !== "\\") {
        out.push(c.charCodeAt(0));
        continue;
      }
      const octal = this.match(/[0-7]{1,3}/y);
      if (octal !== null) out.push(parseInt(octal, 8) & 255);
      else if (this.match(/\r\n|\r|\n/y) === null) {
        const escaped = this.text[this.pos++];
        out.push(ESCAPES[escaped] ?? escaped.charCodeAt(0));
      }
    }
    throw new Error("โครงสร้าง PDF ไม่ครบ");
  }
}

function write(value: Value, decrypt: (data: Buffer) => Buffer): string {
  if (typeof value === "string") return value;
  if ("str" in value) return `<${decrypt(value.str).toString("hex")}>`;
  if ("arr" in value) return `[${value.arr.map((v) => write(v, decrypt)).join(" ")}]`;
  return `<<${value.dict.map(([k, v]) => `${k} ${write(v, decrypt)}`).join(" ")}>>`;
}

interface PdfObject {
  num: number;
  gen: number;
  value: Value;
  stream: Buffer | null;
}

/** ไล่อ่านทั้งไฟล์แทนการเชื่อสารบัญ เพราะต้องเขียนสารบัญใหม่อยู่แล้ว */
function readObjects(data: Buffer, text: string): { objects: PdfObject[]; trailers: Value[] } {
  const objects: PdfObject[] = [];
  const trailers: Value[] = [];
  const marker = /(\d+)\s+(\d+)\s+obj(?![A-Za-z])|\btrailer\b/g;
  for (let found = marker.exec(text); found; found = marker.exec(text)) {
    const reader = new Reader(text, marker.lastIndex);
    const value = reader.value();
    let stream: Buffer | null = null;
    reader.skip();
    if (found[1] && reader.match(/stream(\r\n|\n|\r)/y)) {
      const start = reader.pos;
      const length = get(value, "/Length");
      const target = typeof length === "string" ? /^(\d+)\s+(\d+)\s+R$/.exec(length) : null;
      const size = target ? Number(new RegExp(`(?:^|\\s)${target[1]}\\s+${target[2]}\\s+obj\\s+(\\d+)`).exec(text)?.[1] ?? -1) : numberOf(length, -1);
      const trusted = size >= 0 && /^\s*endstream/.test(text.slice(start + size, start + size + 20));
      const end = trusted ? start + size : text.indexOf("endstream", start);
      if (end < 0) throw new Error("โครงสร้าง PDF ไม่ครบ");
      stream = data.subarray(start, end);
      reader.pos = end;
    }
    marker.lastIndex = reader.pos;
    if (!found[1]) trailers.push(value);
    else if (get(value, "/Type") === "/XRef") trailers.push(value);
    else objects.push({ num: Number(found[1]), gen: Number(found[2]), value, stream });
  }
  return { objects, trailers };
}

/** คืนกุญแจของไฟล์เมื่อรหัสถูก ไม่งั้นคืน null */
function fileKey(password: string, encrypt: Value, fileId: Buffer): Buffer | null {
  const revision = numberOf(get(encrypt, "/R"), 0);
  const size = numberOf(get(encrypt, "/V"), 0) === 4 ? 16 : revision === 2 ? 5 : numberOf(get(encrypt, "/Length"), 40) / 8;
  const permissions = Buffer.alloc(4);
  permissions.writeInt32LE(numberOf(get(encrypt, "/P"), 0) | 0);
  const padded = Buffer.concat([Buffer.from(password, "latin1"), PAD]).subarray(0, 32);
  const plainMetadata = revision >= 4 && get(encrypt, "/EncryptMetadata") === "false";
  let key: Buffer = md5(padded, bytesOf(get(encrypt, "/O")).subarray(0, 32), permissions, fileId, Buffer.alloc(plainMetadata ? 4 : 0, 255)).subarray(0, size);
  if (revision >= 3) for (let i = 0; i < 50; i++) key = md5(key).subarray(0, size);
  const expected = bytesOf(get(encrypt, "/U"));
  if (revision === 2) return rc4(key, PAD).equals(expected.subarray(0, 32)) ? key : null;
  let check: Buffer = md5(PAD, fileId);
  for (let i = 0; i < 20; i++) check = rc4(Buffer.from(key.map((b) => b ^ i)), check);
  return check.equals(expected.subarray(0, 16)) ? key : null;
}

function cipherOf(encrypt: Value, use: "/StmF" | "/StrF"): Cipher {
  const version = numberOf(get(encrypt, "/V"), 0);
  if (version === 1 || version === 2) return "RC4";
  if (version !== 4) throw new Error("ไฟล์นี้ใช้การเข้ารหัสที่ระบบเปิดไม่ได้");
  const filter = get(encrypt, use);
  const method = typeof filter === "string" ? get(get(get(encrypt, "/CF"), filter), "/CFM") : undefined;
  return method === "/AESV2" ? "AES" : method === "/V2" ? "RC4" : "NONE";
}

/** คืนไฟล์ที่ไม่ติดรหัส หรือ null เมื่อไม่มีรหัสไหนเปิดได้ */
export function unlockPdf(data: Buffer, passwords: string[]): Buffer | null {
  if (!data.includes("/Encrypt")) return data;
  const text = data.toString("latin1");
  const { objects, trailers } = readObjects(data, text);
  const trailer = trailers.find((t) => get(t, "/Encrypt"));
  if (!trailer) return data;
  const byNumber = (value: Value | undefined) => {
    const ref = typeof value === "string" ? /^(\d+)\s+\d+\s+R$/.exec(value) : null;
    return ref ? objects.findLast((o) => o.num === Number(ref[1])) : undefined;
  };
  const encryptObject = byNumber(get(trailer, "/Encrypt"));
  const encrypt = encryptObject?.value ?? get(trailer, "/Encrypt")!;
  const [streams, strings] = [cipherOf(encrypt, "/StmF"), cipherOf(encrypt, "/StrF")];
  const id = get(trailer, "/ID");
  const fileId = id && typeof id === "object" && "arr" in id ? bytesOf(id.arr[0]) : Buffer.alloc(0);
  let key: Buffer | null = null;
  for (const password of passwords) if ((key = fileKey(password, encrypt, fileId))) break;
  if (!key) return null;

  const master = key;
  const decrypt = (cipher: Cipher, object: PdfObject) => (bytes: Buffer): Buffer => {
    if (cipher === "NONE") return bytes;
    const salt = Buffer.from([object.num, object.num >> 8, object.num >> 16, object.gen, object.gen >> 8]);
    const objectKey = md5(master, salt, Buffer.from(cipher === "AES" ? "sAlT" : "")).subarray(0, Math.min(master.length + 5, 16));
    return cipher === "AES" ? aes(objectKey, bytes) : rc4(objectKey, bytes);
  };

  // ไฟล์ที่แก้ต่อท้ายมีเลขออบเจ็กต์ซ้ำได้ ตัวหลังคือฉบับล่าสุด
  const output = new Map<number, { gen: number; body: Buffer }>();
  for (const object of objects) {
    if (object === encryptObject) continue;
    const { value, stream } = object;
    const plainMetadata = get(value, "/Type") === "/Metadata" && get(encrypt, "/EncryptMetadata") === "false";
    const content = stream && (plainMetadata ? stream : decrypt(streams, object)(stream));
    if (content && get(value, "/Type") === "/ObjStm") {
      // แตกออกเป็นออบเจ็กต์ปกติ จะได้เขียนสารบัญแบบเดียวทั้งไฟล์
      const inner = (get(value, "/Filter") ? inflateSync(content) : content).toString("latin1");
      const first = numberOf(get(value, "/First"), 0);
      const header = inner.slice(0, first).trim().split(/\s+/).map(Number);
      for (let i = 0; i + 1 < header.length; i += 2) {
        output.set(header[i], { gen: 0, body: Buffer.from(write(new Reader(inner, first + header[i + 1]).value(), (b) => b), "latin1") });
      }
      continue;
    }
    const plain: Value = content && typeof value === "object" && "dict" in value ? { dict: [...value.dict.filter(([k]) => k !== "/Length"), ["/Length", String(content.length)]] } : value;
    const head = Buffer.from(write(plain, decrypt(strings, object)), "latin1");
    output.set(object.num, { gen: object.gen, body: content ? Buffer.concat([head, Buffer.from("\nstream\n"), content, Buffer.from("\nendstream")]) : head });
  }

  const chunks = [Buffer.from(`${/^%PDF-\d\.\d/.exec(text)?.[0] ?? "%PDF-1.7"}\n%\xE2\xE3\xCF\xD3\n`, "latin1")];
  let offset = chunks[0].length;
  const size = Math.max(...output.keys()) + 1;
  const xref = Array.from({ length: size }, () => "0000000000 65535 f \n");
  for (const [num, { gen, body }] of output) {
    const chunk = Buffer.concat([Buffer.from(`${num} ${gen} obj\n`), body, Buffer.from("\nendobj\n")]);
    xref[num] = `${String(offset).padStart(10, "0")} ${String(gen).padStart(5, "0")} n \n`;
    chunks.push(chunk);
    offset += chunk.length;
  }
  const kept = ["/Root", "/Info", "/ID"].flatMap((name): [string, Value][] => {
    const value = get(trailer, name);
    return value ? [[name, value]] : [];
  });
  const end = write({ dict: [["/Size", String(size)], ...kept] }, (b) => b);
  chunks.push(Buffer.from(`xref\n0 ${size}\n${xref.join("")}trailer\n${end}\nstartxref\n${offset}\n%%EOF\n`, "latin1"));
  return Buffer.concat(chunks);
}
