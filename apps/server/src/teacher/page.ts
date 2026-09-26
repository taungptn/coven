import { config } from "../config.js";

/**
 * หน้าครู — HTML ก้อนเดียว ไม่มี build step เหมือนหน้า dashboard
 *
 * ห้ามใช้ backtick ในไฟล์นี้ (ทั้งก้อนอยู่ใน String.raw) — ต่อสตริงด้วย + แทน
 *
 * ตัวหน้าเว็บไม่รู้จัก LIFF มากไปกว่าการขอ ID token มาแลกคุกกี้ตอนเปิด
 * ที่เหลือคุยกับ /api/me/* ด้วยคุกกี้ล้วน ๆ วันหน้าถ้าเปลี่ยนวิธียืนยันตัวตน
 * (ลิงก์ลับ, LINE Login เต็มรูปแบบ) แก้แค่ boot() ตัวเดียว ที่เหลือไม่ต้องแตะ
 */
const HTML = String.raw`<!doctype html>
<html lang="th">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="robots" content="noindex, nofollow">
<title>ตรวจสอบแก้ไขรายงาน</title>
<style>
  /* ครีมพาสเทล — วงศ์เดียวกับหน้า dashboard แต่สว่างและอุ่นกว่า
     หน้านี้เปิดบนมือถือกลางแดด พื้นหม่นอ่านยากกว่าพื้นสว่าง
     การ์ดเป็นขาวสนิทบนพื้นครีม ให้รายการลอยขึ้นมาจากพื้นชัด ๆ */
  :root {
    --bg: #fff7ea; --paper: #ffffff; --line: #f2e4d0; --line-soft: #f8efe2;
    --ink: #33261b; --soft: #7b6a57; --faint: #a9977f;
    --brand: #c9600f; --brand-tint: #ffeeda; --accent: #f9871a;
    --honor: #4e9e6a; --other: #5b6ea8; --danger: #c0442c;
  }
  * { box-sizing: border-box; }
  body {
    margin: 0; background: var(--bg); color: var(--ink);
    font: 15px/1.6 -apple-system, "Noto Sans Thai", "Sarabun", sans-serif;
    -webkit-text-size-adjust: 100%;
  }
  #app { max-width: 560px; margin: 0 auto; padding: 16px 16px 40px; }
  input, select, button, textarea { font: inherit; color: inherit; }

  .who { display: flex; align-items: center; justify-content: space-between; gap: 10px; margin-bottom: 12px; }
  .who .who-left { display: flex; align-items: center; gap: 9px; min-width: 0; }
  /* หน้าน้องมุดสังนำหน้าชื่อครู — บอกว่าใครเป็นคนพาหน้านี้มา โดยไม่ต้องมีชื่อระบบ */
  .who img { width: 34px; height: 34px; border-radius: 50%; flex: none; background: var(--bg); border: 1.5px solid var(--accent); }
  .who .name { font-size: 19px; font-weight: 650; }
  .who select { border: 1px solid var(--line); border-radius: 8px; padding: 5px 8px; background: var(--paper); color: var(--brand); font-weight: 600; font-size: 13px; }

  .totals { display: flex; gap: 18px; align-items: baseline; padding: 9px 0; border-top: 1px solid var(--line-soft); border-bottom: 1px solid var(--line-soft); }
  .totals b { font-size: 20px; font-weight: 650; font-variant-numeric: tabular-nums; }
  .totals span { font-size: 11.5px; color: var(--faint); margin-left: 5px; }
  /* ดันปุ่มไปชิดขวาสุดของแถว ซึ่งเป็นขอบเดียวกับช่องเลือกปีที่อยู่บรรทัดบน
     เพราะทั้งสองอยู่ในกรอบ #app เดียวกันที่มี padding เท่ากันสองข้าง */
  .totals .mk { margin-left: auto; border: 1px solid var(--line); background: var(--paper);
    color: var(--brand); font-weight: 600; font-size: 13px; border-radius: 8px;
    padding: 6px 12px; cursor: pointer; white-space: nowrap; align-self: center; }

  .chips { display: flex; gap: 7px; flex-wrap: wrap; margin: 12px 0; }
  .chip { font-size: 12px; padding: 4px 11px; border-radius: 20px; border: 1px solid var(--line); color: var(--soft); background: none; cursor: pointer; }
  .chip.on { background: var(--brand); border-color: var(--brand); color: #fff; font-weight: 500; }

  .rows { display: flex; flex-direction: column; background: var(--paper); border: 1px solid var(--line); border-radius: 14px; padding: 2px 14px; }
  .row { display: grid; grid-template-columns: 3px 1fr auto 9px; gap: 10px; align-items: center; padding: 9px 0; border-top: 1px solid var(--line-soft); background: none; border-left: 0; border-right: 0; border-bottom: 0; text-align: left; width: 100%; cursor: pointer; }
  .row:first-child { border-top: 0; }
  .stripe { width: 3px; height: 30px; border-radius: 2px; background: var(--brand); }
  .stripe.honor { background: var(--honor); }
  .stripe.other { background: var(--other); }
  .row .body { min-width: 0; display: flex; flex-direction: column; }
  .row .title { font-size: 14px; font-weight: 500; line-height: 1.4; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .row .meta { font-size: 11.5px; color: var(--faint); line-height: 1.45; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .row .right { text-align: right; font-size: 11.5px; color: var(--faint); font-variant-numeric: tabular-nums; line-height: 1.45; white-space: nowrap; }
  .row .right b { display: block; font-size: 12.5px; color: var(--soft); font-weight: 500; }
  .row .chevron { color: var(--faint); font-size: 15px; }

  .legend { display: flex; gap: 14px; font-size: 11.5px; color: var(--faint); margin-top: 12px; }
  .legend i { display: inline-block; width: 3px; height: 11px; border-radius: 2px; background: var(--brand); margin-right: 6px; vertical-align: -1px; }
  .legend i.honor { background: var(--honor); }
  .legend i.other { background: var(--other); }

  .pagetitle { font-size: 18px; font-weight: 700; color: var(--ink); margin: 0 0 10px; }
  .back { background: none; border: 0; color: var(--brand); font-weight: 600; padding: 0 0 12px; cursor: pointer; }
  .field { display: flex; flex-direction: column; gap: 6px; margin-bottom: 14px; position: relative; }
  .field label { font-size: 12.5px; color: var(--soft); font-weight: 500; }
  .field .req { color: var(--danger); }
  .field input, .field select { border: 1px solid var(--line); border-radius: 10px; padding: 11px 13px; background: var(--paper); font-size: 15px; width: 100%; }
  .field input:disabled, .field select:disabled { background: var(--line-soft); color: var(--soft); }
  .pair { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; }
  .hint { font-size: 11.5px; color: var(--faint); margin: -8px 0 14px; }
  .byline { font-size: 12.5px; color: var(--soft); background: var(--line-soft); border-radius: 8px; padding: 8px 12px; margin-bottom: 14px; }
  .byline b { color: var(--ink); }

  .suggest { position: absolute; top: 100%; left: 0; right: 0; z-index: 5; background: var(--paper); border: 1px solid var(--line); border-radius: 10px; margin-top: 4px; overflow: hidden; box-shadow: 0 12px 24px -18px rgba(0,0,0,.5); }
  .suggest div { padding: 9px 13px; font-size: 13.5px; border-top: 1px solid var(--line-soft); cursor: pointer; }
  .suggest div:first-child { border-top: 0; }

  .evidence { display: flex; gap: 12px; align-items: center; border: 1px solid var(--line); border-radius: 10px; padding: 10px 12px; }
  .evidence .col { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
  .evidence .fname { font-size: 13px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .evidence a, .evidence label { font-size: 12.5px; color: var(--brand); font-weight: 600; cursor: pointer; text-decoration: none; }
  .evidence input[type=file] { display: none; }

  /* ช่อง "พร้อมด้วย" — ชื่อที่เลือกแล้วกลายเป็นป้ายถอดออกได้ ไม่ใช่ข้อความก้อนเดียว
     เพราะครูไปราชการพร้อมกันทีละหลายคน และพิมพ์ผิดคนเดียวต้องแก้เฉพาะคนนั้น */
  .withwrap { display: flex; flex-wrap: wrap; gap: 6px; align-items: center;
    border: 1px solid var(--line); border-radius: 10px; padding: 7px 9px; background: var(--paper); }
  .withwrap input { border: 0; padding: 4px; flex: 1; min-width: 140px; font-size: 15px; background: none; }
  .withchip { display: inline-flex; align-items: center; gap: 6px; font-size: 13px;
    background: var(--brand-tint); color: var(--ink); border-radius: 20px; padding: 5px 6px 5px 11px; }
  .withchip button { border: 0; background: none; color: var(--soft); font-size: 15px; line-height: 1; cursor: pointer; padding: 0 4px; }
  .actions { display: grid; grid-template-columns: 1fr 1.6fr; gap: 10px; margin-top: 18px; }
  .btn { border-radius: 10px; padding: 13px 10px; text-align: center; font-size: 15px; font-weight: 600; border: 1px solid var(--brand); background: var(--brand); color: #fff; cursor: pointer; }
  .btn.ghost { background: none; color: var(--soft); border-color: var(--line); }
  .btn.quiet { background: none; border-color: transparent; color: var(--danger); font-size: 14px; padding: 8px; width: 100%; margin-top: 6px; }
  .btn:disabled { opacity: .55; }
  .ticks { display: flex; flex-direction: column; gap: 10px; margin-bottom: 14px; }
  .tick { display: flex; align-items: center; gap: 10px; font-size: 15px; cursor: pointer; }
  .tick input { width: 19px; height: 19px; accent-color: var(--brand); }

  .log { display: flex; flex-direction: column; gap: 12px; margin-top: 10px; }
  .log-item { display: grid; grid-template-columns: 9px 1fr; gap: 10px; font-size: 12.5px; }
  .log-item i { width: 7px; height: 7px; border-radius: 50%; background: var(--brand-tint); border: 1.5px solid var(--brand); margin-top: 6px; }
  .log-item .when { color: var(--faint); display: block; }
  .log-item .what { color: var(--soft); }
  .log-item .what b { color: var(--ink); }
  .log-item .what s { color: var(--faint); }

  .admin { display: flex; gap: 8px; align-items: center; background: var(--brand-tint); border: 1px solid #f7d9b4; border-radius: 10px; padding: 8px 10px; margin-bottom: 12px; font-size: 12.5px; color: #8f4a0c; }
  .admin select { flex: 1; min-width: 0; border: 1px solid #f7d9b4; border-radius: 8px; padding: 6px 8px; background: #fff; font-size: 13px; }
  .note { font-size: 12.5px; color: var(--faint); border-top: 1px solid var(--line-soft); padding-top: 12px; margin-top: 18px; }
  .empty { text-align: center; color: var(--faint); padding: 32px 10px; font-size: 14px; background: var(--paper); border: 1px solid var(--line); border-radius: 14px; }
  .empty img { width: 68px; height: 68px; display: block; margin: 0 auto 10px; }
  .err { background: #fdece6; border: 1px solid #f3c9ba; color: var(--danger); border-radius: 10px; padding: 12px 14px; font-size: 14px; margin: 12px 0; }
  .ok { background: #e9f7ee; border: 1px solid var(--honor); color: var(--honor); border-radius: 10px; padding: 10px 14px; font-size: 14px; margin: 12px 0; }
</style>
</head>
<body>
<div id="app"><div class="empty">กำลังเปิด…</div></div>
<script src="https://static.line-scdn.net/liff/edge/2/sdk.js"></script>
<script>
var LIFF_ID = "__LIFF_ID__";
var DEV_LOGIN = __DEV_LOGIN__;

var app = document.getElementById("app");
var state = { me: null, year: null, filter: "all", data: null, viewing: null };

var TH_MONTHS = ["ม.ค.","ก.พ.","มี.ค.","เม.ย.","พ.ค.","มิ.ย.","ก.ค.","ส.ค.","ก.ย.","ต.ค.","พ.ย.","ธ.ค."];

/** ชื่อสั้นของหมวด — มาจาก /api/me ไม่ได้ฝังชื่อไว้ในหน้า */
function typeShort(id) {
  var found = (state.me && state.me.types || []).filter(function (t) { return t.id === id; })[0];
  return found ? found.short : id;
}

function esc(v) {
  return String(v == null ? "" : v).replace(/[&<>"']/g, function (c) {
    return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
  });
}

/* ค.ศ. YYYY-MM-DD -> "24 ก.ค. 69" — ครูอ่านวันที่เป็น พ.ศ. เสมอ */
function thaiShort(iso) {
  if (!iso) return "";
  var p = iso.split("-");
  return Number(p[2]) + " " + TH_MONTHS[Number(p[1]) - 1] + " " + String(Number(p[0]) + 543).slice(2);
}
/* ค.ศ. YYYY-MM-DD -> "24/07/2569" สำหรับช่องที่พิมพ์แก้ได้ */
function thaiInput(iso) {
  if (!iso) return "";
  var p = iso.split("-");
  return p[2] + "/" + p[1] + "/" + (Number(p[0]) + 543);
}
function thaiStamp(value) {
  var d = new Date(value);
  return d.getDate() + " " + TH_MONTHS[d.getMonth()] + " " + (d.getFullYear() + 543) + " " +
    String(d.getHours()).padStart(2, "0") + ":" + String(d.getMinutes()).padStart(2, "0");
}

async function api(path, options) {
  var res = await fetch("/api/me" + path, Object.assign({ credentials: "same-origin" }, options || {}));
  var body = await res.json().catch(function () { return {}; });
  if (!res.ok) throw new Error(body.error || "ระบบขัดข้อง (" + res.status + ")");
  return body;
}

function fatal(message) {
  app.innerHTML = '<div class="err">' + esc(message) + "</div>";
}

/* ── หน้ารายการ ───────────────────────────────── */
function asParam() {
  return state.viewing && state.viewing !== state.me.staffId ? "&as=" + state.viewing : "";
}

async function showList() {
  var data = await api("/records?year=" + state.year + asParam());
  state.data = data;
  var s = data.summary;

  var yearOptions = data.years.map(function (y) {
    return '<option value="' + y + '"' + (y === state.year ? " selected" : "") + ">ปีงบ " + y + "</option>";
  }).join("");

  /* chip กรองหมวด — วาดจากรายชื่อหมวดที่เซิร์ฟเวอร์ส่งมา ไม่ได้เขียนชื่อหมวดไว้ในหน้านี้
     เพิ่มหมวดใหม่ที่ db/record-types.ts แล้ว chip กับคำอธิบายสีขึ้นเองทั้งคู่ */
  var chips = [['<button class="chip' + (state.filter === "all" ? " on" : "") +
    '" data-filter="all">ทั้งหมด ' + s.records + "</button>"]]
    .concat(state.me.types.map(function (t) {
      return '<button class="chip' + (state.filter === t.id ? " on" : "") +
        '" data-filter="' + t.id + '">' + esc(t.short) + " " + (s.byType[t.id] || 0) + "</button>";
    })).join("");

  var shown = data.records.filter(function (r) {
    return state.filter === "all" || r.recordType === state.filter;
  });

  var rows = shown.map(function (r) {
    var right = r.hours ? r.hours + " ชม." : typeShort(r.recordType);
    var meta = [r.organizer, r.isCertificate ? null : "รายงานด้วยภาพกิจกรรม", r.submittedByName ? r.submittedByName + " ส่งให้" : null]
      .filter(Boolean).join(" · ");
    return '<button class="row" data-id="' + r.id + '">' +
      '<span class="stripe ' + esc(r.recordType) + '"></span>' +
      '<span class="body"><span class="title">' + esc(r.title) + "</span>" +
      '<span class="meta">' + esc(meta || "ไม่ได้ระบุหน่วยงาน") + "</span></span>" +
      '<span class="right"><b>' + thaiShort(r.startDate) + "</b>" + esc(right) + "</span>" +
      '<span class="chevron">›</span></button>';
  }).join("");

  var picker = "";
  if (state.me.admin) {
    picker = '<div class="admin"><span>ผู้ดูแล</span><select id="who">' +
      '<option value="">ผลงานของฉัน</option>' +
      state.me.staffList.filter(function (p) { return p.id !== state.me.staffId; }).map(function (p) {
        return '<option value="' + p.id + '"' + (p.id === state.viewing ? " selected" : "") + ">" + esc(p.name) + "</option>";
      }).join("") + "</select></div>";
  }

  app.innerHTML =
    picker +
    '<div class="who"><span class="who-left"><img src="/liff/moodsan.png" alt="">' +
    '<span class="name">' + esc(data.ownerName || state.me.name) + "</span></span>" +
    '<select id="year">' + yearOptions + "</select></div>" +
    /* ไม่มีตัวนับชั่วโมงแล้ว — ชั่วโมงมีความหมายเฉพาะสายอบรม พอรวมทุกหมวด
       เข้าด้วยกันมันเลยไม่ได้บอกอะไรที่ใช้ตัดสินใจได้จริง */
    '<div class="totals"><span><b>' + s.records + '</b><span>รายการ</span></span>' +
    "<span><b>" + (s.byType.honor || 0) + '</b><span>รางวัล</span></span>' +
    '<button class="mk" id="mkdoc">สร้างรายงาน</button></div>' +
    '<div class="chips">' + chips + "</div>" +
    (shown.length ? '<div class="rows">' + rows + "</div>" :
      '<div class="empty"><img src="/liff/moodsan.png" alt="">ยังไม่มีรายการในปีงบนี้<br>ส่งเกียรติบัตรเข้ามาทางแชทได้เลยครับ</div>') +
    '<div class="legend">' + state.me.types.map(function (t) {
      return '<span><i class="' + t.id + '"></i>' + esc(t.short) + "</span>";
    }).join("") + "</div>" +
    /* ไม่มีปุ่มเปิดฟอร์มรายงานที่นี่ — หน้านี้มีหน้าที่เดียวคือตรวจและแก้ของที่มีอยู่แล้ว
       ทางเข้าฟอร์มอยู่ที่ปุ่มบนเมนูลัดทางเดียว (ดู actionFor ใน line/rich-menu.ts)
       สองงานนี้แยกปุ่มกันบนเมนูอยู่แล้ว ใส่ซ้ำตรงนี้มีแต่ทำให้ครูสับสนว่าต่างกันตรงไหน */
    (data.editable ? "" : '<div class="note">ปีงบที่ผ่านไปแล้ว เปิดดูได้อย่างเดียว แก้ไขและลบไม่ได้</div>');

  document.getElementById("mkdoc").onclick = function () {
    showMakeDoc().catch(function (err) { fatal(err.message); });
  };

  if (state.me.admin) {
    document.getElementById("who").onchange = function (e) {
      state.viewing = e.target.value ? Number(e.target.value) : null;
      // ปีของครูอีกคนอาจไม่มีปีที่เลือกไว้ กลับไปตั้งต้นที่ปีปัจจุบันเสมอ
      state.year = state.me.currentYear;
      showList().catch(function (err) { fatal(err.message); });
    };
  }

  document.getElementById("year").onchange = function (e) {
    state.year = Number(e.target.value);
    showList().catch(function (err) { fatal(err.message); });
  };
  Array.prototype.forEach.call(document.querySelectorAll(".chip"), function (b) {
    b.onclick = function () { state.filter = b.dataset.filter; showList(); };
  });
  Array.prototype.forEach.call(document.querySelectorAll(".row"), function (b) {
    /**
     * ต้องมี catch — showEdit เป็น async ถ้าโยนกลางทางแล้วปล่อยลอย
     * หน้าจะค้างอยู่ครึ่ง ๆ โดยไม่มีอะไรบอกครูหรือบอกเราเลยสักอย่าง
     * (เคยเกิดมาแล้ว ปุ่มบันทึกกับปุ่มลบตายเงียบอยู่นาน)
     */
    b.onclick = function () {
      showEdit(b.dataset.id).catch(function (err) { fatal(err.message); });
    };
  });
  window.scrollTo(0, 0);
}

/* ── หน้ารายงานโดยกรอกข้อมูลเอง ────────────────── */

/**
 * ชื่อครูที่ไปราชการด้วยกัน — อยู่นอกฟังก์ชันเพราะป้ายชื่อถูกวาดใหม่ทุกครั้งที่เพิ่มหรือถอด
 * ล้างทุกครั้งที่เปิดหน้า ไม่งั้นรายงานใบถัดไปจะพาชื่อรอบที่แล้วติดไปด้วย
 */
var reportWith = [];

function paintWith() {
  var box = document.getElementById("r_withChips");
  if (!box) return;
  box.innerHTML = reportWith.map(function (name, i) {
    return '<span class="withchip">' + esc(name) +
      '<button type="button" data-rm="' + i + '">×</button></span>';
  }).join("");
  Array.prototype.forEach.call(box.querySelectorAll("button"), function (b) {
    b.onclick = function () {
      reportWith.splice(Number(b.dataset.rm), 1);
      paintWith();
    };
  });
}

function addWith(name) {
  var value = String(name || "").trim();
  if (!value) return;
  // ตัวเองไม่ต้องใส่ ระบบนับให้อยู่แล้ว — และชื่อซ้ำไม่ได้แปลว่าไปสองครั้ง
  if (value === state.me.name || reportWith.indexOf(value) !== -1) return;
  reportWith.push(value);
  paintWith();
}

/**
 * หมวดไปราชการเดินคนละทางกับหมวดอื่น
 *
 * ต้นเรื่องคือ "คำสั่ง" ไม่ใช่กิจกรรมของคนเดียว เลขที่คำสั่งจึงบังคับ มีช่องพร้อมด้วย
 * และไม่มีจำนวนชั่วโมง — ตรงกับฟอร์มฝั่งผู้ดูแล ครูที่เคยเห็นฟอร์มนั้นจะไม่งง
 */
function syncReportFields() {
  var select = document.getElementById("r_kind");
  var picked = state.me.kinds.filter(function (k) {
    return k.id === Number(select.value);
  })[0];
  var isOrder = Boolean(picked && picked.recordType === "other");

  document.getElementById("r_orderBox").style.display = isOrder ? "" : "none";
  document.getElementById("r_withBox").style.display = isOrder ? "" : "none";
  document.getElementById("r_hoursBox").style.display = isOrder ? "none" : "";
  document.getElementById("r_ownerWord").textContent = isOrder ? "ข้าพเจ้า" : "ผู้รายงาน";
  if (isOrder) document.getElementById("r_hours").value = "";
}

/**
 * กรอกเลขที่คำสั่งแล้วเติมรายละเอียดให้เอง
 *
 * นี่คือเหตุผลทั้งหมดที่ช่องพร้อมด้วยคุ้มค่า — ครูไปราชการพร้อมกันห้าคน
 * กรอกเลขคำสั่งครั้งเดียวได้ทั้งเรื่อง สถานที่ วันที่ และรายชื่อคนที่ไปด้วย
 * ถ้าไม่มีตัวนี้ ช่องพร้อมด้วยก็เป็นแค่งานพิมพ์มือที่แย่กว่าเดิม
 */
async function lookupOrder() {
  var info = document.getElementById("r_orderInfo");
  var no = document.getElementById("r_orderNo").value.trim();
  var year = document.getElementById("r_orderYear").value.trim();
  if (!no || !year || !info) return;

  var res;
  try {
    res = await api("/travel-orders/lookup?no=" + encodeURIComponent(no) + "&year=" + encodeURIComponent(year));
  } catch (err) { return; }

  if (!res.found) {
    info.textContent = "ยังไม่มีคำสั่งเลขนี้ในระบบ — กรอกเรื่อง สถานที่ และวันที่เอง แล้วกลุ่มบริหารงานบุคคลจะตรวจให้";
    return;
  }

  var o = res.order;
  info.textContent = "พบคำสั่ง: " + (o.title || "(ยังไม่ได้ใส่เรื่อง)") +
    (o.recordCount ? " · มีรายงานแล้ว " + o.recordCount + " รายการ" : "");

  // เติมเฉพาะช่องที่ยังว่าง ไม่ทับสิ่งที่ครูพิมพ์ไว้เอง
  var fill = function (id, value) {
    var el = document.getElementById(id);
    if (el && !el.value && value) el.value = value;
  };
  fill("r_title", o.title);
  fill("r_venue", o.venue);
  fill("r_org", o.organizer);
  fill("r_start", thaiInput(o.startDate));
  fill("r_end", thaiInput(o.endDate));

  (o.staff || []).forEach(function (person) { addWith(person.name); });
}

function showReport() {
  reportWith = [];

  var kinds = state.me.kinds.map(function (k) {
    return '<option value="' + k.id + '">' + typeShort(k.recordType) + " · " + esc(k.name) + "</option>";
  }).join("");

  app.innerHTML =
    '<button class="back" id="r_back">‹ กลับไปที่รายการ</button>' +
    '<h1 class="pagetitle">รายงานโดยกรอกข้อมูลเอง</h1>' +
    '<div class="note" style="margin:0 0 14px">ผลงานที่ไม่มีเกียรติบัตร — แนบภาพกิจกรรมแล้วกรอกรายละเอียดเองครับ</div>' +
    /* เจ้าของผลงานคือคนที่ล็อกอินอยู่เสมอ ช่องนี้จึงเป็นแค่การยืนยันให้เห็น ไม่ใช่ช่องกรอก
       ภาพกิจกรรมไม่มีชื่อใครพิมพ์อยู่บนนั้น ถ้าเปิดให้ระบุชื่อคนอื่นได้
       ก็คือเปิดให้สร้างผลงานในนามเพื่อนโดยไม่มีอะไรยืนยัน (ฝั่งเซิร์ฟเวอร์ก็ไม่รับค่านี้) */
    '<div class="field"><label><span id="r_ownerWord">ผู้รายงาน</span></label>' +
    '<input id="r_owner" value="' + esc(state.me.name) + '" disabled></div>' +
    '<div class="field"><label><span class="req">*</span> ประเภท</label>' +
    '<select id="r_kind">' + kinds + "</select></div>" +
    '<div class="field" id="r_orderBox" style="display:none">' +
    '<label><span class="req">*</span> คำสั่งไปราชการ</label>' +
    '<div class="pair"><input id="r_orderNo" placeholder="เลขที่ เช่น 112" inputmode="numeric">' +
    '<input id="r_orderYear" placeholder="ปี พ.ศ. เช่น 2569" inputmode="numeric"></div>' +
    '<p class="hint" id="r_orderInfo" style="margin:4px 0 0"></p></div>' +
    '<div class="field" id="r_withBox" style="display:none"><label>พร้อมด้วย</label>' +
    '<div class="withwrap"><span id="r_withChips"></span>' +
    '<input id="r_with" placeholder="พิมพ์ชื่อครูแล้วเลือก"></div>' +
    '<p class="hint" style="margin:6px 0 0">ทุกคนที่เลือกจะได้รายการของตัวเองอัตโนมัติ ไม่ต้องรายงานซ้ำ</p></div>' +
    '<div class="field"><label><span class="req">*</span> เรื่อง</label><input id="r_title"></div>' +
    '<div class="field"><label>หน่วยงานที่จัด</label><input id="r_org"></div>' +
    '<div class="pair"><div class="field"><label><span class="req">*</span> วันที่เริ่ม</label>' +
    '<input id="r_start" placeholder="วว/ดด/ปปปป"></div>' +
    '<div class="field"><label>ถึงวันที่</label><input id="r_end" placeholder="เว้นว่างได้"></div></div>' +
    '<p class="hint">พิมพ์ได้ทั้ง พ.ศ. และ ค.ศ. เช่น 24/07/2569 หรือ 2026-07-24</p>' +
    '<div class="pair"><div class="field"><label>สถานที่</label><input id="r_venue"></div>' +
    '<div class="field" id="r_hoursBox"><label>จำนวนชั่วโมง</label>' +
    '<input id="r_hours" inputmode="numeric"></div></div>' +
    imageField("ภาพหลักฐาน (จำเป็น)", "r_image", null, null, true) +
    imageField("ภาพเพิ่มเติม (ไม่บังคับ)", "r_image2", null, null, true) +
    '<div id="msg"></div>' +
    '<div class="actions"><button class="btn ghost" id="r_cancel">ยกเลิก</button>' +
    '<button class="btn" id="r_save">บันทึก</button></div>';

  document.getElementById("r_back").onclick = function () { showList(); };
  document.getElementById("r_cancel").onclick = function () { showList(); };
  document.getElementById("r_kind").onchange = syncReportFields;
  document.getElementById("r_orderNo").onblur = lookupOrder;
  document.getElementById("r_orderYear").onblur = lookupOrder;

  attachSuggest(document.getElementById("r_title"), "title");
  attachSuggest(document.getElementById("r_org"), "organizer");
  attachSuggest(document.getElementById("r_venue"), "venue");
  attachSuggest(document.getElementById("r_with"), "staff", addWith);

  // เคาะ Enter ก็ขึ้นชื่อถัดไปได้ ไม่ต้องรอเลือกจากรายการ
  document.getElementById("r_with").onkeydown = function (e) {
    if (e.key !== "Enter") return;
    e.preventDefault();
    addWith(e.target.value);
    e.target.value = "";
  };

  // ชื่อไฟล์ที่เลือกแล้ว — ไม่งั้นครูไม่รู้ว่ากดแนบติดหรือยัง
  ["r_image", "r_image2"].forEach(function (id) {
    document.getElementById(id).onchange = function (e) {
      var name = e.target.files[0] ? e.target.files[0].name : "ยังไม่มีภาพ";
      e.target.parentNode.querySelector(".fname").textContent = name;
    };
  });

  syncReportFields();
  document.getElementById("r_save").onclick = function () { saveReport(); };
  window.scrollTo(0, 0);
}

async function saveReport() {
  var button = document.getElementById("r_save");
  var value = function (id) { return document.getElementById(id).value.trim(); };
  var file = document.getElementById("r_image").files[0];
  var extra = document.getElementById("r_image2").files[0];

  if (!value("r_title")) { say("ยังไม่ได้กรอกเรื่องครับ", true); return; }
  if (!value("r_start")) { say("ยังไม่ได้กรอกวันที่เริ่มครับ", true); return; }
  /* ภาพเป็นหลักฐานชิ้นเดียวของรายงานแบบนี้ ต่างจากเกียรติบัตรที่ตัวใบเป็นหลักฐานในตัว */
  if (!file) { say("ต้องแนบภาพหลักฐานด้วยครับ", true); return; }

  button.disabled = true;
  button.textContent = "กำลังบันทึก…";

  try {
    var created = await api("/records", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        kindId: Number(value("r_kind")),
        title: value("r_title"),
        organizer: value("r_org"),
        venue: value("r_venue"),
        startDate: value("r_start"),
        endDate: value("r_end"),
        hours: value("r_hours"),
        orderNo: value("r_orderNo"),
        orderYear: value("r_orderYear"),
        withNames: reportWith
      })
    });

    if (!created.id) throw new Error("บันทึกรายการแล้วแต่หาใบของท่านไม่เจอ แจ้งกลุ่มบริหารงานบุคคลด้วยครับ");

    /* ภาพอัปทีหลัง — รายการถูกบันทึกไปแล้ว ภาพล้มจึงไม่ทำให้ที่กรอกมาหายไปด้วย
       บอกให้ไปแนบที่หน้าแก้ไขแทน ซึ่งเป็นทางที่มีอยู่แล้ว */
    var send = async function (f, slot) {
      var form = new FormData();
      form.append("file", f);
      await api("/records/" + created.id + "/image?slot=" + slot, { method: "POST", body: form });
    };

    try {
      await send(file, "main");
      if (extra) await send(extra, "extra");
    } catch (err) {
      say("บันทึกรายการแล้ว แต่แนบภาพไม่สำเร็จ (" + err.message + ") เปิดรายการนั้นแล้วแนบใหม่ได้ครับ", true);
      button.disabled = false;
      button.textContent = "บันทึก";
      return;
    }

    await showList();
  } catch (err) {
    say(err.message, true);
    button.disabled = false;
    button.textContent = "บันทึก";
  }
}

/* ── หน้าแก้ไข ────────────────────────────────── */
async function showEdit(id) {
  var data = await api("/records/" + id);
  var r = data.record;
  /* มาจากคำสั่งไปราชการ = รายละเอียดงานเป็นของคำสั่ง ครูเปลี่ยนได้เฉพาะภาพ */
  /* ล็อกเฉพาะหมวดอื่นๆ ที่คำสั่งเป็นเจ้าของข้อมูล — หมวดอื่นผูกเลขคำสั่งไว้เพื่ออ้างอิงเท่านั้น */
  var fromOrder = Boolean(r.travelOrderId) && r.recordType === "other";
  var ro = (data.editable && !fromOrder) ? "" : " disabled";
  var canEdit = data.editable && !fromOrder;

  var kinds = state.me.kinds.map(function (k) {
    return '<option value="' + k.id + '"' + (k.id === r.kindId ? " selected" : "") + ">" +
      typeShort(k.recordType) + " · " + esc(k.name) + "</option>";
  }).join("");

  var viewingOther = state.viewing && state.viewing !== state.me.staffId;

  app.innerHTML =
    '<button class="back" id="back">‹ กลับไปที่รายการ</button>' +
    (viewingOther ? '<div class="admin">กำลังแก้ผลงานของ <b>' + esc(state.data.ownerName) + "</b> ในฐานะผู้ดูแล · ประวัติจะบันทึกชื่อท่านเป็นคนแก้</div>" : "") +
    (!fromOrder && r.orderRef ? '<div class="note" style="margin:0 0 12px;border:0;padding:0">อ้างอิงคำสั่งไปราชการที่ ' + esc(r.orderRef) + "</div>" : "") +
    (fromOrder ? '<div class="admin">มาจาก<b>คำสั่งไปราชการที่ ' + esc(r.orderRef) + "</b> · เปลี่ยนได้เฉพาะภาพ ส่วนชื่อเรื่องและวันที่แก้ที่กลุ่มบริหารงานบุคคล</div>" : "") +
    (r.submittedByName ? '<div class="byline">รายงานเข้ามาโดย <b>' + esc(r.submittedByName) + "</b> · " + thaiShort(r.createdAt.slice(0, 10)) + "</div>" : "") +
    (data.editable ? "" : '<div class="note" style="margin-top:0;border:0;padding:0 0 12px">ปีงบ ' + r.fiscalYear + " ผ่านไปแล้ว เปิดดูได้อย่างเดียว</div>") +
    '<div class="field"><label><span class="req">*</span> ประเภท</label><select id="f_kind"' + ro + ">" + kinds + "</select></div>" +
    '<div class="field"><label><span class="req">*</span> เรื่อง</label><input id="f_title" value="' + esc(r.title) + '"' + ro + "></div>" +
    '<div class="field"><label>หน่วยงานที่จัด</label><input id="f_org" value="' + esc(r.organizer || "") + '"' + ro + "></div>" +
    '<div class="pair"><div class="field"><label><span class="req">*</span> วันที่เริ่ม</label><input id="f_start" value="' + thaiInput(r.startDate) + '" placeholder="วว/ดด/ปปปป"' + ro + "></div>" +
    '<div class="field"><label>ถึงวันที่</label><input id="f_end" value="' + thaiInput(r.endDate) + '" placeholder="เว้นว่างได้"' + ro + "></div></div>" +
    '<p class="hint">พิมพ์ได้ทั้ง พ.ศ. และ ค.ศ. เช่น 24/07/2569 หรือ 2026-07-24</p>' +
    '<div class="pair"><div class="field"><label>สถานที่</label><input id="f_venue" value="' + esc(r.venue || "") + '"' + ro + "></div>" +
    '<div class="field"><label>จำนวนชั่วโมง</label><input id="f_hours" inputmode="numeric" value="' + esc(r.hours == null ? "" : r.hours) + '"' + ro + "></div></div>" +
    imageField("ภาพหลักฐาน", "f_image", r.imageFilename, r.driveViewUrl, data.editable) +
    imageField("ภาพเพิ่มเติม (ไม่บังคับ)", "f_image2", r.extraImageFilename, r.extraDriveViewUrl, data.editable) +
    (data.editable ? '<p class="hint" style="margin-top:-6px">เปลี่ยนแล้วภาพเดิมถูกทับ ทั้งในเครื่องและบน Drive</p>' : "") +
    '<div id="msg"></div>' +
    (canEdit ?
      '<div class="actions"><button class="btn ghost" id="cancel">ยกเลิก</button>' +
      '<button class="btn" id="save">บันทึก</button></div>' +
      '<button class="btn quiet" id="del">ลบรายการนี้</button>' : "") +
    '<div class="note">ประวัติการแก้ไข</div>' +
    '<div class="log">' + renderLog(data.edits) + "</div>";

  document.getElementById("back").onclick = function () { showList(); };

  /**
   * ภาพเปลี่ยนได้เสมอที่ปีงบปัจจุบัน แม้รายการจะมาจากคำสั่งไปราชการ
   *
   * เคยพังทั้งหน้าตรงนี้: มาร์กอัปมีแต่ช่อง f_image ไม่มี f_image2 บรรทัดล่างจึง
   * โยน TypeError แล้วบรรทัดที่เหลือของ showEdit ไม่ได้ทำงานเลย — ปุ่มบันทึก
   * ปุ่มลบ และตัวช่วยพิมพ์ทั้งสามช่องไม่ถูกผูก กดแล้วเงียบ ไม่มี error ให้เห็น
   * เพราะ showEdit เป็น async ที่ถูกเรียกลอย ๆ
   */
  if (data.editable) {
    document.getElementById("f_image").onchange = function (e) {
      if (e.target.files[0]) uploadImage(r.id, e.target.files[0], "main");
    };
    document.getElementById("f_image2").onchange = function (e) {
      if (e.target.files[0]) uploadImage(r.id, e.target.files[0], "extra");
    };
  }

  if (!canEdit) { window.scrollTo(0, 0); return; }

  document.getElementById("cancel").onclick = function () { showList(); };
  attachSuggest(document.getElementById("f_org"), "organizer");
  attachSuggest(document.getElementById("f_venue"), "venue");
  attachSuggest(document.getElementById("f_title"), "title");

  document.getElementById("save").onclick = function () { save(r.id); };

  document.getElementById("del").onclick = async function () {
    if (!confirm("ลบรายการ \"" + r.title + "\" ทิ้งใช่ไหมครับ ลบแล้วกู้คืนเองไม่ได้")) return;
    try {
      await api("/records/" + r.id, { method: "DELETE" });
      await showList();
    } catch (err) { say(err.message, true); }
  };

  window.scrollTo(0, 0);
}

function renderLog(edits) {
  if (!edits.length) return '<div class="note" style="border:0;padding:0">ยังไม่มีการแก้ไข</div>';
  return edits.map(function (e) {
    var what;
    if (e.action === "delete") what = "ลบรายการ";
    else if (e.action === "image") what = "เปลี่ยนภาพหลักฐาน <s>" + esc(e.oldValue || "ไม่มี") + "</s> → <b>" + esc(e.newValue) + "</b>";
    else what = esc(e.field) + " <s>" + esc(e.oldValue || "ว่าง") + "</s> → <b>" + esc(e.newValue || "ว่าง") + "</b>";
    return '<div class="log-item"><i></i><span><span class="when">' + thaiStamp(e.createdAt) + " · " + esc(e.byName) +
      '</span><span class="what">' + what + "</span></span></div>";
  }).join("");
}

function say(message, isError) {
  document.getElementById("msg").innerHTML =
    '<div class="' + (isError ? "err" : "ok") + '">' + esc(message) + "</div>";
}

async function save(id) {
  var button = document.getElementById("save");
  var label = button.textContent;
  // ปิดปุ่มพร้อมเปลี่ยนข้อความ — ปิดเฉย ๆ ครูจะไม่รู้ว่าระบบกำลังทำงานอยู่หรือค้าง
  button.disabled = true;
  button.textContent = "กำลังบันทึก…";
  try {
    var result = await api("/records/" + id, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        kindId: Number(document.getElementById("f_kind").value),
        title: document.getElementById("f_title").value.trim(),
        organizer: document.getElementById("f_org").value.trim(),
        venue: document.getElementById("f_venue").value.trim(),
        startDate: document.getElementById("f_start").value.trim(),
        endDate: document.getElementById("f_end").value.trim(),
        hours: document.getElementById("f_hours").value.trim()
      })
    });
    if (result.changed === 0) {
      say("ไม่มีอะไรเปลี่ยนครับ", false);
      button.disabled = false;
      button.textContent = label;
      return;
    }
    await showList();
  } catch (err) {
    say(err.message, true);
    button.disabled = false;
    button.textContent = label;
  }
}

/**
 * ช่องภาพหนึ่งช่อง — ใช้ทั้งภาพหลักและภาพเพิ่มเติม ต่างกันแค่ id กับป้าย
 *
 * ต้องเรียกให้ครบทั้งสองช่องเสมอ เพราะ showEdit ผูก onchange ของทั้ง f_image
 * และ f_image2 — ขาดช่องไหนไปคือ getElementById คืน null แล้วโยนกลางคัน
 * เคยเกิดมาแล้ว (ดูคอมเมนต์ที่จุดผูก handler)
 */
function imageField(label, inputId, filename, viewUrl, editable) {
  return '<div class="field"><label>' + label + '</label><div class="evidence">' +
    '<div class="col"><span class="fname">' + esc(filename || "ยังไม่มีภาพ") + "</span>" +
    "<span>" + (viewUrl ? '<a href="' + esc(viewUrl) + '" target="_blank" rel="noopener">ดูภาพ</a> · ' : "") +
    (editable ? '<label for="' + inputId + '">' + (filename ? "เปลี่ยนภาพ" : "เลือกภาพ") + "</label>" : "") + "</span></div>" +
    '<input type="file" id="' + inputId + '" accept="image/*"></div></div>';
}

async function uploadImage(id, file, slot) {
  say("กำลังส่งภาพ…", false);
  var form = new FormData();
  form.append("file", file);
  try {
    await api("/records/" + id + "/image?slot=" + (slot || "main"), { method: "POST", body: form });
    await showEdit(id);
  } catch (err) { say(err.message, true); }
}

/* พิมพ์ตัวอักษรแรกก็ขึ้นให้เลือกแล้ว — ดึงจากของที่มีอยู่แล้วทั้งโรงเรียน */
function attachSuggest(input, field, onPick) {
  var timer, box;
  function close() { if (box) { box.remove(); box = null; } }

  input.addEventListener("input", function () {
    clearTimeout(timer);
    var q = input.value.trim();
    if (q.length < 1) { close(); return; }
    timer = setTimeout(async function () {
      var list;
      try { list = await api("/suggest?field=" + field + "&q=" + encodeURIComponent(q)); }
      catch (err) { return; }
      close();
      if (!list.length) return;
      box = document.createElement("div");
      box.className = "suggest";
      box.innerHTML = list.map(function (v) { return "<div>" + esc(v) + "</div>"; }).join("");
      Array.prototype.forEach.call(box.children, function (item) {
        item.onmousedown = function () {
          /* ช่องที่สะสมหลายชื่อ (พร้อมด้วย) ไม่ได้เอาค่าไปใส่ในช่อง แต่เอาไปทำป้าย
             แล้วล้างช่องให้พิมพ์คนถัดไปต่อได้ทันที */
          if (onPick) { onPick(item.textContent); input.value = ""; }
          else { input.value = item.textContent; }
          close();
        };
      });
      input.parentNode.appendChild(box);
    }, 250);
  });

  input.addEventListener("blur", function () { setTimeout(close, 150); });
}

/* ── เปิดหน้า ─────────────────────────────────── */
/**
 * บอกเซิร์ฟเวอร์ว่าเปิดหน้าไม่สำเร็จที่ขั้นไหน
 *
 * ครูที่เปิดไม่ได้เห็นแค่ข้อความบนจอ ถ้าติดต่อเขาไม่ได้ก็ไล่สาเหตุไม่ได้เลย
 * ส่งแบบไม่รอผล และห้ามให้การส่งล้มเหลวกลบข้อความจริงที่ครูควรเห็น
 */
function reportBootError(stage, message) {
  try {
    void fetch("/api/me/boot-error", {
      method: "POST",
      credentials: "same-origin",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ stage: stage, message: String(message).slice(0, 300) })
    }).catch(function () {});
  } catch (err) { /* ไม่มีอะไรให้ทำต่อ */ }
}

/**
 * หน้าสร้างรายงานเป็นไฟล์ Word
 *
 * ครูเลือกช่วงเวลา ขอบเขต และหมวด แล้วกดสั่ง — เซิร์ฟเวอร์ตอบกลับทันทีแล้วไป
 * ทำต่อเบื้องหลัง ลิงก์ตามไปหาในแชท ครูปิดหน้านี้ได้เลยไม่ต้องรอ
 *
 * **หมวด "ไปราชการ" ไม่มีให้เลือก** เพราะถูกนับรวมอยู่ในการพัฒนาตนเองแล้ว
 * ตามที่เจ้าของระบบกำหนด — ให้เลือกแยกมีแต่ทำให้ครูสงสัยว่าต้องติ๊กอันไหน
 */
async function showMakeDoc() {
  app.innerHTML = '<p class="muted">กำลังโหลดตัวเลือก…</p>';
  var opt = await api("/report-options");

  var yearOptions = opt.years.map(function (y) {
    return '<option value="' + y + '"' + (y === opt.current.fiscalYear ? " selected" : "") + ">พ.ศ. " + y + "</option>";
  }).join("");

  /**
   * ป้ายช่วงเวลาบอกปีตรง ๆ ไม่ให้ครูเดาเอง
   *
   * ปีงบประมาณ 2569 เริ่ม ต.ค. 2568 ครึ่งแรกจึงคร่อมปี พ.ศ. — เขียนว่า
   * "ตุลาคม – มีนาคมปีถัดไป" คู่กับช่อง "พ.ศ. 2569" แล้วอ่านได้ว่า ต.ค. 2569
   * ซึ่งตรงข้ามกับที่ระบบทำจริง แล้วครูจะได้รายงานผิดช่วงโดยไม่มีอะไรฟ้อง
   */
  function halfLabels(year) {
    var before = year - 1;
    return [
      ["all", "ทั้งปีงบประมาณ (ต.ค. " + before + " – ก.ย. " + year + ")"],
      ["h1", "ครึ่งแรก ต.ค. " + before + " – มี.ค. " + year],
      ["h2", "ครึ่งหลัง เม.ย. – ก.ย. " + year]
    ];
  }

  function paintHalf(year, keep) {
    document.getElementById("half").innerHTML = halfLabels(year).map(function (pair) {
      return '<option value="' + pair[0] + '"' + (pair[0] === keep ? " selected" : "") + ">" + esc(pair[1]) + "</option>";
    }).join("");
  }

  function optionsOf(list, selected) {
    return list.map(function (item) {
      return '<option value="' + item.id + '"' + (item.id === selected ? " selected" : "") + ">" + esc(item.name) + "</option>";
    }).join("");
  }

  app.innerHTML =
    '<button class="back" id="back">‹ กลับ</button>' +
    "<h2>สร้างรายงานเป็นไฟล์ Word</h2>" +
    '<div class="field"><label>ปีงบประมาณ</label><select id="year">' + yearOptions + "</select></div>" +
    '<div class="field"><label>ช่วงเวลา</label><select id="half"></select></div>' +
    '<div class="field"><label>สร้างรายงานของ</label><select id="scope">' +
    '<option value="school">ทั้งโรงเรียน</option>' +
    '<option value="subjectGroup">ทั้งกลุ่มสาระ</option>' +
    '<option value="staff">เลือกชื่อครู</option>' +
    "</select></div>" +
    '<div class="field" id="pickWrap" style="display:none"><label id="pickLabel">เลือก</label>' +
    '<select id="pick"></select></div>' +
    '<div class="ticks">' +
    '<label class="tick"><input type="checkbox" id="s_dev" checked>รายงานการพัฒนาตนเอง</label>' +
    '<label class="tick"><input type="checkbox" id="s_honor" checked>รางวัล และการได้รับการยกย่องเชิดชูเกียรติ</label>' +
    "</div>" +
    '<div id="msg"></div>' +
    '<button class="btn" id="make" style="width:100%">สร้างรายงาน</button>';

  /* ปีมาก่อนช่วงเวลาในหน้าจอ เพราะช่วงเวลาอ่านไม่รู้เรื่องถ้ายังไม่รู้ว่าปีไหน */
  var yearSelect = document.getElementById("year");
  paintHalf(Number(yearSelect.value), "all");
  yearSelect.onchange = function () {
    paintHalf(Number(yearSelect.value), document.getElementById("half").value);
  };

  var scope = document.getElementById("scope");
  var pickWrap = document.getElementById("pickWrap");
  var pick = document.getElementById("pick");

  /* ช่องที่สองเปลี่ยนตามช่องแรก — ทั้งโรงเรียนไม่ต้องเลือกอะไรต่อ */
  function syncPick() {
    if (scope.value === "school") {
      pickWrap.style.display = "none";
      return;
    }
    pickWrap.style.display = "";
    if (scope.value === "subjectGroup") {
      document.getElementById("pickLabel").textContent = "กลุ่มสาระ";
      pick.innerHTML = optionsOf(opt.subjectGroups, null);
    } else {
      document.getElementById("pickLabel").textContent = "ชื่อครู";
      pick.innerHTML = optionsOf(opt.staff, opt.me);
    }
  }
  scope.onchange = syncPick;
  syncPick();

  document.getElementById("back").onclick = function () {
    showList().catch(function (err) { fatal(err.message); });
  };

  document.getElementById("make").onclick = async function () {
    var sections = [];
    if (document.getElementById("s_dev").checked) sections.push("development");
    if (document.getElementById("s_honor").checked) sections.push("honor");
    if (sections.length === 0) {
      say("ติ๊กอย่างน้อยหนึ่งหมวดก่อนครับ", true);
      return;
    }

    var button = document.getElementById("make");
    button.disabled = true;
    button.textContent = "กำลังสั่ง…";
    try {
      await api("/report", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          fiscalYear: Number(document.getElementById("year").value),
          half: document.getElementById("half").value,
          scopeKind: scope.value,
          scopeId: scope.value === "school" ? undefined : Number(pick.value),
          sections: sections
        })
      });
      /**
       * ปิดหน้าทิ้งเลย แล้วให้เซิร์ฟเวอร์ตอบรับในแชทแทน
       *
       * ครูกลับไปอยู่ที่หน้าแชทซึ่งมีข้อความ "กำลังสร้าง รอสักครู่" รออยู่แล้ว
       * จึงรู้ว่าคำสั่งถึงแล้วโดยไม่ต้องค้างหน้านี้ไว้ — และไม่มีปุ่มให้กดซ้ำด้วย
       *
       * liff.closeWindow มีเฉพาะตอนเปิดในแอปไลน์จริง ทางเข้าแบบ dev บนเครื่อง
       * ไม่มี จึงถอยไปแสดงข้อความในหน้าแทน ไม่ใช่พังทั้งปุ่ม
       */
      if (typeof liff !== "undefined" && liff.closeWindow) {
        liff.closeWindow();
        return;
      }
      say("รับคำสั่งแล้วครับ ระบบจะส่งลิงก์ไปให้ในแชทเมื่อเสร็จ");
      button.textContent = "สั่งสร้างอีกครั้ง";
    } catch (err) {
      say(err.message, true);
      button.textContent = "สร้างรายงาน";
    }
    button.disabled = false;
  };
}

async function boot() {
  var stage = "เริ่มต้น";
  try {
    /* ตั้ง TEACHER_DEV_STAFF_ID ไว้ = ตั้งใจเปิดบนเครื่องตัวเอง ใช้ทางนี้ก่อนเสมอ
       ไม่งั้นพอ .env มี LIFF_ID แล้วหน้าจะพยายามเด้งไป LINE Login ทั้งที่เปิดจาก localhost */
    if (DEV_LOGIN) {
      stage = "เข้าแบบ dev";
      await api("/session/dev", { method: "POST" });
    } else if (LIFF_ID) {
      stage = "liff.init";
      await liff.init({ liffId: LIFF_ID });
      if (!liff.isLoggedIn()) { liff.login(); return; }
      stage = "ขอ ID token";
      var idToken = liff.getIDToken();
      if (!idToken) throw new Error("ขอ ID token จาก LINE ไม่ได้ ลองปิดหน้านี้แล้วเปิดใหม่ครับ");
      stage = "แลกเซสชัน";
      await api("/session", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ idToken: idToken })
      });
    } else {
      throw new Error("ยังไม่ได้ตั้งค่า LIFF — เปิดหน้านี้ได้จากในแอป LINE เท่านั้น");
    }

    stage = "โหลดข้อมูลตัวเอง";
    state.me = await api("");
    state.year = state.me.currentYear;

    /**
     * ปุ่ม "รายงานโดยใช้รูปกิจกรรม" บนเมนูลัดเปิดหน้านี้พร้อม ?view=report
     *
     * ใช้หน้าเดิมแล้วแยกด้วยพารามิเตอร์ ไม่ทำ path ใหม่ — ที่อยู่ของหน้า LIFF
     * ต้องตรงกับที่ตั้งไว้ใน console ของ LINE ซึ่งโค้ดเปลี่ยนให้เองไม่ได้
     * (ดูคำเตือนใน teacher/routes.ts) เพิ่ม path เมื่อไหร่ก็ต้องไปตั้งฝั่งนั้นด้วยทุกครั้ง
     */
    var view = new URLSearchParams(location.search).get("view");
    if (view === "makedoc") {
      await showMakeDoc();
      return;
    }
    if (view === "report") {
      // ไม่วาดหน้ารายการก่อน — ครูจะเห็นรายการแวบหนึ่งแล้วโดนทับด้วยฟอร์ม
      // ปุ่มย้อนกลับในฟอร์มเรียก showList เองอยู่แล้ว ซึ่งดึงข้อมูลสดตอนนั้น
      showReport();
      return;
    }

    await showList();
  } catch (err) {
    reportBootError(stage, err && err.message ? err.message : err);
    fatal(err.message);
  }
}

boot();
</script>
</body>
</html>`;

/** ใส่ค่าที่หน้าเว็บต้องรู้ตอนเปิด — id ของ LIFF app และมีทางเข้าแบบ dev ไหม */
export function teacherHtml(): string {
  return HTML.replace("__LIFF_ID__", config.teacher.liffId ?? "").replace(
    "__DEV_LOGIN__",
    config.teacher.devStaffId === undefined ? "false" : "true",
  );
}
