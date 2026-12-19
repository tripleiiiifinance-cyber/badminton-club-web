/**
 * BadmintonMatching — จัดคู่ 4 สนาม (Auto / Semi / Manual) แยกจาก Sheets
 * เจ้าของ: matchmaking-engineer • สัญญา: docs/contracts.md ข้อ 1–3
 *
 * หลักการ (สัญญา 5e + 5f)
 * - ข้อบังคับ (hard) แยกจากการเลือกความเหมาะสม (Δ ผลรวมค่าระดับ + เวลารอ):
 *   hard = สถานะ, ขั้นต่ำ, รูปแบบคู่ (pairType), ข้อห้ามผู้จัด, เงื่อนไขรายคนเมื่อ format conditional, ชื่อที่ล็อก, เว้นรอบ
 * - ไม่ผ่อนข้อบังคับเอง: คนไม่พอให้คืน shortfall/conflicts พร้อมข้อความไทย
 * - คืน "ร่าง" เท่านั้น ผู้จัดต้องยืนยัน (ฟังก์ชันนี้ไม่บันทึก/ไม่เรียกลงสนาม)
 * - ไม่แก้ไข input ใด ๆ; ผลทำซ้ำได้; ไม่ใช้ Date.now() ในตรรกะ (นาฬิกาใช้วัด timeBudgetMs เท่านั้น)
 * - สูตรน้ำหนัก C12 (planCourts / semiSuggest / DEFAULT_RULES / evaluateSplits) ลบแล้วในรอบ 3
 */
