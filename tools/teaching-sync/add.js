"use strict";
/* 把候選行程寫入 teaching_records
   用法：node tools/teaching-sync/add.js candidates.json
   candidates.json 是陣列，每個元素：
   {
     "eventId": "日曆事件 id（必填，用來防重複）",
     "title": "課程名稱", "date": "2026-12-03",
     "timeStart": "08:30", "timeEnd": "10:00",
     "role": "講師|學生|教學行政",
     "category": "急救復甦|TRM 團隊資源管理|跨專業教育 IPE|模擬醫學|災難醫學|臨床教學|演講／課程|教學會議|其他",
     "method": "工作坊|模擬情境演練|課堂講授|床邊教學|OSCE／技能考核|線上課程|小組討論|其他",
     "audiences": ["PGY", "護理師"],
     "location": "新竹急診會議室",
     "content": "備註（不會出現在公開頁）"
   }
   寫入後 Cloud Function teachingPublicSync 會自動同步到公開頁。 */
const fs = require("fs");
const { getToken, addRecords } = require("./sync-lib");

(async () => {
  const file = process.argv[2];
  if (!file) { console.error("用法：node tools/teaching-sync/add.js candidates.json"); process.exit(1); }
  const items = JSON.parse(fs.readFileSync(file, "utf8"));
  if (!Array.isArray(items)) throw new Error("candidates.json 必須是陣列");
  const missing = items.filter(i => !i.eventId || !i.title || !i.date);
  if (missing.length) throw new Error("以下項目缺 eventId/title/date：" + JSON.stringify(missing));

  const tok = await getToken();
  const { added, skipped } = await addRecords(tok, items);
  console.log(`新增 ${added.length} 筆：`);
  added.forEach(a => console.log("  +", a));
  if (skipped.length) {
    console.log(`略過 ${skipped.length} 筆（已存在）：`);
    skipped.forEach(s => console.log("  -", s));
  }
})().catch(e => { console.error("失敗：", e.message); process.exit(1); });
