/**
 * BadmintonPayments — สถานะการชำระและการตรวจหลักฐาน (ตรรกะล้วน)
 *
 * สถานะ: ยังไม่ชำระ → รอตรวจ → ชำระแล้ว / ให้ตรวจเพิ่ม / ไม่ผ่าน
 *
 * หลักการ (Badminton_Claude_Code_TH.md ข้อ 8):
 * - การเปิด QR / กดว่าโอนแล้ว / อัปโหลดไฟล์ / ยอดตรงกันอย่างเดียว / แฮชรูป  → ไม่ทำให้ "ชำระแล้ว"
 * - v0.5 (R3-C): "ชำระแล้ว" ได้จากคนเก็บเงินกดยืนยันเท่านั้น (confirmPayment) — OCR/adapter ผ่านทุกข้อ → 'pending_cashier'
 *   (policy.allowAutoPaid=true เปิดทางเดิมด้านล่างได้ แต่ค่าเริ่มต้นปิด และยังไม่มีบริการที่ยืนยันกับธนาคาร)
 * - ทางเดิม (ปิดไว้): "ชำระแล้ว" อัตโนมัติเมื่อ adapter ตรวจสลิปคืนข้อมูลครบ และผ่านทุกข้อ:
 *     ผู้รับตรง • เลขอ้างอิงไม่เคยใช้ (ข้ามบิล/ข้ามรอบ) • ยอดตรงยอดคงค้าง • บิลรุ่นเดียวกับที่ผู้จ่ายเห็น
 *     • เวลาโอนไม่เก่า/ไม่ก่อนออกบิล • ชื่อผู้โอนตรงกับที่สมาชิกลงทะเบียน (ตั้งค่าได้ ยังไม่ยืนยัน)
 * - ข้อมูลไม่ครบ / ผู้รับไม่ตรง / ยอดขาดหรือเกิน / สลิปเก่า / API ล่ม → "ให้ตรวจเพิ่ม" ให้คนเก็บเงินตัดสิน
 * - การบันทึกผลทำในส่วนวิกฤต (lock) และตรวจซ้ำหลังได้ผลจาก adapter
 *
 * adapter interface:  verify({ evidenceId, slipKey }) → { ok:true, data } | { ok:false, code, message }
 *   (คืน Promise หรือค่าตรงก็ได้; โยน error = ถือเป็นบริการล่ม)
 *   data = { transRef, amountSatang, transferredAt, bankCode?,
 *            receiver: { name?, proxyType?, proxyMasked?, accountMasked? },
 *            sender:   { name?, accountMasked? } }
 *   code ที่รู้จัก: TIMEOUT, UNAVAILABLE, QUOTA_EXCEEDED, NOT_FOUND, INVALID_SLIP
 */
