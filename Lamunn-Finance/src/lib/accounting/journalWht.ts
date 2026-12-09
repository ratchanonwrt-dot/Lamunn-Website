import { prisma } from "@lamunn/db-finance";
import type { Prisma } from "@lamunn/db-finance";
import { parseDateOnly } from "@/lib/dates";
import { toBaht, toSatang } from "./money";
import { nextWhtDocNo } from "./withholding";
import { withholdingFromPercent } from "./withholdingMath";
import type { JournalTaxMetadata, JournalWhtTaxReview } from "./whtTypes";
import { SYSTEM_ACCOUNTS } from "./chartOfAccounts";

export class JournalWhtError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "JournalWhtError";
  }
}

interface DraftLineLike {
  accountId: string;
  debit?: number | Prisma.Decimal;
  credit?: number | Prisma.Decimal;
  partnerId?: string | null;
}

function readWht(raw: unknown): JournalWhtTaxReview | null {
  if (!raw || typeof raw !== "object") return null;
  const source = raw as Partial<JournalWhtTaxReview>;
  const formType = source.formType === "PND3" || source.formType === "PND53" ? source.formType : null;
  const payDate = String(source.payDate ?? "").trim();
  const incomeType = String(source.incomeType ?? "").trim().slice(0, 160);
  const ratePercent = Number(source.ratePercent);
  const baseAmountSatang = Number(source.baseAmountSatang);
  if (!formType || !payDate || !incomeType || !Number.isFinite(ratePercent) || ratePercent <= 0 || ratePercent > 100) return null;
  return { formType, payDate, incomeType, ratePercent, ...(Number.isSafeInteger(baseAmountSatang) && baseAmountSatang > 0 ? { baseAmountSatang } : {}) };
}

export function parseJournalTaxMetadata(raw: unknown): JournalTaxMetadata {
  if (!raw || typeof raw !== "object") return {};
  const source = raw as { wht?: unknown; receivedWht?: unknown; claimPeriod?: unknown };
  const claimPeriod = /^\d{4}-(0[1-9]|1[0-2])$/.test(String(source.claimPeriod ?? "")) ? String(source.claimPeriod) : null;
  return { wht: readWht(source.wht), receivedWht: readWht(source.receivedWht), ...(claimPeriod ? { claimPeriod } : {}) };
}

export function journalWhtReviewFromCertificate(certificate: { formType: "PND3" | "PND53"; payDate: Date; incomeType: string; whtRate: number; baseAmount: Prisma.Decimal } | null | undefined) {
  return certificate ? {
    formType: certificate.formType,
    payDate: certificate.payDate.toISOString().slice(0, 10),
    incomeType: certificate.incomeType,
    ratePercent: certificate.whtRate * 100,
    baseAmountSatang: toSatang(certificate.baseAmount),
  } satisfies JournalWhtTaxReview : null;
}

interface ValidationLine extends DraftLineLike {
  account?: { code: string; type: string; vatRole: string | null };
}

const PND3_ACCOUNT_CODES: Set<string> = new Set([SYSTEM_ACCOUNTS.WHT_PND3_PAYABLE, SYSTEM_ACCOUNTS.WHT_PAYABLE]);

function isWhtLiabilityAccount(account: ValidationLine["account"]) {
  return Boolean(account && account.type === "LIABILITY" && (account.vatRole === "WHT" || PND3_ACCOUNT_CODES.has(account.code) || account.code === SYSTEM_ACCOUNTS.WHT_PND53_PAYABLE));
}

export function inferJournalWhtReview(entry: { date: Date; description: string; lines: Array<ValidationLine> }): JournalWhtTaxReview | null {
  const whtLine = entry.lines.find((line) => isWhtLiabilityAccount(line.account) && toSatang(line.credit) - toSatang(line.debit) > 0);
  if (!whtLine?.account) return null;
  const withheld = toSatang(whtLine.credit) - toSatang(whtLine.debit);
  const base = entry.lines.reduce((sum, line) => {
    const debitSide = toSatang(line.debit) - toSatang(line.credit);
    return line.account?.type === "EXPENSE" && debitSide > 0 ? sum + debitSide : sum;
  }, 0);
  if (base <= 0 || withheld <= 0) return null;
  const ratePercent = Math.round((withheld / base) * 10000) / 100;
  if (ratePercent <= 0 || ratePercent > 100) return null;
  return {
    formType: whtLine.account.code === SYSTEM_ACCOUNTS.WHT_PND53_PAYABLE ? "PND53" : "PND3",
    payDate: entry.date.toISOString().slice(0, 10),
    incomeType: entry.description.trim() || "ค่าบริการอื่น ๆ ม.40(8)",
    ratePercent,
    baseAmountSatang: base,
  };
}

