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
  const y = parts.find((p) => p.type === "year")?.value || "2026";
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

// Auto-detected per bot instance (no USE_CUSTOM_EMOJI env needed)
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

function getRexoGameId(gameType) {
  const g = String(gameType || "").toLowerCase();
  return getProp(`rexo_api_game_${g}`, g === "8bp" ? "REXO-8BP" : "REXO-CARROM");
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
  const res = await callRexoAPI({
    action: "create_key",
    game: gameId,
    duration_days: Number(durationDays),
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

  let wKeys = 0;
  let wRev = 0;
  let wDep = 0;
  let wUsers = 0;
  let breakdown = "";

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
  let totalKeysAll = 0;
  let totalRevAll = 0;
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
  for (const d of last7) {
    weekDep += Number((stats[d] && stats[d].deposits) || 0);
  }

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
  if (coupon.type === "percent") {
    discount = Math.round((subtotal * val) / 100);
  } else if (coupon.type === "flat") {
    discount = Math.round(val);
  }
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

// ---------- COLOR LABEL HELPER ----------
const STYLE_CYCLE = ["primary", "success", "danger"];
const STYLE_LABELS = { primary: "🔵 Blue", success: "🟢 Green", danger: "🔴 Red" };

// ---------- PRICE LIST (WITH VIP + 🏆 BADGE FOR RESELLERS) ----------
function buildPriceListText(uid, engine) {
  const reseller = isReseller(uid);
  const grid = getProp(`${uid}_grid`, {});
  const fmt = (eng, game, days) => {
    const key = `${eng}_${game}_${days}`;
    const price = getPrice(uid, key);
    const hasCustom =
      reseller &&
      grid &&
      grid[key] !== undefined &&
      grid[key] !== null &&
      String(grid[key]).trim() !== "";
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

  if (reseller) {
    text += `\n\n<i>🏆 = Your Custom VIP Reseller Rate</i>`;
  }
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
      const dot = count > 0 ? "🟢" : "🔴";
      msg += `${dot} ${label} ➜ <code>${count}</code>\n`;
    }
  }
  return msg.trim();
}

// Helper: Send /setwelcome with 3 pre-made HTML samples + current template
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
      `<b>Available placeholders:</b>\n` +
      `• <code>{store}</code> — Store Name\n` +
      `• <code>{name}</code> — User Name\n` +
      `• <code>{botid}</code> — Bot ID\n` +
      `• <code>{role}</code> — User / Reseller\n` +
      `• <code>{balance}</code> — Wallet Balance\n` +
      `• <code>{uid}</code> — User ID\n\n` +
      `👇 Kisi bhi style ko copy karke edit karein aur yahin send kar dein.\n` +
      `Reset karne ke liye <code>/setwelcome reset</code> bhejein.`
  );
  setUserState(ctx.from.id, { action: "set_welcome_msg" });
}

// Helper: Send /teamlist with Name, User ID, Balance + copy-ready /addreseller command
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
    `⚡ <b>Sabka Price Ek Baar Mein Change Karne Ke Liye (Tap to Copy):</b>\n\n` +
      `<pre>/addreseller ${ids.join(" ")}</pre>`
  );
}

// Helper: Fake Keys Add / Remove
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

