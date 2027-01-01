const { Telegraf } = require("telegraf");
const { Pool } = require("pg");
const http = require("http");

// ---------- MULTI-TOKEN SUPPORT (BOT_TOKENS or single BOT_TOKEN) ----------
const BOT_TOKENS = (process.env.BOT_TOKENS || process.env.BOT_TOKEN || "")
  .split(",")
  .map((t) => t.trim())
  .filter(Boolean);

if (BOT_TOKENS.length === 0) {
  console.error("❌ BOT_TOKEN or BOT_TOKENS missing! Set it in Render Environment Variables.");
  process.exit(1);
}

const DATABASE_URL = process.env.DATABASE_URL;
if (!DATABASE_URL) {
  console.error("❌ DATABASE_URL missing! Add your PostgreSQL URL in Render Environment Variables.");
  process.exit(1);
}

// ---------- 3-TIER ADMIN / OWNER ENVIRONMENT CONFIG ----------
const DEFAULT_ADMINS = (process.env.ADMIN_IDS || "5006281199")
  .split(",")
  .map((id) => Number(id.trim()))
  .filter(Boolean);

const MAIN_ADMIN_ID = DEFAULT_ADMINS[0];
const OWNER_ID = Number(process.env.OWNER_ID || MAIN_ADMIN_ID);
const START_NOTIFY_ADMIN_ID = process.env.START_NOTIFY_ADMIN_ID
  ? Number(String(process.env.START_NOTIFY_ADMIN_ID).trim())
  : null;

const STORE_NAME = process.env.STORE_NAME || "Our Store";
const REXO_API_URL = process.env.REXO_API_URL || "https://qtm-bolt.sbs/api/v1.php";
const DEFAULT_REXO_API_KEY = "qntm_dbcb4c848f14430c5f838967f6e7b89f4b4a1f7370f50f79";

// ---------- 3 WELCOME SAMPLES (HTML) ----------
const WELCOME_STYLE_1 =
  `╔══════════════════════╗\n` +
  `✨ <b>WELCOME TO {store}</b> ✨\n` +
  `╚══════════════════════╝\n\n` +
  `👤 <b>Name:</b> {name}\n` +
  `🆔 <b>Bot ID:</b> #{botid}\n` +
  `👑 <b>Role:</b> {role}\n` +
  `💰 <b>Balance:</b> ₹{balance}\n` +
  `📂 <b>User ID:</b> <code>{uid}</code>\n\n` +
  `<i>🚀 Choose an option from the menu below to continue.</i>`;

const WELCOME_STYLE_2 =
  `👋 <b>Hey {name}, welcome to {store}!</b>\n` +
  `━━━━━━━━━━━━━━━━━━\n` +
  `• <b>ID:</b> <code>{uid}</code> (#{botid})\n` +
  `• <b>Status:</b> {role}\n` +
  `• <b>Wallet:</b> <b>₹{balance}</b>\n\n` +
  `Tap a button below to buy keys instantly ⚡`;

const WELCOME_STYLE_3 =
  `🔥 <b>{store} — OFFICIAL STORE</b> 🔥\n\n` +
  `🎮 Player: <b>{name}</b>\n` +
  `🪪 Member: <b>#{botid}</b> ({role})\n` +
  `💳 Credits: <b>₹{balance}</b>\n` +
  `🆔 Telegram ID: <code>{uid}</code>\n\n` +
  `<b>👇 Instant Auto-Delivery 24×7 👇</b>`;

const DEFAULT_WELCOME_TEMPLATE = WELCOME_STYLE_1;

// Escape HTML so <pre> block shows raw tags for easy copy-paste editing
function escapeHtml(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

// IST Date key helper (YYYY-MM-DD)
function getISTDateKey(dateObj = new Date()) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).formatToParts(dateObj);
  const y = parts.find((p) => p.type === "year")?.value || "2027";
  const m = parts.find((p) => p.type === "month")?.value || "01";
  const d = parts.find((p) => p.type === "day")?.value || "01";
  return `${y}-${m}-${d}`;
}

function getLast7DateKeys() {
  const keys = [];
  const now = new Date();
  for (let i = 0; i < 7; i++) {
    const dt = new Date(now.getTime() - i * 24 * 60 * 60 * 1000);
    keys.push(getISTDateKey(dt));
  }
  return keys;
}

// Parse IST date string "YYYY-MM-DD HH:MM" or "YYYY-MM-DD" -> timestamp ms
function parseISTDateTime(input) {
  const s = String(input || "").trim();
  let match = s.match(/^(\d{4})-(\d{2})-(\d{2})(?:\s+(\d{2}):(\d{2}))?$/);
  if (!match) return null;
  const [, y, m, d, hh = "23", mm = "59"] = match;
  const isoIST = `${y}-${m}-${d}T${hh}:${mm}:00+05:30`;
  const ts = Date.parse(isoIST);
  return isNaN(ts) ? null : ts;
}

function formatISTDateTime(ts) {
  if (!ts || Number(ts) <= 0) return "None";
  return new Date(Number(ts)).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" });
}

// Parse coupon validity (e.g. 1d, 2d, 7d, 1y, 30, 0) -> timestamp ms or 0 (never)
function parseCouponExpiry(raw) {
  if (!raw) return 0;
  const s = String(raw).trim().toLowerCase();
  if (s === "0" || s === "never" || s === "life" || s === "lifetime") return 0;
  const m = s.match(/^(\d+)([dmyh]?)$/);
  if (!m) return 0;
  const n = Number(m[1]);
  const unit = m[2] || "d";
  if (isNaN(n) || n <= 0) return 0;
  let ms = n * 24 * 60 * 60 * 1000;
  if (unit === "h") ms = n * 60 * 60 * 1000;
  else if (unit === "m") ms = n * 30 * 24 * 60 * 60 * 1000;
  else if (unit === "y") ms = n * 365 * 24 * 60 * 60 * 1000;
  return Date.now() + ms;
}

function formatExpiry(ts) {
  if (!ts || Number(ts) <= 0) return "Never";
  return new Date(Number(ts)).toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata" });
}

// ---------- CUSTOM ANIMATED EMOJI ICONS ----------
const BTN_ICONS = {
  confirm: "6285122679880031725",
  cancel: "6179292465208499720",
  back: "6149891554346542138",
  purchase: "6167852046721491649",
  balance: "6152355495479878370",
  add_bal: "6152355495479878370",
  stock: "6082548223786883514",
  prices: "6267068789146260253",
  history: "6082548223786883514"
};

const GAME_ICONS = {
  "8bp": "6149707429098562098",
  carrom: "6095853203541205351"
};

const customEmojiState = new Map();

function isEmojiActive(botKey) {
  return customEmojiState.get(botKey) !== false;
}

function mkBtn(botKey, text, style, iconId, extra = {}) {
  const btn = { text, style, ...extra };
  if (isEmojiActive(botKey) && iconId) {
    btn.icon_custom_emoji_id = String(iconId);
  }
  return btn;
}

async function checkPremiumEmojiSupport(telegram, botKey, chatId) {
  try {
    const res = await telegram.sendMessage(
      chatId,
      `<tg-emoji emoji-id="${BTN_ICONS.purchase}">🛒</tg-emoji>`,
      { parse_mode: "HTML" }
    );
    const hasCustom =
      Array.isArray(res.entities) && res.entities.some((e) => e.type === "custom_emoji");
    customEmojiState.set(botKey, hasCustom);
    await telegram.deleteMessage(chatId, res.message_id).catch(() => {});
    console.log(
      hasCustom
        ? `🎨 [${botKey}] Auto-Check: Telegram Premium Custom Emojis ACTIVE`
        : `🙂 [${botKey}] Auto-Check: No TG Premium — using Normal Emojis automatically`
    );
    return hasCustom;
  } catch (err) {
    customEmojiState.set(botKey, false);
    return false;
  }
}

// ---------- POSTGRESQL DATABASE (NEON.TECH / RENDER SUPPORT) ----------
const pool = new Pool({
  connectionString: DATABASE_URL,
  ssl: DATABASE_URL.includes("localhost") ? false : { rejectUnauthorized: false }
});

let db = {};

async function initDB() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS bot_kv (
      key TEXT PRIMARY KEY,
      value JSONB
    );
  `);
  const res = await pool.query("SELECT key, value FROM bot_kv");
  db = {};
  for (const row of res.rows) {
    db[row.key] = row.value;
  }
  console.log(`✅ PostgreSQL loaded: ${res.rows.length} keys restored.`);
}

function saveKeyToDB(key, value) {
  pool.query(
    `INSERT INTO bot_kv (key, value)
     VALUES ($1, $2::jsonb)
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
    [key, JSON.stringify(value)]
  ).catch((err) => console.error(`DB save error (${key}):`, err.message));
}

function deleteKeyFromDB(key) {
  pool.query("DELETE FROM bot_kv WHERE key = $1", [key])
    .catch((err) => console.error(`DB delete error (${key}):`, err.message));
}

const getProp = (key, fallback = null) =>
  db[key] !== undefined && db[key] !== null ? db[key] : fallback;

const setProp = (key, value) => {
  db[key] = value;
  saveKeyToDB(key, value);
};

const delProp = (key) => {
  delete db[key];
  deleteKeyFromDB(key);
};

// ---------- REXO OFFICIAL PANEL API (qtm-bolt.sbs/api/v1.php) ----------
function getRexoApiKey() {
  return getProp("REXO_API_KEY", process.env.REXO_API_KEY || DEFAULT_REXO_API_KEY);
}

function isRexoApiSet() {
  return Boolean(String(getRexoApiKey() || "").trim());
}

// Hardcoded exact official Game IDs (REXO-8BP & REXO-CRM)
function getRexoGameId(gameType) {
  const g = String(gameType || "").toLowerCase();
  if (g === "8bp") return getProp("rexo_api_game_8bp", "REXO-8BP");
  return getProp("rexo_api_game_carrom", "REXO-CRM");
}

// ---------- REXO DYNAMIC BONUS DAYS HELPERS ----------
const DEFAULT_REXO_CARROM_BONUS = { 1: 2, 3: 5, 7: 12, 15: 22, 30: 45 };

function getRexoBonusConfig() {
  const active = Boolean(getProp("rexo_bonus_active", false));
  const map = getProp("rexo_bonus_map", DEFAULT_REXO_CARROM_BONUS) || DEFAULT_REXO_CARROM_BONUS;
  const expiresAt = Number(getProp("rexo_bonus_expires_at", 0)) || 0;
  return { active, map, expiresAt };
}

function checkAndExpireRexoBonus() {
  const { active, expiresAt } = getRexoBonusConfig();
  if (active && expiresAt > 0 && Date.now() >= expiresAt) {
    setProp("rexo_bonus_active", false);
    delProp("rexo_bonus_expires_at");
    return true;
  }
  return false;
}

function getEffectiveRexoDuration(gameType, durationDays) {
  checkAndExpireRexoBonus();
  const baseDays = Number(durationDays);
  const g = String(gameType || "").toLowerCase();
  if (g !== "carrom") return baseDays;
  const { active, map } = getRexoBonusConfig();
  if (!active || !map) return baseDays;
  const mapped = Number(map[String(baseDays)] ?? map[baseDays]);
  return mapped > 0 ? mapped : baseDays;
}

async function callRexoAPI(payload) {
  const apiKey = getRexoApiKey();
  if (!apiKey) throw new Error("REXO_API_KEY set nahi hai.");

  const resp = await fetch(REXO_API_URL, {
    method: "POST",
    headers: {
      "X-API-Key": apiKey,
      "Authorization": `Bearer ${apiKey}`,
      "Content-Type": "application/json",
      "Accept": "application/json",
      "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36"
    },
    body: JSON.stringify(payload)
  });

  const rawText = await resp.text();
  let data = {};
  try {
    data = JSON.parse(rawText);
  } catch (e) {
    console.log("REXO RAW NON-JSON RESPONSE:", resp.status, rawText.slice(0, 300));
  }

  if (!resp.ok) {
    const errMsg = data.message || data.error || `HTTP ${resp.status}`;
    throw new Error(errMsg);
  }
  return data;
}

async function generateRexoKeyFromAPI(gameType, durationDays, qty = 1, orderNote = "") {
  const gameId = getRexoGameId(gameType);
  const apiDurationDays = getEffectiveRexoDuration(gameType, durationDays);

  const res = await callRexoAPI({
    action: "create_key",
    game: gameId,
    duration_days: apiDurationDays,
    amount: Number(qty),
    max_devices: 1,
    note: orderNote || "Telegram Bot Order"
  });

  if (Array.isArray(res.keys) && res.keys.length > 0) return res.keys;
  if (res.key) return [res.key];
  if (res.data && Array.isArray(res.data.keys)) return res.data.keys;
  if (res.data && res.data.key) return [res.data.key];
  throw new Error(res.message || "API ne key return nahi ki.");
}

const getAdminList = () => {
  const list = getProp("admin_list", DEFAULT_ADMINS);
  return Array.isArray(list) ? list.map(Number) : DEFAULT_ADMINS;
};

const isAdmin = (userId) => {
  const id = Number(userId);
  if (id === OWNER_ID || DEFAULT_ADMINS.includes(id)) return true;
  return getAdminList().includes(id);
};

const isOwner = (userId) => Number(userId) === OWNER_ID;

const isReseller = (uid) => {
  const team = getProp("team_list", []);
  return Array.isArray(team) && team.map(String).includes(String(uid));
};

const getBalance = (uid) => Number(getProp(`${uid}_balance`, 0)) || 0;
const setBalance = (uid, amt) => setProp(`${uid}_balance`, Math.max(0, Number(amt) || 0));

const setUserState = (uid, obj) => setProp(`state_${uid}`, obj);
const getUserState = (uid) => getProp(`state_${uid}`, null);
const clearUserState = (uid) => delProp(`state_${uid}`);

// ---------- DAILY STATS, DEPOSIT & TOP BUYER HELPERS ----------
function recordDailyStat(field, amount = 1) {
  const today = getISTDateKey();
  const stats = getProp("daily_stats", {}) || {};
  if (!stats[today]) {
    stats[today] = { keys_sold: 0, revenue: 0, deposits: 0, new_users: 0 };
  }
  stats[today][field] = (Number(stats[today][field]) || 0) + (Number(amount) || 0);
  setProp("daily_stats", stats);
}

function recordUserPurchaseStats(uid, qty, totalPaid) {
  const id = String(uid);
  setProp(`${id}_total_keys`, (Number(getProp(`${id}_total_keys`, 0)) || 0) + (Number(qty) || 0));
  setProp(`${id}_total_spent`, (Number(getProp(`${id}_total_spent`, 0)) || 0) + (Number(totalPaid) || 0));
  let buyers = getProp("all_buyer_ids", []);
  if (!Array.isArray(buyers)) buyers = [];
  buyers = buyers.map(String);
  if (!buyers.includes(id)) {
    buyers.push(id);
    setProp("all_buyer_ids", buyers);
  }
}

function recordUserDepositStats(uid, amount) {
  const id = String(uid);
  const amt = Number(amount) || 0;
  if (amt <= 0) return;
  setProp(`${id}_total_deposit`, (Number(getProp(`${id}_total_deposit`, 0)) || 0) + amt);
  setProp("global_total_deposits", (Number(getProp("global_total_deposits", 0)) || 0) + amt);
  let buyers = getProp("all_buyer_ids", []);
  if (!Array.isArray(buyers)) buyers = [];
  buyers = buyers.map(String);
  if (!buyers.includes(id)) {
    buyers.push(id);
    setProp("all_buyer_ids", buyers);
  }
  recordDailyStat("deposits", amt);
}

function buildStatsReportText() {
  const stats = getProp("daily_stats", {}) || {};
  const today = getISTDateKey();
  const todayData = stats[today] || { keys_sold: 0, revenue: 0, deposits: 0, new_users: 0 };
  const last7 = getLast7DateKeys();

  let wKeys = 0, wRev = 0, wDep = 0, wUsers = 0, breakdown = "";
  for (const d of last7) {
    const s = stats[d] || { keys_sold: 0, revenue: 0, deposits: 0, new_users: 0 };
    wKeys += Number(s.keys_sold) || 0;
    wRev += Number(s.revenue) || 0;
    wDep += Number(s.deposits) || 0;
    wUsers += Number(s.new_users) || 0;
    breakdown += `• <code>${d}</code>: ${s.keys_sold} keys | ₹${s.revenue} rev | ₹${s.deposits} dep | +${s.new_users} users\n`;
  }

  const totalUsers = Number(getProp("next_botid", 0)) || 0;
  const totalDepsAll = Number(getProp("global_total_deposits", 0)) || 0;
  const allBuyers = getProp("all_buyer_ids", []) || [];
  let totalKeysAll = 0, totalRevAll = 0;
  for (const id of allBuyers) {
    totalKeysAll += Number(getProp(`${id}_total_keys`, 0)) || 0;
    totalRevAll += Number(getProp(`${id}_total_spent`, 0)) || 0;
  }

  return (
    `📊 <b>SALES & STORE STATS (${STORE_NAME})</b>\n━━━━━━━━━━━━━━━━━━\n\n` +
    `<b>📅 Today (${today}):</b>\n` +
    `• Keys Sold: <b>${todayData.keys_sold}</b>\n` +
    `• Revenue: <b>₹${todayData.revenue}</b>\n` +
    `• Deposits: <b>₹${todayData.deposits}</b>\n` +
    `• New Users: <b>${todayData.new_users}</b>\n\n` +
    `<b>🗓 Last 7 Days Summary:</b>\n` +
    `• Keys Sold: <b>${wKeys}</b>\n` +
    `• Revenue: <b>₹${wRev}</b>\n` +
    `• Deposits: <b>₹${wDep}</b>\n` +
    `• New Users: <b>${wUsers}</b>\n\n` +
    `<b>📆 Daily Breakdown (7 Days):</b>\n${breakdown}\n` +
    `<b>🏆 All-Time Total:</b>\n` +
    `• Total Users: <b>${totalUsers}</b>\n` +
    `• Total Keys Sold: <b>${totalKeysAll}</b>\n` +
    `• Total Revenue: <b>₹${totalRevAll}</b>\n` +
    `• Total Deposits: <b>₹${totalDepsAll}</b>`
  );
}

