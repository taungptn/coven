/**
 * หน้า dashboard — HTML ก้อนเดียว ไม่มี build step ไม่มี dependency
 *
 * ทุกอย่างในหน้านี้คุยกับ JSON API ที่ admin/api.ts เท่านั้น ไม่มีตรรกะธุรกิจ
 * อยู่ในนี้เลย — วันหน้าอยากเปลี่ยนเป็น Next.js หรือทำหน้าสำหรับครูแก้ของตัวเอง
 * ก็เขียนหน้าใหม่มาเรียก API ชุดเดิม ทิ้งไฟล์นี้ได้โดยไม่กระทบอะไร
 */
export const ADMIN_HTML = String.raw`<!doctype html>
<html lang="th">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Coven — ผู้ดูแลระบบ</title>
<style>
  /* พื้นงาช้างอุ่น ๆ ตัวหนังสือน้ำตาลเข้ม — สีเน้นเป็นส้มของน้องมุดสัง (#f9871a)
     ส้มใช้เฉพาะของที่กดได้และตัวเลขที่ต้องสะดุดตา ไม่เอามาถมพื้นใหญ่ */
  :root {
    --bg: #f3efe6; --card: #fffdf9; --line: #e4ded1; --ink: #2a251e;
    --muted: #6f675b; --brand: #c9600f; --accent: #f9871a;
    --danger: #b3402c; --ok: #3f7a4e;
    /* ความสูงของ header ที่ sticky — ของอื่นที่ sticky ต้องเว้นระยะนี้ */
    --headh: 56px;
  }
  * { box-sizing: border-box; }
  body { margin: 0; background: var(--bg); color: var(--ink);
    font: 15px/1.6 -apple-system, "Noto Sans Thai", "Sarabun", sans-serif; }
  header { background: var(--card); border-bottom: 1px solid var(--line);
    padding: 12px 20px; display: flex; gap: 16px; align-items: center;
    position: sticky; top: 0; z-index: 10; flex-wrap: wrap; }
  header h1 { font-size: 17px; margin: 0; font-weight: 650; }
  nav { display: flex; gap: 4px; margin-left: auto; flex-wrap: wrap; }
  nav button { background: none; border: 0; padding: 7px 14px; border-radius: 7px;
    cursor: pointer; font: inherit; color: var(--muted); }
  nav button.on { background: var(--brand); color: #fff; }
  main { padding: 20px; max-width: 1400px; margin: 0 auto; }
  .cards { display: flex; gap: 12px; flex-wrap: wrap; margin-bottom: 18px; }
  .card { background: var(--card); border: 1px solid var(--line); border-radius: 10px;
    padding: 12px 18px; min-width: 140px; }
  .card b { display: block; font-size: 24px; font-weight: 650; }
  .card span { color: var(--muted); font-size: 13px; }
  .bar { display: flex; gap: 8px; margin-bottom: 12px; flex-wrap: wrap; align-items: center; }
  input, select, textarea, button { font: inherit; }
  input, select, textarea { padding: 7px 10px; border: 1px solid var(--line);
    border-radius: 7px; background: var(--card); color: inherit; }
  textarea { width: 100%; min-height: 110px; resize: vertical; font-size: 14px; }
  .btn { background: var(--brand); color: #fff; border: 0; padding: 8px 14px;
    border-radius: 7px; cursor: pointer; }
  .btn.ghost { background: none; color: var(--muted); border: 1px solid var(--line); }
  .btn.danger { background: var(--danger); }
  .btn.sm { padding: 4px 10px; font-size: 13px; }
  table { width: 100%; border-collapse: collapse; background: var(--card);
    border: 1px solid var(--line); border-radius: 10px; overflow: hidden; }
  th, td { padding: 9px 12px; text-align: left; border-bottom: 1px solid var(--line);
    vertical-align: top; font-size: 14px; }
  th { background: #faf7f0; font-weight: 600; color: var(--muted); font-size: 13px;
    white-space: nowrap; }
  tr:last-child td { border-bottom: 0; }
  .muted { color: var(--muted); font-size: 13px; }
  .pill { display: inline-block; padding: 1px 8px; border-radius: 20px;
    font-size: 12px; background: #efeade; color: var(--muted); white-space: nowrap; }
  /* คลาสของป้ายหมวดตั้งชื่อตาม id ของหมวดตรง ๆ (ดู db/record-types.ts) */
  .pill.development { background: #fbebd9; color: #a8500c; }
  .pill.honor { background: #e4eee1; color: #35663f; }
  .pill.other { background: #e7e9f0; color: #445179; }
  .namechip { display: inline-flex; align-items: center; gap: 6px; background: #efeade;
    border-radius: 20px; padding: 3px 6px 3px 12px; font-size: 13px; margin: 0 6px 6px 0; }
  .namechip button { border: 0; background: #ded5c2; color: #6f675b; border-radius: 50%;
    width: 18px; height: 18px; line-height: 1; cursor: pointer; padding: 0; font-size: 13px; }
  .chipsinput { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; min-height: 40px;
    border: 1px solid var(--line); border-radius: 7px; padding: 5px 8px; background: var(--card); }
  .chipsinput .acwrap { flex: 1; min-width: 160px; }
  .chipsinput input { border: 0; outline: none; width: 100%; padding: 3px 2px; background: transparent; }
  .orderbox { border: 1px solid var(--line); border-radius: 8px; padding: 10px 12px; margin-bottom: 12px; background: #fffdf9; }
  .orderbox label { display: block; font-size: 13px; color: var(--muted); margin-bottom: 6px; }
  .orderline { display: flex; align-items: center; gap: 8px; font-size: 15px; }
  .orderline input { text-align: center; }
  .orderline #fOrderNo { width: 76px; }
  .orderline #fOrderYear { width: 92px; }
  .warn { color: #8f4a0c; }
  .pill.ok { background: #e4eee1; color: var(--ok); }
  .pill.off { background: #f8e4df; color: var(--danger); }
  .wrap { overflow-x: auto; }
  dialog { border: 0; border-radius: 12px; padding: 22px; max-width: 560px; width: 92%;
    box-shadow: 0 12px 40px rgba(0,0,0,.18); }
  dialog::backdrop { background: rgba(0,0,0,.35); }
  /* ปุ่มปิดมุมบนขวา — อยู่นอก form จึงไม่ถูกล้างตอนหน้าต่างวาดเนื้อหาใหม่ */
  dialog { position: relative; }
  #dlgX { position: absolute; top: 10px; right: 12px; border: 0; background: none;
    font-size: 22px; line-height: 1; color: var(--muted); cursor: pointer; padding: 4px 8px;
    border-radius: 6px; }
  #dlgX:hover { background: #efeade; color: var(--ink); }
  .field { margin-bottom: 12px; }
  .field label { display: block; font-size: 13px; color: var(--muted); margin-bottom: 4px; }
  /* ช่องบังคับกรอก — ดอกจันกับคำว่าจำเป็นสีแดง ให้เห็นก่อนกดบันทึกแล้วโดนปฏิเสธ */
  .req { color: var(--danger); font-weight: 700; }
  .reqnote { color: var(--danger); font-size: 12px; font-weight: 500; }
  .field input, .field select { width: 100%; }
  .row2 { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
  /* ── หน้าตั้งค่าเอเจ้นท์ ────────────────────────────────── */
  .aglist { display: grid; grid-template-columns: repeat(auto-fill, minmax(320px, 1fr)); gap: 12px; }
  .agcard { display: grid; grid-template-columns: 44px 1fr; gap: 12px; text-align: left;
    background: var(--card); border: 1px solid var(--line); border-radius: 10px;
    padding: 14px; cursor: pointer; font: inherit; color: inherit; align-items: start; }
  .agcard:hover { border-color: var(--brand); }
  .agcard .pic, .aghead .pic { width: 44px; height: 44px; border-radius: 12px; background: #efe6d6;
    display: flex; align-items: center; justify-content: center; overflow: hidden; font-weight: 650; }
  .agcard .pic img, .aghead .pic img { width: 40px; height: 40px; object-fit: contain; }
  .agid-pic .pic { width: 84px; height: 84px; border-radius: 18px; background: #efe6d6;
    display: flex; align-items: center; justify-content: center; overflow: hidden; font-weight: 650; }
  .agid-pic .pic img { width: 76px; height: 76px; object-fit: contain; }
  .agtags { display: flex; flex-wrap: wrap; gap: 5px; margin-top: 7px; }
  .aghead { display: grid; grid-template-columns: 44px 1fr auto; gap: 12px; align-items: center;
    margin-bottom: 14px; }
  .aghead b { font-size: 18px; }
  /*
   * แท็บติดขอบบนตอนเลื่อน — เนื้อบางแท็บยาวมาก ไม่งั้นต้องเลื่อนกลับขึ้นไปทุกครั้งที่จะสลับ
   *
   * top ต้องเท่ากับความสูงของ header ที่ sticky อยู่แล้ว (ไม่ใช่ 0) ไม่งั้นแถบแท็บ
   * จะเลื่อนไปซ่อนอยู่ใต้ header แล้วหายไปเลย ซึ่งแย่กว่าตอนที่ยังไม่ได้ทำ sticky
   */
  .agtabs { display: flex; gap: 4px; flex-wrap: wrap; border-bottom: 1px solid var(--line);
    margin-bottom: 14px; position: sticky; top: var(--headh); z-index: 5;
    background: var(--bg); padding-top: 6px; }
  .agtab { background: none; border: 0; border-bottom: 2px solid transparent; padding: 9px 14px;
    cursor: pointer; font: inherit; color: var(--muted); border-radius: 8px 8px 0 0; }
  .agtab:hover { background: #f3ece0; color: var(--ink); }
  .agtab.on { color: var(--ink); border-bottom-color: var(--brand); font-weight: 600; }
  /* ตัวเลขบนแท็บความจำ = มีของรอตรวจ ไม่งั้นไม่มีทางรู้จนกว่าจะเผลอเปิดเข้าไปเจอ */
  .agdot { background: var(--brand); color: #fff; border-radius: 999px; font-size: 11px;
    font-weight: 700; padding: 1px 6px; margin-left: 4px; vertical-align: 1px; }
  /* แท็บตัวตน: รูปอยู่ข้างช่องกรอก ไม่ใช่การ์ดของตัวเองทั้งใบ */
  .agid { display: grid; grid-template-columns: 96px 1fr; gap: 16px; align-items: start; }
  .agid-pic { text-align: center; }
  .agid-pic .pic { margin: 0 auto 6px; }
  .agid-pic .muted { font-size: 11px; line-height: 1.4; word-break: break-all; }
  /* ปุ่มที่ลบล้างงานทั้งตัว — แยกกล่อง แยกสี และอยู่ท้ายสุดของแท็บ */
  .agdanger { display: flex; gap: 12px; align-items: center; margin-top: 18px;
    padding: 13px 15px; border: 1px solid #e6cfc6; border-radius: 10px; background: #fdf6f3; }
  /* คำเตือนค่าที่ขัดกันเอง — ของพวกนี้ไม่มี error ให้เห็นตอนทำงานจริง */
  .agwarn { margin-bottom: 14px; }
  .agwarn > div { padding: 8px 12px; border-radius: 8px; font-size: 13px; margin-bottom: 6px; }
  .agwarn .w { background: #f8e4df; color: #8a3520; }
  .agwarn .i { background: #f2efe6; color: var(--muted); }
  .agbase { font-size: 12px; color: var(--muted); background: #faf7f0; border-radius: 7px;
    padding: 6px 9px; margin: -6px 0 12px; white-space: pre-wrap; }
  .agtool { display: grid; grid-template-columns: 18px 1fr; gap: 10px; align-items: start;
    padding: 8px 0; border-bottom: 1px dashed var(--line); cursor: pointer; }
  .agtool:last-of-type { border-bottom: 0; }
  .agtool input { width: 16px; height: 16px; margin-top: 3px; }
  /* ชื่องานกับชื่อหน่วยงานยาวมาก — "งานศิลปหัตถกรรมนักเรียน ครั้งที่ ๗๒ ระดับชาติ"
     ช่องแคบทำให้เห็นทีละไม่กี่คำ ซึ่งใช้ตัดสินไม่ได้เลยว่าสองรายการนี้ซ้ำกันไหม
     อันเป็นงานหลักของหน้านี้ */
  .taxtable td:first-child { width: 68%; }
  .taxtable .taxname { flex: 1 1 200px; min-width: 160px; }
  /* ชื่อเป็นตัวหนังสือ ไม่ใช่ช่องกรอก — แก้ในหน้าต่างแทน จะได้แก้วันที่กับแท็กพร้อมกัน */
  .taxlabel { flex: 1; min-width: 0; }
  .taxtable .taxlabel[data-open] { cursor: pointer; }
  .taxtable .taxlabel[data-open]:hover { color: var(--brand); }
  .taxtagtext { color: var(--brand); font-size: 12px; white-space: nowrap; }
  .taxmeta { font-size: 12px; color: var(--muted); margin: 2px 0 0 20px; }
  .taxdivider td { background: #f6f1e7; font-size: 12.5px; color: var(--muted);
    font-weight: 600; padding: 8px 12px; }
  .taxdlg { border: 0; border-radius: 14px; padding: 20px; width: min(520px, 92vw);
    background: var(--card); color: var(--ink); box-shadow: 0 12px 40px rgba(0,0,0,.2); }
  .taxdlg::backdrop { background: rgba(42,37,30,.45); }
  .taxdlg h2 { margin: 0 0 14px; font-size: 17px; }
  /* แท็กสั้น ๆ ต่อท้ายชื่อ ไม่ใช่ช่องเต็มบรรทัดข้างล่าง — มันเป็นของประกอบ
     ไม่ใช่ของหลัก และการกินทั้งบรรทัดทำให้ตารางยาวขึ้นเท่าตัวโดยไม่ได้อะไร */

  /* แถวงานที่กางอยู่ = กล่องพ่อ — ทาสีและขีดแถบซ้ายให้เห็นว่ารายการข้างล่าง
     เป็นของแถวนี้ ไม่ใช่แถวถัดไป ซึ่งเป็นความสับสนที่เกิดทันทีเมื่อตารางยาว */
  .taxtable tr.open > td { background: #fdf3e8; border-bottom: 0; }
  .taxtable tr.open > td:first-child { box-shadow: inset 3px 0 0 var(--brand); }
  /* ลูกศรกับชื่ออยู่บรรทัดเดียวกัน — ช่องชื่อกว้างเต็มแถว ถ้าปล่อยลอยไว้
     ลูกศรจะไปอยู่บรรทัดบนเหมือนตัวอักษรหลงมา */
  .taxhead { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
  .taxcaret { color: var(--brand); font-weight: 700; font-size: 17px; line-height: 1;
    width: 14px; flex: 0 0 auto; text-align: center; cursor: pointer; user-select: none; }
  /* ชื่องานกดได้เอง ไม่ต้องมีปุ่มแยก — แต่ยังพิมพ์แก้ได้เหมือนเดิม */
  .taxtable .taxname.clickable { cursor: text; }
  .taxtable .taxname.clickable:hover { border-color: var(--brand); }

  /* กล่องลูก — พื้นเข้มกว่า เยื้องเข้ามา และมีแถบซ้ายต่อจากกล่องพ่อ */
  .taxsub > td { background: var(--bg); font-size: 13px;
    padding: 10px 12px 14px 26px; box-shadow: inset 3px 0 0 var(--brand); }
  .taxrows { display: flex; flex-direction: column; gap: 6px; }
  .taxrow { display: flex; gap: 8px; align-items: center; flex-wrap: wrap;
    background: var(--card); border: 1px solid var(--line); border-radius: 8px;
    padding: 7px 9px; }
  .taxrow .taxtitle { flex: 1; min-width: 220px; }
  .taxrow .muted { white-space: nowrap; font-size: 12.5px; }
  .agcost { background: #faf7f0; border-radius: 8px; padding: 10px 12px; font-size: 13px;
    color: var(--muted); margin-top: 12px; }
  .agver, .agnote { display: flex; gap: 10px; align-items: flex-start; padding: 9px 0;
    border-bottom: 1px dashed var(--line); }
  .agver:last-child, .agnote:last-child { border-bottom: 0; }
  .agnote.off { opacity: .5; }
  .agnote .grow, .agver .grow { flex: 1; min-width: 0; }
  /* ช่องแก้สกิลยาวเต็มจอ — ไฟล์สกิลเป็นพันบรรทัด ช่องเตี้ยทำให้ต้องเลื่อนตลอดเวลา */
  textarea.tall { min-height: max(360px, 60vh);
    font-family: ui-monospace, "SF Mono", Menlo, monospace;
    font-size: 13px; line-height: 1.6; }
  .promptbox { max-width: 760px; }
  .promptbox h3 { margin: 0 0 2px; }
  .promptpart { margin-top: 14px; }
  .promptpart pre { white-space: pre-wrap; word-break: break-word; background: #faf7f0;
    border-radius: 8px; padding: 10px 12px; font-size: 12.5px; line-height: 1.6;
    margin: 6px 0 0; max-height: 42vh; overflow: auto; }
  .agdiff { margin-top: 12px; }
  .agdiff pre { white-space: pre-wrap; word-break: break-word; background: #faf7f0;
    border-radius: 8px; padding: 10px 12px; font-size: 13px; margin: 4px 0 12px;
    max-height: 320px; overflow: auto; }
  .tpl { background: var(--card); border: 1px solid var(--line); border-radius: 10px;
    padding: 14px 16px; margin-bottom: 12px; }
  .tpl h3 { margin: 0 0 2px; font-size: 15px; }
  /* ข้อความที่ปิดอยู่ต้องดูออกตั้งแต่กวาดตา ไม่ใช่ต้องอ่านป้ายทีละอัน */
  .tpl.off { opacity: .62; border-style: dashed; }
  .pill.off { background: var(--danger); color: #fff; }
  /* แฮชแท็กเป็นแคปซูลสี — สีมาจากชื่อแท็ก แท็กเดียวกันจึงได้สีเดิมทุกที่ */
  .tag { display: inline-flex; align-items: center; gap: 5px; padding: 3px 11px;
    border-radius: 20px; font-size: 13px; border: 0; font: inherit; line-height: 1.5; }
  .tag.click { cursor: pointer; user-select: none; }
  .tag small { opacity: .65; font-size: 11px; }
  .tag.sm { padding: 2px 9px; font-size: 12px; }
  .tagbox { display: flex; flex-wrap: wrap; gap: 6px; min-height: 34px;
    padding: 6px 8px; border: 1px solid var(--line); border-radius: 8px;
    background: var(--card); align-items: center; }
  .tagrow { display: flex; flex-wrap: wrap; gap: 7px; }
  .tagedit { display: inline-flex; gap: 5px; align-items: center; }
  .tagedit input { padding: 3px 8px; font-size: 13px; width: 150px; }
  /* งานหนึ่งกล่อง ชื่อรายการเป็นลูกอยู่ข้างใน */
  .evt { border: 1px solid var(--line); border-radius: 9px; margin-bottom: 10px; }
  .evt > .head { padding: 10px 13px; display: flex; gap: 10px; align-items: center;
    flex-wrap: wrap; }
  .evt > .kids { border-top: 1px solid var(--line); background: #fafbfc;
    padding: 6px 13px 10px 26px; }
  .kid { display: flex; gap: 10px; align-items: center; padding: 4px 0;
    border-bottom: 1px dashed var(--line); }
  .kid:last-child { border-bottom: 0; }
  .kid .grow, .evt .grow { flex: 1; min-width: 0; }
  .rowbtns { display: flex; gap: 6px; flex-shrink: 0; }
  /* ตารางรายงาน: กว้างคงที่ต่อคอลัมน์ ให้ครบทุกคอลัมน์ในจอโดยไม่ต้องเลื่อนแนวนอน */
  table.records { table-layout: fixed; }
  table.records td { word-break: break-word; }
  td.who { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  td.orgs .pill { display: block; width: fit-content; max-width: 100%;
    margin-bottom: 3px; overflow: hidden; text-overflow: ellipsis; }
  td.when { white-space: nowrap; }
  td.when div + div { color: var(--muted); font-size: 13px; }
  td.file { text-align: center; font-size: 17px; }
  td.file a { text-decoration: none; }
  td.acts { white-space: nowrap; display: flex; gap: 8px; align-items: center; }
  td.acts .btn { flex: 0 0 auto; }
  /* ปุ่มลบเป็นอีโมจิล้วน ไม่มีกรอบปุ่ม — ลดน้ำหนักสายตาของปุ่มที่กดผิดแล้วเสียหาย */
  .del { cursor: pointer; font-size: 15px; line-height: 1; user-select: none;
    opacity: .75; }
  .del:hover { opacity: 1; }
  @media (max-width: 1100px) {
    table.records colgroup col:first-child { width: 150px; }
  }
  /* มือถือ: ตารางคอลัมน์คงที่บีบจนตัวหนังสือเรียงลงแนวตั้งอ่านไม่ออก
     เปลี่ยนเป็นการ์ดต่อหนึ่งรายการแทน โดยไม่แตะโครงตารางของจอใหญ่ */
  @media (max-width: 700px) {
    table.records, table.records tbody, table.records tr, table.records td { display: block; }
    table.records { table-layout: auto; border: 0; background: none; }
    table.records thead, table.records colgroup { display: none; }
    table.records tr { background: var(--card); border: 1px solid var(--line);
      border-radius: 10px; margin-bottom: 10px; padding: 5px 0; }
    table.records td { border-bottom: 0; padding: 5px 12px; display: grid;
      grid-template-columns: 72px minmax(0, 1fr); gap: 8px; align-items: start;
      word-break: normal; overflow-wrap: anywhere; }
    table.records td::before { content: attr(data-label); color: var(--muted);
      font-size: 12px; line-height: 1.7; }
    table.records td.who { white-space: normal; overflow: visible; }
    table.records td.file { text-align: left; }
    table.records td.orgs .pill { display: inline-block; margin: 0 4px 3px 0; }
    table.records td.acts { display: flex; justify-content: flex-end; gap: 10px;
      padding: 7px 12px 3px; }
    table.records td.acts::before { content: none; }
  }
  .bulkrow { display: flex; gap: 10px; align-items: center; padding: 7px 0;
    border-bottom: 1px solid var(--line); }
  .bulkrow:last-child { border-bottom: 0; }
  .bulkrow img { width: 84px; height: 58px; object-fit: cover; border-radius: 6px;
    border: 1px solid var(--line); flex-shrink: 0; background: #fff; }
  .bulkrow .grow { flex: 1; min-width: 0; }
  .bulkrow input, .bulkrow .editable { width: 100%; }
  .bulkstate { font-size: 12px; white-space: nowrap; }
  dialog { max-height: 88vh; overflow-y: auto; }
  .crumbs { display: flex; gap: 6px; align-items: center; font-size: 14px; }
  .crumbs .sep { color: var(--muted); }
  .crumb { background: none; border: 0; padding: 0; cursor: pointer; font: inherit;
    color: var(--brand); text-decoration: none; }
  .tiles { display: grid; gap: 14px; grid-template-columns: repeat(auto-fit, minmax(280px, 1fr)); }
  .tile { text-align: left; background: var(--card); border: 1px solid var(--line);
    border-radius: 12px; padding: 20px; cursor: pointer; font: inherit; color: inherit;
    display: block; }
  .tile:hover { border-color: var(--brand); }
  .tile b { display: block; font-size: 17px; margin-bottom: 4px; }
  .tile.off { opacity: .55; cursor: not-allowed; }
  .tile.off:hover { border-color: var(--line); }
  /* ── ห้องทีม (หน้าแรก) ─────────────────────────────────────
     โทนครีมพาสเทลคลุมทั้งจอรวม navbar ประกาศไว้ที่ body.home
     จึงไม่รั่วไปหน้างานเอกสารที่ยังเป็นโทนขาวเทาเหมือนเดิม */
  body.home {
    --cream: #faf5ec; --panel: #fffdf8; --edge: #ece0cd; --warm: #4a4139;
    --dim: #a2958a; --leaf: #5f9e63; --rest: #c7bcae; --sun: #f4ede0;
    background: var(--cream);
  }
  body.home header { background: var(--sun); border-bottom-color: var(--edge); }
  body.home header h1, body.home .crumbs b { color: var(--warm); }
  body.home #out { color: #8d7f6f; border-color: var(--edge); }
  body.home main { max-width: 1500px; }

  .lounge { display: grid; gap: 16px; align-items: start; --boxh: 430px;
    grid-template-columns: 264px minmax(0, 1fr) 236px;
    grid-template-areas: "alert alert alert" "crew center gate"; }
  .a-alert { grid-area: alert; }
  .a-alert:empty { display: none; }
  .a-crew { grid-area: crew; }
  .a-gate { grid-area: gate; }
  /* ฟีดกับห้องแชทวางข้างกันคนละครึ่ง */
  .a-center { grid-area: center; display: grid; gap: 16px;
    grid-template-columns: 1fr 1fr; align-items: start; }

  /* ไอแพดแนวนอน — บีบสองข้างให้ตรงกลางเหลือที่พอแบ่งครึ่ง */
  @media (max-width: 1180px) {
    .lounge { grid-template-columns: 218px minmax(0, 1fr) 190px; gap: 12px; --boxh: 380px; }
  }
  /* ไอแพดแนวตั้ง — ยกทีมกับปุ่มขึ้นแถวบน ให้ฟีดกับแชทได้ความกว้างเต็มจอ
     ไม่งั้นแบ่งครึ่งแล้วเหลือคอลัมน์ละสองร้อยกว่าพิกเซล อ่านไม่ไหว */
  @media (max-width: 1000px) {
    .lounge { grid-template-columns: 1.7fr 1fr;
      grid-template-areas: "alert alert" "crew gate" "center center"; --boxh: 360px; }
  }
  /* โทรศัพท์ — ปุ่มอยู่ข้างรายชื่อ ส่วนแชทขึ้นก่อนรายการล่าสุด */
  @media (max-width: 700px) {
    .lounge { grid-template-columns: 1.85fr 1fr; gap: 10px; --boxh: 320px; }
    .a-center { grid-template-columns: 1fr; }
    .a-talk { order: -1; }
    .gate { padding: 11px 12px; }
    .gate b { font-size: 12.5px; line-height: 1.35; }
    .gate span { display: none; }
    /* จอแคบ nav ตกบรรทัด header จึงสูงไม่แน่นอน — เดาความสูงผิดแล้วแถบแท็บจะลอยผิดที่ */
    .agtabs { position: static; }
    .crew-row { grid-template-columns: 32px 1fr; gap: 8px; padding: 8px 9px; }
    .crew-row .gear { font-size: 19px; padding: 5px 6px; top: 1px; right: 2px; }
    .crew-row .pic { width: 32px; height: 32px; border-radius: 9px; }
    .crew-row .pic img { width: 28px; height: 28px; }
    .agid { grid-template-columns: 1fr; }
    .agid-pic { display: flex; gap: 10px; align-items: center; text-align: left; }
    .agid-pic .pic { margin: 0; width: 56px; height: 56px; }
    .agid-pic .pic img { width: 50px; height: 50px; }
    /* จอแคบมาก ชื่อกับป้ายสถานะต้องอยู่บรรทัดเดียวให้ได้ ไม่งั้นแถวสูงเป็นสองเท่า */
    .nm { font-size: 11.5px; letter-spacing: .03em; }
    .lamp { margin: 0 3px 0 4px; width: 6px; height: 6px; }
    .tag { font-size: 9.5px; letter-spacing: .04em; }
    .sub, .coin { font-size: 10.5px; }
    .panel-h { padding: 9px 11px; font-size: 11px; letter-spacing: .06em; }
  }

  .panel { background: var(--panel); border: 1px solid var(--edge);
    border-radius: 14px; overflow: hidden; }
  .panel-h { padding: 11px 14px; border-bottom: 1px solid var(--edge);
    background: var(--sun); font-size: 12px; font-weight: 700;
    letter-spacing: .1em; text-transform: uppercase; color: #8d7f6f;
    display: flex; align-items: center; gap: 8px; }
  .panel-h.tap { cursor: pointer; width: 100%; border: 0; font: inherit;
    text-align: left; }
  .panel-h.tap:hover { background: #efe6d6; }
  .panel-h .go { margin-left: auto; letter-spacing: 0; text-transform: none;
    font-weight: 500; color: #b3a493; }
  .panel-h .n { margin-left: auto; letter-spacing: 0; text-transform: none;
    font-weight: 500; color: var(--dim); font-variant-numeric: tabular-nums; }

  .crew-row { display: grid; grid-template-columns: 40px 1fr; gap: 11px;
    align-items: center; padding: 10px 13px; border-bottom: 1px solid #f3ebdd;
    position: relative; }
  /*
   * ปุ่มเกียร์เกาะมุมบนขวาของแถว เป็นตัวสัญลักษณ์เปล่า ๆ ไม่มีกรอบ
   *
   * เดิมจางจนกว่าจะเอาเมาส์ไปชี้ ซึ่งบนมือถือไม่มี hover จึงเท่ากับ
   * "ทางเข้าเดียวของหน้าตั้งค่า มองไม่เห็นด้วยตา" — ต้องรู้อยู่แล้วว่ามีถึงจะกดถูก
   * พื้นที่กดยังกว้างกว่าตัวสัญลักษณ์ (padding) เพื่อให้นิ้วโดนง่ายบนมือถือ
   */
  .crew-row .gear { position: absolute; top: 2px; right: 4px; z-index: 2;
    border: 0; background: none; color: var(--dim); cursor: pointer;
    font-size: 21px; line-height: 1; padding: 6px 8px; border-radius: 8px; }
  .crew-row .gear:hover { color: var(--warm); background: var(--sun); }
  .crew-row:last-child { border-bottom: 0; }
  .crew-row .pic { width: 40px; height: 40px; border-radius: 11px;
    background: var(--sun); display: grid; place-items: center; overflow: hidden; }
  .crew-row .pic img { width: 36px; height: 36px; object-fit: contain; }
  .crew-row .pic span { color: var(--dim); font-weight: 700; font-size: 12px; }
  .nm { color: var(--warm); font-weight: 700; letter-spacing: .07em; font-size: 12.5px; }
  /* ไฟแสดงการทำงาน — เขียวคือมีงานอยู่ในมือ เทาคือว่าง */
  .lamp { display: inline-block; width: 7px; height: 7px; border-radius: 50%;
    background: var(--rest); margin: 0 5px 0 7px; vertical-align: middle; }
  .lamp.on { background: var(--leaf); box-shadow: 0 0 0 3px rgba(95,158,99,.18);
    animation: glow 1.8s ease-in-out infinite; }
  @keyframes glow { 0%, 100% { opacity: 1 } 50% { opacity: .45 } }
  .tag { font-size: 10.5px; letter-spacing: .1em; font-weight: 700; }
  .tag.w { color: var(--leaf); }
  .tag.i { color: var(--rest); }
  /* คอลัมน์ซ้ายแคบ ตัดขึ้นบรรทัดใหม่ดีกว่าตัดท้ายทิ้ง เพราะท่อนที่หาย
     คือ "นานแค่ไหนแล้ว" ซึ่งเป็นส่วนที่อยากรู้ที่สุด */
  .sub { color: var(--dim); font-size: 11.5px; margin-top: 2px; overflow: hidden;
    display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; }
  .coin { color: var(--dim); font-size: 11.5px; margin-top: 3px;
    font-variant-numeric: tabular-nums; }
  .coin b { color: #7d6f60; font-weight: 650; }

  .feed { height: var(--boxh); overflow-y: auto; }
  /* หน้าเต็มไม่จำกัดความสูง ปล่อยให้เลื่อนทั้งหน้า */
  .wide .feed, .wide .talk { height: auto; max-height: none; }
  @keyframes dropin { from { opacity: 0; transform: translateY(-12px); }
    to { opacity: 1; transform: none; } }
  @keyframes riseup { from { opacity: 0; transform: translateY(14px); }
    to { opacity: 1; transform: none; } }
  .feed .ev.in { animation: dropin .38s ease-out; }
  .turn.in { animation: riseup .38s ease-out; }
  @media (prefers-reduced-motion: reduce) {
    .feed .ev.in, .turn.in { animation: none; }
  }
  .feed .ev { display: grid; grid-template-columns: 52px 92px minmax(0, 1fr);
    gap: 10px; padding: 8px 15px; font-size: 13px; border-bottom: 1px solid #f3ebdd; }
  .feed .ev:last-child { border-bottom: 0; }
  .feed .t { color: var(--dim); font-variant-numeric: tabular-nums; white-space: nowrap; }
  .feed .who { font-weight: 650; white-space: nowrap; overflow: hidden;
    text-overflow: ellipsis; }
  .feed .msg { color: #6f6459; overflow: hidden; text-overflow: ellipsis;
    white-space: nowrap; }
  @media (max-width: 700px) {
    .feed .ev { grid-template-columns: 46px minmax(0, 1fr); }
    .feed .who { grid-column: 2; }
    .feed .msg { grid-column: 2; }
  }

  /* ห้องแชท — กระจกมองเข้าไปดูเฉย ๆ ไม่ใช่ห้องที่เอเจ้นท์เข้ามาคุย */
  .talk { height: var(--boxh); overflow-y: auto; padding: 4px 0; }
  .turn { padding: 10px 15px; border-bottom: 1px solid #f3ebdd; }
  .turn:last-child { border-bottom: 0; }
  .turn .head { font-size: 12px; color: var(--dim); margin-bottom: 5px; }
  .turn .head b { color: var(--warm); font-weight: 650; }
  .turn .head .arrow { margin: 0 5px; color: #c9bba6; }
  .bubble { background: var(--sun); border-radius: 3px 11px 11px 11px;
    padding: 8px 11px; font-size: 12.5px; color: #5c5147; line-height: 1.5; }
  .bubble + .bubble { margin-top: 6px; background: #f2f6ee;
    border-radius: 11px 3px 11px 11px; }
  .hush { padding: 22px 16px; text-align: center; color: var(--dim); font-size: 12.5px;
    line-height: 1.7; }

  /* งานที่ต้องให้คนมาดู — เต็มความกว้างบนสุด เพราะเรื่องนี้พลาดไม่ได้
     ที่ผ่านมามันไปโผล่แค่ห้อง alerts แล้วจมหาย เกียรติบัตรครูเลยหายเงียบ */
  .alert { background: #fdf3ef; border: 1px solid #eccfc2; border-radius: 14px; }
  .alert .panel-h { background: #f9e7df; border-bottom-color: #eccfc2; color: #a3644c; }
  .bad { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 12px;
    align-items: center; padding: 10px 15px; border-bottom: 1px solid #f6e3da; }
  .bad:last-child { border-bottom: 0; }
  .bad .what { font-size: 13px; color: #6b5a52; overflow: hidden;
    text-overflow: ellipsis; white-space: nowrap; }
  .bad .why { font-size: 12px; color: #b0705a; margin-top: 2px; }
  .bad .acts { display: flex; gap: 7px; }
  .btn.warm { background: #c2735a; }
  .btn.warm:hover { background: #ad6350; }

  .links { padding: 4px 0; }
  .link { display: flex; align-items: center; gap: 8px; padding: 7px 14px;
    font-size: 12.5px; }
  .link .dotl { width: 7px; height: 7px; border-radius: 50%; background: var(--rest);
    flex-shrink: 0; }
  .link .dotl.up { background: var(--leaf); }
  .link .who2 { color: var(--warm); white-space: nowrap; }
  .link .why2 { margin-left: auto; color: #c0a894; font-size: 11px; text-align: right;
    white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }

  .spend { padding: 14px 12px 6px; }
  .spend svg { display: block; width: 100%; height: 74px; overflow: visible; }
  .spend .fill { fill: rgba(95, 158, 99, .13); }
  .spend .line { fill: none; stroke: var(--leaf); stroke-width: 1.8;
    stroke-linejoin: round; stroke-linecap: round; }
  .spend .grid { stroke: #ece0cd; stroke-width: 1; }
  .spend .peak { fill: #d9834f; }
  .spend .now { fill: var(--leaf); }
  .spendfoot { display: flex; justify-content: space-between; padding: 6px 14px 11px;
    font-size: 11.5px; color: var(--dim); }
  .spendfoot b { color: #7d6f60; }

  .gate { display: block; width: 100%; text-align: left; background: var(--panel);
    border: 1px solid var(--edge); border-radius: 12px; padding: 13px 15px;
    cursor: pointer; font: inherit; color: var(--warm); }
  .gate:hover { border-color: #d8c6a8; background: #fffefb; }
  .gate b { display: block; font-size: 13.5px; margin-bottom: 3px; }
  .gate span { color: var(--dim); font-size: 12px; line-height: 1.45; }
  .subtab { background: none; border: 1px solid var(--line); border-radius: 7px;
    padding: 7px 14px; cursor: pointer; font: inherit; color: var(--muted); }
  .subtab.on { background: var(--brand); border-color: var(--brand); color: #fff; }
  .btn:disabled { opacity: .4; cursor: default; }
  /* คำแนะนำตอนพิมพ์ — ต้องลอยเหนือทุกอย่างในหน้าต่าง ไม่ให้ตารางบัง */
  input::-webkit-search-cancel-button, input::-webkit-search-decoration {
    -webkit-appearance: none; appearance: none; }
  /* กล่องข้อความแทน input — หน้าตาเหมือนกันทุกอย่าง แต่เบราว์เซอร์ไม่ยัด AutoFill */
  .editable { padding: 7px 10px; border: 1px solid var(--line); border-radius: 7px;
    background: var(--card); color: inherit; font: inherit; min-height: 36px;
    white-space: nowrap; overflow-x: auto; overflow-y: hidden; }
  .editable:focus { outline: 2px solid var(--brand); outline-offset: -1px; }
  .editable:empty::before { content: attr(data-placeholder); color: var(--muted); }
  .field .editable { width: 100%; }
  .acwrap { position: relative; flex: 0 1 auto; }
  .ac { display: none; position: absolute; z-index: 40; left: 0; right: 0; top: 100%;
    margin-top: 2px; background: var(--card); border: 1px solid var(--line);
    border-radius: 8px; box-shadow: 0 8px 24px rgba(0,0,0,.12); max-height: 260px;
    overflow-y: auto; }
  .acitem { padding: 7px 10px; cursor: pointer; font-size: 14px; }
  .acitem:hover, .acitem.on { background: #eef4ff; }
  .field .acwrap input { width: 100%; }
  .login { max-width: 340px; margin: 14vh auto; background: var(--card);
    border: 1px solid var(--line); border-radius: 12px; padding: 26px; }
  .err { color: var(--danger); font-size: 13px; min-height: 20px; }
  @media (max-width: 640px) { .row2 { grid-template-columns: 1fr; } main { padding: 12px; } }
</style>
</head>
<body>
<div id="app"></div>

<dialog id="dlg"><button type="button" id="dlgX" title="ปิด" aria-label="ปิด">×</button><form method="dialog" id="dlgForm" autocomplete="off"></form></dialog>

<script>
const $ = (s, r = document) => r.querySelector(s);
const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

const TH_MONTHS = ["ม.ค.","ก.พ.","มี.ค.","เม.ย.","พ.ค.","มิ.ย.","ก.ค.","ส.ค.","ก.ย.","ต.ค.","พ.ย.","ธ.ค."];
function thDate(iso) {
  if (!iso) return "—";
  const [y, m, d] = String(iso).slice(0, 10).split("-").map(Number);
  return d + " " + TH_MONTHS[m - 1] + " " + (y + 543);
}

async function api(path, options = {}) {
  // ใส่ content-type เฉพาะตอนมี body จริง — DELETE ที่ไม่มี body แล้วประกาศว่าเป็น JSON
  // จะโดน Fastify ปฏิเสธด้วย FST_ERR_CTP_EMPTY_JSON_BODY ตั้งแต่ยังไม่ถึง route
  const headers = options.body ? { "content-type": "application/json" } : {};
  const res = await fetch("/api/admin" + path, { ...options, headers });
  if (res.status === 401) {
    // เข้าครั้งแรกก็ได้ 401 เหมือนกัน จึงไม่ควรขึ้นว่า "หมดเวลา" ให้คนที่ยังไม่เคยล็อกอิน
    renderLogin(sessionStorage.getItem("hadSession") ? "หมดเวลาเข้าใช้งาน กรุณาเข้าสู่ระบบใหม่" : "");
    sessionStorage.removeItem("hadSession");
    throw new Error("401");
  }
  if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || "เกิดข้อผิดพลาด");
  return res.status === 204 ? null : res.json();
}

let kinds = [], staffList = [], allTags = [], recordTypes = [];

/* ── หมวดของผลงาน ────────────────────────────────────────────
   ชื่อและตัวเลือกทั้งหมดมาจาก /api/admin/record-types ไม่ได้เขียนไว้ในหน้านี้
   เพิ่มหมวดใหม่ในไฟล์ db/record-types.ts ที่เดียว หน้านี้ตามเองทุกจุด */
function typeInfo(id) {
  return recordTypes.find((t) => t.id === id) || { id: id, label: id, short: id };
}
function typeOptions(selected) {
  return recordTypes.map((t) => '<option value="' + t.id + '"'
    + (t.id === selected ? " selected" : "") + ">" + esc(t.label) + "</option>").join("");
}
/* ป้ายสีของหมวด — คลาส pill ตั้งชื่อตาม id ของหมวดตรง ๆ */
function typePill(id) {
  return '<span class="pill ' + esc(id) + '">' + esc(typeInfo(id).short) + "</span>";
}

function renderLogin(message = "") {
  // ออกจากระบบจากหน้าแรกแล้วโทนครีมต้องไม่ค้างอยู่บนหน้าล็อกอิน
  document.body.classList.remove("home");
  stopTeamTimer();
  $("#app").innerHTML = '<div class="login"><h1 style="margin:0 0 4px;font-size:19px">AI Office</h1>'
    + '<p class="muted" style="margin:0 0 18px">หน้าผู้ดูแลระบบ</p>'
    + '<form id="lf"><div class="field"><label>รหัสผ่าน</label>'
    + '<input type="password" id="pw" autofocus required></div>'
    + '<div class="err">' + esc(message) + '</div>'
    + '<button class="btn" style="width:100%;margin-top:8px">เข้าสู่ระบบ</button></form></div>';
  $("#lf").onsubmit = async (e) => {
    e.preventDefault();
    const res = await fetch("/api/admin/login", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ password: $("#pw").value }),
    });
    if (res.ok) { sessionStorage.setItem("hadSession", "1"); boot(); }
    else renderLogin("รหัสผ่านไม่ถูกต้อง");
  };
}

/* ── วันที่: รับทั้ง พ.ศ. และ ค.ศ. ─────────────────────────────
   ครูจำวันที่บนเกียรติบัตรเป็น พ.ศ. แต่ฐานข้อมูลเก็บเป็น ค.ศ.
   จึงแปลงที่ขอบเสมอ: ปีเกิน 2400 ถือว่าเป็น พ.ศ. แล้วลบ 543
   คืน "" = ช่องว่าง (ยอมได้) · null = อ่านไม่ออก · ที่เหลือคือ YYYY-MM-DD */
function parseDateInput(text) {
  const t = String(text || "").trim();
  if (!t) return "";
  let y, m, d;
  let hit = t.match(/^(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{3,4})$/);
  if (hit) { d = +hit[1]; m = +hit[2]; y = +hit[3]; }
  else {
    hit = t.match(/^(\d{3,4})[\/\-.](\d{1,2})[\/\-.](\d{1,2})$/);
    if (!hit) return null;
    y = +hit[1]; m = +hit[2]; d = +hit[3];
  }
  if (y > 2400) y -= 543;
  if (m < 1 || m > 12 || d < 1 || d > 31) return null;
  const iso = y + "-" + String(m).padStart(2, "0") + "-" + String(d).padStart(2, "0");
  // กัน 31 ก.พ. — Date จะเลื่อนวันให้เอง ถ้าเลื่อนแปลว่าวันที่นั้นไม่มีจริง
  return new Date(iso + "T00:00:00Z").toISOString().slice(0, 10) === iso ? iso : null;
}

/** ค.ศ. YYYY-MM-DD -> ข้อความ พ.ศ. ที่พิมพ์แก้ได้ */
function dateToInput(iso) {
  if (!iso) return "";
  const p = String(iso).slice(0, 10).split("-");
  return p[2] + "/" + p[1] + "/" + (Number(p[0]) + 543);
}

/* ── คำแนะนำตอนพิมพ์ ──────────────────────────────────────────
   ถามเซิร์ฟเวอร์ทีละคำค้น แทนที่จะโหลดรายการทั้งหมดมาไว้ในหน้า
   เพราะชื่อเรื่องโตขึ้นตามจำนวนรายงาน ไม่มีเพดาน
   แต่ละช่องดูเฉพาะข้อมูลของฟีลด์ตัวเอง ไม่ข้ามฟีลด์ */
/**
 * เปลี่ยนช่องพิมพ์เป็นกล่องข้อความแก้ไขได้ เพื่อตัด AutoFill ของเบราว์เซอร์ทิ้งถาวร
 *
 * Safari ไม่สนใจ autocomplete="off" และยังเดาจากป้ายช่อง/ข้อความในช่องอยู่ดี
 * ต่อให้เปลี่ยนเป็น type=search หรือสลับชื่อฟิลด์แล้วก็ยังโผล่รายชื่อผู้ติดต่อในเครื่อง
 * ทางเดียวที่ปิดได้แน่นอนคือไม่ให้มันเป็น <input> ตั้งแต่แรก — AutoFill ไม่แตะ
 * กล่อง contenteditable เลย ส่วนคำแนะนำจากฐานข้อมูลของเราทำงานเหมือนเดิมทุกอย่าง
 *
 * ใส่ตัวอ่าน/เขียน .value ทับไว้ให้ด้วย โค้ดส่วนอื่นจึงใช้งานได้เหมือนเป็น input
 */
function toEditable(input) {
  const box = document.createElement("div");
  box.className = "editable";
  box.contentEditable = "plaintext-only";
  box.setAttribute("role", "textbox");
  /**
   * ยก data-* ทั้งหมดจากช่องเดิมมาด้วย
   *
   * ที่ต้องยกเพราะหน้าต่าง "เพิ่มหลายรายการ" หาช่องชื่อเจ้าของด้วย [data-owner]
   * พอแปลงเป็นกล่องพิมพ์แล้วไม่ยกมา ตอนบันทึกจะหาไม่เจอสักช่อง แล้วส่งรายการที่ไม่มีชื่อเจ้าของ
   * ทุกใบไปให้เซิร์ฟเวอร์ปฏิเสธ — พังทั้งปุ่มโดยไม่มีอะไรฟ้องว่าเพราะอะไร
   */
  for (const [key, value] of Object.entries(input.dataset)) box.dataset[key] = value;
  box.dataset.field = input.dataset.field || input.name || input.id || "";
  box.dataset.placeholder = input.placeholder || "";
  if (input.id) box.id = input.id;
  // ยกสไตล์ในบรรทัดมาด้วย (เช่นความกว้างขั้นต่ำของช่องค้นหา) ไม่งั้นช่องจะหดลง
  if (input.getAttribute("style")) box.setAttribute("style", input.getAttribute("style"));
  Object.defineProperty(box, "value", {
    get: () => box.textContent,
    set: (v) => { box.textContent = v == null ? "" : String(v); },
  });
  box.value = input.value || "";
  // ช่องบรรทัดเดียว — Enter ต้องไม่แทรกบรรทัดใหม่
  box.addEventListener("keydown", (e) => {
    if (e.key === "Enter") e.preventDefault();
  });
  input.replaceWith(box);
  return box;
}

function attachSuggest(el, field) {
  if (!el) return;
  const input = el.tagName === "INPUT" ? toEditable(el) : el;
  const holder = document.createElement("div");
  holder.className = "acwrap";
  input.parentNode.insertBefore(holder, input);
  holder.appendChild(input);
  const box = document.createElement("div");
  box.className = "ac";
  holder.appendChild(box);

  let timer, items = [], active = -1;
  /**
   * กันไม่ให้การเลือกชื่อจากรายการ ไปกระตุ้นการค้นรอบใหม่
   *
   * ตอนเลือก โค้ดต้องยิง event "input" เพื่อให้ช่องที่ฟังอยู่รู้ว่าค่าเปลี่ยน
   * แต่ตัวช่วยพิมพ์เองก็ฟัง event นั้น จึงตั้งคิวค้นด้วยชื่อเต็มที่เพิ่งเลือก
   * แล้วเด้งรายการเดิมกลับขึ้นมาค้างไว้ ทั้งที่ผู้ใช้เลือกไปแล้ว
   */
  let justPicked = false;
  input.setAttribute("autocomplete", "off");

  const close = () => { box.style.display = "none"; items = []; active = -1; };
  const paint = () => {
    if (items.length === 0) return close();
    box.innerHTML = items.map((v, i) =>
      '<div class="acitem' + (i === active ? " on" : "") + '" data-i="' + i + '">'
      + esc(v) + "</div>").join("");
    box.style.display = "block";
    for (const el of box.querySelectorAll(".acitem"))
      el.onmousedown = (e) => { e.preventDefault(); pick(Number(el.dataset.i)); };
  };
  const pick = (i) => {
    if (items[i] === undefined) return;
    justPicked = true;
    input.value = items[i];
    close();
    // ยิงทั้งสองอย่าง — ช่องค้นหาฟัง input ส่วนช่องในฟอร์มบางที่ฟัง change
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
  };

  input.addEventListener("input", () => {
    clearTimeout(timer);
    if (justPicked) { justPicked = false; return close(); }
    const q = input.value.trim();
    // เริ่มตั้งแต่ตัวอักขระแรก และค้นแบบอยู่ตรงไหนของคำก็ได้ (ฝั่งเซิร์ฟเวอร์ใช้ ilike %q%)
    if (q.length < 1) return close();
    timer = setTimeout(async () => {
      try { items = await api("/suggest?field=" + field + "&q=" + encodeURIComponent(q)); }
      catch (err) { items = []; }
      active = -1;
      paint();
    }, 180);
  });
  input.addEventListener("keydown", (e) => {
    if (box.style.display !== "block") return;
    if (e.key === "ArrowDown") { e.preventDefault(); active = Math.min(active + 1, items.length - 1); paint(); }
    else if (e.key === "ArrowUp") { e.preventDefault(); active = Math.max(active - 1, 0); paint(); }
    else if (e.key === "Enter" && active >= 0) { e.preventDefault(); pick(active); }
    else if (e.key === "Escape") close();
  });
  input.addEventListener("blur", () => setTimeout(close, 150));
}

/* ── โครงหน้าและการเดินเมนู ─────────────────────────────────── */
const PAGES = {
  home: { title: "หน้าแรก", trail: [] },
  hr: { title: "ระบบบริหารงานบุคคล", trail: ["home"] },
  staff: { title: "จัดการบุคลากร", trail: ["home", "hr"] },
  attendance: { title: "การลงเวลาปฏิบัติราชการ", trail: ["home", "hr"] },
  records: { title: "การพัฒนาตนเองและวิชาชีพ", trail: ["home", "hr"] },
  taxonomy: { title: "การจัดหมวดหมู่", trail: ["home", "hr", "records"] },
  activity: { title: "การทำงานล่าสุด", trail: ["home"] },
  chat: { title: "ห้องแชทของทีม", trail: ["home"] },
  templates: { title: "ข้อความตอบกลับ", trail: ["home"] },
  agents: { title: "ตั้งค่าเอเจ้นท์", trail: ["home"] },
  projects: { title: "กล่องโปรเจกต์", trail: ["home", "agents"] },
};

/** ที่อยู่ของแต่ละหน้า — หน้าแรกคือ /admin ที่เหลือเป็น /admin/<ชื่อ> */
function pathOf(page) {
  return page === "home" ? "/admin" : "/admin/" + page;
}

/** อ่านหน้าปัจจุบันจาก URL — ชื่อที่ไม่รู้จักถือว่าเป็นหน้าแรก */
function pageFromUrl() {
  const name = location.pathname.replace(/^\/admin\/?/, "").split("/")[0];
  return PAGES[name] ? name : "home";
}

function shell(page) {
  const info = PAGES[page] || PAGES.home;
  const crumbs = info.trail.map((key) =>
    // เป็น <a> จริงเพื่อให้คลิกขวาเปิดแท็บใหม่ / คัดลอกลิงก์ได้ตามที่คนคาดหวัง
    '<a class="crumb" href="' + pathOf(key) + '" data-go="' + key + '">'
    + PAGES[key].title + "</a>"
    + '<span class="sep">›</span>').join("");
  $("#app").innerHTML =
    '<header><h1>Coven</h1>'
    + '<div class="crumbs">' + crumbs
    + "<b>" + info.title + "</b></div>"
    + '<button id="out" class="btn ghost sm" style="margin-left:auto">ออก</button>'
    + "</header><main id=main></main>";
  for (const b of document.querySelectorAll("[data-go]"))
    b.onclick = (e) => { e.preventDefault(); go(b.dataset.go); };
  $("#out").onclick = async () => { await api("/logout", { method: "POST" }); renderLogin(); };
}

/**
 * เปลี่ยนหน้า พร้อมเขียน URL ให้ตรงกับสิ่งที่เห็น
 *
 * replace = true ใช้ตอนซิงก์ตัวกรอง จะได้ไม่ยัดประวัติทุกครั้งที่พิมพ์ค้นหา
 * ปุ่มย้อนกลับจึงย้อนทีละหน้า ไม่ใช่ทีละตัวอักษรที่พิมพ์
 */
async function go(page, query, replace) {
  const url = pathOf(page) + (query ? "?" + query : "");
  if (url !== location.pathname + location.search) {
    history[replace ? "replaceState" : "pushState"]({ page }, "", url);
  }
  return show(page);
}

async function show(page) {
  // ออกจากห้องทีมแล้วต้องหยุดรีเฟรช ไม่งั้นมันยิง API ทิ้งไว้ทั้งวัน
  if (page !== "home" && page !== "activity" && page !== "chat") stopTeamTimer();
  // โทนครีมคลุมทั้งจอรวม navbar เฉพาะหน้าแรก หน้าอื่นกลับไปขาวเทาเหมือนเดิม
  document.body.classList.toggle(
    "home",
    page === "home" || page === "activity" || page === "chat",
  );
  shell(page);
  if (page === "activity") return showActivityPage();
  if (page === "chat") return showChatPage();
  if (page === "hr") return showHr();
  if (page === "staff") return showStaff();
  if (page === "attendance") return showAttendance();
  if (page === "records") return showRecords();
  if (page === "taxonomy") return showTaxonomy();
  if (page === "agents") return showAgents();
  if (page === "projects") return showProjects();
  if (page === "templates") return showTemplates();
  return showHome();
}

/** การ์ดใหญ่สำหรับหน้าแรกและหน้าเมนู */
function tiles(items) {
  return '<div class="tiles">' + items.map((it) =>
    '<button class="tile' + (it.off ? " off" : "") + '" data-go="' + it.to + '">'
    + '<b>' + it.title + "</b>"
    + '<span class="muted">' + it.note + "</span></button>").join("") + "</div>";
}

function wireTiles() {
  for (const b of document.querySelectorAll("#main [data-go]"))
    b.onclick = (e) => { e.preventDefault(); go(b.dataset.go); };
}

/**
 * หน้าแรก = ห้องทีม
 *
 * ทุกตัวเลขในหน้านี้อ่านจากตารางที่บันทึกอยู่แล้ว ไม่มีการเรียกโมเดลสักครั้ง
 * เปิดค้างไว้ทั้งวันก็ไม่มีค่าใช้จ่าย ตัวรีเฟรชจึงตั้งถี่ได้โดยไม่ต้องกังวล
 */
let teamTimer = 0;

function stopTeamTimer() {
  if (teamTimer) { clearInterval(teamTimer); teamTimer = 0; }
}

/** "3 นาทีที่แล้ว" — คนอ่านเวลาแบบนี้ออกเร็วกว่าเวลาเต็ม */
function ago(iso) {
  if (!iso) return "ยังไม่เคยทำงาน";
  const sec = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 1000));
  if (sec < 60) return sec + " วินาทีที่แล้ว";
  if (sec < 3600) return Math.round(sec / 60) + " นาทีที่แล้ว";
  if (sec < 86400) return Math.round(sec / 3600) + " ชั่วโมงที่แล้ว";
  return Math.round(sec / 86400) + " วันที่แล้ว";
}

function clockTime(iso) {
  return new Date(iso).toLocaleTimeString("th-TH", { hour: "2-digit", minute: "2-digit" });
}

function usd(n) {
  return "$" + Number(n || 0).toFixed(n >= 1 ? 2 : 4);
}

/** อักษรย่อ ใช้เฉพาะตอนยังไม่มีไฟล์รูปของตัวนั้น */
function initials(name) {
  return String(name || "?").replace(/^(น้อง|เอเจ้นท์)/, "").trim().slice(0, 2);
}

function crewRow(a) {
  const busy = a.working;
  const job = a.running[0];
  const sub = busy && job
    ? esc(String(job.note || job.input).slice(0, 44))
      + (job.startedAt ? " · " + ago(job.startedAt) : "")
    : esc(a.name) + " · " + ago(a.lastActiveAt);
  return '<div class="crew-row">'
    + '<div class="pic"><img src="/admin/avatar/' + encodeURIComponent(a.id) + '.png" alt="" '
    + "onerror=\"this.replaceWith(Object.assign(document.createElement('span'),"
    + "{textContent:'" + esc(initials(a.name)) + "'}))\"></div>"
    + "<div><div>"
    + '<span class="nm">' + esc((a.nameEn || a.name).toUpperCase()) + "</span>"
    + '<span class="lamp' + (busy ? " on" : "") + '"></span>'
    + '<span class="tag ' + (busy ? "w" : "i") + '">[' + (busy ? "WORKING" : "RELAX") + "]</span>"
    + "</div>"
    + '<div class="sub">' + sub + "</div>"
    + '<div class="coin">วันนี้ <b>' + a.tasksToday + "</b> งาน · <b>"
    + usd(a.costToday) + "</b>" + (a.queued > 0 ? " · รออีก " + a.queued : "")
    + "</div></div>"
    // ปุ่มเกียร์ = ทางเข้าเดียวของหน้าตั้งค่า อยู่ติดกับตัวที่จะตั้งค่าให้
    + '<button class="gear" data-agent="' + esc(a.id) + '" title="ตั้งค่า'
    + esc(a.name) + '" aria-label="ตั้งค่า">⚙</button>'
    + "</div>";
}

/**
 * ชื่อที่แสดงแทน id ดิบ — ทั้งช่อง agentId และชื่อที่ฝังอยู่ในเนื้อข้อความของ event
 *
 * ไม่มีข้อยกเว้นสำหรับชื่อที่เลิกใช้แล้ว เพราะชื่อเก่าถูกกวาดที่ข้อมูลไปหมดแล้ว
 * ชื่อของเอเจ้นท์ตัวหนึ่งจึงมีแบบเดียวเสมอ ไม่ต้องมีตารางแปลไปมา
 */
let NAMES = {};

function setNames(agents) {
  NAMES = {};
  for (const a of agents || []) NAMES[a.id] = a.nameEn || a.name;
}

function nameOf(id) {
  return NAMES[id] || id;
}

function renameInText(text) {
  let out = String(text == null ? "" : text);
  for (const id of Object.keys(NAMES)) {
    out = out.split(id).join(NAMES[id]);
  }
  return out;
}

const EVENT_LABEL = {
  queued: "เข้าคิว", requeued: "กลับเข้าคิว", started: "เริ่มงาน",
  tool_call: "เรียก tool", completed: "เสร็จ", failed: "ล้มเหลว",
};

function turnRow(c) {
  const waiting = c.status === "queued" || c.status === "running";
  return '<div class="turn" data-key="' + esc(c.taskId) + '">'
    + '<div class="head"><b>' + esc(nameOf(c.fromAgent)) + "</b>"
    + '<span class="arrow">&#8594;</span><b>' + esc(nameOf(c.toAgent)) + "</b> · "
    + clockTime(c.at) + "</div>"
    + '<div class="bubble">' + esc(renameInText(String(c.brief).slice(0, 320))) + "</div>"
    + (c.reply
        ? '<div class="bubble">' + esc(renameInText(String(c.reply).slice(0, 320))) + "</div>"
        : waiting
          ? '<div class="bubble">กำลังทำอยู่…</div>'
          : "")
    + "</div>";
}

function evRow(e) {
  return '<div class="ev" data-key="' + esc(e.taskId + e.type + e.createdAt) + '">'
    + '<span class="t">' + clockTime(e.createdAt) + "</span>"
    + '<span class="who">' + esc(nameOf(e.agentId)) + "</span>"
    + '<span class="msg">' + esc(EVENT_LABEL[e.type] || e.type)
    + (e.message ? " — " + esc(renameInText(e.message)) : "") + "</span></div>";
}

/**
 * ติดคลาสแอนิเมชันเฉพาะรายการที่เพิ่งโผล่ใหม่
 *
 * เทียบกับกุญแจที่วาดไว้รอบก่อน ไม่ใช่ให้ทั้งกล่องวิ่งใหม่ทุก 5 วินาที
 * ซึ่งจะกลายเป็นหน้าจอกระพริบทั้งวันแทนที่จะเป็นสัญญาณว่ามีของใหม่
 */
const seenKeys = { feed: null, talk: null };

function markFresh(box, slot) {
  const keys = new Set();
  for (const el of box.querySelectorAll("[data-key]")) keys.add(el.dataset.key);
  const before = seenKeys[slot];
  if (before) {
    for (const el of box.querySelectorAll("[data-key]")) {
      if (!before.has(el.dataset.key)) el.classList.add("in");
    }
  }
  seenKeys[slot] = keys;
}

function paintFeed(box, rows, slot) {
  box.innerHTML = rows.length === 0
    ? '<div class="hush">ยังไม่มีความเคลื่อนไหว</div>'
    : rows.map(evRow).join("");
  if (slot) markFresh(box, slot);
}

/** แชทเรียงเก่าไปใหม่ ข้อความใหม่โผล่จากด้านล่างเหมือนคนกำลังพิมพ์ */
function paintTalk(box, rows, slot) {
  if (!rows || rows.length === 0) {
    box.innerHTML = '<div class="hush">ยังไม่มีเอเจ้นท์คุยกัน<br>'
      + "ห้องนี้จะมีข้อความเมื่อโฟ้ดโฟ้ดส่งงานต่อให้ผู้เชี่ยวชาญ<br>"
      + '<span style="color:#bfb2a4">แสดงอย่างเดียว เอเจ้นท์ไม่ได้เข้ามาคุยในนี้</span></div>';
    if (slot) seenKeys[slot] = new Set();
    return;
  }
  const stuck = box.scrollHeight - box.scrollTop - box.clientHeight < 40;
  box.innerHTML = rows.slice().reverse().map(turnRow).join("");
  if (slot) markFresh(box, slot);
  // เลื่อนตามเฉพาะตอนที่ผู้ใช้ยังอยู่ล่างสุด ไม่แย่งหน้าจอตอนกำลังอ่านของเก่า
  if (stuck) box.scrollTop = box.scrollHeight;
}

const SOURCE_LABEL = { line: "LINE", discord: "Discord", api: "API", cli: "คำสั่ง" };

function badRow(t) {
  const stuck = t.status !== "failed";
  return '<div class="bad"><div><div class="what">'
    + esc(nameOf(t.agentId)) + " · " + esc(SOURCE_LABEL[t.source] || t.source)
    + " · " + esc(String(t.input).slice(0, 60)) + "</div>"
    + '<div class="why">' + (stuck
        ? "ค้างอยู่ในคิวตั้งแต่ " + clockTime(t.createdAt) + " (" + ago(t.createdAt) + ")"
        : esc(renameInText(t.error || "ไม่ทราบสาเหตุ")))
      + (t.retried ? " · เคยสั่งทำใหม่แล้วครั้งหนึ่ง" : "") + "</div></div>"
    + '<div class="acts">'
    + '<button class="btn warm sm" data-retry="' + t.id + '">ทำใหม่</button>'
    + '<span class="del" data-drop="' + t.id + '" title="ทิ้งงานนี้" role="button">❌</span>'
    + "</div></div>";
}

function paintTrouble(rows) {
  const box = $("#alert");
  if (!box) return;
  if (!rows || rows.length === 0) { box.innerHTML = ""; return; }
  box.innerHTML = '<div class="alert panel"><div class="panel-h">งานที่ต้องดู'
    + '<span class="n">' + rows.length + " งาน</span></div>"
    + rows.map(badRow).join("") + "</div>";
  for (const b of box.querySelectorAll("[data-retry]")) {
    b.onclick = async () => {
      b.disabled = true;
      try { await api("/tasks/" + b.dataset.retry + "/requeue", { method: "POST" }); }
      catch (e) { b.disabled = false; return; }
      await paintTeam();
    };
  }
  for (const x of box.querySelectorAll("[data-drop]")) {
    x.onclick = async () => {
      if (!confirm("ทิ้งงานนี้ออกจากคิว? ผลงานที่บันทึกไปแล้วจะไม่หายไป")) return;
      try { await api("/tasks/" + x.dataset.drop, { method: "DELETE" }); }
      catch (e) { return; }
      await paintTeam();
    };
  }
}

function paintLinks(rows) {
  const box = $("#links");
  if (!box) return;
  box.innerHTML = (rows || []).map((l) =>
    '<div class="link"><span class="dotl' + (l.on ? " up" : "") + '"></span>'
    + '<span class="who2">' + esc(l.label) + "</span>"
    + '<span class="why2" title="' + esc(l.note) + '">' + (l.on
        ? (l.lastUsedAt ? ago(l.lastUsedAt) : "พร้อม")
        : "ยังไม่ได้ตั้งค่า") + "</span></div>").join("");
}

/**
 * กราฟเส้นค่าโมเดล 14 วัน — วาดเป็น SVG ตรง ๆ ไม่พึ่งไลบรารีกราฟ
 *
 * จุดที่สูงที่สุดย้อมส้ม จุดวันนี้ย้อมเขียว เพื่อให้วันที่ผิดปกติเด้งออกมา
 * โดยไม่ต้องอ่านตัวเลข
 */
function paintSpend(rows) {
  const box = $("#spend");
  if (!box || !rows || rows.length < 2) return;

  const W = 240, H = 62, PAD = 4;
  const top = Math.max(...rows.map((d) => d.costUsd), 0.01);
  const x = (i) => PAD + (i * (W - PAD * 2)) / (rows.length - 1);
  const y = (v) => H - PAD - (v / top) * (H - PAD * 2);

  const pts = rows.map((d, i) => x(i).toFixed(1) + "," + y(d.costUsd).toFixed(1));
  const peak = rows.reduce((best, d, i) => (d.costUsd > rows[best].costUsd ? i : best), 0);
  const last = rows.length - 1;
  const sum = rows.reduce((n, d) => n + d.costUsd, 0);

  const dot = (i, cls) =>
    '<circle class="' + cls + '" cx="' + x(i).toFixed(1) + '" cy="'
    + y(rows[i].costUsd).toFixed(1) + '" r="2.8"><title>'
    + rows[i].day + " · " + usd(rows[i].costUsd) + " · " + rows[i].calls
    + " ครั้ง</title></circle>";

  box.innerHTML = '<div class="spend"><svg viewBox="0 0 ' + W + " " + H
    + '" preserveAspectRatio="none" role="img" aria-label="ค่าโมเดลรายวัน 14 วัน">'
    + '<line class="grid" x1="0" y1="' + (H - PAD) + '" x2="' + W + '" y2="' + (H - PAD) + '"></line>'
    + '<polygon class="fill" points="' + x(0).toFixed(1) + "," + (H - PAD) + " "
    + pts.join(" ") + " " + x(last).toFixed(1) + "," + (H - PAD) + '"></polygon>'
    + '<polyline class="line" vector-effect="non-scaling-stroke" points="' + pts.join(" ") + '"></polyline>'
    + (rows[peak].costUsd > 0 && peak !== last ? dot(peak, "peak") : "")
    + dot(last, "now")
    + "</svg></div>"
    + '<div class="spendfoot"><span>รวม <b>' + usd(sum) + "</b></span>"
    + "<span>สูงสุด <b>" + usd(rows[peak].costUsd) + "</b></span>"
    + "<span>วันนี้ <b>" + usd(rows[last].costUsd) + "</b></span></div>";
}

async function paintTeam() {
  let data;
  try { data = await api("/team"); } catch (e) { return; }
  const roster = $("#roster");
  if (!roster) return stopTeamTimer();
  setNames(data.agents);
  roster.innerHTML = data.agents.map(crewRow).join("");
  for (const b of roster.querySelectorAll("[data-agent]"))
    b.onclick = () => go("agents", "id=" + encodeURIComponent(b.dataset.agent));
  const busy = data.agents.filter((a) => a.working).length;
  $("#crewCount").textContent = busy > 0
    ? "กำลังทำงาน " + busy + " จาก " + data.agents.length
    : "ว่างทั้ง " + data.agents.length + " ตัว";
  paintTalk($("#talk"), data.chatter, "talk");
  paintFeed($("#feed"), data.activity, "feed");
  paintTrouble(data.trouble);
  paintLinks(data.links);
  paintSpend(data.spend);
}

async function showHome() {
  $("#main").innerHTML =
    '<div class="lounge">'
    + '<div class="a-alert" id="alert"></div>'
    + '<div class="a-crew panel"><div class="panel-h">Team status'
    + '<span class="n" id="crewCount">…</span></div>'
    + '<div id="roster"></div></div>'
    + '<div class="a-center">'
    + '<div class="a-feed panel">'
    + '<button class="panel-h tap" data-go="activity">การทำงานล่าสุด'
    + '<span class="go">ดูทั้งหมด ›</span></button>'
    + '<div id="feed" class="feed"></div></div>'
    + '<div class="a-talk panel">'
    + '<button class="panel-h tap" data-go="chat">ห้องแชทของทีม'
    + '<span class="go">ดูทั้งหมด ›</span></button>'
    + '<div id="talk" class="talk"></div></div>'
    + "</div>"
    + '<div class="a-gate">'
    + '<button class="gate" data-go="hr" style="margin-bottom:16px">'
    + "<b>ระบบบริหารงานบุคคล</b>"
    + "<span>ทะเบียนบุคลากร · การลงเวลาปฏิบัติราชการ · การพัฒนาตนเองและวิชาชีพ</span>"
    + "</button>"
    + '<button class="gate" data-go="templates" style="margin-bottom:16px">'
    + "<b>ข้อความตอบกลับไลน์</b>"
    + "<span>ถ้อยคำที่เซิร์ฟเวอร์ตอบครู · ปิดเปิดได้รายข้อความ เมื่อตั้งตอบอัตโนมัติใน OA Manager ซ้ำกัน</span>"
    + "</button>"
    + '<div class="panel" style="margin-bottom:16px">'
    + '<div class="panel-h">การเชื่อมต่อ</div>'
    + '<div id="links" class="links"></div></div>'
    + '<div class="panel"><div class="panel-h">ค่าโมเดล 14 วัน</div>'
    + '<div id="spend"></div></div>'
    + "</div>"
    + "</div>";
  wireTiles();
  await paintTeam();
  stopTeamTimer();
  teamTimer = setInterval(paintTeam, 5000);
}

/** หน้าเต็ม — 100 รายการ อัปเดตสดเหมือนกล่องย่อบนหน้าแรก */
async function showActivityPage() {
  $("#main").innerHTML =
    '<div class="wide panel" style="max-width:900px;margin:0 auto">'
    + '<div class="panel-h">การทำงานล่าสุด<span class="n">100 รายการล่าสุด</span></div>'
    + '<div id="feed" class="feed"></div></div>';
  const tick = async () => {
    let data;
    try { data = await api("/activity"); } catch (e) { return stopTeamTimer(); }
    if (!$("#feed")) return stopTeamTimer();
    setNames(data.agents);
    paintFeed($("#feed"), data.activity, "feed");
  };
  await tick();
  stopTeamTimer();
  teamTimer = setInterval(tick, 5000);
}

async function showChatPage() {
  $("#main").innerHTML =
    '<div class="wide panel" style="max-width:900px;margin:0 auto">'
    + '<div class="panel-h">ห้องแชทของทีม<span class="n">ดูอย่างเดียว</span></div>'
    + '<div id="talk" class="talk"></div></div>';
  const tick = async () => {
    let data;
    try { data = await api("/chatter"); } catch (e) { return stopTeamTimer(); }
    if (!$("#talk")) return stopTeamTimer();
    setNames(data.agents);
    paintTalk($("#talk"), data.chatter, "talk");
  };
  await tick();
  stopTeamTimer();
  teamTimer = setInterval(tick, 5000);
}

async function showHr() {
  $("#main").innerHTML = tiles([
    { to: "staff", title: "จัดการบุคลากร", note: "รายชื่อบุคลากร" },
    { to: "attendance", title: "การลงเวลาปฏิบัติราชการ", note: "ยังไม่เปิดใช้งาน", off: true },
    { to: "records", title: "การพัฒนาตนเองและวิชาชีพ",
      note: "รายงานการอบรม การได้รับรางวัล และการยกย่องเชิดชูเกียรติ" },
  ]);
  wireTiles();
}

function showAttendance() {
  $("#main").innerHTML =
    '<div class="tpl" style="text-align:center;padding:40px 20px">'
    + "<h3>การลงเวลาปฏิบัติราชการ</h3>"
    + '<p class="muted" style="margin:6px 0 0">ยังไม่เปิดใช้งาน</p></div>';
}

/* ── หน้าการพัฒนาตนเองและวิชาชีพ ───────────────────────────── */
const PERIODS = [
  ["h1", "ครึ่งปีแรก (ต.ค.–มี.ค.)"],
  ["h2", "ครึ่งปีหลัง (เม.ย.–ก.ย.)"],
  ["fiscal", "ทั้งปีงบประมาณ"],
  ["calendar", "ทั้งปีปฏิทิน"],
];

// ตัวกรองอยู่ที่เดียว การ์ดกับตารางอ่านจากก้อนนี้ทั้งคู่ จึงเปลี่ยนพร้อมกันเสมอ
let rec = { period: "", year: 0, recordType: "", staffId: "", search: "", limit: 20, offset: 0 };

function recParams() {
  const p = new URLSearchParams();
  p.set("period", rec.period);
  p.set("year", String(rec.year));
  if (rec.recordType) p.set("recordType", rec.recordType);
  if (rec.staffId) p.set("staffId", rec.staffId);
  if (rec.search.trim()) p.set("search", rec.search.trim());
  return p;
}

/** อ่านตัวกรองจาก URL — ทำให้รีเฟรชแล้วเห็นของเดิม และส่งลิงก์ให้คนอื่นได้ */
function readRecordFilters() {
  const q = new URLSearchParams(location.search);
  if (q.get("period")) rec.period = q.get("period");
  if (q.get("year")) rec.year = Number(q.get("year"));
  rec.recordType = q.get("type") || "";
  rec.search = q.get("q") || "";
  rec.limit = Number(q.get("limit")) || rec.limit;
  rec.offset = Number(q.get("offset")) || 0;
}

/** เขียนตัวกรองกลับลง URL แบบไม่เพิ่มประวัติ */
function syncRecordUrl() {
  const q = new URLSearchParams();
  q.set("period", rec.period);
  q.set("year", String(rec.year));
  if (rec.recordType) q.set("type", rec.recordType);
  if (rec.search.trim()) q.set("q", rec.search.trim());
  if (rec.limit !== 20) q.set("limit", String(rec.limit));
  if (rec.offset > 0) q.set("offset", String(rec.offset));
  history.replaceState({ page: "records" }, "", "/admin/records?" + q);
}

async function showRecords() {
  // รอบและปีงบตั้งต้นมาจากเซิร์ฟเวอร์ ไม่คำนวณซ้ำในเบราว์เซอร์
  const first = await api("/overview");
  readRecordFilters();
  /**
   * ตั้งต้นที่ "ทั้งปีงบ" ไม่ใช่รอบครึ่งปีปัจจุบัน
   *
   * หน้านี้ถูกเปิดเพื่อดูว่า "ที่ครูเพิ่งส่งเข้ามาถึงไหมแล้ว" เป็นหลัก
   * ตั้งต้นที่รอบปัจจุบันแล้วเกียรติบัตรของงานที่จัดคนละครึ่งปีจะหายไปจากจอ
   * ทั้งที่บันทึกสำเร็จ — เคยทำให้เข้าใจผิดว่าระบบไม่ได้บันทึกมาแล้ว
   * ส่วนรอบครึ่งปีเลือกเองตอนทำรายงาน ซึ่งเป็นการกระทำที่ตั้งใจอยู่แล้ว
   */
  if (!rec.period) { rec.period = "fiscal"; rec.year = first.current.fiscalYear; }

  $("#main").innerHTML =
    '<div class="cards" id="cards"></div>'
    + '<div class="bar">'
    + '<select id="fPeriod">' + PERIODS.map((p) =>
        '<option value="' + p[0] + '"' + (p[0] === rec.period ? " selected" : "") + ">"
        + p[1] + "</option>").join("") + "</select>"
    + '<select id="fYear">' + first.years.map((y) =>
        '<option value="' + y + '"' + (y === rec.year ? " selected" : "") + ">พ.ศ. "
        + y + "</option>").join("") + "</select>"
    + '<select id="fType"><option value="">ทุกประเภท</option>' + typeOptions() + "</select>"
    + '<input id="q" placeholder="ค้นหา" style="min-width:260px">'
    + '<button class="btn" id="add">+ เพิ่มรายการ</button>'
    + '<button class="btn ghost" id="bulk">+ เพิ่มหลายรายการ</button>'
    + '<button class="btn ghost" id="toTax">จัดการหมวดหมู่</button></div>'
    + '<div class="wrap" id="tbl"></div>'
    + '<div class="bar" style="margin-top:12px">'
    + '<select id="fLimit">' + [20, 50, 100].map((n) =>
        '<option value="' + n + '"' + (n === rec.limit ? " selected" : "") + ">แสดง "
        + n + " รายการ</option>").join("") + "</select>"
    + '<span class="muted" id="pageInfo"></span>'
    + '<button class="btn ghost sm" id="prev">‹ ก่อนหน้า</button>'
    + '<button class="btn ghost sm" id="next">ถัดไป ›</button></div>';

  attachSuggest($("#q"), "any");

  let run = 0;
  const reload = async (resetPage) => {
    if (resetPage) rec.offset = 0;
    syncRecordUrl();
    const mine = ++run;
    const params = recParams();
    params.set("limit", String(rec.limit));
    params.set("offset", String(rec.offset));
    const [totals, rows] = await Promise.all([
      api("/overview?" + recParams()),
      api("/records?" + params),
    ]);
    // คำค้นที่พิมพ์ทีหลังต้องชนะเสมอ ไม่งั้นตัวเลขบนการ์ดกับตารางจะเป็นของคนละคำค้น
    if (mine !== run) return;
    paintCards(totals);
    // จำนวนของทั้งปีงบ ใช้บอกใบ้ตอนกรองแล้วไม่เจอ ว่ามีของอยู่แต่คนละช่วง
    const yearTotal = rec.period === "fiscal" ? totals.records
      : (await api("/overview?period=fiscal&year=" + rec.year)).records;
    paintRows(rows, yearTotal);
    paintPager(totals.records);
    const widen = $("#widen");
    if (widen) widen.onclick = () => {
      rec.period = "fiscal";
      $("#fPeriod").value = "fiscal";
      reload(true);
    };
  };

  const bind = (sel, key, numeric) => {
    $(sel).onchange = () => {
      rec[key] = numeric ? Number($(sel).value) : $(sel).value;
      reload(true);
    };
  };
  bind("#fPeriod", "period");
  bind("#fYear", "year", true);
  bind("#fType", "recordType");
  bind("#fLimit", "limit", true);

  let timer;
  $("#q").oninput = () => {
    clearTimeout(timer);
    timer = setTimeout(() => { rec.search = $("#q").value; reload(true); }, 250);
  };
  $("#q").value = rec.search;
  $("#prev").onclick = () => { if (rec.offset > 0) { rec.offset = Math.max(0, rec.offset - rec.limit); reload(false); } };
  $("#next").onclick = () => { rec.offset += rec.limit; reload(false); };
  $("#add").onclick = () => editRecord(null, reload);
  $("#bulk").onclick = () => bulkAdd(reload);
  $("#toTax").onclick = () => go("taxonomy");

  window.reloadRecords = reload;
  await reload(false);
}

function paintCards(t) {
  $("#cards").innerHTML =
    '<div class="card"><b>' + t.records + '</b><span>รายงาน · ' + esc(t.range.label) + "</span></div>"
    + '<div class="card"><b>' + t.staffReported + "/" + t.totalStaff + '</b><span>ครูที่รายงานในช่วงนี้</span></div>';
}

function paintPager(total) {
  const from = total === 0 ? 0 : rec.offset + 1;
  const to = Math.min(rec.offset + rec.limit, total);
  $("#pageInfo").textContent = from + "–" + to + " จาก " + total + " รายการ";
  $("#prev").disabled = rec.offset === 0;
  $("#next").disabled = to >= total;
}

/** ตัดข้อความยาวให้พอดีคอลัมน์ ตัวเต็มยังอ่านได้จากการชี้ค้างไว้ */
function cut(text, max) {
  const v = String(text ?? "");
  return v.length > max ? v.slice(0, max).trim() + "…" : v;
}

function paintRows(rows, wholeYear) {
  $("#tbl").innerHTML = rows.length === 0
    ? '<p class="muted">ไม่พบรายการในช่วงที่เลือก'
      + (wholeYear > 0
          ? " — ทั้งปีงบมี " + wholeYear + ' รายการ <button class="btn ghost sm" id="widen">ดูทั้งปีงบ</button>'
          : "") + "</p>"
    // ความกว้างคงที่ต่อคอลัมน์ เพื่อให้ทุกคอลัมน์อยู่ในจอโดยไม่ต้องเลื่อนแนวนอน
    // คอลัมน์เรื่องกินที่ที่เหลือทั้งหมด เพราะเป็นข้อความที่ต้องอ่านมากที่สุด
    : '<table class="records"><colgroup>'
      + '<col style="width:190px"><col style="width:120px"><col>'
      + '<col style="width:190px"><col style="width:100px">'
      + '<col style="width:40px"><col style="width:118px"></colgroup>'
      + "<thead><tr><th>เจ้าของ</th><th>ประเภท</th><th>เรื่อง</th><th>หน่วยงาน</th>"
      + "<th>วันที่</th><th>ไฟล์</th><th></th></tr></thead><tbody>"
      + rows.map((r) =>
          '<tr><td class="who" data-label="เจ้าของ">' + esc(r.ownerName)
          + (r.submittedByName && r.submittedByName !== r.ownerName
              ? '<div class="muted">ส่งโดย ' + esc(r.submittedByName) + "</div>" : "")
          /* ป้ายหมวด แล้วตามด้วยชื่อชนิด — title ไว้ให้เอาเมาส์ชี้อ่านชื่อเต็มตอนถูกตัด */
          + '</td><td data-label="ประเภท">' + typePill(r.recordType)
          + ' <span title="' + esc(r.activityKind) + '">'
          + esc(cut(r.activityKind, 20)) + "</span></td>"
          + '<td data-label="เรื่อง">' + esc(r.title)
          // ชื่องานต่อท้ายเรื่องในบรรทัดเดียวกัน ไม่ขึ้นบรรทัดใหม่และไม่มีคำนำหน้า
          + (r.eventName ? ' <span class="muted">' + esc(r.eventName) + "</span>" : "")
          + tagRow(r)
          + "</td>"
          + '<td class="muted orgs" data-label="หน่วยงาน">'
          + (r.organizers && r.organizers.length
              ? r.organizers.map((o) =>
                  '<span class="pill" title="' + esc(o) + '">' + esc(cut(o, 40)) + "</span>").join("")
              : esc(cut(r.organizer || "—", 40))) + "</td>"
          + '<td class="when" data-label="วันที่"><div>' + thDate(r.startDate) + "</div>"
          + (r.endDate ? "<div>ถึง " + thDate(r.endDate) + "</div>" : "") + "</td>"
          + '<td class="file" data-label="ไฟล์">' + (r.driveViewUrl
              ? '<a href="' + esc(r.driveViewUrl) + '" target="_blank" rel="noopener" title="เปิดไฟล์">🖼</a>'
              : '<span class="muted">—</span>') + "</td>"
          + '<td class="acts"><button class="btn ghost sm" data-edit="' + r.id + '">แก้ไข</button>'
          + '<span class="del" data-del="' + r.id + '" title="ลบรายการ" role="button">❌</span></td></tr>')
        .join("") + "</tbody></table>";

  for (const b of document.querySelectorAll("[data-edit]"))
    b.onclick = () => editRecord(rows.find((r) => r.id === b.dataset.edit), window.reloadRecords);
  for (const b of document.querySelectorAll("[data-del]"))
    b.onclick = async () => {
      const row = rows.find((r) => r.id === b.dataset.del);
      if (!confirm('ลบรายการ "' + row.title + '" ของ ' + row.ownerName + " ?\n\nลบแล้วกู้คืนไม่ได้ และรูปบนไดรฟ์จะถูกย้ายลงถังขยะด้วย")) return;
      await api("/records/" + row.id, { method: "DELETE" });
      window.reloadRecords(false);
    };
}

/* ── แท็ก: ตัวช่วยที่ใช้ร่วมกันทั้งหน้ารายการและหน้างาน ──────── */

/**
 * สีของแท็กมาจากชื่อ — แท็กเดียวกันได้สีเดิมทุกที่ในระบบ ไม่ต้องเก็บสีลงฐานข้อมูล
 * และแท็กใหม่ได้สีทันทีโดยไม่ต้องเลือกเอง
 */
function tagHue(name) {
  let h = 0;
  for (let i = 0; i < name.length; i += 1) h = (h * 31 + name.charCodeAt(i)) % 360;
  return h;
}

function tagChip(name, count, attrs, small) {
  const h = tagHue(String(name));
  // เป็นปุ่มก็ต่อเมื่อมี data- ผูกอยู่จริง ไม่ใช่แค่มี attribute อะไรก็ได้
  const clickable = attrs && attrs.includes("data-") ? " click" : "";
  return '<span class="tag' + clickable + (small ? " sm" : "") + '" style="background:hsl('
    + h + ',72%,93%);color:hsl(' + h + ',55%,30%)"' + (attrs || "") + ">#" + esc(name)
    + (count === undefined ? "" : " <small>(" + count + ")</small>") + "</span>";
}

/**
 * แถวแท็กใต้ชื่อเรื่อง
 * แท็กที่ตกทอดจากงานแสดงจาง ๆ เพื่อบอกว่าแก้ที่นี่ไม่ได้ ต้องไปแก้ที่หน้างาน
 * ถ้าแสดงเหมือนกันหมด เจ้าของระบบจะงงว่าทำไมลบแท็กออกจากรายการแล้วมันยังอยู่
 */
function tagRow(r) {
  const own = r.tags || [];
  const inherited = (r.eventTags || []).filter((t) => !own.includes(t));
  if (own.length === 0 && inherited.length === 0) return "";
  return '<div style="margin-top:4px">'
    + '<span class="tagrow">'
    + own.map((t) => tagChip(t)).join("")
    + inherited.map((t) =>
        tagChip(t, undefined, ' style="opacity:.5" title="ตกทอดจากงาน"')).join("")
    + "</span></div>";
}

/**
 * ช่องเลือกแฮชแท็ก — คลิกก้อนในกองล่างเพื่อใส่ คลิกก้อนในช่องเพื่อเอาออก
 *
 * ไม่ใช้ช่องพิมพ์ เพราะพิมพ์เองแล้วสะกดเพี้ยนจะได้แท็กใหม่ที่ดูเหมือนของเดิม
 * แท็กใหม่สร้างที่หน้า "ชนิดกิจกรรมและแท็ก" ที่เดียว ชุดคำจึงคุมได้
 */
let tagPick = [];

function tagField(current, note) {
  tagPick = [...(current || [])];
  return '<div class="field"><label>แฮชแท็ก</label>'
    + '<div class="tagbox" id="tagBox"></div>'
    + (note ? '<p class="muted" style="margin:6px 0 0;font-size:12px">' + note + "</p>" : "")
    + '<p class="muted" style="margin:8px 0 4px;font-size:12px">'
    + "คลิกก้อนด้านล่างเพื่อเพิ่ม · คลิกก้อนในช่องเพื่อเอาออก</p>"
    + '<div class="tagrow" id="tagPool"></div></div>';
}

function paintTagField() {
  const box = $("#tagBox");
  if (!box) return;
  box.innerHTML = tagPick.length === 0
    ? '<span class="muted" style="font-size:12px">ยังไม่ได้เลือกแท็ก</span>'
    : tagPick.map((t) => tagChip(t, undefined, ' data-untag="' + esc(t) + '"', true)).join("");
  $("#tagPool").innerHTML = allTags
    .map((t) => t.name ?? t)
    .filter((t) => !tagPick.includes(t))
    .map((t) => tagChip(t, undefined, ' data-addtag="' + esc(t) + '"', true))
    .join("");

  for (const el of document.querySelectorAll("[data-addtag]"))
    el.onclick = () => { tagPick.push(el.dataset.addtag); paintTagField(); };
  for (const el of document.querySelectorAll("[data-untag]"))
    el.onclick = () => {
      tagPick = tagPick.filter((t) => t !== el.dataset.untag);
      paintTagField();
    };
}

/** แท็กที่เลือกไว้ในหน้าต่างที่เปิดอยู่ */
function readTags() {
  return [...tagPick];
}

/* ── หน้าต่างเพิ่ม/แก้ไขรายการ ──────────────────────────────── */
/**
 * ชนิดกิจกรรมที่ผลงานมักสังกัด "งาน" ใหญ่ เช่นการแข่งขันที่มีหลายรายการย่อย
 *
 * จับด้วยคำในชื่อชนิด ไม่ใช่ชื่อเต็มเป๊ะ ๆ เพราะเจ้าของระบบเปลี่ยนชื่อชนิดได้เอง
 * — ถ้าวันหน้าตั้งชื่อใหม่ที่ไม่มีคำเหล่านี้เลย ช่องงานจะไม่โผล่
 */
const KIND_WITH_EVENT = /ฝึกซ้อม|ควบคุม|แข่งขัน/;

/**
 * ชนิดที่มีช่องจำนวนชั่วโมง — มีแค่สายอบรม/ทดสอบ
 *
 * ชนิดอื่นไม่เคยมีชั่วโมงบนใบอยู่แล้ว ปล่อยช่องไว้ก็มีแต่จะถูกกรอกมั่ว
 * จับด้วยคำในชื่อชนิดเหมือน KIND_WITH_EVENT เพราะเจ้าของระบบเปลี่ยนชื่อชนิดได้เอง
 */
const KIND_WITH_HOURS = /อบรม|ทดสอบ/;

/** ครูที่ไปด้วยในคำสั่งเดียวกัน — เก็บเป็นชื่อ เพราะฝั่งเซิร์ฟเวอร์จับคู่ชื่อให้อยู่แล้ว */
let withStaff = [];

/**
 * ปุ่มที่กำลังทำงาน — ปิดปุ่มและเปลี่ยนข้อความให้เห็นว่าระบบไม่ได้เงียบ
 *
 * ที่ต้องมี เพราะการบันทึกหนึ่งครั้งยิงหลายคำขอ (สร้างรายการ แล้วอัปภาพขึ้น Drive ทีละคน)
 * ซึ่งกินเวลาหลายวินาที ถ้าหน้าจอไม่บอกอะไรเลย คนกดจะกดซ้ำ แล้วได้รายการซ้ำ
 * คืนฟังก์ชันไว้เรียกตอนเสร็จหรือพลาด เพื่อคืนปุ่มให้กดได้อีก
 */
function busy(btn, text) {
  if (!btn) return () => {};
  const original = btn.textContent;
  btn.disabled = true;
  btn.textContent = text || "กำลังบันทึก…";
  return () => { btn.disabled = false; btn.textContent = original; };
}

/** ข้อความใต้ช่องพร้อมด้วย — เตือนแล้วคืนข้อความเดิมเองใน ๔ วินาที */
let withNoteTimer;
function withNote(text, warn) {
  const hint = $("#withHint");
  if (!hint) return;
  clearTimeout(withNoteTimer);
  hint.textContent = text;
  hint.className = warn ? "muted warn" : "muted";
  hint.style.fontSize = "12px";
  // ปกติบรรทัดนี้ว่าง ขึ้นเฉพาะตอนมีอะไรต้องบอก แล้วหายไปเอง
  withNoteTimer = setTimeout(() => {
    hint.textContent = "";
    hint.className = "muted";
  }, 4000);
}

function paintWith() {
  const box = $("#withChips");
  if (!box) return;
  box.innerHTML = withStaff.map((name, i) =>
    '<span class="namechip">' + esc(name)
    + '<button type="button" data-rm="' + i + '" title="เอาชื่อออก">×</button></span>').join(" ");
  box.querySelectorAll("[data-rm]").forEach((btn) => {
    btn.onclick = () => { withStaff.splice(Number(btn.dataset.rm), 1); paintWith(); };
  });
}

async function addWith(name) {
  const input = $("#fWith");
  let value = String(name || (input ? input.value : "")).trim();
  if (!value) return;

  /**
   * แคปซูลต้องเป็นชื่อเต็มพร้อมนามสกุลเสมอ
   *
   * คนพิมพ์ "พุท" แล้วเคาะเว้นวรรค ถ้าเก็บตามที่พิมพ์ จะได้แคปซูลชื่อครึ่งเดียว
   * ซึ่งอ่านไม่ออกว่าใคร และฝั่งเซิร์ฟเวอร์ก็อาจจับคู่ได้หลายคนแล้วบันทึกไม่ผ่าน
   * จึงขยายให้เป็นชื่อเต็มตั้งแต่ตอนสร้างแคปซูล — ตรงกับคนที่เห็นบนจอ
   */
  /**
   * ทุกแคปซูลต้องเป็นชื่อที่มีอยู่จริงในทะเบียน ไม่ใช่ข้อความที่พิมพ์ค้างไว้
   * เคาะเว้นวรรคหรือ Enter = เลือกชื่อแรกที่ระบบแนะนำ (ตัวเดียวกับที่เห็นบนสุดของรายการ)
   */
  let hits = [];
  try {
    hits = await api("/suggest?field=staff&q=" + encodeURIComponent(value));
  } catch (err) { hits = []; }

  if (hits.length === 0) {
    withNote('ไม่พบชื่อ "' + value + '" ในทะเบียนบุคลากร', true);
    return;
  }
  value = hits[0];

  if (withStaff.indexOf(value) !== -1) {
    withNote(value + " อยู่ในรายการแล้ว", true);
    clearWithInput(input);
    return;
  }

  withStaff.push(value);
  clearWithInput(input);
  paintWith();
}

/**
 * ล้างช่องพิมพ์แล้วปิดรายการแนะนำ
 *
 * ต้องยิง event "input" ด้วย ไม่ใช่แค่ล้างค่า — ตัวช่วยพิมพ์ตั้งเวลาค้นไว้ล่วงหน้า
 * ถ้าไม่ยิง มันจะค้นด้วยชื่อเต็มที่เพิ่งเลือกไปแล้วเด้งรายการเดิมขึ้นมาค้างไว้
 * (ยิงแล้วค่าว่าง ตัวช่วยจะยกเลิกคิวและปิดรายการให้เอง)
 */
function clearWithInput(input) {
  if (!input) return;
  input.value = "";
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

/**
 * ผูกช่อง "พร้อมด้วย" ให้ทำงานแบบช่องอีเมล — ชื่อที่เลือกแล้วกลายเป็นแคปซูลในช่องเดียวกัน
 * แล้วพิมพ์ต่อท้ายเพื่อเพิ่มคนถัดไปได้เลย ไม่ต้องมีปุ่มเพิ่ม
 */
function wireWithField() {
  const input = $("#fWith");
  if (!input) return;

  // attachSuggest ยิง change ให้ตอนเลือกจากรายการ — ใช้จังหวะนั้นตัดเป็นแคปซูล
  input.addEventListener("change", () => addWith());
  input.addEventListener("keydown", (e) => {
    if (e.key === " " || e.key === "Enter") {
      // ปล่อยให้ตัวเลือกที่ไฮไลต์อยู่ทำงานก่อน ถ้าไม่มีค่อยตัดคำที่พิมพ์เอง
      if (e.key === "Enter" && $("#dlgForm").querySelector(".ac .acitem.on")) return;
      e.preventDefault();
      addWith();
    } else if (e.key === "Backspace" && input.value === "" && withStaff.length > 0) {
      withStaff.pop();
      paintWith();
    }
  });
  // คลิกที่ว่างในกล่อง = โฟกัสช่องพิมพ์ เหมือนช่องกรอกปกติ
  const wrap = $("#withWrap");
  if (wrap) wrap.onclick = (e) => { if (e.target === wrap) input.focus(); };
}

/**
 * อ่านเลขที่คำสั่งจากฟอร์ม — คืน null ทั้งคู่เมื่อหน้าต่างนั้นไม่มีกล่องคำสั่ง
 *
 * ต้องมีตัวนี้เพราะหน้าต่างเพิ่มหลายรายการเคยอ่าน $("#fOrderNo").value ตรง ๆ
 * ทั้งที่ตอนนั้นยังไม่มีกล่องคำสั่งในหน้าต่างนั้น กดบันทึกแล้วพังเงียบ ๆ ทั้งปุ่ม
 */
function orderInput() {
  const no = $("#fOrderNo");
  const year = $("#fOrderYear");
  return {
    orderNo: no && String(no.value || "").trim() ? String(no.value).trim() : null,
    orderYear: year && String(year.value || "").trim() ? Number(year.value) : null,
  };
}

/** ดึงคำสั่งที่ผู้ดูแลบันทึกไว้ล่วงหน้ามาเติมให้ */
async function lookupOrder() {
  const info = $("#orderInfo");
  const no = String($("#fOrderNo").value || "").trim();
  const year = String($("#fOrderYear").value || "").trim();
  if (!no || !year || !info) return;

  let res;
  try {
    res = await api("/travel-orders/lookup?no=" + encodeURIComponent(no) + "&year=" + encodeURIComponent(year));
  } catch (err) { return; }

  if (!res.found) {
    info.className = "muted warn";
    info.textContent = "ยังไม่มีคำสั่งเลขนี้ในระบบ — กรอกเรื่อง สถานที่ และวันที่เอง แล้วระบบจะสร้างคำสั่งค้างไว้ให้ผู้ดูแลตรวจ";
    return;
  }

  const o = res.order;
  info.className = "muted";
  info.textContent = "พบคำสั่ง: " + (o.title || "(ยังไม่ได้ใส่เรื่อง)")
    + (o.recordCount ? " · มีรายงานแล้ว " + o.recordCount + " รายการ" : "");

  const setIfEmpty = (name, value) => {
    if (!value) return;
    const form = $("#dlgForm");
    const el = form.querySelector('[data-field="' + name + '"]')
      || form.querySelector('[name="' + name + '"]');
    if (el && !el.value) setFieldValue(form, name, value);
  };
  setIfEmpty("t_title", o.title);
  setIfEmpty("t_venue", o.venue);
  setIfEmpty("t_org", o.organizer);
  setIfEmpty("t_start", dateToInput(o.startDate));
  setIfEmpty("t_end", dateToInput(o.endDate));

  // รายชื่อผู้ไปตามคำสั่ง — เติมให้เฉพาะหน้าต่างที่มีช่อง "พร้อมด้วย"
  // (หน้าต่างเพิ่มหลายรายการใช้กล่องคำสั่งเหมือนกัน แต่ไม่มีช่องนั้น)
  if (!$("#withChips")) return;
  const owner = String(fieldValue($("#dlgForm"), "t_owner")).trim();
  (o.staff || []).forEach((person) => {
    if (person.name !== owner) addWith(person.name);
  });
}

function kindNeedsEvent(kindId) {
  const k = kinds.find((row) => row.id === Number(kindId));
  return Boolean(k && KIND_WITH_EVENT.test(k.name));
}

/** ปรับหน้าตาฟอร์มตามชนิดที่เลือก — ป้ายช่องเรื่อง และการมี/ไม่มีช่องงาน */
function syncKindFields(form) {
  const kind = kinds.find((row) => row.id === Number(fieldValue(form, "t_kind")));
  const isOrder = Boolean(kind && kind.recordType === "other");

  /**
   * กล่องเลขที่คำสั่งใช้ได้ทุกหมวด ต่างกันที่ตำแหน่งและความบังคับ
   *   หมวดอื่นๆ  — อยู่บนสุด บังคับกรอก เพราะคำสั่งคือต้นเรื่องของรายการ
   *   หมวดอื่น   — อยู่ต่อจากช่องประเภท ไม่บังคับ เก็บไว้อ้างอิงเฉย ๆ
   * ใช้กล่องเดียวย้ายไปมา ไม่ทำสองกล่อง เพราะ id ซ้ำกันในหน้าเดียวเป็นบ่อเกิดของบั๊กที่หายาก
   */
  const orderBox = form.querySelector("#orderBox");
  const ownerField = form.querySelector("#ownerField");
  const kindField = form.querySelector("#kindField");
  if (orderBox && ownerField && kindField) {
    orderBox.style.display = "";
    /**
     * ลำดับช่องต่างกันตามหมวด
     *   อื่นๆ  — ประเภท › เลขที่คำสั่ง › ข้าพเจ้า › พร้อมด้วย  (คำสั่งคือต้นเรื่อง)
     *   อื่น   — ชื่อผู้รายงาน › ประเภท › เลขที่คำสั่ง(ไม่บังคับ)
     */
    const parent = ownerField.parentNode;
    if (isOrder) {
      parent.insertBefore(kindField, ownerField);
      parent.insertBefore(orderBox, ownerField);
    } else {
      parent.insertBefore(ownerField, kindField);
      parent.insertBefore(orderBox, kindField.nextSibling);
    }

    const req = form.querySelector("#orderReq");
    if (req) req.style.display = isOrder ? "" : "none";
    const optional = form.querySelector("#orderOptional");
    if (optional) optional.style.display = isOrder ? "none" : "";
  }

  const ownerWord = form.querySelector("#ownerWord");
  if (ownerWord) ownerWord.textContent = isOrder ? "ข้าพเจ้า" : "ชื่อผู้รายงาน";

  const withBox = form.querySelector("#withBox");
  if (withBox) {
    withBox.style.display = isOrder ? "" : "none";
    // ตรึงให้อยู่ใต้ช่อง "ข้าพเจ้า" เสมอ ไม่ว่าลำดับในมาร์กอัปจะเป็นยังไง
    if (ownerField) ownerField.parentNode.insertBefore(withBox, ownerField.nextSibling);
  }

  const hoursBox = form.querySelector("#hoursField");
  if (hoursBox) {
    const showHours = Boolean(kind && KIND_WITH_HOURS.test(kind.name));
    hoursBox.style.display = showHours ? "" : "none";
    // ล้างค่าเมื่อซ่อน ไม่งั้นเปลี่ยนชนิดแล้วชั่วโมงเก่ายังติดไปกับรายการ
    if (!showHours) {
      const input = hoursBox.querySelector("input");
      if (input) input.value = "";
    }
  }

  /**
   * หมวดอื่นๆ มีช่องชื่อเรื่องช่องเดียว — ใช้ช่อง "งาน" แล้วเปลี่ยนป้ายเป็น "เรื่อง"
   * (ช่องนั้นมีตัวช่วยพิมพ์แล้วเลือกอยู่แล้ว เหมาะกับงานที่จัดซ้ำทุกปี)
   * ส่วนช่อง "รางวัล/รายการ" ซ่อนไปพร้อมกับปลด required ไม่งั้นเบราว์เซอร์บล็อกการบันทึก
   */
  const titleField = form.querySelector("#titleField");
  const box = form.querySelector("#evField");
  if (titleField) {
    titleField.style.display = isOrder ? "none" : "";
    const titleInput = titleField.querySelector("input");
    if (titleInput) titleInput.required = !isOrder;
  }
  if (isOrder) {
    if (box) {
      box.style.display = "";
      const evLabel = box.querySelector("label");
      if (evLabel) evLabel.innerHTML = '<span class="req">*</span> เรื่อง <span class="reqnote">(จำเป็น)</span>';
    }
    return;
  }

  const needs = kindNeedsEvent(fieldValue(form, "t_kind"));
  const label = form.querySelector("#lblTitle");
  if (label) label.textContent = needs ? "รางวัล/รายการ" : "เรื่อง";
  if (!box) return;
  const evLabel = box.querySelector("label");
  if (evLabel) evLabel.textContent = "งาน (พิมพ์ชื่องาน หากมีให้เลือกกรุณาเลือกจากตัวเลือก)";
  box.style.display = needs ? "" : "none";
  // ล้างค่าเมื่อซ่อน ไม่งั้นเปลี่ยนชนิดแล้วงานเก่ายังติดไปกับรายการโดยไม่ตั้งใจ
  if (!needs) {
    const input = box.querySelector("input");
    if (input) input.value = "";
  }
}

/** ผูกให้ฟอร์มปรับตัวเมื่อเปลี่ยนชนิด — ใช้ทั้งหน้าต่างเดี่ยวและหลายรายการ */
function wireKindFields(form) {
  syncKindFields(form);
  const sel = form.querySelector('[name="t_kind"]');
  if (sel) sel.onchange = () => syncKindFields(form);
}

function editRecord(row, onSaved) {
  const opts = (sel) => kinds.map((k) =>
    '<option value="' + k.id + '"' + (k.id === sel ? " selected" : "") + ">"
    + typeInfo(k.recordType).short + " · " + esc(k.name) + "</option>").join("");
  const owner = row ? (staffList.find((p) => p.id === row.staffId)?.name ?? "") : "";

  $("#dlgForm").innerHTML =
    "<h2 style='margin:0 0 14px;font-size:17px'>" + (row ? "แก้ไขรายการ" : "เพิ่มรายการ") + "</h2>"
    /* กล่องคำสั่งไปราชการ — โผล่เฉพาะหมวด "อื่นๆ" ดู syncKindFields */
    + '<div class="orderbox" id="orderBox" style="display:none">'
      + '<label><span class="req" id="orderReq">*</span> คำสั่งไปราชการ<span class="reqnote" id="orderOptional"> (ถ้ามี)</span></label>'
      + '<div class="orderline"><span>คำสั่งที่</span>'
      + '<input name="t_order_no" id="fOrderNo" maxlength="3" placeholder="112" inputmode="numeric">'
      + '<span>/</span>'
      + '<input name="t_order_year" id="fOrderYear" maxlength="4" placeholder="2569" inputmode="numeric"></div>'
      + '<p class="muted" id="orderInfo" style="margin:8px 0 0"></p></div>'
    + '<div class="field" id="ownerField"><label><span class="req">*</span> <span id="ownerWord">ชื่อผู้รายงาน</span> <span class="reqnote">(จำเป็น)</span></label>'
    + '<input name="t_owner" id="fOwner" required value="' + esc(owner) + '"></div>'
    /* พร้อมด้วย — ต่อจากช่องข้าพเจ้า โผล่เฉพาะหมวด "อื่นๆ" */
    + '<div class="field" id="withBox" style="display:none"><label>พร้อมด้วย</label>'
      + '<div class="chipsinput" id="withWrap"><span id="withChips"></span>'
      + '<input id="fWith" placeholder="พิมพ์ชื่อครูแล้วเลือก · เคาะเว้นวรรคเพื่อขึ้นชื่อถัดไป"></div>'
      + '<p class="muted" id="withHint" style="margin:6px 0 0;font-size:12px"></p></div>' 
    + '<div class="field" id="kindField"><label><span class="req">*</span> ประเภท <span class="reqnote">(จำเป็น)</span></label><select name="t_kind">' + opts(row?.kindId) + "</select></div>"
    + '<div class="field" id="titleField"><label id="lblTitle"><span class="req">*</span> เรื่อง <span class="reqnote">(จำเป็น)</span></label>'
    + '<input name="t_title" id="fTitle" required value="' + esc(row?.title ?? "") + '"></div>'
    + '<div class="field" id="evField"><label>งาน (พิมพ์ชื่องาน หากมีให้เลือกกรุณาเลือกจากตัวเลือก)</label>'
    + '<input name="t_event" id="fEvent" value="' + esc(row?.eventName ?? "") + '"></div>'
    + '<div class="field"><label>หน่วยงานที่จัด</label><input name="t_org" id="fOrg" value="' + esc(row?.organizer ?? "") + '"></div>'
    + '<div class="row2"><div class="field"><label><span class="req">*</span> วันที่เริ่ม <span class="reqnote">(จำเป็น)</span></label>'
    + '<input name="t_start" required placeholder="วว/ดด/ปปปป" value="' + esc(dateToInput(row?.startDate)) + '"></div>'
    + '<div class="field"><label>ถึงวันที่ (ไม่บังคับ)</label>'
    + '<input name="t_end" placeholder="เว้นว่างได้" value="' + esc(dateToInput(row?.endDate)) + '"></div></div>'
    + '<p class="muted" style="margin:-6px 0 12px;font-size:12px">รูปแบบวัน เดือน ปี พิมพ์ได้ทั้ง พ.ศ. และ ค.ศ. เช่น 24/07/2569 หรือ 2026-07-24</p>'
    + '<div class="row2"><div class="field"><label>สถานที่</label><input name="t_venue" id="fVenue" value="' + esc(row?.venue ?? "") + '"></div>'
    + '<div class="field" id="hoursField"><label>จำนวนชั่วโมง (ไม่บังคับ)</label><input type="number" name="t_hours" min="1" value="' + esc(row?.hours ?? "") + '"></div></div>'
    + '<div class="field"><label><span class="req">*</span> ภาพหลักฐาน — เกียรติบัตรหรือภาพกิจกรรม (ได้ 1 ภาพ) '
    + '<span class="reqnote">(จำเป็น)</span>'
    + (row?.driveViewUrl ? ' <a href="' + esc(row.driveViewUrl) + '" target="_blank" rel="noopener">(ดูไฟล์เดิม)</a>' : "")
    + "</label>"
    + '<input type="file" id="fImage" accept="image/*"></div>'
    + '<div class="field"><label>ภาพเพิ่มเติม (ไม่บังคับ · อีก 1 ภาพ)'
    + (row?.extraDriveViewUrl ? ' <a href="' + esc(row.extraDriveViewUrl) + '" target="_blank" rel="noopener">(ดูไฟล์เดิม)</a>' : "")
    + "</label>"
    + '<input type="file" id="fImage2" accept="image/*"></div>' 

    + tagField(row?.tags, (row?.eventTags || []).length
        ? "งานนี้ให้แท็ก #" + (row.eventTags || []).join(" #") + " มาอยู่แล้ว แก้ได้ที่เมนูชื่องาน"
        : "")
    + '<div class="err" id="dlgErr"></div>'
    + '<div style="display:flex;gap:8px;justify-content:flex-end;margin-top:14px">'
    + '<button type="button" id="cancel" class="btn ghost">ยกเลิก</button>'
    + '<button id="save" class="btn">บันทึก</button></div>';

  $("#dlg").showModal();
  paintTagField();

  // กล่องคำสั่งไปราชการ — ปีตั้งต้นเป็นปี พ.ศ. ปัจจุบัน แก้ได้
  withStaff = [];
  paintWith();
  if (!$("#fOrderYear").value) {
    $("#fOrderYear").value = String(new Date().getFullYear() + 543);
  }
  $("#fOrderNo").onblur = lookupOrder;
  $("#fOrderYear").onblur = lookupOrder;
  attachSuggest($("#fWith"), "staff");
  wireWithField();

  attachSuggest($("#fOwner"), "staff");
  attachSuggest($("#fTitle"), "title");
  attachSuggest($("#fEvent"), "event");
  wireKindFields($("#dlgForm"));
  attachSuggest($("#fOrg"), "organizer");
  attachSuggest($("#fVenue"), "venue");
  // ปุ่มยกเลิกต้องเป็น type=button — ถ้าเป็น submit เบราว์เซอร์จะตรวจ required
  // ของช่องอื่นก่อน แล้วบล็อกการปิดหน้าต่างเมื่อฟอร์มยังกรอกไม่ครบ
  $("#cancel").onclick = () => $("#dlg").close();
  $("#save").onclick = async (e) => {
    e.preventDefault();
    const start = parseDateInput(fieldValue($("#dlgForm"), "t_start"));
    const end = parseDateInput(fieldValue($("#dlgForm"), "t_end"));
    if (start === null || start === "") { $("#dlgErr").textContent = "วันที่เริ่มไม่ถูกต้อง — พิมพ์เช่น 24/07/2569"; return; }
    if (end === null) { $("#dlgErr").textContent = "ถึงวันที่ไม่ถูกต้อง — เว้นว่างได้ถ้าไม่มี"; return; }
    if (end && end < start) { $("#dlgErr").textContent = "ถึงวันที่ต้องไม่ก่อนวันที่เริ่ม"; return; }

    const body = {
      ownerName: String(fieldValue($("#dlgForm"), "t_owner")).trim(), kindId: Number(fieldValue($("#dlgForm"), "t_kind")),
      title: String(fieldValue($("#dlgForm"), "t_title")).trim(), startDate: start,
      organizer: String(fieldValue($("#dlgForm"), "t_org")).trim() || null,
      venue: String(fieldValue($("#dlgForm"), "t_venue")).trim() || null,
      endDate: end || null,
      hours: fieldValue($("#dlgForm"), "t_hours") ? Number(fieldValue($("#dlgForm"), "t_hours")) : null,
      tags: readTags(),
      eventName: fieldValue($("#dlgForm"), "t_event").trim(),
      // เลขคำสั่งของหมวดพัฒนาตนเอง/รางวัล — เก็บไว้อ้างอิงเฉย ๆ ไม่ถูกคำสั่งทับทีหลัง
      ...orderInput(),
    };
    // หมวดอื่นๆ กรอกเรื่องในช่องเดียว (ช่องงาน) — ย้ายค่ามาเป็นชื่อเรื่องของรายการ
    const pickedKind = kinds.find((k) => k.id === body.kindId);
    if (pickedKind && pickedKind.recordType === "other") {
      body.title = body.eventName;
      body.eventName = "";
    }
    if (!body.title) { $("#dlgErr").textContent = "ต้องกรอกเรื่อง"; return; }
    if (!body.ownerName) { $("#dlgErr").textContent = "ต้องพิมพ์ชื่อเจ้าของผลงาน"; return; }
    /**
     * ภาพเป็นช่องบังคับ แต่บังคับเฉพาะตอนที่ยังไม่มีภาพอยู่แล้ว
     * ไม่งั้นเปิดแก้รายการเก่าทีไรก็ต้องอัปไฟล์ใหม่ทุกครั้ง ทั้งที่ไฟล์เดิมอยู่ครบ
     */
    if (!$("#fImage").files[0] && !(row && (row.driveViewUrl || row.imageFilename))) {
      $("#dlgErr").textContent = "ต้องแนบภาพหลักฐาน 1 ภาพ";
      return;
    }
    /**
     * หมวด "อื่นๆ" (ไปราชการ/ควบคุมนักเรียน) เดินคนละทางกับรายการปกติ
     *
     * รายละเอียดงานเก็บที่แถวคำสั่ง แล้วระบบสร้างรายการให้ทุกคนที่มีชื่อคนละแถว
     * จึงเรียก /travel-orders/report แทน /records แล้วแนบภาพที่ระดับคำสั่ง
     */
    const kindRow = kinds.find((k) => k.id === body.kindId);
    if (kindRow && kindRow.recordType === "other") {
      const orderNo = String($("#fOrderNo").value || "").trim();
      const orderYear = String($("#fOrderYear").value || "").trim();
      if (!orderNo || !orderYear) {
        $("#dlgErr").textContent = "ต้องกรอกเลขที่คำสั่งไปราชการและปี พ.ศ.";
        return;
      }
      const done = busy($("#save"));
      try {
        const res = await api("/travel-orders/report", {
          method: "POST",
          body: JSON.stringify({
            orderNo: orderNo, orderYear: Number(orderYear), kindId: body.kindId,
            ownerName: body.ownerName, withNames: withStaff,
            title: body.title, venue: body.venue, organizer: body.organizer,
            startDate: body.startDate, endDate: body.endDate,
          }),
        });
        const main = $("#fImage").files[0];
        const extra = $("#fImage2").files[0];
        if (main || extra) $("#save").textContent = "กำลังแนบภาพ…";
        if (main) await uploadOrderImage(res.orderId, main, "main");
        if (extra) await uploadOrderImage(res.orderId, extra, "extra");
        $("#dlg").close();
        if (onSaved) onSaved(false);
        alert("บันทึกแล้ว — สร้างรายงานให้ " + res.created + " คนในคำสั่งนี้");
      } catch (err) { done(); $("#dlgErr").textContent = err.message; }
      return;
    }

    const done = busy($("#save"));
    try {
      const saved = row
        ? (await api("/records/" + row.id, { method: "PATCH", body: JSON.stringify(body) }), row.id)
        : (await api("/records", { method: "POST", body: JSON.stringify(body) })).id;
      const picked = $("#fImage").files[0];
      const picked2 = $("#fImage2").files[0];
      if (picked || picked2) $("#save").textContent = "กำลังแนบภาพ…";
      if (picked) {
        const warn = await uploadRecordImage(saved, picked);
        if (warn) alert(warn);
      }
      if (picked2) {
        const warn2 = await uploadRecordImage(saved, picked2, "extra");
        if (warn2) alert(warn2);
      }
      allTags = await api("/tags");
      $("#dlg").close();
      if (onSaved) onSaved(false);
    } catch (err) { done(); $("#dlgErr").textContent = err.message; }
  };
}

/**
 * ส่งไฟล์ภาพขึ้นให้ทุกรายการในคำสั่งไปราชการเดียวกัน
 * ภาพคำสั่งเป็นใบเดียวกันของทุกคน จึงแนบทีเดียวแล้วกระจายให้ครบ
 */
async function uploadOrderImage(orderId, file, slot) {
  const form = new FormData();
  form.append("file", file, file.name);
  const res = await fetch("/api/admin/travel-orders/" + orderId + "/image?slot=" + slot, {
    method: "POST", body: form,
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    alert("แนบภาพไม่สำเร็จ: " + (err.error || res.status));
    return;
  }
  const body = await res.json();
  if (body.warning) alert(body.warning);
}

/**
 * ส่งไฟล์ภาพขึ้นให้รายการหนึ่ง — คืนข้อความเตือนถ้ามี ไม่โยน error
 * ภาพเป็นของประกอบ ผลงานถูกบันทึกไปแล้ว อัปไม่ขึ้นไม่ควรทำให้ทั้งงานล้ม
 */
async function uploadRecordImage(recordId, file, slot) {
  const form = new FormData();
  form.append("file", file, file.name);
  const res = await fetch("/api/admin/records/" + recordId + "/image"
    + (slot === "extra" ? "?slot=extra" : ""), {
    method: "POST", body: form,
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    return "แนบภาพไม่สำเร็จ: " + (err.error || res.status);
  }
  return (await res.json()).warning || "";
}

/**
 * เพิ่มหลายรายการที่เป็นงานเดียวกัน แต่คนละคน
 *
 * เกียรติบัตรงานเดียวกันมักออกให้ครูหลายคนพร้อมกัน รายละเอียดเหมือนกันหมด
 * ต่างแค่ชื่อผู้รับ — กรอกรายละเอียดครั้งเดียวแล้วแนบหลายใบ จึงเร็วกว่ามาก
 * ชื่อเจ้าของอ่านจากใบไม่ได้เพราะหน้านี้ไม่ได้เรียกโมเดล ผู้ดูแลพิมพ์เองทีละใบ
 */
function bulkAdd(onSaved) {
  /**
   * หน้าต่างเพิ่มหลายรายการไม่รับหมวด "อื่นๆ"
   * หมวดนั้นต้องผูกกับเลขที่คำสั่งและสร้างรายการให้ทุกคนในคำสั่งอยู่แล้ว
   * ซึ่งคือสิ่งที่หน้าต่างนี้พยายามทำแบบหยาบ ๆ — ปล่อยให้เลือกได้จะได้รายการที่ไม่มีคำสั่งผูกอยู่
   */
  const kindOpts = kinds.filter((k) => k.recordType !== "other").map((k) =>
    '<option value="' + k.id + '">'
    + typeInfo(k.recordType).short
    + " · " + esc(k.name) + "</option>").join("");

  $("#dlgForm").innerHTML =
    "<h2 style='margin:0 0 4px;font-size:17px'>เพิ่มหลายรายการ</h2>"
    + '<p class="muted" style="margin:0 0 14px;font-size:13px">'
    + "รายละเอียดใช้ร่วมกันทุกใบ ต่างกันแค่ชื่อเจ้าของ · หมวดอื่นๆ (ไปราชการ) ให้ใช้ปุ่มเพิ่มรายการปกติ</p>"
    + '<div class="field"><label>ชนิดกิจกรรม</label><select name="t_kind">' + kindOpts + "</select></div>"
    /* เลขที่คำสั่งใช้ร่วมกันทุกใบในชุด — ไม่บังคับ เหมือนหน้าต่างเพิ่มรายการเดี่ยว */
    + '<div class="orderbox" id="orderBox">'
      + '<label>คำสั่งไปราชการ <span class="reqnote">(ถ้ามี)</span></label>'
      + '<div class="orderline"><span>คำสั่งที่</span>'
      + '<input name="t_order_no" id="fOrderNo" maxlength="3" placeholder="112" inputmode="numeric">'
      + '<span>/</span>'
      + '<input name="t_order_year" id="fOrderYear" maxlength="4" placeholder="2569" inputmode="numeric"></div>'
      + '<p class="muted" id="orderInfo" style="margin:8px 0 0"></p></div>'
    + '<div class="field" id="titleField"><label id="lblTitle"><span class="req">*</span> เรื่อง <span class="reqnote">(จำเป็น)</span></label>'
    + '<input name="t_title" id="bTitle" required></div>'
    + '<div class="field" id="evField"><label>งาน (พิมพ์ได้ ถ้าไม่ตรงจะนับเป็นงานใหม่)</label>'
    + '<input name="t_event" id="bEvent"></div>'
    + '<div class="field"><label>หน่วยงานที่จัด</label><input name="t_org" id="bOrg"></div>'
    + '<div class="row2"><div class="field"><label><span class="req">*</span> วันที่เริ่ม <span class="reqnote">(จำเป็น)</span></label>'
    + '<input name="t_start" required placeholder="วว/ดด/ปปปป"></div>'
    + '<div class="field"><label>ถึงวันที่ (ไม่บังคับ)</label>'
    + '<input name="t_end" placeholder="เว้นว่างได้"></div></div>'
    + '<div class="row2"><div class="field"><label>สถานที่</label><input name="t_venue" id="bVenue"></div>'
    + '<div class="field"><label>จำนวนชั่วโมง</label><input type="number" name="t_hours" min="1"></div></div>'
    + tagField([], "")
    + '<div class="field"><label>เกียรติบัตรทั้งหมด (เลือกได้หลายไฟล์)</label>'
    + '<input type="file" id="bFiles" accept="image/*" multiple></div>'
    + '<div id="bRows"></div>'
    + '<div class="err" id="dlgErr"></div>'
    + '<div style="display:flex;gap:8px;justify-content:flex-end;margin-top:14px">'
    + '<button type="button" id="cancel" class="btn ghost">ยกเลิก</button>'
    + '<button id="save" class="btn">บันทึกทั้งหมด</button></div>';

  $("#dlg").showModal();
  paintTagField();
  withStaff = [];
  if (!$("#fOrderYear").value) {
    $("#fOrderYear").value = String(new Date().getFullYear() + 543);
  }
  $("#fOrderNo").onblur = lookupOrder;
  $("#fOrderYear").onblur = lookupOrder;

  attachSuggest($("#bTitle"), "title");
  attachSuggest($("#bEvent"), "event");
  attachSuggest($("#bOrg"), "organizer");
  attachSuggest($("#bVenue"), "venue");
  wireKindFields($("#dlgForm"));
  $("#cancel").onclick = () => $("#dlg").close();

  let picked = [];
  $("#bFiles").onchange = () => {
    picked = [...$("#bFiles").files];
    $("#bRows").innerHTML = picked.length === 0 ? "" :
      '<p class="muted" style="margin:10px 0 6px;font-size:13px">'
      + "พิมพ์ชื่อเจ้าของของแต่ละใบ ตามชื่อที่ปรากฏบนเกียรติบัตร</p>"
      + picked.map((f, i) =>
          '<div class="bulkrow"><img src="' + URL.createObjectURL(f) + '" alt="">'
          + '<div class="grow"><input data-owner="' + i + '" placeholder="ชื่อ-นามสกุล">'
          + '<div class="muted" style="font-size:11px;margin-top:2px">' + esc(f.name) + "</div></div>"
          + '<span class="muted bulkstate" data-state="' + i + '"></span></div>').join("");
    for (const el of document.querySelectorAll("[data-owner]")) attachSuggest(el, "staff");
  };

  $("#save").onclick = async (e) => {
    e.preventDefault();
    const start = parseDateInput(fieldValue($("#dlgForm"), "t_start"));
    const end = parseDateInput(fieldValue($("#dlgForm"), "t_end"));
    if (start === null || start === "") { $("#dlgErr").textContent = "วันที่เริ่มไม่ถูกต้อง"; return; }
    if (end === null) { $("#dlgErr").textContent = "ถึงวันที่ไม่ถูกต้อง — เว้นว่างได้"; return; }
    const title = String(fieldValue($("#dlgForm"), "t_title")).trim();
    if (!title) { $("#dlgErr").textContent = "ต้องกรอกเรื่อง"; return; }
    if (picked.length === 0) { $("#dlgErr").textContent = "ยังไม่ได้เลือกไฟล์เกียรติบัตร"; return; }

    const owners = [...document.querySelectorAll("[data-owner]")].map((el) => el.value.trim());
    if (owners.some((v) => !v)) { $("#dlgErr").textContent = "ยังมีใบที่ยังไม่ได้พิมพ์ชื่อเจ้าของ"; return; }

    const shared = {
      kindId: Number(fieldValue($("#dlgForm"), "t_kind")), title, startDate: start,
      organizer: String(fieldValue($("#dlgForm"), "t_org")).trim() || null,
      venue: String(fieldValue($("#dlgForm"), "t_venue")).trim() || null,
      endDate: end || null,
      hours: fieldValue($("#dlgForm"), "t_hours") ? Number(fieldValue($("#dlgForm"), "t_hours")) : null,
      tags: readTags(),
      eventName: fieldValue($("#dlgForm"), "t_event").trim(),
      // เลขคำสั่งของหมวดพัฒนาตนเอง/รางวัล — เก็บไว้อ้างอิงเฉย ๆ ไม่ถูกคำสั่งทับทีหลัง
      ...orderInput(),
    };

    const done = busy($("#save"), "กำลังบันทึก…");
    let failed = 0;
    // ทีละใบ ไม่ยิงพร้อมกัน — ใบที่พลาดจะได้บอกได้ว่าใบไหน และไม่ถล่ม Drive พร้อมกัน
    for (let i = 0; i < picked.length; i += 1) {
      const state = document.querySelector('[data-state="' + i + '"]');
      state.textContent = "กำลังบันทึก…";
      $("#save").textContent = "กำลังบันทึก " + (i + 1) + "/" + picked.length + "…";
      try {
        const made = await api("/records", { method: "POST",
          body: JSON.stringify({ ...shared, ownerName: owners[i] }) });
        const warn = await uploadRecordImage(made.id, picked[i]);
        state.textContent = warn ? "⚠️ " + warn : "✅ บันทึกแล้ว";
      } catch (err) {
        state.textContent = "❌ " + err.message;
        failed += 1;
      }
    }
    done();

    allTags = await api("/tags");
    if (failed === 0) { $("#dlg").close(); if (onSaved) onSaved(false); }
    else { $("#dlgErr").textContent = "มี " + failed + " ใบที่ยังไม่สำเร็จ แก้ชื่อแล้วกดบันทึกใหม่ได้"; }
  };
}

/* ── จัดการบุคลากร ─────────────────────────────────────────────── */
async function showStaff() {
  const rows = await api("/staff");
  $("#main").innerHTML = '<div class="bar"><button class="btn" id="addStaff">+ เพิ่มบุคลากร</button>'
    + '<span class="muted">ทั้งหมด ' + rows.length + " คน · มีรหัสแล้ว "
    + rows.filter((r) => r.pin).length + " คน · อยู่ในลำดับรักษาการ "
    + rows.filter((r) => r.actingOrder).length + " คน</span></div>"
    + '<div class="wrap"><table><thead><tr><th>ชื่อ</th><th>หน้าที่</th><th>รหัส</th>'
    + "<th>บัญชี LINE</th><th>ผูกเมื่อ</th><th>ผลงาน</th><th></th></tr></thead><tbody>"
    + rows.map((r) =>
        "<tr><td>" + esc(r.name)
        + (r.isActive ? "" : ' <span class="pill off">พ้นหน้าที่</span>')
        /* คนที่อยู่ในลำดับรักษาการมีไม่กี่คน ใส่เป็นป้ายข้างชื่อพอ ไม่ต้องเปลืองทั้งคอลัมน์ */
        + (r.actingOrder ? ' <span class="pill">รักษาการลำดับ ' + r.actingOrder + "</span>" : "")
        + "</td>"
        + '<td class="muted">' + esc(r.jobTitle || "—") + "</td>"
        /* ไม่โชว์ตัวเลขในตาราง — เปิดดูได้ในหน้าต่างแก้ไข จะได้ไม่ติดไปกับภาพหน้าจอ */
        + "<td>" + (r.pin
            ? '<span class="pill ok">ตั้งแล้ว</span>'
            : '<span class="muted">—</span>') + "</td>"
        + "<td>" + (r.lineUserId
            ? '<span class="pill ' + (r.lineActive ? "ok" : "off") + '">'
              + (r.lineActive ? "ผูกแล้ว" : "เลิกติดตาม") + "</span> "
              + '<span class="muted">' + esc(r.lineDisplayName || "") + "</span>"
            : '<span class="muted">ยังไม่ผูก</span>') + "</td>"
        + '<td class="muted">' + (r.linkedAt ? thDate(r.linkedAt) : "—") + "</td>"
        + "<td>" + r.recordCount + "</td>"
        + '<td style="white-space:nowrap">'
        + '<button class="btn ghost sm" data-edit="' + r.id + '">แก้ไข</button> '
        + (r.lineUserId
            ? '<button class="btn danger sm" data-unlink="' + r.id + '">ปลดบัญชี</button>' : "") + "</td></tr>")
      .join("") + "</tbody></table></div>";

  $("#addStaff").onclick = () => editStaff(null);

  for (const b of document.querySelectorAll("[data-edit]"))
    b.onclick = () => editStaff(rows.find((r) => r.id === Number(b.dataset.edit)));

  for (const b of document.querySelectorAll("[data-unlink]"))
    b.onclick = async () => {
      const row = rows.find((r) => r.id === Number(b.dataset.unlink));
      if (!confirm("ปลดบัญชี LINE ของ " + row.name + " ?\n\nผลงานที่บันทึกไว้ยังอยู่ครบ ครูผูกใหม่จากเครื่องใหม่ได้")) return;
      await api("/staff/" + row.id + "/line", { method: "DELETE" });
      showStaff();
    };
}

/**
 * แก้ข้อมูลบุคลากรทีละคน
 *
 * ชื่อกับนามสกุลคือสิ่งที่ระบบใช้จับคู่ตอนครูพิมพ์ชื่อเข้ามาทาง LINE และตอนอ่านชื่อ
 * จากเกียรติบัตร แก้แล้วมีผลกับการจับคู่ครั้งต่อไปทันที (ผลงานเก่ายังผูกกับคนเดิม
 * เพราะผูกด้วยรหัส ไม่ได้ผูกด้วยชื่อ)
 */
function editStaff(row) {
  // row = null คือกำลังเพิ่มคนใหม่ — ใช้หน้าต่างเดียวกัน ต่างกันแค่ค่าตั้งต้นกับปลายทางตอนบันทึก
  const isNew = !row;
  row = row || { prefix: "", firstName: "", lastName: "", jobTitle: "", pin: "",
    actingOrder: null, phone: "", email: "", isActive: true, recordCount: 0, lineUserId: null };

  $("#dlgForm").innerHTML =
    "<h2 style='margin:0 0 14px;font-size:17px'>" + (isNew ? "เพิ่มบุคลากร" : "แก้ไขข้อมูลบุคลากร") + "</h2>"
    + '<div class="row2"><div class="field"><label>คำนำหน้า</label>'
    + '<input name="s_prefix" value="' + esc(row.prefix ?? "") + '" placeholder="นาย / นาง / นางสาว"></div>'
    + '<div class="field"><label><span class="req">*</span> ชื่อ <span class="reqnote">(จำเป็น)</span></label>'
    + '<input name="s_first" required value="' + esc(row.firstName ?? "") + '"></div></div>'
    + '<div class="field"><label><span class="req">*</span> นามสกุล <span class="reqnote">(จำเป็น)</span></label>'
    + '<input name="s_last" required value="' + esc(row.lastName ?? "") + '"></div>'
    + '<div class="field"><label>หน้าที่ / ตำแหน่ง</label>'
    + '<input name="s_job" value="' + esc(row.jobTitle ?? "") + '"></div>'
    + '<div class="field"><label>ลำดับรักษาการแทน ผอ. (ไม่บังคับ)</label>'
    + '<input name="s_acting" inputmode="numeric" style="width:90px;text-align:center" value="'
    + esc(row.actingOrder == null ? "" : String(row.actingOrder)) + '">'
    + '<p class="muted" style="margin:4px 0 0;font-size:12px">'
    + "ใส่ 1 ให้คนที่ลงนามแทนเป็นคนแรกเมื่อ ผอ. ไม่อยู่ แล้วไล่ 2 3 4 ตามลำดับ · เว้นว่างถ้าไม่อยู่ในลำดับ<br>"
    + "กุ้บกิ้บใช้ลำดับนี้เลือกผู้ลงนามตอนร่างหนังสือราชการ</p></div>"
    + '<div class="field"><label>รหัส 6 หลัก (ไม่บังคับ)</label>'
    + '<div style="display:flex;gap:8px;align-items:center">'
    + '<input name="s_pin" id="sPin" maxlength="6" inputmode="numeric" style="width:120px;text-align:center;letter-spacing:3px" value="' + esc(row.pin ?? "") + '">'
    + '<button type="button" class="btn ghost sm" id="genPin">สุ่มรหัส</button></div>'
    + '<p class="muted" style="margin:4px 0 0;font-size:12px">'
    + "ห้ามซ้ำกับคนอื่น · เว้นว่างได้ถ้ายังไม่ต้องการตั้ง · ระบบยังไม่ได้ใช้รหัสนี้ยืนยันตัวตนที่ไหน</p></div>"
    + '<div class="row2"><div class="field"><label>โทรศัพท์</label>'
    + '<input name="s_phone" value="' + esc(row.phone ?? "") + '"></div>'
    + '<div class="field"><label>อีเมล</label>'
    + '<input name="s_email" value="' + esc(row.email ?? "") + '"></div></div>'
    + '<div class="field"><label><input type="checkbox" id="sActive"'
    + (row.isActive ? " checked" : "") + '> ยังปฏิบัติหน้าที่อยู่</label>'
    + '<p class="muted" style="margin:4px 0 0;font-size:12px">'
    + "เอาเครื่องหมายออกเมื่อย้าย เกษียณ หรือลาออก — ผลงานที่บันทึกไว้ยังอยู่ครบ</p></div>"
    + (isNew ? "" : '<p class="muted" style="font-size:12px">ผลงานของคนนี้ในระบบ: ' + row.recordCount + " รายการ"
        + (row.lineUserId ? " · ผูกบัญชี LINE แล้ว" : " · ยังไม่ผูกบัญชี LINE") + "</p>")
    + '<div class="err" id="dlgErr"></div>'
    + '<div style="display:flex;gap:8px;justify-content:flex-end;margin-top:14px">'
    + '<button type="button" id="cancel" class="btn ghost">ยกเลิก</button>'
    + '<button id="save" class="btn">บันทึก</button></div>';

  $("#dlg").showModal();
  $("#cancel").onclick = () => $("#dlg").close();
  $("#genPin").onclick = async () => {
    try { $("#sPin").value = (await api("/staff/pin")).pin; }
    catch (err) { $("#dlgErr").textContent = err.message; }
  };

  $("#save").onclick = async (e) => {
    e.preventDefault();
    const form = $("#dlgForm");
    const body = {
      prefix: String(fieldValue(form, "s_prefix")).trim(),
      firstName: String(fieldValue(form, "s_first")).trim(),
      lastName: String(fieldValue(form, "s_last")).trim(),
      jobTitle: String(fieldValue(form, "s_job")).trim(),
      actingOrder: String(fieldValue(form, "s_acting")).trim(),
      pin: String(fieldValue(form, "s_pin")).trim(),
      phone: String(fieldValue(form, "s_phone")).trim(),
      email: String(fieldValue(form, "s_email")).trim(),
      isActive: $("#sActive").checked,
    };
    if (!body.firstName || !body.lastName) {
      $("#dlgErr").textContent = "ต้องกรอกทั้งชื่อและนามสกุล";
      return;
    }
    if (body.pin && !/^\d{6}$/.test(body.pin)) {
      $("#dlgErr").textContent = "รหัสต้องเป็นตัวเลข 6 หลักพอดี";
      return;
    }
    if (body.actingOrder && !/^\d{1,2}$/.test(body.actingOrder)) {
      $("#dlgErr").textContent = "ลำดับรักษาการต้องเป็นตัวเลข เช่น 1 2 3";
      return;
    }
    const done = busy($("#save"));
    try {
      if (isNew) await api("/staff", { method: "POST", body: JSON.stringify(body) });
      else await api("/staff/" + row.id, { method: "PATCH", body: JSON.stringify(body) });
      $("#dlg").close();
      showStaff();
    } catch (err) { done(); $("#dlgErr").textContent = err.message; }
  };
}

/* เก็บไว้แม้ยังไม่มีทางเข้าจากเมนู — เจ้าของระบบขอถอดออกชั่วคราว ค่อยใส่กลับทีหลัง */
/**
 * การจัดหมวดหมู่ — ชนิดกิจกรรม · หน่วยงาน · ชื่องาน · แท็ก
 *
 * สี่บัญชีนี้คือของที่ใช้ร่วมกันทั้งระบบ น้องมุดสังเลือกชนิดกิจกรรมจากที่นี่
 * และรายงานทุกใบจัดกลุ่มด้วยหน่วยงานกับชื่องานจากที่นี่ — สะกดต่างกันนิดเดียว
 * ก็กลายเป็นคนละรายการทันที หน้านี้จึงมีหน้าที่หลักคือ **ผสานของที่ซ้ำกัน**
 * (เปลี่ยนชื่อให้ตรงกับที่มีอยู่แล้ว = ระบบย้ายทุกอย่างมารวมกันให้เอง)
 *
 * เลขที่แสดงคือจำนวนที่อ้างถึงอยู่ ใช้ตัดสินว่าอันไหนคือตัวหลักก่อนผสาน
 * และกันการลบของที่ยังมีคนใช้ (ฝั่งเซิร์ฟเวอร์ปฏิเสธให้อีกชั้น)
 */
const TAX_TABS = [
  { id: "kinds", label: "ชนิดกิจกรรม" },
  { id: "organizers", label: "หน่วยงาน" },
  { id: "events", label: "ชื่องาน/รายการ" },
  { id: "tags", label: "แท็ก" },
];

let taxTab = "kinds";
/** รหัสงานที่กางดูรายการอยู่ — ทีละงานเดียว */
let taxOpen = null;
/** คำค้นของแท็บชื่องาน/รายการ — รายการกำพร้ามีได้หลายร้อยใบ */
let taxSearch = "";

/** กางดูได้เฉพาะชื่องานที่มีรายการอยู่ — หน่วยงานผูกแบบหลายต่อหลาย ต้องใช้ตัวกรองคนละตัว */
function canOpen(row) {
  return taxTab === "events" && Boolean(row.useCount);
}

/** แท็กเป็นตัวหนังสือต่อท้ายชื่อ — แก้ในหน้าต่าง ไม่ใช่ช่องกรอกในตาราง */
function taxTagText(tags) {
  return (tags || []).length
    ? ' <span class="taxtagtext">#' + (tags || []).map(esc).join(" #") + "</span>"
    : "";
}

/** จำนวนที่อ้างถึง — แท็กติดได้ทั้งกับงานและกับผลงาน จึงต้องบอกแยก */
function taxUse(row) {
  if (row.eventCount === undefined) return row.useCount || 0;
  return (row.recordCount || 0) + " ผลงาน · " + (row.eventCount || 0) + " งาน";
}

function typeLabel(id) {
  const found = recordTypes.find((t) => t.id === id);
  return found ? found.short || found.label : id;
}

/** โหลดบัญชีที่หน้าอื่นใช้ร่วมกันใหม่ — แก้ชื่อชนิดแล้วฟอร์มเพิ่มรายการต้องเห็นทันที */
async function reloadLists() {
  [kinds, allTags] = await Promise.all([api("/kinds"), api("/tags")]);
}

/**
 * การจัดหมวดหมู่ — ชนิดกิจกรรม · หน่วยงาน · ชื่องาน/รายการ · แท็ก
 *
 * สี่บัญชีนี้คือของที่ใช้ร่วมกันทั้งระบบ สะกดต่างกันนิดเดียวก็กลายเป็นคนละรายการ
 * หน้านี้จึงมีหน้าที่หลักคือ **ผสานของที่ซ้ำกัน** — แก้ชื่อให้ตรงกับที่มีอยู่แล้ว
 * เท่ากับสั่งผสาน ระบบย้ายผลงานมารวมให้เอง
 *
 * แท็บ "ชื่องาน/รายการ" มีสองชั้น: งานก่อน แล้วตามด้วยรายการที่ไม่มีงานครอบ
 * — ใบส่วนใหญ่ไม่มีงานครอบ แต่ชื่อของมันก็สะกดผิดได้เหมือนกัน
 */
async function showTaxonomy() {
  const isEvents = taxTab === "events";
  const data = await api("/taxonomy" + (isEvents && taxSearch
    ? "?q=" + encodeURIComponent(taxSearch) : ""));
  const rows = data[taxTab] || [];
  const orphans = isEvents ? (data.orphanRecords || []) : [];
  /**
   * กองแท็กที่ให้คลิกเลือกในกล่องแก้ไข อ่านจากคำตอบเดียวกันนี้ ไม่ยิงขอใหม่
   *
   * เข้าหน้านี้ตรง ๆ จาก URL จะไม่เคยผ่านจุดที่โหลด allTags มาก่อน กองแท็ก
   * จึงว่างเปล่าทั้งที่มีแท็กอยู่จริง — คำตอบของ /taxonomy มีรายการแท็กครบอยู่แล้ว
   */
  if ((data.tags || []).length > 0) allTags = data.tags;

  const tabs = TAX_TABS.map((t) =>
    '<button class="btn ' + (t.id === taxTab ? "" : "ghost ") + 'sm" data-tab="' + t.id + '">'
    + esc(t.label) + " " + ((data[t.id] || []).length) + "</button>").join("");

  /* ชนิดกิจกรรมผูกกับหมวด จึงต้องเลือกหมวดตอนเพิ่ม ส่วนอีกสามบัญชีมีแค่ชื่อ */
  const adder = taxTab === "kinds"
    ? '<select id="taxType">' + recordTypes.map((t) =>
        '<option value="' + esc(t.id) + '">' + esc(t.label) + "</option>").join("") + "</select>"
      + '<input id="taxNew" placeholder="ชื่อชนิดใหม่">'
      + '<button class="btn sm" id="taxAdd">เพิ่ม</button>'
    : taxTab === "tags"
      ? '<input id="taxNew" placeholder="ชื่อแท็กใหม่ (ไม่ต้องใส่ #)">'
        + '<button class="btn sm" id="taxAdd">เพิ่ม</button>'
      : isEvents
        ? '<input id="taxQ" placeholder="ค้นชื่องาน ชื่อรายการ หรือชื่อครู" value="'
          + esc(taxSearch) + '" style="min-width:260px">'
          + '<button class="btn sm" id="taxFind">ค้นหา</button>'
        : '<span class="muted">หน่วยงานถูกสร้างเองตอนบันทึกผลงาน '
          + "ที่นี่ใช้แก้ชื่อ ผสานตัวซ้ำ และลบตัวที่ไม่มีใครใช้</span>";

  /* งานกับรายการแก้ด้วยปุ่ม ส่วนบัญชีที่มีแค่ชื่อยังพิมพ์ในตารางได้เลย เร็วกว่า */
  const eventRow = (r) =>
    "<tr" + (taxOpen === r.id ? ' class="open"' : "") + '><td><div class="taxhead">'
    + (canOpen(r)
        ? '<span class="taxcaret" data-open="' + r.id + '">'
          + (taxOpen === r.id ? "⌄" : "›") + "</span>"
        : '<span class="taxcaret"></span>')
    + '<span class="taxlabel"' + (canOpen(r) ? ' data-open="' + r.id + '"' : "") + ">"
    + esc(r.name) + taxTagText(r.tags) + "</span></div></td>"
    + "<td>" + taxUse(r) + "</td>"
    + '<td><button class="btn ghost sm" data-edit-event="' + r.id + '">แก้ไข</button> '
    + '<button class="btn ghost sm" data-del="' + r.id + '">ลบ</button></td></tr>'
    + (taxOpen === r.id
        ? '<tr class="taxsub"><td colspan="3" id="taxSub">กำลังโหลด…</td></tr>' : "");

  const plainRow = (r) =>
    '<tr><td><div class="taxhead">'
    + '<input class="taxname" data-id="' + r.id + '" value="' + esc(r.name) + '">'
    + (taxTab === "kinds" && r.recordType
        ? ' <span class="pill">' + esc(typeLabel(r.recordType)) + "</span>" : "")
    + "</div></td><td>" + taxUse(r) + "</td>"
    + '<td><button class="btn ghost sm" data-save="' + r.id + '">บันทึก</button> '
    + '<button class="btn ghost sm" data-del="' + r.id + '">ลบ</button></td></tr>';

  const orphanRow = (r) =>
    '<tr><td><div class="taxhead"><span class="taxcaret"></span>'
    + '<span class="taxlabel">' + esc(r.title) + taxTagText(r.tags) + "</span></div>"
    + '<div class="taxmeta">' + esc(r.ownerName) + " · "
    + esc(r.dateText || dateToInput(r.startDate)) + "</div></td>"
    + "<td></td>"
    + '<td><button class="btn ghost sm" data-edit-record="' + r.id + '">แก้ไข</button></td></tr>';

  $("#main").innerHTML =
    '<div class="bar" style="margin-bottom:12px">' + tabs + "</div>"
    + '<div class="bar" style="margin-bottom:14px">' + adder + '<span class="muted" id="taxMsg"></span></div>'
    + (rows.length === 0 && orphans.length === 0
        ? '<p class="muted">ยังไม่มีรายการในบัญชีนี้</p>'
        : '<div class="wrap"><table class="taxtable"><thead><tr><th>ชื่อ</th><th>ใช้อยู่</th><th></th></tr></thead><tbody>'
          + rows.map(isEvents ? eventRow : plainRow).join("")
          + (orphans.length > 0
              ? '<tr class="taxdivider"><td colspan="3">รายการที่ไม่ได้อยู่ใต้งานใด ('
                + orphans.length + (orphans.length >= 100 ? "+ — ใช้ช่องค้นหาเพื่อจำกัดให้แคบลง" : "")
                + ")</td></tr>" + orphans.map(orphanRow).join("")
              : "")
          + "</tbody></table></div>");

  for (const b of document.querySelectorAll("[data-tab]"))
    b.onclick = () => { taxTab = b.dataset.tab; taxOpen = null; showTaxonomy(); };

  const find = $("#taxFind");
  if (find) {
    const run = () => { taxSearch = $("#taxQ").value.trim(); taxOpen = null; showTaxonomy(); };
    find.onclick = run;
    $("#taxQ").onkeydown = (e) => { if (e.key === "Enter") run(); };
  }

  for (const b of document.querySelectorAll("[data-open]"))
    b.onclick = () => {
      taxOpen = taxOpen === Number(b.dataset.open) ? null : Number(b.dataset.open);
      showTaxonomy();
    };

  for (const b of document.querySelectorAll("[data-edit-event]"))
    b.onclick = () => taxEdit("events", rows.find((r) => String(r.id) === b.dataset.editEvent));

  for (const b of document.querySelectorAll("[data-edit-record]"))
    b.onclick = () => taxEdit("record", orphans.find((r) => r.id === b.dataset.editRecord));

  const add = $("#taxAdd");
  if (add) add.onclick = async () => {
    const name = $("#taxNew").value.trim();
    if (!name) return;
    try {
      if (taxTab === "kinds") {
        await api("/kinds", { method: "POST",
          body: JSON.stringify({ recordType: $("#taxType").value, name }) });
      } else {
        await api("/tags", { method: "POST", body: JSON.stringify({ name }) });
      }
      await reloadLists();
      showTaxonomy();
    } catch (err) { $("#taxMsg").textContent = err.message; }
  };

  for (const b of document.querySelectorAll("[data-save]"))
    b.onclick = async () => {
      const id = b.dataset.save;
      const name = document.querySelector('.taxname[data-id="' + id + '"]').value.trim();
      if (!name) return;
      try {
        const res = await api("/taxonomy/" + taxTab + "/" + id,
          { method: "PATCH", body: JSON.stringify({ name }) });
        /* ผสานคือผลลัพธ์ที่ตั้งใจ ไม่ใช่ความผิดพลาด — บอกให้ชัดว่าย้ายไปกี่รายการ */
        $("#taxMsg").textContent = res.merged
          ? "ผสานเข้ากับรายการที่มีชื่อนี้อยู่แล้ว ย้ายมา " + (res.moved || 0) + " รายการ"
          : "บันทึกแล้ว";
        await reloadLists();
        setTimeout(showTaxonomy, 900);
      } catch (err) { $("#taxMsg").textContent = err.message; }
    };

  for (const b of document.querySelectorAll("[data-del]"))
    b.onclick = async () => {
      const row = rows.find((r) => String(r.id) === b.dataset.del);
      if (!confirm('ลบ "' + (row ? row.name : "") + '" ทิ้งใช่ไหม')) return;
      try {
        await api("/taxonomy/" + taxTab + "/" + b.dataset.del, { method: "DELETE" });
        await reloadLists();
        showTaxonomy();
      } catch (err) { $("#taxMsg").textContent = err.message; }
    };

  if (taxOpen !== null && isEvents) void paintTaxSub(taxOpen);
}

/**
 * หน้าต่างแก้ไข — ใช้ทั้งงานและรายการ
 *
 * แก้ในบรรทัดได้เฉพาะชื่อ แต่รายการต้องแก้วันที่ได้ด้วย และแท็กก็ยาวเกินกว่าจะ
 * ยัดลงตารางโดยไม่ทำให้อ่านชื่อไม่ออก — รวมมาไว้ที่เดียวจึงเห็นครบและแก้ได้ครบ
 *
 * **งานไม่มีวันที่** เพราะตาราง events มีแค่ id กับ name ตามที่ออกแบบไว้แต่แรก
 * วันที่เป็นของรายการแต่ละใบ ไม่ใช่ของงาน
 */
function taxEdit(kind, row) {
  if (!row) return;
  const isRecord = kind === "record";

  /**
   * เก็บกวาดกล่องเก่าก่อนสร้างใหม่ — **ห้ามพึ่งจังหวะของ event "close"**
   *
   * เบราว์เซอร์ยิง close แบบเข้าคิว ไม่ใช่ทันที กด Esc แล้วกด "แก้ไข" ใบถัดไป
   * ทันที กล่องเก่าจึงยังอยู่ใน DOM ตอนที่กล่องใหม่ถูกสร้าง แล้ว $("#tagBox")
   * กับ $("#tdName") ไปเจอของกล่องเก่าก่อน — กล่องใหม่เลยไม่มีกองแท็กให้คลิก
   * และการบันทึกอ่านค่าจากกล่องที่ปิดไปแล้ว (เจอตอนตรวจด้วยเบราว์เซอร์จริง)
   */
  for (const stale of document.querySelectorAll("dialog.taxdlg")) stale.remove();

  const dlg = document.createElement("dialog");
  dlg.className = "taxdlg";
  dlg.innerHTML =
    "<h2>" + (isRecord ? "แก้ไขรายการ" : "แก้ไขชื่องาน") + "</h2>"
    + '<div class="field"><label>ชื่อ</label>'
    + '<input id="tdName" value="' + esc(isRecord ? row.title : row.name) + '"></div>'
    + (isRecord
        ? '<div class="row2"><div class="field"><label>วันที่เริ่ม</label>'
          + '<input id="tdStart" placeholder="วว/ดด/ปปปป" value="'
          + esc(dateToInput(row.startDate)) + '"></div>'
          + '<div class="field"><label>ถึงวันที่ (ไม่บังคับ)</label>'
          + '<input id="tdEnd" placeholder="เว้นว่างได้" value="'
          + esc(dateToInput(row.endDate)) + '"></div></div>'
          + '<p class="muted" style="margin:-6px 0 12px;font-size:12px">'
          + "พิมพ์ได้ทั้ง พ.ศ. และ ค.ศ. เช่น 24/07/2569 หรือ 2026-07-24</p>"
          /* เลือกจากรายการ ไม่ให้พิมพ์เอง — พิมพ์ผิดตัวเดียวได้งานใหม่ที่ซ้ำกับของเดิม */
          + '<div class="field"><label>อยู่ใต้งาน</label>'
          + '<select id="tdEvent" disabled>'
          + '<option value="">กำลังโหลดรายชื่องาน…</option></select></div>'
        : "")
    + tagField(row.tags, isRecord && (row.eventTags || []).length
        ? "งานนี้ให้แท็ก #" + (row.eventTags || []).join(" #") + " มาอยู่แล้ว แก้ได้ที่เมนูชื่องาน"
        : "")
    + (isRecord
        ? '<p class="muted" style="margin:0 0 10px;font-size:12px">แก้แล้วมีผลกับใบนี้ใบเดียว</p>'
        : '<p class="muted" style="margin:0 0 10px;font-size:12px">'
          + "ตั้งชื่อให้ตรงกับงานที่มีอยู่แล้ว = ผสานสองงานเข้าด้วยกัน</p>")
    + '<div class="err" id="tdErr"></div>'
    + '<div style="display:flex;gap:8px;justify-content:flex-end">'
    + '<button type="button" class="btn ghost" id="tdCancel">ยกเลิก</button>'
    + '<button type="button" class="btn" id="tdSave">บันทึก</button></div>';

  document.body.appendChild(dlg);
  dlg.showModal();
  /**
   * ทิ้งกล่องเมื่อปิด **ไม่ว่าจะปิดด้วยวิธีไหน**
   *
   * กล่องนี้สร้างใหม่ทุกครั้ง (ต่างจากกล่องอื่นในหน้านี้ที่ใช้ #dlg ตัวเดิมซ้ำ)
   * กด Esc ปิดกล่องแต่ไม่ได้ลบโหนดทิ้ง พอเปิดกล่องถัดไปจึงมี id ซ้ำกันสองชุด
   * แล้ว $("#tdName") คว้าของกล่องเก่าที่ปิดไปแล้วมาแทน — บันทึกทับค่าผิดใบ
   * โดยไม่มีอะไรฟ้อง
   */
  dlg.addEventListener("close", () => dlg.remove());
  const close = () => dlg.close();
  $("#tdCancel").onclick = close;

  /**
   * รายชื่องานโหลดทีหลัง ไม่ถ่วงการเปิดกล่อง
   *
   * ดึงสดทุกครั้งแทนที่จะใช้ของที่หน้าโหลดไว้ เพราะรายการในหน้าถูกกรองด้วย
   * ช่องค้นหา ถ้าหยิบมาใช้ตรง ๆ จะเลือกได้เฉพาะงานที่ตรงคำค้น ซึ่งผิด
   * ทั้งที่จุดประสงค์คือย้ายรายการไปไว้ใต้งานอื่น
   */
  if (isRecord) void fillEventPicker(row.eventName || "");
  paintTagField();

  /**
   * แนะนำชื่อที่มีอยู่แล้วตอนพิมพ์ — ที่นี่สำคัญกว่าที่อื่น
   *
   * หน้านี้มีหน้าที่หลักคือ **ผสานของที่ซ้ำกัน** และวิธีสั่งผสานคือพิมพ์ชื่อให้ตรง
   * กับที่มีอยู่แล้วเป๊ะ ๆ การให้พิมพ์เองล้วนจึงขัดกับงานของหน้านี้โดยตรง
   * — พิมพ์ผิดวรรคเดียวก็ได้ของใหม่แทนที่จะผสาน
   */
  attachSuggest($("#tdName"), isRecord ? "title" : "event");

  $("#tdSave").onclick = async () => {
    const name = $("#tdName").value.trim();
    if (!name) { $("#tdErr").textContent = "ชื่อต้องไม่ว่าง"; return; }
    const tags = readTags().slice(0, 20);

    const done = busy($("#tdSave"));
    try {
      if (isRecord) {
        const start = parseDateInput($("#tdStart").value);
        const end = parseDateInput($("#tdEnd").value);
        if (start === null || start === "") { done(); $("#tdErr").textContent = "วันที่เริ่มไม่ถูกต้อง"; return; }
        if (end === null) { done(); $("#tdErr").textContent = "ถึงวันที่ไม่ถูกต้อง — เว้นว่างได้"; return; }
        const patch = { title: name, startDate: start, endDate: end || null, tags };
        /**
         * ส่งชื่องานไปเฉพาะตอนที่รายชื่อโหลดเสร็จแล้ว
         *
         * ไม่งั้นคนที่กดบันทึกทันทีที่กล่องเปิด จะส่งค่าว่างไป ซึ่งฝั่งเซิร์ฟเวอร์
         * แปลว่า "ถอดออกจากงาน" — รายการหลุดจากงานโดยไม่มีใครตั้งใจ
         */
        const picker = $("#tdEvent");
        if (picker && !picker.disabled) patch.eventName = picker.value;
        await api("/records/" + row.id, { method: "PATCH", body: JSON.stringify(patch) });
        $("#taxMsg").textContent = "บันทึกแล้ว";
      } else {
        const res = await api("/taxonomy/events/" + row.id, { method: "PATCH",
          body: JSON.stringify({ name, tags }) });
        $("#taxMsg").textContent = res.merged
          ? "ผสานเข้ากับงานที่มีชื่อนี้อยู่แล้ว ย้ายมา " + (res.moved || 0) + " รายการ"
          : "บันทึกแล้ว";
      }
      close();
      await reloadLists();
      showTaxonomy();
    } catch (err) { done(); $("#tdErr").textContent = err.message; }
  };
}

/**
 * เติมรายชื่องานลงช่องเลือกในกล่องแก้ไขรายการ
 *
 * งานปัจจุบันของรายการถูกใส่ไว้เสมอแม้จะไม่อยู่ในรายการที่ดึงมา — รายการที่ดึงมา
 * เรียงตามการใช้งานและอาจถูกตัด ถ้าไม่ใส่ไว้ ช่องจะเด้งไปเป็น "ไม่อยู่ใต้งานใด"
 * แล้วการกดบันทึกจะถอดรายการออกจากงานโดยที่คนกดไม่ได้ตั้งใจ
 */
async function fillEventPicker(current) {
  const sel = $("#tdEvent");
  if (!sel) return;
  try {
    const data = await api("/taxonomy");
    const names = (data.events || []).map((e) => e.name);
    if (current && names.indexOf(current) === -1) names.unshift(current);
    sel.innerHTML = '<option value="">— ไม่อยู่ใต้งานใด —</option>'
      + names.map((n) =>
          '<option value="' + esc(n) + '"' + (n === current ? " selected" : "")
          + ">" + esc(n) + "</option>").join("");
    sel.disabled = false;
  } catch (err) {
    sel.innerHTML = '<option value="">โหลดรายชื่องานไม่สำเร็จ</option>';
  }
}

/**
 * รายการที่อยู่ใต้งานหนึ่ง — ใช้ตรวจก่อนผสานว่าสองชื่อนี้คือของเดียวกันไหม
 *
 * กรองด้วยรหัสงาน ไม่ใช่ชื่อ เพราะงานที่กำลังสงสัยว่าซ้ำกันมักชื่อคล้ายกันมาก
 * ค้นด้วยชื่อจะคว้าของอีกงานมาปนจนดูไม่ออกว่าอันไหนเป็นของใคร
 */
async function paintTaxSub(eventId) {
  const box = $("#taxSub");
  if (!box) return;
  try {
    const rows = await api("/records?eventId=" + eventId + "&limit=200");
    if (rows.length === 0) {
      box.innerHTML = '<span class="muted">ไม่มีรายการใต้งานนี้</span>';
      return;
    }

    box.innerHTML = '<div class="taxrows">' + rows.map((r) =>
      '<div class="taxrow">'
      + '<span class="taxlabel" style="flex:1">' + esc(r.title) + taxTagText(r.tags) + "</span>"
      + '<span class="muted">' + esc(r.ownerName) + " · "
      + esc(r.dateText || dateToInput(r.startDate)) + "</span>"
      + '<button class="btn ghost sm" data-sub-edit="' + esc(r.id) + '">แก้ไข</button>'
      + "</div>").join("") + "</div>";

    for (const b of box.querySelectorAll("[data-sub-edit]"))
      b.onclick = () => taxEdit("record", rows.find((r) => r.id === b.dataset.subEdit));
  } catch (err) { box.textContent = err.message; }
}

async function showTemplates() {
  const rows = await api("/templates");
  $("#main").innerHTML =
    '<p class="muted" style="margin-top:0">ข้อความที่ครูเห็นทาง LINE แก้แล้วมีผลทันที ไม่ต้องรีสตาร์ตระบบ<br>'
    + "ส่วนที่อยู่ในวงเล็บปีกกา เช่น {{ชื่อครู}} ระบบจะแทนค่าให้เอง อย่าลบทิ้ง<br>"
    + "<b>ปิด</b> = เซิร์ฟเวอร์ไม่ตอบข้อความนั้นเลย ใช้เมื่อย้ายไปให้ LINE "
    + "ตอบอัตโนมัติแทน (ตั้งใน OA Manager) ไม่งั้นครูได้คำตอบสองครั้ง</p>"
    + rows.map((r, i) =>
        '<div class="tpl' + (r.enabled ? "" : " off") + '"><h3>' + esc(r.label) + "</h3>"
        + '<p class="muted" style="margin:0 0 8px">' + esc(r.key)
        + (r.isDefault ? "" : ' · <span class="pill">แก้ไขแล้ว</span>')
        + (r.enabled ? "" : ' · <span class="pill off">ปิดอยู่ — ไม่ตอบ</span>') + "</p>"
        + '<textarea data-i="' + i + '">' + esc(r.body) + "</textarea>"
        + '<div style="display:flex;gap:8px;margin-top:8px;align-items:center;flex-wrap:wrap">'
        + '<button class="btn sm" data-save="' + i + '">บันทึก</button>'
        + (r.isDefault ? "" : '<button class="btn ghost sm" data-reset="' + i + '">คืนค่าเริ่มต้น</button>')
        /* ข้อความที่ปิดไม่ได้ ไม่ต้องมีปุ่มให้กดแล้วเจอ error — บอกเหตุผลไปเลย */
        + (r.canDisable
            ? '<button class="btn ghost sm" data-toggle="' + i + '">'
              + (r.enabled ? "ปิดการตอบ" : "เปิดการตอบ") + "</button>"
            : '<span class="muted" style="font-size:12px">ปิดไม่ได้ — ครูจะไม่รู้ว่าต้องทำอะไรต่อ</span>')
        + '<span class="muted" data-msg="' + i + '"></span></div></div>')
      .join("");

  for (const b of document.querySelectorAll("[data-toggle]"))
    b.onclick = async () => {
      const row = rows[b.dataset.toggle];
      try {
        await api("/templates/" + row.key,
          { method: "PATCH", body: JSON.stringify({ enabled: !row.enabled }) });
        showTemplates();
      } catch (err) {
        document.querySelector('[data-msg="' + b.dataset.toggle + '"]').textContent = err.message;
      }
    };

  for (const b of document.querySelectorAll("[data-save]"))
    b.onclick = async () => {
      const i = b.dataset.save;
      const body = document.querySelector('[data-i="' + i + '"]').value;
      try {
        await api("/templates/" + rows[i].key, { method: "PATCH", body: JSON.stringify({ body }) });
        document.querySelector('[data-msg="' + i + '"]').textContent = "บันทึกแล้ว";
        setTimeout(showTemplates, 700);
      } catch (err) { document.querySelector('[data-msg="' + i + '"]').textContent = err.message; }
    };
  for (const b of document.querySelectorAll("[data-reset]"))
    b.onclick = async () => {
      if (!confirm("คืนค่าเริ่มต้นของข้อความนี้?")) return;
      await api("/templates/" + rows[b.dataset.reset].key, { method: "DELETE" });
      showTemplates();
    };
}

/**
 * กล่องโปรเจกต์ — เธรดที่เปิดค้างไว้ และบันทึกที่สะสมอยู่ในนั้น
 *
 * มีหน้านี้เพราะเดิมดูได้ทางเดียวคือพิมพ์ "/กล่อง" ในเธรดนั้น กล่องที่ลืมไว้จึงไม่มีใคร
 * เห็นอีกเลย ทั้งที่บันทึกในกล่องยังถูกแนบเข้างานทุกใบในเธรดนั้นต่อไปเรื่อย ๆ
 * และเธรดที่ถูกลบทิ้งไปแล้วจะปิดจาก Discord ไม่ได้ เพราะไม่มีที่ให้พิมพ์คำสั่ง
 */
async function showProjects() {
  const rows = await api("/projects");
  const open = rows.filter((r) => r.status === "open");

  $("#main").innerHTML =
    '<p class="muted" style="margin-top:0">หนึ่งเธรดใน Discord = หนึ่งกล่อง'
    + " · บันทึกในกล่องถูกแนบเข้างานทุกใบในเธรดนั้นจนกว่าจะปิด<br>"
    + "ปิดจากหน้านี้<b>ไม่</b>สั่งทบทวนความรู้เหมือนพิมพ์ <code>/ปิด</code> ใน Discord"
    + " เพราะไม่มีเธรดให้รายงานผลกลับ</p>"
    + '<div class="cards">'
    + '<div class="card"><b>' + open.length + "</b><span>เปิดอยู่</span></div>"
    + '<div class="card"><b>' + (rows.length - open.length) + "</b><span>ปิดแล้ว</span></div>"
    + '<div class="card"><b>' + rows.reduce((sum, r) => sum + r.noteCount, 0)
    + "</b><span>บันทึกทั้งหมด</span></div></div>"
    + (rows.length === 0
        ? '<p class="muted">ยังไม่มีกล่องสักอัน</p>'
        : '<div class="wrap"><table><thead><tr><th>เรื่อง</th><th>สถานะ</th>'
          + "<th>บันทึก</th><th>สวิตช์</th><th>เปิดเมื่อ</th><th></th></tr></thead><tbody>"
          + rows.map((r) =>
              "<tr><td><div>" + esc(r.title || "(ไม่ได้ตั้งชื่อ)") + "</div>"
              + '<div class="muted">' + esc(r.sourceRef) + "</div></td>"
              + "<td>" + (r.status === "open"
                  ? '<span class="pill ok">เปิดอยู่</span>'
                  : '<span class="pill">ปิดแล้ว</span>') + "</td>"
              + "<td>" + (r.noteCount > 0
                  ? '<button class="btn ghost sm" data-notes="' + esc(r.sourceRef) + '">'
                    + r.noteCount + " ข้อ</button>"
                  : '<span class="muted">—</span>') + "</td>"
              + '<td class="muted">'
              + (r.ignoreKnowledge ? "ลืมความรู้เดิม " : "")
              + (r.autoApprove ? "จำไว้เลย" : "")
              + (!r.ignoreKnowledge && !r.autoApprove ? "—" : "") + "</td>"
              + '<td class="muted">' + thDate(r.createdAt) + "</td>"
              + '<td style="white-space:nowrap">'
              + '<button class="btn ghost sm" data-toggle="' + esc(r.sourceRef) + '">'
              + (r.status === "open" ? "ปิดกล่อง" : "เปิดกลับ") + "</button> "
              + '<button class="btn danger sm" data-delbox="' + esc(r.sourceRef) + '">ลบ</button>'
              + "</td></tr>").join("")
          + "</tbody></table></div>");

  for (const b of document.querySelectorAll("[data-toggle]")) {
    b.onclick = async () => {
      const row = rows.find((r) => r.sourceRef === b.dataset.toggle);
      await api("/projects/" + encodeURIComponent(b.dataset.toggle), {
        method: "PATCH",
        body: JSON.stringify({ status: row.status === "open" ? "closed" : "open" }),
      });
      showProjects();
    };
  }

  for (const b of document.querySelectorAll("[data-delbox]")) {
    b.onclick = async () => {
      const row = rows.find((r) => r.sourceRef === b.dataset.delbox);
      if (!confirm("ลบกล่อง \"" + (row.title || row.sourceRef) + "\" ทิ้งถาวร?\n\n"
          + "บันทึกในกล่อง " + row.noteCount + " ข้อจะหายไปด้วย ย้อนกลับไม่ได้")) return;
      await api("/projects/" + encodeURIComponent(b.dataset.delbox), { method: "DELETE" });
      showProjects();
    };
  }

  for (const b of document.querySelectorAll("[data-notes]")) {
    b.onclick = async () => {
      const notes = await api("/projects/" + encodeURIComponent(b.dataset.notes) + "/notes");
      $("#dlgForm").innerHTML =
        "<h2 style='margin:0 0 12px;font-size:17px'>บันทึกในกล่องนี้</h2>"
        + notes.map((n) =>
            '<div class="agnote"><div class="grow"><b>' + esc(n.title || "(ไม่มีหัวข้อ)") + "</b>"
            + '<div class="muted">' + esc(n.body) + "</div>"
            + '<div class="muted">' + esc(nameOf(n.agentId)) + " · " + thDate(n.createdAt)
            + "</div></div></div>").join("")
        + '<div style="display:flex;justify-content:flex-end;margin-top:14px">'
        + '<button type="button" id="cancel" class="btn ghost">ปิด</button></div>';
      $("#dlg").showModal();
      $("#cancel").onclick = () => $("#dlg").close();
    };
  }
}

/* ── หน้าตั้งค่าเอเจ้นท์ ──────────────────────────────────────────────
   ทางเข้าคือปุ่มเกียร์ที่การ์ดโปรไฟล์ในห้องทีม

   หลักการเดียวกับหน้า "ข้อความตอบกลับ": ค่าเริ่มต้นอยู่ในโค้ด ค่าที่แก้อยู่ในฐานข้อมูล
   หน้านี้แก้ทับ และ "คืนค่าเดิม" คือลบแถวที่แก้ไว้ทิ้ง ไม่ใช่พิมพ์ค่าเดิมกลับเข้าไปเอง */

let AG = null;
let AGTAB = "identity";

/*
 * ความจำเคยซ่อนอยู่ท้ายแท็บ "สมองกับต้นทุน" ซึ่งเป็นที่ที่ไม่มีใครเดาว่าจะเจอ
 * ทั้งที่เป็นของที่ต้องเข้ามาดูบ่อยที่สุด (มีโน้ตรออนุมัติค้างอยู่ก็ไม่รู้)
 * จึงแยกเป็นแท็บของตัวเอง และติดตัวเลขจำนวนที่รออนุมัติไว้บนแท็บเลย
 */
const AG_TABS = [
  ["identity", "ตัวตน"],
  ["skills", "ความเชี่ยวชาญ"],
  ["memory", "ความจำ"],
  ["tools", "เครื่องมือ"],
  ["brain", "สมองกับต้นทุน"],
  ["work", "ผลงาน/ทดลอง"],
];

/** ชื่อห้องจริงจาก Discord — ไม่เจอแปลว่าห้องถูกลบไปแล้ว */
function chanName(routing, id) {
  const found = (routing.discordChannels || []).find((c) => c.id === id);
  return found ? "#" + found.name : "";
}

function agAvatar(id, name) {
  return '<div class="pic"><img src="/admin/avatar/' + encodeURIComponent(id) + '.png" alt="" '
    + "onerror=\"this.replaceWith(Object.assign(document.createElement('span'),"
    + "{textContent:'" + esc(initials(name)) + "'}))\"></div>";
}

async function showAgents() {
  const id = new URLSearchParams(location.search).get("id");
  if (id) return showAgentDetail(id);

  const [list, routing] = await Promise.all([api("/agents"), api("/routes")]);
  // ห้องที่ยังไม่ได้ตั้งเส้นทาง — เอาไว้ให้เลือกในช่อง "เพิ่มห้อง"
  const taken = new Set(routing.routes.map((r) => r.channelId));
  const free = (routing.discordChannels || []).filter((c) => !taken.has(c.id));

  $("#main").innerHTML =
    '<p class="muted" style="margin-top:0">ค่าเริ่มต้นของทุกตัวอยู่ในโค้ด หน้านี้แก้ทับได้'
    + " และกด \"คืนค่าเดิม\" เพื่อกลับไปใช้ค่าจากโค้ดเมื่อไหร่ก็ได้</p>"
    + '<div class="aglist">'
    + list.map((a) =>
        '<button class="agcard" data-open="' + esc(a.id) + '">'
        + agAvatar(a.id, a.name)
        + "<div><b>" + esc(a.name) + "</b>"
        + '<div class="muted">' + esc(a.description) + "</div>"
        + '<div class="agtags">'
        + '<span class="pill">' + esc(a.model.replace("claude-", "")) + "</span>"
        + (a.effort ? '<span class="pill">effort ' + esc(a.effort) + "</span>" : "")
        + '<span class="pill">' + a.tools + " เครื่องมือ</span>"
        + (a.memory ? '<span class="pill ok">มีความจำ</span>' : "")
        + (a.edited ? '<span class="pill">แก้ไขแล้ว</span>' : "")
        + (a.pendingNotes > 0
            ? '<span class="pill off">โน้ตรออนุมัติ ' + a.pendingNotes + "</span>"
            : "")
        + "</div></div></button>").join("")
    + "</div>"
    + '<h3 style="margin:22px 0 6px">ห้อง Discord → เจ้าของห้อง</h3>'
    + '<p class="muted" style="margin:0 0 10px">บอทฟังเฉพาะห้องที่อยู่ในตารางนี้'
    + " เพิ่มห้องแล้วมีผลทันที ไม่ต้องแก้ .env และไม่ต้องรีสตาร์ต<br>"
    + "เจ้าของห้องรับงานเมื่อไม่ได้เรียกใคร — ในห้องไหนก็ตาม @ชื่อ หรือ reply ข้อความของตัวไหน"
    + " ตัวนั้นรับงานข้อความนั้นเอง โดยห้องไม่เปลี่ยนเจ้าของ<br>"
    + "สร้างห้องใหม่ใน Discord แล้วรีเฟรชหน้านี้ ห้องจะโผล่ในช่องให้เลือกเอง</p>"
    + '<table><thead><tr><th style="width:30%">ห้อง</th><th>เจ้าของห้อง</th>'
    + '<th>ใช้เป็น</th><th style="width:120px"></th></tr></thead><tbody id="routeRows">'
    + routing.routes.map((r) =>
        "<tr><td><div>" + esc(chanName(routing, r.channelId) || r.label || "(ไม่ได้ตั้งชื่อ)") + "</div>"
        + '<div class="muted">' + esc(r.channelId)
        /* id ที่ไม่ตรงกับห้องไหนเลย = ห้องถูกลบทิ้งไปแล้ว ต้องบอก ไม่งั้นดูเหมือนใช้ได้อยู่ */
        + (chanName(routing, r.channelId) ? "" : " · ⚠ ไม่พบห้องนี้ใน Discord แล้ว")
        + "</div></td>"
        + '<td><select data-route="' + esc(r.channelId) + '">'
        + routing.agents.filter((a) => !a.internalOnly).map((a) =>
            '<option value="' + esc(a.id) + '"' + (a.id === r.agentId ? " selected" : "")
            + ">" + esc(a.name) + "</option>").join("")
        + "</select></td>"
        /*
         * ห้องแจ้งหนังสือ MyOffice เลือกที่นี่ได้ ไม่ต้องแก้ .env — มีได้ห้องเดียว
         * เลือกห้องใหม่แล้วห้องเก่ากลับเป็นห้องคุยเอง (บังคับที่ db/routes.ts)
         */
        + '<td><select data-kind="' + esc(r.channelId) + '">'
        + '<option value="chat"' + (r.kind === "notices" ? "" : " selected") + ">ห้องคุย</option>"
        + '<option value="notices"' + (r.kind === "notices" ? " selected" : "")
        + ">ห้องแจ้งหนังสือ MyOffice</option>"
        + '<option value="line"' + (r.kind === "line" ? " selected" : "")
        + ">ห้องรายงาน LINE (น้องมุดสัง)</option>"
        + "</select>"
        /*
         * ห้องทำงานแตกเธรดทุกเรื่อง ห้องคุยเล่นไม่แตก — เลือกรายห้อง
         * (เคยแตกทุกห้องแล้วคุยต่อในห้องไม่ได้เลย จึงให้เลือก ไม่บังคับทั้งระบบ)
         */
        + '<label class="muted" style="display:block;margin-top:6px">'
        + '<input type="checkbox" data-autothread="' + esc(r.channelId) + '"'
        + (r.autoThread ? " checked" : "") + "> แตกเธรดทุกเรื่อง</label>"
        + "</td><td>"
        /*
         * ห้องที่เพิ่มเองไม่มีค่าเดิมให้คืน — ลบแถว = เอาห้องออก บอทเลิกฟัง
         * ป้าย "คืนค่าเดิม" ทำให้เจ้าของระบบคิดว่าไม่มีทางลบห้อง (ถามมาแล้วจริง)
         */
        + (r.isDefault
            ? '<span class="muted">มาจาก .env</span>'
            : '<button class="btn ghost sm" data-unroute="' + esc(r.channelId) + '">'
              + (r.fromEnv ? "คืนค่าเดิม" : "เอาออก") + "</button>")
        + "</td></tr>").join("")
    + "</tbody></table>"
    + '<div class="bar" style="margin-top:10px">'
    /*
     * เลือกห้องจากรายการที่บอทเห็นจริง ไม่ใช่กรอก id เอง
     *
     * การคัดลอก id จาก Discord ต้องเปิดโหมดนักพัฒนาก่อน และพิมพ์ผิดทีก็เงียบไปเลย
     * — ห้องที่ตั้งไว้แล้วถูกลบทิ้งก็เข้าข่ายเดียวกัน ยังไม่มีอะไรฟ้องจนกว่าจะสั่งงานแล้วเงียบ
     */
    + (free.length > 0
        ? '<select id="newRoomId" style="min-width:220px">'
          + free.map((c) =>
              '<option value="' + esc(c.id) + '" data-name="' + esc(c.name) + '">#' + esc(c.name)
              + (c.category ? " · " + esc(c.category) : "") + "</option>").join("")
          + "</select>"
        : '<input id="newRoomId" placeholder="id ของห้อง Discord" style="width:230px">')
    + '<select id="newRoomAgent">'
    + routing.agents.filter((a) => !a.internalOnly).map((a) =>
        '<option value="' + esc(a.id) + '">' + esc(a.name) + "</option>").join("")
    + "</select>"
    + '<button class="btn sm" id="addRoom">ให้บอทฟังห้องนี้</button>'
    + '<span class="muted" id="routeMsg">'
    + (free.length === 0 && (routing.discordChannels || []).length > 0
        ? "ทุกห้องที่บอทเห็นถูกตั้งค่าไว้หมดแล้ว" : "")
    + "</span></div>"
    + '<div class="bar" style="margin-top:22px">'
    + '<button class="btn ghost sm" data-go="projects" id="goProjects">ดูกล่องโปรเจกต์</button>'
    + '<span class="muted">เธรดที่เปิดค้างไว้ และบันทึกที่สะสมอยู่ในนั้น</span></div>';

  $("#goProjects").onclick = () => go("projects");

  for (const b of document.querySelectorAll("[data-open]"))
    b.onclick = () => go("agents", "id=" + encodeURIComponent(b.dataset.open));

  for (const sel of document.querySelectorAll("[data-route]"))
    sel.onchange = async () => {
      const row = routing.routes.find((r) => r.channelId === sel.dataset.route);
      await api("/routes/" + encodeURIComponent(sel.dataset.route), {
        method: "PATCH",
        body: JSON.stringify({ agentId: sel.value, label: row ? row.label : null }),
      });
      showAgents();
    };

  for (const sel of document.querySelectorAll("[data-kind]"))
    sel.onchange = async () => {
      const row = routing.routes.find((r) => r.channelId === sel.dataset.kind);
      await api("/routes/" + encodeURIComponent(sel.dataset.kind), {
        method: "PATCH",
        body: JSON.stringify({
          agentId: row ? row.agentId : routing.agents[0].id,
          label: row ? row.label : null,
          kind: sel.value,
        }),
      });
      showAgents();
    };

  for (const box of document.querySelectorAll("[data-autothread]"))
    box.onchange = async () => {
      const row = routing.routes.find((r) => r.channelId === box.dataset.autothread);
      await api("/routes/" + encodeURIComponent(box.dataset.autothread), {
        method: "PATCH",
        body: JSON.stringify({
          agentId: row ? row.agentId : routing.agents[0].id,
          label: row ? row.label : null,
          autoThread: box.checked,
        }),
      });
      showAgents();
    };

  for (const b of document.querySelectorAll("[data-unroute]"))
    b.onclick = async () => {
      await api("/routes/" + encodeURIComponent(b.dataset.unroute), { method: "DELETE" });
      showAgents();
    };

  $("#addRoom").onclick = async () => {
    const room = $("#newRoomId");
    const channelId = room.value.trim();
    if (!channelId) return;
    const done = busy($("#addRoom"));
    /*
     * เก็บชื่อห้องที่เห็นตอนนี้ไว้เป็นป้ายสำรอง
     *
     * ตารางแสดงชื่อห้องจากรายการที่บอทเห็นจริงก่อนเสมอ แล้วค่อยถอยมาใช้ป้ายนี้
     * — วันที่ห้องถูกลบไปแล้ว ป้ายคือสิ่งเดียวที่บอกได้ว่าแถวนั้นเคยเป็นห้องอะไร
     * (ช่องกรอกป้ายเองถูกตัดทิ้งไปตอนเปลี่ยนมาเลือกห้องจากรายการ)
     */
    const picked = room.tagName === "SELECT" ? room.selectedOptions[0] : null;
    try {
      await api("/routes/" + encodeURIComponent(channelId), {
        method: "PATCH",
        body: JSON.stringify({
          agentId: $("#newRoomAgent").value,
          label: picked ? picked.dataset.name : null,
        }),
      });
      showAgents();
    } catch (err) {
      done();
      $("#routeMsg").textContent = err.message;
    }
  };
}

async function showAgentDetail(id) {
  AG = await api("/agents/" + encodeURIComponent(id));
  paintAgent();
}

async function reloadAgent() {
  AG = await api("/agents/" + encodeURIComponent(AG.agent.id));
  paintAgent();
}

function paintAgent() {
  const a = AG.agent;
  $("#main").innerHTML =
    '<div class="aghead">'
    + agAvatar(a.id, a.name)
    + "<div><b>" + esc(a.name) + "</b>"
    + '<div class="muted">' + esc(a.id)
    + (a.internalOnly ? " · ผูกกับช่องทางเดียว ตัวอื่นส่งงานต่อให้ไม่ได้" : "")
    + "</div></div>"
    /*
     * เหลือปุ่มเดียว — "คืนค่าเดิมทั้งหมด" เคยอยู่ติดกับ "รายชื่อทั้งหมด" ตรงนี้
     * ปุ่มลบล้างงานทั้งตัวไม่ควรอยู่ห่างจากปุ่มที่กดบ่อยที่สุดแค่หกพิกเซล
     * ย้ายไปท้ายแท็บตัวตน ใกล้กับประวัติการแก้ไขที่ใช้ย้อนกลับได้
     */
    + '<div class="rowbtns">'
    + '<button class="btn ghost sm" data-go="agents" id="backAgents">รายชื่อทั้งหมด</button>'
    + "</div></div>"
    + (AG.warnings.length > 0
        ? '<div class="agwarn">' + AG.warnings.map((w) =>
            '<div class="' + (w.level === "warn" ? "w" : "i") + '">'
            + (w.level === "warn" ? "⚠ " : "· ") + esc(w.text) + "</div>").join("") + "</div>"
        : "")
    + '<div class="agtabs">' + AG_TABS.map(([key, label]) =>
        '<button class="agtab' + (AGTAB === key ? " on" : "") + '" data-tab="' + key + '">'
        + label + (key === "memory" && pendingNotes() > 0
            ? ' <span class="agdot">' + pendingNotes() + "</span>" : "")
        + "</button>").join("") + "</div>"
    + '<div id="agbody"></div>';

  $("#backAgents").onclick = () => go("agents");
  for (const b of document.querySelectorAll("[data-tab]"))
    b.onclick = () => {
      AGTAB = b.dataset.tab;
      paintAgent();
      // เนื้อแท็บสูงไม่เท่ากัน สลับแท็บตอนเลื่อนอยู่กลางหน้าแล้วจะโผล่กลางเนื้อใหม่
      // ซึ่งดูเหมือนหน้าค้าง — พากลับไปที่แถบแท็บให้เห็นว่าเปลี่ยนแล้วจริง
      const tabs = document.querySelector(".agtabs");
      if (tabs && tabs.getBoundingClientRect().top < 0) tabs.scrollIntoView(true);
    };

  if (AGTAB === "identity") return agIdentity();
  if (AGTAB === "skills") return agSkills();
  if (AGTAB === "memory") return agMemory();
  if (AGTAB === "tools") return agTools();
  if (AGTAB === "brain") return agBrain();
  return agWork();
}

/** จำนวนโน้ตที่รอเจ้าของระบบตรวจ — ใช้ติดป้ายบนแท็บความจำ */
function pendingNotes() {
  return (AG.notes || []).filter((n) => n.status === "pending").length;
}

/** บันทึกเฉพาะฟิลด์ของแท็บนั้น แล้วโหลดค่าใหม่ทั้งชุด */
async function agSave(fields, btn, msgSel) {
  const done = busy(btn);
  try {
    const res = await api("/agents/" + encodeURIComponent(AG.agent.id), {
      method: "PATCH",
      body: JSON.stringify(fields),
    });
    if (res.droppedEffort) alert("โมเดลนี้ไม่รองรับ effort จึงถอดค่านั้นออกให้แล้ว");
    await reloadAgent();
  } catch (err) {
    done();
    if (msgSel && $(msgSel)) $(msgSel).textContent = err.message;
    else alert(err.message);
  }
}

/** แถวเปรียบเทียบกับค่าจากโค้ด — ขึ้นเฉพาะตอนที่ต่างกันจริง */
function agBase(label, value) {
  return '<div class="agbase">ค่าจากโค้ด — ' + esc(label) + ": " + esc(value) + "</div>";
}

function agIdentity() {
  const a = AG.agent, b = AG.base;
  $("#agbody").innerHTML =
    /*
     * รูปเคยกินการ์ดของตัวเองทั้งใบ ทั้งที่เป็นของที่แก้ไม่ได้จากหน้านี้ —
     * ย้ายมาอยู่ข้างชื่อซึ่งเป็นที่ที่มันมีประโยชน์จริง (ยืนยันว่ากำลังแก้ตัวไหนอยู่)
     * ส่วนคำอธิบายว่าทำไมอัปจากเว็บไม่ได้ ย่อเหลือบรรทัดเดียวใต้รูป
     */
    '<div class="tpl"><div class="agid">'
    + '<div class="agid-pic">' + agAvatar(a.id, a.name)
    + '<div class="muted">ไฟล์ในโค้ด<br>avatars/' + esc(a.id) + ".png</div></div>"
    + "<div>"
    + '<div class="field"><label>ชื่อ</label>'
    + '<input id="agName" value="' + esc(a.name) + '"></div>'
    + (a.name !== b.name ? agBase("ชื่อ", b.name) : "")
    + '<div class="field" style="margin-bottom:0"><label>คำอธิบาย (ตัวอื่นเห็นบรรทัดนี้ตอนเลือกว่าจะส่งงานให้ใคร)</label>'
    + '<textarea id="agDesc" style="min-height:52px">' + esc(a.description) + "</textarea></div>"
    + (a.description !== b.description ? agBase("คำอธิบาย", b.description) : "")
    + "</div></div>"
    + '<div class="field"><label>system prompt (ส่วนหัว — เนื้อวิธีทำงานอยู่ในไฟล์สกิล)</label>'
    + '<textarea id="agPrompt" style="min-height:110px">' + esc(a.systemPrompt) + "</textarea></div>"
    + (a.systemPrompt !== b.systemPrompt ? agBase("system prompt", b.systemPrompt) : "")
    + '<div class="bar"><button class="btn sm" id="agSaveId">บันทึก</button>'
    + '<span class="muted" id="agIdMsg"></span></div></div>'
    + '<div class="tpl"><h3>ประวัติการแก้ไข</h3>'
    + '<p class="muted" style="margin:2px 0 10px">แก้ prompt ผิดบรรทัดเดียวแล้วเพี้ยนทั้งระบบ'
    + "โดยไม่มี error ให้เห็น — ย้อนกลับได้จากตรงนี้</p>"
    + (AG.versions.length === 0
        ? '<p class="muted">ยังไม่เคยแก้จากหน้านี้</p>'
        : AG.versions.map((v) =>
            '<div class="agver"><div class="grow"><b>'
            + esc(Object.keys(v.fields).length === 0 ? "ค่าจากโค้ดทั้งหมด" : Object.keys(v.fields).join(" · "))
            + "</b>"
            + '<div class="muted">' + thDate(v.createdAt) + " " + clockTime(v.createdAt)
            + (v.note ? " · " + esc(v.note) : "") + "</div></div>"
            + '<button class="btn ghost sm" data-ver="' + esc(v.id) + '">ย้อนกลับมาที่นี่</button>'
            + "</div>").join(""))
    + "</div>"
    + (AG.edited
        ? '<div class="agdanger"><div class="grow"><b>คืนค่าเดิมทั้งหมด</b>'
          + '<div class="muted">ทิ้งทุกอย่างที่แก้จากหน้าเว็บ กลับไปใช้ค่าจากโค้ด'
          + " — ประวัติข้างบนยังอยู่ ย้อนกลับมาได้</div></div>"
          + '<button class="btn danger sm" id="resetAll">คืนค่าเดิม</button></div>'
        : "");

  if ($("#resetAll")) $("#resetAll").onclick = async () => {
    if (!confirm("คืนค่าทุกอย่างของ " + a.name + " กลับไปเป็นค่าจากโค้ด?\n\nประวัติยังอยู่ ย้อนกลับมาได้")) return;
    await api("/agents/" + encodeURIComponent(a.id) + "/override", { method: "DELETE" });
    reloadAgent();
  };

  $("#agSaveId").onclick = () => agSave({
    name: $("#agName").value.trim(),
    description: $("#agDesc").value.trim(),
    systemPrompt: $("#agPrompt").value.trim(),
  }, $("#agSaveId"), "#agIdMsg");

  for (const btn of document.querySelectorAll("[data-ver]"))
    btn.onclick = async () => {
      if (!confirm("ย้อนค่าทั้งหมดกลับไปเป็นเวอร์ชันนี้?")) return;
      await api("/agents/" + encodeURIComponent(AG.agent.id) + "/revert/" + btn.dataset.ver,
        { method: "POST" });
      reloadAgent();
    };
}

function agSkills() {
  const skill = AG.skill;
  $("#agbody").innerHTML =
    '<p class="muted" style="margin-top:0">หนึ่งเอเจ้นท์มีสกิลเดียว และเห็นเฉพาะของตัวเอง'
    + " — สกิลคือกฎการทำงานที่ถูกต่อท้าย system prompt ทุกครั้ง"
    + " เอเจ้นท์แก้สกิลของตัวเองไม่ได้ มีแต่หน้านี้ที่แก้ได้<br>"
    + esc(skill.description || "(ยังไม่ได้เขียนคำอธิบายใน frontmatter)") + "</p>"
    + '<div class="tpl">'
    + '<div class="bar" style="margin-bottom:8px">'
    + "<b>" + esc(skill.name) + "/SKILL.md</b>"
    + (skill.isDefault ? '<span class="muted">ตรงกับไฟล์ในโค้ด</span>' : '<span class="pill">แก้ไขแล้ว</span>')
    + '<span class="muted" id="skillChars"></span>'
    + '<button class="btn ghost sm" id="agFullPrompt" style="margin-left:auto">'
    + "ดูพรอมป์ที่โมเดลได้รับจริง</button></div>"
    + '<textarea id="skillBody" class="tall">' + esc(skill.body) + "</textarea>"
    + '<div class="bar" style="margin-top:8px">'
    + '<button class="btn sm" id="skillSave">บันทึกเนื้อสกิล</button>'
    + (skill.isDefault ? "" : '<button class="btn ghost sm" id="skillReset">คืนค่าจากไฟล์</button>')
    + '<span class="muted" id="skillMsg"></span></div></div>'
    /*
     * ของที่แนบท้ายสกิล — แก้จากหน้านี้ไม่ได้ แต่ไม่ได้แปลว่าแก้ไม่ได้เลย
     * ชื่อขึ้นต้นด้วย db: คือข้อความที่ประกอบสดจากฐานข้อมูล จุดที่แก้จริงอยู่ที่หน้าอื่น
     * จึงต้องบอกให้ชัดว่าหน้าไหน ไม่งั้นคนอ่านจะเข้าใจว่าต้องรอโปรแกรมเมอร์
     */
    + (skill.attached.length === 0 ? "" :
        '<div class="tpl"><h3>ข้อมูลที่แนบไปด้วยทุกครั้ง</h3>'
        + '<p class="muted" style="margin:2px 0 10px">ประกาศไว้ใน frontmatter ช่อง <b>attach</b>'
        + " ของ SKILL.md · แก้จากหน้านี้ไม่ได้</p>"
        + skill.attached.map((f) =>
            '<div class="agnote"><div class="grow"><b>' + esc(f.path) + "</b>"
            + '<span class="muted"> ' + f.chars.toLocaleString("th-TH") + " ตัวอักษร</span>"
            + '<div class="muted">' + (f.path.slice(0, 3) === "db:"
                ? "ดึงจากฐานข้อมูลสด ๆ ทุกครั้งที่ทำงาน · แก้ที่หน้าจัดการบุคลากร"
                : "ไฟล์ในโฟลเดอร์สกิล · แก้ในโค้ดเท่านั้น (ผ่าน git)") + "</div>"
            + '<div class="muted">' + esc(cut(f.text.replace(/\n+/g, " "), 200)) + "</div>"
            + "</div></div>").join("")
        + "</div>");

  const box = $("#skillBody");
  const count = () => {
    $("#skillChars").textContent = box.value.length.toLocaleString("th-TH") + " ตัวอักษร";
  };
  count();
  box.oninput = count;

  $("#agFullPrompt").onclick = showFullPrompt;

  $("#skillSave").onclick = async () => {
    const done = busy($("#skillSave"));
    try {
      await api("/skills/" + encodeURIComponent(skill.name), {
        method: "PATCH",
        body: JSON.stringify({ body: box.value }),
      });
      reloadAgent();
    } catch (err) {
      done();
      $("#skillMsg").textContent = err.message;
    }
  };

  if ($("#skillReset")) $("#skillReset").onclick = async () => {
    if (!confirm("คืนเนื้อสกิล " + skill.name + " กลับไปเป็นไฟล์ในโค้ด?")) return;
    await api("/skills/" + encodeURIComponent(skill.name), { method: "DELETE" });
    reloadAgent();
  };
}

/**
 * พรอมป์ฉบับที่โมเดลได้รับจริง — เต็ม ไม่ตัด และแยกให้เห็นว่าท่อนไหนมาจากไหน
 *
 * ก้อนนี้ประกอบที่เซิร์ฟเวอร์ด้วยฟังก์ชันตัวเดียวกับตอนรันงานจริง หน้านี้จึงไม่มีทาง
 * แสดงคนละอย่างกับของจริงได้ (เดิมหน้านี้ประกอบเองแล้วขาดรายชื่อทีมกับความจำไป)
 */
async function showFullPrompt() {
  const res = await api("/agents/" + encodeURIComponent(AG.agent.id) + "/prompt");
  $("#dlgForm").innerHTML =
    '<div class="promptbox">'
    + "<h3>พรอมป์ของ " + esc(AG.agent.name) + "</h3>"
    + '<p class="muted">รวม ' + res.chars.toLocaleString("th-TH") + " ตัวอักษร · "
    + res.parts.length + " ท่อน (เรียงตามที่ต่อกันจริง)</p>"
    + res.parts.map((part) =>
        '<div class="promptpart"><b>' + esc(part.label) + "</b>"
        + '<span class="muted"> ' + part.text.length.toLocaleString("th-TH") + " ตัวอักษร</span>"
        + "<pre>" + esc(part.text) + "</pre></div>").join("")
    + "</div>";
  $("#dlg").showModal();
}

function agTools() {
  $("#agbody").innerHTML =
    '<p class="muted" style="margin-top:0">ความต่างที่แท้จริงระหว่างเอเจ้นท์อยู่ที่สิทธิ์ ไม่ใช่ที่บุคลิก'
    + " — tool ที่ไม่ได้ติ๊กจะไม่ถูกส่งไปกับคำขอเลย ต่อให้พรอมป์สั่งให้เรียกก็เรียกไม่ได้</p>"
    + '<div class="tpl">' + AG.tools.map((t) =>
        '<label class="agtool"><input type="checkbox" data-tool="' + esc(t.name) + '"'
        + (t.on ? " checked" : "") + ">"
        + "<div><b>" + esc(t.name) + "</b>"
        + (t.writes ? ' <span class="pill off">เขียนข้อมูล</span>' : "")
        + '<div class="muted">' + esc(t.label) + "</div></div></label>").join("")
    + '<div class="bar" style="margin-top:10px">'
    + '<button class="btn sm" id="agSaveTools">บันทึกสิทธิ์</button>'
    + '<span class="muted" id="agToolMsg"></span></div></div>';

  $("#agSaveTools").onclick = () => agSave({
    allowedTools: [...document.querySelectorAll("[data-tool]")]
      .filter((el) => el.checked).map((el) => el.dataset.tool),
  }, $("#agSaveTools"), "#agToolMsg");
}

function agBrain() {
  const a = AG.agent;
  const model = AG.models.find((m) => m.id === a.model);
  // ประมาณราคาต่อครั้งแบบหยาบ: ค่า output เต็มเพดาน + input ที่แนบไปทุกครั้ง (พรอมป์+สกิล)
  const outCost = model ? (a.maxTokens * model.output) / 1000000 : 0;
  $("#agbody").innerHTML =
    '<div class="tpl">'
    + '<div class="row2">'
    + '<div class="field"><label>โมเดล</label><select id="agModel">'
    + AG.models.map((m) => '<option value="' + esc(m.id) + '"'
        + (m.id === a.model ? " selected" : "") + ">" + esc(m.label) + " — " + esc(m.note)
        + " ($" + m.input + "/$" + m.output + ")</option>").join("")
    + "</select></div>"
    + '<div class="field"><label>ระดับการคิด (effort)</label><select id="agEffort">'
    + '<option value="">ไม่กำหนด</option>'
    + ["low", "medium", "high", "xhigh", "max"].map((e) =>
        '<option value="' + e + '"' + (a.effort === e ? " selected" : "") + ">" + e + "</option>").join("")
    + "</select></div>"
    + "</div>"
    + '<div class="row2">'
    + '<div class="field"><label>maxTokens ต่อครั้ง</label>'
    + '<input type="number" id="agMaxTokens" value="' + a.maxTokens + '" min="256" max="64000"></div>'
    + '<div class="field"><label>ประวัติบทสนทนาที่ replay (ว่าง = ค่าเริ่มต้น ๑๐ · 0 = ไม่เอาเลย)</label>'
    + '<input type="number" id="agHistory" value="' + (a.historyLimit === null ? "" : a.historyLimit)
    + '" min="0" max="50"></div>'
    + "</div>"
    + '<label class="agtool"><input type="checkbox" id="agAttach"' + (a.attachFiles ? " checked" : "") + ">"
    + "<div><b>แนบเนื้อไฟล์เข้าไปในข้อความ</b>"
    + '<div class="muted">ปิดไว้ = เห็นแค่รายชื่อไฟล์ เหมาะกับตัวที่ไม่ต้องอ่านไฟล์เอง'
    + " (ไฟล์ที่แนบทุกใบคือค่าใช้จ่ายที่แพงที่สุดของระบบนี้)</div></div></label>"
    + '<div class="bar" style="margin-top:10px">'
    + '<button class="btn sm" id="agSaveBrain">บันทึก</button>'
    + '<span class="muted" id="agBrainMsg"></span></div>'
    + '<div class="agcost">ค่าใช้จ่ายจริงเฉลี่ย <b>' + usd(AG.usage.avgCostUsd) + "</b> ต่อการเรียกโมเดลหนึ่งครั้ง"
    + " (จาก " + AG.usage.calls.toLocaleString("th-TH") + " ครั้ง รวม " + usd(AG.usage.costUsd) + ")"
    + "<br>เพดานค่า output ต่อครั้งตาม maxTokens ปัจจุบัน ≈ <b>" + usd(outCost) + "</b>"
    + " — ตัวเลขนี้คือกรณีที่ตอบยาวเต็มเพดาน ไม่ใช่ค่าปกติ</div>"
    + "</div>";

  $("#agSaveBrain").onclick = () => {
    const history = $("#agHistory").value.trim();
    agSave({
      model: $("#agModel").value,
      effort: $("#agEffort").value || null,
      maxTokens: Number($("#agMaxTokens").value),
      historyLimit: history === "" ? null : Number(history),
      attachFiles: $("#agAttach").checked,
    }, $("#agSaveBrain"), "#agBrainMsg");
  };
}

/**
 * แท็บความจำ — ทั้งสวิตช์เปิด/ปิด และตัวโน้ตอยู่ที่เดียวกัน
 *
 * สวิตช์เคยอยู่ในแท็บ "สมองกับต้นทุน" ส่วนโน้ตอยู่ท้ายแท็บเดียวกันแบบไม่มีหัวข้อนำ
 * ผลคือคำถามง่าย ๆ อย่าง "ตอนนี้มันจำอะไรได้บ้าง" ต้องเดาว่าอยู่แท็บไหน
 */
function agMemory() {
  const a = AG.agent;
  $("#agbody").innerHTML =
    '<div class="tpl">'
    + '<label class="agtool"><input type="checkbox" id="agMemory"' + (a.memory ? " checked" : "") + ">"
    + "<div><b>เปิดความจำรายตัว</b>"
    + '<div class="muted">ปิดอยู่ = โน้ตข้างล่างไม่ถูกแนบเข้างานเลย แม้จะอนุมัติแล้ว<br>'
    + "ให้ความจำเฉพาะตัวที่ต้อง<b>ตัดสินใจ</b> ไม่ให้ตัวที่<b>แปลงข้อมูล</b>"
    + " — งานสกัดข้อมูลที่จำได้ว่าครูคนนี้มักส่งใบแบบไหน จะเดาผิดในวันที่ครูส่งแบบอื่น</div></div></label>"
    + '<span class="muted" id="agMemMsg"></span></div>'
    + agNotesBox();

  // สวิตช์เดียวไม่ต้องมีปุ่มบันทึก — ติ๊กแล้วมีผลเลย เหมือนสวิตช์ไฟ
  $("#agMemory").onchange = () => {
    $("#agMemMsg").textContent = "กำลังบันทึก…";
    agSave({ memory: $("#agMemory").checked }, null, "#agMemMsg");
  };

  wireNotes();
}

/** ความจำรายตัว — อ่าน อนุมัติ ปักหมุด แก้ ลบ */
function agNotesBox() {
  const rows = AG.notes;
  const pending = rows.filter((n) => n.status === "pending");
  return '<div class="tpl"><h3>สิ่งที่จำได้</h3>'
    + '<p class="muted" style="margin:2px 0 10px">'
    + "<b>เอเจ้นท์จดเองระหว่างทำงาน</b> (เครื่องมือ <code>remember</code>) แล้วมารอตรวจที่นี่"
    + " · เพิ่มเองจากช่องล่างสุดก็ได้ อันที่เพิ่มเองอนุมัติในตัวเลย<br>"
    + "โน้ตติดตัวไปตลอด ต่างจากกระดานงานที่ปิดพร้อมงาน จึงต้องผ่านการตรวจก่อน"
    + " — แนบจริงตอนนี้ <b>" + AG.attachedNoteCount + "</b> ข้อต่องาน"
    + (pending.length > 0 ? " · <b>รอตรวจ " + pending.length + " ข้อ</b>" : "")
    + "<br><b>ห้ามใช้จำข้อเท็จจริง</b>ที่ฐานข้อมูลเก็บอยู่แล้ว (ใครมีผลงานอะไร ชนิดกิจกรรม)"
    + " ไม่งั้นจะมีความจริงสองชุดที่ขัดกันโดยไม่มีใครรู้ว่าอันไหนถูก</p>"
    + (rows.length === 0 ? '<p class="muted">ยังไม่มีโน้ต</p>' : rows.map((n) =>
        '<div class="agnote' + (n.status === "archived" ? " off" : "") + '">'
        + '<div class="grow"><b>' + esc(n.title) + "</b>"
        + (n.pinned ? ' <span class="pill ok">ปักหมุด</span>' : "")
        + (n.status === "pending" ? ' <span class="pill off">รออนุมัติ</span>' : "")
        + (n.status === "archived" ? ' <span class="pill">เข้ากรุแล้ว</span>' : "")
        + '<div class="muted">' + esc(n.body) + "</div>"
        + '<div class="muted">' + thDate(n.createdAt) + " · "
        + (n.fromWork ? "เอเจ้นท์จดเองจากงานจริง" : "เจ้าของระบบเพิ่มเอง") + "</div></div>"
        + '<div class="rowbtns">'
        + (n.status === "pending"
            ? '<button class="btn sm" data-approve="' + esc(n.id) + '">อนุมัติ</button>' : "")
        + (n.status === "approved"
            ? '<button class="btn ghost sm" data-pin="' + esc(n.id) + '">'
              + (n.pinned ? "เลิกปักหมุด" : "ปักหมุด") + "</button>" : "")
        + (n.status === "archived"
            ? '<button class="btn ghost sm" data-approve="' + esc(n.id) + '">เอากลับมาใช้</button>' : "")
        + (n.status !== "archived"
            ? '<button class="btn ghost sm" data-archive="' + esc(n.id) + '">เข้ากรุ</button>' : "")
        + '<button class="btn ghost sm" data-delnote="' + esc(n.id) + '">ลบ</button>'
        + "</div></div>").join(""))
    + '<div class="bar" style="margin-top:12px">'
    + '<input id="noteTitle" placeholder="หัวข้อ" style="width:220px">'
    + '<input id="noteBody" placeholder="สิ่งที่อยากให้จำ" style="flex:1;min-width:220px">'
    + '<button class="btn sm" id="addNote">เพิ่มเข้าความจำ</button>'
    + '<span class="muted" id="noteMsg"></span></div></div>';
}

function wireNotes() {
  const call = async (path, options) => { await api(path, options); reloadAgent(); };

  for (const b of document.querySelectorAll("[data-approve]"))
    b.onclick = () => call("/notes/" + b.dataset.approve + "/approve", { method: "POST" });

  for (const b of document.querySelectorAll("[data-archive]"))
    b.onclick = () => call("/notes/" + b.dataset.archive,
      { method: "PATCH", body: JSON.stringify({ status: "archived" }) });

  for (const b of document.querySelectorAll("[data-pin]")) {
    b.onclick = () => {
      const note = AG.notes.find((n) => n.id === b.dataset.pin);
      return call("/notes/" + b.dataset.pin,
        { method: "PATCH", body: JSON.stringify({ pinned: !note.pinned }) });
    };
  }

  for (const b of document.querySelectorAll("[data-delnote]"))
    b.onclick = () => {
      if (!confirm("ลบโน้ตนี้ทิ้งถาวร?")) return;
      return call("/notes/" + b.dataset.delnote, { method: "DELETE" });
    };

  if ($("#addNote")) $("#addNote").onclick = async () => {
    const title = $("#noteTitle").value.trim(), body = $("#noteBody").value.trim();
    if (!title || !body) return;
    const done = busy($("#addNote"));
    try {
      await call("/agents/" + encodeURIComponent(AG.agent.id) + "/notes",
        { method: "POST", body: JSON.stringify({ title: title, body: body }) });
    } catch (err) { done(); $("#noteMsg").textContent = err.message; }
  };
}

function agWork() {
  $("#agbody").innerHTML =
    '<div class="cards">'
    + '<div class="card"><b>' + AG.usage.calls.toLocaleString("th-TH") + "</b><span>ครั้งที่เรียกโมเดล</span></div>"
    + '<div class="card"><b>' + usd(AG.usage.costUsd) + "</b><span>ค่าใช้จ่ายสะสม</span></div>"
    + '<div class="card"><b>' + usd(AG.usage.avgCostUsd) + "</b><span>เฉลี่ยต่อครั้ง</span></div>"
    + '<div class="card"><b>' + (AG.usage.inputTokens + AG.usage.outputTokens).toLocaleString("th-TH")
    + "</b><span>โทเคนรวม</span></div></div>"
    + '<div class="tpl"><h3>ลองสั่งงานด้วยค่าปัจจุบัน</h3>'
    + '<p class="muted" style="margin:2px 0 10px"><b>เรียกโมเดลจริงและเสียเงินจริง</b>'
    + " ผลลัพธ์ไม่ถูกส่งไปช่องทางไหน จึงไม่มีข้อความหลุดไปหาครูหรือใน Discord</p>"
    + '<textarea id="tryInput" style="min-height:80px" placeholder="พิมพ์โจทย์ที่จะลอง"></textarea>'
    + '<div class="bar" style="margin-top:8px"><button class="btn sm" id="tryRun">สั่งงาน</button>'
    + '<span class="muted" id="tryMsg"></span></div>'
    + '<div id="tryOut"></div></div>'
    + '<h3 style="margin:18px 0 8px">งานล่าสุด</h3>'
    + '<p class="muted" style="margin:0 0 10px">กด "ลองใหม่" เพื่อสั่งงานเดิมด้วยค่าปัจจุบัน'
    + " แล้วเทียบผลเก่ากับผลใหม่ — นี่คือความหมายจริงของคำว่า optimize</p>"
    + (AG.recent.length === 0 ? '<p class="muted">ยังไม่มีงาน</p>' : AG.recent.map((t) =>
        '<div class="agnote"><div class="grow">'
        + "<b>" + esc(cut(t.input, 110)) + "</b>"
        + '<div class="muted">' + thDate(t.createdAt) + " " + clockTime(t.createdAt)
        + " · " + esc(t.status)
        + (t.error ? " · " + esc(cut(t.error, 80)) : "") + "</div>"
        + (t.result ? '<div class="muted">' + esc(cut(t.result, 220)) + "</div>" : "")
        + "</div>"
        + '<div class="rowbtns">'
        + '<button class="btn ghost sm" data-replay="' + esc(t.id) + '">ลองใหม่</button>'
        + '<button class="btn ghost sm" data-work="' + esc(t.id) + '">ดูทั้งงาน</button>'
        + "</div></div>").join(""));

  $("#tryRun").onclick = () => agTry({ input: $("#tryInput").value.trim() }, $("#tryRun"));
  for (const b of document.querySelectorAll("[data-replay]"))
    b.onclick = () => agTry({ taskId: b.dataset.replay }, b);
  for (const b of document.querySelectorAll("[data-work]"))
    b.onclick = () => agShowWork(b.dataset.work);
}

async function agTry(body, btn) {
  if (!body.input && !body.taskId) return;
  if (!confirm("สั่งงานจริงกับโมเดล (เสียเงินตามจริง) ดำเนินการต่อ?")) return;
  const done = busy(btn, "กำลังสั่งงาน…");
  $("#tryMsg").textContent = "";
  try {
    const res = await api("/agents/" + encodeURIComponent(AG.agent.id) + "/try",
      { method: "POST", body: JSON.stringify(body) });
    done();
    $("#tryOut").innerHTML =
      '<div class="agdiff">'
      + "<div><b>โจทย์</b><pre>" + esc(res.input) + "</pre></div>"
      + (res.previous
          ? "<div><b>ผลเดิม</b><pre>" + esc(res.previous.result || "(ไม่มีผล)") + "</pre></div>"
          : "")
      + "<div><b>ผลใหม่ด้วยค่าปัจจุบัน</b><pre>" + esc(res.text) + "</pre></div>"
      + '<div class="muted">' + esc(res.model) + " · " + usd(res.costUsd)
      + " · เรียกโมเดล " + res.rounds + " รอบ"
      + (Object.keys(res.tools).length > 0
          ? " · tool: " + esc(Object.entries(res.tools).map(([k, v]) => k + "×" + v).join(", "))
          : "")
      + "</div></div>";
  } catch (err) {
    done();
    $("#tryMsg").textContent = err.message;
  }
}

/** งานหนึ่งชิ้นทั้งกลุ่ม — ทุกขั้น กระดาน และเพดานเงิน */
async function agShowWork(taskId) {
  const w = await api("/work/" + taskId);
  const body = '<h3 style="margin:0 0 4px">งานชิ้นนี้</h3>'
    + '<p class="muted" style="margin:0 0 12px">ใช้ไปแล้ว <b>' + usd(w.totalCostUsd) + "</b>"
    + " · เพดานของงานนี้ " + (w.budgetUsd === null ? "ใช้ค่ากลางจาก .env" : usd(w.budgetUsd)) + "</p>"
    + w.stages.map((s) =>
        '<div class="agnote"><div class="grow"><b>ขั้น ' + s.stageNo + " · "
        + esc(s.stage || "รับเรื่อง") + "</b>"
        + ' <span class="pill">' + esc(nameOf(s.agentId)) + "</span>"
        + ' <span class="pill' + (s.status === "failed" ? " off" : s.status === "done" ? " ok" : "") + '">'
        + esc(s.status) + "</span>"
        + ' <span class="muted">' + usd(s.costUsd) + "</span>"
        + '<div class="muted">' + esc(cut(s.input, 160)) + "</div>"
        + (s.error ? '<div class="muted">⚠ ' + esc(s.error) + "</div>" : "")
        + "</div>"
        + (s.status === "failed"
            ? '<div class="rowbtns"><button class="btn ghost sm" data-retry="' + esc(s.taskId)
              + '">ทำขั้นนี้ใหม่</button></div>'
            : "")
        + "</div>").join("")
    + '<h3 style="margin:18px 0 8px">กระดานงาน</h3>'
    + (w.board.length === 0
        ? '<p class="muted">ยังไม่มีอะไรบนกระดาน</p>'
        : w.board.map((n) =>
            '<div class="agnote"><div class="grow"><b>' + esc(nameOf(n.agentId)) + " · "
            + esc(n.title || n.kind) + "</b>"
            + '<div class="muted">' + esc(cut(n.body, 400)) + "</div></div></div>").join(""))
    + '<div class="bar" style="margin-top:14px">'
    + '<label class="muted">เพดานเฉพาะงานนี้ ($)</label>'
    + '<input type="number" id="wBudget" step="0.05" min="0" max="100" style="width:110px" value="'
    + (w.budgetUsd === null ? "" : w.budgetUsd) + '">'
    + '<button class="btn sm" id="wSave">ตั้งเพดาน</button>'
    + '<button class="btn ghost sm" id="wClear">ใช้ค่ากลาง</button>'
    + "</div>";

  $("#dlgForm").innerHTML = '<div style="max-width:720px">' + body + "</div>";
  $("#dlg").showModal();

  for (const b of document.querySelectorAll("[data-retry]"))
    b.onclick = async () => {
      await api("/tasks/" + b.dataset.retry + "/requeue", { method: "POST" });
      $("#dlg").close();
    };
  $("#wSave").onclick = async () => {
    const value = $("#wBudget").value.trim();
    await api("/work/" + w.rootTaskId + "/budget",
      { method: "PATCH", body: JSON.stringify({ budgetUsd: value === "" ? null : Number(value) }) });
    $("#dlg").close();
  };
  $("#wClear").onclick = async () => {
    await api("/work/" + w.rootTaskId + "/budget",
      { method: "PATCH", body: JSON.stringify({ budgetUsd: null }) });
    $("#dlg").close();
  };
}

/**
 * ปิดการเติมข้อความอัตโนมัติของเบราว์เซอร์ทั้งหน้า
 *
 * Chrome เดาความหมายของช่องจากชื่อฟิลด์ แล้วเสนอชื่อ/ที่อยู่ที่เคยกรอกไว้ในเว็บอื่น
 * ของเครื่องหรือของโทรศัพท์ที่ซิงก์กันมาให้ ซึ่งไม่ใช่ข้อมูลในระบบนี้เลย
 * คำแนะนำในหน้านี้ต้องมาจากฐานข้อมูลของโรงเรียนเท่านั้น
 */
function killAutofill(root) {
  for (const el of root.querySelectorAll("input, textarea")) {
    el.setAttribute("autocomplete", "off");
    el.setAttribute("autocorrect", "off");
    el.setAttribute("spellcheck", "false");
    // Safari ไม่สนใจ autocomplete="off" กับช่องข้อความธรรมดา แต่ยกเว้นให้ช่องค้นหา
    if (el.tagName === "INPUT" && (!el.type || el.type === "text")) el.type = "search";
    el.setAttribute("data-lpignore", "true");
    el.setAttribute("data-1p-ignore", "");
    el.setAttribute("data-form-type", "other");

    /**
     * Safari ตัดสินใจว่าจะเสนอรายชื่อผู้ติดต่อหรือไม่ "ตอนโฟกัส" และจำจากชื่อฟิลด์
     * ที่เคยเห็น — ลบข้อความแล้วพิมพ์ใหม่จึงโดนเสนออีกรอบทั้งที่ครั้งแรกเงียบ
     *
     * สลับชื่อฟิลด์ใหม่ทุกครั้งที่โฟกัส Safari จึงไม่มีประวัติของชื่อนั้นให้จับคู่
     * ค่าที่ส่งเซิร์ฟเวอร์อ่านจาก data-field ไม่ใช่ name จึงไม่กระทบการบันทึก
     */
    if (el.tagName === "INPUT" && el.name && !el.dataset.field) {
      el.dataset.field = el.name;
    }
    if (el.dataset.field && !el.dataset.shuffled) {
      el.dataset.shuffled = "1";
      const shuffle = () => {
        el.name = el.dataset.field + "_" + Math.random().toString(36).slice(2, 8);
      };
      shuffle();
      el.addEventListener("focus", shuffle);
    }
  }
}

/** อ่านค่าจากฟอร์มด้วยชื่อฟิลด์จริง ไม่ใช่ชื่อที่สลับไว้กัน AutoFill */
/**
 * เขียนค่าลงช่อง — ต้องหาแบบเดียวกับ fieldValue
 *
 * ช่องที่มีตัวช่วยพิมพ์ถูกแปลงเป็นกล่อง contenteditable ไปแล้ว ชื่อ name หายไป
 * เหลือแต่ data-field — ถ้าหาแค่ name จะหาไม่เจอ แล้วการเติมข้อมูลจากคำสั่งจะเงียบไปเฉย ๆ
 */
function setFieldValue(form, field, value) {
  const el = form.querySelector('[data-field="' + field + '"]')
    || form.querySelector('[name="' + field + '"]');
  if (!el) return false;
  el.value = value;
  return true;
}

function fieldValue(form, field) {
  // select ไม่ได้ถูกสลับชื่อ (Safari ไม่เสนอรายชื่อผู้ติดต่อให้) จึงหาด้วยชื่อเดิมได้
  const el = form.querySelector('[data-field="' + field + '"]')
    || form.querySelector('[name="' + field + '"]');
  if (!el) return "";
  // กล่อง contenteditable ไม่มี .value ของจริง ต้องอ่านจากข้อความข้างใน
  return el.value !== undefined ? el.value : el.textContent;
}

new MutationObserver((records) => {
  for (const rec of records)
    for (const node of rec.addedNodes)
      if (node.nodeType === 1) killAutofill(node);
}).observe(document.documentElement, { childList: true, subtree: true });

async function boot() {
  try {
    [kinds, staffList, allTags, recordTypes] = await Promise.all(
      [api("/kinds"), api("/staff"), api("/tags"), api("/record-types")]);
    show(pageFromUrl());
  } catch (err) { if (err.message !== "401") renderLogin(err.message); }
}

// ปุ่มย้อนกลับ/ไปข้างหน้าของเบราว์เซอร์ต้องพาไปหน้าที่ URL บอก ไม่ใช่ออกจากเว็บ
// ปุ่มปิดของหน้าต่าง — ผูกครั้งเดียว ใช้ได้กับทุกหน้าต่างเพราะอยู่นอก #dlgForm
$("#dlgX").onclick = () => $("#dlg").close();

window.addEventListener("popstate", () => {
  if (document.querySelector("#main")) show(pageFromUrl());
});
boot();
</script>
</body>
</html>`;
