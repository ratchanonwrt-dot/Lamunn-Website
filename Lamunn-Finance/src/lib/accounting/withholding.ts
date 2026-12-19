import { prisma } from "@lamunn/db-finance";
import type { AccWhtFormType } from "@lamunn/db-finance";

type WhtDocNoClient = Pick<typeof prisma, "accWhtCertificate">;
type WhtPayeeAddressClient = Pick<typeof prisma, "accPartner" | "accWhtCertificate">;

export async function resolveWhtPayeeAddress(certificate: {
  id: string;
  payeeName: string;
  payeeTaxId: string | null;
  payeeAddress: string | null;
  partner?: { address: string | null } | null;
}, db: WhtPayeeAddressClient = prisma): Promise<string> {
  const savedAddress = certificate.payeeAddress?.trim() || certificate.partner?.address?.trim();
  if (savedAddress) return savedAddress;

  const taxId = certificate.payeeTaxId?.replace(/\D/g, "") ?? "";
  const taxIds = [...new Set([certificate.payeeTaxId?.trim(), taxId].filter((value): value is string => Boolean(value)))];
  const identity = taxIds.length
    ? { taxId: { in: taxIds } }
    : { name: certificate.payeeName.trim() };

  const [matchingPartner, matchingCertificate] = await Promise.all([
    db.accPartner.findFirst({
      where: { ...identity, address: { not: null } },
      orderBy: { updatedAt: "desc" },
      select: { address: true },
    }),
    db.accWhtCertificate.findFirst({
      where: {
        id: { not: certificate.id },
        ...(taxIds.length ? { payeeTaxId: { in: taxIds } } : { payeeName: certificate.payeeName.trim() }),
        payeeAddress: { not: null },
      },
      orderBy: { updatedAt: "desc" },
      select: { payeeAddress: true },
    }),
  ]);

  // เอกสารเก่าหลายใบไม่มี partnerId จึงต้องเทียบตัวตนจากเลขผู้เสียภาษี และใช้เอกสารใบอื่นเป็นทางสำรองสุดท้าย
  return matchingPartner?.address?.trim() || matchingCertificate?.payeeAddress?.trim() || "-";
}

const WHT_SEPARATE_SEQUENCE_START = Date.UTC(2026, 11, 1);

/**
 * ก่อน ธ.ค. 2569 ใช้เลขชุดเดิมร่วมกันเพื่อไม่เปลี่ยนเอกสารย้อนหลัง
 * ตั้งแต่ ธ.ค. 2569 แยกเลขรันรายเดือนตามประเภท ภ.ง.ด.3 / ภ.ง.ด.53
 */
export function whtDocNoPrefix(payDate: Date, formType: AccWhtFormType): string {
  const be = (payDate.getUTCFullYear() + 543) % 100;
  const mm = String(payDate.getUTCMonth() + 1).padStart(2, "0");
  const period = `${String(be).padStart(2, "0")}${mm}`;
  if (payDate.getTime() < WHT_SEPARATE_SEQUENCE_START) return `WHT-${period}-`;
  return `WHT${formType === "PND3" ? "3" : "53"}-${period}-`;
}

/** เลขที่หนังสือรับรองรันต่อเนื่องต่อเดือนและต่อประเภท โดยนับเลขที่ยกเลิกไว้ด้วยเพื่อไม่ใช้เลขซ้ำ */
export async function nextWhtDocNo(payDate: Date, formType: AccWhtFormType, db: WhtDocNoClient = prisma): Promise<string> {
  const head = whtDocNoPrefix(payDate, formType);
  const last = await db.accWhtCertificate.findFirst({
    where: { docNo: { startsWith: head } },
    orderBy: { docNo: "desc" },
    select: { docNo: true },
  });
  const seq = last ? Number(last.docNo.slice(head.length)) + 1 : 1;
  return `${head}${String(seq).padStart(4, "0")}`;
}
