/**
 * api-adapter.js — ชั้นเดียวที่หน้าจอเรียกใช้ (สัญญา docs/contracts.md 5e + 5f) — QA-19: server เป็นหลัก
 *
 * โครงสร้าง
 *  1) ขนส่ง (transport): ทุกคำสั่งส่ง { action, commandId, auth, payload } ไปที่ backend.execute() ตรงตัว ชื่อ action/ฟิลด์ payload
 *     เป็นของเซิร์ฟเวอร์ (setRest/clearRest, saveProgram{games}, moveQueuedGame{toPosition, expectedVersion}, editQueuedGame{teamA,teamB,expectedVersion},
 *     callToCourt/startGame/finishGame{expectedVersion, skipReason, restRoundReason}, waiveCondition{draftOrGameId}, recordShuttles{count,reason},
 *     recordDrink{item,qty}, freezeBills{sessionId}, savePrefs{prefs.mixedType,...}) และคืนผลของเซิร์ฟเวอร์ตามเดิม
 *     ({ok,data,notices,duplicate} หรือ {ok:false, code, message, errors}) — ต้นแบบ: backend = เซิร์ฟเวอร์จำลองของหน้าต้นแบบ (โค้ด server จริงในหน่วยความจำ)
 *     ระบบจริง (R3-Y, opts.gas): google.script.run.apiExecute / apiView / apiUploadSlip / apiSlipImage พร้อม auth:{idToken} LIFF ทุกครั้ง
 *     R3-AA: opts.gas.transport = 'fetch' + apiUrl → POST JSON {op:'execute'|'view'|'uploadSlip'|'slipImage', ...} ไป Apps Script /exec (หน้า GitHub Pages)
 *  2) ประกอบหน้า (pages.*): ประกอบจาก read model ของเซิร์ฟเวอร์เท่านั้น (ไม่อ่านสถานะภายใน) — ข้อมูลที่ไม่มีสิทธิ์จึงไม่มีมาตั้งแต่ต้น
 *  3) เครื่องมือผู้จัด (tools.*): คำนวณฝั่งหน้าจอด้วย src/matching (planProgram/checkManual/eligibleForSlot/suggestReplacement/refillVacancy)
 *     จากข้อมูล matchingView ที่เซิร์ฟเวอร์ส่งให้ผู้จัดเท่านั้น; ผลเป็น "ข้อเสนอ" — การบันทึกจริงผ่านคำสั่งเซิร์ฟเวอร์ซึ่งตรวจซ้ำใต้ล็อก
 *  4) จำลองเครือข่าย: เน็ตหลุด / เน็ตช้า / บันทึกชนกัน (ไม่ส่งถึงเซิร์ฟเวอร์เมื่อจำลองเน็ตหลุด)
 * ข้อมูลทั้งหมดเป็นข้อมูลสมมติ ไม่มีการเชื่อม Apps Script / LINE / พร้อมเพย์ / บริการตรวจสลิปจริง
 */