function buildTotalDepositsText() {
  const globalTotal = Number(getProp("global_total_deposits", 0)) || 0;
  const stats = getProp("daily_stats", {}) || {};
  const today = getISTDateKey();
  const todayDep = Number((stats[today] && stats[today].deposits) || 0);
  const last7 = getLast7DateKeys();
  let weekDep = 0;
  for (const d of last7) weekDep += Number((stats[d] && stats[d].deposits) || 0);

  const buyers = Array.isArray(getProp("all_buyer_ids", [])) ? getProp("all_buyer_ids", []).map(String) : [];
  const rows = buyers
    .map((id) => ({
      id,
      name: getProp(`${id}_name`, "User"),
      dep: Number(getProp(`${id}_total_deposit`, 0)) || 0,
      role: isReseller(id) ? "Reseller" : "User"
    }))
    .filter((r) => r.dep > 0)
    .sort((a, b) => b.dep - a.dep)
    .slice(0, 15);

  let text =
    `💰 <b>TOTAL DEPOSITS REPORT</b>\n━━━━━━━━━━━━━━━━━━\n\n` +
    `• Today Deposits: <b>₹${todayDep}</b>\n` +
    `• Last 7 Days Deposits: <b>₹${weekDep}</b>\n` +
    `• All-Time Total Deposits: <b>₹${globalTotal}</b>\n\n` +
    `<b>Top Depositors:</b>\n`;

  if (rows.length === 0) {
    text += `<i>Abhi koi deposit record nahi hai.</i>`;
  } else {
    rows.forEach((r, idx) => {
      text += `${idx + 1}. <b>${escapeHtml(r.name)}</b> (${r.role}) — <b>₹${r.dep}</b>\n`;
    });
  }
  return text;
}

function buildTopBuyersText() {
  const buyers = Array.isArray(getProp("all_buyer_ids", [])) ? getProp("all_buyer_ids", []).map(String) : [];
  const list = buyers
    .map((id) => ({
      id,
      name: getProp(`${id}_name`, "Unknown"),
      keys: Number(getProp(`${id}_total_keys`, 0)) || 0,
      dep: Number(getProp(`${id}_total_deposit`, 0)) || 0
    }))
    .filter((u) => u.keys > 0 || u.dep > 0)
    .sort((a, b) => b.keys - a.keys || b.dep - a.dep)
    .slice(0, 15);

  let text = `🏆 <b>TOP BUYERS LEADERBOARD</b>\n━━━━━━━━━━━━━━━━━━\n\n`;
  if (list.length === 0) {
    text += `<i>Abhi koi buyer record nahi hai.</i>`;
    return text;
  }

  list.forEach((u, i) => {
    const medal = i === 0 ? "🥇" : i === 1 ? "🥈" : i === 2 ? "🥉" : `${i + 1}.`;
    text += `${medal} <b>${escapeHtml(u.name)}</b>\n   🔑 Keys: <b>${u.keys}</b> | 💰 Deposit: <b>₹${u.dep}</b>\n\n`;
  });
  return text.trim();
}

// ---------- COUPON VALIDATION & DISCOUNT HELPER ----------
function validateCoupon(codeRaw, uid) {
  const code = String(codeRaw || "").trim().toUpperCase();
  if (!code) return { ok: false, error: "Coupon code empty hai." };
  const coupons = getProp("coupons", {}) || {};
  const c = coupons[code];
  if (!c) return { ok: false, error: "Invalid coupon code!" };
  if (c.expires_at && Number(c.expires_at) > 0 && Date.now() > Number(c.expires_at)) {
    return { ok: false, error: "Yeh coupon expire ho chuka hai!" };
  }
  const usedBy = Array.isArray(c.used_by) ? c.used_by.map(String) : [];
  if (usedBy.includes(String(uid))) {
    return { ok: false, error: "Aap yeh coupon pehle hi use kar chuke hain." };
  }
  if (Number(c.max_uses) > 0 && usedBy.length >= Number(c.max_uses)) {
    return { ok: false, error: "Yeh coupon full (max users reached) ho chuka hai." };
  }
  return { ok: true, coupon: c, code };
}

function calcDiscountedTotal(subtotal, coupon) {
  if (!coupon) return { discount: 0, finalTotal: subtotal };
  let discount = 0;
  const val = Number(coupon.value) || 0;
  if (coupon.type === "percent") discount = Math.round((subtotal * val) / 100);
  else if (coupon.type === "flat") discount = Math.round(val);
  discount = Math.max(0, Math.min(subtotal, discount));
  return { discount, finalTotal: Math.max(0, subtotal - discount) };
}

function markCouponUsed(code, uid) {
  if (!code) return;
  const coupons = getProp("coupons", {}) || {};
  const c = coupons[code];
  if (!c) return;
  const usedBy = Array.isArray(c.used_by) ? c.used_by.map(String) : [];
  if (!usedBy.includes(String(uid))) {
    usedBy.push(String(uid));
    c.used_by = usedBy;
    coupons[code] = c;
    setProp("coupons", coupons);
  }
}

// ---------- ALL 7 ENGINES CONFIG ----------
const ALL_ENGINES = ["snake", "kos", "bolt", "aimai", "shinigami", "rexo", "kuro"];

const ENGINE_KEYS = {
  snake: [
    "snake_8bp_3", "snake_8bp_10", "snake_8bp_30", "snake_8bp_90",
    "snake_carrom_3", "snake_carrom_10", "snake_carrom_30", "snake_carrom_90"
  ],
  kos: [
    "kos_8bp_1", "kos_8bp_7", "kos_8bp_15", "kos_8bp_30",
    "kos_carrom_1", "kos_carrom_7", "kos_carrom_15", "kos_carrom_30"
  ],
  bolt: [
    "bolt_8bp_1", "bolt_8bp_3", "bolt_8bp_7", "bolt_8bp_15", "bolt_8bp_30",
    "bolt_carrom_1", "bolt_carrom_3", "bolt_carrom_7", "bolt_carrom_15", "bolt_carrom_30", "bolt_carrom_90"
  ],
  aimai: [
    "aimai_8bp_1", "aimai_8bp_3", "aimai_8bp_7", "aimai_8bp_15", "aimai_8bp_30", "aimai_8bp_90",
    "aimai_carrom_1", "aimai_carrom_3", "aimai_carrom_7", "aimai_carrom_15", "aimai_carrom_30", "aimai_carrom_90"
  ],
  shinigami: [
    "shinigami_carrom_1", "shinigami_carrom_3", "shinigami_carrom_7", "shinigami_carrom_15", "shinigami_carrom_30", "shinigami_carrom_90"
  ],
  rexo: [
    "rexo_8bp_1", "rexo_8bp_3", "rexo_8bp_7", "rexo_8bp_15", "rexo_8bp_30", "rexo_8bp_90",
    "rexo_carrom_1", "rexo_carrom_3", "rexo_carrom_7", "rexo_carrom_15", "rexo_carrom_30", "rexo_carrom_90"
  ],
  kuro: [
    "kuro_carrom_1", "kuro_carrom_3", "kuro_carrom_7", "kuro_carrom_15", "kuro_carrom_30", "kuro_carrom_90"
  ]
};

const TEST_CATALOG = {
  snake: { "8bp": [3, 10, 30, 90], carrom: [3, 10, 30, 90], soccer: [3, 10, 30, 90] },
  kos: { "8bp": [1, 7, 15, 30], carrom: [1, 7, 15, 30] },
  bolt: { "8bp": [1, 3, 7, 15, 30], carrom: [1, 3, 7, 15, 30, 90] },
  aimai: { "8bp": [1, 3, 7, 15, 30, 90], carrom: [1, 3, 7, 15, 30, 90] },
  shinigami: { carrom: [1, 3, 7, 15, 30, 90] },
  rexo: { "8bp": [1, 3, 7, 15, 30, 90], carrom: [1, 3, 7, 15, 30, 90] },
  kuro: { carrom: [1, 3, 7, 15, 30, 90] }
};

const APP_NAMES = {
  snake: "Snake Engine",
  kos: "Kos Engine",
  bolt: "Bolt Engine",
  aimai: "AimAI",
  shinigami: "Shinigami",
  rexo: "Rexo Engine",
  kuro: "Kuro Engine"
};

const ENGINE_META = {
  snake: { label: "🐍 SNAKE ENGINE", icon_id: "6095849174861880983", short: "🐍 Snake", title: "🐍 Snake Engine", style8bp: "primary", styleCarrom: "success", priceStyle: "primary" },
  kos: { label: "🚀 KOS ENGINE", icon_id: "6210859383912406614", short: "🚀 Kos", title: "🚀 KOS Engine", style8bp: "success", styleCarrom: "primary", priceStyle: "success" },
  bolt: { label: "⚡ BOLT ENGINE", icon_id: "6212948138177602118", short: "⚡ Bolt", title: "⚡ Bolt Engine", style8bp: "primary", styleCarrom: "success", priceStyle: "danger" },
  aimai: { label: "🤖 AIM AI", icon_id: "6118505513895338507", short: "🤖 AimAI", title: "🤖 AimAI", style8bp: "primary", styleCarrom: "success", priceStyle: "danger" },
  shinigami: { label: "🥷 SHINIGAMI ENGINE", icon_id: "6116365211432656646", short: "🥷 Shinigami", title: "🥷 Shinigami", style8bp: "primary", styleCarrom: "primary", priceStyle: "primary" },
  rexo: { label: "🦖 REXO ENGINE", icon_id: "6105145051753489286", short: "🦖 Rexo", title: "🦖 Rexo Engine", style8bp: "primary", styleCarrom: "success", priceStyle: "success" },
  kuro: { label: "🖤 KURO ENGINE", icon_id: "6242494407912727258", short: "🖤 Kuro", title: "🖤 Kuro Engine", style8bp: "primary", styleCarrom: "primary", priceStyle: "danger" }
};

function getEngineDurations(eng) {
  if (eng === "snake") return [3, 10, 30, 90];
  if (eng === "kos") return [1, 7, 15, 30];
  return [1, 3, 7, 15, 30, 90];
}

function getPrice(uid, key) {
  const grid = getProp(`${uid}_grid`, {});
  if (isReseller(uid) && grid && grid[key] !== undefined && grid[key] !== null && String(grid[key]) !== "") {
    return Number(grid[key]) || 0;
  }
  return Number(getProp(`${key}_price`, 0)) || 0;
}

function getStockArr(key, includeTest = true) {
  const arr = getProp(`${key}_stock`, []);
  if (!Array.isArray(arr)) return [];
  return includeTest ? arr : arr.filter((k) => !String(k).startsWith("TEST-"));
}

const STYLE_CYCLE = ["primary", "success", "danger"];
const STYLE_LABELS = { primary: "🔵 Blue", success: "🟢 Green", danger: "🔴 Red" };

function buildPriceListText(uid, engine) {
  const reseller = isReseller(uid);
  const grid = getProp(`${uid}_grid`, {});
  const fmt = (eng, game, days) => {
    const key = `${eng}_${game}_${days}`;
    const price = getPrice(uid, key);
    const hasCustom =
      reseller && grid && grid[key] !== undefined && grid[key] !== null && String(grid[key]).trim() !== "";
    return `₹${price}${hasCustom ? " 🏆" : ""}`;
  };

  let text = reseller
    ? `💰 <b>👑 VIP Reseller Price List 🏆</b>\n\n<b>${ENGINE_META[engine].title}</b>\n\n`
    : `💰 Current Price List\n\n<b>${ENGINE_META[engine].title}</b>\n\n`;

  if (engine === "snake") {
    text += `🎮 <b>8BP:</b>\n• 3 Days — ${fmt("snake", "8bp", "3")}\n• 10 Days — ${fmt("snake", "8bp", "10")}\n• 30 Days — ${fmt("snake", "8bp", "30")}\n• 90 Days — ${fmt("snake", "8bp", "90")}\n\n`;
    text += `🎮 <b>Carrom:</b>\n• 3 Days — ${fmt("snake", "carrom", "3")}\n• 10 Days — ${fmt("snake", "carrom", "10")}\n• 30 Days — ${fmt("snake", "carrom", "30")}\n• 90 Days — ${fmt("snake", "carrom", "90")}`;
  } else if (engine === "kos") {
    text += `🎮 <b>8BP:</b>\n• 1 Day — ${fmt("kos", "8bp", "1")}\n• 7 Days — ${fmt("kos", "8bp", "7")}\n• 15 Days — ${fmt("kos", "8bp", "15")}\n• 30 Days — ${fmt("kos", "8bp", "30")}\n\n`;
    text += `🎮 <b>Carrom:</b>\n• 1 Day — ${fmt("kos", "carrom", "1")}\n• 7 Days — ${fmt("kos", "carrom", "7")}\n• 15 Days — ${fmt("kos", "carrom", "15")}\n• 30 Days — ${fmt("kos", "carrom", "30")}`;
  } else if (engine === "bolt") {
    text += `🎮 <b>8BP:</b>\n• 1 Day — ${fmt("bolt", "8bp", "1")}\n• 3 Days — ${fmt("bolt", "8bp", "3")}\n• 7 Days — ${fmt("bolt", "8bp", "7")}\n• 15 Days — ${fmt("bolt", "8bp", "15")}\n• 30 Days — ${fmt("bolt", "8bp", "30")}\n\n`;
    text += `🎮 <b>Carrom:</b>\n• 1 Day — ${fmt("bolt", "carrom", "1")}\n• 3 Days — ${fmt("bolt", "carrom", "3")}\n• 7 Days — ${fmt("bolt", "carrom", "7")}\n• 15 Days — ${fmt("bolt", "carrom", "15")}\n• 30 Days — ${fmt("bolt", "carrom", "30")}\n• 90 Days — ${fmt("bolt", "carrom", "90")}`;
  } else if (engine === "aimai" || engine === "rexo") {
    text += `🎮 <b>8BP:</b>\n• 1 Day — ${fmt(engine, "8bp", "1")}\n• 3 Days — ${fmt(engine, "8bp", "3")}\n• 7 Days — ${fmt(engine, "8bp", "7")}\n• 15 Days — ${fmt(engine, "8bp", "15")}\n• 30 Days — ${fmt(engine, "8bp", "30")}\n• 90 Days — ${fmt(engine, "8bp", "90")}\n\n`;
    text += `🎮 <b>Carrom:</b>\n• 1 Day — ${fmt(engine, "carrom", "1")}\n• 3 Days — ${fmt(engine, "carrom", "3")}\n• 7 Days — ${fmt(engine, "carrom", "7")}\n• 15 Days — ${fmt(engine, "carrom", "15")}\n• 30 Days — ${fmt(engine, "carrom", "30")}\n• 90 Days — ${fmt(engine, "carrom", "90")}`;
  } else if (engine === "shinigami" || engine === "kuro") {
    text += `🎮 <b>Carrom:</b>\n• 1 Day — ${fmt(engine, "carrom", "1")}\n• 3 Days — ${fmt(engine, "carrom", "3")}\n• 7 Days — ${fmt(engine, "carrom", "7")}\n• 15 Days — ${fmt(engine, "carrom", "15")}\n• 30 Days — ${fmt(engine, "carrom", "30")}\n• 90 Days — ${fmt(engine, "carrom", "90")}`;
  }

  if (reseller) text += `\n\n<i>🏆 = Your Custom VIP Reseller Rate</i>`;
  return text;
}

function buildEngineStockText(eng, forAdmin = false) {
  const rexoUnlimited = eng === "rexo" && isRexoApiSet();
  let msg = `📊 <b>${ENGINE_META[eng].title.toUpperCase()} STOCK</b>\n━━━━━━━━━━━━━━━━━━\n\n`;
  for (const k of ENGINE_KEYS[eng]) {
    const label = k.replace(`${eng}_`, "").replace("_", " ").toUpperCase() + "D";
    if (rexoUnlimited) {
      msg += `🟢 ${label} ➜ <code>♾ Unlimited</code>\n`;
    } else {
      const count = getStockArr(k, forAdmin).length;
      msg += `${count > 0 ? "🟢" : "🔴"} ${label} ➜ <code>${count}</code>\n`;
    }
  }
  return msg.trim();
}

