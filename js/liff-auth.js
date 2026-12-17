/**
 * liff-auth.js — ล็อกอิน LINE (LIFF) สำหรับหน้าเว็บจริง (R3-Y)
 *
 * ลำดับ: liff.init({ liffId }) → ยังไม่ล็อกอิน = liff.login({ redirectUri }) (ออกจากหน้า) → liff.getIDToken() ส่งให้ api-adapter (opts.gas.idToken)
 * - ID token อายุ 1 ชั่วโมงหลังออก (เอกสาร LIFF: liff.getIDToken) → ตรวจ exp ในเครื่องก่อนส่งทุกครั้ง (เผื่อ 60 วินาที)
 *   หมดอายุ: ในแอป LINE (liff.isInClient) โหลดหน้าใหม่ให้ liff.init ล็อกอินเอง (ใช้ liff.login ในแอป LINE ไม่ได้ตามเอกสาร)
 *   เบราว์เซอร์นอก LINE: liff.logout() แล้ว liff.login() ใหม่
 *   กันวน: ล็อกอินใหม่อัตโนมัติได้ 1 ครั้งต่อ 2 นาที (sessionStorage)
 *   QA-53: ล็อกอินใหม่แล้วยังไม่ผ่าน (เซิร์ฟเวอร์ยังตอบ UNAUTHENTICATED / token ยังหมดอายุ / ยังไม่ล็อกอิน) → หยุดล็อกอินอัตโนมัติถาวรในหน้านั้น
 *     (isStopped() = true, idToken() คืน null ไม่เรียกเซิร์ฟเวอร์) แสดงข้อความไทย + ปุ่ม "ล็อกอินใหม่" → loginNow() กดเองเท่านั้น
 *   QA-54: บันทึกเครื่องหมายกันวนลง sessionStorage ไม่ได้ (ไม่มี/ถูกบล็อก/โยนข้อผิดพลาด) → ไม่ล็อกอินอัตโนมัติเลย หยุดและให้กดปุ่มเอง
 * - R3-AA: liff.init / การพาไปล็อกอิน ไม่จบภายใน initTimeoutMs (ค่าเริ่ม 15 วินาที) → reject LIFF_INIT_TIMEOUT / LOGIN_REDIRECT_TIMEOUT
 *   (หน้าจอแสดงข้อความไทย + ปุ่ม "ลองใหม่" แทนค้าง "กำลังโหลด" — พบใน spike iPhone แอป LINE)
 * - ไม่เก็บ token ลง storage ไม่ log token ไม่ถอดรหัสลายเซ็น (เซิร์ฟเวอร์ตรวจกับ LINE เอง) — อ่าน exp เพื่อรู้ว่าต้องล็อกอินใหม่เท่านั้น
 * - ข้อความผิดพลาดภาษาไทย ไม่มีรหัสภายในถึงจอ
 * สถานะ: ทดสอบด้วย liff จำลองใน Node (tests/ui/live-adapter.test.js) — ยังไม่ได้ทดสอบกับ LIFF จริง/ในแอป LINE
 */
