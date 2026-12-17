/**
 * ลำดับระดับมือที่เจ้าของก๊วนยืนยัน (C5) — index 0 = เก่งสุด
 * ค่าระดับสำหรับจัดทีม (รอบ 2): P+=12 … BG-=1 — แหล่งเดียวทั้งหน้าเว็บและเซิร์ฟเวอร์
 * ห้ามเรียงตามตัวอักษร ห้ามแทนระดับที่ไม่มีด้วย 0 หรือ BG-
 * ใช้ได้ทั้ง Apps Script (global) และ Node (require)
 */
var BadmintonLevels = (function () {
  var LEVELS = ['P+', 'P', 'P-', 'S+', 'S', 'S-', 'N+', 'N', 'N-', 'BG+', 'BG', 'BG-'];

  function isLevel(code) {
    return LEVELS.indexOf(code) !== -1;
  }

  /** 0 = เก่งสุด, 11 = เริ่มต้น; โยน error ถ้าไม่ใช่ระดับที่รู้จัก */
  function rank(code) {
    var i = LEVELS.indexOf(code);
    if (i === -1) throw new Error('UNKNOWN_LEVEL:' + code);
    return i;
  }

  /** < 0 ถ้า a เก่งกว่า b */
  function compare(a, b) {
    return rank(a) - rank(b);
  }

  /** ค่าระดับรอบ 2: P+ = 12 … BG- = 1 */
  function value(code) {
    return LEVELS.length - rank(code);
  }

  /** ผู้เล่นระดับ code ผ่านขั้นต่ำ min ไหม (min = null/'ANY' = ไม่จำกัด) */
  function meetsMin(code, min) {
    if (min == null || min === 'ANY') return true;
    return value(code) >= value(min);
  }

  /** ผลรวมทีมและผลต่าง: teamA/teamB = [level, level] */
  function teamDelta(teamA, teamB) {
    var a = value(teamA[0]) + value(teamA[1]);
    var b = value(teamB[0]) + value(teamB[1]);
    return { sumA: a, sumB: b, delta: Math.abs(a - b) };
  }

  /** ผลเซตที่แสดงจากผลหลัก: 'A' → 2:0, 'DRAW' → 1:1, 'B' → 0:2 */
  function setScore(result) {
    if (result === 'A') return { a: 2, b: 0, text: '2:0' };
    if (result === 'B') return { a: 0, b: 2, text: '0:2' };
    if (result === 'DRAW') return { a: 1, b: 1, text: '1:1' };
    return null;
  }

  return {
    LEVELS: LEVELS.slice(), isLevel: isLevel, rank: rank, compare: compare,
    value: value, meetsMin: meetsMin, teamDelta: teamDelta, setScore: setScore
  };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = BadmintonLevels;