function validateAmounts(lines: ValidationLine[], wht: JournalWhtTaxReview | null) {
  let derivedBase = 0;
  let withheld = 0;
  for (const line of lines) {
    const debitSide = toSatang(line.debit) - toSatang(line.credit);
    if (isWhtLiabilityAccount(line.account)) withheld += -debitSide;
    else if (!line.account?.vatRole && debitSide > 0) derivedBase += debitSide;
  }
  if (withheld <= 0) return { metadata: {} as JournalTaxMetadata, base: 0, withheld: 0 };
  if (!wht) throw new JournalWhtError("กรอกแบบ ภ.ง.ด. วันที่จ่าย ประเภทเงินได้ และอัตราหัก ณ ที่จ่ายให้ครบ");
  const base = wht.baseAmountSatang ?? derivedBase;
  const requiredAccounts: string[] = wht.formType === "PND53" ? [SYSTEM_ACCOUNTS.WHT_PND53_PAYABLE] : [...PND3_ACCOUNT_CODES];
  const hasCorrectAccount = lines.some((line) => requiredAccounts.includes(line.account?.code ?? "") && toSatang(line.credit) - toSatang(line.debit) > 0);
  if (!hasCorrectAccount) throw new JournalWhtError(`แบบ ${wht.formType === "PND53" ? "ภ.ง.ด.53" : "ภ.ง.ด.3"} ต้องใช้บัญชีภาษีหัก ณ ที่จ่ายรหัส ${requiredAccounts.join(" หรือ ")}`);
  const expected = withholdingFromPercent(base, wht.ratePercent).amount;
  if (base <= 0) throw new JournalWhtError("ไม่พบฐานภาษีสำหรับคำนวณภาษีหัก ณ ที่จ่าย");
  if (expected !== withheld) {
    throw new JournalWhtError(`ยอดภาษีหัก ณ ที่จ่ายในบัญชีไม่ตรงกับฐานและอัตราภาษี — ควรเป็น ${toBaht(expected).toLocaleString("th-TH", { minimumFractionDigits: 2 })} บาท`);
  }
  return { metadata: { wht }, base, withheld };
}

function validatePartner(wht: JournalWhtTaxReview | null | undefined, partner: { address: string | null; branchTag: string | null } | null) {
  if (!wht) return;
  if (!partner) throw new JournalWhtError("กรุณาเลือกคู่ค้าของรายการภาษีหัก ณ ที่จ่าย");
  if (wht.formType === "PND3" && !partner.address?.trim()) throw new JournalWhtError("คู่ค้า ภ.ง.ด.3 ต้องมีที่อยู่สำหรับหนังสือรับรอง 50 ทวิ");
  if (wht.formType === "PND53" && !partner.branchTag?.trim()) throw new JournalWhtError("คู่ค้า ภ.ง.ด.53 ต้องระบุสำนักงานใหญ่หรือสาขา");
}

export async function validateJournalWhtDraft(raw: unknown, lines: DraftLineLike[]) {
  const accountIds = [...new Set(lines.map((line) => line.accountId).filter(Boolean))];
  const accounts = await prisma.accAccount.findMany({ where: { id: { in: accountIds } }, select: { id: true, code: true, type: true, vatRole: true } });
  const accountById = new Map(accounts.map((account) => [account.id, account]));
  const wht = readWht(raw);
  const result = validateAmounts(lines.map((line) => ({ ...line, account: accountById.get(line.accountId) })), wht);
  if (result.withheld > 0) {
    const partnerId = lines.find((line) => line.partnerId)?.partnerId;
    const partner = partnerId ? await prisma.accPartner.findUnique({ where: { id: partnerId }, select: { address: true, branchTag: true } }) : null;
    validatePartner(wht, partner);
  }
  return result;
}

export async function assertJournalWhtEntryReady(entryId: string) {
  const [entry, certificate] = await Promise.all([
    prisma.accJournalEntry.findUnique({
      where: { id: entryId },
      include: { lines: { include: { account: { select: { code: true, type: true, vatRole: true } }, partner: { select: { address: true, branchTag: true } } } } },
    }),
    prisma.accWhtCertificate.findFirst({ where: { entryId, voided: false } }),
  ]);
  if (!entry) throw new JournalWhtError("ไม่พบใบสำคัญนี้");
  const metadata = parseJournalTaxMetadata(entry.taxMetadata);
  const wht = metadata.wht ?? journalWhtReviewFromCertificate(certificate) ?? inferJournalWhtReview(entry);
  const result = validateAmounts(entry.lines.map((line) => ({ ...line, debit: Number(line.debit), credit: Number(line.credit) })), wht);
  if (result.withheld > 0) validatePartner(wht, entry.lines.find((line) => line.partner)?.partner ?? null);
  return result;
}

