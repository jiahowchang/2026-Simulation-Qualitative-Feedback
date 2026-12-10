"use strict";
/* 把「看不出身分」的行程放進網站的「📥 行事曆待確認身分」區，等本人勾選
   用法：node tools/teaching-sync/pend.js pending.json
   pending.json 是陣列，每個元素：
   {
     "eventId": "日曆事件 id（必填）",
     "title": "行程名稱", "date": "2027-01-06",
     "timeStart": "14:00", "timeEnd": "15:00",
     "location": "地點",
     "note": "為什麼不確定（會顯示在網站上，一句話）",
     "suggestCategory": "（選填）勾講師／進修時預設帶入的類別",
     "suggestMethod": "（選填）預設教學形式"
   }
   已在教學紀錄、已在待確認、或使用者標過「不列入」的會自動略過。 */
const fs = require("fs");
const { getToken, addPending } = require("./sync-lib");

(async () => {
  const file = process.argv[2];
  if (!file) { console.error("用法：node tools/teaching-sync/pend.js pending.json"); process.exit(1); }
  const items = JSON.parse(fs.readFileSync(file, "utf8"));
  if (!Array.isArray(items)) throw new Error("pending.json 必須是陣列");
  const missing = items.filter(i => !i.eventId || !i.title || !i.date);
  if (missing.length) throw new Error("以下項目缺 eventId/title/date：" + JSON.stringify(missing));
  const tok = await getToken();
  const { added, skipped } = await addPending(tok, items);
  console.log(`放進待確認 ${added.length} 筆：`);
  added.forEach(a => console.log("  ?", a));
  if (skipped.length) {
    console.log(`略過 ${skipped.length} 筆：`);
    skipped.forEach(s => console.log("  -", s));
  }
})().catch(e => { console.error("失敗：", e.message); process.exit(1); });
