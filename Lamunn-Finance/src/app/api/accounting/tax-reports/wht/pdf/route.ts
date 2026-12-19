import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@lamunn/db-finance";
import type { AccWhtFormType } from "@lamunn/db-finance";
import { requireSectionApi } from "@/lib/permissions";
import { getAllSettings } from "@/lib/settings";
import { buildWhtReport } from "@/lib/accounting/taxReports";
import { resolveReportPeriod } from "@/lib/accounting/reportPeriod";
import { renderWhtCertificatesPdf, whtCertificatesPdfFilename, type WhtCertificatePdfItem } from "@/lib/accounting/whtCertificatesPdf";
import { thaiMonthLabel } from "@/lib/format";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const staff = await requireSectionApi("ACCOUNTING", "view");
  if (!staff) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  const period = resolveReportPeriod(Object.fromEntries(req.nextUrl.searchParams.entries()));
  const { year, month, start, end } = period;

  const formType = req.nextUrl.searchParams.get("formType") as AccWhtFormType;
  if (formType !== "PND3" && formType !== "PND53") {
    return NextResponse.json({ error: "ประเภทแบบไม่ถูกต้อง" }, { status: 400 });
  }

  const [settings, report] = await Promise.all([getAllSettings(), buildWhtReport(start, end, formType)]);
  const activeRows = report.rows.filter((row) => !row.voided);
  if (activeRows.length === 0) {
    return NextResponse.json({ error: `ไม่มีหนังสือรับรอง 50 ทวิ ${formType === "PND3" ? "ภ.ง.ด.3" : "ภ.ง.ด.53"} ในงวดที่เลือก` }, { status: 404 });
  }

  const certificateMeta = await prisma.accWhtCertificate.findMany({
    where: { id: { in: activeRows.map((row) => row.id) } },
    select: { id: true, createdBy: true, createdAt: true, entryId: true },
  });
  const entryIds = [...new Set(certificateMeta.flatMap((certificate) => certificate.entryId ? [certificate.entryId] : []))];
  const entries = entryIds.length ? await prisma.accJournalEntry.findMany({
    where: { id: { in: entryIds } },
    select: { id: true, status: true, createdBy: true, postedAt: true },
  }) : [];
  const entryById = new Map(entries.map((entry) => [entry.id, entry]));
  const signingContexts = certificateMeta.map((certificate) => {
    const entry = certificate.entryId ? entryById.get(certificate.entryId) : null;
    return {
      certificateId: certificate.id,
      staffId: entry?.createdBy ?? certificate.createdBy,
      signedAt: entry?.postedAt ?? certificate.createdAt,
      canSign: !entry || entry.status === "POSTED",
    };
  });
  const staffIds = [...new Set(signingContexts.map((context) => context.staffId).filter((id): id is string => Boolean(id)))];
  const [staffUsers, staffSignatures] = staffIds.length ? await Promise.all([
    prisma.staffUser.findMany({ where: { id: { in: staffIds } }, select: { id: true, name: true } }),
    prisma.accStaffSignature.findMany({
      where: { staffId: { in: staffIds } },
      orderBy: { createdAt: "desc" },
      select: { staffId: true, processedImageData: true, createdAt: true, isActive: true },
    }),
  ]) : [[], []];
  const staffNameById = new Map(staffUsers.map((staff) => [staff.id, staff.name]));
  const signaturesByStaff = new Map<string, typeof staffSignatures>();
  for (const signature of staffSignatures) {
    const list = signaturesByStaff.get(signature.staffId) ?? [];
    list.push(signature);
    signaturesByStaff.set(signature.staffId, list);
  }
  const signingByCertificate = new Map(signingContexts.map((context) => {
    const signatures = context.staffId ? signaturesByStaff.get(context.staffId) ?? [] : [];
    const signature = signatures.find((item) => item.createdAt <= context.signedAt) ?? signatures.find((item) => item.isActive);
    return [context.certificateId, context.canSign && context.staffId && signature ? {
      signerName: staffNameById.get(context.staffId) ?? null,
      signatureImage: signature.processedImageData,
    } : null] as const;
  }));
  const periodLabel = period.mode === "month" ? `สำหรับเดือน ${thaiMonthLabel(year, month - 1)}` : period.label;
  const periodKey = period.mode === "month"
    ? `${year}-${String(month).padStart(2, "0")}`
    : period.mode === "all"
      ? "all"
      : `${period.fromText}-to-${period.toText}`;
  const items: WhtCertificatePdfItem[] = activeRows.map((row) => ({
    ...row,
    formType,
    signerName: signingByCertificate.get(row.id)?.signerName,
    signatureImage: signingByCertificate.get(row.id)?.signatureImage,
  }));
  const buffer = await renderWhtCertificatesPdf(items, {
    companyName: settings.companyName,
    formType,
    periodLabel,
  });

  return new NextResponse(new Uint8Array(buffer), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="${whtCertificatesPdfFilename(formType, periodKey)}"`,
      "Cache-Control": "no-store",
    },
  });
}
