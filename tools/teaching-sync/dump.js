"use strict";
/* 列出資料庫現況，供每日排程比對行事曆用
   用法：node tools/teaching-sync/dump.js [起始日期 YYYY-MM-DD] */
const { getToken, listRecords } = require("./sync-lib");

(async () => {
  const from = process.argv[2] || "2026-01-01";
  const tok = await getToken();
  const recs = await listRecords(tok);
  const inRange = recs.filter(r => (r.date || "") >= from).sort((a, b) => a.date.localeCompare(b.date));
  console.log(`teaching_records 共 ${recs.length} 筆；${from} 之後 ${inRange.length} 筆：`);
  for (const r of inRange) {
    console.log([r.date, (r.timeStart || "--:--"), (r.role || "講師"), r.title,
                 r.gmailMsgId || "（無 dedup key）"].join(" | "));
  }
})().catch(e => { console.error("失敗：", e.message); process.exit(1); });