async function promptSetWelcome(ctx) {
  if (!isAdmin(ctx.from.id)) return ctx.reply("❌ Only admin allowed.");
  const saved = getProp("custom_welcome_msg", null);
  const currentTemplate = saved && saved.trim() ? saved : DEFAULT_WELCOME_TEMPLATE;

  await ctx.replyWithHTML(
    `📝 <b>WELCOME MESSAGE SAMPLES (Tap to Copy & Edit):</b>\n\n` +
      `<b>Style 1 (Classic Box):</b>\n<pre>${escapeHtml(WELCOME_STYLE_1)}</pre>\n\n` +
      `<b>Style 2 (Modern Minimal):</b>\n<pre>${escapeHtml(WELCOME_STYLE_2)}</pre>\n\n` +
      `<b>Style 3 (Bold Gaming):</b>\n<pre>${escapeHtml(WELCOME_STYLE_3)}</pre>`
  );

  await ctx.replyWithHTML(
    `📌 <b>Current Active Message:</b>\n<pre>${escapeHtml(currentTemplate)}</pre>\n\n` +
      `<b>Available placeholders:</b>\n• <code>{store}</code> • <code>{name}</code> • <code>{botid}</code> • <code>{role}</code> • <code>{balance}</code> • <code>{uid}</code>\n\n` +
      `👇 Kisi bhi style ko copy karke edit karein aur yahin send kar dein.\nReset karne ke liye <code>/setwelcome reset</code> bhejein.`
  );
  setUserState(ctx.from.id, { action: "set_welcome_msg" });
}

async function sendTeamList(ctx) {
  if (!isAdmin(ctx.from.id)) return ctx.reply("❌ Only admin allowed.");
  const team = getProp("team_list", []);
  if (!Array.isArray(team) || team.length === 0) {
    return ctx.replyWithHTML("📋 <b>TEAM LIST</b>\n\nAbhi koi reseller add nahi hai.");
  }

  let listText = `📋 <b>TEAM / RESELLER LIST</b>\n━━━━━━━━━━━━━━━━━━\n\n`;
  const ids = [];
  for (let i = 0; i < team.length; i++) {
    const id = String(team[i]);
    const name = getProp(`${id}_name`, "Unknown");
    const bal = getBalance(id);
    ids.push(id);
    listText += `${i + 1}. <b>${escapeHtml(name)}</b>\n   🆔 ID: <code>${id}</code> | 💰 Bal: <b>₹${bal}</b>\n\n`;
  }
  listText += `Total Resellers: <b>${team.length}</b>`;
  await ctx.replyWithHTML(listText);
  await ctx.replyWithHTML(
    `⚡ <b>Sabka Price Ek Baar Mein Change Karne Ke Liye (Tap to Copy):</b>\n\n<pre>/addreseller ${ids.join(" ")}</pre>`
  );
}

function applyFakeKeys(targetEng = "all", targetGame = "all", targetDays = [], isRemove = false) {
  let count = 0;
  for (const eng in TEST_CATALOG) {
    if (targetEng !== "all" && eng !== targetEng) continue;
    for (const g in TEST_CATALOG[eng]) {
      if (targetGame !== "all" && g !== targetGame) continue;
      for (const d of TEST_CATALOG[eng][g]) {
        if (targetDays.length > 0 && targetDays[0] !== "all" && !targetDays.includes(String(d))) continue;
        const sKey = `${eng}_${g}_${d}_stock`;
        let arr = getProp(sKey, []);
        if (!Array.isArray(arr)) arr = [];
        if (isRemove) {
          const clean = arr.filter((k) => !String(k).startsWith("TEST-"));
          count += arr.length - clean.length;
          setProp(sKey, clean);
        } else {
          for (let i = 0; i < 15; i++) {
            arr.push(`TEST-${eng.toUpperCase()}-${d}D-${Math.floor(1000 + Math.random() * 9000)}`);
            count++;
          }
          setProp(sKey, arr);
        }
      }
    }
  }
  return count;
}

function applyFakePrice(target = "all") {
  const demoRates = { 1: 50, 3: 100, 7: 200, 10: 250, 15: 350, 30: 600, 90: 1500 };
  let fakeKeys = getProp("fake_price_keys", []);
  if (!Array.isArray(fakeKeys)) fakeKeys = [];
  let updated = 0, skipped = 0;

  for (const eng in TEST_CATALOG) {
    if (target !== "all" && eng !== target) continue;
    for (const g in TEST_CATALOG[eng]) {
      for (const d of TEST_CATALOG[eng][g]) {
        const pKey = `${eng}_${g}_${d}_price`;
        if ((Number(getProp(pKey, 0)) || 0) > 0) {
          skipped++;
          continue;
        }
        setProp(pKey, demoRates[d] || 100);
        if (!fakeKeys.includes(pKey)) fakeKeys.push(pKey);
        updated++;
      }
    }
  }
  setProp("fake_price_keys", fakeKeys);
  return { updated, skipped };
}

function resetFakePrice(target = "all") {
  let fakeKeys = getProp("fake_price_keys", []);
  if (!Array.isArray(fakeKeys) || fakeKeys.length === 0) return { removed: 0, empty: true };
  let removed = 0;
  const remaining = [];
  for (const pKey of fakeKeys) {
    if (target === "all" || pKey.startsWith(`${target}_`)) {
      delProp(pKey);
      removed++;
    } else remaining.push(pKey);
  }
  setProp("fake_price_keys", remaining);
  return { removed, empty: false };
}

// ---------- ATTACH ALL HANDLERS TO EACH BOT INSTANCE ----------
const activeBots = [];