var BadmintonApiAdapter = (function () {
  'use strict';
  var G = typeof globalThis !== 'undefined' ? globalThis : this;
  function dep(name, path) {
    if (G && G[name]) return G[name];
    if (typeof require === 'function') { try { return require(path); } catch (e) { return null; } }
    return null;
  }
  var MIN = 60000, BKK = 7 * 3600000, QUEUE_MAX = 10;
  function clone(x) { return x == null ? x : JSON.parse(JSON.stringify(x)); }
  /** ข้อความผิดพลาดบางคำสั่งของเซิร์ฟเวอร์มีชื่อสถานะภาษาอังกฤษ (เช่น "สถานะ ready") → แปลเป็นไทยก่อนถึงจอ (ไม่เปลี่ยนรหัส code) */
  var STATUS_WORD_TH = { ready: 'พร้อมเล่น', resting: 'เลิกตีแล้ว', playing: 'กำลังเล่น', called: 'เรียกลงสนามแล้ว', registered: 'ลงชื่อแล้ว ยังไม่มา', left: 'กลับบ้านแล้ว',
    queued: 'อยู่ในคิว', reserved: 'จองสนามแล้ว', proposed: 'รอยืนยัน', finished: 'จบแล้ว', cancelled: 'ยกเลิกแล้ว', draft: 'ยังไม่เช็คบิล', frozen: 'เช็คบิลแล้ว',
    paid: 'จ่ายแล้ว', void: 'ยกเลิกแล้ว', pending: 'รอตรวจ', confirmed: 'ยืนยันแล้ว', rejected: 'ไม่ผ่าน' };
  function thaiStatusText(t) {
    return typeof t !== 'string' ? t : t.replace(/สถานะ\s*([A-Za-z_]+)/g, function (m, w) { var th = STATUS_WORD_TH[w.toLowerCase()]; return th ? 'สถานะ "' + th + '"' : m; });
  }
  function thaiStatusRes(r) {
    if (!r || typeof r !== 'object' || r.ok !== false) return r;
    if (typeof r.message === 'string') r.message = thaiStatusText(r.message);
    if (Array.isArray(r.errors)) r.errors.forEach(function (e) { if (e && typeof e.message === 'string') e.message = thaiStatusText(e.message); });
    return r;
  }
  function dateKey(ms) { return new Date(ms + BKK).toISOString().slice(0, 10); }

  /** ป้ายสิทธิ์สำหรับซ่อน/แสดงปุ่มในหน้าจอเท่านั้น — เซิร์ฟเวอร์ตรวจทุกคำสั่งเอง (R2-4, R3-A, R3-B, R3-D) */
  var BASE = ['program.view', 'history.view', 'table.view', 'rest.self', 'prefs.own', 'bill.viewOwn', 'slip.submitOwn'];
  var ROLE_ACTIONS = {
    player: BASE.slice(),
    organizer: BASE.concat(['matching.manage', 'rest.other', 'arrive.mark', 'game.control', 'prefs.session', 'level.confirm', 'result.edit']),
    admin: BASE.concat(['level.confirm', 'result.edit', 'role.grant']), // ไม่มี matching.manage / rest.other / bill.viewAll
    cashier: BASE.concat(['bill.viewAll', 'shuttle.record', 'drink.record', 'bill.freeze', 'slip.verify', 'prices.set'])
  };
  var SESSION_SCOPED = { 'rest.other': 1, 'arrive.mark': 1, 'matching.manage': 1, 'game.control': 1, 'prefs.session': 1 };
  /** actor = { roles, sessionsOrganized } จาก sessionInfo ของเซิร์ฟเวอร์ */
  function hints(actor, sessionId) {
    var out = {};
    (actor && actor.roles || []).forEach(function (r) {
      (ROLE_ACTIONS[r] || []).forEach(function (a) {
        if (SESSION_SCOPED[a] && (actor.sessionsOrganized || []).indexOf(sessionId) === -1) return;
        out[a] = true;
      });
    });
    return out;
  }
  function localCan(actor, action, target, sessionId) { var h = hints(actor, sessionId); return { allowed: !!h[action] }; }

  var COND_LABEL = { mixed: 'เน้นตีคู่ผสม', heavy: 'เน้นตีเกมหนัก', control: 'เน้นตีคุม', controlled: 'เน้นให้คุม', like: 'ชอบตีกับ', dislike: 'ไม่ชอบตีกับ', ban: 'ข้อห้ามของผู้จัด', pairType: 'รูปแบบคู่' };
  var PAIR_LABEL = { MD: 'ชายคู่', WD: 'หญิงคู่', XD: 'คู่ผสม' };

  var LOGIN_REQUIRED_TH = 'ยังล็อกอิน LINE ไม่สำเร็จ ปิดหน้านี้แล้วเปิดใหม่จากลิงก์ในกลุ่ม LINE (ถ้ายังไม่ได้ แจ้งผู้ดูแลก๊วน)';
  /** รหัสผิดพลาดของเซิร์ฟเวอร์ → ประเภทแถบแจ้ง + คำอธิบายไทย */
  var CODE_KIND = { NETWORK: 'offline', LOCK_BUSY: 'conflict', STALE_VERSION: 'conflict', STALE_QUEUE: 'conflict', STALE_STATUS: 'conflict', APPLY_CONFLICT: 'conflict',
    FORBIDDEN: 'forbidden', ORGANIZER_ONLY: 'forbidden', NOT_SESSION_ORGANIZER: 'forbidden', NOT_SESSION_MANAGER: 'forbidden', PRIVATE: 'forbidden', NOT_SELF: 'forbidden',
    CASHIER_CANNOT_CHANGE_OTHERS: 'forbidden', UNAUTHENTICATED: 'forbidden', NOT_REGISTERED: 'forbidden', NOT_IN_SESSION: 'forbidden', ADMIN_CANNOT_ACT_FOR_MEMBER: 'forbidden',
    NOT_SESSION_CASHIER: 'forbidden', REFUND_STALE: 'conflict',
    // R3-Z: ชื่อเล่นซ้ำตอนสมัคร = คำเตือนให้ผู้ใช้เลือก (แก้ชื่อ หรือ "ใช้ชื่อนี้ต่อ" ด้วย confirmDuplicateName:true) ไม่ใช่สิทธิ์/ชนกัน
    DUPLICATE_NICKNAME: 'invalid',
    // R3-L: รายการเข้าบิลไปแล้ว/ถูกลบจากอีกเครื่อง → โหลดใหม่ให้เห็นสถานะล่าสุด; R3-M: แอดมินตั้งตนเองเป็นคนเก็บเงินไม่ได้
    DRINK_ALREADY_BILLED: 'conflict', DRINK_VOIDED: 'conflict', SELF_ROLE_CHANGE: 'forbidden',
    // R3-AA: หมดเวลารอเซิร์ฟเวอร์ = แถบเน็ตหลุด + ปุ่มลองอีกครั้ง (commandId เดิม)
    TIMEOUT: 'offline',
    // R4 (contracts.md หัวข้อ 7): สิทธิ์ผู้จัด Event / แอดมิน
    EVENT_ORGANIZER_ONLY: 'forbidden', ADMIN_ONLY: 'forbidden',
    // R4-B: แขกแก้ชื่อ/เบอร์เองไม่ได้
    GUEST_PROFILE_LOCKED: 'forbidden' };
  /**
   * R3-J: ข้อความไทยของการปรับปรุงบิล / คืนเงิน (ใช้แทนข้อความเซิร์ฟเวอร์ — ผู้ใช้เข้าใจง่าย ไม่มีศัพท์ภายใน)
   * STALE_VERSION ในจอปรับปรุงบิล = บิลหรือเกมเปลี่ยนระหว่างดูตัวอย่างกับกดยืนยัน → โหลดตัวอย่างใหม่
   */
  var ADJUST_TH = {
    STALE_VERSION: 'บิลเพิ่งเปลี่ยนจากอีกเครื่อง โหลดตัวอย่างใหม่',
    REFUND_STALE: 'ยอดต้องคืนเพิ่งเปลี่ยนจากอีกเครื่อง ตรวจยอดใหม่แล้วกดอีกครั้ง',
    LEGACY_BILL: 'บิลนี้ออกด้วยวิธีปัดเศษแบบเก่า ระบบคำนวณการปรับปรุงให้ไม่ได้ ให้แอดมินตรวจ',
    EXTRA_ROUNDING_UNKNOWN: 'รายการเพิ่มเติมของบิลนี้ไม่มีข้อมูลการปัดเศษ ระบบคำนวณการปรับปรุงให้ไม่ได้ ให้แอดมินตรวจ',
    GAME_IN_TWO_PLACES: 'เกมนี้อยู่ทั้งในบิลเดิมและรายการเพิ่มเติม ระบบคำนวณการปรับปรุงให้ไม่ได้ ให้แอดมินตรวจ',
    PRICE_MISSING: 'ไม่พบราคาลูกของบิลนี้ ระบบคำนวณการปรับปรุงให้ไม่ได้',
    BAD_ADJUSTMENT: 'ระบบคำนวณยอดปรับปรุงไม่ผ่านการตรวจ ยังไม่ได้บันทึก ลองโหลดตัวอย่างใหม่',
    BILLING_NOT_CONFIGURED: 'ระบบคิดเงินยังไม่พร้อมปรับปรุงบิล',
    FORBIDDEN: 'ปรับปรุงบิลและบันทึกคืนเงินได้เฉพาะคนเก็บเงินของรอบนี้',
    NOT_SESSION_CASHIER: 'ปรับปรุงบิลและบันทึกคืนเงินได้เฉพาะคนเก็บเงินของรอบนี้',
    BAD_COUNT: 'จำนวนลูกไม่ถูกต้อง',
    BILL_NOT_OPEN: 'บิลของสมาชิกในเกมนี้ปรับปรุงไม่ได้ (บิลถูกยกเลิก)',
    GAME_NOT_IN_ANY_BILL: 'เกมนี้ยังไม่อยู่ในบิลของใคร แก้จำนวนลูกได้ตามปกติ',
    NO_REFUND_DUE: 'บิลนี้ไม่มียอดต้องคืนแล้ว',
    BILL_NOT_FOUND: 'ไม่พบบิล',
    NETWORK: 'เชื่อมต่อเซิร์ฟเวอร์ไม่ได้ (เน็ตหลุด) • ยังไม่ได้บันทึก',
    LOCK_BUSY: 'ระบบกำลังบันทึกคำสั่งอื่น ลองใหม่อีกครั้ง'
  };
  /** รหัสที่มีเฉพาะงานปรับปรุงบิล/คืนเงิน — ใช้ข้อความไทยข้างบนแทนข้อความเซิร์ฟเวอร์ทุกที่ (รหัสร่วมอย่าง STALE_VERSION ใช้เฉพาะในจอปรับปรุงบิล) */
  var ADJUST_ONLY = { REFUND_STALE: 1, NO_REFUND_DUE: 1, LEGACY_BILL: 1, EXTRA_ROUNDING_UNKNOWN: 1, GAME_IN_TWO_PLACES: 1,
    PRICE_MISSING: 1, BAD_ADJUSTMENT: 1, BILLING_NOT_CONFIGURED: 1 };
  function adjustErrorText(res) {
    if (!res) return 'เกิดข้อผิดพลาด';
    return ADJUST_TH[res.code] || describeError(res);
  }
  /**
   * R3-T: ข้อความไทยของการเช็คบิลรายคน (freezeMyBill / freezeBills{memberId}) — ไม่มีรหัสภายใน
   * self = สมาชิกเช็คของตนเอง (ใช้ "คุณ") / ไม่ใช่ = คนเก็บเงินเช็คให้สมาชิกที่เลือก
   * NOT_FINALIZABLE / EXTRAS_NOT_READY: ข้อความเซิร์ฟเวอร์มีรายละเอียดเกม ("เกมส์ N" — R3-V) จึงใช้ข้อความนั้นเมื่อไม่มีรหัสภายใน
   */
  var FREEZE_TH = {
    NOT_SELF: function () { return 'เช็คบิลได้เฉพาะบิลของตนเอง'; },
    NOT_IN_SESSION: function (self) { return (self ? 'คุณ' : 'สมาชิกคนนี้') + 'ไม่ได้ร่วมรอบนี้ (ยังไม่ได้กด "มาแล้ว") จึงเช็คบิลไม่ได้'; },
    NOT_FINALIZABLE: function (self) { return 'ยังเช็คบิลไม่ได้ ' + (self ? 'รอคนเก็บเงินยืนยันจำนวนลูกของเกมที่คุณเล่นก่อน' : 'รอยืนยันจำนวนลูกของเกมที่สมาชิกคนนี้เล่นก่อน'); },
    ALREADY_FROZEN: function (self) { return (self ? 'คุณ' : 'สมาชิกคนนี้') + 'เช็คบิลรอบนี้แล้ว'; },
    EXTRAS_NOT_READY: function () { return 'เช็คบิลแล้ว ส่วนที่ตีต่อยังไม่จบหรือคนเก็บเงินยังไม่ยืนยันจำนวนลูก'; },
    SESSION_CLOSED: function () { return 'รอบนัดนี้ปิดแล้ว เช็คบิลไม่ได้'; },
    NOT_SESSION_CASHIER: function () { return 'เช็คบิลให้คนอื่นได้เฉพาะคนเก็บเงินของรอบนี้'; },
    FORBIDDEN: function () { return 'เช็คบิลให้คนอื่นได้เฉพาะคนเก็บเงินของรอบนี้ (สมาชิกเช็คได้เฉพาะบิลของตนเอง)'; },
    BILLING_NOT_CONFIGURED: function () { return 'ยังคิดบิลของรอบนี้ไม่ได้ ให้คนเก็บเงินตั้งค่าสนามและราคาลูกก่อน'; },
    BAD_MEMBER: function () { return 'เลือกสมาชิกไม่ถูกต้อง'; }
  };
  var DETAIL_OK = { NOT_FINALIZABLE: 1, EXTRAS_NOT_READY: 1 };
  /** ข้อความภายในที่ห้ามถึงจอ: รหัสคำสั่ง/ข้อผิดพลาด (ตัวพิมพ์ใหญ่ + ขีดล่าง) หรือรหัสสมาชิก/เกม */
  var INTERNAL_TEXT = /[A-Z]{2,}_[A-Z_]+|\b[MG]\d{3,}\b/;
  function freezeErrorText(res, self) {
    if (!res) return 'เกิดข้อผิดพลาด';
    if (res.code === 'NETWORK' || res.code === 'LOCK_BUSY' || res.code === 'STALE_VERSION') return describeError(res);
    var msg = res.message ? userTerms(res.message) : '';
    if (DETAIL_OK[res.code] && msg && !INTERNAL_TEXT.test(msg)) return msg;
    if (FREEZE_TH[res.code]) return FREEZE_TH[res.code](!!self);
    var d = describeError(res);
    return INTERNAL_TEXT.test(d) ? 'เช็คบิลไม่สำเร็จ ลองใหม่อีกครั้ง หรือแจ้งคนเก็บเงิน' : d;
  }
  /**
   * R3-X: ข้อความไทยของการอัปโหลดรูปสลิป (ทั้งรหัสจากเซิร์ฟเวอร์ apiUploadSlip และรหัสฝั่งหน้าจอตอนย่อ/แปลงรูป) — ไม่มีรหัสภายใน
   * รหัสที่ไม่รู้จัก: ใช้ข้อความเซิร์ฟเวอร์ถ้าเป็นไทยและไม่มีรหัสภายใน ไม่งั้นข้อความกลาง
   */
  var SLIP_UP_TH = {
    // หน้าจอ (ก่อนส่ง)
    NOT_IMAGE: 'เลือกไฟล์รูปภาพสลิปเท่านั้น (JPG หรือ PNG)',
    IMAGE_UNSUPPORTED: 'เครื่องนี้เปิดรูปนี้ไม่ได้ (เช่นไฟล์ HEIC) ให้แคปหน้าจอสลิป หรือบันทึกรูปเป็น JPG/PNG แล้วเลือกใหม่',
    IMAGE_TOO_LARGE: 'รูปใหญ่เกินไปแม้ย่อแล้ว ให้แคปหน้าจอเฉพาะสลิปแล้วเลือกใหม่',
    // เซิร์ฟเวอร์ (contracts.md R3-X: apiUploadSlip / submitSlip)
    UNAUTHENTICATED: 'ยืนยันตัวตนไม่สำเร็จ ปิดแล้วเปิดหน้านี้จาก LINE ใหม่',
    NOT_REGISTERED: 'ยังไม่ได้สมัครสมาชิก กรุณาสมัครก่อนใช้งาน',
    BILL_NOT_FOUND: 'ไม่พบบิลนี้ ระบบโหลดข้อมูลล่าสุดให้แล้ว',
    BILL_NOT_OPEN: 'บิลนี้ไม่ได้เปิดรับชำระแล้ว',
    FORBIDDEN: 'แนบสลิปได้เฉพาะเจ้าของบิลและคนเก็บเงินของรอบนี้',
    NOT_SESSION_CASHIER: 'แนบสลิปแทนสมาชิกได้เฉพาะคนเก็บเงินของรอบนี้',
    SLIP_BAD_TYPE: 'รองรับเฉพาะรูป JPG หรือ PNG',
    SLIP_BAD_DATA: 'ไฟล์รูปเสีย เลือกรูปสลิปใหม่',
    SLIP_CONTENT_MISMATCH: 'ไฟล์ไม่ใช่รูปภาพจริง เลือกรูปสลิปใหม่',
    SLIP_TOO_LARGE: 'รูปใหญ่เกิน 2 MB ให้แคปหน้าจอเฉพาะสลิปแล้วเลือกใหม่',
    SLIP_STORAGE_NOT_CONFIGURED: 'ระบบยังไม่พร้อมรับรูปสลิป แจ้งผู้ดูแลก๊วน',
    SLIP_UPLOAD_FAILED: 'บันทึกรูปสลิปไม่สำเร็จ ลองใหม่อีกครั้ง',
    SLIP_NOT_IN_FOLDER: 'รูปสลิปหมดอายุหรือไม่พบ กรุณาแนบใหม่',
    // ดูรูปสลิป (3.1)
    SLIP_EXPIRED: 'รูปสลิปหมดอายุแล้ว (เก็บไว้ 15 วัน)',
    NO_SLIP: 'รายการนี้ไม่มีรูปสลิป',
    PAYMENT_NOT_FOUND: 'ไม่พบรายการชำระนี้ ระบบโหลดข้อมูลล่าสุดให้แล้ว',
    COMMAND_ID_REUSED: 'เปลี่ยนรูปหลังกดส่งแล้ว ให้กดส่งใหม่อีกครั้ง',
    LOCK_BUSY: 'ระบบกำลังบันทึกคำสั่งอื่น ลองใหม่อีกครั้ง',
    NETWORK: 'เชื่อมต่อเซิร์ฟเวอร์ไม่ได้ (เน็ตหลุด) • ยังไม่ได้ส่งสลิป',
    TIMEOUT: 'เซิร์ฟเวอร์ตอบช้าเกินไป • ไม่แน่ใจว่าส่งสลิปแล้วหรือยัง กดส่งอีกครั้งได้ ระบบไม่บันทึกซ้ำ',
    BODY_TOO_LARGE: 'รูปใหญ่เกิน 2 MB ให้แคปหน้าจอเฉพาะสลิปแล้วเลือกใหม่'
  };
  function slipUploadErrorText(res) {
    if (!res) return 'อัปโหลดสลิปไม่สำเร็จ ลองใหม่อีกครั้ง';
    if (SLIP_UP_TH[res.code]) return SLIP_UP_TH[res.code];
    var msg = res.message ? userTerms(res.message) : '';
    if (msg && /[ก-๙]/.test(msg) && !INTERNAL_TEXT.test(msg) && !/\b[A-Z]{3,}\b/.test(msg)) return msg;
    return 'อัปโหลดสลิปไม่สำเร็จ ลองใหม่อีกครั้ง';
  }
  /** R3-X 3.1: ข้อความไทยของการเปิดดูรูปสลิป (สิทธิ์ต่างจากการแนบ: ดูได้เฉพาะเจ้าของบิล/คนเก็บเงินของรอบ) */
  function slipViewErrorText(res) {
    if (res && (res.code === 'FORBIDDEN' || res.code === 'NOT_SESSION_CASHIER')) return 'ดูรูปสลิปได้เฉพาะเจ้าของบิลและคนเก็บเงินของรอบนี้';
    if (res && res.code === 'UNKNOWN_VIEW') return 'ระบบยังเปิดดูรูปสลิปไม่ได้';
    return slipUploadErrorText(res).replace('อัปโหลดสลิปไม่สำเร็จ', 'เปิดรูปสลิปไม่สำเร็จ');
  }
  /** R3-Z ข้อความเตือนชื่อเล่นซ้ำ (ใช้เมื่อเซิร์ฟเวอร์ไม่ส่งข้อความไทยมา) — ไม่บอกข้อมูลของสมาชิกที่ชื่อซ้ำ */
  var DUP_NICK_TH = 'มีสมาชิกใช้ชื่อนี้แล้ว แนะนำให้เติมคำต่อท้าย เช่น \'ต้น บางนา\' เพื่อให้เพื่อนแยกออก';
  var CODE_TH = {
    QUEUE_FULL: 'คิวล่วงหน้าเต็ม 10 เกมแล้ว', STALE_QUEUE: 'คิวถูกแก้จากอีกเครื่องแล้ว ระบบโหลดคิวล่าสุดให้แล้ว ตรวจแล้วลองอีกครั้ง',
    STALE_VERSION: 'ข้อมูลถูกแก้จากอีกเครื่องแล้ว ระบบโหลดล่าสุดให้แล้ว ตรวจแล้วลองอีกครั้ง', VERSION_REQUIRED: 'หน้าจอไม่ได้ส่งเลขรุ่นข้อมูล (ต้องรีเฟรช)',
    LINEUP_INVALID: 'ตรวจรายชื่อไม่ผ่าน', REST_ROUND: 'มีคนที่เพิ่งจบเกม ต้องเว้นอย่างน้อย 1 เกมที่ถูกเรียก',
    REST_ROUND_REASON_REQUIRED: 'คนพร้อมไม่พอสำหรับเว้นรอบ ถ้าจะเรียกต้องระบุเหตุผล', QUEUE_ORDER: 'มีคิวก่อนหน้าพร้อมลงก่อน ถ้าจะข้ามต้องระบุเหตุผล',
    PLAYER_BUSY: 'ผู้เล่นกำลังเล่นหรือถูกเรียกสนามอื่น', COURT_BUSY: 'สนามนี้ยังไม่ว่าง', ORGANIZER_ONLY: 'ทำได้เฉพาะผู้จัดก๊วนของรอบนี้ (แอดมินอย่างเดียวไม่ได้)',
    MATCHING_REQUIRED: 'เซิร์ฟเวอร์ยังไม่ได้เชื่อมโมดูลตรวจจัดคู่ จึงบันทึกไม่ได้', NOT_QUEUED: 'เกมนี้ไม่ได้อยู่ในคิวรอแล้ว', UNKNOWN_ACTION: 'เซิร์ฟเวอร์ยังไม่รองรับคำสั่งนี้',
    BILLS_FROZEN: 'รอบนี้เช็คบิลแล้ว', NOT_FINALIZABLE: 'ยังเช็คบิลไม่ได้', REASON_REQUIRED: 'ต้องระบุเหตุผล', PLAYING_FINISH_FIRST: 'กำลังเล่นอยู่ บันทึกผลเกมนี้ก่อน',
    SHUTTLE_COUNT_MISSING: 'ยังไม่ได้ลงจำนวนลูกของเกมนี้', GAME_NOT_FINISHED: 'ยืนยันจำนวนลูกได้หลังผู้จัดบันทึกผลจบเกม', GAME_NOT_STARTED: 'เกมยังไม่เริ่ม',
    DUPLICATE_ITEM: 'มีรายการชื่อนี้อยู่แล้ว', DRINK_ITEM_REMOVED: 'รายการนี้ถูกลบแล้ว', ITEM_NOT_FOUND: 'ไม่พบรายการ', BAD_ITEM: 'ชื่อรายการ 1–40 ตัวอักษร', BAD_PRICE: 'ราคาต้องเป็นตัวเลขไม่ติดลบ',
    BAD_PHONE: 'เบอร์มือถือต้องเป็นเบอร์ไทย 10 หลัก ขึ้นต้นด้วย 06, 08 หรือ 09', PHONE_REQUIRED: 'กรุณากรอกเบอร์มือถือ',
    LOCK_BUSY: 'ระบบกำลังบันทึกคำสั่งอื่น ลองใหม่อีกครั้ง', NETWORK: 'เชื่อมต่อเซิร์ฟเวอร์ไม่ได้ (เน็ตหลุด) • ยังไม่ได้บันทึก',
    // R3-Y: แยกรหัสตัวตน — ยังไม่สมัคร (ไปหน้าสมัคร) / ยืนยันตัวตนไม่สำเร็จ (ล็อกอินใหม่)
    NOT_REGISTERED: 'ยังไม่ได้สมัครสมาชิก กรุณาสมัครก่อนใช้งาน', UNAUTHENTICATED: 'ยืนยันตัวตนกับ LINE ไม่สำเร็จ ปิดหน้านี้แล้วเปิดใหม่จาก LINE',
    // QA-60: ไม่มี token ในเครื่อง ≠ กำลังพาไปล็อกอิน (คำนั้นใช้เฉพาะตอน redirect จริง — liff-auth แสดงเอง)
    LOGIN_REQUIRED: LOGIN_REQUIRED_TH,
    ACCOUNT_CHANGED: 'บัญชี LINE ในเครื่องนี้เปลี่ยนไป คำสั่งนี้จึงยังไม่ถูกส่ง ตรวจแล้วกดใหม่อีกครั้ง',
    DUPLICATE_NICKNAME: DUP_NICK_TH,
    // R3-AA ตัวขนส่ง fetch (หน้า GitHub Pages): หมดเวลา / ตอบกลับผิดรูปแบบ / ไม่ได้ตั้งที่อยู่เซิร์ฟเวอร์
    TIMEOUT: 'เซิร์ฟเวอร์ตอบช้าเกินไป • ไม่แน่ใจว่าบันทึกแล้วหรือยัง กด "ลองอีกครั้ง" ได้ ระบบไม่บันทึกซ้ำ',
    TIMEOUT_READ: 'เซิร์ฟเวอร์ตอบช้าเกินไป ตรวจสัญญาณเน็ตแล้วกด "ลองอีกครั้ง"',
    BAD_RESPONSE: 'เซิร์ฟเวอร์ตอบกลับไม่ถูกต้อง ลองใหม่อีกครั้ง (ถ้ายังไม่ได้ แจ้งผู้ดูแลก๊วน)',
    // R3-AA รหัสของชั้น doPost (contracts.md R3-AA ข้อ 2)
    SERVER_ERROR: 'ระบบขัดข้องชั่วคราว ลองใหม่อีกครั้ง (ถ้ายังไม่ได้ แจ้งผู้ดูแลก๊วน)',
    BODY_TOO_LARGE: 'ข้อมูลที่ส่งใหญ่เกินไป (รูปสลิปต้องไม่เกิน 2 MB)',
    BAD_JSON: 'ส่งข้อมูลไม่สำเร็จ (รูปแบบข้อมูลผิด) ลองโหลดหน้านี้ใหม่',
    BAD_REQUEST: 'คำขอไม่ถูกต้อง ลองโหลดหน้านี้ใหม่',
    UNKNOWN_OP: 'หน้าเว็บรุ่นนี้ไม่ตรงกับเซิร์ฟเวอร์ ลองโหลดหน้านี้ใหม่ (ถ้ายังไม่ได้ แจ้งผู้ดูแลก๊วน)',
    API_NOT_CONFIGURED: 'ระบบยังไม่ได้ตั้งค่าที่อยู่เซิร์ฟเวอร์ของหน้าเว็บ แจ้งผู้ดูแลก๊วน',
    // R4-C คำขอจัดคู่ (ข้อความสำรอง — ปกติใช้ข้อความไทยของเซิร์ฟเวอร์ + รายชื่อคน/เหตุผลจาก errors)
    NOT_IN_REQUEST: 'คุณต้องเป็นหนึ่งใน 4 คนของคำขอนี้',
    BAD_LINEUP: 'ต้องมีทีมละ 2 คน',
    BAD_NOTE: 'หมายเหตุต้องไม่เกิน 100 ตัวอักษร',
    BAD_REASON: 'เหตุผลต้องไม่เกิน 100 ตัวอักษร',
    SESSION_CLOSED: 'รอบนี้ปิดแล้ว',
    REQUEST_PENDING_EXISTS: 'มีคนในคู่นี้มีคำขอรออนุมัติอยู่แล้ว (ค้างได้คนละ 1 คำขอ)',
    REQUEST_NOT_FOUND: 'ไม่พบคำขอจัดคู่',
    REQUEST_NOT_PENDING: 'คำขอนี้ไม่ได้รออนุมัติแล้ว',
    REQUEST_EXPIRED: 'คำขอนี้หมดอายุแล้ว',
    BAD_POSITION: 'ตำแหน่งในคิวไม่ถูกต้อง',
    NOT_SESSION_ORGANIZER: 'เฉพาะผู้จัดของรอบนี้อนุมัติ/ปฏิเสธคำขอได้',
    // คำตัดสิน (114): ชีตยังไม่ได้อัปเดตตามรุ่นระบบ — ใช้ข้อความไทยของเซิร์ฟเวอร์ก่อน (แอดมินได้รายละเอียด) นี่คือข้อความสำรอง
    SCHEMA_OUTDATED: 'ระบบยังไม่พร้อมใช้งาน (ข้อมูลในชีตยังไม่ได้อัปเดตตามรุ่นระบบ) แจ้งผู้ดูแลก๊วน'
  };
  /** ข้อความไทยจากเซิร์ฟเวอร์ที่ส่งถึงจอได้ตรง ๆ (มีภาษาไทย ไม่มีรหัสภายใน) */
  function thaiServerText(res) {
    var m = res && typeof res.message === 'string' ? userTerms(res.message) : '';
    return m && /[ก-๙]/.test(m) && !INTERNAL_TEXT.test(m) ? m : '';
  }
  /** (114) SCHEMA_OUTDATED: ข้อความไทยของเซิร์ฟเวอร์ (ทุกคนเห็น; แอดมินได้รายละเอียดเพิ่มจากเซิร์ฟเวอร์) ไม่มีก็ใช้ข้อความสำรอง */
  function schemaOutdatedText(res) { return thaiServerText(res) || CODE_TH.SCHEMA_OUTDATED; }
  function describeError(res) {
    if (!res) return 'เกิดข้อผิดพลาด';
    if (res.code === 'SCHEMA_OUTDATED') return schemaOutdatedText(res);
    var head = ADJUST_ONLY[res.code] ? ADJUST_TH[res.code] : REST_CODE_TH[res.code] || res.message || CODE_TH[res.code] || ('ทำรายการไม่สำเร็จ (' + res.code + ')');
    if (CODE_TH[res.code] && res.message && res.message !== CODE_TH[res.code] && /STALE|NETWORK|LOCK/.test(res.code)) head = CODE_TH[res.code];
    var errs = (res.errors || []).map(function (e) { return e.message; }).filter(Boolean);
    var w = (res.warnings || []).map(function (e) { return e.message; }).filter(Boolean);
    return userTerms(head + (errs.length ? ': ' + errs.slice(0, 4).join(' • ') : '') + (w.length ? ': ' + w.slice(0, 3).join(' • ') : ''));
  }
  /** R3-G: คำที่ผู้ใช้เห็น "ตรึงบิล" → "เช็คบิล" (รวมข้อความจากเซิร์ฟเวอร์; ชื่อคำสั่ง freezeBills คงเดิม) */
  // ชั้นกันพลาด: ตัดรหัสข้อตัดสิน/รายงานภายใน เช่น "(R3-A)", "(R2-4, R3-B)", "QA-27" ไม่ให้ถึงจอ (รหัสสมาชิก M001/เกม G0013 ไม่โดน)
  var INTERNAL_REF = /\s*[(（]\s*(?:R\d+-[A-Za-z0-9]{1,3}|QA-\d+)(?:\s*[,/、]\s*(?:R\d+-[A-Za-z0-9]{1,3}|QA-\d+))*\s*[)）]|\s*\b(?:R\d+-[A-Z0-9]{1,3}|QA-\d+)\b/g;
  /**
   * (161) ระบบ "พัก" ถูกแทนด้วย "เลิกตี" ในหน้าจอ (เซิร์ฟเวอร์ยังใช้คำสั่ง setRest/clearRest และข้อความเดิมที่มีคำว่าพัก)
   * → รหัสผิดพลาดของเลิกตีใช้ข้อความไทยฝั่งหน้าจอแทนข้อความเซิร์ฟเวอร์ • คำว่าพักในข้อความอื่นของเซิร์ฟเวอร์ (รายชื่อใน errors) แปลงใน userTerms
   */
  var REST_CODE_TH = {
    NOT_AVAILABLE_TO_REST: 'ยังกดเลิกตีไม่ได้ (ต้องให้ผู้จัดกด "มาแล้ว" ก่อน หรือกลับบ้านแล้ว)',
    NOT_RESTING: 'ไม่ได้อยู่ในสถานะเลิกตีแล้ว (อาจกลับมาตีจากอีกเครื่องแล้ว)'
  };
  function restWords(s) {
    return s.replace(/(?:ขอ|จะ)พักหลังจบเกม(?:นี้)?/g, 'เลิกหลังเกมนี้').replace(/กำลังพัก/g, 'เลิกตีแล้ว').replace(/ขอพัก/g, 'เลิกหลังเกมนี้')
      .replace(/ไม่ได้พักอยู่/g, 'ไม่ได้เลิกตีอยู่').replace(/พักไม่ได้/g, 'เลิกตีไม่ได้').replace(/กลับมาเล่น/g, 'กลับมาตี').replace(/กลับจากพัก/g, 'กลับมาตี').replace(/คนพัก/g, 'คนเลิกตี');
  }
  function userTerms(s) {
    return restWords(String(s)).replace(INTERNAL_REF, '').replace(/บิล(รอบนี้)?(ถูก)?ตรึงแล้ว/g, 'รอบนี้เช็คบิลแล้ว').replace(/ตรึงบิล/g, 'เช็คบิล').replace(/(ถูก)?ตรึงแล้ว/g, 'เช็คบิลแล้ว').replace(/ตรึง/g, 'เช็คบิล');
  }
  function errorKind(res) { return res ? CODE_KIND[res.code] || 'invalid' : 'invalid'; }

  /** คำสั่งที่ต้องมี sessionId ใน payload (adapter ใส่ให้ถ้าหน้าจอไม่ส่ง) */
  var NEEDS_SESSION = { setRest: 1, clearRest: 1, markLeft: 1, markArrived: 1, saveProgram: 1, savePrefs: 1, waiveCondition: 1, unwaiveCondition: 1,
    setOrganizerBan: 1, recordDrink: 1, freezeBills: 1, setSessionPrices: 1, submitSlip: 1, addDrinkItem: 1, updateDrinkItem: 1, removeDrinkItem: 1, issueBillExtras: 1, setSessionCashier: 1,
    freezeMyBill: 1, addGuest: 1, joinSession: 1, cancelJoin: 1,
    // R4-C: ทุกคำสั่งคำขอจัดคู่ระบุรอบ (สิทธิ์ผู้จัดของรอบ / ค้นคำขอในรอบนี้ — เซิร์ฟเวอร์ตรวจกับแถวคำขอซ้ำ)
    submitMatchRequest: 1, withdrawMatchRequest: 1, approveMatchRequest: 1, rejectMatchRequest: 1 };
  var MATCH_REQ_CMDS = { submitMatchRequest: 1, withdrawMatchRequest: 1, approveMatchRequest: 1, rejectMatchRequest: 1 };
  var COMMANDS = ['setRest', 'clearRest', 'markLeft', 'markArrived', 'saveProgram', 'editQueuedGame', 'removeQueuedGame', 'moveQueuedGame', 'callToCourt',
    'startGame', 'finishGame', 'editResult', 'cancelGame', 'fillVacancy', 'savePrefs', 'waiveCondition', 'unwaiveCondition', 'setOrganizerBan',
    'recordShuttles', 'recordDrink', 'freezeBills', 'setSessionPrices', 'registerMember', 'confirmLevel', 'submitSlip', 'confirmPayment', 'rejectPayment',
    // R3-F (contracts.md): ยืนยัน / ล้างจำนวนลูกต่อเกม (ไม่มีช่องเหตุผล server บันทึก audit เอง) + รายการเครื่องดื่ม
    'confirmShuttles', 'clearShuttles', 'addDrinkItem', 'updateDrinkItem', 'removeDrinkItem',
    // R3-I (contracts.md): ออกรายการเพิ่มเติมให้คนที่เช็คบิลแล้วลงตีต่อ (คนเก็บเงินของรอบ)
    'issueBillExtras',
    // R3-J (contracts.md): ปรับปรุงบิลจากการแก้จำนวนลูกของเกมที่อยู่ในบิลแล้ว + บันทึกว่าคืนเงินที่เก็บเกินแล้ว (คนเก็บเงินของรอบเท่านั้น)
    'adjustGameShuttles', 'markRefunded',
    // R4-C (contracts.md ข้อ 8): คำขอจัดคู่จากสมาชิก — ส่ง/ถอน (คนใน 4 คน) • อนุมัติ/ปฏิเสธ (ผู้จัดของรอบ)
    'submitMatchRequest', 'withdrawMatchRequest', 'approveMatchRequest', 'rejectMatchRequest',
    // R3-L (contracts.md): แก้ / ลบ (เก็บประวัติ) รายการเครื่องดื่มที่ลงไว้ — คนเก็บเงินของรอบ, sessionId มาจากแถว Drinks
    'updateDrink', 'voidDrink',
    // R3-M Q14 (contracts.md): แอดมินตั้งคนเก็บเงินของรอบ (จำไว้รอบถัดไป)
    'setSessionCashier',
    // R3-T (contracts.md): สมาชิกเช็คบิลของตนเอง — ส่งแค่ sessionId (memberId มาจากตัวตนฝั่งเซิร์ฟเวอร์เท่านั้น)
    // เช็คบิลรายคนของคนเก็บเงิน = freezeBills{sessionId, memberId} (คำสั่งเดิม)
    'freezeMyBill',
    // R3-B/R3-D (contracts.md): แอดมินมอบ/ถอนบทบาท — grantRole{memberId, role, sessionId?} / revokeRole{roleId}
    'grantRole', 'revokeRole',
    // R3-AD (contracts.md): ผู้จัดเพิ่มแขกในรอบ / แอดมินเปลี่ยนแขก↔สมาชิก
    'addGuest', 'setMemberType',
    // R3-AF (contracts.md): แอดมินเปิด/ปิด/เปิดรอบอีกครั้ง, สมาชิกลงชื่อ/ยกเลิกลงชื่อรอบ, คนเก็บเงินรับชำระเงินสด/เงินโอน
    'openSession', 'closeSession', 'reopenSession', 'joinSession', 'cancelJoin', 'recordManualPayment',
    // R4 ประลองยุทธ / Home (contracts.md หัวข้อ 7) — หน้าจอเรียกผ่าน api.eventCmd ที่แปลง payload + expectedVersion
    'saveEventDraft', 'publishEvent', 'cancelEvent', 'saveDivisions', 'applyTeam', 'withdrawInvite', 'respondInvite', 'decideEntry', 'startDivision',
    'swapBracketSlots', 'confirmSchedule', 'sendFixtureToProgram', 'returnFixture', 'resolveFixtureReview', 'setManualStanding', 'createDecider',
    'resolveEntryIssue', 'publishRewardsAndClose', 'reopenSeason', 'saveAnnouncement', 'hideAnnouncement', 'reorderAnnouncements', 'setHomeBanner',
    // R4-B (contracts.md "R4-B แก้ชื่อเล่น/เบอร์ของตนเอง"): updateMyProfile{nickname?, phone?, expectedVersion, expectedContactVersion?, confirmDuplicateName?}
    'updateMyProfile',
    // แชท 23 (contracts markRewardSeen): บันทึกว่าเห็น confetti ประกาศรางวัลแล้ว (ของตนเอง) {seasonNo}
    'markRewardSeen',
    // (152) แชท 24 (contracts "(152) ผู้จัดประจำ"): แอดมินตั้ง/ถอนผู้จัดประจำ {memberId, standing, expectedVersion?}
    'setStandingOrganizer'];

  /**
   * R4-B: ข้อความไทยของการแก้ชื่อเล่น/เบอร์ของตนเอง (ไม่มีรหัสภายใน) — รหัสตาม contracts.md R4-B
   * BAD_PROFILE: ใช้ข้อความของช่องแรกที่ผิด (หน้าจอแสดงใต้ช่องจาก errors[] เอง)
   */
  var PROFILE_TH = {
    NOTHING_TO_SET: 'ยังไม่ได้แก้ชื่อเล่นหรือเบอร์',
    VERSION_REQUIRED: 'ข้อมูลบนจอเก่าไป ระบบโหลดข้อมูลล่าสุดให้แล้ว ตรวจแล้วกดบันทึกอีกครั้ง',
    STALE_VERSION: 'ข้อมูลของคุณเพิ่งถูกแก้จากอีกเครื่อง ระบบโหลดข้อมูลล่าสุดให้แล้ว ตรวจแล้วแก้ใหม่อีกครั้ง',
    BAD_NICKNAME: 'ชื่อเล่นต้องมี 1–30 ตัวอักษร',
    BAD_PHONE: CODE_TH.BAD_PHONE, PHONE_REQUIRED: 'กรุณากรอกเบอร์มือถือ (ลบเบอร์ไม่ได้)',
    BAD_PROFILE: 'ข้อมูลไม่ถูกต้อง ตรวจช่องที่มีข้อความสีแดง',
    DUPLICATE_NICKNAME: DUP_NICK_TH,
    GUEST_PROFILE_LOCKED: 'แขกแก้ข้อมูลเองไม่ได้ ติดต่อแอดมิน',
    NOT_SELF: 'แก้ได้เฉพาะข้อมูลของตนเอง',
    MEMBER_NOT_FOUND: 'ไม่พบข้อมูลสมาชิกของคุณ ลองปิดแอปแล้วเปิดใหม่',
    LOCK_BUSY: CODE_TH.LOCK_BUSY,
    WRITE_INTERRUPTED: 'บันทึกไม่สำเร็จเพราะระบบถูกขัดจังหวะ ยังไม่ได้เปลี่ยนอะไร ลองกดบันทึกอีกครั้ง',
    NETWORK: CODE_TH.NETWORK, TIMEOUT: CODE_TH.TIMEOUT
  };
  function profileErrorText(res) {
    if (!res) return 'บันทึกไม่สำเร็จ ลองใหม่อีกครั้ง';
    if (res.code === 'DUPLICATE_NICKNAME') return thaiServerText(res) || DUP_NICK_TH;
    if (res.code === 'BAD_PROFILE') {
      var e0 = (res.errors || [])[0];
      if (e0) return PROFILE_TH[e0.code] || thaiServerText(e0) || PROFILE_TH.BAD_PROFILE;
      return PROFILE_TH.BAD_PROFILE;
    }
    if (PROFILE_TH[res.code]) return PROFILE_TH[res.code];
    if (res.code === 'SCHEMA_OUTDATED') return schemaOutdatedText(res);
    var d = describeError(res);
    return INTERNAL_TEXT.test(d) ? 'บันทึกไม่สำเร็จ ลองใหม่อีกครั้ง' : d;
  }

  /**
   * ข้อความไทยของการมอบ/ถอนบทบาท (ข้อความเซิร์ฟเวอร์มีชื่อบทบาทภาษาอังกฤษ เช่น "organizer" → ใช้ข้อความนี้แทน)
   * ROLE_CONFLICT = 1 คน 1 บทบาทพิเศษ → บอกให้ถอนบทบาทเดิมก่อน
   */
  var ROLE_TH_NAME = { admin: 'แอดมิน', organizer: 'ผู้จัด', cashier: 'คนเก็บเงิน', player: 'สมาชิก' };
  var ROLE_ERR_TH = {
    ROLE_CONFLICT: 'สมาชิกคนนี้ถือบทบาทอื่นอยู่แล้ว (1 คน 1 บทบาทพิเศษ) ต้องถอนบทบาทเดิมก่อน แล้วจึงมอบบทบาทใหม่',
    // R3-AE: เซิร์ฟเวอร์รุ่นใหม่ตั้ง/ถอนแอดมินได้ — รหัสสองตัวนี้มาจากเซิร์ฟเวอร์รุ่นก่อน R3-AE เท่านั้น
    ADMIN_GRANT_NOT_ALLOWED: 'ระบบรุ่นที่ใช้อยู่ยังตั้งแอดมินจากหน้านี้ไม่ได้ (รออัปเดตระบบ) ระหว่างนี้ให้เจ้าของสคริปต์ตั้งให้',
    ADMIN_REVOKE_NOT_ALLOWED: 'ระบบรุ่นที่ใช้อยู่ยังถอนแอดมินจากหน้านี้ไม่ได้ (รออัปเดตระบบ) ระหว่างนี้ให้เจ้าของสคริปต์ถอนให้',
    LAST_ADMIN: 'ต้องมีแอดมินที่ล็อกอิน LINE ได้อย่างน้อย 1 คน จึงถอนแอดมินคนสุดท้ายไม่ได้ ตั้งแอดมินคนใหม่ก่อนแล้วจึงถอน',
    SELF_ROLE_CHANGE: 'เปลี่ยนบทบาทของตนเองไม่ได้ (ถอนแอดมินของตนเองได้อย่างเดียว เมื่อยังมีแอดมินคนอื่น)',
    ADMIN_NEEDS_LINE: 'มอบแอดมินได้เฉพาะคนที่ล็อกอิน LINE ได้',
    FORBIDDEN: 'มอบและถอนบทบาทได้เฉพาะแอดมิน',
    MEMBER_NOT_FOUND: 'ไม่พบสมาชิกนี้ หรือสมาชิกไม่ได้ใช้งานแล้ว ระบบโหลดรายชื่อล่าสุดให้แล้ว',
    ROLE_NOT_FOUND: 'ไม่พบบทบาทนี้ อาจถูกถอนจากอีกเครื่องแล้ว ระบบโหลดรายชื่อล่าสุดให้แล้ว',
    SESSION_REQUIRED: 'มอบผู้จัดต้องมีรอบนัดที่เปิดอยู่ก่อน',
    SESSION_NOT_FOUND: 'ไม่พบรอบนัดนี้ ระบบโหลดข้อมูลล่าสุดให้แล้ว',
    SESSION_CLOSED: 'รอบนัดนี้ปิดแล้ว',
    BAD_ROLE: 'บทบาทไม่ถูกต้อง',
    STALE_VERSION: 'ข้อมูลรอบเพิ่งเปลี่ยนจากอีกเครื่อง ระบบโหลดล่าสุดให้แล้ว ตรวจแล้วกดอีกครั้ง',
    VERSION_REQUIRED: 'หน้าจอไม่ได้ส่งเลขรุ่นข้อมูล (ต้องรีเฟรช)'
  };
  // (152) ผู้จัดประจำ: ข้อความเฉพาะของ setStandingOrganizer (รหัสอื่นใช้ข้อความบทบาทเดิม)
  var STANDING_ERR_TH = {
    ROLE_CONFLICT: 'คนนี้เป็นแอดมินหรือคนเก็บเงินอยู่ (1 คน 1 บทบาทพิเศษ) ต้องถอนบทบาทนั้นก่อน จึงตั้งเป็นผู้จัดประจำได้',
    STALE_VERSION: 'รายชื่อผู้จัดประจำเพิ่งเปลี่ยนจากอีกเครื่อง ระบบโหลดล่าสุดให้แล้ว ตรวจแล้วกดบันทึกอีกครั้ง',
    SELF_ROLE_CHANGE: 'ตั้งหรือถอนผู้จัดประจำของตนเองไม่ได้ ให้แอดมินคนอื่นทำให้'
  };
  function standingErrorText(res) { return res && STANDING_ERR_TH[res.code] ? STANDING_ERR_TH[res.code] : roleErrorText(res); }
  function roleErrorText(res) {
    if (!res) return 'เกิดข้อผิดพลาด';
    // คำตัดสิน (113)(114): ข้อความไทยของเซิร์ฟเวอร์เป็นหลัก
    if (res.code === 'ADMIN_NEEDS_LINE') return thaiServerText(res) || ROLE_ERR_TH.ADMIN_NEEDS_LINE;
    if (res.code === 'SCHEMA_OUTDATED') return schemaOutdatedText(res);
    if (ROLE_ERR_TH[res.code]) return ROLE_ERR_TH[res.code];
    var d = describeError(res);
    return INTERNAL_TEXT.test(d) || /\b(admin|organizer|cashier|player)\b/.test(d) ? 'เปลี่ยนบทบาทไม่สำเร็จ ลองใหม่อีกครั้ง' : d;
  }

  function createAdapter(opts) {
    opts = opts || {};
    var modules = opts.modules || {};
    var levels = opts.levels || dep('BadmintonLevels', '../../shared/levels.js');
    var M = modules.matching || dep('BadmintonMatching', '../../matching/matching.js');
    var BL = modules.billing || dep('BadmintonBilling', '../../billing/billing.js');
    var nowFn = opts.now || function () { return Date.now(); };
    var random = opts.random || Math.random;
    var delayRange = opts.delayMs || [120, 380];
    var sleep = opts.sleep || function (ms) { return new Promise(function (r) { setTimeout(r, ms); }); };
    /**
     * R3-Y โหมดจริง: opts.gas = { idToken(): string|Promise<string|null>, run?(): google.script.run, onUnauthenticated?(res) }
     *  ทุกคำสั่ง → google.script.run.apiExecute({commandId, auth:{idToken}, action, payload})
     *  ทุกมุมมอง → google.script.run.apiView(name, [{idToken}, ...args]) — ไม่สร้างเซิร์ฟเวอร์จำลอง ไม่ใช้ข้อมูลสมมติ
     * โหมดต้นแบบ: backend = เซิร์ฟเวอร์จำลองในเครื่อง (opts.backend หรือ BadmintonLocalBackend ที่หน้าต้นแบบโหลดไว้ / Node: local-backend.js)
     */
    var gas = opts.gas || null;
    function localBackendFactory() {
      if (G && G.BadmintonLocalBackend) return G.BadmintonLocalBackend;
      if (typeof require === 'function') { try { return require('./local-backend.js'); } catch (e) { return null; } }
      return null;
    }
    var backend = null;
    if (!gas) {
      var Backend = opts.backend ? null : localBackendFactory();
      if (!opts.backend && !Backend) throw new Error('ไม่ได้โหลดเซิร์ฟเวอร์จำลองของต้นแบบ (ต้องส่ง opts.backend หรือ opts.gas)');
      backend = opts.backend || Backend.create({ state: opts.initialState, snapshot: opts.snapshot, now: nowFn, matching: M, billing: BL });
    }
    var SID = backend ? backend.sessionId : null; // โหมดจริง: ได้จาก sessionInfo ของเซิร์ฟเวอร์ (sidP)
    var sim = { offline: false, randomConflict: false, slow: false };
    var calls = []; // บันทึกคำขอที่ส่งถึงเซิร์ฟเวอร์ (ใช้ทดสอบ adapter↔server)

    function authOf(actor) {
      if (actor && actor.memberId) return { memberId: actor.memberId };
      if (actor && actor.lineUserId) return { lineUserId: actor.lineUserId };
      return null;
    }
    var cidN = 0;
    function newCid() { cidN += 1; return 'C' + nowFn().toString(36) + '-' + cidN + '-' + Math.floor(random() * 1e6).toString(36); }
    function netError() { return { ok: false, code: 'NETWORK', message: CODE_TH.NETWORK }; }
    function net(fn, isMutation) {
      return function () {
        var args = arguments;
        // โหมดจริง: ไม่หน่วงเวลา/ไม่สุ่มชนกัน; ข้อผิดพลาดที่ไม่คาด (เช่นหน้าเว็บล่ม) = เน็ตหลุด ยังไม่บันทึก
        if (gas) {
          return Promise.resolve().then(function () { return sim.offline ? netError() : fn.apply(null, args); })
            .then(function (r) { return thaiStatusRes(clone(r)); }, function () { return netError(); });
        }
        var d = delayRange[0] + Math.floor(random() * (delayRange[1] - delayRange[0] + 1));
        return Promise.resolve(sleep(sim.slow ? d * 6 : d)).then(function () {
          if (sim.offline) return netError();
          if (isMutation && sim.randomConflict && random() < 0.5) return { ok: false, code: 'STALE_VERSION', message: CODE_TH.STALE_VERSION, simulated: true };
          return Promise.resolve(fn.apply(null, args)).then(function (r) { return thaiStatusRes(clone(r)); });
        });
      };
    }
    function send(action, actor, payload) {
      payload = Object.assign({}, payload || {});
      // R4-C: requestId ของคำสั่งคำขอจัดคู่ = รหัสคำขอ (ข้อมูล) ไม่ใช่ชื่อเดิมของ commandId
      var keepReq = !!MATCH_REQ_CMDS[action], cid = payload.commandId || (keepReq ? null : payload.requestId) || newCid();
      delete payload.commandId; if (!keepReq) delete payload.requestId;
      if (NEEDS_SESSION[action] && payload.sessionId == null) payload.sessionId = SID;
      var req = { action: action, commandId: cid, auth: authOf(actor), payload: payload, source: 'web' };
      calls.push(clone(req));
      return backend.execute(req, nowFn());
    }
    function read(name, actor, a1, a2) { return backend.read(name, authOf(actor), a1, a2); }

    // ---------------- R3-Y ตัวขนส่งโหมดจริง (google.script.run) — ทุกฟังก์ชันคืน Promise เสมอ ไม่ reject
    var LOGIN_REQUIRED = { ok: false, code: 'LOGIN_REQUIRED', message: LOGIN_REQUIRED_TH };
    /** เรียกฟังก์ชันฝั่ง Apps Script: args = อาร์กิวเมนต์ตามลำดับ; สำเร็จ = ผลของเซิร์ฟเวอร์, ล้ม (เน็ต/สคริปต์ล่ม) = NETWORK
     *  R3-AA: gas.transport === 'fetch' → POST JSON ไป gas.apiUrl (หน้า GitHub Pages) แทน google.script.run — ผลเท่ากันทุกคำสั่ง/มุมมอง */
    function gasCall(fnName, args) {
      if (gas.transport === 'fetch') return fetchCall(fnName, args);
      return new Promise(function (resolve) {
        var run = typeof gas.run === 'function' ? gas.run() : G.google && G.google.script && G.google.script.run;
        if (!run) { resolve(netError()); return; }
        var r = run.withSuccessHandler(function (x) { resolve(x && typeof x === 'object' ? x : { ok: false, code: 'BAD_RESPONSE', message: 'เซิร์ฟเวอร์ตอบกลับไม่ถูกต้อง ลองใหม่อีกครั้ง' }); })
          .withFailureHandler(function () { resolve(netError()); });
        if (typeof r[fnName] !== 'function') { resolve(netError()); return; }
        r[fnName].apply(r, args);
      });
    }

    // ---------------- R3-AA ตัวขนส่ง fetch (หน้าเว็บ static บน GitHub Pages → Apps Script /exec doPost) — docs/contracts.md "R3-AA"
    // body = สตริง JSON { op, ...ช่องตามสัญญาเดิม }:
    //   execute    { op, action, commandId, auth:{idToken}, payload }   (= apiExecute(request))
    //   view       { op, name, args:[{idToken}, ...] }                  (= apiView(name, args))
    //   uploadSlip { op, commandId, auth:{idToken}, payload }           (= apiUploadSlip(request))
    //   slipImage  { op, auth:{idToken}, payload }                      (= apiSlipImage(request))
    // fetch(apiUrl, {method:'POST', headers:{'Content-Type':'text/plain;charset=utf-8'}, body, redirect:'follow'}) — header นี้ตัวเดียว (simple request ไม่มี preflight)
    //   ไม่ใส่ credentials / mode:'no-cors'; token อยู่ใน body.auth เท่านั้น ไม่อยู่ใน URL; ไม่ log body
    // ผล: HTTP 200 เสมอ → อ่าน res.text() แล้ว JSON.parse เอง; parse ไม่ได้ (หน้า HTML error/โควตา/deploy ผิด) = SERVER_ERROR
    // หมดเวลา (หัวหน้าทีมตัดสิน): 30 วิ, สลิป 60 วิ — อ่าน (view) ลองซ้ำอัตโนมัติ 1 ครั้งเมื่อเน็ตหลุด/หมดเวลา;
    //   คำสั่ง (execute/uploadSlip) ไม่ส่งซ้ำเอง: ตอบ TIMEOUT "ไม่แน่ใจว่าบันทึกแล้ว" → ผู้ใช้กด "ลองอีกครั้ง" ใช้ commandId เดิม เซิร์ฟเวอร์บันทึกครั้งเดียว
    // กดซ้ำระหว่างรอ (commandId เดิม) = ใช้คำขอเดิม ไม่ POST ซ้ำ
    var FETCH_OP = { apiExecute: 'execute', apiView: 'view', apiUploadSlip: 'uploadSlip', apiSlipImage: 'slipImage' };
    var FETCH_TIMEOUT_MS = 30000, FETCH_UPLOAD_TIMEOUT_MS = 60000;
    var inflight = {};
    function fetchBody(fnName, args) {
      var op = FETCH_OP[fnName];
      if (!op) return null;
      // R3-AG: โหมดวัดเวลา (?debug=1) เท่านั้น → debug:true ให้เซิร์ฟเวอร์แนบ timing (op view/execute) — ปกติไม่ส่ง = รูปคำตอบเดิม
      var dbg = gas.debug === true || (typeof gas.debug === 'function' && gas.debug() === true);
      if (op === 'view') { var v = { op: op, name: args[0], args: args[1] }; if (dbg) v.debug = true; return v; }
      var r = args[0] || {}, b = { op: op };
      ['action', 'commandId', 'auth', 'payload', 'refresh'].forEach(function (k) { if (r[k] !== undefined) b[k] = r[k]; }); // แชท 24: refresh = ตัวเลือก boot ของหน้าถัดไป
      if (dbg && op === 'execute') b.debug = true;
      return b;
    }
    function timeoutError(op) {
      var mut = op === 'execute' || op === 'uploadSlip';
      return { ok: false, code: 'TIMEOUT', message: mut ? CODE_TH.TIMEOUT : CODE_TH.TIMEOUT_READ };
    }
    function serverError() { return { ok: false, code: 'SERVER_ERROR', message: CODE_TH.SERVER_ERROR }; }
    function fetchOnce(f, url, body, text) {
      var ms = +(body.op === 'uploadSlip' ? gas.uploadTimeoutMs || FETCH_UPLOAD_TIMEOUT_MS : gas.timeoutMs || FETCH_TIMEOUT_MS);
      return new Promise(function (resolve) {
        var done = false, ctl = null, timer;
        function finish(x) { if (done) return; done = true; clearTimeout(timer); resolve(x); }
        try { ctl = typeof G.AbortController === 'function' ? new G.AbortController() : null; } catch (e) { ctl = null; }
        timer = setTimeout(function () { try { if (ctl) ctl.abort(); } catch (e) { /* ignore */ } finish(timeoutError(body.op)); }, ms);
        var init = { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: text, redirect: 'follow' };
        if (ctl) init.signal = ctl.signal;
        Promise.resolve().then(function () { return f(url, init); }).then(function (res) {
          var st = res ? +res.status : 0;
          // GAS ตอบ 200 เสมอ: ไม่มีสถานะ/5xx = เซิร์ฟเวอร์ล่ม/เน็ต (NETWORK), สถานะอื่น = SERVER_ERROR
          if (!res || !(st >= 200 && st < 300)) return finish(!st || st >= 500 ? netError() : serverError());
          return Promise.resolve(res.text()).then(function (t) {
            var x; try { x = JSON.parse(t); } catch (e) { x = null; }
            finish(x && typeof x === 'object' && !Array.isArray(x) ? x : serverError());
          });
        }).then(null, function () { finish(netError()); });
      });
    }
    function fetchCall(fnName, args) {
      var body = fetchBody(fnName, args);
      if (!body) return Promise.resolve(netError());
      var url = typeof gas.apiUrl === 'string' ? gas.apiUrl.trim() : '';
      if (!/^https:\/\/[^\s]+$/.test(url)) return Promise.resolve({ ok: false, code: 'API_NOT_CONFIGURED', message: CODE_TH.API_NOT_CONFIGURED });
      var f = typeof gas.fetch === 'function' ? gas.fetch : (typeof G.fetch === 'function' ? G.fetch.bind(G) : null);
      if (!f) return Promise.resolve(netError());
      var text;
      try { text = JSON.stringify(body); } catch (e) { return Promise.resolve({ ok: false, code: 'BAD_REQUEST', message: CODE_TH.BAD_REQUEST }); }
      var key = body.commandId ? body.op + '|' + body.commandId : null;
      if (key && inflight[key]) return inflight[key];
      var p = fetchOnce(f, url, body, text);
      if (body.op === 'view') p = p.then(function (r) { return r && (r.code === 'NETWORK' || r.code === 'TIMEOUT') ? fetchOnce(f, url, body, text) : r; });
      if (key) { inflight[key] = p; p.then(function () { delete inflight[key]; }); }
      return p;
    }

    /** forWrite (QA-65): คำสั่ง/อัปโหลดสลิป/ดูรูปสลิป — liff-auth ไม่ใช้ token ในแท็บ รอ liff.init แล้วใช้ token ของบัญชีปัจจุบัน
     *  liff-auth ปฏิเสธด้วย ACCOUNT_CHANGED (บัญชีเปลี่ยนระหว่างรอ) → คืน { denied } ให้ withToken ตอบรหัสนี้โดยไม่ส่งถึงเซิร์ฟเวอร์ */
    function gasToken(forWrite) {
      return Promise.resolve().then(function () { return typeof gas.idToken === 'function' ? gas.idToken(forWrite ? { forWrite: true } : undefined) : null; })
        .then(function (t) { return typeof t === 'string' && t ? t : null; },
          function (e) { return e && e.code === 'ACCOUNT_CHANGED' ? { denied: e } : null; });
    }
    /** ส่ง idToken LIFF ทุกครั้ง; ไม่มี token = LOGIN_REQUIRED (ไม่ส่งถึงเซิร์ฟเวอร์); เซิร์ฟเวอร์ตอบ UNAUTHENTICATED (token เสีย/หมดอายุ) → แจ้ง gas.onUnauthenticated (ล็อกอินใหม่)
     *  NOT_REGISTERED (token ผ่านแต่ยังไม่สมัคร) ไม่แจ้ง — หน้าจอพาไปหน้าสมัครเอง */
    function withToken(fn, retried, forWrite) {
      return gasToken(forWrite).then(function (t) {
        if (t && t.denied) return { ok: false, code: 'ACCOUNT_CHANGED', message: t.denied.messageTh || 'บัญชี LINE ในเครื่องนี้เปลี่ยนไป คำสั่งนี้จึงยังไม่ถูกส่ง ตรวจแล้วกดใหม่อีกครั้ง' };
        if (!t) return clone(LOGIN_REQUIRED);
        return fn(t).then(function (res) {
          if (res && res.code === 'UNAUTHENTICATED' && typeof gas.onUnauthenticated === 'function') {
            var next = null;
            try { next = gas.onUnauthenticated(res, t, !!retried); } catch (e) { next = null; }
            // R3-AB: token ที่เก็บไว้ (ยิงก่อน liff.init) ถูกปฏิเสธ → ลองใหม่ครั้งเดียวด้วย token สด (commandId เดิม — เซิร์ฟเวอร์ปฏิเสธก่อนบันทึก)
            if (next === 'retry' && !retried) return withToken(fn, true, forWrite);
          }
          return res;
        });
      });
    }
    function argList(a) {
      var out = Array.prototype.slice.call(a).map(function (x) { return x === undefined ? null : x; });
      while (out.length && out[out.length - 1] === null) out.pop();
      return out;
    }
    /** อ่าน read model: ต้นแบบ = เซิร์ฟเวอร์จำลอง (sync ห่อ Promise), จริง = apiView(name, [{idToken}, ...]) */
    function readP(name, actor, a1, a2) {
      if (!gas) return Promise.resolve(read(name, actor, a1, a2));
      var rest = argList([a1, a2]);
      // แชท 24 (หน้าช้า): actor.__stale = วาดจากข้อมูลเดิมในหน่วยความจำ (หมดอายุแล้วได้ ≤ STALE_MAX_MS) ไม่ยิงคำขอ — ไม่มี = STALE_MISS (หน้าจอกลับไปโหลดปกติ)
      if (actor && actor.__stale) { var st = preloaded(name, rest, true); return Promise.resolve(st || { ok: false, code: 'STALE_MISS' }); }
      var hit = preloaded(name, rest);
      if (hit) return Promise.resolve(hit);
      var pg = preload;
      return withToken(function (t) { return gasCall('apiView', [name, [{ idToken: t }].concat(rest)]); }).then(function (r) {
        // แชท 24: ผลอ่านแยกของมุมมองที่ไม่อยู่ใน boot (เช่น eventAdminView) เก็บใน map เดิม → กลับมาหน้านี้ภายในอายุ map = 0 คำขอ
        //   เฉพาะ ok:true + map เดิม (คำสั่งเขียน/boot ใหม่/บัญชีเปลี่ยน = map ใหม่ → ไม่เก็บ) • อัปเดตเงียบ 20 วิ ลบช่องเหล่านี้ (หน้าปัจจุบันอ่านสดเหมือนเดิม)
        if (NET_KEEP[name] && r && r.ok === true && pg === preload && preloadFresh()) {
          var k = preKey(name, rest);
          if (!Object.prototype.hasOwnProperty.call(preload.map, k)) { preload.map[k] = r; (preload.net = preload.net || {})[k] = 1; }
        }
        return r;
      });
    }
    var NET_KEEP = { homeView: 1, eventListView: 1, eventView: 1, eventAdminView: 1, inviteView: 1, historicalMatches: 1, tableScore: 1, headToHead: 1 };
    /** มีผลในหน่วยความจำแล้ว (ไม่ยิงคำขอ) — ใช้ตัดสินว่าจะวาดหน้าแบบทยอย (ส่วนผู้จัดตามมาทีหลัง) หรือไม่ */
    function peek(name, rest, actor) { return !gas || !!preloaded(name, argList(rest), !!(actor && actor.__stale)); }
    /**
     * R3-AB มุมมองรวม boot (docs/contracts.md R3-AB ข้อ 2): ผลแต่ละช่องเก็บในหน่วยความจำของหน้านี้ชั่วคราว (ไม่ลง storage)
     * คีย์ = ชื่อมุมมอง + อาร์กิวเมนต์ชุดเดียวกับที่ readP ส่ง → หน้าที่ประกอบจากหลายมุมมองใช้ผลจาก boot โดยไม่ยิงซ้ำ
     * ใช้ได้จนกว่า clearPreload() / boot ใหม่ หรือเกิน PRELOAD_TTL_MS — คำสั่งใด ๆ (execute) ล้างทันที (R3-AC: ไม่ล้างเมื่อโหลดหน้าเสร็จแล้ว)
     */
    /**
     * R3-AC: boot ส่ง prefetch:true → เซิร์ฟเวอร์ส่งทุกมุมมองของทุกหน้าในคำขอเดียว (data.prefetch) → สลับหน้าใช้ผลในหน่วยความจำ ไม่ยิงคำขอใหม่
     * อายุ PRELOAD_TTL_MS (60 วิ; การอัปเดตเงียบทุก 20 วิ ของ app.js เรียก boot ใหม่จึงสดกว่านี้เสมอเมื่อแอปเปิดอยู่)
     * ล้างทันทีเมื่อมีคำสั่งเขียน (sendP) / เริ่ม boot ใหม่ / บัญชีเปลี่ยน (app.js) — หน่วยความจำของหน้าเท่านั้น ไม่ลง storage
     * ช่องที่ถูกปฏิเสธ ({ok:false}) เก็บตามเดิม → อ่านแล้วได้ผลนั้นทันที ไม่ยิงซ้ำ
     */
    var PRELOAD_TTL_MS = 60000, preload = { at: 0, map: {} };
    // แชท 24: ข้อมูลเดิมที่หมดอายุแล้วใช้ "วาดก่อน แล้วอัปเดตเงียบ" ได้ไม่เกิน 5 นาที (หน่วยความจำของหน้าเท่านั้น; คำสั่งเขียน/บัญชีเปลี่ยนล้างทันที)
    var STALE_MAX_MS = 300000;
    function preKey(name, rest) { return name + '|' + stableJson(rest); }
    function preloadFresh() { return !!preload.at && Date.now() - preload.at <= PRELOAD_TTL_MS; }
    function preloadUsable() { return !!preload.at && Date.now() - preload.at <= STALE_MAX_MS; }
    function preloaded(name, rest, stale) {
      if (!(stale ? preloadUsable() : preloadFresh())) return null;
      var k = preKey(name, rest);
      return Object.prototype.hasOwnProperty.call(preload.map, k) ? clone(preload.map[k]) : null;
    }
    // R3-AG: นับการล้างจากคำสั่งเขียน/บัญชีเปลี่ยน — ผล prefetch เบื้องหลังที่ส่งก่อนการล้างไม่ถูกนำมาเติม
    var writeGen = 0;
    function clearPreload() { preload = { at: 0, map: {} }; }
    /** มีผล boot ที่ยังใช้ได้ (มี sessionInfo) — app.js ใช้ตัดสินว่าสลับหน้าโดยไม่เรียก boot ใหม่ได้ */
    // แชท 24: partial = map จาก refresh ของคำสั่ง (มีแค่หน้าปัจจุบัน ไม่มี prefetch) → สลับหน้าใช้ boot 1 คำขอ (ได้ prefetch ทั้งชุดกลับมา) แทนอ่านแยกหลายตัว
    function hasMapSession() { return preloadFresh() && Object.prototype.hasOwnProperty.call(preload.map, preKey('sessionInfo', [])); }
    function hasPreload() { return !preload.partial && hasMapSession(); }
    /** แชท 24: map หมดอายุแล้วแต่ยังไม่เกิน STALE_MAX_MS → หน้าจอวาดข้อมูลเดิมทันทีแล้วอัปเดตเงียบ (stale-while-revalidate) */
    function hasStale() { return !preloadFresh() && preloadUsable() && Object.prototype.hasOwnProperty.call(preload.map, preKey('sessionInfo', [])); }
    /** อาร์กิวเมนต์ที่เซิร์ฟเวอร์ใช้ประกอบแต่ละช่องของ boot (ตรงกับ commands.js svc.boot และ readP ในไฟล์นี้) */
    function bootArgs(key, sid, o, res) {
      var filter = o.scope === 'today' ? { sessionId: sid } : {};
      switch (key) {
        case 'programView': case 'matchingView': case 'queueDetail': case 'billsView': case 'cashierView': return [key, [sid]];
        case 'historicalMatches': return [key, [{}]];
        case 'historicalMatchesDay': return ['historicalMatches', [{ dateBkk: o.dateBkk }]];
        case 'tableScore': return [key, [filter]];
        case 'headToHead': return [key, [o.otherId, filter]];
        case 'pendingLevels': case 'myProfile': case 'roleAdminView': return [key, []];
        // R4: home/event (eventView ไม่ระบุรายการ = รายการปัจจุบันที่เซิร์ฟเวอร์เลือก → ใช้รหัสจากผลเอง)
        case 'homeView': case 'eventListView': return [key, []];
        case 'eventView': { var ev = o.eventId || (res && res.ok && res.data && res.data.event ? res.data.event.eventId : null); return ev ? [key, [ev]] : null; }
        case 'inviteView': return o.inv ? [key, [o.inv]] : null;
        default: return null;
      }
    }
    /** รหัสรอบปัจจุบัน: ต้นแบบรู้ตั้งแต่สร้าง; จริง = sessionInfo ของเซิร์ฟเวอร์ (จำไว้) */
    function sidP() {
      if (!gas || SID) return Promise.resolve(SID);
      return readP('sessionInfo', null).then(function (r) { if (r && r.ok && r.data && r.data.sessionId) SID = r.data.sessionId; return SID; });
    }
    /** QA-57: commandId ของคำสั่งที่ยังไม่รู้ผล ตาม action + เนื้อหา (ไม่รวม commandId) */
    var unsureCid = {};
    function stableJson(x) {
      if (x === null || typeof x !== 'object') return JSON.stringify(x === undefined ? null : x);
      if (Array.isArray(x)) return '[' + x.map(stableJson).join(',') + ']';
      return '{' + Object.keys(x).sort().filter(function (k) { return x[k] !== undefined; })
        .map(function (k) { return JSON.stringify(k) + ':' + stableJson(x[k]); }).join(',') + '}';
    }
    /** ส่งคำสั่ง: ต้นแบบ = send เดิม, จริง = apiExecute (ไม่ส่ง source — เซิร์ฟเวอร์ตั้งเอง) */
    function sendP(action, actor, payload) {
      if (!gas) return Promise.resolve(send(action, actor, payload));
      payload = Object.assign({}, payload || {});
      // R4-C: requestId ของคำสั่งคำขอจัดคู่ = รหัสคำขอ (ข้อมูล) ไม่ใช่ชื่อเดิมของ commandId
      var keepReq = !!MATCH_REQ_CMDS[action], cid = payload.commandId || (keepReq ? null : payload.requestId) || newCid();
      delete payload.commandId; if (!keepReq) delete payload.requestId;
      var need = NEEDS_SESSION[action] && payload.sessionId == null;
      return (need ? sidP() : Promise.resolve(SID)).then(function (sid) {
        if (need && sid) payload.sessionId = sid;
        // QA-57 / คำตัดสิน 55: คำสั่งเดียวกัน (action + เนื้อหาเดิม) ที่ยังไม่รู้ผล (TIMEOUT/NETWORK) → ใช้ commandId เดิมเสมอ
        // ไม่ว่าจะกด "ลองอีกครั้ง" หรือกดปุ่มเดิมในฟอร์ม (หน้าจอสร้าง commandId ใหม่ทุกครั้งที่กด) จนกว่าจะได้ผลแน่นอน; แก้ค่าในฟอร์ม = เนื้อหาเปลี่ยน = commandId ใหม่
        var sig = action + '|' + stableJson(payload);
        if (unsureCid[sig]) cid = unsureCid[sig];
        calls.push({ action: action, commandId: cid, payload: clone(payload), source: 'gas' });
        clearPreload(); writeGen++; // ข้อมูลจะเปลี่ยน — ห้ามใช้ผล boot เดิม (รวมผล prefetch เบื้องหลังที่ยังไม่มาถึง)
        // แชท 24 (contracts "แชท 24" ข้อ 2): ขอข้อมูลหน้าถัดไปมากับคำสั่ง (refresh = ตัวเลือกชุดเดียวกับ boot) → ไม่ต้อง boot ซ้ำหลังกด
        var ro = bootOptsOf(refreshProvider ? refreshProvider() : null), wg = writeGen;
        return withToken(function (t) {
          var req = { commandId: cid, auth: { idToken: t }, action: action, payload: payload };
          if (ro.route) req.refresh = ro;
          return gasCall('apiExecute', [req]);
        }, false, true)
          .then(function (res) {
            if (res && typeof res === 'object' && res.refresh !== undefined) {
              var rf = res.refresh; res = Object.assign({}, res); delete res.refresh;
              // ใช้เมื่อได้ผล + ไม่มีคำสั่งเขียนอื่นตามมาระหว่างรอ → map ใหม่จากผลนี้; ไม่มี/ok:false = อ่านซ้ำแบบเดิม
              if (rf && rf.ok && wg === writeGen) { bootGen++; var ap = applyBoot(rf.data || {}, ro, null); if (ap && ap.ok) { preload.partial = true; res.refreshed = true; refreshedGen = writeGen; } }
            }
            var c = res && res.code;
            if (c === 'TIMEOUT' || c === 'NETWORK') unsureCid[sig] = cid;
            else if (c !== 'LOGIN_REQUIRED' && c !== 'API_NOT_CONFIGURED' && c !== 'ACCOUNT_CHANGED') delete unsureCid[sig]; // ยังไม่ได้ส่ง = คงสถานะเดิม; ได้คำตอบแน่นอนจากเซิร์ฟเวอร์ = ล้าง
            return res;
          });
      });
    }

    var api = {};
    COMMANDS.forEach(function (a) { api[a] = net(function (actor, payload) { return sendP(a, actor, payload); }, true); });
    // ความเข้ากันได้กับรุ่นก่อน: setRest({resting:false}) = clearRest
    api.setRest = net(function (actor, payload) {
      var p = Object.assign({}, payload || {}), resting = p.resting; delete p.resting;
      return sendP(resting === false ? 'clearRest' : 'setRest', actor, p);
    }, true);

    /**
     * R3-X: อัปโหลดรูปสลิป (หน้าจอย่อ/แปลงเป็น JPEG แล้ว) → { ok, data:{ slipFileRef } } แล้วหน้าจอส่ง submitSlip({billId, billVersion, slipFileRef}) ต่อ
     *  ระบบจริง (opts.gas): google.script.run.apiUploadSlip({commandId, auth:{idToken}, payload:{billId, mimeType, dataBase64}})
     *  ต้นแบบ: backend.uploadSlip ตรวจเงื่อนไขเดียวกับสัญญา แล้วคืนรหัสไฟล์สมมติตาม payload.scenario (ช่องนี้ใช้เฉพาะต้นแบบ ไม่ส่งถึง GAS)
     *  ไม่เก็บ base64 ในบันทึกคำขอ (calls) — จดแค่ขนาด
     */
    api.uploadSlip = function (actor, payload) {
      payload = payload || {};
      var cid = payload.commandId || newCid();
      var body = { billId: payload.billId, mimeType: payload.mimeType, dataBase64: payload.dataBase64 };
      if (gas) {
        if (sim.offline) return Promise.resolve({ ok: false, code: 'NETWORK', message: CODE_TH.NETWORK });
        calls.push({ action: 'uploadSlip', commandId: cid, payload: { billId: body.billId, mimeType: body.mimeType, base64Length: (body.dataBase64 || '').length }, source: 'gas' });
        return withToken(function (t) { return gasCall('apiUploadSlip', [{ commandId: cid, auth: { idToken: t }, payload: body }]); }, false, true);
      }
      return net(function () {
        calls.push({ action: 'uploadSlip', commandId: cid, auth: authOf(actor), payload: { billId: body.billId, mimeType: body.mimeType, base64Length: (body.dataBase64 || '').length }, source: 'web' });
        return backend.uploadSlip({ commandId: cid, auth: authOf(actor), payload: body }, payload.scenario || 'ok');
      }, true)();
    };

    /**
     * R3-X 3.1: เปิดดูรูปสลิป (เจ้าของบิล / คนเก็บเงินของรอบ — เซิร์ฟเวอร์ตรวจ slip.view) → { ok, data:{ mimeType, dataBase64 } }
     *  ระบบจริง: google.script.run.apiSlipImage({auth:{idToken}, payload:{paymentId}}); ต้นแบบ: service.slipImage กับที่เก็บจำลอง
     *  ผลไม่ถูกเก็บไว้ที่ใด (หน้าจอแสดงเป็น data URL ในหน้าต่างดูภาพแล้วทิ้ง)
     */
    api.slipImage = function (actor, payload) {
      var body = { paymentId: payload && payload.paymentId };
      if (gas) {
        if (sim.offline) return Promise.resolve({ ok: false, code: 'NETWORK', message: CODE_TH.NETWORK });
        return withToken(function (t) { return gasCall('apiSlipImage', [{ auth: { idToken: t }, payload: body }]); }, false, true); // QA-65: ไม่ใช่ op:view — รอ liff.init
      }
      return net(function () { return backend.slipImage(authOf(actor), body); })();
    };

    // ---------------- read model ของเซิร์ฟเวอร์ (ส่งตรง)
    // R3-Y: ทุกตัวผ่าน readP (ต้นแบบ = เซิร์ฟเวอร์จำลอง, จริง = apiView) และ sidP (รหัสรอบ)
    /** ตัวช่วย: อ่านมุมมองที่ต้องใช้รหัสรอบ */
    function readS(name, actor, extra) { return sidP().then(function () { return extra ? extra(SID) : readP(name, actor, SID); }); }
    api.session = net(function (actor) {
      return readP('sessionInfo', actor).then(function (r) { if (gas && r && r.ok && r.data && r.data.sessionId) SID = r.data.sessionId; return r; });
    });
    /**
     * R3-AB boot(actor, opts) — 1 คำขอแทน sessionInfo + มุมมองของหน้า (opts = { route, sessionId?, dateBkk?, scope?, otherId? })
     * คืนผลรูปเดียวกับ api.session (sessionInfo) แล้วเก็บช่อง views ไว้ให้ api.pages.<หน้า> ใช้ทันที (ไม่ยิงซ้ำ)
     * sessionInfo ไม่ผ่าน (NOT_REGISTERED/UNAUTHENTICATED/…) = คืนผลนั้นตรง ๆ; ต้นแบบ (ไม่มี gas) = เท่ากับ api.session
     * เซิร์ฟเวอร์รุ่นเก่าที่ไม่รู้จัก boot (UNKNOWN_VIEW) = กลับไปใช้ sessionInfo ตามเดิม
     */
    // QA-64 (คำตัดสิน 72): นับรุ่นของ boot — คำตอบของ boot ที่ถูกแทนแล้ว (เช่น token บัญชีเก่าที่มาช้ากว่า) ไม่ทับ preload/SID
    var bootGen = 0, bootUnknown = false; // R3-AG: เซิร์ฟเวอร์รุ่นเก่าไม่รู้จัก boot → ไม่ส่ง prefetchBoot
    /** ตัวเลือก boot ที่ส่งได้ (สตริงไม่ว่างเท่านั้น) — ใช้ทั้ง boot และ refresh ของคำสั่ง */
    function bootOptsOf(opts) {
      var o = {}; opts = opts || {};
      ['route', 'sessionId', 'dateBkk', 'scope', 'otherId', 'eventId', 'inv'].forEach(function (k) { if (typeof opts[k] === 'string' && opts[k]) o[k] = opts[k]; });
      return o;
    }
    /** แชท 24: หน้าจอบอกตัวเลือกของหน้าปัจจุบัน (ชุดเดียวกับ bootOpts ของ app.js) ให้คำสั่งขอ refresh มาด้วย */
    var refreshProvider = null, refreshedGen = -1;
    api.setRefreshOpts = function (fn) { refreshProvider = typeof fn === 'function' ? fn : null; };
    /** ครั้งเดียวหลังคำสั่งที่ได้ refresh: map ใหม่จากคำตอบคำสั่งยังใช้ได้ → การอ่านซ้ำหลังคำสั่งใช้ map นี้ (0 คำขอ) */
    api.takeRefreshed = function () { var ok = refreshedGen === writeGen && hasMapSession(); refreshedGen = -1; return ok; };
    api.boot = net(function (actor, opts) {
      if (!gas) return readP('sessionInfo', actor);
      var o = bootOptsOf(opts); opts = opts || {};
      var lite = opts.prefetch === false;
      if (!lite) o.prefetch = true; // R3-AC: เซิร์ฟเวอร์รุ่นเก่าไม่รู้จักช่องนี้ = คำตอบรูปเดิม
      // (101) อัปเดตเงียบ (lite): ไม่ล้าง map เดิมก่อนส่ง — คำตอบอัปเดตเฉพาะ sessionInfo + ช่องของหน้านั้น (อายุ map คงเดิม ไม่ยืด TTL ของหน้าอื่น)
      var keep = lite && preloadFresh() ? preload : null;
      clearPreload();
      var gen = ++bootGen;
      function current() { return gen === bootGen; }
      return readP('boot', actor, o).then(function (r) {
        lastTiming = timingOf(r); // R3-AG: เวลาฝั่งเซิร์ฟเวอร์ (ถ้ามี) สำหรับแถบวัดเวลา
        if (r && r.code === 'UNKNOWN_VIEW') {
          bootUnknown = true;
          if (!current()) return { ok: false, code: 'STALE_BOOT', stale: true };
          return readP('sessionInfo', actor).then(function (x) { if (current() && x && x.ok && x.data && x.data.sessionId) SID = x.data.sessionId; return x; });
        }
        if (!r || !r.ok) return r;
        var d = r.data || {}, si = d.sessionInfo || { ok: false, code: 'BAD_RESPONSE', message: 'เซิร์ฟเวอร์ตอบกลับไม่ถูกต้อง ลองใหม่อีกครั้ง' };
        if (!si.ok) return si;
        if (!current()) return { ok: false, code: 'STALE_BOOT', stale: true }; // มี boot ที่ใหม่กว่าแล้ว — ทิ้งผลนี้ (หน้าจอทิ้งด้วยลำดับ loadSeq)
        return applyBoot(d, o, keep);
      });
    });
    /** ผล boot (หรือ refresh ของคำสั่ง) → SID + preload map ใหม่; คืน sessionInfo (ไม่ผ่าน = คืนผลนั้น ไม่แตะ map) */
    function applyBoot(d, o, keep) {
        var si = d.sessionInfo || { ok: false, code: 'BAD_RESPONSE', message: 'เซิร์ฟเวอร์ตอบกลับไม่ถูกต้อง ลองใหม่อีกครั้ง' };
        if (!si.ok) return si;
        var sid = d.sessionId || (si.data && (si.data.sessionId || (si.data.session && si.data.session.sessionId))) || null;
        if (sid) SID = sid;
        var map = {}, at = Date.now();
        // (101) รุ่นเดียวกัน + รอบเดิม → ต่อยอด map เดิม (หน้าอื่นยังใช้ผล prefetch เดิมได้ถึงหมดอายุเดิม); รอบเปลี่ยน = เริ่มใหม่
        // แชท 24: ช่องที่อ่านแยก (preload.net) ไม่ต่อ — หน้าปัจจุบันอ่านสดทุกรอบอัปเดตเงียบเหมือนก่อนเก็บผล
        if (keep && keep.map && keep.sid === sid) { Object.keys(keep.map).forEach(function (k) { if (!(keep.net && keep.net[k])) map[k] = keep.map[k]; }); at = keep.at; }
        map[preKey('sessionInfo', [])] = si;
        Object.keys(d.views || {}).forEach(function (k) { var a = bootArgs(k, sid, o, d.views[k]); if (a) map[preKey(a[0], argList(a[1]))] = d.views[k]; });
        // R3-AC: prefetch = [{name, args, result}] (args ตัดแล้วแบบ argList) — ไม่ทับช่องจาก views; รูปผิด = ข้าม (หน้านั้นอ่านแยกตามเดิม)
        (Array.isArray(d.prefetch) ? d.prefetch : []).forEach(function (e) {
          if (!e || typeof e.name !== 'string' || !Array.isArray(e.args) || !e.result || typeof e.result !== 'object') return;
          var k = preKey(e.name, argList(e.args));
          // แชท 24: รายการคู่ (companion:true — eventListView/eventAdminView ของผู้จัด Event/แอดมิน) = ผลใหม่ของคำขอนี้ → ทับค่าเดิมได้ (รวมรอบอัปเดตเงียบ)
          if (e.companion === true || !Object.prototype.hasOwnProperty.call(map, k)) map[k] = e.result;
        });
        preload = { at: at, map: map, sid: sid, partial: !!(keep && keep.partial) };
        return si;
    }
    /**
     * R3-AG เปิดแอปครั้งแรกเร็วขึ้น: boot แรกขอเฉพาะหน้าปัจจุบัน (prefetch:false) แล้วหน้าจอเรียก prefetchBoot เบื้องหลัง 1 ครั้ง
     * ผลเติมลง map เดิมเฉพาะช่องที่ยังไม่มี (ไม่ทับผลที่ใหม่กว่า) — ทิ้งเมื่อมีคำสั่งเขียน/บัญชีเปลี่ยนระหว่างรอ, รอบเปลี่ยน, หรือ map หมดอายุ
     * ไม่ต่ออายุ map (อายุนับจาก boot แรก) — หน่วยความจำของหน้าเท่านั้น ไม่ลง storage
     */
    var lastTiming = null;
    function timingOf(r) {
      var x = r && (r.timing || (r.data && r.data.timing));
      if (!x || typeof x !== 'object') return null;
      var out = {};
      // contracts.md R3-AG: {authMs, readMs, reads, buildMs, totalMs, cacheHits, cacheMisses, tokenCached} — ตัวเลข/boolean เท่านั้น
      ['authMs', 'readMs', 'reads', 'buildMs', 'totalMs', 'cacheHits', 'cacheMisses'].forEach(function (k) { if (typeof x[k] === 'number' && isFinite(x[k])) out[k] = Math.round(x[k]); });
      if (typeof x.tokenCached === 'boolean') out.tokenCached = x.tokenCached;
      return Object.keys(out).length ? out : null;
    }
    api.bootTiming = function () { return lastTiming ? clone(lastTiming) : null; };
    api.prefetchBoot = function (actor, opts) {
      if (!gas) return Promise.resolve({ ok: false, code: 'NOT_LIVE', merged: 0 });
      // เซิร์ฟเวอร์ไม่รู้จัก boot / ยังไม่มีผล boot แรกในหน่วยความจำ (หมดอายุ/ถูกล้างแล้ว) = ไม่ส่ง (สลับหน้าอ่านแยกตามเดิม)
      if (bootUnknown || !preloadFresh()) return Promise.resolve({ ok: true, merged: 0, skipped: true });
      var o = { prefetch: true }; opts = opts || {};
      ['route', 'sessionId', 'dateBkk', 'scope', 'otherId', 'eventId', 'inv'].forEach(function (k) { if (typeof opts[k] === 'string' && opts[k]) o[k] = opts[k]; });
      var wg = writeGen;
      return readP('boot', actor, o).then(function (r) {
        var tm = timingOf(r);
        if (!r || !r.ok) return { ok: false, code: (r && r.code) || 'BAD_RESPONSE', merged: 0, timing: tm };
        var d = r.data || {}, si = d.sessionInfo;
        var sid = d.sessionId || (si && si.data && (si.data.sessionId || (si.data.session && si.data.session.sessionId))) || null;
        if (wg !== writeGen || !preloadFresh() || preload.sid !== sid || !si || !si.ok) return { ok: true, merged: 0, dropped: true, timing: tm };
        var n = 0, map = preload.map;
        function put(k, v) { if (!Object.prototype.hasOwnProperty.call(map, k)) { map[k] = v; n++; } }
        Object.keys(d.views || {}).forEach(function (k) { var a = bootArgs(k, sid, o, d.views[k]); if (a) put(preKey(a[0], argList(a[1])), d.views[k]); });
        (Array.isArray(d.prefetch) ? d.prefetch : []).forEach(function (e) {
          if (!e || typeof e.name !== 'string' || !Array.isArray(e.args) || !e.result || typeof e.result !== 'object') return;
          put(preKey(e.name, argList(e.args)), e.result);
        });
        return { ok: true, merged: n, timing: tm };
      });
    };
    api.clearPreload = function () { clearPreload(); writeGen++; };
    api.hasPreload = function () { return !!gas && hasPreload(); };
    api.hasStale = function () { return !!gas && hasStale(); };
    api.programView = net(function (actor) { return readS('programView', actor); });
    api.historicalMatches = net(function (actor, p) { return readP('historicalMatches', actor, p && p.dateBkk ? { dateBkk: p.dateBkk } : {}); });
    api.tableScore = net(function (actor, p) { return readS('tableScore', actor, function (s) { return readP('tableScore', actor, p && p.scope === 'today' ? { sessionId: s } : {}); }); });
    api.matchingView = net(function (actor) { return readS('matchingView', actor); });
    api.prefsView = net(function (actor, p) { return readS('prefsView', actor, function (s) { return readP('prefsView', actor, (p && p.memberId) || (actor && actor.memberId), s); }); });
    api.billsView = net(function (actor) { return readS('billsView', actor); });
    api.getBills = api.billsView; // ชื่อเดิม
    api.cashierView = net(function (actor) { return readS('cashierView', actor).then(function (r) { return r.ok ? { ok: true, data: normCash(r.data) } : r; }); });
    api.pendingLevels = net(function (actor) { return readP('pendingLevels', actor); });
    api.myProfile = net(function (actor) { return readP('myProfile', actor); });
    /**
     * จัดการบทบาท (แอดมินเท่านั้น — สิทธิ์ role.grant ตรวจที่เซิร์ฟเวอร์): roleAdminView(auth)
     * รูปที่หน้าจอใช้ (คัดเฉพาะช่องที่ต้องใช้ — ไม่มีเบอร์/LINE userId):
     *  { sessionId, sessionDate, members:[{ memberId, nickname, levelStatus, cashierInherited,
     *      roles:[{ roleId, role:'admin'|'organizer'|'cashier', sessionId|null, sessionDate|null }] }] }
     * เซิร์ฟเวอร์ยังไม่มีมุมมองนี้ = UNKNOWN_VIEW → หน้าจอแสดงโหมดมอบอย่างเดียวจากรายชื่อสาธารณะ
     */
    function normRoleAdmin(d) {
      d = d || {};
      var SPECIAL = { admin: 1, organizer: 1, cashier: 1 };
      // (152) ผู้จัดประจำ: ไม่อยู่ใน roles[] (ไม่มี roleId — ถอนด้วย setStandingOrganizer) • เซิร์ฟเวอร์รุ่นเก่าไม่มีช่อง = standingKnown:false (ซ่อนตัวเลือก)
      function so(x) { return x && typeof x === 'object' ? { fromDate: x.fromDate || null, label: x.label || 'ผู้จัดประจำ', effective: x.effective !== false } : null; }
      return { sessionId: d.sessionId || null, sessionDate: d.sessionDate || null,
        standingKnown: Array.isArray(d.standingOrganizers),
        standingOrganizers: (Array.isArray(d.standingOrganizers) ? d.standingOrganizers : []).filter(function (x) { return x && x.memberId; })
          .map(function (x) { return { memberId: x.memberId, nickname: x.nickname || x.memberId, fromDate: x.fromDate || null, effective: x.effective !== false }; }),
        standingOrganizersVersion: typeof d.standingOrganizersVersion === 'number' ? d.standingOrganizersVersion : 0,
        members: (d.members || []).filter(function (m) { return m && m.memberId; }).map(function (m) {
          return { memberId: m.memberId, nickname: m.nickname || m.memberId, levelStatus: m.levelStatus || 'confirmed', cashierInherited: !!m.cashierInherited,
            standingOrganizer: so(m.standingOrganizer),
            // R3-AD: ประเภท (แขก/สมาชิก) + มี LINE ไหม (ไม่ส่ง LINE userId จริง) — เซิร์ฟเวอร์รุ่นเก่าไม่มีช่อง = สมาชิก / ไม่ทราบ
            memberType: m.memberType === 'guest' ? 'guest' : 'member', hasLine: typeof m.hasLine === 'boolean' ? m.hasLine : null,
            roles: (m.roles || []).filter(function (r) { return r && r.roleId && SPECIAL[r.role] && r.active !== false; }).map(function (r) {
              return { roleId: r.roleId, role: r.role, sessionId: r.sessionId || null, sessionDate: r.sessionDate || null };
            }) };
        }) };
    }
    api.roleAdminView = net(function (actor) { return readP('roleAdminView', actor).then(function (r) { return r && r.ok ? { ok: true, data: normRoleAdmin(r.data) } : r; }); });

    // ---------------- R4 Home / ประลองยุทธ (docs/contracts.md หัวข้อ 7) ----------------
    // มุมมองตรงของเซิร์ฟเวอร์ (อาร์กิวเมนต์แรก = auth) — boot route home/event และ prefetch เติมผลไว้ในหน่วยความจำแล้วจะไม่ยิงซ้ำ
    api.homeView = net(function (actor) { return readP('homeView', actor); });
    api.eventListView = net(function (actor) { return readP('eventListView', actor); });
    api.eventView = net(function (actor, eventId, divisionId) { return readP('eventView', actor, eventId || null, divisionId || null); });
    api.eventAdminView = net(function (actor, eventId) { return readP('eventAdminView', actor, eventId || null); });
    api.inviteView = net(function (actor, inv) { return readP('inviteView', actor, inv || null); });
    /**
     * ประกอบหน้า Home (รูปที่ app.js วาด) จาก homeView (+ eventListView/eventAdminView เฉพาะผู้จัด Event/แอดมิน — สมาชิกยิง 1 มุมมองเท่านั้น)
     * ctx = { me, members, now } จาก sessionInfo (ข้อมูลสาธารณะ) — ไม่เก็บลงเครื่อง
     */
    /**
     * แชท 24 (หน้าช้า): ผู้จัด — eventListView กับ eventAdminView ยิงพร้อมกัน (เดิมต่อกันเป็นทอด)
     * opt.more(fn) = หน้าจอรับ "วาดทยอย": ส่วนสมาชิกขึ้นทันทีจาก homeView (organizer.pending) แล้วส่วนผู้จัดตามมาทาง fn(ผลเต็ม)
     *   ใช้เฉพาะเมื่อส่วนผู้จัดยังไม่อยู่ในหน่วยความจำ — มีแล้ว = คืนผลเต็มทันที (0 คำขอ)
     */
    api.homePage = function (actor, ctx, opt) {
      return api.homeView(actor).then(function (h) {
        if (!h || !h.ok) return h;
        if (!(h.data.flags && h.data.flags.canManageEvent)) return { ok: true, data: normHome(h.data, null, null, ctx) };
        var cur0 = (h.data.banner && h.data.banner.eventId) || null;
        var ready = peek('eventListView', [], actor) && (!cur0 || peek('eventAdminView', [cur0], actor));
        var pl = api.eventListView(actor);
        var pa = cur0 ? api.eventAdminView(actor, cur0) : pl.then(function (l) {
          var cur = l && l.ok && l.data.currentEventId || null;
          return cur ? api.eventAdminView(actor, cur) : null;
        });
        var full = Promise.all([pl, pa]).then(function (x) {
          var l = x[0], a = x[1];
          // ผลเต็มต้องรู้รายการ Season (ร่าง/ตัวเลือกแบนเนอร์) — อ่านไม่ได้ = ข้อผิดพลาดของส่วนผู้จัด (ส่วนสมาชิกยังอยู่)
          if (!l || !l.ok) return l || { ok: false, code: 'BAD_RESPONSE' };
          return { ok: true, data: normHome(h.data, l.data, a && a.ok ? a.data : null, ctx) };
        });
        if (!ready && opt && typeof opt.more === 'function') {
          var part = normHome(h.data, null, null, ctx);
          part.organizer.pending = true;
          opt.more(full);
          return { ok: true, data: part, partial: true };
        }
        return full.then(function (r) { return r && r.ok ? r : { ok: true, data: normHome(h.data, null, null, ctx) }; });
      });
    };
    /** ประกอบหน้าประลองยุทธ: q = { eventId?, divisionId?, inv? } — eventListView + eventView (+ inviteView เมื่อมีลิงก์คำเชิญ, + eventAdminView เฉพาะผู้จัด Event/แอดมิน) */
    /**
     * แชท 24 (หน้าช้า): ตัดการยิงต่อกันเป็นทอด — Season ที่ระบุมา (q.eventId) อ่าน eventView พร้อม eventListView;
     *   ผู้จัด (รู้จาก eventListView.flags) อ่าน eventView + eventAdminView พร้อมกัน (เดิม list → view → admin ทีละตัว)
     * opt.more(fn) = วาดทยอย: ส่วนสมาชิกขึ้นก่อน (adminPending) แล้วเครื่องมือผู้จัดตามมาทาง fn(ผลเต็ม) — เฉพาะเมื่อ eventAdminView ยังไม่อยู่ในหน่วยความจำ
     */
    api.eventPage = function (actor, q, ctx, opt) {
      q = q || {};
      var pi = q.inv ? api.inviteView(actor, q.inv) : Promise.resolve(null);
      var pv0 = q.eventId && !q.inv ? api.eventView(actor, q.eventId, q.divisionId || null) : null;
      return Promise.all([api.eventListView(actor), pi]).then(function (x) {
        var l = x[0], iv = x[1];
        if (!l || !l.ok) return l;
        var ivEvent = iv && iv.ok && iv.data && iv.data.event ? iv.data.event.eventId : null;
        var id = (iv && iv.ok && iv.data.role === 'partner' ? ivEvent : null) || q.eventId || l.data.currentEventId || ((l.data.events || [])[0] || {}).eventId || null;
        if (!id) return { ok: true, data: normEventPage(l.data, null, null, iv, ctx) };
        var pv = pv0 && id === q.eventId ? pv0 : api.eventView(actor, id, q.divisionId || null);
        var lf = l.data.flags, mgrL = lf ? !!lf.canManageEvent : null; // เซิร์ฟเวอร์รุ่นเก่าไม่มี flags = รู้จาก eventView (ทีละตัวเหมือนเดิม)
        var pa = mgrL ? api.eventAdminView(actor, id) : null;
        var adminReady = !mgrL || peek('eventAdminView', [id], actor);
        return pv.then(function (v) {
          if (v && !v.ok && (v.code === 'EVENT_NOT_FOUND' || v.code === 'DIVISION_NOT_FOUND') && (q.eventId || q.divisionId)) {
            // ลิงก์เก่า/Season ที่ถูกซ่อน → กลับไปรายการปัจจุบัน (ไม่ค้างหน้าผิดพลาด)
            return api.eventPage(actor, { inv: q.inv }, ctx, opt);
          }
          if (!v || !v.ok) return v;
          var mgr = v.data.flags && v.data.flags.canManageEvent;
          var padm = mgr ? (pa || api.eventAdminView(actor, id)) : Promise.resolve(null);
          var full = padm.then(function (a) { return { ok: true, data: normEventPage(l.data, v.data, a && a.ok ? a.data : null, iv, ctx) }; });
          if (mgr && !adminReady && opt && typeof opt.more === 'function') {
            var part = normEventPage(l.data, v.data, null, iv, ctx);
            part.adminPending = true;
            opt.more(padm.then(function (a) { return a && a.ok ? { ok: true, data: normEventPage(l.data, v.data, a.data, iv, ctx) } : (a || { ok: false, code: 'BAD_RESPONSE' }); }));
            return { ok: true, data: part, partial: true };
          }
          return full;
        });
      });
    };
    /**
     * คำสั่งประลองยุทธจากหน้าจอ → payload ตามสัญญา (contracts.md หัวข้อ 7): ใส่ expectedVersion จากข้อมูลบนจอ (d = ผล eventPage/homePage ล่าสุด)
     * เซิร์ฟเวอร์ตรวจสิทธิ์/เวลา/ระดับมือซ้ำทุกคำสั่ง — ที่นี่แปลงรูปเท่านั้น
     */
    api.eventCmd = function (name, actor, p, d) {
      p = p || {}; d = d || {};
      var cid = p.commandId, adm = d.admin || {};
      function divOf(id) { return ((d.event && d.event.divisions) || []).filter(function (x) { return x.divisionId === id; })[0] || null; }
      function entryOf(id) { return (adm.entries || []).filter(function (x) { return x.entryId === id; })[0] || null; }
      function annOf(id) { return (((d.organizer && d.organizer.announcements) || [])).filter(function (x) { return x.announcementId === id; })[0] || null; }
      function run(action, payload) { return api[action](actor, Object.assign({ commandId: cid }, payload)); }
      switch (name) {
        case 'applyTeam': return run('applyTeam', { eventId: p.eventId, divisionId: p.divisionId, partnerId: p.partnerId });
        case 'respondInvite': return run('respondInvite', { entryId: p.entryId, accept: p.accept === true });
        case 'withdrawInvite': return run('withdrawInvite', { entryId: p.entryId });
        case 'decideEntry': {
          var en = entryOf(p.entryId);
          return run('decideEntry', { entryId: p.entryId, expectedVersion: en ? en.version : null, decision: p.approve ? 'approve' : 'reject', reason: p.reason || undefined });
        }
        case 'startDivision': return run('startDivision', { divisionId: p.divisionId });
        case 'swapBracketSlots': { var dv = divOf(p.divisionId); return run('swapBracketSlots', { divisionId: p.divisionId, expectedVersion: dv ? dv.version : null, posA: +p.a, posB: +p.b }); }
        case 'confirmSchedule': { var dc = divOf(p.divisionId); return run('confirmSchedule', { divisionId: p.divisionId, expectedVersion: dc ? dc.version : null }); }
        case 'sendFixtureToProgram': return run('sendFixtureToProgram', { fixtureId: p.fixtureId, sessionId: (d.sendSessionIds || [])[0] || SID || null });
        case 'returnFixture': return run('returnFixture', { fixtureId: p.fixtureId });
        case 'setHomeBanner': return run('setHomeBanner', { eventId: p.eventId || null });
        case 'publishEvent': return run('publishEvent', { eventId: p.eventId, expectedVersion: p.expectedVersion != null ? p.expectedVersion : null });
        case 'saveEventDraft': {
          // ร่าง Event = 2 คำสั่ง: saveEventDraft (ข้อมูลหลัก) → saveDivisions (รุ่น) — commandId ของขั้นที่สองต่อท้าย -d (ลองใหม่ = ชุดเดิม)
          var body = { name: p.name, format: p.format || null, legs: p.format === 'league' ? +p.legs || null : null, regOpenAt: p.regOpenAt || null, regCloseAt: p.regCloseAt || null,
            playStartAt: p.playStartAt || null, playEndAt: p.playEndAt || null, description: p.description || null, rulesText: p.rulesText || null,
            coverImageRef: p.coverImageUrl || null };
          if (p.eventId) { body.eventId = p.eventId; body.expectedVersion = p.expectedVersion; }
          return run('saveEventDraft', body).then(function (r) {
            if (!r || !r.ok || !Array.isArray(p.divisions) || !p.divisions.length) return r;
            var divs = p.divisions.map(function (x, i) {
              var o = { name: x.name, capLevel: x.capLevel, allowedLevels: x.allowedLevels, requireCoreOne: !!x.requireCoreOne, rewardText: x.rewardText || null, sortOrder: i + 1 };
              if (x.divisionId) o.divisionId = x.divisionId;
              return o;
            });
            return api.saveDivisions(actor, { commandId: cid + '-d', eventId: r.data.eventId, expectedVersion: r.data.version, divisions: divs }).then(function (r2) {
              if (!r2 || !r2.ok) return r2;
              // แชท 22: เซิร์ฟเวอร์แก้แล้ว — eventVersion = รุ่นของแถว Events หลังเขียน ใช้ต่อกับ publishEvent ได้ทันที (ไม่อ่าน eventView ซ้ำ)
              var ver = r2.data && r2.data.eventVersion != null ? r2.data.eventVersion : r.data.version;
              return { ok: true, data: { eventId: r.data.eventId, seasonNo: r.data.seasonNo, status: r.data.status, version: ver } };
            });
          });
        }
        case 'saveAnnouncement': {
          var a0 = p.announcementId ? annOf(p.announcementId) : null;
          return run('saveAnnouncement', { announcementId: p.announcementId || undefined, expectedVersion: a0 ? a0.version : undefined, kind: 'notice', title: p.title, body: p.body || null, imageRef: p.imageUrl ? String(p.imageUrl).trim() : null,
            pinned: !!p.pinned, showFrom: p.showFrom || null, showUntil: p.showUntil || null, status: p.publish ? 'published' : (a0 && a0.status === 'published' ? 'published' : 'draft') });
        }
        case 'setAnnouncementStatus': {
          var a = annOf(p.announcementId);
          if (!a) return Promise.resolve({ ok: false, code: 'ANNOUNCEMENT_NOT_FOUND', message: 'ไม่พบประกาศ ระบบโหลดล่าสุดให้แล้ว' });
          if (p.status === 'hidden') return run('hideAnnouncement', { announcementId: a.announcementId, expectedVersion: a.version });
          if (p.move) {
            var list = (d.organizer.announcements || []).map(function (x) { return x.announcementId; }), i = list.indexOf(a.announcementId), j = i + p.move;
            if (j < 0 || j >= list.length) return Promise.resolve({ ok: true, data: { changed: false } });
            list[i] = list[j]; list[j] = a.announcementId;
            return run('reorderAnnouncements', { order: list });
          }
          // ปักหมุด/เผยแพร่ = บันทึกประกาศเดิมทั้งแถว (ต้องรู้ข้อความเดิม ไม่งั้นข้อความจะหาย — หน้าจอปิดปุ่มไว้)
          if (!a.bodyKnown) return Promise.resolve({ ok: false, code: 'BODY_UNKNOWN', message: 'เปิด "แก้ไข" เพื่อบันทึกประกาศนี้ใหม่' });
          return run('saveAnnouncement', { announcementId: a.announcementId, expectedVersion: a.version, kind: 'notice', title: a.title, body: a.body || null, imageRef: a.imageUrl || null,
            pinned: p.pinned != null ? !!p.pinned : !!a.pinned, showFrom: a.showFrom || null, showUntil: a.showUntil || null, status: p.status === 'published' ? 'published' : a.status === 'published' ? 'published' : 'draft' });
        }
        // แชท 22: งานผู้จัดช่วงท้าย Season — expectedVersion จากหน้าจอ (p) ก่อน ไม่มีจึงใช้ข้อมูลบนจอ (d); ข้อความผิดพลาดเป็นไทยผ่าน evErrText
        case 'cancelEvent': case 'reopenSeason': case 'publishRewardsAndClose': {
          var ev0 = d.event || {}, pe = { eventId: p.eventId || ev0.eventId, expectedVersion: p.expectedVersion != null ? p.expectedVersion : ev0.version != null ? ev0.version : null };
          if (name !== 'publishRewardsAndClose') pe.reason = p.reason || '';
          return run(name, pe).then(evErr);
        }
        case 'createDecider': return run('createDecider', { divisionId: p.divisionId }).then(evErr);
        case 'setManualStanding': {
          var dm = divOf(p.divisionId);
          return run('setManualStanding', { divisionId: p.divisionId, expectedVersion: p.expectedVersion != null ? p.expectedVersion : dm ? dm.version : null,
            order: (p.order || []).slice(), reason: p.reason || '' }).then(evErr);
        }
        case 'resolveEntryIssue': {
          var ei = entryOf(p.entryId), pr = { entryId: p.entryId, reason: p.reason || '' };
          if (ei && ei.version != null) pr.expectedVersion = ei.version;
          return run('resolveEntryIssue', pr).then(evErr);
        }
        case 'resolveFixtureReview': {
          var fr = ((d.fixtures) || []).filter(function (x) { return x.fixtureId === p.fixtureId; })[0];
          return run('resolveFixtureReview', { fixtureId: p.fixtureId, expectedVersion: p.expectedVersion != null ? p.expectedVersion : fr ? fr.version : null,
            decision: p.decision === 'keep' ? 'keep' : 'replay', reason: p.reason || '' }).then(evErr);
        }
        // แชท 23: เห็น confetti แล้ว — ผลล้มเหลวหน้าจอไม่แจ้งผู้ใช้ (ครั้งหน้าจะเห็นอีกครั้ง)
        case 'markRewardSeen': return run('markRewardSeen', { seasonNo: +p.seasonNo });
        default: return Promise.resolve({ ok: false, code: 'UNKNOWN_COMMAND', message: 'หน้าจอยังไม่รองรับคำสั่งนี้' });
      }
    };
    /**
     * แชท 22: ข้อความไทยของงานผู้จัดช่วงท้าย Season — รหัสที่ข้อความเซิร์ฟเวอร์มีชื่อรุ่น/จำนวน (EV_ERR_DETAIL) ใช้ข้อความเซิร์ฟเวอร์ถ้าเป็นไทยไม่มีรหัสภายใน
     * STALE_VERSION = 'conflict' (หน้าจอโหลดข้อมูลล่าสุดให้เอง)
     */
    var EV_ERR_TH = {
      STALE_VERSION: 'ข้อมูล Season นี้เพิ่งถูกแก้จากอีกเครื่อง ระบบโหลดข้อมูลล่าสุดให้แล้ว ตรวจอีกครั้งแล้วกดใหม่',
      VERSION_REQUIRED: 'หน้าจอยังไม่มีเลขรุ่นของข้อมูล ลองโหลดหน้านี้ใหม่แล้วกดอีกครั้ง',
      EVENT_ORGANIZER_ONLY: 'ทำได้เฉพาะผู้จัด Event และแอดมิน', ADMIN_ONLY: 'เปิดแก้ Season ที่ปิดแล้วได้เฉพาะแอดมิน',
      FORBIDDEN: 'บัญชีนี้ไม่มีสิทธิ์ทำรายการนี้', REASON_REQUIRED: 'ใส่เหตุผลก่อน (เก็บเป็นหลักฐานในระบบ)',
      LEAGUE_NOT_COMPLETE: 'รุ่นนี้ยังแข่งไม่ครบทุกแมตช์ สร้างเกมตัดสินได้หลังแข่งครบ',
      NO_DECIDER_NEEDED: 'ตอนนี้ไม่ต้องสร้างเกมตัดสินแล้ว (อาจมีคนสร้างไว้แล้ว) ระบบโหลดข้อมูลล่าสุดให้แล้ว',
      NOT_LEAGUE: 'ใช้ได้กับ League เท่านั้น', SEASON_CLOSED: 'ปิด Season แล้ว ต้องให้แอดมินเปิดแก้ก่อน',
      NO_ORGANIZER_DECISION_NEEDED: 'กลุ่มนี้ไม่ต้องให้ผู้จัดเรียงอันดับแล้ว ระบบโหลดข้อมูลล่าสุดให้แล้ว',
      BAD_ORDER: 'ลำดับทีมไม่ถูกต้อง (ต้องมีทุกทีมในกลุ่ม ไม่ซ้ำ) เรียงใหม่แล้วลองอีกครั้ง',
      OPPONENT_NOT_DECIDED: 'ยังไม่รู้คู่แข่งของแมตช์ถัดไป รอผลรอบก่อนแล้วจึงตัดสิน',
      SCHEDULE_NOT_CONFIRMED: 'ใช้ได้หลังยืนยันตาราง/สายแล้ว (ก่อนนั้นใช้ "ไม่อนุมัติ" แทน)',
      ENTRY_NOT_APPROVED: 'ใช้ได้กับทีมที่อนุมัติแล้วเท่านั้น',
      FIXTURE_NOT_IN_REVIEW: 'แมตช์นี้ไม่ได้รอพิจารณาแล้ว ระบบโหลดข้อมูลล่าสุดให้แล้ว',
      TEAMS_CHANGED: 'ทีมในแมตช์นี้เปลี่ยนแล้ว ใช้ผลเดิมไม่ได้ ให้เลือก "แข่งใหม่"',
      BAD_DECISION: 'เลือก "ใช้ผลเดิม" หรือ "แข่งใหม่"', EVENT_NOT_CLOSED: 'Season นี้ยังไม่ได้ปิด ไม่ต้องเปิดแก้',
      EVENT_HAS_LIVE_GAMES: 'มีแมตช์อยู่ใน Program ให้ผู้จัดของรอบคืนแมตช์ก่อน แล้วจึงยกเลิก',
      NEEDS_DECIDER: 'มีรุ่นที่ต้องแข่งเกมตัดสินก่อน', NEEDS_ORGANIZER_DECISION: 'มีรุ่นที่เกมตัดสินยังวนเสมอ รอผู้จัดเรียงอันดับก่อน',
      FIXTURES_OPEN: 'ยังมีแมตช์ค้าง (อยู่ใน Program หรือรอพิจารณา)', DIVISION_NOT_COMPLETE: 'มีรุ่นที่ยังแข่งไม่จบ',
      GAME_ALREADY_STARTED: 'เกมของแมตช์นี้เริ่มแล้ว บันทึกผลให้จบก่อน', EVENT_LOCKED: 'Season นี้ปิดหรือยกเลิกแล้ว ทำรายการนี้ไม่ได้',
      EVENT_NOT_ACTIVE: 'Season นี้ไม่ได้อยู่ในช่วงแข่งขัน', EVENT_NOT_FOUND: 'ไม่พบ Season นี้ ระบบโหลดข้อมูลล่าสุดให้แล้ว',
      DIVISION_NOT_FOUND: 'ไม่พบรุ่นนี้ ระบบโหลดข้อมูลล่าสุดให้แล้ว', ENTRY_NOT_FOUND: 'ไม่พบทีมนี้ ระบบโหลดข้อมูลล่าสุดให้แล้ว',
      FIXTURE_NOT_FOUND: 'ไม่พบแมตช์นี้ ระบบโหลดข้อมูลล่าสุดให้แล้ว'
    };
    var EV_ERR_DETAIL = { NEEDS_DECIDER: 1, NEEDS_ORGANIZER_DECISION: 1, FIXTURES_OPEN: 1, DIVISION_NOT_COMPLETE: 1, EVENT_HAS_LIVE_GAMES: 1, GAME_ALREADY_STARTED: 1, EVENT_NOT_ACTIVE: 1, EVENT_LOCKED: 1 };
    function evErrText(res) {
      if (!res || res.ok) return '';
      if (res.code === 'NETWORK' || res.code === 'TIMEOUT' || res.code === 'LOCK_BUSY') return describeError(res);
      var srv = thaiServerText(res);
      if (EV_ERR_DETAIL[res.code] && srv) return srv;
      return EV_ERR_TH[res.code] || srv || 'ทำรายการไม่สำเร็จ ลองใหม่อีกครั้ง (ถ้ายังไม่ได้ แจ้งแอดมิน)';
    }
    function evErr(res) {
      if (!res || res.ok) return res;
      var o = Object.assign({}, res);
      o.message = evErrText(res); o.errors = []; o.warnings = [];
      return o;
    }
    api.evErrText = evErrText;

    // ---------- R4 แปลงมุมมองเซิร์ฟเวอร์ → รูปที่หน้าจอวาด (ไม่มีเบอร์/LINE ID/เงิน — เซิร์ฟเวอร์ไม่ส่งมาอยู่แล้ว) ----------
    var EV_PHASE_TH = { draft: 'ร่าง', upcoming: 'เผยแพร่ รอเปิดรับ', registering: 'กำลังรับสมัคร', reg_closed: 'ปิดรับสมัคร', schedule_pending: 'รอยืนยันตาราง',
      in_progress: 'กำลังแข่งขัน', finished: 'จบฤดูกาล', cancelled: 'ยกเลิก' };
    var EV_ACTIVE = { awaiting_partner: 1, awaiting_approval: 1, approved: 1, review: 1 };
    function evPhaseOf(e, divs) {
      var s = e && e.status;
      if (s === 'draft' || s === 'cancelled' || s === 'finished' || s === 'in_progress' || s === 'schedule_pending') return s;
      if ((divs || []).some(function (x) { return x.status === 'schedule_pending'; })) return 'schedule_pending';
      return e.regPhase === 'open' ? 'registering' : e.regPhase === 'closed' ? 'reg_closed' : 'upcoming';
    }
    function httpsOr(u) { return typeof u === 'string' && /^https:\/\/\S+$/i.test(u) ? u : ''; }
    function memberIndex(ctx) { var m = {}; ((ctx && ctx.members) || []).forEach(function (x) { if (x && x.memberId) m[x.memberId] = x; }); return m; }
    function pubOf(mi) {
      return function (p) {
        if (!p) return null;
        var m = mi[p.memberId];
        return { memberId: p.memberId || null, nickname: p.nickname || (m && m.nickname) || 'สมาชิก', level: p.level != null ? p.level : (m ? m.level : null), guest: !!(m && m.memberType === 'guest') };
      };
    }
    function lvRank(c) { var i = (levels && levels.LEVELS || []).indexOf(c); return i < 0 ? 0 : 12 - i; }
    /** สิทธิ์สมัครเพื่อแสดงผลเท่านั้น (เซิร์ฟเวอร์ตรวจซ้ำตอน applyTeam/respondInvite) */
    function eligOf(m, dv) {
      if (!m) return { ok: false, message: 'ไม่พบข้อมูลสมาชิก' };
      if (m.levelStatus === 'pending' || !m.level) return { ok: false, code: 'LEVEL_UNVERIFIED', message: 'กรุณาให้ผู้จัดยืนยันระดับมือก่อนสมัคร' };
      if (lvRank(m.level) > lvRank(dv.capLevel)) return { ok: false, code: 'ABOVE_CAP', message: 'มือ ' + m.level + ' สูงกว่าเพดานรุ่น ' + dv.name + ' (' + dv.capLevel + ')' };
      if ((dv.allowedLevels || []).indexOf(m.level) === -1) return { ok: false, code: 'LEVEL_NOT_ALLOWED', message: 'รุ่น ' + dv.name + ' ไม่ได้เปิดรับมือ ' + m.level };
      return { ok: true, message: '' };
    }
    function divUi(x) {
      return { divisionId: x.divisionId, name: x.name, capLevel: x.capLevel, allowedLevels: (x.allowedLevels || []).slice(), rewardText: x.rewardText || '',
        status: x.status === 'started' && !x.scheduleConfirmed ? 'schedule_pending' : x.status, requireCoreOne: !!x.requireCoreOne, approvedCount: x.teamCount || 0, version: x.version };
    }
    function eventUi(e, divs) {
      var ph = evPhaseOf(e, divs);
      return { eventId: e.eventId, seasonNo: e.seasonNo, name: e.name, status: e.status, phase: ph, phaseLabel: EV_PHASE_TH[ph] || e.statusTh || ph, format: e.format || null, legs: e.legs || null,
        regOpenAt: e.regOpenAt || null, regCloseAt: e.regCloseAt || null, playStartAt: e.playStartAt || null, playEndAt: e.playEndAt || null,
        description: e.description || '', rulesText: e.rulesText || '', coverImageUrl: e.coverImageRef || '', version: e.version, cancelReason: e.cancelReason || null, divisions: divs || [] };
    }
    /** homeView (+ eventListView/eventAdminView ของผู้จัด) → รูปหน้า Home */
    function normHome(h, l, a, ctx) {
      ctx = ctx || {}; h = h || {};
      var mi = memberIndex(ctx), P = pubOf(mi), me = ctx.me || null, fl = h.flags || {};
      var out = { now: ctx.now || Date.now(), serverMode: true, permissions: { canManageEvent: !!fl.canManageEvent, canManageAnnouncements: !!fl.canManageEvent },
        banner: null, invites: [], sent: [], announcements: [], organizer: null };
      var b = h.banner;
      if (b) {
        var bu = eventUi(b, []), my = null;
        var ev0 = l && (l.events || []).filter(function (x) { return x.eventId === b.eventId; })[0];
        bu.teamCount = ev0 ? ev0.teamCount || 0 : 0;
        if (b.myTeam) {
          var t = b.myTeam, pl = (t.players || []).map(P);
          my = { entryId: t.entryId, divisionName: t.divisionName || null, status: t.status, inviter: pl[0], partner: pl[1], iAmInviter: !!(me && t.inviterId === me.memberId), decisionReason: t.decisionReason || '' };
        } else {
          var s0 = (h.mySentInvites || []).filter(function (x) { return x.eventId === b.eventId; })[0];
          if (s0) my = { entryId: s0.entryId, divisionName: s0.divisionName, status: 'awaiting_partner', inviter: me ? P({ memberId: me.memberId, nickname: me.nickname, level: me.level }) : null,
            partner: { nickname: s0.partnerNickname, noLevel: true }, iAmInviter: true, inviteRef: s0.inviteRef };
        }
        bu.myEntry = my;
        out.banner = bu;
      }
      out.invites = (h.myInvites || []).map(function (x) {
        return { entryId: x.entryId, eventId: x.eventId, seasonNo: x.seasonNo, eventName: x.eventName, divisionName: x.divisionName || '', inviter: { nickname: x.inviterNickname, noLevel: true },
          expiresAt: x.regCloseAt, inviteRef: x.inviteRef, status: 'awaiting_partner' };
      });
      out.sent = (h.mySentInvites || []).map(function (x) { return { entryId: x.entryId, eventId: x.eventId, divisionName: x.divisionName || '', partnerNickname: x.partnerNickname, inviteRef: x.inviteRef }; });
      var bodies = {};
      out.announcements = (h.announcements || []).filter(function (x) { return x.kind !== 'banner'; }).map(function (x) {
        bodies[x.announcementId] = x.body || '';
        return { announcementId: x.announcementId, title: x.title, body: x.body || '', imageUrl: httpsOr(x.imageRef), pinned: !!x.pinned, showUntil: null };
      });
      if (fl.canManageEvent) {
        var mp = h.managerPending || {}, evs = (l && l.events) || [];
        out.organizer = {
          kpis: [[mp.awaitingApproval || 0, 'รออนุมัติ', 'register', true], [(mp.entryReview || 0) + (mp.fixtureReview || 0), 'รอผู้จัดพิจารณา', 'schedule', true]],
          awaitingApproval: mp.awaitingApproval || 0,
          drafts: evs.filter(function (x) { return x.status === 'draft'; }).map(function (x) { return { eventId: x.eventId, seasonNo: x.seasonNo, name: x.name }; }),
          bannerEventId: b ? b.eventId : '',
          bannerChoices: evs.filter(function (x) { return x.status !== 'draft' && x.status !== 'cancelled'; }).map(function (x) { return { eventId: x.eventId, seasonNo: x.seasonNo, name: x.name }; }),
          announcements: ((a && a.announcements) || []).filter(function (x) { return x.kind !== 'banner'; }).sort(function (x, y) {
            return (y.pinned ? 1 : 0) - (x.pinned ? 1 : 0) || (x.sortOrder == null ? 1e9 : x.sortOrder) - (y.sortOrder == null ? 1e9 : y.sortOrder);
          }).map(function (x) {
            var now = out.now, vis = x.status === 'published' && (x.showFrom == null || x.showFrom <= now) && (x.showUntil == null || x.showUntil > now);
            // แชท 22: eventAdminView ส่ง body/imageRef ของทุกประกาศแล้ว (ร่าง/ซ่อนด้วย) → ปักหมุด/เผยแพร่ได้โดยข้อความไม่หาย; เซิร์ฟเวอร์รุ่นเก่าไม่มีช่อง = ใช้ข้อความจาก homeView
            var srvBody = Object.prototype.hasOwnProperty.call(x, 'body'), known = srvBody || Object.prototype.hasOwnProperty.call(bodies, x.announcementId);
            return { announcementId: x.announcementId, title: x.title, body: srvBody ? x.body || '' : known ? bodies[x.announcementId] : '', bodyKnown: known, imageUrl: httpsOr(x.imageRef), pinned: !!x.pinned, showFrom: x.showFrom || null,
              showUntil: x.showUntil || null, status: x.status, visibleNow: vis, version: x.version };
          })
        };
      }
      return out;
    }
    /** eventListView + eventView (+ eventAdminView, inviteView) → รูปหน้าประลองยุทธ (ข้อมูลของรุ่นที่เลือก 1 รุ่น) */
    function normEventPage(l, v, a, iv, ctx) {
      ctx = ctx || {}; l = l || {};
      var mi = memberIndex(ctx), P = pubOf(mi), meP = ctx.me || null, fl = (v && v.flags) || l.flags || {};
      var mg = !!fl.canManageEvent;
      var out = { now: ctx.now || Date.now(), serverMode: true, sendSessionIds: (fl.sendSessionIds || []).slice(),
        permissions: { canManageEvent: mg, canManageAnnouncements: mg, canApprove: mg, canStartDivision: mg, canSwapBracket: mg, canPublishRewards: mg,
          canEditResult: !!fl.canEditEventResult, canSendToProgram: !!fl.canSendToProgram, canRecordResult: !!fl.canSendToProgram, canReopenSeason: !!fl.canReopenSeason },
        seasons: (l.events || []).map(function (e) { var ph = evPhaseOf(e, []); return { eventId: e.eventId, seasonNo: e.seasonNo, name: e.name, phase: ph, phaseLabel: EV_PHASE_TH[ph] || ph }; }),
        event: null, divisionId: null, teams: [], fixtures: [], standings: {}, ko: {}, rewards: [], me: null, directory: [] };
      if (iv) {
        out.inviteLookup = iv.ok ? { found: true, mine: iv.data.role === 'partner', entryId: iv.data.entryId, status: iv.data.role === 'partner' ? iv.data.status : null, role: iv.data.role }
          : iv.code === 'INVITE_NOT_YOURS' ? { found: true, mine: false } : { found: false };
      }
      if (!v) return out;
      var divs = (v.divisions || []).map(divUi), divName = {};
      divs.forEach(function (x) { divName[x.divisionId] = x.name; });
      var e = eventUi(v.event, divs);
      out.event = e; out.divisionId = v.divisionId || null;
      var dsel = v.divisionId;
      out.teams = (v.teams || []).map(function (t) { return { entryId: t.entryId, divisionId: t.divisionId, status: t.status || 'approved', players: (t.players || []).map(P) }; });
      var fx = (v.fixtures || []).map(function (f) {
        return { fixtureId: f.fixtureId, divisionId: dsel, stage: f.stage, phase: f.phase, round: f.round, slot: f.slot, matchCode: f.matchCode || '', teamA: f.teamAId || null, teamB: f.teamBId || null,
          sourceA: f.sourceA || null, sourceB: f.sourceB || null, status: f.status, result: f.result || null, programGameId: f.programGameId || null, gameSeq: f.gameSeq,
          noDraw: f.drawAllowed === false, version: f.version, winnerEntryId: f.winnerEntryId || null };
      });
      out.fixtures = fx.filter(function (f) { return !f.matchCode || f.status !== 'draft' || mg; });
      var st = v.standings, real = fx.filter(function (f) { return f.status !== 'bye' && f.status !== 'void' && f.status !== 'draft'; });
      var playedN = real.filter(function (f) { return f.status === 'played' || f.status === 'walkover'; }).length;
      if (st && st.format === 'league' && dsel) {
        out.standings[dsel] = { provisional: !st.complete, totalMatches: real.length, playedMatches: playedN,
          needsDecider: !!st.needsDecider || !!(st.pendingDeciders && st.pendingDeciders.length), needsOrganizer: !!st.needsOrganizer,
          rows: (st.rows || []).map(function (r) { return { entryId: r.teamId, rank: r.rank == null ? null : r.rank, played: r.played || 0, w: r.won || 0, d: r.drawn || 0, l: r.lost || 0, remaining: r.remaining || 0, pts: r.points || 0,
            manual: !!r.manual }; }) };
      } else if (st && st.format === 'knockout' && dsel) {
        out.ko[dsel] = { known: (st.placements || []).map(function (x) { return { rank: x.rank, entryId: x.teamId, byWalkover: !!x.byWalkover }; }).sort(function (x, y) { return x.rank - y.rank; }),
          totalMatches: real.length, playedMatches: playedN, rounds: st.rounds || 0, finalPlayed: !!st.complete };
      }
      out.celebrate = !!(v.rewards && v.rewards.celebrate === true); // แชท 23: ผู้ดูคนนี้ยังไม่เคยเห็น confetti ของ Season ที่ประกาศล่าสุด
      out.rewards = ((v.rewards && v.rewards.items) || []).map(function (r) { return { divisionId: r.divisionId, rank: r.rank, status: 'published', players: (r.players || []).map(P) }; });
      var mine = (v.myEntries || []).map(function (en) {
        var pl = (en.players || []).map(P);
        return { entryId: en.entryId, eventId: en.eventId, seasonNo: e.seasonNo, eventName: e.name, divisionId: en.divisionId, divisionName: divName[en.divisionId] || '', status: en.status,
          inviter: pl[0], partner: pl[1], expiresAt: e.regCloseAt, decisionReason: en.decisionReason || '', inviteRef: en.inviteRef || undefined,
          iAmInviter: en.role === 'inviter', iAmPartner: en.role === 'partner' };
      });
      if (meP) {
        var act = mine.filter(function (x) { return EV_ACTIVE[x.status] && !(x.iAmPartner && x.status === 'awaiting_partner'); })[0];
        out.me = { memberId: meP.memberId, nickname: meP.nickname, level: meP.level || null, levelStatus: meP.levelStatus || 'confirmed', memberType: meP.memberType || 'member',
          entry: act || mine.filter(function (x) { return !(x.iAmPartner && x.status === 'awaiting_partner'); }).slice(-1)[0] || null,
          invites: mine.filter(function (x) { return x.iAmPartner && x.status === 'awaiting_partner'; }),
          eligibility: divs.map(function (dv) { var r = eligOf(meP, dv); return { divisionId: dv.divisionId, ok: r.ok, code: r.code || null, message: r.message || '' }; }) };
      }
      var inTeam = {};
      out.teams.forEach(function (t) { t.players.forEach(function (p) { if (p && p.memberId) inTeam[p.memberId] = 1; }); });
      out.directory = ((ctx.members) || []).map(function (m) {
        return { memberId: m.memberId, nickname: m.nickname, level: m.levelStatus === 'pending' ? null : m.level, levelStatus: m.levelStatus || 'confirmed', memberType: m.memberType || 'member',
          canApply: true, hasTeam: !!inTeam[m.memberId] };
      });
      if (a && mg) {
        var adm = { entries: [], draftSlots: {} }, meId = meP ? meP.memberId : null;
        adm.entries = (a.entries || []).map(function (en) {
          var pl = (en.players || []).map(P);
          return { entryId: en.entryId, divisionId: en.divisionId, divisionName: divName[en.divisionId] || '', status: en.status, inviter: pl[0], partner: pl[1],
            inviterConfirmedAt: null, partnerConfirmedAt: en.partnerConfirmedAt || null, decisionReason: en.decisionReason || '', version: en.version, eligibleNow: en.eligibleNow || null,
            selfTeam: !!meId && pl.some(function (p) { return p && p.memberId === meId; }) };
        });
        divs.forEach(function (dv) {
          if (dv.status !== 'schedule_pending') return;
          var br = (a.brackets || {})[dv.divisionId];
          if (br && Array.isArray(br.slots)) adm.draftSlots[dv.divisionId] = br.slots.slice();
          else if (e.format === 'league') adm.draftSlots[dv.divisionId] = adm.entries.filter(function (x) { return x.divisionId === dv.divisionId && x.status === 'approved'; }).map(function (x) { return x.entryId; });
        });
        // แชท 22: งานที่ผู้จัดต้องตัดสิน + ตัวอย่างรางวัล (ทุกรุ่น — eventAdminView ไม่ขึ้นกับรุ่นที่เลือก)
        adm.issues = (a.issues || []).map(function (x) {
          return { kind: x.kind, divisionId: x.divisionId, fixtureId: x.fixtureId || null, matchCode: x.matchCode || '',
            requests: (x.requests || []).map(function (q) { return { teams: (q.teams || []).slice(), positions: (q.positions || []).slice() }; }),
            groups: (x.groups || []).map(function (g) { return { teams: (g.teams || []).slice(), positions: (g.positions || []).slice(), reason: g.reason || '' }; }) };
        });
        adm.rewardPreview = (a.rewardPreview || []).map(function (x) { return { divisionId: x.divisionId, rank: x.rank, entryId: x.entryId, label: x.team || '', byWalkover: !!x.byWalkover }; });
        out.admin = adm;
      }
      return out;
    }
    api.normHome = normHome; api.normEventPage = normEventPage; api.EV_PHASE_TH = EV_PHASE_TH;
    /** R3-J: ดูยอดปรับปรุงก่อนยืนยัน (อ่านอย่างเดียว ไม่บันทึก) — ยอดทั้งหมดจากเซิร์ฟเวอร์/billing ไม่คำนวณที่หน้าจอ */
    api.previewShuttleAdjustment = net(function (actor, p) { p = p || {}; return readP('previewShuttleAdjustment', actor, { gameId: p.gameId, shuttles: p.shuttles }); });

    // ---------------- ประกอบหน้า (จาก read model เท่านั้น)
    function person(p) { return p ? { memberId: p.memberId, nickname: p.nickname, level: p.level } : null; }
    function ids(team) { return (team || []).map(function (p) { return p && p.memberId || null; }); }
    /** R3-Y: หน้าประกอบจากหลายมุมมอง — อ่านพร้อมกัน (โหมดจริงลดเวลารอ) ต้นแบบลำดับการอ่านเหมือนเดิม */
    function pageProgram(actor) {
      return sidP().then(function () { return Promise.all([readP('programView', actor, SID), readP('matchingView', actor, SID)]); })
        .then(function (rs) { return buildProgram(rs[0], rs[1]); });
    }
    function buildProgram(pv, mv) {
      if (!pv.ok) return pv;
      var d = pv.data, busy = {};
      d.courts.forEach(function (c) { ids(c.teamA).concat(ids(c.teamB)).forEach(function (id) { if (id) busy[id] = c.courtId; }); });
      var out = { sessionId: d.sessionId, queueVersion: d.queueVersion, max: d.maxQueue || QUEUE_MAX, myQueueNumbers: d.myQueueNumbers || [], myStatus: d.myStatus,
        nextGameId: d.nextGameId === undefined ? undefined : d.nextGameId, myCourt: d.myCourt || null, // R3-W / QA-45/46
        courts: d.courts.map(function (c) {
          return { courtId: c.courtId, status: c.status, statusText: c.statusText, gameId: c.gameId, gameSeq: c.gameSeq == null ? null : c.gameSeq, needsReplacement: !!c.needsReplacement,
            teamA: (c.teamA || []).map(person), teamB: (c.teamB || []).map(person), event: c.event ? clone(c.event) : undefined };
        }),
        queue: d.queue.map(function (q) {
          var all = ids(q.teamA).concat(ids(q.teamB));
          return { position: q.position, gameId: q.gameId, gameSeq: q.gameSeq == null ? null : q.gameSeq, statusText: q.statusText, label: q.label, needsReplacement: !!q.needsReplacement, isMine: !!q.isMine,
            teamA: q.teamA.map(person), teamB: q.teamB.map(person), sumA: q.sumA, sumB: q.sumB, delta: q.delta,
            event: q.event ? clone(q.event) : undefined, // แชท 22: ป้ายประลองยุทธ (ไม่มีคีย์ = เกมทั่วไป)
            waitingForPlayers: all.some(function (id) { return id && busy[id]; }) };
        }), roster: null };
      // ดูแลสมาชิก (เลิกตี/กลับมาตีแทน — 161): ผู้จัดของรอบเท่านั้น (R3-A) — ใช้ matchingView ซึ่งเซิร์ฟเวอร์ส่งให้ผู้จัดเท่านั้น
      // R4-C: คำขอจัดคู่ของฉัน + รายชื่อที่เลือกได้ (programView มีเสมอ; เซิร์ฟเวอร์รุ่นเก่าไม่มี = [])
      out.myMatchRequests = (d.myMatchRequests || []).map(normMatchRequest);
      out.requestCandidates = (d.requestCandidates || []).map(function (x) { return { memberId: x.memberId, nickname: x.nickname, level: x.level, hasPendingRequest: !!x.hasPendingRequest }; });
      out.requestsSupported = Array.isArray(d.requestCandidates);
      // (147 ข้อ 3) จุดแดงของผู้จัดของรอบ — matchingView ที่หน้านี้โหลดอยู่แล้ว (สมาชิกได้ FORBIDDEN = null)
      out.matchRequestCount = mv && mv.ok && mv.data.matchRequestCount != null ? +mv.data.matchRequestCount || 0 : null;
      if (mv && mv.ok) out.roster = mv.data.players.map(function (x) { return { memberId: x.memberId, nickname: x.nickname, level: x.level, status: x.status, restPending: !!x.restPending }; })
        .sort(function (a, b) { return a.memberId < b.memberId ? -1 : 1; });
      return { ok: true, data: out };
    }
    /** R4-C: คำขอจัดคู่ (myMatchRequests / matchingView.matchRequests) → รูปเดียวกันทั้งสองหน้า */
    function normMatchRequest(r) {
      var o = clone(r);
      o.teamA = (r.teamA || []).map(function (p) { return p && typeof p === 'object' ? person(p) : { memberId: p, nickname: null, level: null }; });
      o.teamB = (r.teamB || []).map(function (p) { return p && typeof p === 'object' ? person(p) : { memberId: p, nickname: null, level: null }; });
      o.warnings = r.warnings || []; o.blockers = r.blockers || [];
      o.canWithdraw = !!r.canWithdraw; o.canApprove = r.canApprove === undefined ? undefined : !!r.canApprove;
      return o;
    }
    function pageHistory(actor, p) {
      var wantDay = !!(p && /^\d{4}-\d{2}-\d{2}$/.test(p.dateBkk || ''));
      return Promise.all([readP('historicalMatches', actor, {}), wantDay ? readP('historicalMatches', actor, { dateBkk: p.dateBkk }) : null])
        .then(function (rs) { return buildHistory(rs[0], rs[1]); });
    }
    function buildHistory(all, day) {
      if (!all.ok) return all;
      var counts = {};
      all.data.games.forEach(function (g) { counts[g.dateBkk] = (counts[g.dateBkk] || 0) + 1; });
      var out = { date: null, today: dateKey(nowFn()), games: all.data.games, summary: null, prevDate: null, nextDate: null,
        datesWithGames: Object.keys(counts).sort().map(function (k) { return { date: k, games: counts[k] }; }) };
      if (day) {
        if (!day.ok) return day;
        out.date = day.data.date; out.games = day.data.games; out.summary = day.data.summary; out.prevDate = day.data.prevDate; out.nextDate = day.data.nextDate;
      }
      return { ok: true, data: out };
    }
    function pageTable(actor, p) {
      p = p || {};
      return sidP().then(function () {
        var filter = p.scope === 'today' ? { sessionId: SID } : {};
        var h2hWanted = !!(p.otherId && actor && p.otherId !== actor.memberId);
        return Promise.all([readP('tableScore', actor, filter), readP('historicalMatches', actor, {}),
          h2hWanted ? readP('headToHead', actor, p.otherId, filter) : null, readP('sessionInfo', actor)]);
      }).then(function (rs) { return buildTable(actor, p, rs[0], rs[1], rs[2], rs[3]); });
    }
    function buildTable(actor, p, ts, hm, r, si) {
      if (!ts.ok) return ts;
      if (!hm.ok) return hm;
      var byId = {}, names = {};
      hm.data.games.forEach(function (g) { byId[g.gameId] = g; g.teamA.concat(g.teamB).forEach(function (x) { if (x) names[x.memberId] = x.nickname; }); });
      var my = ts.data.myStats, games = my.games.map(function (x) {
        var g = byId[x.gameId] || {};
        // QA-36: เวลาเริ่มเกมจาก historicalMatches (ผลเกมสาธารณะ) — ไม่มี = null (หน้าจอใช้เวลาจบ)
        var st = x.startedAt != null ? x.startedAt : g.startedAt != null ? g.startedAt : null;
        return { gameId: x.gameId, endedAt: x.endedAt, startedAt: st, dateBkk: x.dateBkk, myTeam: x.team, result: x.result, setScore: x.setScore, outcome: x.outcome, points: x.points,
          courtId: g.courtId || null, teamA: g.teamA || [], teamB: g.teamB || [], gameSeq: x.gameSeq != null ? x.gameSeq : g.gameSeq != null ? g.gameSeq : null };
      });
      var h2h = null;
      if (r) {
        if (r.ok) {
          h2h = { otherId: p.otherId };
          ['asOpponents', 'asTeammates'].forEach(function (k) {
            var b = r.data[k];
            h2h[k] = { played: b.played, win: b.win, draw: b.draw, loss: b.loss, games: (b.games || []).map(function (x) {
              var ss = levels.setScore(x.result); return { gameId: x.gameId, endedAt: x.endedAt, startedAt: x.startedAt != null ? x.startedAt : (byId[x.gameId] || {}).startedAt || null, outcome: x.outcome, setScore: ss ? ss.text : '' }; }) };
          });
        }
      }
      // R3-C/R3-M: ระดับที่ยังรอยืนยันไม่แสดงเป็นระดับจริง — ใช้ levelStatus ของแถวถ้าเซิร์ฟเวอร์ส่ง ไม่ส่งใช้รายชื่อสาธารณะ (sessionInfo.members)
      var lst = {};
      if (si && si.ok) (si.data.members || []).forEach(function (m) { lst[m.memberId] = m.levelStatus; });
      var rows = ts.data.rows.map(function (r) {
        var pend = (r.levelStatus || lst[r.memberId]) === 'pending', x = clone(r);
        if (pend) x.level = null; x.levelPending = pend; return x;
      });
      return { ok: true, data: { scope: p.scope === 'today' ? 'today' : 'all', rows: rows, names: names,
        // R3-Q: คู่แข่งที่ฉันชนะ/แพ้บ่อย (ทุกรอบ ของผู้ขอเท่านั้น) • R3-R: คู่ที่ชนะมากที่สุด (ตามตัวกรองตาราง) — ไม่มีจากเซิร์ฟเวอร์ = ว่าง
        myStats: { memberId: actor.memberId, summary: my.summary, games: games, h2h: h2h,
          rivals: { beatMost: ((my.rivals || {}).beatMost || []).slice(0, 10), lostMost: ((my.rivals || {}).lostMost || []).slice(0, 10) } },
        topPairs: (ts.data.topPairs || []).slice(0, 10),
        notes: { tieBreak: 'คะแนนเท่ากัน เรียงตามชนะมากก่อน แล้วระดับมือสูงก่อน' } } };
    }

    // ---------------- Matching (ผู้จัด): matchingView + queueDetail ของเซิร์ฟเวอร์ → แบบจำลองสำหรับเครื่องมือจัดคู่
    function condList(pr) {
      if (!pr) return [];
      var o = [];
      ['mixed', 'heavy', 'control', 'controlled'].forEach(function (c) { if (pr[c]) o.push(c); });
      if (pr.likeIds && pr.likeIds.length) o.push('like');
      if (pr.dislikeIds && pr.dislikeIds.length) o.push('dislike');
      return o;
    }
    function shapeReadiness(r) {
      var codes = (r.errors || []).map(function (e) { return e.code; });
      var msg = (r.errors || []).map(function (e) { return e.message; }).join(' • ');
      var st = r.callable ? 'ready' : codes.indexOf('INCOMPLETE') !== -1 || codes.indexOf('RESTING') !== -1 || codes.indexOf('LEFT') !== -1 ? 'vacancy'
        : codes.indexOf('BUSY_ELSEWHERE') !== -1 ? 'waiting' : codes.indexOf('REST_GAP') !== -1 ? 'restRound' : 'blocked';
      return { state: st, message: r.callable ? 'พร้อมเรียก' + (r.restGap && r.restGap.waivedForShortage ? ' (คนพร้อมไม่พอสำหรับเว้นรอบ)' : '') : msg };
    }
    function courtCountOf(d) { var n = d && +d.courtCount; return n >= 1 && n <= 4 ? Math.floor(n) : 4; }
    function buildMatching(mvData, qdData) {
      var now = nowFn(), cs = mvData.callSeq || 0;
      var prefs = mvData.prefs || [], pmap = {};
      prefs.forEach(function (x) { pmap[x.memberId] = x; });
      var mPlayers = mvData.players.map(function (x) {
        return { memberId: x.memberId, nickname: x.nickname, level: x.level, status: x.status, restPending: !!x.restPending, queueSince: x.queueSince, readySince: x.queueSince,
          queueOrderSeq: x.queueOrderSeq, gamesPlayed: x.gamesPlayed || 0, lastCallSeqPlayed: x.lastCallSeqPlayed, arrivedAt: x.arrivedAt };
      });
      var bans = (mvData.organizerBans || []).map(function (b) { return { a: b.memberA, b: b.memberB }; });
      var waivers = (mvData.waivers || []).map(function (w) { return { draftOrGameId: w.gameId || w.draftOrGameId, memberId: w.memberId, condition: w.condition }; });
      var games = (qdData ? qdData.games : []).map(clone);
      var queued = games.filter(function (g) { return g.status === 'queued'; }).sort(function (a, b) { return a.queuePosition - b.queuePosition; });
      var active = games.filter(function (g) { return g.status === 'called' || g.status === 'playing'; }).sort(function (a, b) { return a.courtId - b.courtId; });
      var rank = {};
      if (M && typeof M.rotationOrder === 'function') M.rotationOrder({ players: mPlayers, now: now }).forEach(function (r, i) { rank[r.memberId] = r.position || i + 1; });
      var lvOf = {}; mPlayers.forEach(function (x) { lvOf[x.memberId] = x.level; });
      function sums(g) {
        var all = g.teamA.concat(g.teamB);
        if (all.some(function (x) { return !x || !levels.isLevel(lvOf[x]); })) return null;
        return levels.teamDelta([lvOf[g.teamA[0]], lvOf[g.teamA[1]]], [lvOf[g.teamB[0]], lvOf[g.teamB[1]]]);
      }
      var inp = { players: mPlayers, games: games, callSeq: cs, prefs: prefs, organizerBans: bans, waivers: waivers, now: now };
      queued.forEach(function (g) {
        g.position = g.queuePosition; g.sums = g.needsReplacement ? null : sums(g);
        g.readiness = M && typeof M.checkCall === 'function' ? shapeReadiness(M.checkCall(Object.assign({ game: g }, inp))) : { state: 'blocked', message: 'ไม่ได้โหลดโมดูลจัดคู่' };
      });
      active.forEach(function (g) { g.sums = g.needsReplacement ? null : sums(g); });
      var nx = M && typeof M.nextCallable === 'function' ? M.nextCallable(Object.assign({ queue: queued }, inp)) : null;
      var held = {}; active.forEach(function (g) { held[g.courtId] = true; });
      var players = mvData.players.map(function (x) {
        var pr = pmap[x.memberId];
        return { memberId: x.memberId, nickname: x.nickname, level: x.level, status: x.status, restPending: !!x.restPending, arrivedAt: x.arrivedAt,
          waitedMin: x.status === 'ready' && x.queueSince != null ? Math.max(0, Math.floor((now - x.queueSince) / MIN)) : null,
          netWaitMin: x.netWaitBeforeRestMs != null ? Math.floor(x.netWaitBeforeRestMs / MIN) : null,
          rotationRank: rank[x.memberId] || null, gamesPlayed: x.gamesPlayed || 0, queueNumbers: x.queueNumbers || [], restRound: !!x.restRoundBlocked,
          mixedType: pr ? pr.mixedType || null : null, conditions: condList(pr), prefs: pr || null };
      }).sort(function (a, b) { return a.memberId < b.memberId ? -1 : 1; });
      return { sessionId: mvData.sessionId, callSeq: cs, queueVersion: mvData.queueVersion, now: now, max: QUEUE_MAX, levels: levels.LEVELS.slice(),
        // R3-AF (105): เสนอเฉพาะสนามที่เปิดของรอบ 1..courtCount (เซิร์ฟเวอร์รุ่นเก่าไม่มีช่อง = 4 สนาม; server ตรวจซ้ำ COURT_NOT_IN_SESSION)
        courtCount: courtCountOf(mvData), freeCourts: [1, 2, 3, 4].filter(function (c) { return c <= courtCountOf(mvData) && !held[c]; }),
        players: players, queue: queued, active: active,
        suggestedCallGameId: nx && nx.game ? nx.game.gameId : null,
        organizerBans: (mvData.organizerBans || []).map(function (b) { return { banId: b.banId, a: b.memberA, b: b.memberB }; }),
        waivers: mvData.waivers || [], detailAvailable: !!qdData,
        _in: { players: mPlayers, games: games, prefs: prefs, organizerBans: bans, waivers: waivers, callSeq: cs } };
    }
    function pageMatching(actor) {
      return sidP().then(function () { return Promise.all([readP('matchingView', actor, SID), readP('queueDetail', actor, SID)]); })
        .then(function (rs) { return buildMatchingPage(rs[0], rs[1]); });
    }
    function buildMatchingPage(mv, qd) {
      if (!mv.ok) return mv;
      var qdData = qd.ok ? clone(qd.data) : null;
      // 5f: matchingView.games ของเซิร์ฟเวอร์เป็นต้นฉบับของ version/format/minLevel/pairType (เกม queued/called);
      // ทีมและเกมที่กำลังเล่นยังมาจาก queueDetail (เซิร์ฟเวอร์ยังไม่มี = ส่วนแทนชั่วคราว)
      if (qdData && Array.isArray(mv.data.games)) {
        var meta = {}; mv.data.games.forEach(function (g) { meta[g.gameId] = g; });
        qdData.games.forEach(function (g) {
          var x = meta[g.gameId]; if (!x) return;
          ['version', 'format', 'minLevel', 'pairType', 'needsReplacement', 'queuePosition', 'courtId', 'status', 'gameSeq', 'event'].forEach(function (k) { if (x[k] !== undefined) g[k] = x[k]; }); // แชท 22: event = ป้ายประลองยุทธ (มีเฉพาะเกมที่มี fixtureId)
        });
      }
      var md = buildMatching(mv.data, qdData);
      // R4-C: คำขอที่รออนุมัติ (ผู้จัดของรอบ) + จำนวนสำหรับจุดแดง (147 ข้อ 3)
      md.matchRequests = (mv.data.matchRequests || []).map(normMatchRequest);
      md.matchRequestCount = mv.data.matchRequestCount != null ? +mv.data.matchRequestCount || 0 : md.matchRequests.length;
      return { ok: true, data: md, standin: { queueDetail: !!(qd && qd.standin) } };
    }
    /** cashierView: รองรับทั้งรูปแบบสัญญา R3-F (drinkItems, shuttleStatus, teamA:[{memberId,nickname}]) และรูปแบบเดิม (prices.drinkPrices, shuttlesConfirmed) */
    function normCash(c) {
      var out = clone(c), pr = c.prices || {};
      out.sessionVersion = c.sessionVersion != null ? c.sessionVersion : c.version;
      out.version = out.sessionVersion;
      var legacy = Array.isArray(pr.drinkPrices) ? pr.drinkPrices : [];
      out.drinkItems = (c.drinkItems || legacy.filter(function (d) { return d.active !== false; })).map(function (d) { return { itemId: d.itemId || null, item: d.item, unitPriceSatang: d.unitPriceSatang }; });
      out.removedDrinkItems = (c.removedDrinkItems || legacy.filter(function (d) { return d.active === false; })).map(function (d) { return { itemId: d.itemId || null, item: d.item, unitPriceSatang: d.unitPriceSatang, removedAt: d.removedAt || null }; });
      out.prices = { courtFeeSatang: pr.courtFeeSatang == null ? null : pr.courtFeeSatang, shuttlePriceSatang: pr.shuttlePriceSatang == null ? null : pr.shuttlePriceSatang,
        fromClub: pr.fromClub || null, drinkPrices: out.drinkItems };
      // cashierView ส่งให้คนเก็บเงินของรอบเท่านั้น (เซิร์ฟเวอร์ตรวจ) และ prices.set ก็เป็นสิทธิ์ของคนเก็บเงินของรอบ
      out.canSetPrices = c.canSetPrices != null ? !!c.canSetPrices : true;
      var sum = { games: 0, none: 0, unconfirmed: 0, confirmed: 0 };
      out.games = (c.games || []).map(function (g) {
        var x = clone(g);
        x.teamA = (g.teamA || []).map(function (p) { return p && typeof p === 'object' ? p.memberId : p; });
        x.teamB = (g.teamB || []).map(function (p) { return p && typeof p === 'object' ? p.memberId : p; });
        x.shuttleStatus = g.shuttleStatus || (g.shuttles == null ? 'none' : g.shuttlesConfirmedAt || g.shuttlesConfirmed === true ? 'confirmed' : 'unconfirmed');
        x.resultRecorded = g.status === 'finished' || (g.status === 'cancelled' && !!g.startedAt);
        x.canConfirm = g.canConfirm != null ? !!g.canConfirm : x.resultRecorded && x.shuttleStatus === 'unconfirmed' && !c.billsFrozenAt;
        sum.games++; sum[x.shuttleStatus] = (sum[x.shuttleStatus] || 0) + 1;
        return x;
      });
      out.summary = c.summary || sum;
      var price = {}; out.drinkItems.concat(out.removedDrinkItems).forEach(function (d) { if (d.itemId) price[d.itemId] = d.unitPriceSatang; price[d.item] = d.unitPriceSatang; });
      out.drinks = (c.drinks || []).map(function (d) { var x = clone(d); if (x.unitPriceSatang == null) x.unitPriceSatang = price[d.itemId] != null ? price[d.itemId] : price[d.item]; return x; });
      return out;
    }
    function pageExpenses(actor) {
      return sidP().then(function () { return Promise.all([readP('billsView', actor, SID), readP('cashierView', actor, SID)]); })
        .then(function (rs) {
          var b = rs[0], c = rs[1]; if (!b.ok) return b;
          var out = { bills: b.data, cash: null }, want = {};
          if (c.ok) { out.cash = normCash(c.data); return { ok: true, data: out }; }
          // สมาชิก: ชื่อเกม "สนาม • เวลาจบ" แทนรหัสเกมในบิล — จากผลเกมสาธารณะ (historicalMatches ทุกคนเห็นอยู่แล้ว) เฉพาะเกมในบิลของตนเอง
          (b.data.bills || []).forEach(function (x) {
            (x.lines || []).forEach(function (l) { if (l.type === 'shuttle' && l.ref) want[l.ref] = 1; });
            (x.extras || []).forEach(function (e) { (e.gameIds || []).forEach(function (id) { want[id] = 1; }); (e.lines || []).forEach(function (l) { if (l.ref) want[l.ref] = 1; }); });
            (x.pendingExtraGameIds || []).forEach(function (id) { want[id] = 1; });
          });
          if (!Object.keys(want).length) return { ok: true, data: out };
          return readP('historicalMatches', actor, {}).then(function (h) {
            out.games = {};
            // QA-36: ชื่อเกมใช้เวลาเริ่ม (startedAt) ให้ตรงกับรายการปรับปรุงบิล — endedAt เก็บไว้สำรองเมื่อเซิร์ฟเวอร์รุ่นเก่าไม่มี startedAt
            if (h.ok) (h.data.games || []).forEach(function (r) { if (want[r.gameId]) out.games[r.gameId] = { gameId: r.gameId, gameSeq: r.gameSeq == null ? null : r.gameSeq, courtId: r.courtId, startedAt: r.startedAt == null ? null : r.startedAt, endedAt: r.endedAt }; });
            return { ok: true, data: out };
          });
        });
    }
    api.pages = {
      program: net(pageProgram), history: net(pageHistory), table: net(pageTable), matching: net(pageMatching), expenses: net(pageExpenses),
      // (146) หน้า ?view=levels ขอ includeConfirmed:true → data.confirmed = สมาชิกที่ยืนยันระดับแล้ว (memberId, nickname, verifiedLevel, memberType, version) ไม่มีเบอร์
      members: net(function (actor, p) { return p && p.includeConfirmed ? readP('pendingLevels', actor, { includeConfirmed: true }) : readP('pendingLevels', actor); }),
      register: net(function (actor) { return readP('myProfile', actor); })
    };

    // ---------------- เครื่องมือผู้จัด (คำนวณฝั่งหน้าจอ ผลเป็นข้อเสนอเท่านั้น)
    /** เงื่อนไขรายคนใช้เฉพาะเกม "มีเงื่อนไข"; เกมปกติส่งแค่เพศที่สมาชิกระบุเอง (ใช้ตรวจรูปแบบคู่ 5f) */
    function prefsFor(model, format) {
      if (format === 'conditional') return model._in.prefs;
      return model._in.prefs.map(function (x) { return { memberId: x.memberId, mixedType: x.mixedType }; });
    }
    function existing(model, exceptId) { return model.queue.filter(function (g) { return g.gameId !== exceptId; }); }
    var tools = {
      /** ตัวเลือกผู้เล่นสำหรับช่องเลือก (R3-2): matching.eligibleForSlot กรอง/เรียงตามขั้นต่ำ + รูปแบบคู่ */
      eligible: function (model, p) {
        p = p || {};
        if (M && typeof M.eligibleForSlot === 'function') {
          var r = M.eligibleForSlot({ players: model._in.players, minLevel: p.minLevel || null, pairType: p.pairType || null, prefs: prefsFor(model, 'normal'),
            lockedIds: (p.lockedIds || []).filter(Boolean), existingQueue: existing(model, p.exceptGameId), now: model.now });
          return { list: r.list || [], need: r.need || null, conflicts: r.conflicts || [], engine: 'matching.eligibleForSlot' };
        }
        // ยังไม่มีฟังก์ชันในโมดูล: แสดงตามลำดับรอเท่านั้น (ไม่กรอง) — เซิร์ฟเวอร์/checkManual ตรวจตอนบันทึก
        return { list: model.players.filter(function (x) { return x.status !== 'left' && x.status !== 'registered'; })
          .sort(function (a, b) { return (a.rotationRank || 999) - (b.rotationRank || 999) || (a.memberId < b.memberId ? -1 : 1); })
          .map(function (x) { return { memberId: x.memberId, nickname: x.nickname, level: x.level, position: x.rotationRank, waitedMin: x.waitedMin,
            eligible: x.status !== 'resting' && !x.restPending, busyNow: x.status === 'playing' || x.status === 'called',
            reasons: x.status === 'resting' || x.restPending ? [{ code: 'RESTING', message: x.restPending ? 'เลิกหลังเกมนี้' : 'เลิกตีแล้ว' }] : [] }; }), need: null, conflicts: [], engine: 'fallback-order' };
      },
      /** Auto Matching: 0 คน = auto (count/fillAll), 1–3 คน = semi ล็อกคนที่เลือก (1 เกม) — สัญญา 5f */
      plan: function (model, p) {
        if (!M) return { ok: false, code: 'MATCHING_MISSING', message: 'ยังไม่ได้โหลดโมดูลจัดคู่' };
        var slots = (p.slots || ['', '', '', '']).map(function (x) { return x || null; }), locked = slots.filter(Boolean);
        var room = QUEUE_MAX - model.queue.length;
        if (room <= 0) return { ok: false, code: 'QUEUE_FULL', message: CODE_TH.QUEUE_FULL };
        var mode = locked.length ? 'semi' : 'auto', format = p.format === 'conditional' ? 'conditional' : 'normal';
        var input = { players: model._in.players, games: model._in.games, existingQueue: model.queue, mode: mode, format: format, minLevel: p.minLevel || null,
          pairType: p.pairType || null, prefs: prefsFor(model, format), organizerBans: model._in.organizerBans, waivers: model._in.waivers,
          callSeq: model.callSeq, now: model.now, draftIdPrefix: 'D' };
        if (mode === 'semi') { input.slots = slots.map(function (id) { return { lockedMemberId: id, levels: [] }; }); input.count = 1; }
        else input.count = p.fillAll ? room : Math.max(1, Math.min(room, p.count | 0 || 1));
        var r = M.planProgram(input), reasons = (r.shortfall && r.shortfall.reasons) || [];
        return { ok: true, mode: mode, source: mode, format: format, minLevel: input.minLevel, pairType: input.pairType, games: r.games || [], requested: input.count, room: room,
          shortfall: r.shortfall && r.shortfall.count > 0 ? { count: r.shortfall.count, reasons: reasons, message: reasons.map(function (x) { return x.message; }).join(' • ') } : null,
          conflicts: r.conflicts || [], warnings: r.warnings || [],
          unsatisfiable: reasons.some(function (x) { return x.code === 'CONDITIONS_UNSATISFIED' || x.code === 'NO_VALID_GAME'; }) };
      },
      /** เลือกครบ 4 = จัดเอง (checkManual + suggestBalanced เสนอเท่านั้น); ใช้กับ Edit เกมในคิวด้วย (draftId = gameId) */
      check: function (model, p) {
        if (!M) return { ok: false, complete: false, errors: [{ message: 'ยังไม่ได้โหลดโมดูลจัดคู่' }] };
        var A = (p.teamA || []).slice(0, 2), B = (p.teamB || []).slice(0, 2);
        if (A.concat(B).length < 4 || A.concat(B).some(function (x) { return !x; })) return { complete: false, ok: false, errors: [{ message: 'ยังเลือกไม่ครบ 4 ช่อง' }] };
        var format = p.format === 'conditional' ? 'conditional' : 'normal', key = p.draftId || 'MANUAL';
        var r = M.checkManual({ players: model._in.players, teamA: A, teamB: B, minLevel: p.minLevel || null, pairType: p.pairType || null, prefs: prefsFor(model, format),
          organizerBans: model._in.organizerBans, waivers: model._in.waivers.filter(function (w) { return w.draftOrGameId === key; }), existingQueue: existing(model, p.exceptGameId),
          draftId: key, now: model.now });
        var out = clone(r); out.complete = true; out.format = format; return out;
      },
      suggestReplacement: function (model, gameId) {
        var g = model.queue.concat(model.active).filter(function (x) { return x.gameId === gameId; })[0];
        if (!g || !M || typeof M.suggestReplacement !== 'function') return { options: [], conflicts: [], message: 'หาเกมหรือโมดูลไม่พบ' };
        var seats = g.teamA.concat(g.teamB), slot = seats.indexOf(null) + 1;
        var r = M.suggestReplacement({ game: g, vacancySlot: slot, players: model._in.players, games: model._in.games, existingQueue: existing(model, g.gameId), minLevel: g.minLevel,
          format: g.format, pairType: g.pairType, prefs: prefsFor(model, g.format), organizerBans: model._in.organizerBans, waivers: model._in.waivers, callSeq: model.callSeq, now: model.now });
        return { slot: slot, options: r.options || [], conflicts: r.conflicts || [], message: r.message };
      },
      refill: function (model, gameId) {
        var g = model.queue.concat(model.active).filter(function (x) { return x.gameId === gameId; })[0];
        if (!g || !M || typeof M.refillVacancy !== 'function') return { proposal: null, message: 'หาเกมหรือโมดูลไม่พบ', conflicts: [] };
        var r = M.refillVacancy({ game: g, players: model._in.players, games: model._in.games, existingQueue: existing(model, g.gameId), minLevel: g.minLevel, format: g.format,
          pairType: g.pairType, prefs: prefsFor(model, g.format), organizerBans: model._in.organizerBans, waivers: model._in.waivers, callSeq: model.callSeq, now: model.now });
        if (!r.ok) return { proposal: null, message: r.message || 'หาคนแทนตามกฎไม่ได้', conflicts: r.conflicts || [] };
        return { proposal: { memberId: r.memberId, teamA: r.teamA, teamB: r.teamB, sumA: r.sumA, sumB: r.sumB, delta: r.delta, waitedMin: r.waitedMin, queueNumbers: r.queueNumbers || [] },
          message: r.message, conflicts: [] };
      }
    };
    api.tools = tools;

    // ---------------- เครื่องมือทดสอบ (ไม่ใช่ส่วนของ API จริง)
    api.devtools = {
      setSimulation: function (patch) { Object.keys(patch || {}).forEach(function (k) { if (k in sim) sim[k] = !!patch[k]; }); return clone(sim); },
      getSimulation: function () { return clone(sim); },
      exportState: function () { return backend.snapshot(); },
      pendingWork: function () { return backend.pendingWork(); },
      /** แทนการอัปโหลดสลิปจริง: ได้รหัสไฟล์สมมติที่ OCR จำลองจะอ่านตามสถานการณ์ — ส่งต่อให้ submitSlip({billId, billVersion, slipFileRef}) */
      demoSlip: function (billId, scenario) { return backend.demoSlip(billId, scenario); },
      /** R3-X: จำลองครบระยะเก็บรูปสลิป (15 วัน) — ลบรูปในที่เก็บจำลอง + slipPurgedAt */
      expireSlips: function () { return backend.expireSlips(); },
      calls: function () { return clone(calls); },
      backend: backend,
      /** อีกเครื่อง (ผู้จัด M002) กดเลิกตีให้สมาชิก (setRest) — ผ่านคำสั่งเซิร์ฟเวอร์ ไม่ผ่านการหน่วงเวลา */
      otherDeviceRest: function (memberId) { return clone(send('setRest', { memberId: 'M002' }, { memberId: memberId })); },
      otherDeviceMoveQueue: function () {
        var qd = read('queueDetail', { memberId: 'M002' }, SID), mv = read('matchingView', { memberId: 'M002' }, SID);
        if (!qd.ok || !mv.ok) return qd.ok ? mv : qd;
        var q = qd.data.games.filter(function (g) { return g.status === 'queued'; });
        if (q.length < 2) return { ok: false, code: 'BAD_POSITION', message: 'คิวมีน้อยกว่า 2 เกม' };
        var last = q[q.length - 1];
        return clone(send('moveQueuedGame', { memberId: 'M002' }, { gameId: last.gameId, toPosition: 1, expectedVersion: last.version, expectedQueueVersion: mv.data.queueVersion }));
      },
      /**
       * ฉากทดสอบสำหรับตัวจับภาพ (ข้อมูลสมมติ ผ่านคำสั่งเซิร์ฟเวอร์จริงในหน่วยความจำ — ไม่ข้ามการตรวจสิทธิ์)
       *  'bill-ready'  : เหมือน bill-partial แต่ยังไม่กดเช็คบิล (ปุ่ม "เช็คบิล N คนที่พร้อม")
       *  'bill-partial': ทุกเกมจบ ลงลูกครบ ยืนยันทุกเกมยกเว้น G0007 แล้วคนเก็บเงินเช็คบิล → เช็คบิลบางส่วน (รอ 4 คนในเกมนั้น)
       *  'bill-extra'  : ต่อจาก bill-partial — M004 จ่ายบิลเดิมแล้ว ลงตีต่อเกม G0013 กับคนที่เช็คบิลแล้ว จบเกม ลงลูก 3 ลูก ยืนยันแล้ว (รอออกรายการเพิ่มเติม R3-I)
       *  'bill-extra-issued': ต่อจาก bill-extra — คนเก็บเงินออกรายการเพิ่มเติมแล้ว (ยอดค้างใหม่)
       *  'bill-adjust' / 'bill-refund': R3-J M004 จ่ายครบ → (refund) แก้ G0001 2→1 ลูก = ต้องคืน
       *  'bill-adjust-same': ราคาลูกของรอบ 0 บาท — แก้ 2→1 ส่วนต่าง 0 ทุกคน (QA-33)
       *  'bill-adjust-up'  : M004 จ่ายครบ → แก้ G0001 2→3 ลูก = ค้างส่วนเพิ่มจากปรับปรุงบิล
       *  'bill-adjust-extra': เหมือน bill-extra-issued (ใช้ปรับปรุงเกม G0013 ที่อยู่ในรายการเพิ่มเติม PER_EXTRA)
       *  'bill-cancel0'    : G0010 ยกเลิกกลางเกม ลง 0 ลูก ยืนยัน แล้วเช็คบิล (R3-K ปรับปรุงได้เฉพาะค่าลูก)
       * คืนรายการผลแต่ละขั้น (ขั้นที่เซิร์ฟเวอร์ยังไม่รองรับจะคืน ok:false ตามจริง)
       */
      stage: function (name) {
        var ORG = { memberId: 'M002' }, CASH = { memberId: 'M003' }, log = [];
        function ver(id) { var g = backend._repo.get('Games', id); return g ? g.version : null; }
        function st(id) { var g = backend._repo.get('Games', id); return g ? g.status : null; }
        function run(action, actor, p) { var r = send(action, actor, p); log.push({ action: action, gameId: p.gameId || null, ok: !!r.ok, code: r.code || null }); return r; }
        function games() { return backend._repo.list('Games', function (g) { return g.sessionId === SID && g.startedAt != null && g.status !== 'cancelled'; }); }
        var extra = name === 'bill-extra' || name === 'bill-extra-issued';
        var adjust = name === 'bill-adjust' || name === 'bill-refund' || name === 'bill-adjust-same' || name === 'bill-adjust-up' || name === 'bill-cancel0';
        if (name === 'bill-adjust-extra') extra = true;
        function payBill(memberId) {
          var bill = backend._repo.list('Bills', function (b) { return b.sessionId === SID && b.memberId === memberId; })[0];
          if (!bill) return;
          var sr = run('submitSlip', { memberId: memberId }, { billId: bill.billId, billVersion: bill.version, slipFileRef: backend.demoSlip(bill.billId, 'ok') });
          if (sr.ok && sr.data && sr.data.paymentId) {
            var pm = backend._repo.get('Payments', sr.data.paymentId);
            if (pm && String(pm.status).toUpperCase() !== 'PAID') run('confirmPayment', CASH, { paymentId: pm.paymentId, expectedVersion: pm.version });
          }
        }
        if (name === 'bill-partial' || name === 'bill-ready' || extra || adjust) {
          // QA-33: ราคาลูกของรอบ 0 บาท (ฉากทดสอบ) → แก้จำนวนลูกแล้วส่วนต่าง 0 บาททุกคนแน่นอน ไม่ขึ้นกับเศษของยอดอื่น
          // (ราคาต่ำที่ไม่ใช่ 0 เช่น 2 บาท ให้ผลต่างกันตามจำนวนเกมของแต่ละคน — ไม่คงที่ระหว่าง Node กับเบราว์เซอร์)
          if (name === 'bill-adjust-same') {
            var cv0 = read('cashierView', CASH, SID);
            if (cv0.ok) run('setSessionPrices', CASH, { courtFeeSatang: (cv0.data.prices && cv0.data.prices.courtFeeSatang) || cv0.data.courtFeeSatang || 10000, shuttlePriceSatang: 0, expectedVersion: cv0.data.sessionVersion != null ? cv0.data.sessionVersion : cv0.data.version });
          }
          // QA-34: เกมสนามที่กำลังเล่น (G0010) ถูกยกเลิกกลางเกม → ลง 0 ลูก ยืนยัน แล้วเช็คบิล
          var c0 = name === 'bill-cancel0' ? (st('G0010') === 'playing' ? 'G0010' : st('G0009') === 'playing' ? 'G0009' : null) : null;
          if (c0) {
            run('cancelGame', ORG, { gameId: c0, expectedVersion: ver(c0), reason: 'ผู้จัดยกเลิกกลางเกม' });
            run('recordShuttles', CASH, { gameId: c0, count: 0, expectedVersion: ver(c0) });
            run('confirmShuttles', CASH, { gameId: c0, expectedVersion: ver(c0) });
          }
          ['G0009', 'G0010'].forEach(function (id) { if (st(id) === 'playing') run('finishGame', ORG, { gameId: id, result: 'A', expectedVersion: ver(id) }); });
          games().forEach(function (g) {
            if (g.shuttles == null) run('recordShuttles', CASH, { gameId: g.gameId, count: 2, expectedVersion: ver(g.gameId) });
            if (g.gameId !== 'G0007') run('confirmShuttles', CASH, { gameId: g.gameId, expectedVersion: ver(g.gameId) });
          });
          if (name !== 'bill-ready') run('freezeBills', CASH, {});
        }
        if (extra) {
          // M004 จ่ายบิลเดิมครบก่อน (สลิปจำลอง + คนเก็บเงินยืนยัน) แล้วลงตีต่อเกม G0013 (คิว 2: M004-M005 VS M006-M007 ทุกคนเช็คบิลแล้ว)
          payBill('M004');
          var sess = backend._repo.get('Sessions', SID);
          run('callToCourt', ORG, { gameId: 'G0013', courtId: 1, expectedVersion: ver('G0013'), expectedQueueVersion: sess.queueVersion });
          if (st('G0013') === 'called' || st('G0013') === 'reserved') run('startGame', ORG, { gameId: 'G0013', expectedVersion: ver('G0013') });
          if (st('G0013') === 'playing') run('finishGame', ORG, { gameId: 'G0013', result: 'A', expectedVersion: ver('G0013') });
          run('recordShuttles', CASH, { gameId: 'G0013', count: 3, expectedVersion: ver('G0013') });
          run('confirmShuttles', CASH, { gameId: 'G0013', expectedVersion: ver('G0013') });
          // R3-I: น้ำหลังเช็คบิล (M004) → รายการเพิ่มเติมชุดเดียวกับค่าลูก
          var cv = read('cashierView', CASH, SID), it = cv.ok && cv.data.drinkItems && cv.data.drinkItems[0];
          if (it) run('recordDrink', CASH, { memberId: 'M004', itemId: it.itemId, item: it.item, qty: 1 });
          if (name === 'bill-extra-issued' || name === 'bill-adjust-extra') run('issueBillExtras', CASH, { sessionId: SID });
        }
        if (name === 'standing-org') {
          // (152) ฉากจับภาพผู้จัดประจำ: แอดมิน (M001) ตั้ง M020 (ชื่อยาว) ผ่านคำสั่งจริง + จำลองข้อมูลชน (แก้ชีตมือ: M003 คนเก็บเงินอยู่ในรายการ → ยังไม่มีผล)
          var rv0 = read('roleAdminView', { memberId: 'M001' });
          run('setStandingOrganizer', { memberId: 'M001' }, { memberId: 'M020', standing: true, expectedVersion: rv0.ok ? rv0.data.standingOrganizersVersion : 0 });
          var so = backend._repo.get('ClubSettings', 'standingOrganizers');
          if (so && so.valueJson && Array.isArray(so.valueJson.members)) {
            var vj = JSON.parse(JSON.stringify(so.valueJson)); vj.members.push({ memberId: 'M003', fromDate: vj.members[0].fromDate, setBy: 'M001', setAt: vj.members[0].setAt });
            so.valueJson = vj; backend._repo.update('ClubSettings', 'standingOrganizers', so, so.version);
          }
        }
        if (name === 'courts-full-long' || name === 'courts-long') {
          // แชท 24 (คำตัดสิน 151): ฉากจับภาพกล่องสนามกระชับ — เรียกเกมในคิวลงสนามว่าง (4 สนามเต็ม) + ชื่อเล่นยาวมาก (สมมติ) ในสนาม 1
          // (158) courts-long = สนามตามฉากปกติ (เล่นอยู่ 3 + ว่าง 1) + ชื่อยาวในสนาม 1 — ไม่เรียกเกมลงสนามว่าง
          var pv0 = read('programView', ORG, SID);
          var freeC = pv0.ok && name === 'courts-full-long' ? pv0.data.courts.filter(function (c) { return c.status === 'free'; }).map(function (c) { return c.courtId; }) : [];
          (pv0.ok && freeC.length ? pv0.data.queue : []).some(function (q) {
            if (!freeC.length) return true;
            var g = backend._repo.get('Games', q.gameId), sq = backend._repo.get('Sessions', SID);
            var r = g ? run('callToCourt', ORG, { gameId: q.gameId, courtId: freeC[0], expectedVersion: g.version, expectedQueueVersion: sq.queueVersion }) : null;
            if (r && r.ok) freeC.shift();
            return false;
          });
          var LONG = ['ชื่อเล่นยาวมากเป็นพิเศษสำหรับทดสอบ', 'แพรวพราวระยิบระยับ', 'สมมติชื่อยาวเหยียดสุด ๆ', 'Christopher-Alexander'];
          var pv1 = read('programView', ORG, SID), c1 = pv1.ok ? pv1.data.courts.filter(function (c) { return c.courtId === 1; })[0] : null;
          (c1 ? c1.teamA.concat(c1.teamB) : []).forEach(function (p, i) {
            var id = p && (p.memberId || p); if (!id) return;
            var m = backend._repo.get('Members', id); if (m) { m.nickname = LONG[i % LONG.length]; backend._repo.update('Members', id, m, m.version); }
            var sp = backend._repo.get('SessionPlayers', SID + '|' + id); if (sp) { sp.nickname = LONG[i % LONG.length]; backend._repo.update('SessionPlayers', SID + '|' + id, sp, sp.version); }
          });
        }
        if (adjust) {
          // R3-J: M004 จ่ายบิลเดิมครบแล้ว → เกม G0001 (สนาม 1: M004-M005 VS M006-M007 อยู่ในบิลแล้ว) ลงลูกเกินไป 1 ลูก
          payBill('M004');
          if (name === 'bill-refund') {
            var pv = read('previewShuttleAdjustment', CASH, { gameId: 'G0001', shuttles: 1 });
            log.push({ action: 'previewShuttleAdjustment', gameId: 'G0001', ok: !!pv.ok, code: pv.code || null });
            if (pv.ok) run('adjustGameShuttles', CASH, { gameId: 'G0001', shuttles: 1, expectedVersion: pv.data.gameVersion, expectedBillVersions: pv.data.billVersions });
          }
          // จ่ายครบแล้ว + แก้ลูกขึ้น 2→3 → ค้างส่วนเพิ่มจากปรับปรุงบิล
          if (name === 'bill-adjust-up') {
            var pu = read('previewShuttleAdjustment', CASH, { gameId: 'G0001', shuttles: 3 });
            log.push({ action: 'previewShuttleAdjustment', gameId: 'G0001', ok: !!pu.ok, code: pu.code || null });
            if (pu.ok) run('adjustGameShuttles', CASH, { gameId: 'G0001', shuttles: 3, expectedVersion: pu.data.gameVersion, expectedBillVersions: pu.data.billVersions });
          }
        }
        return clone(log);
      },
      auditCount: function (action, memberId) {
        var seen = {};
        backend._repo.list('AuditLog', function (a) { return a.action === action && a.outcome === 'OK' && a.targetMemberId === memberId; }).forEach(function (a) { seen[a.commandId] = 1; });
        return Object.keys(seen).length;
      }
    };
    api.describeError = describeError;
    api.adjustErrorText = adjustErrorText;
    api.freezeErrorText = freezeErrorText;
    api.slipUploadErrorText = slipUploadErrorText;
    api.slipViewErrorText = slipViewErrorText;
    api.SLIP_MAX_BYTES = 2 * 1024 * 1024;
    api.userTerms = userTerms;
    api.errorKind = errorKind;
    api.roleErrorText = roleErrorText;
    api.standingErrorText = standingErrorText;
    api.profileErrorText = profileErrorText; // R4-B
    // R3-Y โหมดจริง: ไม่มีเซิร์ฟเวอร์จำลอง → เครื่องมือทดสอบที่แตะข้อมูลจำลองคืนค่าว่าง (ไม่ล่ม ไม่แตะข้อมูลจริง)
    if (gas) {
      ['exportState', 'demoSlip'].forEach(function (k) { api.devtools[k] = function () { return null; }; });
      ['pendingWork', 'stage'].forEach(function (k) { api.devtools[k] = function () { return []; }; });
      ['expireSlips', 'auditCount'].forEach(function (k) { api.devtools[k] = function () { return 0; }; });
      ['otherDeviceRest', 'otherDeviceMoveQueue'].forEach(function (k) { api.devtools[k] = function () { return { ok: false, code: 'NOT_AVAILABLE', message: 'ใช้ได้เฉพาะต้นแบบ' }; }; });
      delete api.devtools.backend;
    }
    api.live = !!gas;
    api.transport = !gas ? 'prototype' : gas.transport === 'fetch' ? 'fetch' : 'gas'; // R3-AA
    api.hints = function (actor) { return hints(actor, SID); };
    Object.defineProperty(api, 'sessionId', { enumerable: true, get: function () { return SID; } });
    api.COND_LABEL = COND_LABEL; api.PAIR_LABEL = PAIR_LABEL; api.QUEUE_MAX = QUEUE_MAX;
    api.SLIP_SCENARIOS = { ok: 'OCR ตรงทุกข้อ (จำลอง)', amount: 'ยอดไม่ตรง (จำลอง)', account: 'เลขบัญชีไม่ตรง (จำลอง)', name: 'ชื่อผู้รับไม่ตรง (จำลอง)', unreadable: 'อ่านสลิปไม่ได้ (จำลอง)' };
    // ข้อความเหตุผลจาก billing (BadmintonPayments.REASON_TH / reasonText) เป็นหลัก; สำเนาท้ายไฟล์ใช้เมื่อโหลดโมดูลไม่ได้เท่านั้น
    var PAY = modules.payments || dep('BadmintonPayments', '../../billing/payments.js');
    var REASONS = Object.assign({}, SLIP_REASON, PAY && PAY.REASON_TH ? PAY.REASON_TH : {});
    api.SLIP_REASON = REASONS;
    api.slipReasonText = function (code) {
      if (PAY && typeof PAY.reasonText === 'function') { var s = PAY.reasonText(code); if (s && s !== code) return s; }
      return REASONS[code] || code;
    };
    return api;
  }

  /** ข้อความไทยของเหตุผลตรวจสลิป (เซิร์ฟเวอร์ส่งเฉพาะรหัส; คัดจาก billing/payments.js + slip-ocr.js — ขอให้ billing export ไว้ใช้ตรง) */
  var SLIP_REASON = {
    OCR_PASSED_AWAIT_CASHIER: 'อ่านสลิปแล้วยอด/บัญชี/ชื่อผู้รับตรง — OCR ไม่ยืนยันว่าเงินเข้าจริง คนเก็บเงินต้องตรวจในแอปธนาคารแล้วกดยืนยัน',
    OCR_UNDERPAID: 'ยอดบนสลิปน้อยกว่ายอดคงค้าง', OCR_OVERPAID: 'ยอดบนสลิปมากกว่ายอดคงค้าง', OCR_AMOUNT_UNREADABLE: 'อ่านยอดเงินจากสลิปไม่ได้',
    OCR_ACCOUNT_MISMATCH: 'เลขบัญชีผู้รับบนสลิปไม่ตรงบัญชีก๊วน', OCR_ACCOUNT_UNVERIFIABLE: 'อ่าน/เทียบเลขบัญชีผู้รับไม่ได้',
    OCR_NAME_MISMATCH: 'ชื่อบัญชีผู้รับบนสลิปไม่ตรง', OCR_NAME_UNVERIFIABLE: 'อ่าน/เทียบชื่อบัญชีผู้รับไม่ได้',
    BILL_VERSION_CHANGED: 'บิลถูกแก้หลังผู้จ่ายเปิด QR (อาจสแกน QR เก่า)', SERVICE_UNAVAILABLE: 'ระบบตรวจสลิปขัดข้องหรืออ่านไม่ได้ ให้คนเก็บเงินตรวจยอดเข้าจริง',
    TRANSREF_PENDING_ELSEWHERE: 'เลขอ้างอิงนี้อยู่ในหลักฐานอื่นที่รอคนเก็บเงินยืนยัน (อาจเป็นสลิปเดียวกันต่างรูป)',
    DUPLICATE_TRANSREF: 'เลขอ้างอิงธุรกรรมนี้ถูกใช้ยืนยันไปแล้ว', BILL_NOT_OPEN: 'บิลถูกยกเลิกหรือไม่ได้เปิดรับชำระ'
  };

  return { SLIP_REASON: SLIP_REASON, createAdapter: createAdapter, thaiStatusText: thaiStatusText, ROLE_ACTIONS: ROLE_ACTIONS, localCan: localCan, hints: hints, COND_LABEL: COND_LABEL, PAIR_LABEL: PAIR_LABEL,
    describeError: describeError, userTerms: userTerms, errorKind: errorKind, COMMANDS: COMMANDS, slipUploadErrorText: slipUploadErrorText,
    roleErrorText: roleErrorText, ROLE_TH_NAME: ROLE_TH_NAME, schemaOutdatedText: schemaOutdatedText, profileErrorText: profileErrorText };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = BadmintonApiAdapter;
