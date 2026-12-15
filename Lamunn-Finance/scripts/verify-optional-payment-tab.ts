import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const root = resolve(__dirname, "..");
const form = readFileSync(resolve(root, "src/components/accounting/JournalEntryForm.tsx"), "utf8");
const createRoute = readFileSync(resolve(root, "src/app/api/accounting/journal/route.ts"), "utf8");
const entryRoute = readFileSync(resolve(root, "src/app/api/accounting/journal/[id]/route.ts"), "utf8");
const detailPage = readFileSync(resolve(root, "src/app/(app)/accounting/journal/[id]/edit/page.tsx"), "utf8");

assert.match(form, /initial\?\.linkedPayment\?\.date \?\? ""/, "วันจ่ายต้องเริ่มว่างเมื่อยังไม่มี PY/RV");
assert.match(form, /const paymentReadyOrAbsent = !paymentStarted \|\| purchasePairReady/, "ต้องผ่านเอกสารตั้งหนี้ได้เมื่อยังไม่เริ่มการชำระ");
assert.match(form, /paymentStarted && currentSettlementTarget/, "ต้องสร้างเอกสารชำระเมื่อผู้ใช้เริ่มแท็บ 3 เท่านั้น");
assert.match(form, /action: "savePayment"/, "หน้ารายละเอียดต้องบันทึกการชำระภายหลังได้");
assert.doesNotMatch(createRoute, /กรุณาตรวจแท็บ 3 การชำระให้สมบูรณ์ก่อนผ่านรายการ/, "PV/SV ต้องไม่บังคับแท็บ 3 เมื่อยังไม่ทราบวันชำระ");
assert.match(entryRoute, /action === "savePayment"/, "API ต้องรองรับการสร้าง PY/RV จากเอกสารที่ผ่านรายการแล้ว");
assert.match(detailPage, /allowPostedPayment=\{entry\.status === "POSTED"/, "เอกสารที่ผ่านรายการต้องเปิดแท็บ 3 ให้คีย์ภายหลัง");

console.log("✅ optional payment tab verification passed");
