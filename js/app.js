/* app.js — หน้าจอต้นแบบรอบ 3 (ข้อมูลทดสอบเท่านั้น)
 * เมนู 5 หน้า: Program → Historical match → Matching (ผู้จัดเท่านั้น) → Table score → Expenses
 * + หน้าสมัครสมาชิก (ฟอร์ม LIFF จำลอง) และหน้ายืนยันระดับมือ (ผู้จัด/แอดมิน)
 * QA-19: เรียกผ่าน BadmintonApiAdapter → โค้ดเซิร์ฟเวอร์จริง (src/server) ในหน่วยความจำ; สิทธิ์และข้อมูลที่ส่งมาตัดสินที่เซิร์ฟเวอร์
 * ไม่แสดง "สำเร็จ" ก่อนเซิร์ฟเวอร์ตอบ ok; เงื่อนไขส่วนตัวโหลดเฉพาะหน้า Matching (ผู้จัด) และตัวแก้เงื่อนไขของตนเอง
 */
(function () {
  'use strict';

  var STORE_STATE = 'bdm-proto-state-r3';
  var STORE_UI = 'bdm-proto-ui-r3';
  var L = window.BadmintonLevels;
  var TS = window.BadmintonTableSort;
  // R3-Y: หน้าเว็บจริง (src/ui/app) ตั้ง BadmintonUiHost = { mode:'gas', gas:{idToken,onUnauthenticated}, ready:Promise, onAuthState? }
  //  โหมดจริง: ไม่มีข้อมูลสมมติ/แถบทดสอบ บทบาทมาจากเซิร์ฟเวอร์ (sessionInfo.actor.roles) ตัวตนมาจาก idToken LIFF เท่านั้น
  var HOST = window.BadmintonUiHost || { mode: 'prototype' };
  var LIVE = HOST.mode === 'gas';
  /** QA-53/54: liff-auth หยุดล็อกอินอัตโนมัติแล้ว (ปุ่ม "ล็อกอินใหม่" อยู่ที่แถบสถานะของ live-boot) */
  function authStopped() { return LIVE && typeof HOST.isStopped === 'function' && HOST.isStopped(); }
  var AUTH_STOP_CODES = { UNAUTHENTICATED: 1, LOGIN_REQUIRED: 1, RELOGIN_LOOP: 1, LOGIN_MANUAL: 1 };
  /** ผลนี้เกิดเพราะยืนยันตัวตนไม่ได้ และ liff-auth หยุดแล้ว (หยุดล็อกอินอัตโนมัติ QA-53/54 หรือไม่ได้ ID token QA-60) */
  function authStopRes(res) { return !!(res && !res.ok && AUTH_STOP_CODES[res.code] && authStopped()); }
  /** QA-60 / คำตัดสิน 41, 52: ข้อความอยู่ที่แถบสถานะของ live-boot อย่างเดียว — หน้าว่าง ไม่มีกล่อง/แถบซ้ำ ไม่มีป้ายบทบาท */
  function authBlank() { return authStopRes(ui.pageError); }
  /** R3-AA: เริ่ม LIFF ไม่สำเร็จ (HOST.ready reject) — จำไว้ ไม่ให้การโหลดซ้ำอัตโนมัติ (ทุก 20 วิ/กลับมาที่แอป) ทับข้อความด้วย LOGIN_REQUIRED */
  var bootError = null;
  /** QA-66 (คำตัดสิน 73): ข้อมูลจาก boot (token ในแท็บ) ขึ้นจอแล้ว แต่ liff.init ล้มเหลว/หมดเวลา → คงข้อมูล + แถบเตือน "ดูได้อย่างเดียว"
   *  ปุ่มคำสั่งปิด (คำสั่งต้องรอ liff.init — QA-65) ไม่โหลดซ้ำเอง ปุ่ม "ลองใหม่" = โหลดหน้าใหม่ */
  var liffReadOnly = false;
  function readOnly() { return LIVE && liffReadOnly; }
  /** ปุ่มที่ส่งคำสั่ง/อัปโหลด/ดูรูปสลิป (ถึงเซิร์ฟเวอร์ด้วย token ที่ต้องรอ liff.init) — ปิดในโหมดดูได้อย่างเดียว */
  var CMD_ACTS = { rest: 1, arrive: 1, 'save-plan': 1, 'save-manual': 1, waive: 1, unwaive: 1, call: 1, start: 1, 'cancel-game': 1, result: 1, move: 1, remove: 1,
    'edit-save': 1, 'refill-ok': 1, 'pick-repl': 1, 'prefs-save': 1, shuttle: 1, 'sh-confirm': 1, 'sh-clear': 1, 'adj-ok': 1, 'refund-ok': 1, 'drink-ok': 1, 'dre-save': 1,
    'dr-void': 1, 'set-cashier': 1, 'dk-add': 1, 'dk-restore': 1, 'dk-save': 1, 'dk-remove': 1, freeze: 1, 'self-freeze': 1, 'freeze-m': 1, 'issue-extras': 1,
    'pay-ok': 1, 'pay-no': 1, slip: 1, cslip: 1, 'slip-view': 1, 'save-price': 1, 'lv-ok': 1, 'register-dup-ok': 1, register: 1, 'modal-ok': 1,
    'role-grant': 1, 'role-revoke': 1, 'guest-add': 1, 'guest-dup-ok': 1, mtype: 1,
    'ses-open': 1, 'ses-close': 1, 'ses-reopen': 1, join: 1, unjoin: 1, 'pay-manual': 1, 'arrive-pick': 1, 'me-save': 1,
    // R4 ประลองยุทธ
    'ev-apply': 1, 'ev-respond': 1, 'ev-withdraw': 1, 'ev-decide': 1, 'ev-start': 1, 'ev-slot': 1, 'ev-undo': 1, 'ev-confirm': 1, 'ev-send': 1, 'ev-return': 1,
    'evf-save': 1, 'evf-publish': 1, 'ann-save': 1, 'ann-set': 1,
    // R4 แชท 22: งานผู้จัดช่วงท้าย Season
    'ev-close': 1, 'ev-cancel': 1, 'ev-reopen': 1, 'ev-decider': 1, 'ev-ms-save': 1, 'ev-review': 1, 'ev-wd': 1,
    // R4-B: แก้ชื่อ/เบอร์ของตนเอง + ยืนยันระดับมือแบบรายการ
    'prof-save': 1, 'prof-dup-ok': 1, 'lv-quick': 1, 'lv-edit-ok': 1,
    // R4-C คำขอจัดคู่
    'mr-submit': 1, 'mr-withdraw': 1, 'mra-ok': 1, 'mrr-ok': 1,
    // R4-D (146): แก้ระดับของสมาชิกที่ยืนยันแล้ว
    'lvc-ok': 1 };
  var BOOT_RETRY = { LIFF_INIT_TIMEOUT: 1, LOGIN_REDIRECT_TIMEOUT: 1, LIFF_INIT_FAILED: 1, LIFF_SDK_MISSING: 1 };
  // ---------- R3-AG ตัววัดเวลาเปิดแอป (หน่วยความจำเท่านั้น ไม่ส่งไปไหน ไม่เก็บลงเครื่อง) ----------
  var PERF = HOST.perf || window.BadmintonPerf || (function () {
    var t = {}, info = {};
    return { t: t, info: info, note: function (k, v) { info[k] = v; },
      mark: function (n) { if (Object.prototype.hasOwnProperty.call(t, n)) return; try { t[n] = Math.round(performance.now()); performance.mark('bdm-' + n); } catch (e) { t[n] = null; } } };
  })();
  /** รุ่นของหน้าเว็บ = ?v=<hash> ที่ build ใส่ให้ app.js (ไม่มี = ต้นแบบ/ยังไม่ build) */
  var APP_VER = (function () {
    try {
      var s = document.currentScript || document.querySelector('script[src*="app.js"]');
      var m = s && /[?&]v=([0-9a-f]{6,})/i.exec(s.getAttribute('src') || '');
      return m ? m[1].slice(0, 7) : (LIVE ? 'ยังไม่ build' : 'ต้นแบบ');
    } catch (e) { return ''; }
  })();
  var perfOpen = !!HOST.debug, verTaps = [];
  function perfLines() {
    var t = PERF.t, nav = null;
    try { nav = performance.getEntriesByType('navigation')[0] || null; } catch (e) { nav = null; }
    function ms(x) { return typeof x === 'number' && isFinite(x) ? Math.round(x) + ' ms' : '–'; }
    var rows = [
      ['โหลดหน้า HTML เสร็จ', nav ? nav.responseEnd : null],
      ['หน้า HTML พร้อม (DOM)', nav ? nav.domInteractive : null],
      ['โหลดสคริปต์ครบ', t.js],
      ['เริ่ม LINE (liff.init)', t.liffStart],
      [t.liffFail != null ? 'LINE ไม่สำเร็จ' : 'LINE พร้อม', t.liffFail != null ? t.liffFail : t.liffDone],
      ['ได้ token' + (PERF.info.tokenFrom === 'tab' ? ' (จากแท็บ ยิงพร้อม LINE)' : PERF.info.tokenFrom === 'liff' ? ' (จาก LINE)' : ''), t.token],
      ['ส่งคำขอเปิดแอป (boot)', t.bootSend],
      ['ได้คำตอบ boot', t.bootRecv],
      ['วาดหน้าแรกเสร็จ', t.render],
      ['ส่งคำขอข้อมูลหน้าอื่น (เบื้องหลัง)', t.prefetchSend],
      ['ได้ข้อมูลหน้าอื่น', t.prefetchRecv]
    ];
    var out = rows.map(function (r) { return r[0] + ': ' + ms(r[1]); });
    if (t.bootSend != null && t.bootRecv != null) out.push('boot ใช้เวลา: ' + ms(t.bootRecv - t.bootSend));
    var sv = typeof api.bootTiming === 'function' ? api.bootTiming() : null;
    out.push(sv ? 'เซิร์ฟเวอร์ (boot ล่าสุด): ตรวจตัวตน ' + ms(sv.authMs) + (sv.tokenCached ? ' (จำ token ไว้แล้ว)' : '') + ' • อ่านชีต ' + ms(sv.readMs) + (sv.reads != null ? ' (' + sv.reads + ' ครั้ง)' : '') +
      ' • ประกอบข้อมูล ' + ms(sv.buildMs) + ' • รวม ' + ms(sv.totalMs) + (sv.cacheHits != null ? ' • แคชโดน ' + sv.cacheHits + ' / ไม่โดน ' + (sv.cacheMisses != null ? sv.cacheMisses : '–') : '')
      : 'เซิร์ฟเวอร์ยังไม่ส่งเวลา' + (HOST.debug ? ' (รุ่นนี้ไม่มีช่อง timing)' : ' (เปิดด้วย ?debug=1 เพื่อขอเวลาจากเซิร์ฟเวอร์)'));
    if (PERF.info.prefetchServer) out.push('เซิร์ฟเวอร์ (หน้าอื่น): รวม ' + ms(PERF.info.prefetchServer.totalMs));
    if (PERF.info.prefetchMerged != null) out.push('เติมข้อมูลหน้าอื่น: ' + PERF.info.prefetchMerged + ' ช่อง' + (PERF.info.prefetchDropped ? ' (ทิ้ง: ข้อมูลเปลี่ยนระหว่างรอ)' : ''));
    // resource timing: LIFF SDK / ไฟล์ JS-CSS แต่ละตัว (เริ่ม→เสร็จ นับจากเปิดหน้า) และคำขอไปเซิร์ฟเวอร์ (/exec → googleusercontent)
    if (nav) out.push('DOMContentLoaded เสร็จ: ' + ms(nav.domContentLoadedEventEnd) + (nav.redirectEnd ? ' • redirect หน้า ' + ms(nav.redirectEnd - nav.redirectStart) : ''));
    try {
      performance.getEntriesByType('resource').forEach(function (r) {
        var u = String(r.name || ''), file = u.split('?')[0].split('/').pop();
        var isAsset = /\.(js|css)$/i.test(file), isApi = /script\.google(usercontent)?\.com/i.test(u);
        if (!isAsset && !isApi) return;
        var size = r.transferSize ? ' • ' + Math.round(r.transferSize / 1024) + ' KB' : '';
        out.push((isApi ? 'คำขอเซิร์ฟเวอร์ ' + (/usercontent/i.test(u) ? '(หลัง redirect)' : '(/exec)') : 'ไฟล์ ' + file) + ': ' + ms(r.startTime) + ' → ' + ms(r.responseEnd) + ' (' + ms(r.responseEnd - r.startTime) + size + ')');
      });
    } catch (e) { /* เบราว์เซอร์ไม่มี resource timing */ }
    out.push('รุ่นหน้าเว็บ: ' + APP_VER);
    return out;
  }
  function paintPerf() {
    var el = document.getElementById('perf-bar');
    if (!perfOpen) { if (el) el.remove(); return; }
    if (!el) { el = document.createElement('div'); el.id = 'perf-bar'; el.className = 'perf-bar'; el.setAttribute('role', 'status'); el.setAttribute('aria-label', 'เวลาเปิดแอป'); document.body.appendChild(el); }
    el.innerHTML = '<div class="pb-head"><b>เวลาเปิดแอป (นับจากเริ่มเปิดหน้า)</b><span class="pb-btns"><button type="button" class="btn sm primary" data-act="perf-copy">คัดลอก</button>' +
      '<button type="button" class="btn sm ghost" data-act="perf-close" aria-label="ปิดแถบเวลา">ปิด</button></span></div><pre class="pb-body">' + esc(perfLines().join('\n')) + '</pre>';
  }
  var MOCK = LIVE ? null : window.BadmintonLocalData;
  var SESSION_FALLBACK = MOCK ? MOCK.SESSION_ID : null;
  var NEW_LINE_ID = 'U-demo-new-0001'; // บัญชี LINE สมมติของผู้สมัครใหม่ (ระบบจริงได้จาก LIFF idToken ที่เซิร์ฟเวอร์ตรวจ)

  function loadSaved() {
    try { var s = JSON.parse(sessionStorage.getItem(STORE_STATE) || 'null'); return s && s.schema === 'bdm-proto-3' ? s : null; } catch (e) { return null; }
  }
  var params = parseHashParams();
  if (LIVE) { delete params.role; delete params.persona; delete params.stage; delete params.dev; delete params.preview; delete params.reset; delete params.ev; }
  if (params.reset === '1') {
    try { sessionStorage.removeItem(STORE_STATE); sessionStorage.removeItem(STORE_UI); } catch (e) { /* ignore */ }
    // ตัด reset=1 ออกจาก URL ทันที (แทนที่รายการประวัติเดิม) — ย้อนกลับ/ไปต่อ/รีเฟรชภายหลังต้องไม่ล้างข้อมูลทดสอบที่ทำไว้
    try {
      var h0 = location.hash || '', qi = h0.indexOf('?');
      var rest = qi === -1 ? [] : h0.slice(qi + 1).split('&').filter(function (kv) { return kv && kv.split('=')[0] !== 'reset'; });
      history.replaceState(history.state, '', location.pathname + location.search + (qi === -1 ? h0 : h0.slice(0, qi)) + (rest.length ? '?' + rest.join('&') : ''));
    } catch (e) { /* ignore */ }
  }
  var saved = LIVE ? null : loadSaved();
  var api = window.BadmintonApiAdapter.createAdapter(LIVE ? {
    levels: L,
    modules: { matching: window.BadmintonMatching || null, billing: window.BadmintonBilling || null },
    gas: HOST.gas
  } : {
    levels: L,
    modules: { matching: window.BadmintonMatching || null, billing: window.BadmintonBilling || null },
    snapshot: saved || null,
    initialState: saved ? null : MOCK.build(Date.now())
  });
  // สำหรับตัวจับภาพ/ตรวจ (tests/ui/capture.mjs) เท่านั้น: นับการบันทึกจริงใน AuditLog ของเซิร์ฟเวอร์ในหน่วยความจำ
  window.__bdmDev = { auditCount: function (action, memberId) { return api.devtools.auditCount(action, memberId); }, stageLog: null,
    // ตัวจับภาพ: จำนวนคำขอที่ส่งถึงเซิร์ฟเวอร์ต่อคำสั่ง (ตรวจกดซ้ำ = ส่งครั้งเดียว)
    callCount: function (action) { return api.devtools.calls().filter(function (r) { return r.action === action; }).length; },
    // R3-X: จำลองครบระยะเก็บรูปสลิป แล้วโหลดหน้าใหม่ (ตัวจับภาพเท่านั้น)
    expireSlips: function () { var n = api.devtools.expireSlips(); load({ silent: true }); return n; } };
  // ฉากทดสอบ (เช่น #/expenses?role=cashier&stage=bill-partial&reset=1) — เฉพาะสถานะใหม่จากข้อมูลสมมติ ไม่ทับสถานะที่บันทึกไว้
  if (LIVE) window.__bdmDev = null; // โหมดจริงไม่มีเครื่องมือตัวจับภาพ
  if (!LIVE && params.stage && !saved) window.__bdmDev.stageLog = api.devtools.stage(params.stage);
  // R4 (แผน 1B): Home + ประลองยุทธ — ต้นแบบเปิดเสมอ (ข้อมูลสมมติจาก MOCK.eventServer ในหน่วยความจำ ?ev=open|ko|done|none|first)
  // หน้าเว็บจริง (ขั้น 3): ต่อ homeView/eventView/eventAdminView ของเซิร์ฟเวอร์ผ่าน api.homePage/eventPage/eventCmd — ปิดได้ด้วย host eventUi:false
  // ต้นแบบ ?ev=server = ใช้เซิร์ฟเวอร์จริงในหน่วยความจำ (commands-event.js) แทนข้อมูลสมมติ
  var EVENT_UI = !LIVE || HOST.eventUi !== false;
  var EVS = !LIVE && MOCK && typeof MOCK.eventServer === 'function' ? MOCK.eventServer(Date.now(), params.ev || 'open') : null;
  if (params.ev === 'server') EVS = null;
  function saveState() { if (LIVE) return; try { sessionStorage.setItem(STORE_STATE, JSON.stringify(api.devtools.exportState())); } catch (e) { /* ignore */ } }

  // ---------- เส้นทาง ----------
  var ROLE_LABEL = { player: 'สมาชิก', organizer: 'ผู้จัด', admin: 'แอดมิน', cashier: 'คนเก็บเงิน', newcomer: 'ผู้ใช้ LINE ใหม่' };
  var ALL = ['player', 'organizer', 'admin', 'cashier'];
  var ROUTES = {
    // ไอคอน inline SVG (เส้น 24×24) — ไม่ใช้ฟอนต์ไอคอนภายนอก
    // R4: Home + ประลองยุทธ (EVENT_UI) — ลิงก์เดิม #/program ฯลฯ ใช้ได้ตามเดิม
    home: { label: 'Home', icon: 'M3 11.5 12 4l9 7.5M5.5 10v10h13V10M10 20v-5h4v5', roles: ALL },
    event: { label: 'ประลองยุทธ', icon: 'M8 4h8v5a4 4 0 0 1-8 0zM8 6H5a3 3 0 0 0 3 4M16 6h3a3 3 0 0 1-3 4M12 13v3M9 20h6M10 16h4v4h-4z', roles: ALL },
    program: { label: 'โปรแกรม', icon: 'M4 5h16v14H4zM12 5v14M4 9.5h3M17 9.5h3M4 14.5h3M17 14.5h3', roles: ALL },
    history: { label: 'เกมส์ย้อนหลัง', icon: 'M12 7v5l3 2M4 12a8 8 0 1 0 2.3-5.7M4 4v3h3', roles: ALL },
    matching: { label: 'จัดคู่', icon: 'M16 3h5v5M4 20 21 3M21 16v5h-5M15 15l6 6M4 4l5 5', roles: ['organizer'] },
    table: { label: 'คะแนน', icon: 'M5 20V11M12 20V4M19 20v-7M3 20h18', roles: ALL },
    expenses: { label: 'ค่าใช้จ่าย', icon: 'M3 7a2 2 0 0 1 2-2h13v4M3 7v11a2 2 0 0 0 2 2h15V9H5a2 2 0 0 1-2-2zM16 14.5h.01', roles: ALL },
    members: { label: 'ยืนยันระดับมือ', icon: 'M12 3l2.4 1.8 3-.2.9 2.9 2.5 1.7-1 2.8 1 2.8-2.5 1.7-.9 2.9-3-.2L12 21l-2.4-1.8-3 .2-.9-2.9-2.5-1.7 1-2.8-1-2.8 2.5-1.7.9-2.9 3 .2zM8.5 12l2.5 2.5 4.5-5', roles: ['organizer', 'admin'], hidden: true },
    register: { label: 'สมัครสมาชิก', icon: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 20a8 8 0 0 1 16 0', roles: ['newcomer', 'player', 'organizer', 'admin', 'cashier'], hidden: true },
    // R4-B (136): หน้าตั้งค่า — เข้าจากไอคอนเฟืองมุมขวาบนเท่านั้น (ทุกบทบาทที่สมัครแล้ว)
    settings: { label: 'ตั้งค่า', icon: 'GEAR', roles: ALL, hidden: true }
  };
  // ไอคอนเฟือง (เส้น 24×24 ชุดเดียวกับเมนู)
  var GEAR = 'M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2zM15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0z';
  ROUTES.settings.icon = GEAR;
  if (!EVENT_UI) { delete ROUTES.home; delete ROUTES.event; }
  // หน้าแรกเมื่อไม่มี hash = Home (X8) — ลิงก์เดิม #/program ฯลฯ ใช้ได้ตามเดิม
  var DEFAULT_ROUTE = EVENT_UI ? 'home' : 'program';
  // แท็บย่อยของประลองยุทธ (5 แท็บ ตามแผนผู้ใช้ข้อ 3)
  var EV_TABS = [['register', 'ลงทะเบียน'], ['teams', 'รายชื่อ'], ['schedule', 'ตาราง'], ['standings', 'คะแนน'], ['reward', 'Reward']];
  var EV_TAB_IDS = {}; EV_TABS.forEach(function (t) { EV_TAB_IDS[t[0]] = 1; });
  function icon(d, cls) { return '<svg class="' + (cls || 'ico') + '" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="' + d + '"/></svg>'; }
  var ICON = { plus: 'M12 5v14M5 12h14', minus: 'M5 12h14', dots: 'M12 5.5h.01M12 12h.01M12 18.5h.01', check: 'M5 12.5l4.5 4.5L19 7.5',
    edit: 'M4 20h4L19 9l-4-4L4 16zM13.5 6.5l4 4', trash: 'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v6M14 11v6', cup: 'M6 4h12l-1.5 16h-9zM6.5 9h11',
    undo: 'M9 14 4 9l5-5M4 9h10a6 6 0 0 1 0 12h-3', save: 'M5 4h11l3 3v13H5zM8 4v5h7V4M8 20v-6h8v6', shuffle: 'M16 3h5v5M4 20 21 3M21 16v5h-5M15 15l6 6M4 4l5 5' };
  /** ลูกแบด (inline SVG) สำหรับแสดงจำนวนลูกที่ใช้ */
  var SHUTTLE_SVG = '<svg class="sh-ico" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path class="sk" d="M7 3.5h10L14.6 15H9.4z"/><path class="rb" d="M10 3.5 11 15M14 3.5 13 15M7.6 8h8.8"/><path class="ck" d="M9.2 15h5.6v1.4a2.8 2.8 0 0 1-5.6 0z"/></svg>';
  // R3-P: ไอคอนหัวการ์ด (เส้น 24×24 ชุดเดียวกับเมนู) — ใช้ผ่าน cardHead()
  var HICON = { user: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 20a8 8 0 0 1 16 0', list: 'M9 6h11M9 12h11M9 18h11M4.5 6h.01M4.5 12h.01M4.5 18h.01',
    users: 'M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7zM2.5 20a6.5 6.5 0 0 1 13 0M16 4.3a3.5 3.5 0 0 1 0 6.4M17.5 14.2a6.5 6.5 0 0 1 4 5.8',
    play: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM10 8.5l5.5 3.5-5.5 3.5z', arrived: 'M10 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM3 20a7 7 0 0 1 11-5.7M15 18l2 2 4-4.5',
    shield: 'M12 3l7 3v5c0 4.5-3 8.2-7 10-4-1.8-7-5.5-7-10V6z', swap: 'M7 7h11M15 4l3 3-3 3M17 17H6M9 14l-3 3 3 3',
    sliders: 'M4 6h9M17 6h3M4 12h3M11 12h9M4 18h11M19 18h1M15 4v4M9 10v4M17 16v4', bill: 'M6 3h12v18l-3-2-3 2-3-2-3 2zM9 8h6M9 12h6M9 16h3',
    calendar: 'M5 5h14v15H5zM5 10h14M9 3v4M15 3v4M9 14h.01M12 14h.01M15 14h.01',
    search: 'M10.5 17a6.5 6.5 0 1 0 0-13 6.5 6.5 0 0 0 0 13zM15.5 15.5 20 20' };
  /** หัวการ์ด: ไอคอน + หัวข้อ + ส่วนขวา (ถ้ามี) — tag = h2/h3, path = ชื่อใน HICON หรือ path ตรง หรือ 'shuttle' */
  function cardHead(id, path, title, extra, tag, cls) {
    var g = path === 'shuttle' ? SHUTTLE_SVG : icon(HICON[path] || path);
    tag = tag || 'h2';
    return '<div class="card-head' + (cls ? ' ' + cls : '') + '"><span class="ch-ico" aria-hidden="true">' + g + '</span><' + tag + (id ? ' id="' + id + '"' : '') + '>' + title + '</' + tag + '>' + (extra || '') + '</div>';
  }
  // R3-L แท็บย่อยหน้าค่าใช้จ่าย (คนเก็บเงิน): [id, ชื่อ, ไอคอน] — ลูกแบดใช้ SHUTTLE_SVG
  var CTABS = [['settings', 'ตั้งค่า', 'M4 6h9M17 6h3M4 12h3M11 12h9M4 18h11M19 18h1M15 4v4M9 10v4M17 16v4'],
    ['drinks', 'เครื่องดื่ม', ICON.cup], ['shuttle', 'บันทึกลูกแบด', ''], ['bill', 'เช็คบิล', 'M6 3h12v18l-3-2-3 2-3-2-3 2zM9 8h6M9 12h6M9 16h3']];
  var CTAB_IDS = {}; CTABS.forEach(function (t) { CTAB_IDS[t[0]] = t[2] || true; });
  var STATUS = {
    // (161) resting แสดงเป็น "เลิกตีแล้ว" (ไม่มีคำว่า "พัก" ในหน้าจอแล้ว)
    ready: ['พร้อมเล่น', 'b-ready'], resting: ['เลิกตีแล้ว', 'b-rest'], playing: ['กำลังเล่น', 'b-play'],
    called: ['เรียกลงสนามแล้ว', 'b-reserved'], registered: ['ลงชื่อแล้ว ยังไม่มา', 'b-muted'], left: ['กลับบ้านแล้ว', 'b-muted']
  };
  var COND_LABEL = window.BadmintonApiAdapter.COND_LABEL;
  var SLOT = ['A1', 'A2', 'B1', 'B2'];
  // ปุ่มผลบนจอผู้จัด: ชื่อทีมจริงแทน "ทีม A/B" (R3-3) — สร้างใน activeSection
  var PAIR_TYPES = [['', 'ไม่กำหนด'], ['WD', 'หญิงคู่'], ['MD', 'ชายคู่'], ['XD', 'คู่ผสม']];

  var savedUi = {};
  try { savedUi = JSON.parse(sessionStorage.getItem(STORE_UI) || '{}') || {}; } catch (e) { savedUi = {}; }
  var ui = {
    // โหมดจริง: บทบาทเริ่มเป็นสมาชิก แล้วตั้งตามเซิร์ฟเวอร์ทุกครั้งที่โหลด (sessionView) — ไม่อ่านค่าที่จำไว้
    role: LIVE ? 'player' : savedUi.role || 'player', persona: LIVE ? null : savedUi.persona || 'M012',
    route: 'program', view: null, page: {}, loading: true, refreshing: false, pageError: null, banner: null,
    pending: {}, preview: '', devOpen: false, confirm: null, updatedAt: null,
    prog: { filter: 'all', q: '', open: {} },
    hist: { date: null },
    // R3-2 กล่องจัดโปรแกรม: เลือกผู้เล่น 4 ช่อง / ขั้นต่ำ / รูปแบบคู่ / เงื่อนไข — ทุกช่อง "ไม่กำหนด" ได้
    mt: { slots: ['', '', '', ''], minLevel: '', pairType: '', format: '', count: 1, plan: null, check: null, waivedThisRound: false,
      showSuggest: false, court: {}, repl: {}, refill: {}, prefsFor: '', pfilter: 'ready', edit: null, dedit: null },
    animate: true, flash: null,
    tb: { tab: 'board', scope: 'all', level: '', sort: { key: 'points', dir: 'desc' }, page: 1, gsort: { key: 'endedAt', dir: 'desc' }, other: '' },
    prefsForm: null, prefsLoadedFor: null,
    // R3-F คนเก็บเงิน: menu = เกมที่เปิดเมนู ⋮, shEdit = เกมที่กด "แก้ไข" หลังยืนยันแล้ว, dedit = รายการเครื่องดื่มที่กำลังแก้
    // R3-L: tab = แท็บย่อยที่เลือก (จำใน sessionStorage), drinkQty = จำนวนเครื่องดื่ม, billMember/billQ/billF = เลือก/ค้นหา/กรองบิลรายคน
    cash: { drinkMember: '', drinkItem: '', drinkQty: '1', drErr: '', price: null, menu: null, shEdit: {}, dedit: null, newItem: '', newPrice: '', adj: null,
      tab: CTAB_IDS[savedUi.cashTab] ? savedUi.cashTab : 'shuttle', billMember: '', billQ: '', billF: '' }, slipScenario: 'ok',
    // R3-X: รูปสลิปที่เลือกต่อบิล { file, url } และรหัสไฟล์ที่อัปโหลดสำเร็จแล้ว { file, ref } (ลองส่งใหม่ไม่อัปโหลดซ้ำ) — หน่วยความจำเท่านั้น
    slipPick: {}, slipUp: {}, slipView: null,
    reg: { nickname: '', declaredLevel: '', mixedType: '', phone: '', memberType: 'member', errors: {} }, lvPick: {},
    // จัดการบทบาท (แอดมิน): ค้นหา / ตัวกรอง / ข้อความหลังมอบหรือถอนสำเร็จ — หน่วยความจำเท่านั้น
    roleQ: '', roleF: 'all', roleNote: '', medit: null, // R3-AH: ค่าเริ่มแสดงสมาชิกทั้งหมด; medit = หน้าต่างแก้ของคนหนึ่ง (หน่วยความจำเท่านั้น)
    // R3-AD แขก (ผู้จัด): ฟอร์มเพิ่มแขกหน้างาน / แขก LINE ที่สมัครแล้ว + ระดับที่เลือกตอนกด "มาแล้ว" (arrLv) — หน่วยความจำเท่านั้น
    guest: { open: false, mode: 'new', nickname: '', level: '', pick: '', pickLevel: '', err: '', dup: null }, arrLv: {},
    // R3-AF: ฟอร์มเปิดรอบ (แอดมิน) / รอบที่เพิ่งปิดในแอปนี้ (เปิดกลับได้) / ข้อความหลังเปิดรอบ / ผู้จัดเลือกคนที่ยังไม่ลงชื่อ — หน่วยความจำเท่านั้น
    ses: { date: '', courts: '4', note: '', err: '', reopen: null }, sesNote: '', arrPick: '', arrPickLv: '',
    // R4: ประลองยุทธ (ค่าหน้าจอในหน่วยความจำเท่านั้น — ร่าง Event เก็บที่เซิร์ฟเวอร์ ไม่ใช้ localStorage)
    ev: { season: '', tab: 'register', div: '', form: '', step: 1, inv: '', mine: false, phase: '', lstat: 'all', swapPick: null, undo: {}, apply: null, reason: {}, imgFail: {}, panel: '' },
    // R4 แชท 22: หน้าตรวจทาน/ยืนยันของผู้จัด (ติ๊กยืนยัน, ลำดับที่ผู้จัดเรียงเอง, ทีมที่เปิดแผงถอนตัว, ข้อความเตือนในช่อง)
    evx: { closeAck: false, cancelAck: false, reopenAck: false, wd: '', ms: {}, err: {}, celebrate: '', celebrateAt: 0, seen: {} },
    evf: null, annf: null, moreOpen: false,
    // R4-B: ฟอร์มแก้ชื่อ/เบอร์ของตนเอง (หน่วยความจำเท่านั้น) / หน้าระดับมือของแอดมิน: '' = รายชื่อ+บทบาท, 'levels' = รายการรอยืนยัน
    // lvEdit = แถวที่เปิดเลือกระดับอื่น { id, pick } • lvGone = แถวที่ยืนยันสำเร็จแล้ว (เล่นแอนิเมชันออกก่อนรายการใหม่มาถึง)
    prof: null, mview: '', lvEdit: null, lvGone: {}, lvQ: '', lvShowConfirmed: false
  };
  if (params.role && ROLE_LABEL[params.role]) ui.role = params.role;
  if (params.persona) ui.persona = params.persona;
  if (params.preview) ui.preview = params.preview;
  if (params.dev === '1') ui.devOpen = true;
  applyHashParams(params);
  // R3-L: เปิดแท็บย่อยของหน้าค่าใช้จ่ายตรง ๆ ตอนเปิดแอป (ลิงก์/ตัวจับภาพ) เช่น #/expenses?role=cashier&ctab=bill
  // ใช้เฉพาะตอนเริ่ม — ย้อนกลับ/สลับหน้าภายหลังใช้แท็บที่ผู้ใช้เลือกล่าสุด (state ของหน้า)
  if (CTAB_IDS[params.ctab]) ui.cash.tab = params.ctab;
  // R3-AB (ผู้ใช้สั่ง: ข้อมูลอยู่บน Google ชีตเท่านั้น): โหมดจริงจำได้แค่แท็บย่อยที่เลือก (ค่าหน้าจอ) — ไม่มีบทบาท/ตัวตน/ข้อมูลก๊วนในเครื่อง
  function saveUi() { try { sessionStorage.setItem(STORE_UI, JSON.stringify(LIVE ? { cashTab: ui.cash.tab } : { role: ui.role, persona: ui.persona, cashTab: ui.cash.tab })); } catch (e) { /* ignore */ } }

  function parseHashParams() {
    var h = location.hash || '', q = h.indexOf('?') === -1 ? '' : h.slice(h.indexOf('?') + 1), out = {};
    q.split('&').forEach(function (kv) { if (!kv) return; var p = kv.split('='); out[decodeURIComponent(p[0])] = decodeURIComponent(p[1] || ''); });
    return out;
  }
  /** สถานะที่อยู่ใน URL เพื่อให้ปุ่มย้อนกลับของเบราว์เซอร์/LINE ใช้ได้ */
  function applyHashParams(p) {
    ui.tb.tab = p.tab === 'mine' ? 'mine' : 'board';
    if (p.sort) { var s = p.sort.split('.'); ui.tb.sort = { key: s[0], dir: s[1] === 'asc' ? 'asc' : 'desc' }; }
    ui.hist.date = /^\d{4}-\d{2}-\d{2}$/.test(p.date || '') ? p.date : null;
    // R4-B: #/members?view=levels = รายการรอยืนยันระดับมือ (ทางเข้าจากหน้าตั้งค่า) — ปุ่มย้อนกลับใช้ได้
    ui.mview = routeFromHash() === 'members' && p.view === 'levels' ? 'levels' : '';
    // R4: สถานะหน้าประลองยุทธอยู่ใน URL (ปุ่มย้อนกลับของ LINE/เบราว์เซอร์ใช้ได้)
    if (ROUTES.event && routeFromHash() === 'event') {
      var ns = p.season || '';
      if (ns !== ui.ev.season) { ui.ev.apply = null; ui.ev.swapPick = null; ui.ev.phase = ''; }
      ui.ev.season = ns; ui.ev.tab = EV_TAB_IDS[p.tab] ? p.tab : 'register'; ui.ev.div = p.div || '';
      ui.ev.form = p.form || ''; ui.ev.step = +p.step >= 1 && +p.step <= 3 ? +p.step : 1; ui.ev.inv = p.inv || '';
      // แชท 22: หน้าตรวจทานของผู้จัดอยู่ใน URL (ปุ่มย้อนกลับ = ออกจากหน้าตรวจทาน) — เปลี่ยนหน้าแล้วล้างติ๊กยืนยัน/ข้อความเตือน
      var np = /^(close|cancel|reopen)$/.test(p.panel || '') ? p.panel : '';
      if (np !== ui.ev.panel) { ui.evx.closeAck = false; ui.evx.cancelAck = false; ui.evx.reopenAck = false; ui.evx.err = {}; }
      ui.ev.panel = np;
      if (ui.ev.inv) ui.ev.tab = 'register';
      if (!ui.ev.form) ui.evf = null;
    }
  }
  function routeFromHash() { var r = (location.hash || '').replace(/^#\/?/, '').split('?')[0]; return ROUTES[r] ? r : DEFAULT_ROUTE; }
  function go(route, extra) {
    var q = [];
    Object.keys(extra || {}).forEach(function (k) { if (extra[k] != null && extra[k] !== '') q.push(k + '=' + encodeURIComponent(extra[k])); });
    location.hash = '#/' + route + (q.length ? '?' + q.join('&') : '');
  }
  function sid() { return ui.view ? ui.view.session.sessionId : SESSION_FALLBACK; }
  /** ส่งแค่ตัวตน — บทบาท/ขอบเขตรอบ เซิร์ฟเวอร์อ่านจาก Roles เอง (ไม่เชื่อหน้าจอ) */
  function actor() {
    // โหมดจริง: ตัวตนส่งเป็น idToken LIFF โดย adapter; memberId ที่นี่ใช้ประกอบหน้าจอเท่านั้น (เซิร์ฟเวอร์ไม่เชื่อ)
    if (LIVE) return ui.view && ui.view.actor ? { memberId: ui.view.actor.memberId } : {};
    if (ui.role === 'newcomer') return { lineUserId: NEW_LINE_ID };
    if (ui.role === 'player') return { memberId: ui.persona };
    return { memberId: { organizer: 'M002', admin: 'M001', cashier: 'M003' }[ui.role] };
  }
  function myId() { return ui.view && ui.view.actor ? ui.view.actor.memberId : actor().memberId; }

  // ---------- ตัวช่วยแสดงผล ----------
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  var timeFmt = new Intl.DateTimeFormat('th-TH', { timeZone: 'Asia/Bangkok', hour: '2-digit', minute: '2-digit', hour12: false });
  var dayFmt = new Intl.DateTimeFormat('th-TH', { timeZone: 'Asia/Bangkok', weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
  var dayShort = new Intl.DateTimeFormat('th-TH', { timeZone: 'Asia/Bangkok', day: 'numeric', month: 'short' });
  function hhmm(ms) { return ms ? timeFmt.format(new Date(ms)) + ' น.' : '—'; }
  function keyToDate(k) { return new Date(k + 'T12:00:00+07:00'); }
  function thaiDay(k) { return dayFmt.format(keyToDate(k)); }
  function bkkKey(ms) { return new Date(ms + 7 * 3600000).toISOString().slice(0, 10); }
  function baht(s) {
    if (typeof s !== 'number') return '—';
    var neg = s < 0, a = Math.abs(s), b = Math.floor(a / 100), st = a % 100;
    return (neg ? '-' : '') + b.toLocaleString('th-TH') + '.' + (st < 10 ? '0' : '') + st + ' บาท';
  }
  function memberMap() { var m = {}; (ui.view ? ui.view.members : []).forEach(function (x) { m[x.memberId] = x; }); return m; }
  /**
   * ชื่อซ้ำ (dupName): แยกคนด้วยระดับมือ ถ้าระดับซ้ำกันอีกใช้ "คนที่ N" — ไม่แสดงรหัสภายใน (M0xx) บนจอผู้ใช้
   * byLevel = ใช้ระดับแยกได้ (หน้าที่แสดงระดับอยู่แล้วไม่ต้องต่อท้ายซ้ำ)
   */
  var dupCache = { view: null, tags: {} };
  function dupInfo(id) {
    if (!ui.view) return null;
    if (dupCache.view !== ui.view) {
      var groups = {}, tags = {};
      ui.view.members.forEach(function (m) { if (m.dupName) (groups[m.nickname] = groups[m.nickname] || []).push(m); });
      Object.keys(groups).forEach(function (k) {
        var g = groups[k].slice().sort(function (a, b) { return a.memberId < b.memberId ? -1 : 1; }), lv = {};
        g.forEach(function (m) { lv[m.level || '?'] = (lv[m.level || '?'] || 0) + 1; });
        g.forEach(function (m, i) { tags[m.memberId] = m.level && lv[m.level] === 1 ? { text: 'ระดับ ' + m.level, byLevel: true } : { text: 'คนที่ ' + (i + 1), byLevel: false }; });
      });
      dupCache = { view: ui.view, tags: tags };
    }
    return dupCache.tags[id] || null;
  }
  /** R3-Z: เทียบชื่อเล่นแบบเดียวกับเซิร์ฟเวอร์ — ตัดหัวท้าย รวมช่องว่างซ้อน ไม่สนตัวพิมพ์ (NFC) */
  function normNick(s) { s = String(s || ''); if (s.normalize) s = s.normalize('NFC'); return s.trim().replace(/\s+/g, ' ').toLowerCase(); }
  /** เบอร์มือถือ: ตัดช่องว่าง/ขีด/จุด/วงเล็บ แล้วแปลง +66 / 66 (ตามด้วย 9 หลัก หรือ 0 + 9 หลัก) → 0xxxxxxxxx (เซิร์ฟเวอร์ตรวจ /^0[689]\d{8}$/ ซ้ำ) */
  function normPhone(s) {
    var d = String(s == null ? '' : s).replace(/[\s\-.()]/g, '');
    var m = /^\+?66(0?)(\d{9})$/.exec(d);
    return m ? '0' + m[2] : d;
  }
  function plainName(id) { var m = memberMap()[id], t = m && m.dupName ? dupInfo(id) : null; return m ? m.nickname + (t ? ' (' + t.text + ')' : '') : id; }
  function nm(id) {
    if (!id) return '<span class="vacant">ว่าง • รอหาคนแทน</span>';
    var m = memberMap()[id];
    if (!m) return esc(id);
    var t = m.dupName ? dupInfo(id) : null;
    return '<span class="nm">' + esc(m.nickname) + '</span>' + (t ? ' <span class="mid">(' + esc(t.text) + ')</span>' : '') + (isGuest(m) ? ' ' + GUEST_TAG : '');
  }
  /** R3-AD: แขก (sessionInfo.members[].memberType) — ป้ายเล็กต่อท้ายชื่อทุกที่ (รายชื่อ/โปรแกรม/คิว) */
  var GUEST_TAG = '<span class="gtag" title="แขก (คนนอกที่มาเล่น)">แขก</span>';
  function isGuest(m) { return !!m && m.memberType === 'guest'; }
  function lv(code) { if (!code) return '<span class="lv">?</span>'; return '<span class="lv lv-' + esc(code.replace(/[+-]/g, '')) + '" title="ระดับมือ ' + esc(code) + '">' + esc(code) + '</span>'; }
  function badge(text, cls) { return '<span class="badge ' + cls + '">' + esc(text) + '</span>'; }
  function statusBadge(st, restPending) {
    if (restPending) return badge('เลิกหลังเกมนี้', 'b-rest'); // (161)
    var s = STATUS[st] || [st, 'b-muted']; return badge(s[0], s[1]);
  }
  function can(a) { return !!(ui.view && ui.view.permissions && ui.view.permissions[a]); }
  function btn(label, act, o) {
    o = o || {};
    var key = o.key || act, busy = !!ui.pending[key], attrs = ' data-act="' + esc(act) + '"';
    if (readOnly() && CMD_ACTS[act]) { o = Object.assign({}, o, { disabled: true, title: o.title || 'เชื่อม LINE ไม่สำเร็จ • ดูได้อย่างเดียว' }); attrs += ' data-ro="1"'; } // QA-66
    Object.keys(o.data || {}).forEach(function (k) { attrs += ' data-' + k + '="' + esc(o.data[k]) + '"'; });
    return '<button type="button" class="btn ' + (o.cls || '') + '"' + attrs + (o.disabled || busy ? ' disabled' : '') +
      (busy ? ' aria-busy="true" data-busy="' + esc(ui.pending[key] === 'sync' ? 'กำลังอัปเดต…' : o.busyText || 'กำลังบันทึก…') + '"' : '') +
      (o.title ? ' title="' + esc(o.title) + '"' : '') + (o.aria ? ' aria-label="' + esc(o.aria) + '"' : '') +
      (o.describedby ? ' aria-describedby="' + esc(o.describedby) + '"' : '') + (o.pressed != null ? ' aria-pressed="' + !!o.pressed + '"' : '') + '>' + (o.html ? label : esc(label)) + '</button>';
  }
  function opt(v, label, sel, dis) { return '<option value="' + esc(v) + '"' + (sel ? ' selected' : '') + (dis ? ' disabled' : '') + '>' + esc(label) + '</option>'; }
  function seg(model, items, cur) {
    return '<div class="seg" role="group">' + items.map(function (it) {
      return '<button type="button" data-act="set" data-k="' + model + '" data-v="' + esc(it[0]) + '" aria-pressed="' + (cur === it[0]) + '">' + esc(it[1]) + '</button>';
    }).join('') + '</div>';
  }

  // ---------- โหลดข้อมูล ----------
  var loadSeq = 0;
  function pageRequest(a) {
    var r = ui.route;
    if (r === 'program') return { program: api.pages.program(a) };
    if (r === 'history') return { history: api.pages.history(a, { dateBkk: ui.hist.date }) };
    if (r === 'matching') {
      var o = { matching: api.pages.matching(a) };
      if (ui.mt.prefsFor) o.prefs = api.prefsView(a, { memberId: ui.mt.prefsFor });
      return o;
    }
    if (r === 'table') {
      var t = { table: api.pages.table(a, { scope: ui.tb.scope, otherId: ui.tb.other || null }) };
      return t;
    }
    if (r === 'expenses') return { exp: api.pages.expenses(a) };
    if (r === 'members') {
      // (146) หน้ายืนยันระดับมือ (ผู้จัดเสมอ / แอดมินที่ ?view=levels) ขอรายชื่อที่ยืนยันแล้วด้วย เพื่อแก้ระดับได้ทุกเมื่อ
      var mo = { members: api.pages.members(a, { includeConfirmed: ui.lvShowConfirmed && (ui.mview === 'levels' || ui.role !== 'admin') }) };
      // จัดการบทบาท: แอดมินเท่านั้น (เซิร์ฟเวอร์ตรวจสิทธิ์ role.grant ซ้ำ) — ผู้จัดไม่ขอข้อมูลนี้
      if (ui.role === 'admin' && typeof api.roleAdminView === 'function') mo.roles = api.roleAdminView(a);
      return mo;
    }
    if (r === 'register') return { register: api.pages.register(a) };
    // R4-B: หน้าตั้งค่า = myProfile ของตนเองเท่านั้น (จำนวนคนรอยืนยันระดับนับจากรายชื่อสาธารณะใน sessionInfo — ไม่ขอเพิ่ม)
    // R4-D (145): เงื่อนไขการเล่นของฉันย้ายจากหน้าคะแนนมาหน้าตั้งค่า — prefsView ของตนเอง ขอเมื่อกด "แก้ไขเงื่อนไขการเล่น" เท่านั้น (เหมือนเดิม)
    if (r === 'settings') { var so = { profile: api.pages.register(a) }; if (ui.prefsLoadedFor === a.memberId) so.prefs = api.prefsView(a, {}); return so; }
    if (r === 'home') return { home: evApi.home(a, moreFor('home')) };
    if (r === 'event') return { event: evApi.event(a, { eventId: (ui.ev.form && ui.ev.form !== 'new' ? ui.ev.form : ui.ev.season) || null, divisionId: ui.ev.div || null, inv: ui.ev.inv || null }, moreFor('event')) };
    return {};
  }
  /** ข้อมูลรอบ + ตัวตนจากเซิร์ฟเวอร์ → view ของหน้าจอ (ป้ายสิทธิ์ใช้ซ่อนปุ่มเท่านั้น เซิร์ฟเวอร์ตรวจซ้ำทุกคำสั่ง) */
  /** โหมดจริง: บทบาทหลักจากเซิร์ฟเวอร์ (1 คน 1 บทบาท — decisions) ใช้ซ่อน/แสดงเมนูเท่านั้น */
  function liveRole(actorInfo) {
    var roles = actorInfo && actorInfo.roles || [];
    return ['organizer', 'cashier', 'admin'].filter(function (r) { return roles.indexOf(r) !== -1; })[0] || 'player';
  }
  function newcomerView() {
    return { ok: true, data: { session: { sessionId: SESSION_FALLBACK, label: '' }, members: [], actor: null, menus: [], permissions: {}, now: Date.now() } };
  }
  /** QA-64: ผลของการโหลดที่ถูกแทนแล้ว (มีการโหลดที่ใหม่กว่า เช่นบัญชีเปลี่ยน/สลับหน้าเร็ว) — ห้ามแก้ state ใด ๆ */
  var STALE = { ok: false, code: 'STALE_LOAD', stale: true };
  /** R3-AG: boot แรกสำเร็จแล้วหรือยัง / ตัวเลือกของคำขอข้อมูลหน้าอื่นเบื้องหลังที่รอส่งหลังวาดหน้าแรก */
  // prefetchP = คำขอข้อมูลหน้าอื่นที่กำลังมา (ตั้งตั้งแต่ตอนนัดส่ง) — สลับหน้าระหว่างรอ = รอผลนี้ ไม่ยิงซ้ำ
  var firstBootOk = false, prefetchNext = null, prefetchP = null;
  function runPrefetch(po) {
    if (!LIVE || authStopped() || bootError || readOnly() || ui.role === 'newcomer' || typeof api.prefetchBoot !== 'function') return Promise.resolve(null);
    PERF.mark('prefetchSend');
    return api.prefetchBoot(actor(), po).then(function (r) {
      PERF.mark('prefetchRecv');
      PERF.note('prefetchMerged', r && r.merged != null ? r.merged : 0);
      if (r && r.dropped) PERF.note('prefetchDropped', true);
      if (r && r.timing) PERF.note('prefetchServer', r.timing);
      paintPerf();
      return r;
    }, function () { return null; });
  }
  function schedulePrefetch(po) {
    // รอ liff.init ก่อน (หน้าแรกอาจขึ้นจาก token ในแท็บ): บัญชีเปลี่ยน = adapter ล้างผลแล้ว ไม่ส่ง / init ล้มเหลว = ไม่ส่ง (ดูได้อย่างเดียว)
    var ready = HOST.ready && typeof HOST.ready.then === 'function' ? HOST.ready : Promise.resolve();
    var p = ready.then(function () { return new Promise(function (resolve) { setTimeout(function () { resolve(runPrefetch(po)); }, 0); }); }, function () { return null; });
    prefetchP = p;
    p.then(function () { if (prefetchP === p) prefetchP = null; });
  }
  /** ตัวเลือก boot ของหน้าปัจจุบัน — ใช้ทั้ง boot และ refresh ที่ขอมากับคำสั่ง (แชท 24) */
  function bootOptsNow() {
    var o = { route: ui.route === 'settings' ? 'register' : ui.route, dateBkk: ui.route === 'history' ? ui.hist.date : null, scope: ui.route === 'table' ? ui.tb.scope : null, otherId: ui.route === 'table' ? ui.tb.other || null : null };
    // R4: หน้าประลองยุทธขอ Season ที่เลือก + คำเชิญจากลิงก์ในคำขอเดียว (ไม่ระบุ = รายการปัจจุบัน)
    if (ui.route === 'event') { var evq = (ui.ev.form && ui.ev.form !== 'new' ? ui.ev.form : ui.ev.season) || null; if (evq) o.eventId = evq; if (ui.ev.inv) o.inv = ui.ev.inv; }
    return o;
  }
  // แชท 24: คำสั่งขอข้อมูลหน้าปัจจุบันกลับมาในคำตอบเดียว (contracts "แชท 24" ข้อ 2) — ไม่ต้อง boot ซ้ำหลังกด
  if (LIVE && typeof api.setRefreshOpts === 'function') api.setRefreshOpts(function () { return ui.role === 'newcomer' ? null : bootOptsNow(); });
  function sessionView(a, seq, useCache, lite) {
    if (LIVE) {
      // R3-AB: มุมมองรวม boot = 1 คำขอ (sessionInfo + มุมมองของหน้านี้) — pageRequest ด้านล่างได้ผลจากหน่วยความจำของ adapter ไม่ยิงซ้ำ
      // R3-AC: สลับหน้า/ตัวกรอง (useCache) และผล boot+prefetch ยังใช้ได้ → sessionInfo จากหน่วยความจำ (0 คำขอ); อัปเดตเงียบ/ลองใหม่/หลังคำสั่ง = boot ใหม่เสมอ
      // R4-B: หน้าตั้งค่าใช้ myProfile ชุดเดียวกับหน้า register (เซิร์ฟเวอร์ส่งในคำขอ boot เดียว)
      var bootOpts = bootOptsNow();
      // (101) อัปเดตเงียบทุก 20 วิ = ขอแค่หน้าปัจจุบัน (ไม่ขอ prefetch — ลดข้อมูลบนเน็ตมือถือ) adapter อัปเดตเฉพาะช่องของหน้านั้นใน map เดิม
      if (lite) bootOpts.prefetch = false;
      var cached = useCache === 'stale' || useCache === 'refresh' || (!!useCache && typeof api.hasPreload === 'function' && api.hasPreload()); // แชท 24: 'stale' = ข้อมูลเดิมในหน่วยความจำ (ไม่ยิงคำขอ)
      // R3-AG: เปิดแอปครั้งแรก = ขอเฉพาะหน้าปัจจุบัน (เล็ก/เร็ว) → วาดทันที แล้วขอข้อมูลหน้าอื่นเบื้องหลัง 1 ครั้ง (load เรียกหลังวาด)
      var first = !cached && !firstBootOk && typeof api.boot === 'function';
      // คำตัดสิน (118): ค่าเริ่มในหน้าเว็บจริง (live-boot ตั้ง HOST.splitBoot; ปิดด้วย ?split=0 / config bootSplit:false)
      if (first && !lite && typeof api.prefetchBoot === 'function' && HOST.splitBoot === true) { bootOpts.prefetch = false; prefetchNext = Object.assign({}, bootOpts); delete prefetchNext.prefetch; }
      if (first) PERF.mark('bootSend');
      return (cached ? api.session(a) : typeof api.boot === 'function' ? api.boot(a, bootOpts) : api.session(a)).then(function (res) {
        if (first) { PERF.mark('bootRecv'); if (res && res.ok) firstBootOk = true; }
        // QA-64 (คำตัดสิน 72): คำตอบของ token/บัญชีเก่าที่มาช้ากว่า → ทิ้งก่อนแตะ ui.role / ui.page / ui.route
        if (seq != null && seq !== loadSeq) return STALE;
        if (res && res.stale) return STALE;
        // NOT_REGISTERED = token ผ่านแต่ยังไม่สมัคร → หน้าสมัคร (เซิร์ฟเวอร์ตรวจ token ซ้ำตอนสมัคร)
        // UNAUTHENTICATED = token เสีย/หมดอายุ/ระบบตั้งค่าไม่ครบ/ถูกระงับ → liff-auth ล็อกอินใหม่ (adapter แจ้งแล้ว) + ข้อความไทย
        if (!res.ok && res.code === 'UNAUTHENTICATED') {
          if (HOST.isLeaving && HOST.isLeaving()) return { ok: false, code: 'LOGIN_REDIRECT', message: 'กำลังพาไปล็อกอิน LINE…' };
          return { ok: false, code: 'UNAUTHENTICATED', message: 'ยืนยันตัวตนกับ LINE ไม่สำเร็จ ถ้ามีปุ่ม "ล็อกอินใหม่" ด้านบนให้กดเพื่อลองอีกครั้ง หรือปิดหน้านี้แล้วเปิดใหม่จากลิงก์ในกลุ่ม LINE (ถ้ายังไม่ได้ แจ้งผู้ดูแลก๊วน)' };
        }
        if (!res.ok && res.code === 'NOT_REGISTERED') {
          if (ui.role !== 'newcomer') { ui.role = 'newcomer'; if (ui.route !== 'register') { ui.route = 'register'; try { history.replaceState(history.state, '', '#/register'); } catch (e) { /* ignore */ } } }
          return newcomerView();
        }
        if (!res.ok) return res;
        var d = res.data, ss = d.session || {};
        var role = liveRole(d.actor);
        if (ui.role !== role) { ui.role = role; ui.page = {}; }
        return { ok: true, data: { session: { sessionId: d.sessionId || ss.sessionId, label: ss.label != null ? ss.label : d.label, billsFrozenAt: ss.billsFrozenAt || d.billsFrozenAt || null,
          version: ss.version != null ? ss.version : null, cashier: ss.cashier || null, date: ss.date || null, status: ss.status || null }, lastClosed: d.lastClosedSession || null, members: d.members, actor: d.actor, me: d.me,
          menus: d.menus, mrc: mrcOf(d), permissions: api.hints(d.actor), now: d.now || Date.now() } };
      });
    }
    if (ui.role === 'newcomer') {
      return Promise.resolve({ ok: true, data: { session: { sessionId: SESSION_FALLBACK, label: '' }, members: [], actor: null, menus: [], permissions: {}, now: Date.now() } });
    }
    return api.session(a).then(function (res) {
      if (!res.ok) return res;
      var d = res.data;
      // เซิร์ฟเวอร์ส่งข้อมูลรอบใน d.session (version, cashier — R3-M Q14); รูปแบบเดิมอยู่ที่ระดับบนสุด
      var ss = d.session || {};
      return { ok: true, data: { session: { sessionId: d.sessionId || ss.sessionId, label: ss.label != null ? ss.label : d.label, billsFrozenAt: ss.billsFrozenAt || d.billsFrozenAt || null,
        version: ss.version != null ? ss.version : null, cashier: ss.cashier || null, date: ss.date || null, status: ss.status || null }, lastClosed: d.lastClosedSession || null, members: d.members, actor: d.actor, me: d.me,
        menus: d.menus, mrc: mrcOf(d), permissions: api.hints(d.actor), now: d.now } };
    });
  }
  /** แชท 23 (147-3): จำนวนคำขอจัดคู่รออนุมัติจาก sessionInfo — ไม่มีคีย์ (ไม่ใช่ผู้จัดของรอบ/เซิร์ฟเวอร์รุ่นเก่า) = null */
  function mrcOf(d) { return d && Object.prototype.hasOwnProperty.call(d, 'matchRequestCount') ? (+d.matchRequestCount || 0) : null; }
  function load(opt2) {
    opt2 = opt2 || {};
    // R3-AA: LIFF เริ่มไม่สำเร็จแล้ว → ไม่เรียกเซิร์ฟเวอร์ (ไม่มี token) คงข้อความ + ปุ่ม "ลองใหม่" ไว้
    // QA-66: ดูได้อย่างเดียว (ข้อมูลขึ้นแล้ว) → คงข้อมูลเดิม ไม่ยิงคำขอ (ไม่วน)
    if (bootError) { ui.loading = false; ui.refreshing = false; if (!readOnly()) ui.pageError = bootError; render(); return Promise.resolve(); }
    // แชท 24: คำสั่งที่เพิ่งส่งได้ข้อมูลหน้าปัจจุบันกลับมาแล้ว (refresh) → อ่านซ้ำจากหน่วยความจำ ไม่ boot ซ้ำ (ครั้งเดียว)
    if (LIVE && opt2.silent && !opt2.lite && !opt2.cache && typeof api.takeRefreshed === 'function' && api.takeRefreshed()) opt2 = Object.assign({}, opt2, { cache: 'refresh' });
    var seq = ++loadSeq;
    window.__appIdle = false; // ให้ตัวจับภาพรอจนโหลดเสร็จ (รวมการอัปเดตเงียบ)
    // R3-AC: สลับหน้าจากผลในหน่วยความจำ = ไม่แสดงโครงกำลังโหลด (ไม่มีคำขอ จอเปลี่ยนทันที)
    // R3-AG (118): ข้อมูลหน้าอื่นเบื้องหลังยังไม่มา → แสดงโครงกำลังโหลด แล้วรอผลนั้น (ไม่ยิงคำขอแยกซ้ำ)
    var pfWait = LIVE && !!opt2.cache && !opt2.silent && prefetchP ? prefetchP : null;
    var fast = !pfWait && LIVE && !!opt2.cache && typeof api.hasPreload === 'function' && api.hasPreload();
    // แชท 24 (หน้าช้า): ผลในหน่วยความจำหมดอายุแล้ว (≤ 5 นาที) → วาดข้อมูลเดิมทันที แล้วอัปเดตเงียบ 1 คำขอ (stale-while-revalidate)
    //   ข้อมูลเดิมไม่ครบสำหรับหน้านี้ (STALE_MISS) = กลับไปโครงกำลังโหลด + โหลดปกติ
    var swr = !pfWait && !fast && LIVE && opt2.cache === true && !opt2.silent && !opt2.noStale && typeof api.hasStale === 'function' && api.hasStale();
    // (ตั้ง loading ไว้แต่ไม่วาด — ถ้ามีการวาดระหว่างรอมุมมองที่ไม่ได้ prefetch จะเห็นโครงกำลังโหลด ไม่ใช่ข้อมูลของหน้าเดิม)
    // แชท 24: ข้อมูลยังไม่ครบในรอบงานเดียวกัน (มีคำขอ เช่น eventAdminView/วันที่ในประวัติ) → วาดโครงกำลังโหลด + ไฮไลต์แท็บใหม่ทันที ไม่ค้างหน้าเดิม
    if (fast || swr) {
      if (!opt2.silent) {
        ui.loading = true; ui.pageError = null; ui.animate = true;
        setTimeout(function () { if (seq === loadSeq && ui.loading) render(); }, 0);
      }
    }
    else if (!opt2.silent) { ui.loading = true; ui.pageError = null; ui.animate = true; render(); } else { ui.refreshing = true; paintRefreshing(); }
    var a = swr ? staleActor() : actor();
    var progressive = !opt2.silent;
    return (pfWait ? pfWait.then(function () { return seq === loadSeq ? sessionView(a, seq, opt2.cache, opt2.lite) : STALE; }) : sessionView(a, seq, swr ? 'stale' : opt2.cache, opt2.lite)).then(function (res) {
      if (seq !== loadSeq || res.stale) return [STALE, null]; // QA-64: ถูกแทนแล้ว — ไม่ตั้ง ui.view
      if (!res.ok) return [res, null];
      ui.view = res.data;
      if (ROUTES[ui.route].roles.indexOf(ui.role) === -1) return [res, null]; // ไม่ขอข้อมูลหน้าที่ไม่มีสิทธิ์
      // R3-AB: ยังไม่สมัคร = ฟอร์มสมัครว่างทันที (เซิร์ฟเวอร์ตอบ NOT_REGISTERED แล้ว ไม่ต้องถาม myProfile ซ้ำ)
      if (LIVE && ui.role === 'newcomer' && ui.route === 'register') return [res, { register: { ok: false, code: 'NOT_REGISTERED' } }];
      if (noSession() && NEEDS_SID[ui.route]) return [res, {}]; // R3-AF: ยังไม่มีรอบเปิด → หน้าที่ต้องมีรอบไม่ขอข้อมูล (จอชวนแอดมินเปิดรอบ)
      curLoad = { seq: seq, route: ui.route, progressive: progressive };
      var req = pageRequest(LIVE ? (swr ? staleActor() : actor()) : a), keys = Object.keys(req); // โหมดจริง: รู้ memberId หลัง sessionInfo (ผลจาก boot ในหน่วยความจำ)
      curLoad = null;
      return Promise.all(keys.map(function (k) { return req[k]; })).then(function (vals) {
        var o = {}; keys.forEach(function (k, i) { o[k] = vals[i]; }); return [res, o];
      });
    }).then(function (pair) {
      if (seq !== loadSeq) return; // QA-64: การโหลดที่ถูกแทนไม่ล้าง preload ของการโหลดใหม่ และไม่แก้จอ
      // แชท 24: ข้อมูลเดิมไม่ครบสำหรับหน้านี้ → โหลดปกติ (โครงกำลังโหลดขึ้นแล้ว)
      if (swr && (pair[0].code === 'STALE_MISS' || Object.keys(pair[1] || {}).some(function (k) { return pair[1][k] && pair[1][k].code === 'STALE_MISS'; }))) {
        return load(Object.assign({}, opt2, { noStale: true }));
      }
      // R3-AC: ไม่ล้างผล boot หลังโหลดเสร็จแล้ว — สลับหน้า/ตัวกรองใช้ผล prefetch ในหน่วยความจำ (adapter ล้างเองเมื่อมีคำสั่งเขียน/boot ใหม่/หมดอายุ)
      var res = pair[0], extra = pair[1];
      ui.loading = false; ui.refreshing = false;
      // R3-AB: เริ่มพร้อม liff.init แล้ว LIFF ล้มเหลวระหว่างรอ → ข้อความเชื่อม LINE ไม่สำเร็จ (ไม่ทับด้วยข้อมูล)
      // คำตัดสิน 76: liff.init หมดเวลา/ล้มเหลวก่อนคำตอบ boot (token ในแท็บ) มาถึง แล้ว boot นี้ (รุ่นล่าสุด — seq/stale ตรวจแล้วด้านบน) สำเร็จ
      //   → แสดงข้อมูลแบบดูได้อย่างเดียวเหมือน QA-66 (แถบ + ลองใหม่ ปุ่มคำสั่งปิด ไม่ยิงซ้ำ); ไม่สำเร็จ/ยังไม่สมัคร = กล่อง "เชื่อม LINE ไม่สำเร็จ" ตามเดิม
      var lateRO = false;
      if (bootError && !readOnly() && res.ok && ui.role !== 'newcomer' && ui.pageError === bootError) { liffReadOnly = true; lateRO = true; ui.confirm = null; ui.banner = null; }
      else if (bootError) { if (!readOnly()) ui.pageError = bootError; render(); return; } // QA-66: ดูได้อย่างเดียว = คงข้อมูลบนจอ
      if (!res.ok) {
        // คำตัดสิน (114): ชีตยังไม่อัปเดตตามรุ่นระบบ → ข้อความไทยของเซิร์ฟเวอร์ ไม่ใช่ "เน็ตหลุด"
        if (res.code === 'SCHEMA_OUTDATED') {
          res = Object.assign({}, res, { message: api.schemaOutdatedText(res) });
          if (!opt2.silent || !ui.view) ui.pageError = res;
          else ui.banner = { kind: 'invalid', tag: 'ระบบยังไม่พร้อม', message: res.message, retry: function () { return load({ silent: true }); } };
          render(); return;
        }
        // QA-60: ยืนยันตัวตนไม่ได้ + หยุดแล้ว → หน้าว่าง (ข้อความที่แถบสถานะด้านบน) ไม่ใช่แถบ "เน็ตหลุด" แม้เป็นการอัปเดตเงียบ
        if (authStopRes(res)) { ui.pageError = res; ui.banner = null; }
        else if (!opt2.silent || !ui.view) ui.pageError = res;
        // ปัญหาตัวตน/กำลังพาไปล็อกอิน (ยังไม่หยุด) ไม่ใช่ "เน็ตหลุด" — ไม่มีปุ่มลองอีกครั้ง
        else if (AUTH_STOP_CODES[res.code] || res.code === 'LOGIN_REDIRECT') ui.banner = { kind: 'invalid', tag: 'ล็อกอิน LINE', message: res.message };
        else ui.banner = { kind: 'offline', tag: 'เน็ตหลุด', message: res.message + ' • ข้อมูลบนจออาจไม่ล่าสุด', retry: function () { return load({ silent: true }); } };
      } else {
        ui.pageError = null; ui.page = {}; ui.updatedAt = res.data.now;
        Object.keys(extra || {}).forEach(function (k) {
          if (extra[k] && extra[k].ok) ui.page[k] = extra[k].data;
          else if (k === 'register' && extra[k] && (extra[k].code === 'NOT_REGISTERED' || extra[k].registered === false || (extra[k].data && extra[k].data.registered === false))) ui.page.register = { registered: false }; // ยังไม่สมัคร = แสดงฟอร์ม
          else if (k === 'roles') ui.page.rolesErr = extra[k] || { ok: false, code: 'BAD_RESPONSE' }; // เซิร์ฟเวอร์ยังไม่มีมุมมองบทบาท/อ่านไม่สำเร็จ = มอบได้อย่างเดียว ไม่ทำให้ทั้งหน้าผิดพลาด
          // QA-67: boot มาทีหลัง (init หมดเวลา) แต่ผู้ใช้เปลี่ยนหน้าไประหว่างรอ → ข้อมูลหน้านั้นขอไม่ได้ (ไม่มี token)
          //   ไม่ขึ้น "มีบางอย่างผิดพลาด"/ข้อความ LOGIN_REQUIRED ซ้อนแถบดูอย่างเดียว — ปล่อยว่างให้ pageHtml แสดง "ยังเปิดหน้านี้ไม่ได้"
          else if (lateRO) { /* ไม่ตั้ง pageError */ }
          else if (k !== 'prefs') ui.pageError = extra[k];
        });
        decorateEventGames();
        evMaybeCelebrate(); // แชท 23
        // (147 ข้อ 3) จำนวนคำขอรออนุมัติ — จาก matchingView ที่หน้า Program/จัดคู่โหลดอยู่แล้ว
        var mrc = ui.page.matching ? ui.page.matching.matchRequestCount : ui.page.program ? ui.page.program.matchRequestCount : undefined;
        // แชท 23: แหล่งหลัก = sessionInfo.matchRequestCount (มากับทุกหน้า/อัปเดตเงียบ 20 วิ — มีคีย์เฉพาะผู้จัดของรอบ); matchingView ที่เพิ่งโหลดใช้แทนได้
        if (mrc == null && ui.view && ui.view.mrc != null) mrc = ui.view.mrc;
        if (mrc != null) ui.mrCount = mrc;
        if (ui.page.prefs && (!ui.prefsForm || ui.prefsForm.memberId !== ui.page.prefs.memberId || opt2.resetPrefs)) ui.prefsForm = prefsToForm(ui.page.prefs);
        // คำสั่งที่ล้มเหลวตอนเน็ตหลุดยังคงข้อความ + ปุ่มลองอีกครั้งไว้ (ไม่ส่งซ้ำเอง)
        if (opt2.clearOffline && ui.banner && ui.banner.kind === 'offline') { if (ui.banner.cmd) ui.banner.message = 'เน็ตกลับมาแล้ว • คำสั่งก่อนหน้ายังไม่ได้บันทึก กดลองอีกครั้ง'; else ui.banner = null; }
      }
      render();
      if (res.ok && firstBootOk) {
        PERF.mark('render');
        // R3-AG: หน้าแรกขึ้นจอแล้ว → ขอข้อมูลหน้าอื่นเบื้องหลัง 1 ครั้ง (สลับหน้าก่อนผลมาถึง = รอผลนี้ ไม่ยิงซ้ำ)
        if (prefetchNext) { var po = prefetchNext; prefetchNext = null; schedulePrefetch(po); }
      }
      // แชท 24: วาดจากข้อมูลเดิมแล้ว → อัปเดตเงียบ (boot เต็ม 1 คำขอ เท่ากับการสลับหน้าเมื่อ map หมดอายุแบบเดิม) — ระหว่างนี้หัวหน้าขึ้น "กำลังอัปเดต…"
      if (swr && res.ok) return load({ silent: true });
    });
  }
  /** แชท 24: ตัวตนเดิม + ป้าย "อ่านจากหน่วยความจำเท่านั้น" (adapter ไม่ยิงคำขอ; ไม่ส่งถึงเซิร์ฟเวอร์) */
  function staleActor() { return Object.assign({}, actor(), { __stale: true }); }
  /**
   * แชท 24 วาดทยอย: Home/ประลองยุทธของผู้จัด — ส่วนสมาชิกขึ้นก่อน เครื่องมือผู้จัดตามมาเมื่อ eventAdminView มาถึง
   * ใช้กับการเปิด/สลับหน้า (ไม่ใช่การอัปเดตเงียบ — แบบนั้นรอผลเต็มเหมือนเดิม ไม่กะพริบ)
   */
  var curLoad = null, moreN = 0;
  function idleNow() { return !ui.loading && !Object.keys(ui.pending).length && !moreN; }
  function moreFor(k) {
    var L0 = curLoad;
    if (!LIVE || !L0 || !L0.progressive) return null;
    return function (p) {
      moreN++;
      Promise.resolve(p).then(null, function () { return null; }).then(function (r) {
        moreN--;
        var d = ui.page[k];
        var waiting = d && (k === 'event' ? d.adminPending : d.organizer && d.organizer.pending);
        if (L0.seq !== loadSeq || ui.route !== L0.route || !waiting) { window.__appIdle = idleNow(); return; }
        if (r && r.code === 'STALE_MISS') { window.__appIdle = idleNow(); return; } // วาดจากข้อมูลเดิม — การอัปเดตเงียบที่ตามมาเติมให้
        r = r && evOld(r);
        if (r && r.ok) ui.page[k] = r.data;
        else if (k === 'event') { d.adminPending = false; d.adminErr = true; }
        else { d.organizer.pending = false; d.organizer.err = true; }
        render();
      });
    };
  }
  function paintRefreshing() {
    var el = document.getElementById('refresh-ind');
    if (!el) return;
    el.textContent = ui.refreshing ? 'กำลังอัปเดต…' : (ui.updatedAt ? 'อัปเดต ' + hhmm(ui.updatedAt) : '');
  }

  // ---------- คำสั่ง: กันกดซ้ำ + รอ adapter ยืนยัน ----------
  var ridN = 0;
  function newRid() { ridN += 1; return 'R' + Date.now().toString(36) + '-' + ridN; }
  /** onFail(res) คืน true = หน้าจอจัดการคำตอบเอง (เช่น R3-Z เตือนชื่อซ้ำที่ช่องชื่อเล่น) ไม่แสดงแถบข้อผิดพลาด */
  function act(key, fn, success, after, onFail) {
    if (ui.pending[key]) return Promise.resolve(null); // กดซ้ำระหว่างรอ = ไม่ส่งซ้ำ
    if (readOnly()) { render(); return Promise.resolve(null); } // QA-66: ดูได้อย่างเดียว — ไม่ส่งคำสั่ง (แถบเตือนอยู่ด้านบนแล้ว)
    var rid = newRid();
    // commandId เดิมตลอดการลองใหม่ → เซิร์ฟเวอร์บันทึกครั้งเดียว (ProcessedEvents)
    function run() {
      ui.pending[key] = true; render();
      return Promise.resolve(fn(actor(), rid)).then(function (res) {
        delete ui.pending[key];
        if (res && res.ok) {
          ui.banner = null;
          var d = res.data || {};
          if (res.duplicate) toast('คำสั่งนี้ส่งซ้ำ ระบบบันทึกไว้ครั้งเดียว');
          else if (d.changed === false) toast('สถานะนี้ถูกบันทึกไว้แล้ว ไม่มีการเปลี่ยนแปลง');
          else if (success) toast(typeof success === 'function' ? success(res) : success, true);
          if (res.notices && res.notices.length && ui.role === 'organizer') toast(res.notices.map(function (n) { return n.message; }).slice(0, 2).join(' • '));
          saveState();
          if (after) after(res);
          // แชท 24: บันทึกสำเร็จแล้ว แต่จอยังเป็นข้อมูลก่อนคำสั่งจนกว่าการอ่านซ้ำ (1 คำขอ) จะมาถึง → ปุ่มคง "กำลังอัปเดต…" กันกดซ้ำบนข้อมูลเก่า
          ui.pending[key] = 'sync'; render();
          return load({ silent: true }).then(function () { if (ui.pending[key] === 'sync') { delete ui.pending[key]; render(); } return res; },
            function (e) { if (ui.pending[key] === 'sync') { delete ui.pending[key]; render(); } throw e; });
        }
        if (res && res.code !== 'NETWORK') saveState();
        // QA-60: กดคำสั่งตอนยืนยันตัวตนไม่ได้และหยุดแล้ว → หน้าว่าง ข้อความที่แถบสถานะอย่างเดียว (ไม่ขึ้นแถบ "บันทึกไม่ได้" ซ้ำ)
        if (authStopRes(res)) { ui.pageError = res; ui.banner = null; render(); return res; }
        // QA-66: กดก่อน liff.init หมดเวลา (คำสั่งรอ init ตาม QA-65) → ยังไม่ถูกส่ง; แถบ "ดูได้อย่างเดียว" อยู่ด้านบนแล้ว
        if (readOnly() && res && res.code === 'LOGIN_REQUIRED') { ui.banner = { kind: 'invalid', tag: 'ยังไม่ได้บันทึก', message: 'เชื่อม LINE ไม่สำเร็จ คำสั่งนี้จึงยังไม่ถูกส่ง กด "ลองใหม่" ที่แถบด้านบน' }; render(); return res; }
        if (onFail && res && onFail(res)) { ui.banner = null; render(); return res; }
        showError(res, run);
        if (res && api.errorKind(res) === 'conflict') return load({ silent: true }).then(function () { return res; });
        render(); return res;
      });
    }
    return run();
  }
  function showError(res, retry) {
    var kind = api.errorKind(res);
    var tag = { offline: 'เน็ตหลุด', conflict: 'บันทึกชนกัน', forbidden: 'สิทธิ์ไม่พอ', invalid: 'บันทึกไม่ได้' }[kind];
    // R3-AA: หมดเวลารอเซิร์ฟเวอร์ (fetch) — คำสั่งอาจบันทึกไปแล้ว ไม่ใช่ "เน็ตหลุด" แน่ ๆ; ลองอีกครั้ง = commandId เดิม (เซิร์ฟเวอร์ไม่บันทึกซ้ำ)
    // ป้ายไม่ซ้ำกับข้อความ (ข้อความบอก "ไม่แน่ใจว่าบันทึกแล้วหรือยัง" อยู่แล้ว)
    if (res && res.code === 'TIMEOUT') tag = 'ยังไม่ได้รับคำตอบ';
    var reasons = (res && res.reasonsOrganizer) || [];
    ui.banner = { kind: kind, tag: tag, cmd: true, message: api.describeError(res), reasons: reasons, retry: kind === 'offline' ? retry : null };
  }
  function toast(msg, okType) {
    var root = document.getElementById('toasts'); if (!root) return;
    var el = document.createElement('div');
    el.className = 'toast' + (okType ? ' ok' : '');
    // R3-P: บันทึกสำเร็จมีเครื่องหมายถูกเคลื่อนไหว (ไอคอนชุดเดียวกับหน้าจอ)
    if (okType) el.innerHTML = '<svg class="tk" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><circle cx="12" cy="12" r="10"/><path d="M7 12.5l3.2 3.2L17 9"/></svg>';
    el.appendChild(document.createTextNode((okType ? 'บันทึกแล้ว • ' : '') + msg));
    root.appendChild(el);
    setTimeout(function () { el.classList.add('out'); setTimeout(function () { el.remove(); }, 260); }, 3600);
    el.addEventListener('click', function () { el.remove(); });
  }
  /** ไฮไลต์แถวที่เพิ่งบันทึกสำเร็จ (micro-interaction) */
  function flash(key) { ui.flash = key; setTimeout(function () { if (ui.flash === key) ui.flash = null; }, 1400); }

  // ---------- R3-X: รูปสลิป (ย่อ/แปลงเป็น JPEG ในเครื่อง → อัปโหลด → submitSlip) ----------
  var SLIP_MAX_SIDE = 1600, SLIP_TARGET = 1.5 * 1024 * 1024, SLIP_RAW_MAX = 30 * 1024 * 1024;
  function slipErr(code) { var e = new Error(code); e.code = code; return e; }
  /** เปิดรูปด้วยตัวถอดรูปของเบราว์เซอร์ → { src, w, h, close } (HEIC/WebP ที่เครื่องถอดไม่ได้ = IMAGE_UNSUPPORTED) */
  function openSlipImage(file) {
    function viaImg() {
      return new Promise(function (res, rej) {
        if (!window.URL || !URL.createObjectURL) { rej(slipErr('IMAGE_UNSUPPORTED')); return; }
        var u = URL.createObjectURL(file), im = new Image();
        im.onload = function () { res({ src: im, w: im.naturalWidth, h: im.naturalHeight, close: function () { URL.revokeObjectURL(u); } }); };
        im.onerror = function () { URL.revokeObjectURL(u); rej(slipErr('IMAGE_UNSUPPORTED')); };
        im.src = u;
      });
    }
    if (typeof window.createImageBitmap === 'function') {
      return window.createImageBitmap(file).then(function (bm) { return { src: bm, w: bm.width, h: bm.height, close: function () { if (bm.close) bm.close(); } }; }, viaImg);
    }
    return viaImg();
  }
  function blobToBase64(blob) {
    return new Promise(function (res, rej) {
      var r = new FileReader();
      r.onload = function () { var s = String(r.result || ''); res(s.slice(s.indexOf(',') + 1)); };
      r.onerror = function () { rej(slipErr('IMAGE_UNSUPPORTED')); };
      r.readAsDataURL(blob);
    });
  }
  /** ย่อด้านยาว ≤ 1600px → JPEG คุณภาพ 0.8 แล้วลดคุณภาพ/ขนาดต่อจนต่ำกว่า ~1.5 MB (ไม่เกิน 2 MB ตามสัญญา) — ได้ base64 ส่งครั้งเดียว ไม่เก็บไว้ */
  function prepareSlipImage(file) {
    if (!file) return Promise.reject(slipErr('NOT_IMAGE'));
    if (file.type && !/^image\//.test(file.type)) return Promise.reject(slipErr('NOT_IMAGE'));
    if (file.size > SLIP_RAW_MAX) return Promise.reject(slipErr('IMAGE_TOO_LARGE'));
    return openSlipImage(file).then(function (im) {
      if (!im.w || !im.h) { im.close(); throw slipErr('IMAGE_UNSUPPORTED'); }
      var scale = Math.min(1, SLIP_MAX_SIDE / Math.max(im.w, im.h)), q = 0.8, tries = 0;
      function encode() {
        var w = Math.max(1, Math.round(im.w * scale)), h = Math.max(1, Math.round(im.h * scale));
        var cv = document.createElement('canvas'); cv.width = w; cv.height = h;
        var g = cv.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, w, h); g.drawImage(im.src, 0, 0, w, h);
        return new Promise(function (res) { cv.toBlob(res, 'image/jpeg', q); }).then(function (blob) {
          cv.width = 0; cv.height = 0;
          if (!blob) throw slipErr('IMAGE_UNSUPPORTED');
          if (blob.size <= SLIP_TARGET) return blob;
          if (++tries >= 8) { if (blob.size > api.SLIP_MAX_BYTES) throw slipErr('IMAGE_TOO_LARGE'); return blob; }
          if (q > 0.55) q = Math.round((q - 0.1) * 100) / 100; else scale *= 0.8;
          return encode();
        });
      }
      return encode().then(function (blob) {
        im.close();
        return blobToBase64(blob).then(function (b64) { return { mimeType: 'image/jpeg', dataBase64: b64, bytes: blob.size }; });
      }, function (e) { im.close(); throw e; });
    });
  }
  function dropSlip(billId) {
    var pk = ui.slipPick[billId]; if (pk && pk.url && window.URL && URL.revokeObjectURL) URL.revokeObjectURL(pk.url);
    delete ui.slipPick[billId]; delete ui.slipUp[billId];
  }
  /** เลือกรูป: ตรวจชนิด/ขนาด และว่าเครื่องเปิดรูปได้ก่อนแสดงตัวอย่าง (ไม่ได้ = ข้อความไทย ไม่เก็บรูป) */
  function pickSlip(billId, file) {
    if (!file) return;
    var bad = file.type && !/^image\//.test(file.type) ? 'NOT_IMAGE' : file.size > SLIP_RAW_MAX ? 'IMAGE_TOO_LARGE' : null;
    if (bad) { toast(api.slipUploadErrorText({ code: bad })); return; }
    window.__appIdle = false;
    openSlipImage(file).then(function (im) {
      im.close(); dropSlip(billId);
      ui.slipPick[billId] = { file: file, url: URL.createObjectURL(file) };
    }, function () { toast(api.slipUploadErrorText({ code: 'IMAGE_UNSUPPORTED' })); }).then(function () { render(); });
  }
  /** ส่งสลิป: กันกดซ้ำด้วย act (ปุ่ม "กำลังอัปโหลด…"); อัปโหลดสำเร็จแล้วแต่ submitSlip ล้ม (เช่นเน็ตหลุด) → ลองใหม่ใช้รหัสไฟล์เดิม */
  function sendSlip(el, kind, okText) {
    var b = el.getAttribute('data-b'), v = +el.getAttribute('data-v'), pk = ui.slipPick[b];
    if (!pk) { toast('เลือกรูปสลิปก่อน'); return; }
    act(kind + ':' + b, function (a, rid) {
      var up = ui.slipUp[b];
      var step = up && up.file === pk.file ? Promise.resolve({ ok: true, data: { slipFileRef: up.ref } })
        : prepareSlipImage(pk.file).then(function (img) {
          return api.uploadSlip(a, { billId: b, mimeType: img.mimeType, dataBase64: img.dataBase64, commandId: rid + '-up', scenario: ui.slipScenario });
        }, function (e) { return { ok: false, code: (e && e.code) || 'IMAGE_UNSUPPORTED' }; }).then(function (r) {
          if (r && r.ok && r.data && r.data.slipFileRef) ui.slipUp[b] = { file: pk.file, ref: r.data.slipFileRef };
          return r;
        });
      return step.then(function (r) {
        if (!r || !r.ok) {
          var x = { ok: false, code: (r && r.code) || 'NETWORK' };
          x.message = api.slipUploadErrorText(r || x); x.errors = []; x.warnings = [];
          if (x.code === 'BILL_NOT_FOUND' || x.code === 'BILL_NOT_OPEN') setTimeout(function () { load({ silent: true }); }, 0);
          return x;
        }
        return Promise.resolve(api.submitSlip(a, { billId: b, billVersion: v, slipFileRef: r.data.slipFileRef, commandId: rid })).then(function (s) {
          // รูปที่อัปโหลดไว้หายจากที่เก็บ/ที่เก็บยังไม่พร้อม → ล้างรหัสไฟล์เดิม (กดส่งอีกครั้ง = อัปโหลดใหม่ด้วย commandId ใหม่)
          if (s && !s.ok && (s.code === 'SLIP_NOT_IN_FOLDER' || s.code === 'SLIP_STORAGE_NOT_CONFIGURED')) {
            delete ui.slipUp[b]; s.message = api.slipUploadErrorText(s); s.errors = []; s.warnings = [];
          }
          return s;
        });
      });
    }, function (r) {
      var reasons = (r.data.reasons || []).filter(function (c) { return c !== 'OCR_PASSED_AWAIT_CASHIER'; }).map(api.slipReasonText);
      return okText + (reasons.length ? ' • ' + reasons.join(' • ') : '');
    }, function () { dropSlip(b); });
  }
  /** คืนโฟกัสคีย์บอร์ดให้ปุ่มของเกมเดิมหลัง render (เข้า/ออกโหมดแก้ลูก) */
  function focusAct(act, gameId) {
    var b = document.querySelector('[data-act="' + act + '"][data-g="' + gameId + '"]:not([disabled])'); if (b) b.focus({ preventScroll: true });
  }
  /** R3-L: หลังเลือกชื่อจากทางลัด → โฟกัส Dropdown บิล (ผู้ใช้คีย์บอร์ด/โปรแกรมอ่านจอรู้ว่าบิลเปลี่ยน) */
  function focusBillSelect() { var s = document.querySelector('[data-model="cash.billMember"]'); if (s) { s.focus({ preventScroll: true }); s.scrollIntoView({ block: 'start' }); } }
  /** R3-J: โฟกัสปุ่ม +/− ของแถวที่กำลังปรับปรุงบิล (หลัง render) */
  function focusAdj(which) {
    var a = ui.cash.adj; if (!a) return;
    var b = document.querySelector('#shrow-' + a.gameId + ' .rbtn.' + which + ':not([disabled])') || document.querySelector('#shrow-' + a.gameId + ' [data-act="adj-step"]:not([disabled])');
    if (b) b.focus({ preventScroll: true });
  }
  /**
   * R3-J: ขอตัวอย่างยอดปรับปรุงจากเซิร์ฟเวอร์ (อ่านอย่างเดียว) — ผลที่มาช้ากว่าการกดครั้งล่าสุดถูกทิ้ง
   * keepMsg = ข้อความที่ต้องแสดงต่อ (เช่น บิลเพิ่งเปลี่ยนจากอีกเครื่อง)
   */
  function adjFetch(keepMsg) {
    var a = ui.cash.adj; if (!a) return;
    a.rid = null; a.err = keepMsg || '';
    if (a.n === a.base) { a.seq++; a.pv = null; a.loading = false; delete ui.pending['adj-pv']; render(); return; }
    var seq = ++a.seq, n = a.n;
    a.loading = true; ui.pending['adj-pv'] = true; render(); // adj-pv: ให้ตัวจับภาพรอผลตัวอย่าง (ไม่ปิดปุ่ม +/−)
    api.previewShuttleAdjustment(actor(), { gameId: a.gameId, shuttles: n }).then(function (res) {
      if (ui.cash.adj !== a) { delete ui.pending['adj-pv']; render(); return; }
      if (seq !== a.seq) return;
      delete ui.pending['adj-pv'];
      a.loading = false;
      if (res && res.ok) { a.pv = res.data; if (!res.data.changed) a.err = keepMsg || ''; }
      else { a.pv = null; a.err = api.adjustErrorText(res); }
      render();
    });
  }
  function ask(title, body, okLabel, run, okCls) {
    ui.confirm = { title: title, body: body, okLabel: okLabel, run: run, okCls: okCls || 'primary' };
    renderModal();
    var b = document.querySelector('.modal [data-act="modal-ok"]'); if (b) b.focus();
  }

  // ---------- โครงหน้า ----------
  function navItems() { return Object.keys(ROUTES).filter(function (r) { return (!ROUTES[r].hidden || (r === 'register' && ui.role === 'newcomer')) && ROUTES[r].roles.indexOf(ui.role) !== -1; }); }
  function header() {
    var v = ui.view, who = v && v.actor ? plainName(v.actor.memberId) : '';
    // โหมดจริง: ไม่มีป้าย "ข้อมูลทดสอบ" และแถบเครื่องมือทดสอบ (สลับบทบาท/จำลองเน็ต/รีเซ็ต)
    // R4-B: เฟือง = ทางเข้าตั้งค่าทางเดียว (แทนลิงก์ "ระดับมือ / บทบาท" เดิม) — โหมดจริงแสดงเมื่อรู้ตัวตนแล้วเท่านั้น
    var gl = !LIVE || (bootError && !readOnly()) || authBlank() || !ui.view || !ui.view.actor ? '' : gearHtml();
    if (LIVE) {
      return '<div class="appheader"><header class="topbar' + (gl ? ' has-gear' : '') + '"><span class="brand">ก๊วนแบด 4 สนาม</span>' +
        // (52) LIFF ไม่พร้อม/หมดเวลา = ยังไม่รู้ตัวตน → ไม่แสดงป้ายบทบาท
        // R3-AB: จอโครงร่างระหว่างรอ boot (ยังไม่มีข้อมูลตัวตนจากเซิร์ฟเวอร์) ไม่แสดงป้ายบทบาทค่าเริ่ม "สมาชิก" ที่อาจผิด
        // QA-60: หยุดเพราะยืนยันตัวตนไม่ได้ (เช่นไม่มีสิทธิ์ openid) = ยังไม่รู้ตัวตนเช่นกัน → ไม่แสดงป้ายบทบาท/ลิงก์ผู้จัด
        // QA-66: ดูได้อย่างเดียว = ข้อมูล (และตัวตนที่เซิร์ฟเวอร์ตรวจ token แล้ว) ยังอยู่บนจอ → คงป้ายบทบาท
        ((bootError && !readOnly()) || authBlank() || !ui.view ? '' : '<span class="role-now">' + esc(ROLE_LABEL[ui.role]) + (who ? ' • ' + esc(who) : '') + '</span>') +
        gl + '</header></div>';
    }
    var sim = api.devtools.getSimulation();
    var personaOpts = v ? v.members.filter(function (m) { return m.levelStatus !== 'pending'; }).map(function (m) { return opt(m.memberId, m.nickname + ' #' + m.memberId + ' (' + (m.level || '?') + ')', ui.persona === m.memberId); }).join('') : '';
    var standin = api.devtools.pendingWork().map(function (x) { return x.name; });
    var gp = ui.role !== 'newcomer' && v && v.actor ? gearHtml() : '';
    return '<div class="appheader"><header class="topbar' + (gp ? ' has-gear' : '') + '">' +
      '<span class="brand">ก๊วนแบด 4 สนาม</span><span class="test-badge">ข้อมูลทดสอบ</span>' +
      '<span class="role-now">' + esc(ROLE_LABEL[ui.role]) + (who ? ' • ' + esc(who) : '') + '</span>' + gp +
      '</header>' +
      '<details class="devbar"' + (ui.devOpen ? ' open' : '') + ' id="devbar"><summary>เครื่องมือทดสอบ: สลับบทบาท / จำลองเน็ตหลุด / บันทึกชนกัน</summary><div class="devgrid">' +
      '<label>บทบาท<select data-model="role">' + Object.keys(ROLE_LABEL).map(function (r) { return opt(r, ROLE_LABEL[r], ui.role === r); }).join('') + '</select></label>' +
      (ui.role === 'player' ? '<label>ดูในนามสมาชิก (สมมติ)<select data-model="persona">' + personaOpts + '</select></label>' : '') +
      '<label>ดูตัวอย่างสถานะของหน้า<select data-model="preview">' +
      [['', 'ปกติ'], ['loading', 'กำลังโหลด'], ['empty', 'ไม่มีข้อมูล'], ['offline', 'เน็ตหลุด'], ['forbidden', 'สิทธิ์ไม่พอ'], ['conflict', 'บันทึกชนกัน']].map(function (o) { return opt(o[0], o[1], ui.preview === o[0]); }).join('') + '</select></label>' +
      '<div><span class="small">จำลองเซิร์ฟเวอร์</span><div class="toggles">' +
      ['offline:เน็ตหลุด', 'randomConflict:บันทึกชนกัน (สุ่ม)', 'slow:เน็ตช้า'].map(function (x) { var p = x.split(':'); return '<button type="button" class="chip" data-act="sim" data-k="' + p[0] + '" aria-pressed="' + sim[p[0]] + '">' + p[1] + '</button>'; }).join('') +
      '</div></div><div class="btn-row">' +
      btn('อีกเครื่องกดเลิกตีให้ M013', 'other-device-rest', { cls: 'sm' }) + btn('อีกเครื่องย้ายคิว', 'other-device-move', { cls: 'sm' }) +
      btn('รีเซ็ตข้อมูลทดสอบ', 'reset', { cls: 'sm danger' }) + '</div>' +
      '<p class="engines">' + esc('คำสั่ง/สิทธิ์/ข้อมูล: โค้ดเซิร์ฟเวอร์จริง (src/server) ในหน่วยความจำเบราว์เซอร์ — ยังไม่เชื่อม Apps Script / Sheets / LINE จริง') +
      (standin.length ? '<br>ส่วนแทนชั่วคราว (รอเซิร์ฟเวอร์): ' + esc(standin.join(', ')) : '') + '</p></div></details></div>';
  }
  /** R4-B (136): ไอคอนเฟืองมุมขวาบน → หน้าตั้งค่า (มีจุดเตือนเมื่อมีคนรอยืนยันระดับมือ สำหรับผู้จัด/แอดมิน) */
  function gearHtml() {
    var n = can('level.confirm') ? pendingCount() : 0, cur = ui.route === 'settings';
    return '<a class="hdr-gear' + (cur ? ' on' : '') + '" href="#/settings" aria-label="ตั้งค่า' + (n ? ' (มี ' + n + ' คนรอยืนยันระดับมือ)' : '') + '"' + (cur ? ' aria-current="page"' : '') + '>' +
      icon(GEAR, 'ico gear-ico') + (n ? '<span class="gear-dot" aria-hidden="true">' + (n > 9 ? '9+' : n) + '</span>' : '') + '</a>';
  }
  /** จำนวนคนรอยืนยันระดับมือ จากรายชื่อสาธารณะใน sessionInfo (ไม่ขอข้อมูลเพิ่ม) */
  function pendingCount() { return ((ui.view && ui.view.members) || []).filter(function (m) { return m.levelStatus === 'pending'; }).length; }
  function navHtml() {
    if (EVENT_UI && ui.role !== 'newcomer') return navHtml5();
    return '<nav class="nav" aria-label="เมนูหลัก">' + navItems().map(function (r) {
      return '<a href="#/' + r + '"' + (ui.route === r ? ' aria-current="page"' : '') + '><span class="nav-ico">' + icon(ROUTES[r].icon, 'ico') + mrDot(r) + '</span><span>' + esc(ROUTES[r].label) + '</span></a>';
    }).join('') + '</nav>';
  }
  /** QA-66: แถบเตือนถาวร (ปิดไม่ได้) เมื่อเชื่อม LINE ไม่สำเร็จหลังข้อมูลขึ้นจอแล้ว + ปุ่ม "ลองใหม่" (โหลดหน้าใหม่) */
  function roStripHtml() {
    if (!readOnly()) return '';
    return '<div class="banner invalid ro-strip" role="status"><span class="msg"><span class="tag">เชื่อม LINE ไม่สำเร็จ • ดูได้อย่างเดียว:</span> ' +
      'ข้อมูลบนจออาจไม่ล่าสุด และยังกดปุ่มบันทึกไม่ได้ ตรวจสัญญาณเน็ตแล้วกด "ลองใหม่"</span>' +
      (typeof HOST.retry === 'function' ? btn('ลองใหม่', 'boot-retry', { cls: 'sm primary' }) : '') + '</div>';
  }
  function bannerHtml() {
    var b = ui.banner; if (!b) return roStripHtml();
    if (readOnly()) return roStripHtml() + bannerOne(b);
    return bannerOne(b);
  }
  function bannerOne(b) {
    return '<div class="banner ' + b.kind + '" role="alert"><span class="msg"><span class="tag">' + esc(b.tag || '') + ':</span> ' + esc(b.message) +
      (b.reasons && b.reasons.length ? '<ul class="reasons">' + b.reasons.slice(0, 6).map(function (x) { return '<li>' + esc(x) + '</li>'; }).join('') + '</ul>' : '') + '</span>' +
      (b.retry ? btn('ลองอีกครั้ง', 'banner-retry', { cls: 'sm' }) : '') + btn('ปิด', 'banner-close', { cls: 'sm ghost', aria: 'ปิดข้อความ' }) + '</div>';
  }
  function stateFrame(kind, ctx, retryAct, title) {
    // R3-P: ภาพประกอบตอนโหลด — ลูกแบดเล็กลอยขึ้นลงคู่กับแถบโครง (ปิดภาพเคลื่อนไหวเมื่อ reduced-motion)
    if (kind === 'loading') return '<div aria-busy="true" aria-label="กำลังโหลด" class="loading-frame"><div class="ld-art" aria-hidden="true"><svg class="st-art ld-sh" viewBox="0 0 56 64" focusable="false"><g class="st-sh">' +
      '<path class="sb-sk" d="M6 12h26l-7.3 29H13.3z"/><path class="sb-rb" d="M12.5 12l3.4 29M19 12v29M25.5 12l-3.4 29M8.2 21h21.6M10.4 31h17.2"/><rect class="sb-band" x="12.5" y="40" width="13" height="4" rx="1.5"/>' +
      '<path class="sb-ck" d="M13 44h12v2.6a6 6 0 0 1-12 0z"/></g><ellipse class="ld-shadow" cx="19" cy="60" rx="10" ry="2"/></svg></div><p class="muted ld-t">กำลังโหลด… รอสักครู่นะ</p><div class="skel"></div><div class="skel tall"></div><div class="skel"></div><div class="skel tall"></div></div>';
    var t = {
      // R3-P: ข้อความสั้น ภาษาง่าย บอกว่าเกิดอะไร + ทำอะไรต่อ
      empty: ['–', 'ยังไม่มีรายการ', ctx || 'มีรายการเมื่อไร จะขึ้นที่นี่ให้ทันที'],
      offline: ['!', 'เน็ตหลุดชั่วคราว', 'ยังไม่ได้บันทึกหรืออัปเดตข้อมูล ลองเช็กสัญญาณ Wi-Fi หรือเน็ตมือถือ แล้วกด "ลองอีกครั้ง"'],
      forbidden: ['×', 'สิทธิ์ไม่พอสำหรับหน้านี้', ctx || 'บทบาทนี้เปิดหน้านี้ไม่ได้ ระบบจึงไม่ส่งข้อมูลมาให้'],
      conflict: ['!', 'บันทึกชนกัน', 'มีคนแก้ข้อมูลนี้จากอีกเครื่องพร้อมกัน ระบบดึงข้อมูลล่าสุดมาให้แล้ว ตรวจอีกครั้งแล้วกดใหม่ได้เลย']
    }[kind] || ['!', 'มีบางอย่างผิดพลาด', ctx || 'ลองใหม่อีกครั้ง ถ้ายังไม่ได้ แจ้งผู้จัดหรือแอดมิน'];
    if (title) t = [t[0], title, t[2]]; // (52) LIFF ไม่พร้อม/หมดเวลา: หัวข้อ "เชื่อม LINE ไม่สำเร็จ" (กล่องแบบ error เดิม)
    // R3-P: ภาพประกอบเล็กเรื่องแบดมินตัน (ลูกแบด + เครื่องหมายตามสถานะ) แทนตัวอักษร — ไม่โหลดไฟล์ภายนอก
    var mark = { offline: '<path class="st-mk" d="M38 10l8 8M46 10l-8 8"/>', forbidden: '<path class="st-mk" d="M37 14h10"/><circle class="st-mk" cx="42" cy="14" r="7"/>',
      conflict: '<path class="st-mk" d="M42 7v8M42 19.5v.5"/>' }[kind] || '<path class="st-mk" d="M37 14h.01M42 14h.01M47 14h.01"/>';
    var art = '<svg class="st-art" viewBox="0 0 56 64" aria-hidden="true" focusable="false"><g class="st-sh"><path class="sb-sk" d="M6 12h26l-7.3 29H13.3z"/>' +
      '<path class="sb-rb" d="M12.5 12l3.4 29M19 12v29M25.5 12l-3.4 29M8.2 21h21.6M10.4 31h17.2"/><rect class="sb-band" x="12.5" y="40" width="13" height="4" rx="1.5"/>' +
      '<path class="sb-ck" d="M13 44h12v2.6a6 6 0 0 1-12 0z"/></g>' + mark + '<path class="st-floor" d="M4 60h48"/></svg>';
    return '<div class="state ' + kind + '" role="' + (kind === 'empty' ? 'status' : 'alert') + '"><div class="ico st-ico" aria-hidden="true" data-g="' + esc(t[0]) + '">' + art + '</div><h2>' + esc(t[1]) + '</h2><p class="muted">' + esc(t[2]) + '</p>' +
      (retryAct ? btn('ลองใหม่', retryAct, { cls: 'primary' }) : kind === 'offline' || kind === 'conflict' ? btn('ลองอีกครั้ง', 'reload', { cls: 'primary' }) : '') + '</div>';
  }
  /**
   * (43) หยุดล็อกอินอัตโนมัติแล้ว (QA-53/54) / ไม่ได้ ID token (QA-60) — เดิมหน้าว่างใต้หัว (แถบสถานะด้านบนอย่างเดียว)
   * ตอนนี้: จออธิบายภาษาไทยว่าเกิดอะไร/ข้อมูลก๊วนไม่แสดงเพราะอะไร/ทำอะไรต่อ (ไม่ซ้ำข้อความของแถบ ไม่มีรหัสภายใน ไม่มีป้ายบทบาท)
   * + ปุ่ม "ล็อกอินใหม่" (HOST.loginNow กดเองเท่านั้น กดซ้ำ = ครั้งเดียว) เฉพาะหยุดล็อกอินอัตโนมัติ; ไม่ได้ ID token = ไม่มีปุ่ม (ล็อกอินใหม่ไม่ช่วย)
   */
  var reloginGoing = false;
  function authStopFrame() {
    var noTok = typeof HOST.isNoToken === 'function' && HOST.isNoToken();
    var body = noTok
      ? ['ยังเข้าใช้งานไม่ได้', 'LINE ไม่ได้ส่งข้อมูลยืนยันตัวตนมาให้ ระบบจึงยังไม่แสดงข้อมูลก๊วน', 'แจ้งผู้ดูแลก๊วนให้ตรวจการตั้งค่าล็อกอิน LINE แล้วค่อยเปิดหน้านี้ใหม่จากลิงก์ในกลุ่ม LINE']
      : ['ยังเข้าใช้งานไม่ได้', 'ระบบยืนยันบัญชี LINE ของคุณไม่ได้ จึงหยุดล็อกอินให้อัตโนมัติ และยังไม่แสดงข้อมูลก๊วน', 'กด "ล็อกอินใหม่" ด้านล่าง ถ้ายังเข้าไม่ได้ ปิดหน้านี้แล้วเปิดใหม่จากลิงก์ในกลุ่ม LINE หรือแจ้งผู้ดูแลก๊วน'];
    var canLogin = !noTok && typeof HOST.loginNow === 'function';
    return '<div class="state auth-stop" role="status"><div class="ico st-ico" aria-hidden="true">' +
      '<svg class="st-art" viewBox="0 0 56 64" aria-hidden="true" focusable="false"><g class="st-sh"><path class="sb-sk" d="M6 12h26l-7.3 29H13.3z"/>' +
      '<path class="sb-rb" d="M12.5 12l3.4 29M19 12v29M25.5 12l-3.4 29M8.2 21h21.6M10.4 31h17.2"/><rect class="sb-band" x="12.5" y="40" width="13" height="4" rx="1.5"/>' +
      '<path class="sb-ck" d="M13 44h12v2.6a6 6 0 0 1-12 0z"/></g><rect class="st-mk" x="36" y="12" width="12" height="9" rx="2"/><path class="st-mk" d="M38.5 12V9a3.5 3.5 0 0 1 7 0v3"/>' +
      '<path class="st-floor" d="M4 60h48"/></svg></div><h2>' + esc(body[0]) + '</h2><p class="muted">' + esc(body[1]) + '</p><p class="muted">' + esc(body[2]) + '</p>' +
      (canLogin ? btn(reloginGoing ? 'กำลังไปหน้าล็อกอิน…' : 'ล็อกอินใหม่', 'auth-relogin', { cls: 'primary', disabled: reloginGoing }) : '') + '</div>';
  }
  function pageHtml() {
    var r = ui.route;
    if (authBlank()) return authStopFrame(); // QA-53/54/60: ก่อนตรวจสิทธิ์หน้า — ยังไม่รู้ตัวตน ไม่ขึ้น "สิทธิ์ไม่พอ"
    if (ROUTES[r].roles.indexOf(ui.role) === -1) return stateFrame('forbidden', r === 'matching' ? 'หน้าจัดคู่สำหรับผู้จัดก๊วนของรอบนี้เท่านั้น (แอดมินก็เปิดไม่ได้)' : 'หน้านี้สำหรับ ' + ROUTES[r].roles.map(function (x) { return ROLE_LABEL[x]; }).join(' / ') + ' เท่านั้น');
    if (ui.preview && ui.preview !== 'conflict') return '<p class="note">ตัวอย่างสถานะ (เลือกจากเครื่องมือทดสอบ)</p>' + stateFrame(ui.preview, 'ยังไม่มีรายการในหน้า ' + ROUTES[r].label);
    if (ui.loading && !ui.view) return stateFrame('loading');
    // คำตัดสินหัวหน้าทีม (QA-53/54): หยุดล็อกอินอัตโนมัติแล้ว → ข้อความ + ปุ่ม "ล็อกอินใหม่" อยู่ที่แถบสถานะด้านบนอย่างเดียว ไม่ซ้ำในกล่องข้อผิดพลาด
    // QA-60: ไม่ได้ ID token (ไม่มีสิทธิ์ openid) ก็เช่นกัน — แถบเหลืองอย่างเดียว (ไม่มีปุ่ม)
    // R3-AA: เริ่ม LIFF ไม่สำเร็จ/หมดเวลา → ข้อความไทย + ปุ่ม "ลองใหม่" (โหลดหน้าใหม่) แทนค้าง "กำลังโหลด"
    if (ui.pageError && bootError && ui.pageError === bootError) return stateFrame('error', bootError.message, BOOT_RETRY[bootError.code] && typeof HOST.retry === 'function' ? 'boot-retry' : null, 'เชื่อม LINE ไม่สำเร็จ');
    if (ui.pageError) { var k = api.errorKind(ui.pageError); return stateFrame(k === 'invalid' ? 'error' : k, ui.pageError.message); }
    if (ui.loading) return stateFrame('loading');
    // QA-66: ดูได้อย่างเดียว + เปลี่ยนไปหน้าที่ยังไม่ได้โหลด → ไม่ยิงคำขอ บอกตรง ๆ (ไม่ขึ้น "ยังไม่มีรายการ" ที่ผิด)
    if (readOnly() && !ui.page[{ expenses: 'exp', settings: 'profile' }[r] || r]) return stateFrame('error', 'หน้านี้ยังไม่ได้โหลด เพราะเชื่อม LINE ไม่สำเร็จ ตรวจสัญญาณเน็ตแล้วกด "ลองใหม่"', typeof HOST.retry === 'function' ? 'boot-retry' : null, 'ยังเปิดหน้านี้ไม่ได้');
    var pre = ui.preview === 'conflict' ? '<div class="banner conflict" role="alert"><span class="msg"><span class="tag">บันทึกชนกัน:</span> มีการแก้ไขจากอีกเครื่องพร้อมกัน ระบบโหลดข้อมูลล่าสุดแล้ว กรุณาตรวจแล้วลองอีกครั้ง (ตัวอย่าง)</span></div>' : '';
    if (noSession() && NEEDS_SID[r]) return pre + noSessionPage(); // R3-AF
    return pre + ({ home: pageHome, event: pageEvent, program: pageProgram, history: pageHistory, matching: pageMatching, table: pageTable, expenses: pageExpenses, members: pageMembers, register: pageRegister, settings: pageSettings }[r])();
  }
  function render() {
    var app = document.getElementById('app');
    var ae = document.activeElement, fk = ae && ae.getAttribute && ae.getAttribute('data-fk'), selS = null;
    if (fk && typeof ae.selectionStart === 'number') selS = ae.selectionStart;
    document.body.setAttribute('data-route', ui.route);
    var R = ROUTES[ui.route];
    // R4-B: หน้าระดับมือของแอดมิน (รายชื่อ + บทบาท) ใช้ชื่อหน้าตามที่ผู้ใช้เห็นในหน้าตั้งค่า
    if (ui.route === 'members' && isAdmin() && ui.mview !== 'levels') R = Object.assign({}, R, { label: 'ระดับมือ / บทบาท' });
    var enter = ui.animate && !ui.loading;
    // แชท 24: หน้าโปรแกรมแบบกระชับ (ไม่ใช่ผู้จัด) — แท็บย่อยบอกชื่อหน้าแล้ว จึงซ่อนหัวหน้าแบบมองไม่เห็น (h1 ยังอยู่ให้โปรแกรมอ่านจอ) ให้เห็นคิวแรกโดยไม่ต้องเลื่อน
    var phCm = ui.route === 'program' && compactCourts() && !!progTabsHtml();
    app.innerHTML = header() + '<main id="main"' + (enter || phCm ? ' class="' + (enter ? 'enter' : '') + (phCm ? (enter ? ' ' : '') + 'prog-cm' : '') + '"' : '') + '><div class="pagehead' + (phCm ? ' ph-cm' : '') + '"><span class="ph-ico" aria-hidden="true">' + icon(R.icon, 'ico') + '</span>' +
      '<div class="ph-text"><h1>' + esc(R.label) + '</h1></div><span id="refresh-ind" class="refreshing" aria-live="polite"></span></div>' +
      progTabsHtml() + bannerHtml() + pageHtml() +
      // R3-AG: ป้ายรุ่น (แตะ 5 ครั้ง = เปิด/ปิดแถบวัดเวลา) — หน้าเว็บจริงเท่านั้น
      (LIVE ? '<p class="ver-line"><button type="button" class="ver-tag" data-act="ver-tap" aria-label="รุ่นหน้าเว็บ ' + esc(APP_VER) + '">รุ่น ' + esc(APP_VER) + '</button></p>' : '') +
      '</main>' + navHtml();
    if (enter) ui.animate = false; // เล่นแอนิเมชันเข้าเฉพาะตอนเปิดหน้า ไม่เล่นซ้ำทุกครั้งที่อัปเดต
    if (fk) { var el = app.querySelector('[data-fk="' + fk + '"]'); if (el) { el.focus(); if (selS !== null && el.setSelectionRange) try { el.setSelectionRange(selS, selS); } catch (e) { /* ignore */ } } }
    paintRefreshing(); renderModal(); centerMyShuttle(); paintPerf();
    window.__appIdle = idleNow();
  }
  function renderModal() {
    var root = document.getElementById('modal-root');
    // QA-52: ระหว่างเปิดหน้าต่าง (ดูสลิป/ยืนยัน) ซ่อนแถบแจ้งเตือนชั่วคราว ไม่ให้ทับขอบหน้าต่าง/ปุ่มปิด — ปิดหน้าต่างแล้วแสดงต่อ
    document.body.classList.toggle('modal-open', !!(ui.confirm || ui.slipView || ui.medit));
    if (!ui.confirm && ui.slipView) { root.innerHTML = slipViewHtml(ui.slipView); return; }
    if (!ui.confirm && ui.medit) { root.innerHTML = ui.route === 'members' && isAdmin() ? meditHtml() : ''; if (ui.route !== 'members' || !isAdmin()) ui.medit = null; return; } // R3-AH
    if (!ui.confirm) { root.innerHTML = ''; return; }
    var c = ui.confirm;
    root.innerHTML = '<div class="modal-back" data-act="modal-cancel-back"><div class="modal" role="dialog" aria-modal="true" aria-labelledby="mdl-t">' +
      '<h2 id="mdl-t">' + esc(c.title) + '</h2><p>' + esc(c.body) + '</p><div class="btn-row">' +
      btn('ยกเลิก', 'modal-cancel', {}) + btn(c.okLabel, 'modal-ok', { cls: c.okCls }) + '</div></div></div>';
  }
  /**
   * R3-X 3.1: หน้าต่างดูรูปสลิป — ภาพเป็น data URL ในหน่วยความจำของหน้าต่างนี้เท่านั้น (ปิดแล้วทิ้ง ไม่บันทึกลง storage)
   * v = { paymentId, title, loading, src, err }
   */
  function slipViewHtml(v) {
    var body = v.loading ? '<p class="slipview-st" role="status">กำลังโหลดรูปสลิป…</p>'
      : v.err ? '<p class="note slipview-st" role="alert">' + esc(v.err) + '</p>'
      : '<img class="slipview-img" src="' + esc(v.src) + '" alt="รูปสลิป ' + esc(v.title) + '">';
    return '<div class="modal-back" data-act="slipview-back"><div class="modal slipview" role="dialog" aria-modal="true" aria-labelledby="sv-t">' +
      '<h2 id="sv-t">' + esc('สลิป ' + v.title) + '</h2>' + body +
      '<div class="btn-row">' + btn('ปิด', 'slipview-close', { cls: 'primary' }) + '</div></div></div>';
  }
  function closeSlipView() { var v = ui.slipView; ui.slipView = null; renderModal(); if (v) { var b = document.querySelector('[data-act="slip-view"][data-p="' + v.paymentId + '"]'); if (b) b.focus({ preventScroll: true }); } }
  /** ปุ่ม "ดูสลิป" (has) หรือป้าย "รูปหมดอายุแล้ว" (expired) — ตามสถานะ payment.slip ของเซิร์ฟเวอร์ (ไม่มีรหัสไฟล์) */
  function slipViewBtn(pay, title) {
    var sl = pay && pay.slip; if (!sl || !sl.has) return '';
    if (sl.expired) return '<span class="badge b-muted slip-exp">รูปหมดอายุแล้ว</span>';
    return btn('ดูสลิป', 'slip-view', { cls: 'sm ghost', key: 'slipview:' + pay.paymentId, data: { p: pay.paymentId, t: title }, aria: 'ดูรูปสลิป ' + title });
  }

  // ======================================================================
  // 1) Program — สนาม 4 สนาม + คิว 1–10 + เลิกตี/กลับมาตี (161)
  // ======================================================================
  // สนามจริง 13.40 × 6.10 ม. (หน่วย cm ใน viewBox) ตาข่ายกลาง ทีม A ซ้าย ทีม B ขวา
  var CW = 1340, CH = 610;
  function courtSvg() {
    var L2 = [ // [x1,y1,x2,y2]
      [0, 46, CW, 46], [0, CH - 46, CW, CH - 46], // เส้นข้างประเภทเดี่ยว
      [76, 0, 76, CH], [CW - 76, 0, CW - 76, CH], // เส้นเสิร์ฟยาวประเภทคู่
      [472, 0, 472, CH], [CW - 472, 0, CW - 472, CH], // เส้นเสิร์ฟสั้น
      [0, 305, 472, 305], [CW - 472, 305, CW, 305] // เส้นกลาง
    ];
    return '<svg class="court-svg" viewBox="0 0 ' + CW + ' ' + CH + '" preserveAspectRatio="none" aria-hidden="true">' +
      '<rect x="0" y="0" width="' + CW + '" height="' + CH + '" class="floor"/>' +
      '<rect x="6" y="6" width="' + (CW - 12) + '" height="' + (CH - 12) + '" class="cl" data-line="outer"/>' +
      L2.map(function (l, i) { return '<line x1="' + l[0] + '" y1="' + l[1] + '" x2="' + l[2] + '" y2="' + l[3] + '" class="cl" data-line="' + i + '"/>'; }).join('') +
      '<line x1="670" y1="-10" x2="670" y2="' + (CH + 10) + '" class="net" data-line="net"/></svg>';
  }
  // ตำแหน่งป้าย: กึ่งกลางกล่องเสิร์ฟ (ระหว่างเส้นเสิร์ฟยาวคู่กับเส้นเสิร์ฟสั้น และระหว่างเส้นข้างกับเส้นกลาง) — ไม่ทับเส้น
  var SPOT = [[274, 175], [274, 435], [CW - 274, 175], [CW - 274, 435]];
  // (160) สนามแบบย่อ: ป้ายเล็กลงและกว้างเกือบครึ่งฝั่ง → วางกึ่งกลางแต่ละส่วนสี่ของสนาม (x 25%/75%, y 25%/75%) ระยะห่างเท่ากันทั้ง 4 ป้าย ไม่ข้ามตาข่าย
  var SPOT_CM = [[25, 25], [25, 75], [75, 25], [75, 75]];
  function courtLabel(id, i, players, gid, cm) {
    var x = cm ? SPOT_CM[i][0] : SPOT[i][0] / CW * 100, y = cm ? SPOT_CM[i][1] : SPOT[i][1] / CH * 100;
    var p = id ? players[id] || {} : null;
    var style = 'left:' + x.toFixed(2) + '%;top:' + y.toFixed(2) + '%';
    if (!id) return '<span class="clabel vac" style="' + style + '">ว่าง</span>';
    var mine = LIVE ? !!id && id === myId() : ui.role === 'player' && id === ui.persona;
    var full = (p.nickname || id) + ' · ' + (p.level || '?');
    return '<button type="button" class="clabel' + (mine ? ' me' : '') + '" style="' + style + '" data-act="clabel" data-g="' + esc(gid) + '" data-id="' + esc(id) + '" aria-label="' + esc(full + ' (แตะเพื่อดูชื่อเต็ม)') + '">' +
      '<span class="cn">' + esc(p.nickname || id) + '</span><span class="cl2"> · ' + esc(p.level || '?') + '</span></button>';
  }
  /** ทีมเป็นรายการคน {memberId,nickname,level} หรือ memberId (หน้าผู้จัด) → คน */
  function asPerson(x, P) {
    if (!x) return null;
    if (typeof x === 'object') return x;
    var p = (P && P[x]) || memberMap()[x] || {};
    return { memberId: x, nickname: p.nickname || x, level: p.level || null };
  }
  /** R3-3: `นัท - นุก  VS  แมน - แบม` ระดับมือใต้ชื่อ ไม่มีคำว่าทีม A/B
   *  o.result 'A'|'B'|'DRAW' → ตรงกลางเป็นผลเซต, กรอบสีฝั่งชนะ (เสมอไม่เน้น) คงลำดับทีมเดิม */
  function matchup(A, B, o) {
    o = o || {};
    var me = o.me || null;
    function pair(team, won) {
      var ps = [0, 1].map(function (i) { return asPerson(team[i], o.P); });
      // ขีดคั่นติดท้ายชื่อแรก ("นัท -") จอแคบตัดบรรทัดแล้วยังอ่านเป็นคู่เดียวกัน
      var inner = ps.map(function (p, i) {
        var dash = i === 0 ? '<span class="mu-dash" aria-hidden="true"> -</span>' : '';
        if (!p) return '<span class="mu-p vac"><span class="mu-n">ว่าง' + dash + '</span><span class="mu-l">รอคนแทน</span></span>';
        var m = memberMap()[p.memberId], dt = m && m.dupName ? dupInfo(p.memberId) : null; // ระดับแสดงอยู่แล้ว → ต่อท้ายเฉพาะ "คนที่ N"
        return '<span class="mu-p' + (p.memberId === me ? ' me' : '') + '"><span class="mu-n">' + esc(p.nickname) + (dt && !dt.byLevel ? ' <small class="mid">(' + esc(dt.text) + ')</small>' : '') +
          (p.memberId === me ? ' <small>(คุณ)</small>' : '') + dash + '</span><span class="mu-l">' + esc(p.level || '?') + '</span></span>';
      }).join('');
      // o.ab (เฉพาะกล่องจัดโปรแกรมของผู้จัด R3-F): ป้าย "คู่ A" / "คู่ B" พร้อมสีประจำฝั่ง
      var ab = o.ab ? '<span class="mu-ab">คู่ ' + (team === A ? 'A' : 'B') + '</span>' : '';
      return '<div class="mu-side' + (won ? ' win' : '') + (o.ab ? ' ab-' + (team === A ? 'a' : 'b') : '') + '">' + (won ? '<span class="mu-win">ชนะ</span>' : '') + ab + '<div class="mu-pair">' + inner + '</div></div>';
    }
    var r = o.result, ss = r ? L.setScore(r) : null;
    var label = ps2text(A, o.P) + (ss ? ' ' + ss.text + ' ' : ' VS ') + ps2text(B, o.P) + (r === 'DRAW' ? ' เสมอ' : r ? ' ' + (r === 'A' ? ps2text(A, o.P) : ps2text(B, o.P)) + ' ชนะ' : '');
    return '<div class="mu' + (r ? ' res' : '') + (r === 'DRAW' ? ' draw' : '') + '" role="group" aria-label="' + esc(label) + '">' + pair(A, r === 'A') +
      '<div class="mu-mid">' + (ss ? esc(ss.text) : 'VS') + '</div>' + pair(B, r === 'B') + '</div>';
  }
  function ps2text(team, P) { return team.map(function (x) { var p = asPerson(x, P); return p ? p.nickname + ' (' + (p.level || '?') + ')' : 'ว่าง'; }).join(' - '); }
  /**
   * แชท 24 (คำตัดสิน 151 + ผู้ใช้สั่งเพิ่ม): กล่องสนามแบบกระชับ 2 คอลัมน์ (สนาม 1|2, 3|4) เฉพาะมุมมองที่ไม่ใช่ผู้จัดของรอบ
   *  (สมาชิก/แขก/คนเก็บเงิน/แอดมิน) — ผู้จัดของรอบใช้กล่องแบบเดิมทุกอย่าง (ต้องกดปุ่มเยอะ)
   *  หัว: เลขสนาม + เกมที่ + สถานะ บรรทัดเดียว • (158) ตัวสนาม = รูปสนามแบดเดิม (courtSvg + ป้ายชื่อบนสนาม) ย่อขนาด
   *  (ชื่อยาวตัดด้วย …, ระดับมือซ่อน) • แตะชื่อ = แผงชื่อเต็ม + ระดับ กว้างเต็มแถวใต้คู่สนาม • สนามว่าง = รูปสนามเตี้ย "สนามว่าง"
   */
  function compactCourts() { return ui.role !== 'organizer'; }
  function courtCardCompact(c) {
    var busy = c.status !== 'free';
    var players = {};
    c.teamA.concat(c.teamB).forEach(function (p) { if (p) players[p.memberId] = p; });
    // กล่องกระชับ: ป้ายสถานะสั้น (ไม่ตัดคำในคอลัมน์แคบ 360px) — ชื่อเต็มของสถานะอยู่ใน title
    var stShort = c.status === 'playing' ? 'เล่นอยู่' : c.status === 'called' ? 'เรียกแล้ว' : c.statusText;
    // หัวกล่องบรรทัดเดียว: สนาม + เลขเกม + สถานะสั้น
    var head = '<header><h3>สนาม ' + c.courtId + (busy && gameNo(c) ? ' <small class="gno">' + esc(gameNo(c)) + '</small>' : '') + '</h3>' + (busy ? '<span class="cm-st" title="' + esc(c.statusText) + '">' + badge(stShort, c.status === 'playing' ? 'b-play' : 'b-reserved') + '</span>' : '') + '</header>';
    var ids = busy ? [c.teamA[0], c.teamA[1], c.teamB[0], c.teamB[1]].map(function (p) { return p ? p.memberId : null; }) : [];
    var labels = busy ? ids.map(function (id, i) { return courtLabel(id, i, players, c.gameId, true); }).join('') : '<span class="court-free">สนามว่าง</span>';
    var body = '<div class="court-box cb-cm' + (busy ? '' : ' cb-free') + '">' + courtSvg() + labels + '</div>';
    var open = busy && ui.prog.open[c.gameId];
    return '<article class="card court cm' + (busy ? '' : ' free') + (open ? ' open' : '') + '" data-court="' + c.courtId + '">' + head + (busy ? evTagHtml(c) : '') + body +
      (c.needsReplacement ? '<p class="small cm-repl">' + badge('ต้องหาคนแทน', 'b-warn') + '</p>' : '') + '</article>' +
      (open ? '<div class="fullnames court-full" role="status"><p class="small muted">สนาม ' + c.courtId + ' • ชื่อเต็มและระดับมือ</p>' + matchup(c.teamA, c.teamB, { me: meId() }) + '</div>' : '');
  }
  function courtCard(c) {
    if (compactCourts()) return courtCardCompact(c);
    var busy = c.status !== 'free';
    var players = {};
    c.teamA.concat(c.teamB).forEach(function (p) { if (p) players[p.memberId] = p; });
    var head = '<header><h3>สนาม ' + c.courtId + (busy && gameNo(c) ? ' <small class="gno">' + gameNo(c) + '</small>' : '') + '</h3>' + (busy ? badge(c.statusText, c.status === 'playing' ? 'b-play' : 'b-reserved') : badge('ว่าง', 'b-muted')) + '</header>';
    var ids = busy ? [c.teamA[0], c.teamA[1], c.teamB[0], c.teamB[1]].map(function (p) { return p ? p.memberId : null; }) : [];
    var labels = busy ? ids.map(function (id, i) { return courtLabel(id, i, players, c.gameId); }).join('') : '<span class="court-free">สนามว่าง</span>';
    var open = busy && ui.prog.open[c.gameId];
    return '<article class="card court' + (busy ? '' : ' free') + '" data-court="' + c.courtId + '">' + head + (busy ? evTagHtml(c) : '') +
      '<div class="court-box">' + courtSvg() + labels + '</div>' + (open ? '<div class="fullnames" role="status">' + matchup(c.teamA, c.teamB, { me: meId() }) + '</div>' : '') +
      (c.needsReplacement ? '<p class="small">' + badge('ต้องหาคนแทน', 'b-warn') + '</p>' : '') + '</article>';
  }
  /** R3-P: แท็บในหน้าเปลี่ยน → ใส่ class เลื่อน/จางเข้าเฉพาะ render แรกหลังเปลี่ยน (CSS ปิดเมื่อ prefers-reduced-motion) */
  var tabSeen = {};
  function tabAnim(group, key) { var prev = tabSeen[group]; tabSeen[group] = key; return prev != null && prev !== key ? ' tab-in' : ''; }
  function meId() { return ui.role === 'newcomer' ? null : myId(); }
  /** R3-W: คิวถัดไปที่จะลงสนาม = เกมแรกในคิวที่ไม่ต้องรอผู้เล่น/หาคนแทน (ไม่มีให้ใช้คิวแรก) */
  function nextQueueId(queue) {
    var q = queue || [], n = q.filter(function (x) { return !x.waitingForPlayers && !x.needsReplacement; })[0] || q[0];
    return n ? n.gameId || n.position : null;
  }
  function queueRow(q, calledCourt, isNext) {
    var st = calledCourt ? badge('เรียกแล้ว สนาม ' + calledCourt, 'b-reserved') : isNext ? '' : badge('รอระบุสนาม', 'b-muted');
    return '<li class="qrow' + (q.isMine ? ' mine' : '') + (calledCourt ? ' called' : '') + (isNext ? ' next' : '') + '"' + (isNext ? ' aria-label="คิวถัดไปที่จะลงสนาม"' : '') + '>' +
      (isNext ? '<span class="next-ribbon">คิวถัดไป • ลงสนามเป็นเกมต่อไป</span>' : '') +
      '<div class="qno">' + (calledCourt ? '<small>สนาม</small>' + calledCourt : '<small>คิว</small>' + q.position) + '</div>' +
      '<div class="qbody">' + matchup(q.teamA, q.teamB, { me: meId() }) +
      '<div class="qmeta">' + evTagHtml(q) + (gameNo(q) ? badge(gameNo(q), 'b-muted') : '') + st + (q.label ? badge(q.label, 'b-muted') : '') + (q.needsReplacement ? badge('ต้องหาคนแทน', 'b-warn') : '') + (q.waitingForPlayers ? badge('รอผู้เล่นจากสนามอื่น', 'b-warn') : '') + '</div></div></li>';
  }
  function restControl(me, parts) {
    // (161) ปุ่มเดียว "เลิกตี" / "กลับมาตี" แทน "พัก"/"กลับมาเล่น" และ "กลับบ้าน" — ใช้คำสั่ง setRest/clearRest เดิม (resting = เลิกตีแล้ว)
    // กดเลิกตีขณะกำลังตี = ตีเกมนี้จบแล้วค่อยเลิก (restPending = "เลิกหลังเกมนี้") ยกเลิกได้ด้วยปุ่ม "ตีต่อ" (clearRest)
    if (!me || !me.status) return '';
    var key = 'rest:' + me.memberId;
    if (me.status === 'registered') return '<p class="small muted">ลงชื่อแล้ว รอผู้จัดกด "มาแล้ว" เมื่อถึงสนาม</p>';
    if (me.status === 'left') return '<p class="small muted">กลับบ้านแล้ว</p>';
    var b = me.restPending ? btn('ตีต่อ', 'rest', { cls: 'back big', key: key, data: { id: me.memberId, v: '0' }, aria: 'ยกเลิกเลิกตี ตีต่อหลังเกมนี้' })
      : me.status === 'resting' ? btn('กลับมาตี', 'rest', { cls: 'back big', key: key, data: { id: me.memberId, v: '0' } })
      : btn('เลิกตี', 'rest', { cls: 'rest big', key: key, data: { id: me.memberId, v: '1' } });
    var note = me.restPending ? 'ตีเกมนี้ให้จบ แล้วจะไม่ถูกจัดต่อ' // ป้ายสถานะบอก "เลิกหลังเกมนี้" อยู่แล้ว (QA 161: ไม่ซ้ำ)
      : me.status === 'resting' ? 'เลิกตีแล้ว • กลับมาตีได้ กลับมาแล้วต่อท้ายคิว'
      : me.status === 'playing' ? 'กดเลิกตีตอนนี้ = ตีเกมนี้ให้จบ แล้วไม่ถูกจัดต่อ'
      : 'กดเลิกตีแล้วจะถูกถอนจากเกมล่วงหน้าที่ยังไม่เริ่มทั้งหมด • กลับมาตีได้ (ต่อท้ายคิว)';
    // ดูได้อย่างเดียว (QA-66/คำตัดสิน 76): ปุ่มถูกปิด → ไม่แสดงคำอธิบายผลของการกด (ข้อสังเกต QA รอบ 16) แถบด้านบนบอกเหตุผลแล้ว
    if (parts) return { b: b, note: readOnly() ? '' : note }; // แชท 24: การ์ดคิวของฉันแบบกระชับ (ปุ่มอยู่แถวหลัก คำอธิบายอยู่ในส่วนขยาย)
    if (readOnly()) return '<div class="restbox ro">' + b + '</div>';
    return '<div class="restbox">' + b + '<p class="small">' + esc(note) + '</p></div>';
  }
  /**
   * R3-O: กล่องคิวของฉันเป็นลูกแบดเรียงแถว — 1 ลูก = 1 เกมในคิวล่วงหน้าตามลำดับ (ใต้ลูก "เกมส์ N")
   * ลูกของเกมที่เรามีชื่อ: ขยาย + สีเน้น + ป้าย "เกมของคุณ" (หัวหน้าทีม แชท 10); ข้อความ "อีก N เกมถึงคิวคุณ" (N = เกมในคิวก่อนเกมแรกของเรา)
   * แสดงเฉพาะเลขคิว/เลขเกม ไม่มีชื่อหรือเงื่อนไขรายคน (R2); ภาพเคลื่อนไหวปิดเมื่อ prefers-reduced-motion (กฎ CSS)
   */
  var SHUTTLE_BIG = '<svg class="sb-svg" viewBox="0 0 48 64" aria-hidden="true" focusable="false">' +
    '<path class="sb-sk" d="M7 5h34l-9.5 38h-15z"/>' +
    '<path class="sb-rb" d="M15 5l4.6 38M24 5v38M33 5l-4.6 38M9.8 16h28.4M12.6 28h22.8"/>' +
    '<rect class="sb-band" x="15.5" y="41.5" width="17" height="5" rx="2"/>' +
    '<path class="sb-ck" d="M16 46.5h16v3.5a8 8 0 0 1-16 0z"/></svg>';
  function shuttleQueue(queue) {
    var q = queue || [], idx = -1;
    q.some(function (x, i) { if (x.isMine) { idx = i; return true; } return false; });
    if (!q.length || idx === -1) return '';
    var prev = ui.prog.sbPos, moved = prev != null && prev !== idx;
    ui.prog.sbPos = idx; ui.prog.sbMoved = moved;
    var ph = -(Date.now() % 3600); // เฟสแอนิเมชันต่อเนื่องแม้ render ใหม่ (ไม่กระตุกทุกครั้งที่อัปเดต)
    // หัวหน้าทีม (แชท 10 / R3-V): ใต้ลูกแสดงเลขเกม "เกมส์ N" (gameSeq) แทนเลขคิว — ไม่มี gameSeq (ข้อมูลเก่า) ใช้ "คิว N" สำรอง
    var ahead = idx === 0 ? 'เกมถัดไปคือเกมของคุณ เตรียมตัวได้เลย' : 'อีก ' + idx + ' เกมถึงคิวคุณ';
    var balls = q.map(function (x, i) {
      var mine = !!x.isMine, lab = gameNo(x) || 'คิว ' + x.position;
      var aria = (gameNo(x) || 'คิว ' + x.position) + (mine ? ' เกมของคุณ' : '');
      return '<li class="sball' + (mine ? ' mine' : '') + (i === idx ? ' first' : '') + (i < idx ? ' before' : '') + '" style="--i:' + i + ';--ph:' + (ph - i * 450) + 'ms" aria-label="' + esc(aria) + '"' + (i === idx ? ' aria-current="true"' : '') + '>' +
        (mine ? '<span class="sb-tag">เกมของคุณ</span>' : '') +
        '<span class="sb-fly"><span class="sb-glow" aria-hidden="true"></span>' + SHUTTLE_BIG + '</span><span class="sb-no">' + esc(lab) + '</span></li>';
    }).join('');
    return '<div class="sbq' + (moved ? ' moved' : '') + '"><p class="sb-ahead" role="status"><b>' + esc(ahead) + '</b></p>' +
      '<ol class="srow" aria-label="ลำดับเกมในคิวล่วงหน้า ' + q.length + ' เกม" tabindex="0">' + balls + '</ol></div>';
  }
  /** R3-O: หลัง render เลื่อนแถวลูกแบดให้ลูกของเราอยู่กลาง (เลื่อนเฉพาะแนวนอนในแถว ไม่เลื่อนหน้า) */
  function centerMyShuttle() {
    var row = document.querySelector('.srow'), b = row && row.querySelector('.sball.first');
    if (!row || !b || row.scrollWidth <= row.clientWidth + 1) return;
    var x = Math.max(0, b.offsetLeft - (row.clientWidth - b.offsetWidth) / 2);
    var smooth = ui.prog.sbMoved && !(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
    if (smooth && row.scrollTo) row.scrollTo({ left: x, behavior: 'smooth' }); else row.scrollLeft = x;
    ui.prog.sbMoved = false;
  }
  /** หัวหน้าทีม (แชท 10 / R3-V): ข้อความหลัก "เกมของคุณ: เกมส์ 14, 18" (เลขเกมที่ต้องลงเล่น) — ไม่มี gameSeq ใช้ "คิวของฉัน 3, 7" เดิม */
  function myGamesText(queue, nums) {
    var seqs = (queue || []).filter(function (x) { return x.isMine && x.gameSeq != null && x.gameSeq !== ''; }).map(function (x) { return String(x.gameSeq); });
    return seqs.length ? 'เกมของคุณ: เกมส์ ' + seqs.join(', ') : 'คิวของฉัน ' + nums.join(', ');
  }
  // ---------------- R3-AF: เปิด/ปิดรอบ (แอดมิน) + ลงชื่อรอบ (สมาชิก/แขก LINE) ----------------
  var NEEDS_SID = { program: 1, matching: 1, expenses: 1 };
  /** ไม่มีรอบ open (sessionInfo.session = null) — ต้นแบบมีรอบเสมอ */
  function noSession() { return !!(ui.view && ui.view.session && !ui.view.session.sessionId && ui.role !== 'newcomer'); }
  function todayBkk() { return new Date(Date.now() + 7 * 3600000).toISOString().slice(0, 10); }
  function thDate(d) { try { return d ? dayShort.format(new Date(d + 'T00:00:00+07:00')) : ''; } catch (e) { return d || ''; } }
  var PRICES_FROM_TH = { club: 'ราคาใช้ค่าตั้งล่าสุดของก๊วน', previousSession: 'ราคาคัดจากรอบก่อน', none: 'ยังไม่มีราคา (ให้คนเก็บเงินตั้งราคาก่อนเช็คบิล)' };
  function noSessionPage() {
    if (!isAdmin()) {
      return '<section class="card no-ses" aria-labelledby="ns-t">' + cardHead('ns-t', 'calendar', 'ยังไม่มีรอบเปิด') +
        '<p>ตอนนี้ยังไม่มีรอบนัดที่เปิดอยู่</p>' +
        '</section>';
    }
    var f = ui.ses, h = '<section class="card no-ses ses-open" aria-labelledby="ns-t">' + cardHead('ns-t', 'calendar', 'ยังไม่มีรอบเปิด • เปิดรอบใหม่') +
      '';
    if (ui.sesNote) h += '<p class="note ok" role="status">' + esc(ui.sesNote) + '</p>';
    h += '<div class="ses-grid"><label class="field"><span>วันที่ของรอบ *</span><input type="date" data-model="ses.date" value="' + esc(f.date || todayBkk()) + '"></label>' +
      '<label class="field"><span>จำนวนสนาม</span><select data-model="ses.courts">' + [4, 3, 2, 1].map(function (n) { return opt(String(n), n + ' สนาม', String(f.courts || '4') === String(n)); }).join('') + '</select></label></div>' +
      '<label class="field"><span>หมายเหตุ (ไม่บังคับ)</span><input type="text" maxlength="200" data-model="ses.note" placeholder="เช่น สนามเดิม 19:00–22:00" value="' + esc(f.note || '') + '"></label>' +
      (f.err ? '<p class="field-err" role="alert">' + esc(f.err) + '</p>' : '') +
      '<div class="btn-row">' + btn('เปิดรอบ', 'ses-open', { cls: 'primary', key: 'session' }) + '</div>';
    // เปิดรอบอีกครั้ง — QA-72: ใช้ sessionInfo.lastClosedSession จากเซิร์ฟเวอร์เป็นหลัก (ไม่จำรอบที่ปิดไว้ในเครื่อง เพราะเครื่องอื่นอาจเปิด/ปิดรอบไปแล้ว)
    // ไม่มีค่าจากเซิร์ฟเวอร์ → วันที่ที่เซิร์ฟเวอร์เพิ่งตอบว่ามีรอบแล้ว (SESSION_EXISTS) เท่านั้น; เซิร์ฟเวอร์ตรวจ NOT_LATEST_SESSION เองอีกชั้น
    var lc = ui.view.lastClosed && ui.view.lastClosed.sessionId ? { sessionId: ui.view.lastClosed.sessionId, date: ui.view.lastClosed.date || ui.view.lastClosed.sessionId.replace(/^S/, '') } : null;
    var re = lc || f.reopen;
    if (re) h += '<div class="reopen"><p class="small">รอบวันที่ ' + esc(thDate(re.date) || re.date) + ' ปิดไปแล้ว</p>' +
      btn('เปิดรอบ ' + (thDate(re.date) || re.date) + ' อีกครั้ง', 'ses-reopen', { cls: 'sm', key: 'session', data: { s: re.sessionId, d: re.date } }) + '</div>';
    return h + '</section>';
  }
  /** แอดมิน: แถบรอบที่เปิดอยู่ + ปุ่มปิดรอบ (หน้าโปรแกรม) */
  function sessionAdminCard() {
    var s = ui.view.session || {};
    return '<section class="card ses-admin" aria-labelledby="sa-t">' + cardHead('sa-t', 'calendar', 'รอบที่เปิดอยู่', '<span class="small muted">' + esc(thDate(s.date) || s.label || '') + '</span>') +
      (ui.sesNote ? '<p class="note ok" role="status">' + esc(ui.sesNote) + '</p>' : '') +
      '<div class="btn-row">' + btn('ปิดรอบ', 'ses-close', { cls: 'sm danger', key: 'session', aria: 'ปิดรอบวันที่ ' + (thDate(s.date) || '') }) + '</div>' +
      '</section>';
  }

  // ======================================================================
  // R4-C (138–140): คำขอจัดคู่ — สมาชิกเลือก 3 คน + ตัวเองเป็นคู่ A/B ส่งให้ผู้จัดของรอบอนุมัติเข้าคิว
  // ข้อมูล: programView.myMatchRequests / requestCandidates • matchingView.matchRequests / matchRequestCount (ไม่มีคำขอเพิ่มต่อหน้า)
  // ======================================================================
  var MR_STATUS_CLS = { pending: 'b-warn', approved: 'b-ok', rejected: 'b-muted', withdrawn: 'b-muted', expired: 'b-muted' };
  var MR_NOTE_MAX = 100;
  function mrPerson(id, cands) {
    var c = (cands || []).filter(function (x) { return x.memberId === id; })[0];
    if (c) return { memberId: c.memberId, nickname: c.nickname, level: c.level };
    var m = memberMap()[id];
    return id ? { memberId: id, nickname: m ? m.nickname : plainName(id), level: m ? m.level : null } : null;
  }
  function mrSums(A, B) {
    var all = A.concat(B);
    if (all.some(function (p) { return !p || !L.isLevel(p.level); })) return null;
    return L.teamDelta([A[0].level, A[1].level], [B[0].level, B[1].level]);
  }
  /** แถวคำขอหนึ่งรายการ (ใช้ทั้งหน้าสมาชิกและหน้าผู้จัด) */
  function mrMatch(r) { return matchup(r.teamA, r.teamB, { me: meId() }); }
  function mrRowMember(r) {
    var info = [];
    if (r.status === 'approved' && r.queuePosition) info.push('<b class="mr-pos">คิวที่ ' + r.queuePosition + '</b>');
    else if (r.status === 'approved' && r.gameSeq != null) info.push('เกมส์ ' + esc(r.gameSeq));
    if (r.status === 'rejected' && r.reason) info.push('เหตุผล: ' + esc(r.reason));
    if (r.status === 'expired') info.push(r.expiredCode === 'SESSION_CLOSED' ? 'รอบปิดแล้ว' : 'มีคนในคู่เข้าคิว/สนามแล้ว');
    if (r.note) info.push('“' + esc(r.note) + '”');
    return '<li class="mr-item st-' + esc(r.status) + '" id="mr-' + esc(r.requestId) + '"><div class="mr-top">' + badge(r.statusText || r.status, MR_STATUS_CLS[r.status] || 'b-muted') +
      '<span class="small muted">' + esc(r.requestedTimeBkk || (r.requestedAt ? hhmm(r.requestedAt) : '')) + (r.requestedBy && r.requestedBy.nickname ? ' • ' + esc(r.requestedBy.nickname) : '') + '</span></div>' +
      mrMatch(r) + (info.length ? '<p class="small mr-info">' + info.join(' • ') + '</p>' : '') +
      (r.canWithdraw ? '<div class="btn-row">' + btn('ถอนคำขอ', 'mr-withdraw', { cls: 'sm ghost', key: 'mr-w:' + r.requestId, data: { id: r.requestId } }) + '</div>' : '') + '</li>';
  }
  function matchRequestCard(d) {
    if (!d.requestsSupported || !myId()) return '';
    var mine = d.myMatchRequests || [], cands = d.requestCandidates || [];
    var self = cands.filter(function (x) { return x.memberId === myId(); })[0];
    var hasPending = mine.some(function (r) { return r.status === 'pending'; });
    var f = ui.mr && ui.mr.sid === d.sessionId ? ui.mr : null;
    if (!mine.length && !self && !f) return '';
    var canOpen = !!self && !self.hasPendingRequest && !hasPending;
    var h = '<section class="card mr-card" aria-labelledby="mr-t">' + cardHead('mr-t', 'swap', 'ขอจัดคู่',
      f ? '' : btn(icon(ICON.plus || 'M12 5v14M5 12h14') + '<span>ขอจัดคู่</span>', 'mr-open', { html: true, cls: 'sm primary', disabled: !canOpen, title: canOpen ? '' : (hasPending || (self && self.hasPendingRequest) ? 'มีคำขอรออนุมัติอยู่แล้ว' : 'ยังไม่พร้อมเล่น') }));
    if (f) h += mrComposer(f, cands);
    if (mine.length) h += '<ul class="mr-list" role="list">' + mine.map(mrRowMember).join('') + '</ul>';
    return h + '</section>';
  }
  function mrComposer(f, cands) {
    var slots = f.A.concat(f.B), picked = {}, busy = !!ui.pending['mr-submit'];
    slots.forEach(function (id) { if (id) picked[id] = true; });
    var P = slots.map(function (id) { return mrPerson(id, cands); });
    var s = mrSums(P.slice(0, 2), P.slice(2));
    function slot(i) {
      var p = P[i], self = slots[i] === myId(), act = f.at === i;
      return '<button type="button" class="mr-slot' + (p ? ' filled' : '') + (act ? ' on' : '') + (self ? ' self' : '') + '" data-act="mr-slot" data-i="' + i + '" aria-pressed="' + act + '"' + (self || busy ? ' disabled' : '') +
        ' aria-label="' + (i < 2 ? 'คู่ A' : 'คู่ B') + ' ช่อง ' + (i % 2 + 1) + (p ? ' ' + esc(p.nickname) + (self ? ' (คุณ)' : '') : ' ว่าง') + '">' +
        (p ? '<span class="mr-sn">' + esc(p.nickname) + '</span>' + lv(p.level) : '<span class="mr-plus" aria-hidden="true">+</span><span class="small muted">เลือก</span>') + '</button>';
    }
    var q = (f.q || '').trim().toLowerCase();
    var list = cands.filter(function (c) { return c.memberId !== myId() && (!q || String(c.nickname).toLowerCase().indexOf(q) !== -1); });
    var ready = slots.every(Boolean);
    return '<div class="mr-compose">' +
      '<div class="mr-court"><div class="mr-team ta"><span class="mr-tl">คู่ A</span>' + slot(0) + slot(1) + '</div>' +
      '<div class="mr-vs">' + (s ? '<b>' + s.sumA + ' : ' + s.sumB + '</b><small>ต่าง ' + s.delta + '</small>' : '<b>VS</b>') + '</div>' +
      '<div class="mr-team tb"><span class="mr-tl">คู่ B</span>' + slot(2) + slot(3) + '</div></div>' +
      '<div class="btn-row mr-tools">' + btn('⇄ สลับคู่', 'mr-swap', { cls: 'sm ghost', disabled: busy }) + btn('ล้าง', 'mr-clear', { cls: 'sm ghost', disabled: busy }) + '</div>' +
      '<label class="sr-only" for="mr-q">ค้นหาชื่อ</label><input id="mr-q" type="search" placeholder="ค้นหาชื่อ" data-model="mr.q" data-fk="mrq" value="' + esc(f.q || '') + '">' +
      (list.length ? '<div class="mr-cands" role="group" aria-label="เลือกผู้เล่น">' + list.map(function (c) {
        var on = !!picked[c.memberId], dis = c.hasPendingRequest || busy;
        return '<button type="button" class="mr-cand' + (on ? ' on' : '') + (c.hasPendingRequest ? ' held' : '') + '" data-act="mr-pick" data-id="' + esc(c.memberId) + '" aria-pressed="' + on + '"' + (dis ? ' disabled' : '') +
          (c.hasPendingRequest ? ' title="มีคำขอรออนุมัติอยู่แล้ว"' : '') + '>' + lv(c.level) + '<span>' + esc(c.nickname) + '</span>' + (c.hasPendingRequest ? '<small>มีคำขอแล้ว</small>' : '') + '</button>';
      }).join('') + '</div>' : '<p class="muted">' + (q ? 'ไม่พบชื่อนี้' : 'ยังไม่มีคนที่พร้อมเล่น') + '</p>') +
      '<label class="field mr-note"><span>หมายเหตุ</span><textarea maxlength="' + MR_NOTE_MAX + '" rows="2" data-model="mr.note" data-fk="mrn"' + (busy ? ' disabled' : '') + '>' + esc(f.note || '') + '</textarea>' +
      '<small class="muted mr-cnt">' + (f.note || '').length + '/' + MR_NOTE_MAX + '</small></label>' +
      '<div class="btn-row mr-acts">' + btn('ยกเลิก', 'mr-cancel', { cls: 'ghost', disabled: busy }) +
      btn(icon(ICON.check) + '<span>ส่งคำขอ</span>', 'mr-submit', { html: true, cls: 'primary', key: 'mr-submit', disabled: !ready }) + '</div></div>';
  }
  /** ผู้จัดของรอบ: คำขอที่รออนุมัติ — อนุมัติ (เลือกตำแหน่ง ค่าเริ่มท้ายคิว) / ปฏิเสธ (เหตุผลสั้น) */
  function matchRequestsSection(d) {
    var list = d.matchRequests || [];
    if (!list.length) return '';
    var n = d.queue.length;
    return '<section class="card mr-org" aria-labelledby="mro-t">' + cardHead('mro-t', 'swap', 'คำขอจัดคู่', '<span class="mr-count" aria-label="' + list.length + ' คำขอ">' + list.length + '</span>') +
      '<ul class="mr-list" role="list">' + list.map(function (r) {
        var key = 'mr-o:' + r.requestId, busy = !!ui.pending[key], ap = ui.mra && ui.mra.id === r.requestId ? ui.mra : null;
        var h = '<li class="mr-item st-pending' + (ap ? ' open' : '') + '" id="mro-' + esc(r.requestId) + '"><div class="mr-top"><span class="mr-by">' + esc(r.requestedBy && r.requestedBy.nickname || '') + '</span>' +
          '<span class="small muted">' + esc(r.requestedTimeBkk || (r.requestedAt ? hhmm(r.requestedAt) : '')) + '</span></div>' + mrMatch(r) +
          (r.sumA != null ? '<p class="small">' + sumsLine({ sumA: r.sumA, sumB: r.sumB, delta: r.delta }) + '</p>' : '') +
          (r.note ? '<p class="small mr-info">“' + esc(r.note) + '”</p>' : '') +
          (r.warnings.length ? '<p class="note wait">' + r.warnings.map(function (w) { return esc(api.userTerms(w.message)); }).join('<br>') + '</p>' : '') +
          (r.canApprove === false && r.blockers.length ? '<p class="note err" role="alert">' + r.blockers.map(function (w) { return esc(api.userTerms(w.message)); }).join('<br>') + '</p>' : '');
        if (ap && ap.mode === 'approve') {
          var pos = ap.pos || String(n + 1);
          h += '<div class="mr-decide"><label class="field"><span>ตำแหน่งในคิว</span><select data-model="mra.pos" data-fk="mrp"' + (busy ? ' disabled' : '') + '>' +
            Array.from({ length: n + 1 }, function (_, i) { var v = String(i + 1); return opt(v, v === String(n + 1) ? 'ท้ายคิว (' + v + ')' : 'คิวที่ ' + v, pos === v); }).join('') + '</select></label>' +
            '<div class="btn-row">' + btn('ยกเลิก', 'mra-cancel', { cls: 'ghost', disabled: busy }) + btn(icon(ICON.check) + '<span>อนุมัติเข้าคิว</span>', 'mra-ok', { html: true, cls: 'primary', key: key, data: { id: r.requestId } }) + '</div></div>';
        } else if (ap && ap.mode === 'reject') {
          h += '<div class="mr-decide"><label class="field"><span>เหตุผล</span><input type="text" maxlength="' + MR_NOTE_MAX + '" data-model="mra.reason" data-fk="mrr" value="' + esc(ap.reason || '') + '"' + (busy ? ' disabled' : '') + '></label>' +
            '<div class="btn-row">' + btn('ยกเลิก', 'mra-cancel', { cls: 'ghost', disabled: busy }) + btn('ยืนยันไม่อนุมัติ', 'mrr-ok', { cls: 'danger', key: key, data: { id: r.requestId } }) + '</div></div>';
        } else {
          h += '<div class="btn-row mr-acts">' + btn('ไม่อนุมัติ', 'mra-open', { cls: 'ghost', disabled: busy, data: { id: r.requestId, m: 'reject' } }) +
            btn(icon(ICON.check) + '<span>อนุมัติ</span>', 'mra-open', { html: true, cls: 'primary', disabled: busy || r.canApprove === false, data: { id: r.requestId, m: 'approve' }, title: r.canApprove === false ? 'อนุมัติไม่ได้' : '' }) + '</div>';
        }
        return h + '</li>';
      }).join('') + '</ul></section>';
  }
  /** (147 ข้อ 3) จุดแดงจำนวนคำขอรออนุมัติ — ผู้จัดของรอบเท่านั้น จากข้อมูลหน้าที่โหลดล่าสุด (Program / จัดคู่) */
  function mrDot(r) {
    var n = ui.role === 'organizer' && (r === 'program' || r === 'matching') ? ui.mrCount || 0 : 0;
    return n ? '<span class="nav-dot" aria-label="คำขอจัดคู่รออนุมัติ ' + n + '">' + (n > 9 ? '9+' : n) + '</span>' : '';
  }
  /**
   * แชท 24 (ผู้ใช้สั่ง): การ์ดคิวของฉันแบบกระชับ (มุมมองที่ไม่ใช่ผู้จัด — คู่กับกล่องสนามกระชับ) ให้เห็นคิวแรกโดยไม่ต้องเลื่อน
   *  แถวหลัก: หัว + สถานะ, ข้อความหลัก (สนามที่เรียก/กำลังเล่น/เกมของคุณ + อีก N เกม), ปุ่มเลิกตี/กลับมาตี (≥44px) • รายละเอียด (ลูกแบด/คำอธิบายผลของการกดเลิกตี) แตะเพื่อขยาย
   */
  function myQueueCompact(d, me, nums, called, joinable) {
    var q = d.queue || [], idx = -1;
    q.some(function (x, i) { if (x.isMine) { idx = i; return true; } return false; });
    // QA (161): ห่อ "สนาม N" / "เกมส์ N" / วลีหลัง • ไม่ให้ตัดกลางวลี (ตัดบรรทัดที่ " • " เท่านั้น) — ไม่มีตัวเลขค้างบรรทัดเดี่ยวที่ 360/390
    function nw(t) { return '<span class="nw">' + esc(t) + '</span>'; }
    var main = called ? 'เรียกแล้ว ' + nw('สนาม ' + called.courtId) + ' • ' + nw('ไปที่สนามได้เลย')
      : d.myCourt && d.myCourt.status === 'playing' ? 'กำลังเล่น ' + nw('สนาม ' + d.myCourt.courtId) + (d.myCourt.gameSeq != null ? ' • ' + nw('เกมส์ ' + d.myCourt.gameSeq) : '')
      : null;
    var games = nums.length ? myGamesText(d.queue, nums) : me.status === 'playing' ? (main ? 'ยังไม่มีชื่อในเกมถัดไป' : 'กำลังเล่นอยู่') : 'ยังไม่มีชื่อในคิวล่วงหน้า';
    var ahead = idx === -1 ? '' : idx === 0 ? 'เกมถัดไปคือเกมของคุณ' : 'อีก ' + idx + ' เกมถึงคิวคุณ';
    var rc = can('rest.self') ? restControl(me, true) : '';
    var restBtn = rc && typeof rc === 'object' ? rc.b : '', restNote = rc && typeof rc === 'object' ? rc.note : '';
    // คำตัดสิน 156: บรรทัดสถานะสั้นเห็นบนการ์ดเสมอ (ลงชื่อแล้ว/กลับบ้านแล้ว/เลิกหลังเกมนี้/เลิกตีแล้ว) • คำอธิบายยาวใต้ปุ่มเลิกตี (คำตัดสิน 76) อยู่ใน "รายละเอียด"
    // (161) เลิกตีแล้ว = "กลับมาแล้วต่อท้ายคิว" ต้องเห็นบนการ์ดเสมอ (ไม่ซ่อนใน "รายละเอียด")
    var stLine = me.status === 'registered' ? (joinable ? 'ลงชื่อแล้ว • รอผู้จัดกด "มาแล้ว" ที่สนามจึงเข้าคิว' : 'ลงชื่อแล้ว รอผู้จัดกด "มาแล้ว" เมื่อถึงสนาม')
      : me.status === 'left' ? 'กลับบ้านแล้ว'
      : me.restPending ? restNote // ดูได้อย่างเดียว (คำตัดสิน 76) = ไม่มีคำอธิบายผลของการกด — ป้ายสถานะบอก "เลิกหลังเกมนี้" อยู่แล้ว
      : me.status === 'resting' ? 'เลิกตีแล้ว • ไม่ถูกจัดลงเกม • กลับมาแล้วต่อท้ายคิว' : '';
    var sq = nums.length ? shuttleQueue(d.queue) : '';
    var more = sq + (restNote && !me.restPending && me.status !== 'resting' ? '<p class="small">' + esc(restNote) + '</p>' : '');
    var cls = called ? ' confirmed' : me.status === 'resting' || me.restPending ? ' resting' : nums.length ? ' near' : '';
    return '<section class="hero myq myq-cm' + cls + '" aria-labelledby="myq-t">' +
      '<div class="myq-top"><h2 id="myq-t" class="myq-h">คิวของฉัน</h2>' + statusBadge(me.status, me.restPending) +
        (more ? '<button type="button" class="myq-tg" data-act="myq-more" aria-expanded="' + !!ui.prog.myqOpen + '" aria-controls="myq-more">' + (ui.prog.myqOpen ? 'ซ่อน' : 'รายละเอียด') + '</button>' : '') + '</div>' +
      '<div class="myq-main"><div class="myq-txt">' + (main ? '<p class="myq-big">' + main + '</p>' : '') +
        '<p class="myq-big' + (main ? ' sub' : '') + '">' + esc(games) + '</p>' + (ahead ? '<p class="myq-ahead" role="status"><b>' + esc(ahead) + '</b></p>' : '') + '</div>' +
        (restBtn ? '<div class="myq-act"><div class="restbox' + (readOnly() ? ' ro' : '') + '">' + restBtn + '</div></div>' : '') + '</div>' +
      (stLine ? '<p class="small myq-st">' + esc(stLine) + '</p>' : '') +
      (more && ui.prog.myqOpen ? '<div class="myq-more" id="myq-more">' + more + '</div>' : '') +
      (joinable && me.status === 'registered' ? '<div class="btn-row">' + btn('ยกเลิกลงชื่อ', 'unjoin', { cls: 'sm ghost', key: 'join' }) + '</div>' : '') +
      (joinable && me.status === 'left' ? '<div class="btn-row">' + btn('ลงชื่อรอบนี้อีกครั้ง', 'join', { cls: 'sm', key: 'join' }) + '</div>' : '') + '</section>';
  }
  function pageProgram() {
    var d = ui.page.program;
    if (!d) return stateFrame('empty');
    var h = '', me = d.myStatus ? { memberId: myId(), status: d.myStatus.status, restPending: d.myStatus.restPending } : null;
    function has(c, id) { return c.teamA.concat(c.teamB).some(function (p) { return p && p.memberId === id; }); }
    if (isAdmin()) h += sessionAdminCard(); // R3-AF: แอดมินปิดรอบ (ยืนยันก่อน)
    // R3-AF: ลงชื่อ/ยกเลิกลงชื่อของตนเอง (สมาชิกและแขกที่ล็อกอิน LINE) — เซิร์ฟเวอร์ตรวจสิทธิ์ session.join ซ้ำ
    var joinable = !!(ui.view.actor && ui.view.session && ui.view.session.sessionId);
    if (ui.view.me && ui.view.me.levelStatus === 'pending') h += '<p class="note">ระดับมือของคุณรอผู้จัดหรือแอดมินยืนยัน • ยังไม่ถูกจัดลงเกมจนกว่าจะยืนยัน</p>';
    if (me) {
      var nums = d.myQueueNumbers || [];
      var called = d.courts.filter(function (c) { return c.status === 'called' && has(c, me.memberId); })[0];
      if (compactCourts()) h += myQueueCompact(d, me, nums, called, joinable); else
      h += '<section class="hero myq' + (called ? ' confirmed' : me.status === 'resting' || me.restPending ? ' resting' : nums.length ? ' near' : '') + '" aria-labelledby="myq-t">' +
        cardHead('myq-t', 'user', 'คิวของฉัน', statusBadge(me.status, me.restPending)) +
        (called ? '<p class="big-line">เรียกแล้ว สนาม ' + called.courtId + ' • ไปที่สนามได้เลย</p>' : '') +
        // QA-46: เริ่มเกมทันที (ไม่มีขั้นเรียก) → บอกสนามที่กำลังเล่น
        (!called && d.myCourt && d.myCourt.status === 'playing' ? '<p class="big-line">กำลังเล่น สนาม ' + d.myCourt.courtId + (d.myCourt.gameSeq != null ? ' • เกมส์ ' + d.myCourt.gameSeq : '') + '</p>' : '') +
        '<p class="big-line">' + (nums.length ? myGamesText(d.queue, nums) : me.status === 'playing' ? (d.myCourt && d.myCourt.status === 'playing' ? 'ยังไม่มีชื่อในเกมถัดไป' : 'กำลังเล่นอยู่') : 'ยังไม่มีชื่อในคิวล่วงหน้า') + '</p>' +
        (nums.length ? shuttleQueue(d.queue) : '') +
        (can('rest.self') ? restControl(me) : '') +
        (joinable && me.status === 'registered' ? '<p class="small muted">ลงชื่อแล้ว • รอผู้จัดกด "มาแล้ว" ที่สนามจึงเข้าคิว</p><div class="btn-row">' + btn('ยกเลิกลงชื่อ', 'unjoin', { cls: 'sm ghost', key: 'join' }) + '</div>' : '') +
        (joinable && me.status === 'left' ? '<div class="btn-row">' + btn('ลงชื่อรอบนี้อีกครั้ง', 'join', { cls: 'sm', key: 'join' }) + '</div>' : '') + '</section>';
    } else if (ui.view.actor && ui.role !== 'organizer') {
      // R3-AB (ผู้ใช้สั่ง): สมาชิกทุกคนดูโปรแกรมได้ — ไม่ได้ลงชื่อรอบนี้ (myStatus:null) = ดูอย่างเดียว ไม่มีการ์ดคิวของฉัน/ปุ่มเลิกตี
      h += '<p class="note view-only">คุณยังไม่ได้ลงชื่อรอบนี้ • ดูสนามและคิวได้อย่างเดียว</p>' +
        (joinable ? '<div class="btn-row join-row">' + btn('ลงชื่อรอบนี้', 'join', { cls: 'primary', key: 'join' }) + '</div>' : '');
    } else if (joinable && ui.role === 'organizer') {
      // (112) ผู้จัดที่ไม่อยู่ในรายชื่อรอบ ลงชื่อเล่นเองได้ (ยกเลิกได้จากการ์ดคิวของฉัน)
      h += '<div class="btn-row join-row">' + btn('ลงชื่อรอบนี้ (ลงเล่นเอง)', 'join', { cls: 'sm', key: 'join' }) + '</div>';
    }
    h += matchRequestCard(d); // R4-C
    h += '<section aria-labelledby="ct-t">' + cardHead('ct-t', ROUTES.program.icon, 'สนาม', '', 'h2', 'sec-head') + '<div class="courts"' + (compactCourts() ? ' data-cm="1"' : '') + '>' + // แชท 24: data-cm = กล่องสนามกระชับ (class คงเดิม — ชุดตรวจรับอ้าง class="courts")
      d.courts.map(function (c) { return courtCard(c); }).join('') + '</div></section>';
    var list = d.courts.filter(function (c) { return c.status === 'called'; }).map(function (c) { return queueRow({ teamA: c.teamA, teamB: c.teamB, isMine: me && has(c, me.memberId), needsReplacement: c.needsReplacement }, c.courtId); })
      // QA-45: ใช้เกมถัดไปจากเซิร์ฟเวอร์ (ตัวเดียวกับที่ผู้จัดเห็น รวมกฎเว้นรอบ); เซิร์ฟเวอร์รุ่นเก่าไม่ส่ง → คำนวณสำรองในจอ
      .concat(d.queue.map(function (q) { var nid = d.nextGameId !== undefined ? d.nextGameId : nextQueueId(d.queue); return queueRow(q, null, nid != null && (q.gameId || q.position) === nid); }));
    h += '<section aria-labelledby="q-t">' + cardHead('q-t', 'list', 'คิวล่วงหน้า', '<span class="small muted">' + d.queue.length + ' / ' + d.max + ' เกม</span>', 'h2', 'sec-head') +
      (list.length ? '<ol class="qlist">' + list.join('') + '</ol>' : stateFrame('empty', 'ยังไม่มีเกมในคิว ผู้จัดกำลังจัดโปรแกรม')) + '</section>';
    if (d.roster) h += memberCare(d.roster);
    return h;
  }
  /** (161) ปุ่มข้างชื่อสมาชิกของผู้จัด: "เลิกตี" / "กลับมาตี" (เลิกตีแล้ว) / "ตีต่อ" (เลิกหลังเกมนี้ = ยกเลิก) — คำสั่ง setRest/clearRest เดิม */
  function restBtnFor(p, key) {
    var nick = p.nickname || plainName(p.memberId);
    if (p.restPending) return btn('ตีต่อ', 'rest', { cls: 'sm back', key: key, data: { id: p.memberId, v: '0' }, aria: 'ตีต่อ ยกเลิกเลิกตีของ ' + nick });
    if (p.status === 'resting') return btn('กลับมาตี', 'rest', { cls: 'sm back', key: key, data: { id: p.memberId, v: '0' }, aria: 'กลับมาตี ' + nick });
    return btn('เลิกตี', 'rest', { cls: 'sm rest', key: key, data: { id: p.memberId, v: '1' }, aria: 'เลิกตี ' + nick });
  }
  /** แผงดูแลสมาชิก (ผู้จัดของรอบเท่านั้น — R3-A แอดมินที่ไม่ใช่ผู้จัดทำแทนไม่ได้ จึงไม่ได้รับรายชื่อนี้จากเซิร์ฟเวอร์): ป้ายเลิกตีแล้ว + ปุ่ม เลิกตี/กลับมาตี ข้างชื่อ (161) */
  function memberCare(roster) {
    var f = ui.prog.filter, q = ui.prog.q.trim().toLowerCase();
    var counts = { all: roster.length, ready: 0, resting: 0, playing: 0 };
    roster.forEach(function (p) { if (p.status === 'ready') counts.ready++; if (p.status === 'resting' || p.restPending) counts.resting++; if (p.status === 'playing' || p.status === 'called') counts.playing++; });
    var rows = roster.filter(function (p) {
      if (f === 'ready' && p.status !== 'ready') return false;
      if (f === 'resting' && !(p.status === 'resting' || p.restPending)) return false;
      if (f === 'playing' && !(p.status === 'playing' || p.status === 'called')) return false;
      return !q || (p.nickname + ' ' + p.memberId).toLowerCase().indexOf(q) !== -1;
    });
    return '<section class="card" aria-labelledby="mc-t">' + cardHead('mc-t', 'users', 'ดูแลสมาชิก') +
      '<div class="filters">' + [['all', 'ทั้งหมด'], ['ready', 'พร้อมเล่น'], ['resting', 'เลิกตี'], ['playing', 'อยู่ในสนาม']].map(function (x) {
        return '<button type="button" class="chip" data-act="set" data-k="prog.filter" data-v="' + x[0] + '" aria-pressed="' + (f === x[0]) + '">' + x[1] + ' <span class="cnt">' + counts[x[0]] + '</span></button>';
      }).join('') + '</div>' +
      '<label class="sr-only" for="mc-q">ค้นหาชื่อ</label><input id="mc-q" type="search" placeholder="ค้นหาชื่อหรือรหัส" data-model="prog.q" data-fk="mcq" value="' + esc(ui.prog.q) + '">' +
      '<ul class="plist">' + rows.map(function (p) {
        var resting = p.status === 'resting' || p.restPending, key = 'rest:' + p.memberId;
        var b = p.status === 'registered' || p.status === 'left' ? '' : restBtnFor(p, key);
        return '<li class="prow' + (resting ? ' is-rest' : '') + '"><div class="who">' + lv(p.level) + ' ' + nm(p.memberId) + '<div class="meta">' + statusBadge(p.status, p.restPending) + '</div></div><div class="acts">' + b + '</div></li>';
      }).join('') + '</ul>' + (rows.length ? '' : '<p class="muted">ไม่พบรายชื่อตามตัวกรอง</p>') + '</section>';
  }

  // ======================================================================
  // 2) Historical match — ทุกคนเห็นทุกเกม (R2-7)
  // ======================================================================
  function pageHistory() {
    var d = ui.page.history;
    if (!d) return stateFrame('empty');
    var dates = d.datesWithGames, h = '';
    // R3-P: ไอคอนปฏิทินหน้าแถบเลือกวัน (ชุดเดียวกับหัวการ์ด)
    var picker = '<div class="card datebar"><div class="row between"><div class="db-head"><span class="ch-ico" aria-hidden="true">' + icon(HICON.calendar) + '</span><div><b>' + (d.date ? esc(thaiDay(d.date)) : 'ทุกวัน (ล่าสุดก่อน)') + '</b>' +
      (d.date ? '<div class="small muted">' + d.summary.games + ' เกม • เสมอ ' + d.summary.draws + ' • ผู้เล่น ' + d.summary.players + ' คน</div>' : '') + '</div></div>' +
      (d.date ? btn('ดูทุกวัน', 'hist-date', { cls: 'sm ghost', data: { d: '' } }) : '') + '</div>' +
      '<div class="row datenav">' + btn('‹ วันก่อน', 'hist-date', { cls: 'sm', data: { d: d.prevDate || '' }, disabled: !d.date || !d.prevDate, aria: 'วันที่มีเกมก่อนหน้า' }) +
      '<label class="datefield"><span class="sr-only">เลือกวัน</span><input type="date" data-model="hist.date" value="' + esc(d.date || '') + '" min="' + esc(dates.length ? dates[0].date : '') + '" max="' + esc(d.today > (dates.length ? dates[dates.length - 1].date : '') ? d.today : dates[dates.length - 1].date) + '"></label>' +
      btn('วันถัดไป ›', 'hist-date', { cls: 'sm', data: { d: d.nextDate || '' }, disabled: !d.date || !d.nextDate, aria: 'วันที่มีเกมถัดไป' }) + '</div>' +
      '<div class="chips-scroll" role="group" aria-label="วันที่มีเกม">' + dates.slice().reverse().map(function (x) {
        return '<button type="button" class="chip" data-act="hist-date" data-d="' + x.date + '" aria-pressed="' + (d.date === x.date) + '">' + esc(dayShort.format(keyToDate(x.date))) + ' <span class="cnt">' + x.games + '</span></button>';
      }).join('') + '</div></div>';
    h += picker;
    if (!d.games.length) return h + stateFrame('empty', d.date ? 'ไม่มีเกมที่จบในวันนี้' : 'ยังไม่มีเกมที่จบ');
    var lastDay = null, perDay = {};
    dates.forEach(function (x) { perDay[x.date] = x.games; });
    h += '<ol class="hlist hgrid">' + d.games.map(function (g) {
      var day = g.dateBkk || bkkKey(g.endedAt), sep = '';
      if (!d.date && day !== lastDay) {
        sep = '<li class="hday"><span>' + esc(thaiDay(day)) + '</span>' + (perDay[day] ? '<span class="hday-n">' + perDay[day] + ' เกม</span>' : '') + '</li>'; lastDay = day;
      }
      var cls = g.result === 'DRAW' ? 'draw' : 'win-' + g.result;
      // R3-W: กล่องกะทัดรัด — เหลือเลขเกม + ผล (ตัดเวลาและสนาม) ให้มือถือเห็นหลายคู่ต่อจอ
      // R4-D (141): ป้าย "ชนะ" ย้ายจากป้ายลอยคร่อมขอบกล่องทีม (ทับหัวการ์ด/ชื่อ) มาอยู่ในแถวหัวการ์ด ตรงคอลัมน์ฝั่งที่ชนะ
      var mine = meId() && g.teamA.concat(g.teamB).some(function (p) { return p && p.memberId === meId(); });
      var winTag = '<span class="hg-win">ชนะ</span>';
      return sep + '<li class="hgame ' + cls + (mine ? ' mine' : '') + '"><div class="hg-head"><span class="hg-a">' + (g.result === 'A' ? winTag : '') + '</span>' +
        '<span class="hg-mid">' + (gameNo(g) ? '<span class="hg-no">' + gameNo(g) + '</span>' : '') + (g.result === 'DRAW' ? '<span class="hg-draw">เสมอ</span>' : '') + '</span>' +
        '<span class="hg-b">' + (g.result === 'B' ? winTag : '') + '</span></div>' + evTagHtml(g) + matchup(g.teamA, g.teamB, { result: g.result, me: meId() }) + '</li>';
    }).join('') + '</ol>';
    return h;
  }

  // ======================================================================
  // 3) Matching — ผู้จัดของรอบเท่านั้น
  // ======================================================================
  function mvPlayers() { var o = {}; (ui.page.matching ? ui.page.matching.players : []).forEach(function (p) { o[p.memberId] = p; }); return o; }
  function mLabel(id, P) {
    var p = P[id], m = memberMap()[id], dt = m && m.dupName ? dupInfo(id) : null; // ระดับอยู่ในวงเล็บแล้ว → ต่อท้ายเฉพาะ "คนที่ N"
    return id ? (p ? p.nickname + (dt && !dt.byLevel ? ' ' + dt.text : '') + ' (' + (p.level || '?') + ')' : id) : 'ว่าง';
  }
  function sumsLine(s) { return s ? '<span class="sums">ผลรวม ' + s.sumA + ' : ' + s.sumB + ' • ผลต่าง <b>' + s.delta + '</b></span>' : ''; }
  function teamsMini(A, B, P) { return matchup(A, B, { P: P }); }
  var SOURCE_LABEL = { auto: 'ระบบจัด', semi: 'ล็อกบางคน', manual: 'จัดเอง' };
  function gameTags(g) {
    var t = [];
    if (g.event) t.push(evTagHtml(g)); // R4: เกมประลองยุทธ (ทีมล็อก ห้าม Auto/Semi สลับ — เซิร์ฟเวอร์ปฏิเสธ EVENT_LINEUP_LOCKED)
    if (g.source && SOURCE_LABEL[g.source]) t.push(badge(SOURCE_LABEL[g.source], 'b-muted'));
    if (g.format === 'conditional') t.push(badge('มีเงื่อนไข', 'b-muted'));
    if (g.minLevel) t.push(badge(g.minLevel + ' ขึ้นไป', 'b-muted'));
    if (g.pairType) t.push(badge(api.PAIR_LABEL[g.pairType], 'b-muted'));
    return t.join(' ');
  }
  function pageMatching() {
    var d = ui.page.matching;
    if (!d) return stateFrame('empty');
    var P = mvPlayers();
    // R3-2: กล่องจัดโปรแกรมอยู่เหนือคิวล่วงหน้า
    var left = matchRequestsSection(d) + activeSection(d, P) + planSection(d, P) + queueSection(d, P); // R4-C: คำขอรออนุมัติอยู่บนสุด
    var right = arrivedSection(d, P) + playersSection(d, P) + conditionsSection(d, P);
    return '<div class="org-layout"><div class="main-col">' + left + '</div><aside class="side">' + right + '</aside></div>';
  }
  function activeSection(d, P) {
    if (!d.active.length) return '<section class="card">' + cardHead('', 'play', 'บนสนาม') + '<p class="muted">ยังไม่มีเกมบนสนาม • สนามว่าง ' + d.freeCourts.join(', ') + '</p></section>';
    return '<section class="card" aria-labelledby="ac-t">' + cardHead('ac-t', 'play', 'บนสนาม') + d.active.map(function (g) {
      var k = 'game:' + g.gameId, acts;
      if (g.status === 'called') {
        acts = '<div class="btn-row">' + btn('เริ่มเกม', 'start', { cls: 'primary', key: k, data: { g: g.gameId }, disabled: g.needsReplacement }) +
          btn('ยกเลิกเกม', 'cancel-game', { key: k + ':c', data: { g: g.gameId } }) + '</div>';
      } else {
        // ปุ่มผลใช้ชื่อคู่จริง (ไม่มีคำว่าทีม A/B) — R3-3
        var nA = g.teamA.map(function (id) { return mLabel(id, P).replace(/ \(.*\)$/, ''); }).join(' - ');
        var nB = g.teamB.map(function (id) { return mLabel(id, P).replace(/ \(.*\)$/, ''); }).join(' - ');
        acts = '<div class="result-btns" role="group" aria-label="บันทึกผลสนาม ' + g.courtId + '">' +
          btn('ชนะ ' + esc(nA) + ' <small>2:0</small>', 'result', { html: true, key: k, data: { g: g.gameId, r: 'A' } }) +
          // R4 (X12): เกม Knockout/เกมตัดสินของประลองยุทธไม่มีผลเสมอ (เซิร์ฟเวอร์ปฏิเสธ DRAW_NOT_ALLOWED ซ้ำ)
          (g.event && g.event.noDraw ? '' : btn('เสมอ <small>1:1</small>', 'result', { html: true, key: k, data: { g: g.gameId, r: 'DRAW' } })) +
          btn('ชนะ ' + esc(nB) + ' <small>0:2</small>', 'result', { html: true, key: k, data: { g: g.gameId, r: 'B' } }) + '</div>';
      }
      return '<div class="mgame">' + evTagHtml(g) + '<div class="row between"><b>สนาม ' + g.courtId + (gameNo(g) ? ' <small class="gno">' + gameNo(g) + '</small>' : '') + '</b>' + (g.status === 'playing' ? badge('กำลังเล่น ' + hhmm(g.startedAt), 'b-play') : badge('เรียกแล้ว ' + hhmm(g.calledAt), 'b-reserved')) + '</div>' +
        teamsMini(g.teamA, g.teamB, P) + sumsLine(g.sums) + (g.needsReplacement ? fillControl(g, d, P) : '') + acts + '</div>';
    }).join('') + '</section>';
  }
  /** L6d: ปุ่มหลัก "เติมคนแทน" = Semi เดิม (ล็อก 3 คนที่เหลือ แบ่งทีมใหม่) → ผู้จัดยืนยัน; "ดูตัวเลือกอื่น" = suggestReplacement ≤ 3 ตัวเลือก — ระบบไม่เติมเอง */
  function fillControl(g, d, P) {
    var rf = ui.mt.refill[g.gameId], s = ui.mt.repl[g.gameId];
    var h = '<div class="fill"><div class="row between"><span class="small"><b>ขาด 1 คน</b> ต้องเติมก่อน' + (g.status === 'called' ? 'เริ่มเกม' : 'เรียก') + '</span>' +
      btn(rf ? 'เติมคนแทนใหม่' : 'เติมคนแทน', 'refill', { cls: 'sm primary', key: 'repl:' + g.gameId, data: { g: g.gameId } }) + '</div>';
    if (rf) {
      if (rf.proposal) {
        var o = rf.proposal;
        h += '<div class="option"><p class="small"><b>ข้อเสนอ (ยังไม่บันทึก)</b>: ' + nm(o.memberId) + ' ' + lv((P[o.memberId] || {}).level) + ' • รอ ' + (o.waitedMin == null ? '—' : o.waitedMin + ' นาที') +
          (o.queueNumbers.length ? ' • มีชื่อในคิว ' + o.queueNumbers.join(', ') : '') + '</p>' + teamsMini(o.teamA, o.teamB, P) + sumsLine(o) +
          '<div class="btn-row">' + btn('ยืนยันคนแทน', 'refill-ok', { cls: 'sm primary', key: 'repl:' + g.gameId, data: { g: g.gameId } }) + '</div></div>';
      } else h += '<p class="note">' + esc(rf.message) + '</p>' + (rf.conflicts && rf.conflicts.length ? '<ul class="small">' + rf.conflicts.slice(0, 5).map(function (c) { return '<li>' + esc(c.message) + '</li>'; }).join('') + '</ul>' : '');
    }
    h += '<button type="button" class="linkbtn" data-act="suggest-repl" data-g="' + g.gameId + '" aria-expanded="' + !!s + '">' + (s ? 'ซ่อนตัวเลือกอื่น' : 'ดูตัวเลือกอื่น') + '</button>';
    if (s) {
      if (s.options.length) {
        h += '<p class="small muted">' + esc(s.message || '') + '</p><ul class="repl" role="list">' + s.options.map(function (x) {
          return '<li><button type="button" class="replopt" data-act="pick-repl" data-g="' + g.gameId + '" data-id="' + x.memberId + '">' +
            '<span class="rname">' + nm(x.memberId) + ' ' + lv((P[x.memberId] || {}).level) + (x.anchor ? ' ' + badge('รอนานสุด', 'b-ok') : '') + '</span>' +
            '<span class="rsum">ผลรวม ' + x.sumA + ' : ' + x.sumB + ' • ผลต่าง <b>' + x.delta + '</b></span>' +
            '<span class="rmeta">รอ ' + x.waitedMin + ' นาที' + (x.queueNumbers.length ? ' • มีชื่อในคิว ' + x.queueNumbers.join(', ') : ' • ยังไม่มีชื่อในคิว') + '</span></button></li>';
        }).join('') + '</ul>';
      } else h += '<p class="note">' + esc(s.message || 'ไม่มีตัวเลือก') + '</p>' + (s.conflicts.length ? '<ul class="small">' + s.conflicts.slice(0, 5).map(function (c) { return '<li>' + esc(c.message) + '</li>'; }).join('') + '</ul>' : '');
    }
    return h + '</div>';
  }
  function queueSection(d, P) {
    var STATE_BADGE = { ready: 'b-ok', waiting: 'b-warn', vacancy: 'b-bad', restRound: 'b-warn', blocked: 'b-bad' };
    var free = d.freeCourts;
    var body = d.queue.length ? '<ol class="mqueue">' + d.queue.map(function (q, i) {
      var r = q.readiness || { state: 'blocked', message: '' }, k = 'q:' + q.gameId;
      var sel = ui.mt.court[q.gameId] || free[0] || '';
      var editing = ui.mt.edit && ui.mt.edit.gameId === q.gameId;
      var callCtl = free.length ? '<label class="inline"><span class="sr-only">สนาม</span><select data-model="mt.court.' + q.gameId + '">' + free.map(function (c) { return opt(c, 'สนาม ' + c, +sel === c); }).join('') + '</select></label>' +
        btn('เริ่มเกม', 'call', { cls: r.state === 'ready' ? 'primary sm' : 'sm', key: 'call', data: { g: q.gameId }, disabled: r.state !== 'ready' && r.state !== 'restRound' }) : '<span class="small muted">ไม่มีสนามว่าง</span>';
      return '<li class="mq' + (q.gameId === d.suggestedCallGameId ? ' suggest next' : '') + (editing ? ' editing' : '') + '"><div class="row between"><b>คิว ' + q.position + (gameNo(q) ? ' <small class="gno">' + gameNo(q) + '</small>' : '') + '</b><span>' +
        badge(r.state === 'ready' ? 'พร้อมเริ่ม' : { waiting: 'รอผู้เล่น', vacancy: 'ต้องหาคนแทน', restRound: 'เว้นรอบ', blocked: 'เริ่มไม่ได้' }[r.state], STATE_BADGE[r.state]) + ' ' + gameTags(q) + '</span></div>' +
        teamsMini(q.teamA, q.teamB, P) + sumsLine(q.sums) +
        (r.state !== 'ready' ? '<p class="small why">' + esc(r.message) + '</p>' : '') +
        (q.gameId === d.suggestedCallGameId ? '<p class="small next-tag"><b>คิวถัดไปที่จะลงสนาม</b> (คิวแรกที่พร้อม)</p>' : '') +
        (editing ? editBox(q, d, P) : '') +
        (q.needsReplacement && !editing ? fillControl(q, d, P) : '') +
        '<div class="row qacts">' + callCtl +
        btn(editing ? 'ปิดการแก้' : 'แก้ไข', 'edit-open', { cls: 'sm', key: k, data: { g: q.gameId }, aria: 'แก้ไขผู้เล่นคิว ' + q.position, pressed: editing }) +
        btn('↑', 'move', { cls: 'sm', key: k, data: { g: q.gameId, to: q.position - 1 }, disabled: i === 0, aria: 'เลื่อนคิว ' + q.position + ' ขึ้น' }) +
        btn('↓', 'move', { cls: 'sm', key: k, data: { g: q.gameId, to: q.position + 1 }, disabled: i === d.queue.length - 1, aria: 'เลื่อนคิว ' + q.position + ' ลง' }) +
        btn('ลบ', 'remove', { cls: 'sm danger', key: k, data: { g: q.gameId }, aria: 'ลบคิว ' + q.position }) + '</div>' +
        '<label class="small reasonline">เหตุผล (ถ้าข้ามคิว / คนพร้อมไม่พอสำหรับเว้นรอบ)<input type="text" maxlength="80" data-model="mt.reason.' + q.gameId + '" data-fk="rs-' + q.gameId + '" value="' + esc((ui.mt.reason || {})[q.gameId] || '') + '"></label></li>';
    }).join('') + '</ol>' : stateFrame('empty', 'ยังไม่มีเกมในคิว ใช้กล่อง "จัดโปรแกรม" ด้านบน');
    return '<section class="card" aria-labelledby="mq-t">' + cardHead('mq-t', 'list', 'คิวล่วงหน้า ' + d.queue.length + ' / ' + d.max, '<span class="small muted">สนามว่าง: ' + (free.length ? free.join(', ') : '—') + '</span>') + body + '</section>';
  }

  // ---------- ตัวเลือกผู้เล่น (R3-2): matching.eligibleForSlot กรอง/เรียงตามขั้นต่ำ + รูปแบบคู่; คนไม่ผ่านอยู่ท้ายพร้อมเหตุผล ----------
  function eligibleList(d, o) {
    var key = JSON.stringify(o);
    if (!ui.mt._elig || ui.mt._elig.key !== key || ui.mt._elig.model !== d) ui.mt._elig = { key: key, model: d, r: api.tools.eligible(d, o) };
    return ui.mt._elig.r;
  }
  function playerOptions(d, P, cur, others, o) {
    var r = eligibleList(d, Object.assign({ lockedIds: others.filter(Boolean) }, o || {}));
    var seen = {}, out = opt('', 'ไม่กำหนด (ให้ระบบเลือก)', !cur);
    r.list.forEach(function (x) {
      if (x.memberId !== cur && others.indexOf(x.memberId) !== -1) return;
      seen[x.memberId] = 1;
      var why = !x.eligible ? ' • ไม่ผ่าน: ' + (x.reasons || []).map(function (y) { return y.message; }).join(', ') :
        x.busyNow ? ' • อยู่ในสนาม' : x.position ? ' • ลำดับรอ ' + x.position + (x.waitedMin != null ? ' (' + x.waitedMin + ' นาที)' : '') : '';
      out += opt(x.memberId, mLabel(x.memberId, P) + why, cur === x.memberId, !x.eligible && cur !== x.memberId);
    });
    if (cur && !seen[cur]) out += opt(cur, mLabel(cur, P), true);
    return out;
  }
  /** R3-F: ช่องผู้เล่นแยกเป็นกล่อง "คู่ A" / "คู่ B" — สี กรอบ และหัวกล่องของแต่ละฝั่งต่างกัน */
  function teamBox(side, d, P, slots, model, o) {
    var idx = side === 'A' ? [0, 1] : [2, 3], n = idx.filter(function (i) { return slots[i]; }).length;
    var lvs = idx.map(function (i) { return slots[i] && P[slots[i]] ? P[slots[i]].level : null; });
    var sum = lvs.every(function (x) { return x && L.isLevel(x); }) ? L.teamDelta([lvs[0], lvs[1]], [lvs[0], lvs[1]]).sumA : null;
    return '<div class="teambox t' + side.toLowerCase() + '" role="group" aria-label="คู่ ' + side + '"><div class="tb-head"><span class="tb-tag" aria-hidden="true">' + side + '</span><b>คู่ ' + side + '</b>' +
      '<span class="tb-meta">' + (sum != null ? 'ผลรวม ' + sum : 'เลือกแล้ว ' + n + '/2') + '</span></div>' +
      idx.map(function (i) {
        var id = slots[i], others = slots.filter(function (x, j) { return j !== i; });
        return '<label class="tb-slot' + (id ? ' sel' : '') + '"><span class="tb-lbl">ผู้เล่น ' + (i % 2 + 1) + '</span>' +
          '<select data-model="' + model + '.' + i + '" aria-label="คู่ ' + side + ' ผู้เล่น ' + (i % 2 + 1) + '">' + playerOptions(d, P, id, others, o) + '</select></label>';
      }).join('') + '</div>';
  }
  function slotGrid(d, P, slots, model, o) {
    return '<div class="teams2">' + teamBox('A', d, P, slots, model, o) + '<div class="vs-badge" aria-hidden="true">VS</div>' + teamBox('B', d, P, slots, model, o) + '</div>';
  }
  var PAIR_REASON = { PAIR_TYPE_GENDER_UNSET: 'ยังไม่ระบุเพศ', PAIR_TYPE_MISMATCH: 'เพศไม่ตรงรูปแบบคู่', PAIR_TYPE_SPLIT: 'ผู้เล่นที่ล็อกเพศเดียวกันอยู่ทีมเดียวกัน — ย้ายช่องเอง (ระบบไม่ย้ายให้)',
    PAIR_TYPE_LOCKED_COUNT: 'ล็อกเพศเดียวกันเกินจำนวน', PAIR_TYPE_SHORTAGE: 'คนตามรูปแบบคู่ไม่พอ', PAIR_TYPE_GENDER_FULL: 'เพศนี้ครบแล้ว', PAIR_TYPE_UNKNOWN: 'รูปแบบคู่ไม่ถูกต้อง', REST_PENDING: 'เลิกหลังเกมนี้', RESTING: 'เลิกตีแล้ว' };
  function eligNotes(r) {
    var c = (r.conflicts || []);
    if (!c.length && !r.need) return '';
    return '<ul class="conflicts">' + c.map(function (x) { return '<li>' + esc(x.message || PAIR_REASON[x.code] || x.code) + '</li>'; }).join('') +
      (r.need && r.need.message ? '<li>' + esc(r.need.message) + '</li>' : '') + '</ul>';
  }

  // ---------- กล่องจัดโปรแกรม (R3-2) — ไม่มีปุ่ม Auto/Semi/Manual แล้ว ----------
  function boxOpts() { var m = ui.mt; return { minLevel: m.minLevel || null, pairType: m.pairType || null }; }
  function planSection(d, P) {
    var m = ui.mt, room = d.max - d.queue.length, chosen = m.slots.filter(Boolean).length;
    var lvOpts = opt('', 'ไม่กำหนด', !m.minLevel) + d.levels.map(function (x) { return opt(x, x + ' ขึ้นไป', m.minLevel === x); }).join('');
    var h = '<section class="card plan" aria-labelledby="pl-t"><div class="card-head"><span class="ch-ico" aria-hidden="true">' + icon(ICON.shuffle) + '</span><h2 id="pl-t">จัดโปรแกรม</h2>' +
      '<span class="small muted">คิวว่าง ' + room + ' เกม</span></div>' +
      '<div class="formgrid">' +
      '<label>ระดับมือขั้นต่ำ<select data-model="mt.minLevel">' + lvOpts + '</select></label>' +
      '<label>รูปแบบคู่<select data-model="mt.pairType">' + PAIR_TYPES.map(function (x) { return opt(x[0], x[1], m.pairType === x[0]); }).join('') + '</select></label>' +
      '<label>เงื่อนไข<select data-model="mt.format">' + opt('', 'ไม่กำหนด (= ไม่มีเงื่อนไข)', !m.format) + opt('normal', 'ไม่มีเงื่อนไข', m.format === 'normal') + opt('conditional', 'มีเงื่อนไข', m.format === 'conditional') + '</select></label>' +
      (chosen === 0 ? '<label>จำนวนเกม<select data-model="mt.count"' + (room ? '' : ' disabled') + '>' + Array.from({ length: Math.max(room, 1) }, function (_, i) { return opt(i + 1, (i + 1) + ' เกม', +m.count === i + 1); }).join('') + '</select></label>' : '') +
      '</div><h3 class="small pick-title">เลือกผู้เล่น</h3>' +
      slotGrid(d, P, m.slots, 'mt.slots', boxOpts()) + eligNotes(eligibleList(d, Object.assign({ lockedIds: m.slots.filter(Boolean) }, boxOpts())));
            if (chosen === 4) h += manualResult(d, P);
    // R3-F: ปุ่ม "เติมคิวให้ครบ 10" → "บันทึกคิว" (บันทึกผู้เล่นที่ผู้จัดเลือกเองครบ 4 คนเป็นเกมในคิว); เลือกจำนวนเกมของ Auto ได้ที่ช่อง "จำนวนเกม" เหมือนเดิม
    var c = m.check, canSave = chosen === 4 && c && c.complete && c.ok && room > 0;
    h += '<div class="btn-row plan-actions">' +
      btn(icon(ICON.shuffle) + '<span>Auto Matching' + (chosen && chosen < 4 ? ' (ล็อก ' + chosen + ' คน)' : chosen === 4 ? '' : ' ' + Math.min(+m.count || 1, room) + ' เกม') + '</span>', 'plan',
        { html: true, cls: chosen === 4 ? '' : 'primary', key: 'plan', disabled: !room || chosen === 4, title: chosen === 4 ? 'เลือกครบ 4 คนแล้ว = จัดเอง' : '' }) +
      btn(icon(ICON.save) + '<span>บันทึกคิว</span>', 'save-manual', { html: true, cls: chosen === 4 ? 'primary' : '', key: 'save-plan', disabled: !canSave,
        title: 'เลือกผู้เล่นครบ 4 คนและตรวจผ่าน แล้วบันทึกเป็นเกมในคิว' }) +
      (chosen ? btn('ล้างช่อง', 'clear-slots', { cls: 'ghost' }) : '') + '</div>';
    if (chosen < 4) h += '';
    if (!room) h += '<p class="note">คิวเต็ม 10 เกมแล้ว เรียกหรือลบเกมในคิวก่อน</p>';
    if (chosen < 4) h += planResult(d, P);
    return h + '</section>';
  }
  function nextDraftId(d) { return 'D' + (d.queue.length + 1); }
  function planResult(d, P) {
    var r = ui.mt.plan; if (!r) return '';
    var h = '';
    if (r.ok === false) return '<p class="note">' + esc(r.message) + '</p>';
    if (r.games.length) {
      var de = ui.mt.dedit;
      h += '<div class="drafts" aria-labelledby="dr-t"><div class="drafts-head"><h3 id="dr-t">ร่างโปรแกรม ' + r.games.length + ' เกม</h3>' + badge('ยังไม่บันทึก', 'b-proposed') + '</div>' +
        '' + r.games.map(function (g, i) {
        var editing = de && de.idx === i;
        var head = '<div class="row between draft-head"><b>คิว ' + g.queuePosition + '</b><span class="row tight">' + (g.edited ? badge('ผู้จัดแก้แล้ว', 'b-ok') : '') +
          (g.restGapWaived ? badge('คนพร้อมไม่พอสำหรับเว้นรอบ', 'b-warn') : '') +
          btn(editing ? 'ปิดการแก้' : icon(ICON.edit) + '<span>แก้ไข</span>', 'draft-edit', { html: !editing, cls: 'sm ghost', data: { i: i }, pressed: editing, aria: 'แก้ไขผู้เล่นร่างคิว ' + g.queuePosition }) + '</span></div>';
        if (editing) {
          var changed = de.slots.some(function (x, k) { return x !== de.orig[k]; });
          var okc = de.check && de.check.complete && de.check.ok;
          return '<div class="draft editing' + (ui.flash === 'draft:' + i ? ' flash' : '') + '">' + head + slotGrid(d, P, de.slots, 'mt.dedit.slots', { minLevel: r.minLevel, pairType: r.pairType }) +
            checkView(de.check, P, g.draftId || nextDraftId(d)) +
            '<div class="btn-row">' + btn('ใช้การแก้นี้', 'draft-apply', { cls: 'primary sm', disabled: !changed || !okc, title: !okc ? 'ต้องตรวจผ่านก่อน' : '' }) + btn('ยกเลิก', 'draft-edit', { cls: 'ghost sm', data: { i: i } }) + '</div></div>';
        }
        return '<div class="draft' + (ui.flash === 'draft:' + i ? ' flash' : '') + '">' + head + matchup(g.teamA, g.teamB, { P: P, ab: true }) + sumsLine(g) +
          '<details><summary class="small">เหตุผล (ผู้จัดเท่านั้น)</summary><ul class="reasons">' + (g.reasonsOrganizer || []).map(function (x) { return '<li>' + esc(x) + '</li>'; }).join('') + '</ul></details></div>';
      }).join('') + '<div class="btn-row">' + btn(icon(ICON.save) + '<span>บันทึกคิว ' + r.games.length + ' เกม</span>', 'save-plan', { html: true, cls: 'primary', key: 'save-plan', disabled: !!de }) +
        btn('ล้างร่าง', 'clear-plan', { cls: 'ghost' }) + '</div>' + (de ? '<p class="small muted">ปิดการแก้ร่างก่อนบันทึก</p>' : '') + '</div>';
    }
    if (r.shortfall) {
      h += '<div class="banner ' + (r.unsatisfiable ? 'invalid' : 'info') + '" role="alert"><span class="msg"><span class="tag">' + (r.unsatisfiable && r.format === 'conditional' ? 'จัดคู่ไม่ได้ตามเงื่อนไขที่เลือก' : 'จัดได้ไม่ครบ') + ':</span> ' + esc(r.shortfall.message) + '</span></div>';
    }
    if (r.conflicts.length) h += conflictList(r.conflicts, nextDraftId(d), P);
    h += waiverList(d, P);
    (r.warnings || []).forEach(function (w) { h += '<p class="note">' + esc(w.message || w) + '</p>'; });
    return h;
  }
  function conflictList(list, key, P) {
    var waivable = { mixed: 1, heavy: 1, control: 1, controlled: 1, like: 1, dislike: 1 };
    return '<ul class="conflicts">' + list.map(function (c) {
      var can2 = waivable[c.condition] && c.memberId;
      return '<li><span>' + (c.slot ? '<b>ช่อง ' + c.slot + '</b> ' : '') + esc(c.message || PAIR_REASON[c.code] || c.code) + '</span>' +
        (can2 ? btn('ปลดข้อนี้เฉพาะเกมนี้', 'waive', { cls: 'sm', key: 'waive', data: { key: key, m: c.memberId, c: c.condition }, disabled: ui.mt.waivedThisRound })
          : '<span class="small muted">' + (c.condition === 'ban' ? 'ข้อห้ามของผู้จัด ปลดไม่ได้' : c.condition === 'pairType' || /^PAIR_TYPE/.test(c.code || '') ? 'รูปแบบคู่ ปลดไม่ได้' : '') + '</span>') + '</li>';
    }).join('') + '</ul>' + (ui.mt.waivedThisRound ? '' : '');
  }
  function waiverList(d, P) {
    var w = d.waivers.filter(function (x) { return !x.gameId; });
    if (!w.length) return '';
    return '<div class="waivers"><h4>เงื่อนไขที่ปลดไว้ (ยังไม่บันทึก)</h4><ul>' + w.map(function (x) {
      return '<li>' + esc(mLabel(x.memberId, P)) + ': ' + esc(COND_LABEL[x.condition]) + ' • ' + esc(x.draftOrGameId) + ' ' + btn('คืนค่า', 'unwaive', { cls: 'sm ghost', key: 'waive', data: { key: x.draftOrGameId, m: x.memberId, c: x.condition } }) + '</li>';
    }).join('') + '</ul>' + btn('คำนวณใหม่', ui.mt.slots.filter(Boolean).length === 4 ? 'manual-check' : 'plan', { cls: 'sm', key: 'plan' }) + '</div>';
  }
  /** เลือกครบ 4 = จัดเอง: checkManual (+ เสนอทีมสมดุลกว่า ไม่สลับเอง) */
  function checkView(c, P, waiveKey) {
    if (!c) return '';
    if (!c.complete) return '<p class="small muted">' + esc(c.errors[0].message) + '</p>';
    var h = '<div class="sumbox"><span class="sa">คู่ A <b>' + c.sumA + '</b></span><span class="sb">คู่ B <b>' + c.sumB + '</b></span><span>ผลต่าง <b>' + c.delta + '</b></span>' +
      (c.ok ? '<span class="ok-line">ตรวจผ่าน</span>' : '') + '</div>';
    var errs = (c.errors || []).filter(function (e) { return e.code !== 'CONDITION'; });
    if (errs.length) h += '<ul class="conflicts">' + errs.map(function (e) { return '<li>' + esc(e.message || PAIR_REASON[e.code] || e.code) + '</li>'; }).join('') + '</ul>';
    if (c.conditionResults && c.conditionResults.length) h += '<h4>เงื่อนไขที่ไม่ผ่าน</h4>' + conflictList(c.conditionResults, waiveKey, P);
    else if (c.format === 'conditional') h += '<p class="small ok-line">ผ่านเงื่อนไขของทั้ง 4 คน</p>';
    (c.warnings || []).forEach(function (w) { if (w.code !== 'QUEUE_SKIP') h += '<p class="note">' + esc(w.message) + '</p>'; });
    if (c.queueSkips && c.queueSkips.length) h += '<details class="note"><summary><b>ข้ามคิว ' + c.queueSkips.length + ' คน</b> (ดูรายชื่อ)</summary><ul class="reasons">' + c.queueSkips.slice(0, 8).map(function (s) { return '<li>' + esc(s.message) + '</li>'; }).join('') + '</ul></details>';
    return h;
  }
  function bestSplit(c) {
    var s = c && c.suggestion; if (!s || !s.splits) return null;
    var b = s.splits.filter(function (x) { return x.valid !== false; }).reduce(function (a, x) { return !a || x.delta < a.delta ? x : a; }, null);
    return b && s.current && b.delta < s.current.delta ? b : null;
  }
  function manualResult(d, P) {
    var c = ui.mt.check;
    var h = checkView(c, P, 'MANUAL');
    if (!c || !c.complete) return h;
    h += '<div class="btn-row">' + btn('แนะนำทีมที่สมดุลกว่า', 'suggest', { pressed: ui.mt.showSuggest }) + '</div>';
    if (ui.mt.showSuggest) {
      var b = bestSplit(c);
      h += '<div class="option">' + (b ? '<p><b>ข้อเสนอ</b> (ยังไม่สลับให้): ผลต่าง ' + c.delta + ' → ' + b.delta + '</p>' + teamsMini(b.teamA, b.teamB, P) + sumsLine(b) + btn('ใช้การแบ่งนี้', 'apply-suggest', { cls: 'sm' })
        : '<p>การแบ่งปัจจุบันสมดุลที่สุดแล้ว</p>') + '</div>';
    }
    return h + waiverList(d, P); // ปุ่ม "บันทึกคิว" อยู่ในแถวปุ่มหลักของกล่องจัดโปรแกรม (R3-F)
  }

  // ---------- R3-1 แก้เกมในคิว: เปลี่ยนผู้เล่นทีละคน → editQueuedGame {teamA, teamB, expectedVersion} ----------
  function editBox(q, d, P) {
    var e = ui.mt.edit, o = { minLevel: q.minLevel || null, pairType: q.pairType || null, exceptGameId: q.gameId };
    var changed = e.slots.some(function (x, i) { return x !== e.orig[i]; });
    return '<div class="editbox"><h4>แก้ไขผู้เล่น คิว ' + q.position + '</h4>' +
      slotGrid(d, P, e.slots, 'mt.edit.slots', o) + checkView(e.check, P, q.gameId) +
      '<div class="btn-row">' + btn('บันทึกการแก้', 'edit-save', { cls: 'primary sm', key: 'q:' + q.gameId, disabled: !changed || e.slots.some(function (x) { return !x; }) }) +
      btn('ยกเลิก', 'edit-open', { cls: 'ghost sm', data: { g: q.gameId } }) + '</div></div>';
  }
  function levelCodes() { return (L.LEVELS || []).map(function (x) { return x.code || x; }); }
  /** R3-AD: แขกที่ระดับยังรอยืนยัน → เลือกระดับในแถวแล้วกด "มาแล้ว" = markArrived{level} คำสั่งเดียว (ผู้จัดกำหนดหน้างาน) */
  function guestPending(id) { var m = memberMap()[id]; return isGuest(m) && m.levelStatus === 'pending'; }
  function arrivedSection(d, P) {
    var reg = d.players.filter(function (p) { return p.status === 'registered'; });
    var ready = d.players.filter(function (p) { return p.status === 'ready'; }).length;
    var codes = levelCodes();
    return '<section class="card" aria-labelledby="ar-t">' + cardHead('ar-t', 'arrived', 'มาแล้ว') + '<p class="small muted">พร้อมเล่น ' + ready + ' คน</p>' +
      (reg.length ? '<ul class="plist">' + reg.map(function (p) {
        var gp = guestPending(p.memberId), pick = ui.arrLv[p.memberId] || '';
        var sel = gp ? '<label class="ar-lv"><span class="sr-only">ระดับมือของแขก ' + esc(plainName(p.memberId)) + '</span><select data-model="arrLv.' + esc(p.memberId) + '" aria-describedby="arh-' + esc(p.memberId) + '">' +
          opt('', 'เลือกระดับ', !pick) + codes.map(function (x) { return opt(x, x, pick === x); }).join('') + '</select></label>' : '';
        return '<li class="prow' + (gp ? ' ar-guest' : '') + '"><div class="who">' + (gp ? '' : lv(p.level) + ' ') + nm(p.memberId) +
          (gp ? '<div class="meta" id="arh-' + esc(p.memberId) + '">ระดับรอผู้จัดกำหนด' + (p.level ? ' • แจ้งไว้ ' + esc(p.level) : '') + ' • เลือกระดับแล้วกด "มาแล้ว"</div>' : '') + '</div>' +
          '<div class="acts">' + sel + btn('มาแล้ว', 'arrive', { cls: 'sm primary', key: 'arrive:' + p.memberId, data: { id: p.memberId }, disabled: gp && !pick,
            title: gp && !pick ? 'เลือกระดับมือของแขกก่อน' : '' }) + '</div></li>';
      }).join('') + '</ul>' : '<p class="muted">ทุกคนที่ลงชื่อมาถึงแล้ว</p>') + arrivePicker(d) + guestBox(d) + '</section>';
  }
  /** R3-AF (97): ผู้จัดกด "มาแล้ว" ให้สมาชิกที่ยังไม่ลงชื่อ = ลงชื่อ + มาแล้วในคำสั่งเดียว (เลือกจากรายชื่อสมาชิก) */
  function arrivePicker(d) {
    var inS = {}; d.players.forEach(function (p) { inS[p.memberId] = 1; });
    var rest = (ui.view.members || []).filter(function (m) { return !inS[m.memberId]; })
      .sort(function (a, b) { return plainName(a.memberId).localeCompare(plainName(b.memberId), 'th'); });
    if (!rest.length) return '';
    var pick = ui.arrPick && !inS[ui.arrPick] ? ui.arrPick : '', gp = pick && guestPending(pick), codes = levelCodes();
    return '<div class="arr-pick" role="group" aria-labelledby="ap-t"><p class="small" id="ap-t"><b>มาแล้วแต่ยังไม่ได้ลงชื่อ</b></p><div class="ap-row">' +
      '<label class="ap-sel"><span class="sr-only">เลือกสมาชิกที่มาถึงแต่ยังไม่ลงชื่อ</span><select data-model="arrPick">' + opt('', 'เลือกชื่อ (' + rest.length + ' คน)', !pick) +
      rest.map(function (m) { return opt(m.memberId, plainName(m.memberId) + (isGuest(m) ? ' • แขก' : '') + (m.level ? ' • ' + m.level : m.levelStatus === 'pending' ? ' • ระดับรอยืนยัน' : ''), pick === m.memberId); }).join('') + '</select></label>' +
      (gp ? '<label class="ap-lv"><span class="sr-only">ระดับมือของแขก</span><select data-model="arrPickLv">' + opt('', 'เลือกระดับ', !ui.arrPickLv) + codes.map(function (x) { return opt(x, x, ui.arrPickLv === x); }).join('') + '</select></label>' : '') +
      btn('มาแล้ว', 'arrive-pick', { cls: 'sm primary', key: pick ? 'arrive:' + pick : 'arrive-pick', disabled: !pick || (gp && !ui.arrPickLv), title: gp && !ui.arrPickLv ? 'เลือกระดับมือของแขกก่อน' : '' }) + '</div></div>';
  }
  /** R3-AD: ผู้จัดเพิ่มแขก — แขกหน้างาน (ชื่อเล่น + ระดับ) หรือแขกที่สมัคร LINE แล้วแต่ยังไม่อยู่ในรอบ → addGuest (มาแล้ว = จัดคู่ได้ทันที) */
  function guestBox(d) {
    var g = ui.guest, codes = levelCodes();
    if (!g.open) return '<div class="btn-row">' + btn('เพิ่มแขก', 'guest-open', { cls: 'sm', aria: 'เพิ่มแขก (คนนอกที่มาเล่น) เข้ารอบนี้' }) + '</div>';
    var inSession = {}; d.players.forEach(function (p) { inSession[p.memberId] = 1; });
    var lineGuests = (ui.view.members || []).filter(function (m) { return isGuest(m) && !inSession[m.memberId]; })
      .sort(function (a, b) { return String(a.nickname).localeCompare(String(b.nickname), 'th'); });
    var lvSel = function (model, cur) { return '<select data-model="' + model + '">' + opt('', 'เลือกระดับ', !cur) + codes.map(function (x) { return opt(x, x, cur === x); }).join('') + '</select>'; };
    var h = '<div class="guest-box" role="group" aria-labelledby="gb-t"><h3 id="gb-t">เพิ่มแขก</h3>' +
      ''+
      (lineGuests.length ? seg('guest.mode', [['new', 'แขกหน้างาน'], ['line', 'แขกที่สมัคร LINE แล้ว ' + lineGuests.length]], g.mode) : '');
    if (g.mode === 'line' && lineGuests.length) {
      var pm = lineGuests.filter(function (m) { return m.memberId === g.pick; })[0], need = !!pm && pm.levelStatus === 'pending';
      h += '<label class="field"><span>เลือกแขก</span><select data-model="guest.pick">' + opt('', 'เลือกชื่อ', !g.pick) + lineGuests.map(function (m) {
        return opt(m.memberId, plainName(m.memberId) + (m.levelStatus === 'pending' ? ' (ระดับรอกำหนด)' : m.level ? ' • ' + m.level : ''), g.pick === m.memberId);
      }).join('') + '</select></label>' +
        '<label class="field"><span>ระดับมือ' + (need ? ' *' : ' (ไม่เลือก = ใช้ระดับเดิม)') + '</span>' + lvSel('guest.pickLevel', g.pickLevel) + '</label>';
    } else {
      h += '<label class="field"><span>ชื่อเล่นแขก *</span><input type="text" maxlength="20" autocomplete="off" data-model="guest.nickname" data-fk="guest-nick" value="' + esc(g.nickname) + '"' +
        (g.dup ? ' aria-describedby="gb-dup" aria-invalid="true"' : '') + '></label>' +
        (g.dup ? '<div class="dup-warn" id="gb-dup" role="alert"><p>' + esc(g.dup.message) + '</p><div class="btn-row">' +
          btn('ใช้ชื่อนี้ต่อ', 'guest-dup-ok', { cls: 'sm', key: 'guest', aria: 'เพิ่มแขกชื่อ ' + g.nickname.trim() + ' ต่อ แม้ชื่อซ้ำ' }) +
          '<span class="small muted">หรือแก้ชื่อแล้วกด "เพิ่มแขก"</span></div></div>' : '') +
        '<label class="field"><span>ระดับมือ *</span>' + lvSel('guest.level', g.level) + '</label>';
    }
    if (g.err) h += '<p class="field-err" role="alert">' + esc(g.err) + '</p>';
    return h + '<div class="btn-row">' + btn('เพิ่มแขก', 'guest-add', { cls: 'primary sm', key: 'guest' }) + btn('ยกเลิก', 'guest-close', { cls: 'ghost sm' }) + '</div></div>';
  }
  function playersSection(d, P) {
    var f = ui.mt.pfilter;
    var rows = d.players.filter(function (p) { return f === 'all' || (f === 'resting' ? p.status === 'resting' || p.restPending : p.status === f); })
      .sort(function (a, b) { return (a.rotationRank || 999) - (b.rotationRank || 999) || (a.memberId < b.memberId ? -1 : 1); });
    return '<section class="card" aria-labelledby="pl2-t">' + cardHead('pl2-t', 'users', 'ผู้เล่นในรอบ') + '<div class="filters">' +
      [['ready', 'ลำดับรอ'], ['resting', 'เลิกตี'], ['playing', 'กำลังเล่น'], ['all', 'ทั้งหมด']].map(function (x) { return '<button type="button" class="chip" data-act="set" data-k="mt.pfilter" data-v="' + x[0] + '" aria-pressed="' + (f === x[0]) + '">' + x[1] + '</button>'; }).join('') +
      '</div><ul class="plist">' + rows.map(function (p) {
        var resting = p.status === 'resting' || p.restPending;
        var meta = [p.rotationRank ? 'ลำดับ ' + p.rotationRank : '', p.waitedMin != null ? 'รอ ' + p.waitedMin + ' นาที' : '', // (161) ไม่แสดง "เวลารอก่อนพัก" — กลับมาตี = ต่อท้ายคิว เวลารอเริ่มนับใหม่
          p.queueNumbers.length ? 'อยู่คิว ' + p.queueNumbers.join(', ') : '', 'เล่นแล้ว ' + p.gamesPlayed + ' เกม'].filter(Boolean).join(' • ');
        return '<li class="prow' + (resting ? ' is-rest' : '') + '"><div class="who">' + lv(p.level) + ' ' + nm(p.memberId) + ' ' + statusBadge(p.status, p.restPending) + (p.restRound ? ' ' + badge('เว้นรอบ', 'b-warn') : '') +
          (p.conditions.length ? ' ' + badge('มีเงื่อนไข ' + p.conditions.length, 'b-muted') : '') + '<div class="meta">' + esc(meta) + '</div></div><div class="acts">' +
          (p.status === 'registered' || p.status === 'left' ? '' : restBtnFor(p, 'rest:' + p.memberId)) + '</div></li>';
      }).join('') + '</ul>' + (rows.length ? '' : '<p class="muted">ไม่มีผู้เล่นในกลุ่มนี้</p>') + '</section>';
  }
  function conditionsSection(d, P) {
    var withC = d.players.filter(function (p) { return p.conditions.length; });
    var h = '<section class="card" aria-labelledby="cd-t">' + cardHead('cd-t', 'shield', 'เงื่อนไขการเล่นของสมาชิก') + ''+
      '<ul class="clist">' + withC.map(function (p) {
        return '<li><div>' + lv(p.level) + ' ' + nm(p.memberId) + '<div class="small">' + esc(p.conditions.map(function (c) {
          if (c === 'like') return 'ชอบตีกับ ' + p.prefs.likeIds.map(plainName).join(', ');
          if (c === 'dislike') return 'ไม่ชอบตีกับ ' + p.prefs.dislikeIds.map(plainName).join(', ');
          return COND_LABEL[c] + (c === 'mixed' ? ' (' + ({ M: 'ชาย', F: 'หญิง' }[p.mixedType] || 'ยังไม่ระบุเพศ') + ')' : '');
        }).join(' • ')) + '</div></div>' + btn('แก้', 'prefs-open', { cls: 'sm ghost', data: { id: p.memberId }, aria: 'แก้เงื่อนไขของ ' + p.nickname }) + '</li>';
      }).join('') + '</ul>' +
      '<label class="small">แก้เงื่อนไขของสมาชิก<select data-model="mt.prefsFor">' + opt('', 'เลือกสมาชิก', !ui.mt.prefsFor) +
      d.players.map(function (p) { return opt(p.memberId, mLabel(p.memberId, P), ui.mt.prefsFor === p.memberId); }).join('') + '</select></label>';
    if (ui.mt.prefsFor && ui.prefsForm && ui.prefsForm.memberId === ui.mt.prefsFor) h += prefsEditor(ui.prefsForm, d.players.map(function (p) { return p.memberId; }));
    if (d.organizerBans.length) h += '<h4>ข้อห้ามของผู้จัด (ห้ามเป็นเพื่อนร่วมทีม)</h4><ul class="small">' + d.organizerBans.map(function (b) { return '<li>' + esc(plainName(b.a)) + ' × ' + esc(plainName(b.b)) + '</li>'; }).join('') + '</ul>';
    return h + '</section>';
  }

  // ---------- ตัวแก้เงื่อนไขการเล่น (เจ้าของ / ผู้จัด) ----------
  /** prefsView ของเซิร์ฟเวอร์ (แบนราบ: mixedType อยู่ใน prefs) → ฟอร์ม */
  function prefsToForm(d) {
    return { memberId: d.memberId, nickname: plainName(d.memberId), mixedType: d.mixedType || '', mixed: !!d.mixed, heavy: !!d.heavy, control: !!d.control, controlled: !!d.controlled,
      likeIds: (d.likeIds || []).slice(), dislikeIds: (d.dislikeIds || []).slice(), version: d.version, addLike: '', addDislike: '' };
  }
  function prefsEditor(f, pool) {
    var others = (pool || ui.view.members.map(function (m) { return m.memberId; })).filter(function (id) { return id !== f.memberId; });
    function list(kind, ids) {
      return '<div class="chiplist">' + ids.map(function (id) { return '<span class="pchip">' + esc(plainName(id)) + '<button type="button" data-act="pref-del" data-kind="' + kind + '" data-id="' + id + '" aria-label="เอา ' + esc(plainName(id)) + ' ออก">×</button></span>'; }).join('') + '</div>' +
        '<div class="row"><select data-model="pf.add.' + kind + '" aria-label="เพิ่มชื่อ">' + opt('', 'เพิ่มชื่อ…', true) + others.filter(function (id) { return ids.indexOf(id) === -1; }).map(function (id) { return opt(id, plainName(id), false); }).join('') + '</select></div>';
    }
    function cb(k, label, hint) {
      return '<label class="radio"><input type="checkbox" data-pref="' + k + '"' + (f[k] ? ' checked' : '') + '><span>' + esc(label) + (hint ? '<br><small class="muted">' + esc(hint) + '</small>' : '') + '</span></label>';
    }
    return '<div class="prefs" aria-label="เงื่อนไขการเล่นของ ' + esc(f.nickname) + '"><h3>เงื่อนไขการเล่น • ' + esc(f.nickname) + '</h3>' +
      '' +
      '<fieldset><legend>เพศ (สำหรับรูปแบบคู่)</legend><div class="row">' + [['M', 'ชาย'], ['F', 'หญิง'], ['', 'ไม่ระบุ']].map(function (x) {
        return '<label class="radio"><input type="radio" name="mixedType" data-pref="mixedType" value="' + x[0] + '"' + (f.mixedType === x[0] ? ' checked' : '') + '><span>' + x[1] + '</span></label>';
      }).join('') + '</div></fieldset>' +
      '<fieldset><legend>รูปแบบที่อยากเล่น</legend>' + cb('mixed', 'เน้นตีคู่ผสม', 'เพื่อนร่วมทีมต้องระบุประเภทตรงข้าม') + cb('heavy', 'เน้นตีเกมหนัก', 'คู่แข่งทั้งสองคนระดับเท่าหรือสูงกว่า') +
      cb('control', 'เน้นตีคุม', 'เพื่อนร่วมทีมระดับต่ำกว่า') + cb('controlled', 'เน้นให้คุม', 'เพื่อนร่วมทีมระดับสูงกว่า') +
      (f.control && f.controlled ? '<p class="note err">เลือก "เน้นตีคุม" กับ "เน้นให้คุม" พร้อมกันไม่ได้</p>' : '') + '</fieldset>' +
      '<fieldset><legend>ชอบตีกับ (เพื่อนร่วมทีม)</legend>' + list('like', f.likeIds) + '</fieldset>' +
      '<fieldset><legend>ไม่ชอบตีกับ (เพื่อนร่วมทีม)</legend>' + list('dislike', f.dislikeIds) + '</fieldset>' +
      '<div class="btn-row">' + btn('บันทึกเงื่อนไข', 'prefs-save', { cls: 'primary', key: 'prefs-save', disabled: f.control && f.controlled }) + btn('ยกเลิกการแก้', 'prefs-reset', { cls: 'ghost' }) + '</div></div>';
  }

  // ======================================================================
  // 4) Table score — ตารางคะแนน / สถิติของฉัน
  // ======================================================================
  var BOARD_COLS = [['nickname', 'ชื่อ', 'asc'], ['levelValue', 'มือ', 'desc'], ['played', 'เกม', 'desc'], ['win', 'ชนะ', 'desc'], ['draw', 'เสมอ', 'desc'], ['loss', 'แพ้', 'desc'], ['points', 'คะแนน', 'desc']];
  function sortTh(col, st, act, cls) {
    var on = st.key === col[0], arrow = on ? (st.dir === 'asc' ? '▲' : '▼') : '↕';
    return '<th scope="col"' + (cls ? ' class="' + cls + '"' : '') + ' aria-sort="' + (on ? (st.dir === 'asc' ? 'ascending' : 'descending') : 'none') + '"><button type="button" class="thbtn" data-act="' + act + '" data-k="' + col[0] + '" data-d="' + col[2] + '">' +
      esc(col[1]) + ' <span class="arr" aria-hidden="true">' + arrow + '</span></button></th>';
  }
  function pageTable() {
    var d = ui.page.table; if (!d) return stateFrame('empty');
    var t = ui.tb;
    var tabs = '<div class="tabs" role="tablist">' + [['board', 'ตารางคะแนน'], ['mine', 'สถิติของฉัน']].map(function (x) {
      return '<a role="tab" href="#/table?tab=' + x[0] + '" aria-selected="' + (t.tab === x[0]) + '">' + x[1] + '</a>';
    }).join('') + '</div>' +
      '<div class="filters">' + [['all', 'ทุกวัน'], ['today', 'วันนี้']].map(function (x) { return '<button type="button" class="chip" data-act="tscope" data-v="' + x[0] + '" aria-pressed="' + (t.scope === x[0]) + '">' + x[1] + '</button>'; }).join('') + '</div>';
    return tabs + '<div class="tabpane' + tabAnim('table', t.tab) + '">' + (t.tab === 'mine' ? myStats(d) : board(d)) + '</div>';
  }
  function board(d) {
    var t = ui.tb;
    var rows = d.rows.map(function (r) { var x = Object.assign({}, r); x.levelValue = r.level ? L.value(r.level) : null; return x; });
    if (t.level) rows = rows.filter(function (r) { return r.level === t.level; });
    var sorted = TS.stableSort(rows, t.sort.key, t.sort.dir); // เรียงทั้งชุดก่อนแบ่งหน้า
    var pg = TS.paginate(sorted, t.page, 10);
    var me = actor().memberId;
    // R3-W: เหรียญทอง/เงิน/ทองแดง 3 อันดับแรกของตารางคะแนนรวม (เรียงคะแนนมาก→น้อยแบบค่าเริ่มต้น) — ติดตามคนแม้เปลี่ยนการเรียง/กรองระดับ
    var medal = {};
    TS.stableSort(d.rows.filter(function (r) { return r.played > 0; }), 'points', 'desc').slice(0, 3).forEach(function (r, i) { medal[r.memberId] = i + 1; });
    // R3-P: หัวการ์ดมีไอคอน (ถ้วย) เหมือนการ์ดอื่น
    var h = '<section class="card" aria-labelledby="sb-t">' + cardHead('sb-t', TROPHY, 'อันดับคะแนน', '<span class="small muted">' + pg.total + ' คน</span>') +
      '<div class="row between"><label class="inline">กรองระดับ <select data-model="tb.level">' + opt('', 'ทุกระดับ', !t.level) + L.LEVELS.map(function (x) { return opt(x, x, t.level === x); }).join('') + '</select></label></div>' +
      (pg.total ? '<div class="tablewrap"><table class="std score" aria-label="ตารางคะแนน"><thead><tr><th scope="col" class="rk">#</th>' + BOARD_COLS.map(function (c) { return sortTh(c, t.sort, 'tsort', c[0] === 'levelValue' ? 'lvcol' : ''); }).join('') + '</tr></thead><tbody>' +
        pg.rows.map(function (r, i) {
          // R3-C: ระดับรอยืนยันไม่แสดงเป็นระดับจริง
          var lvc = r.levelPending ? badge('รอยืนยัน', 'b-warn') : lv(r.level);
          var no = (pg.page - 1) * 10 + i + 1, md = medal[r.memberId];
          var rkc = md ? '<span class="rk-medal m' + md + '" title="อันดับ ' + md + ' คะแนนรวม" aria-label="อันดับ ' + md + ' คะแนนรวม">' + icon(MEDAL, 'ico') + '<b>' + md + '</b></span>' : no;
          return '<tr class="' + (r.memberId === me ? 'me' : '') + (md ? ' top' + md : '') + '"><td class="rk">' + rkc + '</td><td class="nmcell">' + (md ? '<span class="rk-medal md-in m' + md + '" aria-hidden="true">' + icon(MEDAL, 'ico') + '<b>' + md + '</b></span>' : '') + nm(r.memberId) + ' <span class="lvin">' + lvc + '</span></td><td class="lvcol">' + lvc + '</td><td>' + r.played + '</td><td>' + r.win + '</td><td>' + r.draw + '</td><td>' + r.loss + '</td><td><b>' + r.points + '</b></td></tr>';
        }).join('') + '</tbody></table></div>' : stateFrame('empty', 'ไม่มีผู้เล่นในระดับนี้')) +
      '<div class="row between pager">' + btn('‹ ก่อนหน้า', 'tpage', { cls: 'sm', data: { p: pg.page - 1 }, disabled: pg.page <= 1 }) + '<span class="small">หน้า ' + pg.page + ' / ' + pg.pages + '</span>' + btn('ถัดไป ›', 'tpage', { cls: 'sm', data: { p: pg.page + 1 }, disabled: pg.page >= pg.pages }) + '</div>' +
      '</section>';
    // R3-R: คู่ที่ชนะมากที่สุด (≤10) ตามตัวกรองของตาราง (ทุกวัน/วันนี้)
    h += rankBox('top-pairs', 'คู่ที่ชนะมากที่สุด', t.scope === 'today' ? 'วันนี้' : 'ทุกวัน', d.topPairs || [], function (x) {
      return [(x.nicknames || []).join(' + '), 'ชนะ ' + x.wins + ' / เล่นด้วยกัน ' + x.games + ' • อัตราชนะ ' + x.winRate + '%'];
    }, 'ยังไม่มีคู่ที่ชนะในช่วงนี้ • จับคู่ลงสนามแล้วมาลุ้นกัน!', 'pair');
    return h;
  }
  /** R3-Q/R3-R: กล่องอันดับ (≤10) — เหรียญทอง/เงิน/ทองแดงอันดับ 1–3, ว่าง = ภาพประกอบเล็ก + ข้อความชวน */
  var MEDAL = 'M8 3h8l-2 6h-4zM12 21a6 6 0 1 0 0-12 6 6 0 0 0 0 12z';
  var TROPHY = 'M8 4h8v5a4 4 0 0 1-8 0zM8 6H5v1a3 3 0 0 0 3 3M16 6h3v1a3 3 0 0 1-3 3M12 13v4M8.5 20h7M10 17h4v3h-4z';
  function rankBox(id, title, scope, list, fmt, emptyText, kind) {
    var rows = (list || []).slice(0, 10).map(function (x, i) {
      var f = fmt(x), rk = i < 3 ? '<span class="rk-medal m' + (i + 1) + '" aria-label="อันดับ ' + (i + 1) + '">' + icon(MEDAL, 'ico') + '<b>' + (i + 1) + '</b></span>' : '<span class="rk-no" aria-label="อันดับ ' + (i + 1) + '">' + (i + 1) + '</span>';
      return '<li class="rk-row" style="--i:' + i + '">' + rk + '<span class="rk-body"><b class="rk-name">' + esc(f[0]) + '</b><small class="rk-sub">' + esc(f[1]) + '</small></span></li>';
    }).join('');
    return '<section class="card rankbox ' + kind + '" id="' + id + '" aria-labelledby="' + id + '-t"><div class="card-head"><span class="ch-ico" aria-hidden="true">' + icon(TROPHY, 'ico') + '</span>' +
      '<h2 id="' + id + '-t">' + esc(title) + '</h2><span class="badge b-muted rk-scope">' + esc(scope) + '</span></div>' +
      (rows ? '<ol class="rk-list">' + rows + '</ol>' : stateFrame('empty', emptyText)) + '</section>';
  }
  function myStats(d) {
    var m = d.myStats; if (!m) return stateFrame('empty', 'ยังไม่มีสถิติของคุณ');
    var l = m.summary, P = {};
    m.games.forEach(function (g) { g.teamA.concat(g.teamB).forEach(function (p) { if (p) P[p.memberId] = p; }); });
    function ids(t) { return t.map(function (p) { return p && p.memberId; }); }
    var h = '<div class="kpis"><div class="kpi"><b>' + l.played + '</b><span>เกม</span></div><div class="kpi"><b>' + l.win + ' / ' + l.draw + ' / ' + l.loss + '</b><span>ชนะ / เสมอ / แพ้</span></div>' +
      '<div class="kpi"><b>' + l.points + '</b><span>คะแนน</span></div><div class="kpi"><b>' + (l.winRatePct == null ? '—' : l.winRatePct + '%') + '</b><span>อัตราชนะ</span></div></div>';
    if (l.played) h += '<div class="wdl" aria-hidden="true">' + [['w', l.win], ['d', l.draw], ['l', l.loss]].filter(function (x) { return x[1]; }).map(function (x) { return '<span class="' + x[0] + '" style="flex:' + x[1] + '">' + x[1] + '</span>'; }).join('') + '</div>';
    // R3-Q: คู่แข่งที่ฉันชนะ/แพ้บ่อย — นับทุกรอบเสมอ (ไม่ตามตัวกรอง) ของตนเองเท่านั้น
    var rv = m.rivals || { beatMost: [], lostMost: [] };
    h += '<div class="grid2 rivals">' +
      rankBox('rv-beat', 'ฉันชนะบ่อยที่สุด', 'ทุกรอบ', rv.beatMost, function (x) { return [x.nickname || 'สมาชิก', 'ชนะ ' + x.wins + ' / เจอกัน ' + x.games + ' เกม']; }, 'ยังไม่มีคู่แข่งที่คุณชนะ', 'win') +
      rankBox('rv-lost', 'ฉันแพ้บ่อยที่สุด', 'ทุกรอบ', rv.lostMost, function (x) { return [x.nickname || 'สมาชิก', 'แพ้ ' + x.losses + ' / เจอกัน ' + x.games + ' เกม']; }, 'ยังไม่มีใครชนะคุณ', 'loss') + '</div>';
    // H2H
    var cand = {}; m.games.forEach(function (g) { ids(g.teamA).concat(ids(g.teamB)).forEach(function (id) { if (id && id !== m.memberId) cand[id] = 1; }); });
    h += '<section class="card">' + cardHead('', 'swap', 'เจอกัน (H2H)') + '<label class="small">เลือกผู้เล่น<select data-model="tb.other">' + opt('', 'เลือกผู้เล่นที่เคยเล่นด้วย', !ui.tb.other) +
      Object.keys(cand).sort().map(function (id) { return opt(id, plainName(id), ui.tb.other === id); }).join('') + '</select></label>';
    if (m.h2h) {
      h += '<div class="grid2">' + [['asOpponents', 'เป็นคู่แข่ง'], ['asTeammates', 'เป็นเพื่อนร่วมทีม']].map(function (x) {
        var b = m.h2h[x[0]];
        return '<div class="h2h"><h3>' + x[1] + '</h3><p><b>' + b.played + '</b> เกม • ชนะ ' + b.win + ' เสมอ ' + b.draw + ' แพ้ ' + b.loss + '</p>' +
          (b.games.length ? '<ul class="small">' + b.games.map(function (g) { return '<li>' + esc(dayShort.format(new Date(g.endedAt))) + ' ' + gameWhen(g, true) + ' • ' + esc(g.setScore) + ' • ' + ({ win: 'ชนะ', draw: 'เสมอ', loss: 'แพ้' }[g.outcome]) + '</li>'; }).join('') + '</ul>' : '<p class="muted small">ยังไม่เคย</p>') + '</div>';
      }).join('') + '</div>';
    }
    h += '</section>';
    // ตารางรายเกม (เรียงได้)
    var gs = ui.tb.gsort;
    var rows = m.games.map(function (g) {
      var mate = ids(g.myTeam === 'A' ? g.teamA : g.teamB).filter(function (id) { return id !== m.memberId; })[0];
      return { g: g, endedAt: g.endedAt, courtId: g.courtId, mate: mate ? (P[mate] || {}).nickname : '', points: g.points, outcome: g.outcome };
    });
    rows = TS.stableSort(rows, gs.key, gs.dir);
    var GC = [['endedAt', 'วันเวลา', 'desc'], ['mate', 'คู่', 'asc'], ['outcome', 'ผล', 'asc'], ['points', 'คะแนน', 'desc']];
    h += '<section class="card">' + cardHead('', ROUTES.table.icon, 'คะแนนรายเกม') + (rows.length ? '<div class="tablewrap"><table class="std games"><thead><tr>' + GC.map(function (c) { return sortTh(c, gs, 'gsort'); }).join('') + '</tr></thead><tbody>' +
      rows.map(function (r) {
        var g = r.g, opp = ids(g.myTeam === 'A' ? g.teamB : g.teamA);
        return '<tr><td>' + esc(dayShort.format(new Date(g.endedAt))) + '<br><small>' + (gameNo(g) ? gameNo(g) + ' • ' : '') + gameWhen(g, true) + ' • สนาม ' + g.courtId + '</small></td><td>' + esc(r.mate) + '<br><small class="muted">พบ ' + esc(opp.map(function (id) { return (P[id] || {}).nickname || id; }).join(', ')) + '</small></td>' +
          '<td>' + esc(g.setScore) + '<br><small>' + ({ win: 'ชนะ', draw: 'เสมอ', loss: 'แพ้' }[g.outcome]) + '</small></td><td><b>' + r.points + '</b></td></tr>';
      }).join('') + '</tbody></table></div>' : stateFrame('empty', 'ยังไม่มีเกมที่จบ')) + '</section>';
    return h;
  }

  // ======================================================================
  // 5) Expenses
  // ======================================================================
  var QR_DEMO = 'data:image/svg+xml;utf8,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 220 220"><rect width="220" height="220" fill="#fff"/><g fill="#c62828">' +
    [[10, 10], [150, 10], [10, 150]].map(function (p) { return '<rect x="' + p[0] + '" y="' + p[1] + '" width="60" height="60" fill="none" stroke="#c62828" stroke-width="10"/><rect x="' + (p[0] + 18) + '" y="' + (p[1] + 18) + '" width="24" height="24"/>'; }).join('') +
    '</g><text x="110" y="115" font-size="22" text-anchor="middle" fill="#c62828" font-family="sans-serif" font-weight="700">ตัวอย่าง</text><text x="110" y="142" font-size="15" text-anchor="middle" fill="#c62828" font-family="sans-serif">ห้ามโอนจริง</text></svg>');
  var PAY_LABEL = { pending_cashier: ['รอคนเก็บเงินยืนยัน', 'b-warn'], needs_review: ['ให้คนเก็บเงินตรวจเพิ่ม', 'b-warn'], paid: ['ชำระแล้ว', 'b-ok'], rejected: ['สลิปไม่ผ่าน ส่งใหม่ได้', 'b-bad'] };
  /** R3-I: ยอดค้างของบิล (= dueSatang − ยอดที่ยืนยันแล้ว) — เซิร์ฟเวอร์ส่ง outstandingSatang; บิลรุ่นก่อน R3-I ใช้ยอดบิลเดิม */
  function outstanding(b) {
    if (typeof b.outstandingSatang === 'number') return b.outstandingSatang;
    return b.status === 'paid' ? 0 : b.totalSatang;
  }
  /** สถานะของบิลแต่ละคน (QA-28: อ่านจากบิลของคนนั้น ไม่อิง billsFrozenAt ของรอบ) */
  function billState(b, plan, cashier) {
    if (b.status === 'draft') {
      if (unconfirmedBlock(b, plan)) return ['รอยืนยันลูก', 'b-warn'];
      if (plan && !plan.whole) return ['พร้อมเช็คบิล', 'b-muted'];
      return ['ร่าง ยอดยังเปลี่ยนได้', 'b-warn'];
    }
    // R3-J: ยอดลดหลังปรับปรุงบิลแต่จ่ายแล้ว → ต้องคืน (สถานะระดับบิล ไม่ใช่สถานะสลิป)
    if (b.refundDueSatang > 0) return cashier ? ['ต้องคืนเงิน', 'b-warn'] : ['รอรับเงินคืน', 'b-warn'];
    if (b.status !== 'paid' && billAdjustments(b).length && (b.netPaidSatang || b.paidSatang || 0) > 0 && outstanding(b) > 0 &&
      !(b.payment && (b.payment.status === 'pending_cashier' || b.payment.status === 'needs_review'))) return ['ค้างส่วนเพิ่มจากปรับปรุงบิล', 'b-warn'];
    if (b.status === 'paid') return ['ชำระแล้ว', 'b-ok'];
    if (b.payment && (b.payment.status === 'pending_cashier' || b.payment.status === 'needs_review')) return PAY_LABEL[b.payment.status];
    if (billExtras(b).length && (b.paidSatang || 0) > 0) return ['ค้างรายการเพิ่มเติม', 'b-warn'];
    if (b.payment && PAY_LABEL[b.payment.status]) return PAY_LABEL[b.payment.status];
    return ['รอชำระ', 'b-muted'];
  }
  /** บิลร่างนี้ถูกบล็อกเพราะลูกยังไม่ยืนยัน (R3-H) — ตามเซิร์ฟเวอร์ (bill.blocking) หรือที่หน้าคนเก็บเงินคำนวณจากเกม */
  /** เกมที่บล็อกบิลนี้จากเซิร์ฟเวอร์ (blocking[].games = เฉพาะเกมของคนนั้น: gameId, courtId, startedAt) */
  function blockGames(b) {
    var out = [];
    (b.blocking || []).forEach(function (w) { if (w.code === 'SHUTTLE_COUNT_UNCONFIRMED') (w.games || []).forEach(function (g) { if (g && g.courtId != null) out.push(g); }); });
    return out;
  }
  /** รหัสสมาชิกในข้อความเซิร์ฟเวอร์ (เช่น "M039 มาร่วมรอบ...") → ชื่อเล่นที่ผู้ใช้รู้จัก */
  // รองรับทั้ง "M001 ..." และ "ต้น #M001 ..." (ชื่อเล่นตามด้วยรหัส) → แสดงชื่อเล่นเท่านั้น; รหัสที่ไม่รู้จักแสดงเป็น "สมาชิก" ไม่โชว์รหัสภายใน
  function labelMembers(msg) {
    var map = memberMap();
    function who(id) { return map[id] ? plainName(id) : 'สมาชิก'; }
    return String(msg == null ? '' : msg)
      .replace(/(\S+)\s*#(M\d{3,})\b/g, function (all, pre, id) { return map[id] && pre === map[id].nickname ? who(id) : pre + ' ' + who(id); })
      .replace(/#?\bM\d{3,}\b/g, function (id) { return who(id.replace(/^#/, '')); });
  }
  function unconfirmedBlock(b, plan) {
    if (b.status !== 'draft') return false;
    return (b.blocking || []).some(function (w) { return w.code === 'SHUTTLE_COUNT_UNCONFIRMED'; }) || !!(plan && plan.blockedBy[b.memberId]);
  }
  /** ข้อความถึงสมาชิกที่บิลยังเช็คไม่ได้เพราะลูกยังไม่ยืนยัน (ร่าง — รอหัวหน้าทีมยืนยันถ้อยคำ) */
  function blockedMemberText(games) {
    var g = (games || []).map(gameLabel);
    // R3-M / R3-V: ชื่อเกมขึ้นต้น "เกมส์ N" อยู่แล้ว → ไม่เติม "เกม " ซ้ำ
    g = g.map(function (l) { return /^เกมส์ /.test(l) ? l : 'เกม ' + l; });
    return 'รอคนเก็บเงินยืนยันจำนวนลูก' + (g.length ? 'ของ' + g.join(', ') : 'ของเกมที่คุณเล่น') + ' • ยังไม่ต้องโอนตอนนี้ ยอดอาจเปลี่ยนเล็กน้อย เมื่อเช็คบิลแล้วจะเห็น QR ที่หน้านี้';
  }
  function ocrLine(o) {
    if (!o) return '';
    function m(v, label) { return '<li>' + label + ': ' + (v === true ? 'ตรง' : v === false ? '<b>ไม่ตรง</b>' : 'อ่านไม่ได้') + '</li>'; }
    return '<ul class="small ocr">' + m(o.amountOk, 'ยอดเงิน') + m(o.accountOk, 'เลขบัญชีผู้รับ') + m(o.nameOk, 'ชื่อผู้รับ') + '</ul>';
  }
  var LINE_LABEL = { court: 'ค่าสนาม', shuttle: 'ค่าลูก', drink: 'น้ำ' };
  /** บรรทัดบิล: ค่าลูกบอกเกมเป็น "สนาม • เวลา" (ref = gameId) และแทนรหัสเกมในหมายเหตุ */
  function lineRow(l, byId) {
    // QA-36: บรรทัดค่าลูกมี courtId/startedAt จากเซิร์ฟเวอร์ (เวลาเริ่ม = เดียวกับรายการปรับปรุงบิล) — ใช้ก่อน แล้วค่อยหาจากข้อมูลเกม
    var g = l.type !== 'shuttle' ? null : l.courtId != null && l.startedAt ? { gameId: l.gameId || l.ref, gameSeq: l.gameSeq != null ? l.gameSeq : (byId[l.ref] || {}).gameSeq, courtId: l.courtId, startedAt: l.startedAt } : l.ref && byId[l.ref] ? byId[l.ref] : null;
    var n0 = l.note ? labelGames(String(l.note).replace(/^รายการเพิ่มเติมหลังเช็คบิล:\s*/, ''), byId) : '';
    // R3-M / R3-V: หมายเหตุจาก billing อาจขึ้นต้น "เกมส์ N • " (หรือแบบเดิม "เกม #N • ") อยู่แล้ว → ตัดออกเมื่อหน้าจอใส่ชื่อเกมเอง (ไม่ซ้ำ)
    if (g && n0) n0 = n0.replace(/^เกม(?:ส์\s*|\s*#)\d+\s*•\s*/, '');
    var note = g ? gameLabel(g) + (n0 ? ' • ' + n0 : '') : n0;
    return '<tr><td>' + esc(LINE_LABEL[l.type] || l.type) + (note ? ' <small class="muted">' + esc(note) + '</small>' : '') + '</td><td>' + baht(l.amountSatang) + '</td></tr>';
  }
  /** R3-I: กล่อง "รายการเพิ่มเติม" ต่อท้ายบิลที่เช็คแล้ว (ชุดละครั้งที่ออก) + ยอดเรียกเก็บรวม / จ่ายแล้ว / ยอดค้างใหม่ — บิลเดิมไม่เปลี่ยน */
  /** ยอดเรียกเก็บรวม / จ่ายแล้ว / คืนแล้ว / ยอดค้างใหม่ หรือ ต้องคืน (R3-I + R3-J) */
  function moneyRows(b, label) {
    var due = typeof b.dueSatang === 'number' ? b.dueSatang : null;
    var paid = typeof b.paidSatang === 'number' ? b.paidSatang : 0, refunded = b.refundedSatang || 0;
    return (due != null ? '<tr class="sub"><td>ยอดเรียกเก็บรวม <small class="muted">(' + esc(label) + ')</small></td><td>' + baht(due) + '</td></tr>' : '') +
      (paid ? '<tr class="sub"><td>จ่ายแล้ว</td><td>−' + baht(paid) + '</td></tr>' : '') +
      (refunded ? '<tr class="sub"><td>คืนเงินแล้ว</td><td>+' + baht(refunded) + '</td></tr>' : '') +
      (b.refundDueSatang > 0 ? '<tr class="total refund"><td>ต้องคืน</td><td>' + baht(b.refundDueSatang) + '</td></tr>'
        : '<tr class="total"><td>ยอดค้างใหม่</td><td>' + baht(outstanding(b)) + '</td></tr>');
  }
  /** R3-J: รายการปรับปรุงบิล (แก้จำนวนลูกหลังเช็คบิล) ต่อท้ายบิลเดิม — เหตุผลระบบสร้างอัตโนมัติ */
  function billAdjustments(b) { return Array.isArray(b.adjustments) ? b.adjustments : []; }
  function adjustBlock(b, adj, byId, withExtras) {
    var rows = adj.map(function (x) {
      var reason = x.reason ? labelGames(api.userTerms(x.reason), byId) : 'แก้จำนวนลูก';
      return '<tr><td>' + esc(reason) + (x.adjustedAt ? ' <small class="muted">• ปรับเมื่อ ' + hhmm(x.adjustedAt) + '</small>' : '') + '</td><td>' +
        (x.amountSatang ? signedBaht(x.amountSatang) : baht(0)) + '</td></tr>';
    }).join('');
    return '<div class="adj-bill"><p class="extra-h"><b>รายการปรับปรุงบิล</b> <small class="muted">แก้จำนวนลูกหลังเช็คบิล • บิลเดิมไม่เปลี่ยน</small></p>' +
      '<table class="lines">' + rows + moneyRows(b, withExtras ? 'บิลเดิม + เพิ่มเติม + ปรับปรุง' : 'บิลเดิม + ปรับปรุง') + '</table></div>';
  }
  function extraBlock(b, ex, byId, noTotals) {
    var sets = ex.map(function (x) {
      var rows = (x.lines || []).filter(function (l) { return l.type !== 'roundup' && l.type !== 'rounding'; }).map(function (l) { return lineRow(l, byId); }).join('');
      return '<tr class="sub ex-h"><td colspan="2">ชุดที่ ' + esc(x.seq || 1) + (x.issuedAt ? ' • ออกเมื่อ ' + hhmm(x.issuedAt) : '') + '</td></tr>' + rows +
        (x.roundUpSatang ? '<tr class="sub"><td>ปัดขึ้นเป็นบาทเต็ม <small class="muted">(เข้าก๊วน)</small></td><td>+' + baht(x.roundUpSatang) + '</td></tr>' : '') +
        '<tr class="ex-sum"><td>รวมชุดที่ ' + esc(x.seq || 1) + '</td><td>' + baht(x.totalSatang) + '</td></tr>';
    }).join('');
    return '<div class="extra-box"><p class="extra-h"><b>รายการเพิ่มเติม</b> <small class="muted">ตีต่อหลังเช็คบิล • บิลเดิมไม่เปลี่ยน</small></p>' +
      '<table class="lines">' + sets + (noTotals ? '' : moneyRows(b, 'บิลเดิม + เพิ่มเติม')) + '</table></div>';
  }
  /** บิล: แสดงยอดก่อนปัด / ปัดขึ้นเป็นบาท / หลังปัด (R3-A ROUND_UP_BAHT) + รายการเพิ่มเติม (R3-I) */
  function billCard(b, opts) {
    var plan = opts.plan || null, st = billState(b, plan, !!opts.cashier);
    var byId = plan ? plan.byId : (opts.games || {});
    var lines = b.lines.filter(function (l) { return l.type !== 'roundup' && l.type !== 'rounding'; });
    // ข้อความบล็อก: ลูกยังไม่ยืนยัน → บอกเกมเป็น "สนาม • เวลา" (คนเก็บเงิน) หรือข้อความสุภาพ (สมาชิก); ข้ออื่นแทนรหัสเกมด้วยชื่อเกม
    var blk = '';
    if (unconfirmedBlock(b, plan)) {
      var gs = plan && (plan.blockedBy[b.memberId] || []).length ? plan.blockedBy[b.memberId] : blockGames(b);
      blk = opts.cashier ? 'รอยืนยันลูก' + (gs.length ? ': ' + gs.map(gameLabel).join(', ') : '') + ' • เช็คบิลคนนี้ได้หลังยืนยัน' : blockedMemberText(gs);
    }
    var others = (b.blocking || []).filter(function (w) { return w.code !== 'SHUTTLE_COUNT_UNCONFIRMED'; }).map(function (w) { return labelMembers(labelGames(api.userTerms(w.message), byId)); });
    if (blk) others.unshift(blk);
    // R3-I: เกมหลังเช็คบิลที่ยังไม่ออกรายการเพิ่มเติม
    // R3-M: pendingExtraGames[] (gameSeq/courtId/startedAt จากเซิร์ฟเวอร์) ก่อน แล้วค่อยหาจากข้อมูลเกม
    var pg = {}; (b.pendingExtraGames || []).forEach(function (g) { if (g && g.gameId) pg[g.gameId] = g; });
    var pend = (b.pendingExtraGameIds || []).map(function (id) { var g = pg[id] && pg[id].courtId != null ? pg[id] : byId[id]; return g ? gameLabel(g) : null; });
    var pendD = (b.pendingExtraDrinkIds || []).length;
    if (pendD) others.push((opts.cashier ? 'ลงน้ำหลังเช็คบิล รอออกรายการเพิ่มเติม ' : 'มีน้ำที่ลงหลังเช็คบิล คนเก็บเงินจะเพิ่มเป็นรายการเพิ่มเติม ') + pendD + ' รายการ');
    if (pend.length) others.push((opts.cashier ? 'ตีต่อหลังเช็คบิล รอออกรายการเพิ่มเติม' : 'มีเกมที่ตีต่อหลังเช็คบิล คนเก็บเงินจะเพิ่มค่าลูกเป็นรายการเพิ่มเติม') +
      (pend.filter(Boolean).length ? ': ' + pend.filter(Boolean).join(', ') : ' ' + pend.length + ' เกม'));
    // หัวหน้าทีมตัดสิน (รอบ 7 ข้อ 11): หน้าสมาชิกซ่อนชุดรายการเพิ่มเติมที่ยอด 0 บาท — หน้าคนเก็บเงินแสดงครบตามเดิม
    var ex = billExtras(b).filter(function (x) { return opts.cashier || (x.totalSatang || 0) !== 0; }), adj = billAdjustments(b);
    return '<article class="card bill' + (blk ? ' blocked' : '') + (ex.length ? ' has-extra' : '') + (adj.length ? ' has-adjust' : '') + '">' +
      cardHead('', 'bill', opts.title || nm(b.memberId), badge(st[0], st[1]), 'h3') +
      (opts.sub ? '<p class="small muted">' + esc(opts.sub) + '</p>' : '') +
      (opts.top || '') + // R3-T: ปุ่มเช็คบิล (ของตนเอง / รายคน) ติดหัวบิล กดได้โดยไม่ต้องเลื่อนหา
      '<table class="lines">' + lines.map(function (l) { return lineRow(l, byId); }).join('') +
      '<tr class="sub"><td>ยอดก่อนปัดเศษ</td><td>' + baht(b.subtotalSatang) + '</td></tr>' +
      '<tr class="sub"><td>ปัดขึ้นเป็นบาทเต็ม <small class="muted">(เข้าก๊วน)</small></td><td>' + (b.roundUpSatang ? '+' + baht(b.roundUpSatang) : baht(0)) + '</td></tr>' +
      '<tr class="total"><td>' + (ex.length || adj.length ? 'ยอดบิลเดิม' : 'ยอดที่ต้องจ่าย') + '</td><td>' + baht(b.totalSatang) + '</td></tr></table>' +
      (ex.length ? extraBlock(b, ex, byId, adj.length > 0) : '') +
      (adj.length ? adjustBlock(b, adj, byId, ex.length > 0) : '') +
      (others.length ? '<div class="note' + (blk || pend.length || pendD ? ' wait' : '') + '">' + others.map(esc).join('<br>') + '</div>' : '') +
      payMethodLine(b.payment) + // R3-AF: รับชำระทาง เงินสด/เงินโอน/สลิป + ผู้รับ
      (b.payment && b.payment.ocrCheck && opts.showOcr ? '<p class="small"><b>ผลอ่านสลิป (' + (LIVE ? 'OCR' : 'OCR จำลอง') + ' — ไม่ใช่หลักฐานเงินเข้า)</b></p>' + ocrLine(b.payment.ocrCheck) : '') +
      (opts.extra || '') + '</article>';
  }
  var PAY_METHOD_TH = { cash: 'เงินสด', transfer: 'เงินโอน', slip: 'สลิปในแอป' };
  function payMethodLine(p) {
    if (!p || p.status !== 'paid' || !p.method || !PAY_METHOD_TH[p.method]) return '';
    return '<p class="small pay-method">รับชำระทาง <b>' + esc(PAY_METHOD_TH[p.method]) + '</b>' + (p.verifiedBy ? ' • ผู้รับ ' + esc(plainName(p.verifiedBy)) : '') + '</p>';
  }
  /**
   * R3-AF: คนเก็บเงินรับชำระหน้างาน (เงินสด / เงินโอน ไม่มีสลิปในแอป) — ยอด = ยอดค้างพอดี (เซิร์ฟเวอร์ตรวจ AMOUNT_MISMATCH)
   * เลือกวิธีก่อน → ยืนยันในหน้าต่าง → recordManualPayment {billId, billVersion, amountSatang, method}
   */
  function manualPayBox(b) {
    var due = outstanding(b), m = (ui.cash.payM || {})[b.billId] || '', k = 'mp:' + b.billId, name = plainName(b.memberId);
    return '<div class="paybox mpay" role="group" aria-label="รับชำระของ ' + esc(name) + '"><p class="small"><b>รับชำระหน้างาน</b> • ยอดค้าง ' + baht(due) + '</p>' +
      '<div class="seg" role="group" aria-label="วิธีรับเงิน">' + [['cash', 'เงินสด'], ['transfer', 'เงินโอน']].map(function (x) {
        return '<button type="button" data-act="pay-m" data-b="' + esc(b.billId) + '" data-v="' + x[0] + '" aria-pressed="' + (m === x[0]) + '">' + x[1] + '</button>';
      }).join('') + '</div>' +
      '<div class="btn-row">' + btn(m ? 'รับ' + PAY_METHOD_TH[m] + ' ' + baht(due) : 'เลือกวิธีรับเงินก่อน', 'pay-manual', { cls: 'sm primary', key: k, disabled: !m,
        data: { b: b.billId, v: b.billVersion, a: due, m: b.memberId }, aria: m ? 'บันทึกรับ' + PAY_METHOD_TH[m] + ' ' + baht(due) + ' จาก ' + name : '' }) + '</div>' +
      '</div>';
  }
  function sessionLabel(b) { return b.sessionId === sid() ? 'รอบนี้' : 'รอบ ' + b.sessionId.replace(/^S/, ''); }
  // ---------------- R3-T: เช็คบิลรายคน (สมาชิกเช็คของตนเอง / คนเก็บเงินเลือกรายคน) ----------------
  // ข้อมูลจากเซิร์ฟเวอร์เท่านั้น: billsView.selfFreeze (ของตนเอง) • bills[].freeze / cashierView.attendees[].freeze (คนเก็บเงิน)
  // { canFreeze, kind:'freeze'|'extras'|'billed'|null, code, reason, billId, blockers:[{code,message,games:[{gameId,gameSeq,courtId,startedAt}]}] }
  /** เหตุผลที่กดไม่ได้ เป็นภาษาง่าย อ้าง "เกมส์ N" (ข้อความเซิร์ฟเวอร์ → แทนรหัสสมาชิก/เกมที่หลุดมา) */
  function freezeReasons(f, self) {
    var out = (f.blockers || []).map(function (b) {
      var gs = (b.games || []).filter(Boolean), byId = {};
      gs.forEach(function (g) { byId[g.gameId] = g; });
      var msg = labelMembers(labelGames(api.userTerms(b.message || ''), byId));
      var nos = gs.map(gameNo).filter(Boolean);
      // ข้อความไม่มีเลขเกม แต่เซิร์ฟเวอร์ส่งเกมมา → เติม "เกมส์ N" ให้รู้ว่าเกมไหน
      if (nos.length && !GAME_NO_RE.test(msg)) msg = nos.join(', ') + ' • ' + msg;
      return msg;
    }).filter(Boolean);
    if (!out.length && f.reason) out.push(labelMembers(api.userTerms(f.reason)));
    if (!out.length && f.code) out.push(api.freezeErrorText({ code: f.code }, self));
    return out;
  }
  /** เกมที่บล็อก (ใช้ทำปุ่ม "ไปยืนยัน" ของคนเก็บเงิน) */
  function freezeGames(f) {
    var seen = {}, out = [];
    (f.blockers || []).forEach(function (b) { (b.games || []).forEach(function (g) { if (g && g.gameId && !seen[g.gameId]) { seen[g.gameId] = 1; out.push(g); } }); });
    return out;
  }
  /** กล่องปุ่มเช็คบิล — self = หน้าสมาชิก (ของตนเอง), ไม่ใช่ = คนเก็บเงินเช็คให้สมาชิกที่เลือก */
  function freezeBox(f, memberId, self) {
    if (!f || f.kind === 'billed') return ''; // เช็คแล้ว: ป้ายสถานะ + QR/สลิปของบิลบอกอยู่แล้ว
    var name = plainName(memberId), who = self ? 'ของคุณ' : 'ของ ' + name;
    var key = self ? 'self-freeze' : 'freeze-m:' + memberId, act0 = self ? 'self-freeze' : 'freeze-m';
    var why = self ? 'sfz-why' : 'mfz-why-' + memberId;
    var extras = f.kind === 'extras';
    var label = extras ? (self ? 'ออกรายการเพิ่มเติมของฉัน' : 'ออกรายการเพิ่มเติม') : self ? 'เช็คบิล' : 'เช็คบิล ' + name;
    var b = btn(icon(ICON.check) + '<span>' + esc(label) + '</span>', act0, { html: true, cls: 'primary fz-btn', key: key, data: { m: memberId },
      disabled: !f.canFreeze, describedby: f.canFreeze ? '' : why, busyText: 'กำลังเช็คบิล…',
      aria: f.canFreeze ? (extras ? 'ออกรายการเพิ่มเติม' + who : 'เช็คบิล' + who) : label + ' (ยังกดไม่ได้)' });
    var head, note;
    if (f.canFreeze) {
      head = extras ? '<b>ตีต่อหลังเช็คบิล</b> • ออกค่าลูกเกมใหม่' + (self ? 'ของคุณ' : '') + 'เป็นรายการเพิ่มเติม บิลเดิมไม่เปลี่ยน'
        : self ? '<b>เล่นเสร็จแล้ว?</b> กด "เช็คบิล" เพื่อสรุปยอดของคุณ แล้วจ่ายได้ทันที' : '<b>พร้อมเช็คบิล</b> • สรุปยอด' + esc(who) + ' แล้วสมาชิกจ่ายได้ทันที';
      note = '';
      return '<div class="fzbox ok" data-fz="' + esc(memberId) + '"><p class="fz-h">' + head + '</p>' + note + '<div class="btn-row">' + b + '</div></div>';
    }
    var rs = freezeReasons(f, self);
    var go = self ? '' : freezeGames(f).filter(function (g) { return g.courtId != null; }).slice(0, 3).map(function (g) {
      return btn('ไปยืนยัน ' + (gameNo(g) || 'เกม'), 'goto-sh', { cls: 'sm', data: { g: g.gameId }, aria: 'ไปยืนยันลูก ' + gameLabel(g) });
    }).join('');
    return '<div class="fzbox wait" data-fz="' + esc(memberId) + '"><p class="fz-h"><b>' + (extras ? 'ยังออกรายการเพิ่มเติมไม่ได้' : 'ยังกดเช็คบิลไม่ได้') + '</b></p>' +
      '<ul class="fz-why" id="' + esc(why) + '">' + rs.map(function (r) { return '<li>' + esc(r) + '</li>'; }).join('') + '</ul>' +
      '<div class="btn-row">' + b + go + '</div></div>';
  }
  /** ผลคำสั่งเช็คบิลรายคน → ข้อความสำเร็จ */
  function freezeDoneText(r, name, self) {
    var d = r.data || {};
    var t = (d.extrasIssued || []).length ? 'ออกรายการเพิ่มเติม' + (self ? 'ของคุณ' : 'ของ ' + name) + 'แล้ว'
      : self ? 'เช็คบิลแล้ว • สแกน QR หรือแนบสลิปได้เลย' : 'เช็คบิลของ ' + name + ' แล้ว' + (d.totalSatang != null ? ' • ' + baht(d.totalSatang) : '');
    return t + (d.completedNow ? ' • เช็คบิลครบทุกคนในรอบแล้ว' : '');
  }
  /** ข้อผิดพลาดของคำสั่งเช็คบิลรายคน: ข้อความไทยไม่มีรหัสภายใน; สถานะเปลี่ยนจากที่อื่น → โหลดใหม่ให้เห็นล่าสุด */
  var FREEZE_RELOAD = { ALREADY_FROZEN: 1, NOT_FINALIZABLE: 1, EXTRAS_NOT_READY: 1, SESSION_CLOSED: 1, NOT_IN_SESSION: 1 };
  function freezeResult(res, self) {
    if (res && !res.ok) {
      res.message = labelMembers(api.freezeErrorText(res, self)); res.errors = []; res.warnings = [];
      if (FREEZE_RELOAD[res.code]) setTimeout(function () { load({ silent: true }); }, 0);
    }
    return res;
  }
  function pageExpenses() {
    var d = ui.page.exp; if (!d) return stateFrame('empty');
    if (d.cash) return cashierPage(d.bills, d.cash);
    var me = myId(), mine = d.bills.bills.filter(function (x) { return x.memberId === me; });
    if (!mine.length) return stateFrame('empty', 'ยังไม่มีค่าใช้จ่ายของคุณ');
    // R3-T: ปุ่ม "เช็คบิล" ของตนเอง (เฉพาะบิลรอบนี้) — สถานะ/เหตุผลจาก billsView.selfFreeze ของเซิร์ฟเวอร์
    var sf = d.bills.selfFreeze || null;
    return mine.map(function (b) {
      var pay = '', due = outstanding(b);
      // R3-J: ยอดลดหลังปรับปรุงบิลแต่จ่ายแล้ว → คนเก็บเงินโอนคืน (ไม่มี QR ไม่ต้องโอนเพิ่ม)
      if (b.refundDueSatang > 0) {
        pay = '<p class="note confirmed refund-note" role="status"><b>คนเก็บเงินจะโอนคืน ' + baht(b.refundDueSatang) + '</b><br>ยอดลดลงหลังแก้จำนวนลูก • ไม่ต้องโอนเพิ่ม</p>';
      // R3-I: บิลที่จ่ายแล้วแต่มีรายการเพิ่มเติม เซิร์ฟเวอร์เปิดกลับเป็น frozen → QR ใช้ยอดค้าง (ไม่ใช่ยอดบิลเดิม)
      } else if (b.status === 'frozen' && due > 0 && (!b.payment || b.payment.status === 'rejected' || b.payment.status === 'paid')) {
        pay = '<div class="qrbox"><img src="' + QR_DEMO + '" width="200" height="200" alt="QR ตัวอย่าง ห้ามโอนจริง"><p class="small">QR นี้เป็นตัวอย่าง ห้ามโอนจริง • ' + ((billExtras(b).length || billAdjustments(b).length) && b.paidSatang ? 'ยอดค้างใหม่ ' : 'ยอด ') + baht(due) + '</p></div>' +
          slipPicker(b, true);
      } else if (b.payment && (b.payment.status === 'pending_cashier' || b.payment.status === 'needs_review')) {
        pay = '<p class="note">ส่งสลิปแล้ว • รอคนเก็บเงินตรวจยอดเข้าจริงแล้วกดยืนยัน (การอ่านสลิปอัตโนมัติไม่นับเป็นชำระแล้ว)</p>' + slipLine(b.payment, 'ของฉัน');
      } else if (b.payment && b.payment.status === 'paid' && b.payment.slip && b.payment.slip.has) {
        pay = slipLine(b.payment, 'ของฉัน');
      } else if (b.status === 'draft' && !unconfirmedBlock(b)) pay = '<p class="note">ยอดยังเปลี่ยนได้' + (sf && sf.canFreeze ? ' จนกว่าจะกดเช็คบิล' : ' รอเช็คบิล') + '</p>';
      var top = b.sessionId === sid() ? freezeBox(sf, me, true) : '';
      return billCard(b, { title: 'บิลของฉัน', sub: sessionLabel(b), extra: pay, games: d.games || {}, top: top });
    }).join('') + (LIVE ? '' : '<p class="small muted">ราคา บิล และ QR ในต้นแบบเป็นข้อมูลสมมติ</p>');
  }
  /** R3-H: เช็คบิลแม้บางคน → ราคาและรายการน้ำของรอบแก้ไม่ได้ (เซิร์ฟเวอร์ pricesLocked / billsStarted) */
  function pricesLocked(c) { return !!(c.pricesLocked || c.billsFrozenAt || ui.view.session.billsFrozenAt || (c.billedMemberIds || []).length); }
  function lockedText(c) { return c.billsFrozenAt || ui.view.session.billsFrozenAt ? 'รอบนี้เช็คบิลครบแล้ว' : 'เช็คบิลไปแล้วบางคน'; }
  function priceForm(c) {
    var pr = c.prices || {}, f = ui.cash.price, frozen = pricesLocked(c);
    if (!f) f = ui.cash.price = { fee: pr.courtFeeSatang != null ? String(pr.courtFeeSatang / 100) : '', sh: pr.shuttlePriceSatang != null ? String(pr.shuttlePriceSatang / 100) : '', err: '' };
    return '<section class="card" aria-labelledby="pr-t"><div class="card-head"><span class="ch-ico" aria-hidden="true">' + icon('M12 3v18M16.5 7.5c0-1.7-2-3-4.5-3s-4.5 1.3-4.5 3 2 2.6 4.5 3 4.5 1.3 4.5 3-2 3-4.5 3-4.5-1.3-4.5-3') + '</span><h2 id="pr-t">ราคา</h2></div>' +
      ''+
      (frozen ? '<p class="note">' + lockedText(c) + ' แก้ราคาไม่ได้</p>' : '') +
      '<div class="formgrid"><label>ค่าสนามต่อคน (บาท)<input type="number" min="0" step="0.01" inputmode="decimal" data-model="cash.price.fee" value="' + esc(f.fee) + '"></label>' +
      '<label>ราคาลูกละ (บาท)<input type="number" min="0" step="0.01" inputmode="decimal" data-model="cash.price.sh" value="' + esc(f.sh) + '"></label></div>' +
      (f.err ? '<p class="note err">' + esc(f.err) + '</p>' : '') +
      '<div class="btn-row">' + btn(icon(ICON.save) + '<span>บันทึกราคา</span>', 'save-price', { html: true, cls: 'primary', key: 'price', disabled: frozen }) + '</div></section>';
  }
  /** R3-F (1): เพิ่ม / แก้ / ลบ รายการและราคาเครื่องดื่ม (ลบ = เลิกใช้แบบ soft delete กู้คืนได้) */
  function drinkCatalog(c) {
    var frozen = pricesLocked(c), ed = ui.cash.dedit;
    var rows = c.drinkItems.map(function (it) {
      var id = it.itemId || it.item, k = 'dk:' + id, fl = ui.flash === 'drink:' + id ? ' flash' : '';
      if (ed && ed.itemId === id) {
        return '<li class="dkrow editing' + fl + '"><label class="grow"><span class="tb-lbl">ชื่อรายการ</span><input type="text" maxlength="40" data-model="cash.dedit.item" data-fk="dk-n" value="' + esc(ed.item) + '"></label>' +
          '<label class="dk-price"><span class="tb-lbl">ราคา (บาท)</span><input type="number" min="0" step="0.01" inputmode="decimal" data-model="cash.dedit.price" data-fk="dk-p" value="' + esc(ed.price) + '"></label>' +
          '<div class="dk-acts">' + btn('บันทึก', 'dk-save', { cls: 'sm primary', key: k }) + btn('ยกเลิก', 'dk-cancel', { cls: 'sm ghost' }) + '</div></li>';
      }
      return '<li class="dkrow' + fl + '"><span class="dk-ico" aria-hidden="true">' + icon(ICON.cup) + '</span><span class="dk-name">' + esc(it.item) + '</span><span class="dk-amt">' + baht(it.unitPriceSatang) + '</span>' +
        '<div class="dk-acts">' + btn(icon(ICON.edit), 'dk-edit', { html: true, cls: 'sm ghost icon-btn', key: k, data: { id: id }, disabled: frozen, aria: 'แก้ไข ' + it.item, title: 'แก้ไข' }) +
        btn(icon(ICON.trash), 'dk-remove', { html: true, cls: 'sm ghost icon-btn danger', key: k, data: { id: id }, disabled: frozen || !it.itemId, aria: 'ลบ ' + it.item, title: 'ลบ' }) + '</div></li>';
    }).join('');
    var removed = c.removedDrinkItems || [];
    return '<section class="card" aria-labelledby="dk-t"><div class="card-head"><span class="ch-ico" aria-hidden="true">' + icon(ICON.cup) + '</span><h2 id="dk-t">รายการเครื่องดื่ม</h2><span class="small muted">' + c.drinkItems.length + ' รายการ</span></div>' +
      (rows ? '<ul class="dklist">' + rows + '</ul>' : '<p class="muted">ยังไม่มีรายการ เพิ่มรายการแรกด้านล่าง</p>') +
      (frozen ? '<p class="note">' + lockedText(c) + ' แก้รายการไม่ได้</p>' :
        '<div class="dkadd"><label class="grow"><span class="tb-lbl">ชื่อรายการใหม่</span><input type="text" maxlength="40" placeholder="เช่น น้ำแร่" data-model="cash.newItem" data-fk="dk-new" value="' + esc(ui.cash.newItem) + '"></label>' +
        '<label class="dk-price"><span class="tb-lbl">ราคา (บาท)</span><input type="number" min="0" step="0.01" inputmode="decimal" data-model="cash.newPrice" data-fk="dk-newp" value="' + esc(ui.cash.newPrice) + '"></label>' +
        btn(icon(ICON.plus) + '<span>เพิ่ม</span>', 'dk-add', { html: true, cls: 'primary', key: 'dk-add' }) + '</div>') +
      (ui.cash.dkErr ? '<p class="note err" role="alert">' + esc(ui.cash.dkErr) + '</p>' : '') +
      (removed.length ? '<details class="dkremoved"><summary class="small">รายการที่ลบแล้ว (' + removed.length + ')</summary><ul class="dklist">' + removed.map(function (it) {
        return '<li class="dkrow off"><span class="dk-name">' + esc(it.item) + '</span><span class="dk-amt">' + baht(it.unitPriceSatang) + '</span><div class="dk-acts">' +
          btn(icon(ICON.undo) + '<span>กู้คืน</span>', 'dk-restore', { html: true, cls: 'sm', key: 'dk-add', data: { n: it.item, p: it.unitPriceSatang }, disabled: frozen }) + '</div></li>';
      }).join('') + '</ul></details>' : '') + '</section>';
  }
  function shuttleIcons(n) {
    if (n == null) return '<span class="sh-icons none" aria-hidden="true"></span>';
    if (n === 0) return '<span class="sh-icons zero" aria-hidden="true">ไม่ใช้ลูก</span>';
    var k = Math.min(n, 6), s = '';
    for (var i = 0; i < k; i++) s += SHUTTLE_SVG;
    return '<span class="sh-icons" aria-hidden="true">' + s + (n > 6 ? '<span class="sh-more">+' + (n - 6) + '</span>' : '') + '</span>';
  }
  var SH_STATUS = { none: ['ยังไม่ลง', 'b-muted'], unconfirmed: ['รอยืนยัน', 'b-warn'], confirmed: ['ยืนยันแล้ว', 'b-ok'] };
  /** ชื่อเกมที่ผู้ใช้รู้จัก: "สนาม N • HH:MM น." (เวลาเริ่ม — ตรงกับแถวลงลูก) แทนรหัสเกม */
  /** R3-M / R3-V: เลขเกมต่อรอบ "เกมส์ N" (gameSeq จากเซิร์ฟเวอร์) — ไม่มีเลข = ไม่แสดง (ใช้แบบเดิม) */
  function gameNo(g) { return g && g.gameSeq != null && g.gameSeq !== '' ? 'เกมส์ ' + g.gameSeq : ''; }
  /** R3-V: ข้อความเลขเกมจากเซิร์ฟเวอร์ — รับทั้งแบบใหม่ "เกมส์ N" และแบบเดิม "เกม #N" (บิลเก่าไม่แก้ย้อนหลัง) */
  var GAME_NO_RE = /เกม(?:ส์\s*|\s*#)\d+/;
  /** QA-36: หน้าสมาชิกใช้เวลาเริ่มเกม (startedAt) — ไม่มีเวลาเริ่ม (ข้อมูลเก่า) ใช้เวลาจบพร้อมคำว่า "จบ" */
  function gameWhen(g, plain) {
    if (g && g.startedAt) return plain ? 'เริ่ม ' + hhmm(g.startedAt) : 'เริ่ม <b>' + hhmm(g.startedAt) + '</b>';
    return plain ? 'จบ ' + hhmm(g.endedAt) : 'จบ <b>' + hhmm(g.endedAt) + '</b>';
  }
  function gameLabel(g) {
    var c = (gameNo(g) ? gameNo(g) + ' • ' : '') + 'สนาม ' + (g.courtId == null ? '?' : g.courtId);
    return g.startedAt ? c + ' • ' + hhmm(g.startedAt) : g.endedAt ? c + ' • จบ ' + hhmm(g.endedAt) : c;
  }
  /** แทน "เกม G0007" ในข้อความเซิร์ฟเวอร์ด้วยชื่อเกมที่ผู้ใช้รู้จัก (ไม่รู้จักรหัส = คงเดิม) */
  function labelGames(msg, byId) {
    return String(msg == null ? '' : msg).replace(/เกม\s+((?:G[\w-]+)(?:\s*,\s*G[\w-]+)*)/g, function (all, ids) {
      var parts = ids.split(/\s*,\s*/).map(function (id) { return byId && byId[id] ? gameLabel(byId[id]) : id; });
      return ('เกม ' + parts.join(', ')).replace(/^เกม เกมส์ /, 'เกมส์ ');
    });
  }
  /**
   * QA-28 / R3-H / R3-I: สถานะเช็คบิลรายคนของรอบนี้ — จากข้อมูลเซิร์ฟเวอร์ (cashierView.billedMemberIds / games[].billed /
   * extraMemberIds / pendingExtras, billsView.partiallyFrozen / bill.blocking) ไม่ใช้ billsFrozenAt อย่างเดียว; เซิร์ฟเวอร์ตัดสินซ้ำตอนสั่งเสมอ
   *  - บล็อกทั้งรอบ: ข้อบล็อกที่มี "คนยังไม่เช็คบิล" อยู่ด้วย (เกมกำลังเล่น / ยังไม่ลงลูก) หรือคำเตือนบล็อกอื่นของ billing
   *    (เกมที่ผู้เล่นทุกคนเช็คบิลแล้ว = เรื่องของรายการเพิ่มเติม ไม่บล็อกใคร — R3-I)
   *  - บล็อกรายคน: คนที่ยังไม่เช็คบิลในเกมที่ลงลูกแล้วแต่ยังไม่ยืนยัน
   */
  function billPlan(d, c) {
    var S = sid(), full = !!(c.billsFrozenAt || d.billsFrozenAt || ui.view.session.billsFrozenAt);
    var byId = {}, billed = {};
    c.games.forEach(function (g) { byId[g.gameId] = g; });
    (c.billedMemberIds || []).forEach(function (id) { billed[id] = true; });
    d.bills.forEach(function (b) { if (b.sessionId === S && b.billId) billed[b.memberId] = true; });
    function unbilled(g) { return g.teamA.concat(g.teamB).filter(function (id) { return id && !billed[id]; }); }
    var open = c.games.filter(function (g) { return !g.billed; }); // บิลของใครยังไม่คลุมเกมนี้
    var playing = open.filter(function (g) { return g.status === 'playing' && unbilled(g).length; });
    var missing = open.filter(function (g) { return g.status !== 'playing' && g.shuttleStatus === 'none' && unbilled(g).length; });
    var unconf = open.filter(function (g) { return g.status !== 'playing' && g.shuttleStatus === 'unconfirmed' && unbilled(g).length; });
    var GAME_CODES = { SHUTTLE_COUNT_UNCONFIRMED: 1, SHUTTLE_COUNT_MISSING: 1, GAME_NOT_FINISHED: 1 };
    var otherBlock = (d.warnings || []).filter(function (w) { return w.blocking && !GAME_CODES[w.code]; });
    var blockedBy = {};
    unconf.forEach(function (g) { unbilled(g).forEach(function (id) { (blockedBy[id] = blockedBy[id] || []).push(g); }); });
    var drafts = d.bills.filter(function (b) { return b.sessionId === S && !b.billId && b.status === 'draft'; });
    drafts.forEach(function (b) {
      var srv = (b.blocking || []).some(function (w) { return w.code === 'SHUTTLE_COUNT_UNCONFIRMED'; });
      if (srv && !blockedBy[b.memberId]) blockedBy[b.memberId] = []; // เซิร์ฟเวอร์บอกว่าบล็อก แม้หน้าจอหาเกมไม่เจอ
    });
    // QA-41 (หัวหน้าทีมตัดสิน ตามคำตัดสิน 13): ตัวเลขบนปุ่ม/กล่องสถานะนับเฉพาะคนที่ต้องมีบิล (needsBill) ให้ตรงกับชิป —
    // ร่างบิล 0 บาทของคนที่มาแต่ไม่ได้เล่น/ไม่มีน้ำไม่นับ; readyAll (รวมร่าง 0 บาท) ใช้ตัดสินว่ากดปุ่มทั้งรอบได้หรือไม่ (เซิร์ฟเวอร์ยังออกบิลให้คนกลุ่มนี้ก่อน billsFrozenAt)
    var readyAll = drafts.filter(function (b) { return !blockedBy[b.memberId]; });
    var ready = readyAll.filter(needsBill);
    var waiting = drafts.filter(function (b) { return blockedBy[b.memberId]; });
    var noBill = {}; d.bills.forEach(function (b) { if (b.sessionId === S && !needsBill(b)) noBill[b.memberId] = true; });
    var billedCount = Object.keys(billed).filter(function (id) { return !noBill[id]; }).length;
    var whole = playing.length > 0 || missing.length > 0 || otherBlock.length > 0;
    // R3-I: คนที่เช็คบิลแล้วมีเกมใหม่ → รายการเพิ่มเติม (ready = เกมจบ + ลูกยืนยันแล้วทุกเกม)
    var drinkById = {}; (c.drinks || []).forEach(function (x) { drinkById[x.drinkId] = x; });
    var extras = (c.pendingExtras || []).map(function (x) {
      return { memberId: x.memberId, billId: x.billId, ready: !!x.ready, games: (x.gameIds || []).map(function (id) { return byId[id] || { gameId: id, courtId: null }; }),
        drinks: (x.drinkIds || []).map(function (id) { return drinkById[id] || { drinkId: id, item: 'น้ำ', qty: 1 }; }) };
    });
    return { full: full, partial: !full && (!!d.partiallyFrozen || Object.keys(billed).length > 0), billed: billed, billedCount: billedCount,
      byId: byId, playing: playing, missing: missing, unconf: unconf, otherBlock: otherBlock, blockedBy: blockedBy, ready: ready, readyAll: readyAll, waiting: waiting,
      whole: whole, canFreeze: !full && !whole && readyAll.length > 0, extras: extras,
      extrasReady: extras.filter(function (x) { return x.ready; }) };
  }
  /**
   * QA-41 / คำตัดสิน 13: บิลนี้นับว่า "ต้องมีบิล" หรือไม่ — มีบรรทัด/ยอด > 0 หรือ (บิลที่ออกแล้ว) มีการเคลื่อนไหวเงินใด ๆ
   * ร่างหรือบิล 0 บาทที่ไม่มีบรรทัด (มาแต่ไม่ได้เล่นและไม่มีน้ำ) = ไม่ต้องมีบิล ไม่นับในชิป ปุ่ม และรายชื่อเลือกบิล
   */
  function needsBill(b) {
    if (b.totalSatang > 0 || (b.lines || []).length) return true;
    if (!b.billId) return false;
    return !!(b.payment || billExtras(b).length || (b.adjustments || []).length || (b.refunds || []).length ||
      b.refundDueSatang > 0 || b.paidSatang > 0 || outstanding(b) > 0);
  }
  /** R3-I: ชุดรายการเพิ่มเติมของบิล (billsView.extras — contracts.md R3-I) */
  function billExtras(b) { return Array.isArray(b.extras) ? b.extras : []; }
  /** ล็อกการแก้ลูกต่อเกม: เฉพาะเกมที่บิลของผู้เล่นคนใดคลุมแล้ว (games[].billed) — เกมที่คนเช็คบิลแล้วลงตีต่อยังแก้/ยืนยันได้ (R3-I) */
  function shuttleLock(g) { return g.billed ? 'อยู่ในบิลแล้ว' : ''; }
  /** R3-F (2): กล่องลงลูกต่อเกม — ไม่มีช่องเหตุผล, ปุ่มวงกลม + เขียว / − แดง, ยืนยันหลังผู้จัดบันทึกผล, หลังยืนยันแก้ผ่านเมนู ⋮ */
  function shuttleSection(c, plan) {
    var s = c.summary || {};
    var list = c.games.slice().sort(function (a, b) { return (b.startedAt || 0) - (a.startedAt || 0); });
    var rows = list.map(function (g) {
      var k = 'sh:' + g.gameId, n = g.shuttles, st = g.shuttleStatus, open = ui.cash.menu === g.gameId;
      var lock = shuttleLock(g, plan), editing = !lock && st === 'confirmed' && !!ui.cash.shEdit[g.gameId];
      var editable = !lock && (st !== 'confirmed' || editing);
      // R3-J: เกมที่อยู่ในบิลแล้ว (canAdjust) แก้จำนวนลูกผ่าน "ปรับปรุงบิล" เท่านั้น — ระบบคำนวณยอดให้ทุกคน ไม่มีช่องพิมพ์ยอด/เหตุผล
      var adjA = lock && g.canAdjust && ui.cash.adj && ui.cash.adj.gameId === g.gameId ? ui.cash.adj : null;
      if (adjA) return adjRow(g, adjA);
      // R3-I: เกมที่ผู้เล่นบางคนเช็คบิลแล้ว — ค่าลูกของคนนั้นออกเป็นรายการเพิ่มเติม
      var billedIn = g.extraMemberIds || [];
      var when = hhmm(g.startedAt), names = g.teamA.map(plainName).join(' - ') + ' VS ' + g.teamB.map(plainName).join(' - ');
      var stb = g.status === 'playing' ? badge('กำลังเล่น', 'b-play') : g.status === 'cancelled' ? badge('ยกเลิกกลางเกม', 'b-muted') : badge(SH_STATUS[st][0], SH_STATUS[st][1]);
      var adj = editable ? '<div class="sh-adj" role="group" aria-label="เพิ่มหรือลดลูก สนาม ' + g.courtId + ' ' + when + '">' +
        btn(icon(ICON.minus), 'shuttle', { html: true, cls: 'rbtn minus', key: k, data: { g: g.gameId, n: (n || 0) - 1, v: g.version }, disabled: !n, aria: 'ลดลูก 1 ลูก สนาม ' + g.courtId + ' ' + when }) +
        btn(icon(ICON.plus), 'shuttle', { html: true, cls: 'rbtn plus', key: k, data: { g: g.gameId, n: (n || 0) + 1, v: g.version }, aria: 'เพิ่มลูก 1 ลูก สนาม ' + g.courtId + ' ' + when }) + '</div>'
        : '<div class="sh-adj locked"><span class="small muted">' + esc(lock || 'ล็อกแล้ว') + '</span></div>';
      var action;
      if (lock) action = g.canAdjust ? btn(icon(ICON.dots), 'sh-menu', { html: true, cls: 'icon-btn ghost kebab', key: k, data: { g: g.gameId }, aria: 'ตัวเลือกจำนวนลูก สนาม ' + g.courtId + ' ' + when + ' (อยู่ในบิลแล้ว)', pressed: null }).replace('<button', '<button aria-haspopup="menu" aria-expanded="' + open + '"') : '';
      else if (st === 'confirmed' && !editing) {
        action = btn(icon(ICON.dots), 'sh-menu', { html: true, cls: 'icon-btn ghost kebab', key: k, data: { g: g.gameId }, aria: 'ตัวเลือกจำนวนลูก สนาม ' + g.courtId + ' ' + when, pressed: null }).replace('<button', '<button aria-haspopup="menu" aria-expanded="' + open + '"');
      } else if (editing) {
        // QA-30: เข้าโหมดแก้แล้วยังไม่เปลี่ยนจำนวน → ออกได้ด้วยปุ่มยกเลิก (จำนวนเดิมยังยืนยันอยู่)
        action = btn(icon(ICON.undo) + '<span>ยกเลิก</span>', 'sh-cancel', { html: true, cls: 'sm', key: k, data: { g: g.gameId }, aria: 'ยกเลิกการแก้จำนวนลูก สนาม ' + g.courtId + ' ' + when });
      } else {
        action = btn(icon(ICON.check) + '<span>ยืนยัน</span>', 'sh-confirm', { html: true, cls: 'sm ' + (g.canConfirm ? 'primary' : ''), key: k, data: { g: g.gameId, v: g.version },
          disabled: !g.canConfirm, title: !g.resultRecorded ? 'ยืนยันได้หลังผู้จัดบันทึกผลจบเกม' : n == null ? 'ลงจำนวนลูกก่อน' : '' });
      }
      // QA-34: เกมที่อยู่ในบิลแล้วแต่ปรับปรุงไม่ได้ (เช่น ยกเลิกและเช็คบิลด้วย 0 ลูก) → แสดงเหตุผลจากเซิร์ฟเวอร์แทนเมนู ⋮
      var hint = lock ? (!g.canAdjust && g.adjustBlockedReason ? api.userTerms(g.adjustBlockedReason) : '') : !g.resultRecorded ? 'รอผู้จัดบันทึกผล (ชนะ/แพ้/เสมอ) ก่อนยืนยัน' : st === 'none' ? 'ลงจำนวนลูกแล้วกดยืนยัน' :
        editing ? 'กด + / − แล้วยืนยันอีกครั้ง • ไม่เปลี่ยนกด "ยกเลิก"' : '';
      if (!lock && billedIn.length) hint = (hint ? hint + ' • ' : '') + 'ค่าลูกของ ' + billedIn.map(plainName).join(', ') + ' (เช็คบิลแล้ว) จะเป็นรายการเพิ่มเติม';
      return '<li id="shrow-' + esc(g.gameId) + '" class="shrow st-' + st + (ui.flash === 'sh:' + g.gameId ? ' flash' : '') + (open ? ' menu-open' : '') + '">' +
        '<div class="sh-game"><div class="row tight"><b>' + (gameNo(g) ? gameNo(g) + ' • ' : '') + 'สนาม ' + g.courtId + '</b><span class="small muted">' + when + '</span>' + stb + '</div><div class="meta">' + esc(names) + '</div>' + (hint ? '<div class="sh-hint">' + esc(hint) + '</div>' : '') + '</div>' +
        '<div class="sh-count"><span class="sh-num' + (n == null ? ' none' : '') + '">' + (n == null ? '—' : n) + '</span>' + shuttleIcons(n) + '<span class="sr-only">' + (n == null ? 'ยังไม่ลงจำนวนลูก' : n + ' ลูก') + '</span></div>' +
        adj + '<div class="sh-act">' + action + '</div>' +
        (open && lock ? '<div class="sh-menu" role="menu" aria-label="จำนวนลูก สนาม ' + g.courtId + ' ' + when + '">' +
          '<button type="button" role="menuitem" class="btn sm adj-item" data-act="adj-open" data-g="' + g.gameId + '" data-n="' + (n == null ? '' : n) + '" data-min="' + (g.adjustMinShuttles || 0) + '" data-v="' + g.version + '">' + icon(ICON.edit) + '<span>แก้จำนวนลูก (ปรับปรุงบิล)</span></button></div>' : '') +
        (open && !lock ? '<div class="sh-menu" role="menu" aria-label="จำนวนลูก สนาม ' + g.courtId + ' ' + when + '">' +
          '<button type="button" role="menuitem" class="btn sm" data-act="sh-edit" data-g="' + g.gameId + '">' + icon(ICON.edit) + '<span>แก้ไข</span></button>' +
          '<button type="button" role="menuitem" class="btn sm danger" data-act="sh-clear" data-g="' + g.gameId + '" data-v="' + g.version + '">' + icon(ICON.trash) + '<span>ลบ</span></button></div>' : '') + '</li>';
    }).join('');
    return '<section class="card" aria-labelledby="sh-t"><div class="card-head"><span class="ch-ico" aria-hidden="true">' + SHUTTLE_SVG + '</span><h2 id="sh-t">ลงลูกต่อเกม</h2>' +
      '<span class="small muted">ยืนยันแล้ว ' + (s.confirmed || 0) + '/' + (s.games || 0) + '</span></div>' +
      '<div class="sh-legend">' + badge('รอยืนยัน ' + (s.unconfirmed || 0), 'b-warn') + badge('ยังไม่ลง ' + (s.none || 0), 'b-muted') + badge('ยืนยันแล้ว ' + (s.confirmed || 0), 'b-ok') + '</div>' +
      (rows ? '<div class="shhead" aria-hidden="true"><span class="h-game">เกม</span><span class="h-count">จำนวนลูกทั้งหมด</span><span class="h-adj">เพิ่ม/ลด</span><span class="h-act">ยืนยัน</span></div><ul class="shlist">' + rows + '</ul>'
        : stateFrame('empty', 'ยังไม่มีเกมที่เริ่มเล่นในรอบนี้')) + '</section>';
  }
  /**
   * R3-J แถวเกมขณะ "ปรับปรุงบิล": ปุ่ม +/− วงกลมเลือกจำนวนใหม่ → ตัวอย่างยอดรายคนจากเซิร์ฟเวอร์ (previewShuttleAdjustment)
   * → "ยืนยันปรับปรุงบิล" (adjustGameShuttles) / "ยกเลิก" — หน้าจอไม่คำนวณเงินเอง
   */
  function adjRow(g, a) {
    var k = 'adj', when = hhmm(g.startedAt), names = g.teamA.map(plainName).join(' - ') + ' VS ' + g.teamB.map(plainName).join(' - ');
    var busy = !!ui.pending.adj;
    return '<li id="shrow-' + esc(g.gameId) + '" class="shrow adjusting st-' + g.shuttleStatus + '">' +
      '<div class="sh-game"><div class="row tight"><b>' + (gameNo(g) ? gameNo(g) + ' • ' : '') + 'สนาม ' + g.courtId + '</b><span class="small muted">' + when + '</span>' + badge('ปรับปรุงบิล', 'b-warn') + '</div><div class="meta">' + esc(names) + '</div>' +
      '<div class="sh-hint">เดิม ' + a.base + ' ลูก • กด + / − แล้วตรวจยอดด้านล่าง' + (g.adjustNote ? ' • ' + esc(api.userTerms(g.adjustNote)) : '') + '</div></div>' +
      '<div class="sh-count"><span class="sh-num">' + a.n + '</span>' + shuttleIcons(a.n) + '<span class="sr-only">จำนวนใหม่ ' + a.n + ' ลูก</span></div>' +
      '<div class="sh-adj" role="group" aria-label="แก้จำนวนลูก สนาม ' + g.courtId + ' ' + when + '">' +
      btn(icon(ICON.minus), 'adj-step', { html: true, cls: 'rbtn minus', key: k, data: { g: g.gameId, d: -1 }, disabled: busy || a.n <= (a.min || 0), aria: 'ลดลูก 1 ลูก สนาม ' + g.courtId + ' ' + when }) +
      btn(icon(ICON.plus), 'adj-step', { html: true, cls: 'rbtn plus', key: k, data: { g: g.gameId, d: 1 }, disabled: busy, aria: 'เพิ่มลูก 1 ลูก สนาม ' + g.courtId + ' ' + when }) + '</div>' +
      // ปุ่ม "ยกเลิก" มีที่เดียว คู่กับ "ยืนยันปรับปรุงบิล" ในกล่องตัวอย่าง (รอบ 5 ข้อสังเกต)
      '<div class="sh-act"></div>' +
      adjPanel(g, a) + '</li>';
  }
  function signedBaht(s) { return s > 0 ? '+' + baht(s) : s < 0 ? '−' + baht(-s) : baht(0); }
  function adjPanel(g, a) {
    var pv = a.pv && a.pv.shuttlesAfter === a.n ? a.pv : null, body = '';
    if (a.n === a.base) body = '';
    else if (!pv && a.loading) body = '<p class="small muted" role="status">กำลังคำนวณยอด…</p>';
    else if (pv) {
      body = (pv.reason ? '<p class="adj-reason">' + esc(pv.reason) + '</p>' : '') +
        '<ul class="adj-list">' + pv.members.map(function (m) {
          var who = '<span class="adj-who"><b>' + esc(m.nickname || plainName(m.memberId)) + '</b> <small class="muted">ทีม ' + esc(m.team || '') + '</small></span>';
          if (m.status !== 'billed') return '<li class="adj-m off">' + who + '<span class="adj-note small">' + esc(m.note || 'ใช้จำนวนใหม่ตอนเช็คบิล') + '</span></li>';
          var d = m.amountSatang, cls = d > 0 ? 'up' : d < 0 ? 'down' : 'same';
          var sub = m.refundDueAfterSatang > 0 ? 'จ่ายแล้ว ' + baht(m.paidSatang) + ' • ต้องคืน ' + baht(m.refundDueAfterSatang)
            : m.paidSatang > 0 ? 'จ่ายแล้ว ' + baht(m.paidSatang) + ' • ' + (m.outstandingAfterSatang > 0 ? 'ค้าง ' + baht(m.outstandingAfterSatang) : 'ครบพอดี')
            : 'ยอดค้าง ' + baht(m.outstandingAfterSatang);
          // QA-36: ยอดไม่เปลี่ยน → แสดงยอดเดียว ไม่ขีดฆ่ายอดเดิม
          var amt = m.dueBeforeSatang === m.dueAfterSatang ? '<b>' + baht(m.dueAfterSatang) + '</b>'
            : '<span class="adj-from">' + baht(m.dueBeforeSatang) + '</span><span aria-hidden="true"> → </span><span class="sr-only"> เป็น </span><b>' + baht(m.dueAfterSatang) + '</b>';
          return '<li class="adj-m">' + who + '<span class="adj-amt">' + amt + '</span>' +
            '<span class="adj-d ' + cls + '">' + (d === 0 ? 'ยอดหลังปัดไม่เปลี่ยน' : signedBaht(d)) + '</span><span class="adj-sub small">' + esc(sub) + '</span></li>';
        }).join('') + '</ul>' +
        (pv.warnings && pv.warnings.length ? '<p class="note">' + pv.warnings.slice(0, 3).map(function (w) { return esc(labelMembers(api.userTerms(w.message))); }).join('<br>') + '</p>' : '') +
        // QA-33 (หัวหน้าทีมตัดสิน): ส่วนต่างหลังปัด 0 บาททุกคน → บอกชัดว่าบันทึกเฉพาะจำนวนลูก ปุ่มยืนยันยังกดได้
        (allSame(pv) ? '<p class="note adj-same" role="status"><b>ยอดของทุกคนไม่เปลี่ยน — บันทึกเฉพาะจำนวนลูก</b></p>'
          : '<p class="small muted">' + (pv.totalDeltaSatang < 0 ? 'ยอดลดรวม ' + baht(-pv.totalDeltaSatang) : pv.totalDeltaSatang > 0 ? 'ยอดเพิ่มรวม ' + baht(pv.totalDeltaSatang) : 'ยอดรวมไม่เปลี่ยน') + '</p>');
    }
    var ready = !!pv && pv.changed && !a.loading;
    return '<div class="adjbox" role="region" aria-label="ตัวอย่างปรับปรุงบิล สนาม ' + g.courtId + ' ' + hhmm(g.startedAt) + '" aria-live="polite">' +
      '<p class="adj-h"><b>ปรับปรุงบิล</b> <span class="small muted">จาก ' + a.base + ' เป็น ' + a.n + ' ลูก</span></p>' +
      (a.err ? '<p class="note err" role="alert">' + esc(a.err) + '</p>' : '') + body +
      '<div class="btn-row">' + btn(icon(ICON.check) + '<span>ยืนยันปรับปรุงบิล</span>', 'adj-ok', { html: true, cls: 'primary', key: 'adj', disabled: !ready, busyText: 'กำลังบันทึก…',
        title: ready ? '' : a.n === a.base ? 'เลือกจำนวนใหม่ก่อน' : 'รอตัวอย่างยอด' }) +
      btn(icon(ICON.undo) + '<span>ยกเลิก</span>', 'adj-cancel', { html: true, cls: 'ghost', key: 'adj-x', data: { g: g.gameId }, disabled: !!ui.pending.adj, aria: 'ยกเลิกการปรับปรุงบิล สนาม ' + g.courtId + ' ' + hhmm(g.startedAt) }) + '</div></div>';
  }
  /** QA-33: ตัวอย่างที่ทุกคนที่อยู่ในบิลมีส่วนต่างหลังปัด 0 บาท */
  function allSame(pv) {
    var billed = (pv.members || []).filter(function (m) { return m.status === 'billed'; });
    return !!pv.changed && !pv.totalDeltaSatang && billed.every(function (m) { return !m.amountSatang; });
  }
  /** R3-J: ยอดต้องคืน (ยอดลดหลังปรับปรุงบิลแต่สมาชิกจ่ายแล้ว) — คนเก็บเงินโอนคืนเอง แล้วกด "คืนแล้ว" (คืนเต็มยอดเท่านั้น) */
  function refundPanel(c) {
    var r = c.refundsDue || [];
    if (!r.length) return '';
    return '<section class="card refund-card" aria-labelledby="rf-t"><div class="card-head"><span class="ch-ico" aria-hidden="true">' + icon(ICON.undo) + '</span><h2 id="rf-t">ต้องคืนเงิน ' + r.length + ' คน</h2></div>' +
      '<ul class="pend-list">' +
      r.map(function (x) {
        var name = x.nickname || plainName(x.memberId);
        return '<li><span><b>' + esc(name) + '</b> • ต้องคืน <b>' + baht(x.refundDueSatang) + '</b></span>' +
          btn(icon(ICON.check) + '<span>คืนแล้ว</span>', 'refund-ok', { html: true, cls: 'sm primary', key: 'rf:' + x.billId, data: { b: x.billId, v: x.billVersion, a: x.refundDueSatang, n: name },
            aria: 'บันทึกว่าโอนคืน ' + name + ' ' + baht(x.refundDueSatang) + ' แล้ว' }) + '</li>';
      }).join('') + '</ul></section>';
  }
  /**
   * R3-L: หน้าค่าใช้จ่ายของคนเก็บเงินแบ่ง 4 แท็บย่อย (ตั้งค่า / เครื่องดื่ม / บันทึกลูกแบด / เช็คบิล)
   * แท็บที่เลือกเก็บใน ui.cash.tab (+ sessionStorage) — ฟังก์ชันเดิมทั้งหมดยังอยู่ แค่ย้ายที่
   */
  function cashierPage(d, c) {
    var plan = billPlan(d, c), s = c.summary || {}, tab = CTAB_IDS[ui.cash.tab] ? ui.cash.tab : 'shuttle';
    var bs = d.summary || {};
    // ตัวเลขบนแท็บ = งานที่รอคนเก็บเงิน (ไม่ใช่ยอดเงิน)
    var cnt = { shuttle: (s.unconfirmed || 0) + plan.missing.length, bill: (bs.pendingCashier || 0) + (c.refundsDue || []).length + plan.extrasReady.length };
    var CNT_TXT = { shuttle: 'งานรอ', bill: 'งานรอ' };
    var tabs = '<div class="ctabs" role="tablist" aria-label="หน้าย่อยของค่าใช้จ่าย">' + CTABS.map(function (t) {
      var on = t[0] === tab, n = cnt[t[0]] || 0;
      return '<button type="button" role="tab" class="ctab" id="ctab-' + t[0] + '" data-act="ctab" data-v="' + t[0] + '" aria-selected="' + on + '" aria-controls="cpanel" tabindex="' + (on ? 0 : -1) + '">' +
        '<span class="ctab-ico" aria-hidden="true">' + (t[0] === 'shuttle' ? SHUTTLE_SVG : icon(t[2])) + '</span><span class="ctab-l">' + esc(t[1]) + '</span>' +
        (n ? '<span class="ctab-n" aria-hidden="true">' + n + '</span><span class="sr-only"> (' + CNT_TXT[t[0]] + ' ' + n + ')</span>' : '') + '</button>';
    }).join('') + '</div>';
    var body = tab === 'settings' ? settingsTab(c) : tab === 'drinks' ? drinkSection(c, plan) : tab === 'shuttle' ? shuttleSection(c, plan) : billTab(d, c, plan);
    return tabs + '<div class="cpanel' + tabAnim('cash', tab) + '" id="cpanel" role="tabpanel" aria-labelledby="ctab-' + tab + '">' + body + '</div>';
  }
  /** แท็บ 1 ตั้งค่า: ราคา (ค่าสนามต่อคน + ราคาลูก) แล้วตามด้วยรายการเครื่องดื่ม (เพิ่ม/แก้/ลบ เดิม) */
  function settingsTab(c) {
    if (!c.canSetPrices) return '<p class="note">บทบาทนี้ตั้งราคาและรายการเครื่องดื่มไม่ได้</p>';
    return priceForm(c) + drinkCatalog(c);
  }
  /** แท็บ 2 เครื่องดื่ม: Dropdown ผู้ซื้อ / Dropdown เครื่องดื่ม / จำนวน + ยืนยัน และรายการที่ซื้อแล้ว (cashierView.drinks: billed / extra จากเซิร์ฟเวอร์) */
  function drinkSection(c, plan) {
    var items = c.drinkItems || [], f = ui.cash, qty = f.drinkQty;
    var mems = ui.view.members.filter(function (m) { return m.levelStatus !== 'pending'; }).slice()
      .sort(function (a, b) { return plainName(a.memberId).localeCompare(plainName(b.memberId), 'th'); });
    var it = items.filter(function (x) { return drinkKey(x) === f.drinkItem; })[0] || null;
    if (f.drinkItem && !it) f.drinkItem = ''; // รายการถูกลบจากอีกเครื่อง
    var qn = parseInt(qty, 10), qOk = qn >= 1 && qn <= 20;
    var form = '<section class="card" aria-labelledby="dr-t2"><div class="card-head"><span class="ch-ico" aria-hidden="true">' + icon(ICON.cup) + '</span><h2 id="dr-t2">เครื่องดื่ม</h2></div>' +
      (items.length ? '<div class="drform">' +
        '<label>ผู้ซื้อ<select data-model="cash.drinkMember">' + opt('', 'เลือกผู้ซื้อ', !f.drinkMember) +
          mems.map(function (m) { return opt(m.memberId, plainName(m.memberId) + (plan.billed[m.memberId] ? ' (เช็คบิลแล้ว)' : ''), f.drinkMember === m.memberId); }).join('') + '</select></label>' +
        '<label>เครื่องดื่ม<select data-model="cash.drinkItem">' + opt('', 'เลือกเครื่องดื่ม', !f.drinkItem) +
          items.map(function (x) { return opt(drinkKey(x), x.item + ' • ' + baht(x.unitPriceSatang), f.drinkItem === drinkKey(x)); }).join('') + '</select></label>' +
        '<div class="drqty"><span class="tb-lbl" id="dq-l">จำนวน</span><div class="qty-step" role="group" aria-labelledby="dq-l">' +
          btn(icon(ICON.minus), 'dq-step', { html: true, cls: 'rbtn minus', key: 'drink', data: { d: -1 }, disabled: !(qn > 1), aria: 'ลดจำนวน 1' }) +
          '<input type="number" min="1" max="20" step="1" inputmode="numeric" data-model="cash.drinkQty" data-fk="dq" aria-labelledby="dq-l" value="' + esc(qty) + '">' +
          btn(icon(ICON.plus), 'dq-step', { html: true, cls: 'rbtn plus', key: 'drink', data: { d: 1 }, disabled: qn >= 20, aria: 'เพิ่มจำนวน 1' }) + '</div></div>' +
        '</div>' +
        (it && qOk ? '<p class="small muted dr-sum">' + esc(it.item) + ' ' + baht(it.unitPriceSatang) + ' × ' + qn + ' = <b>' + baht(it.unitPriceSatang * qn) + '</b></p>' : '') +
        (plan.billed[f.drinkMember] ? '<p class="note wait">' + esc(plainName(f.drinkMember)) + ' เช็คบิลแล้ว • น้ำที่ลงตอนนี้จะเป็นรายการเพิ่มเติม (บิลเดิมไม่เปลี่ยน)</p>' : '') +
        (f.drErr ? '<p class="note err" role="alert">' + esc(f.drErr) + '</p>' : '') +
        '<div class="btn-row">' + btn(icon(ICON.check) + '<span>ยืนยัน</span>', 'drink-ok', { html: true, cls: 'primary', key: 'drink', disabled: !f.drinkMember || !f.drinkItem,
          title: !f.drinkMember ? 'เลือกผู้ซื้อก่อน' : !f.drinkItem ? 'เลือกเครื่องดื่มก่อน' : '' }) + '</div>'
      : '<p class="note">ยังไม่มีรายการเครื่องดื่ม</p><div class="btn-row">' + btn(icon(CTAB_IDS.settings) + '<span>ไปเพิ่มที่แท็บตั้งค่า</span>', 'ctab', { html: true, data: { v: 'settings' } }) + '</div>') +
      '</section>';
    var list = (c.drinks || []).slice().sort(function (a, b) { return (b.recordedAt || 0) - (a.recordedAt || 0); });
    var total = list.reduce(function (t, x) { return t + (x.unitPriceSatang || 0) * (x.qty || 1); }, 0);
    var rows = list.map(function (x) {
      var st = x.billed ? ['อยู่ในบิล', 'b-ok'] : x.extra ? ['รอออกรายการเพิ่มเติม', 'b-warn'] : ['ยังไม่เช็คบิล', 'b-muted'];
      var amt = x.unitPriceSatang != null ? baht(x.unitPriceSatang * (x.qty || 1)) : '—';
      var who = plainName(x.memberId), what = x.item + ' × ' + (x.qty || 1), mk = 'dr:' + x.drinkId, open = ui.cash.menu === mk;
      var ed = ui.cash.drEdit && ui.cash.drEdit.drinkId === x.drinkId ? ui.cash.drEdit : null;
      if (ed && x.canEdit) return drinkEditRow(x, ed, items);
      // R3-L: แก้/ลบได้เฉพาะ canEdit จากเซิร์ฟเวอร์ (ยังไม่อยู่ในบิล + รอบเปิด) — ไม่แสดง editBlockedReason (หัวหน้าทีมตัดสิน)
      var kebab = x.canEdit ? btn(icon(ICON.dots), 'dr-menu', { html: true, cls: 'icon-btn ghost kebab', key: mk, data: { d: x.drinkId }, aria: 'ตัวเลือก ' + who + ' ' + what, pressed: null })
        .replace('<button', '<button aria-haspopup="menu" aria-expanded="' + open + '"') : '';
      return '<li id="drow-' + esc(x.drinkId) + '" class="drow' + (kebab ? ' has-act' : '') + (ui.flash === mk ? ' flash' : '') + (open ? ' menu-open' : '') + '"><div class="drow-main"><b class="drow-who">' + esc(who) + '</b>' +
        '<span class="drow-what">' + esc(what) + (x.itemRemoved ? ' <small class="muted">(รายการถูกลบแล้ว)</small>' : '') + '</span></div>' +
        '<div class="drow-side"><b class="drow-amt">' + amt + '</b><span class="small muted">' + hhmm(x.recordedAt) + '</span>' + badge(st[0], st[1]) + '</div>' + (kebab ? '<div class="drow-act">' + kebab + '</div>' : '') +
        (open ? '<div class="sh-menu dr-menu" role="menu" aria-label="' + esc(who + ' ' + what) + '">' +
          '<button type="button" role="menuitem" class="btn sm" data-act="dr-edit" data-d="' + esc(x.drinkId) + '">' + icon(ICON.edit) + '<span>แก้ไข</span></button>' +
          '<button type="button" role="menuitem" class="btn sm danger" data-act="dr-void" data-d="' + esc(x.drinkId) + '">' + icon(ICON.trash) + '<span>ลบ</span></button></div>' : '') + '</li>';
    }).join('');
    var voided = (c.voidedDrinks || []).slice().sort(function (a, b) { return (b.voidedAt || 0) - (a.voidedAt || 0); });
    var vrows = voided.map(function (x) {
      return '<li class="drow off"><div class="drow-main"><b class="drow-who">' + esc(plainName(x.memberId)) + '</b><span class="drow-what">' + esc(x.item + ' × ' + (x.qty || 1)) + '</span></div>' +
        '<div class="drow-side"><span class="small muted">ลบเมื่อ ' + hhmm(x.voidedAt) + '</span></div></li>';
    }).join('');
    return form + '<section class="card" aria-labelledby="drl-t">' + cardHead('drl-t', 'list', 'รายการที่ซื้อแล้ว', '<span class="small muted">' + list.length + ' รายการ' + (list.length ? ' • ' + baht(total) : '') + '</span>') +
      (rows ? '<ul class="drlist">' + rows + '</ul>' : '<p class="muted">ยังไม่มีการซื้อเครื่องดื่มในรอบนี้</p>') +
      (f.drListErr ? '<p class="note err" role="alert">' + esc(f.drListErr) + '</p>' : '') +
      (voided.length ? '<details class="dkremoved drvoided"><summary class="small">รายการที่ลบแล้ว (' + voided.length + ')</summary><ul class="drlist">' + vrows + '</ul>' +
        '</details>' : '') + '</section>';
  }
  /** R3-L: แถวแก้รายการที่ซื้อแล้ว — เปลี่ยนเครื่องดื่ม/จำนวน (ผู้ซื้อเปลี่ยนไม่ได้: ลบแล้วลงใหม่) ราคาตามรายการของรอบ (เซิร์ฟเวอร์คิด) */
  function drinkEditRow(x, ed, items) {
    var k = 'dr:' + x.drinkId, qn = parseInt(ed.qty, 10), cur = items.filter(function (i) { return drinkKey(i) === ed.item; })[0];
    var opts = items.map(function (i) { return opt(drinkKey(i), i.item + ' • ' + baht(i.unitPriceSatang), ed.item === drinkKey(i)); }).join('');
    // รายการเดิมถูกลบจากรายการเครื่องดื่มแล้ว → คงไว้ได้ (แก้แค่จำนวน)
    if (!cur && ed.item === ed.orig) opts = opt(ed.orig, x.item + ' (รายการถูกลบแล้ว)', true) + opts;
    return '<li id="drow-' + esc(x.drinkId) + '" class="drow editing"><div class="drow-main"><b class="drow-who">' + esc(plainName(x.memberId)) + '</b>' +
      '</div>' +
      '<div class="dredit"><label>เครื่องดื่ม<select data-model="cash.drEdit.item" data-fk="dre-i">' + opts + '</select></label>' +
      '<div class="drqty"><span class="tb-lbl" id="dre-l">จำนวน</span><div class="qty-step" role="group" aria-labelledby="dre-l">' +
        btn(icon(ICON.minus), 'dre-step', { html: true, cls: 'rbtn minus', key: k, data: { d: -1 }, disabled: !(qn > 1), aria: 'ลดจำนวน 1' }) +
        '<input type="number" min="1" max="20" step="1" inputmode="numeric" data-model="cash.drEdit.qty" data-fk="dre-q" aria-labelledby="dre-l" value="' + esc(ed.qty) + '">' +
        btn(icon(ICON.plus), 'dre-step', { html: true, cls: 'rbtn plus', key: k, data: { d: 1 }, disabled: qn >= 20, aria: 'เพิ่มจำนวน 1' }) + '</div></div></div>' +
      (ed.err ? '<p class="note err" role="alert">' + esc(ed.err) + '</p>' : '') +
      '<div class="btn-row">' + btn(icon(ICON.check) + '<span>บันทึก</span>', 'dre-save', { html: true, cls: 'sm primary', key: k }) +
        btn(icon(ICON.undo) + '<span>ยกเลิก</span>', 'dre-cancel', { html: true, cls: 'sm ghost', key: k + ':x' }) + '</div></li>';
  }
  function drinkKey(x) { return x.itemId || ('name:' + x.item); }
  /** สถานะสั้นของบิล (Dropdown เลือกสมาชิก) — ลำดับ = ความเร่งด่วนของงานคนเก็บเงิน */
  var BILL_GROUPS = [['slip', 'สลิปรอตรวจ'], ['refund', 'ต้องคืน'], ['ready', 'ยังไม่เช็คบิล'], ['wait', 'รอยืนยันลูก'], ['due', 'รอชำระ'], ['paid', 'จ่ายแล้ว']];
  var BILL_RANK = { slip: 0, refund: 1, ready: 2, wait: 3, due: 4, paid: 5 };
  function billKey(b, plan) {
    if (b.payment && (b.payment.status === 'pending_cashier' || b.payment.status === 'needs_review') && b.status !== 'paid') return 'slip';
    if (b.refundDueSatang > 0) return 'refund';
    if (b.status === 'draft') return unconfirmedBlock(b, plan) ? 'wait' : 'ready';
    return b.status === 'paid' && outstanding(b) <= 0 ? 'paid' : 'due';
  }
  /** สมาชิกที่มีบิล (ทุกรอบที่เซิร์ฟเวอร์ส่งมา) จัดกลุ่มตามสถานะที่เร่งที่สุดของคนนั้น */
  function billPeople(d, plan) {
    var by = {};
    // QA-41: เฉพาะคนที่ต้องมีบิล (needsBill) — กลุ่มเดียวกับตัวเลขบนปุ่มเช็คบิล/กล่องสถานะ
    d.bills.filter(needsBill).forEach(function (b) {
      var p = by[b.memberId] = by[b.memberId] || { memberId: b.memberId, bills: [], key: 'paid' };
      var k = billKey(b, b.sessionId === sid() ? plan : null);
      p.bills.push(b); if (BILL_RANK[k] < BILL_RANK[p.key]) p.key = k;
    });
    return Object.keys(by).map(function (k) { return by[k]; }).sort(function (a, b) {
      return BILL_RANK[a.key] - BILL_RANK[b.key] || plainName(a.memberId).localeCompare(plainName(b.memberId), 'th');
    });
  }
  /** แท็บ 4 เช็คบิล: KPI, ต้องคืนเงิน, ปุ่มเช็คบิล/บางส่วน, ตีต่อหลังเช็คบิล และบิลรายคนที่เลือกจาก Dropdown (ไม่แสดงทั้งหมด) */
  function billTab(d, c, plan) {
    var s = d.summary || { billedSatang: 0, receivedSatang: 0, outstandingSatang: 0, roundUpSurplusSatang: 0, pendingCashier: 0, totals: null };
    // QA-35 (หัวหน้าทีมตัดสิน): "รับแล้ว" = เงินที่รับจริงสุทธิ (จ่ายที่ยืนยันทั้งหมด − คืนแล้ว) ให้ตรงบัญชีธนาคาร; มียอดต้องคืน → เพิ่มช่อง "ต้องคืนรวม"
    var got = s.netReceivedSatang != null ? s.netReceivedSatang : s.receivedSatang;
    // หัวหน้าทีมตัดสิน: มีช่อง "ต้องคืนรวม" → ใต้ "ค้าง" บอกสั้น ๆ ว่ายังไม่รวมยอดต้องคืน (ค้าง + รับแล้ว + ต้องคืนรวม ไม่จำเป็นต้องเท่ายอดเช็คบิล)
    var hasRefund = s.refundDueSatang > 0;
    var ks = [['ยอดเช็คบิลแล้ว', s.billedSatang], ['รับแล้ว', got], ['ค้าง', s.outstandingSatang, '', hasRefund ? 'ยังไม่รวมยอดต้องคืน' : '']];
    if (hasRefund) ks.push(['ต้องคืนรวม', s.refundDueSatang, 'kpi-refund']);
    ks.push(['เศษปัดเข้าก๊วน', s.roundUpSurplusSatang]);
    var h = '<div class="kpis' + (ks.length > 4 ? ' kpis-5' : '') + '">' + ks
      .map(function (k) { return '<div class="kpi' + (k[2] ? ' ' + k[2] : '') + '"><b>' + baht(k[1]) + '</b><span>' + k[0] + '</span>' + (k[3] ? '<small class="kpi-note">' + k[3] + '</small>' : '') + '</div>'; }).join('') + '</div>';
    var people = billPeople(d, plan);
    var slips = people.filter(function (p) { return p.key === 'slip'; });
    if (s.pendingCashier) h += '<div class="note slip-quick"><p>สลิปรอคุณตรวจ ' + s.pendingCashier + ' รายการ</p>' + (slips.length ? '<div class="btn-row">' + slips.map(function (p) {
      return btn(plainName(p.memberId), 'bill-pick', { cls: 'sm', data: { m: p.memberId }, pressed: ui.cash.billMember === p.memberId, aria: 'เปิดบิลของ ' + plainName(p.memberId) + ' (สลิปรอตรวจ)' });
    }).join('') + '</div>' : '') + '</div>';
    h += refundPanel(c);
    // R3-T (ผู้ใช้ยืนยันลำดับ 2026-12-16): (1) ค้นหา/เลือกสมาชิก → (2) บิลของคนที่เลือก + ปุ่มเช็คบิลรายคนติดบิล → (3) คนก่อน/ถัดไป
    // → (4) สรุปทั้งรอบ (KPI, สลิปรอตรวจ, ต้องคืน, ปุ่มเช็คบิลทั้งรอบ/บางส่วน, ตีต่อหลังเช็คบิล) ด้านล่าง — ฟังก์ชันเดิมครบ แค่ย้ายที่
    var fz = {}; (c.attendees || []).forEach(function (a) { if (a.freeze) fz[a.memberId] = a.freeze; });
    var pk = billPicker(people, plan, fz);
    return '<section class="bill-person" aria-labelledby="bp-t">' + cardHead('bp-t', 'search', 'เช็คบิลรายคน', '', 'h2', 'sec-head') + pk.picker + pk.bills + pk.nav + '</section>' +
      '<section class="round-sum" aria-labelledby="bl-t">' + cardHead('bl-t', 'bill', 'สรุปทั้งรอบ', freezeHead(plan), 'h2', 'sec-head') + h + freezePanel(d, plan) + '</section>';
  }
  /** เลือกสมาชิกจาก Dropdown (กรองตามสถานะ + ค้นหาชื่อ) แล้วแสดงบิลของคนนั้นเท่านั้น → { picker, bills, nav } (R3-T: แยกส่วนเพื่อวางตามลำดับใหม่) */
  function billPicker(people, plan, fz) {
    var f = ui.cash, fk = f.billF || '';
    var count = {}; people.forEach(function (p) { count[p.key] = (count[p.key] || 0) + 1; });
    var shown = billShown(people);
    var chips = '<div class="bill-filter" role="group" aria-label="กรองตามสถานะบิล">' + [['', 'ทั้งหมด', people.length]].concat(BILL_GROUPS.filter(function (g) { return count[g[0]]; }).map(function (g) { return [g[0], g[1], count[g[0]]]; }))
      .map(function (g) { return '<button type="button" class="chip" data-act="bill-f" data-v="' + g[0] + '" aria-pressed="' + (fk === g[0]) + '">' + esc(g[1]) + ' <b>' + g[2] + '</b></button>'; }).join('') + '</div>';
    var groups = BILL_GROUPS.map(function (g) {
      var ps = shown.filter(function (p) { return p.key === g[0]; }); if (!ps.length) return '';
      return '<optgroup label="' + esc(g[1]) + ' (' + ps.length + ')">' + ps.map(function (p) {
        return opt(p.memberId, plainName(p.memberId) + ' • ' + g[1] + (p.bills.length > 1 ? ' • ' + p.bills.length + ' บิล' : ''), f.billMember === p.memberId);
      }).join('') + '</optgroup>';
    }).join('');
    var nv = billNav(shown, plan.full);
    var picker = '<div class="card bill-pick" role="search"><div class="bp-grid">' +
      '<label class="bp-q">ค้นหาชื่อ<input type="search" data-model="cash.billQ" data-fk="bill-q" placeholder="พิมพ์ชื่อเล่น" autocomplete="off" value="' + esc(f.billQ || '') + '"></label>' +
      '<label class="bp-sel">บิลของสมาชิก<select data-model="cash.billMember">' + opt('', shown.length ? 'เลือกชื่อ (' + shown.length + ' คน)' : 'ไม่พบชื่อที่ค้นหา', !f.billMember) + groups + '</select></label></div>' + chips + '</div>';
    // (3) คนก่อน/ถัดไป อยู่ใต้บิลของคนที่เลือก (เช็คเสร็จแล้วไปคนถัดไปได้ทันที)
    var navAria = nv.unbilled ? 'ที่ยังไม่เช็คบิล' : 'ในรายการ';
    var navHtml = f.billMember ? '<div class="btn-row bp-nav">' + btn('‹ คนก่อน', 'bill-nav', { cls: 'sm ghost', data: { d: -1 }, disabled: !nv.prev, aria: 'บิลของคนก่อนหน้า' + navAria }) +
      btn('คนถัดไป ›', 'bill-nav', { cls: 'sm ghost', data: { d: 1 }, disabled: !nv.next, aria: 'บิลของคนถัดไป' + navAria }) +
      '</div>' + (nv.msg ? '<p class="small muted bp-nav-msg" role="status">' + esc(nv.msg) + '</p>' : '') : '';
    var sel = people.filter(function (p) { return p.memberId === f.billMember; })[0];
    if (!f.billMember) return { picker: picker, bills: '<p class="muted bp-empty">มีบิล ' + people.length + ' คน</p>', nav: '' };
    if (!sel) return { picker: picker, bills: '<p class="note">ยังไม่มีบิลของ ' + esc(plainName(f.billMember)) + '</p>', nav: navHtml };
    var bills = sel.bills.slice().sort(function (a, b) { return (a.sessionId === sid() ? 0 : 1) - (b.sessionId === sid() ? 0 : 1); }).map(function (b) {
      var x = '', p = b.payment;
      if (p && (p.status === 'pending_cashier' || p.status === 'needs_review') && b.status !== 'paid') {
        var k = 'pay:' + p.paymentId;
        x = '<div class="paybox"><label class="small">เลขอ้างอิงธุรกรรม (ไม่บังคับ)<input type="text" maxlength="40" data-model="cash.ref.' + p.paymentId + '" value="' + esc((ui.cash.ref || {})[p.paymentId] || '') + '"></label>' +
          '<label class="small">เหตุผล (ต้องมีเมื่อไม่ผ่าน)<input type="text" maxlength="80" data-model="cash.why.' + p.paymentId + '" value="' + esc((ui.cash.why || {})[p.paymentId] || '') + '"></label>' +
          '<div class="btn-row">' + btn('ยืนยันรับเงิน', 'pay-ok', { cls: 'sm primary', key: k, data: { p: p.paymentId, v: p.version } }) + btn('ไม่ผ่าน', 'pay-no', { cls: 'sm danger', key: k, data: { p: p.paymentId, v: p.version } }) + '</div>' +
          slipLine(p, plainName(b.memberId)) + '</div>';
      } else if (b.status === 'frozen' && outstanding(b) > 0 && (!p || p.status === 'rejected' || p.status === 'paid')) {
        x = manualPayBox(b) + cashierSlipBox(b);
      } else if (p && p.status === 'paid') {
        x = slipLine(p, plainName(b.memberId));
      }
      // (2) R3-T: ปุ่มเช็คบิลรายคนติดหัวบิลรอบนี้ — สถานะจาก bills[].freeze หรือ cashierView.attendees[].freeze (เซิร์ฟเวอร์)
      var top = b.sessionId === sid() ? freezeBox(b.freeze || (fz || {})[b.memberId] || null, b.memberId, false) : '';
      return billCard(b, { sub: sessionLabel(b), extra: x, showOcr: true, plan: b.sessionId === sid() ? plan : null, cashier: true, top: top });
    }).join('');
    return { picker: picker, bills: bills, nav: navHtml };
  }
  /**
   * R3-W (ผู้ใช้สั่ง 2026-12-17): คนเก็บเงินแนบสลิปที่ถ่ายไว้แทนสมาชิก — เฉพาะบิลที่เช็คบิลแล้ว (frozen) และยังค้างชำระ
   * R3-X: รูปย่อเป็น JPEG ในเครื่องแล้วอัปโหลดผ่าน api.uploadSlip (ระบบจริง = apiUploadSlip เข้า Drive โฟลเดอร์จำกัดสิทธิ์; ต้นแบบ = ตรวจเงื่อนไขแล้วได้รหัสไฟล์สมมติ)
   * หลังแนบ: สลิปเข้ากลุ่ม "สลิปรอตรวจ" → คนเก็บเงินตรวจยอดเข้าจริงแล้วกด "ยืนยันรับเงิน" (ขั้นตอนเดิม)
   */
  /** แถว "ดูสลิป" ใต้รายการชำระ (สลิปรอตรวจ / จ่ายแล้ว) — ว่างเมื่อไม่มีรูป */
  function slipLine(pay, title) { var x = slipViewBtn(pay, title); return x ? '<div class="btn-row slipview-row">' + x + '</div>' : ''; }
  function cashierSlipBox(b) {
    return '<div class="paybox cslip"><p class="small"><b>แนบสลิปแทนสมาชิก</b> • ยอดค้าง ' + baht(outstanding(b)) + '</p>' +
      slipPicker(b, false) +
      '</div>';
  }
  /**
   * R3-X: เลือก/ถ่ายรูปสลิป → ตัวอย่างในเครื่อง → ปุ่มส่ง (ย่อรูป + อัปโหลด + submitSlip) — ใช้ทั้งสมาชิก (self) และคนเก็บเงินแนบแทน
   * รูปอยู่ในหน่วยความจำของหน้าเท่านั้น (object URL) ไม่บันทึกลง storage ไม่ส่งที่อื่นนอกจาก uploadSlip
   */
  function slipPicker(b, self) {
    var id = b.billId, pk = ui.slipPick[id], act0 = self ? 'slip' : 'cslip', busy = !!ui.pending[act0 + ':' + id];
    return '<div class="slippick">' +
      '<label class="cslip-file' + (busy ? ' is-busy' : '') + '">' + icon('M4 7h3l2-3h6l2 3h3v13H4zM12 17a4 4 0 1 0 0-8 4 4 0 0 0 0 8z', 'ico') + '<span>' + (pk ? 'เปลี่ยนรูปสลิป' : 'เลือก/ถ่ายรูปสลิป') + '</span>' +
      '<input type="file" accept="image/jpeg,image/png,image/*" data-slipfile="' + esc(id) + '" class="cslip-input"' + (busy ? ' disabled' : '') + ' aria-label="เลือกรูปสลิป' + (self ? '' : 'ของ ' + esc(plainName(b.memberId))) + '"></label>' +
      (pk ? '<img class="cslip-pv" src="' + esc(pk.url) + '" alt="ตัวอย่างสลิป' + (self ? 'ของคุณ' : 'ของ ' + esc(plainName(b.memberId))) + '">' : '') +
      // R3-Y: ตัวเลือกนี้มีเฉพาะต้นแบบ (OCR จำลอง) — โหมดจริงไม่แสดง และ adapter ไม่ส่ง scenario ถึง GAS
      (LIVE ? '' : '<label class="small">สถานการณ์ทดสอบสลิป (ต้นแบบ)<select data-model="slipScenario">' + Object.keys(api.SLIP_SCENARIOS).map(function (s) { return opt(s, api.SLIP_SCENARIOS[s], ui.slipScenario === s); }).join('') + '</select></label>') +
      '<div class="btn-row">' + btn(self ? 'ส่งสลิป' : 'แนบสลิป', act0, { cls: (self ? '' : 'sm ') + 'primary', key: act0 + ':' + id, data: { b: id, v: b.billVersion }, disabled: !pk, busyText: 'กำลังอัปโหลด…' }) + '</div>' +
      (pk ? '' : '<p class="small muted">รูป JPG/PNG ระบบย่อรูปให้เองก่อนส่ง</p>') + '</div>';
  }
  /**
   * QA-42 (หัวหน้าทีมตัดสิน): คนก่อน/ถัดไป → { prev, next, unbilled, msg }
   *  - ตัวกรอง "ทั้งหมด" หรือ "ยังไม่เช็คบิล": ไปยังคนที่ยังไม่เช็คบิล (กลุ่ม ready) ตามลำดับชื่อ วนรอบได้ — คนที่เพิ่งเช็คบิล (ย้ายไปกลุ่มรอชำระ)
   *    ยังกด "คนถัดไป" ต่อได้ ไม่ติดท้ายรายการ; ไม่มีคนที่เช็คได้แล้ว → คนที่ยังไม่เช็คบิลเพราะรอยืนยันลูก (กลุ่ม wait);
   *    ไม่มีคนอื่นที่ยังไม่เช็คบิลเลย = ปิดทั้งสองปุ่มพร้อมข้อความสั้น
   *  - ตัวกรองกลุ่มอื่น (สลิปรอตรวจ/ต้องคืน/รอยืนยันลูก/รอชำระ/จ่ายแล้ว): เดินในรายการที่กรองตามลำดับ Dropdown เหมือนเดิม
   *  - "ทั้งหมด" หลังเช็คบิลครบทั้งรอบแล้ว (full — ช่วงตรวจสลิป/รับเงิน): เดินทุกคนตามลำดับ Dropdown เหมือนเดิม (R3-L) — รอหัวหน้าทีมยืนยัน
   */
  function billNav(shown, full) {
    var f = ui.cash, cur = f.billMember, fk = f.billF || '';
    if (!cur) return { prev: null, next: null, unbilled: false, msg: '' };
    if ((fk && fk !== 'ready') || (!fk && full)) {
      var i = -1; shown.forEach(function (p, k) { if (p.memberId === cur) i = k; });
      return { prev: i > 0 ? shown[i - 1].memberId : null, next: i !== -1 && i < shown.length - 1 ? shown[i + 1].memberId : null, unbilled: false, msg: '' };
    }
    var cmp = function (a, b) { return plainName(a).localeCompare(plainName(b), 'th') || (a < b ? -1 : a > b ? 1 : 0); };
    var pick = function (key) { return shown.filter(function (p) { return p.key === key && p.memberId !== cur; }).map(function (p) { return p.memberId; }).sort(cmp); };
    // คนที่เช็คบิลได้ทันทีก่อน; หมดแล้วจึงไปคนที่ยังไม่เช็คบิลเพราะรอยืนยันลูก (บิลของเขามีปุ่ม "ไปยืนยัน")
    var todo = pick('ready'), msg = '';
    if (!todo.length) { todo = pick('wait'); if (todo.length) msg = 'คนที่เหลือรอยืนยันลูกก่อนเช็คบิล'; }
    if (!todo.length) return { prev: null, next: null, unbilled: true, msg: 'ไม่มีคนอื่นที่ยังไม่เช็คบิล' };
    var after = todo.filter(function (id) { return cmp(id, cur) > 0; }), before = todo.filter(function (id) { return cmp(id, cur) < 0; });
    return { prev: before.length ? before[before.length - 1] : todo[todo.length - 1], next: after.length ? after[0] : todo[0], unbilled: true, msg: msg };
  }
  /** รายชื่อที่ Dropdown แสดงอยู่ (ใช้กับปุ่มคนก่อน/ถัดไป) — คำนวณซ้ำจากข้อมูลหน้าปัจจุบัน */
  function billShownNow() {
    var e = ui.page.exp; if (!e || !e.cash) return [];
    return billShown(billPeople(e.bills, billPlan(e.bills, e.cash)));
  }
  /** ตัวกรองสถานะ + คำค้นชื่อ (คนที่เลือกอยู่ยังอยู่ในรายการเสมอ ไม่ให้ Dropdown หลุดค่าที่เลือก) */
  function billShown(people) {
    var f = ui.cash, q = (f.billQ || '').trim().toLowerCase(), fk = f.billF || '';
    return people.filter(function (p) {
      return p.memberId === f.billMember || ((!fk || p.key === fk) && (!q || plainName(p.memberId).toLowerCase().indexOf(q) !== -1));
    });
  }
  /** หัวส่วนบิล: ปุ่มเช็คบิล (เช็คได้เฉพาะคนที่พร้อม) หรือป้ายสถานะของรอบ */
  function freezeHead(p) {
    if (p.full) return badge('เช็คบิลครบทุกคนแล้ว', 'b-ok');
    // QA-32: บล็อกทั้งรอบ → "เช็คบิลรอบนี้" (ปิด) เหตุผลอยู่ที่กล่อง "ยังเช็คบิลไม่ได้ทั้งรอบ" (aria-describedby); บางส่วน → "เช็คบิล N คนที่พร้อม"
    var label = !p.whole && p.waiting.length && p.ready.length ? 'เช็คบิล ' + p.ready.length + ' คนที่พร้อม' : 'เช็คบิลรอบนี้';
    return btn(label, 'freeze', { cls: 'primary sm', key: 'freeze', disabled: !p.canFreeze, describedby: p.whole ? 'freeze-why' : '',
      title: p.whole ? 'รอเกมที่กำลังเล่นจบ/ลงจำนวนลูกให้ครบก่อน' : !p.readyAll.length ? 'ยังไม่มีบิลที่พร้อมเช็ค' : '' });
  }
  /** กล่องสถานะการเช็คบิล: ใครพร้อม ใครรอ เพราะเกมไหน (ชื่อเกม = สนาม • เวลา) */
  function freezePanel(d, p) {
    if (p.full) return extrasPanel(p);
    var h = '', gotoBtn = function (g, txt) {
      return btn(txt, 'goto-sh', { cls: 'sm', data: { g: g.gameId }, aria: txt + ' สนาม ' + g.courtId + ' ' + hhmm(g.startedAt) });
    };
    if (p.partial) h += '<p class="note confirmed" role="status">เช็คบิลแล้ว ' + p.billedCount + ' คน' + (p.waiting.length ? ' • รอ ' + p.waiting.length + ' คน' : '') +
      ' • บิลที่เช็คแล้วไม่เปลี่ยน</p>';
    if (p.whole) {
      // บล็อกทั้งรอบ (เซิร์ฟเวอร์ยังไม่ให้เช็คใคร): เกมกำลังเล่น / ยังไม่ลงจำนวนลูก / ข้ออื่นจาก billing
      var other = p.otherBlock;
      h += '<div class="freeze-block" id="freeze-why" role="status"><p><b>ยังเช็คบิลไม่ได้ทั้งรอบ</b>' +
        (p.playing.length ? ' • รอเกมที่กำลังเล่นจบ (' + p.playing.length + ' เกม)' : '') + (p.missing.length ? ' • ลงจำนวนลูกให้ครบ' : '') + '</p>' +
        (p.missing.length ? '<ul class="pend-list">' + p.missing.map(function (g) {
          return '<li><span>' + esc(gameLabel(g)) + ' • ยังไม่ลงลูก</span>' + gotoBtn(g, 'ไปลงลูก') + '</li>';
        }).join('') + '</ul>' : '') +
        (other.length ? '<p class="small">' + other.slice(0, 4).map(function (w) { return esc(labelMembers(labelGames(api.userTerms(w.message), p.byId))); }).join('<br>') + '</p>' : '') + '</div>';
    }
    var waitGames = p.unconf.map(function (g) { return { g: g, who: g.teamA.concat(g.teamB).filter(function (id) { return id && !p.billed[id]; }) }; })
      .filter(function (x) { return x.who.length; });
    if (waitGames.length) {
      // บล็อกรายคน (R3-H): แยกตามเกม บอกชื่อคนที่รอ
      h += '<div class="freeze-block wait" role="status"><p><b>รอยืนยันลูก ' + waitGames.length + ' เกม</b> • ' +
        (p.whole ? 'คนในเกมเหล่านี้จะเช็คบิลไม่ได้จนกว่าจะยืนยัน' : 'เช็คบิลคนอื่นได้เลย คนในเกมเหล่านี้รอจนยืนยันลูก') + '</p><ul class="pend-list">' +
        waitGames.map(function (x) {
          return '<li><span><b>' + esc(gameLabel(x.g)) + '</b> • รอยืนยัน<br><small>' + esc(x.who.map(plainName).join(', ')) + '</small></span>' + gotoBtn(x.g, 'ไปยืนยัน') + '</li>';
        }).join('') + '</ul></div>';
    }
    if (!p.whole && p.ready.length) h += '<p class="small muted">พร้อมเช็คบิล ' + p.ready.length + ' คน' + (p.waiting.length ? ' • รอยืนยันลูก ' + p.waiting.length + ' คน (เช็คให้ภายหลังได้ ไม่เขียนทับบิลเดิม)' : '') + '</p>';
    var info = (d.warnings || []).filter(function (w) { return !w.blocking; });
    if (info.length) h += '<div class="note">' + info.slice(0, 5).map(function (w) { return esc(labelMembers(labelGames(api.userTerms(w.message), p.byId))); }).join('<br>') + '</div>';
    return h + extrasPanel(p);
  }
  /** R3-I: คนที่เช็คบิลแล้วลงตีต่อ → ออกรายการเพิ่มเติม (issueBillExtras) เมื่อเกมจบและยืนยันลูกแล้ว; ยังไม่พร้อม = บอกว่ารออะไร */
  function extrasPanel(p) {
    if (!p.extras.length) return '';
    return '<div class="freeze-block wait extras" role="status"><p><b>ตีต่อหลังเช็คบิล ' + p.extras.length + ' คน</b> • ค่าลูกเกมใหม่และน้ำเป็นรายการเพิ่มเติมต่อท้ายบิลเดิม (ปัดเศษแต่ละชุด)</p><ul class="pend-list">' +
      p.extras.map(function (x) {
        var what = x.games.map(gameLabel).concat(x.drinks.map(function (k) { return k.item + (k.qty > 1 ? ' ×' + k.qty : ''); }));
        return '<li><span><b>' + esc(plainName(x.memberId)) + '</b> • ' + esc(what.join(', ')) + '<br><small>' + (x.ready ? 'พร้อมออกรายการเพิ่มเติม' : 'รอเกมจบและยืนยันลูก') + '</small></span>' +
          (x.ready || !x.games.length ? '' : btn('ไปยืนยัน', 'goto-sh', { cls: 'sm', data: { g: x.games[0].gameId }, aria: 'ไปยืนยันลูกของ ' + plainName(x.memberId) })) + '</li>';
      }).join('') + '</ul><div class="btn-row">' +
      btn('ออกรายการเพิ่มเติม ' + p.extrasReady.length + ' คน', 'issue-extras', { cls: 'primary sm', key: 'issue-extras', disabled: !p.extrasReady.length,
        title: p.extrasReady.length ? '' : 'ยืนยันลูกของเกมใหม่ก่อน' }) + '</div></div>';
  }

  // ======================================================================
  // ยืนยันระดับมือ (ผู้จัด/แอดมิน) — R3-C
  // ======================================================================
  function isAdmin() { var a = ui.view && ui.view.actor; return !!a && (a.roles || []).indexOf('admin') !== -1; }
  /**
   * R3-M Q14: แอดมินตั้งคนเก็บเงินของรอบ (setSessionCashier) — ระบบจำไว้ใช้รอบถัดไป
   * แสดง sessionInfo.session.cashier: source 'inherited' = ใช้คนเดิมจากรอบก่อน, effective:false = ไม่มีสิทธิ์จริง ต้องตั้งใหม่
   */
  function cashierAdminCard() {
    var s = ui.view.session || null; if (!s) return '';
    var cur = s.cashier || null, f = ui.cashierPick;
    var me = myId(), mems = (ui.view.members || []).filter(function (m) { return m.levelStatus !== 'pending' && m.memberId !== me; })
      .sort(function (a, b) { return plainName(a.memberId).localeCompare(plainName(b.memberId), 'th'); });
    if (f == null || (f && !mems.some(function (m) { return m.memberId === f; }))) f = ui.cashierPick = '';
    var now = !cur ? '<p class="note">รอบนี้ยังไม่มีคนเก็บเงิน • เลือกจากรายชื่อด้านล่าง</p>'
      : '<p class="cash-now"><span class="small muted">คนเก็บเงินตอนนี้</span> <b>' + esc(cur.nickname || plainName(cur.memberId)) + '</b> ' +
        (cur.source === 'inherited' ? badge('ใช้คนเดิมจากรอบก่อน', 'b-muted') : badge('ตั้งสำหรับรอบนี้', 'b-ok')) + '</p>' +
        (cur.effective === false ? '<p class="note wait">คนนี้ยังไม่มีสิทธิ์คนเก็บเงินจริง (มีบทบาทอื่นหรือถูกถอนสิทธิ์) • ตั้งใหม่ด้านล่าง</p>' : '');
    var same = cur && f === cur.memberId && cur.source === 'session' && cur.effective !== false;
    return '<section class="card" aria-labelledby="cs-t">' + cardHead('cs-t', ROUTES.expenses.icon, 'คนเก็บเงินของรอบ') + now +
      '<div class="bp-grid"><label>เลือกคนเก็บเงิน<select data-model="cashierPick">' + opt('', 'เลือกสมาชิก', !f) +
        mems.map(function (m) { return opt(m.memberId, plainName(m.memberId), f === m.memberId); }).join('') + '</select></label></div>' +
      ''+
      '<div class="btn-row">' + btn(icon(ICON.check) + '<span>ตั้งเป็นคนเก็บเงิน</span>', 'set-cashier', { html: true, cls: 'primary', key: 'set-cashier', disabled: !f || same,
        title: !f ? 'เลือกสมาชิกก่อน' : same ? 'เป็นคนเก็บเงินของรอบนี้อยู่แล้ว' : '' }) + '</div></section>';
  }
  /**
   * จัดการบทบาท (แอดมินเท่านั้น — เซิร์ฟเวอร์ตรวจ role.grant ทุกคำสั่ง)
   *  ข้อมูล: roleAdminView (รายชื่อ + บทบาทพิเศษที่ active พร้อม roleId) — เซิร์ฟเวอร์ยังไม่มี = มอบได้อย่างเดียวจากรายชื่อสาธารณะ
   *  มอบผู้จัด = grantRole{role:'organizer', sessionId: รอบปัจจุบัน} (ผู้จัดผูกรอบ — เซิร์ฟเวอร์บังคับ)
   *  มอบคนเก็บเงิน = setSessionCashier (R3-M Q14: คนเก็บเงินของรอบ รอบละ 1 คน จำไว้รอบถัดไป)
   *  ถอน = revokeRole{roleId} ทุกแถวของบทบาทนั้น (ถอนแอดมินปิดไว้ — ทำผ่านเจ้าของสคริปต์)
   */
  var ROLE_NAME = window.BadmintonApiAdapter.ROLE_TH_NAME || { admin: 'แอดมิน', organizer: 'ผู้จัด', cashier: 'คนเก็บเงิน', player: 'สมาชิก' };
  /** ผลคำสั่งบทบาท: ข้อความผิดพลาดไทย (ข้อความเซิร์ฟเวอร์มีชื่อบทบาทอังกฤษ) — ไม่เปลี่ยน code */
  function roleRes(res) { return res && res.ok === false && !res.thMsg ? Object.assign({}, res, { message: api.roleErrorText(res), errors: [] }) : res; }
  /** ไม่สำเร็จแบบได้คำตอบแน่นอน (ไม่ใช่เน็ตหลุด/หมดเวลา) → โหลดรายชื่อ/บทบาทล่าสุด (เช่นถอนไปบางแถวแล้ว หรือถูกแก้จากอีกเครื่อง) */
  function roleFail(res) {
    if (res && res.code !== 'NETWORK' && res.code !== 'TIMEOUT' && api.errorKind(res) !== 'conflict') setTimeout(function () { load({ silent: true }); }, 0);
    return false;
  }
  function roleWhen(r, curSid) {
    if (r.role === 'admin') return '';
    if (!r.sessionId) return 'ทุกรอบ';
    if (r.sessionId === curSid) return 'รอบนี้';
    return r.sessionDate ? 'รอบ ' + dayShort.format(keyToDate(r.sessionDate)) : 'รอบก่อน';
  }
  /** บทบาทของสมาชิก จัดกลุ่มตามชนิด: { organizer:[rows], cashier:[rows], admin:[rows] } */
  function roleGroups(m) { var g = {}; (m.roles || []).forEach(function (r) { (g[r.role] = g[r.role] || []).push(r); }); return g; }
  function roleAdminRows() {
    var rv = ui.page.roles;
    if (rv && rv.members) return { full: true, list: rv.members };
    // เซิร์ฟเวอร์ยังไม่ส่งบทบาท: รายชื่อสาธารณะจาก sessionInfo (ไม่รู้บทบาทปัจจุบันของคนอื่น)
    return { full: false, list: (ui.view.members || []).map(function (m) { return { memberId: m.memberId, nickname: m.nickname, levelStatus: m.levelStatus, memberType: m.memberType, hasLine: null, roles: null }; }) };
  }
  /**
   * R3-AH (ผู้ใช้สั่ง): หน้า "ระดับมือ / บทบาท" แบบรายชื่อเดียวสำหรับแอดมิน
   *  ค่าเริ่ม = สมาชิกทั้งหมด • แถว = ชื่อเล่น + ระดับมือ + ป้ายบทบาท/ประเภท + ปุ่ม "แก้ไข" → หน้าต่างแก้ของคนนั้น
   *  หน้าต่างแก้: บทบาท (สมาชิก/ผู้จัด/คนเก็บเงิน/แอดมิน) + แขก↔สมาชิก + ยืนยันระดับมือ (ถ้ารอยืนยัน) — ส่งคำสั่งเดิมทีละขั้น
   *  กติกา R3-AE/(113): 1 คน 1 บทบาทพิเศษ (เปลี่ยน = ถอนเดิมแล้วมอบใหม่), แอดมินต้องล็อกอิน LINE ได้, กันแอดมินคนสุดท้าย (นับเฉพาะที่มี LINE)
   *  เซิร์ฟเวอร์ตรวจทุกคำสั่งซ้ำ — หน้าจอปิดตัวเลือกที่ทำไม่ได้พร้อมเหตุผลเท่านั้น
   */
  function memberCtx() {
    var s = ui.view.session || {}, R = roleAdminRows(), pend = {};
    ((ui.page.members && ui.page.members.members) || []).forEach(function (p) { pend[p.memberId] = p; });
    var list = R.list.slice();
    // คนที่รอยืนยันระดับแต่ไม่อยู่ในรายชื่อ (เซิร์ฟเวอร์รุ่นที่ไม่มี roleAdminView) — เพิ่มให้เห็นครบ
    Object.keys(pend).forEach(function (id) {
      if (!list.some(function (m) { return m.memberId === id; })) list.push({ memberId: id, nickname: pend[id].nickname, levelStatus: 'pending', memberType: 'member', hasLine: null, roles: R.full ? [] : null });
    });
    list.sort(function (a, b) { return plainName(a.memberId).localeCompare(plainName(b.memberId), 'th'); });
    // (113) นับแอดมินคนสุดท้ายเฉพาะที่ล็อกอิน LINE ได้ — เซิร์ฟเวอร์รุ่นเก่าที่ไม่ส่ง hasLine = นับทุกคน
    var lineKnown = list.some(function (m) { return typeof m.hasLine === 'boolean'; });
    var admins = list.filter(function (m) { return (m.roles || []).some(function (r) { return r.role === 'admin'; }) && (!lineKnown || m.hasLine === true); }).length;
    var rv = ui.page.roles || {};
    return { s: s, curSid: s.sessionId || null, me: myId(), full: R.full, list: list, pend: pend, lineKnown: lineKnown, adminCount: admins,
      standingKnown: !!(R.full && rv.standingKnown), standingVersion: rv.standingOrganizersVersion || 0 };
  }
  /** (152) ตัวเลือก "ผู้จัดประจำ" ในหน้าต่างแก้: { show, on(ค่าที่จะบันทึก), now(ตอนนี้), why(ปิดเพราะ) } — ซ่อนสำหรับตนเอง; ปิดสำหรับแอดมิน/คนเก็บเงิน */
  function standingChoice(m, ctx, st, e) {
    if (!ctx.standingKnown || m.memberId === ctx.me) return { show: false };
    var now = !!m.standingOrganizer, on = typeof e.standing === 'boolean' ? e.standing : now, target = e.role || st.cur, why = '';
    if (!now && (target === 'admin' || target === 'cashier' || st.cur === 'admin' || st.cur === 'cashier')) why = (st.cur === 'admin' || target === 'admin' ? 'แอดมิน' : 'คนเก็บเงิน') + 'เป็นผู้จัดประจำพร้อมกันไม่ได้ (1 คน 1 บทบาทพิเศษ)';
    // QA (แชท 24): เป็นผู้จัดประจำอยู่แล้วเปลี่ยนเป็นแอดมิน/คนเก็บเงิน → เอาติ๊กออกให้อัตโนมัติ (ถอนก่อน แล้วค่อยเปลี่ยนบทบาท — ไม่ชน ROLE_CONFLICT)
    var auto = now && target !== st.cur && (target === 'admin' || target === 'cashier');
    if (auto) return { show: true, on: false, now: now, why: 'เปลี่ยนเป็น' + (target === 'admin' ? 'แอดมิน' : 'คนเก็บเงิน') + ' — 1 คน 1 บทบาทพิเศษ', auto: true };
    return { show: true, on: on && !why, now: now, why: why };
  }
  function memberLevel(m, ctx) {
    var p = ctx.pend[m.memberId];
    if (p || m.levelStatus === 'pending') return { pending: true, declared: p ? p.declaredLevel : null };
    var x = memberMap()[m.memberId];
    return { pending: false, level: x && x.level ? x.level : null };
  }
  /** บทบาทปัจจุบันของคนหนึ่ง: cur = 'admin'|'organizer'|'cashier'|'member' (ไม่รู้ = null เมื่อเซิร์ฟเวอร์ไม่ส่งบทบาท) */
  function memberRole(m, ctx) {
    if (!ctx.full) return { g: {}, cur: null, orgNow: false, cashNow: false, lastAdmin: false };
    var g = roleGroups(m), s = ctx.s, curSid = ctx.curSid;
    var orgNow = !!curSid && (g.organizer || []).some(function (r) { return r.sessionId === curSid; });
    var cashNow = (g.cashier || []).some(function (r) { return (curSid && r.sessionId === curSid) || !r.sessionId; }) || !!(s.cashier && s.cashier.memberId === m.memberId && s.cashier.effective !== false);
    var cur = g.admin ? 'admin' : orgNow ? 'organizer' : cashNow ? 'cashier' : 'member';
    var selfCounts = !ctx.lineKnown || m.hasLine === true;
    var lastAdmin = !!g.admin && ctx.adminCount - (selfCounts ? 1 : 0) < 1;
    return { g: g, cur: cur, orgNow: orgNow, cashNow: cashNow, lastAdmin: lastAdmin };
  }
  function memberChips(m, ctx) {
    var chips = [], st = memberRole(m, ctx), g = st.g, curSid = ctx.curSid;
    if (ctx.full) {
      if (g.admin) chips.push(badge('แอดมิน', 'b-ok'));
      // รอบนี้ / ทุกรอบ แสดงแยก • รอบอื่นรวมเป็นป้ายเดียว (ไม่ให้ป้ายยาวเต็มจอมือถือ)
      ['organizer', 'cashier'].forEach(function (k) {
        var rows = g[k] || [], cls = k === 'organizer' ? 'b-play' : 'b-reserved';
        var main = rows.filter(function (r) { return !r.sessionId || r.sessionId === curSid; }), older = rows.length - main.length;
        main.forEach(function (r) { chips.push(badge(ROLE_NAME[k] + ' • ' + roleWhen(r, curSid), cls)); });
        if (older === 1 && !main.length) chips.push(badge(ROLE_NAME[k] + ' • ' + roleWhen(rows.filter(function (r) { return main.indexOf(r) === -1; })[0], curSid), cls));
        else if (older) chips.push(badge(ROLE_NAME[k] + ' • รอบอื่น ' + older + ' รอบ', cls));
      });
      if (m.cashierInherited) chips.push(badge('คนเก็บเงิน • ใช้คนเดิมจากรอบก่อน', 'b-muted'));
      // (152) ผู้จัดประจำ (ไม่อยู่ใน roles[]) — ชนกับบทบาทอื่น (แก้ชีตมือ/คนเก็บเงินที่จำไว้) = ยังไม่มีผล
      if (m.standingOrganizer) {
        chips.push(badge('ผู้จัดประจำ', 'b-play'));
        if (m.standingOrganizer.effective === false) chips.push(badge('ชนกับบทบาทอื่น ยังไม่มีผล', 'b-warn'));
      }
      if (!chips.length && !isGuest(m)) chips.push(badge('สมาชิก', 'b-muted'));
    }
    if (isGuest(m)) chips.unshift(badge('แขก', 'b-guest'));
    if (m.hasLine === false) chips.push(badge('ไม่มี LINE', 'b-muted'));
    if (memberLevel(m, ctx).pending) chips.push(badge('รอยืนยันระดับ', 'b-warn'));
    return chips;
  }
  function memberListCard() {
    var ctx = memberCtx(), list = ctx.list;
    var q = normNick(ui.roleQ || ''), f = { special: 1, guest: 1, pending: 1 }[ui.roleF] ? ui.roleF : 'all';
    if (f === 'special' && !ctx.full) f = 'all';
    var withRole = ctx.full ? list.filter(function (m) { return (m.roles || []).length || m.cashierInherited || m.standingOrganizer; }) : [];
    var guests = list.filter(isGuest), pending = list.filter(function (m) { return memberLevel(m, ctx).pending; });
    var base = f === 'special' ? withRole : f === 'guest' ? guests : f === 'pending' ? pending : list;
    var shown = q ? base.filter(function (m) { return normNick(plainName(m.memberId)).indexOf(q) !== -1; }) : base;
    var err = ui.page.rolesErr, h = '<section class="card role-admin m-list" aria-labelledby="ml-t">' + cardHead('ml-t', 'shield', 'สมาชิกทั้งหมด ' + list.length + ' คน') +
      ''+
      '<p class="note">คนที่ได้รับหรือถูกถอนบทบาท ต้องปิดแอปแล้วเปิดใหม่ จึงจะเห็นเมนูตามบทบาทใหม่</p>';
    if (!ctx.full) {
      h += '<p class="note wait" role="status">' + (err && err.code && err.code !== 'UNKNOWN_VIEW' ? esc(api.describeError(err)) + ' • ' : 'เซิร์ฟเวอร์รุ่นนี้ยังไม่ส่งรายการบทบาทปัจจุบัน • ') +
        'มอบบทบาทได้ แต่ยังแสดงและถอนบทบาทเดิมจากหน้านี้ไม่ได้</p>';
    }
    if (ui.roleNote) h += '<p class="note ok" role="status">' + esc(ui.roleNote) + '</p>';
    h += '<div class="ra-tools"><label class="ra-q"><span class="sr-only">ค้นหาชื่อเล่น</span><input type="search" data-model="roleQ" data-fk="role-q" placeholder="ค้นหาชื่อเล่น" autocomplete="off" value="' + esc(ui.roleQ || '') + '"></label>' +
      seg('roleF', [['all', 'ทั้งหมด ' + list.length]].concat(ctx.full ? [['special', 'มีบทบาท ' + withRole.length]] : []).concat([['guest', 'แขก ' + guests.length], ['pending', 'รอยืนยันระดับ ' + pending.length]]), f) + '</div>';
    if (!shown.length) return h + stateFrame('empty', q ? 'ไม่พบชื่อที่ค้นหา' : f === 'guest' ? 'ยังไม่มีแขกในระบบ' : f === 'pending' ? 'ไม่มีคนรอยืนยันระดับมือ' : f === 'special' ? 'ยังไม่มีใครถือบทบาทพิเศษ' : 'ยังไม่มีสมาชิก') + '</section>';
    return h + '<ul class="plist m-rows" role="list">' + shown.map(function (m) { return memberRowHtml(m, ctx); }).join('') + '</ul></section>';
  }
  function memberRowHtml(m, ctx) {
    var id = m.memberId, name = plainName(id), lv = memberLevel(m, ctx), chips = memberChips(m, ctx);
    var lvTxt = lv.pending ? 'แจ้ง ' + (lv.declared || '—') : lv.level ? 'ระดับ ' + lv.level : 'ระดับ —';
    return '<li class="prow m-row" id="mr-' + esc(id) + '"><div class="who"><span class="m-name"><b>' + esc(name) + '</b>' + (id === ctx.me ? ' <small class="muted">(คุณ)</small>' : '') +
      ' <span class="m-lv' + (lv.pending ? ' pending' : '') + '">' + esc(lvTxt) + '</span></span>' +
      (chips.length ? '<div class="meta ra-chips">' + chips.join(' ') + '</div>' : '') + '</div>' +
      '<div class="acts">' + btn('แก้ไข', 'm-edit', { cls: 'sm', key: 'medit:' + id, data: { m: id }, aria: 'แก้ไขบทบาท ประเภท และระดับมือของ ' + name }) + '</div></li>';
  }
  /** ตัวเลือกบทบาทในหน้าต่างแก้: [{ v, label, sub, disabled, why }] */
  function roleChoices(m, ctx, st) {
    var self = m.memberId === ctx.me, s = ctx.s, out = [];
    var defs = [['member', 'สมาชิก', 'ไม่มีบทบาทพิเศษ (ลงเล่นได้)'], ['organizer', 'ผู้จัด', 'จัดคู่/เรียกลงสนามของรอบนี้'], ['cashier', 'คนเก็บเงิน', 'เก็บเงินของรอบนี้และใช้ต่อรอบถัดไป'], ['admin', 'แอดมิน', 'สิทธิ์เต็ม: บทบาท ระดับมือ ผลเกม']];
    defs.forEach(function (d) {
      var v = d[0], why = '';
      if (v !== st.cur) {
        if (!ctx.full && v === 'member') why = 'ระบบรุ่นนี้ยังไม่ส่งบทบาทปัจจุบัน จึงถอนจากหน้านี้ไม่ได้';
        else if (self && !(st.cur === 'admin' && v === 'member')) why = st.cur === 'admin' ? 'ของตนเองถอนแอดมินได้อย่างเดียว' : 'เปลี่ยนบทบาทของตนเองไม่ได้';
        else if (st.lastAdmin) why = ctx.lineKnown ? 'แอดมินคนสุดท้ายที่ล็อกอิน LINE ได้ — ตั้งแอดมินคนใหม่ก่อน' : 'แอดมินคนสุดท้าย — ตั้งแอดมินคนใหม่ก่อน';
        else if ((v === 'organizer' || v === 'cashier') && !ctx.curSid) why = 'ไม่มีรอบเปิด';
        else if (v === 'cashier' && s.version == null) why = 'ยังโหลดข้อมูลรอบไม่ครบ ลองโหลดหน้าใหม่';
        else if (v === 'admin' && m.hasLine !== true) why = 'ต้องล็อกอิน LINE ได้';
      }
      out.push({ v: v, label: d[1], sub: d[2], disabled: !!why, why: why });
    });
    return out;
  }
  /** ขั้นตอนที่จะส่งตามลำดับ: [{ label, kind, run(a, cid) }] — บทบาท (ถอนเดิม → มอบใหม่) → ประเภท → ระดับมือ */
  function meditSteps(m, ctx, st, e) {
    var steps = [], s = ctx.s, curSid = ctx.curSid;
    var target = e.role || st.cur;
    // (152) ผู้จัดประจำ: ถอนก่อนเปลี่ยนบทบาท / ตั้งหลังเปลี่ยนบทบาท (ห้ามใช้ revokeRole — ไม่มี roleId)
    var sc = standingChoice(m, ctx, st, e), soStep = null;
    if (sc.show && sc.on !== sc.now) {
      soStep = { kind: 'standing', label: sc.on ? 'ตั้งเป็นผู้จัดประจำ (ทุกรอบตั้งแต่วันนี้)' : 'ถอนผู้จัดประจำ', run: function (a, cid) {
        return Promise.resolve(api.setStandingOrganizer(a, { memberId: m.memberId, standing: sc.on, expectedVersion: ctx.standingVersion, commandId: cid })).then(function (r) {
          return r && r.ok === false ? Object.assign({}, r, { message: api.standingErrorText(r), errors: [], thMsg: true }) : r;
        });
      } };
      if (!sc.on) steps.push(soStep);
    }
    if (ctx.full ? target !== st.cur : !!target && target !== 'member') {
      Object.keys(st.g).forEach(function (k) {
        if (k === target) return;
        (st.g[k] || []).forEach(function (r) {
          var when = roleWhen(r, curSid);
          steps.push({ kind: 'revoke', label: 'ถอน' + ROLE_NAME[k] + (when ? ' (' + when + ')' : ''), run: function (a, cid) { return api.revokeRole(a, { roleId: r.roleId, commandId: cid }); } });
        });
      });
      var revoked = steps.length;
      if (target === 'admin') steps.push({ kind: 'grant', label: 'มอบแอดมิน', run: function (a, cid) { return api.grantRole(a, { memberId: m.memberId, role: 'admin', commandId: cid }); } });
      else if (target === 'organizer') steps.push({ kind: 'grant', label: 'มอบผู้จัดรอบนี้', run: function (a, cid) { return api.grantRole(a, { memberId: m.memberId, role: 'organizer', sessionId: curSid, commandId: cid }); } });
      else if (target === 'cashier') steps.push({ kind: 'grant', label: 'ตั้งเป็นคนเก็บเงินของรอบ', run: function (a, cid) {
        // ถอนบทบาทเดิมก่อนอาจทำให้รุ่นข้อมูลรอบเปลี่ยน → อ่านรุ่นล่าสุดก่อนตั้ง (เซิร์ฟเวอร์ตรวจ expectedVersion)
        var vP = revoked ? api.session(a).then(function (r) { return r && r.ok && r.data && r.data.session && r.data.session.version != null ? r.data.session.version : s.version; }) : Promise.resolve(s.version);
        return vP.then(function (v) { return api.setSessionCashier(a, { sessionId: curSid, memberId: m.memberId, expectedVersion: v, commandId: cid }); });
      } });
    }
    if (soStep && sc.on) steps.push(soStep);
    var was = isGuest(m) ? 'guest' : 'member', t = e.type || was;
    if (t !== was) steps.push({ kind: 'type', label: 'เปลี่ยนเป็น' + (t === 'guest' ? 'แขก' : 'สมาชิก'), run: function (a, cid) { return api.setMemberType(a, { memberId: m.memberId, memberType: t, commandId: cid }); } });
    var p = ctx.pend[m.memberId];
    if (p && e.lv) steps.push({ kind: 'level', label: 'ยืนยันระดับ ' + e.lv, run: function (a, cid) { return api.confirmLevel(a, { memberId: m.memberId, level: e.lv, expectedVersion: p.version, commandId: cid }); } });
    return steps;
  }
  function meditMember(ctx) {
    var id = ui.medit && ui.medit.memberId;
    return id ? ctx.list.filter(function (m) { return m.memberId === id; })[0] || null : null;
  }
  function meditHtml() {
    var e = ui.medit, ctx = memberCtx(), m = meditMember(ctx);
    if (!m) return '<div class="modal-back" data-act="me-close-back"><div class="modal medit" role="dialog" aria-modal="true" aria-labelledby="me-t"><h2 id="me-t">ไม่พบสมาชิกนี้แล้ว</h2>' +
      '<p>รายชื่อเปลี่ยนจากอีกเครื่อง ระบบโหลดล่าสุดให้แล้ว</p><div class="btn-row">' + btn('ปิด', 'me-close', {}) + '</div></div></div>';
    var name = plainName(m.memberId), st = memberRole(m, ctx), lv = memberLevel(m, ctx), busy = !!ui.pending['medit:' + m.memberId];
    var choices = roleChoices(m, ctx, st), target = e.role || st.cur, steps = meditSteps(m, ctx, st, e);
    var selfDrop = m.memberId === ctx.me && st.cur === 'admin' && target !== 'admin', newAdmin = target === 'admin' && st.cur !== 'admin';
    var h = '<div class="modal-back" data-act="me-close-back"><div class="modal medit" role="dialog" aria-modal="true" aria-labelledby="me-t">' +
      '<h2 id="me-t">แก้ไข: ' + esc(name) + '</h2><div class="meta ra-chips">' + memberChips(m, ctx).join(' ') + '</div>';
    // บทบาท
    h += '<fieldset class="me-sec"><legend>บทบาท</legend>' + (st.cur ? '' : '<p class="small muted">ไม่ทราบบทบาทปัจจุบัน (เซิร์ฟเวอร์รุ่นนี้ไม่ส่ง)</p>') + '<div class="me-opts">' + choices.map(function (c) {
      var on = target === c.v, idw = 'me-why-' + c.v;
      return '<label class="me-opt' + (c.disabled ? ' off' : '') + (on ? ' on' : '') + '"><input type="radio" name="me-role" data-model="medit.role" data-fk="me-r-' + c.v + '" value="' + c.v + '"' + (on ? ' checked' : '') +
        (c.disabled || busy ? ' disabled' : '') + (c.why ? ' aria-describedby="' + idw + '"' : '') + '><span class="me-txt"><b>' + esc(c.label) + (st.cur === c.v ? ' <small class="muted">(ตอนนี้)</small>' : '') + '</b>' +
        '<small class="muted">' + esc(c.sub) + '</small>' + (c.why ? '<small class="me-why" id="' + idw + '">ทำไม่ได้: ' + esc(c.why) + '</small>' : '') + '</span></label>';
    }).join('') + '</div>';
        if (newAdmin) h += '<p class="note warn" role="note">คำเตือน: ' + esc(name) + ' จะได้สิทธิ์แอดมินเต็ม — มอบและถอนบทบาทของทุกคน (รวมของคุณ) ยืนยันระดับมือ และแก้ผลเกม • มอบให้เฉพาะคนที่ไว้ใจเท่านั้น</p>';
    if (selfDrop) h += '<p class="note warn" role="note">คำเตือน: คุณกำลังถอนแอดมินของตัวเอง • จะเสียสิทธิ์แอดมินทันทีและตั้งกลับเองไม่ได้ • ยังลงเล่นได้เหมือนสมาชิก</p>';
    h += '</fieldset>';
    // (152) ผู้จัดประจำ — ซ่อนสำหรับตนเอง; ปิดพร้อมเหตุผลสำหรับแอดมิน/คนเก็บเงิน
    var sc = standingChoice(m, ctx, st, e);
    if (sc.show) {
      h += '<fieldset class="me-sec"><legend>ผู้จัดประจำ</legend><label class="me-opt me-check' + (sc.why ? ' off' : '') + (sc.on ? ' on' : '') + '">' +
        '<input type="checkbox" data-model="medit.standing" data-fk="me-so"' + (sc.on ? ' checked' : '') + (sc.why || busy ? ' disabled' : '') + (sc.why ? ' aria-describedby="me-why-so"' : '') + '>' +
        '<span class="me-txt"><b>ผู้จัดประจำ (ทุกรอบตั้งแต่วันนี้)' + (sc.now ? ' <small class="muted">(ตอนนี้)</small>' : '') + '</b>' +
        '<small class="muted">จัดคู่/เรียกลงสนามได้ทุกรอบ รวมรอบที่สร้างทีหลัง' + (sc.now && m.standingOrganizer.fromDate ? ' • ตั้งแต่ ' + esc(dayShort.format(keyToDate(m.standingOrganizer.fromDate))) : '') + '</small>' +
        (sc.auto ? '<small class="me-why" id="me-why-so" role="status">จะถอนผู้จัดประจำด้วย (' + esc(sc.why) + ')</small>' : sc.why ? '<small class="me-why" id="me-why-so">ทำไม่ได้: ' + esc(sc.why) + '</small>' : '') +
        (sc.now && m.standingOrganizer.effective === false ? '<small class="me-why">ชนกับบทบาทอื่น ยังไม่มีผล — ถอนบทบาทอื่นหรือถอนผู้จัดประจำ</small>' : '') + '</span></label></fieldset>';
    }
    // ประเภท
    var t = e.type || (isGuest(m) ? 'guest' : 'member');
    h += '<fieldset class="me-sec"><legend>ประเภท</legend><div class="me-opts two">' + [['member', 'สมาชิกก๊วน'], ['guest', 'แขก (คนนอก)']].map(function (x) {
      return '<label class="me-opt' + (t === x[0] ? ' on' : '') + '"><input type="radio" name="me-type" data-model="medit.type" data-fk="me-t-' + x[0] + '" value="' + x[0] + '"' + (t === x[0] ? ' checked' : '') + (busy ? ' disabled' : '') +
        '><span class="me-txt"><b>' + x[1] + '</b></span></label>';
    }).join('') + '</div></fieldset>';
    // ระดับมือ
    var levels = (L.LEVELS || []).map(function (x) { return x.code || x; }), p = ctx.pend[m.memberId];
    if (p) {
      h += '<fieldset class="me-sec"><legend>ยืนยันระดับมือ</legend><p class="small muted">แจ้งระดับ ' + esc(p.declaredLevel || '—') + (p.phone ? ' • โทร ' + esc(p.phone) : '') + '</p>' +
        '<label class="field"><span>ระดับที่ยืนยัน</span><select data-model="medit.lv" data-fk="me-lv"' + (busy ? ' disabled' : '') + '>' + opt('', 'ยังไม่ยืนยันตอนนี้', !e.lv) + levels.map(function (x) { return opt(x, x, e.lv === x); }).join('') + '</select></label></fieldset>';
    } else h += '<p class="small muted me-lvline">ระดับมือ: ' + esc(lv.pending ? 'รอยืนยัน (โหลดข้อมูลการแจ้งระดับไม่ได้)' : lv.level || '—') + '</p>';
    // ขั้นตอน + ผลกลางทาง
    if (e.progress && e.progress.length) {
      h += '<ol class="me-steps" aria-label="ผลแต่ละขั้น">' + e.progress.map(function (x) {
        return '<li class="' + x.state + '">' + (x.state === 'done' ? '✓ ' : x.state === 'fail' ? '✗ ' : x.state === 'run' ? '… ' : '• ') + esc(x.label) +
          (x.state === 'fail' && x.msg ? ' — ' + esc(x.msg) : x.state === 'todo' ? ' (ยังไม่ได้ทำ)' : '') + '</li>';
      }).join('') + '</ol>';
    }
    if (steps.length) h += '<p class="small me-plan">' + (e.progress && e.progress.length ? 'กด "บันทึก" อีกครั้งเพื่อทำขั้นที่เหลือ: ' : 'จะทำตามลำดับ: ') + esc(steps.map(function (x) { return x.label; }).join(' → ')) + '</p>';
    if (e.err) h += '<p class="field-err" role="alert">' + esc(e.err) + '</p>';
    h += '<div class="btn-row">' + btn('ปิด', 'me-close', { disabled: busy }) +
      btn(busy ? 'กำลังบันทึก…' : steps.length > 1 ? 'บันทึก (' + steps.length + ' ขั้น)' : 'บันทึก', 'me-save', { cls: newAdmin || selfDrop ? 'danger' : 'primary', key: 'medit:' + m.memberId,
        disabled: !steps.length, title: steps.length ? '' : 'ยังไม่ได้เปลี่ยนอะไร' }) + '</div></div></div>';
    return h;
  }
  function closeMedit() {
    var id = ui.medit && ui.medit.memberId;
    if (id && ui.pending['medit:' + id]) return; // กำลังส่ง — ปิดไม่ได้จนกว่าจะรู้ผล
    ui.medit = null; renderModal();
    var b = id && document.querySelector('#mr-' + id + ' [data-act="m-edit"]'); if (b) b.focus({ preventScroll: true });
  }
  /**
   * บันทึกหน้าต่างแก้: ส่งทีละขั้น หยุดที่ขั้นแรกที่ไม่สำเร็จ — แสดงผลทุกขั้น (สำเร็จ / ไม่สำเร็จ + เหตุผล / ยังไม่ได้ทำ) ไม่ค้างครึ่ง ๆ โดยไม่บอก
   * ถอนแล้วแต่มอบใหม่ไม่สำเร็จ = บอกชัดว่าตอนนี้เป็น "สมาชิก" แล้ว กด "บันทึก" อีกครั้งเพื่อทำขั้นที่เหลือ (ขั้นที่คำนวณใหม่จากข้อมูลล่าสุด)
   * กดซ้ำระหว่างส่ง = ไม่ส่งซ้ำ (key ต่อสมาชิก); เน็ตหลุด/หมดเวลา = adapter ใช้ commandId เดิมเมื่อกดใหม่ เซิร์ฟเวอร์บันทึกครั้งเดียว
   */
  function meditSave() {
    var e = ui.medit; if (!e) return;
    var ctx = memberCtx(), m = meditMember(ctx); if (!m) return;
    var st = memberRole(m, ctx), steps = meditSteps(m, ctx, st, e); if (!steps.length) return;
    var name = plainName(m.memberId), target = e.role || st.cur, selfDrop = m.memberId === ctx.me && st.cur === 'admin' && target !== 'admin';
    var roleChanged = steps.some(function (x) { return x.kind === 'revoke' || x.kind === 'grant'; });
    e.err = ''; e.progress = steps.map(function (x) { return { label: x.label, kind: x.kind, state: 'todo' }; });
    act('medit:' + m.memberId, function (a, rid) {
      var i = 0;
      function next(last) {
        if (i >= steps.length) return last || { ok: true, data: {} };
        var k = i; i += 1;
        e.progress[k].state = 'run'; renderModal();
        return Promise.resolve(steps[k].run(a, rid + '-' + k)).then(roleRes).then(function (res) {
          if (res && res.ok) { e.progress[k].state = 'done'; return next(res); }
          e.progress[k].state = 'fail'; e.progress[k].msg = res ? (res.message || api.describeError(res)) : 'ไม่ได้รับคำตอบ';
          return res || { ok: false, code: 'BAD_RESPONSE', message: 'ไม่ได้รับคำตอบ' };
        });
      }
      return next(null);
    }, 'บันทึกของ ' + name + ' แล้ว', function () {
      ui.medit = null;
      ui.roleNote = 'บันทึกของ ' + name + ' แล้ว: ' + steps.map(function (x) { return x.label; }).join(' → ') + (roleChanged ? ' • แจ้ง ' + name + ' ให้ปิดแอปแล้วเปิดใหม่ จึงจะเห็นเมนูตามบทบาทใหม่' : '');
      if (selfDrop) { ui.roleNote = ''; go('program'); } // หมดสิทธิ์หน้านี้แล้ว
    }, function (res) {
      var p = e.progress || [], done = p.filter(function (x) { return x.state === 'done'; });
      var revokedOnly = done.some(function (x) { return x.kind === 'revoke'; }) && p.some(function (x) { return x.kind === 'grant' && x.state !== 'done'; });
      var unsure = res && (res.code === 'NETWORK' || res.code === 'TIMEOUT');
      e.err = (done.length ? 'ทำสำเร็จ ' + done.length + ' จาก ' + p.length + ' ขั้น • ' : 'ยังไม่ได้เปลี่ยนอะไร • ') +
        (revokedOnly ? 'ถอนบทบาทเดิมแล้ว แต่ยังมอบบทบาทใหม่ไม่สำเร็จ — ตอนนี้ ' + name + ' เป็นสมาชิก (ไม่มีบทบาทพิเศษ) • ' : '') +
        (unsure ? 'ไม่แน่ใจว่าขั้นล่าสุดบันทึกแล้วหรือยัง กด "บันทึก" อีกครั้งได้ ระบบไม่บันทึกซ้ำ' : 'แก้ตามเหตุผลแล้วกด "บันทึก" อีกครั้งเพื่อทำขั้นที่เหลือ');
      if (!unsure) setTimeout(function () { load({ silent: true }); }, 0); // ได้คำตอบแน่นอน → โหลดบทบาทล่าสุด หน้าต่างคำนวณขั้นที่เหลือใหม่
      return true;
    });
  }
  function pageMembers() {
    var d = ui.page.members; if (!d) return stateFrame('empty');
    var back = '<a class="back-link" href="#/settings">' + icon('M15 5l-7 7 7 7', 'ico') + '<span>ตั้งค่า</span></a>';
    // R3-AH: แอดมิน = รายชื่อเดียว (บทบาท + ประเภท + ยืนยันระดับในหน้าต่าง "แก้ไข") + การ์ดคนเก็บเงินของรอบ; ผู้จัด = ยืนยันระดับมืออย่างเดียว (ไม่เห็นปุ่มบทบาท)
    // R4-B (137): ?view=levels = รายการรอยืนยันระดับมือ (ชื่อ + ระดับที่สมัคร + ยืนยัน / แก้ไข) — ผู้จัดเห็นหน้านี้เสมอ
    if (isAdmin() && ui.mview !== 'levels') return back + memberListCard() + cashierAdminCard();
    return back + levelQueueCard(d) + confirmedLevelsCard(d);
  }
  /** ตัวอักษรแรกของชื่อเล่นสำหรับวงกลมรูปโปรไฟล์ (ข้ามสระหน้า เ แ โ ใ ไ) */
  function initialOf(name) { var s = String(name || '').trim().replace(/^[เแโใไ]+/, ''); return s ? Array.from(s)[0] : '?'; }
  /**
   * R4-B (137): รายการรอยืนยันระดับมือ — แถวละ ชื่อเล่น + ป้ายระดับที่สมัคร + "ยืนยัน" (ใช้ระดับที่แสดงทันที) / "แก้ไข" (เลือกระดับอื่นแล้วยืนยัน)
   * ใช้ confirmLevel เดิม (expectedVersion = รุ่นของแถวสมาชิก) • กดซ้ำ = act() ไม่ส่งซ้ำ • สำเร็จ = แถวเลื่อนออก + toast แล้วโหลดรายการใหม่
   * ไม่แสดงรหัสภายใน (M0xx) — ชื่อซ้ำแยกด้วยวันที่สมัคร
   */
  function levelQueueCard(d) {
    var list = d.members || [], left = list.filter(function (m) { return !ui.lvGone[m.memberId]; }).length;
    var h = '<section class="card lvq" aria-labelledby="lvq-t">' + cardHead('lvq-t', ROUTES.members.icon, 'รอยืนยันระดับมือ', '<span class="lvq-count' + (left ? '' : ' zero') + '" aria-label="' + left + ' คน">' + left + '</span>') +
      '';
    if (!list.length) return h + '<div class="lvq-done" role="status"><span class="lvq-done-ico" aria-hidden="true">' + icon(ICON.check, 'ico') + '</span><b>ยืนยันครบทุกคนแล้ว</b></div></section>';
    var levels = [].concat.apply([], LV_GROUPS.map(function (g) { return g[1]; })).filter(function (c) { return L.LEVELS.indexOf(c) !== -1; });
    return h + '<ul class="lvq-list" role="list">' + list.map(function (m) {
      var id = m.memberId, busy = !!ui.pending['lv:' + id], gone = !!ui.lvGone[id], ed = ui.lvEdit && ui.lvEdit.id === id ? ui.lvEdit : null, dec = m.declaredLevel || '';
      var r = '<li class="lvq-row' + (gone ? ' out' : '') + (ed ? ' editing' : '') + '" id="lq-' + esc(id) + '"' + (gone ? ' aria-hidden="true"' : '') + '>' +
        '<div class="lvq-main"><span class="lvq-av" aria-hidden="true">' + esc(initialOf(m.nickname)) + '</span><div class="lvq-who"><b>' + esc(m.nickname) + '</b>' +
        '<span class="small muted">สมัคร ' + esc(dayShort.format(new Date(m.createdAt))) + (m.phone ? ' • โทร ' + esc(m.phone) : '') + '</span></div>' +
        '<span class="lvq-dec"><span class="small muted">แจ้งระดับ</span>' + lv(dec) + '</span></div>';
      if (!ed) {
        r += '<div class="lvq-acts">' + btn(icon(ICON.edit) + '<span>แก้ไข</span>', 'lv-edit', { html: true, cls: 'ghost', key: 'lv-edit:' + id, disabled: busy || gone, data: { id: id }, aria: 'แก้ไขระดับของ ' + m.nickname }) +
          btn(icon(ICON.check) + '<span>ยืนยัน ' + esc(dec || '') + '</span>', 'lv-quick', { html: true, cls: 'primary', key: 'lv:' + id, disabled: !dec || gone, data: { id: id }, aria: 'ยืนยันระดับ ' + dec + ' ให้ ' + m.nickname,
            title: dec ? '' : 'ไม่มีระดับที่แจ้ง กด "แก้ไข" เพื่อเลือก' }) + '</div>';
      } else {
        r += '<div class="lvq-pick" role="group" aria-label="เลือกระดับมือของ ' + esc(m.nickname) + '">' + levels.map(function (c) {
          return '<button type="button" class="lvq-chip" data-act="lv-chip" data-id="' + esc(id) + '" data-v="' + esc(c) + '" data-fk="lvc-' + esc(c) + '" aria-pressed="' + (ed.pick === c) + '"' + (busy ? ' disabled' : '') + '>' + lv(c) +
            (c === dec ? '<small>ที่แจ้ง</small>' : '') + '</button>';
        }).join('') + '</div><div class="lvq-acts">' + btn('ยกเลิก', 'lv-edit-cancel', { cls: 'ghost', disabled: busy }) +
          btn(icon(ICON.check) + '<span>ยืนยันระดับ ' + esc(ed.pick || '') + '</span>', 'lv-edit-ok', { html: true, cls: 'primary', key: 'lv:' + id, disabled: !ed.pick, data: { id: id } }) + '</div>';
      }
      return r + '</li>';
    }).join('') + '</ul></section>';
  }
  /**
   * R4-D (146): สมาชิกที่ยืนยันระดับแล้ว — ผู้จัด/แอดมินแก้ระดับได้ทุกเมื่อ (confirmLevel เดิม: ระดับเดิม = ไม่เปลี่ยน, ระดับใหม่ = อัปเดต)
   * ข้อมูล pendingLevels{includeConfirmed:true}.confirmed (ไม่มีเบอร์) • เซิร์ฟเวอร์รุ่นที่ยังไม่ส่งช่องนี้ = ไม่แสดงส่วนนี้
   */
  function confirmedLevelsCard(d) {
    // ขอรายชื่อเมื่อกด "แสดงรายชื่อ" (1 คำขอเพิ่ม) — เปิดหน้ายืนยันระดับยังใช้ผล boot/prefetch เดิม 0 คำขอเพิ่ม (QA15P-1/3)
    if (!Array.isArray(d.confirmed)) {
      if (!Array.isArray(d.members)) return '';
      return '<section class="card lvconf" aria-labelledby="lvc-t">' + cardHead('lvc-t', 'users', 'ยืนยันแล้ว', btn(ui.lvShowConfirmed === 'loading' ? 'กำลังโหลด…' : ui.lvShowConfirmed ? 'ลองอีกครั้ง' : 'แสดงรายชื่อ', 'lvc-show', { cls: 'sm', disabled: ui.lvShowConfirmed === 'loading' })) +
        (ui.lvShowConfirmed === true ? '<p class="note err" role="alert">โหลดรายชื่อที่ยืนยันแล้วไม่ได้</p>' : '') + '</section>';
    }
    var q = ui.lvQ.trim().toLowerCase(), all = d.confirmed;
    var list = all.filter(function (m) { return !q || String(m.nickname || '').toLowerCase().indexOf(q) !== -1; });
    var levels = [].concat.apply([], LV_GROUPS.map(function (g) { return g[1]; })).filter(function (c) { return L.LEVELS.indexOf(c) !== -1; });
    var h = '<section class="card lvconf" aria-labelledby="lvc-t">' + cardHead('lvc-t', 'users', 'ยืนยันแล้ว', '<span class="lvq-count zero" aria-label="' + all.length + ' คน">' + all.length + '</span>') +
      '<label class="sr-only" for="lvc-q">ค้นหาชื่อ</label><input id="lvc-q" type="search" placeholder="ค้นหาชื่อ" data-model="lvq" data-fk="lvcq" value="' + esc(ui.lvQ) + '">';
    if (!list.length) return h + '<p class="muted">' + (all.length ? 'ไม่พบชื่อนี้' : 'ยังไม่มีสมาชิกที่ยืนยันระดับ') + '</p></section>';
    return h + '<ul class="lvq-list" role="list">' + list.map(function (m) {
      var id = m.memberId, busy = !!ui.pending['lvc:' + id], cur = m.verifiedLevel || '', ed = ui.lvEdit && ui.lvEdit.id === id && ui.lvEdit.confirmed ? ui.lvEdit : null;
      var r = '<li class="lvc-row' + (ed ? ' editing' : '') + '" id="lc-' + esc(id) + '"><div class="lvq-main"><span class="lvq-av" aria-hidden="true">' + esc(initialOf(m.nickname)) + '</span>' +
        '<div class="lvq-who"><b>' + esc(m.nickname) + '</b>' + (m.memberType === 'guest' ? '<span>' + GUEST_TAG + '</span>' : '') + '</div><span class="lvq-dec">' + (cur ? lv(cur) : badge('ไม่มีระดับ', 'b-muted')) + '</span></div>';
      if (!ed) {
        r += '<div class="lvq-acts">' + btn(icon(ICON.edit) + '<span>แก้ไขระดับ</span>', 'lvc-edit', { html: true, cls: 'ghost', key: 'lvc-edit:' + id, disabled: busy, data: { id: id }, aria: 'แก้ไขระดับของ ' + m.nickname }) + '</div>';
      } else {
        r += '<div class="lvq-pick" role="group" aria-label="เลือกระดับมือของ ' + esc(m.nickname) + '">' + levels.map(function (c) {
          return '<button type="button" class="lvq-chip" data-act="lv-chip" data-id="' + esc(id) + '" data-v="' + esc(c) + '" data-fk="lvcc-' + esc(c) + '" aria-pressed="' + (ed.pick === c) + '"' + (busy ? ' disabled' : '') + '>' + lv(c) +
            (c === cur ? '<small>ปัจจุบัน</small>' : '') + '</button>';
        }).join('') + '</div><div class="lvq-acts">' + btn('ยกเลิก', 'lvc-cancel', { cls: 'ghost', disabled: busy }) +
          btn(icon(ICON.check) + '<span>ยืนยันระดับ ' + esc(ed.pick || '') + '</span>', 'lvc-ok', { html: true, cls: 'primary', key: 'lvc:' + id, disabled: !ed.pick || ed.pick === cur, data: { id: id } }) + '</div>';
      }
      return r + '</li>';
    }).join('') + '</ul></section>';
  }
  /** R4-C: คำขอไม่ได้รออนุมัติแล้ว/หมดอายุ/ไม่พบ → แสดงข้อความแล้วโหลดรายการล่าสุด */
  function mrReloadOnClosed(res) {
    if (res && /^(REQUEST_NOT_PENDING|REQUEST_EXPIRED|REQUEST_NOT_FOUND|STALE_QUEUE|QUEUE_FULL)$/.test(res.code)) { if (ui.mra) ui.mra = null; setTimeout(function () { load({ silent: true }); }, 0); }
    return false;
  }
  /** ยืนยันระดับของแถวหนึ่ง (ปุ่ม "ยืนยัน" หรือหลังเลือกใน "แก้ไข") */
  function confirmLevelRow(id, level) {
    var m = ((ui.page.members && ui.page.members.members) || []).filter(function (x) { return x.memberId === id; })[0];
    if (!m || !level || ui.lvGone[id]) return;
    act('lv:' + id, function (a, rid) { return api.confirmLevel(a, { memberId: id, level: level, expectedVersion: m.version, commandId: rid }); },
      'ยืนยันระดับ ' + level + ' ให้ ' + m.nickname, function () {
        ui.lvGone[id] = true; if (ui.lvEdit && ui.lvEdit.id === id) ui.lvEdit = null;
        render(); // แถวเลื่อนออก (แอนิเมชัน) ระหว่างโหลดรายการใหม่
        var nx = document.querySelector('.lvq-row:not(.out) [data-act="lv-quick"]'); if (nx) nx.focus({ preventScroll: true });
      }, function (res) {
        // ถูกยืนยัน/แก้จากอีกเครื่อง = STALE_VERSION (confirmLevel จริงไม่มีรหัส "ยืนยันแล้ว" — act โหลดให้เอง); ไม่พบแล้ว → โหลดรายการล่าสุด
        if (res && res.code === 'MEMBER_NOT_FOUND') setTimeout(function () { load({ silent: true }); }, 0);
        return false;
      });
  }

  // ======================================================================
  // R4-B (136): หน้าตั้งค่า — แก้ชื่อเล่น/เบอร์ของตนเอง + ทางเข้าเครื่องมือผู้จัด/แอดมิน
  // ======================================================================
  /** ฟอร์มเริ่มจาก myProfile; ข้อมูลเปลี่ยนจากเซิร์ฟเวอร์ (รุ่นใหม่) และยังไม่ได้แก้ในฟอร์ม → ตามค่าล่าสุด */
  function syncProf(d) {
    var f = ui.prof, base = { nickname: d.nickname || '', phone: d.phone || '', version: d.version, contactVersion: d.contactVersion };
    var dirty = f && f.memberId === d.memberId && (f.nickname !== f.base.nickname || f.phone !== f.base.phone);
    if (!f || f.memberId !== d.memberId || (!dirty && (f.base.version !== d.version || f.base.contactVersion !== d.contactVersion || f.base.nickname !== base.nickname || f.base.phone !== base.phone))) {
      ui.prof = { memberId: d.memberId, nickname: base.nickname, phone: base.phone, base: base, errors: {}, dup: null, stale: f && f.stale };
    } else f.base = base; // แก้อยู่ = คงค่าที่พิมพ์ แต่ใช้รุ่นล่าสุดตอนส่ง
    return ui.prof;
  }
  function profDirty(f) { return !!f && (f.nickname.trim() !== f.base.nickname || normPhone(f.phone) !== f.base.phone); }
  function pageSettings() {
    var d = ui.page.profile;
    if (!d || !d.memberId) return stateFrame('empty', 'ยังโหลดข้อมูลของคุณไม่ได้ ลองเปิดหน้านี้ใหม่');
    var f = syncProf(d), e = f.errors || {}, guest = d.memberType === 'guest';
    var lvlTxt = d.levelStatus === 'confirmed' && d.verifiedLevel ? lv(d.verifiedLevel) : badge('รอยืนยันระดับ', 'b-warn');
    function err(k) { return e[k] ? '<span class="field-err" role="alert">' + esc(e[k]) + '</span>' : ''; }
    var h = '<section class="card set-hero"><span class="sh-av" aria-hidden="true">' + esc(initialOf(d.nickname)) + '</span><div class="sh-who"><h2>' + esc(d.nickname) + '</h2>' +
      '<div class="sh-tags">' + lvlTxt + badge(guest ? 'แขก' : ROLE_LABEL[ui.role] || 'สมาชิก', guest ? 'b-guest' : 'b-ok') + '</div></div></section>';
    // ข้อมูลของฉัน
    h += '<section class="card set-prof" aria-labelledby="sp-t">' + cardHead('sp-t', 'user', 'ข้อมูลของฉัน');
    if (guest) {
      h += '<p class="note">แขกแก้ข้อมูลเองไม่ได้ ติดต่อแอดมิน</p><dl class="kv"><dt>ชื่อเล่น</dt><dd>' + esc(d.nickname) + '</dd><dt>เบอร์</dt><dd>' + esc(d.phone || '—') + '</dd></dl></section>';
    } else {
      var dirty = profDirty(f), busy = !!ui.pending['prof'];
      if (f.stale) h += '<p class="note wait" role="status">' + esc(f.stale) + '</p>';
      h += '<label class="field"><span>ชื่อเล่น</span><input type="text" maxlength="30" autocomplete="nickname" data-model="prof.nickname" data-fk="prof-nick" value="' + esc(f.nickname) + '"' +
          (f.dup ? ' aria-describedby="prof-dup" aria-invalid="true"' : '') + (busy ? ' disabled' : '') + '>' +
          err('nickname') + '</label>' +
        // ชื่อซ้ำ = เตือน (ไม่ห้าม) แบบเดียวกับตอนสมัคร — แก้ชื่อแล้วกดบันทึกใหม่ หรือ "ใช้ชื่อนี้ต่อ"
        (f.dup ? '<div class="dup-warn" id="prof-dup" role="alert"><p>' + esc(f.dup.message) + '</p><div class="btn-row">' +
          btn('ใช้ชื่อนี้ต่อ', 'prof-dup-ok', { cls: 'sm', key: 'prof', aria: 'ใช้ชื่อเล่น ' + f.nickname.trim() + ' ต่อ แม้ซ้ำกับสมาชิกคนอื่น' }) +
          '<span class="small muted">หรือแก้ชื่อในช่องด้านบนแล้วกด "บันทึก"</span></div></div>' : '') +
        '<label class="field"><span>เบอร์มือถือ</span><input type="tel" inputmode="tel" maxlength="16" autocomplete="tel" placeholder="06 / 08 / 09 ตามด้วย 8 หลัก" data-model="prof.phone" data-fk="prof-phone" value="' + esc(f.phone) + '"' + (busy ? ' disabled' : '') + '>' +
          '<small class="muted">10 หลัก ขึ้นต้นด้วย 06, 08 หรือ 09</small>' + err('phone') + '</label>' +
        '<div class="btn-row set-acts">' + (dirty ? btn('ยกเลิกที่แก้', 'prof-reset', { cls: 'ghost', disabled: busy }) : '') +
          btn(icon(ICON.save) + '<span>บันทึก</span>', 'prof-save', { html: true, cls: 'primary', key: 'prof', disabled: !dirty, title: dirty ? '' : 'ยังไม่ได้แก้อะไร' }) + '</div></section>';
    }
    // R4-D (145): เงื่อนไขการเล่นของฉัน (ย้ายมาจากหน้าคะแนน — ปุ่ม/คำสั่ง/ฟอร์มเดิม prefsView + savePrefs; เซิร์ฟเวอร์ตรวจสิทธิ์ซ้ำ)
    var mineForm = ui.prefsForm && ui.prefsForm.memberId === d.memberId && ui.prefsLoadedFor === d.memberId;
    h += '<section class="card set-prefs" aria-labelledby="mp-t">' + cardHead('mp-t', 'sliders', 'เงื่อนไขการเล่นของฉัน', mineForm ? '' : btn('แก้ไขเงื่อนไขการเล่น', 'my-prefs', { cls: 'sm', key: 'my-prefs', busyText: 'กำลังโหลด…' })) +
      (mineForm ? prefsEditor(ui.prefsForm) : '') + '</section>';
    // เครื่องมือผู้จัด/แอดมิน (ทางเข้าหน้าเดิม — ไม่สร้างหน้าใหม่ซ้ำ)
    if (can('level.confirm') || isAdmin()) {
      var n = pendingCount(), tiles = '';
      if (can('level.confirm')) tiles += '<a class="set-tile" href="#/members?view=levels"><span class="st-ico" aria-hidden="true">' + icon(ROUTES.members.icon, 'ico') + '</span>' +
        '<span class="st-txt"><b>ยืนยันระดับมือ</b><small>' + (n ? 'มี ' + n + ' คนรอยืนยัน' : 'ไม่มีคนรอยืนยันตอนนี้') + '</small></span>' +
        (n ? '<span class="st-count" aria-hidden="true">' + n + '</span>' : '') + '<span class="st-go" aria-hidden="true">' + icon('M9 5l7 7-7 7', 'ico') + '</span></a>';
      if (isAdmin()) tiles += '<a class="set-tile" href="#/members"><span class="st-ico gold" aria-hidden="true">' + icon(HICON.shield, 'ico') + '</span>' +
        '<span class="st-txt"><b>ระดับมือ / บทบาท</b></span><span class="st-go" aria-hidden="true">' + icon('M9 5l7 7-7 7', 'ico') + '</span></a>';
      h += '<section class="card set-tools" aria-labelledby="st-t">' + cardHead('st-t', 'shield', isAdmin() ? 'เครื่องมือแอดมิน' : 'เครื่องมือผู้จัด') + '<div class="set-tiles">' + tiles + '</div></section>';
    }
    return h;
  }
  /** บันทึกชื่อ/เบอร์ (ส่งเฉพาะช่องที่เปลี่ยน) — ชื่อซ้ำ = กล่องเตือน + "ใช้ชื่อนี้ต่อ" (confirmDuplicateName เฉพาะชื่อที่ถูกเตือน) */
  function saveProfile(confirmDup) {
    var f = ui.prof, d = ui.page.profile; if (!f || !d) return;
    var e = {}, nick = f.nickname.trim(), ph = normPhone(f.phone);
    var nickCh = nick !== f.base.nickname, phCh = ph !== f.base.phone;
    if (nickCh && !nick) e.nickname = 'กรอกชื่อเล่น';
    else if (nickCh && nick.length > 30) e.nickname = 'ชื่อเล่นไม่เกิน 30 ตัวอักษร';
    // เบอร์: แบบเดียวกับฟอร์มสมัคร (ลบเบอร์ไม่ได้ — ห้ามส่งค่าว่าง)
    if (phCh && !ph) e.phone = 'กรุณากรอกเบอร์มือถือ (ลบเบอร์ไม่ได้)';
    else if (phCh && !/^0[689]\d{8}$/.test(ph)) e.phone = 'เบอร์มือถือต้องเป็นเบอร์ไทย 10 หลัก ขึ้นต้นด้วย 06, 08 หรือ 09';
    f.errors = e;
    if (Object.keys(e).length) { render(); var x = document.querySelector('.set-prof .field-err'); if (x) x.scrollIntoView({ block: 'center' }); return; }
    if (!nickCh && !phCh) { toast('ยังไม่ได้แก้อะไร'); return; }
    var confirm = confirmDup === true && !!f.dup && normNick(nick) === f.dup.name, sentName = normNick(nick);
    f.stale = '';
    act('prof', function (a, rid) {
      var p = { expectedVersion: f.base.version, commandId: rid };
      if (f.base.contactVersion != null) p.expectedContactVersion = f.base.contactVersion;
      if (nickCh) p.nickname = nick;
      if (phCh) p.phone = ph;
      if (confirm) p.confirmDuplicateName = true;
      // ข้อความไทยของงานแก้โปรไฟล์ (ไม่มีรหัสภายใน) — เก็บรายการช่องที่ผิดไว้แสดงใต้ช่อง
      return Promise.resolve(api.updateMyProfile(a, p)).then(function (r) { return r && !r.ok ? Object.assign({}, r, { message: api.profileErrorText(r), rawErrors: r.errors || [], errors: [] }) : r; });
    }, function (r) {
      var x = r.data || {};
      return x.nicknameChanged && x.phoneChanged ? 'เปลี่ยนชื่อเล่นและเบอร์แล้ว' : x.nicknameChanged ? 'เปลี่ยนชื่อเล่นเป็น ' + (x.nickname || nick) + ' แล้ว' : 'เปลี่ยนเบอร์แล้ว';
    }, function (r) {
      var x = r.data || {};
      // ใช้รุ่นใหม่ต่อทันที (หน้าโหลดใหม่ตามมา) — ฟอร์มกลับเป็นค่าที่บันทึกแล้ว
      ui.prof = { memberId: f.memberId, nickname: x.nickname || (nickCh ? nick : f.base.nickname), phone: phCh ? ph : f.base.phone, errors: {}, dup: null, stale: '',
        base: { nickname: x.nickname || (nickCh ? nick : f.base.nickname), phone: phCh ? ph : f.base.phone, version: x.version != null ? x.version : f.base.version, contactVersion: x.contactVersion != null ? x.contactVersion : f.base.contactVersion } };
    }, function (res) {
      if (res.code === 'DUPLICATE_NICKNAME') {
        f.dup = { name: sentName, message: res.message };
        setTimeout(function () { var w = document.getElementById('prof-dup'); if (w) w.scrollIntoView({ block: 'center' }); }, 0);
        return true;
      }
      if (res.code === 'BAD_PROFILE') {
        (res.rawErrors || []).forEach(function (x) { if (x && (x.field === 'nickname' || x.field === 'phone')) f.errors[x.field] = api.profileErrorText({ code: x.code, message: x.message }); });
        if (!Object.keys(f.errors).length) f.errors.nickname = res.message;
        return true;
      }
      if (res.code === 'STALE_VERSION' || res.code === 'VERSION_REQUIRED') {
        // ข้อมูลถูกแก้จากอีกเครื่อง → โหลดค่าล่าสุด (ฟอร์มกลับเป็นค่าจากเซิร์ฟเวอร์) แล้วให้ผู้ใช้ตรวจ
        ui.prof = { memberId: null, stale: res.message };
        setTimeout(function () { load({ silent: true }); }, 0);
        return true;
      }
      if (res.code === 'GUEST_PROFILE_LOCKED') { setTimeout(function () { load({ silent: true }); }, 0); return false; }
      return false;
    });
  }

  // ======================================================================
  // สมัครสมาชิก (ฟอร์ม LIFF จำลอง) — R3-C
  // ======================================================================
  /** myProfile.bills (ของตนเองเท่านั้น): ยอดค้าง / ยอดที่คนเก็บเงินจะโอนคืน (R3-I, R3-J) */
  function myMoney(m) {
    if (!m) return '';
    var parts = [];
    if (m.outstandingSatang > 0) parts.push('ยอดค้าง ' + baht(m.outstandingSatang) + ' (ดูที่หน้าค่าใช้จ่าย)');
    if (m.refundDueSatang > 0) parts.push('คนเก็บเงินจะโอนคืน ' + baht(m.refundDueSatang));
    return '<dt>ค่าใช้จ่าย</dt><dd>' + (parts.length ? parts.join('<br>') : 'ไม่มียอดค้าง') + '</dd>';
  }
  function pageRegister() {
    var d = ui.page.register;
    if (d && d.memberId) {
      return '<section class="card">' + cardHead('', 'user', 'ข้อมูลสมาชิกของฉัน') + '<dl class="kv"><dt>ชื่อเล่น</dt><dd>' + esc(d.nickname) + '</dd><dt>ระดับที่แจ้ง</dt><dd>' + esc(d.declaredLevel || '—') + '</dd>' +
        '<dt>ระดับที่ใช้จัดคู่</dt><dd>' + (d.levelStatus === 'confirmed' ? esc(d.verifiedLevel) : badge('รอผู้จัด/แอดมินยืนยัน', 'b-warn')) + '</dd>' +
        '<dt>เพศ</dt><dd>' + esc({ M: 'ชาย', F: 'หญิง' }[d.mixedType] || 'ไม่ระบุ') + '</dd><dt>เบอร์</dt><dd>' + esc(d.phone || '—') + '</dd>' +
        myMoney(d.bills) + '</dl></section>';
    }
    if (ui.role !== 'newcomer') return stateFrame('empty', LIVE ? 'คุณเป็นสมาชิกแล้ว ไม่ต้องสมัครซ้ำ' : 'สลับเป็น "ผู้ใช้ LINE ใหม่" ในแถบทดสอบเพื่อดูฟอร์มสมัคร');
    var f = ui.reg, e = f.errors || {};
    function err(k) { return e[k] ? '<span class="field-err" role="alert">' + esc(e[k]) + '</span>' : ''; }
    var lv = (L.LEVELS || []).map(function (x) { return x.code || x; });
    return '<section class="card reg">' + cardHead('', 'user', 'สมัครสมาชิกก๊วน') + ''+
      // R3-AD: สมัครเป็นแขก (คนนอกที่มาเล่นเป็นครั้งคราว) — คิดเงินและเห็นข้อมูลเหมือนสมาชิก ยังต้องกรอกเบอร์
      '<fieldset class="field reg-type"><legend>สมัครเป็น</legend><div class="row">' + [['member', 'สมาชิกก๊วน'], ['guest', 'มาเป็นแขก']].map(function (x) {
        return '<label class="radio"><input type="radio" name="reg-t" data-model="reg.memberType" value="' + x[0] + '"' + ((f.memberType || 'member') === x[0] ? ' checked' : '') + '> ' + x[1] + '</label>';
      }).join('') + '</div></fieldset>' +
      '<label class="field"><span>ชื่อเล่น *</span><input type="text" maxlength="20" autocomplete="nickname" data-model="reg.nickname" value="' + esc(f.nickname) + '"' +
        (f.dup ? ' aria-describedby="reg-dup" aria-invalid="true"' : '') + '>' + err('nickname') + '</label>' +
      // R3-Z: ชื่อเล่นซ้ำ = เตือน (ไม่ห้าม) — แก้ชื่อแล้วกดสมัครใหม่ หรือ "ใช้ชื่อนี้ต่อ"; ไม่บอกข้อมูลของสมาชิกที่ชื่อซ้ำ
      (f.dup ? '<div class="dup-warn" id="reg-dup" role="alert"><p>' + esc(f.dup.message) + '</p><div class="btn-row">' +
        btn('ใช้ชื่อนี้ต่อ', 'register-dup-ok', { cls: 'sm', key: 'register', aria: 'ใช้ชื่อเล่น ' + f.nickname.trim() + ' ต่อ แม้ซ้ำกับสมาชิกคนอื่น' }) +
        '<span class="small muted">หรือแก้ชื่อในช่องด้านบนแล้วกด "สมัครสมาชิก"</span></div></div>' : '') +
      '<label class="field"><span>ระดับมือที่คิดว่าตัวเองเป็น *</span><select data-model="reg.declaredLevel">' + opt('', 'เลือกระดับ', !f.declaredLevel) + lv.map(function (x) { return opt(x, x, f.declaredLevel === x); }).join('') + '</select>' + err('declaredLevel') + '</label>' +
      '<fieldset class="field"><legend>เพศ (ใช้จัดหญิงคู่ / ชายคู่ / คู่ผสม)</legend><div class="row">' + [['M', 'ชาย'], ['F', 'หญิง'], ['', 'ไม่ระบุ']].map(function (x) {
        return '<label class="radio"><input type="radio" name="reg-g" data-model="reg.mixedType" value="' + x[0] + '"' + (f.mixedType === x[0] ? ' checked' : '') + '> ' + x[1] + '</label>';
      }).join('') + '</div>' + err('mixedType') + '</fieldset>' +
      '<label class="field"><span>เบอร์มือถือ (เบอร์ไทย) *</span><input type="tel" inputmode="tel" maxlength="16" autocomplete="tel" placeholder="06 / 08 / 09 ตามด้วย 8 หลัก" data-model="reg.phone" value="' + esc(f.phone) + '">' +
        '<small class="muted">10 หลัก ขึ้นต้นด้วย 06, 08 หรือ 09</small>' + err('phone') + '</label>' +
      '<p class="small muted">* จำเป็นต้องกรอก</p>' +
      '<div class="btn-row">' + btn('สมัครสมาชิก', 'register', { cls: 'primary', key: 'register' }) + '</div></section>';
  }

  // ======================================================================
  // เหตุการณ์
  // ======================================================================
  // ======================================================================
  // R4) Home + ประลองยุทธ (แผน docs/r4-event-plan.md ข้อ 1B — หน้าจอร่างด้วยข้อมูลสมมติ)
  //  ต้นแบบ: MOCK.eventServer (หน่วยความจำ) • หน้าเว็บจริง: api.homeView/eventView/คำสั่ง (ยังไม่มี = "ยังไม่เชื่อมเซิร์ฟเวอร์")
  //  ปุ่มผู้จัด/แอดมินซ่อนตามแฟล็ก permissions ที่เซิร์ฟเวอร์ส่งมา (ซ่อนปุ่มเท่านั้น เซิร์ฟเวอร์ตรวจซ้ำทุกคำสั่ง)
  // ======================================================================
  var ENTRY_LABEL = { awaiting_partner: ['รอคู่หูยืนยัน', 'b-warn'], awaiting_approval: ['รอผู้จัดอนุมัติ', 'b-reserved'], approved: ['อนุมัติแล้ว', 'b-ok'], rejected: ['ไม่อนุมัติ', 'b-muted'],
    declined: ['คู่หูปฏิเสธ', 'b-muted'], withdrawn: ['ถอนคำเชิญแล้ว', 'b-muted'], expired: ['หมดอายุ', 'b-muted'], superseded: ['ปิดแล้ว (มีทีมอื่น)', 'b-muted'], review: ['รอผู้จัดพิจารณา', 'b-warn'] };
  var ENTRY_ACTIVE = { awaiting_partner: 1, awaiting_approval: 1, approved: 1, review: 1 };
  var FX_LABEL = { pending: ['รอแข่ง', 'b-muted'], waiting: ['รอผล', 'b-muted'], in_program: ['อยู่ใน Program', 'b-play'], played: ['แข่งแล้ว', 'b-ok'], bye: ['BYE', 'b-muted'],
    review: ['รอผู้จัดพิจารณา', 'b-warn'], void: ['ยกเลิก', 'b-muted'], draft: ['ร่าง', 'b-muted'], walkover: ['ชนะผ่าน', 'b-muted'] };
  var LV_GROUPS = [['P', ['P+', 'P', 'P-']], ['S', ['S+', 'S', 'S-']], ['N', ['N+', 'N', 'N-']], ['BG', ['BG+', 'BG', 'BG-']]];
  var TROPHY = 'M8 4h8v5a4 4 0 0 1-8 0zM8 6H5a3 3 0 0 0 3 4M16 6h3a3 3 0 0 1-3 4M12 13v3M9 20h6M10 16h4v4h-4z';
  var PIN = 'M9 4h6l-1 6 3 3v1H7v-1l3-3zM12 14v6';
  function lvVal(c) { var i = L.LEVELS.indexOf(c); return i < 0 ? 0 : 12 - i; }
  function koRoundLabel(round, maxRound) { var left = Math.pow(2, maxRound - round + 1); return left === 2 ? 'รอบชิงชนะเลิศ' : left === 4 ? 'รอบรองชนะเลิศ' : 'รอบ ' + left + ' ทีม'; }
  // ---------- ข้อมูล ----------
  var EV_NA = { ok: false, code: 'NOT_AVAILABLE', message: 'หน้านี้ยังไม่เชื่อมเซิร์ฟเวอร์' };
  var EV_NET = { ok: false, code: 'NETWORK', message: 'เชื่อมต่อเซิร์ฟเวอร์ไม่ได้' };
  // แชท 24: ?evslow=1 (ต้นแบบ/ตัวจับภาพเท่านั้น) = ค้างสถานะกำลังโหลดของ Home/ประลองยุทธไว้ เพื่อจับภาพโครงหน้าระหว่างรอ
  var EV_SLOW = !LIVE && params.evslow === '1';
  function evDelay(fn) { return new Promise(function (res) { setTimeout(function () { res(fn()); }, EV_SLOW ? 600000 : 120); }); }
  function evOffline() { return !LIVE && api.devtools && api.devtools.getSimulation && api.devtools.getSimulation().offline; }
  /** ข้อมูลสาธารณะจาก sessionInfo (ตัวเอง + รายชื่อชื่อเล่น/มือ) ให้ adapter ประกอบหน้า — ไม่เก็บลงเครื่อง */
  function evCtx() { var v = ui.view || {}; return { me: v.me || null, members: v.members || [], now: Date.now() }; }
  /** เซิร์ฟเวอร์รุ่นเก่า (ยังไม่มีมุมมอง R4) → หน้าบอกว่ายังไม่เปิดใช้ ไม่ใช่ "เน็ตหลุด" */
  function evOld(r) { return r && !r.ok && (r.code === 'UNKNOWN_VIEW' || r.code === 'UNKNOWN_ACTION') ? EV_NA : r; }
  var evApi = {
    home: function (a, more) {
      if (EVS) return evDelay(function () { return evOffline() ? EV_NET : { ok: true, data: EVS.homeView(a.memberId, ui.role) }; });
      return typeof api.homePage === 'function' ? api.homePage(a, evCtx(), more ? { more: more } : null).then(evOld) : Promise.resolve(EV_NA);
    },
    event: function (a, q, more) {
      if (EVS) return evDelay(function () { return evOffline() ? EV_NET : { ok: true, data: EVS.eventView(a.memberId, ui.role, q) }; });
      return typeof api.eventPage === 'function' ? api.eventPage(a, q, evCtx(), more ? { more: more } : null).then(evOld) : Promise.resolve(EV_NA);
    },
    cmd: function (name, a, p) {
      if (EVS) return evDelay(function () { return evOffline() ? EV_NET : EVS.command(name, a.memberId, ui.role, p); });
      // เซิร์ฟเวอร์จริง: แปลง payload ตามสัญญา + expectedVersion จากข้อมูลบนจอ (เซิร์ฟเวอร์ตรวจสิทธิ์ซ้ำทุกคำสั่ง)
      return typeof api.eventCmd === 'function' ? api.eventCmd(name, a, p, ui.route === 'home' ? ui.page.home : ui.page.event) : Promise.resolve(EV_NA);
    }
  };
  /** ป้ายเกมประลองยุทธในโปรแกรม/คิว/ประวัติ: เซิร์ฟเวอร์ส่ง g.event — ต้นแบบเติมจากข้อมูลสมมติ */
  function decorateEventGames() {
    if (!EVS) return;
    var tags = EVS.gameTags();
    function deco(list) { (list || []).forEach(function (g) { if (g && g.gameId && tags[g.gameId] && !g.event) g.event = tags[g.gameId]; }); }
    var p = ui.page;
    if (p.program) { deco(p.program.queue); deco(p.program.courts); }
    if (p.matching) { deco(p.matching.queue); deco(p.matching.active); }
    if (p.history) deco(p.history.games);
  }
  function evTagHtml(g) {
    var t = g && g.event; if (!t) return '';
    // แชท 22: ช่อง event จากเซิร์ฟเวอร์ (divisionName/matchCode อาจเป็น null) • มี eventId + เปิดหน้าประลองได้ = แตะป้ายไปตารางแข่งของ Season นั้น
    var txt = 'ประลองยุทธ · Season ' + esc(t.seasonNo) + (t.divisionName ? ' · รุ่น ' + esc(t.divisionName) : '') + (t.roundLabel ? ' · ' + esc(t.roundLabel) : '') + (t.matchCode ? ' · ' + esc(t.matchCode) : '');
    if (t.eventId && ROUTES.event && ROUTES.event.roles.indexOf(ui.role) !== -1) {
      return '<a class="evtag" href="#/event?season=' + encodeURIComponent(t.eventId) + '&amp;tab=schedule" aria-label="' + txt + ' (เปิดตารางแข่ง)">' + icon(TROPHY, 'ico') + '<span>' + txt + '</span></a>';
    }
    return '<span class="evtag">' + icon(TROPHY, 'ico') + '<span>' + txt + '</span></span>';
  }
  // ---------- ตัวช่วยแสดงผล ----------
  var evDayFmt = new Intl.DateTimeFormat('th-TH', { timeZone: 'Asia/Bangkok', weekday: 'short', day: 'numeric', month: 'short' });
  function evDT(ms) { return ms ? evDayFmt.format(new Date(ms)) + ' ' + hhmm(ms) : 'ยังไม่กำหนด'; }
  function evRange(a, b) { return a || b ? evDT(a) + ' – ' + evDT(b) : 'ยังไม่กำหนด'; }
  function evLeft(ms, now) {
    var d = ms - now; if (!ms || d <= 0) return '';
    var dd = Math.floor(d / 86400000), hh = Math.floor(d % 86400000 / 3600000), mm = Math.floor(d % 3600000 / 60000);
    return dd ? dd + ' วัน ' + hh + ' ชม.' : hh ? hh + ' ชม. ' + mm + ' นาที' : Math.max(1, mm) + ' นาที';
  }
  function fmtLabel(e) { return e.format === 'knockout' ? 'Knockout • แพ้คัดออก' : e.format === 'league' ? 'League • พบกันหมด ' + (e.legs || 1) + ' ครั้ง' : 'ยังไม่เลือกรูปแบบ'; }
  function phaseChip(e) { return '<span class="ph-chip ph-' + esc(e.phase) + '">' + esc(e.phaseLabel || e.phase) + '</span>'; }
  function pName(p) { return p ? '<span class="nm">' + esc(p.nickname) + '</span>' + (p.guest ? ' ' + GUEST_TAG : '') : '?'; }
  function pChip(p) { return '<span class="evp">' + (p && p.noLevel ? '' : lv(p && p.level) + ' ') + pName(p) + '</span>'; }
  function teamHtml(players) { return '<span class="evteam">' + (players || []).map(pChip).join('<span class="amp" aria-hidden="true">+</span>') + '</span>'; }
  function teamText(players) { return (players || []).map(function (p) { return p.nickname + ' (' + (p.level || '?') + ')'; }).join(' + '); }
  function evTeams(d) {
    if (d._tm) return d._tm;
    var m = {};
    (d.teams || []).forEach(function (t) { m[t.entryId] = t; });
    (d.admin ? d.admin.entries : []).forEach(function (en) { if (!m[en.entryId]) m[en.entryId] = { entryId: en.entryId, divisionId: en.divisionId, players: [en.inviter, en.partner] }; });
    d._tm = m; return m;
  }
  function isMyTeam(d, id) { var t = id && evTeams(d)[id], me = myId(); return !!(t && t.players.some(function (p) { return p && p.memberId === me; })); }
  function evGo(o) {
    var q = { season: ui.ev.season || (ui.page.event && ui.page.event.event ? ui.page.event.event.eventId : ''), tab: ui.ev.tab, div: ui.ev.div || '' };
    Object.keys(o || {}).forEach(function (k) { q[k] = o[k]; });
    go('event', q);
  }
  function evBtnGo(label, o, cls) {
    var data = {}; Object.keys(o).forEach(function (k) { data[k] = o[k]; });
    return btn(label, 'ev-go', { cls: cls || '', data: data });
  }
  /** คำนวณสิทธิ์สมัครเพื่อแสดงผลเท่านั้น (เซิร์ฟเวอร์ตรวจซ้ำ: มือที่ยืนยัน เพดาน รายการมือที่รับ) */
  function evElig(m, dv) {
    if (!m) return { ok: false, message: 'ไม่พบสมาชิก' };
    if (m.canApply === false) return { ok: false, message: 'แขกที่ไม่มี LINE สมัครไม่ได้' };
    if (m.levelStatus && m.levelStatus !== 'confirmed') return { ok: false, message: 'รอยืนยันระดับมือ' };
    if (!m.level) return { ok: false, message: 'ยังไม่มีระดับมือ' };
    if (lvVal(m.level) > lvVal(dv.capLevel)) return { ok: false, message: 'มือ ' + m.level + ' เกินเพดาน ' + dv.capLevel };
    if (dv.allowedLevels.indexOf(m.level) === -1) return { ok: false, message: 'รุ่นนี้ไม่เปิดรับมือ ' + m.level };
    return { ok: true, message: '' };
  }
  function shuttleArt(cls) {
    return '<svg class="' + (cls || 'evb-sh') + '" viewBox="0 0 56 64" aria-hidden="true" focusable="false"><path class="sb-sk" d="M6 12h26l-7.3 29H13.3z"/>' +
      '<path class="sb-rb" d="M12.5 12l3.4 29M19 12v29M25.5 12l-3.4 29M8.2 21h21.6M10.4 31h17.2"/><rect class="sb-band" x="12.5" y="40" width="13" height="4" rx="1.5"/><path class="sb-ck" d="M13 44h12v2.6a6 6 0 0 1-12 0z"/></svg>';
  }

  // ---------- Home ----------
  function pageHome() {
    var d = ui.page.home;
    if (!d) return stateFrame('empty');
    var h = d.banner ? bannerCard(d.banner, d.now) : noEventCard();
    if (d.invites && d.invites.length) h += invitesBox(d.invites, d.now);
    if (d.sent && d.sent.length) h += sentBox(d.sent);
    if (d.organizer) h += orgTodoCard(d.organizer);
    h += annListCard(d.announcements || []);
    if (d.organizer && d.permissions.canManageAnnouncements && !d.organizer.pending && !d.organizer.err) h += annManageCard(d.organizer.announcements || [], d.now);
    return '<div class="home-grid">' + h + '</div>';
  }
  function bannerCard(b, now) {
    var url = b.coverImageUrl && /^https:\/\/\S+$/i.test(b.coverImageUrl) && !ui.ev.imgFail[b.coverImageUrl] ? b.coverImageUrl : '';
    var my = b.myEntry, active = my && ENTRY_ACTIVE[my.status];
    var cta;
    // มีทีมแล้ว: ช่วงแข่ง → ตาราง (คู่ของฉัน), จบแล้ว → ผล, อื่น ๆ → สถานะใบสมัคร
    if (active && b.phase === 'in_progress') cta = evBtnGo('ดูตารางแข่งของฉัน', { season: b.eventId, tab: 'schedule' }, 'primary');
    else if (active && b.phase === 'finished') cta = evBtnGo('ดูผลการแข่งขัน', { season: b.eventId, tab: 'reward' }, 'primary');
    else if (active) cta = evBtnGo('ดูสถานะของฉัน', { season: b.eventId, tab: 'register' }, 'primary');
    else if (b.phase === 'registering') cta = evBtnGo('ลงทะเบียน', { season: b.eventId, tab: 'register' }, 'primary');
    else if (b.phase === 'in_progress') cta = evBtnGo('ดูตารางแข่ง', { season: b.eventId, tab: 'schedule' }, 'primary');
    else if (b.phase === 'finished') cta = evBtnGo('ดูผลการแข่งขัน', { season: b.eventId, tab: 'reward' }, 'primary');
    else cta = evBtnGo('ดูรายละเอียด', { season: b.eventId, tab: 'register' }, 'primary');
    var count = b.phase === 'registering' ? '<p class="evb-count" role="status">' + icon('M12 7v5l3 2M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z', 'ico') + 'ปิดรับใน ' + esc(evLeft(b.regCloseAt, now)) + '</p>'
      : b.phase === 'upcoming' ? '<p class="evb-count">' + icon('M12 7v5l3 2M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z', 'ico') + 'เปิดรับใน ' + esc(evLeft(b.regOpenAt, now)) + '</p>' : '';
    var mine = '';
    if (my) {
      var lab = ENTRY_LABEL[my.status] || [my.status, 'b-muted'], other = my.iAmInviter ? my.partner : my.inviter;
      mine = '<div class="evb-mine"><span class="small">ทีมของฉัน' + (my.divisionName ? ' • รุ่น ' + esc(my.divisionName) : '') + '</span><div class="row between">' + teamHtml([my.iAmInviter ? my.inviter : my.partner, other]) + badge(lab[0], lab[1]) + '</div>' +
        (active ? '' : '') + '</div>';
    }
    return '<section class="ev-banner ph-' + esc(b.phase) + '" aria-labelledby="evb-t">' +
      '<div class="evb-cover' + (url ? '' : ' no-img') + '">' + (url ? '<img class="ev-cover" src="' + esc(url) + '" alt="" loading="lazy" decoding="async">' : '') +
      '<div class="evb-art" aria-hidden="true">' + shuttleArt() + '<i class="sp s1"></i><i class="sp s2"></i><i class="sp s3"></i></div>' +
      '<span class="evb-season">Season ' + esc(b.seasonNo) + '</span>' + phaseChip(b) + '</div>' +
      '<div class="evb-body"><p class="evb-kicker">' + icon(TROPHY, 'ico') + 'ประลองยุทธ</p><h2 id="evb-t">' + esc(b.name) + '</h2><p class="evb-fmt">' + esc(fmtLabel(b)) + (b.teamCount ? ' • อนุมัติแล้ว ' + b.teamCount + ' ทีม' : '') + '</p>' +
      '<dl class="evb-dl"><div><dt>รับสมัคร</dt><dd>' + esc(evRange(b.regOpenAt, b.regCloseAt)) + '</dd></div><div><dt>ช่วงแข่งขัน</dt><dd>' + esc(evRange(b.playStartAt, b.playEndAt)) + '</dd></div></dl>' +
      count + mine + '<div class="btn-row">' + cta + '</div></div></section>';
  }
  function noEventCard() {
    return '<section class="card ev-none" aria-labelledby="evn-t">' + cardHead('evn-t', TROPHY, 'ยังไม่มีกิจกรรมที่เปิดอยู่') +
      '<div class="btn-row">' + btn('ไปที่โปรแกรมก๊วน', 'ev-nav', { cls: 'primary', data: { r: 'program' } }) + '</div></section>';
  }
  function inviteItem(iv, now) {
    var k = 'evinv:' + iv.entryId;
    return '<li class="inv"><div class="inv-who">' + pChip(iv.inviter) + '<span class="small">ชวนคุณลงคู่</span></div>' +
      '<p class="inv-what"><b>Season ' + esc(iv.seasonNo) + ' · รุ่น ' + esc(iv.divisionName) + '</b> <span class="small muted">' + esc(iv.eventName) + '</span></p>' +
      '<p class="small inv-left">' + icon('M12 7v5l3 2M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z', 'ico') + 'ตอบได้อีก ' + esc(evLeft(iv.expiresAt, now) || '—') + ' (ปิด ' + esc(evDT(iv.expiresAt)) + ')</p>' +
      '<div class="btn-row">' + btn('ยืนยันเข้าร่วม', 'ev-respond', { cls: 'primary', key: k, data: { e: iv.entryId, v: '1' } }) +
      btn('ปฏิเสธ', 'ev-respond', { cls: 'ghost', key: k, data: { e: iv.entryId, v: '0', n: iv.inviter.nickname } }) +
      (ui.route === 'home' ? evBtnGo('ดูกติกา', { season: iv.eventId, tab: 'register' }, 'ghost') : '') + '</div></li>';
  }
  function invitesBox(list, now) {
    return '<section class="card inv-box" aria-labelledby="inv-t">' + cardHead('inv-t', 'users', 'รอฉันตอบรับ', '<span class="cnt-pill">' + list.length + '</span>') +
      '<ul class="inv-list">' + list.map(function (iv) { return inviteItem(iv, now); }).join('') + '</ul></section>';
  }
  /** คำเชิญที่ฉันส่ง (รอคู่หูยืนยัน) — คัดลอกลิงก์ส่งให้คู่หูทางแชทส่วนตัว (X6 ไม่มี push) */
  function sentBox(list) {
    return '<section class="card inv-box sent" aria-labelledby="snt-t">' + cardHead('snt-t', 'users', 'คำเชิญที่ฉันส่ง', '<span class="cnt-pill">' + list.length + '</span>') + '<ul class="inv-list">' + list.map(function (s) {
      return '<li class="inv"><p class="inv-what"><b>รอ ' + esc(s.partnerNickname) + ' ยืนยัน</b> <span class="small muted">รุ่น ' + esc(s.divisionName) + '</span></p><div class="btn-row">' +
        btn('คัดลอกลิงก์คำเชิญ', 'ev-copy', { cls: 'sm', data: { r: s.inviteRef || '' } }) + evBtnGo('ดูสถานะ', { season: s.eventId, tab: 'register' }, 'sm ghost') + '</div></li>';
    }).join('') + '</ul></section>';
  }
  /** แชท 24: ป้าย "เครื่องมือผู้จัดกำลังโหลด" (วาดทยอย) / โหลดไม่สำเร็จ + ลองอีกครั้ง */
  function evMgrNote(err) {
    return err ? '<p class="note mgr-load" role="alert">โหลดเครื่องมือผู้จัดไม่สำเร็จ ' + btn('ลองอีกครั้ง', 'reload', { cls: 'sm' }) + '</p>'
      : '<p class="note mgr-load" role="status" aria-busy="true"><span class="mini-spin" aria-hidden="true"></span>กำลังโหลดเครื่องมือผู้จัด…</p>';
  }
  function orgTodoCard(o) {
    function kpi(n, label, go2, warn) { return '<button type="button" class="todo' + (n && warn ? ' hot' : '') + '" data-act="ev-go" data-tab="' + go2 + '"><b>' + n + '</b><span>' + esc(label) + '</span></button>'; }
    var head = '<section class="card org-todo" aria-labelledby="ot-t">' + cardHead('ot-t', 'shield', 'งานผู้จัด Event') +
      '<div class="todo-row">' + (o.kpis || [[o.awaitingApproval, 'รออนุมัติ', 'register', true], [o.awaitingPartner, 'รอคู่หูยืนยัน', 'register'], [o.schedulePending || 0, 'รอยืนยันสาย', 'schedule', true]]).map(function (k) { return kpi(k[0], k[1], k[2], k[3]); }).join('') + '</div>';
    // แชท 24 วาดทยอย: ร่าง/แบนเนอร์/ประกาศของผู้จัดยังมาไม่ถึง → ป้ายกำลังโหลด (ไม่แสดงตัวเลือกที่ยังไม่ครบ กันเลือกผิด)
    if (o.pending || o.err) return head + evMgrNote(o.err) + '</section>';
    return head +
      (o.drafts.length ? '<ul class="draft-list">' + o.drafts.map(function (x) {
        return '<li><span><b>Season ' + esc(x.seasonNo) + '</b> · ' + esc(x.name) + ' ' + badge('ร่าง', 'b-muted') + '</span>' + evBtnGo('แก้ร่าง', { season: x.eventId, form: x.eventId, step: '1' }, 'sm') + '</li>';
      }).join('') + '</ul>' : '') +
      '<label class="field">แบนเนอร์หน้า Home<select data-model="evBanner">' + opt('', 'ไม่แสดงแบนเนอร์', !o.bannerEventId) +
      o.bannerChoices.map(function (c) { return opt(c.eventId, 'Season ' + c.seasonNo + ' · ' + c.name, o.bannerEventId === c.eventId); }).join('') + '</select></label>' +
      '<div class="btn-row">' + evBtnGo('+ สร้าง Event ใหม่', { form: 'new', step: '1', season: '' }, 'primary') + '</div></section>';
  }
  function annCardHtml(a, extra) {
    return '<article class="ann' + (a.pinned ? ' pinned' : '') + '">' + (a.pinned ? '<span class="ann-pin">' + icon(PIN, 'ico') + 'ปักหมุด</span>' : '') +
      '<h3>' + esc(a.title) + '</h3>' + (a.body ? '<p>' + esc(a.body) + '</p>' : '') + annImg(a.imageUrl) + (a.showUntil ? '<p class="small muted">แสดงถึง ' + esc(evDT(a.showUntil)) + '</p>' : '') + (extra || '') + '</article>';
  }
  /** แชท 22: รูปประกาศ (https เท่านั้น) — โหลดไม่ได้ = ซ่อนรูป คงข้อความ (ตัวจับ error เดียวกับรูปปก) */
  function annImg(u) { return u && /^https:\/\/\S+$/i.test(u) && !ui.ev.imgFail[u] ? '<img class="ev-cover ann-img" src="' + esc(u) + '" alt="" loading="lazy" decoding="async">' : ''; }
  function annListCard(list) {
    return '<section class="card ann-card" aria-labelledby="an-t">' + cardHead('an-t', 'M4 10v4h3l6 4V6L7 10zM16 9a4 4 0 0 1 0 6M18.5 6.5a8 8 0 0 1 0 11', 'ประกาศในก๊วน') +
      (list.length ? list.map(function (a) { return annCardHtml(a); }).join('') : '<p class="muted">ยังไม่มีประกาศ</p>') + '</section>';
  }
  function annManageCard(list, now) {
    var f = ui.annf, h = '';
    if (f) {
      var pv = { title: f.title || '(ยังไม่มีหัวข้อ)', body: f.body, imageUrl: f.img, pinned: f.pinned, showUntil: f.until ? Date.parse(f.until + 'T23:59:00+07:00') : null };
      h += '<div class="annf formgrid"><label class="field">หัวข้อ<input type="text" maxlength="80" data-model="annf.title" data-fk="annf-t" value="' + esc(f.title) + '"></label>' +
        '<label class="field">ข้อความ<textarea rows="3" maxlength="500" data-model="annf.body" data-fk="annf-b">' + esc(f.body) + '</textarea></label>' +
        '<label class="field">ลิงก์รูป (https:// ไม่บังคับ)<input type="url" inputmode="url" maxlength="500" data-model="annf.img" data-fk="annf-i" value="' + esc(f.img || '') + '" placeholder="https://…"></label>' +
        (f.bodyUnknown ? '<p class="note small">ประกาศนี้ยังไม่เผยแพร่ ระบบไม่ได้ส่งข้อความเดิมมา • พิมพ์ข้อความก่อนบันทึก (บันทึกแล้วข้อความเดิมจะถูกแทน)</p>' : '') +
        '<div class="row2"><label class="field">เริ่มแสดง<input type="date" data-model="annf.from" value="' + esc(f.from) + '"></label><label class="field">สิ้นสุด (ไม่บังคับ)<input type="date" data-model="annf.until" value="' + esc(f.until) + '"></label></div>' +
        '<label class="check"><input type="checkbox" data-model="annf.pinned"' + (f.pinned ? ' checked' : '') + '> ปักหมุดไว้บนสุด</label>' +
        '<p class="small muted">ตัวอย่างที่สมาชิกจะเห็น</p>' + annCardHtml(pv) +
        '<div class="btn-row">' + btn('ยกเลิก', 'ann-cancel', { cls: 'ghost' }) + btn('บันทึกร่าง', 'ann-save', { key: 'ann-save', data: { pub: '0' } }) + btn('เผยแพร่', 'ann-save', { cls: 'primary', key: 'ann-save', data: { pub: '1' } }) + '</div></div>';
    }
    h += '<ul class="ann-admin">' + list.map(function (a) {
      var st = a.status === 'hidden' ? badge('ซ่อน', 'b-muted') : a.status === 'draft' ? badge('ร่าง', 'b-muted') : a.visibleNow ? badge('กำลังแสดง', 'b-ok') : badge('นอกช่วงแสดง', 'b-warn');
      var k = 'ann:' + a.announcementId, dt = { id: a.announcementId };
      // แชท 22: eventAdminView ส่ง body/imageRef แล้ว → ปักหมุด/เผยแพร่ได้ทันที • เซิร์ฟเวอร์รุ่นเก่า (bodyKnown=false) ยังต้องผ่าน "แก้ไข" (กันข้อความหาย)
      var nb = a.bodyKnown === false;
      function b2(label, what, cls, dis) { return btn(label, 'ann-set', { cls: 'sm ' + (cls || 'ghost'), key: k, data: { id: a.announcementId, a: what }, disabled: !!dis, title: dis ? 'กด "แก้ไข" แล้วบันทึกพร้อมข้อความ' : '' }); }
      return '<li><div class="row between"><b class="ann-t">' + (a.pinned ? icon(PIN, 'ico') + ' ' : '') + esc(a.title) + '</b>' + st + '</div>' + (a.body ? '<p class="small ann-body">' + esc(a.body) + '</p>' : '') + annImg(a.imageUrl) + '<div class="btn-row wrap">' +
        b2(a.pinned ? 'เลิกปักหมุด' : 'ปักหมุด', a.pinned ? 'unpin' : 'pin', '', nb) + b2('▲ ขึ้น', 'up') + b2('▼ ลง', 'down') +
        (a.status === 'published' ? b2('ซ่อน', 'hide') : b2('เผยแพร่', 'publish', 'primary', nb)) + btn('แก้ไข', 'ann-edit', { cls: 'sm ghost', data: dt }) + '</div></li>';
    }).join('') + '</ul>';
    return '<section class="card" aria-labelledby="am-t">' + cardHead('am-t', 'sliders', 'จัดการประกาศ', f ? '' : btn('+ เพิ่มประกาศ', 'ann-new', { cls: 'sm primary' })) +
      h + '</section>';
  }

  // ---------- ประลองยุทธ ----------
  function pageEvent() {
    var d = ui.page.event;
    if (!d) return stateFrame('empty');
    if (ui.ev.form) return evFormPage(d);
    var e = d.event, P = d.permissions || {}, h = '';
    h += '<div class="ev-top">' + (d.seasons && d.seasons.length ? '<label class="field ev-season">เลือก Season<select data-model="evSeason">' + d.seasons.map(function (s) {
      return opt(s.eventId, 'Season ' + s.seasonNo + ' · ' + s.name + ' (' + s.phaseLabel + ')', e && e.eventId === s.eventId);
    }).join('') + '</select></label>' : '') + (P.canManageEvent ? '<div class="btn-row">' + evBtnGo('+ สร้าง Event', { form: 'new', step: '1', season: '' }, 'sm primary') + '</div>' : '') + '</div>';
    if (d.inviteLookup) {
      var il = d.inviteLookup;
      h += !il.found ? '<p class="note" role="alert">ไม่พบคำเชิญจากลิงก์นี้ หรือคำเชิญหมดอายุแล้ว</p>'
        : !il.mine ? '<p class="note" role="alert">คำเชิญนี้ไม่ใช่ของคุณ • ตอบแทนคนอื่นไม่ได้ ให้คู่หูเปิดลิงก์จาก LINE ของตัวเอง</p>'
        : il.status !== 'awaiting_partner' ? '<p class="note" role="status">คำเชิญนี้ดำเนินการแล้ว (' + esc((ENTRY_LABEL[il.status] || [il.status])[0]) + ')</p>' : '';
    }
    if (!e) return h + stateFrame('empty', 'ยังไม่มี Season ที่เผยแพร่');
    h += '<section class="ev-hero ph-' + esc(e.phase) + '" aria-labelledby="evh-t"><div class="evh-art" aria-hidden="true">' + shuttleArt() + '</div>' +
      '<p class="evh-season">Season ' + esc(e.seasonNo) + '</p><h2 id="evh-t">' + esc(e.name) + '</h2><p class="evh-meta">' + phaseChip(e) + ' <span>' + esc(fmtLabel(e)) + '</span></p>' +
      (e.status === 'cancelled' && e.cancelReason ? '<p class="evh-cancel">ยกเลิกแล้ว • เหตุผล: ' + esc(e.cancelReason) + '</p>' : '') +
      (e.status === 'draft' && P.canManageEvent ? '<div class="btn-row">' + evBtnGo('แก้ร่างต่อ', { season: e.eventId, form: e.eventId, step: '1' }, 'sm') + '</div>' : '') +
      (ui.ev.panel ? '' : evHeroTools(d)) + '</section>';
    // แชท 22: หน้าตรวจทาน/ยืนยันของผู้จัด (ปิด Season / ยกเลิก / เปิดแก้) แทนแท็บ — ปุ่มย้อนกลับของ LINE/เบราว์เซอร์ = ออกจากหน้านี้
    if (ui.ev.panel) {
      var pf = { close: [P.canPublishRewards, evClosePanel], cancel: [P.canManageEvent, evCancelPanel], reopen: [P.canReopenSeason, evReopenPanel] }[ui.ev.panel];
      if (pf && !pf[0]) return h + stateFrame('forbidden', ui.ev.panel === 'reopen' ? 'เปิดแก้ Season ที่ปิดแล้วได้เฉพาะแอดมิน' : 'ทำได้เฉพาะผู้จัด Event และแอดมิน');
      if (pf) return h + '<div class="ev-panel">' + pf[1](d) + '</div>';
    }
    if (P.canManageEvent && (d.adminPending || d.adminErr)) h += evMgrNote(d.adminErr); // แชท 24 วาดทยอย
    if (P.canManageEvent && d.admin) h += evIssuesCard(d);
    h += '<div class="ev-tabs" role="tablist" aria-label="ส่วนของประลองยุทธ">' + EV_TABS.map(function (t) {
      var sel = ui.ev.tab === t[0];
      return '<button type="button" role="tab" class="ev-tab" data-act="ev-tab" data-v="' + t[0] + '" aria-selected="' + sel + '"' + (sel ? '' : ' tabindex="-1"') + '>' + esc(t[1]) + '</button>';
    }).join('') + '</div>';
    if (e.divisions.length > 1) {
      var curDiv = evCurDiv(d);
      h += '<div class="chips-scroll ev-divs" role="group" aria-label="กรองรุ่น">' + (d.serverMode ? [] : [['', 'ทุกรุ่น']]).concat(e.divisions.map(function (x) { return [x.divisionId, 'รุ่น ' + x.name]; })).map(function (x) {
        return '<button type="button" class="chip" data-act="ev-div" data-v="' + esc(x[0]) + '" aria-pressed="' + (curDiv === x[0]) + '">' + esc(x[1]) + '</button>';
      }).join('') + '</div>';
    }
    var body = { register: evTabRegister, teams: evTabTeams, schedule: evTabSchedule, standings: evTabStandings, reward: evTabReward }[ui.ev.tab] || evTabRegister;
    return h + '<div class="ev-panel" role="tabpanel">' + body(d) + '</div>';
  }
  /** รุ่นที่แสดง: เซิร์ฟเวอร์ส่งทีม/ตาราง/คะแนนทีละรุ่น (d.divisionId) — all = ทุกรุ่น (ใช้กับกติกา/มือที่รับ ซึ่งมีครบทุกรุ่น) */
  function evCurDiv(d, all) { return ui.ev.div || (d.serverMode && !all ? d.divisionId || '' : ''); }
  function evDivs(d, all) { var cur = evCurDiv(d, all); return d.event.divisions.filter(function (x) { return !cur || x.divisionId === cur; }); }
  function lvGrid(dv) {
    return '<div class="lvgrid" aria-label="มือที่รับในรุ่น ' + esc(dv.name) + '">' + L.LEVELS.map(function (c) {
      var on = dv.allowedLevels.indexOf(c) !== -1, over = lvVal(c) > lvVal(dv.capLevel);
      return '<span class="lvc' + (on ? ' on' : over ? ' over' : '') + '" title="' + (on ? 'รับ' : over ? 'เกินเพดาน' : 'ไม่รับ') + '">' + esc(c) + '</span>';
    }).join('') + '</div>';
  }
  // แท็บ 1: ลงทะเบียน
  function evTabRegister(d) {
    var e = d.event, P = d.permissions || {}, me = d.me, h = '';
    h += '<section class="card" aria-labelledby="er-t">' + cardHead('er-t', 'calendar', 'กติกาและเวลา') +
      '<dl class="evb-dl light"><div><dt>รับสมัคร</dt><dd>' + esc(evRange(e.regOpenAt, e.regCloseAt)) + '</dd></div><div><dt>ช่วงแข่งขัน</dt><dd>' + esc(evRange(e.playStartAt, e.playEndAt)) + '</dd></div></dl>' +
      (e.description ? '<p>' + esc(e.description) + '</p>' : '') + (e.rulesText ? '<p class="small">' + esc(e.rulesText) + '</p>' : '') +
      '</section>';
    if (me && me.invites && me.invites.length) h += invitesBox(me.invites, d.now);
    if (me && me.entry) h += myEntryCard(d, me.entry);
    var activeEntry = me && me.entry && ENTRY_ACTIVE[me.entry.status];
    if (me && e.phase === 'registering' && !activeEntry) h += applyCard(d);
    else if (e.phase === 'upcoming') h += '<p class="note">ยังไม่เปิดรับสมัคร • เปิด ' + esc(evDT(e.regOpenAt)) + '</p>';
    h += '<section class="card" aria-labelledby="ed-t">' + cardHead('ed-t', 'shield', 'รุ่นและมือที่รับ') + evDivs(d, true).map(function (dv) {
      var el = me && (me.eligibility || []).filter(function (x) { return x.divisionId === dv.divisionId; })[0];
      return '<div class="divrow"><div class="row between"><b>รุ่น ' + esc(dv.name) + '</b><span class="small muted">เพดาน ' + esc(dv.capLevel) + ' • อนุมัติแล้ว ' + dv.approvedCount + ' ทีม</span></div>' + lvGrid(dv) +
        (el ? '<p class="small ' + (el.ok ? 'ok-line' : 'muted') + '">' + (el.ok ? '✓ มือของคุณ (' + esc(me.level) + ') สมัครรุ่นนี้ได้' : '✗ ' + esc(el.message)) + '</p>' : '') +
        (dv.rewardText ? '<p class="small">รางวัล: ' + esc(dv.rewardText) + '</p>' : '') + '</div>';
    }).join('') + '</section>';
    if (P.canApprove && d.admin) h += approvalsCard(d);
    return h;
  }
  function myEntryCard(d, en) {
    var lab = ENTRY_LABEL[en.status] || [en.status, 'b-muted'], k = 'evme:' + en.entryId;
    var step = en.status === 'awaiting_partner' ? 1 : en.status === 'awaiting_approval' ? 2 : en.status === 'approved' ? 3 : 0;
    var next = { awaiting_partner: en.iAmInviter ? 'รอ ' + en.partner.nickname + ' กดยืนยันเข้าร่วมก่อนปิดรับ ' + evDT(en.expiresAt) : 'กดยืนยันในกล่อง "รอฉันตอบรับ"',
      awaiting_approval: 'ทั้งคู่ยืนยันครบแล้ว • รอผู้จัดตรวจและอนุมัติ', approved: 'อยู่ในรายชื่อผู้เข้าแข่งขันแล้ว • รอผู้จัดสร้างสาย/ตาราง',
      rejected: 'เหตุผล: ' + (en.decisionReason || '—') + (d.event.phase === 'registering' ? ' • สมัครใหม่ได้ในช่วงรับสมัคร' : ''),
      declined: 'คู่หูปฏิเสธ • สิทธิ์ของคุณคืนแล้ว สมัครใหม่ได้ในช่วงรับสมัคร', withdrawn: 'ถอนคำเชิญแล้ว • สมัครใหม่ได้ในช่วงรับสมัคร', expired: 'หมดเวลารับสมัครก่อนคู่หูยืนยัน' }[en.status] || '';
    var acts = '';
    if (en.status === 'awaiting_partner' && en.iAmInviter) acts = btn('คัดลอกลิงก์คำเชิญ', 'ev-copy', { cls: 'sm', data: { r: en.inviteRef || '' } }) + btn('ถอนคำเชิญ', 'ev-withdraw', { cls: 'sm ghost', key: k, data: { e: en.entryId } });
    return '<section class="card my-entry st-' + esc(en.status) + '" aria-labelledby="me-t">' + cardHead('me-t', 'user', 'ใบสมัครของฉัน', badge(lab[0], lab[1])) +
      '<p><b>Season ' + esc(en.seasonNo) + ' · รุ่น ' + esc(en.divisionName) + '</b></p>' + teamHtml([en.inviter, en.partner]) +
      (step ? '<ol class="stepper" aria-label="ขั้นตอน">' + ['ส่งคำเชิญ', 'คู่หูยืนยัน', 'ผู้จัดอนุมัติ'].map(function (s, i) { return '<li class="' + (i < step ? 'done' : i === step ? 'now' : '') + '">' + esc(s) + '</li>'; }).join('') + '</ol>' : '') +
      '<p class="small">' + esc(next) + '</p>' + (acts ? '<div class="btn-row">' + acts + '</div>' : '') + '</section>';
  }
  function applyCard(d) {
    var e = d.event, me = d.me, ap = ui.ev.apply;
    var h = '<section class="card apply" aria-labelledby="ap-t" id="ev-apply">' + cardHead('ap-t', 'users', 'สมัครเป็นคู่');
    if (!ap || !ap.divisionId) {
      h += '<div class="divpick">' + e.divisions.map(function (dv) {
        var el = (me.eligibility || []).filter(function (x) { return x.divisionId === dv.divisionId; })[0] || { ok: false, message: '' };
        return '<button type="button" class="divbtn" data-act="ev-apply-div" data-d="' + esc(dv.divisionId) + '"' + (el.ok ? '' : ' disabled') + '><b>รุ่น ' + esc(dv.name) + '</b><span class="small">' + (el.ok ? 'สมัครได้' : esc(el.message)) + '</span></button>';
      }).join('') + '</div>';
      return h + '</section>';
    }
    var dv = e.divisions.filter(function (x) { return x.divisionId === ap.divisionId; })[0];
    var dir = d.directory || [], meRow = dir.filter(function (m) { return m.memberId === me.memberId; })[0] || me;
    if (ap.review && ap.partnerId) {
      var pm = dir.filter(function (m) { return m.memberId === ap.partnerId; })[0];
      return h + '<div class="review"><p class="small muted">ตรวจก่อนยืนยัน</p><p class="rv-line"><b>Season ' + esc(e.seasonNo) + ' · รุ่น ' + esc(dv.name) + '</b></p>' +
        teamHtml([{ nickname: meRow.nickname, level: meRow.level }, { nickname: pm.nickname, level: pm.level, guest: pm.memberType === 'guest' }]) +
        '<p class="small">กด "ยืนยันการสมัคร" = คุณยืนยันแล้ว 1 คน • ระบบส่งคำขอ "รอคู่หูยืนยัน" ให้ ' + esc(pm.nickname) + ' ในแอป (ไม่โพสต์ในกลุ่ม) • คู่หูต้องยืนยันก่อน ' + esc(evDT(e.regCloseAt)) + '</p>' +
        '<div class="btn-row">' + btn('แก้ไข', 'ev-apply-back', { cls: 'ghost' }) + btn('ยืนยันการสมัคร', 'ev-apply', { cls: 'primary', key: 'ev-apply' }) + '</div></div></section>';
    }
    var q = normNick(ap.q || '');
    var res = q ? dir.filter(function (m) { return m.memberId !== me.memberId && normNick(m.nickname).indexOf(q) !== -1; }).slice(0, 8) : [];
    h += '<p class="small"><b>รุ่น ' + esc(dv.name) + '</b> • ' + btn('เปลี่ยนรุ่น', 'ev-apply-cancel', { cls: 'sm ghost' }) + '</p>' +
      '<label class="field">ค้นหาคู่หู (ชื่อเล่น)<input type="search" data-model="ev.apply.q" data-fk="ev-q" value="' + esc(ap.q || '') + '" placeholder="พิมพ์ชื่อเล่น" autocomplete="off"></label>' +
      (q ? (res.length ? '<ul class="pickl">' + res.map(function (m) {
        var el = m.hasTeam ? { ok: false, message: 'มีทีมใน Season นี้แล้ว' } : evElig(m, dv);
        return '<li class="' + (el.ok ? '' : 'no') + '"><span class="evp">' + lv(m.level) + ' <span class="nm">' + esc(m.nickname) + '</span>' + (m.memberType === 'guest' ? ' ' + GUEST_TAG : '') + '</span>' +
          (el.ok ? btn('เลือก', 'ev-pick', { cls: 'sm primary', data: { m: m.memberId }, aria: 'เลือก ' + m.nickname + ' มือ ' + m.level }) : '<span class="small muted">' + esc(el.message) + '</span>') + '</li>';
      }).join('') + '</ul>' : '<p class="muted small">ไม่พบชื่อนี้</p>') : '');
    return h + '</section>';
  }
  function approvalsCard(d) {
    var list = d.admin.entries.filter(function (en) { return en.status === 'awaiting_approval' && (!ui.ev.div || en.divisionId === ui.ev.div); });
    var waitP = d.admin.entries.filter(function (en) { return en.status === 'awaiting_partner'; }).length;
    return '<section class="card approvals" aria-labelledby="apv-t">' + cardHead('apv-t', 'shield', 'ใบสมัครรออนุมัติ', '<span class="cnt-pill' + (list.length ? ' hot' : '') + '">' + list.length + '</span>') +
      '<p class="small muted">รอคู่หูยืนยันอีก ' + waitP + ' รายการ (ยังอนุมัติไม่ได้) • อนุมัติได้หลังปิดรับ แต่ก่อนเริ่มรุ่นนั้น</p>' +
      (list.length ? '<ul class="apv-list">' + list.map(function (en) {
        var k = 'evdec:' + en.entryId;
        return '<li><div class="row between"><b>รุ่น ' + esc(en.divisionName) + '</b>' + (en.selfTeam ? badge('ทีมของคุณ', 'b-reserved') : '') + '</div>' + teamHtml([en.inviter, en.partner]) +
          '<p class="small muted">ผู้ชวนยืนยัน ' + esc(evDT(en.inviterConfirmedAt)) + ' • คู่หูยืนยัน ' + esc(evDT(en.partnerConfirmedAt)) + '</p>' +
          '<label class="field small-field">เหตุผล (ต้องใส่เมื่อไม่อนุมัติ — ส่งถึงทั้งคู่เท่านั้น)<input type="text" maxlength="120" data-model="ev.reason.' + esc(en.entryId) + '" value="' + esc(ui.ev.reason[en.entryId] || '') + '"></label>' +
          '<div class="btn-row">' + btn('ไม่อนุมัติ', 'ev-decide', { cls: 'ghost', key: k, data: { e: en.entryId, v: '0' } }) + btn('อนุมัติ', 'ev-decide', { cls: 'primary', key: k, data: { e: en.entryId, v: '1' } }) + '</div></li>';
      }).join('') + '</ul>' : '<p class="muted">ไม่มีใบสมัครค้าง</p>') + '</section>';
  }
  // แท็บ 2: รายชื่อผู้เข้าแข่งขัน (เฉพาะทีมที่อนุมัติแล้ว)
  function evTabTeams(d) {
    var T = d.teams || [], P = d.permissions || {}, e = d.event;
    return evDivs(d).map(function (dv) {
      var list = T.filter(function (t) { return t.divisionId === dv.divisionId; }), n = list.filter(function (t) { return t.status !== 'withdrawn'; }).length;
      var ready = n >= 4 ? badge('ครบเกณฑ์ ' + n + ' ทีม', 'b-ok') : badge('มี ' + n + '/4 ทีม ขาด ' + (4 - n) + ' ทีม', 'b-warn');
      // แชท 22 (128): ผู้จัด Event/แอดมิน ถอนทีมที่ไม่มา/ถอนตัวหลังยืนยันสาย (Season ยังไม่ปิด)
      var canWd = P.canManageEvent && dv.status === 'started' && e.status === 'in_progress';
      return '<section class="card" aria-labelledby="tm-' + esc(dv.divisionId) + '">' + cardHead('tm-' + esc(dv.divisionId), 'users', 'รุ่น ' + esc(dv.name), ready) +
        (list.length ? '<ol class="team-list">' + list.map(function (t, i) {
          var wd = t.status === 'withdrawn', open = canWd && !wd && ui.evx.wd === t.entryId;
          return '<li class="' + (isMyTeam(d, t.entryId) ? 'mine' : '') + (wd ? ' wd' : '') + (open ? ' wd-open' : '') + '"><span class="tno">' + (i + 1) + '</span>' + teamHtml(t.players) +
            (wd ? badge('ถอนตัว', 'b-muted') : canWd && !open ? btn('ถอนตัว / ไม่มา', 'ev-wd-open', { cls: 'sm ghost danger tm-act', data: { e: t.entryId }, aria: 'ถอนทีม ' + teamText(t.players) }) : '') +
            (open ? evWithdrawPanel(d, t) : '') + '</li>';
        }).join('') + '</ol>'
          : '<p class="muted">ยังไม่มีทีมที่อนุมัติ</p>') + '</section>';
    }).join('') || stateFrame('empty');
  }
  /** แผงถอนทีม (resolveEntryIssue) — บอกผลตามรูปแบบก่อน + เหตุผลบังคับ + ยืนยันอีกชั้นในหน้าต่าง */
  function evWithdrawPanel(d, t) {
    var ko = d.event.format === 'knockout', k = 'wd:' + t.entryId;
    return '<div class="wd-panel" role="group" aria-label="ถอนทีม">' +
      '<p class="wd-h">' + icon('M12 8v5M12 16.5v.5M10.3 3.9 2.4 18a2 2 0 0 0 1.7 3h15.8a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z', 'ico') + 'ถอนทีมนี้ออกจากการแข่งขัน</p>' +
      '<ul class="fx-effects">' + (ko ? '<li>คู่แข่งในแมตช์ถัดไป <b>ชนะผ่าน</b> ทันที (ไม่มีเกม ไม่นับคะแนนก๊วน)</li><li>ถ้ายังไม่รู้คู่แข่ง ต้องรอผลรอบก่อน</li>'
        : '<li>แมตช์ที่เหลือของทีมนี้ <b>ยกเลิกทั้งหมด</b></li><li><b>ตัดผลทุกเกม</b>ของทีมนี้ออกจากตารางคะแนน (ทีมอื่นอาจเปลี่ยนอันดับ)</li>') +
      '<li>เกมในประวัติก๊วนยังอยู่ • ย้อนกลับเองไม่ได้</li></ul>' +
      '<label class="field">เหตุผล (บังคับ • บันทึกเป็นหลักฐาน)<input type="text" maxlength="200" data-model="ev.reason.' + esc(k) + '" data-fk="' + esc(k) + '" value="' + esc(ui.ev.reason[k] || '') + '" placeholder="เช่น แจ้งถอนตัวเพราะบาดเจ็บ"></label>' +
      evErrLine(k) + '<div class="btn-row">' + btn('ไม่ถอน', 'ev-wd-close', { cls: 'ghost' }) + btn('ถอนทีมนี้', 'ev-wd', { cls: 'danger-solid', key: 'evwd:' + t.entryId, data: { e: t.entryId } }) + '</div></div>';
  }
  function evErrLine(k) { var m = ui.evx.err[k]; return m ? '<p class="field-err" role="alert">' + esc(m) + '</p>' : ''; }
  // แท็บ 3: ตารางแข่งขัน
  function fxSide(d, f, side) {
    var id = side === 'A' ? f.teamA : f.teamB, src = side === 'A' ? f.sourceA : f.sourceB, t = id && evTeams(d)[id];
    var wo = f.status === 'walkover' && !!f.winnerEntryId;
    var win = (f.status === 'played' && f.result === side) || (wo && f.winnerEntryId === id), lose = (f.status === 'played' && (f.result === 'A' || f.result === 'B') && f.result !== side) || (wo && !!id && f.winnerEntryId !== id);
    var inner = t ? teamHtml(t.players) : src === 'bye' ? '<span class="muted">BYE</span>' : src && src.indexOf('winner:') === 0 ? '<span class="muted">ผู้ชนะเกม ' + esc(src.slice(7)) + ' • รอผล</span>' : '<span class="muted">รอผล</span>';
    return '<div class="fx-side' + (win ? ' win' : '') + (lose ? ' lose' : '') + (id && isMyTeam(d, id) ? ' mine' : '') + '">' + inner + (win ? '<span class="fx-win">' + icon(TROPHY, 'ico') + 'ชนะ</span>' : '') + '</div>';
  }
  function fxCard(d, f) {
    var P = d.permissions || {}, st = FX_LABEL[f.status] || [f.status, 'b-muted'], k = 'evfx:' + f.fixtureId, acts = '';
    if (f.status === 'pending' && f.teamA && f.teamB && P.canSendToProgram) acts = btn('ส่งเข้า Program', 'ev-send', { cls: 'sm primary', key: k, data: { f: f.fixtureId } });
    else if (f.status === 'in_program' && P.canSendToProgram) acts = btn('คืนแมตช์ (เลื่อนนัด)', 'ev-return', { cls: 'sm ghost', key: k, data: { f: f.fixtureId, c: f.matchCode } });
    var mine = isMyTeam(d, f.teamA) || isMyTeam(d, f.teamB);
    var body = f.status === 'bye' ? '<div class="fx-side win">' + (evTeams(d)[f.teamA || f.teamB] ? teamHtml(evTeams(d)[f.teamA || f.teamB].players) : '') + '</div><p class="fx-bye">ผ่านอัตโนมัติ (BYE) • ไม่นับเป็นเกม</p>'
      : fxSide(d, f, 'A') + '<div class="fx-vs" aria-hidden="true">' + (f.status === 'played' && f.result === 'DRAW' ? 'เสมอ' : 'VS') + '</div>' + fxSide(d, f, 'B') +
        (f.status === 'walkover' ? '<p class="fx-bye">ชนะผ่าน (คู่แข่งถอนตัว) • ไม่มีเกม</p>' : '');
    // แชท 22: แมตช์รอพิจารณา (ผลรอบก่อนถูกแก้) → ผู้จัด Event/แอดมินเลือกใช้ผลเดิมหรือแข่งใหม่ พร้อมเหตุผล
    var rv = f.status === 'review' && P.canManageEvent ? evReviewBox(f) : f.status === 'review' ? '<p class="small muted">ผลรอบก่อนถูกแก้ • รอผู้จัดตรวจแมตช์นี้</p>' : '';
    return '<li class="fx fx-' + esc(f.status) + (mine ? ' mine' : '') + '" id="fx-' + esc(f.fixtureId) + '"><div class="fx-head"><span class="fx-code">' + esc(f.matchCode) + '</span>' + badge(st[0], st[1]) +
      (mine ? badge('คู่ของฉัน', 'b-reserved') : '') + '</div>' + body + rv + (acts ? '<div class="btn-row">' + acts + '</div>' : '') + '</li>';
  }
  function evReviewBox(f) {
    var k = 'rv:' + f.fixtureId, key = 'evrv:' + f.fixtureId;
    return '<div class="fx-rvbox"><p class="small"><b>ผลรอบก่อนถูกแก้</b> ทีมในแมตช์นี้อาจไม่ตรงกับสายล่าสุด • <b>ใช้ผลเดิม</b> = ทีมไม่เปลี่ยน ผลยังใช้ได้ • <b>แข่งใหม่</b> = แมตช์กลับไปรอส่งเข้า Program (เกมเดิมยังอยู่ในประวัติก๊วน)</p>' +
      '<label class="field">เหตุผล (บังคับ)<input type="text" maxlength="200" data-model="ev.reason.' + esc(k) + '" data-fk="' + esc(k) + '" value="' + esc(ui.ev.reason[k] || '') + '" placeholder="เช่น ตรวจแล้วทีมเดิม"></label>' + evErrLine(k) +
      '<div class="btn-row">' + btn('ใช้ผลเดิม', 'ev-review', { cls: 'ghost', key: key, data: { f: f.fixtureId, v: 'keep', c: f.matchCode } }) +
      btn('แข่งใหม่', 'ev-review', { cls: 'primary', key: key, data: { f: f.fixtureId, v: 'replay', c: f.matchCode } }) + '</div></div>';
  }
  function evTabSchedule(d) {
    var e = d.event, P = d.permissions || {}, h = '';
    h += '<div class="row between ev-filt">' + '<button type="button" class="chip" data-act="ev-mine" aria-pressed="' + ui.ev.mine + '">คู่ของฉัน</button>' +
      '</div>';
    return h + evDivs(d).map(function (dv) {
      var list = (d.fixtures || []).filter(function (f) { return f.divisionId === dv.divisionId; });
      var head = cardHead('sc-' + esc(dv.divisionId), 'list', 'รุ่น ' + esc(dv.name), phaseChip({ phase: dv.status === 'schedule_pending' ? 'schedule_pending' : dv.status === 'started' ? 'in_progress' : dv.status === 'finished' ? 'finished' : e.phase, phaseLabel: dv.status === 'schedule_pending' ? 'รอยืนยันสาย' : dv.status === 'started' ? 'กำลังแข่ง' : dv.status === 'finished' ? 'จบแล้ว' : 'ยังไม่เริ่ม' }));
      var sec = '<section class="card sched" aria-labelledby="sc-' + esc(dv.divisionId) + '">' + head;
      if (dv.status === 'open') {
        var n = dv.approvedCount, why = e.phase === 'registering' || e.phase === 'upcoming' ? 'ยังเปิดรับสมัคร • สร้างสายได้หลังปิดรับ' : n < 4 ? 'มี ' + n + '/4 ทีม ขาด ' + (4 - n) + ' ทีม' : '';
        sec += '<p class="muted">' + (n < 4 && e.phase !== 'registering' ? esc('มี ' + n + '/4 ทีม ขาด ' + (4 - n) + ' ทีม • ยังสร้างสายและจัดอันดับรุ่นนี้ไม่ได้') : 'ยังไม่เริ่มการแข่งขัน') + '</p>';
        if (P.canStartDivision) sec += '<div class="btn-row">' + btn('เริ่มการแข่งขัน', 'ev-start', { cls: 'primary', key: 'evst:' + dv.divisionId, data: { d: dv.divisionId }, disabled: !!why, title: why }) + '</div>' + (why ? '<p class="small muted">' + esc(why) + '</p>' : '');
        return sec + '</section>';
      }
      if (dv.status === 'schedule_pending') {
        if (P.canSwapBracket && d.admin && d.admin.draftSlots[dv.divisionId]) return sec + swapBoard(d, dv) + '</section>';
        return sec + '<p class="note">รอผู้จัดยืนยันสาย • ประกาศตารางให้เห็นหลังผู้จัดยืนยัน</p></section>';
      }
      if (ui.ev.mine) list = list.filter(function (f) { return isMyTeam(d, f.teamA) || isMyTeam(d, f.teamB); });
      if (!list.length) return sec + '<p class="muted">' + (ui.ev.mine ? 'ไม่มีแมตช์ของคุณในรุ่นนี้' : 'ยังไม่มีแมตช์') + '</p></section>';
      return sec + (e.format === 'knockout' ? koBracket(d, list) : leagueList(d, dv, list)) + '</section>';
    }).join('');
  }
  function koBracket(d, list) {
    var all = (d.fixtures || []).filter(function (f) { return f.divisionId === list[0].divisionId; });
    var maxR = all.reduce(function (m, f) { return Math.max(m, f.round); }, 0), real = all.filter(function (f) { return f.status !== 'bye'; }), played = real.filter(function (f) { return f.status === 'played'; }).length, out = '';
    for (var r = 1; r <= maxR; r++) {
      var fs = list.filter(function (f) { return f.round === r; });
      if (!fs.length) continue;
      out += '<div class="ko-round"><h3 class="ko-rh">' + esc(koRoundLabel(r, maxR)) + ' <span class="small muted">' + fs.length + ' คู่</span></h3><ol class="fxlist">' + fs.map(function (f) { return fxCard(d, f); }).join('') + '</ol></div>';
    }
    return '<div class="prog"><div class="prog-bar"><i style="width:' + (real.length ? Math.round(played / real.length * 100) : 0) + '%"></i></div><span class="small">แข่งแล้ว ' + played + ' จาก ' + real.length + ' เกม • ไม่มีผลเสมอ • ไม่มีแมตช์ชิงที่ 3</span></div>' +
      '<div class="ko-bracket" style="--rounds:' + maxR + '">' + out + '</div>';
  }
  function leagueList(d, dv, list) {
    // แชท 22: เกมตัดสิน (stage 'decider', ไม่มีเฟส) แยกเป็นกล่องท้ายตาราง
    var decs = list.filter(function (f) { return f.stage === 'decider'; });
    var decHtml = decs.length ? '<div class="ko-round dec-round"><h3 class="ko-rh">' + icon(TROPHY, 'ico') + 'เกมตัดสินอันดับ <span class="small muted">' + decs.length + ' เกม • ไม่มีผลเสมอ</span></h3><ol class="fxlist">' +
      decs.map(function (f) { return fxCard(d, f); }).join('') + '</ol></div>' : '';
    list = list.filter(function (f) { return f.stage !== 'decider'; });
    var all = (d.fixtures || []).filter(function (f) { return f.divisionId === dv.divisionId && f.stage !== 'decider'; });
    if (!all.length) return decHtml;
    var phases = []; all.forEach(function (f) { if (phases.indexOf(f.phase) === -1) phases.push(f.phase); }); phases.sort();
    var cur = +ui.ev.phase || (phases.filter(function (p) { return all.some(function (f) { return f.phase === p && f.status !== 'played'; }); })[0] || phases[0]);
    var inPh = all.filter(function (f) { return f.phase === cur; }), playedN = inPh.filter(function (f) { return f.status === 'played'; }).length;
    var show = list.filter(function (f) { return f.phase === cur && (ui.ev.lstat === 'all' || (ui.ev.lstat === 'done' ? f.status === 'played' : f.status !== 'played')); });
    var h = (phases.length > 1 ? '<div class="chips-scroll" role="group" aria-label="เลือกเฟส">' + phases.map(function (p) { return '<button type="button" class="chip" data-act="ev-phase" data-v="' + p + '" aria-pressed="' + (p === cur) + '">เฟส ' + p + '</button>'; }).join('') + '</div>' : '') +
      '<div class="prog"><div class="prog-bar"><i style="width:' + (inPh.length ? Math.round(playedN / inPh.length * 100) : 0) + '%"></i></div><span class="small"><b>เฟส ' + cur + ' · แข่งแล้ว ' + playedN + ' จาก ' + inPh.length + ' เกม</b></span></div>' +
      '<div class="seg" role="group" aria-label="กรองสถานะ">' + [['all', 'ทั้งหมด'], ['todo', 'รอแข่ง'], ['done', 'แข่งแล้ว']].map(function (x) { return '<button type="button" data-act="ev-lstat" data-v="' + x[0] + '" aria-pressed="' + (ui.ev.lstat === x[0]) + '">' + x[1] + '</button>'; }).join('') + '</div>';
    var rounds = []; show.forEach(function (f) { if (rounds.indexOf(f.round) === -1) rounds.push(f.round); }); rounds.sort(function (a, b) { return a - b; });
    return h + (rounds.length ? rounds.map(function (r) {
      return '<div class="ko-round"><h3 class="ko-rh">เฟส ' + cur + ' · รอบ ' + r + '</h3><ol class="fxlist">' + show.filter(function (f) { return f.round === r; }).map(function (f) { return fxCard(d, f); }).join('') + '</ol></div>';
    }).join('') : '<p class="muted">ไม่มีแมตช์ตามตัวกรอง</p>') + decHtml;
  }
  function swapBoard(d, dv) {
    var slots = d.admin.draftSlots[dv.divisionId], T = evTeams(d), pick = ui.ev.swapPick, busy = !!ui.pending.evswap || readOnly();
    var undo = (ui.ev.undo[dv.divisionId] || []).length;
    function sb(i, all) {
      var id = all[i];
      if (!id) return '<div class="slotbtn bye" aria-label="ช่อง ' + (i + 1) + ' BYE"><span class="slot-no">ช่อง ' + (i + 1) + '</span><span class="muted">BYE</span></div>';
      var on = !!(pick && pick.d === dv.divisionId && pick.i === i);
      return '<button type="button" class="slotbtn' + (on ? ' picked' : '') + '" data-act="ev-slot" data-d="' + esc(dv.divisionId) + '" data-i="' + i + '" aria-pressed="' + on + '"' + (busy ? ' disabled' : '') +
        ' aria-label="ช่อง ' + (i + 1) + ' ' + esc(teamText(T[id].players)) + '"><span class="slot-no">ช่อง ' + (i + 1) + '</span>' + teamHtml(T[id].players) + '</button>';
    }
    var h = '<p class="note">' + (d.event.format === 'knockout' ? 'ร่างสาย (ยังไม่ประกาศ)' : 'ร่างตาราง (ยังไม่ประกาศ)') + '</p>';
    if (d.event.format === 'knockout') {
      // เซิร์ฟเวอร์ส่งสายเต็มขนาด (ช่อง BYE = null กระจายแล้ว) • ข้อมูลสมมติส่งเฉพาะทีม (BYE ต่อท้าย)
      var B = 1; while (B < slots.length) B *= 2;
      var all = slots.slice(); while (all.length < B) all.push(null);
      var nT = slots.filter(Boolean).length;
      var pairs = [];
      for (var i = 0; i < B; i += 2) pairs.push('<li class="swpair"><span class="swno">คู่ ' + (i / 2 + 1) + '</span>' + sb(i, all) + '<span class="fx-vs" aria-hidden="true">VS</span>' + sb(i + 1, all) + '</li>');
      h += '<p class="small muted">สาย ' + B + ' ช่อง • ' + nT + ' ทีม • BYE ' + (B - nT) + ' • เล่นจริง ' + (nT - 1) + ' เกม</p><ol class="swlist">' + pairs.join('') + '</ol>';
    } else {
      h += '<p class="small muted">League ' + slots.length + ' ทีม × ' + (d.event.legs || 1) + ' เฟส = ' + (d.event.legs || 1) * slots.length * (slots.length - 1) / 2 + ' แมตช์ (คู่ละครั้งต่อเฟส)</p><ol class="swlist">' +
        slots.map(function (id, i) { return '<li class="swpair one">' + (d.serverMode ? '<div class="slotbtn"><span class="slot-no">ทีม ' + (i + 1) + '</span>' + teamHtml(T[id].players) + '</div>' : sb(i, slots)) + '</li>'; }).join('') + '</ol>' +
        (d.serverMode ? '' : '');
    }
    if (pick && pick.d === dv.divisionId) h += '<p class="small swhint" role="status">เลือกช่อง ' + (pick.i + 1) + ' แล้ว • แตะอีกช่องเพื่อสลับ หรือแตะช่องเดิมเพื่อยกเลิก</p>';
    return h + '<div class="btn-row">' + btn('ย้อนกลับ', 'ev-undo', { cls: 'ghost', key: 'evswap', data: { d: dv.divisionId }, disabled: !undo }) +
      btn('ยืนยันสายการแข่งขัน', 'ev-confirm', { cls: 'primary', key: 'evconf:' + dv.divisionId, data: { d: dv.divisionId } }) + '</div>';
  }
  // แท็บ 4: ตารางคะแนน
  function evTabStandings(d) {
    var e = d.event, T = evTeams(d);
    return evDivs(d).map(function (dv) {
      var sec = '<section class="card" aria-labelledby="st-' + esc(dv.divisionId) + '">' + cardHead('st-' + esc(dv.divisionId), 'M5 20V11M12 20V4M19 20v-7M3 20h18', 'รุ่น ' + esc(dv.name));
      if (e.format === 'league') {
        var s = d.standings && d.standings[dv.divisionId];
        if (!s) return sec + '<p class="muted">' + (dv.status === 'schedule_pending' ? 'รอผู้จัดยืนยันตาราง' : 'ยังไม่มีตารางคะแนน') + '</p></section>';
        return sec + '<p class="small">' + (s.provisional ? badge('อันดับชั่วคราว', 'b-warn') + ' แข่งแล้ว ' + s.playedMatches + ' จาก ' + s.totalMatches + ' เกม • เกมที่ยังไม่แข่งไม่นับเป็นเสมอ' : badge('แข่งครบแล้ว', 'b-ok') + ' รวมทุกเฟส') + '</p>' +
          evTieBox(d, dv, s) +
          '<div class="tablewrap"><table class="evst"><caption class="sr-only">ตารางคะแนนรุ่น ' + esc(dv.name) + '</caption><thead><tr><th scope="col">#</th><th scope="col">ทีม</th><th scope="col" title="แข่งแล้ว">แข่ง</th><th scope="col" title="ชนะ-เสมอ-แพ้">ช-ส-พ</th><th scope="col">เหลือ</th><th scope="col">คะแนน</th></tr></thead><tbody>' +
          s.rows.map(function (r) {
            var t = T[r.entryId];
            var rk = r.rank == null ? '<span class="rk rk-q" title="รอผู้จัดตัดสินอันดับ">?</span>' : '<span class="rk rk' + r.rank + '">' + r.rank + '</span>';
            return '<tr class="' + (isMyTeam(d, r.entryId) ? 'mine' : '') + (r.rank != null && r.rank <= 3 && !s.provisional ? ' top' + r.rank : '') + '"><td>' + rk + '</td><td>' + (t ? t.players.map(pChip).join('') : '?') +
              (r.manual ? '<span class="mini-tag">ผู้จัดตัดสิน</span>' : '') + '</td><td>' + r.played + '</td><td>' + r.w + '-' + r.d + '-' + r.l + '</td><td>' + r.remaining + '</td><td><b>' + r.pts + '</b></td></tr>';
          }).join('') + '</tbody></table></div></section>';
      }
      var k = d.ko && d.ko[dv.divisionId];
      if (!k) return sec + '<p class="muted">' + (dv.status === 'schedule_pending' ? 'รอผู้จัดยืนยันสาย' : 'ยังไม่เริ่มการแข่งขัน') + '</p></section>';
      return sec + '<div class="prog"><div class="prog-bar"><i style="width:' + (k.totalMatches ? Math.round(k.playedMatches / k.totalMatches * 100) : 0) + '%"></i></div><span class="small">แข่งแล้ว ' + k.playedMatches + ' จาก ' + k.totalMatches + ' เกม</span></div>' +
        (k.known.length ? '<ol class="ranks">' + k.known.map(function (x) { var t = T[x.entryId]; return '<li><span class="rk rk' + x.rank + '">' + x.rank + '</span>' + (t ? teamHtml(t.players) : '') + '</li>'; }).join('') + '</ol>' : '') +
        '<p class="small muted">' + (k.finalPlayed ? 'จบสายแล้ว • อันดับ 1, 2, 3, 3' : 'รอผลรอบชิง') + '</p></section>';
    }).join('');
  }
  // แท็บ 5: Reward
  var CONFETTI_MS = 3500;
  /**
   * แชท 23 (ผู้ใช้ตัดสิน: ครั้งแรกเท่านั้นต่อ Season): เปิดแท็บ Reward + เซิร์ฟเวอร์บอก rewards.celebrate === true → confetti 1 ครั้ง แล้วเรียก markRewardSeen
   * กันเรียกซ้ำระหว่างหน้ายังเปิดด้วย ui.evx.seen (หน่วยความจำเท่านั้น ไม่เก็บลงเครื่อง) • ออกจากแท็บ Reward = เลิกแสดงการ์ดฉลอง
   */
  function evMaybeCelebrate() {
    var d = ui.page.event, e = d && d.event, onReward = ui.route === 'event' && ui.ev.tab === 'reward';
    if (ui.evx.celebrate && (!onReward || !e || e.eventId !== ui.evx.celebrate)) ui.evx.celebrate = '';
    if (!onReward || !e || d.celebrate !== true || ui.evx.seen[e.eventId] || readOnly()) return;
    ui.evx.seen[e.eventId] = 1;
    ui.evx.celebrate = e.eventId; ui.evx.celebrateAt = Date.now();
    evMarkSeen(e.seasonNo);
  }
  /** markRewardSeen ของตนเอง — ล้มเหลว/เน็ตหลุดไม่แจ้งผู้ใช้ (เปิดครั้งหน้าจะเห็นอีกครั้ง) */
  function evMarkSeen(seasonNo) {
    if (readOnly() || !(seasonNo >= 1)) return;
    try { Promise.resolve(evApi.cmd('markRewardSeen', actor(), { seasonNo: +seasonNo, commandId: newRid() })).then(null, function () { /* เงียบ */ }); } catch (x) { /* เงียบ */ }
  }
  function evTabReward(d) {
    var e = d.event, P = d.permissions || {};
    var MEDAL = { 1: 'แชมป์', 2: 'รองแชมป์', 3: 'อันดับ 3' };
    // แชท 22: ฉลองครั้งเดียวหลังผู้จัดกดยืนยันรางวัลในเครื่องนี้ (ไม่เก็บลงเครื่อง)
    // แชท 23: สมาชิกเห็นครั้งแรกเท่านั้น (eventView.rewards.celebrate → evMaybeCelebrate) • กระดาษโปรยเฉพาะช่วงแรก ไม่เล่นซ้ำทุกครั้งที่จออัปเดต
    var party = ui.evx.celebrate === e.eventId ? '<section class="card reward cheer-card" role="status">' + (Date.now() - ui.evx.celebrateAt < CONFETTI_MS ? '<div class="confetti" aria-hidden="true">' + new Array(14).join('<i></i>') + '</div>' : '') + '<p class="pd-cheer">' + icon(TROPHY, 'ico') + 'ประกาศรางวัลแล้ว! ยินดีด้วยกับทุกทีม</p></section>' : '';
    return party + evDivs(d).map(function (dv) {
      var rs = (d.rewards || []).filter(function (r) { return r.divisionId === dv.divisionId && r.status === 'published'; }).sort(function (a, b) { return a.rank - b.rank; });
      var sec = '<section class="card reward" aria-labelledby="rw-' + esc(dv.divisionId) + '">' + cardHead('rw-' + esc(dv.divisionId), TROPHY, 'รุ่น ' + esc(dv.name), dv.rewardText ? '<span class="small muted">' + esc(dv.rewardText) + '</span>' : '');
      if (!rs.length) return sec + '<p class="muted">ยังไม่ประกาศรางวัลรุ่นนี้ • ' + (dv.status === 'finished' ? 'รอผู้จัดยืนยัน' : 'ประกาศเมื่อผลครบและผู้จัดยืนยัน') + '</p>' +
        (P.canPublishRewards && e.status === 'in_progress' ? '<div class="btn-row">' + evBtnGo('ตรวจทานและยืนยันรางวัล', { season: e.eventId, tab: 'reward', panel: 'close' }, 'sm primary') + '</div>' : '') + '</section>';
      return sec + '<ol class="podium">' + rs.map(function (r) {
        return '<li class="pd pd' + r.rank + '"><span class="medal" aria-hidden="true">' + icon(TROPHY, 'ico') + '<b>' + r.rank + '</b></span><div><p class="pd-t">' + esc(MEDAL[r.rank] || 'อันดับ ' + r.rank) + '</p>' + teamHtml(r.players) + '</div></li>';
      }).join('') + '</ol><p class="small muted">ระดับมือ ณ วันแข่ง • ' + (e.format === 'knockout' ? 'ผู้แพ้รอบรองได้อันดับ 3 ร่วมเท่ากัน' : 'อันดับรวมหลังตัดสินเสร็จ') + '</p></section>';
    }).join('') + (P.canReopenSeason && e.status === 'finished' ? '<section class="card ev-adm-line"><div class="btn-row">' +
      evBtnGo('เปิดแก้ Season', { season: e.eventId, tab: 'reward', panel: 'reopen' }, 'sm') + '</div></section>' : '');
  }

  // ---------- R4 แชท 22: งานผู้จัดช่วงท้าย Season (contracts.md หัวข้อ 7) ----------
  // ซ่อน/เปิดปุ่มตามแฟล็กสิทธิ์จากเซิร์ฟเวอร์เท่านั้น (เซิร์ฟเวอร์ตรวจซ้ำทุกคำสั่ง) • การกระทำที่ย้อนยาก = ตรวจทาน + ติ๊กยืนยัน + หน้าต่างยืนยันอีกชั้น
  var ICO_WARN = 'M12 8v5M12 16.5v.5M10.3 3.9 2.4 18a2 2 0 0 0 1.7 3h15.8a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z';
  var ICO_SCALE = 'M12 4v16M5 20h14M6 8h12M6 8l-3 6a3 3 0 0 0 6 0zM18 8l-3 6a3 3 0 0 0 6 0z';
  function evDivName(d, id) { var x = (d.event.divisions || []).filter(function (v) { return v.divisionId === id; })[0]; return x ? x.name : ''; }
  function evTeamHtml(d, id, label) { var t = id && evTeams(d)[id]; return t ? teamHtml(t.players) : '<span class="evteam"><span class="nm">' + esc(label || 'ทีม') + '</span></span>'; }
  function evTeamTxt(d, id, label) { var t = id && evTeams(d)[id]; return t ? teamText(t.players) : (label || 'ทีม'); }
  function evPosLabel(pos) { return pos && pos.length === 2 && pos[0] !== pos[1] ? 'อันดับ ' + pos[0] + '–' + pos[1] : 'อันดับ ' + (pos && pos[0]); }
  /** ปุ่มจัดการ Season ในส่วนหัว (ผู้จัด Event/แอดมิน) */
  function evHeroTools(d) {
    var e = d.event, P = d.permissions || {}, b = [];
    if (P.canPublishRewards && e.status === 'in_progress') b.push(evBtnGo('สรุปรางวัล & ปิด Season', { season: e.eventId, tab: 'reward', panel: 'close' }, 'sm gold'));
    if (P.canReopenSeason && e.status === 'finished') b.push(evBtnGo('เปิดแก้ Season', { season: e.eventId, tab: 'reward', panel: 'reopen' }, 'sm'));
    if (P.canManageEvent && /^(published|schedule_pending|in_progress)$/.test(e.status)) b.push(evBtnGo('ยกเลิก Season', { season: e.eventId, tab: ui.ev.tab, panel: 'cancel' }, 'sm hero-danger'));
    return b.length ? '<div class="btn-row evh-tools">' + b.join('') + '</div>' : '';
  }
  /** การ์ด "ต้องจัดการ" — งานที่ต้องตัดสินก่อนปิด Season (eventAdminView.issues) */
  function evIssuesCard(d) {
    var list = (d.admin.issues || []);
    if (!list.length) return '';
    var e = d.event;
    return '<section class="card ev-issues" aria-labelledby="iss-t">' + cardHead('iss-t', ICO_WARN, 'ต้องจัดการ', '<span class="cnt-pill hot">' + list.length + '</span>') +
      '<ul class="iss-list">' + list.map(function (x) {
        var dn = evDivName(d, x.divisionId), t, s, go2;
        if (x.kind === 'fixture_review') { t = 'แมตช์ ' + (x.matchCode || '') + ' รอพิจารณา'; s = 'รุ่น ' + dn + ' • ผลรอบก่อนถูกแก้ เลือกใช้ผลเดิมหรือแข่งใหม่'; go2 = 'schedule'; }
        else if (x.kind === 'decider_needed') { t = 'รุ่น ' + dn + ' คะแนนเท่ากัน'; s = 'สร้างเกมตัดสิน' + (x.requests[0] ? ' (' + evPosLabel(x.requests[0].positions) + ')' : ''); go2 = 'standings'; }
        else { t = 'รุ่น ' + dn + ' เกมตัดสินยังวนเสมอ'; s = 'ผู้จัดเรียงอันดับเองพร้อมเหตุผล'; go2 = 'standings'; }
        return '<li class="iss k-' + esc(x.kind) + '"><span class="iss-dot" aria-hidden="true"></span><div class="iss-txt"><b>' + esc(t) + '</b><span class="small">' + esc(s) + '</span></div>' +
          evBtnGo('ไปจัดการ', { season: e.eventId, tab: go2, div: x.divisionId }, 'sm') + '</li>';
      }).join('') + '</ul></section>';
  }
  /** คะแนนเท่ากัน (League): สร้างเกมตัดสิน / ผู้จัดเรียงอันดับเอง — สมาชิกเห็นเฉพาะสถานะ */
  function evTieBox(d, dv, s) {
    var P = d.permissions || {}, A = d.admin, h = '';
    var iss = A && P.canManageEvent ? (A.issues || []).filter(function (x) { return x.divisionId === dv.divisionId; }) : [];
    var pend = (d.fixtures || []).filter(function (f) { return f.divisionId === dv.divisionId && f.stage === 'decider' && f.status !== 'played' && f.status !== 'void'; });
    iss.forEach(function (x) {
      if (x.kind === 'decider_needed') {
        h += '<div class="tie-box decider"><p class="tie-h">' + icon(ICO_SCALE, 'ico') + 'คะแนนเท่ากัน ต้องแข่งเกมตัดสิน</p>' + x.requests.map(function (q) {
          return '<div class="tie-req"><span class="tie-pos">ชิง' + esc(evPosLabel(q.positions)) + '</span><ul class="tie-teams">' + q.teams.map(function (id) { return '<li>' + evTeamHtml(d, id) + '</li>'; }).join('') + '</ul></div>';
        }).join('') + ''+
          '<div class="btn-row">' + btn('สร้างเกมตัดสิน', 'ev-decider', { cls: 'primary', key: 'evdc:' + dv.divisionId, data: { d: dv.divisionId, n: dv.name } }) + '</div></div>';
      } else if (x.kind === 'organizer_decision') {
        x.groups.forEach(function (g, gi) {
          var mk = dv.divisionId + ':' + gi, ord = ui.evx.ms[mk];
          if (!ord || ord.slice().sort().join('|') !== g.teams.slice().sort().join('|')) ord = ui.evx.ms[mk] = g.teams.slice();
          var rk = 'ms:' + mk;
          h += '<div class="tie-box organizer"><p class="tie-h">' + icon(ICO_SCALE, 'ico') + 'เกมตัดสินยังวนเสมอ • ' + esc(evPosLabel(g.positions)) + '</p>' +
            '<p class="small">แต่ละทีมชนะกันเองเท่ากัน ระบบจัดอันดับให้ไม่ได้</p>' +
            '<ol class="ms-list">' + ord.map(function (id, i) {
              var r = g.positions[0] + i;
              return '<li><span class="rk rk' + r + '">' + r + '</span><span class="ms-team">' + evTeamHtml(d, id) + '</span><span class="ms-btns">' +
                btn('▲', 'ev-ms-move', { cls: 'sm ghost icon-btn', data: { k: mk, i: i, v: -1 }, disabled: i === 0, aria: 'เลื่อนขึ้น ' + evTeamTxt(d, id) }) +
                btn('▼', 'ev-ms-move', { cls: 'sm ghost icon-btn', data: { k: mk, i: i, v: 1 }, disabled: i === ord.length - 1, aria: 'เลื่อนลง ' + evTeamTxt(d, id) }) + '</span></li>';
            }).join('') + '</ol>' +
            '<label class="field">เหตุผล (บังคับ • เก็บเป็นหลักฐาน)<input type="text" maxlength="200" data-model="ev.reason.' + esc(rk) + '" data-fk="' + esc(rk) + '" value="' + esc(ui.ev.reason[rk] || '') + '" placeholder="เช่น ตกลงใช้ผลต่างแต้มรวม"></label>' + evErrLine(rk) +
            '<div class="btn-row">' + btn('บันทึกอันดับ', 'ev-ms-save', { cls: 'primary', key: 'evms:' + mk, data: { k: mk, d: dv.divisionId, g: gi } }) + '</div></div>';
        });
      }
    });
    if (pend.length) h += '<p class="note wait">เกมตัดสินรอแข่ง: ' + esc(pend.map(function (f) { return f.matchCode; }).join(', ')) + ' • อันดับที่เท่ากันจะสรุปหลังแข่งจบ</p>';
    else if (!iss.length && s.needsDecider) h += '<p class="note wait">คะแนนเท่ากันในอันดับต้น ๆ • รอเกมตัดสิน</p>';
    if (!iss.length && s.needsOrganizer) h += '<p class="note wait">เกมตัดสินยังวนเสมอ • รอผู้จัดตัดสินอันดับ</p>';
    return h;
  }
  /** สิ่งที่ยังค้างก่อนปิด Season (แสดงผลเท่านั้น — เซิร์ฟเวอร์ตรวจซ้ำตอนยืนยัน) */
  function evCloseBlockers(d) {
    var A = d.admin || {}, pv = A.rewardPreview || [], out = [], e = d.event;
    (A.issues || []).forEach(function (x) {
      var dn = evDivName(d, x.divisionId);
      out.push({ t: x.kind === 'fixture_review' ? 'แมตช์ ' + x.matchCode + ' (รุ่น ' + dn + ') รอพิจารณา' : x.kind === 'decider_needed' ? 'รุ่น ' + dn + ' คะแนนเท่ากัน ต้องสร้างเกมตัดสิน' : 'รุ่น ' + dn + ' เกมตัดสินวนเสมอ รอผู้จัดเรียงอันดับ',
        go: { season: e.eventId, tab: x.kind === 'fixture_review' ? 'schedule' : 'standings', div: x.divisionId } });
    });
    (d.fixtures || []).filter(function (f) { return f.status === 'in_program'; }).forEach(function (f) {
      out.push({ t: 'แมตช์ ' + f.matchCode + ' (รุ่น ' + evDivName(d, f.divisionId) + ') อยู่ใน Program รอผล', go: { season: e.eventId, tab: 'schedule', div: f.divisionId } });
    });
    e.divisions.forEach(function (dv) {
      if (dv.status === 'cancelled') return;
      var has = pv.some(function (r) { return r.divisionId === dv.divisionId; }), hasIss = (A.issues || []).some(function (x) { return x.divisionId === dv.divisionId; });
      if (!has && !hasIss) out.push({ t: 'รุ่น ' + dv.name + (dv.status === 'open' ? ' ยังไม่เริ่มแข่ง' : ' ยังแข่งไม่จบ / รอเกมตัดสิน'), go: { season: e.eventId, tab: 'schedule', div: dv.divisionId } });
    });
    return out;
  }
  function evPanelHead(title, sub, cls) {
    return '<div class="pn-head ' + (cls || '') + '">' + btn('‹ กลับ', 'ev-panel-back', { cls: 'sm ghost' }) + '<div><h2 class="pn-t">' + esc(title) + '</h2><p class="small muted">' + esc(sub) + '</p></div></div>';
  }
  /** 1) ยืนยันรางวัล/ปิด Season: ตรวจงานค้าง → ตรวจผู้ได้รางวัล → ติ๊ก + ยืนยันในหน้าต่าง */
  function evClosePanel(d) {
    var e = d.event, A = d.admin || {}, pv = A.rewardPreview || [];
    var h = evPanelHead('สรุปรางวัลและปิด Season', 'Season ' + e.seasonNo + ' · ' + e.name);
    if (e.status === 'finished') return h + '<p class="note ok">ปิด Season นี้แล้ว • ดูรางวัลที่แท็บ Reward</p><div class="btn-row">' + evBtnGo('ดูรางวัล', { season: e.eventId, tab: 'reward' }, 'primary') + '</div>';
    if (e.status !== 'in_progress') return h + '<p class="note">ปิด Season ได้เมื่ออยู่ในช่วงแข่งขันเท่านั้น</p>';
    var bl = evCloseBlockers(d), step = bl.length ? 1 : ui.evx.closeAck ? 3 : 2;
    h += '<ol class="stepper big" aria-label="ขั้นตอนปิด Season">' + ['ตรวจงานค้าง', 'ตรวจผู้ได้รางวัล', 'ยืนยัน'].map(function (s, i) {
      return '<li class="' + (i + 1 < step ? 'done' : i + 1 === step ? 'now' : '') + '"' + (i + 1 === step ? ' aria-current="step"' : '') + '>' + esc(s) + '</li>'; }).join('') + '</ol>';
    h += '<section class="card" aria-labelledby="cl1-t">' + cardHead('cl1-t', ICO_WARN, '1. งานค้าง', bl.length ? '<span class="cnt-pill hot">' + bl.length + '</span>' : badge('ครบแล้ว', 'b-ok')) +
      (bl.length ? '<ul class="iss-list">' + bl.map(function (x) { return '<li class="iss"><span class="iss-dot" aria-hidden="true"></span><div class="iss-txt"><b>' + esc(x.t) + '</b></div>' + evBtnGo('ไปจัดการ', x.go, 'sm') + '</li>'; }).join('') + '</ul>' +
        '<p class="small muted">จัดการให้ครบก่อน จึงปิด Season ได้</p>' : '<p class="note ok">ทุกรุ่นแข่งจบ ไม่มีแมตช์ค้างหรือเรื่องรอตัดสิน</p>') + '</section>';
    var MEDAL = { 1: 'แชมป์', 2: 'รองแชมป์', 3: 'อันดับ 3' };
    h += '<section class="card" aria-labelledby="cl2-t">' + cardHead('cl2-t', TROPHY, '2. ผู้ได้รางวัล (ตัวอย่าง)', badge('ยังไม่ประกาศ', 'b-muted')) +
      e.divisions.filter(function (dv) { return dv.status !== 'cancelled'; }).map(function (dv) {
        var rs = pv.filter(function (r) { return r.divisionId === dv.divisionId; }).sort(function (a, b) { return a.rank - b.rank; });
        return '<div class="pv-div"><p class="pv-h"><b>รุ่น ' + esc(dv.name) + '</b>' + (dv.rewardText ? ' <span class="small muted">' + esc(dv.rewardText) + '</span>' : '') + '</p>' +
          (rs.length ? '<ol class="podium pv">' + rs.map(function (r) {
            return '<li class="pd pd' + r.rank + '"><span class="medal" aria-hidden="true">' + icon(TROPHY, 'ico') + '<b>' + r.rank + '</b></span><div><p class="pd-t">' + esc(MEDAL[r.rank] || 'อันดับ ' + r.rank) +
              (r.byWalkover ? ' <span class="mini-tag">ชนะผ่าน</span>' : '') + '</p>' + evTeamHtml(d, r.entryId, r.label) + '</div></li>';
          }).join('') + '</ol>' : '<p class="small muted">ยังสรุปอันดับรุ่นนี้ไม่ได้</p>') + '</div>';
      }).join('') + '</section>';
    h += '<section class="card cl-final" aria-labelledby="cl3-t">' + cardHead('cl3-t', 'shield', '3. ยืนยัน') +
      '<ul class="fx-effects"><li>สมาชิกเห็นรางวัลทันที (แท็บ Reward และหน้า Home)</li><li>ผลทุกแมตช์ของ Season นี้ <b>ล็อก</b> แก้ไม่ได้</li><li>ถ้าพบผลผิด แอดมินเปิดแก้ได้พร้อมเหตุผล แล้วยืนยันรางวัลชุดใหม่ (ชุดเดิมเก็บเป็นประวัติ)</li></ul>' +
      '<label class="check big-check"><input type="checkbox" data-model="evx.closeAck"' + (ui.evx.closeAck ? ' checked' : '') + (bl.length ? ' disabled' : '') + '> ฉันตรวจรายชื่อผู้ได้รางวัลทุกรุ่นแล้ว</label>' + evErrLine('close') +
      '<div class="btn-row">' + btn('ยังไม่ปิด', 'ev-panel-back', { cls: 'ghost' }) + btn('ยืนยันรางวัลและปิด Season', 'ev-close', { cls: 'gold-solid', key: 'evclose', disabled: !!bl.length, title: bl.length ? 'จัดการงานค้างก่อน' : '' }) + '</div></section>';
    return h;
  }
  /** 6) ยกเลิก Season: อธิบายผล + เหตุผล + ติ๊ก (ชั้นที่ 1) → หน้าต่างยืนยัน (ชั้นที่ 2) */
  function evCancelPanel(d) {
    var e = d.event;
    var h = evPanelHead('ยกเลิก Season', 'Season ' + e.seasonNo + ' · ' + e.name, 'danger');
    if (e.status === 'cancelled') return h + '<p class="note">ยกเลิก Season นี้แล้ว</p>';
    if (e.status === 'finished') return h + '<p class="note err">ปิด Season แล้ว ยกเลิกไม่ได้</p>';
    var live = (d.fixtures || []).filter(function (f) { return f.status === 'in_program'; }).length;
    return h + '<section class="card danger-card" aria-labelledby="cn-t">' + cardHead('cn-t', ICO_WARN, 'ก่อนยกเลิก อ่านผลที่จะเกิด') +
      '<ul class="fx-effects"><li>สมาชิกเห็นป้าย <b>ยกเลิก</b> พร้อมเหตุผลที่คุณใส่</li><li>หยุดรับสมัคร หยุดส่งแมตช์ ใบสมัคร/คำเชิญที่ค้างใช้ต่อไม่ได้</li>' +
      '<li>เกมที่เล่นไปแล้วยังอยู่ในประวัติก๊วน คะแนนก๊วนไม่หาย</li><li><b>ย้อนกลับไม่ได้</b> ถ้าจะจัดใหม่ให้สร้าง Season ใหม่</li></ul>' +
      (live ? '<p class="note err">มีแมตช์อยู่ใน Program ' + live + ' แมตช์ (รุ่นที่เปิดอยู่) • ให้ผู้จัดของรอบคืนแมตช์ก่อน</p>' : '') +
      '<label class="field">เหตุผลที่ยกเลิก (บังคับ • สมาชิกเห็น)<textarea rows="3" maxlength="300" data-model="ev.reason.cancel" data-fk="cancel" placeholder="เช่น สนามปิดปรับปรุงทั้งเดือน">' + esc(ui.ev.reason.cancel || '') + '</textarea></label>' + evErrLine('cancel-r') +
      '<label class="check big-check"><input type="checkbox" data-model="evx.cancelAck"' + (ui.evx.cancelAck ? ' checked' : '') + '> ฉันเข้าใจว่ายกเลิกแล้วย้อนกลับไม่ได้</label>' + evErrLine('cancel-a') +
      '<div class="btn-row">' + btn('ไม่ยกเลิก', 'ev-panel-back', { cls: 'primary' }) + btn('ยกเลิก Season นี้', 'ev-cancel', { cls: 'danger-solid', key: 'evcancel' }) + '</div></section>';
  }
  /** 7) เปิดแก้ Season (แอดมิน): เหตุผล + ติ๊ก → หน้าต่างยืนยัน */
  function evReopenPanel(d) {
    var e = d.event;
    var h = evPanelHead('เปิดแก้ Season', 'Season ' + e.seasonNo + ' · ' + e.name, 'warn');
    if (e.status !== 'finished') return h + '<p class="note">Season นี้ยังไม่ได้ปิด ไม่ต้องเปิดแก้</p>';
    return h + '<section class="card warn-card" aria-labelledby="ro-t">' + cardHead('ro-t', ICO_WARN, 'เปิดแก้แล้วเกิดอะไรขึ้น') +
      '<ul class="fx-effects"><li>Season กลับเป็น <b>กำลังแข่งขัน</b> แก้ผล/ตัดสินอันดับได้อีกครั้ง</li><li>รางวัลเดิมยังแสดงจนกว่าผู้จัดจะยืนยันรางวัลชุดใหม่ (ชุดเดิมเก็บเป็นประวัติ)</li><li>เหตุผลถูกบันทึกในประวัติระบบ</li></ul>' +
      '<label class="field">เหตุผลที่เปิดแก้ (บังคับ)<textarea rows="3" maxlength="300" data-model="ev.reason.reopen" data-fk="reopen" placeholder="เช่น บันทึกผลแมตช์ L04 สลับทีม">' + esc(ui.ev.reason.reopen || '') + '</textarea></label>' + evErrLine('reopen-r') +
      '<label class="check big-check"><input type="checkbox" data-model="evx.reopenAck"' + (ui.evx.reopenAck ? ' checked' : '') + '> ฉันจะยืนยันรางวัลใหม่หลังแก้เสร็จ</label>' + evErrLine('reopen-a') +
      '<div class="btn-row">' + btn('ไม่เปิดแก้', 'ev-panel-back', { cls: 'ghost' }) + btn('เปิดแก้ Season', 'ev-reopen', { cls: 'warn-solid', key: 'evreopen' }) + '</div></section>';
  }

  // ---------- ฟอร์มสร้าง/แก้ Event 3 ขั้น (ร่างเก็บที่เซิร์ฟเวอร์ status:'draft' — ไม่เก็บในเครื่อง) ----------
  function toLocal(ms) { return ms ? new Date(ms + 7 * 3600000).toISOString().slice(0, 16) : ''; }
  function fromLocal(v) { if (!v) return null; var t = Date.parse(v + ':00+07:00'); return isNaN(t) ? null : t; }
  function evfBlank() { return { name: '', regOpen: '', regClose: '', playStart: '', playEnd: '', format: '', legs: '1', cover: '', description: '', rules: '', divisions: [] }; }
  function evfFromEvent(e) {
    return { name: e.name || '', regOpen: toLocal(e.regOpenAt), regClose: toLocal(e.regCloseAt), playStart: toLocal(e.playStartAt), playEnd: toLocal(e.playEndAt), format: e.format || '',
      legs: String(e.legs || 1), cover: e.coverImageUrl || '', description: e.description || '', rules: e.rulesText || '',
      divisions: e.divisions.map(function (dv) { return { divisionId: dv.divisionId, name: dv.name, capLevel: dv.capLevel, allowedLevels: dv.allowedLevels.slice(), rewardText: dv.rewardText || '', requireCoreOne: !!dv.requireCoreOne }; }) };
  }
  function evfPayload() {
    var f = ui.evf.f;
    return { eventId: ui.evf.eventId || undefined, expectedVersion: ui.evf.version != null ? ui.evf.version : undefined, name: f.name.trim(), regOpenAt: fromLocal(f.regOpen), regCloseAt: fromLocal(f.regClose),
      playStartAt: fromLocal(f.playStart), playEndAt: fromLocal(f.playEnd), format: f.format || null, legs: f.format === 'league' ? +f.legs : null, coverImageUrl: f.cover.trim(),
      description: f.description, rulesText: f.rules,
      divisions: f.divisions.map(function (dv) { return { divisionId: dv.divisionId, name: dv.name, capLevel: dv.capLevel, allowedLevels: L.LEVELS.filter(function (c) { return dv.allowedLevels.indexOf(c) !== -1; }), rewardText: dv.rewardText, requireCoreOne: !!dv.requireCoreOne }; }) };
  }
  /** ตรวจฝั่งหน้าจอ (เซิร์ฟเวอร์ตรวจซ้ำ) — คืน { s1:[...], s2:[...], warn:[...] } */
  function evfCheck() {
    var f = ui.evf.f, p = evfPayload(), s1 = [], s2 = [], warn = [];
    if (!p.name) s1.push('กรอกชื่อ Event');
    if (!p.regOpenAt || !p.regCloseAt) s1.push('กำหนดวันเวลาเปิดและปิดรับสมัคร'); else if (p.regOpenAt >= p.regCloseAt) s1.push('เวลาเปิดรับสมัครต้องก่อนเวลาปิด');
    if (!p.playStartAt || !p.playEndAt) s1.push('กำหนดวันเริ่มและสิ้นสุดการแข่งขัน'); else if (p.playStartAt >= p.playEndAt) s1.push('วันเริ่มแข่งต้องก่อนวันสิ้นสุด');
    if (p.coverImageUrl && !/^https:\/\/\S+$/i.test(p.coverImageUrl)) s1.push('ลิงก์รูปปกต้องขึ้นต้นด้วย https://');
    if (p.regCloseAt && p.playStartAt && p.regCloseAt > p.playStartAt) warn.push('ช่วงรับสมัครซ้อนช่วงแข่งขัน (ปิดรับ ' + evDT(p.regCloseAt) + ' หลังวันเริ่มแข่ง ' + evDT(p.playStartAt) + ') • สร้างสายจริงได้หลังปิดรับเท่านั้น');
    if (!f.format) s2.push('เลือกประเภทการแข่งขัน');
    if (!f.divisions.length) s2.push('เพิ่มรุ่นอย่างน้อย 1 รุ่น');
    var names = {};
    f.divisions.forEach(function (dv, i) {
      var n = String(dv.name || '').trim(), key = n.toLowerCase();
      if (!n) s2.push('รุ่นที่ ' + (i + 1) + ': ตั้งชื่อรุ่น'); else if (names[key]) s2.push('ชื่อรุ่น "' + n + '" ซ้ำ'); else names[key] = 1;
      if (!dv.allowedLevels.length) s2.push('รุ่น ' + (n || i + 1) + ': เลือกมือที่รับอย่างน้อย 1 ระดับ');
    });
    return { s1: s1, s2: s2, warn: warn };
  }
  function evfEnsure(d) {
    var key = ui.ev.form;
    if (ui.evf && ui.evf.key === key) return true;
    if (key === 'new') { ui.evf = { key: 'new', eventId: null, seasonNo: null, version: null, f: evfBlank(), dirty: false, showErr: false }; return true; }
    var e = d.event && d.event.eventId === key ? d.event : null;
    if (!e) return false;
    ui.evf = { key: key, eventId: e.eventId, seasonNo: e.seasonNo, version: e.version, status: e.status, f: evfFromEvent(e), dirty: false, showErr: false };
    return true;
  }
  function evFormPage(d) {
    var P = d.permissions || {};
    if (!P.canManageEvent) return stateFrame('forbidden', 'สร้างหรือแก้ Event ได้เฉพาะผู้จัด Event และแอดมิน');
    if (!evfEnsure(d)) return stateFrame('error', 'ไม่พบร่าง Event นี้ หรือคุณไม่มีสิทธิ์แก้');
    var F = ui.evf, f = F.f, step = ui.ev.step, chk = evfCheck();
    var steps = ['รายละเอียด', 'รุ่นและรูปแบบ', 'ตรวจสอบก่อนเผยแพร่'];
    var h = '<div class="evf-head"><p class="evf-season">' + (F.seasonNo ? 'Season ' + F.seasonNo : 'Season — ระบบกำหนดเลขเมื่อบันทึกร่างครั้งแรก') + (F.status && F.status !== 'draft' ? ' ' + badge('เผยแพร่แล้ว', 'b-ok') : F.eventId ? ' ' + badge('ร่างบนเซิร์ฟเวอร์', 'b-muted') : '') + '</p>' +
      '<ol class="stepper big" aria-label="ขั้นตอนสร้าง Event">' + steps.map(function (s, i) { return '<li class="' + (i + 1 < step ? 'done' : i + 1 === step ? 'now' : '') + '"' + (i + 1 === step ? ' aria-current="step"' : '') + '>' + esc(s) + '</li>'; }).join('') + '</ol></div>';
    function errs(list) { return F.showErr && list.length ? '<ul class="note errs" role="alert">' + list.map(function (x) { return '<li>' + esc(x) + '</li>'; }).join('') + '</ul>' : ''; }
    if (step === 1) {
      h += '<section class="card formgrid evf">' + errs(chk.s1) +
        '<label class="field">ชื่อ Event <span class="req">*</span><input type="text" maxlength="80" data-model="evf.f.name" data-fk="evf-name" value="' + esc(f.name) + '" placeholder="เช่น ศึกชิง…"></label>' +
        '<fieldset class="fs"><legend>ระยะเวลาลงทะเบียน (เวลาไทย)</legend><div class="row2"><label class="field">เปิดรับ<input type="datetime-local" data-model="evf.f.regOpen" value="' + esc(f.regOpen) + '"></label>' +
        '<label class="field">ปิดรับ<input type="datetime-local" data-model="evf.f.regClose" value="' + esc(f.regClose) + '"></label></div></fieldset>' +
        '<fieldset class="fs"><legend>ช่วงแข่งขันของทั้ง Event</legend><div class="row2"><label class="field">เริ่ม<input type="datetime-local" data-model="evf.f.playStart" value="' + esc(f.playStart) + '"></label>' +
        '<label class="field">สิ้นสุด<input type="datetime-local" data-model="evf.f.playEnd" value="' + esc(f.playEnd) + '"></label></div></fieldset>' +
        '<label class="field">ลิงก์รูปปก (https:// ไม่บังคับ)<input type="url" inputmode="url" data-model="evf.f.cover" value="' + esc(f.cover) + '" placeholder="https://…"></label>' +
        '<p class="small muted">รูปโหลดไม่ได้ แบนเนอร์ยังแสดงข้อความและปุ่มได้ตามปกติ</p>' +
        '<label class="field">คำอธิบาย<textarea rows="3" maxlength="1000" data-model="evf.f.description">' + esc(f.description) + '</textarea></label>' +
        '<label class="field">กติกาเฉพาะ<textarea rows="3" maxlength="1000" data-model="evf.f.rules">' + esc(f.rules) + '</textarea></label></section>';
    } else if (step === 2) {
      h += '<section class="card evf">' + errs(chk.s2) + '<p class="field-l">ประเภทการแข่งขัน (ทั้ง Event)</p><div class="seg big" role="group">' +
        [['knockout', 'Knockout แพ้คัดออก'], ['league', 'League พบกันหมด']].map(function (x) { return '<button type="button" data-act="evf-set" data-k="format" data-v="' + x[0] + '" aria-pressed="' + (f.format === x[0]) + '">' + x[1] + '</button>'; }).join('') + '</div>' +
        (f.format === 'league' ? '<label class="field">จำนวนครั้งที่แต่ละสองทีมพบกัน<select data-model="evf.f.legs">' + [1, 2, 3, 4, 5].map(function (n) { return opt(String(n), n + ' ครั้ง (' + n + ' เฟส)', f.legs === String(n)); }).join('') + '</select></label>' : '') +
        '</section>' + f.divisions.map(function (dv, i) {
          var base = 'evf.f.divisions.' + i + '.';
          return '<section class="card evf div-card" aria-label="รุ่นที่ ' + (i + 1) + '"><div class="row between"><b>รุ่นที่ ' + (i + 1) + '</b>' + btn('ลบรุ่น', 'evf-del-div', { cls: 'sm ghost', data: { i: i } }) + '</div>' +
            '<div class="row2"><label class="field">ชื่อรุ่น<input type="text" maxlength="30" data-model="' + base + 'name" data-fk="evf-dn-' + i + '" value="' + esc(dv.name) + '"></label>' +
            '<label class="field">เพดานมือ<select data-model="evf.cap.' + i + '">' + L.LEVELS.map(function (c) { return opt(c, c + ' (' + lvVal(c) + ')', dv.capLevel === c); }).join('') + '</select></label></div>' +
            '<p class="field-l">มือที่รับ (เลือกทีละระดับหรือทั้งกลุ่ม ไม่เติมระดับระหว่างกลางให้เอง)</p><div class="grp-row">' + LV_GROUPS.map(function (g) {
              var avail = g[1].filter(function (c) { return lvVal(c) <= lvVal(dv.capLevel); }), all = avail.length && avail.every(function (c) { return dv.allowedLevels.indexOf(c) !== -1; });
              return '<button type="button" class="chip" data-act="evf-grp" data-i="' + i + '" data-g="' + g[0] + '" aria-pressed="' + !!all + '"' + (avail.length ? '' : ' disabled') + '>ทุกมือ ' + g[0] + '</button>';
            }).join('') + '</div><div class="lvpick">' + L.LEVELS.map(function (c) {
              var on = dv.allowedLevels.indexOf(c) !== -1, over = lvVal(c) > lvVal(dv.capLevel);
              return '<button type="button" class="lvb" data-act="evf-lv" data-i="' + i + '" data-l="' + esc(c) + '" aria-pressed="' + on + '"' + (over ? ' disabled title="เกินเพดาน"' : '') + '>' + esc(c) + '</button>';
            }).join('') + '</div>' +
            '<label class="field">ข้อความรางวัล (ไม่บังคับ • ไม่ต้องใส่จำนวนเงิน)<input type="text" maxlength="120" data-model="' + base + 'rewardText" value="' + esc(dv.rewardText) + '"></label></section>';
        }).join('') + '<div class="btn-row">' + btn('+ เพิ่มรุ่น', 'evf-add-div', { cls: '' }) + (f.divisions.length ? '' : btn('เพิ่ม P / S / N (เพดานมาตรฐาน)', 'evf-std-divs', { cls: 'ghost' })) + '</div>';
    } else {
      var p = evfPayload(), all = chk.s1.concat(chk.s2);
      h += '<section class="card evf">' + cardHead('rv-t', 'list', 'สรุปก่อนเผยแพร่') +
        '<dl class="evb-dl light"><div><dt>ชื่อ</dt><dd>' + esc(p.name || '—') + '</dd></div><div><dt>ประเภท</dt><dd>' + esc(fmtLabel(p)) + '</dd></div>' +
        '<div><dt>รับสมัคร</dt><dd>' + esc(evRange(p.regOpenAt, p.regCloseAt)) + '</dd></div><div><dt>แข่งขัน</dt><dd>' + esc(evRange(p.playStartAt, p.playEndAt)) + '</dd></div></dl>' +
        (all.length ? '<ul class="note errs" role="alert">' + all.map(function (x) { return '<li>' + esc(x) + '</li>'; }).join('') + '</ul>' : '<p class="note ok">ข้อมูลครบ เผยแพร่ได้</p>') +
        (chk.warn.length ? '<ul class="note warn">' + chk.warn.map(function (x) { return '<li>' + esc(x) + '</li>'; }).join('') + '</ul>' : '') + '</section>' +
        p.divisions.map(function (dv, i) {
          return '<section class="card evf"><b>รุ่น ' + esc(dv.name || '?') + '</b> <span class="small muted">เพดาน ' + esc(dv.capLevel) + '</span>' + lvGrid(dv) + divExamples(dv) +
            '<label class="check"><input type="checkbox" data-model="evf.core.' + i + '"' + (dv.requireCoreOne ? ' checked' : '') + '> ตัวเลือกเสริม: ต้องมีอย่างน้อย 1 คนอยู่ในกลุ่มมือประจำรุ่น</label>' +
            '</section>';
        }).join('');
    }
    h += '<div class="evf-foot">' + (step > 1 ? btn('‹ ย้อนกลับ', 'evf-step', { cls: 'ghost', data: { s: step - 1 } }) : btn('ออกจากฟอร์ม', 'evf-exit', { cls: 'ghost' })) +
      btn(F.eventId ? 'บันทึกร่าง' : 'บันทึกร่าง (รับเลข Season)', 'evf-save', { key: 'evf-save' }) +
      (step < 3 ? btn('ถัดไป ›', 'evf-step', { cls: 'primary', data: { s: step + 1 } }) : btn('เผยแพร่', 'evf-publish', { cls: 'primary', key: 'evf-save', disabled: !!(chk.s1.length || chk.s2.length) || F.status === 'published' })) + '</div>';
    return h;
  }
  function divExamples(dv) {
    var al = dv.allowedLevels; if (!al.length) return '';
    var srt = L.LEVELS.filter(function (c) { return al.indexOf(c) !== -1; }), lines = [];
    lines.push('<li class="ok-line">✓ ' + esc(srt[0]) + ' คู่ ' + esc(srt[srt.length - 1]) + ' สมัครได้</li>');
    var above = L.LEVELS.filter(function (c) { return lvVal(c) > lvVal(dv.capLevel); });
    if (above.length) lines.push('<li>✗ ' + esc(above[above.length - 1]) + ' คู่ ' + esc(srt[srt.length - 1]) + ' สมัครไม่ได้ — ' + esc(above[above.length - 1]) + ' เกินเพดาน ' + esc(dv.capLevel) + ' (ไม่ใช้ค่าเฉลี่ย)</li>');
    var no = L.LEVELS.filter(function (c) { return al.indexOf(c) === -1 && lvVal(c) <= lvVal(dv.capLevel); });
    if (no.length) lines.push('<li>✗ ' + esc(no[no.length - 1]) + ' คู่ ' + esc(no[no.length - 1]) + ' สมัครไม่ได้ — ไม่ได้เปิดรับมือ ' + esc(no[no.length - 1]) + '</li>');
    return '<ul class="examples small">' + lines.join('') + '</ul>';
  }

  // ---------- เมนูล่าง 5 ช่อง (X10) ----------
  // R4-B: "ระดับมือ / บทบาท" / "ยืนยันระดับมือ" อยู่หน้าตั้งค่า (เฟืองมุมขวาบน)
  // แชท 24 (ผู้ใช้สั่ง): Home | ประลองยุทธ | โปรแกรม | คะแนน | ค่าใช้จ่าย — ไม่มี "เพิ่มเติม" แล้ว
  //   เกมส์ย้อนหลัง (#/history) และจัดคู่ของผู้จัด (#/matching) = หน้าย่อยของโปรแกรม (แท็บย่อยด้านบน) → ไฮไลต์ "โปรแกรม"
  var NAV5 = ['home', 'event', 'program', 'table', 'expenses'];
  var PROG_SUB = { program: 1, history: 1, matching: 1 };
  function navParent(r) { return PROG_SUB[r] ? 'program' : r; }
  function navHtml5() {
    var ok = function (r) { return ROUTES[r] && ROUTES[r].roles.indexOf(ui.role) !== -1; };
    var cur = navParent(ui.route);
    function link(r) {
      return '<a href="#/' + r + '"' + (cur === r ? ' aria-current="page"' : '') + '><span class="nav-ico">' + icon(ROUTES[r].icon, 'ico') + mrDot(r) + '</span><span>' + esc(ROUTES[r].label) + '</span></a>';
    }
    return '<nav class="nav nav5" aria-label="เมนูหลัก">' + NAV5.filter(ok).map(link).join('') + '</nav>';
  }
  /** แชท 24: แท็บย่อยของโปรแกรม (โปรแกรม | เกมส์ย้อนหลัง | จัดคู่ของผู้จัดของรอบ + จุดแดงคำขอ) — ลิงก์ hash = ย้อนกลับได้, เปลี่ยนทันที (โครงกำลังโหลดถ้าต้องรอ) */
  function progTabsHtml() {
    if (!EVENT_UI || ui.role === 'newcomer' || !PROG_SUB[ui.route] || !ROUTES.history || !ROUTES.program) return '';
    var items = [['program', 'โปรแกรม'], ['history', 'เกมส์ย้อนหลัง']];
    if (ROUTES.matching && ROUTES.matching.roles.indexOf(ui.role) !== -1) items.push(['matching', 'จัดคู่']);
    items = items.filter(function (t) { return ROUTES[t[0]].roles.indexOf(ui.role) !== -1; });
    if (items.length < 2) return '';
    return '<div class="ctabs ptabs" role="tablist" aria-label="หน้าย่อยของโปรแกรม">' + items.map(function (t) {
      var on = ui.route === t[0];
      return '<a href="#/' + t[0] + '"' + (on ? ' aria-current="page"' : '') + ' role="tab" class="ctab" data-ptab="' + t[0] + '" aria-selected="' + on + '">' +
        '<span class="ctab-ico" aria-hidden="true">' + icon(ROUTES[t[0]].icon) + '</span><span class="ctab-l">' + esc(t[1]) + '</span>' +
        (t[0] === 'matching' ? mrDot('matching').replace('nav-dot', 'nav-dot ptab-dot') : '') + '</a>';
    }).join('') + '</div>';
  }

  function setPath(path, v) {
    var parts = path.split('.'), o = ui;
    for (var i = 0; i < parts.length - 1; i++) { if (o[parts[i]] == null) o[parts[i]] = {}; o = o[parts[i]]; }
    o[parts[parts.length - 1]] = v;
  }
  function mtModel() { return ui.page.matching; }
  function resetDraft() { ui.mt.plan = null; ui.mt.dedit = null; ui.mt.check = null; ui.mt.showSuggest = false; ui.mt.waivedThisRound = false; }
  /** R3-F: ตรวจร่างที่ผู้จัดแก้ด้วย checkManual (กฎเดียวกับจัดเอง) — ไม่บันทึก */
  function checkDraft(g, slots) {
    var p = ui.mt.plan, d = mtModel();
    return api.tools.check(d, { teamA: slots.slice(0, 2), teamB: slots.slice(2), format: p.format, minLevel: p.minLevel, pairType: p.pairType, draftId: g.draftId || nextDraftId(d) });
  }
  /** เลือกครบ 4 ช่อง = จัดเอง → ตรวจด้วย checkManual ทันที (ไม่บันทึก) */
  function runCheckManual() {
    var m = ui.mt, d = mtModel();
    if (!d || m.slots.some(function (x) { return !x; })) { m.check = null; render(); return; }
    m.check = api.tools.check(d, { teamA: m.slots.slice(0, 2), teamB: m.slots.slice(2), format: m.format || 'normal', minLevel: m.minLevel || null, pairType: m.pairType || null, draftId: 'MANUAL' });
    render();
  }
  function runPlan(fill) {
    var m = ui.mt, d = mtModel(); if (!d) return;
    m.plan = api.tools.plan(d, { slots: m.slots, format: m.format || 'normal', minLevel: m.minLevel || null, pairType: m.pairType || null, count: +m.count || 1, fillAll: !!fill });
    m.dedit = null; m.waivedThisRound = false; render();
  }
  function runEditCheck() {
    var e = ui.mt.edit, d = mtModel(); if (!e || !d) return;
    var q = d.queue.filter(function (x) { return x.gameId === e.gameId; })[0]; if (!q) { ui.mt.edit = null; return; }
    e.check = e.slots.some(function (x) { return !x; }) ? null : api.tools.check(d, { teamA: e.slots.slice(0, 2), teamB: e.slots.slice(2), format: q.format, minLevel: q.minLevel, pairType: q.pairType, draftId: q.gameId, exceptGameId: q.gameId });
  }
  function restWarn(r) {
    var w = r && r.data && r.data.restRoundWarning;
    if (w && w.length) toast('เตือน (ไม่บล็อก): ' + w.slice(0, 2).map(function (x) { return x.message; }).join(' • '));
  }
  function slotsHint() { return ui.mt.slots.filter(Boolean).length; }
  function queueGame(id) { return (mtModel() ? mtModel().queue : []).filter(function (x) { return x.gameId === id; })[0]; }
  function anyGame(id) { var d = mtModel(); return d ? d.queue.concat(d.active).filter(function (x) { return x.gameId === id; })[0] : null; }
  function call(g, court, extra) {
    var q = queueGame(g); if (!q) return;
    act('call', function (a, rid) {
      return api.callToCourt(a, Object.assign({ gameId: g, courtId: court, startNow: true, expectedVersion: q.version, expectedQueueVersion: mtModel().queueVersion, commandId: rid }, extra || {}));
    }, 'เริ่มเกมสนาม ' + court + ' แล้ว');
  }
  var H = {
    reload: function () { load(); },
    // (43) ปุ่ม "ล็อกอินใหม่" ในจออธิบายตอนหยุดล็อกอิน — กดเองเท่านั้น (QA-53/54) กดซ้ำ/กดพร้อมปุ่มที่แถบด้านบน = ล็อกอินครั้งเดียว (liff-auth กันซ้ำด้วย leaving)
    'auth-relogin': function (el) {
      if (el.disabled || reloginGoing || !authBlank() || (typeof HOST.isNoToken === 'function' && HOST.isNoToken())) return; // ไม่ได้ ID token = ล็อกอินใหม่ไม่ช่วย (QA-60)
      reloginGoing = true; el.disabled = true; el.textContent = 'กำลังไปหน้าล็อกอิน…';
      var went = false; try { went = !!(HOST.loginNow && HOST.loginNow()); } catch (e) { went = false; }
      if (!went && !(HOST.isLeaving && HOST.isLeaving())) { reloginGoing = false; el.disabled = false; el.textContent = 'ล็อกอินใหม่'; }
    },
    // R3-AA: เริ่ม LIFF ใหม่ทั้งหมด (โหลดหน้าใหม่) — ปิดปุ่มทันที กันกดซ้ำ
    // R3-AG: แตะป้ายรุ่น 5 ครั้งภายใน 3 วินาที = เปิด/ปิดแถบวัดเวลา; คัดลอกข้อความเวลา (ไม่ส่งไปไหน)
    'ver-tap': function () {
      var n = Date.now(); verTaps = verTaps.filter(function (x) { return n - x < 3000; }); verTaps.push(n);
      if (verTaps.length >= 5) { verTaps = []; perfOpen = !perfOpen; paintPerf(); }
    },
    'perf-close': function () { perfOpen = false; paintPerf(); },
    'perf-copy': function () {
      var text = perfLines().join('\n');
      function fallback() {
        try { var ta = document.createElement('textarea'); ta.value = text; ta.setAttribute('readonly', ''); ta.style.position = 'fixed'; ta.style.opacity = '0'; document.body.appendChild(ta); ta.select(); var ok = document.execCommand('copy'); ta.remove(); toast(ok ? 'คัดลอกเวลาแล้ว' : 'คัดลอกไม่ได้ กดค้างที่ข้อความเพื่อคัดลอกเอง'); } catch (e) { toast('คัดลอกไม่ได้ กดค้างที่ข้อความเพื่อคัดลอกเอง'); }
      }
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') navigator.clipboard.writeText(text).then(function () { toast('คัดลอกเวลาแล้ว'); }, fallback);
      else fallback();
    },
    'boot-retry': function (el) { if (el.disabled) return; el.disabled = true; el.textContent = 'กำลังโหลดใหม่…'; if (!(HOST.retry && HOST.retry())) { el.disabled = false; el.textContent = 'ลองใหม่'; } },
    'banner-retry': function () { if (ui.banner && ui.banner.retry) ui.banner.retry(); },
    'banner-close': function () { ui.banner = null; render(); },
    'modal-cancel': function () { ui.confirm = null; renderModal(); },
    'slip-view': function (el) {
      var id = el.getAttribute('data-p'), title = el.getAttribute('data-t') || ''; if (!id) return;
      var v = { paymentId: id, title: title, loading: true, src: '', err: '' };
      ui.slipView = v; renderModal();
      var cb = document.querySelector('[data-act="slipview-close"]'); if (cb) cb.focus();
      window.__appIdle = false;
      Promise.resolve(api.slipImage(actor(), { paymentId: id })).then(function (r) {
        if (ui.slipView !== v) return; // ปิดไปแล้ว — ทิ้งผล
        v.loading = false;
        if (r && r.ok && r.data && /^image\/(jpeg|png)$/.test(r.data.mimeType) && r.data.dataBase64) v.src = 'data:' + r.data.mimeType + ';base64,' + r.data.dataBase64;
        else { v.err = api.slipViewErrorText(r && !r.ok ? r : { ok: false, code: 'SLIP_UPLOAD_FAILED' }); if (r && (r.code === 'SLIP_EXPIRED' || r.code === 'PAYMENT_NOT_FOUND')) load({ silent: true }); }
        renderModal(); var cb2 = document.querySelector('[data-act="slipview-close"]'); if (cb2) cb2.focus();
        window.__appIdle = !ui.loading && !Object.keys(ui.pending).length;
      });
    },
    'slipview-close': function () { closeSlipView(); },
    'slipview-back': function (el, e) { if (e.target === el) closeSlipView(); },
    // ---- R3-AH หน้าต่างแก้สมาชิก (แอดมิน)
    'm-edit': function (el) {
      var id = el.getAttribute('data-m'); if (!id || !isAdmin()) return;
      ui.medit = { memberId: id, role: '', type: '', lv: '', progress: null, err: '' }; renderModal();
      var f = document.querySelector('.medit input:checked') || document.querySelector('.medit input:not([disabled])'); if (f) f.focus();
    },
    'me-close': function () { closeMedit(); },
    'me-close-back': function (el, e) { if (e.target === el) closeMedit(); },
    'me-save': function () { meditSave(); },
    'modal-cancel-back': function (el, e) { if (e.target === el) { ui.confirm = null; renderModal(); } },
    'modal-ok': function () { var c = ui.confirm; ui.confirm = null; renderModal(); if (c && c.run) c.run(); },
    sim: function (el) { var k = el.getAttribute('data-k'), s = api.devtools.getSimulation(), p = {}; p[k] = !s[k]; api.devtools.setSimulation(p); if (k === 'offline' && !s[k]) toast('จำลองเน็ตหลุด: คำสั่งถัดไปจะไม่ถูกบันทึก'); load({ silent: true, clearOffline: k === 'offline' && s[k] }); },
    'other-device-rest': function () { var r = api.devtools.otherDeviceRest('M013'); toast(r.ok ? 'อีกเครื่องกดเลิกตีให้ M013 แล้ว' : r.message); saveState(); load({ silent: true }); },
    'other-device-move': function () { var r = api.devtools.otherDeviceMoveQueue(); toast(r.ok ? 'อีกเครื่องย้ายคิวสุดท้ายขึ้นเป็นคิว 1 แล้ว' : r.message); saveState(); load({ silent: true }); },
    reset: function () { ask('รีเซ็ตข้อมูลทดสอบ', 'ข้อมูลสมมติจะกลับไปเริ่มต้น', 'รีเซ็ต', function () { try { sessionStorage.removeItem(STORE_STATE); } catch (e) { /* ignore */ } location.reload(); }, 'danger'); },
    set: function (el) { setPath(el.getAttribute('data-k'), el.getAttribute('data-v')); render(); },
    clabel: function (el) { var g = el.getAttribute('data-g'); ui.prog.open[g] = !ui.prog.open[g]; render(); },
    rest: function (el) {
      var id = el.getAttribute('data-id'), resting = el.getAttribute('data-v') === '1';
      act('rest:' + id, function (a, rid) { return api.setRest(a, { memberId: id, resting: resting, commandId: rid }); },
        function (r) { return r.data && r.data.restPending ? 'ตีเกมนี้ให้จบ แล้วจะไม่ถูกจัดต่อ' : resting ? plainName(id) + ' เลิกตีแล้ว' : r.data && r.data.status === 'playing' ? plainName(id) + ' ตีต่อ (ยกเลิกเลิกตีแล้ว)' : plainName(id) + ' กลับมาตีแล้ว • ต่อท้ายคิว'; }); // (161)
    },
    'hist-date': function (el) { go('history', { date: el.getAttribute('data-d') || null }); },
    arrive: function (el) {
      var id = el.getAttribute('data-id'), gp = guestPending(id), lvl = gp ? ui.arrLv[id] : null;
      if (gp && !lvl) { toast('เลือกระดับมือของแขกก่อน'); return; }
      // R3-AD: แขกระดับรอยืนยัน = ส่งระดับไปกับ markArrived (ยืนยันระดับ + มาแล้ว ในคำสั่งเดียว)
      act('arrive:' + id, function (a, rid) { var p = { memberId: id, commandId: rid }; if (lvl) p.level = lvl; return api.markArrived(a, p); },
        plainName(id) + ' มาแล้ว' + (lvl ? ' • ระดับ ' + lvl : ''), function () { delete ui.arrLv[id]; });
    },
    // ---- R3-AF ผู้จัดกด "มาแล้ว" ให้คนที่ยังไม่ลงชื่อ (ลงชื่อ + มาแล้ว คำสั่งเดียว)
    'arrive-pick': function () {
      var id = ui.arrPick; if (!id) return;
      var gp = guestPending(id), lvl = gp ? ui.arrPickLv : null; if (gp && !lvl) { toast('เลือกระดับมือของแขกก่อน'); return; }
      act('arrive:' + id, function (a, rid) { var p = { memberId: id, commandId: rid }; if (lvl) p.level = lvl; return api.markArrived(a, p); },
        plainName(id) + ' มาแล้ว (ลงชื่อให้แล้ว)', function () { ui.arrPick = ''; ui.arrPickLv = ''; });
    },
    // ---- R3-AF ลงชื่อ / ยกเลิกลงชื่อรอบของตนเอง
    join: function () {
      var s = ui.view && ui.view.session; if (!s || !s.sessionId) return;
      act('join', function (a, rid) { return api.joinSession(a, { sessionId: s.sessionId, memberId: myId(), commandId: rid }); }, 'ลงชื่อรอบนี้แล้ว • รอผู้จัดกด "มาแล้ว" ที่สนาม');
    },
    unjoin: function () {
      var s = ui.view && ui.view.session; if (!s || !s.sessionId) return;
      ask('ยกเลิกลงชื่อ', 'ยกเลิกลงชื่อรอบนี้ • ถ้าเปลี่ยนใจลงชื่อใหม่ได้ก่อนผู้จัดกด "มาแล้ว"', 'ยกเลิกลงชื่อ', function () {
        act('join', function (a, rid) { return api.cancelJoin(a, { sessionId: s.sessionId, memberId: myId(), commandId: rid }); }, 'ยกเลิกลงชื่อแล้ว');
      }, 'danger');
    },
    // ---- R3-AF แอดมินเปิด / ปิด / เปิดรอบอีกครั้ง
    'ses-open': function () {
      var f = ui.ses, date = f.date || todayBkk(), cc = +(f.courts || 4);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) { f.err = 'เลือกวันที่ของรอบ'; render(); return; }
      f.err = ''; ui.sesNote = '';
      act('session', function (a, rid) { var p = { date: date, courtCount: cc, commandId: rid }; if (f.note && f.note.trim()) p.note = f.note.trim(); return api.openSession(a, p); },
        function (r) { return 'เปิดรอบ ' + thDate(date) + ' แล้ว'; },
        function (r) {
          var d = r.data || {}, cm = d.cashierMemberId;
          ui.sesNote = 'เปิดรอบ ' + thDate(date) + ' แล้ว • ' + (d.courtCount || cc) + ' สนาม' + (d.pricesFrom ? ' • ' + (PRICES_FROM_TH[d.pricesFrom] || '') : '') +
            ' • คนเก็บเงิน: ' + (cm ? plainName(cm) : 'ยังไม่มี (ตั้งที่หน้า "ระดับมือ / บทบาท")') + ' • มอบผู้จัดของรอบที่หน้า "ระดับมือ / บทบาท"';
          ui.ses = { date: '', courts: '4', note: '', err: '', reopen: null };
        },
        function (res) {
          if (res.code === 'SESSION_EXISTS') { f.reopen = { sessionId: 'S' + date, date: date }; f.err = api.describeError(res); return true; }
          if (res.code === 'BAD_DATE' || res.code === 'BAD_COURT_COUNT' || res.code === 'ANOTHER_SESSION_OPEN') { f.err = api.describeError(res); if (res.code === 'ANOTHER_SESSION_OPEN') load({ silent: true }); return true; }
          return false;
        });
    },
    'ses-reopen': function (el) {
      var sidv = el.getAttribute('data-s'), date = el.getAttribute('data-d'); if (!sidv) return;
      ask('เปิดรอบอีกครั้ง', 'เปิดรอบวันที่ ' + thDate(date) + ' กลับมา • ข้อมูลเกมและบิลเดิมอยู่ครบ • เปิดได้เฉพาะรอบล่าสุดและเมื่อไม่มีรอบอื่นเปิดอยู่', 'เปิดรอบอีกครั้ง', function () {
        act('session', function (a, rid) { return api.reopenSession(a, { sessionId: sidv, commandId: rid }); }, 'เปิดรอบ ' + thDate(date) + ' อีกครั้งแล้ว',
          function () { ui.ses.reopen = null; ui.ses.err = ''; ui.sesNote = ''; },
          function (res) { if (res.code === 'NOT_LATEST_SESSION' || res.code === 'ANOTHER_SESSION_OPEN' || res.code === 'SESSION_NOT_FOUND') { ui.ses.err = api.describeError(res); ui.ses.reopen = null; return true; } return false; });
      });
    },
    'ses-close': function () {
      var s = ui.view && ui.view.session; if (!s || !s.sessionId) return;
      var sidv = s.sessionId, date = s.date, label = thDate(date) || s.label || '';
      function send(confirm) {
        act('session', function (a, rid) { var p = { sessionId: sidv, commandId: rid }; if (confirm) p.confirm = true; return api.closeSession(a, p); },
          'ปิดรอบ ' + label + ' แล้ว', function () { ui.ses.reopen = null; ui.sesNote = ''; }, // QA-72: ปุ่มเปิดรอบอีกครั้งมาจาก sessionInfo.lastClosedSession ของเซิร์ฟเวอร์
          function (res) {
            if (res.code !== 'CLOSE_NEEDS_CONFIRM') return false;
            // เซิร์ฟเวอร์ไม่เขียนอะไร → แสดงรายการค้าง (ข้อความไทยจากเซิร์ฟเวอร์) แล้วถามยืนยันอีกครั้ง
            var w = (res.warnings || (res.data && res.data.warnings) || []).map(function (x) { return api.userTerms(x.message || ''); }).filter(Boolean);
            setTimeout(function () {
              ask('ยังมีรายการค้าง', (w.length ? w.join(' • ') : api.describeError(res)) + ' • ยืนยันปิดรอบทั้งที่มีรายการค้าง?', 'ยืนยันปิดรอบ', function () { send(true); }, 'danger');
            }, 0);
            return true;
          });
      }
      ask('ปิดรอบ', 'ปิดรอบวันที่ ' + label + ' • หลังปิด: กด "มาแล้ว" จัดคู่ เช็คบิล และลงชื่อไม่ได้ • ยังรับชำระ/ยืนยันสลิปของบิลเดิมได้ • เปิดกลับได้ถ้าปิดผิด', 'ปิดรอบ', function () { send(false); }, 'danger');
    },
    // ---- R3-AF คนเก็บเงินรับชำระเงินสด / เงินโอน (ยืนยันก่อนส่ง)
    'pay-m': function (el) { ui.cash.payM = ui.cash.payM || {}; ui.cash.payM[el.getAttribute('data-b')] = el.getAttribute('data-v'); render(); },
    'pay-manual': function (el) {
      var b = el.getAttribute('data-b'), v = +el.getAttribute('data-v'), amt = +el.getAttribute('data-a'), mid = el.getAttribute('data-m');
      var m = (ui.cash.payM || {})[b]; if (!b || !m) return;
      var what = 'รับ' + PAY_METHOD_TH[m] + ' ' + baht(amt) + ' จาก ' + plainName(mid);
      ask('บันทึกรับชำระ', what + ' • บิลนี้จะเป็น "ชำระแล้ว" ทันที' + (m === 'transfer' ? ' • ตรวจยอดเข้าในแอปธนาคารก่อน' : ' • นับเงินให้ครบก่อน'), 'ยืนยัน' + what.replace(/ จาก .*/, ''), function () {
        act('mp:' + b, function (a, rid) { return api.recordManualPayment(a, { billId: b, billVersion: v, amountSatang: amt, method: m, commandId: rid }); }, what + ' แล้ว',
          function () { if (ui.cash.payM) delete ui.cash.payM[b]; },
          function (res) {
            // ยอด/สถานะบิลเปลี่ยนจากอีกเครื่อง → ข้อความไทยจากเซิร์ฟเวอร์ + โหลดบิลล่าสุด (ไม่ส่งซ้ำเอง)
            if (['AMOUNT_MISMATCH', 'BILL_NOT_OPEN', 'SLIP_PENDING', 'STALE_VERSION'].indexOf(res.code) === -1) return false;
            toast(api.describeError(res)); load({ silent: true }); return true;
          });
      });
    },
    // ---- R3-AD เพิ่มแขก (ผู้จัด)
    'guest-open': function () { ui.guest = { open: true, mode: 'new', nickname: '', level: '', pick: '', pickLevel: '', err: '', dup: null }; render(); var i = document.querySelector('[data-fk="guest-nick"]'); if (i) i.focus(); },
    'guest-close': function () { ui.guest.open = false; ui.guest.dup = null; ui.guest.err = ''; render(); },
    'guest-dup-ok': function () {
      var g = ui.guest; if (!g.dup || normNick(g.nickname) !== g.dup.name) { g.dup = null; render(); return; }
      H['guest-add'](null, true);
    },
    'guest-add': function (el, confirmDup) {
      var g = ui.guest, s = ui.view && ui.view.session; if (!s || !s.sessionId) return;
      var payload, label;
      if (g.mode === 'line') {
        var m = memberMap()[g.pick];
        if (!m) { g.err = 'เลือกชื่อแขกก่อน'; render(); return; }
        if (m.levelStatus === 'pending' && !g.pickLevel) { g.err = 'แขกคนนี้ยังไม่มีระดับ • เลือกระดับมือก่อน'; render(); return; }
        payload = { sessionId: s.sessionId, memberId: m.memberId }; if (g.pickLevel) payload.level = g.pickLevel;
        label = plainName(m.memberId);
      } else {
        var n = g.nickname.trim();
        if (!n) { g.err = 'กรอกชื่อเล่นแขก'; render(); return; }
        if (!g.level) { g.err = 'เลือกระดับมือของแขก'; render(); return; }
        payload = { sessionId: s.sessionId, nickname: n, level: g.level };
        if (confirmDup === true && g.dup && normNick(n) === g.dup.name) payload.confirmDuplicateName = true;
        label = n;
      }
      g.err = '';
      var sentName = normNick(g.nickname);
      act('guest', function (a, rid) { payload.commandId = rid; return api.addGuest(a, payload); },
        function (r) { var d = r.data || {}; return d.alreadyInSession ? label + ' อยู่ในรอบนี้แล้ว' : 'เพิ่มแขก ' + label + (d.status === 'ready' ? ' แล้ว • พร้อมจัดลงเกม' : ' แล้ว'); },
        function () { ui.guest = { open: false, mode: 'new', nickname: '', level: '', pick: '', pickLevel: '', err: '', dup: null }; },
        function (res) {
          if (res.code !== 'DUPLICATE_NICKNAME' || g.mode === 'line') return false;
          g.dup = { name: sentName, message: api.describeError(res) };
          setTimeout(function () { var w = document.getElementById('gb-dup'); if (w) w.scrollIntoView({ block: 'center' }); }, 0);
          return true;
        });
    },
    // ---- R3-AD แอดมิน: เปลี่ยนแขก ↔ สมาชิก (ยืนยันก่อน)
    mtype: function (el) {
      var m = el.getAttribute('data-m'), t = el.getAttribute('data-t'); if (!m || (t !== 'guest' && t !== 'member')) return;
      var name = plainName(m), to = t === 'guest' ? 'แขก' : 'สมาชิก';
      ask('เปลี่ยนเป็น' + to, 'เปลี่ยน ' + name + ' เป็น' + to + ' • ค่าใช้จ่ายและสิทธิ์ในแอปเหมือนเดิม (แขกคิดเงินเหมือนสมาชิก) • เปลี่ยนแค่ป้ายและการแยกรายชื่อ', 'เปลี่ยนเป็น' + to, function () {
        ui.roleNote = '';
        act('role:' + m, function (a, rid) { return api.setMemberType(a, { memberId: m, memberType: t, commandId: rid }).then(roleRes); },
          'เปลี่ยน ' + name + ' เป็น' + to + 'แล้ว', function () { ui.roleNote = 'เปลี่ยน ' + name + ' เป็น' + to + 'แล้ว'; }, roleFail);
      });
    },
    plan: function () { if (slotsHint() === 4) return runCheckManual(); runPlan(false); },
    'plan-fill': function () { runPlan(true); },
    'clear-plan': function () { ui.mt.plan = null; ui.mt.dedit = null; render(); },
    'clear-slots': function () { ui.mt.slots = ['', '', '', '']; resetDraft(); render(); },
    // R3-F แก้ผู้เล่นในร่างหลัง Auto Matching ก่อนบันทึก
    'draft-edit': function (el) {
      var i = +el.getAttribute('data-i'), p = ui.mt.plan; if (!p) return;
      if (ui.mt.dedit && ui.mt.dedit.idx === i) { ui.mt.dedit = null; render(); return; }
      var g = p.games[i], s = g.teamA.concat(g.teamB).map(function (x) { return x || ''; });
      ui.mt.dedit = { idx: i, slots: s.slice(), orig: s.slice(), check: checkDraft(g, s) }; render();
    },
    'draft-apply': function () {
      var e = ui.mt.dedit, p = ui.mt.plan; if (!e || !p) return;
      var g = p.games[e.idx], c = checkDraft(g, e.slots);
      if (!c.complete || !c.ok) { e.check = c; render(); return; }
      g.teamA = e.slots.slice(0, 2); g.teamB = e.slots.slice(2); g.sumA = c.sumA; g.sumB = c.sumB; g.delta = c.delta; g.edited = true;
      g.reasonsOrganizer = ['ผู้จัดแก้ผู้เล่นในร่างเอง • ตรวจกฎด้วย checkManual ผ่านแล้ว'];
      ui.mt.dedit = null; flash('draft:' + e.idx); toast('ใช้การแก้ร่างคิว ' + g.queuePosition + ' แล้ว (ยังไม่บันทึก)'); render();
    },
    'save-plan': function () {
      var p = ui.mt.plan; if (!p || !p.games.length || ui.mt.dedit) return;
      // ตรวจร่างที่ผู้จัดแก้ซ้ำอีกครั้งก่อนส่ง (ข้อมูลอาจเปลี่ยนระหว่างนั้น) — เซิร์ฟเวอร์ตรวจอีกชั้นใต้ล็อก
      var bad = p.games.filter(function (g) { if (!g.edited) return false; var c = checkDraft(g, g.teamA.concat(g.teamB)); return !c.complete || !c.ok; });
      if (bad.length) { ui.banner = { kind: 'invalid', tag: 'บันทึกไม่ได้', message: 'ร่างที่แก้ไม่ผ่านกฎแล้ว: คิว ' + bad.map(function (g) { return g.queuePosition; }).join(', ') + ' • กดแก้ไขอีกครั้ง' }; render(); return; }
      act('save-plan', function (a, rid) {
        return api.saveProgram(a, { commandId: rid, expectedQueueVersion: mtModel().queueVersion, games: p.games.map(function (g) {
          return { teamA: g.teamA, teamB: g.teamB, source: g.edited ? 'manual' : p.source, format: p.format, minLevel: p.minLevel, pairType: p.pairType, draftId: g.draftId };
        }) });
      }, function (r) { var n = (r.data.notSaved || []).length; return 'บันทึกคิว ' + r.data.games.length + ' เกม' + (n ? ' • ไม่ผ่าน ' + n + ' เกม' : ''); },
      function (r) { ui.mt.plan = null; ui.mt.dedit = null; ui.mt.slots = ['', '', '', '']; restWarn(r); });
    },
    'manual-check': function () { runCheckManual(); },
    suggest: function () { ui.mt.showSuggest = !ui.mt.showSuggest; render(); },
    'apply-suggest': function () { var b = bestSplit(ui.mt.check); if (!b) return; ui.mt.slots = b.teamA.concat(b.teamB); ui.mt.showSuggest = false; runCheckManual(); },
    'save-manual': function () {
      var m = ui.mt;
      act('save-plan', function (a, rid) {
        return api.saveProgram(a, { commandId: rid, expectedQueueVersion: mtModel().queueVersion, games: [{ teamA: m.slots.slice(0, 2), teamB: m.slots.slice(2), source: 'manual',
          format: m.format || 'normal', minLevel: m.minLevel || null, pairType: m.pairType || null, draftId: 'MANUAL' }] });
      }, 'บันทึกคิวแล้ว (ผู้จัดเลือกผู้เล่นเอง)', function (r) { m.slots = ['', '', '', '']; resetDraft(); restWarn(r); });
    },
    waive: function (el) {
      var p = { draftOrGameId: el.getAttribute('data-key'), memberId: el.getAttribute('data-m'), condition: el.getAttribute('data-c') };
      act('waive', function (a, rid) { p.commandId = rid; return api.waiveCondition(a, p); }, 'ปลด "' + COND_LABEL[p.condition] + '" ของ ' + plainName(p.memberId) + ' เฉพาะเกมนี้ • กดคำนวณใหม่', function () { ui.mt.waivedThisRound = true; });
    },
    unwaive: function (el) {
      var p = { draftOrGameId: el.getAttribute('data-key'), memberId: el.getAttribute('data-m'), condition: el.getAttribute('data-c') };
      act('waive', function (a, rid) { p.commandId = rid; return api.unwaiveCondition(a, p); }, 'คืนค่าเงื่อนไขแล้ว • กดคำนวณใหม่', function () { ui.mt.waivedThisRound = false; });
    },
    call: function (el) {
      var g = el.getAttribute('data-g'), court = +(ui.mt.court[g] || mtModel().freeCourts[0]), reason = ((ui.mt.reason || {})[g] || '').trim();
      call(g, court, reason ? { skipReason: reason, restRoundReason: reason } : null);
    },
    start: function (el) { var g = el.getAttribute('data-g'), x = anyGame(g); act('game:' + g, function (a, rid) { return api.startGame(a, { gameId: g, expectedVersion: x.version, commandId: rid }); }, 'เริ่มเกมแล้ว'); },
    'cancel-game': function (el) {
      var g = el.getAttribute('data-g'), x = anyGame(g);
      ask('ยกเลิกเกมนี้', 'สนามจะว่าง ผู้เล่นกลับไปรอตามลำดับเดิม', 'ยกเลิกเกม', function () {
        act('game:' + g + ':c', function (a, rid) { return api.cancelGame(a, { gameId: g, expectedVersion: x.version, reason: 'ผู้จัดยกเลิกก่อนเริ่ม', commandId: rid }); }, 'ยกเลิกเกมแล้ว');
      }, 'danger');
    },
    result: function (el) {
      var g = el.getAttribute('data-g'), r = el.getAttribute('data-r'), x = anyGame(g);
      var who = r === 'DRAW' ? 'เสมอ' : 'ชนะ ' + (r === 'A' ? x.teamA : x.teamB).map(plainName).join(' - ');
      ask('บันทึกผล: ' + who, 'ผล ' + L.setScore(r).text + ' • บันทึกแล้วผู้เล่นทั้ง 4 คนกลับท้ายแถว', 'บันทึกผล', function () {
        act('game:' + g, function (a, rid) { return api.finishGame(a, { gameId: g, result: r, expectedVersion: x.version, commandId: rid }); }, 'บันทึกผล ' + L.setScore(r).text + ' แล้ว');
      });
    },
    move: function (el) { var g = el.getAttribute('data-g'), to = +el.getAttribute('data-to'), q = queueGame(g); act('q:' + g, function (a, rid) { return api.moveQueuedGame(a, { gameId: g, toPosition: to, expectedVersion: q.version, expectedQueueVersion: mtModel().queueVersion, commandId: rid }); }, 'ย้ายเป็นคิว ' + to + ' แล้ว'); },
    remove: function (el) {
      var g = el.getAttribute('data-g'), q = queueGame(g);
      ask('ลบเกมออกจากคิว', 'ผู้เล่นในเกมนี้ไม่ถูกเปลี่ยนสถานะ', 'ลบ', function () { act('q:' + g, function (a, rid) { return api.removeQueuedGame(a, { gameId: g, expectedVersion: q.version, expectedQueueVersion: mtModel().queueVersion, commandId: rid }); }, 'ลบเกมจากคิวแล้ว'); }, 'danger');
    },
    // R3-1 แก้ไขเกมในคิว
    'edit-open': function (el) {
      var g = el.getAttribute('data-g');
      if (ui.mt.edit && ui.mt.edit.gameId === g) { ui.mt.edit = null; render(); return; }
      var q = queueGame(g); if (!q) return;
      var s = q.teamA.concat(q.teamB).map(function (x) { return x || ''; });
      ui.mt.edit = { gameId: g, slots: s.slice(), orig: s.slice(), check: null }; runEditCheck(); render();
    },
    'edit-save': function (el) {
      var e = ui.mt.edit, q = e && queueGame(e.gameId); if (!q) return;
      act('q:' + q.gameId, function (a, rid) { return api.editQueuedGame(a, { gameId: q.gameId, teamA: e.slots.slice(0, 2), teamB: e.slots.slice(2), expectedVersion: q.version, commandId: rid }); },
        'แก้ผู้เล่นคิว ' + q.position + ' แล้ว', function (r) { ui.mt.edit = null; restWarn(r); });
    },
    refill: function (el) { var g = el.getAttribute('data-g'); ui.mt.refill[g] = api.tools.refill(mtModel(), g); render(); },
    'refill-ok': function (el) {
      var g = el.getAttribute('data-g'), o = ui.mt.refill[g] && ui.mt.refill[g].proposal, x = anyGame(g); if (!o || !x) return;
      act('repl:' + g, function (a, rid) { return api.fillVacancy(a, { gameId: g, memberId: o.memberId, teamA: o.teamA, teamB: o.teamB, expectedVersion: x.version, commandId: rid }); },
        plainName(o.memberId) + ' ลงแทนแล้ว', function (r) { delete ui.mt.refill[g]; delete ui.mt.repl[g]; restWarn(r); });
    },
    'suggest-repl': function (el) {
      var g = el.getAttribute('data-g');
      if (ui.mt.repl[g]) delete ui.mt.repl[g]; else ui.mt.repl[g] = api.tools.suggestReplacement(mtModel(), g);
      render();
    },
    'pick-repl': function (el) {
      var g = el.getAttribute('data-g'), id = el.getAttribute('data-id'), s = ui.mt.repl[g] || { options: [] }, x = anyGame(g);
      var o = s.options.filter(function (y) { return y.memberId === id; })[0];
      ask('ยืนยันคนแทน', plainName(id) + ' ลงช่อง ' + SLOT[(s.slot || 1) - 1] + (o ? ' • ผลรวม ' + o.sumA + ' : ' + o.sumB + ' ผลต่าง ' + o.delta : ''), 'ยืนยันคนแทน', function () {
        act('repl:' + g, function (a, rid) { return api.fillVacancy(a, { gameId: g, memberId: id, expectedVersion: x.version, commandId: rid }); }, plainName(id) + ' ลงแทนแล้ว',
          function (r) { delete ui.mt.repl[g]; delete ui.mt.refill[g]; restWarn(r); });
      });
    },
    'prefs-open': function (el) { ui.mt.prefsFor = el.getAttribute('data-id'); ui.prefsForm = null; load({ silent: true, cache: true }); },
    'my-prefs': function () { ui.prefsLoadedFor = myId(); ui.prefsForm = null; load({ silent: true, resetPrefs: true, cache: true }); },
    'pref-del': function (el) { var f = ui.prefsForm, k = el.getAttribute('data-kind') === 'like' ? 'likeIds' : 'dislikeIds'; f[k] = f[k].filter(function (x) { return x !== el.getAttribute('data-id'); }); render(); },
    'prefs-reset': function () { ui.prefsForm = null; if (ui.route === 'settings') ui.prefsLoadedFor = null; else ui.mt.prefsFor = ''; render(); },
    'prefs-save': function () {
      var f = ui.prefsForm;
      act('prefs-save', function (a, rid) {
        return api.savePrefs(a, { memberId: f.memberId, expectedVersion: f.version, commandId: rid,
          prefs: { mixedType: f.mixedType || null, mixed: f.mixed, heavy: f.heavy, control: f.control, controlled: f.controlled, likeIds: f.likeIds, dislikeIds: f.dislikeIds } });
      }, 'บันทึกเงื่อนไขของ ' + f.nickname, function () { ui.prefsForm = null; });
    },
    tscope: function (el) { ui.tb.scope = el.getAttribute('data-v'); ui.tb.page = 1; load({ silent: true, cache: true }); },
    tsort: function (el) {
      var k = el.getAttribute('data-k'), s = ui.tb.sort;
      var dir = s.key === k ? (s.dir === 'asc' ? 'desc' : 'asc') : el.getAttribute('data-d');
      ui.tb.sort = { key: k, dir: dir }; ui.tb.page = 1; go('table', { tab: 'board', sort: k + '.' + dir });
    },
    gsort: function (el) { var k = el.getAttribute('data-k'), s = ui.tb.gsort; ui.tb.gsort = { key: k, dir: s.key === k ? (s.dir === 'asc' ? 'desc' : 'asc') : el.getAttribute('data-d') }; render(); },
    tpage: function (el) { ui.tb.page = +el.getAttribute('data-p'); render(); var t = document.querySelector('table.score'); if (t) t.scrollIntoView({ block: 'nearest' }); },
    // ---- คนเก็บเงิน
    // R3-F ลงลูก: ไม่มีช่องเหตุผล (เซิร์ฟเวอร์บันทึก audit เอง); เปลี่ยนจำนวน = กลับเป็นรอยืนยัน
    shuttle: function (el) {
      var g = el.getAttribute('data-g'), n = +el.getAttribute('data-n'), v = +el.getAttribute('data-v');
      if (n < 0) return;
      act('sh:' + g, function (a, rid) { return api.recordShuttles(a, { gameId: g, count: n, expectedVersion: v, commandId: rid }); },
        function (r) { return 'ลงลูก ' + r.data.shuttles + ' ลูก • กดยืนยันเมื่อนับเสร็จ'; }, function () { flash('sh:' + g); });
    },
    'sh-confirm': function (el) {
      var g = el.getAttribute('data-g'), v = +el.getAttribute('data-v');
      act('sh:' + g, function (a, rid) { return api.confirmShuttles(a, { gameId: g, expectedVersion: v, commandId: rid }); },
        function (r) { return 'ยืนยัน ' + r.data.shuttles + ' ลูก'; }, function () { delete ui.cash.shEdit[g]; flash('sh:' + g); });
    },
    'sh-menu': function (el) { var g = el.getAttribute('data-g'); ui.cash.menu = ui.cash.menu === g ? null : g; render(); var f = document.querySelector('.sh-menu [role="menuitem"]'); if (f) f.focus(); },
    'sh-edit': function (el) { var g = el.getAttribute('data-g'); ui.cash.menu = null; ui.cash.shEdit[g] = true; render(); focusAct('shuttle', g); },
    // QA-30: ออกจากโหมดแก้โดยไม่เปลี่ยนจำนวน → กลับเป็นยืนยันแล้ว + เมนู ⋮ กลับมา
    'sh-cancel': function (el) { var g = el.getAttribute('data-g'); delete ui.cash.shEdit[g]; render(); focusAct('sh-menu', g); },
    'sh-clear': function (el) {
      var g = el.getAttribute('data-g'), v = +el.getAttribute('data-v'); ui.cash.menu = null; render();
      ask('ลบจำนวนลูกของเกมนี้', 'ล้างจำนวนลูกกลับเป็น "ยังไม่ลง" (ไม่ลบเกม เก็บประวัติไว้) • ต้องลงจำนวนและยืนยันใหม่ก่อนเช็คบิล', 'ลบ', function () {
        act('sh:' + g, function (a, rid) { return api.clearShuttles(a, { gameId: g, expectedVersion: v, commandId: rid }); }, 'ลบจำนวนลูกแล้ว', function () { delete ui.cash.shEdit[g]; flash('sh:' + g); });
      }, 'danger');
    },
    // ---- R3-J ปรับปรุงบิล (เกมที่อยู่ในบิลแล้ว) — คนเก็บเงินของรอบเท่านั้น (เซิร์ฟเวอร์ตรวจสิทธิ์ bill.adjust ซ้ำ)
    'adj-open': function (el) {
      var g = el.getAttribute('data-g'), n = +el.getAttribute('data-n');
      ui.cash.menu = null; ui.cash.shEdit = {};
      ui.cash.adj = { gameId: g, base: n, n: n, min: Math.max(0, +el.getAttribute('data-min') || 0), pv: null, err: '', loading: false, seq: 0, rid: null };
      render(); focusAdj('plus');
    },
    'adj-step': function (el) {
      var a = ui.cash.adj; if (!a || ui.pending.adj) return;
      var n = Math.max(a.min || 0, a.n + (+el.getAttribute('data-d') || 0)); if (n === a.n) return;
      a.n = n; adjFetch(); focusAdj(+el.getAttribute('data-d') < 0 ? 'minus' : 'plus');
    },
    'adj-cancel': function () {
      var a = ui.cash.adj; if (!a || ui.pending.adj) return;
      ui.cash.adj = null; delete ui.pending['adj-pv']; render();
      var b = document.querySelector('#shrow-' + a.gameId + ' [data-act="sh-menu"]'); if (b) b.focus({ preventScroll: true });
    },
    'adj-ok': function () {
      var a = ui.cash.adj, pv = a && a.pv; if (!a || !pv || !pv.changed || pv.shuttlesAfter !== a.n || ui.pending.adj) return;
      // commandId เดิมเมื่อกดลองใหม่หลังเน็ตหลุด → เซิร์ฟเวอร์บันทึกครั้งเดียว; เปลี่ยนจำนวน = คำสั่งใหม่
      if (!a.rid) a.rid = newRid();
      ui.pending.adj = true; a.err = ''; render();
      api.adjustGameShuttles(actor(), { gameId: a.gameId, shuttles: a.n, expectedVersion: pv.gameVersion, expectedBillVersions: pv.billVersions, commandId: a.rid }).then(function (res) {
        delete ui.pending.adj;
        if (ui.cash.adj !== a) { render(); return; }
        if (res && res.ok) {
          var d = res.data || {}, adj = d.adjustments || [], refund = adj.filter(function (x) { return x.refundDueSatang > 0; }).length;
          ui.cash.adj = null; ui.banner = null; saveState(); flash('sh:' + a.gameId);
          if (res.duplicate) toast('คำสั่งนี้ส่งซ้ำ ระบบบันทึกไว้ครั้งเดียว');
          else toast('ปรับปรุงบิล ' + adj.length + ' คน • ' + (d.reason || ('จาก ' + a.base + ' เป็น ' + a.n + ' ลูก')) + (refund ? ' • ต้องคืนเงิน ' + refund + ' คน' : ''), true);
          load({ silent: true });
          return;
        }
        if (!res || res.code !== 'NETWORK') { saveState(); a.rid = null; }
        a.err = api.adjustErrorText(res);
        if (res && (res.code === 'STALE_VERSION' || res.code === 'LOCK_BUSY')) {
          // บิล/เกมเปลี่ยนจากอีกเครื่อง: โหลดหน้าและตัวอย่างใหม่ (ไม่บันทึกเอง ให้คนเก็บเงินตรวจยอดแล้วกดอีกครั้ง)
          var msg = a.err;
          load({ silent: true }).then(function () { if (ui.cash.adj === a) adjFetch(msg); });
        } else render();
      });
    },
    'refund-ok': function (el) {
      var b = el.getAttribute('data-b'), v = +el.getAttribute('data-v'), amt = +el.getAttribute('data-a'), name = el.getAttribute('data-n');
      ask('บันทึกว่าคืนเงินแล้ว', 'โอนคืน ' + baht(amt) + ' ให้ ' + name + ' ในแอปธนาคารแล้วใช่ไหม • คืนเต็มยอดเท่านั้น บันทึกแล้วยอดต้องคืนเป็น 0', 'คืนแล้ว', function () {
        act('rf:' + b, function (a, rid) { return api.markRefunded(a, { billId: b, expectedVersion: v, expectedRefundDueSatang: amt, commandId: rid }); },
          'บันทึกคืนเงิน ' + name + ' ' + baht(amt));
      });
    },
    // R3-L: ทางลัด "ไปลงลูก / ไปยืนยัน" จากแท็บเช็คบิล → เปิดแท็บบันทึกลูกแบด แล้วเลื่อนไปที่แถวเกม
    'goto-sh': function (el) {
      var g = el.getAttribute('data-g');
      if (ui.cash.tab !== 'shuttle') { ui.cash.tab = 'shuttle'; ui.cash.menu = null; saveUi(); render(); }
      var row = document.getElementById('shrow-' + g); if (!row) return;
      row.scrollIntoView({ block: 'center', behavior: window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
      row.classList.remove('flash'); void row.offsetWidth; row.classList.add('flash');
      var b = row.querySelector('[data-act="sh-confirm"]:not([disabled])') || row.querySelector('[data-act="shuttle"]:not([disabled])') || row.querySelector('button'); if (b) b.focus({ preventScroll: true });
    },
    // ---- R3-L แท็บย่อยของหน้าค่าใช้จ่าย (คนเก็บเงิน)
    ctab: function (el) {
      var v = el.getAttribute('data-v'); if (!CTAB_IDS[v]) return;
      ui.cash.tab = v; ui.cash.menu = null; saveUi(); render();
      var t = document.getElementById('ctab-' + v); if (t) t.focus({ preventScroll: true });
    },
    // แท็บเครื่องดื่ม: ผู้ซื้อ + เครื่องดื่ม + จำนวน (1–20 ตามเซิร์ฟเวอร์) → ยืนยัน (กดซ้ำระหว่างรอ = ไม่ส่งซ้ำ ด้วย key 'drink')
    'dq-step': function (el) {
      var n = parseInt(ui.cash.drinkQty, 10); if (!(n >= 1)) n = 1;
      ui.cash.drinkQty = String(Math.min(20, Math.max(1, n + (+el.getAttribute('data-d') || 0)))); ui.cash.drErr = ''; render();
      var b = document.querySelector('.qty-step .rbtn.' + (+el.getAttribute('data-d') < 0 ? 'minus' : 'plus') + ':not([disabled])'); if (b) b.focus({ preventScroll: true });
    },
    'drink-ok': function () {
      var c = ui.page.exp && ui.page.exp.cash; if (!c) return;
      var m = ui.cash.drinkMember, it = (c.drinkItems || []).filter(function (x) { return drinkKey(x) === ui.cash.drinkItem; })[0];
      var q = String(ui.cash.drinkQty).trim(), n = /^\d+$/.test(q) ? +q : NaN;
      if (!m || !it) { ui.cash.drErr = 'เลือกผู้ซื้อและเครื่องดื่มก่อน'; render(); return; }
      if (!(n >= 1 && n <= 20)) { ui.cash.drErr = 'จำนวนต้องเป็นจำนวนเต็ม 1–20'; render(); return; }
      ui.cash.drErr = '';
      act('drink', function (a, rid) {
        return api.recordDrink(a, it.itemId ? { memberId: m, itemId: it.itemId, qty: n, commandId: rid } : { memberId: m, item: it.item, qty: n, commandId: rid });
      }, function (r) { return 'ลงเครื่องดื่ม ' + it.item + ' × ' + n + ' ให้ ' + plainName(m) + (r.data && r.data.extra ? ' • เป็นรายการเพิ่มเติม' : ''); },
      function (r) { ui.cash.drinkItem = ''; ui.cash.drinkQty = '1'; if (r.data && r.data.drinkId) flash('dr:' + r.data.drinkId); });
    },
    // R3-L: รายการที่ซื้อแล้ว ⋮ → แก้ (เครื่องดื่ม/จำนวน) / ลบ (ยืนยันก่อน) — updateDrink / voidDrink, expectedVersion = drinks[].version
    'dr-menu': function (el) {
      var k = 'dr:' + el.getAttribute('data-d'); ui.cash.menu = ui.cash.menu === k ? null : k; render();
      var f = document.querySelector('.dr-menu [role="menuitem"]'); if (f) f.focus();
    },
    'dr-edit': function (el) {
      var id = el.getAttribute('data-d'), c = ui.page.exp && ui.page.exp.cash, x = c && (c.drinks || []).filter(function (d) { return d.drinkId === id; })[0];
      ui.cash.menu = null; if (!x || !x.canEdit) { render(); return; }
      var key = x.itemId || ('name:' + x.item);
      ui.cash.drEdit = { drinkId: id, item: key, orig: key, qty: String(x.qty || 1), origQty: x.qty || 1, err: '' }; ui.cash.drListErr = ''; render();
      var s = document.querySelector('[data-fk="dre-i"]'); if (s) s.focus();
    },
    'dre-step': function (el) {
      var e = ui.cash.drEdit; if (!e) return;
      var n = parseInt(e.qty, 10); if (!(n >= 1)) n = 1;
      e.qty = String(Math.min(20, Math.max(1, n + (+el.getAttribute('data-d') || 0)))); e.err = ''; render();
      var b = document.querySelector('.dredit .rbtn.' + (+el.getAttribute('data-d') < 0 ? 'minus' : 'plus') + ':not([disabled])'); if (b) b.focus({ preventScroll: true });
    },
    'dre-cancel': function () {
      var e = ui.cash.drEdit; ui.cash.drEdit = null; render();
      if (e) { var b = document.querySelector('[data-act="dr-menu"][data-d="' + e.drinkId + '"]'); if (b) b.focus(); }
    },
    'dre-save': function () {
      var e = ui.cash.drEdit, c = ui.page.exp && ui.page.exp.cash; if (!e || !c) return;
      var x = (c.drinks || []).filter(function (d) { return d.drinkId === e.drinkId; })[0];
      if (!x) { ui.cash.drEdit = null; render(); return; }
      var q = String(e.qty).trim(), n = /^\d+$/.test(q) ? +q : NaN;
      if (!(n >= 1 && n <= 20)) { e.err = 'จำนวนต้องเป็นจำนวนเต็ม 1–20'; render(); return; }
      var p = { drinkId: e.drinkId, expectedVersion: x.version };
      if (e.item !== e.orig) {
        var it = (c.drinkItems || []).filter(function (i) { return drinkKey(i) === e.item; })[0];
        if (!it || !it.itemId) { e.err = 'เลือกเครื่องดื่มจากรายการ'; render(); return; }
        p.itemId = it.itemId;
      }
      if (n !== e.origQty) p.qty = n;
      if (p.itemId == null && p.qty == null) { ui.cash.drEdit = null; toast('ไม่มีการเปลี่ยนแปลง'); render(); return; }
      e.err = '';
      act('dr:' + e.drinkId, function (a, rid) { p.commandId = rid; return api.updateDrink(a, p); },
        function (r) { var d = r.data || {}; return 'แก้เป็น ' + (d.item || '') + ' × ' + (d.qty || n) + ' ให้ ' + plainName(x.memberId); },
        function () { ui.cash.drEdit = null; flash('dr:' + e.drinkId); });
    },
    'dr-void': function (el) {
      var id = el.getAttribute('data-d'), c = ui.page.exp && ui.page.exp.cash, x = c && (c.drinks || []).filter(function (d) { return d.drinkId === id; })[0];
      ui.cash.menu = null; render(); if (!x) return;
      var what = x.item + ' × ' + (x.qty || 1) + ' ของ ' + plainName(x.memberId);
      ask('ลบรายการเครื่องดื่ม', 'ลบ ' + what + ' • ไม่คิดเงินในบิล และเก็บไว้ในรายการที่ลบแล้ว', 'ลบ', function () {
        act('dr:' + id, function (a, rid) { return api.voidDrink(a, { drinkId: id, expectedVersion: x.version, commandId: rid }); }, 'ลบ ' + what + ' แล้ว');
      }, 'danger');
    },
    // จัดการบทบาท (แอดมิน): ยืนยันก่อนทุกครั้ง • กดซ้ำระหว่างรอ = ไม่ส่งซ้ำ (key ต่อสมาชิก) • ข้อความผิดพลาดไทยจาก adapter
    'role-grant': function (el) {
      var m = el.getAttribute('data-m'), r = el.getAttribute('data-r'), s = ui.view && ui.view.session;
      if (!m || !s || !ROLE_NAME[r] || r === 'player' || (r !== 'admin' && !s.sessionId)) return;
      var name = plainName(m), cur = s.cashier;
      var body = r === 'admin'
        // R3-AE: แอดมิน = สิทธิ์เต็ม → เตือนชัดก่อนส่ง (ปุ่มยืนยันสีอันตราย)
        ? 'คำเตือน: ' + name + ' จะได้สิทธิ์แอดมินเต็ม — มอบและถอนบทบาทของทุกคน (รวมถอนแอดมินคนอื่นและของคุณ) ยืนยันระดับมือ และแก้ผลเกม • มอบให้เฉพาะคนที่ไว้ใจเท่านั้น • ' +
          name + ' ยังลงเล่นได้เหมือนสมาชิก และต้องปิดแอปแล้วเปิดใหม่จึงเห็นเมนูแอดมิน'
        : r === 'organizer'
        ? 'มอบบทบาทผู้จัดของรอบนี้ให้ ' + name + ' • จัดคู่ เรียกลงสนาม และบันทึกผลของรอบนี้ได้ • ' + name + ' ต้องปิดแอปแล้วเปิดใหม่จึงเห็นเมนูจัดคู่'
        : 'ตั้ง ' + name + ' เป็นคนเก็บเงินของรอบนี้' + (cur && cur.memberId !== m ? ' แทน ' + (cur.nickname || plainName(cur.memberId)) + ' (คนเดิมหมดสิทธิ์ของรอบนี้)' : '') +
          ' • รอบถัดไปใช้คนนี้ต่อ • ' + name + ' ต้องปิดแอปแล้วเปิดใหม่จึงเห็นเมนูคนเก็บเงิน';
      var label = ROLE_NAME[r];
      ask('มอบบทบาท' + label, body, r === 'admin' ? 'ยืนยัน มอบแอดมินให้ ' + name : 'มอบ' + label, function () {
        ui.roleNote = '';
        act('role:' + m, function (a, rid) {
          var p = r === 'admin' ? api.grantRole(a, { memberId: m, role: 'admin', commandId: rid })
            : r === 'organizer' ? api.grantRole(a, { memberId: m, role: 'organizer', sessionId: s.sessionId, commandId: rid })
            : api.setSessionCashier(a, { sessionId: s.sessionId, memberId: m, expectedVersion: s.version, commandId: rid });
          return p.then(roleRes);
        }, 'มอบบทบาท' + label + 'ให้ ' + name + ' แล้ว', function () {
          ui.roleNote = 'มอบบทบาท' + label + 'ให้ ' + name + ' แล้ว • แจ้ง ' + name + ' ให้ปิดแอปแล้วเปิดใหม่ จึงจะเห็นเมนู' + label;
        }, roleFail);
      }, r === 'admin' ? 'danger' : null);
    },
    'role-revoke': function (el) {
      var m = el.getAttribute('data-m'), r = el.getAttribute('data-r'), rv = ui.page.roles;
      var x = rv && (rv.members || []).filter(function (y) { return y.memberId === m; })[0];
      var rows = x ? (x.roles || []).filter(function (y) { return y.role === r; }) : [];
      if (!rows.length || !ROLE_NAME[r]) return;
      var name = plainName(m), label = ROLE_NAME[r], curSid = ui.view && ui.view.session && ui.view.session.sessionId, self = m === myId();
      var when = rows.map(function (y) { return roleWhen(y, curSid); }).filter(Boolean).join(', ');
      // R3-AE: ถอนแอดมินของตนเอง = เสียสิทธิ์ทันที กลับมาเองไม่ได้ (ต้องให้แอดมินคนอื่นตั้งให้) — เตือนชัด; แอดมินคนสุดท้าย เซิร์ฟเวอร์ตอบ LAST_ADMIN
      var body = self && r === 'admin'
        ? 'คำเตือน: คุณกำลังถอนแอดมินของตัวเอง • จะเสียสิทธิ์แอดมินทันที (มอบ/ถอนบทบาท ยืนยันระดับมือ) และตั้งกลับเองไม่ได้ ต้องให้แอดมินคนอื่นตั้งให้ • ยังลงเล่นได้เหมือนสมาชิก'
        : 'ถอนบทบาท' + label + 'ของ ' + name + (when ? ' (' + when + ')' : '') + ' • ' + name + ' จะเหลือสิทธิ์สมาชิก (ยังลงเล่นได้) และต้องปิดแอปแล้วเปิดใหม่' +
          (r === 'cashier' ? ' • ถ้ารอบนี้ยังไม่มีคนเก็บเงิน ให้ตั้งคนใหม่ที่การ์ดคนเก็บเงินของรอบ' : '');
      ask(self && r === 'admin' ? 'ถอนแอดมินของตัวเอง' : 'ถอนบทบาท' + label, body, self && r === 'admin' ? 'ยืนยัน ถอนแอดมินของฉัน' : 'ถอน' + label, function () {
        ui.roleNote = '';
        act('role:' + m, function (a, rid) {
          // ถอนทุกแถวของบทบาทนั้นตามลำดับ (commandId คงที่ต่อแถว — กดลองใหม่หลังเน็ตหลุด เซิร์ฟเวอร์ไม่บันทึกซ้ำ) หยุดที่แถวแรกที่ไม่สำเร็จ
          var i = 0, last = null;
          function next() {
            if (i >= rows.length) return last;
            var y = rows[i], cid = rid + '-' + i; i += 1;
            return api.revokeRole(a, { roleId: y.roleId, commandId: cid }).then(roleRes).then(function (res) { last = res; return res && res.ok ? next() : res; });
          }
          return Promise.resolve(next());
        }, self && r === 'admin' ? 'ถอนแอดมินของคุณแล้ว • ตอนนี้คุณเป็นสมาชิก' : 'ถอนบทบาท' + label + 'ของ ' + name + ' แล้ว', function () {
          ui.roleNote = 'ถอนบทบาท' + label + 'ของ ' + name + ' แล้ว • แจ้ง ' + name + ' ให้ปิดแอปแล้วเปิดใหม่';
          if (self && r === 'admin') { ui.roleNote = ''; go('program'); } // หมดสิทธิ์หน้านี้แล้ว → กลับหน้าโปรแกรม (โหลดบทบาทใหม่จากเซิร์ฟเวอร์)
        }, roleFail);
      }, 'danger');
    },
    // R3-M Q14: แอดมินตั้งคนเก็บเงินของรอบ (expectedVersion = Sessions.version) — ยืนยันก่อนเพราะเปลี่ยนสิทธิ์ของคนเดิม
    'set-cashier': function () {
      var s = ui.view && ui.view.session, m = ui.cashierPick; if (!s || !m) return;
      var cur = s.cashier, name = plainName(m);
      ask('ตั้งคนเก็บเงินของรอบ', 'ตั้ง ' + name + ' เป็นคนเก็บเงิน' + (cur && cur.memberId !== m ? ' แทน ' + (cur.nickname || plainName(cur.memberId)) + ' (คนเดิมหมดสิทธิ์ของรอบนี้)' : '') + ' • รอบถัดไปใช้คนนี้ต่อ', 'ตั้ง ' + name, function () {
        act('set-cashier', function (a, rid) { return api.setSessionCashier(a, { sessionId: s.sessionId, memberId: m, expectedVersion: s.version, commandId: rid }); },
          'ตั้ง ' + name + ' เป็นคนเก็บเงินแล้ว', function () { ui.cashierPick = ''; });
      });
    },
    // แท็บเช็คบิล: เลือกบิลรายคน
    'bill-pick': function (el) { ui.cash.billMember = el.getAttribute('data-m') || ''; render(); focusBillSelect(); },
    'bill-f': function (el) { ui.cash.billF = el.getAttribute('data-v') || ''; render(); var b = document.querySelector('[data-act="bill-f"][data-v="' + ui.cash.billF + '"]'); if (b) b.focus({ preventScroll: true }); },
    'bill-nav': function (el) {
      // QA-42: ปลายทางคำนวณจากข้อมูลล่าสุดของหน้า (billNav) — ตัวเดียวกับที่ใช้ตัดสินว่าปุ่มกดได้
      var e = ui.page.exp, full = !!(e && e.cash && billPlan(e.bills, e.cash).full);
      var d = +el.getAttribute('data-d') || 0, nv = billNav(billShownNow(), full), nx = d < 0 ? nv.prev : d > 0 ? nv.next : null;
      if (!nx) return;
      ui.cash.billMember = nx; render();
      var b = document.querySelector('[data-act="bill-nav"][data-d="' + d + '"]:not([disabled])') || document.querySelector('[data-model="cash.billMember"]'); if (b) b.focus({ preventScroll: true });
    },
    // R3-F (1) รายการเครื่องดื่ม
    'dk-add': function () {
      var name = (ui.cash.newItem || '').trim(), p = parseFloat(ui.cash.newPrice), c = ui.page.exp && ui.page.exp.cash; if (!c) return;
      if (!name) { ui.cash.dkErr = 'กรอกชื่อรายการ'; render(); return; }
      if (!isFinite(p) || p < 0) { ui.cash.dkErr = 'กรอกราคาเป็นตัวเลขไม่ติดลบ'; render(); return; }
      ui.cash.dkErr = '';
      act('dk-add', function (a, rid) { return api.addDrinkItem(a, { item: name, unitPriceSatang: Math.round(p * 100), expectedVersion: c.sessionVersion, commandId: rid }); },
        function (r) { return (r.data.restored ? 'กู้คืน ' : 'เพิ่ม ') + r.data.item + ' ' + baht(r.data.unitPriceSatang); },
        function (r) { ui.cash.newItem = ''; ui.cash.newPrice = ''; flash('drink:' + r.data.itemId); });
    },
    'dk-restore': function (el) {
      var c = ui.page.exp && ui.page.exp.cash, name = el.getAttribute('data-n'), p = +el.getAttribute('data-p'); if (!c) return;
      act('dk-add', function (a, rid) { return api.addDrinkItem(a, { item: name, unitPriceSatang: p, expectedVersion: c.sessionVersion, commandId: rid }); }, 'กู้คืน ' + name + ' แล้ว',
        function (r) { flash('drink:' + r.data.itemId); });
    },
    'dk-edit': function (el) {
      var c = ui.page.exp.cash, id = el.getAttribute('data-id'), it = c.drinkItems.filter(function (x) { return (x.itemId || x.item) === id; })[0]; if (!it) return;
      ui.cash.dedit = { itemId: id, item: it.item, price: String(it.unitPriceSatang / 100) }; ui.cash.dkErr = ''; render();
      var f = document.querySelector('[data-fk="dk-n"]'); if (f) f.focus();
    },
    'dk-cancel': function () { ui.cash.dedit = null; ui.cash.dkErr = ''; render(); },
    'dk-save': function () {
      var e = ui.cash.dedit, c = ui.page.exp && ui.page.exp.cash; if (!e || !c) return;
      var p = parseFloat(e.price), name = (e.item || '').trim();
      if (!name || !isFinite(p) || p < 0) { ui.cash.dkErr = 'กรอกชื่อและราคาเป็นตัวเลขไม่ติดลบ'; render(); return; }
      ui.cash.dkErr = '';
      act('dk:' + e.itemId, function (a, rid) { return api.updateDrinkItem(a, { itemId: e.itemId, item: name, unitPriceSatang: Math.round(p * 100), expectedVersion: c.sessionVersion, commandId: rid }); },
        'แก้ ' + name + ' แล้ว', function () { flash('drink:' + e.itemId); ui.cash.dedit = null; });
    },
    'dk-remove': function (el) {
      var c = ui.page.exp.cash, id = el.getAttribute('data-id'), it = c.drinkItems.filter(function (x) { return x.itemId === id; })[0]; if (!it) return;
      ask('ลบ "' + it.item + '"', 'เลิกใช้รายการนี้ (กู้คืนได้) • บรรทัดน้ำที่ลงไว้แล้วยังคิดเงินตามเดิม บิลที่เช็คแล้วไม่เปลี่ยน', 'ลบ', function () {
        act('dk:' + id, function (a, rid) { return api.removeDrinkItem(a, { itemId: id, expectedVersion: c.sessionVersion, commandId: rid }); }, 'ลบ ' + it.item + ' แล้ว');
      }, 'danger');
    },
    // QA-28 / R3-H: เช็คบิลได้เฉพาะคนที่พร้อม (คนที่รอยืนยันลูกเช็คให้ภายหลัง — เซิร์ฟเวอร์ข้ามคนที่เช็คแล้ว ไม่เขียนทับ)
    freeze: function () {
      var e = ui.page.exp; if (!e || !e.cash) return;
      var p = billPlan(e.bills, e.cash), wait = p.waiting.length, n = p.ready.length, zero = p.readyAll.length - n;
      var body = (n ? 'เช็คบิล ' + n + ' คน • ' : '') + 'หลังเช็คบิล ราคาและรายการน้ำของรอบนี้แก้ไม่ได้ สมาชิกจะเห็น QR สำหรับจ่าย' +
        (wait ? ' • อีก ' + wait + ' คนรอยืนยันลูก (' + p.unconf.map(gameLabel).join(', ') + ') เช็คให้ได้หลังยืนยัน' : '');
      ask(wait ? 'เช็คบิลคนที่พร้อม' : 'เช็คบิลรอบนี้', body, n ? 'เช็คบิล ' + n + ' คน' : 'เช็คบิลรอบนี้', function () {
        act('freeze', function (a, rid) { return api.freezeBills(a, { commandId: rid }); }, function (r) {
          // QA-41: เซิร์ฟเวอร์ (ก่อน billsFrozenAt) ออกบิล 0 บาทให้คนที่มาแต่ไม่ได้เล่นด้วย — ข้อความนับเฉพาะคนที่ต้องมีบิล ให้ตรงกับปุ่ม
          var d = r.data || {}, left = (d.blockedMemberIds || []).length, ex = (d.extrasIssued || []).length, got = Math.max(0, (d.bills || 0) - zero);
          return (d.partial || left ? 'เช็คบิลแล้ว ' + got + ' คน • รอยืนยันลูก ' + left + ' คน' : 'เช็คบิลแล้ว ' + got + ' คน • ครบทุกคน') +
            (ex ? ' • ออกรายการเพิ่มเติม ' + ex + ' คน' : '');
        });
      });
    },
    // R3-T: สมาชิกเช็คบิลของตนเอง (freezeMyBill ส่งแค่ sessionId — เซิร์ฟเวอร์ใช้ตัวตนผู้กดเป็น memberId)
    'self-freeze': function () {
      var e = ui.page.exp, f = e && e.bills && e.bills.selfFreeze; if (!f || !f.canFreeze) return;
      var extras = f.kind === 'extras';
      ask(extras ? 'ออกรายการเพิ่มเติมของฉัน' : 'เช็คบิลของฉัน',
        extras ? 'เพิ่มค่าลูกของเกมที่ตีต่อหลังเช็คบิลเป็นรายการเพิ่มเติม • บิลเดิมและยอดที่จ่ายแล้วไม่เปลี่ยน'
          : 'สรุปยอดของคุณตอนนี้แล้วจ่ายได้ทันที (QR / แนบสลิป) • ถ้าตีต่อหลังจากนี้ ค่าลูกเกมใหม่จะเป็นรายการเพิ่มเติม',
        extras ? 'ออกรายการเพิ่มเติม' : 'เช็คบิล', function () {
          act('self-freeze', function (a, rid) {
            return Promise.resolve(api.freezeMyBill(a, { sessionId: sid(), commandId: rid })).then(function (r) { return freezeResult(r, true); });
          }, function (r) { return freezeDoneText(r, '', true); }).then(function (r) {
            // หลังโหลดบิลที่เช็คแล้ว: พาไปที่ QR / ปุ่มแนบสลิป (จ่ายได้ทันที)
            if (r && r.ok) { var q = document.querySelector('.qrbox') || document.querySelector('[data-act="slip"]'); if (q) q.scrollIntoView({ block: 'center' }); }
          });
        });
    },
    // R3-T: คนเก็บเงินของรอบเช็คบิลรายคน (freezeBills{sessionId, memberId}) — ตรรกะเดียวกับสมาชิกเช็คของตนเอง
    'freeze-m': function (el) {
      var m = el.getAttribute('data-m'), e = ui.page.exp; if (!m || !e || !e.cash) return;
      var name = plainName(m), b = e.bills.bills.filter(function (x) { return x.memberId === m && x.sessionId === sid(); })[0];
      var at = (e.cash.attendees || []).filter(function (x) { return x.memberId === m; })[0];
      var f = (b && b.freeze) || (at && at.freeze); if (!f || !f.canFreeze) return;
      var extras = f.kind === 'extras';
      ask(extras ? 'ออกรายการเพิ่มเติมของ ' + name : 'เช็คบิลของ ' + name,
        (extras ? 'เพิ่มค่าลูกเกมที่ตีต่อหลังเช็คบิลของ ' + name + ' เป็นรายการเพิ่มเติม • บิลเดิมไม่เปลี่ยน'
          : 'สรุปยอดของ ' + name + (b && b.totalSatang != null ? ' ' + baht(b.totalSatang) : '') + ' • ' + name + ' จะเห็น QR สำหรับจ่ายทันที • บิลของคนอื่นไม่เปลี่ยน') +
        (pricesLocked(e.cash) ? '' : ' • หลังเช็คบิล ราคาและรายการน้ำของรอบนี้แก้ไม่ได้'),
        extras ? 'ออกรายการเพิ่มเติม' : 'เช็คบิล ' + name, function () {
          act('freeze-m:' + m, function (a, rid) {
            return Promise.resolve(api.freezeBills(a, { sessionId: sid(), memberId: m, commandId: rid })).then(function (r) { return freezeResult(r, false); });
          }, function (r) { return freezeDoneText(r, name, false); });
        });
    },
    // R3-I: ออกรายการเพิ่มเติมให้คนที่เช็คบิลแล้วลงตีต่อ (บิลเดิม/ยอดที่จ่ายแล้วไม่เปลี่ยน)
    'issue-extras': function () {
      var e = ui.page.exp; if (!e || !e.cash) return;
      var p = billPlan(e.bills, e.cash), n = p.extrasReady.length; if (!n) return;
      ask('ออกรายการเพิ่มเติม', 'เพิ่มค่าลูกของเกมที่ตีต่อหลังเช็คบิลให้ ' + p.extrasReady.map(function (x) { return plainName(x.memberId); }).join(', ') +
        ' • บิลเดิมและยอดที่จ่ายแล้วไม่เปลี่ยน ส่วนเพิ่มเป็นยอดค้างใหม่', 'ออกรายการ ' + n + ' คน', function () {
        act('issue-extras', function (a, rid) { return api.issueBillExtras(a, { sessionId: sid(), commandId: rid }); }, function (r) {
          var d = r.data || {}, k = (d.extrasIssued || []).length, w = (d.extrasPending || []).length;
          return 'ออกรายการเพิ่มเติมแล้ว ' + k + ' คน' + (w ? ' • ยังรอ ' + w + ' คน' : '');
        });
      });
    },
    'pay-ok': function (el) {
      var p = el.getAttribute('data-p'), v = +el.getAttribute('data-v'), ref = ((ui.cash.ref || {})[p] || '').trim();
      ask('ยืนยันรับเงิน', 'ตรวจในแอปธนาคารแล้วว่าเงินเข้าจริง' + (ref ? ' • เลขอ้างอิง ' + ref : ''), 'ยืนยันรับเงิน', function () {
        act('pay:' + p, function (a, rid) { return api.confirmPayment(a, { paymentId: p, expectedVersion: v, transRef: ref || undefined, commandId: rid }); }, 'ยืนยันรับเงินแล้ว');
      });
    },
    'pay-no': function (el) {
      var p = el.getAttribute('data-p'), v = +el.getAttribute('data-v'), why = ((ui.cash.why || {})[p] || '').trim();
      act('pay:' + p, function (a, rid) { return api.rejectPayment(a, { paymentId: p, expectedVersion: v, reason: why, commandId: rid }); }, 'บันทึกว่าไม่ผ่านแล้ว • สมาชิกส่งสลิปใหม่ได้');
    },
    slip: function (el) {
      sendSlip(el, 'slip', 'ส่งสลิปแล้ว รอคนเก็บเงินยืนยัน');
    },
    cslip: function (el) {
      sendSlip(el, 'cslip', 'แนบสลิปแทนสมาชิกแล้ว • ตรวจยอดแล้วกดยืนยันรับเงิน');
    },
    'save-price': function () {
      var f = ui.cash.price, c = ui.page.exp && ui.page.exp.cash; if (!f || !c) return;
      function sat(x) { var n = parseFloat(x); return isFinite(n) && n >= 0 ? Math.round(n * 100) : NaN; }
      var fee = sat(f.fee), sh = sat(f.sh);
      if (isNaN(fee) || isNaN(sh)) { f.err = 'กรอกราคาเป็นตัวเลขไม่ติดลบ'; render(); return; }
      f.err = '';
      // เครื่องดื่มแก้ผ่าน add/update/removeDrinkItem แล้ว — ไม่ส่ง drinkPrices (ส่งทั้งรายการจะไปแทนรายการเดิม)
      act('price', function (a, rid) { return api.setSessionPrices(a, { courtFeeSatang: fee, shuttlePriceSatang: sh, expectedVersion: c.sessionVersion, commandId: rid }); },
        'บันทึกราคาแล้ว • ใช้กับทุกเกมในรอบนี้', function () { ui.cash.price = null; });
    },
    // ---- ยืนยันระดับมือ / สมัคร
    'lv-ok': function (el) {
      var id = el.getAttribute('data-id'), v = +el.getAttribute('data-v'), m = (ui.page.members.members || []).filter(function (x) { return x.memberId === id; })[0];
      var lvl = ui.lvPick[id] || (m && m.declaredLevel);
      act('lv:' + id, function (a, rid) { return api.confirmLevel(a, { memberId: id, level: lvl, expectedVersion: v, commandId: rid }); }, 'ยืนยันระดับ ' + lvl + ' ให้ ' + (m ? m.nickname : id));
    },
    // R4-B (137): รายการรอยืนยันระดับมือ
    'lv-quick': function (el) {
      var id = el.getAttribute('data-id'), m = ((ui.page.members && ui.page.members.members) || []).filter(function (x) { return x.memberId === id; })[0];
      if (m) confirmLevelRow(id, m.declaredLevel);
    },
    'lv-edit': function (el) {
      var id = el.getAttribute('data-id'), m = ((ui.page.members && ui.page.members.members) || []).filter(function (x) { return x.memberId === id; })[0];
      if (!m) return;
      ui.lvEdit = { id: id, pick: m.declaredLevel || '' }; render();
      var c = document.querySelector('#lq-' + id + ' .lvq-chip[aria-pressed="true"]') || document.querySelector('#lq-' + id + ' .lvq-chip'); if (c) c.focus({ preventScroll: true });
    },
    'lv-chip': function (el) {
      if (!ui.lvEdit || ui.lvEdit.id !== el.getAttribute('data-id')) return;
      ui.lvEdit.pick = el.getAttribute('data-v'); render();
    },
    'lv-edit-cancel': function () {
      var id = ui.lvEdit && ui.lvEdit.id; ui.lvEdit = null; render();
      var b = id && document.querySelector('#lq-' + id + ' [data-act="lv-edit"]'); if (b) b.focus({ preventScroll: true });
    },
    // R4-C: คำขอจัดคู่ (สมาชิก)
    'mr-open': function () {
      var d = ui.page.program; if (!d) return;
      ui.mr = { sid: d.sessionId, A: [myId(), null], B: [null, null], at: 1, q: '', note: '' }; render();
      var b = document.querySelector('.mr-cand:not([disabled])'); if (b) b.focus({ preventScroll: true });
    },
    'mr-cancel': function () { ui.mr = null; render(); var b = document.querySelector('[data-act="mr-open"]'); if (b) b.focus({ preventScroll: true }); },
    'mr-slot': function (el) {
      var f = ui.mr, i = +el.getAttribute('data-i'); if (!f) return;
      var s = f.A.concat(f.B);
      if (s[i] && s[i] !== myId() && f.at === i) { s[i] = null; f.A = s.slice(0, 2); f.B = s.slice(2); } // แตะช่องที่เลือกอยู่ซ้ำ = เอาชื่อออก
      f.at = i; render();
    },
    'mr-pick': function (el) {
      var f = ui.mr, id = el.getAttribute('data-id'); if (!f) return;
      var s = f.A.concat(f.B), cur = s.indexOf(id);
      if (cur !== -1) { s[cur] = null; f.at = cur; }
      else {
        var at = f.at != null && !s[f.at] ? f.at : s.indexOf(null);
        if (at === -1) at = f.at != null && s[f.at] !== myId() ? f.at : -1;
        if (at === -1) return;
        s[at] = id; var nx = s.indexOf(null); f.at = nx === -1 ? at : nx;
      }
      f.A = s.slice(0, 2); f.B = s.slice(2); render();
    },
    'mr-swap': function () { var f = ui.mr; if (!f) return; var a = f.A; f.A = f.B; f.B = a; var s = f.A.concat(f.B), nx = s.indexOf(null); f.at = nx === -1 ? null : nx; render(); },
    'mr-clear': function () { var f = ui.mr; if (!f) return; var s = f.A.concat(f.B).map(function (id) { return id === myId() ? id : null; }); f.A = s.slice(0, 2); f.B = s.slice(2); f.at = s.indexOf(null); render(); },
    'mr-submit': function () {
      var f = ui.mr; if (!f || f.A.concat(f.B).some(function (x) { return !x; })) return;
      var payload = { teamA: f.A.slice(), teamB: f.B.slice(), note: (f.note || '').trim() || null };
      act('mr-submit', function (a, rid) { return api.submitMatchRequest(a, Object.assign({ commandId: rid }, payload)); }, 'ส่งคำขอจัดคู่แล้ว • รอผู้จัดอนุมัติ', function () { ui.mr = null; },
        function (res) { if (res && (res.code === 'SESSION_CLOSED' || res.code === 'REQUEST_PENDING_EXISTS')) setTimeout(function () { load({ silent: true }); }, 0); return false; });
    },
    'mr-withdraw': function (el) {
      var id = el.getAttribute('data-id'), d = ui.page.program, r = d && (d.myMatchRequests || []).filter(function (x) { return x.requestId === id; })[0];
      if (!r) return;
      ask('ถอนคำขอจัดคู่', 'คำขอนี้จะตกทั้งคู่', 'ถอนคำขอ', function () {
        act('mr-w:' + id, function (a, rid) { return api.withdrawMatchRequest(a, { requestId: id, expectedVersion: r.version, commandId: rid }); }, 'ถอนคำขอแล้ว', null, mrReloadOnClosed);
      }, 'danger');
    },
    // R4-C: ผู้จัดของรอบ อนุมัติ / ไม่อนุมัติ
    'mra-open': function (el) { ui.mra = { id: el.getAttribute('data-id'), mode: el.getAttribute('data-m'), pos: '', reason: '' }; render(); var x = document.querySelector('#mro-' + ui.mra.id + ' .mr-decide select, #mro-' + ui.mra.id + ' .mr-decide input'); if (x) x.focus({ preventScroll: true }); },
    'mra-cancel': function () { ui.mra = null; render(); },
    'mra-ok': function (el) {
      var id = el.getAttribute('data-id'), d = mtModel(), r = d && (d.matchRequests || []).filter(function (x) { return x.requestId === id; })[0];
      if (!r || !ui.mra || ui.mra.id !== id) return;
      var pos = +(ui.mra.pos || d.queue.length + 1);
      act('mr-o:' + id, function (a, rid) { return api.approveMatchRequest(a, { requestId: id, expectedVersion: r.version, position: pos, expectedQueueVersion: d.queueVersion, commandId: rid }); },
        function (res) { var x = res.data || {}; return 'อนุมัติแล้ว • เข้าคิวที่ ' + (x.queuePosition || pos) + (x.gameSeq != null ? ' (เกมส์ ' + x.gameSeq + ')' : ''); },
        function (res) { ui.mra = null; var w = (res.data && res.data.warnings || []).map(function (x) { return x.message; }); if (res.data && res.data.restRoundWarning) w.push(typeof res.data.restRoundWarning === 'string' ? res.data.restRoundWarning : 'มีคนเพิ่งจบเกม'); if (w.length) toast(api.userTerms(w.slice(0, 2).join(' • '))); },
        mrReloadOnClosed);
    },
    'mrr-ok': function (el) {
      var id = el.getAttribute('data-id'), d = mtModel(), r = d && (d.matchRequests || []).filter(function (x) { return x.requestId === id; })[0];
      if (!r || !ui.mra || ui.mra.id !== id) return;
      var reason = (ui.mra.reason || '').trim() || null;
      act('mr-o:' + id, function (a, rid) { return api.rejectMatchRequest(a, { requestId: id, expectedVersion: r.version, reason: reason, commandId: rid }); }, 'ไม่อนุมัติคำขอแล้ว', function () { ui.mra = null; }, mrReloadOnClosed);
    },
    // R4-D (146): แก้ระดับของคนที่ยืนยันแล้ว — ปุ่ม "แสดงรายชื่อ" (QA: เดิมคีย์ซ้ำเป็น 'lvc-edit' ทำให้ปุ่มนี้ไม่มีตัวจัดการ)
    'lvc-show': function () {
      ui.lvShowConfirmed = 'loading'; render();
      var p = load({ silent: true }), done = function () { ui.lvShowConfirmed = true; render(); };
      if (p && typeof p.then === 'function') p.then(done, done); else done();
    },
    'lvc-edit': function (el) {
      var id = el.getAttribute('data-id'), m = ((ui.page.members && ui.page.members.confirmed) || []).filter(function (x) { return x.memberId === id; })[0];
      if (!m) return;
      ui.lvEdit = { id: id, pick: m.verifiedLevel || '', confirmed: true }; render();
      var c = document.querySelector('#lc-' + id + ' .lvq-chip[aria-pressed="true"]') || document.querySelector('#lc-' + id + ' .lvq-chip'); if (c) c.focus({ preventScroll: true });
    },
    'lvc-cancel': function () {
      var id = ui.lvEdit && ui.lvEdit.id; ui.lvEdit = null; render();
      var b = id && document.querySelector('#lc-' + id + ' [data-act="lvc-edit"]'); if (b) b.focus({ preventScroll: true });
    },
    'lvc-ok': function (el) {
      var e = ui.lvEdit, id = el.getAttribute('data-id');
      var m = ((ui.page.members && ui.page.members.confirmed) || []).filter(function (x) { return x.memberId === id; })[0];
      if (!e || !e.confirmed || e.id !== id || !e.pick || !m || e.pick === m.verifiedLevel) return;
      var level = e.pick;
      act('lvc:' + id, function (a, rid) { return api.confirmLevel(a, { memberId: id, level: level, expectedVersion: m.version, commandId: rid }); },
        'เปลี่ยนระดับ ' + m.nickname + ' เป็น ' + level, function () { if (ui.lvEdit && ui.lvEdit.id === id) ui.lvEdit = null; },
        function (res) { if (res && res.code === 'MEMBER_NOT_FOUND') setTimeout(function () { load({ silent: true }); }, 0); return false; });
    },
    'lv-edit-ok': function (el) { var e = ui.lvEdit; if (e && e.id === el.getAttribute('data-id') && e.pick) confirmLevelRow(e.id, e.pick); },
    // R4-B (136): แก้ชื่อ/เบอร์ของตนเอง
    'prof-save': function () { saveProfile(false); },
    'prof-dup-ok': function () {
      var f = ui.prof; if (!f || !f.dup || normNick(f.nickname) !== f.dup.name) { if (f) f.dup = null; render(); return; }
      saveProfile(true);
    },
    'prof-reset': function () { var f = ui.prof; if (!f) return; f.nickname = f.base.nickname; f.phone = f.base.phone; f.errors = {}; f.dup = null; render(); },
    // R3-Z: ชื่อเล่นซ้ำ → ผู้ใช้กด "ใช้ชื่อนี้ต่อ" = ส่งฟอร์มเดิม + confirmDuplicateName:true (ผูกกับชื่อที่เตือนเท่านั้น)
    'register-dup-ok': function () {
      if (!ui.reg.dup || normNick(ui.reg.nickname) !== ui.reg.dup.name) { ui.reg.dup = null; render(); return; }
      H.register(null, true);
    },
    register: function (el, confirmDup) {
      var f = ui.reg, e = {};
      if (!f.nickname.trim()) e.nickname = 'กรอกชื่อเล่น';
      if (!f.declaredLevel) e.declaredLevel = 'เลือกระดับมือ';
      // R3-G: เบอร์บังคับ และเฉพาะเบอร์มือถือไทย 10 หลัก ขึ้นต้น 06/08/09 (เซิร์ฟเวอร์ตรวจซ้ำ)
      var ph = normPhone(f.phone);
      if (!ph) e.phone = 'กรุณากรอกเบอร์มือถือ';
      else if (!/^0[689]\d{8}$/.test(ph)) e.phone = 'เบอร์มือถือต้องเป็นเบอร์ไทย 10 หลัก ขึ้นต้นด้วย 06, 08 หรือ 09';
      f.errors = e;
      if (Object.keys(e).length) { render(); var x = document.querySelector('.field-err'); if (x) x.scrollIntoView({ block: 'center' }); return; }
      // ยืนยันได้เฉพาะชื่อที่เพิ่งถูกเตือน (แก้ชื่อแล้ว = ส่งแบบปกติ ไม่ยืนยันให้)
      var confirm = confirmDup === true && !!f.dup && normNick(f.nickname) === f.dup.name;
      var sentName = normNick(f.nickname);
      act('register', function (a, rid) {
        var payload = { nickname: f.nickname.trim(), declaredLevel: f.declaredLevel, mixedType: f.mixedType || null, phone: normPhone(f.phone), commandId: rid };
        if (f.memberType === 'guest') payload.memberType = 'guest'; // R3-AD
        if (confirm) payload.confirmDuplicateName = true;
        return api.registerMember(a, payload);
      },
        function (r) { return r.data.alreadyRegistered ? 'บัญชี LINE นี้สมัครไว้แล้ว' : r.data.memberType === 'guest' ? 'สมัครเป็นแขกแล้ว • ผู้จัดจะกำหนดระดับมือตอนคุณมาถึงสนาม' : 'สมัครแล้ว • รอผู้จัดหรือแอดมินยืนยันระดับมือ'; },
        function () { ui.reg = { nickname: '', declaredLevel: '', mixedType: '', phone: '', memberType: 'member', errors: {}, dup: null }; },
        function (res) {
          if (res.code !== 'DUPLICATE_NICKNAME') return false;
          // ไม่ล้างข้อมูลที่กรอก; เตือนใต้ช่องชื่อเล่น (ข้อความเซิร์ฟเวอร์ หรือข้อความไทยของ adapter)
          ui.reg.dup = { name: sentName, message: api.describeError(res) };
          setTimeout(function () { var w = document.getElementById('reg-dup'); if (w) w.scrollIntoView({ block: 'center' }); }, 0);
          return true;
        });
    }
  };
  // คำสั่งที่เซิร์ฟเวอร์ตอบ LINEUP_INVALID / ต้องการเหตุผล → แสดง reasonsOrganizer ในแถบแจ้ง (showError) แล้วให้ผู้จัดแก้เอง

  // ---------- R4 ปุ่มของ Home / ประลองยุทธ (คำสั่งผ่าน act: กันกดซ้ำ + commandId เดิมตอนลองใหม่) ----------
  function evId() { var d = ui.page.event; return d && d.event ? d.event.eventId : ''; }
  function evCmd(key, name, payload, okText, after) {
    return act(key, function (a, rid) { var p = Object.assign({}, payload, { commandId: rid }); return evApi.cmd(name, a, p); }, okText, after);
  }
  /** แชท 22: ข้อความเตือนใต้ช่อง (ยังไม่ส่งคำสั่ง) + โฟกัสช่องที่ต้องแก้ */
  function evFieldErr(k, msg, sel) {
    ui.evx.err = {}; ui.evx.err[k] = msg; render();
    var x = sel && document.querySelector(sel); if (x) { x.focus({ preventScroll: true }); x.scrollIntoView({ block: 'center' }); }
  }
  /** ออกจากหน้าตรวจทานหลังทำสำเร็จ — แทนที่ประวัติ (กดย้อนกลับไม่วนกลับมาหน้ายืนยันเดิม) */
  function evReplace(o) {
    var q = []; Object.keys(o || {}).forEach(function (k) { if (o[k]) q.push(k + '=' + encodeURIComponent(o[k])); });
    location.replace('#/event' + (q.length ? '?' + q.join('&') : ''));
  }
  function annDateMs(v, end) { return v ? Date.parse(v + (end ? 'T23:59:00+07:00' : 'T00:00:00+07:00')) : null; }
  function annDateStr(ms) { return ms ? new Date(ms + 7 * 3600000).toISOString().slice(0, 10) : ''; }
  Object.assign(H, {
    'ev-nav': function (el) { go(el.getAttribute('data-r')); },
    'ev-go': function (el) {
      var o = {};
      ['season', 'tab', 'div', 'form', 'step', 'panel'].forEach(function (k) { var v = el.getAttribute('data-' + k); if (v != null) o[k] = v; });
      if (o.form != null) { ui.evf = null; ui.annf = null; }
      go('event', o);
    },
    'ev-tab': function (el) { evGo({ tab: el.getAttribute('data-v') }); },
    'ev-div': function (el) { evGo({ div: el.getAttribute('data-v') }); },
    'ev-mine': function () { ui.ev.mine = !ui.ev.mine; render(); },
    // แชท 24: ส่วนขยายของการ์ดคิวของฉันแบบกระชับ (จำสถานะเปิดไว้ข้ามการวาดใหม่/อัปเดตเงียบ)
    'myq-more': function () {
      ui.prog.myqOpen = !ui.prog.myqOpen; render(); if (ui.prog.myqOpen) centerMyShuttle();
      var tg = document.querySelector('[data-act="myq-more"]'); if (tg) tg.focus({ preventScroll: true });
    },
    'ev-phase': function (el) { ui.ev.phase = el.getAttribute('data-v'); render(); },
    'ev-lstat': function (el) { ui.ev.lstat = el.getAttribute('data-v'); render(); },
    'ev-apply-div': function (el) {
      ui.ev.apply = { divisionId: el.getAttribute('data-d'), partnerId: '', q: '', review: false }; render();
      var q = document.querySelector('[data-model="ev.apply.q"]'); if (q) q.focus();
    },
    'ev-apply-cancel': function () { ui.ev.apply = null; render(); },
    'ev-pick': function (el) { if (!ui.ev.apply) return; ui.ev.apply.partnerId = el.getAttribute('data-m'); ui.ev.apply.review = true; render(); var b = document.querySelector('[data-act="ev-apply"]'); if (b) b.focus(); },
    'ev-apply-back': function () { if (ui.ev.apply) { ui.ev.apply.review = false; ui.ev.apply.partnerId = ''; } render(); },
    'ev-apply': function () {
      var ap = ui.ev.apply; if (!ap || !ap.partnerId) return;
      evCmd('ev-apply', 'applyTeam', { eventId: evId(), divisionId: ap.divisionId, partnerId: ap.partnerId }, 'ส่งคำเชิญแล้ว • รอคู่หูยืนยันในแอป', function () { ui.ev.apply = null; });
    },
    'ev-respond': function (el) {
      var id = el.getAttribute('data-e'), yes = el.getAttribute('data-v') === '1';
      var run = function () { evCmd('evinv:' + id, 'respondInvite', { entryId: id, accept: yes }, yes ? 'เข้าร่วมทีมแล้ว • รอผู้จัดอนุมัติ' : 'ปฏิเสธคำเชิญแล้ว'); };
      if (yes) run(); else ask('ปฏิเสธคำเชิญ', 'ปฏิเสธคำเชิญจาก ' + (el.getAttribute('data-n') || 'ผู้ชวน') + ' ? ระบบจะแจ้งผู้ชวนในแอปและคืนสิทธิ์ให้สมัครใหม่', 'ปฏิเสธ', run, 'danger');
    },
    'ev-withdraw': function (el) {
      var id = el.getAttribute('data-e');
      ask('ถอนคำเชิญ', 'ถอนคำเชิญนี้ก่อนคู่หูตอบ? สมัครใหม่ได้ในช่วงรับสมัคร', 'ถอนคำเชิญ', function () { evCmd('evme:' + id, 'withdrawInvite', { entryId: id }, 'ถอนคำเชิญแล้ว'); }, 'danger');
    },
    'ev-copy': function (el) {
      var ref = el.getAttribute('data-r'); if (!ref) return;
      // ลิงก์ส่วนตัว: เซิร์ฟเวอร์ตรวจว่าผู้เปิด = ผู้ถูกชวนทุกครั้ง (หน้าเว็บจริงใช้ลิงก์ LIFF + liff.state — งานของ line-integration)
      // หน้าเว็บจริง: ลิงก์ LIFF (liff.line.me/<LIFF ID>?page=event&inv=…) จาก live-boot — ไม่มี LIFF ID = แจ้งผู้ใช้ ไม่สร้างลิงก์เอง
      var url = LIVE ? (typeof HOST.buildInviteUrl === 'function' ? HOST.buildInviteUrl(ref) : null) : location.href.split('#')[0] + '#/event?inv=' + encodeURIComponent(ref);
      if (!url) { toast('สร้างลิงก์คำเชิญไม่ได้ในหน้านี้ • ให้คู่หูเปิดแอปแล้วดูกล่อง "รอฉันตอบรับ" ที่หน้า Home'); return; }
      var done = function () { toast('คัดลอกลิงก์แล้ว • ส่งให้คู่หูทางแชทส่วนตัว (ห้ามโพสต์ในกลุ่ม)'); };
      try { if (navigator.clipboard && navigator.clipboard.writeText) { navigator.clipboard.writeText(url).then(done, function () { toast('คัดลอกไม่ได้ • ลิงก์: ' + url); }); return; } } catch (e) { /* ignore */ }
      toast('ลิงก์คำเชิญ: ' + url);
    },
    'ev-decide': function (el) {
      var id = el.getAttribute('data-e'), yes = el.getAttribute('data-v') === '1', reason = String(ui.ev.reason[id] || '').trim();
      if (!yes && !reason) { ui.banner = { kind: 'invalid', tag: 'ยังไม่ได้บันทึก', message: 'ใส่เหตุผลที่ไม่อนุมัติก่อน (ส่งถึงทั้งคู่เท่านั้น)' }; render(); return; }
      evCmd('evdec:' + id, 'decideEntry', { entryId: id, approve: yes, reason: reason }, yes ? 'อนุมัติทีมแล้ว • ขึ้นในรายชื่อผู้เข้าแข่งขัน' : 'ไม่อนุมัติแล้ว • แจ้งทั้งคู่พร้อมเหตุผล', function () { delete ui.ev.reason[id]; });
    },
    'ev-start': function (el) {
      var dv = el.getAttribute('data-d');
      ask('เริ่มการแข่งขัน', 'ระบบจะสำเนารายชื่อทีมและระดับมือ ณ ตอนนี้ แล้วสร้างร่างสาย/ตารางให้ตรวจก่อนประกาศ (กดซ้ำ = เปิดร่างเดิม ไม่สุ่มใหม่)', 'เริ่ม', function () {
        evCmd('evst:' + dv, 'startDivision', { eventId: evId(), divisionId: dv }, 'สร้างร่างแล้ว • ตรวจและสลับตำแหน่งได้ก่อนยืนยัน');
      });
    },
    'ev-slot': function (el) {
      var dv = el.getAttribute('data-d'), i = +el.getAttribute('data-i'), pk = ui.ev.swapPick;
      if (!pk || pk.d !== dv) { ui.ev.swapPick = { d: dv, i: i }; render(); var b = document.querySelector('[data-act="ev-slot"][data-i="' + i + '"]'); if (b) b.focus(); return; }
      if (pk.i === i) { ui.ev.swapPick = null; render(); return; }
      ui.ev.swapPick = null;
      evCmd('evswap', 'swapBracketSlots', { eventId: evId(), divisionId: dv, a: pk.i, b: i }, 'สลับช่อง ' + (pk.i + 1) + ' กับ ' + (i + 1) + ' แล้ว', function () { (ui.ev.undo[dv] = ui.ev.undo[dv] || []).push([pk.i, i]); });
    },
    'ev-undo': function (el) {
      var dv = el.getAttribute('data-d'), st = ui.ev.undo[dv] || [], last = st[st.length - 1]; if (!last) return;
      evCmd('evswap', 'swapBracketSlots', { eventId: evId(), divisionId: dv, a: last[0], b: last[1] }, 'ย้อนการสลับล่าสุดแล้ว', function () { st.pop(); });
    },
    'ev-confirm': function (el) {
      var dvId = el.getAttribute('data-d'), d = ui.page.event, slots = d.admin.draftSlots[dvId] || [], T = evTeams(d), txt = [];
      if (d.event.format === 'knockout') {
        var B = 1; while (B < slots.length) B *= 2;
        for (var i = 0; i < B; i += 2) {
          var a = slots[i] ? teamText(T[slots[i]].players) : 'BYE', b = slots[i + 1] ? teamText(T[slots[i + 1]].players) : 'BYE';
          txt.push('คู่ ' + (i / 2 + 1) + ': ' + (b === 'BYE' || a === 'BYE' ? (a === 'BYE' ? b : a) + ' ได้ BYE' : a + ' พบ ' + b));
        }
      } else txt.push(slots.length + ' ทีม พบกันหมด ' + (d.event.legs || 1) + ' เฟส');
      ask('ยืนยันสายการแข่งขัน', txt.join(' • ') + ' • ยืนยันแล้วล็อกตำแหน่งและประกาศให้สมาชิกเห็น', 'ยืนยันสาย', function () {
        evCmd('evconf:' + dvId, 'confirmSchedule', { eventId: evId(), divisionId: dvId }, 'ยืนยันสายแล้ว • สมาชิกเห็นตารางแล้ว', function () { delete ui.ev.undo[dvId]; });
      });
    },
    'ev-send': function (el) { var f = el.getAttribute('data-f'); evCmd('evfx:' + f, 'sendFixtureToProgram', { fixtureId: f }, 'ส่งเข้าคิว Program แล้ว (ใช้ 1 ช่องคิว)'); },
    'ev-return': function (el) {
      var f = el.getAttribute('data-f');
      ask('คืนแมตช์ ' + (el.getAttribute('data-c') || ''), 'คืนแมตช์ไปหน้าตาราง ไม่มีผลชนะ/แพ้ ไม่เปลี่ยนทีม และคืนช่องคิว', 'คืนแมตช์', function () { evCmd('evfx:' + f, 'returnFixture', { fixtureId: f }, 'คืนแมตช์แล้ว'); });
    },
    // ---------- แชท 22: งานผู้จัดช่วงท้าย Season ----------
    'ev-panel-back': function () { evGo({}); },
    'ev-close': function () {
      var d = ui.page.event, e = d && d.event; if (!e) return;
      if (evCloseBlockers(d).length) return;
      if (!ui.evx.closeAck) { evFieldErr('close', 'ติ๊กยืนยันว่าตรวจรายชื่อผู้ได้รางวัลแล้วก่อน', '[data-model="evx.closeAck"]'); return; }
      var pv = (d.admin && d.admin.rewardPreview) || [], nd = {}; pv.forEach(function (r) { nd[r.divisionId] = 1; });
      ask('ยืนยันรางวัลและปิด Season ' + e.seasonNo, 'ประกาศรางวัล ' + Object.keys(nd).length + ' รุ่น (' + pv.length + ' ทีม) ให้สมาชิกเห็นทันที • ผลทุกแมตช์ถูกล็อก • เปิดแก้ได้เฉพาะแอดมินพร้อมเหตุผล', 'ยืนยันและปิด Season', function () {
        evCmd('evclose', 'publishRewardsAndClose', { eventId: e.eventId, expectedVersion: e.version }, 'ประกาศรางวัลและปิด Season ' + e.seasonNo + ' แล้ว', function () {
          ui.evx.celebrate = e.eventId; ui.evx.celebrateAt = Date.now(); ui.evx.closeAck = false;
          // แชท 23: ผู้จัดเห็นแล้วตอนปิด Season → บันทึกว่าเห็นแล้ว (เปิดแท็บ Reward ครั้งหน้าไม่เห็นซ้ำ)
          ui.evx.seen[e.eventId] = 1; evMarkSeen(e.seasonNo);
          evReplace({ season: e.eventId, tab: 'reward' });
        });
      }, 'gold-solid');
    },
    'ev-cancel': function () {
      var d = ui.page.event, e = d && d.event; if (!e) return;
      var reason = String(ui.ev.reason.cancel || '').trim();
      ui.evx.err = {};
      if (!reason) { evFieldErr('cancel-r', 'ใส่เหตุผลที่ยกเลิกก่อน (สมาชิกจะเห็นข้อความนี้)', '[data-model="ev.reason.cancel"]'); return; }
      if (!ui.evx.cancelAck) { evFieldErr('cancel-a', 'ติ๊กยืนยันว่าเข้าใจว่ายกเลิกแล้วย้อนกลับไม่ได้', '[data-model="evx.cancelAck"]'); return; }
      ask('ยืนยันอีกครั้ง: ยกเลิก Season ' + e.seasonNo, '"' + e.name + '" จะถูกยกเลิกทันที • เหตุผล: ' + reason + ' • ย้อนกลับไม่ได้', 'ยกเลิก Season', function () {
        evCmd('evcancel', 'cancelEvent', { eventId: e.eventId, expectedVersion: e.version, reason: reason }, 'ยกเลิก Season ' + e.seasonNo + ' แล้ว', function () {
          delete ui.ev.reason.cancel; ui.evx.cancelAck = false; evReplace({ season: e.eventId, tab: 'register' });
        });
      }, 'danger-solid');
    },
    'ev-reopen': function () {
      var d = ui.page.event, e = d && d.event; if (!e) return;
      var reason = String(ui.ev.reason.reopen || '').trim();
      ui.evx.err = {};
      if (!reason) { evFieldErr('reopen-r', 'ใส่เหตุผลที่เปิดแก้ก่อน', '[data-model="ev.reason.reopen"]'); return; }
      if (!ui.evx.reopenAck) { evFieldErr('reopen-a', 'ติ๊กยืนยันก่อน', '[data-model="evx.reopenAck"]'); return; }
      ask('เปิดแก้ Season ' + e.seasonNo, 'Season กลับเป็นกำลังแข่งขัน • เหตุผล: ' + reason, 'เปิดแก้', function () {
        evCmd('evreopen', 'reopenSeason', { eventId: e.eventId, expectedVersion: e.version, reason: reason }, 'เปิดแก้ Season ' + e.seasonNo + ' แล้ว • แก้เสร็จแล้วอย่าลืมยืนยันรางวัลใหม่', function () {
          delete ui.ev.reason.reopen; ui.evx.reopenAck = false; evReplace({ season: e.eventId, tab: 'standings' });
        });
      }, 'warn-solid');
    },
    'ev-decider': function (el) {
      var dv = el.getAttribute('data-d');
      ask('สร้างเกมตัดสิน รุ่น ' + (el.getAttribute('data-n') || ''), 'สร้างเกมตัดสินสำหรับทีมที่คะแนนเท่ากัน (ไม่มีผลเสมอ) • ผู้จัดของรอบส่งเข้า Program ได้ที่แท็บตาราง • กดซ้ำไม่สร้างซ้ำ', 'สร้างเกมตัดสิน', function () {
        evCmd('evdc:' + dv, 'createDecider', { divisionId: dv }, function (r) {
          var c = (r.data && r.data.created) || [];
          return 'สร้างเกมตัดสิน' + (c.length ? ' ' + c.map(function (x) { return x.matchCode; }).join(', ') : '') + ' แล้ว • ส่งเข้า Program ได้ที่แท็บตาราง';
        });
      });
    },
    'ev-ms-move': function (el) {
      var k = el.getAttribute('data-k'), i = +el.getAttribute('data-i'), dir = +el.getAttribute('data-v'), o = ui.evx.ms[k]; if (!o) return;
      var j = i + dir; if (j < 0 || j >= o.length) return;
      var t = o[i]; o[i] = o[j]; o[j] = t; render();
      var b = document.querySelector('[data-act="ev-ms-move"][data-k="' + k + '"][data-i="' + j + '"][data-v="' + dir + '"]:not([disabled])') || document.querySelector('[data-act="ev-ms-move"][data-k="' + k + '"][data-i="' + j + '"]:not([disabled])');
      if (b) b.focus({ preventScroll: true });
    },
    'ev-ms-save': function (el) {
      var k = el.getAttribute('data-k'), dv = el.getAttribute('data-d'), d = ui.page.event, o = (ui.evx.ms[k] || []).slice(), rk = 'ms:' + k;
      var reason = String(ui.ev.reason[rk] || '').trim();
      ui.evx.err = {};
      if (!reason) { evFieldErr(rk, 'ใส่เหตุผลก่อนบันทึกอันดับ', '[data-model="ev.reason.' + rk + '"]'); return; }
      var iss = ((d.admin && d.admin.issues) || []).filter(function (x) { return x.kind === 'organizer_decision' && x.divisionId === dv; })[0];
      var g = iss && iss.groups[+el.getAttribute('data-g')], p0 = g ? g.positions[0] : 1;
      ask('บันทึกอันดับ รุ่น ' + evDivName(d, dv), o.map(function (id, i) { return 'อันดับ ' + (p0 + i) + ': ' + evTeamTxt(d, id); }).join(' • ') + ' • เหตุผล: ' + reason, 'บันทึกอันดับ', function () {
        evCmd('evms:' + k, 'setManualStanding', { divisionId: dv, order: o, reason: reason }, 'บันทึกอันดับแล้ว • สมาชิกเห็นป้าย "ผู้จัดตัดสิน"', function () { delete ui.ev.reason[rk]; delete ui.evx.ms[k]; });
      });
    },
    'ev-review': function (el) {
      var f = el.getAttribute('data-f'), v = el.getAttribute('data-v'), rk = 'rv:' + f, reason = String(ui.ev.reason[rk] || '').trim();
      ui.evx.err = {};
      if (!reason) { evFieldErr(rk, 'ใส่เหตุผลก่อน', '[data-model="ev.reason.' + rk + '"]'); return; }
      var keep = v === 'keep';
      ask((keep ? 'ใช้ผลเดิม' : 'แข่งใหม่') + ' แมตช์ ' + (el.getAttribute('data-c') || ''), keep ? 'ยืนยันว่าทีมไม่เปลี่ยน ผลเดิมยังใช้ได้ • เหตุผล: ' + reason
        : 'แมตช์กลับไปรอส่งเข้า Program ด้วยทีมตามสายล่าสุด (เกมเดิมยังอยู่ในประวัติก๊วน) • เหตุผล: ' + reason, keep ? 'ใช้ผลเดิม' : 'แข่งใหม่', function () {
        evCmd('evrv:' + f, 'resolveFixtureReview', { fixtureId: f, decision: v, reason: reason }, keep ? 'ใช้ผลเดิมแล้ว' : 'แมตช์กลับไปรอแข่งใหม่แล้ว', function () { delete ui.ev.reason[rk]; });
      });
    },
    'ev-wd-open': function (el) {
      var id = el.getAttribute('data-e'); ui.evx.wd = id; ui.evx.err = {}; render();
      var i = document.querySelector('[data-model="ev.reason.wd:' + id + '"]'); if (i) i.focus();
    },
    'ev-wd-close': function () { ui.evx.wd = ''; ui.evx.err = {}; render(); },
    'ev-wd': function (el) {
      var id = el.getAttribute('data-e'), rk = 'wd:' + id, reason = String(ui.ev.reason[rk] || '').trim(), d = ui.page.event;
      ui.evx.err = {};
      if (!reason) { evFieldErr(rk, 'ใส่เหตุผลก่อนถอนทีม', '[data-model="ev.reason.' + rk + '"]'); return; }
      var ko = d.event.format === 'knockout', name = evTeamTxt(d, id);
      ask('ยืนยันถอนทีม', name + ' • ' + (ko ? 'คู่แข่งในแมตช์ถัดไปชนะผ่านทันที' : 'แมตช์ที่เหลือถูกยกเลิกและผลทุกเกมของทีมถูกตัดออกจากตาราง') + ' • ย้อนกลับเองไม่ได้ • เหตุผล: ' + reason, 'ถอนทีม', function () {
        evCmd('evwd:' + id, 'resolveEntryIssue', { entryId: id, reason: reason }, 'ถอนทีมแล้ว • ' + (ko ? 'คู่แข่งชนะผ่าน' : 'ตารางคะแนนอัปเดตแล้ว'), function () { delete ui.ev.reason[rk]; ui.evx.wd = ''; });
      }, 'danger-solid');
    },
    // ฟอร์ม Event
    'evf-step': function (el) {
      var to = +el.getAttribute('data-s'), F = ui.evf; if (!F) return;
      if (to > ui.ev.step) { var c = evfCheck(), bad = ui.ev.step === 1 ? c.s1 : c.s2; if (bad.length) { F.showErr = true; render(); var x = document.querySelector('.errs'); if (x) x.scrollIntoView({ block: 'center' }); return; } }
      F.showErr = false; evGo({ form: ui.ev.form, step: to, season: F.eventId || '' });
    },
    'evf-set': function (el) { if (!ui.evf) return; ui.evf.f[el.getAttribute('data-k')] = el.getAttribute('data-v'); ui.evf.dirty = true; render(); },
    'evf-lv': function (el) {
      var dv = ui.evf.f.divisions[+el.getAttribute('data-i')], c = el.getAttribute('data-l'), k = dv.allowedLevels.indexOf(c);
      if (k === -1) dv.allowedLevels.push(c); else dv.allowedLevels.splice(k, 1);
      ui.evf.dirty = true; render();
    },
    'evf-grp': function (el) {
      var dv = ui.evf.f.divisions[+el.getAttribute('data-i')], g = LV_GROUPS.filter(function (x) { return x[0] === el.getAttribute('data-g'); })[0][1];
      var avail = g.filter(function (c) { return lvVal(c) <= lvVal(dv.capLevel); }), all = avail.every(function (c) { return dv.allowedLevels.indexOf(c) !== -1; });
      dv.allowedLevels = dv.allowedLevels.filter(function (c) { return g.indexOf(c) === -1; });
      if (!all) dv.allowedLevels = dv.allowedLevels.concat(avail);
      ui.evf.dirty = true; render();
    },
    'evf-add-div': function () { ui.evf.f.divisions.push({ name: '', capLevel: 'P+', allowedLevels: [], rewardText: '', requireCoreOne: false }); ui.evf.dirty = true; render(); },
    'evf-std-divs': function () {
      ui.evf.f.divisions = [['P', 'P+'], ['S', 'S+'], ['N', 'N+']].map(function (x) { return { name: x[0], capLevel: x[1], allowedLevels: [], rewardText: '', requireCoreOne: false }; });
      ui.evf.dirty = true; render();
    },
    'evf-del-div': function (el) {
      var i = +el.getAttribute('data-i'), dv = ui.evf.f.divisions[i];
      ask('ลบรุ่น', 'ลบรุ่น ' + (dv.name || 'ที่ ' + (i + 1)) + ' ออกจากร่าง? (มีผลเมื่อบันทึกร่าง)', 'ลบรุ่น', function () { ui.evf.f.divisions.splice(i, 1); ui.evf.dirty = true; render(); }, 'danger');
    },
    'evf-save': function () {
      var F = ui.evf; if (!F) return;
      act('evf-save', function (a, rid) { return evApi.cmd('saveEventDraft', a, Object.assign(evfPayload(), { commandId: rid })); },
        function (r) { return 'บันทึกร่าง Season ' + r.data.seasonNo + ' แล้ว (เก็บที่เซิร์ฟเวอร์)'; },
        function (r) {
          F.eventId = r.data.eventId; F.seasonNo = r.data.seasonNo; F.version = r.data.version; F.dirty = false; F.key = r.data.eventId;
          ui.ev.form = r.data.eventId; ui.ev.season = r.data.eventId;
          try { history.replaceState(history.state, '', '#/event?season=' + encodeURIComponent(r.data.eventId) + '&form=' + encodeURIComponent(r.data.eventId) + '&step=' + ui.ev.step); } catch (e) { /* ignore */ }
        });
    },
    'evf-publish': function () {
      var F = ui.evf; if (!F) return;
      ask('เผยแพร่ Event', 'สมาชิกจะเห็น Season นี้และสมัครได้ตามเวลาที่ตั้ง (ตรวจเวลาเปิด/ปิดอีกครั้ง)', 'เผยแพร่', function () {
        act('evf-save', function (a, rid) {
          return evApi.cmd('saveEventDraft', a, Object.assign(evfPayload(), { commandId: rid + '-s' })).then(function (r) {
            if (!r || !r.ok) return r;
            F.eventId = r.data.eventId; F.seasonNo = r.data.seasonNo; F.version = r.data.version;
            return evApi.cmd('publishEvent', a, { eventId: r.data.eventId, expectedVersion: r.data.version, commandId: rid });
          });
        }, function () { return 'เผยแพร่ Season ' + F.seasonNo + ' แล้ว'; }, function () { var id = F.eventId; ui.evf = null; go('event', { season: id, tab: 'register' }); });
      });
    },
    'evf-exit': function () {
      var F = ui.evf, leave = function () { var id = F && F.eventId; ui.evf = null; go('event', { season: id || '' }); };
      if (F && F.dirty) ask('ออกจากฟอร์ม', 'ข้อมูลที่ยังไม่ได้กด "บันทึกร่าง" จะหายไป', 'ออก', leave, 'danger'); else leave();
    },
    // ประกาศ
    'ann-new': function () { ui.annf = { id: null, title: '', body: '', img: '', from: annDateStr(Date.now()), until: '', pinned: false }; render(); var t = document.querySelector('[data-model="annf.title"]'); if (t) t.focus(); },
    'ann-edit': function (el) {
      var id = el.getAttribute('data-id'), a = ((ui.page.home && ui.page.home.organizer) || { announcements: [] }).announcements.filter(function (x) { return x.announcementId === id; })[0]; if (!a) return;
      ui.annf = { id: id, title: a.title, body: a.body, img: a.imageUrl || '', from: annDateStr(a.showFrom), until: annDateStr(a.showUntil), pinned: a.pinned, bodyUnknown: a.bodyKnown === false }; render();
    },
    'ann-cancel': function () { ui.annf = null; render(); },
    'ann-save': function (el) {
      var f = ui.annf, pub = el.getAttribute('data-pub') === '1'; if (!f) return;
      if (f.img && !/^https:\/\/\S+$/i.test(String(f.img).trim())) { ui.banner = { kind: 'invalid', tag: 'ยังไม่ได้บันทึก', message: 'ลิงก์รูปต้องขึ้นต้นด้วย https://' }; render(); return; }
      evCmd('ann-save', 'saveAnnouncement', { announcementId: f.id, title: f.title, body: f.body, imageUrl: f.img ? String(f.img).trim() : '', pinned: f.pinned, showFrom: annDateMs(f.from), showUntil: annDateMs(f.until, true), publish: pub },
        pub ? 'เผยแพร่ประกาศแล้ว' : 'บันทึกร่างประกาศแล้ว', function () { ui.annf = null; });
    },
    'ann-set': function (el) {
      var id = el.getAttribute('data-id'), w = el.getAttribute('data-a');
      var p = { announcementId: id };
      if (w === 'pin') p.pinned = true; else if (w === 'unpin') p.pinned = false; else if (w === 'up') p.move = -1; else if (w === 'down') p.move = 1; else if (w === 'hide') p.status = 'hidden'; else if (w === 'publish') p.status = 'published';
      evCmd('ann:' + id, 'setAnnouncementStatus', p, { pin: 'ปักหมุดแล้ว', unpin: 'เลิกปักหมุดแล้ว', up: 'เลื่อนขึ้นแล้ว', down: 'เลื่อนลงแล้ว', hide: 'ซ่อนประกาศแล้ว (ไม่ลบ)', publish: 'เผยแพร่ประกาศแล้ว' }[w]);
    }
  });
  // R4: รูปปกโหลดไม่ได้ → ซ่อนรูป คงข้อความ/ปุ่มของแบนเนอร์ และไม่โหลดซ้ำในหน้านี้
  document.addEventListener('error', function (e) {
    var t = e.target;
    if (!t || t.tagName !== 'IMG' || !t.classList.contains('ev-cover')) return;
    ui.ev.imgFail[t.getAttribute('src')] = true;
    var c = t.closest('.evb-cover'); if (c) c.classList.add('no-img');
    t.remove();
  }, true);

  document.addEventListener('click', function (e) {
    var el = e.target.closest('[data-act]');
    // แตะนอกเมนู ⋮ = ปิดเมนู
    if (ui.cash.menu && !e.target.closest('.sh-menu') && !(el && /^(sh|dr)-menu$/.test(el.getAttribute('data-act') || ''))) { ui.cash.menu = null; if (!el) { render(); return; } }
    if (!el || el.disabled) return;
    if (readOnly() && CMD_ACTS[el.getAttribute('data-act')]) { e.preventDefault(); return; } // QA-66: ดูได้อย่างเดียว (ปุ่มที่ไม่ได้สร้างผ่าน btn ก็ไม่ส่ง)
    var h = H[el.getAttribute('data-act')];
    // พื้นหลังหน้าต่าง (…-back): แตะในหน้าต่างต้องไม่ถูกกันค่าเริ่มต้น ไม่งั้นตัวเลือก radio/checkbox ในหน้าต่างเลือกไม่ได้
    if (h && e.target !== el && el.classList.contains('modal-back')) return;
    if (h) { e.preventDefault(); h(el, e); }
  });
  document.addEventListener('change', function (e) {
    var el = e.target;
    var model = el.getAttribute('data-model'), pref = el.getAttribute('data-pref');
    // R3-W/R3-X: รูปสลิปที่เลือก (สมาชิก/คนเก็บเงิน) — ตรวจว่าเครื่องเปิดรูปได้ แล้วแสดงตัวอย่างในเครื่องเท่านั้น (object URL ไม่บันทึกลง storage)
    var cs = el.getAttribute('data-slipfile');
    if (cs) { pickSlip(cs, el.files && el.files[0]); el.value = ''; return; }
    if (pref) {
      if (pref === 'mixedType') ui.prefsForm.mixedType = el.value; else ui.prefsForm[pref] = el.checked;
      render(); return;
    }
    if (!model) return;
    var v = el.value;
    // R4: Home / ประลองยุทธ / ฟอร์ม Event / ประกาศ
    if (model === 'evSeason') { ui.evf = null; go('event', { season: v, tab: ui.ev.tab }); return; }
    if (model === 'evBanner') { evCmd('ev-banner', 'setHomeBanner', { eventId: v || null }, v ? 'เปลี่ยนแบนเนอร์ Home แล้ว' : 'ซ่อนแบนเนอร์ Home แล้ว'); return; }
    if (model.indexOf('evf.cap.') === 0 && ui.evf) { var cdv = ui.evf.f.divisions[+model.slice(8)]; cdv.capLevel = v; cdv.allowedLevels = cdv.allowedLevels.filter(function (c) { return lvVal(c) <= lvVal(v); }); ui.evf.dirty = true; render(); return; }
    if (model.indexOf('evf.core.') === 0 && ui.evf) { ui.evf.f.divisions[+model.slice(9)].requireCoreOne = el.checked; ui.evf.dirty = true; render(); return; }
    if (model.indexOf('evf.f.') === 0 && ui.evf) { setPath(model, v); ui.evf.dirty = true; if (el.tagName === 'SELECT' || el.type === 'datetime-local') render(); return; }
    if (model === 'annf.pinned' && ui.annf) { ui.annf.pinned = el.checked; render(); return; }
    if (model.indexOf('annf.') === 0 && ui.annf) { setPath(model, v); render(); return; }
    if (model.indexOf('ev.reason.') === 0) { ui.ev.reason[model.slice(10)] = v; return; }
    if (model.indexOf('evx.') === 0) { setPath(model, el.type === 'checkbox' ? el.checked : v); ui.evx.err = {}; render(); return; }
    if (model === 'role') { ui.role = v; saveUi(); ui.page = {}; ui.mt.prefsFor = ''; ui.prefsForm = null; ui.prefsLoadedFor = null; if (ROUTES[ui.route].roles.indexOf(v) === -1) { go(v === 'newcomer' ? 'register' : 'program'); return; } load(); return; }
    if (model === 'persona') { ui.persona = v; saveUi(); ui.prefsForm = null; ui.prefsLoadedFor = null; load(); return; }
    if (model.indexOf('lvPick.') === 0) { ui.lvPick[model.slice(7)] = v; return; }
    // R3-AD: ระดับแขกตอนกด "มาแล้ว" (เปิดปุ่มเมื่อเลือกแล้ว) / ฟอร์มเพิ่มแขก
    if (model.indexOf('arrLv.') === 0) { ui.arrLv[model.slice(6)] = v; render(); return; }
    if (model === 'guest.level' || model === 'guest.pick' || model === 'guest.pickLevel') { setPath(model, v); ui.guest.err = ''; if (model === 'guest.pick') ui.guest.pickLevel = ''; render(); return; }
    if (model === 'guest.nickname') { ui.guest.nickname = v; return; }
    // R3-AF: ฟอร์มเปิดรอบ (ไม่วาดใหม่ระหว่างพิมพ์หมายเหตุ) / ผู้จัดเลือกคนที่ยังไม่ลงชื่อ
    if (model === 'ses.date' || model === 'ses.courts' || model === 'ses.note') { setPath(model, v); ui.ses.err = ''; if (model === 'ses.date') ui.ses.reopen = null; if (model !== 'ses.note') render(); return; }
    if (model === 'arrPick') { ui.arrPick = v; ui.arrPickLv = ''; render(); return; }
    if (model === 'arrPickLv') { ui.arrPickLv = v; render(); return; }
    if (model === 'preview') { ui.preview = v; render(); return; }
    if (model === 'hist.date') { go('history', { date: v || null }); return; }
    if (model.indexOf('pf.add.') === 0) { var kind = model.slice(7), k = kind === 'like' ? 'likeIds' : 'dislikeIds'; if (v && ui.prefsForm[k].indexOf(v) === -1) ui.prefsForm[k].push(v); render(); return; }
    if (model.indexOf('mt.slots.') === 0) { ui.mt.slots[+model.split('.')[2]] = v; ui.mt.plan = null; ui.mt.showSuggest = false; if (ui.mt.slots.every(Boolean)) runCheckManual(); else { ui.mt.check = null; render(); } return; }
    if (model.indexOf('mt.edit.slots.') === 0) { ui.mt.edit.slots[+model.split('.')[3]] = v; runEditCheck(); render(); return; }
    if (model.indexOf('mt.dedit.slots.') === 0) {
      var de = ui.mt.dedit; if (!de) return;
      de.slots[+model.split('.')[3]] = v;
      de.check = de.slots.some(function (x) { return !x; }) ? { complete: false, ok: false, errors: [{ message: 'ยังเลือกไม่ครบ 4 ช่อง' }] } : checkDraft(ui.mt.plan.games[de.idx], de.slots);
      render(); return;
    }
    if (model.indexOf('cash.price.') === 0 || model.indexOf('reg.') === 0 || model.indexOf('cash.ref.') === 0 || model.indexOf('cash.why.') === 0 || model.indexOf('mt.reason.') === 0 ||
      model === 'cash.newItem' || model === 'cash.newPrice' || model.indexOf('cash.dedit.') === 0) { setPath(model, v); if (model.indexOf('reg.') === 0 && ui.reg.errors) delete ui.reg.errors[model.slice(4)]; return; }
    if (model === 'mt.prefsFor') { ui.mt.prefsFor = v; ui.prefsForm = null; if (v) load({ silent: true, cache: true }); else render(); return; }
    if (model === 'tb.other') { ui.tb.other = v; load({ silent: true, cache: true }); return; }
    if (model === 'cash.drinkMember' || model === 'cash.drinkItem' || model === 'cash.drinkQty') ui.cash.drErr = '';
    if (model === 'tb.level') { ui.tb.level = v; ui.tb.page = 1; render(); return; }
    if (model.indexOf('mt.court.') === 0 || model.indexOf('mt.fill.') === 0) { setPath(model, v); render(); return; }
    if (model === 'mt.minLevel' || model === 'mt.format' || model === 'mt.pairType') { setPath(model, v); ui.mt.plan = null; ui.mt._elig = null; if (ui.mt.slots.every(Boolean)) runCheckManual(); else render(); return; }
    // R3-AH หน้าต่างแก้: วาดเฉพาะหน้าต่าง แล้วคืนโฟกัสที่ตัวเลือกเดิม
    if (model.indexOf('medit.') === 0 && ui.medit) { setPath(model, el.type === 'checkbox' ? el.checked : v); ui.medit.err = ''; ui.medit.progress = null; renderModal(); var fe = document.querySelector('.medit [data-fk="' + (el.getAttribute('data-fk') || '') + '"]'); if (fe) fe.focus(); return; }
    setPath(model, v); render();
  });
  document.addEventListener('input', function (e) {
    var m = e.target.getAttribute('data-model');
    if (m === 'prog.q') { ui.prog.q = e.target.value; render(); return; }
    if (m === 'lvq') { ui.lvQ = e.target.value; render(); return; }
    // R4-C: ค้นหาชื่อ/หมายเหตุ (นับตัวอักษร) ในฟอร์มขอจัดคู่ • เหตุผลไม่อนุมัติ
    if ((m === 'mr.q' || m === 'mr.note') && ui.mr) { ui.mr[m.slice(3)] = m === 'mr.note' ? e.target.value.slice(0, MR_NOTE_MAX) : e.target.value; render(); return; }
    if (m === 'mra.reason' && ui.mra) { ui.mra.reason = e.target.value; return; }
    // R4: ค้นหาคู่หู (กรองทันที) / ช่องพิมพ์ของฟอร์ม Event และประกาศ (เก็บค่าโดยไม่วาดใหม่ระหว่างพิมพ์)
    if (m === 'ev.apply.q' && ui.ev.apply) { ui.ev.apply.q = e.target.value; render(); return; }
    if (m && m.indexOf('evf.f.') === 0 && ui.evf && e.target.tagName !== 'SELECT') { setPath(m, e.target.value); ui.evf.dirty = true; return; }
    if (m && m.indexOf('annf.') === 0 && ui.annf && e.target.type !== 'checkbox') { setPath(m, e.target.value); return; }
    if (m && m.indexOf('ev.reason.') === 0) { ui.ev.reason[m.slice(10)] = e.target.value; return; }
    // R3-L: ค้นหาชื่อในแท็บเช็คบิล — กรอง Dropdown ทันที (data-fk คืนโฟกัส/ตำแหน่งเคอร์เซอร์หลังวาดใหม่)
    if (m === 'cash.billQ') { ui.cash.billQ = e.target.value; render(); return; }
    if (m === 'roleQ') { ui.roleQ = e.target.value; render(); return; }
    if (m === 'cash.drinkQty') { ui.cash.drinkQty = e.target.value; return; }
    // R3-Z: แก้ชื่อเล่นหลังเตือนชื่อซ้ำ → คำเตือน + ปุ่ม "ใช้ชื่อนี้ต่อ" หายทันที (ลบจาก DOM ไม่วาดใหม่ เคอร์เซอร์อยู่ที่เดิม)
    if (m === 'reg.nickname') {
      ui.reg.nickname = e.target.value;
      if (ui.reg.dup && normNick(ui.reg.nickname) !== ui.reg.dup.name) {
        ui.reg.dup = null;
        var dw = document.getElementById('reg-dup'); if (dw) dw.remove();
        e.target.removeAttribute('aria-describedby'); e.target.removeAttribute('aria-invalid');
      }
      return;
    }
    // R4-B: ฟอร์มตั้งค่า — วาดใหม่ทันที (ปุ่มบันทึกเปิดเมื่อแก้; data-fk คืนโฟกัส/เคอร์เซอร์) แก้ชื่อหลังเตือนชื่อซ้ำ = คำเตือนหาย
    if ((m === 'prof.nickname' || m === 'prof.phone') && ui.prof) {
      var pk = m.slice(5); ui.prof[pk] = e.target.value; delete (ui.prof.errors || {})[pk]; ui.prof.stale = '';
      if (pk === 'nickname' && ui.prof.dup && normNick(ui.prof.nickname) !== ui.prof.dup.name) ui.prof.dup = null;
      render(); return;
    }
    if (m === 'ses.note') { ui.ses.note = e.target.value; return; }
    if (m === 'guest.nickname') {
      ui.guest.nickname = e.target.value; ui.guest.err = '';
      if (ui.guest.dup && normNick(ui.guest.nickname) !== ui.guest.dup.name) {
        ui.guest.dup = null;
        var gw = document.getElementById('gb-dup'); if (gw) gw.remove();
        e.target.removeAttribute('aria-describedby'); e.target.removeAttribute('aria-invalid');
      }
      return;
    }
    if (m === 'cash.drEdit.qty' && ui.cash.drEdit) { ui.cash.drEdit.qty = e.target.value; ui.cash.drEdit.err = ''; return; }
    // ช่องพิมพ์ของคนเก็บเงิน: เก็บค่าทันทีโดยไม่วาดหน้าใหม่ (กดปุ่มบันทึกได้เลยโดยไม่ต้องออกจากช่องก่อน)
    if (m && (m === 'cash.newItem' || m === 'cash.newPrice' || m.indexOf('cash.dedit.') === 0 || m.indexOf('cash.price.') === 0)) setPath(m, e.target.value);
  });
  document.addEventListener('keydown', function (e) {
    // R3-L: แท็บย่อย — ลูกศรซ้าย/ขวา, Home/End เลื่อนแท็บ (รูปแบบ tablist มาตรฐาน)
    var tb = e.target && e.target.closest && e.target.closest('.ctabs:not(.ptabs) [role="tab"]');
    if (tb && /^(ArrowLeft|ArrowRight|Home|End)$/.test(e.key)) {
      var ids = CTABS.map(function (t) { return t[0]; }), i = ids.indexOf(tb.getAttribute('data-v'));
      var j = e.key === 'Home' ? 0 : e.key === 'End' ? ids.length - 1 : (i + (e.key === 'ArrowRight' ? 1 : -1) + ids.length) % ids.length;
      e.preventDefault(); H.ctab({ getAttribute: function () { return ids[j]; } }); return;
    }
    if (e.key !== 'Escape') return;
    if (ui.confirm) { ui.confirm = null; renderModal(); return; }
    if (ui.medit) { closeMedit(); return; }
    if (ui.slipView) { closeSlipView(); return; }
    if (ui.cash.menu) {
      var g = ui.cash.menu; ui.cash.menu = null; render();
      var b = /^dr:/.test(g) ? document.querySelector('[data-act="dr-menu"][data-d="' + g.slice(3) + '"]') : document.querySelector('#shrow-' + g + ' [data-act="sh-menu"]'); if (b) b.focus(); return;
    }
    if (ui.cash.drEdit) { var de = ui.cash.drEdit; ui.cash.drEdit = null; render(); var db = document.querySelector('[data-act="dr-menu"][data-d="' + de.drinkId + '"]'); if (db) db.focus(); return; }
    if (ui.cash.adj && !ui.pending.adj) { var a = ui.cash.adj; ui.cash.adj = null; render(); var k = document.querySelector('#shrow-' + a.gameId + ' [data-act="sh-menu"]'); if (k) k.focus(); }
  });
  window.addEventListener('hashchange', function () {
    var r = routeFromHash(), changed = r !== ui.route;
    applyHashParams(parseHashParams());
    ui.route = r; ui.banner = changed ? null : ui.banner;
    if (changed) { ui.roleNote = ''; ui.lvEdit = null; ui.lvGone = {}; }
    ui.moreOpen = false;
    if (changed) window.scrollTo(0, 0);
    load({ silent: !changed && !!ui.view, cache: true }); // R3-AC: สลับหน้า/ย้อนกลับ = ผล prefetch ในหน่วยความจำ
  });
  window.addEventListener('offline', function () { ui.banner = { kind: 'offline', tag: 'เน็ตหลุด', message: 'อุปกรณ์ไม่มีสัญญาณ • คำสั่งที่กดจะยังไม่ถูกบันทึก' }; render(); });
  // QA-53/54 โหมดจริง: หยุดล็อกอินอัตโนมัติแล้ว → ไม่โหลดซ้ำเอง (ไม่ยิงเซิร์ฟเวอร์ทุก 20 วิ) จนกว่าผู้ใช้กด "ล็อกอินใหม่" ที่แถบด้านบน
  // (authStopped / AUTH_STOP_CODES ประกาศไว้ด้านบน) แถบสถานะแจ้งหยุด → วาดหน้าใหม่ให้กล่องข้อผิดพลาดซ้ำหายไป
  if (LIVE) HOST.onAuthStopped = function () { render(); };
  // R3-AB: token ที่เก็บไว้เป็นของบัญชีอื่น (ตรวจหลัง liff.init) → ทิ้งข้อมูลบนจอทั้งหมด แล้วโหลดใหม่แบบเต็ม
  if (LIVE) HOST.onAccountChanged = function () { if (typeof api.clearPreload === 'function') api.clearPreload(); ui.view = null; ui.page = {}; ui.role = 'player'; ui.banner = null; load(); };
  window.addEventListener('online', function () { if (!authStopped()) load({ silent: true, clearOffline: true }); });
  // กลับมาที่แอป (สลับจาก LINE/แอปอื่น) → โหลดสถานะล่าสุด
  document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'visible' && ui.view && !authStopped()) load({ silent: true }); });
  setInterval(function () { if (document.visibilityState === 'visible' && !Object.keys(ui.pending).length && !ui.confirm && !authStopped()) load({ silent: true, lite: true }); }, 20000); // (101) ไม่ขอ prefetch

  ui.route = routeFromHash();
  // โหมดจริง: หน้าแรกจาก ?page= / liff.state (doGet ส่งมา) เมื่อ URL ใน iframe ยังไม่มี #/หน้า — ไม่เปลี่ยน URL
  if (LIVE && !location.hash && HOST.initialRoute && ROUTES[HOST.initialRoute]) ui.route = HOST.initialRoute;
  // R4 (X9): ลิงก์คำเชิญ ?page=event&inv=… — รหัสทึบในหน่วยความจำเท่านั้น เซิร์ฟเวอร์ตรวจว่าผู้เปิด = ผู้ถูกชวน
  if (LIVE && ui.route === 'event' && !location.hash && typeof HOST.invite === 'string' && HOST.invite) { ui.ev.inv = HOST.invite; ui.ev.tab = 'register'; }
  if (LIVE && HOST.ready && typeof HOST.ready.then === 'function') {
    // โหมดจริง: วาดโครงจอ (หัว + เมนู + โครงกำลังโหลด) ทันที แล้วโหลดข้อมูลเมื่อ LIFF พร้อม — ล้มเหลว = ข้อความไทยจาก liff-auth.js
    // R3-AB: มี token ที่ยังใช้ได้ในแท็บนี้ (คำตัดสิน 62) → ยิง boot พร้อม liff.init ไม่รอ (ระหว่างรอ = จอโครงร่าง) — ไม่มีข้อมูลก๊วนเก็บในเครื่อง
    render();
    var started = false;
    var startLoad = function () { if (started) return; started = true; load(); };
    if (HOST.early) startLoad();
    HOST.ready.then(startLoad, function (e) {
      bootError = { ok: false, code: (e && e.code) || 'LIFF_INIT_FAILED', message: (e && e.messageTh) || 'ล็อกอิน LINE ไม่สำเร็จ ลองเปิดหน้านี้ใหม่' };
      // QA-66 (คำตัดสิน 73): ข้อมูลจาก boot (token ในแท็บ) ขึ้นจอแล้ว → คงข้อมูล + แถบเตือน "ดูได้อย่างเดียว" ปุ่มคำสั่งปิด ไม่วนคำขอ
      //   ยังไม่มีข้อมูลบนจอ (หรือหน้าจอเป็นข้อผิดพลาด) = กล่อง "เชื่อม LINE ไม่สำเร็จ" + ปุ่มลองใหม่ ตามเดิม
      if (ui.view && !ui.loading && !ui.pageError) { liffReadOnly = true; ui.confirm = null; render(); return; }
      ui.loading = false;
      ui.pageError = bootError;
      render();
    });
  } else {
    load();
  }
})();
