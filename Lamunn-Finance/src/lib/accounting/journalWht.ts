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
  const partnerId = String(source.partnerId ?? "").trim();
  if (!formType || !payDate || !incomeType || !Number.isFinite(ratePercent) || ratePercent <= 0 || ratePercent > 100) return null;
  return { formType, payDate, incomeType, ratePercent, ...(partnerId ? { partnerId } : {}), ...(Number.isSafeInteger(baseAmountSatang) && baseAmountSatang > 0 ? { baseAmountSatang } : {}) };
}

function readPendingWht(raw: unknown): JournalWhtTaxReview | null {
  if (!raw || typeof raw !== "object") return null;
  const source = raw as Partial<JournalWhtTaxReview>;
  const formType = source.formType === "PND3" || source.formType === "PND53" ? source.formType : null;
  if (!formType) return null;
  const payDate = String(source.payDate ?? "").trim();
  const incomeType = String(source.incomeType ?? "").trim().slice(0, 160);
  const ratePercent = Number(source.ratePercent);
  const baseAmountSatang = Number(source.baseAmountSatang);
  const partnerId = String(source.partnerId ?? "").trim();
  return {
    formType,
    payDate,
    incomeType,
    ratePercent: Number.isFinite(ratePercent) ? ratePercent : 0,
    ...(partnerId ? { partnerId } : {}),
    ...(Number.isSafeInteger(baseAmountSatang) && baseAmountSatang >= 0 ? { baseAmountSatang } : {}),
  };
}

function readWhtItems(raw: unknown): JournalWhtTaxReview[] {
  if (Array.isArray(raw)) return raw.map(readWht).filter((item): item is JournalWhtTaxReview => Boolean(item));
  if (!raw || typeof raw !== "object") return [];
  const source = raw as { whtItems?: unknown; wht?: unknown };
  if (Array.isArray(source.whtItems)) {
    const items = source.whtItems.map(readWht).filter((item): item is JournalWhtTaxReview => Boolean(item));
    if (items.length) return items;
  }
  const one = readWht(source.wht ?? raw);
  return one ? [one] : [];
}

/** เก็บค่าที่ผู้ใช้กรอกในแท็บ 4 แม้ PY ยังไม่พร้อม โดยทำความสะอาดรูปแบบเดียวกับตอนตรวจรายการจริง */
export function normalizeJournalWhtItems(raw: unknown): JournalWhtTaxReview[] {
  return readWhtItems(raw);
}

/** ร่างต้องเก็บบรรทัดที่ยังกรอกไม่ครบด้วย ไม่เช่นนั้นกดบันทึกร่างแล้วบรรทัดจะหาย */
export function normalizePendingJournalWhtItems(raw: unknown): JournalWhtTaxReview[] {
  const values = Array.isArray(raw)
    ? raw
    : raw && typeof raw === "object" && Array.isArray((raw as { pendingWhtItems?: unknown }).pendingWhtItems)
      ? (raw as { pendingWhtItems: unknown[] }).pendingWhtItems
      : raw
        ? [raw]
        : [];
  return values.map(readPendingWht).filter((item): item is JournalWhtTaxReview => Boolean(item));
}

export function parseJournalTaxMetadata(raw: unknown): JournalTaxMetadata {
  if (!raw || typeof raw !== "object") return {};
  const source = raw as { wht?: unknown; whtItems?: unknown; pendingWhtItems?: unknown; receivedWht?: unknown; claimPeriod?: unknown; invoiceDate?: unknown; invoiceDatesByDocNo?: unknown; inputVatBaseByLineId?: unknown };
  const claimPeriod = /^\d{4}-(0[1-9]|1[0-2])$/.test(String(source.claimPeriod ?? "")) ? String(source.claimPeriod) : null;
  const invoiceDate = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(String(source.invoiceDate ?? "")) ? String(source.invoiceDate) : null;
  const invoiceDatesByDocNo = source.invoiceDatesByDocNo && typeof source.invoiceDatesByDocNo === "object"
    ? Object.fromEntries(Object.entries(source.invoiceDatesByDocNo as Record<string, unknown>).filter(([key, value]) =>
      Boolean(key) && /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(String(value ?? "")),
    ).map(([key, value]) => [key, String(value)]))
    : {};
  const inputVatBaseByLineId = source.inputVatBaseByLineId && typeof source.inputVatBaseByLineId === "object"
    ? Object.fromEntries(Object.entries(source.inputVatBaseByLineId as Record<string, unknown>).filter(([key, value]) =>
      Boolean(key) && Number.isSafeInteger(Number(value)),
    ).map(([key, value]) => [key, Number(value)]))
    : {};
  const whtItems = readWhtItems(source);
  const pendingWhtItems = normalizePendingJournalWhtItems(source.pendingWhtItems);
  return {
    wht: whtItems[0] ?? null,
    ...(whtItems.length ? { whtItems } : {}),
    ...(pendingWhtItems.length ? { pendingWhtItems } : {}),
    receivedWht: readWht(source.receivedWht),
    ...(claimPeriod ? { claimPeriod } : {}),
    ...(invoiceDate ? { invoiceDate } : {}),
    ...(Object.keys(invoiceDatesByDocNo).length ? { invoiceDatesByDocNo } : {}),
    ...(Object.keys(inputVatBaseByLineId).length ? { inputVatBaseByLineId } : {}),
  };
}