var BadmintonLiffAuth = (function () {
  'use strict';
  var G = typeof globalThis !== 'undefined' ? globalThis : this;
  var SKEW_MS = 60000, RELOGIN_GAP_MS = 120000, RELOGIN_KEY = 'bdm-liff-relogin-at', INIT_TIMEOUT_MS = 15000;

  var MESSAGES = {
    LIFF_NOT_CONFIGURED: 'ระบบยังไม่ได้ตั้งค่าการล็อกอิน LINE (LIFF ID) แจ้งผู้ดูแลก๊วน',
    LIFF_SDK_MISSING: 'โหลดระบบล็อกอิน LINE ไม่สำเร็จ ตรวจสัญญาณเน็ตแล้วเปิดหน้านี้ใหม่',
    LIFF_INIT_FAILED: 'เริ่มระบบล็อกอิน LINE ไม่สำเร็จ ปิดหน้านี้แล้วเปิดใหม่จากลิงก์ในกลุ่ม LINE',
    LOGIN_REDIRECT: 'กำลังพาไปล็อกอิน LINE…',
    TOKEN_EXPIRED: 'การล็อกอินหมดอายุ กำลังล็อกอินใหม่…',
    RELOGIN_LOOP: 'ล็อกอิน LINE ใหม่แล้วแต่ระบบยังยืนยันตัวตนไม่ได้ จึงหยุดล็อกอินอัตโนมัติ กด "ล็อกอินใหม่" เพื่อลองอีกครั้ง (ถ้ายังไม่ได้ แจ้งผู้ดูแลก๊วน)',
    LOGIN_MANUAL: 'เบราว์เซอร์นี้ปิดการเก็บข้อมูลชั่วคราว ระบบจึงไม่ล็อกอินให้อัตโนมัติ กด "ล็อกอินใหม่" เพื่อล็อกอิน LINE',
    NO_ID_TOKEN: 'ไม่ได้รับข้อมูลยืนยันตัวตนจาก LINE (ต้องอนุญาตสิทธิ์ openid) แจ้งผู้ดูแลก๊วน',
    // R3-AA: ไม่พร้อมภายในเวลาที่กำหนด (หน้าจอมีปุ่ม "ลองใหม่")
    LIFF_INIT_TIMEOUT: 'ระบบล็อกอิน LINE ไม่ตอบ ตรวจสัญญาณเน็ตแล้วกด "ลองใหม่" (ถ้ายังไม่ได้ ปิดหน้านี้แล้วเปิดใหม่จากลิงก์ในกลุ่ม LINE)',
    LOGIN_REDIRECT_TIMEOUT: 'ยังไปหน้าล็อกอิน LINE ไม่ได้ กด "ลองใหม่" (ถ้ายังไม่ได้ ปิดหน้านี้แล้วเปิดใหม่จากลิงก์ในกลุ่ม LINE)'
  };
  function messageOf(code) { return MESSAGES[code] || 'ล็อกอิน LINE ไม่สำเร็จ ลองเปิดหน้านี้ใหม่'; }
  function fail(code) { var e = new Error(code); e.code = code; e.messageTh = messageOf(code); return e; }

  /** อ่าน exp (วินาที) จาก ID token แบบ JWT — ไม่ตรวจลายเซ็น; อ่านไม่ได้ = null */
  function tokenExpMs(token) {
    try {
      var part = String(token).split('.')[1];
      if (!part) return null;
      var b64 = part.replace(/-/g, '+').replace(/_/g, '/');
      while (b64.length % 4) b64 += '=';
      var json = typeof atob === 'function' ? atob(b64) : Buffer.from(b64, 'base64').toString('binary');
      var exp = JSON.parse(json).exp;
      return typeof exp === 'number' ? exp * 1000 : null;
    } catch (e) { return null; }
  }

  /**
   * @param {{liff?:object, liffId:string, redirectUri?:string, now?:Function, storage?:Storage, location?:Location, onState?:Function,
   *          initTimeoutMs?:number, setTimeout?:Function, clearTimeout?:Function}} o
   */
  function create(o) {
    o = o || {};
    var liff = o.liff || G.liff || null;
    var now = o.now || function () { return Date.now(); };
    var loc = o.location || G.location || null;
    var store = o.storage !== undefined ? o.storage : (function () { try { return G.sessionStorage || null; } catch (e) { return null; } })();
    var onState = typeof o.onState === 'function' ? o.onState : function () {};
    var ready = null, leaving = false, stopped = null, expired = false;

    function redirectUri() { return o.redirectUri || (loc ? String(loc.href).split('#')[0] : undefined); }
    function never() { return new Promise(function () {}); } // หน้ากำลังออกไปล็อกอิน — ไม่ทำอะไรต่อ
    function recentRelogin() {
      try { var t = +(store && store.getItem(RELOGIN_KEY)); return !!t && now() - t < RELOGIN_GAP_MS; } catch (e) { return false; }
    }
    /** บันทึกเวลาล็อกอินใหม่ แล้วอ่านกลับเพื่อยืนยัน — false = ใช้ storage ไม่ได้ (QA-54: ห้ามล็อกอินอัตโนมัติ) */
    function markRelogin() {
      try {
        if (!store) return false;
        var v = String(now());
        store.setItem(RELOGIN_KEY, v);
        return store.getItem(RELOGIN_KEY) === v;
      } catch (e) { return false; }
    }
    /** หยุดล็อกอินอัตโนมัติถาวรในหน้านี้ (QA-53/54) — แจ้งครั้งเดียว ปุ่ม "ล็อกอินใหม่" เรียก loginNow() */
    function stop(code) {
      if (!stopped) {
        stopped = code;
        onState({ state: 'error', stopped: true, code: code, message: messageOf(code) });
      }
      return stopped;
    }
    /** ล็อกอินใหม่อัตโนมัติ 1 ครั้ง: ทำได้เมื่อยังไม่หยุด + ไม่ได้เพิ่งล็อกอินใหม่ + บันทึกเครื่องหมายกันวนได้ */
    function autoLogin(code) {
      if (stopped) return null;
      if (recentRelogin()) { stop('RELOGIN_LOOP'); return null; }
      if (!markRelogin()) { stop('LOGIN_MANUAL'); return null; }
      return goLogin(code);
    }

    function goLogin(code) {
      if (leaving) return never();
      leaving = true;
      onState({ state: 'redirecting', code: code, message: messageOf(code) });
      var inClient = false;
      try { inClient = typeof liff.isInClient === 'function' && liff.isInClient(); } catch (e) { inClient = false; }
      if (inClient && loc && typeof loc.reload === 'function') { loc.reload(); return never(); }
      if (code === 'TOKEN_EXPIRED' && typeof liff.logout === 'function') { try { liff.logout(); } catch (e) { /* ignore */ } }
      liff.login({ redirectUri: redirectUri() });
      return never();
    }

    /** ปุ่ม "ล็อกอินใหม่" (ผู้ใช้กดเอง): ล็อกอิน LINE ใหม่ทันที ไม่ผ่านตัวกันวน; ไม่มี LIFF = โหลดหน้าใหม่ */
    function loginNow() {
      if (leaving) return false;
      markRelogin(); // หน้าที่กลับมายังไม่ผ่าน = หยุดทันที ไม่ล็อกอินซ้ำเอง
      if (!o.liffId || !liff || typeof liff.login !== 'function') {
        if (loc && typeof loc.reload === 'function') { leaving = true; loc.reload(); return true; }
        return false;
      }
      var loggedIn = false;
      try { loggedIn = typeof liff.isLoggedIn === 'function' && liff.isLoggedIn(); } catch (e) { loggedIn = false; }
      // ล็อกอินอยู่แล้ว (token ถูกเซิร์ฟเวอร์ปฏิเสธ) = ออกจากระบบก่อนแล้วล็อกอินใหม่ ; ยังไม่ล็อกอิน = ล็อกอินเลย
      if (loggedIn) goLogin('TOKEN_EXPIRED');
      else goLogin('LOGIN_REDIRECT');
      return true;
    }

    /**
     * R3-AA (บั๊กจาก spike): liff.init ไม่ตอบ / พาไปล็อกอินแล้วหน้าไม่ไปไหน → เดิมค้าง "กำลังโหลด" ตลอดไป
     * ตอนนี้: ไม่พร้อมภายใน initTimeoutMs (ค่าเริ่ม 15 วินาที) = reject LIFF_INIT_TIMEOUT / LOGIN_REDIRECT_TIMEOUT (ข้อความไทย + ปุ่ม "ลองใหม่" ที่หน้าจอ)
     * ผลที่มาช้าหลังหมดเวลาไม่ถูกใช้ (ผู้ใช้กด "ลองใหม่" = โหลดหน้าใหม่ เริ่ม LIFF ใหม่ทั้งหมด)
     */
    function withDeadline(p) {
      var ms = +o.initTimeoutMs > 0 ? +o.initTimeoutMs : INIT_TIMEOUT_MS;
      var setT = o.setTimeout || setTimeout, clearT = o.clearTimeout || clearTimeout;
      return new Promise(function (resolve, reject) {
        var done = false;
        var t = setT(function () {
          if (done) return;
          done = true; expired = true;
          reject(fail(leaving ? 'LOGIN_REDIRECT_TIMEOUT' : 'LIFF_INIT_TIMEOUT'));
        }, ms);
        if (t && typeof t.unref === 'function') t.unref(); // Node (ทดสอบ): ไม่ค้างโปรเซสรอ
        p.then(function (v) { if (done) return; done = true; clearT(t); resolve(v); },
          function (e) { if (done) return; done = true; clearT(t); reject(e); });
      });
    }

    /** เริ่ม LIFF ครั้งเดียวต่อหน้า; resolve เมื่อพร้อมใช้ token (ล็อกอินแล้ว), reject ด้วยรหัส + messageTh */
    function init() {
      if (ready) return ready;
      if (!o.liffId) ready = Promise.reject(fail('LIFF_NOT_CONFIGURED'));
      else if (!liff || typeof liff.init !== 'function') ready = Promise.reject(fail('LIFF_SDK_MISSING'));
      else {
        onState({ state: 'initializing' });
        var inner = Promise.resolve().then(function () { return liff.init({ liffId: o.liffId }); })
          .then(function () {
            if (expired) return false; // R3-AA: มาช้าหลังหมดเวลา = ไม่ใช้ (ไม่พาไปล็อกอิน/ไม่แจ้งพร้อม)
            if (!liff.isLoggedIn()) {
              var go = autoLogin('LOGIN_REDIRECT');
              if (!go) throw fail(stopped);
              return go;
            }
            onState({ state: 'ready' });
            return true;
          }, function () { throw fail('LIFF_INIT_FAILED'); });
        ready = withDeadline(inner);
      }
      ready.catch(function (e) { if (!stopped) onState({ state: 'error', code: e.code, message: e.messageTh || messageOf(e.code) }); });
      return ready;
    }

    /** idToken สำหรับ adapter: พร้อม + ยังไม่หมดอายุ → token; หมดอายุ → ล็อกอินใหม่ (ไม่คืนค่า); ผิดพลาด → null */
    function idToken() {
      return init().then(function () {
        if (stopped) return null; // QA-53: หยุดแล้วไม่ส่งคำขอถึงเซิร์ฟเวอร์อีกจนกว่าผู้ใช้กด "ล็อกอินใหม่"
        var t = liff.getIDToken();
        if (!t) { onState({ state: 'error', code: 'NO_ID_TOKEN', message: messageOf('NO_ID_TOKEN') }); return null; }
        var exp = tokenExpMs(t);
        if (exp != null && exp - SKEW_MS <= now()) return autoLogin('TOKEN_EXPIRED');
        // ไม่ล้างเครื่องหมายล็อกอินใหม่ที่นี่: ถ้าเซิร์ฟเวอร์ยังตอบ UNAUTHENTICATED ภายใน 2 นาที ต้องหยุดวน (เครื่องหมายหมดอายุเอง)
        return t;
      }, function () { return null; });
    }

    /**
     * เซิร์ฟเวอร์ตอบ UNAUTHENTICATED (R3-Y แยกรหัสแล้ว): token เสีย/หมดอายุ/ตั้งค่า LINE ไม่ครบ/ถูกระงับ → ล็อกอินใหม่ 1 ครั้ง
     * ล็อกอินใหม่แล้วยังไม่ผ่าน (ภายใน 2 นาที) = หยุดถาวรในหน้านี้ (QA-53) — ไม่ล็อกอินซ้ำแม้พ้น 2 นาที จนกว่าผู้ใช้กด "ล็อกอินใหม่"
     * ยังไม่สมัคร = NOT_REGISTERED (adapter ไม่เรียกฟังก์ชันนี้ หน้าจอพาไปหน้าสมัคร)
     */
    function onUnauthenticated(res) {
      if (!ready || leaving || stopped) return;
      if (res && res.code && res.code !== 'UNAUTHENTICATED') return;
      ready.then(function () { autoLogin('TOKEN_EXPIRED'); }, function () {});
    }

    return { init: init, idToken: idToken, onUnauthenticated: onUnauthenticated, loginNow: loginNow,
      isLeaving: function () { return leaving; }, isStopped: function () { return !!stopped; } };
  }

  return { create: create, tokenExpMs: tokenExpMs, messageOf: messageOf, MESSAGES: MESSAGES };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = BadmintonLiffAuth;
