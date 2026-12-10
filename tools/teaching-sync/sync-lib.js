"use strict";
/* 教學歷程 × Google 日曆同步工具（給每日排程用）
   - 認證：沿用本機 firebase-tools 的 refresh_token 換 access token
     （~/.config/configstore/firebase-tools.json，僅本機存在，雲端跑不了）
   - 寫入 teaching_records 後，Cloud Function teachingPublicSync 會自動把
     去識別化欄位同步到公開頁，不必另外處理 */
const fs = require("fs");
const os = require("os");
const crypto = require("crypto");

const PROJECT = "speech-to-text-2f776";
const BASE = `https://firestore.googleapis.com/v1/projects/${PROJECT}/databases/(default)/documents`;
const CLIENT_ID = "563584335869-fgrhgmd47bqnekij5i8b5pr03ho849e6.apps.googleusercontent.com";
const CLIENT_SECRET = "j9iVZfS8kkCEFUPaAeJV0sAi";

async function getToken() {
  const p = os.homedir() + "/.config/configstore/firebase-tools.json";
  const cs = JSON.parse(fs.readFileSync(p, "utf8"));
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: CLIENT_ID, client_secret: CLIENT_SECRET,
      refresh_token: cs.tokens.refresh_token, grant_type: "refresh_token",
    }),
  });
  const j = await res.json();
  if (!j.access_token) throw new Error("取得 access token 失敗：" + JSON.stringify(j));
  return j.access_token;
}

const decode = f => {
  if (!f) return undefined;
  const k = Object.keys(f)[0];
  if (k === "arrayValue") return (f.arrayValue.values || []).map(decode);
  if (k === "mapValue") return Object.fromEntries(Object.entries(f.mapValue.fields || {}).map(([a, b]) => [a, decode(b)]));
  if (k === "integerValue") return Number(f.integerValue);
  if (k === "doubleValue") return f.doubleValue;
  if (k === "booleanValue") return f.booleanValue;
  return f[k];
};

const encode = v =>
  Array.isArray(v) ? { arrayValue: { values: v.map(encode) } }
  : (v && typeof v === "object") ? { mapValue: { fields: Object.fromEntries(Object.entries(v).map(([k, x]) => [k, encode(x)])) } }
  : typeof v === "number" ? (Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v })
  : typeof v === "boolean" ? { booleanValue: v }
  : { stringValue: String(v) };

async function listRecords(tok) {
  let docs = [], pageToken = "";
  do {
    const u = new URL(BASE + "/teaching_records");
    u.searchParams.set("pageSize", "300");
    if (pageToken) u.searchParams.set("pageToken", pageToken);
    const j = await (await fetch(u, { headers: { Authorization: "Bearer " + tok } })).json();
    if (j.error) throw new Error(JSON.stringify(j.error));
    docs = docs.concat(j.documents || []);
    pageToken = j.nextPageToken || "";
  } while (pageToken);
  return docs.map(d => ({
    id: d.name.split("/").pop(),
    ...Object.fromEntries(Object.entries(d.fields || {}).map(([a, b]) => [a, decode(b)])),
  }));
}

async function listPending(tok) {
  const u = new URL(BASE + "/teaching_pending");
  u.searchParams.set("pageSize", "300");
  const j = await (await fetch(u, { headers: { Authorization: "Bearer " + tok } })).json();
  if (j.error) throw new Error(JSON.stringify(j.error));
  return (j.documents || []).map(d => ({
    id: d.name.split("/").pop(),
    ...Object.fromEntries(Object.entries(d.fields || {}).map(([a, b]) => [a, decode(b)])),
  }));
}

/* 把「看不出身分」的行程放進 teaching_pending，等本人在網站上勾選
   items: [{ eventId, title, date, timeStart, timeEnd, location, note,
             suggestCategory?, suggestMethod? }]
   doc id = "gcal_<eventId>"；已在待確認（含已標不列入）或已在 teaching_records 的都略過 */