export function journalWhtReviewFromCertificate(certificate: { formType: "PND3" | "PND53"; payDate: Date; incomeType: string; whtRate: number; baseAmount: Prisma.Decimal; partnerId?: string | null } | null | undefined) {
  return certificate ? {
    formType: certificate.formType,
    payDate: certificate.payDate.toISOString().slice(0, 10),
    incomeType: certificate.incomeType,
    ratePercent: certificate.whtRate * 100,
    ...(certificate.partnerId ? { partnerId: certificate.partnerId } : {}),
    baseAmountSatang: toSatang(certificate.baseAmount),
  } satisfies JournalWhtTaxReview : null;
}

function validateManyAmounts(lines: ValidationLine[], items: JournalWhtTaxReview[]) {
  const whtLines = lines.filter((line) => isWhtLiabilityAccount(line.account) && toSatang(line.credit) - toSatang(line.debit) > 0);
  const withheld = whtLines.reduce((sum, line) => sum + toSatang(line.credit) - toSatang(line.debit), 0);
  if (withheld <= 0) return { metadata: {} as JournalTaxMetadata, base: 0, withheld: 0, itemAmounts: [] as number[] };
  if (items.length === 0) throw new JournalWhtError("กรอกรายการภาษีหัก ณ ที่จ่ายให้ครบ");
  const unmatchedLines = [...whtLines];
  const itemAmounts = items.map((item) => {
    const base = Number(item.baseAmountSatang) || 0;
    if (base <= 0) throw new JournalWhtError("กรอกฐานภาษีของรายการหัก ณ ที่จ่ายให้ครบ");
    const expected = withholdingFromPercent(base, item.ratePercent).amount;
    const requiredAccounts = item.formType === "PND53" ? [SYSTEM_ACCOUNTS.WHT_PND53_PAYABLE] : [...PND3_ACCOUNT_CODES];
    const matchedLineIndex = unmatchedLines.findIndex((line) =>
      requiredAccounts.includes(line.account?.code ?? "")
      && (!item.partnerId || line.partnerId === item.partnerId)
      && toSatang(line.credit) - toSatang(line.debit) === expected,
    );
    if (matchedLineIndex < 0) throw new JournalWhtError(`ยอดหักของซัพพลายเออร์แต่ละรายการต้องตรงกับฐานและอัตราภาษี — ควรเป็น ${toBaht(expected).toLocaleString("th-TH", { minimumFractionDigits: 2 })} บาท`);
    unmatchedLines.splice(matchedLineIndex, 1);
    return expected;
  });
  const expectedTotal = itemAmounts.reduce((sum, amount) => sum + amount, 0);
  if (expectedTotal !== withheld) throw new JournalWhtError("ยอดภาษีหัก ณ ที่จ่ายรวมในบัญชีไม่ตรงกับรายการในแท็บ 4");
  return { metadata: { wht: items[0], whtItems: items }, base: items.reduce((sum, item) => sum + (item.baseAmountSatang ?? 0), 0), withheld, itemAmounts };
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
  const items = readWhtItems(raw);
  const enrichedLines = lines.map((line) => ({ ...line, account: accountById.get(line.accountId) }));
  const result = items.length > 1 ? validateManyAmounts(enrichedLines, items) : validateAmounts(enrichedLines, items[0] ?? null);
  if (result.withheld > 0) {
    for (const item of items.length ? items : [null]) {
      const partnerId = item?.partnerId ?? lines.find((line) => line.partnerId)?.partnerId;
      const partner = partnerId ? await prisma.accPartner.findUnique({ where: { id: partnerId }, select: { address: true, branchTag: true } }) : null;
      validatePartner(item, partner);
    }
  }
  return result;
}