var BadmintonMatching = (function () {
  'use strict';

  function getLevels() {
    if (typeof BadmintonLevels !== 'undefined') return BadmintonLevels; // Apps Script (global)
    if (typeof require === 'function') return require('../shared/levels.js'); // Node
    throw new Error('BadmintonLevels not loaded');
  }

  function isNum(x) {
    return typeof x === 'number' && isFinite(x);
  }

  // ---------------------------------------------------------------- status text
  var STATUS_TEXT = {
    registered: 'ยังไม่เช็กอิน',
    ready: 'พร้อมเล่น',
    queued: 'อยู่ในคิวล่วงหน้าแล้ว',
    called: 'ถูกเรียกลงสนามแล้ว',
    reserved: 'ถูกเรียกลงสนามในชุดอื่นแล้ว',
    playing: 'กำลังเล่นอยู่',
    resting: 'เลิกตีแล้ว',
    left: 'กลับบ้านแล้ว'
  };
  var STATUS_CODE = {
    registered: 'NOT_CHECKED_IN',
    queued: 'ALREADY_QUEUED',
    called: 'CALLED_ELSEWHERE',
    reserved: 'RESERVED_ELSEWHERE',
    playing: 'PLAYING',
    resting: 'RESTING',
    left: 'LEFT'
  };

  // ---------------------------------------------------------------- ข้อความถึงผู้ใช้ (หัวหน้าทีมตัดสิน: ห้ามมีรหัสภายใน M###/G####/S2026-…)
  // อ้างคนด้วยชื่อเล่น, อ้างเกมด้วย "เกมส์ N" (game.seq); ไม่มีข้อมูล = คำกลาง — ฟิลด์ memberId/gameId/code คงไว้สำหรับโปรแกรม
  var NOT_IN_SESSION_TEXT = 'ผู้เล่นที่ไม่อยู่ในรอบ';
  var NO_NICKNAME_TEXT = 'ผู้เล่นที่ไม่มีชื่อเล่น';
  function who(p) {
    if (!p) return NOT_IN_SESSION_TEXT;
    return p.nickname ? String(p.nickname) : NO_NICKNAME_TEXT;
  }
  /** "เกมส์ N" เมื่อมี seq; ไม่มี = fallback (เช่น 'อีกเกมหนึ่ง' / 'เกมนี้') */
  function gameText(g, fallback) {
    return g && isNum(g.seq) ? 'เกมส์ ' + g.seq : fallback;
  }
  var GAME_STATUS_TEXT = { draft: 'ร่าง', proposed: 'รอยืนยัน', queued: 'อยู่ในคิว', reserved: 'จองสนามแล้ว', called: 'ถูกเรียกลงสนาม',
    playing: 'กำลังเล่น', finished: 'จบแล้ว', cancelled: 'ยกเลิกแล้ว', void: 'ยกเลิกแล้ว' };
  function gameStatusText(s) { return GAME_STATUS_TEXT[s] || 'สถานะอื่น'; }

  function nameOf(p) {
    return who(p);
  }

  // สถานะเกมที่ "กันตัวจริง" (รอบ 2 / สัญญา 5e): ถูกเรียกลงสนามหรือกำลังเล่นเท่านั้น
  // เกม draft/queued/proposed ไม่กันตัว — คนเดียวอยู่หลายเกมล่วงหน้าได้ (R2-3)
  var ACTIVE_GAME = { reserved: true, called: true, playing: true };
  // เกมของตัวเองที่ยังไม่เริ่ม — ตรวจซ้ำได้ก่อนยืนยัน/เรียกลงสนาม (QA-08)
  var PRESTART_GAME = { draft: true, proposed: true, queued: true, reserved: true, called: true };

  function busyMap(games, exceptGameId) {
    var busy = {};
    (games || []).forEach(function (g) {
      if (!g || ACTIVE_GAME[g.status] !== true) return;
      if (exceptGameId && g.gameId === exceptGameId) return;
      [].concat(g.teamA || [], g.teamB || []).forEach(function (id) {
        busy[id] = g;
      });
    });
    return busy;
  }

  function pairKey(a, b) {
    return a < b ? a + '|' + b : b + '|' + a;
  }

  var SPLITS = [[0, 1, 2, 3], [0, 2, 1, 3], [0, 3, 1, 2]]; // ab|cd, ac|bd, ad|bc

  function makeClock(clock) {
    if (typeof clock === 'function') return clock;
    // ใช้วัดเวลาคำนวณเท่านั้น (timeBudgetMs) ไม่ใช้ในตรรกะธุรกิจ
    return function () { return new Date().getTime(); };
  }

  var SLOT_LABELS = ['A1', 'A2', 'B1', 'B2'];

  // ---------------------------------------------------------------- validate (Manual / ก่อนยืนยัน / ก่อนเริ่ม)
  /**
   * validateLineup({ players, teamA, teamB, games?, gameId? })
   * gameId = ตรวจชุดที่จองไว้แล้ว: ยอมรับสถานะ 'reserved' ของคนที่อยู่ในเกมนั้นเอง
   */
  function validateLineup(input) {
    var players = (input && input.players) || [];
    var teamA = (input && input.teamA) || [];
    var teamB = (input && input.teamB) || [];
    var gameId = input && input.gameId;
    var errors = [];
    var byId = {};
    players.forEach(function (p) { byId[p.memberId] = p; });
    if (teamA.length !== 2 || teamB.length !== 2) {
      errors.push({ memberId: null, code: 'TEAM_SIZE', message: 'ต้องมีทีมละ 2 คน (ตอนนี้ ทีม A ' + teamA.length + ' / ทีม B ' + teamB.length + ')' });
    }
    var ownGame = null;
    (input && input.games || []).forEach(function (g) { if (gameId && g.gameId === gameId) ownGame = g; });
    var busy = busyMap(input && input.games, gameId);
    var seen = {};
    teamA.concat(teamB).forEach(function (id) {
      if (seen[id]) {
        errors.push({ memberId: id, code: 'DUPLICATE', message: nameOf(byId[id]) + ' ถูกเลือกซ้ำ' });
        return;
      }
      seen[id] = true;
      var p = byId[id];
      if (!p) {
        errors.push({ memberId: id, code: 'UNKNOWN_PLAYER', message: 'มี' + NOT_IN_SESSION_TEXT + 'นี้ถูกเลือก' });
        return;
      }
      var inOwn = ownGame && PRESTART_GAME[ownGame.status] === true && [].concat(ownGame.teamA || [], ownGame.teamB || []).indexOf(id) !== -1;
      var statusOk = p.status === 'ready' || ((p.status === 'reserved' || p.status === 'queued' || p.status === 'called') && inOwn);
      if (!statusOk) {
        var code = STATUS_CODE[p.status] || 'NOT_READY';
        var msg = p.status === 'resting'
          ? nameOf(p) + ' เลิกตีแล้ว — ระบบจะไม่จัดลงสนาม'
          : nameOf(p) + ' ' + (STATUS_TEXT[p.status] || 'สถานะไม่พร้อม');
        errors.push({ memberId: id, code: code, message: msg });
        return;
      }
      if (busy[id]) {
        errors.push({ memberId: id, code: 'BUSY_IN_OTHER_GAME', message: nameOf(p) + ' อยู่ใน' + gameText(busy[id], 'อีกเกมหนึ่ง') + (busy[id].courtId != null && busy[id].courtId !== '' ? ' (สนาม ' + busy[id].courtId + ')' : '') + ' แล้ว' });
      }
    });
    return { ok: errors.length === 0, errors: errors };
  }

  /**
   * ตรวจซ้ำก่อนเริ่มเกมที่จองไว้ — เรียกภายใต้ล็อกฝั่งเซิร์ฟเวอร์ทุกสนาม
   * เกมที่เริ่มแล้วไม่ถูกแตะ; คนที่พัก/กลับบ้านถูกระบุใน withdraw ให้ผู้จัดหาคนแทน
   */
  function recheckBeforeStart(input) {
    var games = (input && input.games) || [];
    var g = null;
    games.forEach(function (x) { if (x.gameId === input.gameId) g = x; });
    if (!g) return { ok: false, canStart: false, errors: [{ code: 'GAME_NOT_FOUND', message: 'ไม่พบเกมที่ต้องการเริ่ม' }], withdraw: [], keep: [] };
    if (g.status === 'playing' || g.status === 'finished') {
      return { ok: true, canStart: false, alreadyStarted: true, errors: [], withdraw: [], keep: [].concat(g.teamA, g.teamB), message: 'เกมเริ่มแล้ว — คงรายชื่อและผลเดิม ไม่เปลี่ยนแปลง' };
    }
    if (PRESTART_GAME[g.status] !== true) {
      return { ok: false, canStart: false, errors: [{ code: 'GAME_NOT_RESERVED', message: gameText(g, 'เกมนี้') + ' ไม่ได้อยู่ในสถานะรอเริ่ม — ตอนนี้' + gameStatusText(g.status) }], withdraw: [], keep: [] };
    }
    var v = validateLineup({ players: input.players, teamA: g.teamA, teamB: g.teamB, games: games, gameId: g.gameId });
    var bad = {};
    v.errors.forEach(function (e) { if (e.memberId) bad[e.memberId] = true; });
    var withdraw = [].concat(g.teamA, g.teamB).filter(function (id) { return bad[id]; });
    var keep = [].concat(g.teamA, g.teamB).filter(function (id) { return !bad[id]; });
    return {
      ok: v.ok,
      canStart: v.ok,
      errors: v.errors,
      withdraw: withdraw,
      keep: keep,
      gameStatus: g.status,
      needsReplacement: withdraw.length > 0,
      message: v.ok ? 'ตรวจซ้ำผ่าน เริ่มเกมได้' : 'เริ่มเกมไม่ได้ — ต้องหาคนแทน ' + withdraw.length + ' คน (' + v.errors.map(function (e) { return e.message; }).join(' • ') + ')'
    };
  }

  /** Manual: ป้ายและการเปิด/ปิดการเลือกรายคน */
  function annotateForManual(input) {
    var busy = busyMap(input && input.games);
    return ((input && input.players) || []).map(function (p) {
      var selectable = p.status === 'ready' && !busy[p.memberId];
      var badge = p.status === 'ready' ? (busy[p.memberId] ? 'อยู่ในเกม ' + busy[p.memberId].gameId : 'พร้อมเล่น') : (STATUS_TEXT[p.status] || 'สถานะไม่พร้อม');
      return { memberId: p.memberId, nickname: p.nickname, level: p.level, status: p.status, selectable: selectable, badge: badge };
    });
  }

  /** สร้างประวัติเกมใหม่ (สำเนา ไม่อ้างอิง array เดิม) หลังผู้จัดยืนยัน — ประวัติแยกจากรายชื่อบนสนาม */
  function buildGameRecord(input) {
    var status = PRESTART_GAME[input.status] === true ? input.status : 'reserved';
    return {
      gameId: input.gameId,
      sessionId: input.sessionId,
      courtId: status === 'queued' || input.courtId === undefined ? null : input.courtId, // 5d: courtId = null ระหว่าง queued
      teamA: input.teamA.slice(),
      teamB: input.teamB.slice(),
      status: status,
      queuePosition: status === 'queued' && isNum(input.queuePosition) ? input.queuePosition : null,
      source: input.source || null,
      result: null,
      reservedAt: input.now,
      startedAt: null,
      endedAt: null,
      shuttles: null,
      shuttlePriceSatang: isNum(input.shuttlePriceSatang) ? input.shuttlePriceSatang : null
    };
  }

  // =====================================================================================
  // รอบ 2 (Badminton_Matching_Update_TH.md, decisions A0/R2-1..9, สัญญา 5e)
  // ลำดับ: คิวหมุนเวียนตาม queueSince → เลือกคนตามลำดับที่จัดเป็นเกมได้ (ขั้นต่ำ / ข้อบังคับ / เว้นรอบ)
  //        → แบ่งทีม 3 แบบด้วย Δ ผลรวมค่าระดับ (ตัดแบบผิดข้อบังคับก่อน)
  // ไม่ใช้น้ำหนัก C12 และไม่ใช้จำนวนเกมน้อยสุดเป็นเกณฑ์
  // =====================================================================================

  var QUEUE_LIMIT = 10;
  var BALANCE_WINDOW_DEFAULT = 8, BALANCE_WINDOW_MIN = 4, BALANCE_WINDOW_MAX = 16; // R2-10

  function lexLess(a, b) {
    for (var i = 0; i < Math.min(a.length, b.length); i++) if (a[i] !== b[i]) return a[i] < b[i];
    return a.length < b.length;
  }
  var POOL_STATUS = { ready: true, called: true, playing: true }; // วางแผนล่วงหน้าได้ (R2-3)
  // QA-14: ขอพักหลังจบเกม (restPending) → ไม่นำเข้าเกมล่วงหน้า/คนแทน/เรียกลงสนาม
  var REST_PENDING_TEXT = 'ขอเลิกตีหลังจบเกมนี้';
  function poolable(p) { return !!p && POOL_STATUS[p.status] === true && !p.restPending; }
  function notPoolable(p) {
    if (p && POOL_STATUS[p.status] && p.restPending) return { code: 'REST_PENDING', message: who(p) + ' ' + REST_PENDING_TEXT };
    return { code: STATUS_CODE[p.status] || 'NOT_READY', message: who(p) + ' ' + (STATUS_TEXT[p.status] || 'สถานะไม่พร้อม') };
  }
  var COND_LABEL = {
    mixed: 'เน้นตีคู่ผสม',
    heavy: 'เน้นตีเกมหนัก',
    control: 'เน้นตีคุม',
    controlled: 'เน้นให้คุม',
    like: 'ชอบตีกับใคร',
    dislike: 'ไม่ชอบตีกับใคร',
    ban: 'ข้อห้ามของผู้จัด'
  };
  var WAIVABLE = { mixed: true, heavy: true, control: true, controlled: true, like: true, dislike: true };
  var MIXED_TEXT = { M: 'ชาย', F: 'หญิง' };

  function lv() { return getLevels(); }

  function mapPrefs(prefs) {
    var out = {};
    if (!prefs) return out;
    if (Array.isArray(prefs)) prefs.forEach(function (x) { if (x && x.memberId) out[x.memberId] = x; });
    else Object.keys(prefs).forEach(function (k) { out[k] = prefs[k]; });
    return out;
  }

  /** organizerBans: [{a,b}] | [[a,b]] | [{memberIds:[a,b]}] — ห้ามเป็นเพื่อนร่วมทีม (ทุกโหมด) */
  function banSet(bans) {
    var s = {};
    (bans || []).forEach(function (b) {
      var x = Array.isArray(b) ? b : b && b.memberIds ? b.memberIds : b ? [b.a || b.memberIdA, b.b || b.memberIdB] : [];
      if (x[0] && x[1]) s[pairKey(x[0], x[1])] = true;
    });
    return s;
  }

  function waiverSet(waivers) {
    var s = {};
    (waivers || []).forEach(function (w) {
      if (w && WAIVABLE[w.condition]) s[w.draftOrGameId + '|' + w.memberId + '|' + w.condition] = true;
    });
    return s;
  }

  /** ตรวจความขัดกันของค่าตั้งส่วนตัว (ใช้ตอนบันทึกและตอนจัด) */
  /** names (ไม่บังคับ): { memberId: player } หรือ [player] — ใช้แสดงชื่อเล่นในข้อความ; ไม่มี = คำกลาง */
  function validatePrefs(memberId, prefs, names) {
    var nameMap = {};
    if (Array.isArray(names)) names.forEach(function (x) { if (x && x.memberId) nameMap[x.memberId] = x; });
    else if (names) nameMap = names;
    var errors = [];
    if (!prefs) return { ok: true, errors: errors };
    if (prefs.control && prefs.controlled) errors.push({ code: 'PREFS_CONFLICT', field: 'control', message: 'เลือก "ตีคุม" และ "ให้คุม" พร้อมกันไม่ได้' });
    var like = prefs.likeIds || [], dislike = prefs.dislikeIds || [];
    if (like.indexOf(memberId) !== -1 || dislike.indexOf(memberId) !== -1) errors.push({ code: 'PREFS_CONFLICT', field: 'self', message: 'ใส่ชื่อตนเองในรายการชอบ/ไม่ชอบไม่ได้' });
    like.forEach(function (id) {
      if (dislike.indexOf(id) !== -1) errors.push({ code: 'PREFS_CONFLICT', field: 'likeIds', memberId: id, message: (nameMap[id] && nameMap[id].nickname ? 'ชื่อ ' + nameMap[id].nickname : 'มีชื่อหนึ่ง') + ' อยู่ทั้งในรายการชอบและไม่ชอบ' });
    });
    if (prefs.mixedType != null && !MIXED_TEXT[prefs.mixedType]) errors.push({ code: 'PREFS_INVALID', field: 'mixedType', message: 'ประเภทคู่ผสมต้องเป็น ชาย/หญิง/ไม่ระบุ' });
    return { ok: errors.length === 0, errors: errors };
  }

  function rotationKey(p) {
    if (isNum(p.queueSince)) return p.queueSince;
    if (isNum(p.arrivedAt)) return p.arrivedAt;
    return Infinity;
  }

  /** ลำดับรอ: queueSince น้อยก่อน → queueOrderSeq → memberId (เฉพาะคนที่ ready) */
  function rotationOrder(input) {
    var now = input && input.now;
    return sortRotation(((input && input.players) || []).filter(function (p) { return p.status === 'ready'; })).map(function (p, i) {
      var k = rotationKey(p);
      return { memberId: p.memberId, nickname: p.nickname, position: i + 1, waitedMin: isNum(now) && isFinite(k) ? Math.max(0, Math.floor((now - k) / 60000)) : null };
    });
  }

  function sortRotation(list) {
    return list.slice().sort(function (a, b) {
      var ka = rotationKey(a), kb = rotationKey(b);
      if (ka !== kb) return ka < kb ? -1 : 1;
      var sa = isNum(a.queueOrderSeq) ? a.queueOrderSeq : Infinity, sb = isNum(b.queueOrderSeq) ? b.queueOrderSeq : Infinity;
      if (sa !== sb) return sa < sb ? -1 : 1;
      return a.memberId < b.memberId ? -1 : a.memberId > b.memberId ? 1 : 0;
    });
  }

  function label(p) {
    return who(p) + ' (' + p.level + ')';
  }

  function busyGameMap(games) {
    var m = {};
    (games || []).forEach(function (g) {
      if (!g || (g.status !== 'called' && g.status !== 'playing' && g.status !== 'reserved')) return;
      [].concat(g.teamA || [], g.teamB || []).forEach(function (id) { m[id] = g; });
    });
    return m;
  }

  /**
   * บริบทการตรวจเงื่อนไข: ใช้ได้ทั้ง planProgram / checkManual / checkCall
   * violations ของการแบ่งทีมหนึ่งแบบ — ประเมินจากมุมผู้เล่นทั้ง 4 คน
   */
  function makeRuleCtx(input, byId) {
    return {
      byId: byId,
      conditional: input.format === 'conditional',
      prefs: mapPrefs(input.prefs),
      bans: banSet(input.organizerBans),
      waivers: waiverSet(input.waivers),
      pairType: PAIR_TYPE[input.pairType] ? input.pairType : null
    };
  }

  // ---------------------------------------------------------------- รูปแบบคู่ (สัญญา 5f, R3-2, R3-4)
  // MD ชายคู่ = 4 คน 'M', WD หญิงคู่ = 4 คน 'F', XD คู่ผสม = แต่ละทีม M 1 + F 1
  // เพศจาก prefs.mixedType ที่สมาชิกระบุเองเท่านั้น; ไม่ระบุ = ไม่ผ่าน (ห้ามเดา)
  // ข้อบังคับทุก format ปลดด้วย waiver ไม่ได้ (condition 'pairType' ไม่อยู่ใน WAIVABLE)
  // ข้อความทั้งหมดในส่วนนี้เป็นข้อมูลผู้จัดเท่านั้น — ห้ามใส่ใน reasonsPublic
  var PAIR_TYPE = { MD: true, WD: true, XD: true };
  var PAIR_TYPE_TEXT = { MD: 'ชายคู่', WD: 'หญิงคู่', XD: 'คู่ผสม' };
  var PAIR_NEED = { MD: { M: 4, F: 0 }, WD: { M: 0, F: 4 }, XD: { M: 2, F: 2 } };

  /** ค่า pairType ที่รับ: null/undefined/'' = ไม่กำหนด; อื่นนอกจาก MD/WD/XD = ไม่รู้จัก (คืน undefined) */
  function normPairType(v) {
    if (v === null || v === undefined || v === '') return null;
    return PAIR_TYPE[v] ? v : undefined;
  }

  function genderOf(rc, p) {
    var pf = p && rc.prefs[p.memberId];
    return pf && MIXED_TEXT[pf.mixedType] ? pf.mixedType : null;
  }

  /** ตรวจรายคน: คืน null = ผ่าน หรือ { code, message } (ผู้จัดเท่านั้น) */
  function pairTypePersonReason(rc, p) {
    var pt = rc.pairType;
    if (!pt) return null;
    var g = genderOf(rc, p);
    if (!g) return { code: 'PAIR_TYPE_GENDER_UNSET', message: label(p) + ' ยังไม่ได้ระบุเพศสำหรับรูปแบบ' + PAIR_TYPE_TEXT[pt] + ' — จัดในรูปแบบนี้ไม่ได้ (ให้เจ้าของข้อมูลระบุเอง)' };
    if (pt === 'MD' && g !== 'M') return { code: 'PAIR_TYPE_MISMATCH', message: label(p) + ' ไม่ตรงรูปแบบชายคู่' };
    if (pt === 'WD' && g !== 'F') return { code: 'PAIR_TYPE_MISMATCH', message: label(p) + ' ไม่ตรงรูปแบบหญิงคู่' };
    return null;
  }

  /** ตรวจการแบ่งทีมหนึ่งแบบตาม pairType: รายคน + (XD) แต่ละทีม ชาย 1 หญิง 1 */
  function pairTypeViolations(rc, A, B) {
    if (!rc.pairType) return [];
    var out = [];
    A.concat(B).forEach(function (p) {
      var r = pairTypePersonReason(rc, p);
      if (r) out.push({ memberId: p.memberId, condition: 'pairType', code: r.code, message: r.message });
    });
    if (out.length || rc.pairType !== 'XD') return out;
    [A, B].forEach(function (T) {
      if (genderOf(rc, T[0]) === genderOf(rc, T[1])) out.push({ memberId: T[0].memberId, condition: 'pairType', code: 'PAIR_TYPE_SPLIT', message: 'คู่ผสม: ' + label(T[0]) + ' กับ ' + label(T[1]) + ' อยู่ทีมเดียวกันไม่ได้ (แต่ละทีมต้องมีชาย 1 หญิง 1)' });
    });
    return out;
  }

  /** นับเพศของรายชื่อ { M, F, unset } */
  function genderCount(rc, list) {
    var c = { M: 0, F: 0, unset: 0 };
    list.forEach(function (p) { var g = genderOf(rc, p); if (g) c[g]++; else c.unset++; });
    return c;
  }

  /** รหัสผิดพลาดสาธารณะ/ผู้จัดของ violation: ban → ORGANIZER_BAN, pairType → รหัสเฉพาะ, อื่น → CONDITION */
  function violationCode(v) {
    return v.condition === 'ban' ? 'ORGANIZER_BAN' : v.condition === 'pairType' ? v.code : 'CONDITION';
  }

  function waived(rc, draftId, memberId, cond) {
    return rc.waivers[draftId + '|' + memberId + '|' + cond] === true;
  }

  /** ตรวจข้อบังคับที่เกี่ยวกับเพื่อนร่วมทีม (ทั้งสองทิศ) — ใช้ซ้ำในการตรวจทั้งเกมและการวินิจฉัย */
  function teammateViolations(rc, x, y, draftId) {
    var out = [];
    if (rc.bans[pairKey(x.memberId, y.memberId)]) out.push({ memberId: x.memberId, condition: 'ban', message: label(x) + ' กับ ' + label(y) + ' ติดข้อห้ามของผู้จัด (เป็นเพื่อนร่วมทีมไม่ได้)' });
    if (!rc.conditional) return out;
    [[x, y], [y, x]].forEach(function (pr) {
      var me = pr[0], mate = pr[1];
      var pf = rc.prefs[me.memberId];
      if (!pf) return;
      var vm = lv().value(me.level), vt = lv().value(mate.level);
      function add(cond, msg) { if (!waived(rc, draftId, me.memberId, cond)) out.push({ memberId: me.memberId, condition: cond, message: msg }); }
      if (pf.control && !(vt < vm)) add('control', label(me) + ' ต้องการตีคุม (เพื่อนร่วมทีมต่ำกว่า ' + me.level + ') แต่ ' + label(mate) + ' ไม่ต่ำกว่า');
      if (pf.controlled && !(vt > vm)) add('controlled', label(me) + ' ต้องการให้คุม (เพื่อนร่วมทีมสูงกว่า ' + me.level + ') แต่ ' + label(mate) + ' ไม่สูงกว่า');
      if (pf.likeIds && pf.likeIds.length && pf.likeIds.indexOf(mate.memberId) === -1) add('like', label(me) + ' ต้องการคู่กับคนในรายชื่อที่ชอบ แต่ได้ ' + label(mate));
      if (pf.dislikeIds && pf.dislikeIds.indexOf(mate.memberId) !== -1) add('dislike', label(me) + ' ไม่ต้องการคู่กับ ' + label(mate));
      if (pf.mixed) {
        var mt = pf.mixedType, ot = rc.prefs[mate.memberId] ? rc.prefs[mate.memberId].mixedType : null;
        if (!MIXED_TEXT[mt]) add('mixed', label(me) + ' เลือกเน้นคู่ผสม แต่ยังไม่ได้ระบุประเภทสำหรับคู่ผสมของตนเอง');
        else if (!MIXED_TEXT[ot]) add('mixed', label(me) + ' เลือกเน้นคู่ผสม แต่ ' + label(mate) + ' ยังไม่ได้ระบุประเภทสำหรับคู่ผสม');
        else if (mt === ot) add('mixed', label(me) + ' เลือกเน้นคู่ผสม แต่ ' + label(mate) + ' เป็นประเภทเดียวกัน (' + MIXED_TEXT[mt] + ')');
      }
    });
    return out;
  }

  function opponentViolations(rc, me, opps, draftId) {
    if (!rc.conditional) return [];
    var pf = rc.prefs[me.memberId];
    if (!pf || !pf.heavy || waived(rc, draftId, me.memberId, 'heavy')) return [];
    var vm = lv().value(me.level);
    var low = opps.filter(function (o) { return lv().value(o.level) < vm; });
    if (!low.length) return [];
    return [{ memberId: me.memberId, condition: 'heavy', message: label(me) + ' ต้องการเกมหนัก (คู่แข่งระดับ ' + me.level + ' ขึ้นไปทุกคน) แต่เจอ ' + low.map(label).join(', ') }];
  }

  function prefsConflicts(rc, members) {
    var out = [];
    if (!rc.conditional) return out;
    members.forEach(function (m) {
      var v = validatePrefs(m.memberId, rc.prefs[m.memberId], rc.byId);
      v.errors.forEach(function (e) { out.push({ memberId: m.memberId, condition: 'prefs', message: label(m) + ': ' + e.message + ' — ให้เจ้าของข้อมูลแก้ก่อน' }); });
    });
    return out;
  }

  /** ตรวจการแบ่งทีมหนึ่งแบบ: A=[p,p] B=[p,p] */
  function splitViolations(rc, A, B, draftId) {
    var v = pairTypeViolations(rc, A, B);
    v = v.concat(prefsConflicts(rc, A.concat(B)));
    v = v.concat(teammateViolations(rc, A[0], A[1], draftId), teammateViolations(rc, B[0], B[1], draftId));
    A.forEach(function (m) { v = v.concat(opponentViolations(rc, m, B, draftId)); });
    B.forEach(function (m) { v = v.concat(opponentViolations(rc, m, A, draftId)); });
    return v;
  }

  function splitInfo(A, B) {
    var d = lv().teamDelta([A[0].level, A[1].level], [B[0].level, B[1].level]);
    return { teamA: [A[0].memberId, A[1].memberId], teamB: [B[0].memberId, B[1].memberId], sumA: d.sumA, sumB: d.sumB, delta: d.delta };
  }

  /** 3 แบบ (ab|cd, ac|bd, ad|bc) ตามลำดับกลุ่มที่ส่งมา; เลือกแบบผ่านข้อบังคับที่ Δ น้อยสุด (เท่ากัน → แบบแรก) */
  function bestOfThree(rc, g, draftId) {
    var splits = SPLITS.map(function (S) {
      var A = [g[S[0]], g[S[1]]], B = [g[S[2]], g[S[3]]];
      var info = splitInfo(A, B);
      var viol = splitViolations(rc, A, B, draftId);
      info.valid = viol.length === 0;
      info._viol = viol;
      return info;
    });
    var best = null;
    splits.forEach(function (s) { if (s.valid && (!best || s.delta < best.delta)) best = s; });
    return { best: best, splits: splits };
  }

  function publicSplits(splits) {
    return splits.map(function (s) { return { teamA: s.teamA, teamB: s.teamB, sumA: s.sumA, sumB: s.sumB, delta: s.delta, valid: s.valid }; });
  }

  /** Semi: วางคนว่างลงช่องว่างทุกแบบ (≤24) เลือกแบบผ่านข้อบังคับที่ Δ น้อยสุด */
  function bestSlotFill(rc, slots, lockedP, free, draftId) {
    var freeIdx = [];
    for (var k = 0; k < 4; k++) if (!lockedP[k]) freeIdx.push(k);
    var best = null, bestViol = null;
    permute(free, function (perm) {
      var seat = lockedP.slice();
      for (var t = 0; t < freeIdx.length; t++) {
        var lvls = slots[freeIdx[t]] && slots[freeIdx[t]].levels;
        if (lvls && lvls.length && lvls.indexOf(perm[t].level) === -1) return;
        seat[freeIdx[t]] = perm[t];
      }
      var A = [seat[0], seat[1]], B = [seat[2], seat[3]];
      var viol = splitViolations(rc, A, B, draftId);
      var info = splitInfo(A, B);
      if (!viol.length) {
        if (!best || info.delta < best.delta) best = info;
      } else if (!bestViol) bestViol = viol;
    });
    return { best: best, viol: bestViol };
  }

  function permute(arr, fn) {
    var used = [], cur = [];
    (function rec() {
      if (cur.length === arr.length) { fn(cur.slice()); return; }
      for (var i = 0; i < arr.length; i++) {
        if (used[i]) continue;
        used[i] = true; cur.push(arr[i]); rec(); cur.pop(); used[i] = false;
      }
    })();
  }

  /** วินิจฉัยรายคนจากข้อมูลจริง (สำหรับผู้จัดเท่านั้น) */
  function diagnosePerson(rc, x, pool, draftId) {
    var msgs = [];
    var others = pool.filter(function (y) { return y.memberId !== x.memberId; });
    var partnersOk = others.filter(function (y) { return teammateViolations(rc, x, y, draftId).length === 0; });
    if (!partnersOk.length) {
      var reasons = {};
      others.forEach(function (y) { teammateViolations(rc, x, y, draftId).forEach(function (v) { reasons[v.condition + '|' + v.memberId] = v; }); });
      var pf = rc.prefs[x.memberId];
      if (rc.conditional && pf && pf.likeIds && pf.likeIds.length) {
        pf.likeIds.forEach(function (id) {
          var y = rc.byId[id];
          if (!y || !others.some(function (o) { return o.memberId === id; })) msgs.push({ memberId: x.memberId, condition: 'like', message: label(x) + ' ต้องการคู่กับ ' + (y ? label(y) : NOT_IN_SESSION_TEXT) + ' แต่ไม่อยู่ในผู้เล่นที่จัดได้ชุดนี้' });
        });
      }
      Object.keys(reasons).forEach(function (k) { msgs.push(reasons[k]); });
      if (!msgs.length) msgs.push({ memberId: x.memberId, condition: 'partner', message: label(x) + ' ไม่มีเพื่อนร่วมทีมที่ผ่านทุกข้อในผู้เล่นที่จัดได้ชุดนี้' });
    }
    var pfh = rc.prefs[x.memberId];
    if (rc.conditional && pfh && pfh.heavy && !waived(rc, draftId, x.memberId, 'heavy')) {
      var vx = lv().value(x.level);
      var strong = others.filter(function (y) { return lv().value(y.level) >= vx; });
      if (strong.length < 2) msgs.push({ memberId: x.memberId, condition: 'heavy', message: label(x) + ' ต้องการเกมหนัก แต่มีคู่แข่งระดับ ' + x.level + ' ขึ้นไปเพียง ' + strong.length + ' คน' });
    }
    return msgs;
  }

  function uniqViol(list) {
    var seen = {}, out = [];
    list.forEach(function (v) { var k = v.memberId + '|' + v.condition + '|' + v.message; if (!seen[k]) { seen[k] = true; out.push(v); } });
    return out;
  }

  /**
   * planProgram — วางแผนเกมล่วงหน้าตามลำดับด้วยสำเนาคิวที่จำลองการหมุนกลับท้ายแถว
   * planProgram({ players, games, existingQueue, count, mode:'auto'|'semi', format:'normal'|'conditional',
   *               minLevel, pairType?: null|'MD'|'WD'|'XD', slots?, prefs?, organizerBans, waivers, callSeq?, now, seed,
   *               draftIdPrefix?, timeBudgetMs?, clock? })
   * pairType (5f): ต้องส่ง prefs (อย่างน้อย mixedType) ทุก format เมื่อกำหนด pairType — ไม่มีเพศ = ไม่ผ่าน
   */
  function planProgram(input) {
    var L = lv();
    var clock = makeClock(input && input.clock);
    var t0 = clock();
    var budget = input && isNum(input.timeBudgetMs) ? input.timeBudgetMs : 2000;
    var res = { mode: input.mode === 'semi' ? 'semi' : 'auto', format: input.format === 'conditional' ? 'conditional' : 'normal', minLevel: input.minLevel || null,
      status: 'draft', requiresOrganizerConfirmation: true, games: [], shortfall: { count: 0, reasons: [] }, conflicts: [], notPlaced: [], excluded: [], warnings: [], stats: { checked: 0, elapsedMs: 0, timedOut: false } };
    if (input.minLevel != null && input.minLevel !== 'ANY' && !L.isLevel(input.minLevel)) {
      res.conflicts.push({ memberId: null, condition: 'minLevel', message: 'ไม่รู้จักระดับขั้นต่ำ ' + input.minLevel });
      return res;
    }
    // 5f: pairType ข้อบังคับทุก format — ไม่ส่ง = พฤติกรรมเดิม
    var pairType = normPairType(input.pairType);
    res.pairType = pairType === undefined ? null : pairType;
    if (pairType === undefined) {
      res.conflicts.push({ memberId: null, condition: 'pairType', code: 'PAIR_TYPE_UNKNOWN', message: 'ไม่รู้จักรูปแบบคู่ ' + input.pairType + ' (ใช้ได้: ชายคู่ MD / หญิงคู่ WD / คู่ผสม XD / ไม่กำหนด)' });
      return res;
    }
    if (input.format && input.format !== 'normal' && input.format !== 'conditional') res.warnings.push({ code: 'UNKNOWN_FORMAT', message: 'ไม่รู้จักรูปแบบ ' + input.format + ' — ใช้แบบปกติ' });
    (input.waivers || []).forEach(function (w) {
      if (!WAIVABLE[w.condition]) res.warnings.push({ code: 'WAIVER_NOT_ALLOWED', message: 'ปลดได้เฉพาะเงื่อนไขรายบุคคล (ไม่ใช่ ' + w.condition + ')' });
    });
    var existing = ((input.existingQueue || []).filter(function (g) { return g && (g.status === 'queued' || g.status === 'draft'); }))
      .slice().sort(function (a, b) { return (a.queuePosition || 0) - (b.queuePosition || 0); });
    var room = Math.max(0, QUEUE_LIMIT - existing.length);
    var want = isNum(input.count) ? Math.floor(input.count) : room;
    var count = Math.max(0, Math.min(want, room));
    if (want > room) res.warnings.push({ code: 'QUEUE_LIMIT', message: 'คิวล่วงหน้าสูงสุด ' + QUEUE_LIMIT + ' เกม — เหลือที่ว่าง ' + room + ' เกม' });
    if (count === 0) {
      if (room === 0) res.shortfall = { count: want > 0 ? want : 0, reasons: [{ code: 'QUEUE_FULL', message: 'คิวล่วงหน้าเต็ม ' + QUEUE_LIMIT + ' เกมแล้ว' }] };
      return res;
    }

    // คนที่วางแผนได้ + เหตุที่ตัดออก
    var byId = {};
    (input.players || []).forEach(function (p) { byId[p.memberId] = p; });
    var pool = [], busyNow = {};
    sortRotation(input.players || []).forEach(function (p) {
      if (!poolable(p)) {
        var np = notPoolable(p);
        res.excluded.push({ memberId: p.memberId, code: np.code, message: np.message });
        return;
      }
      if (!L.isLevel(p.level)) {
        res.excluded.push({ memberId: p.memberId, code: 'UNKNOWN_LEVEL', message: who(p) + ' ยังไม่มีระดับมือ — ผู้จัดต้องระบุก่อน' });
        return;
      }
      if (p.status !== 'ready') busyNow[p.memberId] = true;
      pool.push(p);
    });
    // สำเนาคิว: คนพร้อมตามลำดับรอ แล้วคนที่กำลังเล่น/ถูกเรียก (จะกลับท้ายแถวเมื่อจบ)
    var rot = pool.filter(function (p) { return !busyNow[p.memberId]; }).concat(pool.filter(function (p) { return busyNow[p.memberId]; }));
    var lastPos = {};
    function rotate(ids) {
      var moved = rot.filter(function (p) { return ids.indexOf(p.memberId) !== -1; });
      rot = rot.filter(function (p) { return ids.indexOf(p.memberId) === -1; }).concat(moved);
    }
    existing.forEach(function (g, i) {
      var ids = [].concat(g.teamA || [], g.teamB || []);
      rotate(ids);
      ids.forEach(function (id) { lastPos[id] = i + 1; });
    });
    var rc = makeRuleCtx(input, byId);
    var minLevel = input.minLevel;
    var justPlayed = {};
    if (isNum(input.callSeq)) pool.forEach(function (p) { if (p.lastCallSeqPlayed === input.callSeq) justPlayed[p.memberId] = true; });

    // Semi: ช่อง/ล็อก
    var slots = input.slots;
    var semi = res.mode === 'semi';
    var lockedIds = [];
    if (semi) {
      if (!Array.isArray(slots) || slots.length !== 4) {
        res.conflicts.push({ memberId: null, condition: 'slots', slot: null, message: 'ต้องกำหนดครบ 4 ช่อง' });
        return res;
      }
      slots.forEach(function (s, k) {
        var tag = 'ช่อง ' + SLOT_LABELS[k];
        (s && s.levels || []).forEach(function (c) { if (!L.isLevel(c)) res.conflicts.push({ memberId: null, condition: 'slotLevel', slot: k + 1, message: tag + ': ไม่รู้จักระดับ ' + c }); });
        var id = s && s.lockedMemberId;
        if (!id) return;
        var p = byId[id];
        if (!p) { res.conflicts.push({ memberId: id, condition: 'locked', slot: k + 1, message: tag + ': ' + NOT_IN_SESSION_TEXT }); return; }
        if (lockedIds.indexOf(id) !== -1) { res.conflicts.push({ memberId: id, condition: 'locked', slot: k + 1, message: tag + ': ล็อกชื่อซ้ำ' }); return; }
        lockedIds.push(id);
        if (!poolable(p)) res.conflicts.push({ memberId: id, condition: 'status', slot: k + 1, message: tag + ': ' + notPoolable(p).message + ' — จัดไม่ได้' });
        else if (!L.isLevel(p.level)) res.conflicts.push({ memberId: id, condition: 'level', slot: k + 1, message: tag + ': ' + who(p) + ' ยังไม่มีระดับมือ' });
        else if (!L.meetsMin(p.level, minLevel)) res.conflicts.push({ memberId: id, condition: 'minLevel', slot: k + 1, message: tag + ': ' + label(p) + ' ไม่ผ่านขั้นต่ำ ' + minLevel });
        else if (s.levels && s.levels.length && s.levels.indexOf(p.level) === -1) res.conflicts.push({ memberId: id, condition: 'slotLevel', slot: k + 1, message: tag + ': ' + label(p) + ' ไม่ตรงระดับที่กำหนด (' + s.levels.join('/') + ')' });
        else {
          var ptr = pairTypePersonReason(rc, p);
          if (ptr) res.conflicts.push({ memberId: id, condition: 'pairType', code: ptr.code, slot: k + 1, message: tag + ': ' + ptr.message });
        }
      });
      // 5f: คนที่ล็อกเกินจำนวนตามเพศ / คู่ผสมที่ล็อกเพศเดียวกันไว้ทีมเดียวกัน (ช่องที่ล็อกไม่ย้ายทีมเอง)
      if (pairType && !res.conflicts.length) {
        var gcL = genderCount(rc, lockedIds.map(function (id) { return byId[id]; }));
        ['M', 'F'].forEach(function (gx) {
          if (gcL[gx] > PAIR_NEED[pairType][gx]) res.conflicts.push({ memberId: null, condition: 'pairType', code: 'PAIR_TYPE_LOCKED_COUNT', slot: null, message: PAIR_TYPE_TEXT[pairType] + ': ล็อก' + MIXED_TEXT[gx] + ' ' + gcL[gx] + ' คน เกินที่ต้องการ ' + PAIR_NEED[pairType][gx] + ' คน' });
        });
        if (pairType === 'XD') [[0, 1], [2, 3]].forEach(function (t) {
          var a = slots[t[0]] && byId[slots[t[0]].lockedMemberId], b = slots[t[1]] && byId[slots[t[1]].lockedMemberId];
          if (a && b && genderOf(rc, a) === genderOf(rc, b)) res.conflicts.push({ memberId: b.memberId, condition: 'pairType', code: 'PAIR_TYPE_SPLIT', slot: t[1] + 1, message: 'ช่อง ' + SLOT_LABELS[t[0]] + '/' + SLOT_LABELS[t[1]] + ': คู่ผสมต้องมีชาย 1 หญิง 1 ต่อทีม — ย้ายคนใดคนหนึ่งไปอีกทีม' });
        });
      }
      if (res.conflicts.length) { res.shortfall = { count: count, reasons: [{ code: 'SLOT_CONFLICT', message: 'แก้ช่องที่ขัดก่อนจัด' }] }; return res; }
      if (lockedIds.length && count > 1) { res.warnings.push({ code: 'SEMI_LOCKED_SINGLE', message: 'Semi ที่ล็อกชื่อจัดได้ครั้งละ 1 เกม' }); count = 1; }
    }

    var prefix = input.draftIdPrefix || 'D';
    var nodeLimit = 300000;
    // R2-10: หน้าต่างคนรอต้นแถว ค่าเริ่มต้น 8 ตั้งได้ 4–16
    var balanceWindow = BALANCE_WINDOW_DEFAULT;
    if (input.balanceWindow != null) {
      var bw = Math.floor(Number(input.balanceWindow));
      if (!isNum(bw)) bw = BALANCE_WINDOW_DEFAULT;
      balanceWindow = Math.max(BALANCE_WINDOW_MIN, Math.min(BALANCE_WINDOW_MAX, bw));
      if (balanceWindow !== bw) res.warnings.push({ code: 'BALANCE_WINDOW_RANGE', message: 'หน้าต่างคนรอต้นแถวตั้งได้ ' + BALANCE_WINDOW_MIN + '–' + BALANCE_WINDOW_MAX + ' คน — ใช้ ' + balanceWindow });
    }
    res.balanceWindow = balanceWindow;
    // strictOrder: เลือกตามลำดับรอล้วน (พฤติกรรมก่อน R2-10) — ใช้เฉพาะเทียบผลในการจำลอง ไม่ใช่ตัวเลือกของผู้จัด
    var strictOrder = input.strictOrder === true;
    for (var k = 0; k < count; k++) {
      var position = existing.length + k + 1;
      var draftId = prefix + position;
      var lockedP = semi ? slots.map(function (s) { return s && s.lockedMemberId ? byId[s.lockedMemberId] : null; }) : [null, null, null, null];
      var cand = rot.filter(function (p) { return lockedIds.indexOf(p.memberId) === -1 && L.meetsMin(p.level, minLevel) && !pairTypePersonReason(rc, p); });
      var needed = 4 - lockedIds.length;
      // 5f: นับคนที่ผ่านรูปแบบคู่ตามเพศ (ข้อมูลผู้จัดเท่านั้น) — ขาดเพศใดให้แจ้งจำนวน ไม่ลดเกณฑ์เอง
      if (pairType) {
        var gcHave = genderCount(rc, cand.concat(lockedP.filter(Boolean)));
        var shortM = Math.max(0, PAIR_NEED[pairType].M - gcHave.M), shortF = Math.max(0, PAIR_NEED[pairType].F - gcHave.F);
        if (shortM + shortF > 0) {
          var unsetN = rot.filter(function (p) { return lockedIds.indexOf(p.memberId) === -1 && L.meetsMin(p.level, minLevel) && !genderOf(rc, p); }).length;
          res.shortfall.count = count - k;
          res.shortfall.reasons.push({ code: 'PAIR_TYPE_SHORTAGE', message: 'ผู้เล่นที่ผ่านเกณฑ์รูปแบบคู่' + (minLevel ? 'และขั้นต่ำ' : '') + 'มีไม่พอ ขาดอีก ' + (shortM + shortF) + ' คน' });
          res.shortfall.byGender = { M: { have: gcHave.M, need: PAIR_NEED[pairType].M, short: shortM }, F: { have: gcHave.F, need: PAIR_NEED[pairType].F, short: shortF }, genderUnset: unsetN };
          res.shortfall.reasonsOrganizer = [PAIR_TYPE_TEXT[pairType] + ': ' + ['M', 'F'].filter(function (gx) { return PAIR_NEED[pairType][gx] > 0; }).map(function (gx) {
            return MIXED_TEXT[gx] + 'ที่ผ่านเกณฑ์ ' + gcHave[gx] + ' คน' + (gx === 'M' ? (shortM ? ' ขาดอีก ' + shortM + ' คน' : ' ครบ') : (shortF ? ' ขาดอีก ' + shortF + ' คน' : ' ครบ'));
          }).join(', ') + (unsetN ? ' • ยังไม่ระบุเพศ ' + unsetN + ' คน (ไม่นับ ต้องให้เจ้าของข้อมูลระบุเอง)' : '')];
          break;
        }
      }
      // เว้นรอบ: ห้ามอยู่เกมติดกันในคิว / เกมแรกห้ามคนที่เพิ่งจบหรือกำลังเล่น (R2-9)
      var gapBlocked = {};
      cand.forEach(function (p) {
        if (lastPos[p.memberId] === position - 1) gapBlocked[p.memberId] = 'อยู่ในคิวก่อนหน้าติดกัน (คิว ' + (position - 1) + ')';
        else if (position === 1 && busyNow[p.memberId]) gapBlocked[p.memberId] = 'กำลังเล่น/ถูกเรียกอยู่';
        else if (position === 1 && justPlayed[p.memberId]) gapBlocked[p.memberId] = 'เพิ่งจบเกม ยังไม่มีเกมอื่นถูกเรียก';
      });
      if (cand.length < needed) {
        var passCount = cand.length + lockedIds.length;
        res.shortfall.count = count - k;
        res.shortfall.reasons.push({ code: minLevel ? 'BELOW_MIN_SHORTAGE' : 'NOT_ENOUGH_PLAYERS', message: minLevel ? 'ผ่านเกณฑ์ ' + passCount + ' คน ขาดอีก ' + (4 - passCount) + ' คน' : 'ผู้เล่นที่จัดได้ ' + passCount + ' คน ขาดอีก ' + (4 - passCount) + ' คน' });
        break;
      }
      var found = null, timedOut = false;
      var lastFailViol = [];
      // XD: ตัดกิ่งที่เพศเกิน 2 คนทันที (ไม่เปลี่ยนผล เพราะชุดแบบนั้นไม่มีการแบ่งทีมที่ผ่าน)
      var xdCap = pairType === 'XD' ? genderCount(rc, lockedP.filter(Boolean)) : null;
      function xdOver(list2) {
        if (!xdCap) return false;
        var c = genderCount(rc, list2);
        return c.M + xdCap.M > 2 || c.F + xdCap.F > 2;
      }
      function search(list) {
        var chosen = [];
        var nodes = 0;
        var hit = null;
        (function dfs(start) {
          if (xdCap && xdOver(chosen)) return;
          if (hit || timedOut) return;
          if (chosen.length === needed) {
            nodes++; res.stats.checked++;
            if ((nodes & 255) === 0 && clock() - t0 > budget) { timedOut = true; return; }
            if (nodes > nodeLimit) { timedOut = true; return; }
            if (semi) {
              var r = bestSlotFill(rc, slots, lockedP, chosen.slice(), draftId);
              if (r.best) hit = { split: r.best, splits: null, group: chosen.slice() };
              else if (r.viol) lastFailViol = r.viol;
            } else {
              var b = bestOfThree(rc, chosen.slice(), draftId);
              if (b.best) hit = { split: b.best, splits: b.splits, group: chosen.slice() };
              else b.splits.forEach(function (s) { lastFailViol = lastFailViol.concat(s._viol); });
            }
            return;
          }
          for (var i = start; i < list.length && !hit && !timedOut; i++) {
            if (list.length - i < needed - chosen.length) break;
            chosen.push(list[i]); dfs(i + 1); chosen.pop();
          }
        })(0);
        return hit;
      }
      function evalGroup(grp) {
        if (semi) {
          var r2 = bestSlotFill(rc, slots, lockedP, grp.slice(), draftId);
          return r2.best ? { split: r2.best, splits: null } : null;
        }
        var b2 = bestOfThree(rc, grp.slice(), draftId);
        return b2.best ? { split: b2.best, splits: b2.splits } : null;
      }
      var strictList =cand.filter(function (p) { return !gapBlocked[p.memberId]; });
      var usedList = strictList;
      if (strictList.length >= needed) found = search(strictList);
      var gapWaived = false;
      if (!found && !timedOut && Object.keys(gapBlocked).length) {
        found = search(cand);
        usedList = cand;
        if (found) gapWaived = true;
      }
      // R2-10: หน้าต่างคนรอต้นแถว — ต้องมีคนลำดับแรกที่จัดได้ (anchor) เสมอ แล้วเลือกชุด + การแบ่งทีมที่ Δ น้อยสุด
      // Δ เท่ากัน → ผลรวมเวลารอมากกว่า → ลำดับรอ; ไม่พบในหน้าต่าง → ใช้ชุดตามลำดับรอ (found) ที่มี anchor อยู่แล้ว
      var windowIds = {};
      var anchorId = null;
      if (found && needed > 0 && !strictOrder) {
        var anchor = found.group[0];
        anchorId = anchor.memberId;
        var aIdx = usedList.indexOf(anchor);
        var win = usedList.slice(aIdx, aIdx + balanceWindow);
        win.forEach(function (p) { windowIds[p.memberId] = true; });
        var rest = win.slice(1);
        var bestW = null;
        // เวลารอในสำเนาคิว: คนที่ได้ตำแหน่งในคิวแล้ว (คิวเดิมหรือเกมก่อนหน้าในแผนนี้) หรือกำลังเล่น ถือว่าเริ่มรอใหม่ = 0
        var waitOf = function (p) {
          if (busyNow[p.memberId] || lastPos[p.memberId] !== undefined) return 0;
          var kk = rotationKey(p);
          return isFinite(kk) && isNum(input.now) ? Math.max(0, input.now - kk) : 0;
        };
        (function combos(start, pick) {
          if (pick.length === needed - 1) {
            var grp = [anchor].concat(pick);
            res.stats.checked++;
            var ev = evalGroup(grp);
            if (!ev) return;
            var wsum = grp.reduce(function (s, p) { return s + waitOf(p); }, 0);
            var ranks = grp.map(function (p) { return usedList.indexOf(p); }).sort(function (x, y) { return x - y; });
            var better = !bestW || ev.split.delta < bestW.split.delta ||
              (ev.split.delta === bestW.split.delta && (wsum > bestW.wsum || (wsum === bestW.wsum && lexLess(ranks, bestW.ranks))));
            if (better) bestW = { split: ev.split, splits: ev.splits, group: grp, wsum: wsum, ranks: ranks };
            return;
          }
          for (var i = start; i < rest.length; i++) { pick.push(rest[i]); combos(i + 1, pick); pick.pop(); }
        })(0, []);
        if (bestW) found ={ split: bestW.split, splits: bestW.splits, group: bestW.group };
      }
      if (timedOut) { res.stats.timedOut = true; }
      if (!found) {
        res.shortfall.count = count - k;
        var conflictList = [];
        if (res.format === 'conditional' || Object.keys(rc.bans).length || pairType) {
          cand.slice(0, 8).forEach(function (p) { conflictList = conflictList.concat(diagnosePerson(rc, p, cand.concat(lockedP.filter(Boolean)), draftId)); });
          lockedP.filter(Boolean).forEach(function (p) { conflictList = conflictList.concat(diagnosePerson(rc, p, cand.concat(lockedP.filter(Boolean)), draftId)); });
          if (!conflictList.length) conflictList = lastFailViol.slice(0, 8);
        }
        res.conflicts = uniqViol(res.conflicts.concat(conflictList));
        res.shortfall.reasons.push({
          code: res.format === 'conditional' ? 'CONDITIONS_UNSATISFIED' : timedOut ? 'SEARCH_LIMIT' : 'NO_VALID_GAME',
          message: timedOut ? 'ค้นหาเกินเวลาที่กำหนด ยังไม่พบชุดที่ผ่าน' : res.format === 'conditional' ? 'จัดคู่ไม่ได้ตามเงื่อนไขที่เลือก' : 'ไม่มีชุด 4 คนที่ผ่านข้อบังคับ'
        });
        break;
      }
      var members = found.group.concat(lockedP.filter(Boolean));
      var memberIds = members.map(function (p) { return p.memberId; });
      // คนที่อยู่ก่อนในคิวแต่ไม่ได้ตำแหน่งนี้ — ห้ามตัดเงียบ ๆ
      var maxIdx = -1;
      rot.forEach(function (p, i) { if (memberIds.indexOf(p.memberId) !== -1 && lockedIds.indexOf(p.memberId) === -1 && i > maxIdx) maxIdx = i; });
      var skipped = [];
      for (var r = 0; r < maxIdx; r++) {
        var q = rot[r];
        if (memberIds.indexOf(q.memberId) !== -1) continue;
        var why;
        var ptq = pairTypePersonReason(rc, q);
        if (!L.meetsMin(q.level, minLevel)) why = { code: 'BELOW_MIN', message: label(q) + ' ไม่ผ่านขั้นต่ำ ' + minLevel + ' ของชุดนี้ — คงเวลารอไว้' };
        else if (ptq) why = { code: ptq.code, message: ptq.message + ' — คงเวลารอไว้' };
        else if (gapBlocked[q.memberId]) why = { code: 'REST_GAP', message: label(q) + ' เว้นรอบ: ' + gapBlocked[q.memberId] };
        else if (windowIds[q.memberId] && !diagnosePerson(rc, q, cand.concat(lockedP.filter(Boolean)), draftId).length) {
          why = { code: 'BALANCE_WAIT', message: label(q) + ' รอเกมถัดไปเพื่อทีมสมดุล — ยังอยู่ต้นแถว' };
        } else {
          var d = diagnosePerson(rc, q, cand.concat(lockedP.filter(Boolean)), draftId);
          why = { code: 'NO_VALID_GAME_WITH', message: d.length ? d.map(function (x) { return x.message; }).join(' • ') : label(q) + ' ไม่มีชุดที่ผ่านทุกข้อเมื่อรวมคนนี้กับผู้รอก่อนหน้า', details: d };
        }
        skipped.push({ memberId: q.memberId, code: why.code, message: why.message });
      }
      var sp = found.split;
      var orgReasons = ['ลำดับคิว: ' + members.map(function (p) {
        var i = rot.indexOf(p);
        var k2 = rotationKey(p);
        return who(p) + ' #' + (i + 1) + (isFinite(k2) && isNum(input.now) ? ' รอ ' + Math.max(0, Math.floor((input.now - k2) / 60000)) + ' นาที' : '') + (busyNow[p.memberId] ? ' (กำลังเล่น/ถูกเรียก)' : '');
      }).join(', ')];
      (input.waivers || []).forEach(function (w) {
        if (w.draftOrGameId === draftId && memberIds.indexOf(w.memberId) !== -1 && WAIVABLE[w.condition]) orgReasons.push('ปลดเงื่อนไข "' + COND_LABEL[w.condition] + '" ของ ' + label(byId[w.memberId]) + ' เฉพาะเกมนี้');
      });
      if (gapWaived) orgReasons.push('เว้นรอบไม่ได้เพราะคนพร้อมไม่พอ: ' + members.filter(function (p) { return gapBlocked[p.memberId]; }).map(function (p) { return label(p) + ' (' + gapBlocked[p.memberId] + ')'; }).join(', '));
      if (pairType) orgReasons.push('รูปแบบคู่: ' + PAIR_TYPE_TEXT[pairType] + ' (ตรวจจากเพศที่สมาชิกระบุเอง)');
      skipped.forEach(function (s) { orgReasons.push('ยังไม่ได้ตำแหน่งนี้: ' + s.message); });
      // reasonsPublic ห้ามมีรูปแบบคู่/เพศ (สัญญา 5f: กันอนุมานเพศ)
      var pub = [anchorId ? 'เลือกจากคนรอต้นแถว ' + balanceWindow + ' คนเพื่อทีมสมดุล' : 'จัดตามลำดับคิวหมุนเวียน', 'ผลรวม ' + sp.sumA + ' ต่อ ' + sp.sumB + ' ผลต่าง ' + sp.delta];
      if (minLevel) pub.push('ขั้นต่ำ ' + minLevel);
      if (gapWaived) pub.push('คนพร้อมไม่พอสำหรับเว้นรอบ');
      res.games.push({
        draftId: draftId, queuePosition: position, status: 'draft', source: res.mode, format: res.format, minLevel: minLevel || null,
        pairType: pairType, // ข้อมูลผู้จัด (matchingView เท่านั้น)
        teamA: sp.teamA.slice(), teamB: sp.teamB.slice(), sumA: sp.sumA, sumB: sp.sumB, delta: sp.delta,
        splits: found.splits ? publicSplits(found.splits) : [ { teamA: sp.teamA, teamB: sp.teamB, sumA: sp.sumA, sumB: sp.sumB, delta: sp.delta, valid: true } ],
        restGapWaived: gapWaived,
        anchorMemberId: anchorId, // คนลำดับแรกของหน้าต่าง (ข้อมูลผู้จัด)
        reasonsPublic: pub,
        reasonsOrganizer: orgReasons,
        skipped: skipped
      });
      skipped.forEach(function (s) { if (!res.notPlaced.some(function (x) { return x.memberId === s.memberId; })) res.notPlaced.push(s); });
      rotate(memberIds);
      memberIds.forEach(function (id) { lastPos[id] = position; });
      if (semi && lockedIds.length) break;
    }
    res.shortfall.count = Math.max(res.shortfall.count, count - res.games.length);
    if (res.shortfall.count > 0 && !res.shortfall.reasons.length) res.shortfall.reasons.push({ code: 'PARTIAL', message: 'จัดได้ ' + res.games.length + ' เกม' });
    res.stats.elapsedMs = clock() - t0;
    return res;
  }

  /**
   * checkManual — ผู้จัดเลือก 4 คนเอง: ผลรวม/ผลต่าง, สถานะ, ขั้นต่ำ, ข้อห้ามผู้จัด, เงื่อนไข (ข้อบังคับ เว้นแต่ปลด),
   * ข้ามคิวไม่มีเหตุ → ชี้คนที่ควรได้ก่อน + เสนอคนแทน (เตือน ไม่บังคับ), suggestBalanced (เสนอ ไม่สลับเอง)
   */
  function checkManual(input) {
    var L = lv();
    var teamA = input.teamA || [], teamB = input.teamB || [];
    var byId = {};
    (input.players || []).forEach(function (p) { byId[p.memberId] = p; });
    var draftId = input.draftId || input.gameId || 'MANUAL';
    var out = { ok: true, errors: [], conditionResults: [], warnings: [], queueSkips: [], sumA: null, sumB: null, delta: null, suggestion: null };
    var pairType = normPairType(input.pairType);
    if (pairType === undefined) { out.errors.push({ memberId: null, code: 'PAIR_TYPE_UNKNOWN', message: 'ไม่รู้จักรูปแบบคู่ ' + input.pairType }); out.ok = false; return out; }
    if (pairType) out.pairType = pairType;
    if (teamA.length !== 2 || teamB.length !== 2) out.errors.push({ memberId: null, code: 'TEAM_SIZE', message: 'ต้องมีทีมละ 2 คน' });
    var seen = {};
    teamA.concat(teamB).forEach(function (id) {
      if (seen[id]) { out.errors.push({ memberId: id, code: 'DUPLICATE', message: (byId[id] ? label(byId[id]) : who(null)) + ' ถูกเลือกซ้ำในเกมเดียว' }); return; }
      seen[id] = true;
      var p = byId[id];
      if (!p) { out.errors.push({ memberId: id, code: 'UNKNOWN_PLAYER', message: 'มี' + NOT_IN_SESSION_TEXT + 'นี้' }); return; }
      if (!poolable(p)) { var np = notPoolable(p); out.errors.push({ memberId: id, code: np.code, message: np.message }); }
      else if (p.status !== 'ready') out.warnings.push({ memberId: id, code: 'BUSY_NOW', message: who(p) + ' ' + STATUS_TEXT[p.status] + ' — ใส่ในคิวล่วงหน้าได้ แต่เรียกลงสนามได้เมื่อพร้อม' });
      if (!L.isLevel(p.level)) out.errors.push({ memberId: id, code: 'UNKNOWN_LEVEL', message: who(p) + ' ยังไม่มีระดับมือ — ผู้จัดต้องระบุก่อน' });
      else if (!L.meetsMin(p.level, input.minLevel)) out.errors.push({ memberId: id, code: 'BELOW_MIN', message: label(p) + ' ไม่ผ่านขั้นต่ำ ' + input.minLevel });
    });
    if (out.errors.length) { out.ok = false; return out; }
    var A = teamA.map(function (id) { return byId[id]; }), B = teamB.map(function (id) { return byId[id]; });
    var d = L.teamDelta([A[0].level, A[1].level], [B[0].level, B[1].level]);
    out.sumA = d.sumA; out.sumB = d.sumB; out.delta = d.delta;
    // ข้อห้ามผู้จัด + รูปแบบคู่ (5f): บังคับทุกโหมด ปลดด้วย waiver ไม่ได้
    var rcBan = makeRuleCtx({ organizerBans: input.organizerBans, pairType: pairType, prefs: input.prefs }, byId);
    splitViolations(rcBan, A, B, draftId).forEach(function (v) {
      var e = { memberId: v.memberId, code: violationCode(v), message: v.message };
      if (v.condition === 'pairType') e.condition = 'pairType';
      out.errors.push(e);
    });
    // Manual: แสดงผลตรวจเงื่อนไขของคนที่เลือก (ข้อบังคับ เว้นแต่ผู้จัดปลดทีละข้อ)
    var rc = makeRuleCtx({ format: 'conditional', prefs: input.prefs, organizerBans: [], waivers: input.waivers }, byId);
    splitViolations(rc, A, B, draftId).forEach(function (v) { out.conditionResults.push(v); out.errors.push({ memberId: v.memberId, code: 'CONDITION', condition: v.condition, message: v.message }); });
    // ข้ามคิวโดยไม่มีเหตุจากกฎ
    var rot = sortRotation((input.players || []).filter(function (p) { return p.status === 'ready' && L.isLevel(p.level); }));
    (function () {
      var existing = ((input.existingQueue || []).filter(function (g) { return g && (g.status === 'queued' || g.status === 'draft'); })).sort(function (a, b) { return (a.queuePosition || 0) - (b.queuePosition || 0); });
      existing.forEach(function (g) {
        var ids = [].concat(g.teamA || [], g.teamB || []);
        var moved = rot.filter(function (p) { return ids.indexOf(p.memberId) !== -1; });
        rot = rot.filter(function (p) { return ids.indexOf(p.memberId) === -1; }).concat(moved);
      });
    })();
    var chosenIds = teamA.concat(teamB);
    var posOf = {};
    rot.forEach(function (p, i) { posOf[p.memberId] = i; });
    var latest = chosenIds.filter(function (id) { return posOf[id] !== undefined; }).sort(function (a, b) { return posOf[b] - posOf[a]; });
    rot.forEach(function (q, i) {
      if (!latest.length || chosenIds.indexOf(q.memberId) !== -1 || i > posOf[latest[0]]) return;
      if (!L.meetsMin(q.level, input.minLevel)) return;
      // ลองแทนคนลำดับหลังสุดที่อยู่หลัง q — ถ้าแทนแล้วยังผ่านกฎ แปลว่าข้ามคิวโดยไม่มีเหตุ
      for (var t = 0; t < latest.length; t++) {
        var outId = latest[t];
        if (posOf[outId] <= i) break;
        var tA = teamA.map(function (x) { return x === outId ? q.memberId : x; }), tB = teamB.map(function (x) { return x === outId ? q.memberId : x; });
        var AA = tA.map(function (x) { return byId[x]; }), BB = tB.map(function (x) { return byId[x]; });
        if (!splitViolations(rcBan, AA, BB, draftId).length && !splitViolations(rc, AA, BB, draftId).length) {
          out.queueSkips.push({ memberId: q.memberId, shouldBeBefore: outId, suggestReplace: outId, message: label(q) + ' รอก่อน ' + label(byId[outId]) + ' — เสนอให้ใช้แทน' });
          break;
        }
      }
    });
    if (out.queueSkips.length) out.warnings.push({ code: 'QUEUE_SKIP', message: 'มีผู้รอก่อนที่ควรได้ลงก่อน ' + out.queueSkips.length + ' คน' });
    out.suggestion = suggestBalanced({ players: input.players, teamA: teamA, teamB: teamB, prefs: input.prefs, organizerBans: input.organizerBans, waivers: input.waivers, draftId: draftId, pairType: pairType });
    out.ok = out.errors.length === 0;
    return out;
  }

  /** เสนอการแบ่งทีมที่สมดุลกว่าจากคนชุดเดิม — ไม่สลับให้เอง */
  function suggestBalanced(input) {
    var byId = {};
    (input.players || []).forEach(function (p) { byId[p.memberId] = p; });
    var ids = (input.teamA || []).concat(input.teamB || []);
    if (ids.length !== 4 || ids.some(function (id) { return !byId[id] || !lv().isLevel(byId[id].level); })) return null;
    var g = ids.map(function (id) { return byId[id]; });
    var pairType = normPairType(input.pairType) || null; // 5f: XD ตัดแบบแบ่งทีมที่ผิดก่อนเลือก Δ
    var rc = makeRuleCtx({ format: 'conditional', prefs: input.prefs, organizerBans: input.organizerBans, waivers: input.waivers, pairType: pairType }, byId);
    var b = bestOfThree(rc, g, input.draftId || 'MANUAL');
    var cur = b.splits[0];
    var better = b.best && b.best.delta < cur.delta ? b.best : null;
    // การแบ่งทีมปัจจุบันไม่ผ่านข้อบังคับ แต่มีแบบที่ผ่าน (แม้ Δ ไม่น้อยกว่า) — เสนอเท่านั้น
    var alt = !cur.valid && b.best && b.best !== better ? b.best : null;
    var msg = better ? 'มีการแบ่งทีมที่ผลต่างน้อยกว่า (' + cur.delta + ' → ' + better.delta + ') — ผู้จัดกดใช้เอง' : 'การแบ่งทีมปัจจุบันสมดุลที่สุดในแบบที่ผ่านข้อบังคับแล้ว';
    if (pairType && !cur.valid && !better) msg = alt ? 'การแบ่งทีมปัจจุบันไม่ผ่านข้อบังคับ — มีแบบที่ผ่าน (ผลต่าง ' + alt.delta + ') ผู้จัดกดใช้เอง' : 'ไม่มีการแบ่งทีมของ 4 คนนี้ที่ผ่านข้อบังคับ';
    return {
      current: { teamA: cur.teamA, teamB: cur.teamB, sumA: cur.sumA, sumB: cur.sumB, delta: cur.delta, valid: cur.valid },
      splits: publicSplits(b.splits),
      better: better ? { teamA: better.teamA, teamB: better.teamB, sumA: better.sumA, sumB: better.sumB, delta: better.delta } : null,
      validAlternative: alt ? { teamA: alt.teamA, teamB: alt.teamB, sumA: alt.sumA, sumB: alt.sumB, delta: alt.delta } : null,
      autoApplied: false,
      message: msg
    };
  }

  /**
   * checkCall — ตรวจก่อนเรียกลงสนาม (เซิร์ฟเวอร์เรียกภายใต้ล็อก)
   * checkCall({ game, players, games, callSeq, courtId?, prefs?, organizerBans?, waivers?, now })
   * callSeq = เลขการเรียกล่าสุดของรอบ; ผู้เล่นที่ lastCallSeqPlayed === callSeq คือ "เพิ่งจบ ยังไม่มีเกมอื่นถูกเรียก" (R2-9)
   */
  function checkCall(input) {
    var L = lv();
    var g = input.game;
    var out = { ok: false, callable: false, publicStatus: 'รอผู้เล่น', errors: [], warnings: [], withdraw: [], needsReplacement: false, restGap: { blocked: [], waivedForShortage: false, reasonOrganizer: null }, reasonsOrganizer: [] };
    if (!g) { out.errors.push({ code: 'GAME_NOT_FOUND', message: 'ไม่พบเกม' }); return out; }
    if (g.status === 'called' || g.status === 'playing') { out.errors.push({ code: 'ALREADY_CALLED', message: 'เกมนี้ถูกเรียกแล้ว' }); out.publicStatus = 'เรียกแล้ว'; return out; }
    if (g.status !== 'queued') { out.errors.push({ code: 'GAME_NOT_QUEUED', message: 'เกมนี้ไม่ได้อยู่ในคิวรอลงสนาม (' + gameStatusText(g.status) + ')' }); return out; }
    var byId = {};
    (input.players || []).forEach(function (p) { byId[p.memberId] = p; });
    var busy = busyGameMap((input.games || []).filter(function (x) { return x.gameId !== g.gameId; }));
    if (input.courtId != null) {
      (input.games || []).forEach(function (x) {
        if (x.gameId !== g.gameId && (x.status === 'called' || x.status === 'playing') && x.courtId === input.courtId) out.errors.push({ code: 'COURT_BUSY', message: 'สนาม ' + input.courtId + ' ไม่ว่าง' });
      });
    }
    // 5f: pairType ของเกม (Games.pairType) มาก่อน input.pairType; ไม่กำหนด = พฤติกรรมเดิม
    var pairType = normPairType(g.pairType !== undefined ? g.pairType : input.pairType);
    if (pairType === undefined) { out.errors.push({ code: 'PAIR_TYPE_UNKNOWN', message: 'ไม่รู้จักรูปแบบคู่ของเกมนี้ ' + g.pairType }); pairType = null; }
    var rcPT = makeRuleCtx({ pairType: pairType, prefs: input.prefs }, byId);
    // QA-29: ช่องว่าง (null/'') = ที่นั่งรอคนแทน แจ้งครั้งเดียวผ่าน INCOMPLETE ไม่สร้าง "ไม่พบผู้เล่น null"
    var isEmptySlot = function (id) { return id == null || id === ''; };
    var rawIds = [].concat(g.teamA || [], g.teamB || []);
    var ids = rawIds.filter(function (id) { return !isEmptySlot(id); });
    if ((g.teamA || []).length !== 2 || (g.teamB || []).length !== 2 || g.needsReplacement || ids.length !== rawIds.length) {
      out.errors.push({ code: 'INCOMPLETE', message: 'เกมนี้ยังไม่ครบ 4 คน ต้องหาคนแทนก่อน' });
      out.needsReplacement = true;
    }
    ids.forEach(function (id) {
      var p = byId[id];
      if (!p) { out.errors.push({ memberId: id, code: 'UNKNOWN_PLAYER', message: 'มี' + NOT_IN_SESSION_TEXT + 'นี้' }); return; }
      if (p.status === 'resting' || p.status === 'left') {
        out.errors.push({ memberId: id, code: p.status === 'resting' ? 'RESTING' : 'LEFT', message: who(p) + ' ' + STATUS_TEXT[p.status] + ' — ต้องหาคนแทน' });
        out.withdraw.push(id); out.needsReplacement = true; return;
      }
      if (p.restPending) { // QA-14: ขอพักหลังจบเกม → ไม่เรียกลงเกมนี้ ต้องหาคนแทน
        out.errors.push({ memberId: id, code: 'REST_PENDING', message: who(p) + ' ' + REST_PENDING_TEXT + ' — ต้องหาคนแทน' });
        out.withdraw.push(id); out.needsReplacement = true; return;
      }
      if (p.status === 'called' || p.status === 'playing' || busy[id]) {
        var bg = busy[id];
        out.errors.push({ memberId: id, code: 'BUSY_ELSEWHERE', message: who(p) + ' ' + (bg ? (bg.status === 'playing' ? 'กำลังเล่น' : 'ถูกเรียก') + 'ที่สนาม ' + bg.courtId : STATUS_TEXT[p.status]) });
        return;
      }
      if (p.status !== 'ready') { out.errors.push({ memberId: id, code: STATUS_CODE[p.status] || 'NOT_READY', message: who(p) + ' ' + (STATUS_TEXT[p.status] || 'สถานะไม่พร้อม') }); return; }
      if (!L.isLevel(p.level)) { out.errors.push({ memberId: id, code: 'UNKNOWN_LEVEL', message: who(p) + ' ยังไม่มีระดับมือ' }); return; }
      if (!L.meetsMin(p.level, g.minLevel)) out.errors.push({ memberId: id, code: 'BELOW_MIN', message: label(p) + ' ไม่ผ่านขั้นต่ำ ' + g.minLevel });
    });
    // เว้นรอบ R2-9
    if (isNum(input.callSeq)) {
      var blocked = ids.filter(function (id) { return byId[id] && byId[id].lastCallSeqPlayed === input.callSeq; });
      if (blocked.length) {
        var repl = sortRotation((input.players || []).filter(function (p) {
          return p.status === 'ready' && !p.restPending && ids.indexOf(p.memberId) === -1 && !busy[p.memberId] && p.lastCallSeqPlayed !== input.callSeq && L.isLevel(p.level) && L.meetsMin(p.level, g.minLevel) && !pairTypePersonReason(rcPT, p);
        }));
        out.restGap.blocked = blocked;
        var enoughRepl = repl.length >= blocked.length;
        if (pairType && enoughRepl) {
          // คนแทนต้องเพศเดียวกับคนที่ติดเว้นรอบ จึงจะคงรูปแบบคู่ได้
          var gb = genderCount(rcPT, blocked.map(function (id) { return byId[id]; })), gr = genderCount(rcPT, repl);
          enoughRepl = gr.M >= gb.M && gr.F >= gb.F;
          repl = repl.filter(function (p) { return gb[genderOf(rcPT, p)] > 0; });
        }
        if (enoughRepl) {
          out.errors.push({ code: 'REST_GAP', memberIds: blocked, message: 'เว้นรอบ: ' + blocked.map(function (id) { return who(byId[id]); }).join(', ') + ' เพิ่งจบเกม ต้องมีเกมอื่นถูกเรียกก่อน', suggestions: repl.slice(0, blocked.length * 2).map(function (p) { return p.memberId; }) });
        } else {
          out.restGap.waivedForShortage = true;
          out.restGap.reasonOrganizer = 'คนพร้อมไม่พอสำหรับเว้นรอบ (มีคนแทนได้ ' + repl.length + ' คน ต้องการ ' + blocked.length + ' คน)';
          out.warnings.push({ code: 'REST_GAP_SHORTAGE', message: out.restGap.reasonOrganizer });
          out.reasonsOrganizer.push(out.restGap.reasonOrganizer);
        }
      }
    }
    // ข้อห้ามผู้จัด (ทุกโหมด) + เงื่อนไข (เฉพาะเกมแบบใส่เงื่อนไข) ยังต้องผ่าน
    if (ids.length === 4 && ids.every(function (id) { return byId[id] && L.isLevel(byId[id].level); })) {
      var rc = makeRuleCtx({ format: g.format, prefs: input.prefs, organizerBans: input.organizerBans, waivers: input.waivers, pairType: pairType }, byId);
      splitViolations(rc, g.teamA.map(function (id) { return byId[id]; }), g.teamB.map(function (id) { return byId[id]; }), g.gameId).forEach(function (v) {
        out.errors.push({ memberId: v.memberId, code: violationCode(v), condition: v.condition, message: v.message });
      });
    }
    out.ok = out.errors.length === 0;
    out.callable = out.ok;
    out.publicStatus = out.ok ? 'พร้อมเรียก' : out.needsReplacement ? 'รอหาคนแทน' : 'รอผู้เล่น';
    return out;
  }

  /**
   * suggestReplacement — เสนอคนแทน 1 ช่องในเกมที่ขาดคน (L6): ไม่เกิน 3 ตัวเลือกจากหน้าต่างคนรอต้นแถว
   * suggestReplacement({ game, vacancySlot (1..4 = A1,A2,B1,B2), players, games, existingQueue, minLevel?, format?,
   *                      prefs?, organizerBans?, waivers?, callSeq?, now, balanceWindow? })
   * ผ่านขั้นต่ำ/เงื่อนไข/ข้อห้ามผู้จัด/เว้นรอบ และไม่ called/playing; คนยังไม่มีชื่อในเกมล่วงหน้าก่อน (L6a)
   * L6c: ตัวเลือก 1 = คนแรกของแถวที่ผ่านกฎแบบ Semi เดิม ไม่กรองคนมีชื่อในคิว (anchor:true);
   *      2–3 = คนในหน้าต่างตาม L6a ที่ Δ น้อยกว่าตัวเลือก 1 เรียง Δ → รอนานกว่า → ลำดับรอ
   * ระบบเสนอเท่านั้น ผู้จัดเป็นผู้เลือก (server fillVacancy รับ memberId)
   */
  function suggestReplacement(input) {
    var L = lv();
    var g = input.game;
    var out = { options: [], conflicts: [], warnings: [], window: [], balanceWindow: BALANCE_WINDOW_DEFAULT, autoApplied: false, message: null };
    if (!g) { out.conflicts.push({ code: 'GAME_NOT_FOUND', message: 'ไม่พบเกม' }); return out; }
    var seats = [(g.teamA || [])[0] || null, (g.teamA || [])[1] || null, (g.teamB || [])[0] || null, (g.teamB || [])[1] || null];
    var slot = Number(input.vacancySlot);
    if (!(slot >= 1 && slot <= 4)) { out.conflicts.push({ code: 'INVALID_SLOT', message: 'ต้องระบุช่องที่ว่าง 1–4 (A1, A2, B1, B2)' }); return out; }
    if (seats[slot - 1]) { out.conflicts.push({ code: 'SLOT_NOT_EMPTY', message: 'ช่อง ' + SLOT_LABELS[slot - 1] + ' ยังมีผู้เล่นอยู่' }); return out; }
    var others = seats.filter(function (x, i) { return x && i !== slot - 1; });
    if (others.length !== 3) { out.conflicts.push({ code: 'MULTIPLE_VACANCIES', message: 'เสนอคนแทนได้ทีละช่อง เมื่อมีอีก 3 คนครบ (ตอนนี้มี ' + others.length + ' คน)' }); return out; }
    var bw = input.balanceWindow != null ? Math.floor(Number(input.balanceWindow)) : BALANCE_WINDOW_DEFAULT;
    if (!isNum(bw)) bw = BALANCE_WINDOW_DEFAULT;
    out.balanceWindow = Math.max(BALANCE_WINDOW_MIN, Math.min(BALANCE_WINDOW_MAX, bw));
    if (out.balanceWindow !== bw) out.warnings.push({ code: 'BALANCE_WINDOW_RANGE', message: 'หน้าต่างคนรอต้นแถวตั้งได้ ' + BALANCE_WINDOW_MIN + '–' + BALANCE_WINDOW_MAX + ' คน — ใช้ ' + out.balanceWindow });
    var byId = {};
    (input.players || []).forEach(function (p) { byId[p.memberId] = p; });
    var minLevel = g.minLevel != null ? g.minLevel : input.minLevel;
    var format = g.format || input.format || 'normal';
    // 5f: pairType ของเกมมาก่อน input.pairType
    var pairType = normPairType(g.pairType !== undefined ? g.pairType : input.pairType);
    if (pairType === undefined) { out.conflicts.push({ code: 'PAIR_TYPE_UNKNOWN', message: 'ไม่รู้จักรูปแบบคู่ ' + (g.pairType !== undefined ? g.pairType : input.pairType) }); return out; }
    if (pairType) out.pairType = pairType;
    var rc = makeRuleCtx({ format: format, prefs: input.prefs, organizerBans: input.organizerBans, waivers: input.waivers, pairType: pairType }, byId);
    var draftId = g.gameId || g.draftId;
    var busy = busyGameMap(input.games);
    // สำเนาคิว: คนพร้อมตามลำดับรอ แล้วหมุนคนที่มีตำแหน่งในเกมคิวอื่นไปท้ายแถว (นับตำแหน่งที่วางไว้แล้ว)
    var rot = sortRotation((input.players || []).filter(function (p) { return p.status === 'ready' && !p.restPending && !busy[p.memberId] && L.isLevel(p.level); }));
    var queue = ((input.existingQueue || []).filter(function (x) { return x && (x.status === 'queued' || x.status === 'draft') && x.gameId !== g.gameId; }))
      .sort(function (a, b) { return (a.queuePosition || 0) - (b.queuePosition || 0); });
    var placed = {}, queueNums = {};
    queue.forEach(function (x) {
      var ids = [].concat(x.teamA || [], x.teamB || []).filter(Boolean);
      ids.forEach(function (id) {
        placed[id] = x.queuePosition;
        (queueNums[id] = queueNums[id] || []).push(x.queuePosition);
      });
      var moved = rot.filter(function (p) { return ids.indexOf(p.memberId) !== -1; });
      rot = rot.filter(function (p) { return ids.indexOf(p.memberId) === -1; }).concat(moved);
    });
    // เว้นรอบ (R2-9): เกมข้างเคียงในคิว และคิวแรกห้ามคนที่เพิ่งจบ
    var pos = g.queuePosition;
    function gapReason(p) {
      var qn = queueNums[p.memberId] || [];
      for (var q = 0; q < qn.length; q++) {
        if (isNum(pos) && (qn[q] === pos - 1 || qn[q] === pos + 1)) return 'อยู่ในคิวติดกัน (คิว ' + qn[q] + ')';
      }
      if ((pos === 1 || !isNum(pos)) && isNum(input.callSeq) && p.lastCallSeqPlayed === input.callSeq) return 'เพิ่งจบเกม ยังไม่มีเกมอื่นถูกเรียก';
      return null;
    }
    var waitOf = function (p) {
      if (placed[p.memberId] !== undefined) return 0;
      var kk = rotationKey(p);
      return isFinite(kk) && isNum(input.now) ? Math.max(0, input.now - kk) : 0;
    };
    var others4 = others.map(function (id) { return byId[id]; });
    if (others4.some(function (x) { return !x || !L.isLevel(x.level); })) { out.conflicts.push({ code: 'UNKNOWN_PLAYER', message: 'ผู้เล่นในเกมไม่ครบข้อมูลระดับ' }); return out; }
    var rejectedEarly = [];
    // L6a: รอบแรกใช้เฉพาะคนที่ยังไม่มีชื่อในเกมล่วงหน้าอื่น ถ้าไม่มีใครผ่านจึงขยายไปคนที่มีชื่อแล้ว
    // usePlaced: false = เฉพาะคนยังไม่มีชื่อในคิวอื่น, true = เฉพาะคนที่มีชื่อแล้ว, null = ทุกคน (แบบ Semi เดิม)
    var seenReject = {};
    function scan(usePlaced, limit) {
      var res = [];
      function reject(p, code, message) {
        if (seenReject[p.memberId]) return;
        seenReject[p.memberId] = true;
        rejectedEarly.push({ memberId: p.memberId, code: code, message: message });
      }
      for (var i = 0; i < rot.length && res.length < limit; i++) {
        var p = rot[i];
        if (seats.indexOf(p.memberId) !== -1) continue;
        if (usePlaced !== null && (placed[p.memberId] !== undefined) !== usePlaced) continue;
        if (!L.meetsMin(p.level, minLevel)) { reject(p, 'BELOW_MIN', label(p) + ' ไม่ผ่านขั้นต่ำ ' + minLevel); continue; }
        var ptr = pairTypePersonReason(rc, p);
        if (ptr) { reject(p, ptr.code, ptr.message); continue; }
        var gr = gapReason(p);
        if (gr) { reject(p, 'REST_GAP', label(p) + ' เว้นรอบ: ' + gr); continue; }
        var s = seats.slice(); s[slot - 1] = p.memberId;
        var f = s.map(function (id) { return byId[id]; });
        // ตำแหน่งเดิม (suggestReplacement) หรือทั้ง 3 แบบแบ่งทีม (refillVacancy, L6d)
        var cand = input._anySplit ? [[[f[0], f[1]], [f[2], f[3]]], [[f[0], f[2]], [f[1], f[3]]], [[f[0], f[3]], [f[1], f[2]]]] : [[[f[0], f[1]], [f[2], f[3]]]];
        var best = null, firstViol = null;
        cand.forEach(function (c) {
          var viol = splitViolations(rc, c[0], c[1], draftId);
          if (viol.length) { if (!firstViol) firstViol = viol; return; }
          var inf = splitInfo(c[0], c[1]);
          if (!best || inf.delta < best.delta) best = inf;
        });
        if (!best) { reject(p, firstViol.every(function (v) { return v.condition === 'pairType'; }) ? firstViol[0].code : 'CONDITION', firstViol.map(function (v) { return v.message; }).join(' • ')); continue; }
        res.push({ p: p, rank: i, info: best, wait: waitOf(p) });
      }
      return res;
    }
    // L6c: ตัวเลือกที่ 1 = คนแรกของแถวที่ผ่านกฎ แบบเดียวกับ Semi เดิม (ไม่กรองคนที่มีชื่อในคิวอื่น)
    var anchor = scan(null, 1)[0] || null;
    // ตัวเลือก 2–3: ใช้ตัวกรอง L6a (ยังไม่มีชื่อก่อน ขยายเมื่อไม่มีใครผ่าน)
    var pass = scan(false, out.balanceWindow);
    out.expanded = false;
    if (!pass.length) { pass = scan(true, out.balanceWindow); out.expanded = pass.length > 0; }
    out.window = pass.map(function (x) { return x.p.memberId; });
    var better = anchor ? pass.filter(function (x) { return x.p.memberId !== anchor.p.memberId && x.info.delta < anchor.info.delta; }) : [];
    better.sort(function (a, b) { return a.info.delta - b.info.delta || b.wait - a.wait || a.rank - b.rank; });
    var chosen = anchor ? [anchor].concat(better.slice(0, 2)) : [];
    out.options = chosen.map(function (x, k) {
      var kk = rotationKey(x.p);
      var waitedMin = isFinite(kk) && isNum(input.now) ? Math.floor(Math.max(0, input.now - kk) / 60000) : 0;
      var qn = (queueNums[x.p.memberId] || []).slice().sort(function (a, b) { return a - b; });
      var org = [label(x.p) + ' ลำดับคิว #' + (x.rank + 1) + ' รอ ' + waitedMin + ' นาที' + (qn.length ? ' มีชื่อในคิว ' + qn.join(', ') + ' แล้ว' : '') + ' → ช่อง ' + SLOT_LABELS[slot - 1]];
      if (k > 0 && out.expanded) org.push('ขยายหน้าต่าง: ไม่มีคนที่ยังไม่มีชื่อในเกมล่วงหน้าผ่านกฎ จึงเสนอคนที่มีชื่อในคิวอื่นแล้ว');
      if (rc.conditional) org.push('ผ่านเงื่อนไขรายบุคคลของทั้ง 4 คน');
      if (k === 0) org.push('คนแรกของแถวที่ผ่านกฎ (ตัวเลือกหลัก)');
      else org.push('ทางเลือกทีมสมดุลกว่า: ผลต่าง ' + x.info.delta + ' น้อยกว่าตัวเลือกหลัก (' + anchor.info.delta + ') แต่คนแรกของแถวจะรอต่อ');
      return {
        memberId: x.p.memberId, slot: slot, anchor: k === 0, teamA: x.info.teamA, teamB: x.info.teamB, sumA: x.info.sumA, sumB: x.info.sumB, delta: x.info.delta,
        waitedMin: waitedMin, queueNumbers: qn, expanded: out.expanded,
        reasonsPublic: [k === 0 ? 'คนรอต้นแถวที่ผ่านกฎ' : 'เลือกจากคนรอต้นแถว ' + out.balanceWindow + ' คนเพื่อทีมสมดุล', 'ผลรวม ' + x.info.sumA + ' ต่อ ' + x.info.sumB + ' ผลต่าง ' + x.info.delta],
        reasonsOrganizer: org.concat(rejectedEarly.slice(0, 5).map(function (r) { return 'ข้าม: ' + r.message; }))
      };
    });
    out.message = out.options.length ? 'เสนอคนแทน ' + out.options.length + ' ตัวเลือก — ผู้จัดเป็นผู้เลือก' : 'ไม่มีผู้เล่นที่แทนช่อง ' + SLOT_LABELS[slot - 1] + ' ได้ตามกฎตอนนี้';
    if (!out.options.length) out.conflicts = out.conflicts.concat(rejectedEarly.slice(0, 8));
    return out;
  }

  /**
   * refillVacancy (L6d) — เติมคนแทน 1 ช่องแบบ Semi เดิม: คนแรกของแถวที่ผ่านกฎ (ขั้นต่ำ/เว้นรอบกับคิวติดกันของเกมนี้/
   * ข้อห้ามผู้จัด/เงื่อนไข อย่างน้อย 1 แบบแบ่งทีม) แล้วแบ่งทีม 4 คนใหม่ให้ Δ น้อยสุดที่ผ่านกฎ — เสนอเท่านั้น
   * refillVacancy({ game, vacancySlot?, players, games, existingQueue, minLevel?, format?, prefs?, organizerBans?, waivers?, callSeq?, now })
   */
  function refillVacancy(input) {
    var g = input.game || {};
    var seats = [(g.teamA || [])[0] || null, (g.teamA || [])[1] || null, (g.teamB || [])[0] || null, (g.teamB || [])[1] || null];
    var slot = input.vacancySlot != null ? input.vacancySlot : seats.indexOf(null) + 1;
    var inp = {};
    Object.keys(input).forEach(function (k) { inp[k] = input[k]; });
    inp.vacancySlot = slot; inp._anySplit = true;
    var r = suggestReplacement(inp);
    var out = { ok: false, memberId: null, teamA: null, teamB: null, sumA: null, sumB: null, delta: null, waitedMin: null, queueNumbers: [],
      reasonsPublic: [], reasonsOrganizer: [], conflicts: r.conflicts, warnings: r.warnings, autoApplied: false, message: null };
    var a = r.options[0];
    if (!a) { out.message = r.message || 'หาคนแทนตามกฎไม่ได้'; return out; }
    out.ok = true;
    out.memberId = a.memberId; out.teamA = a.teamA; out.teamB = a.teamB; out.sumA = a.sumA; out.sumB = a.sumB; out.delta = a.delta;
    out.waitedMin = a.waitedMin; out.queueNumbers = a.queueNumbers;
    out.reasonsPublic = ['คนรอต้นแถวที่ผ่านกฎ', 'แบ่งทีมใหม่ให้ผลต่างน้อยสุด: ผลรวม ' + a.sumA + ' ต่อ ' + a.sumB + ' ผลต่าง ' + a.delta];
    out.reasonsOrganizer = a.reasonsOrganizer.filter(function (x) { return x.indexOf('ตัวเลือกหลัก') === -1; }).concat(['แบ่งทีม 4 คนใหม่ (3 แบบ) เลือกแบบที่ผ่านกฎและผลต่างน้อยสุด']);
    out.message = 'เสนอคนแทน 1 คนพร้อมการแบ่งทีม — ผู้จัดเป็นผู้ยืนยัน';
    return out;
  }

  /**
   * eligibleForSlot (5f, R3-2) — กรอง/เรียงรายชื่อในตัวเลือกผู้เล่นของกล่องจัดโปรแกรม (ผู้จัดเท่านั้น)
   * eligibleForSlot({ players, minLevel?, pairType?, prefs?, lockedIds?, existingQueue?, now })
   * → { list:[{memberId, nickname, level, position, waitedMin, eligible, busyNow, reasons:[{code,message}]}],
   *     selected:[...เหมือน list สำหรับ lockedIds], need:{M,F}|null, conflicts:[], organizerOnly:true }
   * เรียง: คนที่ผ่าน (ตามลำดับรอแบบ rotationOrder; คนกำลังเล่น/ถูกเรียกต่อท้ายคนพร้อม) แล้วคนไม่ผ่านท้ายรายการพร้อมเหตุผล
   * ไม่ลดเกณฑ์เอง; ข้อความเพศ/รูปแบบคู่เป็นข้อมูลผู้จัด ห้ามส่งไปหน้าสาธารณะ
   * ไม่ตรวจเงื่อนไขรายคน (ขึ้นกับการจับคู่) — ใช้ planProgram / checkManual ตรวจตอนกด Auto Matching / บันทึก
   */
  function eligibleForSlot(input) {
    var L = lv();
    var out = { list: [], selected: [], need: null, conflicts: [], organizerOnly: true };
    var minLevel = input.minLevel;
    if (minLevel != null && minLevel !== 'ANY' && !L.isLevel(minLevel)) { out.conflicts.push({ code: 'UNKNOWN_MIN_LEVEL', message: 'ไม่รู้จักระดับขั้นต่ำ ' + minLevel }); return out; }
    var pairType = normPairType(input.pairType);
    if (pairType === undefined) { out.conflicts.push({ code: 'PAIR_TYPE_UNKNOWN', message: 'ไม่รู้จักรูปแบบคู่ ' + input.pairType }); return out; }
    var byId = {};
    (input.players || []).forEach(function (p) { byId[p.memberId] = p; });
    var rc = makeRuleCtx({ pairType: pairType, prefs: input.prefs }, byId);
    var locked = (input.lockedIds || []).filter(function (id, i, a) { return id && a.indexOf(id) === i; });
    var lockedP = locked.map(function (id) { return byId[id]; }).filter(Boolean);
    locked.forEach(function (id) { if (!byId[id]) out.conflicts.push({ memberId: id, code: 'UNKNOWN_PLAYER', message: 'มี' + NOT_IN_SESSION_TEXT + 'นี้' }); });
    if (locked.length > 4) out.conflicts.push({ code: 'TOO_MANY_LOCKED', message: 'เลือกผู้เล่นได้สูงสุด 4 คน' });
    // ที่ยังต้องการตามเพศ (หักคนที่เลือกแล้ว)
    var remain = null;
    if (pairType) {
      var gcL = genderCount(rc, lockedP);
      remain = { M: PAIR_NEED[pairType].M - gcL.M, F: PAIR_NEED[pairType].F - gcL.F };
      ['M', 'F'].forEach(function (gx) {
        if (remain[gx] < 0) out.conflicts.push({ code: 'PAIR_TYPE_LOCKED_COUNT', message: PAIR_TYPE_TEXT[pairType] + ': เลือก' + MIXED_TEXT[gx] + 'ไว้ ' + gcL[gx] + ' คน เกินที่ต้องการ ' + PAIR_NEED[pairType][gx] + ' คน' });
      });
      out.need = { M: Math.max(0, remain.M), F: Math.max(0, remain.F) };
    }
    // ลำดับรอ: คนพร้อมตาม queueSince → คนกำลังเล่น/ถูกเรียก แล้วหมุนคนที่มีตำแหน่งในคิวล่วงหน้าไปท้าย (เหมือน planProgram)
    var all = sortRotation(input.players || []);
    var rot = all.filter(function (p) { return poolable(p) && p.status === 'ready'; }).concat(all.filter(function (p) { return poolable(p) && p.status !== 'ready'; }));
    ((input.existingQueue || []).filter(function (g) { return g && (g.status === 'queued' || g.status === 'draft'); }))
      .slice().sort(function (a, b) { return (a.queuePosition || 0) - (b.queuePosition || 0); })
      .forEach(function (g) {
        var ids2 = [].concat(g.teamA || [], g.teamB || []);
        var moved = rot.filter(function (p) { return ids2.indexOf(p.memberId) !== -1; });
        rot = rot.filter(function (p) { return ids2.indexOf(p.memberId) === -1; }).concat(moved);
      });
    var order = rot.concat(all.filter(function (p) { return !poolable(p); }));
    function entry(p, i) {
      var reasons = [];
      if (!poolable(p)) reasons.push(notPoolable(p));
      else if (!L.isLevel(p.level)) reasons.push({ code: 'UNKNOWN_LEVEL', message: who(p) + ' ยังไม่มีระดับมือ — ผู้จัดต้องระบุก่อน' });
      else {
        if (!L.meetsMin(p.level, minLevel)) reasons.push({ code: 'BELOW_MIN', message: label(p) + ' ไม่ผ่านขั้นต่ำ ' + minLevel });
        var ptr = pairTypePersonReason(rc, p);
        if (ptr) reasons.push(ptr);
        else if (remain && locked.indexOf(p.memberId) === -1) {
          var gx = genderOf(rc, p);
          if (gx && remain[gx] <= 0) reasons.push({ code: 'PAIR_TYPE_GENDER_FULL', message: PAIR_TYPE_TEXT[pairType] + ': ' + MIXED_TEXT[gx] + 'ครบตามที่ต้องการแล้ว' });
        }
      }
      var k = rotationKey(p);
      return {
        memberId: p.memberId, nickname: p.nickname, level: p.level, position: i + 1,
        waitedMin: isNum(input.now) && isFinite(k) ? Math.max(0, Math.floor((input.now - k) / 60000)) : null,
        eligible: reasons.length === 0, busyNow: poolable(p) && p.status !== 'ready', reasons: reasons
      };
    }
    var entries = order.map(entry);
    out.selected = entries.filter(function (e) { return locked.indexOf(e.memberId) !== -1; });
    var rest = entries.filter(function (e) { return locked.indexOf(e.memberId) === -1; });
    out.list = rest.filter(function (e) { return e.eligible; }).concat(rest.filter(function (e) { return !e.eligible; }));
    return out;
  }

  /** เกมแรกในคิวที่เรียกได้ (คิวแรกติด → "รอผู้เล่น" แล้วเสนอคิวถัดไป) */
  function nextCallable(input) {
    var q = ((input.queue || []).filter(function (g) { return g && g.status === 'queued'; })).sort(function (a, b) { return (a.queuePosition || 0) - (b.queuePosition || 0); });
    var statuses = [];
    var first = null;
    q.forEach(function (g) {
      var c = checkCall({ game: g, players: input.players, games: input.games, callSeq: input.callSeq, prefs: input.prefs, organizerBans: input.organizerBans, waivers: input.waivers, pairType: input.pairType });
      statuses.push({ gameId: g.gameId, queuePosition: g.queuePosition, publicStatus: c.publicStatus, callable: c.callable, errors: c.errors });
      if (!first && c.callable) first = g;
    });
    return { game: first, statuses: statuses };
  }

  return {
    // รอบ 2 (สัญญา 5e)
    QUEUE_LIMIT: QUEUE_LIMIT,
    rotationOrder: rotationOrder,
    planProgram: planProgram,
    checkManual: checkManual,
    suggestBalanced: suggestBalanced,
    checkCall: checkCall,
    nextCallable: nextCallable,
    suggestReplacement: suggestReplacement,
    refillVacancy: refillVacancy,
    validatePrefs: validatePrefs,
    // รอบ 3 (สัญญา 5f)
    PAIR_TYPES: ['MD', 'WD', 'XD'],
    eligibleForSlot: eligibleForSlot,
    // ยังมีผู้เรียก: recheckBeforeStart (src/server/commands.js), annotateForManual (tests/acceptance/rest.test.js)
    validateLineup: validateLineup,
    recheckBeforeStart: recheckBeforeStart,
    annotateForManual: annotateForManual,
    buildGameRecord: buildGameRecord
  };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = BadmintonMatching;
