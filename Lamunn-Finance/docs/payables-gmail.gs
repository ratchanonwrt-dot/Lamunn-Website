/**
 * ส่งไฟล์แนบบิลจาก Gmail เข้า Lamunn Finance → รายการต้องชำระ
 *
 * วางที่ https://script.google.com ด้วยบัญชี Gmail ที่รับบิล แล้วตั้ง
 *   Project Settings → Script Properties
 *     ENDPOINT = https://<โดเมน Lamunn Finance>/api/external/payables/email
 *     SECRET   = ค่าเดียวกับ PAYABLE_INBOX_SECRET ใน Vercel
 *     QUERY    = (ไม่บังคับ) คำค้น Gmail เช่น label:บิล  — แนะนำให้ตั้ง จะได้ไม่ส่งไฟล์แนบที่ไม่เกี่ยวออกไป
 * แล้วกด Run ฟังก์ชัน install หนึ่งครั้ง (ทำงานเองทุก 10 นาที)
 */
var MAX_BYTES = 3 * 1024 * 1024; // Vercel รับคำขอได้ไม่เกิน 4.5 MB และ base64 ใหญ่ขึ้นราว 1 ใน 3

function install() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === "sendBills") ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger("sendBills").timeBased().everyMinutes(10).create();
  sendBills();
}

function sendBills() {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(1000)) return;
  var started = Date.now();
  var props = PropertiesService.getScriptProperties();
  try {
    post_(props, { ping: true }); // ให้ระบบเก็บตกไฟล์ที่ AI อ่านไม่สำเร็จรอบก่อน
    var query = "has:attachment newer_than:3d " + (props.getProperty("QUERY") || "");
    var threads = GmailApp.search(query, 0, 50);
    for (var i = 0; i < threads.length; i++) {
      var messages = threads[i].getMessages();
      for (var m = 0; m < messages.length; m++) {
        // เหลือเวลาไม่พอ (Google ให้ครั้งละ 6 นาที) ไว้ทำต่อรอบหน้า
        if (Date.now() - started > 4 * 60 * 1000) return;
        var key = "sent:" + messages[m].getId();
        if (props.getProperty(key)) continue;
        if (sendMessage_(props, messages[m])) props.setProperty(key, String(Date.now()));
      }
    }
  } finally {
    cleanup_(props);
    lock.releaseLock();
  }
}

function sendMessage_(props, message) {
  var ok = true;
  message.getAttachments({ includeInlineImages: false }).forEach(function (file, index) {
    if (!/\.(pdf|jpe?g|png)$/i.test(file.getName())) return;
    if (file.getSize() > MAX_BYTES) {
      console.warn("ไฟล์ใหญ่เกิน 3 MB ต้องอัปโหลดเอง: " + file.getName() + " จาก " + message.getSubject());
      return;
    }
    var sent = post_(props, {
      messageId: message.getId(),
      index: index,
      from: message.getFrom().slice(0, 500),
      subject: message.getSubject().slice(0, 1000),
      fileName: file.getName().slice(0, 500),
      data: Utilities.base64Encode(file.getBytes()),
    });
    if (!sent) ok = false;
  });
  return ok;
}

function post_(props, body) {
  var response = UrlFetchApp.fetch(props.getProperty("ENDPOINT"), {
    method: "post",
    contentType: "application/json",
    headers: { Authorization: "Bearer " + props.getProperty("SECRET") },
    payload: JSON.stringify(body),
    muteHttpExceptions: true,
  });
  var ok = response.getResponseCode() === 200;
  if (!ok) console.error("ส่งไม่สำเร็จ " + response.getResponseCode());
  return ok;
}

/** ลบบันทึกเก่ากว่า 7 วัน (ค้นย้อนหลังแค่ 3 วัน) เพราะ Script Properties เก็บได้จำกัด */
function cleanup_(props) {
  var all = props.getProperties();
  Object.keys(all).forEach(function (key) {
    if (key.indexOf("sent:") === 0 && Date.now() - Number(all[key]) > 7 * 86400000) props.deleteProperty(key);
  });
}
