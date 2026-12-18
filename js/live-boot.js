/**
 * live-boot.js — เริ่มหน้าเว็บจริง (R3-Y) ก่อนโหลด app.js
 *
 * อ่าน window.BADMINTON_CONFIG (doGet ฉีดให้: liffId, page, liffState, transport) แล้วตั้ง window.BadmintonUiHost
 * R3-AA หน้า GitHub Pages: config.js (build สร้าง) = { liffId, apiUrl, transport:'fetch', redirectUri, liffTimeoutMs? } → adapter ใช้ fetch
 *   HOST.retry() = ปุ่ม "ลองใหม่" เมื่อ LIFF ไม่พร้อม/หมดเวลา (โหลดหน้าใหม่)
 *   = { mode:'gas', ready, isLeaving, isStopped, loginNow, initialRoute, gas:{ idToken, onUnauthenticated } }
 *   isStopped() = หยุดล็อกอินอัตโนมัติแล้ว (QA-53/54) → app.js หยุดโหลดซ้ำ 20 วิ; ปุ่ม "ล็อกอินใหม่" ในแถบนี้เรียก loginNow()
 * app.js เห็น mode 'gas' → สร้าง api-adapter โหมดจริง (google.script.run) ไม่มีข้อมูลสมมติ/แถบทดสอบ
 * ข้อความสถานะการล็อกอิน (ไทย) แสดงใน #auth-status นอกพื้นที่ที่ app.js วาด
 */
