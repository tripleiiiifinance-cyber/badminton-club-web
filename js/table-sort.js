/**
 * table-sort.js — เรียงตารางแบบ stable ด้วยค่าตัวเลขจริง แล้วจึงแบ่งหน้า (ข้อกำหนดรอบ 2 หัวข้อ "การเรียงคะแนน")
 * ค่าเท่ากันคงลำดับเดิม; ไม่เปลี่ยนคะแนนหรือกติกาอันดับ
 * ใช้ได้ทั้งเบราว์เซอร์ (global BadmintonTableSort) และ Node (require)
 */
var BadmintonTableSort = (function () {
  /** rows: array, key: ชื่อฟิลด์หรือฟังก์ชัน, dir: 'desc' | 'asc' → array ใหม่ (ไม่แก้ของเดิม) */
  function stableSort(rows, key, dir) {
    var get = typeof key === 'function' ? key : function (r) { return r[key]; };
    var sign = dir === 'asc' ? 1 : -1;
    return rows.map(function (r, i) { return { r: r, i: i, v: get(r) }; }).sort(function (a, b) {
      var av = a.v, bv = b.v;
      if (typeof av === 'number' && typeof bv === 'number') { if (av !== bv) return (av - bv) * sign; }
      else if (av !== bv) {
        if (av == null) return 1; if (bv == null) return -1;
        var c = String(av).localeCompare(String(bv), 'th'); if (c) return c * sign;
      }
      return a.i - b.i; // stable: คงลำดับเดิมเมื่อเท่ากัน
    }).map(function (x) { return x.r; });
  }
  function paginate(rows, page, size) {
    var pages = Math.max(1, Math.ceil(rows.length / size));
    var p = Math.min(Math.max(1, page | 0), pages);
    return { page: p, pages: pages, rows: rows.slice((p - 1) * size, p * size), total: rows.length };
  }
  return { stableSort: stableSort, paginate: paginate };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = BadmintonTableSort;
