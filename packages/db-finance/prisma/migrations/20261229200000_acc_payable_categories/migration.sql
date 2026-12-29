-- CreateTable
CREATE TABLE "acc_payable_categories" (
    "key" TEXT NOT NULL,
    "groupKey" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "seq" INTEGER NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "acc_payable_categories_pkey" PRIMARY KEY ("key")
);

-- หมวดเดิมที่เคยอยู่ในโค้ด รหัสต้องเหมือนเดิมเพราะบิลเก่าเก็บรหัสนี้ไว้
INSERT INTO "acc_payable_categories" ("key", "groupKey", "label", "seq", "updatedAt") VALUES
('cogs.ingredient', 'cogs', 'ค่าวัตถุดิบ', 1, CURRENT_TIMESTAMP),
('cogs.packaging', 'cogs', 'ค่าบรรจุภัณฑ์ (กล่อง ถุง สติกเกอร์)', 2, CURRENT_TIMESTAMP),
('cogs.freight', 'cogs', 'ค่าขนส่งวัตถุดิบเข้าสาขา', 3, CURRENT_TIMESTAMP),
('cogs.waste', 'cogs', 'ของเสีย / ของหมดอายุ / สต๊อกหาย', 4, CURRENT_TIMESTAMP),
('branch.rent', 'branch', 'ค่าเช่า / GP ห้าง / ค่าส่วนกลาง', 5, CURRENT_TIMESTAMP),
('branch.utility', 'branch', 'Utility (น้ำ ไฟ เน็ต แก๊ส)', 6, CURRENT_TIMESTAMP),
('branch.wage', 'branch', 'เงินเดือนพนักงานหน้าร้าน, OT, Part-time', 7, CURRENT_TIMESTAMP),
('branch.delivery', 'branch', 'ค่าคอมมิชชั่น Delivery (Grab, LINE MAN)', 8, CURRENT_TIMESTAMP),
('branch.payment-fee', 'branch', 'ค่าธรรมเนียมรับชำระเงิน (บัตร, QR, EDC)', 9, CURRENT_TIMESTAMP),
('branch.supplies', 'branch', 'ของใช้สิ้นเปลือง / อุปกรณ์ทำความสะอาด', 10, CURRENT_TIMESTAMP),
('branch.repair', 'branch', 'ค่าซ่อมบำรุง', 11, CURRENT_TIMESTAMP),
('marketing.ads', 'marketing', 'ค่าโฆษณา (Ads)', 12, CURRENT_TIMESTAMP),
('marketing.kol', 'marketing', 'KOL / Influencer', 13, CURRENT_TIMESTAMP),
('marketing.production', 'marketing', 'ค่าผลิตสื่อ / ถ่ายทำ / ป้าย', 14, CURRENT_TIMESTAMP),
('marketing.promotion', 'marketing', 'โปรโมชั่น / ส่วนลด / ของแจก', 15, CURRENT_TIMESTAMP),
('hq.salary', 'hq', 'เงินเดือนทีมออฟฟิศและผู้บริหาร', 16, CURRENT_TIMESTAMP),
('hq.welfare', 'hq', 'ประกันสังคม / สวัสดิการ / โบนัส', 17, CURRENT_TIMESTAMP),
('hq.recruit', 'hq', 'ค่าสรรหาและเทรนพนักงาน', 18, CURRENT_TIMESTAMP),
('hq.professional', 'hq', 'ค่าทำบัญชี / สอบบัญชี / กฎหมาย', 19, CURRENT_TIMESTAMP),
('hq.software', 'hq', 'Software / ระบบ POS', 20, CURRENT_TIMESTAMP),
('hq.rent', 'hq', 'ค่าเช่าออฟฟิศ / โกดัง / บ้านพักพนักงาน', 21, CURRENT_TIMESTAMP),
('hq.travel', 'hq', 'ค่าเดินทาง / น้ำมัน / ที่พัก', 22, CURRENT_TIMESTAMP),
('hq.insurance', 'hq', 'ประกันภัย / ใบอนุญาต / เครื่องหมายการค้า', 23, CURRENT_TIMESTAMP),
('separate.capex', 'separate', 'เงินลงทุน (CAPEX) ตกแต่งร้าน เครื่องจักร อุปกรณ์สาขาใหม่', 24, CURRENT_TIMESTAMP),
('separate.deposit', 'separate', 'เงินมัดจำ / เงินประกันพื้นที่', 25, CURRENT_TIMESTAMP),
('separate.interest-tax', 'separate', 'ดอกเบี้ยเงินกู้ / ภาษีเงินได้นิติบุคคล / ภาษีป้าย', 26, CURRENT_TIMESTAMP),
('separate.owner', 'separate', 'เงินที่เจ้าของเบิกใช้ส่วนตัว', 27, CURRENT_TIMESTAMP);
