/** แปลง statement PDF เป็นข้อความในเบราว์เซอร์ก่อนส่ง ด้วยสองเหตุผล:
 * e-Statement ของธนาคารไทยติดรหัสผ่าน (รหัสจึงไม่ต้องออกจากเครื่องผู้ใช้) และข้อความแบ่งอ่านทีละหน้าได้เร็วกว่า */
export type PreparedStatement = { kind: "ready"; file: File } | { kind: "password"; wrong: boolean };

interface TextPiece {
  str: string;
  transform: number[];
  width: number;
}

/** วางคำตามตำแหน่งบนหน้า เพื่อให้คอลัมน์ฝาก/ถอนไม่ปนกัน */
function layoutPage(pieces: TextPiece[]): string {
  const rows: { y: number; items: TextPiece[] }[] = [];
  for (const piece of pieces) {
    if (!piece.str.trim()) continue;
    const y = piece.transform[5];
    const row = rows.find((r) => Math.abs(r.y - y) <= 3);
    if (row) row.items.push(piece);
    else rows.push({ y, items: [piece] });
  }
  return rows
    .sort((a, b) => b.y - a.y)
    .map((row) =>
      row.items
        .sort((a, b) => a.transform[4] - b.transform[4])
        .reduce((line, item, index, all) => {
          const previous = all[index - 1];
          const gap = previous ? item.transform[4] - (previous.transform[4] + previous.width) : 0;
          // คำที่ติดกันบนหน้าต้องต่อกันสนิท ไม่งั้นสระไทยและตัวเลขจะขาดเป็นท่อน
          if (previous && gap < 1.5) return line + item.str;
          return line.padEnd(Math.max(Math.round(item.transform[4] / 5), previous ? line.length + 1 : 0)) + item.str;
        }, "")
    )
    .join("\n");
}

export async function prepareStatement(file: File, password: string): Promise<PreparedStatement> {
  const data = new Uint8Array(await file.arrayBuffer());
  const isPdf = new TextDecoder("latin1").decode(data.subarray(0, 1024)).includes("%PDF-");
  if (!isPdf) return { kind: "ready", file };
  try {
    const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
    // แบบเดียวกับ PlatformBankReconciliation: โหลดเฉพาะโปรแกรมอ่านจาก CDN เอกสารไม่ถูกส่งออกไป
    pdfjs.GlobalWorkerOptions.workerSrc = "https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/legacy/build/pdf.worker.min.mjs";
    const document = await pdfjs.getDocument({ data, password: password || undefined }).promise;
    const pages: string[] = [];
    for (let number = 1; number <= document.numPages; number += 1) {
      const content = await (await document.getPage(number)).getTextContent();
      pages.push(layoutPage(content.items.filter((item): item is typeof item & TextPiece => "str" in item)));
    }
    const text = pages.join("\n\f\n");
    // ไฟล์สแกนไม่มีข้อความให้ดึง ส่งไฟล์เดิมให้ AI อ่านจากภาพแทน
    if ((text.match(/\d\.\d{2}(?!\d)/g) ?? []).length < 3) {
      if (password) throw new Error("ไฟล์นี้เป็นภาพสแกนและติดรหัส กรุณาถ่ายภาพหน้าจอแล้วอัปโหลดเป็นรูป");
      return { kind: "ready", file };
    }
    return { kind: "ready", file: new File([text], `${file.name}.txt`, { type: "text/plain" }) };
  } catch (error) {
    if ((error as { name?: string })?.name === "PasswordException") return { kind: "password", wrong: Boolean(password) };
    if (password) throw error;
    return { kind: "ready", file };
  }
}
