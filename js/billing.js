/**
 * BadmintonBilling — ตรรกะคิดเงินล้วน (ไม่เรียก Google API / network)
 * สัญญา: docs/contracts.md ข้อ 4 + 5f  •  สูตร: decisions C7, R3-A, R3-B, R3-C
 *
 * - เงินทุกจำนวนเป็นจำนวนเต็มสตางค์ (*Satang) ห้าม float
 * - ไม่เรียก Date.now(): เวลาทุกจุดรับเป็นพารามิเตอร์ (epoch ms)
 * - v0.5 (R3-A): นโยบายเศษ `ROUND_UP_BAHT` เป็นค่าเริ่มต้นและนโยบายเดียวที่รับสำหรับบิลใหม่
 *   (SLOT_ORDER / SESSION_BALANCED / CLUB_ABSORBS เก็บไว้อ่าน/คำนวณซ้ำบิลเก่าเท่านั้น ต้องส่ง allowLegacyPolicy:true)
 * - มาแต่ไม่ได้ลงเล่นเลย → ไม่มีบรรทัดค่าสนาม (ไม่บล็อก) • เกมยกเลิกที่ใช้ลูก > 0 → 4 คนในเกมหารค่าลูก
 * - ราคา (R3-B/R3-C): คนเก็บเงินตั้ง — validatePrices() ให้ server เรียกก่อนบันทึก
 */
