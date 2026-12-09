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
  debit?: number;
  credit?: number;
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

function validateAmounts(lines: ValidationLine[], wht: JournalWhtTaxReview | null) {
  let derivedBase = 0;
  let withheld = 0;
  for (const line of lines) {
    const debitSide = toSatang(line.debit) - toSatang(line.credit);
    if (line.account?.vatRole === "WHT" && line.account.type === "LIABILITY") withheld += -debitSide;
    else if (!line.account?.vatRole && debitSide > 0) derivedBase += debitSide;
  }
  if (withheld <= 0) return { metadata: {} as JournalTaxMetadata, base: 0, withheld: 0 };
  if (!wht) throw new JournalWhtError("กรอกแบบ ภ.ง.ด. วันที่จ่าย ประเภทเงินได้ และอัตราหัก ณ ที่จ่ายให้ครบ");
  const base = wht.baseAmountSatang ?? derivedBase;
  const requiredAccount = wht.formType === "PND53" ? SYSTEM_ACCOUNTS.WHT_PND53_PAYABLE : SYSTEM_ACCOUNTS.WHT_PAYABLE;
  const hasCorrectAccount = lines.some((line) => line.account?.code === requiredAccount && toSatang(line.credit) - toSatang(line.debit) > 0);
  if (!hasCorrectAccount) throw new JournalWhtError(`แบบ ${wht.formType === "PND53" ? "ภ.ง.ด.53" : "ภ.ง.ด.3"} ต้องใช้บัญชีภาษีหัก ณ ที่จ่ายรหัส ${requiredAccount}`);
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
  const wht = metadata.wht ?? journalWhtReviewFromCertificate(certificate);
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
  const wht = metadata.wht ?? journalWhtReviewFromCertificate(existing);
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
