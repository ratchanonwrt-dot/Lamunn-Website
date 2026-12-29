import { prisma, type Prisma } from "@lamunn/db-finance";
import { applyGpRateHistories } from "@/lib/gpRateHistory";
import { computeRent } from "@/lib/rentCalc";
import { toSatang } from "../money";
import { normalizeAddress, shiftMonth, todayTH } from "./logic";
import { linkMallStores, loadPartners, partnerFor, partnersOf } from "./partners";
import { compareRent, findBranch, isRentKind, RENT_CATEGORY, type RentBasis, type RentCheck, type RentKind } from "./rentLogic";

/** เงื่อนไขเดียวกับ isRentBill แต่ใช้กรองในฐานข้อมูล */
const RENT_WHERE: Prisma.AccPayableWhereInput = {
  isAdvance: false,
  OR: [{ category: RENT_CATEGORY }, { items: { some: { category: RENT_CATEGORY } } }],
};

type Db = Prisma.TransactionClient;
export type RentBill = Prisma.AccPayableGetPayload<{ include: { items: true } }>;
const APPROVED: Prisma.AccPayableWhereInput["status"] = { in: ["APPROVED", "IN_ROUND", "SENT", "UNMATCHED", "PAID"] };

/** บิลค่าเช่ามักรวมค่าน้ำไฟและค่าส่วนกลางมาด้วย ถ้าแยกไว้แล้วเทียบเฉพาะส่วนที่เป็นค่าเช่า */
export const rentPart = (bill: RentBill) =>
  bill.items.length ? bill.items.filter((i) => i.category === RENT_CATEGORY && !i.rentExtra).reduce((sum, i) => sum + toSatang(i.amount), 0) : toSatang(bill.amount);

/** เทียบบิลค่าเช่ากับยอดที่คำนวณจาก POS ด้วยสูตรเดียวกับหน้า "ค่าเช่า" (อ่านอย่างเดียว)
 * รับ db เพื่อให้ตรวจซ้ำใน transaction ตอนอนุมัติได้โดยไม่แย่งการเชื่อมต่อฐานข้อมูล */