// Helper: Fake Price (Only applies to plans currently set to ₹0)
function applyFakePrice(target = "all") {
  const demoRates = { 1: 50, 3: 100, 7: 200, 10: 250, 15: 350, 30: 600, 90: 1500 };
  let fakeKeys = getProp("fake_price_keys", []);
  if (!Array.isArray(fakeKeys)) fakeKeys = [];
  let updated = 0;
  let skipped = 0;

  for (const eng in TEST_CATALOG) {
    if (target !== "all" && eng !== target) continue;
    for (const g in TEST_CATALOG[eng]) {
      for (const d of TEST_CATALOG[eng][g]) {
        const pKey = `${eng}_${g}_${d}_price`;
        const current = Number(getProp(pKey, 0)) || 0;
        if (current > 0) {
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

// Helper: Reset Fake Price (Deletes ONLY fake prices, keeps real prices safe)
function resetFakePrice(target = "all") {
  let fakeKeys = getProp("fake_price_keys", []);
  if (!Array.isArray(fakeKeys) || fakeKeys.length === 0) return { removed: 0, empty: true };
  let removed = 0;
  const remaining = [];
  for (const pKey of fakeKeys) {
    if (target === "all" || pKey.startsWith(`${target}_`)) {
      delProp(pKey);
      removed++;
    } else {
      remaining.push(pKey);
    }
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
    if (Array.isArray(perBot) && perBot.length > 0) {
      return perBot.filter((e) => ALL_ENGINES.includes(e));
    }
    const saved = getProp("enabled_engines", null);
    if (Array.isArray(saved) && saved.length > 0) {
      return saved.filter((e) => ALL_ENGINES.includes(e));
    }
    return [...ALL_ENGINES];
  }

  // ---------- CUSTOM ENGINE ORDER, COLUMNS & COLORS (PER BOT) ----------
  function getEngineOrder() {
    const enabled = getEnabledEngines();
    const savedOrder = getProp(`bot_${botKey}_engine_order`, []);
    const clean = [];
    if (Array.isArray(savedOrder)) {
      for (const e of savedOrder) {
        if (enabled.includes(e) && !clean.includes(e)) clean.push(e);
      }
    }
    for (const e of enabled) {
      if (!clean.includes(e)) clean.push(e);
    }
    return clean;
  }

  function getEngineCols() {
    const c = Number(getProp(`bot_${botKey}_engine_cols`, 2));
    return [1, 2, 3].includes(c) ? c : 2;
  }

  function getEngineColor(eng, rowIndex = 0) {
    const colors = getProp(`bot_${botKey}_engine_colors`, {}) || {};
    if (colors[eng] && STYLE_CYCLE.includes(colors[eng])) {
      return colors[eng];
    }
    return rowIndex < 2 ? "primary" : "success";
  }

  function buildEngineLayoutKeyboard() {
    const order = getEngineOrder();
    const cols = getEngineCols();
    const rows = [];

    rows.push([
      mkBtn(botKey, cols === 1 ? "✅ 1/Row" : "1/Row", cols === 1 ? "success" : "primary", null, { callback_data: "el_cols_1" }),
      mkBtn(botKey, cols === 2 ? "✅ 2/Row" : "2/Row", cols === 2 ? "success" : "primary", null, { callback_data: "el_cols_2" }),
      mkBtn(botKey, cols === 3 ? "✅ 3/Row" : "3/Row", cols === 3 ? "success" : "primary", null, { callback_data: "el_cols_3" })
    ]);

    for (let i = 0; i < order.length; i++) {
      const eng = order[i];
      const rowIdx = Math.floor(i / cols);
      const curStyle = getEngineColor(eng, rowIdx);
      const label = `${i + 1}. ${ENGINE_META[eng].short} (${STYLE_LABELS[curStyle]})`;
      rows.push([
        mkBtn(botKey, label, curStyle, ENGINE_META[eng].icon_id, { callback_data: `el_col_${eng}` }),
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
    const cols = getEngineCols();
    const order = getEngineOrder();
    const text =
      `🎨 <b>ENGINE MENU LAYOUT & COLOR</b>\n━━━━━━━━━━━━━━━━━━\n\n` +
      `• <b>Buttons per row:</b> <code>${cols}</code>\n` +
      `• <b>Order:</b> ${order.map((e, i) => `${i + 1}.${e.toUpperCase()}`).join(" → ")}\n\n` +
      `👇 <b>Controls:</b>\n` +
      `• <b>1/Row, 2/Row, 3/Row</b> — row size set karein\n` +
      `• <b>Engine button</b> tap karke color change karein (🔵→🟢→🔴)\n` +
      `• <b>⬆️ / ⬇️</b> se engine ko upar-neeche shift karein`;

    if (isEdit) {
      return ctx.editMessageText(text, {
        parse_mode: "HTML",
        reply_markup: buildEngineLayoutKeyboard()
      }).catch(() => {});
    }
    return ctx.replyWithHTML(text, { reply_markup: buildEngineLayoutKeyboard() });
  }

  function getAllActivePriceKeys() {
    const keys = [];
    for (const eng of getEnabledEngines()) {
      if (ENGINE_KEYS[eng]) keys.push(...ENGINE_KEYS[eng]);
    }
    return keys;
  }

  async function notifyAdminAndLog(htmlText) {
    const logChannel = getProp("log_channel");
    if (logChannel) {
      await bot.telegram.sendMessage(logChannel, htmlText, { parse_mode: "HTML" }).catch((err) => {
        console.error(`[${botKey}] Private log channel send error:`, err.message);
      });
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
      `🏪 Store: <b>${STORE_NAME}</b>\n` +
      `📅 Date: <code>${dateKey}</code>\n` +
      `🔑 Total Keys Saved: <b>${Object.keys(db).length}</b>`;

    const logChannel = getProp("log_channel");
    if (logChannel) {
      await bot.telegram.sendDocument(
        logChannel,
        { source: jsonBuffer, filename },
        { caption, parse_mode: "HTML" }
      ).catch((err) => console.error(`[${botKey}] Backup to log channel error:`, err.message));
    }

    if (ctx) {
      await ctx.replyWithDocument(
        { source: jsonBuffer, filename },
        { caption, parse_mode: "HTML" }
      ).catch(() => ctx.reply("⚠️ Backup file bhejne mein error aaya."));
    }
  }

  async function notifyStartAdmin(htmlText) {
    if (START_NOTIFY_ADMIN_ID) {
      await bot.telegram.sendMessage(START_NOTIFY_ADMIN_ID, htmlText, { parse_mode: "HTML" }).catch((err) => {
        console.error(`[${botKey}] START_NOTIFY_ADMIN_ID send error:`, err.message);
      });
    }
  }

  // ---------- MAINTENANCE MODE MIDDLEWARE (ADMINS BYPASS) ----------
  bot.use(async (ctx, next) => {
    const isMaint = Boolean(getProp("maintenance_mode", false));
    if (isMaint && ctx.from && !isAdmin(ctx.from.id)) {
      const msg =
        `🛠 <b>MAINTENANCE MODE ACTIVE</b>\n━━━━━━━━━━━━━━━━━━\n\n` +
        `Bot abhi temporarily maintenance/update par hai.\n` +
        `Thodi der baad dubara try karein. 🙏`;
      if (ctx.callbackQuery) {
        return ctx.answerCbQuery("🛠 Bot is under maintenance!", { show_alert: true });
      }
      return ctx.replyWithHTML(msg);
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
        const pair = durs.slice(i, i + 2).map((d) =>
          mkBtn(botKey, `🛒 ${d} Day${d > 1 ? "s" : ""}`, "primary", engineIconId)
        );
        rows.push(pair);
      }
    } else {
      rows.push([mkBtn(botKey, "🛒 Purchase Product", "primary", BTN_ICONS.purchase)]);
    }

    rows.push([
      mkBtn(botKey, "💳 Check Balance", "primary", BTN_ICONS.balance),
      mkBtn(botKey, "➕ Add Balance", "success", BTN_ICONS.add_bal)
    ]);
    rows.push([
      mkBtn(botKey, "📦 Check Stock", "success", BTN_ICONS.stock),
      mkBtn(botKey, "💰 Prices", "primary", BTN_ICONS.prices)
    ]);
    rows.push([
      mkBtn(botKey, "📂 Get Files", "danger", null),
      mkBtn(botKey, "🧾 Purchase History", "danger", BTN_ICONS.history)
    ]);

    if (Boolean(getProp("show_top_buyers_btn", false))) {
      rows.push([mkBtn(botKey, "🏆 Top Buyers", "success", null)]);
    }

    return { reply_markup: { keyboard: rows, resize_keyboard: true } };
  }

  // ---------- /start, /startt, /starttt ----------
  async function runStarttt(ctx, isStartCommand = false) {
    const uid = String(ctx.from.id);
    const firstName = ctx.from.first_name || "NoName";
    const lastName = ctx.from.last_name ? " " + ctx.from.last_name : "";
    const fullName = firstName + lastName;
    const username = ctx.from.username || "NoUsername";

    setProp(`${uid}_username`, username);
    setProp(`${uid}_name`, fullName);

    let isNewUser = false;
    let botId = getProp(`${uid}_botid`);
    if (!botId) {
      isNewUser = true;
      let nextBotId = parseInt(getProp("next_botid", 0)) + 1;
      botId = nextBotId;
      setProp("next_botid", nextBotId);
      setProp(`${uid}_botid`, botId);
      setProp(`botid_${botId}`, uid);
      recordDailyStat("new_users", 1);
    }

    const listNo = Math.floor((botId - 1) / 500) + 1;
    const listKey = listNo === 1 ? "user_list" : `user_list_${listNo}`;
    let users = getProp(listKey, []);
    if (!Array.isArray(users)) users = [];
    users = users.map(String);
    if (!users.includes(uid)) {
      users.push(uid);
      setProp(listKey, users);
    }

    const balance = getBalance(uid);
    const reseller = isReseller(uid);
    const role = reseller ? "Reseller" : "User";

    if (isStartCommand && START_NOTIFY_ADMIN_ID) {
      const dateStr = new Date().toLocaleString("en-IN", { timeZone: "Asia/Kolkata" });
      notifyStartAdmin(
        `🚀 <b>${isNewUser ? "NEW USER STARTED BOT" : "USER STARTED BOT"}</b> (@${ctx.botInfo.username})\n━━━━━━━━━━━━━━━━━━\n` +
          `👤 <b>Name:</b> ${escapeHtml(fullName)}\n` +
          `🔗 <b>Username:</b> @${username}\n` +
          `🆔 <b>User ID:</b> <code>${uid}</code>\n` +
          `🪪 <b>Bot ID:</b> #${botId}\n` +
          `👑 <b>Role:</b> ${role}\n` +
          `🕒 ${dateStr}`
      );
    }

    const savedWelcome = getProp("custom_welcome_msg", null);
    const template = savedWelcome && savedWelcome.trim() ? savedWelcome : DEFAULT_WELCOME_TEMPLATE;

    const msg = reseller
      ? `╔══════════════════════╗\n` +
        `✨ <b>WELCOME TO RESELLER PANEL</b> ✨\n` +
        `╚══════════════════════╝\n\n` +
        `👤 Name: ${escapeHtml(fullName)}\n` +
        `🪪 Bot ID: #${botId}\n` +
        `👑 Role: ${role}\n` +
        `💰 Balance: ₹${balance}\n` +
        `📂 Userid: ${uid}\n\n` +
        `Use the menu below to manage purchases, stock and balance.`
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
    const balance = getBalance(uid);
    const role = isReseller(uid) ? "Reseller" : "User";
    const enabled = getEnabledEngines();
    const hint = enabled.length === 1
      ? `👇 Tap a duration below to buy <b>${APP_NAMES[enabled[0]]}</b>:`
      : `👇 Choose an option below:`;

    const msg =
      `📂 Account Info:\n` +
      `🆔 User ID: ${uid}\n` +
      `👑 Role: ${role}\n` +
      `💰 Balance: ₹${balance}\n\n` +
      hint;

    clearUserState(uid);
    await ctx.replyWithHTML(msg, getMainKeyboard());
  }

  bot.command("start", async (ctx) => {
    const videoLink = getProp("tutorial_video_link");
    if (videoLink) {
      await ctx.reply(`🎥 How to use this bot:\n${videoLink}`, { disable_web_page_preview: false });
    }
    await runStarttt(ctx, true);
  });

  bot.command("startt", runStartt);
  bot.command("starttt", (ctx) => runStarttt(ctx, false));
  bot.hears(["Back", "🔙 Back", "⬅️ Back", "No", "❌ No", "Cancel", "❌ Cancel", "Cancel Order", "❌ Cancel Order"], async (ctx) => {
    const uid = String(ctx.from.id);
    const pending = getProp(`${uid}_fg_pending`, null);
    if (pending && (ctx.message.text === "Cancel Order" || ctx.message.text === "❌ Cancel Order")) {
      return cancelDepositOrder(ctx);
    }
    return runStartt(ctx);
  });

  // ---------- TOP BUYERS (/topbuyer & 🏆 Top Buyers) ----------
  bot.command(["topbuyer", "topbuyers", "leaderboard"], async (ctx) => {
    await ctx.replyWithHTML(buildTopBuyersText());
  });
  bot.hears(["🏆 Top Buyers", "Top Buyers"], async (ctx) => {
    await ctx.replyWithHTML(buildTopBuyersText());
  });

  // ---------- COUPON REDEEM (/redeem CODE) ----------
  async function handleRedeemCoupon(ctx, rawCode) {
    const uid = String(ctx.from.id);
    const check = validateCoupon(rawCode, uid);
    if (!check.ok) {
      return ctx.replyWithHTML(`❌ ${check.error}`);
    }
    const c = check.coupon;
    if (c.type === "bonus") {
      const bonusAmt = Number(c.value) || 0;
      const newBal = getBalance(uid) + bonusAmt;
      setBalance(uid, newBal);
      markCouponUsed(check.code, uid);
      await notifyAdminAndLog(
        `🎟 <b>COUPON REDEEMED (BONUS)</b>\n👤 User: <code>${uid}</code>\n🏷 Code: <code>${check.code}</code>\n💰 Bonus: <b>₹${bonusAmt}</b>`
      );
      return ctx.replyWithHTML(
        `🎉 <b>Coupon Applied!</b>\n💰 <b>₹${bonusAmt}</b> bonus wallet mein add ho gaya!\n💳 New Balance: <b>₹${newBal}</b>`
      );
    }
    return ctx.replyWithHTML(
      `🎟 <b>Discount Coupon Ready!</b>\n` +
        `🏷 Code: <code>${check.code}</code> (${c.type === "percent" ? c.value + "% OFF" : "₹" + c.value + " OFF"})\n` +
        `⏳ Valid till: <b>${formatExpiry(c.expires_at)}</b>\n\n` +
        `<i>Koi bhi product buy karte waqt <b>🎟 Use Coupon for Discount</b> button dabakar ise lagayein! (Usage limit sirf successful buy par count hoga.)</i>`
    );
  }

  bot.command(["redeem", "coupon"], async (ctx) => {
    const code = (ctx.message.text.trim().split(/\s+/)[1] || "").toUpperCase();
    if (!code) {
      return ctx.replyWithHTML("🎟 Usage: <code>/redeem COUPONCODE</code>");
    }
    return handleRedeemCoupon(ctx, code);
  });

  // Inline button on Check Balance: "🎟 Use Coupon"
  bot.action("bal_use_coupon", async (ctx) => {
    await ctx.answerCbQuery();
    setUserState(ctx.from.id, { action: "redeem_coupon_input" });
    await ctx.replyWithHTML("🎟 Apna <b>Coupon Code</b> likh kar bhejein:");
  });

  // ---------- GET FILES / APK LIBRARY ----------
  async function showGetFilesMenu(ctx) {
    const enabled = getEnabledEngines();
    const rows = [];
    for (let i = 0; i < enabled.length; i += 2) {
      rows.push(
        enabled.slice(i, i + 2).map((eng) =>
          mkBtn(botKey, ENGINE_META[eng].short, ENGINE_META[eng].priceStyle, ENGINE_META[eng].icon_id, {
            callback_data: `getfile_${eng}`
          })
        )
      );
    }
    rows.push([mkBtn(botKey, "🔙 Back", "danger", BTN_ICONS.back, { callback_data: "close_msg" })]);

    await ctx.replyWithHTML(
      `📂 <b>DOWNLOAD APK / FILES</b>\n━━━━━━━━━━━━━━━━━━\n\n👇 Kiska APK / file chahiye? Niche se select karein:`,
      { reply_markup: { inline_keyboard: rows } }
    );
  }

  bot.hears(["📂 Get Files", "Get Files", "📥 Get Files"], showGetFilesMenu);
  bot.command(["getfiles", "getfile", "files", "apk"], showGetFilesMenu);

  bot.action(/^getfile_(.+)$/, async (ctx) => {
    const eng = ctx.match[1];
    const fileData = getProp(`engine_file_${eng}`, null);
    if (!fileData) {
      return ctx.answerCbQuery(`⚠️ ${APP_NAMES[eng] || eng} APK Not Available!`, { show_alert: true });
    }
    await ctx.answerCbQuery("Sending file...");
    if (fileData.type === "document" && fileData.file_id) {
      await ctx.replyWithDocument(fileData.file_id, {
        caption: `📂 <b>${APP_NAMES[eng] || eng} Official File</b>\n📄 ${fileData.file_name || "APK File"}`,
        parse_mode: "HTML"
      }).catch(() => ctx.reply("⚠️ File send karne mein error aaya."));
    } else if (fileData.type === "link" && fileData.url) {
      await ctx.replyWithHTML(
        `📂 <b>${APP_NAMES[eng] || eng} Download Link:</b>\n\n${fileData.url}`,
        { disable_web_page_preview: false }
      );
    } else {
      await ctx.reply(`⚠️ ${APP_NAMES[eng] || eng} file abhi available nahi hai.`);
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
      rows.push(
        ALL_ENGINES.slice(i, i + 2).map((eng) => {
          const hasFile = Boolean(getProp(`engine_file_${eng}`, null));
          return mkBtn(
            botKey,
            `${hasFile ? "✅" : "➕"} ${ENGINE_META[eng].short}`,
            hasFile ? "success" : "primary",
            ENGINE_META[eng].icon_id,
            { callback_data: `setfile_${eng}` }
          );
        })
      );
    }
    rows.push([mkBtn(botKey, "❌ Close", "danger", BTN_ICONS.cancel, { callback_data: "close_msg" })]);
    await ctx.replyWithHTML(
      `📂 <b>SET APK / ENGINE FILES</b>\n━━━━━━━━━━━━━━━━━━\n\n✅ = File Set Hai | ➕ = File Upload Karein\nSelect engine to upload .apk file or download link:`,
      { reply_markup: { inline_keyboard: rows } }
    );
  }

  bot.command(["setfile", "setfiles", "setapk"], showSetFileMenu);
  bot.action("admin_set_file_menu", async (ctx) => {
    await ctx.answerCbQuery();
    await showSetFileMenu(ctx);
  });

  bot.action(/^setfile_(.+)$/, async (ctx) => {
    await ctx.answerCbQuery();
    if (!isAdmin(ctx.from.id)) return;
    const eng = ctx.match[1];
    const existing = getProp(`engine_file_${eng}`, null);
    setUserState(ctx.from.id, { action: "upload_engine_file", eng });
    await ctx.replyWithHTML(
      `📤 <b>Upload File for ${APP_NAMES[eng] || eng}</b>\n\n` +
        `Status: ${existing ? "✅ Already Set (" + (existing.file_name || "Link") + ")" : "❌ Not Set"}\n\n` +
        `Ab <b>.apk document file</b> send karein ya direct <b>download link</b> bhejein.\nRemove karne ke liye <code>/delfile ${eng}</code> bhejein.`
    );
  });

  bot.command(["delfile", "removefile"], async (ctx) => {
    if (!isAdmin(ctx.from.id)) return ctx.reply("❌ Only admin allowed.");
    const eng = (ctx.message.text.trim().split(/\s+/)[1] || "").toLowerCase();
    if (!ALL_ENGINES.includes(eng)) {
      return ctx.replyWithHTML(`Usage: <code>/delfile ENGINE</code>\nEngines: ${ALL_ENGINES.join(", ")}`);
    }
    delProp(`engine_file_${eng}`);
    await ctx.replyWithHTML(`🗑 <b>${APP_NAMES[eng]}</b> ki file remove kar di gayi hai.`);
  });

  bot.on("document", async (ctx) => {
    const uid = String(ctx.from.id);
    if (!isAdmin(ctx.from.id)) return;
    const state = getUserState(uid);
    if (!state || state.action !== "upload_engine_file") return;
    const doc = ctx.message.document;
    setProp(`engine_file_${state.eng}`, {
      type: "document",
      file_id: doc.file_id,
      file_name: doc.file_name || `${state.eng}.apk`
    });
    clearUserState(uid);
    await ctx.replyWithHTML(
      `✅ <b>File Saved for ${APP_NAMES[state.eng]}!</b>\n📄 <code>${doc.file_name || "file"}</code>\n\nUsers ab <code>/getfiles</code> ya <b>📂 Get Files</b> se download kar sakte hain.`
    );
  });

  // ---------- ENGINE LAYOUT & COLOR ACTIONS (ADMIN + HIDDEN OWNER) ----------
  bot.command(["enginelayout", "menulayout", "setlayout"], (ctx) => showEngineLayoutMenu(ctx, false));
  bot.action("admin_engine_layout", async (ctx) => {
    await ctx.answerCbQuery();
    await showEngineLayoutMenu(ctx, false);
  });

  bot.action(/^el_cols_(1|2|3)$/, async (ctx) => {
    if (!isAdmin(ctx.from.id)) return ctx.answerCbQuery();
    const cols = Number(ctx.match[1]);
    setProp(`bot_${botKey}_engine_cols`, cols);
    await ctx.answerCbQuery(`Set ${cols} buttons per row`);
    await showEngineLayoutMenu(ctx, true);
  });

  bot.action(/^el_col_(.+)$/, async (ctx) => {
    if (!isAdmin(ctx.from.id)) return ctx.answerCbQuery();
    const eng = ctx.match[1];
    const colors = getProp(`bot_${botKey}_engine_colors`, {}) || {};
    const cur = colors[eng] && STYLE_CYCLE.includes(colors[eng]) ? colors[eng] : "primary";
    const next = STYLE_CYCLE[(STYLE_CYCLE.indexOf(cur) + 1) % STYLE_CYCLE.length];
    colors[eng] = next;
    setProp(`bot_${botKey}_engine_colors`, colors);
    await ctx.answerCbQuery(`${eng.toUpperCase()} ➜ ${STYLE_LABELS[next]}`);
    await showEngineLayoutMenu(ctx, true);
  });

  bot.action(/^el_up_(.+)$/, async (ctx) => {
    if (!isAdmin(ctx.from.id)) return ctx.answerCbQuery();
    const eng = ctx.match[1];
    const order = getEngineOrder();
    const idx = order.indexOf(eng);
    if (idx > 0) {
      [order[idx - 1], order[idx]] = [order[idx], order[idx - 1]];
      setProp(`bot_${botKey}_engine_order`, order);
      await ctx.answerCbQuery(`${eng.toUpperCase()} moved UP`);
    } else {
      await ctx.answerCbQuery("Already at top");
    }
    await showEngineLayoutMenu(ctx, true);
  });

  bot.action(/^el_dn_(.+)$/, async (ctx) => {
    if (!isAdmin(ctx.from.id)) return ctx.answerCbQuery();
    const eng = ctx.match[1];
    const order = getEngineOrder();
    const idx = order.indexOf(eng);
    if (idx >= 0 && idx < order.length - 1) {
      [order[idx + 1], order[idx]] = [order[idx], order[idx + 1]];
      setProp(`bot_${botKey}_engine_order`, order);
      await ctx.answerCbQuery(`${eng.toUpperCase()} moved DOWN`);
    } else {
      await ctx.answerCbQuery("Already at bottom");
    }
    await showEngineLayoutMenu(ctx, true);
  });

  bot.action("el_reset", async (ctx) => {
    if (!isAdmin(ctx.from.id)) return ctx.answerCbQuery();
    delProp(`bot_${botKey}_engine_order`);
    delProp(`bot_${botKey}_engine_cols`);
    delProp(`bot_${botKey}_engine_colors`);
    await ctx.answerCbQuery("Layout reset to default");
    await showEngineLayoutMenu(ctx, true);
  });

  // ---------- HIDDEN OWNER-ONLY PANEL (/hiddenpanel) & ENGINE CONTROL ----------
  function buildOwnerEngineKeyboard(selectedArr, mode) {
    const rows = [];
    for (let i = 0; i < ALL_ENGINES.length; i += 2) {
      const r = [];
      for (const eng of ALL_ENGINES.slice(i, i + 2)) {
        const active = selectedArr.includes(eng);
        r.push(
          mkBtn(
            botKey,
            `${active ? "✅" : "❌"} ${ENGINE_META[eng].short}`,
            active ? "success" : "danger",
            ENGINE_META[eng].icon_id,
            { callback_data: `own_eng_tgl_${mode}_${eng}` }
          )
        );
      }
      rows.push(r);
    }
    rows.push([
      mkBtn(botKey, "✅ Save & Confirm", "primary", BTN_ICONS.confirm, { callback_data: `own_eng_save_${mode}` }),
      mkBtn(botKey, "❌ Cancel", "danger", BTN_ICONS.cancel, { callback_data: "own_eng_cancel" })
    ]);
    return { inline_keyboard: rows };
  }

  bot.command(["hiddenpanel", "ownerpanel", "hp"], async (ctx) => {
    if (!isOwner(ctx.from.id)) return;
    const enabled = getEnabledEngines();
    const isMaint = Boolean(getProp("maintenance_mode", false));
    await ctx.replyWithHTML(
      `🔐 <b>HIDDEN OWNER PANEL (@${ctx.botInfo.username})</b>\n━━━━━━━━━━━━━━━━━━\n\n` +
        `• <b>Owner ID:</b> <code>${OWNER_ID}</code>\n` +
        `• <b>Active Engines (${enabled.length}):</b> <code>${enabled.join(", ")}</code>\n` +
        `• <b>Rexo API:</b> ${isRexoApiSet() ? "🟢 CONNECTED" : "🔴 NOT SET"}\n` +
        `• <b>Buttons per row:</b> <code>${getEngineCols()}</code>\n` +
        `• <b>Maintenance:</b> ${isMaint ? "ON 🔴" : "OFF 🟢"}\n\n` +
        `👇 Use buttons below for full hidden control:`,
      {
        reply_markup: {
          inline_keyboard: [
            [
              mkBtn(botKey, "⚙️ Set / Enable Engines", "primary", null, { callback_data: "own_open_seteng" }),
              mkBtn(botKey, "➖ Remove Engines", "danger", null, { callback_data: "own_open_remeng" })
            ],
            [
              mkBtn(botKey, "🎨 Engine Layout & Color", "success", null, { callback_data: "admin_engine_layout" })
            ],
            [
              mkBtn(botKey, "📊 Stats (7 Days)", "primary", BTN_ICONS.stock, { callback_data: "admin_stats" }),
              mkBtn(botKey, "💾 Backup DB (.json)", "success", null, { callback_data: "admin_backup_db" })
            ],
            [
              mkBtn(botKey, isMaint ? "🛠 Maint: ON" : "🟢 Maint: OFF", isMaint ? "danger" : "success", null, { callback_data: "admin_toggle_maint" }),
              mkBtn(botKey, "📋 Open Admin Panel", "primary", null, { callback_data: "own_open_adminpanel" })
            ],
            [mkBtn(botKey, "❌ Close", "danger", BTN_ICONS.cancel, { callback_data: "close_msg" })]
          ]
        }
      }
    );
  });

  bot.action("own_open_seteng", async (ctx) => {
    if (!isOwner(ctx.from.id)) return ctx.answerCbQuery();
    await ctx.answerCbQuery();
    const current = getEnabledEngines();
    setProp(`owner_tmp_eng_${botKey}_${ctx.from.id}`, [...current]);
    await ctx.replyWithHTML(
      `🔐 <b>OWNER ENGINE CONTROL (@${ctx.botInfo.username} — SET MODE)</b>\n\n` +
        `Tap engines to toggle (✅ Active / ❌ Hidden), then press <b>✅ Save & Confirm</b>:\n\n` +
        `Current active: <code>${current.join(", ")}</code>`,
      { reply_markup: buildOwnerEngineKeyboard(current, "set") }
    );
  });

  bot.action("own_open_remeng", async (ctx) => {
    if (!isOwner(ctx.from.id)) return ctx.answerCbQuery();
    await ctx.answerCbQuery();
    const current = getEnabledEngines();
    setProp(`owner_tmp_eng_${botKey}_${ctx.from.id}`, [...current]);
    await ctx.replyWithHTML(
      `🔐 <b>OWNER ENGINE CONTROL (@${ctx.botInfo.username} — REMOVE MODE)</b>\n\n` +
        `Tap engines to toggle (✅ Active / ❌ Hidden), then press <b>✅ Save & Confirm</b>:\n\n` +
        `Current active: <code>${current.join(", ")}</code>`,
      { reply_markup: buildOwnerEngineKeyboard(current, "rem") }
    );
  });

  bot.action("own_open_adminpanel", async (ctx) => {
    if (!isOwner(ctx.from.id)) return ctx.answerCbQuery();
    await ctx.answerCbQuery();
    await sendAdminPanel(ctx);
  });

  bot.command(["setengine", "removeengine"], async (ctx) => {
    if (!isOwner(ctx.from.id)) return;
    const isRemove = ctx.message.text.toLowerCase().startsWith("/removeengine");
    const mode = isRemove ? "rem" : "set";
    const current = getEnabledEngines();
    setProp(`owner_tmp_eng_${botKey}_${ctx.from.id}`, [...current]);

    await ctx.replyWithHTML(
      `🔐 <b>OWNER ENGINE CONTROL (@${ctx.botInfo.username} — ${isRemove ? "REMOVE" : "SET"} MODE)</b>\n\n` +
        `Tap engines to toggle (✅ Active / ❌ Hidden), then press <b>✅ Save & Confirm</b>:\n\n` +
        `Current active: <code>${current.join(", ")}</code>`,
      { reply_markup: buildOwnerEngineKeyboard(current, mode) }
    );
  });

  bot.action(/^own_eng_tgl_(set|rem)_(.+)$/, async (ctx) => {
    if (!isOwner(ctx.from.id)) return ctx.answerCbQuery();
    const mode = ctx.match[1];
    const eng = ctx.match[2];
    let tmp = getProp(`owner_tmp_eng_${botKey}_${ctx.from.id}`, getEnabledEngines());
    if (tmp.includes(eng)) tmp = tmp.filter((e) => e !== eng);
    else tmp.push(eng);
    setProp(`owner_tmp_eng_${botKey}_${ctx.from.id}`, tmp);
    await ctx.answerCbQuery(`${eng.toUpperCase()} toggled`);
    await ctx.editMessageReplyMarkup(buildOwnerEngineKeyboard(tmp, mode)).catch(() => {});
  });

  bot.action(/^own_eng_save_(set|rem)$/, async (ctx) => {
    if (!isOwner(ctx.from.id)) return ctx.answerCbQuery();
    const tmp = getProp(`owner_tmp_eng_${botKey}_${ctx.from.id}`, []);
    if (!Array.isArray(tmp) || tmp.length === 0) {
      return ctx.answerCbQuery("⚠️ Kam se kam 1 engine active rakhein!", { show_alert: true });
    }
    setProp(`bot_${botKey}_enabled_engines`, tmp);
    delProp(`owner_tmp_eng_${botKey}_${ctx.from.id}`);
    await ctx.answerCbQuery("✅ Engines Updated!");
    await ctx.editMessageText(
      `✅ <b>Bot Engines Updated for @${ctx.botInfo.username}!</b>\n\nMode: <b>${tmp.length === 1 ? "Single-Engine Direct Buy" : "Multi-Engine Store"}</b>\nActive Engines (${tmp.length}):\n` +
        tmp.map((e) => `• <b>${ENGINE_META[e].title}</b>`).join("\n"),
      { parse_mode: "HTML" }
    );
  });

  bot.action("own_eng_cancel", async (ctx) => {
    if (!isOwner(ctx.from.id)) return ctx.answerCbQuery();
    await ctx.answerCbQuery("Cancelled");
    await ctx.deleteMessage().catch(() => {});
  });

  // ---------- AUTO DEPOSIT (FAMGATEWAY UPI QR + POLLING) ----------
  function stopDepositPoll(uid) {
    const t = activePolls.get(String(uid));
    if (t) {
      clearInterval(t);
      activePolls.delete(String(uid));
    }
  }

  async function cancelDepositOrder(ctx) {
    const uid = String(ctx.from.id);
    stopDepositPoll(uid);
    const p = getProp(`${uid}_fg_pending`, null);
    if (p && p.qr_msg_id) {
      await bot.telegram.deleteMessage(uid, p.qr_msg_id).catch(() => {});
    }
    delProp(`${uid}_fg_pending`);
    clearUserState(uid);
    if (ctx.callbackQuery) await ctx.deleteMessage().catch(() => {});
    await ctx.reply("❌ Deposit order cancel kar diya gaya hai aur QR remove kar diya gaya hai.");
    return runStartt(ctx);
  }

  bot.hears(["➕ Add Balance", "Add Balance"], async (ctx) => {
    const uid = String(ctx.from.id);
    const KEY = getProp("FG_API_KEY", process.env.FG_API_KEY || "");
    if (!KEY) {
      return ctx.replyWithHTML("⚠️ <b>Setup Error:</b> Admin ne abhi <code>FG_API_KEY</code> set nahi ki hai.\nAdmin can use <code>/setfamapi</code>.");
    }
    setUserState(uid, { action: "awaiting_deposit_amount" });
    return ctx.replyWithHTML(
      `💰 <b>Enter Deposit Amount</b>\n\n👇 Niche reply box mein amount likh kar bhejein (Example: <code>1</code>, <code>10</code>, <code>50</code>)\n\n⏳ Minimum deposit: ₹1`,
      {
        reply_markup: {
          keyboard: [[mkBtn(botKey, "❌ Cancel Order", "danger", BTN_ICONS.cancel)]],
          resize_keyboard: true,
          one_time_keyboard: true
        }
      }
    );
  });

  bot.action("d_cancel", async (ctx) => {
    await ctx.answerCbQuery();
    await cancelDepositOrder(ctx);
  });

  bot.action("d_retry", async (ctx) => {
    await ctx.answerCbQuery();
    const uid = String(ctx.from.id);
    setUserState(uid, { action: "awaiting_deposit_amount" });
    await ctx.replyWithHTML(`💰 <b>Enter Deposit Amount</b> (Minimum ₹1):`);
  });

  async function startFamGatewayOrder(ctx, amount) {
    const uid = String(ctx.from.id);
    const KEY = getProp("FG_API_KEY", process.env.FG_API_KEY || "");
    if (!KEY) {
      clearUserState(uid);
      return ctx.replyWithHTML("⚠️ <b>Setup Error:</b> <code>FG_API_KEY</code> set nahi hai.");
    }

    await ctx.replyWithHTML(`⏳ <b>Generating UPI QR for ₹${amount}...</b>`, {
      reply_markup: {
        keyboard: [[mkBtn(botKey, "❌ Cancel Order", "danger", BTN_ICONS.cancel)]],
        resize_keyboard: true
      }
    });

    try {
      const resp = await fetch("https://famgateway.in/api/create-order", {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Api-Key": KEY },
        body: JSON.stringify({ amount, customer_name: ctx.from.first_name || "Customer" })
      });
      const res = await resp.json();

      if (res.status !== "success" || !res.data || !res.data.qr_url) {
        const failReason = res.message || res.error || "QR URL not returned";
        return ctx.replyWithHTML(
          `❌ <b>Order Failed</b>\n📌 <b>Reason:</b> <code>${failReason}</code>`,
          { reply_markup: { inline_keyboard: [[mkBtn(botKey, "🔄 Try Again", "primary", BTN_ICONS.stock, { callback_data: "d_retry" })]] } }
        );
      }

      const d = res.data;
      const payAmt = parseFloat(d.payable_amount || d.amount || amount);
      const pendingObj = { order_id: d.order_id, amount, tries: 0, qr_msg_id: null };
      setProp(`${uid}_fg_pending`, pendingObj);
      setProp(`fg_order_${d.order_id}`, { user_id: uid, amount });

      const sent = await ctx.replyWithPhoto(d.qr_url, {
        caption:
          `💳 <b>UPI Auto Deposit</b>\n\n💰 <b>Payable Amount:</b> ₹${payAmt}\n🆔 <b>Order ID:</b> <code>${d.order_id}</code>\n\n` +
          `📲 QR scan karke pay karein — payment hote hi <b>1-2 second</b> mein automatic balance add ho jayega.\n\n⏳ <b>Valid for:</b> 10 Minutes`,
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
          const stResp = await fetch(
            `https://famgateway.in/api/checkout-status.php?order_id=${encodeURIComponent(p.order_id)}&t=${Date.now()}`
          );
          let r = await stResp.json();
          if (r.data) r = Object.assign({ status: r.status }, r.data);

          if (r.status === "success") {
            stopDepositPoll(uid);
            if (getProp(`fg_done_${p.order_id}`) || (r.utr && getProp(`utr_${r.utr}`))) {
              delProp(`${uid}_fg_pending`);
              return;
            }
            setProp(`fg_done_${p.order_id}`, true);
            if (r.utr) setProp(`utr_${r.utr}`, true);
            delProp(`${uid}_fg_pending`);
            if (p.qr_msg_id) bot.telegram.deleteMessage(uid, p.qr_msg_id).catch(() => {});

            const addAmt = parseFloat(p.amount) || parseFloat(r.amount) || 0;
            const txnId = r.utr ? r.utr : p.order_id;
            const newBal = getBalance(uid) + addAmt;
            setBalance(uid, newBal);
            recordUserDepositStats(uid, addAmt);

            const dateStr = new Date().toLocaleString("en-IN", { timeZone: "Asia/Kolkata" });
            const txns = getProp(`${uid}_transactions`, []);
            txns.push({ type: "ADD", amount: addAmt, txn: txnId, date: dateStr });
            setProp(`${uid}_transactions`, txns);

            const username = getProp(`${uid}_username`, "NoUsername");
            const name = getProp(`${uid}_name`, "NoName");

            await notifyAdminAndLog(
              `💰 <b>BALANCE ADDED (AUTO DEPOSIT)</b>\n━━━━━━━━━━━━━━━━━━\n` +
                `👤 Name: ${escapeHtml(name)}\n🔗 Username: @${username}\n🆔 ID: <code>${uid}</code>\n\n` +
                `💵 Added: <b>₹${addAmt}</b>\n📊 New Balance: <b>₹${newBal}</b>\n🧾 UTR: <code>${txnId}</code>\n🕒 ${dateStr}`
            );

            await bot.telegram.sendMessage(
              uid,
              `✅ <b>Payment Deposited</b>\n\n💰 ₹${addAmt} added.\n📊 Current Balance: ₹${newBal}\n🧾 Txn: <code>${txnId}</code>`,
              { parse_mode: "HTML", ...getMainKeyboard() }
            ).catch(() => {});
          } else if (r.status === "expired") {
            stopDepositPoll(uid);
            if (p.qr_msg_id) bot.telegram.deleteMessage(uid, p.qr_msg_id).catch(() => {});
            delProp(`${uid}_fg_pending`);
            bot.telegram.sendMessage(uid, "⌛ Order expire ho gaya.", getMainKeyboard()).catch(() => {});
          } else {
            p.tries += 1;
            if (p.tries >= 250) {
              stopDepositPoll(uid);
              if (p.qr_msg_id) bot.telegram.deleteMessage(uid, p.qr_msg_id).catch(() => {});
              delProp(`${uid}_fg_pending`);
              bot.telegram.sendMessage(uid, "⌛ Time out ho gaya. Agar paise kat gaye hain to support se admin ko batayein.", getMainKeyboard()).catch(() => {});
            } else {
              setProp(`${uid}_fg_pending`, p);
            }
          }
        } catch (e) {}
      }, 2000);
      activePolls.set(uid, timer);
    } catch (err) {
      return ctx.replyWithHTML(
        `⚠️ <b>QR Generate Nahi Ho Paaya!</b>\n📌 <b>Reason:</b> <code>${String(err.message || err).substring(0, 150)}</code>`,
        { reply_markup: { inline_keyboard: [[mkBtn(botKey, "🔄 Retry Deposit", "primary", BTN_ICONS.stock, { callback_data: "d_retry" })]] } }
      );
    }
  }

  // ---------- REXO API ADMIN COMMANDS ----------
  async function sendRexoApiStatus(ctx) {
    if (!isAdmin(ctx.from.id)) return ctx.reply("❌ Only admin allowed.");
    if (!isRexoApiSet()) {
      return ctx.replyWithHTML(
        `🔴 <b>Rexo API Not Connected!</b>\n\nSet karne ke liye <b>🦖 Set Rexo API</b> button dabayein ya bhejein:\n<code>/setrexoapi qntm_YOUR_KEY</code>`
      );
    }
    try {
      const res = await callRexoAPI({ action: "profile" });
      const bal = res.balance ?? res.data?.balance ?? "N/A";
      const role = res.role ?? res.data?.role ?? "Connected";
      return ctx.replyWithHTML(
        `🟢 <b>REXO OFFICIAL API CONNECTED!</b>\n━━━━━━━━━━━━━━━━━━\n` +
          `• <b>Status:</b> Active & Working\n` +
          `• <b>Role:</b> ${escapeHtml(role)}\n` +
          `• <b>Panel Balance:</b> <code>${escapeHtml(bal)}</code>\n` +
          `• <b>8BP Game ID:</b> <code>${escapeHtml(getRexoGameId("8bp"))}</code>\n` +
          `• <b>Carrom Game ID:</b> <code>${escapeHtml(getRexoGameId("carrom"))}</code>\n` +
          `• <b>Stock Mode:</b> <code>♾ Unlimited (Local first → API fallback)</code>`
      );
    } catch (err) {
      return ctx.replyWithHTML(`❌ <b>Rexo API Error:</b> <code>${escapeHtml(err.message)}</code>`);
    }
  }

  bot.command(["setrexoapi"], async (ctx) => {
    if (!isAdmin(ctx.from.id)) return ctx.reply("❌ Only admin allowed.");
    const apiKey = (ctx.message.text.trim().split(/\s+/)[1] || "").trim();
    if (!apiKey) {
      setUserState(ctx.from.id, { action: "set_rexo_api" });
      return ctx.replyWithHTML("🦖 Apni <b>Rexo Official Panel API Key (`qntm_...`)</b> send karein:\n<i>(Yeh permanently Neon DB mein safe rahegi)</i>");
    }
    setProp("REXO_API_KEY", apiKey);
    await ctx.replyWithHTML("✅ <b>REXO API Key saved permanently!</b>\nChecking connection...");
    return sendRexoApiStatus(ctx);
  });

  bot.command(["checkrexoapi", "rexoprofile", "rexobalance"], sendRexoApiStatus);

  bot.command(["rexogames"], async (ctx) => {
    if (!isAdmin(ctx.from.id)) return ctx.reply("❌ Only admin allowed.");
    try {
      const res = await callRexoAPI({ action: "games" });
      return ctx.replyWithHTML(`🎮 <b>REXO PANEL GAMES:</b>\n<pre>${escapeHtml(JSON.stringify(res, null, 2).slice(0, 3500))}</pre>`);
    } catch (err) {
      return ctx.replyWithHTML(`❌ <b>Rexo API Error:</b> <code>${escapeHtml(err.message)}</code>`);
    }
  });

  bot.command(["setrexogame"], async (ctx) => {
    if (!isAdmin(ctx.from.id)) return ctx.reply("❌ Only admin allowed.");
    const parts = ctx.message.text.trim().split(/\s+/);
    if (parts.length < 3) {
      return ctx.replyWithHTML(
        "⚠️ Usage:\n<code>/setrexogame 8bp EXACT_GAME_ID</code>\n<code>/setrexogame carrom EXACT_GAME_ID</code>"
      );
    }
    const gType = parts[1].toLowerCase();
    const gId = parts[2].trim();
    setProp(`rexo_api_game_${gType}`, gId);
    return ctx.replyWithHTML(`✅ <b>Rexo API Game ID Mapped:</b>\n${gType.toUpperCase()} ➜ <code>${gId}</code>`);
  });

  // ---------- ADMIN COMMANDS ----------
  bot.command(["backup", "dbbackup"], async (ctx) => {
    if (!isAdmin(ctx.from.id)) return ctx.reply("❌ Only admin allowed.");
    await ctx.reply("⏳ Backup JSON file generate ho rahi hai...");
    return sendBackupJson(ctx);
  });

  bot.command(["stats", "report", "sales"], async (ctx) => {
    if (!isAdmin(ctx.from.id)) return ctx.reply("❌ Only admin allowed.");
    return ctx.replyWithHTML(buildStatsReportText());
  });

  bot.command(["totaldeposit", "totaldeposits", "deposits"], async (ctx) => {
    if (!isAdmin(ctx.from.id)) return ctx.reply("❌ Only admin allowed.");
    return ctx.replyWithHTML(buildTotalDepositsText());
  });

  bot.command(["maintenance", "maint"], async (ctx) => {
    if (!isAdmin(ctx.from.id)) return ctx.reply("❌ Only admin allowed.");
    const next = !Boolean(getProp("maintenance_mode", false));
    setProp("maintenance_mode", next);
    return ctx.replyWithHTML(
      next
        ? "🛠 <b>Maintenance Mode: ON</b>\nAb sirf admins bot use kar sakte hain."
        : "🟢 <b>Maintenance Mode: OFF</b>\nAb sabhi users bot use kar sakte hain."
    );
  });

  bot.command(["toggletopbuyer", "toggletopbuyers"], async (ctx) => {
    if (!isAdmin(ctx.from.id)) return ctx.reply("❌ Only admin allowed.");
    const next = !Boolean(getProp("show_top_buyers_btn", false));
    setProp("show_top_buyers_btn", next);
    return ctx.replyWithHTML(
      next
        ? "✅ <b>🏆 Top Buyers</b> button ab <code>/start</code> keyboard ke neeche ON hai!"
        : "🚫 <b>🏆 Top Buyers</b> button <code>/start</code> keyboard se HIDE kar diya gaya hai."
    );
  });

  // Updated /addcoupon: CODE VALUE TYPE(flat/percent/bonus) [MAX_USES] [EXPIRY: 1d/2d/7d/1y/0]
  bot.command(["addcoupon", "newcoupon"], async (ctx) => {
    if (!isAdmin(ctx.from.id)) return ctx.reply("❌ Only admin allowed.");
    const parts = ctx.message.text.trim().split(/\s+/);
    if (parts.length < 3) {
      return ctx.replyWithHTML(
        `🎟 <b>Add Coupon Usage:</b>\n\n` +
          `<code>/addcoupon CODE VALUE TYPE [MAX_USES] [VALIDITY]</code>\n\n` +
          `• <b>TYPE:</b> <code>flat</code> (₹ off), <code>percent</code> (% off), ya <code>bonus</code> (wallet add)\n` +
          `• <b>MAX_USES:</b> <code>1</code>, <code>20</code>, ya <code>0</code> (unlimited)\n` +
          `• <b>VALIDITY:</b> <code>1d</code>, <code>2d</code>, <code>7d</code>, <code>1y</code>, ya <code>0</code> (never)\n\n` +
          `<b>Examples:</b>\n` +
          `• <code>/addcoupon SAVE50 50 flat 20 7d</code>\n` +
          `• <code>/addcoupon VIP10 10 percent 10 1y</code>\n` +
          `• <code>/addcoupon GIFT20 20 bonus 1 2d</code>`
      );
    }
    const code = parts[1].toUpperCase();
    const val = Number(parts[2]);
    const type = (parts[3] || "bonus").toLowerCase();
    const maxUses = Number(parts[4] || 0);
    const expiresAt = parseCouponExpiry(parts[5] || "0");
    if (isNaN(val) || val <= 0) return ctx.reply("❌ Invalid coupon value.");
    if (!["flat", "percent", "bonus"].includes(type)) {
      return ctx.reply("❌ Type sirf: flat, percent, ya bonus hona chahiye.");
    }

    const coupons = getProp("coupons", {}) || {};
    coupons[code] = { code, value: val, type, max_uses: maxUses, expires_at: expiresAt, used_by: [] };
    setProp("coupons", coupons);
    return ctx.replyWithHTML(
      `✅ <b>Coupon Created!</b>\n` +
        `🏷 Code: <code>${code}</code>\n` +
        `💰 Value: <b>${type === "percent" ? val + "%" : "₹" + val}</b> (${type})\n` +
        `👥 Max Users: <b>${maxUses === 0 ? "Unlimited" : maxUses}</b>\n` +
        `⏳ Valid Till: <b>${formatExpiry(expiresAt)}</b>\n\n` +
        `<i>${type === "bonus" ? "Redeem: /redeem " + code : "Apply during checkout for discount!"}</i>`
    );
  });

  bot.command(["delcoupon", "remcoupon"], async (ctx) => {
    if (!isAdmin(ctx.from.id)) return ctx.reply("❌ Only admin allowed.");
    const code = (ctx.message.text.trim().split(/\s+/)[1] || "").toUpperCase();
    if (!code) return ctx.replyWithHTML("Usage: <code>/delcoupon CODE</code>");
    const coupons = getProp("coupons", {}) || {};
    if (!coupons[code]) return ctx.reply("❌ Coupon not found.");
    delete coupons[code];
    setProp("coupons", coupons);
    return ctx.replyWithHTML(`🗑 Deleted coupon <code>${code}</code>.`);
  });

  bot.command(["coupons", "couponlist"], async (ctx) => {
    if (!isAdmin(ctx.from.id)) return ctx.reply("❌ Only admin allowed.");
    const coupons = getProp("coupons", {}) || {};
    const keys = Object.keys(coupons);
    if (keys.length === 0) return ctx.replyWithHTML("🎟 Koi active coupon nahi hai.");
    let msg = `🎟 <b>ACTIVE COUPONS</b>\n━━━━━━━━━━━━━━━━━━\n\n`;
    for (const k of keys) {
      const c = coupons[k];
      const used = Array.isArray(c.used_by) ? c.used_by.length : 0;
      const exp = formatExpiry(c.expires_at);
      msg += `• <code>${c.code}</code> — ${c.type === "percent" ? c.value + "%" : "₹" + c.value} (${c.type}) | Used: ${used}/${c.max_uses || "∞"} | Exp: ${exp}\n`;
    }
    return ctx.replyWithHTML(msg);
  });

  bot.command(["setwelcome", "setWelcome"], async (ctx) => {
    if (!isAdmin(ctx.from.id)) return ctx.reply("❌ Only admin allowed.");
    const parts = ctx.message.text.trim().split(/\s+/);
    if (parts.length >= 2 && parts[1].toLowerCase() === "reset") {
      delProp("custom_welcome_msg");
      return ctx.replyWithHTML("🔄 <b>Welcome message reset to default!</b>");
    }
    return promptSetWelcome(ctx);
  });

  bot.command(["setfamapi", "setfgapi"], async (ctx) => {
    if (!isAdmin(ctx.from.id)) return ctx.reply("❌ Only admin allowed.");
    const parts = ctx.message.text.trim().split(/\s+/);
    if (parts.length >= 2) {
      setProp("FG_API_KEY", parts.slice(1).join(" ").trim());
      return ctx.replyWithHTML("✅ <b>FamGateway API Key (FG_API_KEY) saved permanently!</b>");
    }
    setUserState(ctx.from.id, { action: "set_fam_api" });
    return ctx.replyWithHTML("🔑 Apni <b>FamGateway API Key (`FG_API_KEY`)</b> paste karke bhejein:");
  });

  bot.command(["setlog", "setlogchannel"], async (ctx) => {
    if (!isAdmin(ctx.from.id)) return ctx.reply("❌ Only admin allowed.");
    const parts = ctx.message.text.trim().split(/\s+/);
    if (parts.length >= 2) {
      setProp("log_channel", parts[1].trim());
      return ctx.replyWithHTML(`✅ Private Backup Log Channel set: <code>${parts[1].trim()}</code>`);
    }
    setUserState(ctx.from.id, { action: "set_log_channel" });
    return ctx.replyWithHTML("📢 Apna Private Log Channel ID (`-100...` ya `@channel`) bhejein:");
  });

  bot.command(["setuserlog", "setuserlogchannel"], async (ctx) => {
    if (!isAdmin(ctx.from.id)) return ctx.reply("❌ Only admin allowed.");
    const parts = ctx.message.text.trim().split(/\s+/);
    if (parts.length >= 2) {
      setProp("user_log_channel", parts[1].trim());
      return ctx.replyWithHTML(`✅ Public User Log Channel set: <code>${parts[1].trim()}</code>`);
    }
    setUserState(ctx.from.id, { action: "set_user_log_channel" });
    return ctx.replyWithHTML("📣 Apna Public User Log Channel ID (`-100...` ya `@channel`) bhejein:");
  });

  bot.command(["teamlist", "team"], sendTeamList);

  bot.command(["addbalance", "addBalance"], async (ctx) => {
    if (!isAdmin(ctx.from.id)) return ctx.reply("❌ Only admin allowed.");
    const parts = ctx.message.text.trim().split(/\s+/);
    if (parts.length < 3) return ctx.replyWithHTML("⚠️ Usage:\n<code>/addbalance USERID AMOUNT</code>");
    const targetId = String(parts[1]);
    const amt = Number(parts[2]);
    if (isNaN(amt) || amt <= 0) return ctx.reply("❌ Invalid amount.");
    const next = getBalance(targetId) + amt;
    setBalance(targetId, next);
    recordUserDepositStats(targetId, amt);
    await ctx.replyWithHTML(`✅ <b>Balance Added!</b>\n🆔 User ID: <code>${targetId}</code>\n➕ Added: <b>₹${amt}</b>\n💰 New Balance: <b>₹${next}</b>`);
    bot.telegram.sendMessage(targetId, `💰 <b>₹${amt} added to your wallet!</b>\nNew Balance: <b>₹${next}</b>`, { parse_mode: "HTML" }).catch(() => {});
  });

  bot.command(["removebalance", "removeBalance", "rembalance"], async (ctx) => {
    if (!isAdmin(ctx.from.id)) return ctx.reply("❌ Only admin allowed.");
    const parts = ctx.message.text.trim().split(/\s+/);
    if (parts.length < 3) return ctx.replyWithHTML("⚠️ Usage:\n<code>/removebalance USERID AMOUNT</code>");
    const targetId = String(parts[1]);
    const amt = Number(parts[2]);
    if (isNaN(amt) || amt <= 0) return ctx.reply("❌ Invalid amount.");
    const next = Math.max(0, getBalance(targetId) - amt);
    setBalance(targetId, next);
    await ctx.replyWithHTML(`✅ <b>Balance Removed!</b>\n🆔 User ID: <code>${targetId}</code>\n➖ Removed: <b>₹${amt}</b>\n💰 New Balance: <b>₹${next}</b>`);
  });

  // /msg USERID or /sendto USERID (Single User Message)
  bot.command(["msg", "sendto", "dm"], async (ctx) => {
    if (!isAdmin(ctx.from.id)) return ctx.reply("❌ Only admin allowed.");
    const parts = ctx.message.text.trim().split(/\s+/);
    if (parts.length >= 2) {
      const targetId = parts[1].trim();
      const restText = parts.slice(2).join(" ").trim();
      if (restText) {
        try {
          await bot.telegram.sendMessage(targetId, restText, { parse_mode: "HTML" });
          return ctx.replyWithHTML(`✅ Message sent to <code>${targetId}</code>.`);
        } catch (e) {
          return ctx.replyWithHTML(`❌ Failed to send to <code>${targetId}</code>: ${escapeHtml(e.message)}`);
        }
      }
      setUserState(ctx.from.id, { action: "msg_single_user_text", targetId });
      return ctx.replyWithHTML(`✉️ Ab wo message likh kar bhejein jo <code>${targetId}</code> ko send karna hai (HTML supported):`);
    }
    setUserState(ctx.from.id, { action: "msg_single_user_id" });
    return ctx.replyWithHTML(`🆔 Jis user ko message bhejna hai uska <b>User ID</b> bhejein:`);
  });

  bot.command(["removereseller", "remreseller"], async (ctx) => {
    if (!isAdmin(ctx.from.id)) return ctx.reply("❌ Only admin allowed.");
    const targetId = (ctx.message.text.trim().split(/\s+/)[1] || "").trim();
    if (!targetId) {
      setUserState(ctx.from.id, { action: "rem_reseller" });
      return ctx.replyWithHTML("🚫 Hatane ke liye Reseller <b>User ID</b> bhejein:");
    }
    const list = (getProp("team_list", []) || []).map(String).filter((i) => i !== targetId);
    setProp("team_list", list);
    return ctx.replyWithHTML(`🟢 Removed reseller <code>${targetId}</code>.`);
  });

  bot.command(["fake", "unfake"], async (ctx) => {
    if (!isAdmin(ctx.from.id)) return ctx.reply("❌ Only admin allowed.");
    const text = (ctx.message.text || "").trim();
    const isRemove = text.toLowerCase().startsWith("/unfake");
    const raw = text.replace(/^\/(un)?fake\s*/i, "").trim().toLowerCase();
    const parts = raw ? raw.split(/\s+/) : [];
    if (parts.length === 0) {
      return ctx.replyWithHTML("🧪 <b>Fake Stock Usage:</b>\n\n• <code>/fake kuro carrom 1 3 7 15 30 90</code>\n• <code>/fake rexo carrom all</code>\n• <code>/fake all</code>\n• <code>/unfake all</code>");
    }
    const count = applyFakeKeys(parts[0], parts[1] || "all", parts.slice(2), isRemove);
    return ctx.replyWithHTML(isRemove ? `🧹 <b>Removed ${count} fake keys!</b>` : `🧪 <b>Added ${count} fake test keys!</b>`);
  });

  bot.command(["fakeprice", "testprice"], async (ctx) => {
    if (!isAdmin(ctx.from.id)) return ctx.reply("❌ Only admin allowed.");
    const target = (ctx.message.text || "").replace(/^\/(fake|test)price\s*/i, "").trim().toLowerCase() || "all";
    const { updated, skipped } = applyFakePrice(target);
    return ctx.replyWithHTML(
      `💲 <b>Fake Test Prices Applied (Only ₹0 Plans)!</b>\n` +
        `🎯 Target: <code>${target.toUpperCase()}</code>\n` +
        `✅ Updated: <b>${updated}</b>\n` +
        `⏭ Skipped (Already Set): <b>${skipped}</b>\n\n` +
        `Hatane ke liye <code>/resetfakeprice</code> bhejein.`
    );
  });

  bot.command(["resetfakeprice", "unfakeprice", "clearfakeprice"], async (ctx) => {
    if (!isAdmin(ctx.from.id)) return ctx.reply("❌ Only admin allowed.");
    const target = (ctx.message.text || "").replace(/^\/(reset|un|clear)fakeprice\s*/i, "").trim().toLowerCase() || "all";
    const { removed, empty } = resetFakePrice(target);
    if (empty) return ctx.replyWithHTML("ℹ️ Koi fake price record nahi mila reset karne ke liye.");
    return ctx.replyWithHTML(
      `🧹 <b>Fake Prices Reset!</b>\n` +
        `🎯 Target: <code>${target.toUpperCase()}</code>\n` +
        `🗑 Removed (back to ₹0): <b>${removed}</b>\n` +
        `✅ Real set prices bilkul safe hain!`
    );
  });

  // ---------- PURCHASE FLOW (USES CUSTOM ORDER, COLUMNS & COLORS) ----------
  bot.hears(["🛒 Purchase Product", "Purchase Product"], async (ctx) => {
    clearUserState(ctx.from.id);
    const ordered = getEngineOrder();
    if (ordered.length === 1) return showSelectGameMenu(ctx, ordered[0]);
    const cols = getEngineCols();
    const kb = [];
    for (let i = 0; i < ordered.length; i += cols) {
      const rowIndex = Math.floor(i / cols);
      const row = [];
      for (const eng of ordered.slice(i, i + cols)) {
        const style = getEngineColor(eng, rowIndex);
        row.push(mkBtn(botKey, ENGINE_META[eng].label, style, ENGINE_META[eng].icon_id));
      }
      kb.push(row);
    }
    kb.push([mkBtn(botKey, "❌ Cancel", "danger", BTN_ICONS.cancel)]);
    await ctx.replyWithHTML(`🛒 <b>Select Engine to Purchase:</b>`, {
      reply_markup: { keyboard: kb, resize_keyboard: true }
    });
  });

  async function showSelectGameMenu(ctx, app) {
    const uid = String(ctx.from.id);
    if (!getEnabledEngines().includes(app)) return ctx.reply("⚠️ Yeh engine abhi available nahi hai.");
    const meta = ENGINE_META[app];
    setProp(`${uid}_selected_app`, app);
    setProp(`${uid}_purchase_step`, "game");

    const isCarromOnly = app === "shinigami" || app === "kuro";
    const keyboardRows = isCarromOnly
      ? [
          [mkBtn(botKey, "Carrom", meta.styleCarrom, GAME_ICONS.carrom)],
          [mkBtn(botKey, "🔙 Back", "danger", BTN_ICONS.back)]
        ]
      : [
          [mkBtn(botKey, "8BP", meta.style8bp, GAME_ICONS["8bp"])],
          [mkBtn(botKey, "Carrom", meta.styleCarrom, GAME_ICONS.carrom)],
          [mkBtn(botKey, "🔙 Back", "danger", BTN_ICONS.back)]
        ];

    await ctx.replyWithHTML(
      `🙏 Thanks for Choosing <b>${meta.title}</b>!\n\n🎮 Select your game below.`,
      { reply_markup: { keyboard: keyboardRows, resize_keyboard: true } }
    );
  }

  bot.hears(["🐍 SNAKE ENGINE", "SNAKE ENGINE", "Snake Engine"], (ctx) => showSelectGameMenu(ctx, "snake"));
  bot.hears(["🚀 KOS ENGINE", "KOS ENGINE", "Kos Engine"], (ctx) => showSelectGameMenu(ctx, "kos"));
  bot.hears(["⚡ BOLT ENGINE", "BOLT ENGINE", "Bolt Engine"], (ctx) => showSelectGameMenu(ctx, "bolt"));
  bot.hears(["🤖 AIM AI", "AIM AI", "AimAI"], (ctx) => showSelectGameMenu(ctx, "aimai"));
  bot.hears(["🥷 SHINIGAMI ENGINE", "SHINIGAMI ENGINE", "Shinigami"], (ctx) => showSelectGameMenu(ctx, "shinigami"));
  bot.hears(["🦖 REXO ENGINE", "REXO ENGINE", "Rexo Engine"], (ctx) => showSelectGameMenu(ctx, "rexo"));
  bot.hears(["🖤 KURO ENGINE", "KURO ENGINE", "Kuro Engine"], (ctx) => showSelectGameMenu(ctx, "kuro"));

  // ---------- PRICES MENU ----------
  async function sendAllEnginesPriceList(ctx) {
    const uid = String(ctx.from.id);
    for (const eng of getEngineOrder()) {
      await ctx.replyWithHTML(buildPriceListText(uid, eng));
    }
  }

  bot.hears(["💰 Prices", "Prices"], async (ctx) => {
    const ordered = getEngineOrder();
    if (ordered.length === 1) return ctx.replyWithHTML(buildPriceListText(String(ctx.from.id), ordered[0]));
    const rows = [[mkBtn(botKey, "📋 All Engines Price List", "success", BTN_ICONS.prices, { callback_data: "price_all_engines" })]];
    const cols = getEngineCols();
    for (let i = 0; i < ordered.length; i += cols) {
      rows.push(
        ordered.slice(i, i + cols).map((eng) =>
          mkBtn(botKey, ENGINE_META[eng].short, getEngineColor(eng, Math.floor(i / cols)), ENGINE_META[eng].icon_id, { callback_data: `price_eng_${eng}` })
        )
      );
    }
    await ctx.replyWithHTML(`💰 <b>Select Engine to View Price List:</b>`, { reply_markup: { inline_keyboard: rows } });
  });

  bot.action("price_all_engines", async (ctx) => {
    await ctx.answerCbQuery();
    await sendAllEnginesPriceList(ctx);
  });

  bot.action(/^price_eng_(.+)$/, async (ctx) => {
    await ctx.answerCbQuery();
    const eng = ctx.match[1];
    if (!ENGINE_KEYS[eng]) return;
    await ctx.replyWithHTML(buildPriceListText(String(ctx.from.id), eng));
  });

  bot.command(["pricelist", "priceList"], async (ctx) => {
    const uid = String(ctx.from.id);
    const args = ctx.message.text.trim().split(/\s+/);
    const enabled = getEnabledEngines();
    if (args.length < 2) {
      if (enabled.length === 1) return ctx.replyWithHTML(buildPriceListText(uid, enabled[0]));
      return ctx.reply("Example:\n/pricelist all\n" + enabled.map((e) => `/pricelist ${e}`).join("\n"));
    }
    const engine = args[1].toLowerCase();
    if (engine === "all") return sendAllEnginesPriceList(ctx);
    if (!ENGINE_KEYS[engine] || !enabled.includes(engine)) return ctx.reply("❌ Engine not available.");
    await ctx.replyWithHTML(buildPriceListText(uid, engine));
  });

  // ---------- selectDurationMenu ----------
  async function showSelectDurationMenu(ctx) {
    const uid = String(ctx.from.id);
    const engine = getProp(`${uid}_selected_app`);
    const game = (getProp(`${uid}_selected_game`) || "").toLowerCase();
    const engineIconId = ENGINE_META[engine]?.icon_id || BTN_ICONS.purchase;
    const durs = getEngineDurations(engine).filter((d) => !(engine === "bolt" && game === "8bp" && d === 90));
    const kb = [];
    for (let i = 0; i < durs.length; i += 2) {
      kb.push(
        durs.slice(i, i + 2).map((d) =>
          mkBtn(botKey, `🛒 ${d} Day${d > 1 ? "s" : ""}`, "primary", engineIconId)
        )
      );
    }
    kb.push([mkBtn(botKey, "🔙 Back", "danger", BTN_ICONS.back)]);
    return ctx.replyWithHTML(`⏳ Select ${APP_NAMES[engine] || ""} Duration`, {
      reply_markup: { keyboard: kb, resize_keyboard: true }
    });
  }

  bot.hears(["8BP", "Carrom"], async (ctx) => {
    const uid = String(ctx.from.id);
    const selectedGame = ctx.message.text.toLowerCase();
    setProp(`${uid}_selected_game`, selectedGame);
    const step = getProp(`${uid}_purchase_step`);
    const duration = getProp(`${uid}_selected_duration`);
    if (step === "single_day_chosen" && duration) {
      return showConfirmPurchase(ctx);
    }
    setProp(`${uid}_purchase_step`, "game");
    await showSelectDurationMenu(ctx);
  });

  // ---------- confirmPurchase: DIRECT INVOICE (WITH UNLIMITED REXO STOCK & COUPON OPTION) ----------
  async function showConfirmPurchase(ctx) {
    const uid = String(ctx.from.id);
    const app = getProp(`${uid}_selected_app`);
    let game = getProp(`${uid}_selected_game`);
    let duration = getProp(`${uid}_selected_duration`);

    if (!app || !game || !duration) {
      await ctx.reply("⚠️ Session expired. Please start again.");
      return runStartt(ctx);
    }

    game = game.toLowerCase().trim();
    duration = String(duration).trim();
    const baseKey = `${app}_${game}_${duration}`;
    const appName = APP_NAMES[app] || app;
    const reseller = isReseller(uid);
    const role = reseller ? "Reseller" : "User";

    const price = getPrice(uid, baseKey);
    const rexoUnlimited = app === "rexo" && isRexoApiSet();
    const localStockCount = getStockArr(baseKey, isAdmin(ctx.from.id)).length;
    const stockLabel = rexoUnlimited ? "♾ Unlimited" : String(localStockCount);
    const bal = getBalance(uid);

    if (price <= 0) {
      clearUserState(uid);
      const fullName = `${ctx.from.first_name || ""} ${ctx.from.last_name || ""}`.trim();
      const username = ctx.from.username ? `@${ctx.from.username}` : "NoUsername";

      await notifyAdminAndLog(
        `🚨 <b>PRICE NOT SET — ADMIN REQUEST</b>\n━━━━━━━━━━━━━━━━━━\n` +
          `👤 <b>User:</b> ${escapeHtml(fullName)} (${username})\n🆔 <b>User ID:</b> <code>${uid}</code>\n` +
          `👑 <b>Role:</b> ${role}\n💰 <b>Balance:</b> ₹${bal}\n\n` +
          `📦 <b>Product:</b> ${appName}\n🎮 <b>Game:</b> ${game.toUpperCase()}\n` +
          `⏳ <b>Duration:</b> ${duration} Days\n🔑 <b>Key Code:</b> <code>${baseKey}</code>`
      );
      return ctx.replyWithHTML(
        `⚠️ <b>Price Not Set Yet!</b>\n\n📦 Product: ${appName}\n🎮 Game: ${game.toUpperCase()}\n⏳ Duration: ${duration} Days\n\n📩 Request sent to Admin.`,
        getMainKeyboard()
      );
    }

    if (reseller) {
      const keyboard = [];
      const maxQty = rexoUnlimited ? 10 : Math.max(1, Math.min(localStockCount || 1, 10));
      for (let i = 1; i <= maxQty; i += 2) {
        const row = [mkBtn(botKey, `${i} Key${i > 1 ? "s" : ""}`, "primary")];
        if (i + 1 <= maxQty) row.push(mkBtn(botKey, `${i + 1} Keys`, "primary"));
        keyboard.push(row);
      }
      if (!rexoUnlimited && localStockCount > 10) {
        keyboard.push([mkBtn(botKey, "📦 All Stock", "success", BTN_ICONS.stock)]);
      }
      keyboard.push([mkBtn(botKey, "❌ Cancel", "danger", BTN_ICONS.cancel)]);

      setUserState(uid, {
        action: "reseller_select_qty",
        key: baseKey,
        price,
        stockCount: rexoUnlimited ? 99999 : localStockCount,
        appName,
        game,
        duration
      });
      return ctx.replyWithHTML(
        `🧾 <b>Confirm Purchase (Invoice)</b>\n━━━━━━━━━━━━━━━━━━\n` +
          `📦 Product: ${appName}\n🎮 Game: ${game.toUpperCase()}\n⏳ Duration: ${duration} Days\n` +
          `💰 Price per key: <b>₹${price}</b>\n📊 Stock Available: ${stockLabel}\n💳 Your Balance: ₹${bal}\n👤 Role: Reseller\n\nSelect quantity:`,
        { reply_markup: { keyboard, resize_keyboard: true } }
      );
    } else {
      setUserState(uid, { action: "user_yes_no", key: baseKey, qty: 1, price, appName, game, duration });
      return ctx.replyWithHTML(
        `🧾 <b>Confirm Purchase (Invoice)</b>\n━━━━━━━━━━━━━━━━━━\n` +
          `📦 Product: ${appName}\n🎮 Game: ${game.toUpperCase()}\n⏳ Duration: ${duration} Days\n` +
          `💰 Price: <b>₹${price}</b>\n📊 Stock Available: ${stockLabel}\n💳 Your Balance: ₹${bal}\n👤 Role: User\n\nDo you want to continue?`,
        {
          reply_markup: {
            keyboard: [[mkBtn(botKey, "✅ Yes", "success", BTN_ICONS.confirm), mkBtn(botKey, "❌ No", "danger", BTN_ICONS.cancel)]],
            resize_keyboard: true
          }
        }
      );
    }
  }

  // Final invoice message helper with inline "Use Coupon for Discount"
  async function sendFinalInvoicePrompt(ctx, state) {
    const uid = String(ctx.from.id);
    const bal = getBalance(uid);
    const subtotal = state.qty * state.price;
    const coupon = state.coupon || null;
    const { discount, finalTotal } = calcDiscountedTotal(subtotal, coupon);

    state.action = "final_confirm_buy";
    state.subtotal = subtotal;
    state.discount = discount;
    state.finalTotal = finalTotal;
    setUserState(uid, state);

    let msg =
      `🧾 <b>FINAL ORDER INVOICE</b>\n━━━━━━━━━━━━━━━━━━\n` +
      `📦 Product: ${state.appName}\n🎮 Game: ${state.game.toUpperCase()}\n⏳ Duration: ${state.duration} Days\n` +
      `🔢 Quantity: <b>${state.qty} Key${state.qty > 1 ? "s" : ""}</b>\n` +
      `💵 Subtotal: ₹${subtotal}\n`;

    if (coupon && discount > 0) {
      msg += `🎟 Coupon (<code>${coupon.code}</code>): <b>-₹${discount}</b> (${coupon.type === "percent" ? coupon.value + "%" : "Flat"})\n`;
    }
    msg +=
      `💰 <b>Total Payable: ₹${finalTotal}</b>\n` +
      `💳 Remaining Balance After Pay: ₹${bal - finalTotal}\n\n` +
      `Tap <b>✅ Confirm Order</b> below:`;

    await ctx.replyWithHTML(msg, {
      reply_markup: {
        keyboard: [[mkBtn(botKey, "✅ Confirm Order", "success", BTN_ICONS.confirm), mkBtn(botKey, "❌ Cancel", "danger", BTN_ICONS.cancel)]],
        resize_keyboard: true
      }
    });

    await ctx.replyWithHTML(
      coupon
        ? `✅ Coupon <code>${coupon.code}</code> applied (-₹${discount})!`
        : `Have a promo code? Apply it before confirming:`,
      {
        reply_markup: {
          inline_keyboard: [[
            mkBtn(
              botKey,
              coupon ? "🔄 Change Coupon" : "🎟 Use Coupon for Discount",
              "primary",
              null,
              { callback_data: "checkout_apply_coupon" }
            )
          ]]
        }
      }
    );
  }

  bot.action("checkout_apply_coupon", async (ctx) => {
    await ctx.answerCbQuery();
    const uid = String(ctx.from.id);
    const state = getUserState(uid);
    if (!state || (state.action !== "final_confirm_buy" && state.action !== "user_yes_no")) {
      return ctx.reply("⚠️ Pehle koi product select karein.");
    }
    state.prevAction = state.action;
    state.action = "checkout_coupon_input";
    setUserState(uid, state);
    await ctx.replyWithHTML("🎟 Apna <b>Discount Coupon Code</b> likh kar bhejein (Cancel karne ke liye <code>cancel</code> likhein):");
  });

  bot.hears(/^(?:🛒|⚡)?\s*(1|3|7|10|15|30|90)\s*Days?$/i, async (ctx) => {
    const days = ctx.message.text.replace(/[^0-9]/g, "");
    if (!days) return ctx.reply("❌ Invalid duration selected.");
    const uid = String(ctx.from.id);
    const enabled = getEnabledEngines();

    setProp(`${uid}_selected_duration`, days);

    if (enabled.length === 1) {
      const eng = enabled[0];
      setProp(`${uid}_selected_app`, eng);
      if (eng === "shinigami" || eng === "kuro") {
        setProp(`${uid}_selected_game`, "carrom");
        setProp(`${uid}_purchase_step`, "duration");
        return showConfirmPurchase(ctx);
      }
      setProp(`${uid}_purchase_step`, "single_day_chosen");
      const meta = ENGINE_META[eng];
      return ctx.replyWithHTML(
        `🎮 <b>Select Game for ${meta.title} (${days} Day${days > 1 ? "s" : ""}):</b>`,
        {
          reply_markup: {
            keyboard: [
              [mkBtn(botKey, "8BP", meta.style8bp, GAME_ICONS["8bp"]), mkBtn(botKey, "Carrom", meta.styleCarrom, GAME_ICONS.carrom)],
              [mkBtn(botKey, "🔙 Back", "danger", BTN_ICONS.back)]
            ],
            resize_keyboard: true
          }
        }
      );
    }

    setProp(`${uid}_purchase_step`, "duration");
    await showConfirmPurchase(ctx);
  });

  // ---------- COMPLETE PURCHASE & DELIVER (LOCAL FIRST → REXO API FALLBACK) ----------
  async function completePurchase(ctx, key, qty, appliedCoupon = null) {
    const uid = String(ctx.from.id);
    const priceEach = getPrice(uid, key);
    const subtotal = priceEach * qty;
    const { discount, finalTotal } = calcDiscountedTotal(subtotal, appliedCoupon);
    const adminFlag = isAdmin(ctx.from.id);
    const isRexo = key.startsWith("rexo_");
    const rexoApiAvailable = isRexo && isRexoApiSet();

    const rawStock = getStockArr(key, true);
    const visibleStock = adminFlag ? rawStock : rawStock.filter((k) => !String(k).startsWith("TEST-"));
    const bal = getBalance(uid);

    const fullName = `${ctx.from.first_name || ""} ${ctx.from.last_name || ""}`.trim() || "Unknown";
    const username = ctx.from.username ? `@${ctx.from.username}` : "NoUsername";
    const role = isReseller(uid) ? "Reseller" : "User";
    const dateStr = new Date().toLocaleString("en-IN", { timeZone: "Asia/Kolkata" });

    if (priceEach <= 0) {
      clearUserState(uid);
      return ctx.replyWithHTML("⚠️ Price is not set for this plan yet.", getMainKeyboard());
    }
    if (bal < finalTotal) {
      clearUserState(uid);
      return ctx.replyWithHTML(`🔴 <b>Insufficient Balance!</b>\n💵 Total: <b>₹${finalTotal}</b>\n💰 Your Balance: <b>₹${bal}</b>`, getMainKeyboard());
    }
    if (!rexoApiAvailable && visibleStock.length < qty) {
      clearUserState(uid);
      await notifyAdminAndLog(
        `🚨 <b>STOCK OUT ALERT (USER FAILED BUY)</b>\n━━━━━━━━━━━━━━━━━━\n` +
          `👤 <b>User:</b> ${escapeHtml(fullName)} (${username})\n🆔 <b>ID:</b> <code>${uid}</code>\n` +
          `📦 <b>Plan:</b> <code>${key}</code>\n🔢 <b>Needed:</b> ${qty} | <b>Available:</b> ${visibleStock.length}\n🕒 ${dateStr}`
      );
      return ctx.replyWithHTML(`🔴 <b>Not enough stock!</b> Only <b>${visibleStock.length}</b> left.`, getMainKeyboard());
    }

    // 1. Take from local stock first
    const delivered = [];
    const remaining = [];
    for (const k of rawStock) {
      if (delivered.length < qty && (adminFlag || !String(k).startsWith("TEST-"))) delivered.push(k);
      else remaining.push(k);
    }

    // 2. If local stock wasn't enough and Rexo API is set, generate remaining keys from server API
    let fromApiCount = 0;
    const neededFromApi = qty - delivered.length;
    if (neededFromApi > 0 && rexoApiAvailable) {
      const [, rGame, rDays] = key.split("_");
      try {
        const apiKeys = await generateRexoKeyFromAPI(
          rGame,
          rDays,
          neededFromApi,
          `TG:${uid} | ${fullName}`
        );
        for (const ak of apiKeys) {
          delivered.push(ak);
          fromApiCount++;
        }
      } catch (apiErr) {
        console.error(`[${botKey}] Rexo API generation failed:`, apiErr.message);
        clearUserState(uid);
        await notifyAdminAndLog(
          `🚨 <b>REXO API ERROR (BUY FAILED)</b>\nPlan: <code>${key}</code>\nNeeded: ${neededFromApi}\nReason: <code>${escapeHtml(apiErr.message)}</code>`
        );
        return ctx.replyWithHTML(
          `⚠️ <b>Server se key generate nahi ho paayi!</b>\nAdmin ko inform kar diya gaya hai — aapka balance nahi kata hai.`,
          getMainKeyboard()
        );
      }
    }

    // Commit stock, balance & coupon usage ONLY AFTER keys are secured
    setProp(`${key}_stock`, remaining);
    const newBal = bal - finalTotal;
    setBalance(uid, newBal);
    if (appliedCoupon && discount > 0) {
      markCouponUsed(appliedCoupon.code, uid);
    }

    recordDailyStat("keys_sold", qty);
    recordDailyStat("revenue", finalTotal);
    recordUserPurchaseStats(uid, qty, finalTotal);

    let hist = getProp(`${uid}_history`, []);
    if (!Array.isArray(hist)) hist = [];
    hist.unshift({ item: `${key} x${qty}`, price: finalTotal, key: delivered.join(", "), date: dateStr });
    setProp(`${uid}_history`, hist.slice(0, 20));

    clearUserState(uid);
    const keysBlock = delivered.map((k) => `<code>${k}</code>`).join("\n");

    let successMsg =
      `🟢 <b>Purchase Successful!</b>\n━━━━━━━━━━━━━━━━━━\n` +
      `📦 <b>Plan:</b> <code>${key}</code>\n🔢 <b>Qty:</b> ${qty}\n`;
    if (appliedCoupon && discount > 0) {
      successMsg += `🎟 <b>Coupon (${appliedCoupon.code}):</b> -₹${discount}\n`;
    }
    successMsg +=
      `💵 <b>Paid:</b> ₹${finalTotal}\n\n` +
      `🔑 <b>Your Key${qty > 1 ? "s" : ""}:</b>\n${keysBlock}\n\n💰 Remaining Balance: <b>₹${newBal}</b>\n` +
      `📂 APK File: /getfiles`;

    await ctx.replyWithHTML(successMsg, getMainKeyboard());

    const leftCount = remaining.filter((k) => !String(k).startsWith("TEST-")).length;
    await notifyAdminAndLog(
      `🛒 <b>NEW KEY SOLD (BACKUP LOG)</b> (@${ctx.botInfo.username})\n━━━━━━━━━━━━━━━━━━\n` +
        `👤 <b>Name:</b> ${escapeHtml(fullName)}\n🔗 <b>Username:</b> ${username}\n🆔 <b>User ID:</b> <code>${uid}</code>\n👑 <b>Role:</b> ${role}\n\n` +
        `📦 <b>Plan:</b> <code>${key}</code>\n🔢 <b>Qty:</b> ${qty} ${fromApiCount > 0 ? `(API: ${fromApiCount})` : "(Local)"}\n` +
        `${appliedCoupon && discount > 0 ? `🎟 <b>Coupon:</b> <code>${appliedCoupon.code}</code> (-₹${discount})\n` : ""}` +
        `💰 <b>Total Paid:</b> ₹${finalTotal}\n💳 <b>User Bal Left:</b> ₹${newBal}\n` +
        `📊 <b>Stock Left:</b> ${rexoApiAvailable ? "♾ Unlimited" : leftCount}\n\n🔑 <b>Delivered Key${qty > 1 ? "s" : ""}:</b>\n${keysBlock}\n\n🕒 ${dateStr}`
    );

    if (!rexoApiAvailable) {
      if (leftCount === 0) {
        await notifyAdminAndLog(
          `🚨 <b>STOCK ZERO ALERT!</b>\n━━━━━━━━━━━━━━━━━━\n📦 <b>Plan:</b> <code>${key}</code>\n❌ Stock khatam ho chuka hai! Turant refill karein.\n🕒 ${dateStr}`
        );
      } else if (leftCount <= 3) {
        await notifyAdminAndLog(
          `⚠️ <b>LOW STOCK ALERT!</b>\n━━━━━━━━━━━━━━━━━━\n📦 <b>Plan:</b> <code>${key}</code>\n📊 Sirf <b>${leftCount}</b> key${leftCount > 1 ? "s" : ""} bachi hain!\n🕒 ${dateStr}`
        );
      }
    }
  }

  // ---------- /addreseller ----------
  async function startAddResellerFlow(ctx, ids) {
    setProp("reseller_add_targets", ids);
    let team = (getProp("team_list", []) || []).map(String);
    for (const id of ids) if (!team.includes(id)) team.push(id);
    setProp("team_list", team);

    const activeKeys = getAllActivePriceKeys();
    for (const id of ids) {
      const oldGrid = getProp(`${id}_grid`, null);
      if (oldGrid && typeof oldGrid === "object") {
        let oldText = "";
        for (const key of activeKeys) {
          const value = oldGrid[key];
          if (value !== undefined && value !== null && String(value).trim() !== "" && String(value) !== "XX") {
            oldText += `${key}=${value}\n`;
          }
        }
        if (oldText !== "") {
          await ctx.replyWithHTML(`📋 <b>PREVIOUS RATE SUGGESTION</b>\n\nReseller ID: <code>${id}</code>\n\n<pre>${oldText.trim()}</pre>`);
        }
      }
    }
    const grid = activeKeys.map((k) => `${k}=XX`).join("\n");
    await ctx.replyWithHTML(`📄 <b>Send Full Reseller Price Grid</b>\n\nReplace XX with prices:\n\n<pre>${grid}</pre>`);
    setUserState(ctx.from.id, { action: "resellerGridInput" });
  }

  bot.command(["addreseller", "addReseller"], async (ctx) => {
    if (!isAdmin(ctx.from.id)) return ctx.reply("❌ Only admin allowed.");
    const args = ctx.message.text.trim().split(/\s+/);
    if (args.length < 2) {
      setUserState(ctx.from.id, { action: "add_reseller_ids" });
      return ctx.replyWithHTML("➕ Reseller banne wale <b>User IDs</b> space dekar bhejein (Example: <code>123456 789012</code>):");
    }
    return startAddResellerFlow(ctx, args.slice(1).map(String));
  });

  // ---------- /adminPanel (ALL ADMIN BUTTONS + REXO API + COUPON) ----------
  bot.command(["adminLogin", "adminlogin", "login", "setting"], async (ctx) => {
    if (isAdmin(ctx.from.id)) {
      return ctx.replyWithHTML(`🟢 <b>Admin Login Successful!</b>\n👤 <b>Admin ID:</b> <code>${ctx.from.id}</code>\n\n👉 Open panel using /adminPanel`);
    }
    return ctx.replyWithHTML("⚠️ You are not authorized to access admin panel.");
  });

  async function sendAdminPanel(ctx) {
    if (!isAdmin(ctx.from.id)) return ctx.replyWithHTML("⚠️ You are not authorized to access admin panel.");
    const enabled = getEnabledEngines();
    const isMaint = Boolean(getProp("maintenance_mode", false));
    const showTopBtn = Boolean(getProp("show_top_buyers_btn", false));
    const rows = [];

    for (let i = 0; i < enabled.length; i += 2) {
      const rowIndex = Math.floor(i / 2);
      const rowColor = rowIndex % 2 === 0 ? "primary" : "success";
      rows.push(
        enabled.slice(i, i + 2).map((eng) =>
          mkBtn(botKey, `📦 Upload ${ENGINE_META[eng].short}`, rowColor, ENGINE_META[eng].icon_id, { callback_data: `stock_engine_${eng}` })
        )
      );
    }

    rows.push([
      mkBtn(botKey, "📊 View Stock", "success", BTN_ICONS.stock, { callback_data: "open_stock_menu" }),
      mkBtn(botKey, "💲 Set User Price", "primary", BTN_ICONS.prices, { callback_data: "manage_prices_menu" })
    ]);

    rows.push([
      mkBtn(botKey, "🎨 Engine Layout & Color", "primary", null, { callback_data: "admin_engine_layout" })
    ]);

    rows.push([
      mkBtn(botKey, "🦖 Set Rexo API", "primary", null, { callback_data: "admin_set_rexoapi" }),
      mkBtn(botKey, isRexoApiSet() ? "🟢 Check Rexo API" : "🔴 Check Rexo API", isRexoApiSet() ? "success" : "danger", null, { callback_data: "admin_check_rexoapi" })
    ]);

    rows.push([
      mkBtn(botKey, "📂 Set APK / File", "primary", null, { callback_data: "admin_set_file_menu" }),
      mkBtn(botKey, "📝 Set Welcome Msg", "success", null, { callback_data: "admin_set_welcome" })
    ]);

    rows.push([
      mkBtn(botKey, "➕ Add Reseller", "primary", BTN_ICONS.confirm, { callback_data: "admin_add_reseller" }),
      mkBtn(botKey, "🚫 Remove Reseller", "danger", BTN_ICONS.cancel, { callback_data: "admin_rem_reseller" })
    ]);
    rows.push([
      mkBtn(botKey, "💼 View Resellers / Team", "success", BTN_ICONS.confirm, { callback_data: "admin_view_resellers" })
    ]);

    rows.push([
      mkBtn(botKey, "➕ Add Balance", "success", BTN_ICONS.balance, { callback_data: "admin_add_balance" }),
      mkBtn(botKey, "➖ Remove Balance", "danger", BTN_ICONS.cancel, { callback_data: "admin_rem_balance" })
    ]);

    rows.push([
      mkBtn(botKey, "📊 Stats (7 Days)", "primary", BTN_ICONS.stock, { callback_data: "admin_stats" }),
      mkBtn(botKey, "💰 Total Deposits", "success", BTN_ICONS.balance, { callback_data: "admin_total_deposits" })
    ]);
    rows.push([
      mkBtn(botKey, "🏆 Top Buyers", "primary", null, { callback_data: "admin_top_buyers" }),
      mkBtn(botKey, showTopBtn ? "👁 TopBtn: ON" : "🙈 TopBtn: OFF", showTopBtn ? "success" : "danger", null, { callback_data: "admin_toggle_topbtn" })
    ]);
    rows.push([
      mkBtn(botKey, "💾 Backup DB (.json)", "success", null, { callback_data: "admin_backup_db" }),
      mkBtn(botKey, isMaint ? "🛠 Maint: ON" : "🟢 Maint: OFF", isMaint ? "danger" : "success", null, { callback_data: "admin_toggle_maint" })
    ]);

    rows.push([
      mkBtn(botKey, "🎟 Add Coupon", "primary", null, { callback_data: "admin_add_coupon" }),
      mkBtn(botKey, "📋 View Coupons", "success", null, { callback_data: "admin_view_coupons" })
    ]);

    rows.push([
      mkBtn(botKey, "🧪 Add Fake Keys", "primary", null, { callback_data: "admin_fake_keys_add" }),
      mkBtn(botKey, "🧹 Remove Fake Keys", "danger", null, { callback_data: "admin_fake_keys_rem" })
    ]);
    rows.push([
      mkBtn(botKey, "💲 Fake Price (₹0)", "success", BTN_ICONS.prices, { callback_data: "admin_fake_price_add" }),
      mkBtn(botKey, "🔄 Reset Fake Price", "danger", null, { callback_data: "admin_fake_price_reset" })
    ]);

    rows.push([
      mkBtn(botKey, "📢 Private Log Channel", "primary", null, { callback_data: "admin_set_log" }),
      mkBtn(botKey, "📣 Public User Log", "success", null, { callback_data: "admin_set_user_log" })
    ]);
    rows.push([
      mkBtn(botKey, "🔑 Set FamAPI Key", "primary", BTN_ICONS.balance, { callback_data: "admin_set_famapi" })
    ]);

    rows.push([
      mkBtn(botKey, "📢 Broadcast All", "danger", BTN_ICONS.purchase, { callback_data: "admin_broadcast" }),
      mkBtn(botKey, "✉️ Msg One UserID", "primary", null, { callback_data: "admin_msg_one" })
    ]);

    const currentLog = getProp("log_channel", "Not Set");
    await ctx.replyWithHTML(
      `👋 <b>Hello ${escapeHtml(ctx.from.first_name)}</b>\n\n` +
        `Welcome to <b>Admin Panel</b> of @${ctx.botInfo.username}\n` +
        `🗄️ <b>DB:</b> PostgreSQL Connected\n` +
        `🦖 <b>Rexo API:</b> ${isRexoApiSet() ? "🟢 CONNECTED (Unlimited Stock)" : "🔴 NOT SET (Local Stock)"}\n` +
        `📢 <b>Private Log:</b> <code>${currentLog}</code>\n` +
        `🎨 <b>Premium Emojis:</b> ${isEmojiActive(botKey) ? "ACTIVE (Auto)" : "NORMAL (Auto)"}\n` +
        `🛠 <b>Maintenance:</b> ${isMaint ? "ON 🔴" : "OFF 🟢"}\n` +
        `🏆 <b>Top Buyers Btn:</b> ${showTopBtn ? "ON" : "OFF"}\n` +
        `⚙️ <b>Mode:</b> ${enabled.length === 1 ? "Single Engine (" + APP_NAMES[enabled[0]] + ")" : "Multi Engine (" + enabled.length + ")"}\n\n` +
        `<b>Quick Admin Commands:</b>\n` +
        `• Rexo API: <code>/setrexoapi KEY</code> | <code>/checkrexoapi</code> | <code>/rexogames</code> | <code>/setrexogame</code>\n` +
        `• Menu Layout: <code>/enginelayout</code>\n` +
        `• Stats & Deposits: <code>/stats</code> | <code>/totaldeposits</code> | <code>/topbuyer</code>\n` +
        `• Backup & Maint: <code>/backup</code> | <code>/maintenance</code> | <code>/toggletopbuyer</code>\n` +
        `• Coupons: <code>/addcoupon CODE VAL flat/percent/bonus MAX DAYS</code> | <code>/delcoupon</code>\n` +
        `• Add/Rem Bal: <code>/addbalance ID AMT</code> | <code>/removebalance ID AMT</code>\n` +
        `• Resellers: <code>/addreseller ID</code> | <code>/removereseller ID</code> | <code>/teamlist</code>\n` +
        `• Fake Keys: <code>/fake all</code> | <code>/unfake all</code>\n` +
        `• Fake Price: <code>/fakeprice</code> | <code>/resetfakeprice</code>\n` +
        `• Files: <code>/setfile</code> | <code>/delfile ENGINE</code>\n` +
        `• Welcome: <code>/setwelcome</code> | <code>/setwelcome reset</code>\n` +
        `• Message: <code>/msg USERID</code> | <code>/setfamapi</code> | <code>/setlog</code>`,
      { reply_markup: { inline_keyboard: rows } }
    );
  }

  bot.command(["adminPanel", "adminpanel", "admin"], sendAdminPanel);

  // ---------- MANAGE USER PRICES ----------
  async function showManagePricesEngine(ctx, engine) {
    if (!isAdmin(ctx.from.id)) return ctx.reply("❌ Only admin allowed.");
    const enabled = getEnabledEngines();
    if (engine && ENGINE_KEYS[engine] && enabled.includes(engine)) {
      const keys = ENGINE_KEYS[engine];
      const oldText = keys.map((k) => `${k}=${getProp(`${k}_price`, 0)}`).join("\n");
      const gridText = keys.map((k) => `${k}=XX`).join("\n");
      await ctx.replyWithHTML(`📋 <b>CURRENT USER PRICES (${engine.toUpperCase()})</b>\n\n<pre>${oldText}</pre>`);
      await ctx.replyWithHTML(`💲 <b>Send New User Price Grid</b>\n\nReplace <code>XX</code>:\n\n<pre>${gridText}</pre>`);
      setUserState(ctx.from.id, { action: "userPriceGridInput" });
      return;
    }
    const rows = [];
    for (let i = 0; i < enabled.length; i += 2) {
      rows.push(
        enabled.slice(i, i + 2).map((eng) =>
          mkBtn(botKey, ENGINE_META[eng].short, ENGINE_META[eng].priceStyle, ENGINE_META[eng].icon_id, { callback_data: `mp_${eng}` })
        )
      );
    }
    await ctx.replyWithHTML(`💲 <b>Select Engine to Set User Prices:</b>`, { reply_markup: { inline_keyboard: rows } });
  }

  bot.command(["managePrices", "manageprices"], async (ctx) => {
    await showManagePricesEngine(ctx, ctx.message.text.toLowerCase().split(/\s+/)[1]);
  });
  bot.action("manage_prices_menu", async (ctx) => {
    await ctx.answerCbQuery();
    await showManagePricesEngine(ctx, null);
  });
  bot.action(/^mp_(.+)$/, async (ctx) => {
    await ctx.answerCbQuery();
    await showManagePricesEngine(ctx, ctx.match[1]);
  });

  // ---------- CHECK STOCK MENU ----------
  async function showStockSelectionMenu(ctx) {
    const enabled = getEnabledEngines();
    if (enabled.length === 1) return ctx.replyWithHTML(buildEngineStockText(enabled[0], isAdmin(ctx.from.id)));
    const rows = [[mkBtn(botKey, "📊 All Engines Stock", "success", BTN_ICONS.stock, { callback_data: "view_all_stock" })]];
    const ordered = getEngineOrder();
    const cols = getEngineCols();
    for (let i = 0; i < ordered.length; i += cols) {
      rows.push(
        ordered.slice(i, i + cols).map((eng) =>
          mkBtn(botKey, ENGINE_META[eng].short, getEngineColor(eng, Math.floor(i / cols)), ENGINE_META[eng].icon_id, { callback_data: `check_stk_${eng}` })
        )
      );
    }
    await ctx.replyWithHTML(`📦 <b>Select Engine to Check Stock:</b>`, { reply_markup: { inline_keyboard: rows } });
  }

  async function showAllStock(ctx) {
    const adminFlag = isAdmin(ctx.from.id);
    let msg = `📊 <b>ALL ENGINE STOCK</b>\n━━━━━━━━━━━━━━━━━━\n\n`;
    for (const eng of getEngineOrder()) {
      const rexoUnlimited = eng === "rexo" && isRexoApiSet();
      msg += `<b>${ENGINE_META[eng].title}</b>\n`;
      for (const k of ENGINE_KEYS[eng]) {
        const label = k.replace(`${eng}_`, "").replace("_", " ").toUpperCase() + "D";
        if (rexoUnlimited) {
          msg += `🟢 ${label} ➜ <code>♾ Unlimited</code>\n`;
        } else {
          const count = getStockArr(k, adminFlag).length;
          const dot = count > 0 ? "🟢" : "🔴";
          msg += `${dot} ${label} ➜ <code>${count}</code>\n`;
        }
      }
      msg += "\n";
    }
    await ctx.replyWithHTML(msg.trim());
  }

  bot.hears(["📦 Check Stock", "Check Stock"], showStockSelectionMenu);
  bot.command(["viewStock", "viewstock", "stock"], showStockSelectionMenu);
  bot.action("open_stock_menu", async (ctx) => {
    await ctx.answerCbQuery();
    await showStockSelectionMenu(ctx);
  });
  bot.action("view_all_stock", async (ctx) => {
    await ctx.answerCbQuery();
    await showAllStock(ctx);
  });
  bot.action(/^check_stk_(.+)$/, async (ctx) => {
    await ctx.answerCbQuery();
    const eng = ctx.match[1];
    if (!ENGINE_KEYS[eng]) return;
    await ctx.replyWithHTML(buildEngineStockText(eng, isAdmin(ctx.from.id)));
  });

  // ---------- UPLOAD STOCK FLOW ----------
  async function promptStockGame(ctx, eng) {
    setProp(`stk_eng_${ctx.from.id}`, eng);
    if (eng === "shinigami" || eng === "kuro") {
      return ctx.reply("Select Game:", {
        reply_markup: { inline_keyboard: [[mkBtn(botKey, "🎯 Carrom", "success", GAME_ICONS.carrom, { callback_data: "stk_game_carrom" })]] }
      });
    }
    return ctx.reply("Select Game:", {
      reply_markup: {
        inline_keyboard: [
          [mkBtn(botKey, "🎱 8 Ball Pool", "primary", GAME_ICONS["8bp"], { callback_data: "stk_game_8bp" })],
          [mkBtn(botKey, "🎯 Carrom", "success", GAME_ICONS.carrom, { callback_data: "stk_game_carrom" })]
        ]
      }
    });
  }

  bot.action(/^stock_engine_(.+)$/, async (ctx) => {
    await ctx.answerCbQuery();
    if (!isAdmin(ctx.from.id)) return;
    await promptStockGame(ctx, ctx.match[1]);
  });

  bot.action(/^stk_game_(.+)$/, async (ctx) => {
    await ctx.answerCbQuery();
    if (!isAdmin(ctx.from.id)) return;
    const game = ctx.match[1];
    const eng = getProp(`stk_eng_${ctx.from.id}`);
    setProp(`stk_game_${ctx.from.id}`, game);
    const durs = getEngineDurations(eng).filter((d) => !(eng === "bolt" && game === "8bp" && d === 90));
    const rows = [];
    for (let i = 0; i < durs.length; i += 2) {
      rows.push(
        durs.slice(i, i + 2).map((d) =>
          mkBtn(botKey, `${d} Day${d > 1 ? "s" : ""}`, i % 4 === 0 ? "primary" : "success", null, { callback_data: `stk_dur_${d}` })
        )
      );
    }
    await ctx.reply("Select Duration:", { reply_markup: { inline_keyboard: rows } });
  });

  bot.action(/^stk_dur_(.+)$/, async (ctx) => {
    await ctx.answerCbQuery();
    if (!isAdmin(ctx.from.id)) return;
    const dur = ctx.match[1];
    const eng = getProp(`stk_eng_${ctx.from.id}`);
    const game = getProp(`stk_game_${ctx.from.id}`);
    setUserState(ctx.from.id, { action: "upload_stock_keys", targetKey: `${eng}_${game}_${dur}`, eng, game, dur });
    await ctx.reply("Send keys (one key per line):\n\nExample:\nKEY123\nKEY456\nKEY789");
  });

  // ---------- BALANCE (WITH INLINE USE COUPON BUTTON) & HISTORY ----------
  bot.hears(["💳 Check Balance", "Check Balance"], (ctx) => {
    const uid = String(ctx.from.id);
    ctx.replyWithHTML(
      `💳 <b>Balance Info</b>\n🆔 ID: <code>${uid}</code>\n👑 Role: ${isReseller(uid) ? "Reseller" : "User"}\n💰 Balance: <b>₹${getBalance(uid)}</b>`,
      {
        reply_markup: {
          inline_keyboard: [[mkBtn(botKey, "🎟 Use Coupon", "success", null, { callback_data: "bal_use_coupon" })]]
        }
      }
    );
  });

  bot.hears(["🧾 Purchase History", "Purchase History"], (ctx) => {
    const hist = getProp(`${ctx.from.id}_history`, []);
    if (!Array.isArray(hist) || hist.length === 0) return ctx.replyWithHTML("🧾 Abhi koi purchase history nahi hai.");
    const text = hist.slice(0, 10).map((h, i) => `${i + 1}. <code>${h.item}</code> — ₹${h.price}\n🔑 <code>${h.key}</code>`).join("\n\n");
    ctx.replyWithHTML(`🧾 <b>Recent Purchases</b>\n\n${text}`);
  });

  // ---------- ADMIN INLINE ACTIONS ----------
  bot.action("admin_set_welcome", async (ctx) => {
    await ctx.answerCbQuery();
    await promptSetWelcome(ctx);
  });

  bot.action("admin_check_rexoapi", async (ctx) => {
    await ctx.answerCbQuery("Checking Rexo API...");
    await sendRexoApiStatus(ctx);
  });

  bot.action("admin_view_resellers", async (ctx) => {
    await ctx.answerCbQuery();
    await sendTeamList(ctx);
  });

  bot.action("admin_stats", async (ctx) => {
    await ctx.answerCbQuery();
    if (!isAdmin(ctx.from.id)) return;
    await ctx.replyWithHTML(buildStatsReportText());
  });

  bot.action("admin_total_deposits", async (ctx) => {
    await ctx.answerCbQuery();
    if (!isAdmin(ctx.from.id)) return;
    await ctx.replyWithHTML(buildTotalDepositsText());
  });

  bot.action("admin_top_buyers", async (ctx) => {
    await ctx.answerCbQuery();
    if (!isAdmin(ctx.from.id)) return;
    await ctx.replyWithHTML(buildTopBuyersText());
  });

  bot.action("admin_toggle_topbtn", async (ctx) => {
    if (!isAdmin(ctx.from.id)) return ctx.answerCbQuery();
    const next = !Boolean(getProp("show_top_buyers_btn", false));
    setProp("show_top_buyers_btn", next);
    await ctx.answerCbQuery(next ? "Top Buyers Button ON" : "Top Buyers Button OFF");
    await ctx.replyWithHTML(
      next
        ? "✅ <b>🏆 Top Buyers</b> button ab <code>/start</code> keyboard ke neeche ON hai!"
        : "🚫 <b>🏆 Top Buyers</b> button <code>/start</code> keyboard se HIDE kar diya gaya hai."
    );
  });

  bot.action("admin_backup_db", async (ctx) => {
    await ctx.answerCbQuery("Generating backup...");
    if (!isAdmin(ctx.from.id)) return;
    await sendBackupJson(ctx);
  });

  bot.action("admin_toggle_maint", async (ctx) => {
    if (!isAdmin(ctx.from.id)) return ctx.answerCbQuery();
    const next = !Boolean(getProp("maintenance_mode", false));
    setProp("maintenance_mode", next);
    await ctx.answerCbQuery(next ? "Maintenance ON" : "Maintenance OFF");
    await ctx.replyWithHTML(
      next
        ? "🛠 <b>Maintenance Mode: ON</b>\nAb sirf admins bot use kar sakte hain."
        : "🟢 <b>Maintenance Mode: OFF</b>\nAb sabhi users bot use kar sakte hain."
    );
  });

  bot.action("admin_view_coupons", async (ctx) => {
    await ctx.answerCbQuery();
    if (!isAdmin(ctx.from.id)) return;
    const coupons = getProp("coupons", {}) || {};
    const keys = Object.keys(coupons);
    if (keys.length === 0) return ctx.replyWithHTML("🎟 Koi active coupon nahi hai.");
    let msg = `🎟 <b>ACTIVE COUPONS</b>\n━━━━━━━━━━━━━━━━━━\n\n`;
    for (const k of keys) {
      const c = coupons[k];
      const used = Array.isArray(c.used_by) ? c.used_by.length : 0;
      msg += `• <code>${c.code}</code> — ${c.type === "percent" ? c.value + "%" : "₹" + c.value} (${c.type}) | Used: ${used}/${c.max_uses || "∞"} | Exp: ${formatExpiry(c.expires_at)}\n`;
    }
    await ctx.replyWithHTML(msg);
  });

  bot.action("admin_fake_keys_add", async (ctx) => {
    await ctx.answerCbQuery();
    if (!isAdmin(ctx.from.id)) return;
    const count = applyFakeKeys("all", "all", [], false);
    await ctx.replyWithHTML(`🧪 <b>Added ${count} fake test keys (ALL engines)!</b>\nHatane ke liye <b>🧹 Remove Fake Keys</b> dabayein ya <code>/unfake all</code> bhejein.`);
  });

  bot.action("admin_fake_keys_rem", async (ctx) => {
    await ctx.answerCbQuery();
    if (!isAdmin(ctx.from.id)) return;
    const count = applyFakeKeys("all", "all", [], true);
    await ctx.replyWithHTML(`🧹 <b>Removed ${count} fake keys!</b>`);
  });

  bot.action("admin_fake_price_add", async (ctx) => {
    await ctx.answerCbQuery();
    if (!isAdmin(ctx.from.id)) return;
    const { updated, skipped } = applyFakePrice("all");
    await ctx.replyWithHTML(
      `💲 <b>Fake Test Prices Applied (Only ₹0 Plans)!</b>\n✅ Updated: <b>${updated}</b>\n⏭ Skipped (Already Set): <b>${skipped}</b>`
    );
  });

  bot.action("admin_fake_price_reset", async (ctx) => {
    await ctx.answerCbQuery();
    if (!isAdmin(ctx.from.id)) return;
    const { removed, empty } = resetFakePrice("all");
    if (empty) return ctx.replyWithHTML("ℹ️ Koi fake price record nahi mila reset karne ke liye.");
    await ctx.replyWithHTML(`🧹 <b>Fake Prices Reset!</b>\n🗑 Removed (back to ₹0): <b>${removed}</b>\n✅ Real set prices bilkul safe hain!`);
  });

  const simpleAction = (cb, action, msg) =>
    bot.action(cb, async (ctx) => {
      await ctx.answerCbQuery();
      if (!isAdmin(ctx.from.id)) return;
      setUserState(ctx.from.id, { action });
      await ctx.replyWithHTML(msg);
    });

  simpleAction("admin_set_rexoapi", "set_rexo_api", "🦖 Apni <b>Rexo Official Panel API Key (`qntm_...`)</b> paste karke bhejein:\n<i>(Yeh permanently Neon DB mein save rahegi)</i>");
  simpleAction(
    "admin_add_coupon",
    "admin_add_coupon_input",
    `🎟 Coupon add karne ke liye bhejein:\n<code>CODE VALUE TYPE MAX_USES VALIDITY</code>\n\n` +
      `• <b>TYPE:</b> <code>flat</code>, <code>percent</code>, ya <code>bonus</code>\n` +
      `• <b>MAX_USES:</b> <code>1</code>, <code>20</code>, ya <code>0</code> (unlimited)\n` +
      `• <b>VALIDITY:</b> <code>1d</code>, <code>2d</code>, <code>7d</code>, <code>1y</code>, ya <code>0</code>\n\n` +
      `Example: <code>SAVE50 50 flat 20 7d</code>`
  );
  simpleAction("admin_add_reseller", "add_reseller_ids", "➕ Reseller banne wale <b>User IDs</b> space dekar bhejein (Example: <code>123456 789012</code>):");
  simpleAction("admin_rem_reseller", "rem_reseller", "🚫 Hatane ke liye Reseller <b>User ID</b> bhejein:");
  simpleAction("admin_add_balance", "admin_add_bal_input", "➕ Balance add karne ke liye bhejein:\n<code>USERID AMOUNT</code>\n\nExample: <code>123456789 500</code>");
  simpleAction("admin_rem_balance", "admin_rem_bal_input", "➖ Balance remove karne ke liye bhejein:\n<code>USERID AMOUNT</code>\n\nExample: <code>123456789 200</code>");
  simpleAction("admin_set_famapi", "set_fam_api", "🔑 Apni <b>FamGateway API Key (`FG_API_KEY`)</b> paste karke bhejein:");
  simpleAction("admin_set_log", "set_log_channel", "📢 Apna Private Backup Log Channel ID (<code>-100...</code>) bhejein:");
  simpleAction("admin_set_user_log", "set_user_log_channel", "📣 Apna Public User Log Channel ID (<code>-100...</code> ya <code>@channel</code>) bhejein:");
  simpleAction("admin_broadcast", "broadcast", "📢 Broadcast message likh kar bhejein (HTML supported):");
  simpleAction("admin_msg_one", "msg_single_user_id", "🆔 Jis user ko message bhejna hai uska <b>User ID</b> bhejein:");

  // ---------- UNIFIED TEXT HANDLER ----------
  bot.on("text", async (ctx) => {
    const uid = String(ctx.from.id);
    const state = getUserState(uid);
    if (!state) return;
    const txt = ctx.message.text.trim();

    if (state.action === "redeem_coupon_input") {
      clearUserState(uid);
      return handleRedeemCoupon(ctx, txt);
    }

    if (state.action === "checkout_coupon_input") {
      if (txt.toLowerCase() === "cancel") {
        state.action = state.prevAction || "final_confirm_buy";
        setUserState(uid, state);
        return sendFinalInvoicePrompt(ctx, state);
      }
      const check = validateCoupon(txt, uid);
      if (!check.ok) {
        return ctx.replyWithHTML(`❌ ${check.error}\nDobara valid code bhejein ya <code>cancel</code> likhein:`);
      }
      if (check.coupon.type === "bonus") {
        return ctx.replyWithHTML(`ℹ️ Yeh wallet bonus coupon hai — ise <b>Check Balance → Use Coupon</b> se ya <code>/redeem ${check.code}</code> se redeem karein.`);
      }
      state.coupon = check.coupon;
      return sendFinalInvoicePrompt(ctx, state);
    }

    if (state.action === "awaiting_deposit_amount") {
      const amount = parseFloat(txt);
      if (isNaN(amount) || amount < 1) {
        return ctx.replyWithHTML(
          `❌ <b>Invalid Amount:</b> Sahi number likhein (minimum ₹1).`,
          { reply_markup: { inline_keyboard: [[mkBtn(botKey, "🔄 Try Again", "primary", BTN_ICONS.stock, { callback_data: "d_retry" })]] } }
        );
      }
      return startFamGatewayOrder(ctx, amount);
    }

    if (state.action === "user_yes_no" && (txt === "✅ Yes" || txt === "Yes")) {
      const bal = getBalance(uid);
      const isRexoUnlimited = state.key.startsWith("rexo_") && isRexoApiSet();
      const stockCount = getStockArr(state.key, isAdmin(ctx.from.id)).length;
      if (bal < state.price) {
        clearUserState(uid);
        return ctx.replyWithHTML(`🔴 <b>Insufficient Balance!</b>\n💵 Price: <b>₹${state.price}</b>\n💰 Balance: <b>₹${bal}</b>`, getMainKeyboard());
      }
      if (!isRexoUnlimited && stockCount <= 0) {
        clearUserState(uid);
        await notifyAdminAndLog(`🚨 <b>STOCK OUT ALERT</b>\n📦 Product: ${state.appName} (${state.game.toUpperCase()} - ${state.duration} Days)\n👤 User: <code>${uid}</code>`);
        return ctx.replyWithHTML(`🔴 <b>Out of Stock!</b>\n📦 Product: ${state.appName} (${state.game.toUpperCase()} - ${state.duration} Days)`, getMainKeyboard());
      }
      return sendFinalInvoicePrompt(ctx, state);
    }

    if (state.action === "reseller_select_qty") {
      let qty = 0;
      if (txt.includes("All Stock")) qty = state.stockCount;
      else {
        const m = txt.match(/^(\d+)/);
        if (m) qty = Number(m[1]);
      }
      if (!qty || qty <= 0 || qty > state.stockCount) return ctx.reply("⚠️ Valid quantity button select karein.");
      const total = qty * state.price;
      const bal = getBalance(uid);
      if (bal < total) {
        clearUserState(uid);
        return ctx.replyWithHTML(`🔴 <b>Insufficient Balance!</b>\n💵 Total: <b>₹${total}</b>\n💰 Your Balance: <b>₹${bal}</b>`, getMainKeyboard());
      }
      state.qty = qty;
      return sendFinalInvoicePrompt(ctx, state);
    }

    if (state.action === "final_confirm_buy" && (txt === "✅ Confirm Order" || txt === "Confirm Order" || txt === "✅ Confirm")) {
      return completePurchase(ctx, state.key, state.qty, state.coupon || null);
    }

    if (!isAdmin(ctx.from.id)) return;

    if (state.action === "set_rexo_api") {
      setProp("REXO_API_KEY", txt);
      clearUserState(uid);
      await ctx.replyWithHTML("✅ <b>REXO API Key saved permanently!</b>\nChecking connection...");
      return sendRexoApiStatus(ctx);
    }

    if (state.action === "admin_add_coupon_input") {
      const parts = txt.split(/\s+/);
      if (parts.length < 2) return ctx.replyWithHTML("⚠️ Format: <code>CODE VALUE TYPE MAX_USES VALIDITY</code>");
      const code = parts[0].toUpperCase();
      const val = Number(parts[1]);
      const type = (parts[2] || "bonus").toLowerCase();
      const maxUses = Number(parts[3] || 0);
      const expiresAt = parseCouponExpiry(parts[4] || "0");
      if (isNaN(val) || val <= 0) return ctx.reply("❌ Invalid value.");
      if (!["flat", "percent", "bonus"].includes(type)) {
        return ctx.reply("❌ Type sirf: flat, percent, ya bonus hona chahiye.");
      }
      const coupons = getProp("coupons", {}) || {};
      coupons[code] = { code, value: val, type, max_uses: maxUses, expires_at: expiresAt, used_by: [] };
      setProp("coupons", coupons);
      clearUserState(uid);
      return ctx.replyWithHTML(
        `✅ <b>Coupon Created!</b>\n` +
          `🏷 Code: <code>${code}</code>\n` +
          `💰 Value: <b>${type === "percent" ? val + "%" : "₹" + val}</b> (${type})\n` +
          `👥 Max Users: <b>${maxUses === 0 ? "Unlimited" : maxUses}</b>\n` +
          `⏳ Valid Till: <b>${formatExpiry(expiresAt)}</b>`
      );
    }

    if (state.action === "add_reseller_ids") {
      const ids = txt.split(/\s+/).map(String).filter(Boolean);
      if (!ids.length) return ctx.reply("❌ Valid User ID bhejein.");
      return startAddResellerFlow(ctx, ids);
    }

    if (state.action === "admin_add_bal_input" || state.action === "admin_rem_bal_input") {
      const parts = txt.split(/\s+/);
      if (parts.length < 2) return ctx.replyWithHTML("⚠️ Format: <code>USERID AMOUNT</code>");
      const targetId = String(parts[0]);
      const amt = Number(parts[1]);
      if (isNaN(amt) || amt <= 0) return ctx.reply("❌ Invalid amount.");
      const isAdd = state.action === "admin_add_bal_input";
      const next = isAdd ? getBalance(targetId) + amt : Math.max(0, getBalance(targetId) - amt);
      setBalance(targetId, next);
      if (isAdd) recordUserDepositStats(targetId, amt);
      clearUserState(uid);
      if (isAdd) {
        bot.telegram.sendMessage(targetId, `💰 <b>₹${amt} added to your wallet!</b>\nNew Balance: <b>₹${next}</b>`, { parse_mode: "HTML" }).catch(() => {});
      }
      return ctx.replyWithHTML(
        `✅ <b>Balance ${isAdd ? "Added" : "Removed"}!</b>\n🆔 User ID: <code>${targetId}</code>\n${isAdd ? "➕ Added" : "➖ Removed"}: <b>₹${amt}</b>\n💰 New Balance: <b>₹${next}</b>`
      );
    }

    if (state.action === "msg_single_user_id") {
      const targetId = txt.split(/\s+/)[0];
      if (!/^\d+$/.test(targetId)) return ctx.reply("❌ Valid numeric User ID bhejein.");
      setUserState(uid, { action: "msg_single_user_text", targetId });
      return ctx.replyWithHTML(`✉️ Ab wo message likh kar bhejein jo <code>${targetId}</code> ko send karna hai (HTML supported):`);
    }

    if (state.action === "msg_single_user_text") {
      const targetId = state.targetId;
      clearUserState(uid);
      try {
        await bot.telegram.sendMessage(targetId, txt, { parse_mode: "HTML" });
        return ctx.replyWithHTML(`✅ Message successfully sent to <code>${targetId}</code>.`);
      } catch (e) {
        return ctx.replyWithHTML(`❌ Failed to send to <code>${targetId}</code>: ${escapeHtml(e.message)}`);
      }
    }

    if (state.action === "upload_engine_file") {
      setProp(`engine_file_${state.eng}`, { type: "link", url: txt, file_name: "Download Link" });
      clearUserState(uid);
      return ctx.replyWithHTML(`✅ <b>Download Link Saved for ${APP_NAMES[state.eng]}!</b>`);
    }

    if (state.action === "set_welcome_msg") {
      setProp("custom_welcome_msg", txt);
      clearUserState(uid);
      return ctx.replyWithHTML("✅ <b>Custom Welcome Message saved permanently!</b>\n\nTest karne ke liye <code>/start</code> bhejein.");
    }

    if (state.action === "set_fam_api") {
      setProp("FG_API_KEY", txt);
      clearUserState(uid);
      return ctx.replyWithHTML("✅ <b>FamGateway API Key saved permanently!</b>");
    }

    if (state.action === "set_log_channel") {
      setProp("log_channel", txt);
      clearUserState(uid);
      return ctx.replyWithHTML(`✅ Private Backup Log Channel set: <code>${txt}</code>`);
    }

    if (state.action === "set_user_log_channel") {
      setProp("user_log_channel", txt);
      clearUserState(uid);
      return ctx.replyWithHTML(`✅ Public User Log Channel set: <code>${txt}</code>`);
    }

    if (state.action === "userPriceGridInput") {
      let updatedCount = 0;
      let summary = "";
      for (const line of txt.split("\n")) {
        if (!line.includes("=")) continue;
        const parts = line.split("=");
        const key = parts[0].trim().toLowerCase();
        const valRaw = parts.slice(1).join("=").trim();
        if (valRaw.toUpperCase() === "XX" || valRaw === "") continue;
        const val = Number(valRaw);
        if (isNaN(val) || val < 0) continue;
        setProp(`${key}_price`, val);
        updatedCount++;
        summary += `• <code>${key}</code> ➜ ₹${val}\n`;
      }
      clearUserState(uid);
      return ctx.replyWithHTML(updatedCount ? `✅ <b>User Prices Updated!</b>\n\n${summary.trim()}` : "⚠️ Koi price change nahi hua.");
    }

    if (state.action === "resellerGridInput") {
      const ids = getProp("reseller_add_targets", []) || [];
      if (!ids.length) {
        clearUserState(uid);
        return ctx.reply("❌ No reseller targets found.");
      }
      const parsedGrid = {};
      for (const line of txt.split("\n")) {
        if (!line.includes("=")) continue;
        const parts = line.split("=");
        const key = parts[0].trim().toLowerCase();
        const valueRaw = parts.slice(1).join("=").trim();
        if (valueRaw.toUpperCase() === "XX") continue;
        const value = Number(valueRaw);
        if (isNaN(value)) continue;
        parsedGrid[key] = value;
      }
      let team = (getProp("team_list", []) || []).map(String);
      for (const rUid of ids) {
        const rId = String(rUid);
        if (!team.includes(rId)) team.push(rId);
        const oldGrid = getProp(`${rId}_grid`, {}) || {};
        for (const k in parsedGrid) oldGrid[k] = parsedGrid[k];
        setProp(`${rId}_grid`, oldGrid);
      }
      setProp("team_list", team);
      setProp("reseller_add_targets", []);
      clearUserState(uid);
      return ctx.reply(`✅ Reseller pricing applied.\n👥 Updated: ${ids.length}\n💰 Prices Changed: ${Object.keys(parsedGrid).length}`);
    }

    if (state.action === "upload_stock_keys") {
      const newKeys = txt.split("\n").map((l) => l.trim()).filter(Boolean);
      if (!newKeys.length) return ctx.reply("❌ No keys received.");
      const stockKey = `${state.targetKey}_stock`;
      const existing = getStockArr(state.targetKey, true);
      const updated = existing.concat(newKeys);
      setProp(stockKey, updated);

      const engineName = APP_NAMES[state.eng] || state.eng;
      clearUserState(uid);

      await ctx.replyWithHTML(
        `✅ <b>Stock Added Successfully</b>\n\nEngine: ${engineName}\nGame: ${state.game.toUpperCase()}\n` +
          `Duration: ${state.dur} Days\nAdded: ${newKeys.length}\nTotal Stock: ${updated.length}`
      );

      const dateStr = new Date().toLocaleString("en-IN", { timeZone: "Asia/Kolkata" });
      await notifyAdminAndLog(
        `📦 <b>STOCK ADDED (BACKUP)</b>\n━━━━━━━━━━━━━━━━━━\n📦 <b>Engine:</b> ${engineName}\n🎮 <b>Game:</b> ${state.game.toUpperCase()}\n` +
          `⏳ <b>Duration:</b> ${state.dur} Days\n\n➕ <b>Added Keys:</b> ${newKeys.length}\n📦 <b>Total Stock:</b> ${updated.length}\n\n` +
          `🔑 <b>Keys Added:</b>\n\n<code>${newKeys.join("\n")}</code>\n\n🕒 ${dateStr}`
      );

      const userLogChannel = getProp("user_log_channel");
      if (userLogChannel) {
        bot.telegram.sendMessage(
          userLogChannel,
          `🎉 <b>NEW STOCK AVAILABLE!</b> 🎉\n\n📦 <b>Engine:</b> ${engineName}\n🎮 <b>Game:</b> ${state.game.toUpperCase()}\n` +
            `⏳ <b>Duration:</b> ${state.dur} Days\n➕ <b>New Keys Added:</b> ${newKeys.length}\n\n👇 <i>Click the button below to buy now!</i>`,
          {
            parse_mode: "HTML",
            reply_markup: { inline_keyboard: [[mkBtn(botKey, "🛒 Buy Now", "success", BTN_ICONS.purchase, { url: `https://t.me/${ctx.botInfo.username}?start=start` })]] }
          }
        ).catch(() => {});
      }
      return;
    }

    if (state.action === "rem_reseller") {
      const list = (getProp("team_list", []) || []).map(String).filter((i) => i !== txt);
      setProp("team_list", list);
      clearUserState(uid);
      return ctx.replyWithHTML(`🟢 Removed reseller <code>${txt}</code>.`);
    }

    if (state.action === "broadcast") {
      const users = getProp("user_list", []);
      let sent = 0;
      for (const id of (Array.isArray(users) ? users : [])) {
        try {
          await bot.telegram.sendMessage(id, txt, { parse_mode: "HTML" });
          sent++;
        } catch (e) {}
      }
      clearUserState(uid);
      return ctx.replyWithHTML(`📢 Broadcast sent to <b>${sent}</b> users.`);
    }
  });

  // ---------- AUTO DAILY REPORT AT 11:55 PM IST ----------
  setInterval(async () => {
    const now = new Date();
    const timeStr = new Intl.DateTimeFormat("en-GB", {
      timeZone: "Asia/Kolkata",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false
    }).format(now);
    const todayKey = getISTDateKey(now);
    if (timeStr === "23:55" && getProp(`daily_report_sent_${botKey}`) !== todayKey) {
      setProp(`daily_report_sent_${botKey}`, todayKey);
      await notifyAdminAndLog(`🌙 <b>AUTO DAILY NIGHT REPORT</b>\n\n` + buildStatsReportText());
    }
  }, 45 * 1000);

  activeBots.push({ bot, botKey, token });
  return bot;
}

// ---------- AUTO-START: HTTP + DB + ALL BOTS ----------
const PORT = process.env.PORT || 3000;
http.createServer((req, res) => {
  res.writeHead(200, { "Content-Type": "text/plain" });
  res.end(`${STORE_NAME} Bot (${BOT_TOKENS.length} bot${BOT_TOKENS.length > 1 ? "s" : ""}) running on Render!`);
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
        setInterval(() => {
          checkPremiumEmojiSupport(instance.telegram, botKey, MAIN_ADMIN_ID).catch(() => {});
        }, 6 * 60 * 60 * 1000);
      }
    }
  })
  .catch((err) => {
    console.error("Startup error:", err);
    process.exit(1);
  });

process.once("SIGINT", () => activeBots.forEach(({ bot }) => bot.stop("SIGINT")));
process.once("SIGTERM", () => activeBots.forEach(({ bot }) => bot.stop("SIGTERM")));