export async function assertJournalWhtEntryReady(entryId: string) {
  const [entry, certificates] = await Promise.all([
    prisma.accJournalEntry.findUnique({
      where: { id: entryId },
      include: { lines: { include: { account: { select: { code: true, type: true, vatRole: true } }, partner: { select: { address: true, branchTag: true } } } } },
    }),
    prisma.accWhtCertificate.findMany({ where: { entryId, voided: false }, orderBy: { createdAt: "asc" } }),
  ]);
  if (!entry) throw new JournalWhtError("ไม่พบใบสำคัญนี้");
  const metadata = parseJournalTaxMetadata(entry.taxMetadata);
  const items = metadata.whtItems?.length
    ? metadata.whtItems
    : certificates.length
      ? certificates.map((certificate) => journalWhtReviewFromCertificate(certificate)!).filter(Boolean)
      : [inferJournalWhtReview(entry)].filter((item): item is JournalWhtTaxReview => Boolean(item));
  return validateJournalWhtDraft(items, entry.lines.map((line) => ({ ...line, debit: Number(line.debit), credit: Number(line.credit) })));
}

export async function syncJournalWhtCertificate(entryId: string, userId?: string | null) {
  const entry = await prisma.accJournalEntry.findUnique({
    where: { id: entryId },
    include: { lines: { include: { account: true, partner: true } } },
  });
  if (!entry) throw new JournalWhtError("ไม่พบใบสำคัญนี้");
  const existing = await prisma.accWhtCertificate.findMany({ where: { entryId }, orderBy: { createdAt: "asc" } });
  if (entry.status !== "POSTED") {
    for (const certificate of existing) if (!certificate.voided) await prisma.accWhtCertificate.update({ where: { id: certificate.id }, data: { voided: true } });
    return;
  }
  const metadata = parseJournalTaxMetadata(entry.taxMetadata);
  const items = metadata.whtItems?.length
    ? metadata.whtItems
    : metadata.wht
      ? [metadata.wht]
      : existing.filter((certificate) => !certificate.voided).map((certificate) => journalWhtReviewFromCertificate(certificate)!).filter(Boolean);
  const fallback = items.length ? items : [inferJournalWhtReview(entry)].filter((item): item is JournalWhtTaxReview => Boolean(item));
  const result = await validateJournalWhtDraft(fallback, entry.lines.map((line) => ({ ...line, debit: Number(line.debit), credit: Number(line.credit) })));
  if (fallback.length === 0 || result.withheld <= 0) {
    for (const certificate of existing) if (!certificate.voided) await prisma.accWhtCertificate.update({ where: { id: certificate.id }, data: { voided: true } });
    return;
  }
  // ใบที่ยกเลิกต้องคงเลขเดิมไว้ตรวจย้อนหลังและห้ามนำกลับมาใช้ซ้ำ
  const unused = new Map(existing.filter((certificate) => !certificate.voided).map((certificate) => [certificate.id, certificate]));
  for (const item of fallback) {
    const partner = item.partnerId
      ? entry.lines.find((line) => line.partnerId === item.partnerId)?.partner ?? await prisma.accPartner.findUnique({ where: { id: item.partnerId } })
      : entry.lines.find((line) => line.partner)?.partner;
    validatePartner(item, partner ?? null);
    if (!partner) throw new JournalWhtError("กรุณาเลือกซัพพลายเออร์ของรายการภาษีหัก ณ ที่จ่าย");
    const base = item.baseAmountSatang ?? 0;
    const amount = withholdingFromPercent(base, item.ratePercent).amount;
    const data = {
      payDate: parseDateOnly(item.payDate), formType: item.formType, partnerId: partner.id,
      payeeName: partner.name, payeeTaxId: partner.taxId, payeeAddress: partner.address,
      payeeBranchTag: item.formType === "PND53" ? partner.branchTag : null,
      incomeType: item.incomeType, baseAmount: toBaht(base), whtRate: item.ratePercent / 100,
      whtAmount: toBaht(amount), entryId, voided: false, createdBy: userId ?? entry.createdBy,
    } satisfies Omit<Prisma.AccWhtCertificateUncheckedCreateInput, "docNo">;
    const matched = [...unused.values()].find((certificate) => certificate.partnerId === partner.id && certificate.formType === item.formType)
      ?? unused.values().next().value;
    if (matched) {
      await prisma.accWhtCertificate.update({ where: { id: matched.id }, data });
      unused.delete(matched.id);
      continue;
    }
    const reusable = await prisma.accWhtCertificate.findMany({
      where: { entryId: null, voided: false, formType: data.formType, payDate: data.payDate, partnerId: data.partnerId, baseAmount: data.baseAmount, whtAmount: data.whtAmount },
      select: { id: true }, take: 2,
    });
    if (reusable.length === 1) await prisma.accWhtCertificate.update({ where: { id: reusable[0].id }, data });
    else await prisma.accWhtCertificate.create({ data: { ...data, docNo: await nextWhtDocNo(data.payDate, data.formType) } });
  }
  for (const certificate of unused.values()) if (!certificate.voided) await prisma.accWhtCertificate.update({ where: { id: certificate.id }, data: { voided: true } });
}
