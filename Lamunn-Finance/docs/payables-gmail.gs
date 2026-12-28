/**
 * ดึงไฟล์ PDF จาก Gmail ทุกวัน 8 โมงเช้า ส่งเข้า Lamunn Finance → รายการต้องชำระ
 *
 * วางที่ https://script.google.com ด้วยบัญชี Gmail ที่รับบิล แล้ว
 *   1. Project Settings → ติ๊ก Show "appsscript.json" แล้วใส่ oauthScopes ตาม payables-gmail.appsscript.json
 *   2. Project Settings → Script Properties
 *        ENDPOINT = https://<โดเมน Lamunn Finance>/api/external/payables/email
 *        QUERY    = (ไม่บังคับ) คำค้น Gmail ที่ได้เฉพาะใบแจ้งหนี้ จะได้ไม่ส่งไฟล์แนบที่ไม่เกี่ยวออกไป
 *   3. Run ฟังก์ชัน showClientId แล้วนำรหัสไปใส่ PAYABLE_GMAIL_CLIENT_ID ใน Vercel
 *   4. Run ฟังก์ชัน install หนึ่งครั้ง (จากนั้นทำงานเองทุกวันประมาณ 8 โมงเช้า)
 * ไม่มีรหัสลับ: Google ออกบัตรประจำตัวให้สคริปต์ แล้วเว็บตรวจว่าเป็นบัญชีและสคริปต์นี้จริง
 * ถ้าบิลเยอะหรือ AI อ่านไม่สำเร็จ จะทำต่อเองทุก 5 นาทีจนครบ ไม่ค้างถึงพรุ่งนี้
 */
var MAX_BYTES = 20 * 1024 * 1024;
var PART_BYTES = 3 * 1024 * 1024; // Vercel รับคำขอได้ไม่เกิน 4.5 MB และ base64 ใหญ่ขึ้นราว 1 ใน 3 จึงหั่นส่ง

var LOOKBACK_DAYS = 7; // เผื่อสคริปต์หยุดไปหลายวัน บิลจะไม่หลุด ไฟล์ที่ส่งแล้วไม่ถูกส่งซ้ำ
var MAX_ROUNDS = 10;

function showClientId() {
  var claims = Utilities.newBlob(Utilities.base64DecodeWebSafe(ScriptApp.getIdentityToken().split(".")[1])).getDataAsString();
  console.log("PAYABLE_GMAIL_CLIENT_ID = " + JSON.parse(claims).aud);
}

function install() {
  clearTriggers_("sendBills");
  clearTriggers_("continueBills");
  ScriptApp.newTrigger("sendBills").timeBased().atHour(8).nearMinute(0).everyDays(1).inTimezone("Asia/Bangkok").create();
  sendBills();
}

/** รอบ 8 โมงเช้า */
function sendBills() {
  run_(1);
}

/** ทำต่อจากรอบก่อนหน้าในเช้าเดียวกัน */
function continueBills() {
  run_(Number(PropertiesService.getScriptProperties().getProperty("round") || 1) + 1);
}

function run_(round) {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(1000)) return;
  var props = PropertiesService.getScriptProperties();
  var finished = false;
  try {
    clearTriggers_("continueBills"); // Google จำกัดจำนวน trigger ต่อสคริปต์
    props.setProperty("round", String(round));
    var sentAll = sendAll_(props, Date.now());
    var status = post_(props, { ping: true }); // ให้ระบบอ่านไฟล์ที่ AI อ่านไม่สำเร็จใหม่
    finished = sentAll && status !== null && status.waiting === 0;
  } finally {
    if (!finished && round < MAX_ROUNDS) ScriptApp.newTrigger("continueBills").timeBased().after(5 * 60 * 1000).create();
    cleanup_(props);
    lock.releaseLock();
  }
  // ให้ Google ส่งอีเมลแจ้งเจ้าของสคริปต์ ไม่งั้นไม่มีใครรู้ว่าบิลไม่เข้า
  if (!finished && round >= MAX_ROUNDS) throw new Error("ส่งบิลเข้า Lamunn Finance ไม่สำเร็จ จะลองใหม่พรุ่งนี้ 8 โมง");
}