function setupBotInstance(token, botKey) {
  const bot = new Telegraf(token);
  const activePolls = new Map();

  function getEnabledEngines() {
    const perBot = getProp(`bot_${botKey}_enabled_engines`, null);
    if (Array.isArray(perBot) && perBot.length > 0) return perBot.filter((e) => ALL_ENGINES.includes(e));
    const saved = getProp("enabled_engines", null);
    if (Array.isArray(saved) && saved.length > 0) return saved.filter((e) => ALL_ENGINES.includes(e));
    return [...ALL_ENGINES];
  }

  function getEngineOrder() {
    const enabled = getEnabledEngines();
    const savedOrder = getProp(`bot_${botKey}_engine_order`, []);
    const clean = [];
    if (Array.isArray(savedOrder)) {
      for (const e of savedOrder) {
        if (enabled.includes(e) && !clean.includes(e)) clean.push(e);
      }
    }
    for (const e of enabled) if (!clean.includes(e)) clean.push(e);
    return clean;
  }

  function getEngineCols() {
    const c = Number(getProp(`bot_${botKey}_engine_cols`, 2));
    return [1, 2, 3].includes(c) ? c : 2;
  }

  function getEngineColor(eng, rowIndex = 0) {
    const colors = getProp(`bot_${botKey}_engine_colors`, {}) || {};
    if (colors[eng] && STYLE_CYCLE.includes(colors[eng])) return colors[eng];
    return rowIndex < 2 ? "primary" : "success";
  }

  function buildEngineLayoutKeyboard() {
    const order = getEngineOrder();
    const cols = getEngineCols();
    const rows = [
      [
        mkBtn(botKey, cols === 1 ? "✅ 1/Row" : "1/Row", cols === 1 ? "success" : "primary", null, { callback_data: "el_cols_1" }),
        mkBtn(botKey, cols === 2 ? "✅ 2/Row" : "2/Row", cols === 2 ? "success" : "primary", null, { callback_data: "el_cols_2" }),
        mkBtn(botKey, cols === 3 ? "✅ 3/Row" : "3/Row", cols === 3 ? "success" : "primary", null, { callback_data: "el_cols_3" })
      ]
    ];

    for (let i = 0; i < order.length; i++) {
      const eng = order[i];
      const curStyle = getEngineColor(eng, Math.floor(i / cols));
      rows.push([
        mkBtn(botKey, `${i + 1}. ${ENGINE_META[eng].short} (${STYLE_LABELS[curStyle]})`, curStyle, ENGINE_META[eng].icon_id, { callback_data: `el_col_${eng}` }),
        mkBtn(botKey, "⬆️", "primary", null, { callback_data: `el_up_${eng}` }),
        mkBtn(botKey, "⬇️", "primary", null, { callback_data: `el_dn_${eng}` })
      ]);
    }
    rows.push([
      mkBtn(botKey, "🔄 Reset Layout", "danger", null, { callback_data: "el_reset" }),
      mkBtn(botKey, "❌ Close", "danger", BTN_ICONS.cancel, { callback_data: "close_msg" })
    ]);
    return { inline_keyboard: rows };
  }

  async function showEngineLayoutMenu(ctx, isEdit = false) {
    if (!isAdmin(ctx.from.id)) return ctx.reply("❌ Only admin allowed.");
    const text =
      `🎨 <b>ENGINE MENU LAYOUT & COLOR</b>\n━━━━━━━━━━━━━━━━━━\n\n` +
      `• <b>Buttons per row:</b> <code>${getEngineCols()}</code>\n` +
      `• <b>Order:</b> ${getEngineOrder().map((e, i) => `${i + 1}.${e.toUpperCase()}`).join(" → ")}\n\n` +
      `👇 Tap controls below to customize:`;
    if (isEdit) {
      return ctx.editMessageText(text, { parse_mode: "HTML", reply_markup: buildEngineLayoutKeyboard() }).catch(() => {});
    }
    return ctx.replyWithHTML(text, { reply_markup: buildEngineLayoutKeyboard() });
  }

  function getAllActivePriceKeys() {
    const keys = [];
    for (const eng of getEnabledEngines()) if (ENGINE_KEYS[eng]) keys.push(...ENGINE_KEYS[eng]);
    return keys;
  }

  async function notifyAdminAndLog(htmlText) {
    const logChannel = getProp("log_channel");
    if (logChannel) {
      await bot.telegram.sendMessage(logChannel, htmlText, { parse_mode: "HTML" }).catch(() => {});
    }
    const admins = [...new Set([...DEFAULT_ADMINS, ...getAdminList()])];
    for (const adminId of admins) {
      await bot.telegram.sendMessage(adminId, htmlText, { parse_mode: "HTML" }).catch(() => {});
    }
  }

  async function sendBackupJson(ctx = null) {
    const dateKey = getISTDateKey();
    const jsonBuffer = Buffer.from(JSON.stringify(db, null, 2), "utf8");
    const filename = `backup_${STORE_NAME.replace(/[^a-zA-Z0-9_-]/g, "_")}_${dateKey}.json`;
    const caption =
      `💾 <b>AUTO DATABASE BACKUP</b>\n━━━━━━━━━━━━━━━━━━\n` +
      `🏪 Store: <b>${STORE_NAME}</b>\n📅 Date: <code>${dateKey}</code>\n🔑 Total Keys Saved: <b>${Object.keys(db).length}</b>`;
    const logChannel = getProp("log_channel");
    if (logChannel) {
      await bot.telegram.sendDocument(logChannel, { source: jsonBuffer, filename }, { caption, parse_mode: "HTML" }).catch(() => {});
    }
    if (ctx) {
      await ctx.replyWithDocument({ source: jsonBuffer, filename }, { caption, parse_mode: "HTML" }).catch(() => ctx.reply("⚠️ Backup file error."));
    }
  }

  async function notifyStartAdmin(htmlText) {
    if (START_NOTIFY_ADMIN_ID) {
      await bot.telegram.sendMessage(START_NOTIFY_ADMIN_ID, htmlText, { parse_mode: "HTML" }).catch(() => {});
    }
  }

  // ---------- MAINTENANCE MODE MIDDLEWARE ----------
  bot.use(async (ctx, next) => {
    if (Boolean(getProp("maintenance_mode", false)) && ctx.from && !isAdmin(ctx.from.id)) {
      if (ctx.callbackQuery) return ctx.answerCbQuery("🛠 Bot is under maintenance!", { show_alert: true });
      return ctx.replyWithHTML(`🛠 <b>MAINTENANCE MODE ACTIVE</b>\nBot abhi update/maintenance par hai. Thodi der baad try karein. 🙏`);
    }
    return next();
  });

  // ---------- MAIN REPLY KEYBOARD ----------
  function getMainKeyboard() {
    const enabled = getEnabledEngines();
    const rows = [];
    if (enabled.length === 1) {
      const eng = enabled[0];
      const engineIconId = ENGINE_META[eng]?.icon_id || BTN_ICONS.purchase;
      const durs = getEngineDurations(eng);
      for (let i = 0; i < durs.length; i += 2) {
        rows.push(durs.slice(i, i + 2).map((d) => mkBtn(botKey, `🛒 ${d} Day${d > 1 ? "s" : ""}`, "primary", engineIconId)));
      }
    } else {
      rows.push([mkBtn(botKey, "🛒 Purchase Product", "primary", BTN_ICONS.purchase)]);
    }
    rows.push([mkBtn(botKey, "💳 Check Balance", "primary", BTN_ICONS.balance), mkBtn(botKey, "➕ Add Balance", "success", BTN_ICONS.add_bal)]);
    rows.push([mkBtn(botKey, "📦 Check Stock", "success", BTN_ICONS.stock), mkBtn(botKey, "💰 Prices", "primary", BTN_ICONS.prices)]);
    rows.push([mkBtn(botKey, "📂 Get Files", "danger", null), mkBtn(botKey, "🧾 Purchase History", "danger", BTN_ICONS.history)]);
    if (Boolean(getProp("show_top_buyers_btn", false))) rows.push([mkBtn(botKey, "🏆 Top Buyers", "success", null)]);
    return { reply_markup: { keyboard: rows, resize_keyboard: true } };
  }

  // ---------- /start, /startt, /starttt ----------
  async function runStarttt(ctx, isStartCommand = false) {
    const uid = String(ctx.from.id);
    const fullName = `${ctx.from.first_name || "NoName"}${ctx.from.last_name ? " " + ctx.from.last_name : ""}`;
    const username = ctx.from.username || "NoUsername";
    setProp(`${uid}_username`, username);
    setProp(`${uid}_name`, fullName);

    let isNewUser = false;
    let botId = getProp(`${uid}_botid`);
    if (!botId) {
      isNewUser = true;
      botId = parseInt(getProp("next_botid", 0)) + 1;
      setProp("next_botid", botId);
      setProp(`${uid}_botid`, botId);
      setProp(`botid_${botId}`, uid);
      recordDailyStat("new_users", 1);
    }

    const listNo = Math.floor((botId - 1) / 500) + 1;
    const listKey = listNo === 1 ? "user_list" : `user_list_${listNo}`;
    let users = (getProp(listKey, []) || []).map(String);
    if (!users.includes(uid)) {
      users.push(uid);
      setProp(listKey, users);
    }

    const balance = getBalance(uid);
    const reseller = isReseller(uid);
    const role = reseller ? "Reseller" : "User";

    if (isStartCommand && START_NOTIFY_ADMIN_ID) {
      notifyStartAdmin(
        `🚀 <b>${isNewUser ? "NEW USER" : "USER"} STARTED</b> (@${ctx.botInfo.username})\n━━━━━━━━━━━━━━━━━━\n` +
          `👤 ${escapeHtml(fullName)} (@${username})\n🆔 <code>${uid}</code> (#${botId}) | ${role}`
      );
    }

    const savedWelcome = getProp("custom_welcome_msg", null);
    const template = savedWelcome && savedWelcome.trim() ? savedWelcome : DEFAULT_WELCOME_TEMPLATE;
    const msg = reseller
      ? `╔══════════════════════╗\n✨ <b>WELCOME TO RESELLER PANEL</b> ✨\n╚══════════════════════╝\n\n` +
        `👤 Name: ${escapeHtml(fullName)}\n🪪 Bot ID: #${botId}\n👑 Role: ${role}\n💰 Balance: ₹${balance}\n📂 Userid: ${uid}`
      : template
          .replace(/\{store\}/g, STORE_NAME)
          .replace(/\{name\}/g, escapeHtml(fullName))
          .replace(/\{botid\}/g, String(botId))
          .replace(/\{role\}/g, role)
          .replace(/\{balance\}/g, String(balance))
          .replace(/\{uid\}/g, uid);

    clearUserState(uid);
    await ctx.replyWithHTML(msg, getMainKeyboard());
  }

  async function runStartt(ctx) {
    const uid = String(ctx.from.id);
    clearUserState(uid);
    await ctx.replyWithHTML(
      `📂 Account Info:\n🆔 User ID: ${uid}\n👑 Role: ${isReseller(uid) ? "Reseller" : "User"}\n💰 Balance: ₹${getBalance(uid)}\n\n👇 Choose an option below:`,
      getMainKeyboard()
    );
  }

  bot.command("start", async (ctx) => {
    const videoLink = getProp("tutorial_video_link");
    if (videoLink) await ctx.reply(`🎥 How to use this bot:\n${videoLink}`);
    await runStarttt(ctx, true);
  });
  bot.command("startt", runStartt);
  bot.command("starttt", (ctx) => runStarttt(ctx, false));
  bot.hears(["Back", "🔙 Back", "⬅️ Back", "No", "❌ No", "Cancel", "❌ Cancel", "Cancel Order", "❌ Cancel Order"], async (ctx) => {
    const uid = String(ctx.from.id);
    if (getProp(`${uid}_fg_pending`, null) && ctx.message.text.includes("Cancel Order")) return cancelDepositOrder(ctx);
    return runStartt(ctx);
  });

  // ---------- TOP BUYERS & COUPON ----------
  bot.command(["topbuyer", "topbuyers", "leaderboard"], (ctx) => ctx.replyWithHTML(buildTopBuyersText()));
  bot.hears(["🏆 Top Buyers", "Top Buyers"], (ctx) => ctx.replyWithHTML(buildTopBuyersText()));

  async function handleRedeemCoupon(ctx, rawCode) {
    const uid = String(ctx.from.id);
    const check = validateCoupon(rawCode, uid);
    if (!check.ok) return ctx.replyWithHTML(`❌ ${check.error}`);
    const c = check.coupon;
    if (c.type === "bonus") {
      const bonusAmt = Number(c.value) || 0;
      const newBal = getBalance(uid) + bonusAmt;
      setBalance(uid, newBal);
      markCouponUsed(check.code, uid);
      await notifyAdminAndLog(`🎟 <b>COUPON REDEEMED</b>\n👤 <code>${uid}</code> | <code>${check.code}</code> (+₹${bonusAmt})`);
      return ctx.replyWithHTML(`🎉 <b>₹${bonusAmt}</b> added!\n💳 New Balance: <b>₹${newBal}</b>`);
    }
    return ctx.replyWithHTML(`🎟 Code <code>${check.code}</code> ready! Apply it during checkout.`);
  }

  bot.command(["redeem", "coupon"], (ctx) => {
    const code = (ctx.message.text.trim().split(/\s+/)[1] || "").toUpperCase();
    return code ? handleRedeemCoupon(ctx, code) : ctx.replyWithHTML("Usage: <code>/redeem COUPONCODE</code>");
  });
  bot.action("bal_use_coupon", async (ctx) => {
    await ctx.answerCbQuery();
    setUserState(ctx.from.id, { action: "redeem_coupon_input" });
    await ctx.replyWithHTML("🎟 Apna <b>Coupon Code</b> likh kar bhejein:");
  });

  // ---------- GET FILES ----------
  async function showGetFilesMenu(ctx) {
    const enabled = getEnabledEngines();
    const rows = [];
    for (let i = 0; i < enabled.length; i += 2) {
      rows.push(enabled.slice(i, i + 2).map((eng) => mkBtn(botKey, ENGINE_META[eng].short, ENGINE_META[eng].priceStyle, ENGINE_META[eng].icon_id, { callback_data: `getfile_${eng}` })));
    }
    rows.push([mkBtn(botKey, "🔙 Back", "danger", BTN_ICONS.back, { callback_data: "close_msg" })]);
    await ctx.replyWithHTML(`📂 <b>DOWNLOAD APK / FILES</b>`, { reply_markup: { inline_keyboard: rows } });
  }
  bot.hears(["📂 Get Files", "Get Files", "📥 Get Files"], showGetFilesMenu);
  bot.command(["getfiles", "getfile", "files", "apk"], showGetFilesMenu);
  bot.action(/^getfile_(.+)$/, async (ctx) => {
    const eng = ctx.match[1];
    const fileData = getProp(`engine_file_${eng}`, null);
    if (!fileData) return ctx.answerCbQuery(`⚠️ ${APP_NAMES[eng] || eng} APK Not Available!`, { show_alert: true });
    await ctx.answerCbQuery("Sending file...");
    if (fileData.type === "document" && fileData.file_id) {
      await ctx.replyWithDocument(fileData.file_id, { caption: `📂 <b>${APP_NAMES[eng]}</b>`, parse_mode: "HTML" }).catch(() => {});
    } else if (fileData.type === "link" && fileData.url) {
      await ctx.replyWithHTML(`📂 <b>${APP_NAMES[eng]} Download:</b>\n\n${fileData.url}`);
    }
  });
  bot.action("close_msg", async (ctx) => {
    await ctx.answerCbQuery();
    await ctx.deleteMessage().catch(() => {});
  });

  // ---------- ADMIN: SET / DELETE ENGINE FILES ----------
  async function showSetFileMenu(ctx) {
    if (!isAdmin(ctx.from.id)) return ctx.reply("❌ Only admin allowed.");
    const rows = [];
    for (let i = 0; i < ALL_ENGINES.length; i += 2) {
      rows.push(ALL_ENGINES.slice(i, i + 2).map((eng) => {
        const hasFile = Boolean(getProp(`engine_file_${eng}`, null));
        return mkBtn(botKey, `${hasFile ? "✅" : "➕"} ${ENGINE_META[eng].short}`, hasFile ? "success" : "primary", ENGINE_META[eng].icon_id, { callback_data: `setfile_${eng}` });
      }));
    }
    rows.push([mkBtn(botKey, "❌ Close", "danger", BTN_ICONS.cancel, { callback_data: "close_msg" })]);
    await ctx.replyWithHTML(`📂 <b>SET APK / ENGINE FILES</b>`, { reply_markup: { inline_keyboard: rows } });
  }
  bot.command(["setfile", "setfiles", "setapk"], showSetFileMenu);
  bot.action("admin_set_file_menu", async (ctx) => { await ctx.answerCbQuery(); await showSetFileMenu(ctx); });
  bot.action(/^setfile_(.+)$/, async (ctx) => {
    await ctx.answerCbQuery();
    if (!isAdmin(ctx.from.id)) return;
    setUserState(ctx.from.id, { action: "upload_engine_file", eng: ctx.match[1] });
    await ctx.replyWithHTML(`📤 <b>${APP_NAMES[ctx.match[1]]}</b> ke liye <b>.apk file</b> ya <b>download link</b> send karein.`);
  });
  bot.command(["delfile", "removefile"], (ctx) => {
    if (!isAdmin(ctx.from.id)) return ctx.reply("❌ Only admin allowed.");
    const eng = (ctx.message.text.trim().split(/\s+/)[1] || "").toLowerCase();
    delProp(`engine_file_${eng}`);
    ctx.replyWithHTML(`🗑 File removed for <b>${eng}</b>.`);
  });
  bot.on("document", async (ctx) => {
    if (!isAdmin(ctx.from.id)) return;
    const state = getUserState(String(ctx.from.id));
    if (!state || state.action !== "upload_engine_file") return;
    setProp(`engine_file_${state.eng}`, { type: "document", file_id: ctx.message.document.file_id, file_name: ctx.message.document.file_name || `${state.eng}.apk` });
    clearUserState(String(ctx.from.id));
    await ctx.replyWithHTML(`✅ <b>File Saved for ${APP_NAMES[state.eng]}!</b>`);
  });

  // ---------- ENGINE LAYOUT & COLOR ----------
  bot.command(["enginelayout", "menulayout", "setlayout"], (ctx) => showEngineLayoutMenu(ctx, false));
  bot.action("admin_engine_layout", async (ctx) => { await ctx.answerCbQuery(); await showEngineLayoutMenu(ctx, false); });
  bot.action(/^el_cols_(1|2|3)$/, async (ctx) => {
    if (!isAdmin(ctx.from.id)) return;
    setProp(`bot_${botKey}_engine_cols`, Number(ctx.match[1]));
    await ctx.answerCbQuery(`Set ${ctx.match[1]}/Row`);
    await showEngineLayoutMenu(ctx, true);
  });
  bot.action(/^el_col_(.+)$/, async (ctx) => {
    if (!isAdmin(ctx.from.id)) return;
    const eng = ctx.match[1];
    const colors = getProp(`bot_${botKey}_engine_colors`, {}) || {};
    const next = STYLE_CYCLE[(STYLE_CYCLE.indexOf(colors[eng] || "primary") + 1) % STYLE_CYCLE.length];
    colors[eng] = next;
    setProp(`bot_${botKey}_engine_colors`, colors);
    await ctx.answerCbQuery(`${eng.toUpperCase()} ➜ ${STYLE_LABELS[next]}`);
    await showEngineLayoutMenu(ctx, true);
  });
  bot.action(/^el_up_(.+)$/, async (ctx) => {
    if (!isAdmin(ctx.from.id)) return;
    const order = getEngineOrder();
    const idx = order.indexOf(ctx.match[1]);
    if (idx > 0) {
      [order[idx - 1], order[idx]] = [order[idx], order[idx - 1]];
      setProp(`bot_${botKey}_engine_order`, order);
    }
    await ctx.answerCbQuery();
    await showEngineLayoutMenu(ctx, true);
  });
  bot.action(/^el_dn_(.+)$/, async (ctx) => {
    if (!isAdmin(ctx.from.id)) return;
    const order = getEngineOrder();
    const idx = order.indexOf(ctx.match[1]);
    if (idx >= 0 && idx < order.length - 1) {
      [order[idx + 1], order[idx]] = [order[idx], order[idx + 1]];
      setProp(`bot_${botKey}_engine_order`, order);
    }
    await ctx.answerCbQuery();
    await showEngineLayoutMenu(ctx, true);
  });
  bot.action("el_reset", async (ctx) => {
    if (!isAdmin(ctx.from.id)) return;
    delProp(`bot_${botKey}_engine_order`);
    delProp(`bot_${botKey}_engine_cols`);
    delProp(`bot_${botKey}_engine_colors`);
    await ctx.answerCbQuery("Reset!");
    await showEngineLayoutMenu(ctx, true);
  });

  // ---------- HIDDEN OWNER PANEL (/hiddenpanel) ----------
  function buildOwnerEngineKeyboard(selectedArr, mode) {
    const rows = [];
    for (let i = 0; i < ALL_ENGINES.length; i += 2) {
      rows.push(ALL_ENGINES.slice(i, i + 2).map((eng) => {
        const active = selectedArr.includes(eng);
        return mkBtn(botKey, `${active ? "✅" : "❌"} ${ENGINE_META[eng].short}`, active ? "success" : "danger", ENGINE_META[eng].icon_id, { callback_data: `own_eng_tgl_${mode}_${eng}` });
      }));
    }
    rows.push([
      mkBtn(botKey, "✅ Save & Confirm", "primary", BTN_ICONS.confirm, { callback_data: `own_eng_save_${mode}` }),
      mkBtn(botKey, "❌ Cancel", "danger", BTN_ICONS.cancel, { callback_data: "own_eng_cancel" })
    ]);
    return { inline_keyboard: rows };
  }

  bot.command(["hiddenpanel", "ownerpanel", "hp"], async (ctx) => {
    if (!isOwner(ctx.from.id)) return;
    const isMaint = Boolean(getProp("maintenance_mode", false));
    await ctx.replyWithHTML(
      `🔐 <b>HIDDEN OWNER PANEL (@${ctx.botInfo.username})</b>\n━━━━━━━━━━━━━━━━━━\n` +
        `• Active Engines: <code>${getEnabledEngines().join(", ")}</code>\n` +
        `• Rexo API: ${isRexoApiSet() ? "🟢 ON" : "🔴 OFF"}\n• Maintenance: ${isMaint ? "ON 🔴" : "OFF 🟢"}`,
      {
        reply_markup: {
          inline_keyboard: [
            [mkBtn(botKey, "⚙️ Set / Enable Engines", "primary", null, { callback_data: "own_open_seteng" }), mkBtn(botKey, "➖ Remove Engines", "danger", null, { callback_data: "own_open_remeng" })],
            [mkBtn(botKey, "🎨 Engine Layout & Color", "success", null, { callback_data: "admin_engine_layout" })],
            [mkBtn(botKey, "📊 Stats (7 Days)", "primary", BTN_ICONS.stock, { callback_data: "admin_stats" }), mkBtn(botKey, "💾 Backup DB", "success", null, { callback_data: "admin_backup_db" })],
            [mkBtn(botKey, isMaint ? "🛠 Maint: ON" : "🟢 Maint: OFF", isMaint ? "danger" : "success", null, { callback_data: "admin_toggle_maint" }), mkBtn(botKey, "📋 Admin Panel", "primary", null, { callback_data: "own_open_adminpanel" })],
            [mkBtn(botKey, "❌ Close", "danger", BTN_ICONS.cancel, { callback_data: "close_msg" })]
          ]
        }
      }
    );
  });

  bot.action("own_open_seteng", async (ctx) => {
    if (!isOwner(ctx.from.id)) return;
    await ctx.answerCbQuery();
    const current = getEnabledEngines();
    setProp(`owner_tmp_eng_${botKey}_${ctx.from.id}`, [...current]);
    await ctx.replyWithHTML(`⚙️ Toggle engines:`, { reply_markup: buildOwnerEngineKeyboard(current, "set") });
  });
  bot.action("own_open_remeng", async (ctx) => {
    if (!isOwner(ctx.from.id)) return;
    await ctx.answerCbQuery();
    const current = getEnabledEngines();
    setProp(`owner_tmp_eng_${botKey}_${ctx.from.id}`, [...current]);
    await ctx.replyWithHTML(`➖ Toggle engines to remove:`, { reply_markup: buildOwnerEngineKeyboard(current, "rem") });
  });
  bot.action("own_open_adminpanel", async (ctx) => { if (isOwner(ctx.from.id)) { await ctx.answerCbQuery(); await sendAdminPanel(ctx); } });
  bot.action(/^own_eng_tgl_(set|rem)_(.+)$/, async (ctx) => {
    if (!isOwner(ctx.from.id)) return;
    let tmp = getProp(`owner_tmp_eng_${botKey}_${ctx.from.id}`, getEnabledEngines());
    tmp = tmp.includes(ctx.match[2]) ? tmp.filter((e) => e !== ctx.match[2]) : [...tmp, ctx.match[2]];
    setProp(`owner_tmp_eng_${botKey}_${ctx.from.id}`, tmp);
    await ctx.answerCbQuery();
    await ctx.editMessageReplyMarkup(buildOwnerEngineKeyboard(tmp, ctx.match[1])).catch(() => {});
  });
  bot.action(/^own_eng_save_(set|rem)$/, async (ctx) => {
    if (!isOwner(ctx.from.id)) return;
    const tmp = getProp(`owner_tmp_eng_${botKey}_${ctx.from.id}`, []);
    if (!tmp.length) return ctx.answerCbQuery("⚠️ Kam se kam 1 engine rakhein!", { show_alert: true });
    setProp(`bot_${botKey}_enabled_engines`, tmp);
    delProp(`owner_tmp_eng_${botKey}_${ctx.from.id}`);
    await ctx.answerCbQuery("✅ Saved!");
    await ctx.editMessageText(`✅ Updated Engines: <code>${tmp.join(", ")}</code>`, { parse_mode: "HTML" });
  });
  bot.action("own_eng_cancel", async (ctx) => { await ctx.answerCbQuery(); await ctx.deleteMessage().catch(() => {}); });

  // ---------- AUTO DEPOSIT (FAMGATEWAY) ----------
  function stopDepositPoll(uid) {
    const t = activePolls.get(String(uid));
    if (t) { clearInterval(t); activePolls.delete(String(uid)); }
  }
  async function cancelDepositOrder(ctx) {
    const uid = String(ctx.from.id);
    stopDepositPoll(uid);
    const p = getProp(`${uid}_fg_pending`, null);
    if (p?.qr_msg_id) await bot.telegram.deleteMessage(uid, p.qr_msg_id).catch(() => {});
    delProp(`${uid}_fg_pending`);
    clearUserState(uid);
    if (ctx.callbackQuery) await ctx.deleteMessage().catch(() => {});
    await ctx.reply("❌ Deposit cancelled.");
    return runStartt(ctx);
  }
  bot.hears(["➕ Add Balance", "Add Balance"], (ctx) => {
    if (!getProp("FG_API_KEY", process.env.FG_API_KEY || "")) {
      return ctx.replyWithHTML("⚠️ Admin ne <code>FG_API_KEY</code> set nahi ki hai.");
    }
    setUserState(String(ctx.from.id), { action: "awaiting_deposit_amount" });
    return ctx.replyWithHTML(`💰 <b>Enter Deposit Amount</b> (Min ₹1):`, {
      reply_markup: { keyboard: [[mkBtn(botKey, "❌ Cancel Order", "danger", BTN_ICONS.cancel)]], resize_keyboard: true, one_time_keyboard: true }
    });
  });
  bot.action("d_cancel", async (ctx) => { await ctx.answerCbQuery(); await cancelDepositOrder(ctx); });
  bot.action("d_retry", async (ctx) => {
    await ctx.answerCbQuery();
    setUserState(String(ctx.from.id), { action: "awaiting_deposit_amount" });
    await ctx.replyWithHTML(`💰 <b>Enter Deposit Amount</b> (Min ₹1):`);
  });

  async function startFamGatewayOrder(ctx, amount) {
    const uid = String(ctx.from.id);
    const KEY = getProp("FG_API_KEY", process.env.FG_API_KEY || "");
    await ctx.replyWithHTML(`⏳ <b>Generating UPI QR for ₹${amount}...</b>`);
    try {
      const resp = await fetch("https://famgateway.in/api/create-order", {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Api-Key": KEY },
        body: JSON.stringify({ amount, customer_name: ctx.from.first_name || "Customer" })
      });
      const res = await resp.json();
      if (res.status !== "success" || !res.data?.qr_url) {
        return ctx.replyWithHTML(`❌ <b>Order Failed:</b> <code>${res.message || "Error"}</code>`);
      }
      const d = res.data;
      const pendingObj = { order_id: d.order_id, amount, tries: 0, qr_msg_id: null };
      setProp(`${uid}_fg_pending`, pendingObj);
      const sent = await ctx.replyWithPhoto(d.qr_url, {
        caption: `💳 <b>UPI Auto Deposit</b>\n💰 Amount: ₹${parseFloat(d.payable_amount || d.amount || amount)}\n🆔 Order: <code>${d.order_id}</code>`,
        parse_mode: "HTML",
        reply_markup: {
          inline_keyboard: [
            [mkBtn(botKey, "💳 Open Web / UPI Checkout", "success", BTN_ICONS.balance, { url: d.checkout_url })],
            [mkBtn(botKey, "❌ Cancel Order", "danger", BTN_ICONS.cancel, { callback_data: "d_cancel" })]
          ]
        }
      });
      pendingObj.qr_msg_id = sent.message_id;
      setProp(`${uid}_fg_pending`, pendingObj);
      clearUserState(uid);

      stopDepositPoll(uid);
      const timer = setInterval(async () => {
        const p = getProp(`${uid}_fg_pending`, null);
        if (!p || p.order_id !== d.order_id) return stopDepositPoll(uid);
        try {
          const stResp = await fetch(`https://famgateway.in/api/checkout-status.php?order_id=${encodeURIComponent(p.order_id)}&t=${Date.now()}`);
          let r = await stResp.json();
          if (r.data) r = Object.assign({ status: r.status }, r.data);
          if (r.status === "success") {
            stopDepositPoll(uid);
            if (getProp(`fg_done_${p.order_id}`) || (r.utr && getProp(`utr_${r.utr}`))) return delProp(`${uid}_fg_pending`);
            setProp(`fg_done_${p.order_id}`, true);
            if (r.utr) setProp(`utr_${r.utr}`, true);
            delProp(`${uid}_fg_pending`);
            if (p.qr_msg_id) bot.telegram.deleteMessage(uid, p.qr_msg_id).catch(() => {});
            const addAmt = parseFloat(p.amount) || parseFloat(r.amount) || 0;
            const newBal = getBalance(uid) + addAmt;
            setBalance(uid, newBal);
            recordUserDepositStats(uid, addAmt);
            await notifyAdminAndLog(`💰 <b>AUTO DEPOSIT</b>\n🆔 <code>${uid}</code> | +₹${addAmt} | Bal: ₹${newBal} | UTR: <code>${r.utr || p.order_id}</code>`);
            await bot.telegram.sendMessage(uid, `✅ <b>₹${addAmt} Deposited!</b>\n📊 Balance: ₹${newBal}`, { parse_mode: "HTML", ...getMainKeyboard() }).catch(() => {});
          } else if (r.status === "expired" || ++p.tries >= 250) {
            stopDepositPoll(uid);
            if (p.qr_msg_id) bot.telegram.deleteMessage(uid, p.qr_msg_id).catch(() => {});
            delProp(`${uid}_fg_pending`);
            bot.telegram.sendMessage(uid, "⌛ Deposit order expired/timed out.", getMainKeyboard()).catch(() => {});
          } else setProp(`${uid}_fg_pending`, p);
        } catch (e) {}
      }, 2000);
      activePolls.set(uid, timer);
    } catch (err) {
      return ctx.replyWithHTML(`⚠️ QR Error: <code>${escapeHtml(err.message)}</code>`);
    }
  }

  // ---------- REXO API & BONUS DAYS ADMIN CONTROLS ----------
  async function promptRexoBonusSetup(ctx) {
    if (!isAdmin(ctx.from.id)) return ctx.reply("❌ Only admin allowed.");
    checkAndExpireRexoBonus();
    const { active, map, expiresAt } = getRexoBonusConfig();
    const sampleGrid = [1, 3, 7, 15, 30].map((d) => `${d}=${map[d] ?? d}`).join("\n");
    const emptyGrid = [1, 3, 7, 15, 30].map((d) => `${d}=XX`).join("\n");

    await ctx.replyWithHTML(
      `🎁 <b>REXO CARROM BONUS DAYS CONTROL</b>\n━━━━━━━━━━━━━━━━━━\n` +
        `• <b>Status:</b> ${active ? "🟢 ACTIVE" : "🔴 OFF (Normal Days)"}\n` +
        `• <b>Auto-Expire:</b> <code>${expiresAt > 0 ? formatISTDateTime(expiresAt) : "Not Scheduled"}</code>\n\n` +
        `<b>Current Mapping (User Day = API Total Days):</b>\n<pre>${sampleGrid}</pre>\n\n` +
        `<b>Update karne ke liye copy karke XX replace karein aur bhejein:</b>\n<pre>${emptyGrid}</pre>\n\n` +
        `• Off karne ke liye: <code>/offrexobonus</code>\n` +
        `• Auto-expire date set: <code>/schedulerexobonus YYYY-MM-DD HH:MM</code>`
    );
    setUserState(ctx.from.id, { action: "set_rexo_bonus_grid" });
  }

  async function sendRexoApiStatus(ctx) {
    if (!isAdmin(ctx.from.id)) return ctx.reply("❌ Only admin allowed.");
    checkAndExpireRexoBonus();
    if (!isRexoApiSet()) {
      return ctx.replyWithHTML(`🔴 <b>Rexo API Not Connected!</b>\nUse <code>/setrexoapi qntm_KEY</code>`);
    }
    try {
      const res = await callRexoAPI({ action: "profile" });
      const bal = res.balance ?? res.data?.balance ?? "N/A";
      const role = res.role ?? res.data?.role ?? "Connected";
      const { active, map, expiresAt } = getRexoBonusConfig();
      const bonusStr = active
        ? `🟢 ON (${Object.entries(map).map(([k, v]) => `${k}d→${v}d`).join(", ")}${expiresAt ? ` | Exp: ${formatISTDateTime(expiresAt)}` : ""})`
        : "🔴 OFF";
      return ctx.replyWithHTML(
        `🟢 <b>REXO OFFICIAL API CONNECTED!</b>\n━━━━━━━━━━━━━━━━━━\n` +
          `• <b>Role:</b> ${escapeHtml(role)} | <b>Balance:</b> <code>${escapeHtml(bal)}</code>\n` +
          `• <b>8BP ID:</b> <code>${getRexoGameId("8bp")}</code> | <b>Carrom ID:</b> <code>${getRexoGameId("carrom")}</code>\n` +
          `• <b>Carrom Bonus:</b> ${bonusStr}\n` +
          `• <b>Stock Mode:</b> <code>♾ Unlimited (Local first → API fallback)</code>`
      );
    } catch (err) {
      return ctx.replyWithHTML(`❌ <b>Rexo API Error:</b> <code>${escapeHtml(err.message)}</code>`);
    }
  }

  bot.command(["setrexobonus", "rexobonus"], promptRexoBonusSetup);
  bot.action("admin_set_rexobonus", async (ctx) => { await ctx.answerCbQuery(); await promptRexoBonusSetup(ctx); });

  bot.command(["offrexobonus", "stoprexobonus"], (ctx) => {
    if (!isAdmin(ctx.from.id)) return ctx.reply("❌ Only admin allowed.");
    setProp("rexo_bonus_active", false);
    delProp("rexo_bonus_expires_at");
    return ctx.replyWithHTML("🔴 <b>Rexo Carrom Bonus OFF!</b>\nAb API ko normal days (`1, 3, 7, 15, 30`) jayenge.");
  });

  bot.command(["schedulerexobonus", "rexobonusexpire"], (ctx) => {
    if (!isAdmin(ctx.from.id)) return ctx.reply("❌ Only admin allowed.");
    const raw = ctx.message.text.replace(/^\/\S+\s*/, "").trim();
    if (!raw) {
      return ctx.replyWithHTML(
        `⏰ <b>Schedule Rexo Bonus Auto-Expire (IST):</b>\n\n` +
          `<code>/schedulerexobonus YYYY-MM-DD HH:MM</code>\nExample: <code>/schedulerexobonus 2027-01-10 23:59</code>\n` +
          `Cancel schedule: <code>/schedulerexobonus off</code>`
      );
    }
    if (raw.toLowerCase() === "off" || raw.toLowerCase() === "cancel") {
      delProp("rexo_bonus_expires_at");
      return ctx.replyWithHTML("🗑 Bonus auto-expire schedule hata diya gaya hai.");
    }
    const ts = parseISTDateTime(raw);
    if (!ts || ts <= Date.now()) {
      return ctx.replyWithHTML("❌ Valid future date dein (IST): <code>YYYY-MM-DD HH:MM</code>");
    }
    setProp("rexo_bonus_expires_at", ts);
    setProp("rexo_bonus_active", true);
    return ctx.replyWithHTML(
      `✅ <b>Rexo Bonus Auto-Expire Scheduled!</b>\n⏳ Expire Time (IST): <b>${formatISTDateTime(ts)}</b>\n\nUs waqt bonus apne aap OFF ho jayega.`
    );
  });

  bot.command(["setrexoapi"], async (ctx) => {
    if (!isAdmin(ctx.from.id)) return ctx.reply("❌ Only admin allowed.");
    const apiKey = (ctx.message.text.trim().split(/\s+/)[1] || "").trim();
    if (!apiKey) {
      setUserState(ctx.from.id, { action: "set_rexo_api" });
      return ctx.replyWithHTML("🦖 Apni <b>Rexo API Key (`qntm_...`)</b> send karein:");
    }
    setProp("REXO_API_KEY", apiKey);
    await ctx.replyWithHTML("✅ <b>REXO API Key saved!</b> Checking...");
    return sendRexoApiStatus(ctx);
  });
  bot.command(["checkrexoapi", "rexoprofile", "rexobalance"], sendRexoApiStatus);
  bot.command(["rexogames"], async (ctx) => {
    if (!isAdmin(ctx.from.id)) return ctx.reply("❌ Only admin allowed.");
    try {
      const res = await callRexoAPI({ action: "games" });
      return ctx.replyWithHTML(`🎮 <b>REXO GAMES:</b>\n<pre>${escapeHtml(JSON.stringify(res, null, 2).slice(0, 3500))}</pre>`);
    } catch (err) {
      return ctx.replyWithHTML(`❌ Error: <code>${escapeHtml(err.message)}</code>`);
    }
  });
  bot.command(["setrexogame"], (ctx) => {
    if (!isAdmin(ctx.from.id)) return ctx.reply("❌ Only admin allowed.");
    const parts = ctx.message.text.trim().split(/\s+/);
    if (parts.length < 3) return ctx.replyWithHTML("Usage: <code>/setrexogame carrom REXO-CRM</code>");
    setProp(`rexo_api_game_${parts[1].toLowerCase()}`, parts[2].trim());
    return ctx.replyWithHTML(`✅ Mapped ${parts[1].toUpperCase()} ➜ <code>${parts[2].trim()}</code>`);
  });

  // ---------- OTHER ADMIN COMMANDS ----------
  bot.command(["backup", "dbbackup"], (ctx) => isAdmin(ctx.from.id) && sendBackupJson(ctx));
  bot.command(["stats", "report", "sales"], (ctx) => isAdmin(ctx.from.id) && ctx.replyWithHTML(buildStatsReportText()));
  bot.command(["totaldeposit", "totaldeposits", "deposits"], (ctx) => isAdmin(ctx.from.id) && ctx.replyWithHTML(buildTotalDepositsText()));
  bot.command(["maintenance", "maint"], (ctx) => {
    if (!isAdmin(ctx.from.id)) return;
    const next = !Boolean(getProp("maintenance_mode", false));
    setProp("maintenance_mode", next);
    ctx.replyWithHTML(next ? "🛠 <b>Maintenance ON</b>" : "🟢 <b>Maintenance OFF</b>");
  });
  bot.command(["toggletopbuyer", "toggletopbuyers"], (ctx) => {
    if (!isAdmin(ctx.from.id)) return;
    const next = !Boolean(getProp("show_top_buyers_btn", false));
    setProp("show_top_buyers_btn", next);
    ctx.replyWithHTML(next ? "✅ <b>🏆 Top Buyers</b> btn ON" : "🚫 <b>🏆 Top Buyers</b> btn OFF");
  });
  bot.command(["addcoupon", "newcoupon"], (ctx) => {
    if (!isAdmin(ctx.from.id)) return;
    const parts = ctx.message.text.trim().split(/\s+/);
    if (parts.length < 3) return ctx.replyWithHTML("Usage: <code>/addcoupon CODE VAL flat/percent/bonus MAX DAYS</code>");
    const code = parts[1].toUpperCase(), val = Number(parts[2]), type = (parts[3] || "bonus").toLowerCase();
    const maxUses = Number(parts[4] || 0), expiresAt = parseCouponExpiry(parts[5] || "0");
    if (isNaN(val) || val <= 0 || !["flat", "percent", "bonus"].includes(type)) return ctx.reply("❌ Invalid coupon params.");
    const coupons = getProp("coupons", {}) || {};
    coupons[code] = { code, value: val, type, max_uses: maxUses, expires_at: expiresAt, used_by: [] };
    setProp("coupons", coupons);
    ctx.replyWithHTML(`✅ Coupon <code>${code}</code> created!`);
  });
  bot.command(["delcoupon", "remcoupon"], (ctx) => {
    if (!isAdmin(ctx.from.id)) return;
    const code = (ctx.message.text.trim().split(/\s+/)[1] || "").toUpperCase();
    const coupons = getProp("coupons", {}) || {};
    delete coupons[code];
    setProp("coupons", coupons);
    ctx.replyWithHTML(`🗑 Deleted <code>${code}</code>.`);
  });
  bot.command(["coupons", "couponlist"], (ctx) => {
    if (!isAdmin(ctx.from.id)) return;
    const coupons = getProp("coupons", {}) || {};
    const keys = Object.keys(coupons);
    if (!keys.length) return ctx.replyWithHTML("🎟 Koi active coupon nahi hai.");
    ctx.replyWithHTML(`🎟 <b>ACTIVE COUPONS</b>\n` + keys.map((k) => `• <code>${k}</code> (${coupons[k].value} ${coupons[k].type})`).join("\n"));
  });
  bot.command(["setwelcome", "setWelcome"], (ctx) => {
    if (!isAdmin(ctx.from.id)) return;
    if ((ctx.message.text.split(/\s+/)[1] || "").toLowerCase() === "reset") {
      delProp("custom_welcome_msg");
      return ctx.replyWithHTML("🔄 Welcome message reset!");
    }
    return promptSetWelcome(ctx);
  });
  bot.command(["setfamapi", "setfgapi"], (ctx) => {
    if (!isAdmin(ctx.from.id)) return;
    const key = ctx.message.text.trim().split(/\s+/).slice(1).join(" ").trim();
    if (key) { setProp("FG_API_KEY", key); return ctx.replyWithHTML("✅ <b>FG_API_KEY saved!</b>"); }
    setUserState(ctx.from.id, { action: "set_fam_api" });
    return ctx.replyWithHTML("🔑 Send <code>FG_API_KEY</code>:");
  });
  bot.command(["setlog", "setlogchannel"], (ctx) => {
    if (!isAdmin(ctx.from.id)) return;
    const ch = (ctx.message.text.trim().split(/\s+/)[1] || "").trim();
    if (ch) { setProp("log_channel", ch); return ctx.replyWithHTML(`✅ Log Channel: <code>${ch}</code>`); }
    setUserState(ctx.from.id, { action: "set_log_channel" });
    return ctx.replyWithHTML("📢 Send Private Log Channel ID:");
  });
  bot.command(["setuserlog", "setuserlogchannel"], (ctx) => {
    if (!isAdmin(ctx.from.id)) return;
    const ch = (ctx.message.text.trim().split(/\s+/)[1] || "").trim();
    if (ch) { setProp("user_log_channel", ch); return ctx.replyWithHTML(`✅ User Log Channel: <code>${ch}</code>`); }
    setUserState(ctx.from.id, { action: "set_user_log_channel" });
    return ctx.replyWithHTML("📣 Send Public User Log Channel ID:");
  });
  bot.command(["teamlist", "team"], sendTeamList);
  bot.command(["addbalance", "addBalance"], async (ctx) => {
    if (!isAdmin(ctx.from.id)) return;
    const [, targetId, amtStr] = ctx.message.text.trim().split(/\s+/);
    const amt = Number(amtStr);
    if (!targetId || isNaN(amt) || amt <= 0) return ctx.replyWithHTML("Usage: <code>/addbalance USERID AMOUNT</code>");
    const next = getBalance(targetId) + amt;
    setBalance(targetId, next);
    recordUserDepositStats(targetId, amt);
    ctx.replyWithHTML(`✅ Added ₹${amt} to <code>${targetId}</code> (Bal: ₹${next})`);
    bot.telegram.sendMessage(targetId, `💰 <b>₹${amt} added!</b> Balance: ₹${next}`, { parse_mode: "HTML" }).catch(() => {});
  });
  bot.command(["removebalance", "removeBalance", "rembalance"], (ctx) => {
    if (!isAdmin(ctx.from.id)) return;
    const [, targetId, amtStr] = ctx.message.text.trim().split(/\s+/);
    const amt = Number(amtStr);
    if (!targetId || isNaN(amt) || amt <= 0) return ctx.replyWithHTML("Usage: <code>/removebalance USERID AMOUNT</code>");
    const next = Math.max(0, getBalance(targetId) - amt);
    setBalance(targetId, next);
    ctx.replyWithHTML(`✅ Removed ₹${amt} from <code>${targetId}</code> (Bal: ₹${next})`);
  });
  bot.command(["msg", "sendto", "dm"], async (ctx) => {
    if (!isAdmin(ctx.from.id)) return;
    const parts = ctx.message.text.trim().split(/\s+/);
    if (parts.length >= 3) {
      await bot.telegram.sendMessage(parts[1], parts.slice(2).join(" "), { parse_mode: "HTML" }).catch(() => {});
      return ctx.replyWithHTML(`✅ Sent to <code>${parts[1]}</code>.`);
    }
    setUserState(ctx.from.id, parts[1] ? { action: "msg_single_user_text", targetId: parts[1] } : { action: "msg_single_user_id" });
    return ctx.replyWithHTML(parts[1] ? `✉️ Send message for <code>${parts[1]}</code>:` : "🆔 Send User ID:");
  });
  bot.command(["removereseller", "remreseller"], (ctx) => {
    if (!isAdmin(ctx.from.id)) return;
    const targetId = (ctx.message.text.trim().split(/\s+/)[1] || "").trim();
    if (!targetId) { setUserState(ctx.from.id, { action: "rem_reseller" }); return ctx.reply("Send Reseller User ID:"); }
    setProp("team_list", (getProp("team_list", []) || []).map(String).filter((i) => i !== targetId));
    ctx.replyWithHTML(`🟢 Removed reseller <code>${targetId}</code>.`);
  });
  bot.command(["fake", "unfake"], (ctx) => {
    if (!isAdmin(ctx.from.id)) return;
    const isRemove = ctx.message.text.toLowerCase().startsWith("/unfake");
    const parts = ctx.message.text.replace(/^\/(un)?fake\s*/i, "").trim().toLowerCase().split(/\s+/).filter(Boolean);
    if (!parts.length) return ctx.replyWithHTML("Usage: <code>/fake all</code> or <code>/unfake all</code>");
    const count = applyFakeKeys(parts[0], parts[1] || "all", parts.slice(2), isRemove);
    ctx.replyWithHTML(isRemove ? `🧹 Removed ${count} fake keys.` : `🧪 Added ${count} fake keys.`);
  });
  bot.command(["fakeprice", "testprice"], (ctx) => {
    if (!isAdmin(ctx.from.id)) return;
    const { updated, skipped } = applyFakePrice(ctx.message.text.split(/\s+/)[1] || "all");
    ctx.replyWithHTML(`💲 Fake prices applied: <b>${updated}</b> (Skipped: ${skipped})`);
  });
  bot.command(["resetfakeprice", "unfakeprice", "clearfakeprice"], (ctx) => {
    if (!isAdmin(ctx.from.id)) return;
    const { removed, empty } = resetFakePrice(ctx.message.text.split(/\s+/)[1] || "all");
    ctx.replyWithHTML(empty ? "ℹ️ No fake prices found." : `🧹 Reset ${removed} fake prices to ₹0.`);
  });

  // ---------- PURCHASE FLOW ----------
  bot.hears(["🛒 Purchase Product", "Purchase Product"], async (ctx) => {
    clearUserState(ctx.from.id);
    const ordered = getEngineOrder();
    if (ordered.length === 1) return showSelectGameMenu(ctx, ordered[0]);
    const cols = getEngineCols();
    const kb = [];
    for (let i = 0; i < ordered.length; i += cols) {
      kb.push(ordered.slice(i, i + cols).map((eng) => mkBtn(botKey, ENGINE_META[eng].label, getEngineColor(eng, Math.floor(i / cols)), ENGINE_META[eng].icon_id)));
    }
    kb.push([mkBtn(botKey, "❌ Cancel", "danger", BTN_ICONS.cancel)]);
    await ctx.replyWithHTML(`🛒 <b>Select Engine to Purchase:</b>`, { reply_markup: { keyboard: kb, resize_keyboard: true } });
  });

  async function showSelectGameMenu(ctx, app) {
    const uid = String(ctx.from.id);
    if (!getEnabledEngines().includes(app)) return ctx.reply("⚠️ Yeh engine available nahi hai.");
    const meta = ENGINE_META[app];
    setProp(`${uid}_selected_app`, app);
    setProp(`${uid}_purchase_step`, "game");
    const isCarromOnly = app === "shinigami" || app === "kuro";
    const rows = isCarromOnly
      ? [[mkBtn(botKey, "Carrom", meta.styleCarrom, GAME_ICONS.carrom)], [mkBtn(botKey, "🔙 Back", "danger", BTN_ICONS.back)]]
      : [[mkBtn(botKey, "8BP", meta.style8bp, GAME_ICONS["8bp"])], [mkBtn(botKey, "Carrom", meta.styleCarrom, GAME_ICONS.carrom)], [mkBtn(botKey, "🔙 Back", "danger", BTN_ICONS.back)]];
    await ctx.replyWithHTML(`🙏 Thanks for Choosing <b>${meta.title}</b>!\n\n🎮 Select your game below.`, { reply_markup: { keyboard: rows, resize_keyboard: true } });
  }

  bot.hears(["🐍 SNAKE ENGINE", "SNAKE ENGINE", "Snake Engine"], (ctx) => showSelectGameMenu(ctx, "snake"));
  bot.hears(["🚀 KOS ENGINE", "KOS ENGINE", "Kos Engine"], (ctx) => showSelectGameMenu(ctx, "kos"));
  bot.hears(["⚡ BOLT ENGINE", "BOLT ENGINE", "Bolt Engine"], (ctx) => showSelectGameMenu(ctx, "bolt"));
  bot.hears(["🤖 AIM AI", "AIM AI", "AimAI"], (ctx) => showSelectGameMenu(ctx, "aimai"));
  bot.hears(["🥷 SHINIGAMI ENGINE", "SHINIGAMI ENGINE", "Shinigami"], (ctx) => showSelectGameMenu(ctx, "shinigami"));
  bot.hears(["🦖 REXO ENGINE", "REXO ENGINE", "Rexo Engine"], (ctx) => showSelectGameMenu(ctx, "rexo"));
  bot.hears(["🖤 KURO ENGINE", "KURO ENGINE", "Kuro Engine"], (ctx) => showSelectGameMenu(ctx, "kuro"));

  // ---------- PRICES MENU ----------
  bot.hears(["💰 Prices", "Prices"], async (ctx) => {
    const ordered = getEngineOrder();
    if (ordered.length === 1) return ctx.replyWithHTML(buildPriceListText(String(ctx.from.id), ordered[0]));
    const rows = [[mkBtn(botKey, "📋 All Engines Price List", "success", BTN_ICONS.prices, { callback_data: "price_all_engines" })]];
    const cols = getEngineCols();
    for (let i = 0; i < ordered.length; i += cols) {
      rows.push(ordered.slice(i, i + cols).map((eng) => mkBtn(botKey, ENGINE_META[eng].short, getEngineColor(eng, Math.floor(i / cols)), ENGINE_META[eng].icon_id, { callback_data: `price_eng_${eng}` })));
    }
    await ctx.replyWithHTML(`💰 <b>Select Engine to View Price List:</b>`, { reply_markup: { inline_keyboard: rows } });
  });
  bot.action("price_all_engines", async (ctx) => {
    await ctx.answerCbQuery();
    for (const eng of getEngineOrder()) await ctx.replyWithHTML(buildPriceListText(String(ctx.from.id), eng));
  });
  bot.action(/^price_eng_(.+)$/, async (ctx) => {
    await ctx.answerCbQuery();
    if (ENGINE_KEYS[ctx.match[1]]) await ctx.replyWithHTML(buildPriceListText(String(ctx.from.id), ctx.match[1]));
  });
  bot.command(["pricelist", "priceList"], async (ctx) => {
    const eng = (ctx.message.text.trim().split(/\s+/)[1] || "all").toLowerCase();
    if (eng === "all") {
      for (const e of getEngineOrder()) await ctx.replyWithHTML(buildPriceListText(String(ctx.from.id), e));
    } else if (ENGINE_KEYS[eng]) await ctx.replyWithHTML(buildPriceListText(String(ctx.from.id), eng));
  });

  // ---------- DURATION & CONFIRM ----------
  async function showSelectDurationMenu(ctx) {
    const uid = String(ctx.from.id);
    const engine = getProp(`${uid}_selected_app`);
    const game = (getProp(`${uid}_selected_game`) || "").toLowerCase();
    const durs = getEngineDurations(engine).filter((d) => !(engine === "bolt" && game === "8bp" && d === 90));
    const kb = [];
    for (let i = 0; i < durs.length; i += 2) {
      kb.push(durs.slice(i, i + 2).map((d) => mkBtn(botKey, `🛒 ${d} Day${d > 1 ? "s" : ""}`, "primary", ENGINE_META[engine]?.icon_id || BTN_ICONS.purchase)));
    }
    kb.push([mkBtn(botKey, "🔙 Back", "danger", BTN_ICONS.back)]);
    return ctx.replyWithHTML(`⏳ Select ${APP_NAMES[engine] || ""} Duration`, { reply_markup: { keyboard: kb, resize_keyboard: true } });
  }

  bot.hears(["8BP", "Carrom"], async (ctx) => {
    const uid = String(ctx.from.id);
    setProp(`${uid}_selected_game`, ctx.message.text.toLowerCase());
    if (getProp(`${uid}_purchase_step`) === "single_day_chosen" && getProp(`${uid}_selected_duration`)) return showConfirmPurchase(ctx);
    setProp(`${uid}_purchase_step`, "game");
    await showSelectDurationMenu(ctx);
  });

  async function showConfirmPurchase(ctx) {
    const uid = String(ctx.from.id);
    const app = getProp(`${uid}_selected_app`);
    const game = (getProp(`${uid}_selected_game`) || "").toLowerCase().trim();
    const duration = String(getProp(`${uid}_selected_duration`) || "").trim();
    if (!app || !game || !duration) return runStartt(ctx);

    const baseKey = `${app}_${game}_${duration}`;
    const appName = APP_NAMES[app] || app;
    const reseller = isReseller(uid);
    const price = getPrice(uid, baseKey);
    const rexoUnlimited = app === "rexo" && isRexoApiSet();
    const localStockCount = getStockArr(baseKey, isAdmin(ctx.from.id)).length;
    const stockLabel = rexoUnlimited ? "♾ Unlimited" : String(localStockCount);
    const bal = getBalance(uid);

    if (price <= 0) {
      clearUserState(uid);
      await notifyAdminAndLog(`🚨 <b>PRICE NOT SET</b>\n👤 <code>${uid}</code> | Plan: <code>${baseKey}</code>`);
      return ctx.replyWithHTML(`⚠️ <b>Price Not Set Yet!</b> Request sent to Admin.`, getMainKeyboard());
    }

    if (reseller) {
      const kb = [];
      const maxQty = rexoUnlimited ? 10 : Math.max(1, Math.min(localStockCount || 1, 10));
      for (let i = 1; i <= maxQty; i += 2) {
        const r = [mkBtn(botKey, `${i} Key${i > 1 ? "s" : ""}`, "primary")];
        if (i + 1 <= maxQty) r.push(mkBtn(botKey, `${i + 1} Keys`, "primary"));
        kb.push(r);
      }
      if (!rexoUnlimited && localStockCount > 10) kb.push([mkBtn(botKey, "📦 All Stock", "success", BTN_ICONS.stock)]);
      kb.push([mkBtn(botKey, "❌ Cancel", "danger", BTN_ICONS.cancel)]);
      setUserState(uid, { action: "reseller_select_qty", key: baseKey, price, stockCount: rexoUnlimited ? 99999 : localStockCount, appName, game, duration });
      return ctx.replyWithHTML(
        `🧾 <b>Confirm Purchase</b>\n📦 ${appName} (${game.toUpperCase()} - ${duration}D)\n💰 ₹${price}/key | Stock: ${stockLabel}\n💳 Bal: ₹${bal}\n\nSelect quantity:`,
        { reply_markup: { keyboard: kb, resize_keyboard: true } }
      );
    }

    setUserState(uid, { action: "user_yes_no", key: baseKey, qty: 1, price, appName, game, duration });
    return ctx.replyWithHTML(
      `🧾 <b>Confirm Purchase</b>\n📦 ${appName} (${game.toUpperCase()} - ${duration}D)\n💰 Price: <b>₹${price}</b> | Stock: ${stockLabel}\n💳 Bal: ₹${bal}\n\nContinue?`,
      { reply_markup: { keyboard: [[mkBtn(botKey, "✅ Yes", "success", BTN_ICONS.confirm), mkBtn(botKey, "❌ No", "danger", BTN_ICONS.cancel)]], resize_keyboard: true } }
    );
  }

  async function sendFinalInvoicePrompt(ctx, state) {
    const uid = String(ctx.from.id);
    const bal = getBalance(uid);
    const subtotal = state.qty * state.price;
    const { discount, finalTotal } = calcDiscountedTotal(subtotal, state.coupon || null);
    state.action = "final_confirm_buy";
    state.subtotal = subtotal; state.discount = discount; state.finalTotal = finalTotal;
    setUserState(uid, state);

    let msg = `🧾 <b>FINAL ORDER INVOICE</b>\n━━━━━━━━━━━━━━━━━━\n📦 ${state.appName} (${state.game.toUpperCase()} - ${state.duration}D)\n🔢 Qty: <b>${state.qty}</b>\n💵 Subtotal: ₹${subtotal}\n`;
    if (state.coupon && discount > 0) msg += `🎟 Coupon (<code>${state.coupon.code}</code>): <b>-₹${discount}</b>\n`;
    msg += `💰 <b>Total Payable: ₹${finalTotal}</b>\n💳 Bal After: ₹${bal - finalTotal}`;
    await ctx.replyWithHTML(msg, { reply_markup: { keyboard: [[mkBtn(botKey, "✅ Confirm Order", "success", BTN_ICONS.confirm), mkBtn(botKey, "❌ Cancel", "danger", BTN_ICONS.cancel)]], resize_keyboard: true } });
    await ctx.replyWithHTML(state.coupon ? `✅ Coupon applied!` : `Have a promo code?`, {
      reply_markup: { inline_keyboard: [[mkBtn(botKey, state.coupon ? "🔄 Change Coupon" : "🎟 Use Coupon", "primary", null, { callback_data: "checkout_apply_coupon" })]] }
    });
  }

  bot.action("checkout_apply_coupon", async (ctx) => {
    await ctx.answerCbQuery();
    const state = getUserState(String(ctx.from.id));
    if (!state) return;
    state.prevAction = state.action;
    state.action = "checkout_coupon_input";
    setUserState(String(ctx.from.id), state);
    await ctx.replyWithHTML("🎟 Send Discount Coupon Code (or <code>cancel</code>):");
  });

  bot.hears(/^(?:🛒|⚡)?\s*(1|3|7|10|15|30|90)\s*Days?$/i, async (ctx) => {
    const days = ctx.message.text.replace(/[^0-9]/g, "");
    const uid = String(ctx.from.id);
    const enabled = getEnabledEngines();
    setProp(`${uid}_selected_duration`, days);
    if (enabled.length === 1) {
      const eng = enabled[0];
      setProp(`${uid}_selected_app`, eng);
      if (eng === "shinigami" || eng === "kuro") {
        setProp(`${uid}_selected_game`, "carrom");
        return showConfirmPurchase(ctx);
      }
      setProp(`${uid}_purchase_step`, "single_day_chosen");
      return ctx.replyWithHTML(`🎮 Select Game (${days}D):`, {
        reply_markup: { keyboard: [[mkBtn(botKey, "8BP", ENGINE_META[eng].style8bp, GAME_ICONS["8bp"]), mkBtn(botKey, "Carrom", ENGINE_META[eng].styleCarrom, GAME_ICONS.carrom)], [mkBtn(botKey, "🔙 Back", "danger", BTN_ICONS.back)]], resize_keyboard: true }
      });
    }
    return showConfirmPurchase(ctx);
  });

  async function completePurchase(ctx, key, qty, appliedCoupon = null) {
    const uid = String(ctx.from.id);
    const priceEach = getPrice(uid, key);
    const subtotal = priceEach * qty;
    const { discount, finalTotal } = calcDiscountedTotal(subtotal, appliedCoupon);
    const adminFlag = isAdmin(ctx.from.id);
    const rexoApiAvailable = key.startsWith("rexo_") && isRexoApiSet();
    const rawStock = getStockArr(key, true);
    const visibleStock = adminFlag ? rawStock : rawStock.filter((k) => !String(k).startsWith("TEST-"));
    const bal = getBalance(uid);
    const fullName = `${ctx.from.first_name || ""} ${ctx.from.last_name || ""}`.trim() || "Unknown";
    const dateStr = new Date().toLocaleString("en-IN", { timeZone: "Asia/Kolkata" });

    if (priceEach <= 0 || bal < finalTotal) {
      clearUserState(uid);
      return ctx.replyWithHTML(`🔴 <b>Insufficient Balance!</b> Total: ₹${finalTotal} | Bal: ₹${bal}`, getMainKeyboard());
    }
    if (!rexoApiAvailable && visibleStock.length < qty) {
      clearUserState(uid);
      return ctx.replyWithHTML(`🔴 <b>Not enough stock!</b> Only ${visibleStock.length} left.`, getMainKeyboard());
    }

    const delivered = [], remaining = [];
    for (const k of rawStock) {
      if (delivered.length < qty && (adminFlag || !String(k).startsWith("TEST-"))) delivered.push(k);
      else remaining.push(k);
    }

    let fromApiCount = 0;
    const neededFromApi = qty - delivered.length;
    if (neededFromApi > 0 && rexoApiAvailable) {
      const [, rGame, rDays] = key.split("_");
      try {
        const apiKeys = await generateRexoKeyFromAPI(rGame, rDays, neededFromApi, `TG:${uid} | ${fullName}`);
        for (const ak of apiKeys) { delivered.push(ak); fromApiCount++; }
      } catch (apiErr) {
        clearUserState(uid);
        await notifyAdminAndLog(`🚨 <b>REXO API ERROR</b>\nPlan: <code>${key}</code>\nReason: <code>${escapeHtml(apiErr.message)}</code>`);
        return ctx.replyWithHTML(`⚠️ Server se key generate nahi ho paayi! Balance safe hai.`, getMainKeyboard());
      }
    }

    setProp(`${key}_stock`, remaining);
    const newBal = bal - finalTotal;
    setBalance(uid, newBal);
    if (appliedCoupon && discount > 0) markCouponUsed(appliedCoupon.code, uid);
    recordDailyStat("keys_sold", qty);
    recordDailyStat("revenue", finalTotal);
    recordUserPurchaseStats(uid, qty, finalTotal);

    const hist = getProp(`${uid}_history`, []) || [];
    hist.unshift({ item: `${key} x${qty}`, price: finalTotal, key: delivered.join(", "), date: dateStr });
    setProp(`${uid}_history`, hist.slice(0, 20));
    clearUserState(uid);

    const keysBlock = delivered.map((k) => `<code>${k}</code>`).join("\n");
    await ctx.replyWithHTML(
      `🟢 <b>Purchase Successful!</b>\n━━━━━━━━━━━━━━━━━━\n📦 <code>${key}</code> x${qty}\n💵 Paid: <b>₹${finalTotal}</b>\n\n🔑 <b>Key${qty > 1 ? "s" : ""}:</b>\n${keysBlock}\n\n💰 Bal Left: <b>₹${newBal}</b>\n📂 APK: /getfiles`,
      getMainKeyboard()
    );
    await notifyAdminAndLog(
      `🛒 <b>NEW KEY SOLD</b> (@${ctx.botInfo.username})\n👤 ${escapeHtml(fullName)} (<code>${uid}</code>)\n📦 <code>${key}</code> x${qty} ${fromApiCount > 0 ? `(API: ${fromApiCount})` : "(Local)"}\n💰 ₹${finalTotal}\n${keysBlock}`
    );
  }

  // ---------- /addreseller ----------
  async function startAddResellerFlow(ctx, ids) {
    setProp("reseller_add_targets", ids);
    let team = (getProp("team_list", []) || []).map(String);
    for (const id of ids) if (!team.includes(id)) team.push(id);
    setProp("team_list", team);
    const activeKeys = getAllActivePriceKeys();
    const grid = activeKeys.map((k) => `${k}=XX`).join("\n");
    await ctx.replyWithHTML(`📄 <b>Send Reseller Price Grid</b>\nReplace XX:\n<pre>${grid}</pre>`);
    setUserState(ctx.from.id, { action: "resellerGridInput" });
  }
  bot.command(["addreseller", "addReseller"], (ctx) => {
    if (!isAdmin(ctx.from.id)) return;
    const args = ctx.message.text.trim().split(/\s+/);
    if (args.length < 2) { setUserState(ctx.from.id, { action: "add_reseller_ids" }); return ctx.replyWithHTML("➕ Send User IDs:"); }
    return startAddResellerFlow(ctx, args.slice(1).map(String));
  });

  // ---------- COMPACT, CLEAN /adminPanel ----------
  bot.command(["adminLogin", "adminlogin", "login", "setting"], (ctx) =>
    isAdmin(ctx.from.id) ? ctx.replyWithHTML(`🟢 <b>Admin Login OK!</b> Use /adminPanel`) : ctx.reply("❌ Not authorized.")
  );

  async function sendAdminPanel(ctx) {
    if (!isAdmin(ctx.from.id)) return ctx.replyWithHTML("⚠️ You are not authorized.");
    const enabled = getEnabledEngines();
    const isMaint = Boolean(getProp("maintenance_mode", false));
    const showTopBtn = Boolean(getProp("show_top_buyers_btn", false));
    const { active: bonusActive, expiresAt } = getRexoBonusConfig();

    const rows = [
      // Row 1: Unified Stock Upload + View Stock
      [
        mkBtn(botKey, "📦 Upload Stock", "primary", BTN_ICONS.stock, { callback_data: "admin_upload_stock_pick" }),
        mkBtn(botKey, "📊 View Stock", "success", BTN_ICONS.stock, { callback_data: "open_stock_menu" })
      ],
      // Row 2: Pricing & Layout
      [
        mkBtn(botKey, "💲 Set User Price", "primary", BTN_ICONS.prices, { callback_data: "manage_prices_menu" }),
        mkBtn(botKey, "🎨 Engine Layout", "success", null, { callback_data: "admin_engine_layout" })
      ],
      // Row 3: Rexo API & Bonus Days
      [
        mkBtn(botKey, isRexoApiSet() ? "🟢 Rexo API" : "🔴 Rexo API", isRexoApiSet() ? "success" : "danger", null, { callback_data: "admin_check_rexoapi" }),
        mkBtn(botKey, bonusActive ? "🎁 Bonus: ON" : "🎁 Rexo Bonus", bonusActive ? "success" : "primary", null, { callback_data: "admin_set_rexobonus" })
      ],
      // Row 4: Files & Welcome
      [
        mkBtn(botKey, "📂 Set APK / File", "primary", null, { callback_data: "admin_set_file_menu" }),
        mkBtn(botKey, "📝 Welcome Msg", "success", null, { callback_data: "admin_set_welcome" })
      ],
      // Row 5: Resellers
      [
        mkBtn(botKey, "➕ Add Reseller", "primary", BTN_ICONS.confirm, { callback_data: "admin_add_reseller" }),
        mkBtn(botKey, "🚫 Rem Reseller", "danger", BTN_ICONS.cancel, { callback_data: "admin_rem_reseller" })
      ],
      [
        mkBtn(botKey, "💼 View Resellers / Team", "success", BTN_ICONS.confirm, { callback_data: "admin_view_resellers" })
      ],
      // Row 6: Balance
      [
        mkBtn(botKey, "➕ Add Balance", "success", BTN_ICONS.balance, { callback_data: "admin_add_balance" }),
        mkBtn(botKey, "➖ Rem Balance", "danger", BTN_ICONS.cancel, { callback_data: "admin_rem_balance" })
      ],
      // Row 7: Reports
      [
        mkBtn(botKey, "📊 Stats (7D)", "primary", BTN_ICONS.stock, { callback_data: "admin_stats" }),
        mkBtn(botKey, "💰 Deposits", "success", BTN_ICONS.balance, { callback_data: "admin_total_deposits" }),
        mkBtn(botKey, "🏆 Top", "primary", null, { callback_data: "admin_top_buyers" })
      ],
      // Row 8: Coupons & Maintenance
      [
        mkBtn(botKey, "🎟 Add Coupon", "primary", null, { callback_data: "admin_add_coupon" }),
        mkBtn(botKey, "📋 Coupons", "success", null, { callback_data: "admin_view_coupons" })
      ],
      [
        mkBtn(botKey, isMaint ? "🛠 Maint: ON" : "🟢 Maint: OFF", isMaint ? "danger" : "success", null, { callback_data: "admin_toggle_maint" }),
        mkBtn(botKey, showTopBtn ? "👁 TopBtn: ON" : "🙈 TopBtn: OFF", showTopBtn ? "success" : "danger", null, { callback_data: "admin_toggle_topbtn" })
      ],
      // Row 9: Testing Tools & Backup
      [
        mkBtn(botKey, "🧪 Fake Keys", "primary", null, { callback_data: "admin_fake_keys_add" }),
        mkBtn(botKey, "🧹 Clear Fake", "danger", null, { callback_data: "admin_fake_keys_rem" })
      ],
      [
        mkBtn(botKey, "💲 Fake Price", "success", BTN_ICONS.prices, { callback_data: "admin_fake_price_add" }),
        mkBtn(botKey, "🔄 Reset Fake", "danger", null, { callback_data: "admin_fake_price_reset" })
      ],
      // Row 10: System & Messaging
      [
        mkBtn(botKey, "💾 Backup DB", "success", null, { callback_data: "admin_backup_db" }),
        mkBtn(botKey, "🔑 FamAPI", "primary", BTN_ICONS.balance, { callback_data: "admin_set_famapi" })
      ],
      [
        mkBtn(botKey, "📢 Private Log", "primary", null, { callback_data: "admin_set_log" }),
        mkBtn(botKey, "📣 Public Log", "success", null, { callback_data: "admin_set_user_log" })
      ],
      [
        mkBtn(botKey, "📢 Broadcast", "danger", BTN_ICONS.purchase, { callback_data: "admin_broadcast" }),
        mkBtn(botKey, "✉️ Msg UserID", "primary", null, { callback_data: "admin_msg_one" })
      ]
    ];

    await ctx.replyWithHTML(
      `👋 <b>Admin Panel — @${ctx.botInfo.username}</b>\n━━━━━━━━━━━━━━━━━━\n` +
        `• <b>Rexo API:</b> ${isRexoApiSet() ? "🟢 ON" : "🔴 OFF"} | <b>Bonus:</b> ${bonusActive ? "🟢 ON" : "🔴 OFF"}${bonusActive && expiresAt ? ` (Exp: ${formatISTDateTime(expiresAt)})` : ""}\n` +
        `• <b>Maintenance:</b> ${isMaint ? "ON 🔴" : "OFF 🟢"} | <b>Engines:</b> ${enabled.length}\n\n` +
        `<i>Bonus Commands:</i> <code>/setrexobonus</code> | <code>/offrexobonus</code> | <code>/schedulerexobonus YYYY-MM-DD HH:MM</code>`,
      { reply_markup: { inline_keyboard: rows } }
    );
  }
  bot.command(["adminPanel", "adminpanel", "admin"], sendAdminPanel);

  // ---------- UNIFIED UPLOAD STOCK PICKER ----------
  bot.action("admin_upload_stock_pick", async (ctx) => {
    await ctx.answerCbQuery();
    if (!isAdmin(ctx.from.id)) return;
    const enabled = getEnabledEngines();
    const rows = [];
    for (let i = 0; i < enabled.length; i += 2) {
      rows.push(enabled.slice(i, i + 2).map((eng) => mkBtn(botKey, ENGINE_META[eng].short, i % 4 === 0 ? "primary" : "success", ENGINE_META[eng].icon_id, { callback_data: `stock_engine_${eng}` })));
    }
    rows.push([mkBtn(botKey, "❌ Close", "danger", BTN_ICONS.cancel, { callback_data: "close_msg" })]);
    await ctx.replyWithHTML(`📦 <b>Kis engine ka stock upload karna hai?</b>`, { reply_markup: { inline_keyboard: rows } });
  });

  // ---------- MANAGE USER PRICES ----------
  async function showManagePricesEngine(ctx, engine) {
    if (!isAdmin(ctx.from.id)) return;
    const enabled = getEnabledEngines();
    if (engine && ENGINE_KEYS[engine] && enabled.includes(engine)) {
      const keys = ENGINE_KEYS[engine];
      await ctx.replyWithHTML(`📋 <b>CURRENT (${engine.toUpperCase()}):</b>\n<pre>${keys.map((k) => `${k}=${getProp(`${k}_price`, 0)}`).join("\n")}</pre>`);
      await ctx.replyWithHTML(`💲 <b>Send New Grid:</b>\n<pre>${keys.map((k) => `${k}=XX`).join("\n")}</pre>`);
      return setUserState(ctx.from.id, { action: "userPriceGridInput" });
    }
    const rows = [];
    for (let i = 0; i < enabled.length; i += 2) {
      rows.push(enabled.slice(i, i + 2).map((eng) => mkBtn(botKey, ENGINE_META[eng].short, ENGINE_META[eng].priceStyle, ENGINE_META[eng].icon_id, { callback_data: `mp_${eng}` })));
    }
    await ctx.replyWithHTML(`💲 <b>Select Engine to Set User Prices:</b>`, { reply_markup: { inline_keyboard: rows } });
  }
  bot.command(["managePrices", "manageprices"], (ctx) => showManagePricesEngine(ctx, ctx.message.text.toLowerCase().split(/\s+/)[1]));
  bot.action("manage_prices_menu", async (ctx) => { await ctx.answerCbQuery(); await showManagePricesEngine(ctx, null); });
  bot.action(/^mp_(.+)$/, async (ctx) => { await ctx.answerCbQuery(); await showManagePricesEngine(ctx, ctx.match[1]); });

  // ---------- CHECK STOCK MENU ----------
  async function showStockSelectionMenu(ctx) {
    const enabled = getEnabledEngines();
    if (enabled.length === 1) return ctx.replyWithHTML(buildEngineStockText(enabled[0], isAdmin(ctx.from.id)));
    const rows = [[mkBtn(botKey, "📊 All Engines Stock", "success", BTN_ICONS.stock, { callback_data: "view_all_stock" })]];
    const ordered = getEngineOrder(), cols = getEngineCols();
    for (let i = 0; i < ordered.length; i += cols) {
      rows.push(ordered.slice(i, i + cols).map((eng) => mkBtn(botKey, ENGINE_META[eng].short, getEngineColor(eng, Math.floor(i / cols)), ENGINE_META[eng].icon_id, { callback_data: `check_stk_${eng}` })));
    }
    await ctx.replyWithHTML(`📦 <b>Select Engine to Check Stock:</b>`, { reply_markup: { inline_keyboard: rows } });
  }
  bot.hears(["📦 Check Stock", "Check Stock"], showStockSelectionMenu);
  bot.command(["viewStock", "viewstock", "stock"], showStockSelectionMenu);
  bot.action("open_stock_menu", async (ctx) => { await ctx.answerCbQuery(); await showStockSelectionMenu(ctx); });
  bot.action("view_all_stock", async (ctx) => {
    await ctx.answerCbQuery();
    const adminFlag = isAdmin(ctx.from.id);
    let msg = `📊 <b>ALL ENGINE STOCK</b>\n━━━━━━━━━━━━━━━━━━\n\n`;
    for (const eng of getEngineOrder()) {
      const rexoUnlimited = eng === "rexo" && isRexoApiSet();
      msg += `<b>${ENGINE_META[eng].title}</b>\n`;
      for (const k of ENGINE_KEYS[eng]) {
        const label = k.replace(`${eng}_`, "").replace("_", " ").toUpperCase() + "D";
        msg += rexoUnlimited ? `🟢 ${label} ➜ <code>♾ Unlimited</code>\n` : `${getStockArr(k, adminFlag).length > 0 ? "🟢" : "🔴"} ${label} ➜ <code>${getStockArr(k, adminFlag).length}</code>\n`;
      }
      msg += "\n";
    }
    await ctx.replyWithHTML(msg.trim());
  });
  bot.action(/^check_stk_(.+)$/, async (ctx) => { await ctx.answerCbQuery(); if (ENGINE_KEYS[ctx.match[1]]) await ctx.replyWithHTML(buildEngineStockText(ctx.match[1], isAdmin(ctx.from.id))); });

  // ---------- UPLOAD STOCK FLOW ----------
  bot.action(/^stock_engine_(.+)$/, async (ctx) => {
    await ctx.answerCbQuery();
    if (!isAdmin(ctx.from.id)) return;
    const eng = ctx.match[1];
    setProp(`stk_eng_${ctx.from.id}`, eng);
    const kb = (eng === "shinigami" || eng === "kuro")
      ? [[mkBtn(botKey, "🎯 Carrom", "success", GAME_ICONS.carrom, { callback_data: "stk_game_carrom" })]]
      : [[mkBtn(botKey, "🎱 8 Ball Pool", "primary", GAME_ICONS["8bp"], { callback_data: "stk_game_8bp" })], [mkBtn(botKey, "🎯 Carrom", "success", GAME_ICONS.carrom, { callback_data: "stk_game_carrom" })]];
    return ctx.reply("Select Game:", { reply_markup: { inline_keyboard: kb } });
  });
  bot.action(/^stk_game_(.+)$/, async (ctx) => {
    await ctx.answerCbQuery();
    if (!isAdmin(ctx.from.id)) return;
    const game = ctx.match[1], eng = getProp(`stk_eng_${ctx.from.id}`);
    setProp(`stk_game_${ctx.from.id}`, game);
    const durs = getEngineDurations(eng).filter((d) => !(eng === "bolt" && game === "8bp" && d === 90));
    const rows = [];
    for (let i = 0; i < durs.length; i += 2) {
      rows.push(durs.slice(i, i + 2).map((d) => mkBtn(botKey, `${d} Day${d > 1 ? "s" : ""}`, i % 4 === 0 ? "primary" : "success", null, { callback_data: `stk_dur_${d}` })));
    }
    await ctx.reply("Select Duration:", { reply_markup: { inline_keyboard: rows } });
  });
  bot.action(/^stk_dur_(.+)$/, async (ctx) => {
    await ctx.answerCbQuery();
    if (!isAdmin(ctx.from.id)) return;
    const eng = getProp(`stk_eng_${ctx.from.id}`), game = getProp(`stk_game_${ctx.from.id}`), dur = ctx.match[1];
    setUserState(ctx.from.id, { action: "upload_stock_keys", targetKey: `${eng}_${game}_${dur}`, eng, game, dur });
    await ctx.reply("Send keys (one key per line):");
  });

  // ---------- BALANCE & HISTORY ----------
  bot.hears(["💳 Check Balance", "Check Balance"], (ctx) => {
    const uid = String(ctx.from.id);
    ctx.replyWithHTML(`💳 <b>Balance:</b> ₹${getBalance(uid)}\n🆔 ID: <code>${uid}</code> | ${isReseller(uid) ? "Reseller" : "User"}`, {
      reply_markup: { inline_keyboard: [[mkBtn(botKey, "🎟 Use Coupon", "success", null, { callback_data: "bal_use_coupon" })]] }
    });
  });
  bot.hears(["🧾 Purchase History", "Purchase History"], (ctx) => {
    const hist = getProp(`${ctx.from.id}_history`, []);
    if (!Array.isArray(hist) || !hist.length) return ctx.replyWithHTML("🧾 Abhi koi purchase history nahi hai.");
    ctx.replyWithHTML(`🧾 <b>Recent Purchases</b>\n\n` + hist.slice(0, 10).map((h, i) => `${i + 1}. <code>${h.item}</code> — ₹${h.price}\n🔑 <code>${h.key}</code>`).join("\n\n"));
  });

  // ---------- ADMIN INLINE ACTIONS ----------
  bot.action("admin_set_welcome", async (ctx) => { await ctx.answerCbQuery(); await promptSetWelcome(ctx); });
  bot.action("admin_check_rexoapi", async (ctx) => { await ctx.answerCbQuery("Checking..."); await sendRexoApiStatus(ctx); });
  bot.action("admin_view_resellers", async (ctx) => { await ctx.answerCbQuery(); await sendTeamList(ctx); });
  bot.action("admin_stats", async (ctx) => { await ctx.answerCbQuery(); if (isAdmin(ctx.from.id)) await ctx.replyWithHTML(buildStatsReportText()); });
  bot.action("admin_total_deposits", async (ctx) => { await ctx.answerCbQuery(); if (isAdmin(ctx.from.id)) await ctx.replyWithHTML(buildTotalDepositsText()); });
  bot.action("admin_top_buyers", async (ctx) => { await ctx.answerCbQuery(); if (isAdmin(ctx.from.id)) await ctx.replyWithHTML(buildTopBuyersText()); });
  bot.action("admin_toggle_topbtn", async (ctx) => {
    if (!isAdmin(ctx.from.id)) return;
    const next = !Boolean(getProp("show_top_buyers_btn", false));
    setProp("show_top_buyers_btn", next);
    await ctx.answerCbQuery(next ? "TopBtn ON" : "TopBtn OFF");
    await ctx.replyWithHTML(next ? "✅ Top Buyers button ON" : "🚫 Top Buyers button OFF");
  });
  bot.action("admin_backup_db", async (ctx) => { await ctx.answerCbQuery(); if (isAdmin(ctx.from.id)) await sendBackupJson(ctx); });
  bot.action("admin_toggle_maint", async (ctx) => {
    if (!isAdmin(ctx.from.id)) return;
    const next = !Boolean(getProp("maintenance_mode", false));
    setProp("maintenance_mode", next);
    await ctx.answerCbQuery(next ? "Maint ON" : "Maint OFF");
    await ctx.replyWithHTML(next ? "🛠 Maintenance ON" : "🟢 Maintenance OFF");
  });
  bot.action("admin_view_coupons", async (ctx) => {
    await ctx.answerCbQuery();
    if (!isAdmin(ctx.from.id)) return;
    const coupons = getProp("coupons", {}) || {};
    const keys = Object.keys(coupons);
    await ctx.replyWithHTML(keys.length ? keys.map((k) => `• <code>${k}</code> (${coupons[k].value} ${coupons[k].type})`).join("\n") : "🎟 Koi coupon nahi hai.");
  });
  bot.action("admin_fake_keys_add", async (ctx) => { await ctx.answerCbQuery(); if (isAdmin(ctx.from.id)) await ctx.replyWithHTML(`🧪 Added <b>${applyFakeKeys("all", "all", [], false)}</b> fake keys!`); });
  bot.action("admin_fake_keys_rem", async (ctx) => { await ctx.answerCbQuery(); if (isAdmin(ctx.from.id)) await ctx.replyWithHTML(`🧹 Removed <b>${applyFakeKeys("all", "all", [], true)}</b> fake keys!`); });
  bot.action("admin_fake_price_add", async (ctx) => { await ctx.answerCbQuery(); if (isAdmin(ctx.from.id)) { const r = applyFakePrice("all"); await ctx.replyWithHTML(`💲 Fake prices updated: <b>${r.updated}</b> (Skipped: ${r.skipped})`); } });
  bot.action("admin_fake_price_reset", async (ctx) => { await ctx.answerCbQuery(); if (isAdmin(ctx.from.id)) { const r = resetFakePrice("all"); await ctx.replyWithHTML(r.empty ? "ℹ️ No fake prices." : `🧹 Reset <b>${r.removed}</b> fake prices.`); } });

  const simpleAction = (cb, action, msg) => bot.action(cb, async (ctx) => {
    await ctx.answerCbQuery();
    if (!isAdmin(ctx.from.id)) return;
    setUserState(ctx.from.id, { action });
    await ctx.replyWithHTML(msg);
  });
  simpleAction("admin_add_coupon", "admin_add_coupon_input", "🎟 Send: <code>CODE VAL flat/percent/bonus MAX DAYS</code>");
  simpleAction("admin_add_reseller", "add_reseller_ids", "➕ Send User IDs (space separated):");
  simpleAction("admin_rem_reseller", "rem_reseller", "🚫 Send Reseller User ID:");
  simpleAction("admin_add_balance", "admin_add_bal_input", "➕ Send: <code>USERID AMOUNT</code>");
  simpleAction("admin_rem_balance", "admin_rem_bal_input", "➖ Send: <code>USERID AMOUNT</code>");
  simpleAction("admin_set_famapi", "set_fam_api", "🔑 Send <code>FG_API_KEY</code>:");
  simpleAction("admin_set_log", "set_log_channel", "📢 Send Private Log Channel ID:");
  simpleAction("admin_set_user_log", "set_user_log_channel", "📣 Send Public User Log Channel ID:");
  simpleAction("admin_broadcast", "broadcast", "📢 Send broadcast message (HTML):");
  simpleAction("admin_msg_one", "msg_single_user_id", "🆔 Send target User ID:");

  // ---------- UNIFIED TEXT HANDLER ----------
  bot.on("text", async (ctx) => {
    const uid = String(ctx.from.id);
    const state = getUserState(uid);
    if (!state) return;
    const txt = ctx.message.text.trim();

    if (state.action === "redeem_coupon_input") { clearUserState(uid); return handleRedeemCoupon(ctx, txt); }
    if (state.action === "checkout_coupon_input") {
      if (txt.toLowerCase() === "cancel") { state.action = state.prevAction || "final_confirm_buy"; setUserState(uid, state); return sendFinalInvoicePrompt(ctx, state); }
      const check = validateCoupon(txt, uid);
      if (!check.ok) return ctx.replyWithHTML(`❌ ${check.error}`);
      state.coupon = check.coupon;
      return sendFinalInvoicePrompt(ctx, state);
    }
    if (state.action === "awaiting_deposit_amount") {
      const amount = parseFloat(txt);
      return (!isNaN(amount) && amount >= 1) ? startFamGatewayOrder(ctx, amount) : ctx.reply("❌ Valid amount dein (min ₹1).");
    }
    if (state.action === "user_yes_no" && (txt === "✅ Yes" || txt === "Yes")) return sendFinalInvoicePrompt(ctx, state);
    if (state.action === "reseller_select_qty") {
      const qty = txt.includes("All Stock") ? state.stockCount : Number((txt.match(/^(\d+)/) || [])[1]);
      if (!qty || qty <= 0 || qty > state.stockCount) return ctx.reply("⚠️ Valid quantity select karein.");
      state.qty = qty;
      return sendFinalInvoicePrompt(ctx, state);
    }
    if (state.action === "final_confirm_buy" && txt.includes("Confirm")) return completePurchase(ctx, state.key, state.qty, state.coupon || null);

    if (!isAdmin(ctx.from.id)) return;

    if (state.action === "set_rexo_bonus_grid") {
      const newMap = {};
      for (const line of txt.split("\n")) {
        if (!line.includes("=")) continue;
        const [kRaw, vRaw] = line.split("=");
        const k = Number(kRaw.trim());
        const vStr = (vRaw || "").trim();
        if (isNaN(k) || vStr.toUpperCase() === "XX" || vStr === "") continue;
        const v = Number(vStr);
        if (!isNaN(v) && v > 0) newMap[String(k)] = v;
      }
      if (Object.keys(newMap).length === 0) return ctx.reply("❌ Valid mapping nahi mili (e.g. 1=2).");
      setProp("rexo_bonus_map", newMap);
      setProp("rexo_bonus_active", true);
      clearUserState(uid);
      return ctx.replyWithHTML(
        `✅ <b>Rexo Carrom Bonus Days ACTIVATED!</b>\n\n` +
          Object.entries(newMap).map(([k, v]) => `• <b>${k}d</b> ➜ API <b>${v}d</b>`).join("\n") +
          `\n\nAuto-expire set karne ke liye:\n<code>/schedulerexobonus YYYY-MM-DD HH:MM</code>`
      );
    }

    if (state.action === "set_rexo_api") { setProp("REXO_API_KEY", txt); clearUserState(uid); return sendRexoApiStatus(ctx); }
    if (state.action === "admin_add_coupon_input") {
      const parts = txt.split(/\s+/);
      if (parts.length < 2) return ctx.reply("Format: CODE VAL flat/percent/bonus MAX DAYS");
      const code = parts[0].toUpperCase(), val = Number(parts[1]), type = (parts[2] || "bonus").toLowerCase();
      const coupons = getProp("coupons", {}) || {};
      coupons[code] = { code, value: val, type, max_uses: Number(parts[3] || 0), expires_at: parseCouponExpiry(parts[4] || "0"), used_by: [] };
      setProp("coupons", coupons);
      clearUserState(uid);
      return ctx.replyWithHTML(`✅ Coupon <code>${code}</code> created!`);
    }
    if (state.action === "add_reseller_ids") return startAddResellerFlow(ctx, txt.split(/\s+/).map(String).filter(Boolean));
    if (state.action === "admin_add_bal_input" || state.action === "admin_rem_bal_input") {
      const [targetId, amtStr] = txt.split(/\s+/);
      const amt = Number(amtStr);
      if (!targetId || isNaN(amt) || amt <= 0) return ctx.reply("Format: USERID AMOUNT");
      const isAdd = state.action === "admin_add_bal_input";
      const next = isAdd ? getBalance(targetId) + amt : Math.max(0, getBalance(targetId) - amt);
      setBalance(targetId, next);
      if (isAdd) recordUserDepositStats(targetId, amt);
      clearUserState(uid);
      return ctx.replyWithHTML(`✅ Balance updated for <code>${targetId}</code>: ₹${next}`);
    }
    if (state.action === "msg_single_user_id") { setUserState(uid, { action: "msg_single_user_text", targetId: txt.split(/\s+/)[0] }); return ctx.reply("✉️ Send message:"); }
    if (state.action === "msg_single_user_text") {
      clearUserState(uid);
      await bot.telegram.sendMessage(state.targetId, txt, { parse_mode: "HTML" }).catch(() => {});
      return ctx.reply("✅ Message sent.");
    }
    if (state.action === "upload_engine_file") { setProp(`engine_file_${state.eng}`, { type: "link", url: txt, file_name: "Link" }); clearUserState(uid); return ctx.reply("✅ Link saved!"); }
    if (state.action === "set_welcome_msg") { setProp("custom_welcome_msg", txt); clearUserState(uid); return ctx.reply("✅ Welcome message saved!"); }
    if (state.action === "set_fam_api") { setProp("FG_API_KEY", txt); clearUserState(uid); return ctx.reply("✅ FG_API_KEY saved!"); }
    if (state.action === "set_log_channel") { setProp("log_channel", txt); clearUserState(uid); return ctx.reply("✅ Log channel saved!"); }
    if (state.action === "set_user_log_channel") { setProp("user_log_channel", txt); clearUserState(uid); return ctx.reply("✅ User log channel saved!"); }
    if (state.action === "userPriceGridInput") {
      let count = 0;
      for (const line of txt.split("\n")) {
        if (!line.includes("=")) continue;
        const [k, v] = line.split("=");
        if (v.trim().toUpperCase() === "XX" || v.trim() === "") continue;
        const num = Number(v.trim());
        if (!isNaN(num) && num >= 0) { setProp(`${k.trim().toLowerCase()}_price`, num); count++; }
      }
      clearUserState(uid);
      return ctx.reply(`✅ Updated ${count} user prices.`);
    }
    if (state.action === "resellerGridInput") {
      const ids = getProp("reseller_add_targets", []) || [];
      const parsed = {};
      for (const line of txt.split("\n")) {
        if (!line.includes("=")) continue;
        const [k, v] = line.split("=");
        if (v.trim().toUpperCase() === "XX") continue;
        const num = Number(v.trim());
        if (!isNaN(num)) parsed[k.trim().toLowerCase()] = num;
      }
      for (const rId of ids) {
        const old = getProp(`${rId}_grid`, {}) || {};
        Object.assign(old, parsed);
        setProp(`${rId}_grid`, old);
      }
      setProp("reseller_add_targets", []);
      clearUserState(uid);
      return ctx.reply(`✅ Reseller prices updated for ${ids.length} reseller(s).`);
    }
    if (state.action === "upload_stock_keys") {
      const newKeys = txt.split("\n").map((l) => l.trim()).filter(Boolean);
      const existing = getStockArr(state.targetKey, true);
      setProp(`${state.targetKey}_stock`, existing.concat(newKeys));
      clearUserState(uid);
      return ctx.replyWithHTML(`✅ Added <b>${newKeys.length}</b> keys to <code>${state.targetKey}</code>.`);
    }
    if (state.action === "rem_reseller") {
      setProp("team_list", (getProp("team_list", []) || []).map(String).filter((i) => i !== txt));
      clearUserState(uid);
      return ctx.reply(`🟢 Removed reseller ${txt}.`);
    }
    if (state.action === "broadcast") {
      let sent = 0;
      for (const id of (getProp("user_list", []) || [])) {
        try { await bot.telegram.sendMessage(id, txt, { parse_mode: "HTML" }); sent++; } catch (e) {}
      }
      clearUserState(uid);
      return ctx.reply(`📢 Broadcast sent to ${sent} users.`);
    }
  });

  // ---------- AUTO CHECK: BONUS EXPIRY & DAILY REPORT ----------
  setInterval(async () => {
    if (checkAndExpireRexoBonus()) {
      await notifyAdminAndLog("⏰ <b>REXO CARROM BONUS EXPIRED!</b>\nScheduled time poora ho gaya — API ab normal days par wapas aa gayi hai.");
    }
    const now = new Date();
    const timeStr = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit", hour12: false }).format(now);
    const todayKey = getISTDateKey(now);
    if (timeStr === "23:55" && getProp(`daily_report_sent_${botKey}`) !== todayKey) {
      setProp(`daily_report_sent_${botKey}`, todayKey);
      await notifyAdminAndLog(`🌙 <b>AUTO DAILY NIGHT REPORT</b>\n\n` + buildStatsReportText());
    }
  }, 45 * 1000);

  activeBots.push({ bot, botKey, token });
  return bot;
}