(function () {
  'use strict';
  var cfg = window.BADMINTON_CONFIG || {};
  /** R3-AG ตัววัดเวลาเปิดแอป: performance.mark + เวลา (ms นับจากเริ่มเปิดหน้า) ในหน่วยความจำเท่านั้น — ไม่ส่งไปไหน ไม่เก็บลงเครื่อง
   *  app.js แสดงเป็นแถบเล็กเมื่อเปิดด้วย ?debug=1 หรือแตะป้ายรุ่น 5 ครั้ง */
  var P = window.BadmintonPerf || (window.BadmintonPerf = (function () {
    var t = {}, info = {};
    function now() { try { return Math.round(performance.now()); } catch (e) { return null; } }
    return {
      t: t, info: info,
      mark: function (n) { if (Object.prototype.hasOwnProperty.call(t, n)) return; t[n] = now(); try { performance.mark('bdm-' + n); } catch (e) { /* ignore */ } },
      note: function (k, v) { info[k] = v; }
    };
  })());
  P.mark('js'); // สคริปต์ทุกตัวก่อนหน้านี้ (defer ตามลำดับ) โหลดและรันแล้ว
  var statusEl = document.getElementById('auth-status');
  var auth = null, retrying = false;
  /** ข้อความสถานะ + ปุ่ม "ล็อกอินใหม่" เมื่อหยุดล็อกอินอัตโนมัติแล้ว (QA-53/54: กดเองเท่านั้น) */
  function show(msg, withButton) {
    if (!statusEl) return;
    statusEl.textContent = '';
    if (msg) {
      var p = document.createElement('span');
      p.textContent = msg;
      statusEl.appendChild(p);
      if (withButton) {
        var b = document.createElement('button');
        b.type = 'button';
        b.className = 'btn primary auth-relogin';
        b.textContent = 'ล็อกอินใหม่';
        b.addEventListener('click', function () { 
          if (b.disabled) return; // กดซ้ำระหว่างกำลังออกไปล็อกอิน
          b.disabled = true;
          if (!auth.loginNow() && !auth.isLeaving()) b.disabled = false;
        });
        statusEl.appendChild(b);
      }
    }
    statusEl.hidden = !msg;
  }
  /** หน้าแรกจาก ?page= หรือ liff.state (เช่น "/expenses", "#/table", "?page=history") — ชื่อหน้าตรวจซ้ำใน app.js
   *  R3-AA หน้า static (ไม่มี doGet ฉีด page/liffState): อ่าน ?page= / ?liff.state= / ชื่อท้าย path ของ URL หน้าเอง */
  function routeHint() {
    var raw = cfg.page || cfg.liffState || '';
    if (!raw && cfg.transport === 'fetch') {
      try {
        var q = new URLSearchParams(window.location.search || '');
        raw = q.get('page') || q.get('liff.state') || String(window.location.pathname || '').split('/').pop() || '';
      } catch (e) { raw = ''; }
    }
    var m = /(?:^|[/#?&=])(program|history|matching|table|expenses|members|register)\b/.exec('/' + String(raw));
    return m ? m[1] : null;
  }
  auth = window.BadmintonLiffAuth.create({
    liffId: cfg.liffId || null,
    redirectUri: cfg.redirectUri || undefined,
    initTimeoutMs: cfg.liffTimeoutMs || undefined, // R3-AA ค่าเริ่ม 15 วินาที (liff-auth)
    onState: function (s) {
      // เริ่ม LIFF ไม่สำเร็จ: app.js แสดงข้อความในหน้าแล้ว (ไม่ซ้ำที่แถบนี้); กำลังไปล็อกอิน/หยุดล็อกอินอัตโนมัติ/ไม่ได้ token: แสดงที่แถบนี้
      if (s.state === 'account-changed') {
        // R3-AB: token ที่เก็บในแท็บเป็นของบัญชีอื่น → app.js ทิ้งข้อมูลบนจอ (หน่วยความจำ) และโหลดใหม่ด้วยบัญชีปัจจุบัน
        var H0 = window.BadmintonUiHost;
        if (H0 && typeof H0.onAccountChanged === 'function') { try { H0.onAccountChanged(); } catch (e) { /* ignore */ } }
        return;
      }
      if (s.state === 'redirecting') show(s.message);
      else if (s.state === 'error' && (s.stopped || s.code === 'NO_ID_TOKEN')) {
        // QA-60: ไม่ได้ ID token (ไม่มีสิทธิ์ openid) = แถบนี้อย่างเดียว ไม่มีปุ่ม "ล็อกอินใหม่" (ล็อกอินใหม่ไม่ช่วย ต้องให้ผู้ดูแลแก้ตั้งค่า LIFF)
        show(s.message, !!s.stopped);
        // คำตัดสินหัวหน้าทีม: แสดงที่แถบนี้อย่างเดียว → ให้ app.js วาดหน้าใหม่ (ซ่อนกล่องข้อผิดพลาด/แถบเน็ตหลุดซ้ำ + ป้ายบทบาท)
        var H = window.BadmintonUiHost;
        if (H && typeof H.onAuthStopped === 'function') { try { H.onAuthStopped(); } catch (e) { /* ignore */ } }
      }
      else if (s.state === 'ready') show('');
    }
  });
  // R3-AA: ตัวขนส่ง — 'fetch' (หน้า GitHub Pages: POST JSON ไป apiUrl = URL /exec) หรือ 'gas' (google.script.run ใน HtmlService เดิม)
  // R3-AB: onUnauthenticated(res, token ที่ใช้, ลองใหม่แล้วหรือยัง) — token เก่าจากแท็บถูกปฏิเสธ = 'retry' (adapter ลองใหม่ครั้งเดียวด้วย token สด)
  //   ไม่มีข้อมูลก๊วนเก็บในเครื่อง (ผู้ใช้สั่ง: ข้อมูลอยู่บน Google ชีตเท่านั้น) — เก็บเฉพาะ ID token ใน sessionStorage (คำตัดสิน 62)
  // R3-AG: วัดเวลาที่ได้ token ครั้งแรก (จากแท็บ = ยิงพร้อม liff.init / จาก LIFF = หลัง init) — ส่งต่อผลเดิมทุกครั้ง
  var rawIdToken = auth.idToken;
  function idTokenTimed(o) {
    var early = typeof auth.hasEarlyToken === 'function' && auth.hasEarlyToken() && !(o && o.forWrite);
    var p = rawIdToken(o);
    if (!Object.prototype.hasOwnProperty.call(P.t, 'token')) Promise.resolve(p).then(function (x) { if (x && !P.t.token) { P.mark('token'); P.note('tokenFrom', early ? 'tab' : 'liff'); } }, function () {});
    return p;
  }
  /** R3-AG: โหมดวัดเวลา = เปิดด้วย ?debug=1 (หรือใน liff.state) → แถบเวลา + ขอ timing จากเซิร์ฟเวอร์ (debug:true) */
  var debugOn = (function () { try { return /(?:^|[?&]|%26|%3F)debug(?:=|%3D)1\b/i.test(String(window.location.search || '')) || /[?&]debug=1\b/.test(String(window.location.hash || '')); } catch (e) { return false; } })();
  var gasOpts = { idToken: idTokenTimed, onUnauthenticated: auth.onUnauthenticated, debug: debugOn };
  if (cfg.transport === 'fetch') {
    gasOpts.transport = 'fetch'; gasOpts.apiUrl = cfg.apiUrl || null;
    // เวลารอเซิร์ฟเวอร์: ค่าเริ่ม 30 วิ / สลิป 60 วิ (api-adapter) — config.js ของ build ไม่ใส่ช่องนี้; ใช้เฉพาะชุดทดสอบ (tests/ui/pages-harness.html) ย่อเวลา
    if (+cfg.apiTimeoutMs > 0) gasOpts.timeoutMs = +cfg.apiTimeoutMs;
    if (+cfg.apiUploadTimeoutMs > 0) gasOpts.uploadTimeoutMs = +cfg.apiUploadTimeoutMs;
  }
  P.mark('liffStart');
  var readyP = auth.init();
  readyP.then(function () { P.mark('liffDone'); }, function () { P.mark('liffFail'); });
  window.BadmintonUiHost = {
    mode: 'gas', // = หน้าเว็บจริง (app.js LIVE) ทั้งสองตัวขนส่ง
    transport: cfg.transport === 'fetch' ? 'fetch' : 'gas',
    ready: readyP,
    /** R3-AG: แสดงแถบวัดเวลาเมื่อเปิดด้วย ?debug=1 (หรือใน liff.state) */
    debug: debugOn,
    perf: P,
    /** R3-AG คำตัดสิน (118): ค่าเริ่ม = เปิดแอปครั้งแรกขอเฉพาะหน้าปัจจุบัน แล้วขอหน้าอื่นเบื้องหลัง 1 ครั้ง
     *  ปิดได้ด้วย config bootSplit:false หรือ ?split=0 (วัดเทียบแบบเดิม = boot เดียวพร้อม prefetch) */
    splitBoot: cfg.bootSplit !== false && !(function () { try { return /(?:^|[?&]|%26|%3F)split(?:=|%3D)0\b/i.test(String(window.location.search || '') + '&' + String(window.location.hash || '')); } catch (e) { return false; } })(),
    /** R3-AB: มี token ที่ยังใช้ได้จากการเปิดก่อนหน้าในแท็บนี้ → app.js โหลดข้อมูลพร้อม liff.init ได้ */
    early: typeof auth.hasEarlyToken === 'function' && auth.hasEarlyToken(),
    isLeaving: auth.isLeaving,
    isStopped: auth.isStopped || function () { return false; },
    /** QA-60: หยุดเพราะไม่ได้ ID token (ล็อกอินใหม่ไม่ช่วย) — app.js ใช้เลือกข้อความจออธิบาย (43) และไม่แสดงปุ่ม "ล็อกอินใหม่" */
    isNoToken: auth.isNoToken || function () { return false; },
    loginNow: auth.loginNow || function () { return false; },
    /** ปุ่ม "ลองใหม่" เมื่อเริ่ม LIFF ไม่สำเร็จ/หมดเวลา: โหลดหน้าใหม่ (เริ่ม LIFF ใหม่ทั้งหมด) — กดซ้ำได้ผลครั้งเดียว */
    retry: function () {
      if (retrying) return false;
      retrying = true;
      try { window.location.reload(); } catch (e) { retrying = false; return false; }
      return true;
    },
    initialRoute: routeHint(),
    gas: gasOpts
  };
})();