/** คืน true เมื่อส่งครบทุกฉบับ */
function sendAll_(props, started) {
  var query = "has:attachment filename:pdf newer_than:" + LOOKBACK_DAYS + "d " + (props.getProperty("QUERY") || "");
  var oldest = started - LOOKBACK_DAYS * 86400000;
  var self = Session.getEffectiveUser().getEmail().toLowerCase();
  var ok = true;
  for (var start = 0; ; start += 50) {
    var threads = GmailApp.search(query, start, 50);
    for (var i = 0; i < threads.length; i++) {
      var messages = threads[i].getMessages();
      for (var m = 0; m < messages.length; m++) {
        // Gmail คืนมาทั้งบทสนทนา ถ้าไม่กันไว้ บิลเก่าจะถูกส่งใหม่เมื่อมีคนตอบเมลเดิม
        if (messages[m].getDate().getTime() < oldest) continue;
        // เมลที่เราส่งต่อหรือตอบเองมีบิลใบเดิมแนบไปด้วย ถ้าส่งเข้าไปจะได้บิลซ้ำ
        if (messages[m].getFrom().toLowerCase().indexOf(self) !== -1) continue;
        var key = "sent:" + messages[m].getId();
        if (props.getProperty(key)) continue;
        // Google ให้ทำงานครั้งละ 6 นาที ที่เหลือไว้ทำต่อรอบหน้า
        if (Date.now() - started > 4 * 60 * 1000) return false;
        if (sendMessage_(props, messages[m])) props.setProperty(key, String(Date.now()));
        else ok = false;
      }
    }
    if (threads.length < 50) return ok;
  }
}

function clearTriggers_(name) {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === name) ScriptApp.deleteTrigger(t);
  });
}

function sendMessage_(props, message) {
  var ok = true;
  message.getAttachments({ includeInlineImages: false }).forEach(function (file, index) {
    if (!/\.pdf$/i.test(file.getName())) return;
    var tooLarge = file.getSize() > MAX_BYTES;
    var bytes = tooLarge ? [] : file.getBytes();
    var total = Math.max(1, Math.ceil(bytes.length / PART_BYTES));
    for (var position = 0; position < total; position++) {
      var sent = post_(props, {
        messageId: message.getId(),
        index: index,
        from: message.getFrom().slice(0, 500),
        subject: message.getSubject().slice(0, 1000),
        fileName: file.getName().slice(0, 500),
        data: Utilities.base64Encode(bytes.slice(position * PART_BYTES, (position + 1) * PART_BYTES)),
        position: position,
        total: total,
        tooLarge: tooLarge, // ระบบขึ้นเตือนในหน้าตรวจบิลแทนการรับไฟล์
      });
      if (sent === null) {
        ok = false;
        return;
      }
    }
  });
  return ok;
}

/** คืนคำตอบของระบบ หรือ null เมื่อส่งไม่สำเร็จ */
function post_(props, body) {
  var response = UrlFetchApp.fetch(props.getProperty("ENDPOINT"), {
    method: "post",
    contentType: "application/json",
    headers: { Authorization: "Bearer " + ScriptApp.getIdentityToken() },
    payload: JSON.stringify(body),
    muteHttpExceptions: true,
  });
  if (response.getResponseCode() === 200) return JSON.parse(response.getContentText());
  console.error("ส่งไม่สำเร็จ " + response.getResponseCode());
  return null;
}

/** ลบบันทึกเก่ากว่า 14 วัน (ค้นย้อนหลัง 7 วัน) เพราะ Script Properties เก็บได้จำกัด */
function cleanup_(props) {
  var all = props.getProperties();
  Object.keys(all).forEach(function (key) {
    if (key.indexOf("sent:") === 0 && Date.now() - Number(all[key]) > 14 * 86400000) props.deleteProperty(key);
  });
}