// ---------- AUTO-START ----------
const PORT = process.env.PORT || 3000;
http.createServer((req, res) => {
  res.writeHead(200, { "Content-Type": "text/plain" });
  res.end(`${STORE_NAME} Bot (${BOT_TOKENS.length}) running!`);
}).listen(PORT, () => console.log(`HTTP listening on port ${PORT}`));

initDB()
  .then(async () => {
    for (const token of BOT_TOKENS) {
      const botKey = token.split(":")[0] || "default";
      const instance = setupBotInstance(token, botKey);
      await instance.telegram.deleteWebhook({ drop_pending_updates: true });
      await new Promise((r) => setTimeout(r, 1000));
      await instance.launch();
      console.log(`🚀 [${botKey}] ${STORE_NAME} Bot started!`);
      if (MAIN_ADMIN_ID) {
        checkPremiumEmojiSupport(instance.telegram, botKey, MAIN_ADMIN_ID).catch(() => {});
        setInterval(() => checkPremiumEmojiSupport(instance.telegram, botKey, MAIN_ADMIN_ID).catch(() => {}), 6 * 60 * 60 * 1000);
      }
    }
  })
  .catch((err) => {
    console.error("Startup error:", err);
    process.exit(1);
  });

process.once("SIGINT", () => activeBots.forEach(({ bot }) => bot.stop("SIGINT")));
process.once("SIGTERM", () => activeBots.forEach(({ bot }) => bot.stop("SIGTERM")));