var BadmintonBilling = (function () {
  'use strict';

  var DEFAULT_REMAINDER_POLICY = 'ROUND_UP_BAHT';

  /**
   * นโยบายเศษ — ROUND_UP_BAHT ยืนยันแล้ว (R3-A Q6) และเป็นแบบเดียวที่ใช้กับบิลใหม่
   * แบบเดิม 3 แบบ (legacy) คงไว้เพื่ออ่าน/คำนวณซ้ำบิลที่ตรึงไว้ก่อนรอบ 3 เท่านั้น
   */
  var REMAINDER_POLICIES = {
    ROUND_UP_BAHT: {
      name: 'ROUND_UP_BAHT',
      label: 'ส่วนแบ่งค่าลูกรายเกมปัดขึ้นเป็นสตางค์เต็ม แล้วปัดยอดรายคนขึ้นเป็นบาทเต็ม ส่วนที่เกินเข้าก๊วน',
      tradeoff: 'ทุกคนจ่ายเป็นบาทเต็ม ก๊วนไม่ขาดทุน แต่แต่ละคนจ่ายเกินได้ไม่เกิน 0.99 บาท (+เศษค่าลูกไม่เกิน 3 สตางค์ต่อเกมที่ก๊วนรับ)',
      confirmed: true,
      legacy: false,
      decidedBy: 'R3-A Q6 (ผู้ใช้ตอบ 2026-12-15)'
    },
    SLOT_ORDER: {
      name: 'SLOT_ORDER',
      label: 'ให้เศษทีละ 1 สตางค์ตามลำดับช่องในเกม: ทีม A คนที่ 1 → A2 → B1 → B2',
      tradeoff: 'ง่าย ตรวจด้วยมือได้ทันที แต่คนที่ถูกวางช่องแรกบ่อยจะรับเศษบ่อยกว่า',
      confirmed: false,
      legacy: true
    },
    SESSION_BALANCED: {
      name: 'SESSION_BALANCED',
      label: 'ให้เศษแก่ผู้ที่รับเศษน้อยที่สุดในรอบนี้ก่อน (ไล่เกมตามรหัสเกม) เสมอกันเรียงตามรหัสสมาชิก',
      tradeoff: 'เฉลี่ยเศษทั่วรอบ ทำซ้ำได้จากข้อมูลเดิม แต่การแก้เกมย้อนหลังอาจย้ายเศษของเกมถัดไป',
      confirmed: false,
      legacy: true
    },
    CLUB_ABSORBS: {
      name: 'CLUB_ABSORBS',
      label: 'ทุกคนจ่ายส่วนที่หารลงตัว (ปัดลง) ก๊วนรับเศษเอง และบันทึกยอดที่ก๊วนรับไว้แยก',
      tradeoff: 'ไม่มีผู้เล่นคนใดจ่ายเกิน แต่ก๊วนขาดทุนเล็กน้อยต่อเกม (ไม่เกิน 3 สตางค์)',
      confirmed: false,
      legacy: true
    }
  };

  /**
   * สถานะเกมที่ยังไม่เริ่ม → เหตุผลใน excludedGames (ไม่คิดค่าลูก ไม่ block)
   * 5e (v0.4): draft → queued → called → playing → finished | cancelled
   * 5d (เลิกใช้ แต่ยังรับไว้จนกว่าข้อมูลเก่าหมด): proposed, reserved
   */
  var NOT_STARTED_REASON = {
    draft: 'DRAFT_NOT_STARTED',
    proposed: 'PROPOSED_NOT_STARTED',
    queued: 'QUEUED_NOT_STARTED',
    called: 'CALLED_NOT_STARTED',
    reserved: 'RESERVED_NOT_STARTED'
  };

  /**
   * R3-F/R3-H: การคิดบิลเมื่อจำนวนลูกของเกมยังไม่กดยืนยัน
   * ส่งเป็น computeBills({ unconfirmedShuttlePolicy }) ; ไม่ส่ง = DEFAULT_UNCONFIRMED_SHUTTLE_POLICY ('BLOCK' ตาม R3-H)
   */
  var UNCONFIRMED_SHUTTLE_POLICIES = {
    BLOCK: {
      name: 'BLOCK',
      label: 'เช็คบิลไม่ได้จนกว่าคนเก็บเงินกดยืนยันจำนวนลูกครบทุกเกม (กันเฉพาะบิลของ 4 คนในเกมนั้น)',
      tradeoff: 'ยอดถูกต้องก่อนเก็บเงิน แต่ถ้าคนเก็บเงินลืมกดยืนยัน จะเช็คบิลไม่ได้',
      confirmed: true,
      decidedBy: 'R3-H (ผู้ใช้ตอบ 2026-12-15)'
    },
    WARN: {
      name: 'WARN',
      label: 'คิดเงินจากจำนวนลูกปัจจุบัน แสดงคำเตือน แต่เช็คบิลได้',
      tradeoff: 'เช็คบิลได้ทันที แต่ถ้าจำนวนลูกผิด ต้องแก้ด้วยรายการปรับปรุงภายหลัง',
      confirmed: false,
      note: 'ไม่ใช่ค่าที่ผู้ใช้เลือก — คงไว้เฉพาะคำนวณดูยอดล่วงหน้า/ข้อมูลเก่า ห้ามใช้เช็คบิลจริง'
    }
  };
  // R3-H: ผู้ใช้ยืนยันแล้ว — บล็อกการเช็คบิลของผู้เล่นในเกมที่ลูกยังไม่ยืนยัน
  var DEFAULT_UNCONFIRMED_SHUTTLE_POLICY = 'BLOCK';

  var BLOCKING = true;
  var INFO = false;

  /** เพดานราคาต่อหน่วย (กันพิมพ์ผิดหลัก) — ไม่ใช่ราคาจริง: 100,000 บาท */
  var MAX_UNIT_PRICE_SATANG = 10000000;
  var MAX_DRINK_ITEMS = 50;
  var MAX_ITEM_NAME = 40;

  function isSatang(n) {
    return typeof n === 'number' && Number.isSafeInteger(n) && n >= 0;
  }

  function isEpoch(n) {
    return typeof n === 'number' && Number.isSafeInteger(n) && n > 0;
  }

  function nonEmptyString(s) {
    return typeof s === 'string' && s.trim().length > 0;
  }

  function hasOwn(o, k) {
    return Object.prototype.hasOwnProperty.call(o, k);
  }

  /** ปัดขึ้นเป็นบาทเต็ม (สตางค์ → สตางค์) */
  function ceilToBaht(satang) {
    return Math.ceil(satang / 100) * 100;
  }

  /** 17500 → '175.00' (แสดงผลเท่านั้น) */
  function formatBaht(satang) {
    if (typeof satang !== 'number' || !Number.isSafeInteger(satang)) return 'NaN';
    var neg = satang < 0;
    var abs = Math.abs(satang);
    var baht = Math.floor(abs / 100);
    var st = abs % 100;
    return (neg ? '-' : '') + baht + '.' + (st < 10 ? '0' : '') + st;
  }

  function clone(o) {
    return JSON.parse(JSON.stringify(o));
  }

  function deepFreeze(o) {
    if (o && typeof o === 'object' && !Object.isFrozen(o)) {
      Object.freeze(o);
      Object.keys(o).forEach(function (k) { deepFreeze(o[k]); });
    }
    return o;
  }

  // ======================= ราคา (คนเก็บเงินตั้ง R3-B, R3-C) =======================

  function normItem(s) {
    return String(s).replace(/\s+/g, ' ').trim();
  }

  /**
   * ตรวจราคาที่คนเก็บเงินส่งมา (server เรียกใน setSessionPrices ก่อนบันทึก)
   * input: { courtFeeSatang?, shuttlePriceSatang?, drinkPrices?: [{ item, unitPriceSatang }] }
   *   ช่องที่ไม่ส่ง (undefined) = ไม่เปลี่ยน; ส่ง null = ห้าม (ต้องเป็นจำนวนเต็มสตางค์ ≥ 0)
   * → { ok, errors:[{ field, code, message }], value:{...เฉพาะช่องที่ส่ง, drinkPrices เรียงตามที่ส่ง ตัดช่องว่างชื่อ} }
   */
  function validatePrices(input) {
    var errors = [];
    var value = {};
    function err(field, code, message) { errors.push({ field: field, code: code, message: message }); }
    if (!input || typeof input !== 'object' || Array.isArray(input)) {
      return { ok: false, errors: [{ field: null, code: 'BAD_INPUT', message: 'ต้องส่งราคาเป็นออบเจกต์' }], value: {} };
    }
    var any = false;
    ['courtFeeSatang', 'shuttlePriceSatang'].forEach(function (f) {
      if (input[f] === undefined) return;
      any = true;
      if (!isSatang(input[f])) err(f, 'PRICE_INVALID', f + ' ต้องเป็นจำนวนเต็มสตางค์ที่ไม่ติดลบ');
      else if (input[f] > MAX_UNIT_PRICE_SATANG) err(f, 'PRICE_TOO_HIGH', f + ' สูงเกินเพดานกันพิมพ์ผิด');
      else value[f] = input[f];
    });
    if (input.drinkPrices !== undefined) {
      any = true;
      if (!Array.isArray(input.drinkPrices)) {
        err('drinkPrices', 'PRICE_INVALID', 'drinkPrices ต้องเป็นรายการ [{ item, unitPriceSatang }]');
      } else if (input.drinkPrices.length > MAX_DRINK_ITEMS) {
        err('drinkPrices', 'TOO_MANY_ITEMS', 'รายการน้ำเกิน ' + MAX_DRINK_ITEMS + ' รายการ');
      } else {
        var seenItem = {};
        var seenId = {};
        var list = [];
        input.drinkPrices.forEach(function (d, i) {
          var f = 'drinkPrices[' + i + ']';
          if (!d || typeof d !== 'object' || !nonEmptyString(d.item)) { err(f, 'ITEM_REQUIRED', 'รายการน้ำลำดับ ' + (i + 1) + ' ไม่มีชื่อ'); return; }
          var name = normItem(d.item);
          if (name.length > MAX_ITEM_NAME) { err(f, 'ITEM_TOO_LONG', 'ชื่อรายการน้ำยาวเกิน ' + MAX_ITEM_NAME + ' ตัวอักษร'); return; }
          // R3-F: ชื่อไม่ซ้ำทั้ง catalog รวมรายการที่ลบแล้ว (บรรทัดน้ำเดิมที่อ้างด้วยชื่อต้องชี้ราคาเดียวเสมอ)
          var key = name.toLowerCase();
          if (seenItem[key]) { err(f, 'DUPLICATE_ITEM', 'ชื่อรายการน้ำ "' + name + '" ซ้ำ'); return; }
          seenItem[key] = true;
          if (!isSatang(d.unitPriceSatang)) { err(f, 'PRICE_INVALID', 'ราคา "' + name + '" ต้องเป็นจำนวนเต็มสตางค์ที่ไม่ติดลบ'); return; }
          if (d.unitPriceSatang > MAX_UNIT_PRICE_SATANG) { err(f, 'PRICE_TOO_HIGH', 'ราคา "' + name + '" สูงเกินเพดานกันพิมพ์ผิด'); return; }
          var entry = { item: name, unitPriceSatang: d.unitPriceSatang };
          // R3-F (ไม่บังคับ): itemId จาก server (idGen) และ active:false = ลบแบบ soft (ยังใช้คิดบรรทัดน้ำเดิม)
          if (d.itemId !== undefined && d.itemId !== null) {
            if (!nonEmptyString(d.itemId) || d.itemId.length > MAX_ITEM_NAME) { err(f, 'ITEM_ID_INVALID', 'รหัสรายการน้ำไม่ถูกต้อง'); return; }
            if (seenId[d.itemId]) { err(f, 'DUPLICATE_ITEM_ID', 'รหัสรายการน้ำ "' + d.itemId + '" ซ้ำ'); return; }
            seenId[d.itemId] = true;
            entry.itemId = d.itemId;
          }
          if (d.active !== undefined && d.active !== true) {
            if (d.active !== false) { err(f, 'ACTIVE_INVALID', 'active ต้องเป็น true/false'); return; }
            entry.active = false;
          }
          list.push(entry);
        });
        value.drinkPrices = list;
      }
    }
    if (!any) err(null, 'NOTHING_TO_SET', 'ไม่มีราคาที่จะตั้ง');
    return { ok: errors.length === 0, errors: errors, value: errors.length ? {} : value };
  }

  /** Sessions.drinkPricesJson → [{ item, unitPriceSatang }] (ค่าเสีย/ว่าง → { ok:false }) */
  function parseDrinkPrices(json) {
    if (json === null || json === undefined || json === '') return { ok: true, drinkPrices: [] };
    var arr;
    try { arr = typeof json === 'string' ? JSON.parse(json) : json; } catch (e) { return { ok: false, code: 'BAD_JSON', drinkPrices: [] }; }
    var v = validatePrices({ drinkPrices: arr });
    if (!v.ok) return { ok: false, code: 'BAD_PRICES', errors: v.errors, drinkPrices: [] };
    return { ok: true, drinkPrices: v.value.drinkPrices };
  }

  /** [{ item, unitPriceSatang }] → สตริงเก็บใน Sessions.drinkPricesJson (ตรวจก่อน) */
  function serializeDrinkPrices(list) {
    var v = validatePrices({ drinkPrices: list });
    if (!v.ok) return { ok: false, errors: v.errors };
    return { ok: true, json: JSON.stringify(v.value.drinkPrices) };
  }

  /** → { byName: {nameLower: entry}, byId: {itemId: entry}, size } (รวมรายการที่ลบแบบ soft) */
  function drinkPriceLookup(list) {
    var m = { byName: {}, byId: {}, size: 0 };
    (Array.isArray(list) ? list : []).forEach(function (d) {
      if (d && nonEmptyString(d.item) && isSatang(d.unitPriceSatang)) {
        var e = { item: normItem(d.item), unitPriceSatang: d.unitPriceSatang, active: d.active !== false };
        if (nonEmptyString(d.itemId)) { e.itemId = d.itemId; m.byId[d.itemId] = e; }
        m.byName[e.item.toLowerCase()] = e;
        m.size++;
      }
    });
    return m;
  }

  // ======================= catalog เครื่องดื่ม (R3-F) =======================

  /** รายการที่ยังขายอยู่ (ให้หน้าจอ/recordDrink เลือก) — รายการที่ลบแล้วไม่แสดงให้บันทึกใหม่ */
  function activeDrinkItems(catalog) {
    return (Array.isArray(catalog) ? catalog : []).filter(function (d) { return d && d.active !== false; }).map(clone);
  }

  /**
   * แก้ catalog แบบบริสุทธิ์ (server เรียกใต้ล็อก แล้วบันทึก + audit เอง)
   * op: { action:'add', itemId, item, unitPriceSatang }   (itemId จาก server idGen; ชื่อตรงกับรายการที่ลบแล้ว → เปิดใช้ใหม่ด้วยราคาใหม่)
   *     { action:'update', itemId|item, item?, unitPriceSatang? }
   *     { action:'remove', itemId|item }  → active:false (soft delete ไม่ลบแถว บรรทัดน้ำเดิมยังคิดราคาได้)
   * → { ok, catalog (ใหม่ ไม่แก้ของเดิม), code?, errors? }
   * หมายเหตุ R3-E: แก้ราคาก่อนตรึงบิล = มีผลกับทุกบรรทัดของรายการนั้นในรอบ; บิลที่ตรึงแล้วไม่เปลี่ยน (pricesAtFreeze)
   */
  function applyDrinkCatalogOp(catalog, op) {
    var cur = (Array.isArray(catalog) ? catalog : []).map(clone);
    if (!op || typeof op !== 'object') return { ok: false, code: 'BAD_OP', catalog: cur };
    function find() {
      var idx = -1;
      cur.forEach(function (d, i) {
        if (idx !== -1) return;
        if (nonEmptyString(op.itemId) ? d.itemId === op.itemId : (nonEmptyString(op.item) && normItem(d.item).toLowerCase() === normItem(op.item).toLowerCase())) idx = i;
      });
      return idx;
    }
    var next = cur.map(clone);
    if (op.action === 'add') {
      if (!nonEmptyString(op.item)) return { ok: false, code: 'ITEM_REQUIRED', catalog: cur };
      var key = normItem(op.item).toLowerCase();
      var same = -1;
      next.forEach(function (d, i) { if (normItem(d.item).toLowerCase() === key) same = i; });
      if (same !== -1) {
        if (next[same].active !== false) return { ok: false, code: 'DUPLICATE_ITEM', catalog: cur };
        delete next[same].active; // เปิดใช้รายการเดิม (คงรหัสเดิม)
        next[same].unitPriceSatang = op.unitPriceSatang;
      } else {
        next.push({ itemId: op.itemId, item: op.item, unitPriceSatang: op.unitPriceSatang });
        if (op.itemId === undefined) delete next[next.length - 1].itemId;
      }
    } else if (op.action === 'update' || op.action === 'remove') {
      var i = find();
      if (i === -1) return { ok: false, code: 'ITEM_NOT_FOUND', catalog: cur };
      if (op.action === 'remove') {
        if (next[i].active === false) return { ok: false, code: 'ALREADY_REMOVED', catalog: cur };
        next[i].active = false;
      } else {
        if (next[i].active === false) return { ok: false, code: 'ITEM_REMOVED', catalog: cur };
        var rename = nonEmptyString(op.itemId) && op.item !== undefined; // เปลี่ยนชื่อได้เมื่ออ้างด้วยรหัส
        if (!rename && op.unitPriceSatang === undefined) return { ok: false, code: 'NOTHING_TO_SET', catalog: cur };
        if (rename) next[i].item = op.item;
        if (op.unitPriceSatang !== undefined) next[i].unitPriceSatang = op.unitPriceSatang;
      }
    } else {
      return { ok: false, code: 'BAD_OP', catalog: cur };
    }
    var v = validatePrices({ drinkPrices: next });
    if (!v.ok) return { ok: false, code: v.errors[0].code, errors: v.errors, catalog: cur };
    return { ok: true, catalog: v.value.drinkPrices };
  }

  // ======================= คำนวณบิล =======================

  /**
   * computeBills — ดู docs/contracts.md ข้อ 4 + 5f
   * input: { sessionId?, courtFeeSatang, shuttlePriceSatang? (ราคาลูกของรอบ ใช้เมื่อเกมไม่มีราคาที่บันทึก),
   *          drinkPrices? ([{item, unitPriceSatang}] ใช้เมื่อรายการน้ำไม่มีราคาที่บันทึก),
   *          attendees, games: gameRecord[], drinks: [{ drinkId?, memberId, item, qty, unitPriceSatang?, voided? }],
   *          remainderPolicy?: null|'ROUND_UP_BAHT' (ค่าเริ่มต้น) | ชื่อ legacy + allowLegacyPolicy:true,
   *          allowLegacyPrices?: true = คำนวณซ้ำบิลเก่าด้วยราคาที่บันทึกรายเกม/รายการ (ก่อน R3-E),
   *          unconfirmedShuttlePolicy?: 'BLOCK' (ค่าเริ่มต้น R3-H) | 'WARN' — เกมที่จำนวนลูกยังไม่ยืนยัน }
   * gameRecord (R3-F ไม่บังคับ): shuttlesConfirmed | shuttlesConfirmedAt | shuttleStatus — ไม่มีทั้ง 3 ช่อง = ไม่รู้สถานะ ไม่เตือน
   * drinks[].itemId (R3-F ไม่บังคับ): อ้างรายการใน drinkPrices ด้วยรหัสก่อนชื่อ (เปลี่ยนชื่อได้)
   * R3-E: บิลใหม่ใช้ shuttlePriceSatang / drinkPrices / courtFeeSatang ของรอบกับทุกเกม/ทุกรายการ
   *   ราคาที่บันทึกในเกม/รายการน้ำไม่ใช้คิดเงิน (ต่างจากราคาตั้ง → แจ้ง SHUTTLE_PRICE_DIFFERS / DRINK_PRICE_DIFFERS ไม่บล็อก)
   *   ไม่มีราคาที่ตั้ง → SHUTTLE_PRICE_MISSING / DRINK_PRICE_MISSING (บล็อก ไม่เดา)
   */
  function computeBills(input) {
    input = input || {};
    var warnings = [];
    var blocking = false;
    var sessionId = input.sessionId || null;
    var policyName = input.remainderPolicy == null ? DEFAULT_REMAINDER_POLICY : input.remainderPolicy;
    var names = input.memberNames; // QA-43: { memberId: ชื่อเล่น } ใช้กับข้อความเท่านั้น (ไม่กระทบยอด)
    function who(id) { return memberText(names, id); }

    function warn(code, message, extra, isBlocking) {
      var w = { code: code, message: message, blocking: !!isBlocking };
      if (extra) Object.keys(extra).forEach(function (k) { w[k] = extra[k]; });
      if (!w.memberIds) w.memberIds = []; // [] = กระทบทั้งรอบ
      warnings.push(w);
      if (isBlocking) blocking = true;
    }

    // ---------- นโยบายเศษ ----------
    var policy = null;
    if (typeof policyName === 'string' && hasOwn(REMAINDER_POLICIES, policyName)) {
      policy = REMAINDER_POLICIES[policyName];
      if (policy.legacy && input.allowLegacyPolicy !== true) {
        warn('LEGACY_REMAINDER_POLICY', 'นโยบายเศษ "' + policyName + '" เลิกใช้กับบิลใหม่แล้ว ใช้ ROUND_UP_BAHT', null, BLOCKING);
        policy = null;
      }
    } else {
      warn('UNKNOWN_REMAINDER_POLICY', 'ไม่รู้จักนโยบายเศษ "' + policyName + '" บิลใหม่ใช้ได้เฉพาะ ' + DEFAULT_REMAINDER_POLICY, null, BLOCKING);
    }
    var roundUp = !!policy && policy.name === 'ROUND_UP_BAHT';

    // ---------- ผู้มาร่วมรอบ ----------
    var attendees = [];
    var seen = {};
    (input.attendees || []).forEach(function (id) {
      if (!nonEmptyString(id)) {
        warn('INVALID_ATTENDEE', 'มีรหัสผู้มาร่วมรอบที่ว่างหรือไม่ถูกต้อง', null, BLOCKING);
        return;
      }
      if (seen[id]) {
        // เช่น ข้อมูลพัก/กลับมาเล่นถูกส่งมาเป็นรายการซ้ำ — คิดค่าสนามครั้งเดียวเสมอ
        warn('DUPLICATE_ATTENDEE', who(id) + ' ซ้ำในรายชื่อผู้มาร่วมรอบ คิดค่าสนามครั้งเดียว', { memberIds: [id] }, INFO);
        return;
      }
      seen[id] = true;
      attendees.push(id);
    });

    var bills = {};
    var order = [];
    function billOf(id) {
      if (!bills[id]) {
        bills[id] = { memberId: id, lines: [], subtotalSatang: 0, roundUpSatang: 0, totalSatang: 0 };
        order.push(id);
      }
      return bills[id];
    }
    function addLine(id, line) {
      billOf(id).lines.push(line);
    }
    attendees.forEach(billOf); // คงลำดับบิลตามรายชื่อผู้มาร่วมรอบ

    // ---------- ค่าลูก ----------
    var sessionShuttlePrice = isSatang(input.shuttlePriceSatang) ? input.shuttlePriceSatang : null;
    // R3-E: ราคาของบิลใหม่ = ราคาที่คนเก็บเงินตั้งของรอบ; allowLegacyPrices ใช้คำนวณซ้ำบิลที่ตรึงก่อน R3-E เท่านั้น
    var legacyPrices = input.allowLegacyPrices === true;
    var games = (input.games || []).slice().sort(function (a, b) {
      var ga = String(a && a.gameId), gb = String(b && b.gameId);
      return ga < gb ? -1 : ga > gb ? 1 : 0;
    });
    // ผู้เรียกตามสัญญาข้อ 4 เดิม (ไม่ส่งช่อง shuttlePriceSatang เลย): ใช้ราคาที่บันทึกในเกมได้เฉพาะเมื่อ
    // ทุกเกมที่ต้องคิดเงินมีราคาเดียวกัน (= ราคาเดียวของรอบ ตาม R3-E; server ปรับราคาทุกเกมเมื่อคนเก็บเงินแก้ราคา)
    // ราคาไม่ตรงกัน/บางเกมไม่มีราคา → ไม่เดา บล็อกด้วย SHUTTLE_PRICE_MISSING ตามเดิม; ส่ง null = ยังไม่ได้ตั้ง → บล็อก
    var shuttlePriceDerived = false;
    if (!legacyPrices && input.shuttlePriceSatang === undefined) {
      var recorded = {}, nRecorded = 0, anyUnpriced = false;
      games.forEach(function (g) {
        if (!g || hasOwn(NOT_STARTED_REASON, g.status)) return;
        if (g.status === 'cancelled' && g.shuttles === 0) return;
        if (isSatang(g.shuttlePriceSatang)) { if (!recorded[g.shuttlePriceSatang]) { recorded[g.shuttlePriceSatang] = true; nRecorded++; } }
        else anyUnpriced = true;
      });
      if (nRecorded === 1 && !anyUnpriced) {
        sessionShuttlePrice = Number(Object.keys(recorded)[0]);
        shuttlePriceDerived = true;
        warn('SESSION_PRICE_DERIVED', 'ผู้เรียกไม่ได้ส่งราคาลูกของรอบ ใช้ราคาเดียวที่บันทึกในทุกเกม ' + formatBaht(sessionShuttlePrice) + ' บาท', { scope: 'shuttle' }, INFO);
      } else if (nRecorded > 1) {
        warn('SHUTTLE_PRICE_INCONSISTENT', 'ไม่ได้ส่งราคาลูกของรอบ และเกมในรอบบันทึกราคาลูกไม่เท่ากัน — ต้องส่งราคาที่คนเก็บเงินตั้ง', null, BLOCKING);
      }
    }
    var gameChecks = [];
    var excludedGames = [];
    var unconfirmedShuttleGameIds = []; // R3-F/R3-H: จำนวนลูกที่ลงแล้วแต่ยังไม่กดยืนยัน (BLOCK ค่าเริ่มต้น = กันบิล, WARN = เตือน)
    var unconfirmedShuttleMembers = [];
    var ucName = input.unconfirmedShuttlePolicy == null ? DEFAULT_UNCONFIRMED_SHUTTLE_POLICY : input.unconfirmedShuttlePolicy;
    var ucPolicy = (typeof ucName === 'string' && hasOwn(UNCONFIRMED_SHUTTLE_POLICIES, ucName)) ? UNCONFIRMED_SHUTTLE_POLICIES[ucName] : null;
    if (!ucPolicy) {
      warn('UNKNOWN_UNCONFIRMED_SHUTTLE_POLICY', 'ไม่รู้จักค่าตั้งลูกที่ยังไม่ยืนยัน "' + ucName + '" (ใช้ได้ WARN / BLOCK)', null, BLOCKING);
    }
    var extraReceived = {}; // สำหรับ SESSION_BALANCED (legacy)
    var playedIn = {};      // ลงเล่นจริง (ใช้ตัดสินค่าสนาม R3-A Q7a) — R3-K: เกมยกเลิกไม่นับเสมอ แม้ใช้ลูก
    var inGame = {};        // อยู่ในเกมที่คิดเงิน (รวมเกมยกเลิกที่ใช้ลูก) — ใช้ตรวจผู้เล่นนอกรายชื่อ
    var cancelledOnly = {}; // memberId → [gameId] เกมยกเลิกที่คิดค่าลูก (สำหรับข้อความ ATTENDEE_NO_GAMES)
    var absorbedTotal = 0;
    var unallocatedTotal = 0;
    var roundingTotal = 0;
    var seenGameIds = {};

    games.forEach(function (g) {
      if (!g || !nonEmptyString(g.gameId)) {
        warn('INVALID_GAME', 'มีเกมที่ไม่มีรหัสเกม', null, BLOCKING);
        return;
      }
      var gid = g.gameId;
      if (seenGameIds[gid]) {
        warn('DUPLICATE_GAME', gameRefText(gid, g.gameSeq, g.courtId) + ' ถูกส่งมาซ้ำ คิดเงินครั้งเดียว', { gameId: gid }, BLOCKING);
        return;
      }
      seenGameIds[gid] = true;
      var gref = gameRefText(gid, g.gameSeq, g.courtId); // R3-M: "เกมส์ N" เมื่อมี gameSeq

      var teamA = Array.isArray(g.teamA) ? g.teamA : [];
      var teamB = Array.isArray(g.teamB) ? g.teamB : [];
      var players = teamA.concat(teamB);

      if (hasOwn(NOT_STARTED_REASON, g.status)) {
        // ยังไม่เริ่มเกม (สัญญา 5d/5e, QA-04, QA-15): ไม่คิดค่าลูก ไม่ block ไม่นับว่าได้ลงเล่น (รวมกรณีถอนชื่อ/พักก่อนเริ่ม)
        excludedGames.push({ gameId: gid, reason: NOT_STARTED_REASON[g.status] });
        return;
      }
      var cancelled = g.status === 'cancelled';
      if (cancelled && g.shuttles === 0) {
        // R3-A Q7b: เกมยกเลิกที่ใช้ 0 ลูก ไม่คิด และไม่นับว่าได้ลงเล่น
        // memberIds: ผู้เล่น 4 คนของเกม (R3-K — บิลที่เช็คตอนนี้ "คลุม" เกมนี้ไว้แม้ไม่มีบรรทัด ดู freezeBill.coveredGameIds)
        excludedGames.push({ gameId: gid, reason: 'CANCELLED_NO_SHUTTLES', memberIds: players.filter(nonEmptyString) });
        return;
      }
      if (!cancelled && g.status !== 'finished' && g.status !== 'playing') {
        warn('INVALID_GAME_STATUS', gref + ' มีสถานะไม่รู้จัก: ' + g.status, { gameId: gid, memberIds: players.slice() }, BLOCKING);
        excludedGames.push({ gameId: gid, reason: 'INVALID_STATUS' });
        return;
      }

      var uniq = {};
      var playersOk = teamA.length === 2 && teamB.length === 2 && players.every(function (p) {
        if (!nonEmptyString(p) || uniq[p]) return false;
        uniq[p] = true;
        return true;
      });
      if (!playersOk) {
        warn('INVALID_GAME_PLAYERS', gref + ' ต้องมีผู้เล่น 4 คนไม่ซ้ำ ทีมละ 2 คน', { gameId: gid, memberIds: players.filter(nonEmptyString) }, BLOCKING);
        excludedGames.push({ gameId: gid, reason: 'INVALID_PLAYERS' });
        return;
      }

      // ถึงตรงนี้ = 4 คนนี้ลงสนาม (finished / playing / cancelled ที่ใช้ลูกหรือยังไม่ลงลูก)
      // R3-K (ผู้ใช้ 2026-12-16): เกมยกเลิกไม่นับเป็นการลงเล่นเสมอ แม้ใช้ลูก → ไม่ทำให้เกิดค่าสนาม (ค่าลูกยังหาร 4 ตาม R3-A Q7b)
      players.forEach(function (p) {
        inGame[p] = true;
        if (!cancelled) playedIn[p] = true;
        else (cancelledOnly[p] = cancelledOnly[p] || []).push(gid);
        billOf(p);
      });

      if (g.status === 'playing') {
        warn('GAME_NOT_FINISHED', gref + ' ยังเล่นอยู่ ยอดค่าลูกยังเปลี่ยนได้', { gameId: gid, memberIds: players.slice() }, BLOCKING);
      }

      if (g.shuttles === null || g.shuttles === undefined) {
        warn('SHUTTLE_COUNT_MISSING', gref + (cancelled ? ' (ยกเลิก)' : '') + ' ยังไม่ได้ลงจำนวนลูก (ไม่ตีความเป็น 0)', { gameId: gid, memberIds: players.slice() }, BLOCKING);
        excludedGames.push({ gameId: gid, reason: 'SHUTTLE_COUNT_MISSING' });
        return;
      }
      if (!isSatang(g.shuttles)) {
        warn('INVALID_SHUTTLE_COUNT', gref + ' จำนวนลูกต้องเป็นจำนวนเต็มไม่ติดลบ', { gameId: gid, memberIds: players.slice() }, BLOCKING);
        excludedGames.push({ gameId: gid, reason: 'INVALID_SHUTTLE_COUNT' });
        return;
      }
      // R3-F: สถานะยืนยันจำนวนลูก — ตรวจเฉพาะเมื่อ server ส่งช่องมา (ข้อมูลก่อน R3-F ไม่มีช่อง = ไม่รู้ ไม่เตือน)
      //   รับ 3 รูปแบบ: shuttlesConfirmed (bool) | shuttlesConfirmedAt (epoch|null) | shuttleStatus ('confirmed'|'unconfirmed')
      var shuttlesConfirmed = null;
      if (hasOwn(g, 'shuttlesConfirmed') || hasOwn(g, 'shuttlesConfirmedAt') || hasOwn(g, 'shuttleStatus')) {
        shuttlesConfirmed = g.shuttlesConfirmed === true || isEpoch(g.shuttlesConfirmedAt) || g.shuttleStatus === 'confirmed';
        if (!shuttlesConfirmed) {
          unconfirmedShuttleGameIds.push(gid);
          players.forEach(function (p) { if (unconfirmedShuttleMembers.indexOf(p) === -1) unconfirmedShuttleMembers.push(p); });
        }
      }
      var unitPrice = null, priceSource = null;
      if (legacyPrices) {
        // คำนวณซ้ำบิลเก่า (ก่อน R3-E): ราคาที่บันทึกตอนเกมก่อน แล้วจึงราคาของรอบ
        if (isSatang(g.shuttlePriceSatang)) { unitPrice = g.shuttlePriceSatang; priceSource = 'GAME'; }
        else if (sessionShuttlePrice !== null) { unitPrice = sessionShuttlePrice; priceSource = 'SESSION'; }
      } else if (sessionShuttlePrice !== null) {
        // R3-E: บิลใหม่ใช้ราคาที่ตั้งของรอบกับทุกเกม ไม่ใช้ราคาที่บันทึกรายเกม
        unitPrice = sessionShuttlePrice; priceSource = shuttlePriceDerived ? 'SESSION_DERIVED' : 'SESSION';
      }
      if (unitPrice === null) {
        warn('SHUTTLE_PRICE_MISSING', gref + ' ไม่มีราคาลูก (คนเก็บเงินยังไม่ได้ตั้งราคาลูกของรอบ)', { gameId: gid, memberIds: players.slice() }, BLOCKING);
        excludedGames.push({ gameId: gid, reason: 'SHUTTLE_PRICE_MISSING' });
        return;
      }
      if (isSatang(g.shuttlePriceSatang) && sessionShuttlePrice !== null && g.shuttlePriceSatang !== sessionShuttlePrice && g.shuttles > 0) {
        warn('SHUTTLE_PRICE_DIFFERS', gref + ' มีราคาลูกที่บันทึกตอนเกม ' + formatBaht(g.shuttlePriceSatang) + ' บาท ต่างจากราคาที่ตั้งของรอบ ' + formatBaht(sessionShuttlePrice) + ' บาท — ใช้ ' + formatBaht(unitPrice) + ' บาท',
          { gameId: gid, memberIds: players.slice() }, INFO);
      }

      var cost = g.shuttles * unitPrice;
      var shares, absorbed = 0, unallocated = 0, rounding = 0;
      var remNote = {};
      var base = Math.floor(cost / 4);
      var rem = cost - base * 4;

      if (roundUp) {
        var each = Math.ceil(cost / 4);
        shares = [each, each, each, each];
        rounding = each * 4 - cost;
      } else {
        shares = [base, base, base, base];
        if (rem > 0) {
          if (!policy) {
            unallocated = rem;
          } else if (policy.name === 'SLOT_ORDER') {
            for (var i = 0; i < rem; i++) { shares[i] += 1; remNote[players[i]] = 1; }
          } else if (policy.name === 'SESSION_BALANCED') {
            var ranked = players.slice().sort(function (a, b) {
              var d = (extraReceived[a] || 0) - (extraReceived[b] || 0);
              if (d !== 0) return d;
              return a < b ? -1 : a > b ? 1 : 0;
            });
            for (var j = 0; j < rem; j++) {
              var who = ranked[j];
              shares[players.indexOf(who)] += 1;
              extraReceived[who] = (extraReceived[who] || 0) + 1;
              remNote[who] = 1;
            }
          } else if (policy.name === 'CLUB_ABSORBS') {
            absorbed = rem;
          }
        }
      }

      var shareMap = {};
      players.forEach(function (p, idx) {
        shareMap[p] = shares[idx];
        var note = g.shuttles + ' ลูก × ' + formatBaht(unitPrice) + ' บาท ÷ 4';
        if (g.shuttles === 0) note = 'ยืนยันว่าใช้ 0 ลูก';
        if (cancelled) note = 'เกมถูกยกเลิกหลังใช้ลูก: ' + note;
        if (priceSource === 'SESSION') note += ' (ราคาลูกของรอบ)';
        if (rounding) note += ' (ปัดขึ้นเป็นสตางค์เต็ม ก๊วนรับเศษ ' + rounding + ' สตางค์)';
        if (remNote[p]) note += ' (+1 สตางค์ เศษตามนโยบายเดิม ' + policy.name + ')';
        if (absorbed) note += ' (ก๊วนรับเศษ ' + absorbed + ' สตางค์ ตามนโยบายเดิม CLUB_ABSORBS)';
        if (unallocated) note += ' (มีเศษ ' + unallocated + ' สตางค์ ยังไม่กระจาย)';
        if (isGameSeq(g.gameSeq)) note = 'เกมส์ ' + g.gameSeq + ' • ' + note; // R3-M
        addLine(p, { type: 'shuttle', ref: gid, amountSatang: shares[idx], note: note });
      });

      var sum = shares.reduce(function (s, x) { return s + x; }, 0);
      absorbedTotal += absorbed;
      unallocatedTotal += unallocated;
      roundingTotal += rounding;
      gameChecks.push({
        gameId: gid,
        status: g.status,
        countsAsPlay: !cancelled, // R3-K: เกมยกเลิกไม่นับเป็นการลงเล่น (ไม่ทำให้เกิดค่าสนาม)
        shuttles: g.shuttles,
        shuttlesConfirmed: shuttlesConfirmed,
        shuttlePriceSatang: unitPrice,
        priceSource: priceSource,
        costSatang: cost,
        shares: shareMap,
        sharesSumSatang: sum,
        shuttleRoundingSatang: rounding,
        absorbedSatang: absorbed,
        unallocatedSatang: unallocated,
        balanced: sum + absorbed + unallocated === cost + rounding && unallocated === 0
      });
      if (isGameSeq(g.gameSeq)) gameChecks[gameChecks.length - 1].gameSeq = g.gameSeq; // R3-M (ไม่มี = ไม่ใส่ช่อง รูปเดิม)
      if (sum + absorbed + unallocated !== cost + rounding) {
        warn('SPLIT_MISMATCH', 'ผลรวมส่วนแบ่ง' + gref + ' ไม่เท่าค่าลูก (ข้อผิดพลาดภายใน)', { gameId: gid }, BLOCKING);
      }
    });

    if (unconfirmedShuttleGameIds.length) {
      if (ucPolicy && ucPolicy.name === 'BLOCK') {
        warn('SHUTTLE_COUNT_UNCONFIRMED', 'จำนวนลูกยังไม่ยืนยัน ' + unconfirmedShuttleGameIds.length + ' เกม — คนเก็บเงินต้องกดยืนยันก่อนเช็คบิล',
          { gameIds: unconfirmedShuttleGameIds.slice(), memberIds: unconfirmedShuttleMembers.slice() }, BLOCKING);
      } else {
        warn('SHUTTLE_COUNT_UNCONFIRMED', 'จำนวนลูกยังไม่ยืนยัน ' + unconfirmedShuttleGameIds.length + ' เกม — คิดเงินจากจำนวนปัจจุบัน',
          { gameIds: unconfirmedShuttleGameIds.slice() }, INFO);
      }
    }

    if (unallocatedTotal > 0) {
      warn('REMAINDER_UNALLOCATED', 'มีเศษค่าลูก ' + unallocatedTotal + ' สตางค์ที่ยังไม่กระจาย (นโยบายเศษไม่ถูกต้อง)', { remainderSatang: unallocatedTotal }, BLOCKING);
    }

    // ---------- ค่าสนาม: เฉพาะคนที่ลงเล่นจริงอย่างน้อย 1 เกม (R3-A Q7a) ----------
    var courtFee = input.courtFeeSatang;
    var needCourt = attendees.some(function (id) { return playedIn[id]; });
    if (!isSatang(courtFee)) {
      if (needCourt) {
        warn('INVALID_COURT_FEE', 'คนเก็บเงินยังไม่ได้ตั้งค่าสนามต่อคน หรือค่าไม่ใช่จำนวนเต็มสตางค์ที่ไม่ติดลบ', null, BLOCKING);
      }
      courtFee = 0;
    }
    attendees.forEach(function (id) {
      if (playedIn[id]) {
        // court มาก่อนบรรทัดอื่นเสมอ
        bills[id].lines.unshift({
          type: 'court',
          ref: sessionId || 'COURT',
          amountSatang: courtFee,
          note: 'ค่าสนามเหมาต่อคนต่อรอบ (คิดครั้งเดียว ไม่ขึ้นกับการพัก/กลับมาเล่น)'
        });
      } else if (cancelledOnly[id]) {
        warn('ATTENDEE_NO_GAMES', who(id) + ' ลงเฉพาะเกมที่ยกเลิก (ไม่นับเป็นการลงเล่น) — ไม่คิดค่าสนาม คิดเฉพาะค่าลูกหาร 4', { memberIds: [id], cancelledGameIds: cancelledOnly[id].slice() }, INFO);
      } else {
        warn('ATTENDEE_NO_GAMES', who(id) + ' มาร่วมรอบแต่ไม่ได้ลงเล่น — ไม่คิดค่าสนาม', { memberIds: [id] }, INFO);
      }
    });

    // ---------- ค่าน้ำ ----------
    var drinkPriceList = input.drinkPrices;
    var drinkPricesDerived = false;
    if (!legacyPrices && input.drinkPrices === undefined) {
      // ผู้เรียกตามสัญญาข้อ 4 เดิม (ไม่ส่ง drinkPrices): ใช้ราคาที่บันทึกในบรรทัดได้เฉพาะชนิดที่ทุกบรรทัดราคาเท่ากัน
      var perItem = {}, conflict = {};
      (input.drinks || []).forEach(function (d) {
        if (!d || d.voided || !nonEmptyString(d.item) || !isSatang(d.unitPriceSatang)) return;
        var k = normItem(d.item).toLowerCase();
        if (!hasOwn(perItem, k)) perItem[k] = { item: normItem(d.item), unitPriceSatang: d.unitPriceSatang };
        else if (perItem[k].unitPriceSatang !== d.unitPriceSatang) conflict[k] = true;
      });
      drinkPriceList = Object.keys(perItem).filter(function (k) { return !conflict[k]; }).map(function (k) { return perItem[k]; });
      if (drinkPriceList.length) {
        drinkPricesDerived = true;
        warn('SESSION_PRICE_DERIVED', 'ผู้เรียกไม่ได้ส่งราคาน้ำของรอบ ใช้ราคาเดียวที่บันทึกในบรรทัดน้ำของแต่ละชนิด', { scope: 'drink' }, INFO);
      }
    }
    var drinkLookup = drinkPriceLookup(drinkPriceList);
    (input.drinks || []).forEach(function (d, idx) {
      var ref = (d && d.drinkId) || ('DRINK#' + idx);
      // QA-43: ข้อความอ้างรายการน้ำด้วยชื่อรายการ + ชื่อเล่นผู้ซื้อ (ไม่ใส่ drinkId/รหัสสมาชิก)
      var dItem = d && nonEmptyString(d.item) ? normItem(d.item) : '';
      var dText = function (itemName) { return 'รายการน้ำ' + (itemName ? ' "' + itemName + '"' : '') + (d && nonEmptyString(d.memberId) ? ' ของ ' + who(d.memberId) : ''); };
      if (!d || !nonEmptyString(d.memberId)) {
        warn('INVALID_DRINK', dText(dItem) + ' ไม่ได้ระบุสมาชิก', null, BLOCKING);
        return;
      }
      if (d.voided) {
        var v = d.voided;
        if (!nonEmptyString(v.by) || !isEpoch(v.at) || !nonEmptyString(v.reason)) {
          warn('INVALID_VOID', 'การยกเลิก' + dText(dItem) + ' ต้องมีผู้แก้ เวลา และเหตุผล', { memberIds: [d.memberId] }, BLOCKING);
        }
        return; // ไม่คิดเงิน แต่ข้อมูลต้นทางยังเก็บไว้ (append-only)
      }
      if (!nonEmptyString(d.item) || !isSatang(d.qty) || d.qty === 0 ||
          (d.unitPriceSatang !== null && d.unitPriceSatang !== undefined && !isSatang(d.unitPriceSatang))) {
        warn('INVALID_DRINK', dText(dItem) + ' ต้องมีชนิดและจำนวนเต็มบวก (ราคาที่บันทึกถ้ามีต้องเป็นจำนวนเต็มสตางค์)', { memberIds: [d.memberId] }, BLOCKING);
        return;
      }
      var key = normItem(d.item).toLowerCase();
      // R3-F: อ้างด้วย itemId ก่อน (เปลี่ยนชื่อได้) แล้วจึงชื่อ; รายการที่ลบแบบ soft ยังคิดบรรทัดเดิม
      var entry = (nonEmptyString(d.itemId) && hasOwn(drinkLookup.byId, d.itemId)) ? drinkLookup.byId[d.itemId]
        : (hasOwn(drinkLookup.byName, key) ? drinkLookup.byName[key] : null);
      var setPrice = entry ? entry.unitPriceSatang : null;
      if (entry && !entry.active) {
        warn('DRINK_ITEM_RETIRED', dText(entry.item) + ' ถูกลบจากรายการขายแล้ว ยังคิดตามราคาที่ตั้งไว้', { memberIds: [d.memberId] }, INFO);
      }
      var unit = null;
      var fromSession = false;
      if (legacyPrices && isSatang(d.unitPriceSatang)) {
        unit = d.unitPriceSatang; // คำนวณซ้ำบิลเก่า: ราคาที่บันทึกตอนซื้อ
      } else if (setPrice !== null) {
        unit = setPrice; fromSession = true; // R3-E: ราคาที่ตั้งของรอบกับทุกรายการ
      }
      if (unit === null) {
        warn('DRINK_PRICE_MISSING', dText(dItem) + ' ยังไม่มีราคาที่คนเก็บเงินตั้งของรอบ', { memberIds: [d.memberId] }, BLOCKING);
        return;
      }
      if (isSatang(d.unitPriceSatang) && setPrice !== null && d.unitPriceSatang !== setPrice) {
        warn('DRINK_PRICE_DIFFERS', dText(dItem) + ' มีราคาที่บันทึกตอนซื้อ ' + formatBaht(d.unitPriceSatang) + ' บาท ต่างจากราคาที่ตั้งของรอบ ' + formatBaht(setPrice) + ' บาท — ใช้ ' + formatBaht(unit) + ' บาท',
          { memberIds: [d.memberId] }, INFO);
      }
      if (!seen[d.memberId]) {
        warn('DRINK_MEMBER_NOT_ATTENDEE', dText(dItem) + ' — ' + who(d.memberId) + ' ไม่อยู่ในรายชื่อผู้มาร่วมรอบ', { memberIds: [d.memberId] }, BLOCKING);
      }
      addLine(d.memberId, {
        type: 'drink',
        ref: ref,
        amountSatang: d.qty * unit,
        note: d.item + ' ' + d.qty + ' × ' + formatBaht(unit) + ' บาท' + (fromSession ? ' (ราคาที่คนเก็บเงินตั้ง)' : '')
      });
    });

    // ---------- ตรวจผู้เล่นนอกรายชื่อ ----------
    order.forEach(function (id) {
      if (!seen[id] && inGame[id]) {
        warn('PLAYER_NOT_ATTENDEE', who(id) + ' ลงเกมแต่ไม่อยู่ในรายชื่อผู้มาร่วมรอบ (ยังไม่คิดค่าสนาม)', { memberIds: [id] }, BLOCKING);
      }
    });

    // ---------- ยอดก่อนปัด / หลังปัด ----------
    var billList = order.map(function (id) { return bills[id]; });
    billList.forEach(function (b) {
      b.subtotalSatang = b.lines.reduce(function (s, l) { return s + l.amountSatang; }, 0);
      b.totalSatang = roundUp ? ceilToBaht(b.subtotalSatang) : b.subtotalSatang;
      b.roundUpSatang = b.totalSatang - b.subtotalSatang;
    });

    // ---------- สรุปและกระทบยอด ----------
    var totals = {
      courtSatang: 0, shuttleSatang: 0, drinkSatang: 0,
      subtotalSatang: 0, roundUpSatang: 0, grandSatang: 0,
      shuttleCostSatang: 0, shuttleRoundingSatang: roundingTotal,
      absorbedByClubSatang: absorbedTotal, unallocatedSatang: unallocatedTotal,
      actualCostSatang: 0, clubSurplusSatang: 0
    };
    billList.forEach(function (b) {
      b.lines.forEach(function (l) {
        if (l.type === 'court') totals.courtSatang += l.amountSatang;
        else if (l.type === 'shuttle') totals.shuttleSatang += l.amountSatang;
        else if (l.type === 'drink') totals.drinkSatang += l.amountSatang;
      });
      totals.subtotalSatang += b.subtotalSatang;
      totals.roundUpSatang += b.roundUpSatang;
      totals.grandSatang += b.totalSatang;
    });
    totals.shuttleCostSatang = gameChecks.reduce(function (s, c) { return s + c.costSatang; }, 0);
    // ต้นทุนจริง = ค่าสนามที่เรียกเก็บ + ค่าลูกจริงของทุกเกม + ค่าน้ำ ; ส่วนเกินของก๊วน (เห็นเฉพาะคนเก็บเงิน)
    totals.actualCostSatang = totals.courtSatang + totals.shuttleCostSatang + totals.drinkSatang;
    totals.clubSurplusSatang = totals.grandSatang - totals.actualCostSatang;

    var reconciled =
      totals.subtotalSatang === totals.courtSatang + totals.shuttleSatang + totals.drinkSatang &&
      totals.grandSatang === totals.subtotalSatang + totals.roundUpSatang &&
      totals.shuttleSatang + absorbedTotal + unallocatedTotal === totals.shuttleCostSatang + roundingTotal &&
      totals.clubSurplusSatang === roundingTotal + totals.roundUpSatang - absorbedTotal - unallocatedTotal &&
      billList.every(function (b) { return b.roundUpSatang >= 0 && b.roundUpSatang < (roundUp ? 100 : 1); });
    if (!reconciled) {
      warn('TOTALS_MISMATCH', 'ยอดรวมไม่กระทบกัน (ข้อผิดพลาดภายใน)', null, BLOCKING);
    }

    return {
      bills: billList,
      warnings: warnings,
      totals: totals,
      finalizable: !blocking,
      gameChecks: gameChecks,
      excludedGames: excludedGames,
      remainderPolicy: policy ? { name: policy.name, confirmed: policy.confirmed, legacy: policy.legacy, label: policy.label } : null,
      // R3-E: ราคาที่ใช้คิดบิลนี้ (ตรึงลงบิลตอน freezeBill)
      pricesUsed: {
        courtFeeSatang: isSatang(input.courtFeeSatang) ? input.courtFeeSatang : null,
        shuttlePriceSatang: sessionShuttlePrice,
        drinkPrices: drinkLookup.size ? validatePrices({ drinkPrices: drinkPriceList.filter(function (d) {
          return d && nonEmptyString(d.item) && isSatang(d.unitPriceSatang);
        }) }).value.drinkPrices || [] : [],
        legacyPrices: legacyPrices,
        derivedFromRecords: shuttlePriceDerived || drinkPricesDerived
      },
      // R3-F/R3-H: เกมที่ลงจำนวนลูกแล้วแต่ยังไม่ยืนยัน + ค่าตั้งที่ใช้ (BLOCK ค่าเริ่มต้น)
      unconfirmedShuttleGameIds: unconfirmedShuttleGameIds,
      unconfirmedShuttlePolicy: ucPolicy ? ucPolicy.name : null
    };
  }

  /** ป้ายแสดงว่าข้อใดกันบิลของสมาชิกคนนี้ไม่ให้ปิด */
  function blockingWarningsFor(computed, memberId) {
    return (computed.warnings || []).filter(function (w) {
      return w.blocking && (w.memberIds.length === 0 || w.memberIds.indexOf(memberId) !== -1);
    });
  }

  /**
   * มุมมองบิลของสมาชิกคนเดียว (ส่งให้เจ้าของบิล) — ไม่มี totals / clubSurplusSatang / บิลคนอื่น / gameChecks
   * → null ถ้าไม่มีบิล
   */
  function memberBillView(computed, memberId) {
    var b = null;
    (computed && computed.bills || []).forEach(function (x) { if (x.memberId === memberId) b = x; });
    if (!b) return null;
    return {
      memberId: b.memberId,
      lines: clone(b.lines),
      subtotalSatang: b.subtotalSatang,
      roundUpSatang: b.roundUpSatang,
      totalSatang: b.totalSatang,
      remainderPolicy: computed.remainderPolicy ? computed.remainderPolicy.name : null,
      blockers: clone(blockingWarningsFor(computed, memberId).map(function (w) { return { code: w.code, message: w.message }; }))
    };
  }

  /**
   * สรุปรอบสำหรับคนเก็บเงินเท่านั้น (server ต้องตรวจสิทธิ์ก่อนส่ง)
   * opts.extras (R3-I): รายการเพิ่มเติมหลังเช็คบิล (ผล computeSupplement หรือ bill.extras[]) → รวมในยอดเรียกเก็บ
   *   computed ต้องเป็นบิลของ "คนที่ยังไม่เช็คบิล" หรือบิลเดิม — ห้ามส่งเกมใหม่ของคนที่เช็คแล้วซ้ำทั้งสองทาง
   */
  function cashierSummary(computed, opts) {
    var t = (computed && computed.totals) || {};
    var supp = { count: 0, subtotalSatang: 0, totalSatang: 0, courtSatang: 0, shuttleSatang: 0, drinkSatang: 0 };
    ((opts && opts.extras) || []).forEach(function (s) {
      if (!s || s.blocking || !Array.isArray(s.lines) || !s.lines.length) return;
      supp.count++;
      supp.subtotalSatang += s.subtotalSatang;
      supp.totalSatang += s.totalSatang;
      s.lines.forEach(function (l) { if (l.type === 'court') supp.courtSatang += l.amountSatang; else if (l.type === 'shuttle') supp.shuttleSatang += l.amountSatang; else if (l.type === 'drink') supp.drinkSatang += l.amountSatang; });
    });
    // R3-J: รายการปรับปรุงของบิลที่เช็คแล้ว (opts.bills = บิลรุ่นล่าสุด) — ยอดต้องคืน/คืนแล้วดูจาก payments.reconcile
    var adj = { count: 0, increaseSatang: 0, decreaseSatang: 0, netSatang: 0 };
    ((opts && opts.bills) || []).forEach(function (b) {
      if (!b || b.status === 'VOID') return;
      (b.adjustments || []).forEach(function (a) {
        if (!a || !Number.isSafeInteger(a.amountSatang)) return;
        adj.count++;
        if (a.amountSatang > 0) adj.increaseSatang += a.amountSatang; else adj.decreaseSatang += -a.amountSatang;
        adj.netSatang += a.amountSatang;
      });
    });
    return {
      extras: supp,
      adjustments: adj,
      grandWithExtrasSatang: (t.grandSatang || 0) + supp.totalSatang,
      grandSatang: t.grandSatang, subtotalSatang: t.subtotalSatang, roundUpSatang: t.roundUpSatang,
      courtSatang: t.courtSatang, shuttleSatang: t.shuttleSatang, shuttleCostSatang: t.shuttleCostSatang,
      shuttleRoundingSatang: t.shuttleRoundingSatang, drinkSatang: t.drinkSatang,
      actualCostSatang: t.actualCostSatang, clubSurplusSatang: t.clubSurplusSatang,
      absorbedByClubSatang: t.absorbedByClubSatang, unallocatedSatang: t.unallocatedSatang,
      finalizable: !!(computed && computed.finalizable),
      remainderPolicy: computed && computed.remainderPolicy ? computed.remainderPolicy.name : null
    };
  }

  // ======================= บิลแบบรุ่น =======================

  function makeBillId(sessionId, memberId) {
    return 'B-' + sessionId + '-' + memberId;
  }

  function sumAdjustments(adjs) {
    return adjs.reduce(function (s, a) { return s + a.amountSatang; }, 0);
  }

  /**
   * ตรึงยอดบิลรุ่นแรก — ปฏิเสธถ้ามีคำเตือนที่กันบิลของคนนี้
   * args: { computed, sessionId, memberId, by, at, reason?, prices? ({courtFeeSatang?, shuttlePriceSatang?, drinkPrices?} ณ เวลาตรึง) }
   * → { ok, code?, message?, bill? } บิลที่คืนเป็น deep-frozen (แก้ตรงไม่ได้)
   */
  function freezeBill(args) {
    args = args || {};
    var computed = args.computed;
    if (!computed || !Array.isArray(computed.bills)) return { ok: false, code: 'NO_COMPUTED', message: 'ต้องส่งผลจาก computeBills' };
    if (!nonEmptyString(args.sessionId) || !nonEmptyString(args.memberId)) return { ok: false, code: 'BAD_INPUT', message: 'ต้องระบุ sessionId และ memberId' };
    if (!nonEmptyString(args.by) || !isEpoch(args.at)) return { ok: false, code: 'AUDIT_REQUIRED', message: 'ต้องระบุผู้เช็คบิลและเวลา' };
    var src = null;
    computed.bills.forEach(function (b) { if (b.memberId === args.memberId) src = b; });
    if (!src) return { ok: false, code: 'NO_BILL', message: 'ไม่พบบิลของสมาชิกคนนี้' };
    var blockers = blockingWarningsFor(computed, args.memberId);
    if (blockers.length) {
      return { ok: false, code: 'NOT_FINALIZABLE', message: 'ยังเช็คบิลไม่ได้: ' + blockers.map(function (w) { return w.message; }).join(' / '), blockers: clone(blockers) };
    }
    var pricesAtFreeze = null;
    if (args.prices) {
      var pv = validatePrices(args.prices);
      if (!pv.ok) return { ok: false, code: 'BAD_PRICES', message: 'ราคาที่ใช้เช็คบิลไม่ถูกต้อง', errors: pv.errors };
      pricesAtFreeze = pv.value;
    } else if (computed.pricesUsed) {
      // R3-E: ไม่ส่ง prices → ตรึงราคาที่ computeBills ใช้จริง (เปลี่ยนราคาหลังตรึงไม่กระทบบิลนี้)
      var pu = computed.pricesUsed;
      pricesAtFreeze = {};
      if (isSatang(pu.courtFeeSatang)) pricesAtFreeze.courtFeeSatang = pu.courtFeeSatang;
      if (isSatang(pu.shuttlePriceSatang)) pricesAtFreeze.shuttlePriceSatang = pu.shuttlePriceSatang;
      if (Array.isArray(pu.drinkPrices) && pu.drinkPrices.length) pricesAtFreeze.drinkPrices = clone(pu.drinkPrices);
    }
    var subtotal = isSatang(src.subtotalSatang) ? src.subtotalSatang : src.totalSatang;
    // R3-K: เกมที่บิลนี้คลุม = เกมที่มีบรรทัดค่าลูก + เกมยกเลิก 0 ลูกของคนนี้ (ไม่มีบรรทัด) — ส่ง args.coveredGameIds มาแทนได้
    var covered;
    if (Array.isArray(args.coveredGameIds)) {
      covered = args.coveredGameIds.filter(function (x) { return x != null && String(x) !== ''; }).map(String);
    } else {
      covered = [];
      (computed.gameChecks || []).forEach(function (c) { if (c && c.shares && hasOwn(c.shares, args.memberId)) covered.push(String(c.gameId)); });
      (computed.excludedGames || []).forEach(function (x) {
        if (x && x.reason === 'CANCELLED_NO_SHUTTLES' && Array.isArray(x.memberIds) && x.memberIds.indexOf(args.memberId) !== -1) covered.push(String(x.gameId));
      });
    }
    var bill = {
      billId: makeBillId(args.sessionId, args.memberId),
      sessionId: args.sessionId,
      memberId: args.memberId,
      version: 1,
      status: 'FROZEN',
      lines: clone(src.lines),
      coveredGameIds: covered,
      subtotalSatang: subtotal,
      roundUpSatang: src.totalSatang - subtotal,
      baseTotalSatang: src.totalSatang,
      adjustments: [],
      dueSatang: src.totalSatang,
      remainderPolicy: computed.remainderPolicy ? computed.remainderPolicy.name : null,
      pricesAtFreeze: pricesAtFreeze,
      history: [{ version: 1, action: 'FREEZE', by: args.by, at: args.at, reason: args.reason || 'เช็คบิล', dueSatang: src.totalSatang }]
    };
    return { ok: true, bill: deepFreeze(bill) };
  }

  /**
   * อ่านบิลที่ตรึงแล้ว (รุ่นใหม่หรือรุ่นก่อน R3-A) ในรูปเดียวกันสำหรับแสดงผล
   * บิลเก่าไม่มี subtotalSatang/roundUpSatang → ถือว่าไม่ได้ปัด (subtotal = baseTotal, roundUp = 0)
   */
  function summarizeBill(bill) {
    if (!bill || !nonEmptyString(bill.billId)) return null;
    var base = bill.baseTotalSatang;
    var subtotal = isSatang(bill.subtotalSatang) ? bill.subtotalSatang : base;
    var roundUpS = isSatang(bill.roundUpSatang) ? bill.roundUpSatang : base - subtotal;
    var pol = bill.remainderPolicy && hasOwn(REMAINDER_POLICIES, bill.remainderPolicy) ? REMAINDER_POLICIES[bill.remainderPolicy] : null;
    return {
      billId: bill.billId,
      sessionId: bill.sessionId,
      memberId: bill.memberId,
      version: bill.version,
      status: bill.status,
      lines: clone(bill.lines || []),
      coveredGameIds: Array.isArray(bill.coveredGameIds) ? bill.coveredGameIds.slice() : null,
      subtotalSatang: subtotal,
      roundUpSatang: roundUpS,
      baseTotalSatang: base,
      adjustmentsSatang: sumAdjustments(bill.adjustments || []),
      // R3-J: รายการปรับปรุง (เหตุผลอัตโนมัติ ผู้แก้ เวลา ก่อน-หลัง) สำหรับแสดงประวัติ
      adjustments: clone(bill.adjustments || []),
      // R3-I: รายการเพิ่มเติมหลังเช็คบิล (บิลเดิมไม่ถูกแก้)
      extras: clone(bill.extras || []),
      extrasSatang: sumSupplements(bill.extras, 'totalSatang'),
      dueSatang: bill.dueSatang,
      remainderPolicy: bill.remainderPolicy || null,
      remainderPolicyLabel: pol ? pol.label : null,
      legacyPolicy: pol ? pol.legacy : (bill.remainderPolicy == null ? null : true),
      pricesAtFreeze: bill.pricesAtFreeze ? clone(bill.pricesAtFreeze) : null
    };
  }

  /**
   * เพิ่มรายการปรับปรุง (ยอดบวก = เก็บเพิ่ม, ลบ = ลด/คืน) → บิลรุ่นใหม่ บิลรุ่นเดิมไม่ถูกแตะ
   */
  function addAdjustment(bill, adj) {
    adj = adj || {};
    if (!bill || bill.status !== 'FROZEN') return { ok: false, code: 'BILL_NOT_OPEN', message: 'ปรับปรุงได้เฉพาะบิลที่เช็คบิลแล้วและยังไม่ถูกยกเลิก' };
    // R3-J: รายการปรับปรุงจากการแก้ลูก (มี effect) บันทึกได้แม้ยอดหลังปัดไม่เปลี่ยน (0) — ประวัติต้องครบ และยอดก่อนปัดของบิลเปลี่ยนจริง
    var hasEffect = !!(adj.effect && typeof adj.effect === 'object' && nonEmptyString(adj.effect.kind));
    if (typeof adj.amountSatang !== 'number' || !Number.isSafeInteger(adj.amountSatang) || (adj.amountSatang === 0 && !hasEffect)) {
      return { ok: false, code: 'BAD_AMOUNT', message: 'ยอดปรับปรุงต้องเป็นจำนวนเต็มสตางค์ที่ไม่เป็นศูนย์' };
    }
    if (!nonEmptyString(adj.by) || !isEpoch(adj.at) || !nonEmptyString(adj.reason)) {
      return { ok: false, code: 'AUDIT_REQUIRED', message: 'การแก้บิลต้องมีผู้แก้ เวลา และเหตุผล' };
    }
    if (Number.isSafeInteger(adj.expectedVersion) && adj.expectedVersion !== bill.version) {
      return { ok: false, code: 'STALE_VERSION', message: ADJUST_REASON_TH.STALE_VERSION, currentVersion: bill.version };
    }
    if (isEpoch(bill.history[bill.history.length - 1].at) && adj.at < bill.history[bill.history.length - 1].at) {
      return { ok: false, code: 'TIME_REVERSED', message: 'เวลาปรับปรุงต้องไม่ก่อนรุ่นล่าสุดของบิล' };
    }
    var next = clone(bill);
    var v = bill.version + 1;
    var a = {
      adjustmentId: bill.billId + '-A' + (bill.adjustments.length + 1),
      version: v,
      amountSatang: adj.amountSatang,
      reason: adj.reason,
      ref: adj.ref || null,
      by: adj.by,
      at: adj.at
    };
    if (hasEffect) a.effect = clone(adj.effect);
    next.version = v;
    next.adjustments.push(a);
    // R3-I: ยอดที่ต้องจ่าย = บิลเดิม + รายการปรับปรุง + รายการเพิ่มเติม
    next.dueSatang = next.baseTotalSatang + sumAdjustments(next.adjustments) + sumSupplements(next.extras, 'totalSatang');
    next.history.push({ version: v, action: 'ADJUST', by: adj.by, at: adj.at, reason: adj.reason, amountSatang: adj.amountSatang, dueSatang: next.dueSatang });
    return { ok: true, bill: deepFreeze(next), adjustment: a };
  }

  /** ยกเลิกบิลรุ่นนี้ (เช่น ต้องออกใหม่ทั้งใบ) — ประวัติยังอยู่ */
  function voidBill(bill, args) {
    args = args || {};
    if (!bill || bill.status !== 'FROZEN') return { ok: false, code: 'BILL_NOT_OPEN', message: 'ยกเลิกได้เฉพาะบิลที่เช็คบิลแล้ว' };
    if (!nonEmptyString(args.by) || !isEpoch(args.at) || !nonEmptyString(args.reason)) {
      return { ok: false, code: 'AUDIT_REQUIRED', message: 'การยกเลิกบิลต้องมีผู้แก้ เวลา และเหตุผล' };
    }
    var next = clone(bill);
    next.version = bill.version + 1;
    next.status = 'VOID';
    next.history.push({ version: next.version, action: 'VOID', by: args.by, at: args.at, reason: args.reason, dueSatang: next.dueSatang });
    return { ok: true, bill: deepFreeze(next) };
  }

  /**
   * เทียบบิลที่ตรึงแล้วกับผลคำนวณใหม่ (เช่น ลงลูกย้อนหลัง) → ข้อเสนอการปรับปรุง (ยังไม่บันทึก)
   * deltaSatang เทียบยอดหลังปัด (totalSatang) ของผลใหม่กับยอดที่ต้องจ่ายปัจจุบัน
   */
  function proposeAdjustment(bill, recomputed) {
    var fresh = null;
    (recomputed && recomputed.bills || []).forEach(function (b) { if (b.memberId === bill.memberId) fresh = b; });
    var freshTotal = fresh ? fresh.totalSatang : 0;
    function key(l) { return l.type + '|' + l.ref; }
    var oldMap = {}, newMap = {};
    billedLinesOf(bill).forEach(function (l) { oldMap[key(l)] = (oldMap[key(l)] || 0) + l.amountSatang; });
    (fresh ? fresh.lines : []).forEach(function (l) { newMap[key(l)] = l.amountSatang; });
    var changes = [];
    Object.keys(oldMap).concat(Object.keys(newMap)).forEach(function (k) {
      if (changes.some(function (c) { return c.key === k; })) return;
      var o = oldMap[k] || 0, n = newMap[k] || 0;
      if (o !== n) changes.push({ key: k, beforeSatang: o, afterSatang: n, deltaSatang: n - o });
    });
    var current = bill.dueSatang;
    var oldRound = isSatang(bill.roundUpSatang) ? bill.roundUpSatang : 0;
    var newRound = fresh && isSatang(fresh.roundUpSatang) ? fresh.roundUpSatang : 0;
    var target = freshTotal;
    var unbilledLines = [];
    if (Array.isArray(bill.extras) && bill.extras.length && fresh) {
      // R3-J: บิลที่มีรายการเพิ่มเติม — ปัดแยกกลุ่มตามที่ออกจริง (บิลเดิม ROUND_UP_BAHT / แต่ละชุดเพิ่มเติม PER_EXTRA)
      // ไม่ปัดยอดรวมครั้งเดียว (จะต่างจากยอดที่ออกจริงได้ถึง 1 บาทต่อชุด = เศษสะสม)
      var groupOf = {};
      (bill.lines || []).forEach(function (l) { groupOf[key(l)] = 'BASE'; });
      bill.extras.forEach(function (s) { (s.lines || []).forEach(function (l) { groupOf[key(l)] = s.extraId; }); });
      // R3-K: เกมที่บิลคลุมแต่ไม่มีบรรทัด (ยกเลิก 0 ลูก) → อยู่กลุ่มที่คลุม ไม่ใช่รายการเพิ่มเติมชุดใหม่
      var cov = coverageOf(bill);
      Object.keys(cov).forEach(function (gid) { if (groupOf['shuttle|' + gid] === undefined) groupOf['shuttle|' + gid] = cov[gid][0]; });
      var subs = { BASE: 0 };
      bill.extras.forEach(function (s) { subs[s.extraId] = 0; });
      fresh.lines.forEach(function (l) {
        var g = groupOf[key(l)];
        if (g === undefined) unbilledLines.push(clone(l));
        else subs[g] += l.amountSatang;
      });
      var baseRounds = bill.remainderPolicy === 'ROUND_UP_BAHT' || (bill.remainderPolicy == null && bill.baseTotalSatang === ceilToBaht(isSatang(bill.subtotalSatang) ? bill.subtotalSatang : bill.baseTotalSatang));
      target = (baseRounds ? ceilToBaht(subs.BASE) : subs.BASE);
      bill.extras.forEach(function (s) { target += ceilToBaht(subs[s.extraId]); });
      // บรรทัดที่บิลยังไม่คลุม = รายการเพิ่มเติมชุดใหม่ (PER_EXTRA) ไม่ใช่การปรับปรุง — คิดแยกไว้ให้เห็น
      if (unbilledLines.length) target += ceilToBaht(unbilledLines.reduce(function (s, l) { return s + l.amountSatang; }, 0));
    }
    return {
      billId: bill.billId,
      fromVersion: bill.version,
      deltaSatang: target - current,
      unbilledLines: unbilledLines,
      lineChanges: changes,
      roundUpChange: oldRound === newRound ? null : { beforeSatang: oldRound, afterSatang: newRound },
      policyChanged: !!(recomputed && recomputed.remainderPolicy && bill.remainderPolicy && recomputed.remainderPolicy.name !== bill.remainderPolicy),
      blockers: recomputed ? clone(blockingWarningsFor(recomputed, bill.memberId)) : []
    };
  }

  // ======================= R3-J ปรับปรุงบิลจากการแก้จำนวนลูก =======================

  /** ข้อความไทยของรหัสที่ฟังก์ชันปรับปรุงบิลคืน (หน้าจอ/เซิร์ฟเวอร์ใช้ตารางนี้ — ไม่มีรหัสข้อตัดสินภายใน) */
  var ADJUST_REASON_TH = {
    BAD_INPUT: 'ข้อมูลที่ส่งมาไม่ครบหรือไม่ถูกต้อง',
    BAD_SHUTTLE_COUNT: 'จำนวนลูกต้องเป็นจำนวนเต็มตั้งแต่ 0 ขึ้นไป',
    NO_CHANGE: 'จำนวนลูกเท่าเดิม ไม่มีอะไรต้องปรับ',
    GAME_NOT_STARTED: 'เกมนี้ยังไม่เริ่ม ไม่มีค่าลูกให้ปรับ',
    GAME_NOT_IN_ANY_BILL: 'ยังไม่มีบิลของใครคลุมเกมนี้ แก้จำนวนลูกได้ตามปกติโดยไม่ต้องปรับปรุงบิล',
    BILL_NOT_OPEN: 'บิลนี้ถูกยกเลิกแล้ว ปรับปรุงไม่ได้',
    LEGACY_BILL: 'บิลนี้คิดด้วยวิธีปัดเศษแบบเก่า ระบบคำนวณยอดปรับให้อัตโนมัติไม่ได้ ให้ผู้ดูแลตรวจ',
    EXTRA_ROUNDING_UNKNOWN: 'รายการเพิ่มเติมของบิลนี้ปัดเศษไม่ตรงกับวิธีปัดรายชุด ระบบคำนวณยอดปรับให้อัตโนมัติไม่ได้',
    PRICE_MISSING: 'ไม่พบราคาลูกที่ใช้ตอนออกบิล',
    PRICE_DIFFERS_USED_BILLED: 'ราคาลูกตอนนี้ต่างจากราคาตอนออกบิล ใช้ราคาตอนออกบิล',
    GAME_IN_TWO_PLACES: 'เกมนี้อยู่ในบิลเดียวกันมากกว่าหนึ่งที่ ให้ผู้ดูแลตรวจ',
    COVERED_WITHOUT_LINE: 'บิลคลุมเกมนี้แต่ไม่มีบรรทัดค่าลูก (เกมที่ไม่ได้ยกเลิกต้องมีบรรทัดเสมอ) ให้ผู้ดูแลตรวจ',
    LINE_MISMATCH: 'ยอดค่าลูกในบิลไม่ตรงกับจำนวนลูกเดิมของเกม (อาจแก้ไปแล้วนอกระบบ) — ยอดปรับคิดจากยอดในบิลจริง',
    STALE_VERSION: 'บิลถูกแก้ไปแล้วระหว่างคำนวณ (อาจกดพร้อมกันสองเครื่อง) ให้คำนวณยอดปรับใหม่',
    NOT_SAME_BILL: 'ข้อเสนอปรับปรุงนี้ไม่ใช่ของบิลนี้'
  };

  var ADJUST_KIND_SHUTTLES = 'SHUTTLE_RECOUNT';

  /** ส่วนแบ่งค่าลูกต่อคนแบบ ROUND_UP_BAHT (สูตรเดียวกับ computeBills): ปัดขึ้นเป็นสตางค์เต็ม */
  function shuttleShareSatang(shuttles, unitPriceSatang) {
    return Math.ceil(shuttles * unitPriceSatang / 4);
  }

  /** R3-M: เลขเกมต่อรอบ (Games.seq) ที่ใช้แสดง "เกมส์ N" ได้ = จำนวนเต็มบวก; อย่างอื่น (null/ไม่มี) = ข้อมูลเก่า ใช้รูปแบบเดิม */
  function isGameSeq(s) { return Number.isSafeInteger(s) && s > 0; }

  /**
   * R3-M / QA-43: คำอ้างเกมในข้อความถึงผู้ใช้ — มี gameSeq = "เกมส์ 12"; ไม่มี = "เกม สนาม N" (ถ้ารู้สนาม) หรือ "เกม"
   * ไม่ใส่รหัสเกมในข้อความ (ฟิลด์ gameId ของคำเตือนคงไว้ให้โปรแกรมใช้)
   */
  function gameRefText(gameId, gameSeq, courtId) {
    if (isGameSeq(gameSeq)) return 'เกมส์ ' + gameSeq;
    return courtId != null && courtId !== '' ? 'เกม สนาม ' + courtId : 'เกม';
  }

  /** QA-43: ชื่อเล่นสมาชิกสำหรับข้อความ (names = { memberId: ชื่อเล่น } จาก server) — ไม่มีชื่อ = "สมาชิก" ไม่ถอยไปใช้รหัส */
  function memberText(names, memberId) {
    var n = names && typeof names === 'object' && hasOwn(names, memberId) ? names[memberId] : null;
    return nonEmptyString(n) ? String(n).trim() : 'สมาชิก';
  }

  /** QA-43: รายการเกมในข้อความ — ทุกเกมมีเลข = "เกมส์ 3, 5"; มีบางเกม = "เกมส์ 3 และอีก N เกม"; ไม่มีเลย = "เกม" / "N เกม" */
  function gameListRefText(list, seqOf) {
    var withSeq = list.filter(function (id) { return isGameSeq(seqOf(id)); });
    var rest = list.length - withSeq.length;
    if (!withSeq.length) return list.length === 1 ? 'เกม' : list.length + ' เกม';
    var head = 'เกมส์ ' + withSeq.map(function (id) { return String(seqOf(id)); }).join(', '); // R3-V
    return rest ? head + ' และอีก ' + rest + ' เกม' : head;
  }

  /** เวลาไทย HH:MM จาก epoch ms (UTC+7 คงที่ ไม่มีเวลาออมแสง) */
  function bangkokHHMM(ms) {
    if (!isEpoch(ms)) return null;
    var d = new Date(ms + 7 * 3600 * 1000);
    var h = d.getUTCHours(), m = d.getUTCMinutes();
    return (h < 10 ? '0' : '') + h + ':' + (m < 10 ? '0' : '') + m;
  }

  /** "แก้ลูก เกมส์ 12 • สนาม 3 • 18:29 จาก 3 เป็น 2" (R3-M) — ไม่มี gameSeq (ข้อมูลเก่า) = "แก้ลูก สนาม 3 • 18:29 จาก 3 เป็น 2"
   *  สร้างอัตโนมัติ คนเก็บเงินไม่ต้องพิมพ์ */
  function shuttleAdjustReasonText(game, before, after) {
    var where = [];
    if (game && isGameSeq(game.gameSeq)) where.push('เกมส์ ' + game.gameSeq);
    if (game && game.courtId != null && String(game.courtId) !== '') where.push('สนาม ' + game.courtId);
    var hm = game ? bangkokHHMM(game.startedAt) : null;
    if (hm) where.push(hm);
    return 'แก้ลูก ' + (where.length ? where.join(' • ') : 'เกมที่ออกบิลแล้ว') + ' จาก ' + before + ' เป็น ' + after;
  }

  /**
   * แตกบิลเป็น "กลุ่มที่ปัดแยกกัน": BASE (บิลเดิม) + รายการเพิ่มเติมแต่ละชุด
   * รับได้ 2 รูป:
   *  (1) บิลจาก freezeBill/appendBillExtra/addAdjustment (มี baseTotalSatang, extras[].lines, adjustments[])
   *  (2) แถวของ server: { billId, memberId, version, status ('FROZEN'|'PAID'|'VOID'), remainderPolicy?, subtotalSatang, totalSatang,
   *      dueSatang, shuttlePriceSatang?, lines:[{type, ref, amountSatang, extraId?}] (BillLines ทั้งหมด),
   *      extras:[{extraId, subtotalSatang, totalSatang, shuttlePriceSatang?}], adjustments:[{amountSatang, effect?}] }
   */
  function adjustGroupsOf(bill) {
    var isObj = hasOwn(bill, 'baseTotalSatang');
    var baseTotal = isObj ? bill.baseTotalSatang : bill.totalSatang;
    var baseSub = isSatang(bill.subtotalSatang) ? bill.subtotalSatang : baseTotal;
    var frozenPrice = bill.pricesAtFreeze && isSatang(bill.pricesAtFreeze.shuttlePriceSatang) ? bill.pricesAtFreeze.shuttlePriceSatang
      : (isSatang(bill.shuttlePriceSatang) ? bill.shuttlePriceSatang : null);
    var pol = bill.remainderPolicy;
    var baseMode;
    if (pol === 'ROUND_UP_BAHT') baseMode = 'BAHT';
    else if (pol == null || pol === '') baseMode = isSatang(baseTotal) && baseTotal === ceilToBaht(baseSub) ? 'BAHT' : 'UNKNOWN';
    else baseMode = 'LEGACY';
    var groups = [{ group: 'BASE', lines: [], subtotalSatang: baseSub, totalSatang: baseTotal, mode: baseMode, priceSatang: frozenPrice }];
    var byId = { BASE: groups[0] };
    (bill.extras || []).forEach(function (s) {
      if (!s || !nonEmptyString(s.extraId)) return;
      var p = s.pricesUsed && isSatang(s.pricesUsed.shuttlePriceSatang) ? s.pricesUsed.shuttlePriceSatang
        : (isSatang(s.shuttlePriceSatang) ? s.shuttlePriceSatang : frozenPrice);
      var mode = isSatang(s.totalSatang) && isSatang(s.subtotalSatang) && s.totalSatang === ceilToBaht(s.subtotalSatang) ? 'BAHT' : 'UNKNOWN';
      var g = { group: s.extraId, lines: (s.lines || []).slice(), subtotalSatang: s.subtotalSatang, totalSatang: s.totalSatang, mode: mode, priceSatang: p };
      groups.push(g);
      byId[s.extraId] = g;
    });
    (bill.lines || []).forEach(function (l) {
      if (!l) return;
      var g = nonEmptyString(l.extraId) ? byId[l.extraId] : byId.BASE;
      if (g) g.lines.push(l);
    });
    // รายการปรับปรุงที่เคยแก้ลูก → ยอดที่มีผลตอนนี้ของแต่ละกลุ่ม (ยึดยอดหลังปัดที่ออกจริง ไม่ปัดซ้ำสะสม)
    groups.forEach(function (g) { g.currentTotalSatang = g.totalSatang; g.currentSubtotalSatang = g.subtotalSatang; g.effective = {}; });
    (bill.adjustments || []).forEach(function (a) {
      var e = a && a.effect;
      if (!e || e.kind !== ADJUST_KIND_SHUTTLES || !byId[e.group]) return;
      var g = byId[e.group];
      g.currentTotalSatang += a.amountSatang;
      g.currentSubtotalSatang += e.lineAfterSatang - e.lineBeforeSatang;
      g.effective[e.type + '|' + e.ref] = e.lineAfterSatang;
    });
    return groups;
  }

  /**
   * R3-K: เกมที่บิล "คลุม" ตามรายการคลุม (ไม่ต้องมีบรรทัด) — ใช้กับเกมยกเลิกที่เช็คบิลตอน 0 ลูก (ไม่มีบรรทัดค่าลูก)
   * แหล่ง: bill.coveredGameIds → กลุ่ม 'BASE'; extras[].gameIds ∪ extras[].coveredGameIds → กลุ่ม extraId;
   *        adjustments[].effect (SHUTTLE_RECOUNT) → กลุ่มที่ effect ระบุ (การแก้ครั้งก่อนของเกมที่ไม่มีบรรทัด)
   * → { [gameId]: [group, ...] }
   */
  function coverageOf(bill) {
    var out = {};
    function add(gid, group) {
      if (gid == null || String(gid) === '' || !nonEmptyString(group)) return;
      var a = out[String(gid)] || (out[String(gid)] = []);
      if (a.indexOf(group) === -1) a.push(group);
    }
    if (!bill) return out;
    (Array.isArray(bill.coveredGameIds) ? bill.coveredGameIds : []).forEach(function (g) { add(g, 'BASE'); });
    (Array.isArray(bill.extras) ? bill.extras : []).forEach(function (s) {
      if (!s || !nonEmptyString(s.extraId)) return;
      (Array.isArray(s.gameIds) ? s.gameIds : []).concat(Array.isArray(s.coveredGameIds) ? s.coveredGameIds : []).forEach(function (g) { add(g, s.extraId); });
    });
    (Array.isArray(bill.adjustments) ? bill.adjustments : []).forEach(function (a) {
      var e = a && a.effect;
      if (e && e.kind === ADJUST_KIND_SHUTTLES && e.type === 'shuttle') add(e.gameId != null ? e.gameId : e.ref, e.group);
    });
    return out;
  }

  function roundGroup(g, sub) {
    return g.mode === 'BAHT' ? ceilToBaht(sub) : sub;
  }

  /**
   * R3-J: คนเก็บเงินแก้จำนวนลูกของเกมที่ออกบิลแล้ว → ข้อเสนอยอดเพิ่ม/ลดของทุกคนในเกม (ยังไม่บันทึก)
   *
   * bills: บิลรุ่นล่าสุดของคนในเกม (รูป (1) หรือ (2) ของ adjustGroupsOf) — ส่งบิลของคนอื่นมาด้วยก็ได้ จะถูกข้าม
   * game:  { gameId, teamA, teamB, status, shuttles (จำนวนปัจจุบัน), courtId?, startedAt? }
   * newShuttles: จำนวนใหม่ (จำนวนเต็ม ≥ 0)
   * prices?: { shuttlePriceSatang } ราคาของรอบ — ใช้เมื่อบิลไม่ได้เก็บราคาตอนออกบิล
   *
   * → { ok:true, gameId, shuttlesBefore, shuttlesAfter, reasonText,
   *     items:[{ billId, memberId, fromVersion, group:'BASE'|extraId, lineBeforeSatang, lineAfterSatang,
   *              groupSubtotalBeforeSatang, groupSubtotalAfterSatang, groupTotalBeforeSatang, groupTotalAfterSatang,
   *              beforeSatang (ยอดต้องจ่ายทั้งบิลก่อนแก้), afterSatang, deltaSatang, reasonText, effect, warnings }],
   *     totalDeltaSatang, unbilledMemberIds (ยังไม่เช็คบิล — บิลจะคิดจากจำนวนใหม่เอง),
   *     notCoveredMemberIds (เช็คบิลแล้วแต่บิลยังไม่คลุมเกมนี้ — รายการเพิ่มเติมจะคิดจากจำนวนใหม่เอง), warnings }
   *   | { ok:false, code, message, blockers? }
   * ส่วนต่าง = ยอดหลังปัดของกลุ่มที่เกมนั้นอยู่ (ใหม่) − ยอดหลังปัดที่มีผลตอนนี้ → แก้หลายครั้งไม่มีเศษสะสม
   */
  function proposeGameShuttleAdjustments(bills, game, newShuttles, prices) {
    function fail(code, extra) { var r = { ok: false, code: code, message: ADJUST_REASON_TH[code] }; if (extra) Object.keys(extra).forEach(function (k) { r[k] = extra[k]; }); return r; }
    if (!game || !nonEmptyString(game.gameId)) return fail('BAD_INPUT');
    if (!isSatang(newShuttles)) return fail('BAD_SHUTTLE_COUNT');
    if (hasOwn(NOT_STARTED_REASON, game.status)) return fail('GAME_NOT_STARTED');
    var players = (Array.isArray(game.teamA) ? game.teamA : []).concat(Array.isArray(game.teamB) ? game.teamB : []);
    if (players.length !== 4) return fail('BAD_INPUT');
    var before = isSatang(game.shuttles) ? game.shuttles : null;
    if (before === newShuttles) return fail('NO_CHANGE');
    var sessionPrice = prices && isSatang(prices.shuttlePriceSatang) ? prices.shuttlePriceSatang : null;
    var reasonText = shuttleAdjustReasonText(game, before === null ? '-' : before, newShuttles);
    var gid = String(game.gameId);
    var byMember = {};
    (Array.isArray(bills) ? bills : []).forEach(function (b) {
      if (b && nonEmptyString(b.memberId) && players.indexOf(b.memberId) !== -1) {
        // บิลรุ่นล่าสุด (ส่งซ้ำหลายรุ่น → ใช้รุ่นสูงสุด)
        if (!byMember[b.memberId] || (b.version || 0) > (byMember[b.memberId].version || 0)) byMember[b.memberId] = b;
      }
    });
    var items = [], unbilled = [], notCovered = [], blockers = [], warnings = [];
    players.forEach(function (m) {
      var bill = byMember[m];
      if (!bill || bill.status === 'VOID') { unbilled.push(m); return; }
      var groups = adjustGroupsOf(bill);
      var hits = [];
      groups.forEach(function (g) { g.lines.forEach(function (l) { if (l.type === 'shuttle' && String(l.ref) === gid) hits.push({ g: g, l: l }); }); });
      // R3-K: บิลคลุมเกมนี้แต่ไม่มีบรรทัด (เกมยกเลิก 0 ลูกตอนเช็คบิล/ออกรายการเพิ่มเติม) → บรรทัดเสมือน 0 สตางค์ในกลุ่มที่คลุม
      var coverBad = false;
      (coverageOf(bill)[gid] || []).forEach(function (grp) {
        var g = null;
        groups.forEach(function (x) { if (x.group === grp) g = x; });
        if (!g || hits.some(function (h) { return h.g === g; })) return;
        if (game.status !== 'cancelled' && !hasOwn(g.effective, 'shuttle|' + gid)) { coverBad = true; return; }
        hits.push({ g: g, l: { type: 'shuttle', ref: gid, amountSatang: 0, virtual: true } });
      });
      if (coverBad) { blockers.push({ code: 'COVERED_WITHOUT_LINE', message: ADJUST_REASON_TH.COVERED_WITHOUT_LINE, memberId: m, billId: bill.billId }); return; }
      if (!hits.length) { notCovered.push(m); return; }
      if (hits.length > 1) { blockers.push({ code: 'GAME_IN_TWO_PLACES', message: ADJUST_REASON_TH.GAME_IN_TWO_PLACES, memberId: m, billId: bill.billId }); return; }
      var g = hits[0].g;
      if (g.mode === 'LEGACY' || (g.group === 'BASE' && g.mode === 'UNKNOWN')) { blockers.push({ code: 'LEGACY_BILL', message: ADJUST_REASON_TH.LEGACY_BILL, memberId: m, billId: bill.billId }); return; }
      if (g.mode === 'UNKNOWN') { blockers.push({ code: 'EXTRA_ROUNDING_UNKNOWN', message: ADJUST_REASON_TH.EXTRA_ROUNDING_UNKNOWN, memberId: m, billId: bill.billId }); return; }
      var w = [];
      var price = isSatang(g.priceSatang) ? g.priceSatang : sessionPrice;
      if (price === null) { blockers.push({ code: 'PRICE_MISSING', message: ADJUST_REASON_TH.PRICE_MISSING, memberId: m, billId: bill.billId }); return; }
      if (sessionPrice !== null && isSatang(g.priceSatang) && g.priceSatang !== sessionPrice) {
        w.push({ code: 'PRICE_DIFFERS_USED_BILLED', message: ADJUST_REASON_TH.PRICE_DIFFERS_USED_BILLED + ' (' + formatBaht(g.priceSatang) + ' บาท)' });
      }
      var k = 'shuttle|' + hits[0].l.ref;
      var lineBefore = hasOwn(g.effective, k) ? g.effective[k] : hits[0].l.amountSatang;
      if (before !== null && shuttleShareSatang(before, price) !== lineBefore) w.push({ code: 'LINE_MISMATCH', message: ADJUST_REASON_TH.LINE_MISMATCH });
      var lineAfter = shuttleShareSatang(newShuttles, price);
      var subBefore = g.currentSubtotalSatang;
      var subAfter = subBefore - lineBefore + lineAfter;
      var totBefore = g.currentTotalSatang;
      var totAfter = roundGroup(g, subAfter);
      var delta = totAfter - totBefore;
      var due = bill.dueSatang;
      var effect = {
        kind: ADJUST_KIND_SHUTTLES, gameId: gid, group: g.group, type: 'shuttle', ref: hits[0].l.ref,
        shuttlesBefore: before, shuttlesAfter: newShuttles, unitPriceSatang: price,
        lineBeforeSatang: lineBefore, lineAfterSatang: lineAfter,
        groupSubtotalBeforeSatang: subBefore, groupSubtotalAfterSatang: subAfter,
        groupTotalBeforeSatang: totBefore, groupTotalAfterSatang: totAfter
      };
      items.push({
        billId: bill.billId, memberId: m, fromVersion: bill.version, group: g.group,
        lineBeforeSatang: lineBefore, lineAfterSatang: lineAfter,
        groupSubtotalBeforeSatang: subBefore, groupSubtotalAfterSatang: subAfter,
        groupTotalBeforeSatang: totBefore, groupTotalAfterSatang: totAfter,
        beforeSatang: due, afterSatang: due + delta, deltaSatang: delta,
        reasonText: reasonText, effect: effect, warnings: w,
        coveredWithoutLine: !!hits[0].l.virtual // R3-K: บิลไม่มีบรรทัดของเกมนี้ (ยกเลิก 0 ลูก) — ค่าสนามไม่เปลี่ยน
      });
      w.forEach(function (x) { warnings.push({ code: x.code, message: x.message, memberId: m }); });
    });
    if (blockers.length) return fail(blockers[0].code, { message: blockers.map(function (b) { return b.message; }).filter(function (x, i, a) { return a.indexOf(x) === i; }).join(' / '), blockers: blockers });
    if (!items.length) return fail('GAME_NOT_IN_ANY_BILL', { unbilledMemberIds: unbilled, notCoveredMemberIds: notCovered });
    return {
      ok: true, gameId: gid, shuttlesBefore: before, shuttlesAfter: newShuttles, reasonText: reasonText,
      items: items,
      totalDeltaSatang: items.reduce(function (s, x) { return s + x.deltaSatang; }, 0),
      unbilledMemberIds: unbilled, notCoveredMemberIds: notCovered, warnings: warnings
    };
  }

  /**
   * บันทึกข้อเสนอ 1 รายการ (ของบิล 1 ใบ) เป็นรายการปรับปรุง → บิลรุ่นใหม่ (บิลรุ่นเดิมไม่ถูกแตะ)
   * args: { by, at, expectedVersion? (ไม่ส่ง = item.fromVersion) }
   * ยอดหลังปัดไม่เปลี่ยน (delta 0) ก็บันทึก เพื่อให้ยอดก่อนปัดและประวัติถูกต้องสำหรับการแก้ครั้งต่อไป
   */
  function applyShuttleAdjustment(bill, item, args) {
    args = args || {};
    if (!bill || !item || item.billId !== bill.billId) return { ok: false, code: 'NOT_SAME_BILL', message: ADJUST_REASON_TH.NOT_SAME_BILL };
    var expected = Number.isSafeInteger(args.expectedVersion) ? args.expectedVersion : item.fromVersion;
    if (expected !== bill.version || item.fromVersion !== bill.version) return { ok: false, code: 'STALE_VERSION', message: ADJUST_REASON_TH.STALE_VERSION, currentVersion: bill.version };
    return addAdjustment(bill, { amountSatang: item.deltaSatang, reason: item.reasonText, ref: item.effect.gameId, by: args.by, at: args.at,
      effect: item.effect, expectedVersion: bill.version });
  }

  // ======================= R3-I รายการเพิ่มเติมหลังเช็คบิล (QA-27) =======================

  /** ข้อความไทยของรหัสที่ฟังก์ชันรายการเพิ่มเติมคืน (หน้าจอ/เซิร์ฟเวอร์ใช้ตารางนี้) */
  var EXTRAS_REASON_TH = {
    NO_NEW_GAMES: 'ไม่มีเกมใหม่ที่ต้องเพิ่มเข้าบิล',
    NO_NEW_ITEMS: 'ไม่มีเกมหรือรายการน้ำใหม่ที่ต้องเพิ่มเข้าบิล',
    DUPLICATE_DRINK_LINE: 'รายการน้ำนี้อยู่ในบิลแล้ว ไม่คิดซ้ำ',
    DRINK_NOT_BILLABLE: 'รายการน้ำนี้คิดเงินกับสมาชิกคนนี้ไม่ได้',
    BILL_NOT_OPEN: 'เพิ่มรายการได้เฉพาะบิลที่เช็คบิลแล้วและยังไม่ถูกยกเลิก',
    STALE_VERSION: 'บิลถูกแก้ไปแล้วระหว่างคำนวณ (อาจกดพร้อมกันสองเครื่อง) ให้คำนวณใหม่',
    NOT_FINALIZABLE: 'ยังเพิ่มรายการไม่ได้',
    DUPLICATE_GAME_LINE: 'เกมนี้อยู่ในบิลแล้ว ไม่คิดซ้ำ',
    AUDIT_REQUIRED: 'ต้องระบุผู้ทำรายการและเวลา',
    EXTRA_PRICE_CHANGED: 'ราคาลูกของรอบต่างจากราคาที่เช็คบิลไว้ — ราคาหลังเช็คบิลต้องคงเดิม ให้คนเก็บเงินตรวจ',
    EXTRA_COURT_FEE_ADDED: 'ยังไม่เคยคิดค่าสนาม (เช็คบิลตอนยังไม่ได้ลงเล่น) จึงเพิ่มค่าสนามครั้งเดียวในรายการเพิ่มเติม',
    EXTRA_ROUNDED_SEPARATELY: 'บิลเดิมไม่ได้ปัดแบบบาทเต็ม (นโยบายเดิม) รายการเพิ่มเติมจึงปัดขึ้นเป็นบาทเต็มแยก',
    BILLED_GAME_CHANGED: 'เกมที่อยู่ในบิลแล้วมียอดค่าลูกเปลี่ยน — ไม่แก้ในรายการเพิ่มเติม ให้ใช้รายการปรับปรุง'
  };

  /**
   * การปัดรายการเพิ่มเติม (R3-I "กฎปัดเศษเดิม ROUND_UP_BAHT"):
   *  PER_EXTRA (ค่าเริ่มต้น) — ยอดเพิ่มแต่ละชุดปัดขึ้นเป็นบาทเต็มของตัวเอง (roundUp ≥ 0 ตรงกับที่ server ตรวจ)
   *  CUMULATIVE (ทางเลือก ยังไม่ยืนยัน) — ปัดยอดสะสมรายคน: ยอดรวมเท่ากับคิดครั้งเดียวตอนจบรอบ แต่ roundUp ของชุดอาจติดลบ
   *  ต่างกันได้ไม่เกิน 1 บาทต่อชุด และเฉพาะเมื่อส่วนแบ่งค่าลูกมีเศษสตางค์
   */
  var DEFAULT_EXTRA_ROUNDING = 'PER_EXTRA';

  /** รวมบรรทัดที่ "อยู่ในบิลแล้ว" ทั้งบิลเดิมและรายการเพิ่มเติมก่อนหน้า */
  function billedLinesOf(bill) {
    var out = (bill.lines || []).slice();
    (bill.extras || []).forEach(function (s) { out = out.concat(s.lines || []); });
    // R3-K: เกมที่บิลคลุมแต่ไม่มีบรรทัด (ยกเลิก 0 ลูก) = คิดแล้ว 0 สตางค์ (ไม่คิดซ้ำเป็นรายการเพิ่มเติม) — บรรทัดเสมือน
    var hasShuttle = {};
    out.forEach(function (l) { if (l && l.type === 'shuttle' && l.ref != null) hasShuttle[String(l.ref)] = true; });
    var cov = coverageOf(bill);
    Object.keys(cov).forEach(function (gid) {
      if (hasShuttle[gid]) return;
      out.push({ type: 'shuttle', ref: gid, amountSatang: 0, virtual: true, extraId: cov[gid][0] === 'BASE' ? null : cov[gid][0],
        note: 'เกมที่ยกเลิก (บิลคลุมไว้ตอน 0 ลูก)' });
    });
    // R3-J: บรรทัดที่ถูกแก้ลูกด้วยรายการปรับปรุง → ใช้ยอดที่มีผลตอนนี้ (บรรทัดเดิมในบิลไม่ถูกแก้)
    var eff = {};
    (bill.adjustments || []).forEach(function (a) {
      var e = a && a.effect;
      if (e && e.kind === ADJUST_KIND_SHUTTLES) eff[e.type + '|' + e.ref] = e.lineAfterSatang;
    });
    if (Object.keys(eff).length) {
      out = out.map(function (l) {
        var k = l && (l.type + '|' + l.ref);
        if (!l || !hasOwn(eff, k)) return l;
        var c = clone(l); c.amountSatang = eff[k]; return c;
      });
    }
    return out;
  }

  function sumSupplements(supps, field) {
    return (supps || []).reduce(function (s, x) { return s + (isSatang(x[field]) ? x[field] : 0); }, 0);
  }

  /**
   * R3-I: ค่าลูกของเกมที่ลงตีต่อหลังเช็คบิล → "รายการเพิ่มเติม" ต่อท้ายบิลเดิม (ไม่คำนวณบิลเดิมใหม่ ไม่เขียนทับยอดที่จ่ายแล้ว)
   *
   * input: {
   *   sessionId, memberId,
   *   bill?        บิลจาก freezeBill/appendBillExtra (มี lines, extras, subtotalSatang, baseTotalSatang, version, pricesAtFreeze)
   *   — หรือส่งจากแถวที่ server เก็บแทน bill —
   *   billedLines?: [{type, ref, amountSatang}]   บรรทัดทั้งหมดที่อยู่ในบิลแล้ว (เดิม + เพิ่มเติมก่อนหน้า)
   *   billedSubtotalSatang?, billedTotalSatang?   ยอดก่อนปัด/หลังปัดสะสม (เดิม + เพิ่มเติมก่อนหน้า; ไม่รวมรายการปรับปรุง)
   *   billVersion?, billId?,
   *   games: [gameRecord] เกมของรอบ (รูปเดียวกับ computeBills),
   *   shuttlePriceSatang  ราคาลูกที่ตั้งของรอบ (R3-E) — ไม่ส่งใช้ bill.pricesAtFreeze
   *   courtFeeSatang?     ใช้เฉพาะกรณีบิลเดิมไม่มีบรรทัดค่าสนาม (C7/R3-A)
   *   remainderPolicy?    บิลใหม่ใช้ได้เฉพาะ ROUND_UP_BAHT
   *   unconfirmedShuttlePolicy?  ค่าเริ่มต้น BLOCK (R3-H)
   * }
   *
   *   rounding?           'PER_EXTRA' (ค่าเริ่มต้น) | 'CUMULATIVE' — ดู DEFAULT_EXTRA_ROUNDING
   *
   * → { finalizable, memberId, billId, fromVersion, lines, gameIds, subtotalSatang, roundUpSatang, totalSatang (= ยอดค้างใหม่ บาทเต็ม),
   *     priorSubtotalSatang, priorTotalSatang, cumulativeSubtotalSatang, cumulativeTotalSatang, cumulativeRoundUpSatang,
   *     rounding, warnings, gameChecks, excludedGames, pricesUsed }
   */
  function computeSupplement(input) {
    input = input || {};
    var bill = input.bill || null;
    var memberId = input.memberId || (bill && bill.memberId) || null;
    var sessionId = input.sessionId || (bill && bill.sessionId) || null;
    var warnings = [];
    var blocking = false;
    function warn(code, message, extra, isBlocking) {
      var w = { code: code, message: message, blocking: !!isBlocking, memberIds: memberId ? [memberId] : [] };
      if (extra) Object.keys(extra).forEach(function (k) { w[k] = extra[k]; });
      warnings.push(w);
      if (isBlocking) blocking = true;
    }
    if (!nonEmptyString(memberId)) warn('BAD_INPUT', 'ต้องระบุ memberId', null, BLOCKING);
    if (bill && bill.status !== 'FROZEN') warn('BILL_NOT_OPEN', EXTRAS_REASON_TH.BILL_NOT_OPEN, null, BLOCKING);

    // ---------- สิ่งที่อยู่ในบิลแล้ว ----------
    var priorLines, priorSubtotal, priorTotal;
    if (bill) {
      var supps = bill.extras || [];
      priorLines = billedLinesOf(bill);
      var baseSub = isSatang(bill.subtotalSatang) ? bill.subtotalSatang : bill.baseTotalSatang;
      priorSubtotal = baseSub + sumSupplements(supps, 'subtotalSatang');
      priorTotal = bill.baseTotalSatang + sumSupplements(supps, 'totalSatang');
    } else {
      priorLines = Array.isArray(input.billedLines) ? input.billedLines : [];
      priorSubtotal = isSatang(input.billedSubtotalSatang) ? input.billedSubtotalSatang
        : priorLines.reduce(function (s, l) { return s + (isSatang(l.amountSatang) ? l.amountSatang : 0); }, 0);
      priorTotal = isSatang(input.billedTotalSatang) ? input.billedTotalSatang : null;
      if (priorTotal === null) warn('BAD_INPUT', 'ต้องส่งยอดหลังปัดสะสมของบิล (billedTotalSatang)', null, BLOCKING);
    }
    var billedShuttle = {}, hasCourt = false;
    priorLines.forEach(function (l) {
      if (!l) return;
      if (l.type === 'court') hasCourt = true;
      else if (l.type === 'shuttle' && l.ref != null) billedShuttle[String(l.ref)] = (billedShuttle[String(l.ref)] || 0) + (l.amountSatang || 0);
    });

    // ---------- ราคา (R3-E: ราคาที่ตั้งของรอบ; หลังเช็คบิลต้องเท่าราคาที่ตรึง) ----------
    var frozenPrices = (bill && bill.pricesAtFreeze) || input.pricesAtFreeze || null;
    var shuttlePrice = isSatang(input.shuttlePriceSatang) ? input.shuttlePriceSatang
      : (frozenPrices && isSatang(frozenPrices.shuttlePriceSatang) ? frozenPrices.shuttlePriceSatang : null);
    if (frozenPrices && isSatang(frozenPrices.shuttlePriceSatang) && isSatang(input.shuttlePriceSatang) &&
        frozenPrices.shuttlePriceSatang !== input.shuttlePriceSatang) {
      warn('EXTRA_PRICE_CHANGED', EXTRAS_REASON_TH.EXTRA_PRICE_CHANGED + ' (เช็คบิล ' + formatBaht(frozenPrices.shuttlePriceSatang) +
        ' บาท / ตอนนี้ ' + formatBaht(input.shuttlePriceSatang) + ' บาท)', null, BLOCKING);
    }
    var courtFee = isSatang(input.courtFeeSatang) ? input.courtFeeSatang
      : (frozenPrices && isSatang(frozenPrices.courtFeeSatang) ? frozenPrices.courtFeeSatang : null);

    // ---------- เกมใหม่ของคนนี้: ใช้ computeBills ตัวเดียวกัน (สูตร/การปัดสตางค์/กฎ R3-H เดียวกัน) ----------
    var mine = [], excluded = [];
    (input.games || []).forEach(function (g) {
      if (!g) return;
      var players = (Array.isArray(g.teamA) ? g.teamA : []).concat(Array.isArray(g.teamB) ? g.teamB : []);
      if (players.indexOf(memberId) === -1) return;
      if (hasOwn(billedShuttle, String(g.gameId))) { excluded.push({ gameId: g.gameId, reason: 'ALREADY_BILLED' }); return; }
      mine.push(g);
    });
    var computed = computeBills({
      sessionId: sessionId,
      courtFeeSatang: 0,
      attendees: [],
      games: mine,
      drinks: [],
      shuttlePriceSatang: shuttlePrice,
      remainderPolicy: input.remainderPolicy,
      unconfirmedShuttlePolicy: input.unconfirmedShuttlePolicy,
      memberNames: input.memberNames
    });
    // คำเตือนของ computeBills ที่กระทบคนนี้ (ข้าม PLAYER_NOT_ATTENDEE: ส่ง attendees ว่างโดยตั้งใจ — คนนี้มาร่วมรอบแล้วตามบิลเดิม)
    computed.warnings.forEach(function (w) {
      if (w.code === 'PLAYER_NOT_ATTENDEE' || w.code === 'ATTENDEE_NO_GAMES' || w.code === 'INVALID_COURT_FEE') return;
      if (w.memberIds.length && w.memberIds.indexOf(memberId) === -1) return;
      var copy = clone(w);
      copy.memberIds = [memberId];
      warnings.push(copy);
      if (copy.blocking) blocking = true;
    });
    excluded = excluded.concat(computed.excludedGames);

    // เกมที่อยู่ในบิลแล้วแต่ยอดเปลี่ยน → แจ้ง (ไม่แก้ที่นี่ — ใช้ proposeAdjustment/addAdjustment)
    var full = computeBills({ sessionId: sessionId, courtFeeSatang: 0, attendees: [], drinks: [], shuttlePriceSatang: shuttlePrice,
      games: (input.games || []).filter(function (g) { return g && hasOwn(billedShuttle, String(g.gameId)); }),
      remainderPolicy: input.remainderPolicy, unconfirmedShuttlePolicy: 'WARN' });
    full.gameChecks.forEach(function (c) {
      var now = c.shares[memberId];
      if (now !== undefined && now !== billedShuttle[c.gameId]) {
        warn('BILLED_GAME_CHANGED', EXTRAS_REASON_TH.BILLED_GAME_CHANGED + ' (' + gameRefText(c.gameId, c.gameSeq) + ' ในบิล ' + formatBaht(billedShuttle[c.gameId]) +
          ' บาท / ตอนนี้ ' + formatBaht(now) + ' บาท)', { gameId: c.gameId }, INFO);
      }
    });

    var lines = [];
    var mineBill = null;
    computed.bills.forEach(function (b) { if (b.memberId === memberId) mineBill = b; });
    (mineBill ? mineBill.lines : []).forEach(function (l) {
      lines.push({ type: l.type, ref: l.ref, amountSatang: l.amountSatang, note: 'รายการเพิ่มเติมหลังเช็คบิล: ' + l.note, extra: true });
    });
    // R3-K: เกมยกเลิกไม่นับเป็นการลงเล่น → ไม่ทำให้เกิดค่าสนาม
    var playedNew = computed.gameChecks.some(function (c) { return c.countsAsPlay !== false && hasOwn(c.shares, memberId); });
    if (playedNew && !hasCourt) {
      // C7/R3-A: ค่าสนามคิดครั้งเดียวต่อรอบเมื่อได้ลงเล่น — บิลเดิมไม่มีค่าสนาม (เช็คบิลตอนยังไม่ได้เล่น) จึงเพิ่มที่นี่ครั้งเดียว
      if (courtFee === null) {
        warn('INVALID_COURT_FEE', 'คนเก็บเงินยังไม่ได้ตั้งค่าสนามต่อคน', null, BLOCKING);
      } else {
        lines.unshift({ type: 'court', ref: sessionId || 'COURT', amountSatang: courtFee, extra: true,
          note: 'รายการเพิ่มเติมหลังเช็คบิล: ค่าสนามเหมาต่อคนต่อรอบ (คิดครั้งเดียว — บิลเดิมยังไม่มี)' });
        warn('EXTRA_COURT_FEE_ADDED', EXTRAS_REASON_TH.EXTRA_COURT_FEE_ADDED, null, INFO);
      }
    }

    // ---------- ยอดและการปัด ----------
    var subtotal = lines.reduce(function (s, l) { return s + l.amountSatang; }, 0);
    var roundUp = !!computed.remainderPolicy && computed.remainderPolicy.name === 'ROUND_UP_BAHT';
    var cumSub = priorSubtotal + subtotal;
    var total, cumTotal;
    var mode = input.rounding === 'CUMULATIVE' ? 'CUMULATIVE' : DEFAULT_EXTRA_ROUNDING;
    if (priorTotal === null) {
      total = 0; cumTotal = null;
    } else if (!roundUp) {
      total = subtotal; cumTotal = priorTotal + total;
    } else if (mode === 'CUMULATIVE' && priorTotal === ceilToBaht(priorSubtotal)) {
      cumTotal = ceilToBaht(cumSub);
      total = cumTotal - priorTotal;
    } else {
      if (mode === 'CUMULATIVE' && lines.length) warn('EXTRA_ROUNDED_SEPARATELY', EXTRAS_REASON_TH.EXTRA_ROUNDED_SEPARATELY, null, INFO);
      total = ceilToBaht(subtotal);
      cumTotal = priorTotal + total;
    }
    if (!lines.length && !blocking) warn('NO_NEW_GAMES', EXTRAS_REASON_TH.NO_NEW_GAMES, null, INFO);
    var cumRound = cumTotal === null ? null : cumTotal - cumSub;

    return {
      finalizable: !blocking && lines.length > 0,
      blocking: blocking,
      sessionId: sessionId,
      memberId: memberId,
      billId: (bill && bill.billId) || input.billId || (sessionId && memberId ? makeBillId(sessionId, memberId) : null),
      fromVersion: bill ? bill.version : (Number.isSafeInteger(input.billVersion) ? input.billVersion : null),
      lines: lines,
      gameIds: computed.gameChecks.filter(function (c) { return hasOwn(c.shares, memberId); }).map(function (c) { return c.gameId; }),
      // R3-K: เกมที่ชุดนี้คลุม = gameIds + เกมยกเลิก 0 ลูกของคนนี้ (ไม่มีบรรทัด) — appendBillExtra เก็บไว้ ใช้ตอนปรับปรุงบิล
      coveredGameIds: computed.gameChecks.filter(function (c) { return hasOwn(c.shares, memberId); }).map(function (c) { return String(c.gameId); })
        .concat(computed.excludedGames.filter(function (x) { return x.reason === 'CANCELLED_NO_SHUTTLES'; }).map(function (x) { return String(x.gameId); })),
      subtotalSatang: subtotal,
      totalSatang: total,
      priorSubtotalSatang: priorSubtotal,
      priorTotalSatang: priorTotal,
      cumulativeSubtotalSatang: cumSub,
      cumulativeTotalSatang: cumTotal,
      roundUpSatang: priorTotal === null ? null : total - subtotal, // PER_EXTRA ≥ 0; CUMULATIVE อาจติดลบ
      cumulativeRoundUpSatang: cumRound,
      rounding: roundUp ? mode : null,
      warnings: warnings,
      gameChecks: computed.gameChecks,
      excludedGames: excluded,
      remainderPolicy: computed.remainderPolicy ? computed.remainderPolicy.name : null,
      pricesUsed: { shuttlePriceSatang: shuttlePrice, courtFeeSatang: lines.some(function (l) { return l.type === 'court'; }) ? courtFee : null }
    };
  }

  /**
   * R3-I ทั้งรอบ: คิดรายการเพิ่มเติมให้ทุกคนที่เช็คบิลแล้ว
   * input: { sessionId, frozenBills:[bill หรือ {memberId, billId, billVersion, billedLines, billedSubtotalSatang, billedTotalSatang, pricesAtFreeze?}],
   *          games, shuttlePriceSatang, courtFeeSatang?, remainderPolicy?, unconfirmedShuttlePolicy? }
   * → { extras:[ผล computeBillExtrasFromBill ที่มีรายการ], ready:[memberId ที่เพิ่มได้], blockedMemberIds, nothingToAdd, totals }
   *   R3-H: การบล็อกเป็นรายคน — เกมที่ลูกยังไม่ยืนยันบล็อกเฉพาะคนในเกมนั้น
   */
  function computeSupplements(input) {
    input = input || {};
    var out = [], blocked = [], nothing = [];
    var totals = { subtotalSatang: 0, totalSatang: 0, courtSatang: 0, shuttleSatang: 0 };
    (input.frozenBills || []).forEach(function (fb) {
      if (!fb) return;
      var isBill = Array.isArray(fb.lines) && hasOwn(fb, 'baseTotalSatang');
      var r = computeSupplement({
        sessionId: input.sessionId || fb.sessionId, memberId: fb.memberId,
        bill: isBill ? fb : null,
        billedLines: fb.billedLines, billedSubtotalSatang: fb.billedSubtotalSatang, billedTotalSatang: fb.billedTotalSatang,
        billVersion: fb.billVersion, billId: fb.billId, pricesAtFreeze: fb.pricesAtFreeze,
        games: input.games, shuttlePriceSatang: input.shuttlePriceSatang, courtFeeSatang: input.courtFeeSatang,
        remainderPolicy: input.remainderPolicy, unconfirmedShuttlePolicy: input.unconfirmedShuttlePolicy,
        memberNames: input.memberNames
      });
      if (r.blocking) blocked.push(r.memberId);
      else if (!r.lines.length) nothing.push(r.memberId);
      if (r.lines.length || r.blocking) out.push(r);
      if (r.finalizable) {
        totals.subtotalSatang += r.subtotalSatang;
        totals.totalSatang += r.totalSatang;
        r.lines.forEach(function (l) { if (l.type === 'court') totals.courtSatang += l.amountSatang; else if (l.type === 'shuttle') totals.shuttleSatang += l.amountSatang; });
      }
    });
    return {
      extras: out,
      ready: out.filter(function (r) { return r.finalizable; }).map(function (r) { return r.memberId; }),
      blockedMemberIds: blocked.sort(),
      nothingToAdd: nothing.sort(),
      totals: totals
    };
  }

  /**
   * ต่อท้ายรายการเพิ่มเติมเข้าบิล → บิลรุ่นใหม่ (บรรทัดเดิม/ยอดเดิม/รายการปรับปรุงไม่ถูกแตะ)
   * args: { by, at, expectedVersion? } ; supplement = ผลจาก computeSupplement ที่คิดจากบิลรุ่นนี้
   * กดพร้อมกัน/ส่งซ้ำ: supplement.fromVersion ต้องเท่ารุ่นปัจจุบัน และเกมต้องยังไม่อยู่ในบิล
   */
  function appendSupplement(bill, supplement, args) {
    args = args || {};
    if (!bill || bill.status !== 'FROZEN') return { ok: false, code: 'BILL_NOT_OPEN', message: EXTRAS_REASON_TH.BILL_NOT_OPEN };
    if (!supplement || supplement.memberId !== bill.memberId) return { ok: false, code: 'BAD_INPUT', message: 'รายการเพิ่มเติมไม่ใช่ของบิลนี้' };
    if (!nonEmptyString(args.by) || !isEpoch(args.at)) return { ok: false, code: 'AUDIT_REQUIRED', message: EXTRAS_REASON_TH.AUDIT_REQUIRED };
    var expected = Number.isSafeInteger(args.expectedVersion) ? args.expectedVersion : supplement.fromVersion;
    if (expected !== bill.version || supplement.fromVersion !== bill.version) {
      return { ok: false, code: 'STALE_VERSION', message: EXTRAS_REASON_TH.STALE_VERSION, currentVersion: bill.version };
    }
    if (supplement.blocking) {
      var bl = supplement.warnings.filter(function (w) { return w.blocking; });
      return { ok: false, code: 'NOT_FINALIZABLE', message: EXTRAS_REASON_TH.NOT_FINALIZABLE + ': ' + bl.map(function (w) { return w.message; }).join(' / '), blockers: clone(bl) };
    }
    if (!supplement.lines.length) return { ok: false, code: 'NO_NEW_GAMES', message: EXTRAS_REASON_TH.NO_NEW_GAMES };
    var billed = {};
    billedLinesOf(bill).forEach(function (l) { billed[l.type + '|' + l.ref] = true; });
    var dupLine = supplement.lines.filter(function (l) { return billed[l.type + '|' + l.ref]; })[0];
    // QA-43: อ้างเกมด้วย "เกมส์ N" จาก gameChecks ของรายการเพิ่มเติม (ไม่มีเลข = "เกม")
    var suppSeq = {};
    (supplement.gameChecks || []).forEach(function (c) { if (c && isGameSeq(c.gameSeq)) suppSeq[String(c.gameId)] = c.gameSeq; });
    var suppSeqOf = function (id) { return suppSeq[String(id)]; };
    if (dupLine) return { ok: false, code: 'DUPLICATE_GAME_LINE', message: EXTRAS_REASON_TH.DUPLICATE_GAME_LINE + ' (' + (dupLine.type === 'shuttle' ? gameRefText(dupLine.ref, suppSeqOf(dupLine.ref)) : dupLine.type === 'court' ? 'ค่าสนาม' : 'รายการน้ำ') + ')' };
    var last = bill.history && bill.history.length ? bill.history[bill.history.length - 1] : null;
    if (last && isEpoch(last.at) && args.at < last.at) return { ok: false, code: 'TIME_REVERSED', message: 'เวลาต้องไม่ก่อนรุ่นล่าสุดของบิล' };

    var next = clone(bill);
    var v = bill.version + 1;
    if (!Array.isArray(next.extras)) next.extras = [];
    var s = {
      extraId: bill.billId + '-X' + (next.extras.length + 1),
      version: v,
      lines: clone(supplement.lines),
      gameIds: supplement.gameIds.slice(),
      coveredGameIds: Array.isArray(supplement.coveredGameIds) ? supplement.coveredGameIds.slice() : supplement.gameIds.map(String),
      subtotalSatang: supplement.subtotalSatang,
      totalSatang: supplement.totalSatang,
      roundUpSatang: supplement.roundUpSatang,
      pricesUsed: clone(supplement.pricesUsed),
      by: args.by,
      at: args.at
    };
    next.extras.push(s);
    next.version = v;
    next.dueSatang = next.baseTotalSatang + sumAdjustments(next.adjustments || []) + sumSupplements(next.extras, 'totalSatang');
    next.history.push({ version: v, action: 'EXTRA', by: args.by, at: args.at, reason: 'รายการเพิ่มเติมหลังเช็คบิล: ' + gameListRefText(s.gameIds, suppSeqOf),
      amountSatang: s.totalSatang, dueSatang: next.dueSatang });
    return { ok: true, bill: deepFreeze(next), extra: s };
  }

  /**
   * R3-I สำหรับ server (src/server/commands.js issueExtras): คิดรายการเพิ่มเติมจากผล computeBills ทั้งรอบชุดเดียวกับที่ใช้เช็คบิลคนที่เหลือ
   * input: { sessionId, memberId, billId, computed, billedLines:[{type, ref, amountSatang}] (BillLines ทั้งบิลเดิม+เพิ่มเติม),
   *          newGameIds:[gameId] (เกมที่บิลยังไม่คลุม), newDrinkIds:[drinkId] (รายการน้ำที่ลงหลังเช็คบิล — R3-I ผู้ใช้ 2026-12-16),
   *          newDrinkLines?:[{drinkId|drinkLineId}] (รับแทน newDrinkIds ได้ — ใช้แค่รหัส ราคาไม่รับจากผู้เรียก), by, at, rounding? }
   * → { ok:true, lines:[{type, ref, amountSatang, note}], gameIds, drinkIds, subtotalSatang, roundUpSatang, totalSatang, remainderPolicy, warnings }
   *   | { ok:false, code, message, gameIds?, drinkIds? }
   * ค่าน้ำ: บรรทัดเอามาจาก computed (ราคาตามรายการที่คนเก็บเงินตั้งของรอบ R3-E) ref = drinkId เหมือนบิลเดิม
   * ส่วนแบ่งค่าลูกรายเกมเอามาจาก computed (ราคาของรอบ R3-E + ceil สตางค์เดียวกับคนที่เช็คบิลทีหลัง) — ไม่คำนวณสูตรซ้ำ
   * ค่าสนาม: ไม่คิดซ้ำ (C7) — เพิ่มเฉพาะเมื่อบิลเดิมไม่มีบรรทัดค่าสนามเลย
   */
  function computeBillExtras(input) {
    input = input || {};
    var memberId = input.memberId, computed = input.computed;
    function fail(code, message, extra) { var r = { ok: false, code: code, message: message }; if (extra) Object.keys(extra).forEach(function (k) { r[k] = extra[k]; }); return r; }
    if (!nonEmptyString(memberId)) return fail('BAD_INPUT', 'ต้องระบุ memberId');
    if (!computed || !Array.isArray(computed.bills) || !Array.isArray(computed.gameChecks)) return fail('NO_COMPUTED', 'ต้องส่งผลจาก computeBills');
    var ids = Array.isArray(input.newGameIds) ? input.newGameIds.map(String) : [];
    var drinkIds = Array.isArray(input.newDrinkIds) ? input.newDrinkIds.map(String)
      : (Array.isArray(input.newDrinkLines) ? input.newDrinkLines.map(function (d) { return d && (d.drinkId || d.drinkLineId); }).filter(nonEmptyString).map(String) : []);
    if (!ids.length && !drinkIds.length) return fail('NO_NEW_ITEMS', EXTRAS_REASON_TH.NO_NEW_ITEMS);
    // R3-M / QA-43: "เกมส์ 3, 5" เมื่อทุกเกมมี gameSeq ใน gameChecks; ไม่มีเลข = "เกม" / "N เกม" (ไม่ใส่รหัสเกม)
    var seqOfGame = {};
    computed.gameChecks.forEach(function (c) { if (c && isGameSeq(c.gameSeq)) seqOfGame[String(c.gameId)] = c.gameSeq; });
    function gameListText(list) { return gameListRefText(list, function (id) { return seqOfGame[String(id)]; }); }
    var whoText = memberText(input.memberNames, memberId); // QA-43: ชื่อเล่น (ไม่มี = "สมาชิก")
    var blockers = blockingWarningsFor(computed, memberId);
    if (blockers.length) return fail('NOT_FINALIZABLE', EXTRAS_REASON_TH.NOT_FINALIZABLE + ': ' + blockers.map(function (w) { return w.message; }).join(' / '), { blockers: clone(blockers) });
    var billed = {}, hasCourt = false;
    (input.billedLines || []).forEach(function (l) {
      if (!l) return;
      if (l.type === 'court') hasCourt = true;
      else if (l.ref != null) billed[l.type + '|' + String(l.ref)] = true;
    });
    var dup = ids.filter(function (id) { return billed['shuttle|' + id]; });
    if (dup.length) return fail('DUPLICATE_GAME_LINE', EXTRAS_REASON_TH.DUPLICATE_GAME_LINE + ' (' + gameListText(dup) + ')', { gameIds: dup });
    var dupD = drinkIds.filter(function (id, i) { return billed['drink|' + id] || drinkIds.indexOf(id) !== i; });
    if (dupD.length) return fail('DUPLICATE_DRINK_LINE', EXTRAS_REASON_TH.DUPLICATE_DRINK_LINE + ' (' + dupD.length + ' รายการ)', { drinkIds: dupD });
    var unconfirmed = (computed.unconfirmedShuttleGameIds || []).filter(function (id) { return ids.indexOf(String(id)) !== -1; });
    if (unconfirmed.length && computed.unconfirmedShuttlePolicy !== 'WARN') {
      return fail('SHUTTLE_COUNT_UNCONFIRMED', gameListText(unconfirmed) + ' ยังไม่ยืนยันจำนวนลูก', { gameIds: unconfirmed });
    }
    var mine = null;
    computed.bills.forEach(function (b) { if (b.memberId === memberId) mine = b; });
    var byRef = {};
    var drinkByRef = {};
    (mine ? mine.lines : []).forEach(function (l) {
      if (l.type === 'shuttle') byRef[String(l.ref)] = l;
      else if (l.type === 'drink') drinkByRef[String(l.ref)] = l;
    });
    var missingD = drinkIds.filter(function (id) { return !drinkByRef[id]; });
    if (missingD.length) return fail('DRINK_NOT_BILLABLE', 'รายการน้ำ ' + missingD.length + ' รายการ ไม่มีในผลคำนวณของ ' + whoText + ' (ไม่ใช่ของคนนี้ ถูกยกเลิก หรือยังคิดเงินไม่ได้)', { drinkIds: missingD });
    // เกมที่ไม่มีบรรทัดค่าลูก: ยอมรับเฉพาะเหตุที่ไม่คิดเงินโดยชอบ (ยกเลิก 0 ลูก / ยังไม่เริ่ม = ถอนชื่อก่อนเริ่ม)
    var benign = { CANCELLED_NO_SHUTTLES: true };
    Object.keys(NOT_STARTED_REASON).forEach(function (k) { benign[NOT_STARTED_REASON[k]] = true; });
    var excludedReason = {};
    (computed.excludedGames || []).forEach(function (x) { excludedReason[String(x.gameId)] = x.reason; });
    var missing = ids.filter(function (id) { return !byRef[id] && !benign[excludedReason[id]]; });
    if (missing.length) return fail('GAME_NOT_BILLABLE', gameListText(missing) + ' ไม่มีค่าลูกของ ' + whoText + ' ในผลคำนวณ (ไม่ได้อยู่ในเกม หรือยังคิดเงินไม่ได้)', { gameIds: missing });

    var warnings = [];
    var lines = [];
    // R3-K: เกมยกเลิก (แม้ใช้ลูก) ไม่นับเป็นการลงเล่น → ไม่ทำให้เกิดค่าสนามในรายการเพิ่มเติม
    var notPlay = {};
    computed.gameChecks.forEach(function (c) { if (c && (c.countsAsPlay === false || c.status === 'cancelled')) notPlay[String(c.gameId)] = true; });
    var hasNewPlay = ids.some(function (id) { return !!byRef[id] && !notPlay[id]; });
    if (hasNewPlay && !hasCourt) {
      var court = mine ? mine.lines.filter(function (l) { return l.type === 'court'; })[0] : null;
      if (!court) return fail('INVALID_COURT_FEE', 'บิลเดิมไม่มีค่าสนามและหาค่าสนามของรอบไม่ได้');
      lines.push({ type: 'court', ref: court.ref, amountSatang: court.amountSatang,
        note: 'รายการเพิ่มเติมหลังเช็คบิล: ค่าสนามเหมาต่อคนต่อรอบ (คิดครั้งเดียว — บิลเดิมยังไม่มี)' });
      warnings.push({ code: 'EXTRA_COURT_FEE_ADDED', message: EXTRAS_REASON_TH.EXTRA_COURT_FEE_ADDED, blocking: false });
    }
    ids.forEach(function (id) {
      var l = byRef[id];
      if (l) lines.push({ type: 'shuttle', ref: l.ref, amountSatang: l.amountSatang, note: 'รายการเพิ่มเติมหลังเช็คบิล: ' + l.note });
    });
    drinkIds.forEach(function (id) {
      var l = drinkByRef[id];
      lines.push({ type: 'drink', ref: l.ref, amountSatang: l.amountSatang, note: 'รายการเพิ่มเติมหลังเช็คบิล: ' + l.note });
    });
    var subtotal = lines.reduce(function (s, l) { return s + l.amountSatang; }, 0);
    var roundUp = !!computed.remainderPolicy && computed.remainderPolicy.name === 'ROUND_UP_BAHT';
    var total = subtotal;
    if (roundUp) {
      if (input.rounding === 'CUMULATIVE') {
        // ทางเลือก (ยังไม่ยืนยัน): ปัดยอดสะสม — ต้องการให้ทุกชุดก่อนหน้าปัดแบบเดียวกัน; roundUp อาจติดลบ (server รุ่นปัจจุบันไม่รับ)
        var prior = (input.billedLines || []).reduce(function (s, l) { return s + (l && isSatang(l.amountSatang) ? l.amountSatang : 0); }, 0);
        total = ceilToBaht(prior + subtotal) - ceilToBaht(prior);
      } else {
        total = ceilToBaht(subtotal);
      }
    }
    return {
      ok: true,
      sessionId: input.sessionId || null,
      memberId: memberId,
      billId: input.billId || null,
      gameIds: ids.slice(),
      drinkIds: drinkIds.slice(),
      lines: lines,
      subtotalSatang: subtotal,
      roundUpSatang: total - subtotal,
      totalSatang: total,
      remainderPolicy: computed.remainderPolicy ? computed.remainderPolicy.name : null,
      rounding: roundUp ? (input.rounding === 'CUMULATIVE' ? 'CUMULATIVE' : DEFAULT_EXTRA_ROUNDING) : null,
      warnings: warnings
    };
  }

  return {
    EXTRAS_REASON_TH: Object.freeze(clone(EXTRAS_REASON_TH)),
    DEFAULT_EXTRA_ROUNDING: DEFAULT_EXTRA_ROUNDING,
    computeBillExtras: computeBillExtras,
    // ชื่อตามสัญญา (extras) — ภายในไฟล์ยังเรียก supplement
    computeBillExtrasFromBill: computeSupplement,
    computeSessionExtras: computeSupplements,
    appendBillExtra: appendSupplement,
    DEFAULT_REMAINDER_POLICY: DEFAULT_REMAINDER_POLICY,
    REMAINDER_POLICIES: clone(REMAINDER_POLICIES),
    DEFAULT_UNCONFIRMED_SHUTTLE_POLICY: DEFAULT_UNCONFIRMED_SHUTTLE_POLICY,
    UNCONFIRMED_SHUTTLE_POLICIES: clone(UNCONFIRMED_SHUTTLE_POLICIES),
    computeBills: computeBills,
    blockingWarningsFor: blockingWarningsFor,
    memberBillView: memberBillView,
    cashierSummary: cashierSummary,
    validatePrices: validatePrices,
    parseDrinkPrices: parseDrinkPrices,
    serializeDrinkPrices: serializeDrinkPrices,
    activeDrinkItems: activeDrinkItems,
    applyDrinkCatalogOp: applyDrinkCatalogOp,
    freezeBill: freezeBill,
    summarizeBill: summarizeBill,
    addAdjustment: addAdjustment,
    voidBill: voidBill,
    proposeAdjustment: proposeAdjustment,
    // R3-J ปรับปรุงบิลจากการแก้จำนวนลูก
    ADJUST_REASON_TH: Object.freeze(clone(ADJUST_REASON_TH)),
    ADJUST_KIND_SHUTTLES: ADJUST_KIND_SHUTTLES,
    proposeGameShuttleAdjustments: proposeGameShuttleAdjustments,
    applyShuttleAdjustment: applyShuttleAdjustment,
    shuttleAdjustReasonText: shuttleAdjustReasonText,
    makeBillId: makeBillId,
    formatBaht: formatBaht,
    ceilToBaht: ceilToBaht
  };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = BadmintonBilling;