async function addPending(tok, items) {
  const [records, pend] = await Promise.all([listRecords(tok), listPending(tok)]);
  const inRecords = new Set(records.map(r => r.gmailMsgId).filter(Boolean));
  const inPending = new Set(pend.map(p => p.id));
  const now = new Date().toISOString();
  const writes = [], added = [], skipped = [];
  for (const it of items) {
    const key = "gcal_" + it.eventId;
    if (inRecords.has(key) || records.some(r => r.date === it.date && r.title === it.title)) {
      skipped.push(it.date + " " + it.title + "（已在教學紀錄）"); continue;
    }
    if (inPending.has(key)) { skipped.push(it.date + " " + it.title + "（已在待確認或已標不列入）"); continue; }
    const f = {
      eventId: it.eventId, title: it.title, date: it.date,
      timeStart: it.timeStart || "", timeEnd: it.timeEnd || "",
      location: it.location || "", note: it.note || "", status: "pending",
    };
    if (it.suggestCategory) f.suggestCategory = it.suggestCategory;
    if (it.suggestMethod) f.suggestMethod = it.suggestMethod;
    writes.push({ update: {
      name: `projects/${PROJECT}/databases/(default)/documents/teaching_pending/${key}`,
      fields: { ...Object.fromEntries(Object.entries(f).map(([k, v]) => [k, encode(v)])),
                createdAt: { timestampValue: now } },
    } });
    added.push(it.date + " " + it.title);
  }
  if (writes.length) {
    const res = await fetch(BASE + ":commit", {
      method: "POST",
      headers: { Authorization: "Bearer " + tok, "Content-Type": "application/json" },
      body: JSON.stringify({ writes }),
    });
    if (!res.ok) throw new Error(await res.text());
  }
  return { added, skipped };
}

const newId = () => {
  const cs = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
  return Array.from(crypto.randomBytes(20)).map(b => cs[b % cs.length]).join("");
};

/* items: [{ eventId, title, date, timeStart, timeEnd, role, category, method,
             audiences, location, content }] */
async function addRecords(tok, items) {
  const [existing, pend] = await Promise.all([listRecords(tok), listPending(tok)]);
  const seen = new Set(existing.map(r => r.gmailMsgId).filter(Boolean));
  const dismissed = new Set(pend.filter(p => p.status === "dismissed").map(p => p.id));
  const now = new Date().toISOString();
  const writes = [], added = [], skipped = [];
  for (const it of items) {
    const key = "gcal_" + it.eventId;
    if (seen.has(key)) { skipped.push(it.date + " " + it.title); continue; }
    // 使用者在網站上標過「不列入」的，排程不可再加回來
    if (dismissed.has(key)) { skipped.push(it.date + " " + it.title + "（使用者標記不列入）"); continue; }
    // 同日同名也視為重複（手動建過、或日曆事件換了 id）
    if (existing.some(r => r.date === it.date && r.title === it.title)) {
      skipped.push(it.date + " " + it.title + "（同日同名已存在）"); continue;
    }
    const f = {
      title: it.title, date: it.date,
      timeStart: it.timeStart || "", timeEnd: it.timeEnd || "",
      role: it.role || "講師", category: it.category || "其他", method: it.method || "",
      audiences: it.audiences || [], audienceCount: 0, hours: 0,
      location: it.location || "", content: it.content || "",
      materials: [], feedbacks: [], files: [], certs: [], photos: [], matFiles: [],
      reflection: "", source: "gcal", gmailMsgId: key,
    };
    writes.push({ update: {
      name: `projects/${PROJECT}/databases/(default)/documents/teaching_records/${newId()}`,
      fields: { ...Object.fromEntries(Object.entries(f).map(([k, v]) => [k, encode(v)])),
                createdAt: { timestampValue: now }, updatedAt: { timestampValue: now } },
    } });
    added.push(it.date + " " + it.title);
  }
  for (let i = 0; i < writes.length; i += 200) {
    const res = await fetch(BASE + ":commit", {
      method: "POST",
      headers: { Authorization: "Bearer " + tok, "Content-Type": "application/json" },
      body: JSON.stringify({ writes: writes.slice(i, i + 200) }),
    });
    if (!res.ok) throw new Error(await res.text());
  }
  return { added, skipped };
}

module.exports = { getToken, listRecords, addRecords, listPending, addPending, BASE };