var BadmintonPayments = (function () {
  'use strict';

  /**
   * v0.5 (R3-C): เพิ่ม 'pending_cashier' = อ่านสลิป (OCR) แล้ว รอคนเก็บเงินตรวจยอดเข้าจริงและกดยืนยัน
   * ค่าเป็นตัวพิมพ์เล็กตาม contracts 5f (Payments.status)
   */
  var STATUS = {
    UNPAID: 'UNPAID',
    PENDING_REVIEW: 'PENDING_REVIEW',
    PENDING_CASHIER: 'pending_cashier',
    PAID: 'PAID',
    NEEDS_REVIEW: 'NEEDS_REVIEW',
    REJECTED: 'REJECTED',
    // R3-J: สถานะระดับบิลเท่านั้น (ไม่ใช่สถานะหลักฐาน) — จ่ายแล้วแต่ยอดบิลลดลงหลังปรับปรุง → ต้องคืนส่วนที่เกิน
    REFUND_DUE: 'REFUND_DUE'
  };
  var STATUS_TH = {
    UNPAID: 'ยังไม่ชำระ',
    PENDING_REVIEW: 'รอตรวจ',
    pending_cashier: 'รอคนเก็บเงินยืนยัน',
    PAID: 'ชำระแล้ว',
    NEEDS_REVIEW: 'ให้ตรวจเพิ่ม',
    REJECTED: 'ไม่ผ่าน',
    REFUND_DUE: 'ต้องคืนเงิน'
  };

  /** การเปลี่ยนสถานะที่อนุญาตของ "หลักฐานการชำระ" แต่ละชิ้น */
  var TRANSITIONS = {
    PENDING_REVIEW: ['PAID', 'NEEDS_REVIEW', 'REJECTED', 'pending_cashier'],
    NEEDS_REVIEW: ['PAID', 'REJECTED', 'PENDING_REVIEW', 'pending_cashier'],
    pending_cashier: ['PAID', 'REJECTED', 'NEEDS_REVIEW'],
    PAID: [],
    REJECTED: []
  };

  var REASON_TH = {
    SERVICE_UNAVAILABLE: 'ระบบตรวจสลิปขัดข้องหรือหมดเวลา ให้คนเก็บเงินตรวจยอดเข้าจริง',
    SLIP_NOT_FOUND: 'บริการตรวจไม่พบรายการนี้ (อาจยังไม่อัปเดตหรือสลิปไม่จริง)',
    INVALID_SLIP: 'ไฟล์ไม่ใช่สลิปที่ตรวจได้',
    INCOMPLETE_DATA: 'ข้อมูลจากการตรวจไม่ครบ',
    DUPLICATE_TRANSREF: 'เลขอ้างอิงธุรกรรมนี้ถูกใช้ยืนยันไปแล้ว',
    RECEIVER_MISMATCH: 'ผู้รับเงินไม่ตรงกับบัญชีก๊วน',
    RECEIVER_UNVERIFIABLE: 'พิสูจน์ผู้รับไม่ได้จากข้อมูลที่มี',
    UNDERPAID: 'ยอดโอนน้อยกว่ายอดคงค้าง',
    OVERPAID: 'ยอดโอนมากกว่ายอดคงค้าง',
    STALE_SLIP: 'สลิปเก่าเกินกำหนด',
    TRANSFER_BEFORE_BILL: 'เวลาโอนอยู่ก่อนออกบิลรุ่นที่อ้างถึง',
    FUTURE_TIMESTAMP: 'เวลาโอนอยู่ในอนาคต',
    BILL_VERSION_CHANGED: 'บิลถูกแก้หลังผู้จ่ายเปิด QR (อาจสแกน QR เก่า)',
    PAYER_UNVERIFIED: 'ยืนยันไม่ได้ว่าผู้โอนคือเจ้าของบิล (อาจจ่ายแทน)',
    BILL_NOT_OPEN: 'บิลถูกยกเลิกหรือไม่ได้เปิดรับชำระ',
    TRANSREF_PENDING_ELSEWHERE: 'เลขอ้างอิงนี้อยู่ในหลักฐานอื่นที่รอคนเก็บเงินยืนยัน (อาจเป็นสลิปเดียวกันต่างรูป)',
    ADAPTER_PASSED_AWAIT_CASHIER:'ผลตรวจผ่าน แต่ต้องให้คนเก็บเงินตรวจยอดเข้าจริงและกดยืนยัน',
    OCR_PASSED_AWAIT_CASHIER: 'อ่านสลิปแล้วยอด/บัญชี/ชื่อผู้รับตรง — OCR ไม่ยืนยันว่าเงินเข้าจริง คนเก็บเงินต้องตรวจในแอปธนาคารแล้วกดยืนยัน',
    // รหัสจาก slip-ocr.js compare() (ข้อความเดียวกัน — ให้หน้าจอใช้ตารางเดียว)
    OCR_UNDERPAID: 'ยอดบนสลิปน้อยกว่ายอดคงค้าง',
    OCR_OVERPAID: 'ยอดบนสลิปมากกว่ายอดคงค้าง',
    OCR_AMOUNT_UNREADABLE: 'อ่านยอดเงินจากสลิปไม่ได้',
    OCR_ACCOUNT_MISMATCH: 'เลขบัญชีผู้รับบนสลิปไม่ตรงบัญชีก๊วน',
    OCR_ACCOUNT_UNVERIFIABLE: 'อ่าน/เทียบเลขบัญชีผู้รับไม่ได้ (หรือยังไม่ได้ตั้งบัญชีก๊วน)',
    OCR_NAME_MISMATCH: 'ชื่อบัญชีผู้รับบนสลิปไม่ตรง',
    OCR_NAME_UNVERIFIABLE: 'อ่าน/เทียบชื่อบัญชีผู้รับไม่ได้ (หรือยังไม่ได้ตั้งชื่อผู้รับ)',
    // R3-I: ค่าลูก/ค่าน้ำหลังเช็คบิลหลังเช็คบิล = ยอดค้างใหม่ (ยอดที่จ่ายแล้วคงอยู่)
    EXTRAS_DUE: 'มีรายการเพิ่มเติมหลังเช็คบิล (ค่าลูก/ค่าน้ำหลังเช็คบิล) ยอดส่วนเพิ่มยังค้างชำระ',
    // R3-J: ยอดต้องคืน (คนเก็บเงินโอนคืนเองแล้วกด "คืนแล้ว")
    OVERPAID_REFUND_DUE: 'ยอดบิลลดลงหลังจ่ายแล้ว ต้องคืนเงินส่วนที่เกินให้สมาชิก',
    NO_REFUND_DUE: 'บิลนี้ไม่มียอดต้องคืน',
    REFUND_AMOUNT_MISMATCH: 'ยอดคืนต้องเท่ากับยอดต้องคืนทั้งหมด',
    REFUND_STALE: 'ยอดต้องคืนเปลี่ยนไปแล้ว (อาจกดพร้อมกันสองเครื่อง) ให้เปิดหน้านี้ใหม่',
    REFUND_FORBIDDEN: 'เฉพาะคนเก็บเงินบันทึกการคืนเงินได้'
  };

  /** ข้อความไทยของรหัสเหตุผล (หน้าจอ/เซิร์ฟเวอร์) — ไม่รู้จัก → คืนรหัสเดิม ไม่เดาความหมาย */
  function reasonText(code) { return hasOwnKey(REASON_TH, code) ? REASON_TH[code] : String(code); }
  function hasOwnKey(o, k) { return typeof k === 'string' && Object.prototype.hasOwnProperty.call(o, k); }

  /** ค่าตั้งเริ่มต้น — ทุกค่า "ยังไม่ยืนยัน" กับเจ้าของก๊วน */
  var DEFAULT_POLICY = {
    confirmed: false,
    maxSlipAgeMs: 24 * 60 * 60 * 1000,
    clockSkewMs: 5 * 60 * 1000,
    requirePayerMatch: true,
    confirmRoles: ['cashier'],
    allowedMimeTypes: ['image/jpeg', 'image/png'],
    maxFileBytes: 5 * 1024 * 1024,
    expectedReceiver: null, // { proxyTail:'5678', nameIncludes:['ชื่อ'] } — ต้องตั้งก่อนใช้จริง
    payerNames: {},         // { M001: ['นาย ต้น ส'] }
    // R3-C: การยืนยันขั้นสุดท้ายเป็นของคนเก็บเงินเท่านั้น — adapter ผ่านทุกข้อก็ไปที่ pending_cashier
    // (true ได้เฉพาะเมื่อเจ้าของเลือกบริการที่ยืนยันกับธนาคารในอนาคต — ตอนนี้ไม่มี)
    allowAutoPaid: false,
    // OCR (R3-C ก): บัญชี/ชื่อผู้รับของก๊วน — มาจาก Script Properties PROMPTPAY_ID / PAYEE_ACCOUNT_NAME ห้ามใส่ค่าในโค้ด
    expectedAccounts: [],
    expectedAccountName: null
  };

  function slipOcrLib() {
    /* global BadmintonSlipOcr */
    if (typeof BadmintonSlipOcr !== 'undefined') return BadmintonSlipOcr;
    if (typeof require === 'function') return require('./slip-ocr.js');
    throw new Error('SLIP_OCR_LIB_MISSING');
  }

  function nonEmptyString(s) { return typeof s === 'string' && s.trim().length > 0; }
  function isEpoch(n) { return typeof n === 'number' && Number.isSafeInteger(n) && n > 0; }
  function isSatang(n) { return typeof n === 'number' && Number.isSafeInteger(n) && n >= 0; }
  function clone(o) { return o === undefined ? undefined : JSON.parse(JSON.stringify(o)); }
  /** 625 → '6.25' (แสดงผลเท่านั้น) */
  function bahtText(satang) {
    var abs = Math.abs(satang), st = abs % 100;
    return (satang < 0 ? '-' : '') + Math.floor(abs / 100) + '.' + (st < 10 ? '0' : '') + st;
  }

  /**
   * R3-J (สำหรับ server ที่เก็บยอดเป็นแถว): สถานะเงินของบิล 1 ใบจากยอดรวม — ตรรกะเดียวกับ billStatus
   * input: { dueSatang, paidSatang (Σ การชำระที่คนเก็บเงินยืนยันแล้ว), refundedSatang? (Σ ที่คืนแล้ว), voided? }
   * → { status: 'VOID'|'REFUND_DUE'|'PAID'|'OPEN', statusTh, outstandingSatang (≥0), refundDueSatang (≥0), netReceivedSatang }
   *   OPEN = ยังมียอดค้าง (server ใช้สถานะแถวเดิม FROZEN)
   */
  function settleBill(input) {
    input = input || {};
    var due = Number.isSafeInteger(input.dueSatang) ? input.dueSatang : 0;
    var paid = isSatang(input.paidSatang) ? input.paidSatang : 0;
    var refunded = isSatang(input.refundedSatang) ? input.refundedSatang : 0;
    var bal = due - (paid - refunded);
    var status = input.voided ? 'VOID' : (paid > 0 && bal < 0 ? STATUS.REFUND_DUE : (bal <= 0 ? STATUS.PAID : 'OPEN'));
    return {
      status: status,
      statusTh: status === 'OPEN' ? 'ค้างชำระ' : (STATUS_TH[status] || 'ยกเลิก'),
      outstandingSatang: bal > 0 ? bal : 0,
      refundDueSatang: bal < 0 && paid > 0 ? -bal : 0,
      netReceivedSatang: paid - refunded
    };
  }
  function normName(s) { return String(s || '').replace(/\s+/g, ' ').trim().toLowerCase(); }
  function digits(s) { return String(s || '').replace(/[^0-9]/g, ''); }
  function reason(code, extra) { var r = { code: code, message: REASON_TH[code] || code }; if (extra) r.detail = extra; return r; }

  function mergePolicy(p) {
    var out = clone(DEFAULT_POLICY);
    if (p) Object.keys(p).forEach(function (k) { out[k] = clone(p[k]); });
    return out;
  }

  function canTransition(from, to) {
    return !!TRANSITIONS[from] && TRANSITIONS[from].indexOf(to) !== -1;
  }

  /** ตรวจผู้รับจากข้อมูล (มักถูกปิดบางส่วน) ของสลิป */
  function checkReceiver(receiver, expected) {
    if (!expected || (!expected.proxyTail && !(expected.nameIncludes && expected.nameIncludes.length))) {
      return 'RECEIVER_UNVERIFIABLE';
    }
    if (!receiver) return 'RECEIVER_UNVERIFIABLE';
    var proven = 0;
    if (expected.proxyTail) {
      var tail = digits(expected.proxyTail);
      var cand = digits(receiver.proxyMasked) || digits(receiver.accountMasked);
      if (!cand) return 'RECEIVER_UNVERIFIABLE';
      var visible = cand.slice(-tail.length);
      if (visible.length < tail.length) return 'RECEIVER_UNVERIFIABLE';
      if (visible !== tail) return 'RECEIVER_MISMATCH';
      proven++;
    }
    if (expected.nameIncludes && expected.nameIncludes.length) {
      if (!nonEmptyString(receiver.name)) return 'RECEIVER_UNVERIFIABLE';
      var n = normName(receiver.name);
      var hit = expected.nameIncludes.some(function (x) { return n.indexOf(normName(x)) !== -1; });
      if (!hit) return 'RECEIVER_MISMATCH';
      proven++;
    }
    return proven ? null : 'RECEIVER_UNVERIFIABLE';
  }

  function payerMatches(sender, names) {
    if (!sender || !nonEmptyString(sender.name) || !names || !names.length) return false;
    var s = normName(sender.name);
    return names.some(function (x) {
      var n = normName(x);
      return n.length > 0 && (s.indexOf(n) !== -1 || n.indexOf(s) !== -1);
    });
  }

  /**
   * ตัดสินผลตรวจหนึ่งครั้ง (ฟังก์ชันบริสุทธิ์)
   * ctx: { evidence, bill, receivedOtherSatang, adapterResult, adapterError, now, policy, transRefOwner }
   * → { to, reasons:[...], confirmed? }
   */
  function decideEvidence(ctx) {
    var policy = mergePolicy(ctx.policy);
    var ev = ctx.evidence;
    var bill = ctx.bill;
    var res = ctx.adapterResult;

    if (!bill || bill.status !== 'FROZEN') return { to: STATUS.NEEDS_REVIEW, reasons: [reason('BILL_NOT_OPEN')] };

    if (ctx.adapterError || !res) {
      return { to: STATUS.NEEDS_REVIEW, reasons: [reason('SERVICE_UNAVAILABLE', ctx.adapterError ? String(ctx.adapterError) : 'no result')] };
    }
    if (res.ok !== true) {
      if (res.code === 'INVALID_SLIP') return { to: STATUS.REJECTED, reasons: [reason('INVALID_SLIP', res.message)] };
      if (res.code === 'NOT_FOUND') return { to: STATUS.NEEDS_REVIEW, reasons: [reason('SLIP_NOT_FOUND', res.message)] };
      return { to: STATUS.NEEDS_REVIEW, reasons: [reason('SERVICE_UNAVAILABLE', res.code + (res.message ? ': ' + res.message : ''))] };
    }

    var d = res.data || {};
    var missing = [];
    if (!nonEmptyString(d.transRef)) missing.push('transRef');
    if (!isSatang(d.amountSatang)) missing.push('amountSatang');
    if (!isEpoch(d.transferredAt)) missing.push('transferredAt');
    if (!d.receiver) missing.push('receiver');
    if (missing.length) return { to: STATUS.NEEDS_REVIEW, reasons: [reason('INCOMPLETE_DATA', missing.join(','))] };

    var transRef = d.transRef.trim();
    if (ctx.transRefOwner && ctx.transRefOwner !== ev.evidenceId) {
      return { to: STATUS.REJECTED, reasons: [reason('DUPLICATE_TRANSREF', 'ใช้แล้วกับหลักฐาน ' + ctx.transRefOwner)], transRef: transRef };
    }

    var reasons = [];
    // R3-C: หลักฐานอื่นที่มีเลขอ้างอิงเดียวกันกำลังรอคนเก็บเงิน — ยังไม่ปฏิเสธ (อันนั้นอาจถูกปฏิเสธภายหลัง) แต่ห้ามรอคิวคู่กัน
    if (ctx.pendingTransRefOwner && ctx.pendingTransRefOwner !== ev.evidenceId) {
      reasons.push(reason('TRANSREF_PENDING_ELSEWHERE', 'เลขอ้างอิงเดียวกับหลักฐาน ' + ctx.pendingTransRefOwner));
    }
    if (ev.billVersion !== bill.version) reasons.push(reason('BILL_VERSION_CHANGED', 'ผู้จ่ายเห็นรุ่น ' + ev.billVersion + ' รุ่นปัจจุบัน ' + bill.version));

    var rc = checkReceiver(d.receiver, policy.expectedReceiver);
    if (rc) reasons.push(reason(rc));

    var outstanding = bill.dueSatang - (ctx.receivedOtherSatang || 0);
    if (d.amountSatang < outstanding) reasons.push(reason('UNDERPAID', 'โอน ' + d.amountSatang + ' คงค้าง ' + outstanding + ' สตางค์'));
    else if (d.amountSatang > outstanding) reasons.push(reason('OVERPAID', 'โอน ' + d.amountSatang + ' คงค้าง ' + outstanding + ' สตางค์'));

    var now = ctx.now;
    if (d.transferredAt > now + policy.clockSkewMs) reasons.push(reason('FUTURE_TIMESTAMP'));
    if (now - d.transferredAt > policy.maxSlipAgeMs) reasons.push(reason('STALE_SLIP'));
    var issuedAt = versionIssuedAt(bill, ev.billVersion);
    if (issuedAt && d.transferredAt + policy.clockSkewMs < issuedAt) reasons.push(reason('TRANSFER_BEFORE_BILL'));

    if (policy.requirePayerMatch) {
      var names = (policy.payerNames || {})[ev.memberId];
      if (!payerMatches(d.sender, names)) reasons.push(reason('PAYER_UNVERIFIED'));
    }

    if (reasons.length) return { to: STATUS.NEEDS_REVIEW, reasons: reasons, transRef: transRef };
    if (policy.allowAutoPaid !== true) {
      // R3-C: ผ่านทุกข้อก็ยังไม่ใช่ "ชำระแล้ว" — รอคนเก็บเงิน
      return { to: STATUS.PENDING_CASHIER, reasons: [reason('ADAPTER_PASSED_AWAIT_CASHIER')], transRef: transRef };
    }
    return {
      to: STATUS.PAID,
      reasons: [],
      transRef: transRef,
      confirmed: { transRef: transRef, amountSatang: d.amountSatang, transferredAt: d.transferredAt, source: 'SLIP_ADAPTER' }
    };
  }

  /**
   * ตัดสินผลอ่านสลิปด้วย OCR (ฟังก์ชันบริสุทธิ์ — server ใช้กับที่เก็บของตัวเองได้)
   * ctx: { evidence, bill, receivedOtherSatang, ocr: {amountSatang, accountDigits, accountName} | null, ocrError, policy }
   * → { to: 'pending_cashier' | 'NEEDS_REVIEW', ocr (3 ช่องที่ตรวจรูปแล้ว)|null, ocrCheck {amountOk, accountOk, nameOk, allOk}|null, reasons }
   * ไม่มีทางได้ PAID จากฟังก์ชันนี้
   */
  function decideOcr(ctx) {
    var policy = mergePolicy(ctx.policy);
    var ev = ctx.evidence;
    var bill = ctx.bill;
    if (!bill || bill.status !== 'FROZEN') return { to: STATUS.NEEDS_REVIEW, ocr: null, ocrCheck: null, reasons: [reason('BILL_NOT_OPEN')] };
    if (ctx.ocrError || !ctx.ocr) {
      var code = ctx.ocrError && ctx.ocrError.code ? String(ctx.ocrError.code) : 'OCR_UNAVAILABLE';
      if (!/^[A-Z_]{1,40}$/.test(code)) code = 'OCR_UNAVAILABLE'; // ไม่ส่งข้อความ error ดิบ
      return { to: STATUS.NEEDS_REVIEW, ocr: null, ocrCheck: null, reasons: [reason('SERVICE_UNAVAILABLE', code)] };
    }
    var lib = slipOcrLib();
    var ocr = lib.sanitizeOcrResult(ctx.ocr);
    var outstanding = bill.dueSatang - (ctx.receivedOtherSatang || 0);
    var chk = lib.checkSlip({
      ocr: ocr,
      expected: { amountSatang: outstanding, accounts: policy.expectedAccounts || [], accountName: policy.expectedAccountName }
    });
    var reasons = chk.reasons.slice();
    if (ev.billVersion !== bill.version) reasons.push(reason('BILL_VERSION_CHANGED', 'ผู้จ่ายเห็นรุ่น ' + ev.billVersion + ' รุ่นปัจจุบัน ' + bill.version));
    if (!reasons.length) reasons.push(reason('OCR_PASSED_AWAIT_CASHIER'));
    var ocrCheck = { amountOk: chk.amountOk, accountOk: chk.accountOk, nameOk: chk.nameOk, allOk: chk.allOk && ev.billVersion === bill.version };
    return { to: STATUS.PENDING_CASHIER, ocr: ocr, ocrCheck: ocrCheck, reasons: reasons, outstandingSatang: outstanding };
  }

  function versionIssuedAt(bill, version) {
    var h = (bill.history || []).filter(function (x) { return x.version === version; })[0];
    return h ? h.at : null;
  }

  /** ล็อกแบบ synchronous สำหรับ Node — บน Apps Script ให้ส่ง lock ที่ห่อ LockService เข้ามา */
  function createLocalLock() {
    var busy = false;
    return {
      runExclusive: function (fn) {
        if (busy) throw new Error('LOCK_REENTRY');
        busy = true;
        try { return fn(); } finally { busy = false; }
      }
    };
  }

  /**
   * ที่เก็บสถานะการชำระ (ในหน่วยความจำ) — ชั้นจัดเก็บจริง (Sheets) ต้องทำตามพฤติกรรมเดียวกัน
   * opts: { policy, lock, usedTransRefs: { transRef: evidenceId } (จากรอบก่อน ๆ) }
   */
  function createPaymentStore(opts) {
    opts = opts || {};
    var policy = mergePolicy(opts.policy);
    var lock = opts.lock || createLocalLock();
    var bills = {};         // billId → บิลรุ่นล่าสุด
    var evidences = {};     // evidenceId → evidence
    var evOrder = [];
    var transRefIndex = {}; // transRef → evidenceId (เฉพาะที่ยืนยันแล้ว) ครอบคลุมทุกบิล/ทุกรอบ
    var inFlight = {};
    var audit = [];
    var seq = 0;
    if (opts.usedTransRefs) Object.keys(opts.usedTransRefs).forEach(function (k) { transRefIndex[k] = opts.usedTransRefs[k]; });

    function log(entry) { audit.push(clone(entry)); }

    var refunds = {};       // billId → [{refundId, amountSatang, by, at, note}] (R3-J — ไม่ลบประวัติการชำระ)

    function receivedFor(billId, exceptEvidenceId) {
      return evOrder.reduce(function (s, id) {
        var e = evidences[id];
        if (e.billId === billId && e.status === STATUS.PAID && id !== exceptEvidenceId) return s + e.confirmed.amountSatang;
        return s;
      }, 0);
    }

    function refundedFor(billId) {
      return (refunds[billId] || []).reduce(function (s, r) { return s + r.amountSatang; }, 0);
    }

    /** ยอดที่ยังถือไว้จริง = ยอดยืนยันรับ − ยอดที่คืนแล้ว (ใช้คิดยอดค้างของสลิปถัดไป) */
    function netReceivedFor(billId, exceptEvidenceId) {
      return receivedFor(billId, exceptEvidenceId) - refundedFor(billId);
    }

    /** หลักฐานอื่นที่รอคนเก็บเงินด้วยเลขอ้างอิงเดียวกัน (คำนวณสด — ถูกปฏิเสธแล้วก็หลุดเอง) */
    function pendingOwnerOf(transRef, selfId) {
      for (var i = 0; i < evOrder.length; i++) {
        var e = evidences[evOrder[i]];
        if (e.evidenceId !== selfId && e.status === STATUS.PENDING_CASHIER && e.transRef === transRef) return e.evidenceId;
      }
      return null;
    }

    function transition(ev, to, meta) {
      if (!canTransition(ev.status, to)) {
        return { ok: false, code: 'INVALID_TRANSITION', message: 'เปลี่ยนจาก ' + STATUS_TH[ev.status] + ' เป็น ' + STATUS_TH[to] + ' ไม่ได้' };
      }
      var h = { from: ev.status, to: to, at: meta.at, by: meta.by, source: meta.source, reasons: meta.reasons || [] };
      ev.status = to;
      ev.history.push(h);
      log({ type: 'EVIDENCE_STATUS', evidenceId: ev.evidenceId, billId: ev.billId, from: h.from, to: to, at: meta.at, by: meta.by, source: meta.source, reasons: h.reasons });
      return { ok: true };
    }

    function registerBill(bill) {
      if (!bill || !nonEmptyString(bill.billId)) return { ok: false, code: 'BAD_BILL' };
      var cur = bills[bill.billId];
      if (cur && cur.version >= bill.version) return { ok: false, code: 'STALE_VERSION', message: 'มีบิลรุ่นใหม่กว่าหรือเท่ากันแล้ว' };
      bills[bill.billId] = clone(bill);
      log({ type: 'BILL_VERSION', billId: bill.billId, version: bill.version, dueSatang: bill.dueSatang, status: bill.status });
      return { ok: true };
    }

    /** เหตุการณ์ที่ห้ามเปลี่ยนสถานะ: เปิด QR / กดว่าโอนแล้ว — บันทึกไว้ตรวจย้อนหลังเท่านั้น */
    function recordEvent(e) {
      var allowed = ['QR_OPENED', 'QR_SAVED', 'MARKED_TRANSFERRED'];
      if (!e || allowed.indexOf(e.type) === -1) return { ok: false, code: 'UNKNOWN_EVENT' };
      log({ type: e.type, billId: e.billId, billVersion: e.billVersion, by: e.by, at: e.at });
      return { ok: true, statusChanged: false, status: billStatus(e.billId).status };
    }

    /** อัปโหลดสลิปจากหน้าบิลส่วนตัว → หลักฐานสถานะ "รอตรวจ" (ไม่ใช่ชำระแล้ว) */
    function submitEvidence(a) {
      a = a || {};
      var bill = bills[a.billId];
      if (!bill) return { ok: false, code: 'NO_BILL', message: 'ไม่พบบิล' };
      if (bill.status !== 'FROZEN') return { ok: false, code: 'BILL_NOT_OPEN', message: REASON_TH.BILL_NOT_OPEN };
      if (!a.submittedBy || a.submittedBy !== bill.memberId) return { ok: false, code: 'FORBIDDEN', message: 'ส่งหลักฐานได้เฉพาะบิลของตนเอง' };
      if (!isEpoch(a.at)) return { ok: false, code: 'BAD_INPUT', message: 'ต้องระบุเวลา' };
      if (!Number.isSafeInteger(a.billVersion) || a.billVersion < 1 || a.billVersion > bill.version) return { ok: false, code: 'BAD_VERSION', message: 'รุ่นบิลไม่ถูกต้อง' };
      if (!nonEmptyString(a.slipKey)) return { ok: false, code: 'BAD_INPUT', message: 'ไม่มีไฟล์สลิป' };
      var f = a.file || {};
      if (policy.allowedMimeTypes.indexOf(f.mimeType) === -1) return { ok: false, code: 'BAD_FILE_TYPE', message: 'รับเฉพาะไฟล์ ' + policy.allowedMimeTypes.join(', ') };
      if (!Number.isSafeInteger(f.sizeBytes) || f.sizeBytes <= 0 || f.sizeBytes > policy.maxFileBytes) return { ok: false, code: 'BAD_FILE_SIZE', message: 'ขนาดไฟล์ไม่ถูกต้อง' };
      var st = billStatus(a.billId);
      if (st.outstandingSatang <= 0 && st.receivedSatang > 0) return { ok: false, code: 'ALREADY_PAID', message: 'บิลนี้ชำระครบแล้ว' };

      return lock.runExclusive(function () {
        // ส่งรูปเดิมซ้ำ (กดสองครั้ง) → คืนหลักฐานเดิม
        var dup = null, sameImageAs = [];
        evOrder.forEach(function (id) {
          var e = evidences[id];
          if (a.imageSha256 && e.imageSha256 === a.imageSha256) {
            if (e.billId === a.billId && (e.status === STATUS.PENDING_REVIEW || e.status === STATUS.NEEDS_REVIEW || e.status === STATUS.PENDING_CASHIER)) dup = e;
            else sameImageAs.push(id);
          }
        });
        if (dup) return { ok: true, duplicateSubmit: true, evidence: clone(dup) };
        seq++;
        var ev = {
          evidenceId: bill.billId + '-EV' + ('00000' + seq).slice(-5), // รวม billId (มี sessionId) เพื่อไม่ชนข้ามรอบ
          billId: bill.billId,
          sessionId: bill.sessionId,
          memberId: bill.memberId,
          billVersion: a.billVersion,
          slipKey: a.slipKey,
          imageSha256: a.imageSha256 || null,
          // แฮชรูปใช้เป็นคำใบ้เท่านั้น ไม่ใช่หลักฐาน
          hints: sameImageAs.length ? [{ code: 'SAME_IMAGE_HASH', evidenceIds: sameImageAs }] : [],
          submittedBy: a.submittedBy,
          submittedAt: a.at,
          status: STATUS.PENDING_REVIEW,
          transRef: null,
          confirmed: null,
          reasons: [],
          history: [{ from: STATUS.UNPAID, to: STATUS.PENDING_REVIEW, at: a.at, by: a.submittedBy, source: 'UPLOAD', reasons: [] }]
        };
        evidences[ev.evidenceId] = ev;
        evOrder.push(ev.evidenceId);
        log({ type: 'EVIDENCE_SUBMITTED', evidenceId: ev.evidenceId, billId: ev.billId, billVersion: ev.billVersion, by: a.submittedBy, at: a.at });
        return { ok: true, evidence: clone(ev) };
      });
    }

    /**
     * ตรวจหลักฐานผ่าน adapter แล้วบันทึกผลภายใต้ lock
     * args: { adapter, now }
     */
    function verifyEvidence(evidenceId, args) {
      args = args || {};
      var ev = evidences[evidenceId];
      if (!ev) return Promise.resolve({ ok: false, code: 'NO_EVIDENCE' });
      var retryable = ev.status === STATUS.PENDING_REVIEW ||
        (ev.status === STATUS.NEEDS_REVIEW && ev.reasons.length === 1 && ev.reasons[0].code === 'SERVICE_UNAVAILABLE');
      if (!retryable) return Promise.resolve({ ok: false, code: 'NOT_VERIFIABLE', status: ev.status, message: 'หลักฐานนี้อยู่สถานะ ' + STATUS_TH[ev.status] });
      if (inFlight[evidenceId]) return Promise.resolve({ ok: false, code: 'VERIFY_IN_PROGRESS', message: 'กำลังตรวจหลักฐานนี้อยู่' });
      if (!isEpoch(args.now)) return Promise.resolve({ ok: false, code: 'BAD_INPUT', message: 'ต้องระบุ now' });
      inFlight[evidenceId] = true;
      var startVersion = ev.history.length;

      var p;
      try {
        p = Promise.resolve(args.adapter.verify({ evidenceId: evidenceId, slipKey: ev.slipKey }));
      } catch (e) {
        p = Promise.reject(e);
      }
      return p.then(function (r) { return { result: r, error: null }; }, function (e) { return { result: null, error: (e && e.message) || String(e) }; })
        .then(function (out) {
          try {
            return lock.runExclusive(function () {
              // ตรวจซ้ำหลังรอ adapter: สถานะอาจถูกเปลี่ยนโดยคนเก็บเงินระหว่างนั้น
              if (ev.history.length !== startVersion) return { ok: false, code: 'STATE_CHANGED', status: ev.status, message: 'สถานะเปลี่ยนระหว่างตรวจ ไม่บันทึกผลซ้ำ' };
              var bill = bills[ev.billId];
              var tr = out.result && out.result.ok && out.result.data && nonEmptyString(out.result.data.transRef) ? out.result.data.transRef.trim() : null;
              var decision = decideEvidence({
                evidence: ev,
                bill: bill,
                receivedOtherSatang: netReceivedFor(ev.billId, ev.evidenceId),
                adapterResult: out.result,
                adapterError: out.error,
                now: args.now,
                policy: policy,
                transRefOwner: tr ? transRefIndex[tr] : null,
                pendingTransRefOwner: tr ? pendingOwnerOf(tr, ev.evidenceId) : null
              });
              if (ev.status === STATUS.NEEDS_REVIEW && decision.to === STATUS.NEEDS_REVIEW) {
                // ยังล่มอยู่ — อัปเดตเหตุผลโดยไม่เปลี่ยนสถานะ
                ev.reasons = decision.reasons;
                log({ type: 'VERIFY_RETRY', evidenceId: ev.evidenceId, at: args.now, reasons: decision.reasons });
                return { ok: true, status: ev.status, reasons: clone(ev.reasons) };
              }
              var t = transition(ev, decision.to, { at: args.now, by: 'system', source: 'SLIP_ADAPTER:' + (args.adapter.name || 'unknown'), reasons: decision.reasons });
              if (!t.ok) return t;
              ev.reasons = decision.reasons;
              if (decision.transRef) ev.transRef = decision.transRef;
              if (decision.to === STATUS.PAID) {
                ev.confirmed = decision.confirmed;
                ev.confirmed.by = 'system';
                ev.confirmed.at = args.now;
                transRefIndex[decision.transRef] = ev.evidenceId;
              }
              return { ok: true, status: ev.status, reasons: clone(ev.reasons) };
            });
          } finally {
            delete inFlight[evidenceId];
          }
        });
    }

    // ---------------- OCR สลิป (R3-C ก) — synchronous เหมือน Apps Script ----------------

    function ocrRetryable(ev) {
      return ev.status === STATUS.PENDING_REVIEW ||
        (ev.status === STATUS.NEEDS_REVIEW && ev.reasons.length === 1 && ev.reasons[0].code === 'SERVICE_UNAVAILABLE');
    }

    /**
     * ขั้น 1 (ใต้ล็อก): จองการอ่าน OCR → { ok, token } ; อ่านซ้อนกัน → OCR_IN_PROGRESS
     * ขั้น 2 (นอกล็อก): slipOcr.read(fileRef)  — ห้ามถือล็อกระหว่าง OCR (ช้า)
     * ขั้น 3 (ใต้ล็อก): recordOcr(...) ตรวจว่าสถานะไม่เปลี่ยนระหว่างอ่าน แล้วบันทึก
     */
    function beginOcr(evidenceId) {
      return lock.runExclusive(function () {
        var ev = evidences[evidenceId];
        if (!ev) return { ok: false, code: 'NO_EVIDENCE' };
        if (!ocrRetryable(ev)) return { ok: false, code: 'NOT_VERIFIABLE', status: ev.status, message: 'หลักฐานนี้อยู่สถานะ ' + STATUS_TH[ev.status] };
        if (inFlight[evidenceId]) return { ok: false, code: 'OCR_IN_PROGRESS', message: 'กำลังอ่านสลิปนี้อยู่' };
        inFlight[evidenceId] = true;
        return { ok: true, token: ev.history.length, slipKey: ev.slipKey };
      });
    }

    /** args: { token, ocr?, ocrError?, now } */
    function recordOcr(evidenceId, args) {
      args = args || {};
      try {
        return lock.runExclusive(function () {
          var ev = evidences[evidenceId];
          if (!ev) return { ok: false, code: 'NO_EVIDENCE' };
          if (!isEpoch(args.now)) return { ok: false, code: 'BAD_INPUT', message: 'ต้องระบุ now' };
          if (ev.history.length !== args.token) return { ok: false, code: 'STATE_CHANGED', status: ev.status, message: 'สถานะเปลี่ยนระหว่างอ่านสลิป ไม่บันทึกผล' };
          var d = decideOcr({
            evidence: ev, bill: bills[ev.billId], receivedOtherSatang: netReceivedFor(ev.billId, ev.evidenceId),
            ocr: args.ocr, ocrError: args.ocrError, policy: policy
          });
          if (ev.status === STATUS.NEEDS_REVIEW && d.to === STATUS.NEEDS_REVIEW) {
            ev.reasons = d.reasons;
            log({ type: 'OCR_RETRY', evidenceId: ev.evidenceId, at: args.now, reasons: d.reasons });
            return { ok: true, status: ev.status, reasons: clone(ev.reasons), ocrCheck: null };
          }
          var t = transition(ev, d.to, { at: args.now, by: 'system', source: 'SLIP_OCR', reasons: d.reasons });
          if (!t.ok) return t;
          ev.reasons = d.reasons;
          ev.ocr = d.ocr;           // เฉพาะ 3 ช่องที่ตรวจรูปแล้ว — ไม่มีข้อความดิบ
          ev.ocrCheck = d.ocrCheck;
          log({ type: 'OCR_CHECK', evidenceId: ev.evidenceId, billId: ev.billId, at: args.now, ocrCheck: clone(d.ocrCheck) });
          return { ok: true, status: ev.status, reasons: clone(ev.reasons), ocrCheck: clone(d.ocrCheck) };
        });
      } finally {
        delete inFlight[evidenceId];
      }
    }

    /** ทางลัด: begin → slipOcr.read(slipKey) → record ; args: { slipOcr, now } */
    function ocrEvidence(evidenceId, args) {
      args = args || {};
      if (!args.slipOcr || typeof args.slipOcr.read !== 'function') return { ok: false, code: 'BAD_INPUT', message: 'ต้องส่ง slipOcr' };
      var b = beginOcr(evidenceId);
      if (!b.ok) return b;
      var ocr = null, err = null;
      try { ocr = args.slipOcr.read(b.slipKey); } catch (e) { err = { code: (e && e.code) || 'OCR_UNAVAILABLE' }; }
      return recordOcr(evidenceId, { token: b.token, ocr: ocr, ocrError: err, now: args.now });
    }

    function hasRole(actor, roles) {
      return !!actor && Array.isArray(actor.roles) && actor.roles.some(function (r) { return roles.indexOf(r) !== -1; });
    }

    /** คนเก็บเงินยืนยันหลังตรวจยอดเข้าจริง — เลขอ้างอิงไม่บังคับ (R3-E) ถ้ามี (กรอกเองหรือจากสลิป) ต้องไม่ซ้ำ */
    function confirmManually(a) {
      a = a || {};
      return lock.runExclusive(function () {
        var ev = evidences[a.evidenceId];
        if (!ev) return { ok: false, code: 'NO_EVIDENCE' };
        if (!hasRole(a.actor, policy.confirmRoles)) return { ok: false, code: 'FORBIDDEN', message: 'ไม่มีสิทธิ์ยืนยันการชำระ' };
        if (!isEpoch(a.at)) return { ok: false, code: 'BAD_INPUT', message: 'ต้องระบุเวลา' };
        if (['BANK_APP', 'BANK_STATEMENT'].indexOf(a.source) === -1) return { ok: false, code: 'BAD_SOURCE', message: 'ต้องระบุแหล่งยืนยัน BANK_APP หรือ BANK_STATEMENT' };
        // R3-E: เลขอ้างอิงเป็นช่องเลือกได้ — ถ้ากรอกต้องเป็นข้อความ และยังกันซ้ำ
        if (a.transRef !== undefined && a.transRef !== null && a.transRef !== '' && !nonEmptyString(a.transRef)) {
          return { ok: false, code: 'BAD_TRANSREF', message: 'เลขอ้างอิงไม่ถูกต้อง' };
        }
        if (!isSatang(a.amountSatang) || a.amountSatang === 0) return { ok: false, code: 'BAD_AMOUNT', message: 'ต้องกรอกยอดที่เข้าจริงเป็นสตางค์' };
        var entered = nonEmptyString(a.transRef) ? a.transRef.trim() : null;
        var slipRef = ev.transRef; // เลขอ้างอิงที่ adapter อ่านได้ (ถ้ามี) — เก็บไว้เทียบย้อนหลัง
        // ไม่กรอก → ใช้เลขที่ adapter อ่านได้ (ถ้ามี) กันซ้ำแทน; ไม่มีทั้งคู่ → ยืนยันได้โดยไม่มีเลขอ้างอิง
        var tr = entered || slipRef || null;
        if (tr && transRefIndex[tr] && transRefIndex[tr] !== ev.evidenceId) return { ok: false, code: 'DUPLICATE_TRANSREF', message: REASON_TH.DUPLICATE_TRANSREF, transRefOwner: transRefIndex[tr] }; // QA-43: รหัสหลักฐาน (มีรหัสรอบ/สมาชิก) อยู่ในฟิลด์ ไม่อยู่ในข้อความ
        var t = transition(ev, STATUS.PAID, { at: a.at, by: a.actor.memberId, source: 'MANUAL:' + a.source, reasons: [{ code: 'MANUAL_CONFIRM', message: a.note || 'คนเก็บเงินตรวจยอดเข้าแล้ว' }] });
        if (!t.ok) return t;
        ev.transRef = tr;
        ev.confirmed = { transRef: tr, transRefSource: entered ? 'CASHIER' : (slipRef ? 'SLIP' : null), amountSatang: a.amountSatang, source: 'MANUAL:' + a.source, by: a.actor.memberId, at: a.at, note: a.note || null,
          slipTransRef: slipRef || null, slipTransRefMatches: slipRef && entered ? slipRef === entered : null };
        if (tr) transRefIndex[tr] = ev.evidenceId;
        return { ok: true, status: ev.status };
      });
    }

    function rejectManually(a) {
      a = a || {};
      return lock.runExclusive(function () {
        var ev = evidences[a.evidenceId];
        if (!ev) return { ok: false, code: 'NO_EVIDENCE' };
        if (!hasRole(a.actor, policy.confirmRoles)) return { ok: false, code: 'FORBIDDEN', message: 'ไม่มีสิทธิ์' };
        if (!isEpoch(a.at) || !nonEmptyString(a.reason)) return { ok: false, code: 'AUDIT_REQUIRED', message: 'ต้องระบุเวลาและเหตุผล' };
        var t = transition(ev, STATUS.REJECTED, { at: a.at, by: a.actor.memberId, source: 'MANUAL', reasons: [{ code: 'MANUAL_REJECT', message: a.reason }] });
        if (!t.ok) return t;
        ev.reasons = [{ code: 'MANUAL_REJECT', message: a.reason }];
        return { ok: true, status: ev.status };
      });
    }

    /** สถานะระดับบิล (คำนวณจากหลักฐานทั้งหมด) */
    function billStatus(billId) {
      var bill = bills[billId];
      if (!bill) return { ok: false, code: 'NO_BILL' };
      var evs = evOrder.map(function (id) { return evidences[id]; }).filter(function (e) { return e.billId === billId; });
      var received = receivedFor(billId, null);
      var refunded = refundedFor(billId);
      // R3-J: ยอดค้าง = ยอดต้องจ่าย − (ยอดยืนยันรับ − ยอดคืนแล้ว); ติดลบ = ยอดต้องคืน
      var outstanding = bill.dueSatang - (received - refunded);
      var anomalies = [];
      var status;
      if (bill.status === 'VOID') status = 'VOID';
      else if (received > 0 && outstanding < 0) status = STATUS.REFUND_DUE;
      else if (received > 0 && outstanding <= 0) status = STATUS.PAID;
      else if (evs.some(function (e) { return e.status === STATUS.PENDING_CASHIER; })) status = STATUS.PENDING_CASHIER;
      else if (evs.some(function (e) { return e.status === STATUS.PENDING_REVIEW; })) status = STATUS.PENDING_REVIEW;
      else if (evs.some(function (e) { return e.status === STATUS.NEEDS_REVIEW; })) status = STATUS.NEEDS_REVIEW;
      else if (evs.length && evs[evs.length - 1].status === STATUS.REJECTED) status = STATUS.REJECTED;
      else if (bill.dueSatang <= 0) status = STATUS.PAID;
      else status = STATUS.UNPAID;
      // R3-I: รายการเพิ่มเติมหลังเช็คบิล (รวมอยู่ใน dueSatang แล้ว — แยกไว้แสดง/กระทบยอด)
      // รูปแบบบิลของ billing (extras[]) หรือแถว Bills ของ server (extrasSatang ตาม contracts R3-I)
      var extrasSatang = Array.isArray(bill.extras) ? bill.extras.reduce(function (s, x) { return s + (isSatang(x.totalSatang) ? x.totalSatang : 0); }, 0)
        : (isSatang(bill.extrasSatang) ? bill.extrasSatang : 0);
      var extrasCount = Array.isArray(bill.extras) ? bill.extras.length : (Number.isSafeInteger(bill.extrasCount) ? bill.extrasCount : (extrasSatang > 0 ? 1 : 0));
      var beforeSupplement = bill.dueSatang - extrasSatang;
      if (outstanding < 0) anomalies.push({ code: 'OVERPAID_REFUND_DUE', amountSatang: -outstanding, message: 'ต้องคืนเงิน ' + bahtText(-outstanding) + ' บาท (' + REASON_TH.OVERPAID_REFUND_DUE + ')' });
      if (received > 0 && outstanding > 0 && extrasSatang > 0 && received - refunded >= beforeSupplement) {
        // จ่ายบิลเดิมครบแล้ว ส่วนที่ค้างมาจากรายการเพิ่มเติม — ไม่ใช่ "ชำระบางส่วน"
        anomalies.push({ code: 'EXTRAS_DUE', amountSatang: outstanding, message: REASON_TH.EXTRAS_DUE + ' ' + outstanding + ' สตางค์' });
      } else if (received > 0 && outstanding > 0) anomalies.push({ code: 'PARTIAL', amountSatang: outstanding, message: 'ชำระบางส่วน คงค้าง ' + outstanding + ' สตางค์' });
      // R3-I: บิลที่มีรายการเพิ่มเติม จ่ายแยกงวดได้ (บิลเดิม 1 + รายการเพิ่มเติมละ 1)
      if (evs.filter(function (e) { return e.status === STATUS.PAID; }).length > 1 + extrasCount) anomalies.push({ code: 'MULTIPLE_CONFIRMATIONS', message: 'มีการยืนยันมากกว่าหนึ่งรายการในบิลนี้' });
      return {
        ok: true, billId: billId, memberId: bill.memberId, version: bill.version,
        status: status, statusTh: STATUS_TH[status] || 'ยกเลิก',
        dueSatang: bill.dueSatang, receivedSatang: received, outstandingSatang: outstanding, extrasSatang: extrasSatang,
        refundedSatang: refunded, netReceivedSatang: received - refunded, refundDueSatang: outstanding < 0 ? -outstanding : 0,
        refunds: clone(refunds[billId] || []),
        anomalies: anomalies, evidenceIds: evs.map(function (e) { return e.evidenceId; })
      };
    }

    /**
     * R3-J: คนเก็บเงินโอนคืนส่วนที่เกินเองแล้วกด "คืนแล้ว" → บันทึกการคืน สถานะกลับเป็นชำระแล้ว
     * a: { billId, actor:{memberId, roles}, at, amountSatang? (ไม่ส่ง = คืนทั้งหมด), expectedRefundDueSatang?, note? }
     * - คืนได้เฉพาะเท่ากับยอดต้องคืนทั้งหมด (ปุ่มเดียว) — ไม่รองรับคืนบางส่วน
     * - หลักฐานการชำระเดิมไม่ถูกลบ/แก้ ; บันทึก audit REFUND_RECORDED
     */
    function recordRefund(a) {
      a = a || {};
      return lock.runExclusive(function () {
        var bill = bills[a.billId];
        if (!bill) return { ok: false, code: 'NO_BILL', message: 'ไม่พบบิล' };
        if (!hasRole(a.actor, policy.confirmRoles)) return { ok: false, code: 'FORBIDDEN', message: REASON_TH.REFUND_FORBIDDEN };
        if (!isEpoch(a.at)) return { ok: false, code: 'BAD_INPUT', message: 'ต้องระบุเวลา' };
        var st = billStatus(a.billId);
        if (st.refundDueSatang <= 0 || st.status === 'VOID') return { ok: false, code: 'NO_REFUND_DUE', message: REASON_TH.NO_REFUND_DUE, status: st.status };
        if (a.expectedRefundDueSatang !== undefined && a.expectedRefundDueSatang !== st.refundDueSatang) {
          return { ok: false, code: 'REFUND_STALE', message: REASON_TH.REFUND_STALE, refundDueSatang: st.refundDueSatang };
        }
        var amount = a.amountSatang === undefined || a.amountSatang === null ? st.refundDueSatang : a.amountSatang;
        if (!isSatang(amount) || amount !== st.refundDueSatang) return { ok: false, code: 'REFUND_AMOUNT_MISMATCH', message: REASON_TH.REFUND_AMOUNT_MISMATCH, refundDueSatang: st.refundDueSatang };
        if (!refunds[a.billId]) refunds[a.billId] = [];
        var r = { refundId: a.billId + '-R' + (refunds[a.billId].length + 1), billId: a.billId, billVersion: bill.version, amountSatang: amount,
          by: a.actor.memberId, at: a.at, note: nonEmptyString(a.note) ? a.note : null };
        refunds[a.billId].push(r);
        log({ type: 'REFUND_RECORDED', billId: a.billId, refundId: r.refundId, billVersion: bill.version, amountSatang: amount, by: r.by, at: r.at });
        var after = billStatus(a.billId);
        return { ok: true, refund: clone(r), status: after.status, refundDueSatang: after.refundDueSatang };
      });
    }

    /** ขอเก็บเงิน/ส่งเตือนได้ไหม — ห้ามเรียกเก็บซ้ำระหว่างรอตรวจ */
    function canRequestPayment(billId) {
      var s = billStatus(billId);
      if (!s.ok) return { allowed: false, reason: 'ไม่พบบิล' };
      if (s.status === STATUS.PENDING_REVIEW || s.status === STATUS.NEEDS_REVIEW || s.status === STATUS.PENDING_CASHIER) return { allowed: false, reason: 'มีหลักฐานรอตรวจ ห้ามเรียกเก็บซ้ำ' };
      if (s.outstandingSatang <= 0) return { allowed: false, reason: 'ไม่มียอดคงค้าง' };
      return { allowed: true, outstandingSatang: s.outstandingSatang, version: s.version };
    }

    /** กระทบยอดสำหรับคนเก็บเงิน */
    function reconcile(filter) {
      filter = filter || {};
      var rows = Object.keys(bills).sort().filter(function (id) {
        return !filter.sessionId || bills[id].sessionId === filter.sessionId;
      }).map(billStatus);
      var totals = { billedSatang: 0, receivedSatang: 0, outstandingSatang: 0, refundDueSatang: 0, refundedSatang: 0, extrasSatang: 0, extrasOutstandingSatang: 0 };
      var counts = {};
      rows.forEach(function (r) {
        if (r.status === 'VOID') return;
        totals.billedSatang += r.dueSatang;
        totals.extrasSatang += r.extrasSatang || 0;
        r.anomalies.forEach(function (a) { if (a.code === 'EXTRAS_DUE') totals.extrasOutstandingSatang += a.amountSatang; });
        totals.receivedSatang += r.receivedSatang;
        totals.refundedSatang += r.refundedSatang || 0;
        if (r.outstandingSatang > 0) totals.outstandingSatang += r.outstandingSatang;
        else totals.refundDueSatang += -r.outstandingSatang;
        counts[r.status] = (counts[r.status] || 0) + 1;
      });
      // R3-J: เรียกเก็บ − (รับ − คืนแล้ว) = ค้าง − ต้องคืน
      return { bills: rows, totals: totals, counts: counts,
        balanced: totals.billedSatang - (totals.receivedSatang - totals.refundedSatang) === totals.outstandingSatang - totals.refundDueSatang };
    }

    return {
      registerBill: registerBill,
      recordEvent: recordEvent,
      submitEvidence: submitEvidence,
      verifyEvidence: verifyEvidence,
      confirmManually: confirmManually,
      rejectManually: rejectManually,
      // ชื่อตามคำสั่ง server (contracts 5f) — พฤติกรรมเดียวกัน: คนเก็บเงินเท่านั้น ต้องมีแหล่งยืนยัน + เลขอ้างอิงไม่ซ้ำ
      confirmPayment: confirmManually,
      rejectPayment: rejectManually,
      beginOcr: beginOcr,
      recordOcr: recordOcr,
      ocrEvidence: ocrEvidence,
      billStatus: billStatus,
      canRequestPayment: canRequestPayment,
      recordRefund: recordRefund,
      // ชื่อตามคำสั่ง server (R3-J markRefunded) — พฤติกรรมเดียวกัน
      markRefunded: recordRefund,
      reconcile: reconcile,
      getEvidence: function (id) { return clone(evidences[id]); },
      getAuditLog: function () { return clone(audit); },
      getPolicy: function () { return clone(policy); }
    };
  }

  return {
    STATUS: clone(STATUS),
    STATUS_TH: clone(STATUS_TH),
    REASON_TH: Object.freeze(clone(REASON_TH)),
    reasonText: reasonText,
    settleBill: settleBill,
    TRANSITIONS: clone(TRANSITIONS),
    DEFAULT_POLICY: clone(DEFAULT_POLICY),
    canTransition: canTransition,
    decideEvidence: decideEvidence,
    decideOcr: decideOcr,
    checkReceiver: checkReceiver,
    createLocalLock: createLocalLock,
    createPaymentStore: createPaymentStore
  };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = BadmintonPayments;