export async function checkRents(bills: RentBill[], db: Db = prisma): Promise<Map<string, RentCheck>> {
  const checks = new Map<string, RentCheck>();
  if (bills.length === 0) return checks;
  const branches = await db.branch.findMany({ include: { rentConfig: true, creditTermConfig: { select: { mallLegalName: true } } } });
  const learned = bills.some((b) => !b.rentBranchId)
    ? await db.accPayable.findMany({
        where: { payeeKey: { in: bills.map((b) => b.payeeKey) }, rentBranchId: { not: null }, payeeAddress: { not: null }, status: APPROVED },
        select: { payeeKey: true, payeeAddress: true, rentBranchId: true },
        orderBy: { approvedAt: "desc" },
        take: 200,
      })
    : [];

  const partners = bills.some((b) => !b.rentBranchId) ? await loadPartners(db) : [];
  const mallStores = linkMallStores(partners, branches);

  const targets = bills.map((bill) => {
    const partner = partnerFor(partnersOf(partners, bill.payeeKey, bill.payeeTaxId), bill.payeeAddress);
    const linked = partner ? branches.filter((b) => partner.storeIds.includes(b.id) || mallStores.get(partner.id)?.includes(b.id)) : [];
    const address = normalizeAddress(bill.payeeAddress);
    const before = address && learned.find((l) => l.payeeKey === bill.payeeKey && normalizeAddress(l.payeeAddress) === address);
    const branch =
      branches.find((b) => b.id === bill.rentBranchId) ??
      findBranch(linked, bill.purpose) ??
      findBranch(branches, bill.purpose) ??
      findBranch(branches, bill.payeeAddress) ??
      (before ? branches.find((b) => b.id === before.rentBranchId) : undefined) ??
      // บิลไม่บอกสาขา แต่คู่ค้ารายนี้ผูกกับสาขาเราแค่สาขาเดียว
      (linked.length === 1 ? linked[0] : null);
    const config = branch?.rentConfig;
    const kindBlocked = !branch
      ? "เลือกสาขาก่อน"
      : branch.type === "CREDIT_TERM"
        ? "สาขา Credit Term เทียบเฉพาะส่วนที่ไม่ถึง Minimum อยู่แล้ว"
        : config?.rentType === "GP" && (config.minAmount ?? 0) > 0
          ? null
          : "สาขานี้ยังไม่ได้ตั้ง Minimum ในหน้าตั้งค่าสาขา/ค่าเช่า";
    // เลือกไว้แล้วค่อยเปลี่ยนสาขาเป็นที่ไม่มี Minimum ให้กลับไปเทียบทั้งเดือน
    const kind: RentKind = !kindBlocked && isRentKind(bill.rentKind) ? bill.rentKind : "FULL";
    // ค่าเช่าจาก GP เก็บย้อนหลังหนึ่งเดือนเพราะต้องรอปิดยอดขาย ส่วนค่าเช่าคงที่และ Minimum เก็บของเดือนในบิล
    const billed = (bill.invoiceDate?.toISOString().slice(0, 10) ?? todayTH(bill.createdAt)).slice(0, 7);
    const month = bill.rentMonth ?? (config?.rentType === "FIX_RATE" || kind === "MINIMUM" ? billed : shiftMonth(billed, -1));
    const guessed: RentCheck["guessed"] = [];
    if (branch && !bill.rentBranchId) guessed.push("branch");
    if (!bill.rentMonth) guessed.push("month");
    return { bill, branch, month, kind, kindBlocked, guessed };
  });

  const bases = new Map<string, RentBasis | string>();
  for (const month of Array.from(new Set(targets.map((t) => t.month)))) {
    const inMonth = targets.filter((t) => t.month === month && t.branch).map((t) => ({ ...t.branch!, billId: t.bill.id, kind: t.kind }));
    if (inMonth.length === 0) continue;
    const [year, number] = month.split("-").map(Number);
    const [sales, histories, payments] = await Promise.all([
      db.dailySales.groupBy({
        by: ["branchId"],
        where: { branchId: { in: inMonth.map((b) => b.id) }, date: { gte: new Date(`${month}-01T00:00:00Z`), lt: new Date(`${shiftMonth(month, 1)}-01T00:00:00Z`) } },
        _sum: { cashPos: true, transfer: true, cashTransferCombined: true, grab: true, lineman: true },
        _max: { date: true },
      }),
      db.gpRateHistory.findMany({
        where: { OR: [{ effectiveYear: { lt: year } }, { effectiveYear: year, effectiveMonth: { lte: number } }] },
        orderBy: [{ effectiveYear: "asc" }, { effectiveMonth: "asc" }],
      }),
      db.rentPayment.findMany({ where: { year, month: number, minimumPaid: true }, select: { branchId: true } }),
    ]);
    const rates = applyGpRateHistories(new Map(inMonth.filter((b) => b.rentConfig).map((b) => [b.id, b.rentConfig!])), histories);
    for (const branch of inMonth) {
      const config = branch.rentConfig;
      const sold = sales.find((s) => s.branchId === branch.id);
      const creditTerm = branch.type === "CREDIT_TERM";
      const storefront = creditTerm ? sold?._sum.cashTransferCombined ?? 0 : (sold?._sum.cashPos ?? 0) + (sold?._sum.transfer ?? 0);
      const delivery = (sold?._sum.grab ?? 0) + (sold?._sum.lineman ?? 0);
      const key = branch.billId;
      // ค่าเช่าคงที่และบิล Minimum ไม่ขึ้นกับยอดขาย และมักเก็บล่วงหน้าก่อนมียอดขาย
      const needsSales = config?.rentType !== "FIX_RATE" && branch.kind !== "MINIMUM";
      if (!config) bases.set(key, "สาขานี้ยังไม่ได้ตั้งค่าเช่าในหน้าตั้งค่า");
      else if (needsSales && storefront + delivery <= 0) bases.set(key, "ไม่มียอดขายของสาขานี้ในเดือนที่เลือก");
      else {
        const rent = computeRent({ ...config, ...rates.get(branch.id) }, storefront, delivery);
        if (rent.rentAmount <= 0 && branch.kind !== "MINIMUM") bases.set(key, "สาขานี้ยังไม่ได้ตั้ง GP% หรือค่าเช่าคงที่");
        else
          bases.set(key, {
            fixed: config.rentType === "FIX_RATE",
            creditTerm,
            storefrontSatang: Math.round(storefront * 100),
            deliverySatang: Math.round(delivery * 100),
            rentSatang: Math.round(rent.rentAmount * 100),
            gpSatang: Math.round(rent.gpAmount * 100),
            minimumSatang: config.rentType === "FIX_RATE" ? 0 : Math.round((config.minAmount ?? 0) * 100),
            minimumApplied: rent.minimumApplied,
            minimumPaid: payments.some((p) => p.branchId === branch.id),
            salesThrough: sold?._max.date?.toISOString().slice(0, 10) ?? `${month}-01`,
          });
      }
    }
  }

  const branchIds = targets.flatMap((t) => (t.branch ? [t.branch.id] : []));
  const approved = branchIds.length
    ? await db.accPayable.findMany({ where: { rentBranchId: { in: branchIds }, rentMonth: { in: targets.map((t) => t.month) }, status: APPROVED, ...RENT_WHERE }, include: { items: true } })
    : [];

  for (const { bill, branch, month, kind, kindBlocked, guessed } of targets) {
    const base = { branchId: branch?.id ?? null, branchName: branch?.name ?? null, month, kind, kindBlocked, guessed, billSatang: rentPart(bill) };
    const basis = branch ? bases.get(bill.id)! : "ยังไม่รู้ว่าเป็นบิลของสาขาไหน เลือกสาขาก่อน";
    if (typeof basis === "string") {
      checks.set(bill.id, { ...base, state: "unknown", expectedSatang: null, diffSatang: null, basis: [], hints: [basis] });
      continue;
    }
    const others = approved.filter((a) => a.id !== bill.id && a.rentBranchId === branch!.id && a.rentMonth === month);
    const total = (list: RentBill[]) => list.reduce((sum, a) => sum + rentPart(a), 0);
    checks.set(bill.id, { ...base, ...compareRent(base.billSatang, basis, total(others), month, kind, total(others.filter((a) => a.rentKind === "EXCESS"))) });
  }
  return checks;
}