export async function syncJournalWhtCertificate(entryId: string, userId?: string | null) {
  const entry = await prisma.accJournalEntry.findUnique({
    where: { id: entryId },
    include: { lines: { include: { account: true, partner: true } } },
  });
  if (!entry) throw new JournalWhtError("ไม่พบใบสำคัญนี้");
  const existing = await prisma.accWhtCertificate.findFirst({ where: { entryId } });
  if (entry.status !== "POSTED") {
    if (existing && !existing.voided) await prisma.accWhtCertificate.update({ where: { id: existing.id }, data: { voided: true } });
    return;
  }
  const metadata = parseJournalTaxMetadata(entry.taxMetadata);
  const wht = metadata.wht ?? journalWhtReviewFromCertificate(existing) ?? inferJournalWhtReview(entry);
  const result = validateAmounts(entry.lines.map((line) => ({ ...line, debit: Number(line.debit), credit: Number(line.credit) })), wht);
  if (!wht || result.withheld <= 0) {
    if (existing && !existing.voided) await prisma.accWhtCertificate.update({ where: { id: existing.id }, data: { voided: true } });
    return;
  }
  const partner = entry.lines.find((line) => line.partner)?.partner;
  validatePartner(wht, partner ?? null);
  if (!partner) throw new JournalWhtError("กรุณาเลือกคู่ค้าของรายการภาษีหัก ณ ที่จ่าย");
  const data = {
    payDate: parseDateOnly(wht.payDate), formType: wht.formType, partnerId: partner.id,
    payeeName: partner.name, payeeTaxId: partner.taxId, payeeAddress: partner.address,
    payeeBranchTag: wht.formType === "PND53" ? partner.branchTag : null,
    incomeType: wht.incomeType, baseAmount: toBaht(result.base), whtRate: wht.ratePercent / 100,
    whtAmount: toBaht(result.withheld), entryId, voided: false, createdBy: userId ?? entry.createdBy,
  } satisfies Omit<Prisma.AccWhtCertificateUncheckedCreateInput, "docNo">;
  if (existing) await prisma.accWhtCertificate.update({ where: { id: existing.id }, data });
  else await prisma.accWhtCertificate.create({ data: { ...data, docNo: await nextWhtDocNo(data.payDate) } });
}

/** ซ่อมรายการเก่าที่ผ่านสมุดรายวันจ่ายแล้ว แต่ยังไม่มีหนังสือรับรองผูกกับ PY
 *
 * รายการใหม่ถูกสร้าง 50 ทวิจาก postEntry อยู่แล้ว ฟังก์ชันนี้มีไว้รองรับข้อมูลก่อนปรับระบบ
 * และทำงานเฉพาะรายการที่ระบุบัญชี ภ.ง.ด.3/53 ชัดเจน จึงไม่เดาแบบจากชื่อคู่ค้า */
export async function syncMissingPostedJournalWhtCertificates(start: Date, end: Date, formType: "PND3" | "PND53") {
  const accountCodes = formType === "PND53"
    ? [SYSTEM_ACCOUNTS.WHT_PND53_PAYABLE]
    : [SYSTEM_ACCOUNTS.WHT_PND3_PAYABLE, SYSTEM_ACCOUNTS.WHT_PAYABLE];
  const entries = await prisma.accJournalEntry.findMany({
    where: {
      status: "POSTED",
      journalType: "PAYMENT",
      date: { gte: start, lte: end },
      lines: { some: { account: { code: { in: accountCodes } }, credit: { gt: 0 } } },
    },
    select: { id: true, postedBy: true, createdBy: true },
  });
  if (entries.length === 0) return;
  const certificates = await prisma.accWhtCertificate.findMany({
    where: { entryId: { in: entries.map((entry) => entry.id) }, voided: false },
    select: { entryId: true },
  });
  const linkedEntryIds = new Set(certificates.flatMap((certificate) => certificate.entryId ? [certificate.entryId] : []));
  for (const entry of entries) {
    if (linkedEntryIds.has(entry.id)) continue;
    try {
      await syncJournalWhtCertificate(entry.id, entry.postedBy ?? entry.createdBy);
    } catch (error) {
      // รายการที่ข้อมูลคู่ค้า/ที่อยู่ไม่ครบยังคงแสดงในส่วนตรวจสอบของรายงาน
      // เพื่อให้นักบัญชีแก้ข้อมูลต้นทางก่อนออกหนังสือรับรอง โดยไม่ทำให้รายงานทั้งหน้าล้ม
      if (!(error instanceof JournalWhtError)) throw error;
    }
  }
}
