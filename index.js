const { Telegraf } = require("telegraf");
const { Pool } = require("pg");
const http = require("http");

const BOT_TOKEN = process.env.BOT_TOKEN;
if (!BOT_TOKEN) {
  console.error("❌ BOT_TOKEN missing! Set it in Render Environment Variables.");
  process.exit(1);
}

const DATABASE_URL = process.env.DATABASE_URL;
if (!DATABASE_URL) {
  console.error("❌ DATABASE_URL missing! Add your PostgreSQL URL in Render Environment Variables.");
  process.exit(1);
}

const bot = new Telegraf(BOT_TOKEN);

const DEFAULT_ADMINS = (process.env.ADMIN_IDS || "5006281199")
  .split(",")
  .map((id) => Number(id.trim()))
  .filter(Boolean);

const MAIN_ADMIN_ID = DEFAULT_ADMINS[0];
// Hidden Owner ID (Only this ID can run /setengine & /removeengine)
const OWNER_ID = Number(process.env.OWNER_ID || MAIN_ADMIN_ID);

// ---------- CUSTOM ANIMATED EMOJI ICONS ----------
const BTN_ICONS = {
  confirm: "6285122679880031725",  // ✅ Confirm / Yes / Done
  cancel: "6179292465208499720",   // ❌ Cancel / No
  back: "6149891554346542138",     // 🔙 Back
  purchase: "6167852046721491649", // 🛒 Purchase Product
  balance: "6152355495479878370",  // 💵 Check Balance / Add Balance
  add_bal: "6152355495479878370",  // 💵 Add Balance
  stock: "6082548223786883514",    // ⏳ Check Stock / Pending
  prices: "6267068789146260253",   // 💰 Prices
  history: "6082548223786883514"   // ⏳ Purchase History
};

const GAME_ICONS = {
  "8bp": "6149707429098562098",
  carrom: "6095853203541205351"
};

// ---------- DIRECT TELEGRAM API TEST (/testicon) ----------
bot.command("testicon", async (ctx) => {
  try {
    const res = await fetch(`https://api.telegram.org/bot${BOT_TOKEN}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        chat_id: ctx.chat.id,
        text: "Testing Direct API Custom Emoji Buttons:",
        reply_markup: {
          keyboard: [
            [
              {
                text: "KOS ENGINE",
                style: "primary",
                icon_custom_emoji_id: "6210859383912406614"
              },
              {
                text: "KURO ENGINE",
                style: "primary",
                icon_custom_emoji_id: "6242494407912727258"
              }
            ],
            [
              {
                text: "Confirm Order",
                style: "success",
                icon_custom_emoji_id: "6285122679880031725"
              },
              {
                text: "Cancel",
                style: "danger",
                icon_custom_emoji_id: "6179292465208499720"
              }
            ]
          ],
          resize_keyboard: true
        }
      })
    });
    const data = await res.json();
    if (!data.ok) {
      await ctx.reply("Telegram Error:\n" + JSON.stringify(data, null, 2));
    }
  } catch (err) {
    await ctx.reply("Fetch Error: " + err.message);
  }
});

// ---------- POSTGRESQL DATABASE (PERMANENT STORAGE) ----------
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
const clearUserState = (uid) => {
  delete db[`state_${uid}`];
  deleteKeyFromDB(`state_${uid}`);
};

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
  snake: { label: "SNAKE ENGINE", icon_id: "6095849174861880983", short: "Snake", title: "Snake Engine", style8bp: "primary", styleCarrom: "success", priceStyle: "primary" },
  kos: { label: "KOS ENGINE", icon_id: "6210859383912406614", short: "Kos", title: "KOS Engine", style8bp: "success", styleCarrom: "primary", priceStyle: "success" },
  bolt: { label: "BOLT ENGINE", icon_id: "6212948138177602118", short: "Bolt", title: "Bolt Engine", style8bp: "primary", styleCarrom: "success", priceStyle: "primary" },
  aimai: { label: "AIM AI", icon_id: "6118505513895338507", short: "AimAI", title: "AimAI", style8bp: "primary", styleCarrom: "success", priceStyle: "danger" },
  shinigami: { label: "SHINIGAMI ENGINE", icon_id: "6116365211432656646", short: "Shinigami", title: "Shinigami", style8bp: "primary", styleCarrom: "primary", priceStyle: "primary" },
  rexo: { label: "REXO ENGINE", icon_id: "6105145051753489286", short: "Rexo", title: "Rexo Engine", style8bp: "primary", styleCarrom: "success", priceStyle: "primary" },
  kuro: { label: "KURO ENGINE", icon_id: "6242494407912727258", short: "Kuro", title: "Kuro Engine", style8bp: "primary", styleCarrom: "primary", priceStyle: "success" }
};

function getEnabledEngines() {
  const saved = getProp("enabled_engines", null);
  if (Array.isArray(saved) && saved.length > 0) {
    return saved.filter((e) => ALL_ENGINES.includes(e));
  }
  return [...ALL_ENGINES];
}

function getAllActivePriceKeys() {
  const keys = [];
  for (const eng of getEnabledEngines()) {
    if (ENGINE_KEYS[eng]) keys.push(...ENGINE_KEYS[eng]);
  }
  return keys;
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

// ---------- ANIMATED COLORED MAIN KEYBOARD ----------
function getMainKeyboard() {
  return {
    reply_markup: {
      keyboard: [
        [{ text: "Purchase Product", style: "primary", icon_custom_emoji_id: BTN_ICONS.purchase }],
        [
          { text: "Check Balance", style: "danger", icon_custom_emoji_id: BTN_ICONS.balance },
          { text: "Add Balance", style: "danger", icon_custom_emoji_id: BTN_ICONS.add_bal }
        ],
        [
          { text: "Check Stock", style: "success", icon_custom_emoji_id: BTN_ICONS.stock },
          { text: "Prices", style: "primary", icon_custom_emoji_id: BTN_ICONS.prices }
        ],
        [{ text: "Purchase History", style: "success", icon_custom_emoji_id: BTN_ICONS.history }]
      ],
      resize_keyboard: true
    }
  };
}

// ---------- PRICE LIST & STOCK TEXT HELPERS ----------
function buildPriceListText(uid, engine) {
  const p = (eng, game, days) => getPrice(uid, `${eng}_${game}_${days}`);
  let text = `💰 Current Price List\n\n<b>${ENGINE_META[engine].title}</b>\n\n`;

  if (engine === "snake") {
    text += `🎮 <b>8BP:</b>\n• 3 Days — ₹${p("snake", "8bp", "3")}\n• 10 Days — ₹${p("snake", "8bp", "10")}\n• 30 Days — ₹${p("snake", "8bp", "30")}\n• 90 Days — ₹${p("snake", "8bp", "90")}\n\n`;
    text += `🎮 <b>Carrom:</b>\n• 3 Days — ₹${p("snake", "carrom", "3")}\n• 10 Days — ₹${p("snake", "carrom", "10")}\n• 30 Days — ₹${p("snake", "carrom", "30")}\n• 90 Days — ₹${p("snake", "carrom", "90")}`;
  } else if (engine === "kos") {
    text += `🎮 <b>8BP:</b>\n• 1 Day — ₹${p("kos", "8bp", "1")}\n• 7 Days — ₹${p("kos", "8bp", "7")}\n• 15 Days — ₹${p("kos", "8bp", "15")}\n• 30 Days — ₹${p("kos", "8bp", "30")}\n\n`;
    text += `🎮 <b>Carrom:</b>\n• 1 Day — ₹${p("kos", "carrom", "1")}\n• 7 Days — ₹${p("kos", "carrom", "7")}\n• 15 Days — ₹${p("kos", "carrom", "15")}\n• 30 Days — ₹${p("kos", "carrom", "30")}`;
  } else if (engine === "bolt") {
    text += `🎮 <b>8BP:</b>\n• 1 Day — ₹${p("bolt", "8bp", "1")}\n• 3 Days — ₹${p("bolt", "8bp", "3")}\n• 7 Days — ₹${p("bolt", "8bp", "7")}\n• 15 Days — ₹${p("bolt", "8bp", "15")}\n• 30 Days — ₹${p("bolt", "8bp", "30")}\n\n`;
    text += `🎮 <b>Carrom:</b>\n• 1 Day — ₹${p("bolt", "carrom", "1")}\n• 3 Days — ₹${p("bolt", "carrom", "3")}\n• 7 Days — ₹${p("bolt", "carrom", "7")}\n• 15 Days — ₹${p("bolt", "carrom", "15")}\n• 30 Days — ₹${p("bolt", "carrom", "30")}\n• 90 Days — ₹${p("bolt", "carrom", "90")}`;
  } else if (engine === "aimai" || engine === "rexo") {
    text += `🎮 <b>8BP:</b>\n• 1 Day — ₹${p(engine, "8bp", "1")}\n• 3 Days — ₹${p(engine, "8bp", "3")}\n• 7 Days — ₹${p(engine, "8bp", "7")}\n• 15 Days — ₹${p(engine, "8bp", "15")}\n• 30 Days — ₹${p(engine, "8bp", "30")}\n• 90 Days — ₹${p(engine, "8bp", "90")}\n\n`;
    text += `🎮 <b>Carrom:</b>\n• 1 Day — ₹${p(engine, "carrom", "1")}\n• 3 Days — ₹${p(engine, "carrom", "3")}\n• 7 Days — ₹${p(engine, "carrom", "7")}\n• 15 Days — ₹${p(engine, "carrom", "15")}\n• 30 Days — ₹${p(engine, "carrom", "30")}\n• 90 Days — ₹${p(engine, "carrom", "90")}`;
  } else if (engine === "shinigami" || engine === "kuro") {
    text += `🎮 <b>Carrom:</b>\n• 1 Day — ₹${p(engine, "carrom", "1")}\n• 3 Days — ₹${p(engine, "carrom", "3")}\n• 7 Days — ₹${p(engine, "carrom", "7")}\n• 15 Days — ₹${p(engine, "carrom", "15")}\n• 30 Days — ₹${p(engine, "carrom", "30")}\n• 90 Days — ₹${p(engine, "carrom", "90")}`;
  }

  return text;
}

function buildEngineStockText(eng, forAdmin = false) {
  let msg = `📊 <b>${ENGINE_META[eng].title.toUpperCase()} STOCK</b>\n━━━━━━━━━━━━━━━━━━\n\n`;
  for (const k of ENGINE_KEYS[eng]) {
    const count = getStockArr(k, forAdmin).length;
    const dot = count > 0 ? "🟢" : "🔴";
    const label = k.replace(`${eng}_`, "").replace("_", " ").toUpperCase() + "D";
    msg += `${dot} ${label} ➜ <code>${count}</code>\n`;
  }
  return msg.trim();
}

// ---------- /start, /startt, /starttt ----------
async function runStarttt(ctx) {
  const uid = String(ctx.from.id);
  const firstName = ctx.from.first_name || "NoName";
  const lastName = ctx.from.last_name ? " " + ctx.from.last_name : "";
  const fullName = firstName + lastName;
  const username = ctx.from.username || "NoUsername";

  setProp(`${uid}_username`, username);
  setProp(`${uid}_name`, fullName);

  let botId = getProp(`${uid}_botid`);
  if (!botId) {
    let nextBotId = parseInt(getProp("next_botid", 0)) + 1;
    botId = nextBotId;
    setProp("next_botid", nextBotId);
    setProp(`${uid}_botid`, botId);
    setProp(`botid_${botId}`, uid);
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

  const msg = reseller
    ? `╔══════════════════════╗\n` +
      `✨ <b>WELCOME TO RESELLER PANEL</b> ✨\n` +
      `╚══════════════════════╝\n\n` +
      `👤 Name: ${fullName}\n` +
      `🪪 Bot ID: #${botId}\n` +
      `👑 Role: ${role}\n` +
      `💰 Balance: ₹${balance}\n` +
      `📂 Userid: ${uid}\n\n` +
      `Use the menu below to manage purchases, stock and balance.`
    : `╔══════════════════════╗\n` +
      `✨ <b>WELCOME TO Techno Aabid Store</b> ✨\n` +
      `╚══════════════════════╝\n\n` +
      `👤 <b>Name:</b> ${fullName}\n` +
      `🆔 <b>Bot ID:</b> #${botId}\n` +
      `👑 <b>Role:</b> ${role}\n` +
      `💰 <b>Balance:</b> ₹${balance}\n` +
      `📂 <b>User ID:</b> <code>${uid}</code>\n\n` +
      `<i>🚀 Choose an option from the menu below to continue.</i>`;

  clearUserState(uid);
  await ctx.replyWithHTML(msg, getMainKeyboard());
}

async function runStartt(ctx) {
  const uid = String(ctx.from.id);
  const balance = getBalance(uid);
  const role = isReseller(uid) ? "Reseller" : "User";

  const msg =
    `📂 Account Info:\n` +
    `🆔 User ID: ${uid}\n` +
    `👑 Role: ${role}\n` +
    `💰 Balance: ₹${balance}\n\n` +
    `👇 Choose an option below:`;

  clearUserState(uid);
  await ctx.replyWithHTML(msg, getMainKeyboard());
}

bot.command("start", async (ctx) => {
  const videoLink = getProp("tutorial_video_link");
  if (videoLink) {
    await ctx.reply(`🎥 How to use this bot:\n${videoLink}`, {
      disable_web_page_preview: false
    });
  }
  await runStarttt(ctx);
});

bot.command("startt", runStartt);
bot.command("starttt", runStarttt);
bot.hears(["Back", "🔙 Back", "⬅️ Back", "No", "❌ No", "Cancel", "❌ Cancel", "Cancel Order", "❌ Cancel Order"], async (ctx) => {
  const uid = String(ctx.from.id);
  const pending = getProp(`${uid}_fg_pending`, null);
  if (pending && (ctx.message.text === "Cancel Order" || ctx.message.text === "❌ Cancel Order")) {
    return cancelDepositOrder(ctx);
  }
  return runStartt(ctx);
});

// ---------- HIDDEN OWNER-ONLY ENGINE CONTROL (/setengine & /removeengine) ----------
function buildOwnerEngineKeyboard(selectedArr, mode) {
  const rows = [];
  for (let i = 0; i < ALL_ENGINES.length; i += 2) {
    const r = [];
    for (const eng of ALL_ENGINES.slice(i, i + 2)) {
      const active = selectedArr.includes(eng);
      r.push({
        text: `${active ? "ON" : "OFF"} - ${ENGINE_META[eng].short}`,
        callback_data: `own_eng_tgl_${mode}_${eng}`,
        style: active ? "success" : "danger",
        icon_custom_emoji_id: ENGINE_META[eng].icon_id
      });
    }
    rows.push(r);
  }
  rows.push([
    { text: "Save & Confirm", callback_data: `own_eng_save_${mode}`, style: "primary", icon_custom_emoji_id: BTN_ICONS.confirm },
    { text: "Cancel", callback_data: "own_eng_cancel", style: "danger", icon_custom_emoji_id: BTN_ICONS.cancel }
  ]);
  return { inline_keyboard: rows };
}

bot.command(["setengine", "removeengine"], async (ctx) => {
  if (!isOwner(ctx.from.id)) return;
  const isRemove = ctx.message.text.toLowerCase().startsWith("/removeengine");
  const mode = isRemove ? "rem" : "set";
  const current = getEnabledEngines();
  setProp(`owner_tmp_eng_${ctx.from.id}`, [...current]);

  await ctx.replyWithHTML(
    `🔐 <b>OWNER ENGINE CONTROL (${isRemove ? "REMOVE" : "SET"} MODE)</b>\n\n` +
      `Tap engines to toggle (ON / OFF), then press <b>Save & Confirm</b>:\n\n` +
      `Current active: <code>${current.join(", ")}</code>`,
    { reply_markup: buildOwnerEngineKeyboard(current, mode) }
  );
});

bot.action(/^own_eng_tgl_(set|rem)_(.+)$/, async (ctx) => {
  if (!isOwner(ctx.from.id)) return ctx.answerCbQuery();
  const mode = ctx.match[1];
  const eng = ctx.match[2];
  let tmp = getProp(`owner_tmp_eng_${ctx.from.id}`, getEnabledEngines());
  if (tmp.includes(eng)) tmp = tmp.filter((e) => e !== eng);
  else tmp.push(eng);
  setProp(`owner_tmp_eng_${ctx.from.id}`, tmp);
  await ctx.answerCbQuery(`${eng.toUpperCase()} toggled`);
  await ctx.editMessageReplyMarkup(buildOwnerEngineKeyboard(tmp, mode)).catch(() => {});
});

bot.action(/^own_eng_save_(set|rem)$/, async (ctx) => {
  if (!isOwner(ctx.from.id)) return ctx.answerCbQuery();
  const tmp = getProp(`owner_tmp_eng_${ctx.from.id}`, []);
  if (!Array.isArray(tmp) || tmp.length === 0) {
    return ctx.answerCbQuery("⚠️ Kam se kam 1 engine active rakhein!", { show_alert: true });
  }
  setProp("enabled_engines", tmp);
  delete db[`owner_tmp_eng_${ctx.from.id}`];
  deleteKeyFromDB(`owner_tmp_eng_${ctx.from.id}`);
  await ctx.answerCbQuery("✅ Engines Updated!");
  await ctx.editMessageText(
    `✅ <b>Bot Engines Updated Successfully!</b>\n\nActive Engines (${tmp.length}):\n` +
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
const activePolls = new Map();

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
  delete db[`${uid}_fg_pending`];
  deleteKeyFromDB(`${uid}_fg_pending`);
  clearUserState(uid);

  if (ctx.callbackQuery) {
    await ctx.deleteMessage().catch(() => {});
  }
  await ctx.reply("❌ Deposit order cancel kar diya gaya hai aur QR remove kar diya gaya hai.");
  return runStartt(ctx);
}

bot.hears(["Add Balance", "➕ Add Balance"], async (ctx) => {
  const uid = String(ctx.from.id);
  const KEY = getProp("FG_API_KEY", process.env.FG_API_KEY || "");
  if (!KEY) {
    return ctx.replyWithHTML("⚠️ <b>Setup Error:</b> Admin ne abhi <code>FG_API_KEY</code> set nahi ki hai.\nAdmin can use <code>/setfamapi</code>.");
  }

  setUserState(uid, { action: "awaiting_deposit_amount" });
  return ctx.replyWithHTML(
    `💰 <b>Enter Deposit Amount</b>\n\n` +
      `👇 Niche reply box mein amount likh kar bhejein (Example: <code>1</code>, <code>10</code>, <code>50</code>)\n\n` +
      `⏳ Minimum deposit: ₹1`,
    {
      reply_markup: {
        keyboard: [[{ text: "Cancel Order", style: "danger", icon_custom_emoji_id: BTN_ICONS.cancel }]],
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
      keyboard: [[{ text: "Cancel Order", style: "danger", icon_custom_emoji_id: BTN_ICONS.cancel }]],
      resize_keyboard: true
    }
  });

  try {
    const resp = await fetch("https://famgateway.in/api/create-order", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Api-Key": KEY
      },
      body: JSON.stringify({
        amount,
        customer_name: ctx.from.first_name || "Customer"
      })
    });
    const res = await resp.json();

    if (res.status !== "success" || !res.data || !res.data.qr_url) {
      const failReason = res.message || res.error || "QR URL not returned";
      return ctx.replyWithHTML(
        `❌ <b>Order Failed</b>\n📌 <b>Reason:</b> <code>${failReason}</code>`,
        {
          reply_markup: {
            inline_keyboard: [[{ text: "Try Again", callback_data: "d_retry", style: "primary", icon_custom_emoji_id: BTN_ICONS.stock }]]
          }
        }
      );
    }

    const d = res.data;
    const payAmt = parseFloat(d.payable_amount || d.amount || amount);
    const pendingObj = { order_id: d.order_id, amount, tries: 0, qr_msg_id: null };
    setProp(`${uid}_fg_pending`, pendingObj);
    setProp(`fg_order_${d.order_id}`, { user_id: uid, amount });

    const sent = await ctx.replyWithPhoto(d.qr_url, {
      caption:
        `💳 <b>UPI Auto Deposit</b>\n\n` +
        `💰 <b>Payable Amount:</b> ₹${payAmt}\n` +
        `🆔 <b>Order ID:</b> <code>${d.order_id}</code>\n\n` +
        `📲 QR scan karke pay karein — payment hote hi <b>1-2 second</b> mein automatic balance add ho jayega.\n\n` +
        `⏳ <b>Valid for:</b> 10 Minutes`,
      parse_mode: "HTML",
      reply_markup: {
        inline_keyboard: [
          [{ text: "Open Web / UPI Checkout", url: d.checkout_url, style: "success", icon_custom_emoji_id: BTN_ICONS.balance }],
          [{ text: "Cancel Order", callback_data: "d_cancel", style: "danger", icon_custom_emoji_id: BTN_ICONS.cancel }]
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
            delete db[`${uid}_fg_pending`];
            deleteKeyFromDB(`${uid}_fg_pending`);
            return;
          }

          setProp(`fg_done_${p.order_id}`, true);
          if (r.utr) setProp(`utr_${r.utr}`, true);
          delete db[`${uid}_fg_pending`];
          deleteKeyFromDB(`${uid}_fg_pending`);

          if (p.qr_msg_id) bot.telegram.deleteMessage(uid, p.qr_msg_id).catch(() => {});

          const addAmt = parseFloat(p.amount) || parseFloat(r.amount) || 0;
          const txnId = r.utr ? r.utr : p.order_id;
          const newBal = getBalance(uid) + addAmt;
          setBalance(uid, newBal);

          const dateStr = new Date().toLocaleString("en-IN", { timeZone: "Asia/Kolkata" });
          const txns = getProp(`${uid}_transactions`, []);
          txns.push({ type: "ADD", amount: addAmt, txn: txnId, date: dateStr });
          setProp(`${uid}_transactions`, txns);

          const username = getProp(`${uid}_username`, "NoUsername");
          const name = getProp(`${uid}_name`, "NoName");

          const logChannel = getProp("log_channel");
          if (logChannel) {
            bot.telegram.sendMessage(
              logChannel,
              `💰 <b>BALANCE ADDED (AUTO)</b>\n\n👤 Name: ${name}\n🔗 Username: @${username}\n🆔 ID: <code>${uid}</code>\n\n` +
                `💰 Amount: ${addAmt} INR\n📊 New Balance: ${newBal} INR\n🧾 UTR: ${txnId}\n🕒 ${dateStr}`,
              { parse_mode: "HTML" }
            ).catch(() => {});
          }

          if (MAIN_ADMIN_ID) {
            bot.telegram.sendMessage(
              MAIN_ADMIN_ID,
              `✅ <b>Auto Deposit</b>\n\n👤 Name: ${name}\n🔗 Username: @${username}\n🆔 User ID: <code>${uid}</code>\n\n` +
                `💰 Added: ${addAmt} INR\n📊 New Balance: ${newBal} INR\n🧾 UTR: ${txnId}\n🕒 ${dateStr}`,
              { parse_mode: "HTML" }
            ).catch(() => {});
          }

          await bot.telegram.sendMessage(
            uid,
            `✅ <b>Payment Deposited</b>\n\n💰 ${addAmt} INR added.\n📊 Current Balance: ${newBal} INR\n🧾 Txn: ${txnId}`,
            { parse_mode: "HTML", ...getMainKeyboard() }
          ).catch(() => {});
        } else if (r.status === "expired") {
          stopDepositPoll(uid);
          if (p.qr_msg_id) bot.telegram.deleteMessage(uid, p.qr_msg_id).catch(() => {});
          delete db[`${uid}_fg_pending`];
          deleteKeyFromDB(`${uid}_fg_pending`);
          bot.telegram.sendMessage(uid, "⌛ Order expire ho gaya.", getMainKeyboard()).catch(() => {});
        } else {
          p.tries += 1;
          if (p.tries >= 250) {
            stopDepositPoll(uid);
            if (p.qr_msg_id) bot.telegram.deleteMessage(uid, p.qr_msg_id).catch(() => {});
            delete db[`${uid}_fg_pending`];
            deleteKeyFromDB(`${uid}_fg_pending`);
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
      { reply_markup: { inline_keyboard: [[{ text: "Retry Deposit", callback_data: "d_retry", style: "primary", icon_custom_emoji_id: BTN_ICONS.stock }]] } }
    );
  }
}

// ---------- ADMIN COMMANDS: /setfamapi, /setlog, /setuserlog, /teamlist ----------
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
    return ctx.replyWithHTML(`✅ Private Log Channel set: <code>${parts[1].trim()}</code>`);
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

bot.command(["teamlist", "team"], async (ctx) => {
  if (!isAdmin(ctx.from.id)) return ctx.reply("❌ Only admin allowed.");
  const team = getProp("team_list", []);
  if (!Array.isArray(team) || team.length === 0) return ctx.reply("No team members found.");

  let listText = "📋 TEAM LIST\n\n";
  let shortcut = "/addreseller ";
  for (let i = 0; i < team.length; i++) {
    listText += `${i + 1}. ${team[i]}\n`;
    shortcut += `${team[i]} `;
  }
  listText += `\nTotal Members: ${team.length}`;

  await ctx.reply(listText);
  await ctx.reply(shortcut.trim());
});

// ---------- DIRECT ADMIN COMMANDS: /addbalance & /removebalance ----------
bot.command(["addbalance", "addBalance"], async (ctx) => {
  if (!isAdmin(ctx.from.id)) return ctx.reply("❌ Only admin allowed.");
  const parts = ctx.message.text.trim().split(/\s+/);
  if (parts.length < 3) return ctx.replyWithHTML("⚠️ Usage:\n<code>/addbalance USERID AMOUNT</code>");
  const targetId = String(parts[1]);
  const amt = Number(parts[2]);
  if (isNaN(amt) || amt <= 0) return ctx.reply("❌ Invalid amount.");

  const next = getBalance(targetId) + amt;
  setBalance(targetId, next);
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

// ---------- /fake, /unfake & /fakeprice ----------
bot.command(["fake", "unfake"], async (ctx) => {
  if (!isAdmin(ctx.from.id)) return ctx.reply("❌ Only admin allowed.");
  const text = (ctx.message.text || "").trim();
  const isRemove = text.toLowerCase().startsWith("/unfake");
  const raw = text.replace(/^\/(un)?fake\s*/i, "").trim().toLowerCase();
  const parts = raw ? raw.split(/\s+/) : [];

  if (parts.length === 0) {
    return ctx.replyWithHTML(
      "🧪 <b>Fake Stock Usage:</b>\n\n• <code>/fake kuro carrom 1 3 7 15 30 90</code>\n• <code>/fake rexo carrom all</code>\n• <code>/fake all</code>\n• <code>/unfake all</code>"
    );
  }

  const targetEng = parts[0];
  const targetGame = parts[1] || "all";
  const targetDays = parts.slice(2);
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

  return ctx.replyWithHTML(isRemove ? `🧹 <b>Removed ${count} fake keys!</b>` : `🧪 <b>Added ${count} fake test keys!</b>`);
});

bot.command(["fakeprice", "testprice"], async (ctx) => {
  if (!isAdmin(ctx.from.id)) return ctx.reply("❌ Only admin allowed.");
  const raw = (ctx.message.text || "").replace(/^\/(fake|test)price\s*/i, "").trim().toLowerCase();
  const target = raw || "all";
  const demoRates = { 1: 50, 3: 100, 7: 200, 10: 250, 15: 350, 30: 600, 90: 1500 };
  let updated = 0;

  for (const eng in TEST_CATALOG) {
    if (target !== "all" && eng !== target) continue;
    for (const g in TEST_CATALOG[eng]) {
      for (const d of TEST_CATALOG[eng][g]) {
        setProp(`${eng}_${g}_${d}_price`, demoRates[d] || 100);
        updated++;
      }
    }
  }

  return ctx.replyWithHTML(`💲 <b>Test Prices Applied!</b>\n🎯 Target: <code>${target.toUpperCase()}</code>\n🔄 Plans Updated: <b>${updated}</b>`);
});

// ---------- PURCHASE FLOW (ANIMATED ENGINE LOGO BUTTONS) ----------
bot.hears(["Purchase Product", "🛒 Purchase Product"], async (ctx) => {
  clearUserState(ctx.from.id);
  const enabled = getEnabledEngines();
  const kb = [];
  for (let i = 0; i < enabled.length; i += 2) {
    const row = [];
    for (const eng of enabled.slice(i, i + 2)) {
      row.push({
        text: ENGINE_META[eng].label,
        style: ENGINE_META[eng].priceStyle,
        icon_custom_emoji_id: ENGINE_META[eng].icon_id
      });
    }
    kb.push(row);
  }
  kb.push([{ text: "Cancel", style: "danger", icon_custom_emoji_id: BTN_ICONS.cancel }]);

  await ctx.replyWithHTML(`🛒 <b>Select Engine to Purchase:</b>`, {
    reply_markup: { keyboard: kb, resize_keyboard: true }
  });
});

async function showSelectGameMenu(ctx, app) {
  const uid = String(ctx.from.id);
  if (!getEnabledEngines().includes(app)) {
    return ctx.reply("⚠️ Yeh engine abhi available nahi hai.");
  }
  const meta = ENGINE_META[app];
  setProp(`${uid}_selected_app`, app);
  setProp(`${uid}_purchase_step`, "game");

  const isCarromOnly = app === "shinigami" || app === "kuro";
  const keyboardRows = isCarromOnly
    ? [
        [{ text: "Carrom", style: meta.styleCarrom, icon_custom_emoji_id: GAME_ICONS.carrom }],
        [{ text: "Back", style: "danger", icon_custom_emoji_id: BTN_ICONS.back }]
      ]
    : [
        [{ text: "8BP", style: meta.style8bp, icon_custom_emoji_id: GAME_ICONS["8bp"] }],
        [{ text: "Carrom", style: meta.styleCarrom, icon_custom_emoji_id: GAME_ICONS.carrom }],
        [{ text: "Back", style: "danger", icon_custom_emoji_id: BTN_ICONS.back }]
      ];

  await ctx.replyWithHTML(
    `🙏 Thanks for Choosing <b>${meta.title}</b>!\n\n` +
      `🎮 Select your game below.\n\n` +
      `💰 Want to check <b>${meta.title}</b> prices?\n` +
      `👇 Tap the button below to view the current price list. 👇`,
    { reply_markup: { keyboard: keyboardRows, resize_keyboard: true } }
  );

  await ctx.replyWithHTML(
    `<b>${meta.title}</b> Price List\n\n👇 Check your prices below 👇`,
    {
      reply_markup: {
        inline_keyboard: [
          [
            {
              text: `Check ${APP_NAMES[app].split(" ")[0]} Price`,
              callback_data: `price_eng_${app}`,
              style: meta.priceStyle,
              icon_custom_emoji_id: BTN_ICONS.prices
            }
          ]
        ]
      }
    }
  );
}

bot.hears(["SNAKE ENGINE", "Snake Engine", "🐍 Snake Engine"], (ctx) => showSelectGameMenu(ctx, "snake"));
bot.hears(["KOS ENGINE", "Kos Engine", "KOS Engine", "🚀 Kos Engine"], (ctx) => showSelectGameMenu(ctx, "kos"));
bot.hears(["BOLT ENGINE", "Bolt Engine", "⚡ Bolt Engine"], (ctx) => showSelectGameMenu(ctx, "bolt"));
bot.hears(["AIM AI", "AimAI", "AimAi", "🤖 AimAI"], (ctx) => showSelectGameMenu(ctx, "aimai"));
bot.hears(["SHINIGAMI ENGINE", "Shinigami", "🥷 Shinigami"], (ctx) => showSelectGameMenu(ctx, "shinigami"));
bot.hears(["REXO ENGINE", "Rexo Engine", "Rexo", "🦖 Rexo Engine"], (ctx) => showSelectGameMenu(ctx, "rexo"));
bot.hears(["KURO ENGINE", "Kuro Engine", "Kuro", "🖤 Kuro Engine"], (ctx) => showSelectGameMenu(ctx, "kuro"));

// ---------- PRICES MENU ----------
async function sendAllEnginesPriceList(ctx) {
  const uid = String(ctx.from.id);
  for (const eng of getEnabledEngines()) {
    await ctx.replyWithHTML(buildPriceListText(uid, eng));
  }
}

bot.hears(["Prices", "💰 Prices"], async (ctx) => {
  const enabled = getEnabledEngines();
  const rows = [[{ text: "All Engines Price List", callback_data: "price_all_engines", style: "success", icon_custom_emoji_id: BTN_ICONS.prices }]];
  for (let i = 0; i < enabled.length; i += 2) {
    rows.push(
      enabled.slice(i, i + 2).map((eng) => ({
        text: ENGINE_META[eng].short,
        callback_data: `price_eng_${eng}`,
        style: ENGINE_META[eng].priceStyle,
        icon_custom_emoji_id: ENGINE_META[eng].icon_id
      }))
    );
  }
  await ctx.replyWithHTML(`💰 <b>Select Engine to View Price List:</b>`, {
    reply_markup: { inline_keyboard: rows }
  });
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

  if (engine === "snake") {
    return ctx.replyWithHTML("⏳ Select Duration", {
      reply_markup: {
        keyboard: [
          [{ text: "3 Days", style: "primary", icon_custom_emoji_id: BTN_ICONS.stock }, { text: "10 Days", style: "primary", icon_custom_emoji_id: BTN_ICONS.stock }],
          [{ text: "30 Days", style: "success", icon_custom_emoji_id: BTN_ICONS.stock }, { text: "90 Days", style: "success", icon_custom_emoji_id: BTN_ICONS.stock }],
          [{ text: "Back", style: "danger", icon_custom_emoji_id: BTN_ICONS.back }]
        ],
        resize_keyboard: true
      }
    });
  }

  if (engine === "kos") {
    return ctx.replyWithHTML("⏳ Select Duration", {
      reply_markup: {
        keyboard: [
          [{ text: "1 Day", style: "primary", icon_custom_emoji_id: BTN_ICONS.stock }, { text: "7 Days", style: "primary", icon_custom_emoji_id: BTN_ICONS.stock }],
          [{ text: "15 Days", style: "success", icon_custom_emoji_id: BTN_ICONS.stock }, { text: "30 Days", style: "success", icon_custom_emoji_id: BTN_ICONS.stock }],
          [{ text: "Back", style: "danger", icon_custom_emoji_id: BTN_ICONS.back }]
        ],
        resize_keyboard: true
      }
    });
  }

  if (engine === "bolt") {
    const boltKeyboard = [
      [{ text: "1 Day", style: "success", icon_custom_emoji_id: BTN_ICONS.stock }, { text: "3 Days", style: "primary", icon_custom_emoji_id: BTN_ICONS.stock }],
      [{ text: "7 Days", style: "success", icon_custom_emoji_id: BTN_ICONS.stock }, { text: "15 Days", style: "primary", icon_custom_emoji_id: BTN_ICONS.stock }]
    ];
    if (game === "8bp") boltKeyboard.push([{ text: "30 Days", style: "success", icon_custom_emoji_id: BTN_ICONS.stock }]);
    else boltKeyboard.push([{ text: "30 Days", style: "success", icon_custom_emoji_id: BTN_ICONS.stock }, { text: "90 Days", style: "primary", icon_custom_emoji_id: BTN_ICONS.stock }]);
    boltKeyboard.push([{ text: "Back", style: "danger", icon_custom_emoji_id: BTN_ICONS.back }]);
    return ctx.replyWithHTML("⏳ Select Bolt Duration", {
      reply_markup: { keyboard: boltKeyboard, resize_keyboard: true }
    });
  }

  if (["aimai", "shinigami", "rexo", "kuro"].includes(engine)) {
    return ctx.replyWithHTML(`⏳ Select ${APP_NAMES[engine]} Duration`, {
      reply_markup: {
        keyboard: [
          [{ text: "1 Day", style: "success", icon_custom_emoji_id: BTN_ICONS.stock }, { text: "3 Days", style: "primary", icon_custom_emoji_id: BTN_ICONS.stock }],
          [{ text: "7 Days", style: "success", icon_custom_emoji_id: BTN_ICONS.stock }, { text: "15 Days", style: "primary", icon_custom_emoji_id: BTN_ICONS.stock }],
          [{ text: "30 Days", style: "success", icon_custom_emoji_id: BTN_ICONS.stock }, { text: "90 Days", style: "primary", icon_custom_emoji_id: BTN_ICONS.stock }],
          [{ text: "Back", style: "danger", icon_custom_emoji_id: BTN_ICONS.back }]
        ],
        resize_keyboard: true
      }
    });
  }

  await ctx.reply("❌ Engine not selected properly.");
  return runStartt(ctx);
}

bot.hears(["8BP", "Carrom"], async (ctx) => {
  const uid = String(ctx.from.id);
  setProp(`${uid}_selected_game`, ctx.message.text.toLowerCase());
  setProp(`${uid}_purchase_step`, "game");
  await showSelectDurationMenu(ctx);
});

// ---------- confirmPurchase: DIRECT INVOICE ----------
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
  const stockCount = getStockArr(baseKey, isAdmin(ctx.from.id)).length;
  const bal = getBalance(uid);

  if (price <= 0) {
    clearUserState(uid);
    const fullName = `${ctx.from.first_name || ""} ${ctx.from.last_name || ""}`.trim();
    const username = ctx.from.username ? `@${ctx.from.username}` : "NoUsername";

    if (MAIN_ADMIN_ID) {
      bot.telegram.sendMessage(
        MAIN_ADMIN_ID,
        `🚨 <b>PRICE NOT SET — ADMIN REQUEST</b>\n━━━━━━━━━━━━━━━━━━\n` +
          `👤 <b>User:</b> ${fullName} (${username})\n🆔 <b>User ID:</b> <code>${uid}</code>\n` +
          `👑 <b>Role:</b> ${role}\n💰 <b>Balance:</b> ₹${bal}\n\n` +
          `📦 <b>Product:</b> ${appName}\n🎮 <b>Game:</b> ${game.toUpperCase()}\n` +
          `⏳ <b>Duration:</b> ${duration} Days\n🔑 <b>Key Code:</b> <code>${baseKey}</code>\n\n` +
          `👉 Set price using /managePrices or /addreseller`,
        { parse_mode: "HTML" }
      ).catch(() => {});
    }

    return ctx.replyWithHTML(
      `⚠️ <b>Price Not Confirmed / Set Yet!</b>\n\n📦 Product: ${appName}\n🎮 Game: ${game.toUpperCase()}\n⏳ Duration: ${duration} Days\n\n` +
        `📩 <b>Your request has been sent to Admin.</b> Please try again after price is updated.`,
      getMainKeyboard()
    );
  }

  if (reseller) {
    const keyboard = [];
    const maxQty = Math.max(1, Math.min(stockCount || 1, 10));
    for (let i = 1; i <= maxQty; i += 2) {
      const row = [{ text: `${i} Key${i > 1 ? "s" : ""}`, style: "primary" }];
      if (i + 1 <= maxQty) row.push({ text: `${i + 1} Keys`, style: "primary" });
      keyboard.push(row);
    }
    if (stockCount > 10) keyboard.push([{ text: "All Stock", style: "success", icon_custom_emoji_id: BTN_ICONS.stock }]);
    keyboard.push([{ text: "Cancel", style: "danger", icon_custom_emoji_id: BTN_ICONS.cancel }]);

    setUserState(uid, { action: "reseller_select_qty", key: baseKey, price, stockCount, appName, game, duration });
    return ctx.replyWithHTML(
      `🧾 <b>Confirm Purchase (Invoice)</b>\n━━━━━━━━━━━━━━━━━━\n` +
        `📦 Product: ${appName}\n🎮 Game: ${game.toUpperCase()}\n⏳ Duration: ${duration} Days\n` +
        `💰 Price per key: <b>₹${price}</b>\n📊 Stock Available: ${stockCount}\n💳 Your Balance: ₹${bal}\n👤 Role: Reseller\n\nSelect quantity:`,
      { reply_markup: { keyboard, resize_keyboard: true } }
    );
  } else {
    setUserState(uid, { action: "user_yes_no", key: baseKey, qty: 1, price, appName, game, duration });
    return ctx.replyWithHTML(
      `🧾 <b>Confirm Purchase (Invoice)</b>\n━━━━━━━━━━━━━━━━━━\n` +
        `📦 Product: ${appName}\n🎮 Game: ${game.toUpperCase()}\n⏳ Duration: ${duration} Days\n` +
        `💰 Price: <b>₹${price}</b>\n📊 Stock Available: ${stockCount}\n💳 Your Balance: ₹${bal}\n👤 Role: User\n\nDo you want to continue?`,
      {
        reply_markup: {
          keyboard: [
            [
              { text: "Yes", style: "success", icon_custom_emoji_id: BTN_ICONS.confirm },
              { text: "No", style: "danger", icon_custom_emoji_id: BTN_ICONS.cancel }
            ]
          ],
          resize_keyboard: true
        }
      }
    );
  }
}

bot.hears(["1 Day", "3 Days", "7 Days", "10 Days", "15 Days", "30 Days", "90 Days"], async (ctx) => {
  const days = ctx.message.text.replace(/[^0-9]/g, "");
  if (!days) return ctx.reply("❌ Invalid duration selected.");
  const uid = String(ctx.from.id);
  setProp(`${uid}_selected_duration`, days);
  setProp(`${uid}_purchase_step`, "duration");
  await showConfirmPurchase(ctx);
});

// ---------- COMPLETE PURCHASE & DELIVER ----------
async function completePurchase(ctx, key, qty) {
  const uid = String(ctx.from.id);
  const priceEach = getPrice(uid, key);
  const total = priceEach * qty;
  const adminFlag = isAdmin(ctx.from.id);
  const rawStock = getStockArr(key, true);
  const visibleStock = adminFlag ? rawStock : rawStock.filter((k) => !String(k).startsWith("TEST-"));
  const bal = getBalance(uid);

  if (priceEach <= 0) {
    clearUserState(uid);
    return ctx.replyWithHTML("⚠️ Price is not set for this plan yet.", getMainKeyboard());
  }
  if (bal < total) {
    clearUserState(uid);
    return ctx.replyWithHTML(`🔴 <b>Insufficient Balance!</b>\n💵 Total: <b>₹${total}</b>\n💰 Your Balance: <b>₹${bal}</b>`, getMainKeyboard());
  }
  if (visibleStock.length < qty) {
    clearUserState(uid);
    return ctx.replyWithHTML(`🔴 <b>Not enough stock!</b> Only <b>${visibleStock.length}</b> left.`, getMainKeyboard());
  }

  const delivered = [];
  const remaining = [];
  for (const k of rawStock) {
    if (delivered.length < qty && (adminFlag || !String(k).startsWith("TEST-"))) delivered.push(k);
    else remaining.push(k);
  }

  setProp(`${key}_stock`, remaining);
  setBalance(uid, bal - total);

  let hist = getProp(`${uid}_history`, []);
  if (!Array.isArray(hist)) hist = [];
  hist.unshift({ item: `${key} x${qty}`, price: total, key: delivered.join(", "), date: new Date().toLocaleString("en-IN") });
  setProp(`${uid}_history`, hist.slice(0, 20));

  clearUserState(uid);
  const keysBlock = delivered.map((k) => `<code>${k}</code>`).join("\n");
  await ctx.replyWithHTML(
    `🟢 <b>Purchase Successful!</b>\n━━━━━━━━━━━━━━━━━━\n` +
      `📦 <b>Plan:</b> <code>${key}</code>\n🔢 <b>Qty:</b> ${qty}\n💵 <b>Paid:</b> ₹${total}\n\n` +
      `🔑 <b>Your Key${qty > 1 ? "s" : ""}:</b>\n${keysBlock}\n\n💰 Remaining Balance: <b>₹${bal - total}</b>`,
    getMainKeyboard()
  );
}

// ---------- /addreseller & resellerGridInput ----------
bot.command(["addreseller", "addReseller"], async (ctx) => {
  if (!isAdmin(ctx.from.id)) return ctx.reply("❌ Only admin allowed.");
  const args = ctx.message.text.trim().split(/\s+/);
  if (args.length < 2) return ctx.reply("Usage:\n\n/addreseller USERID USERID");

  const ids = args.slice(1).map(String);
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
});

// ---------- /adminPanel ----------
bot.command(["adminLogin", "adminlogin", "login", "setting"], async (ctx) => {
  if (isAdmin(ctx.from.id)) {
    return ctx.replyWithHTML(`🟢 <b>Admin Login Successful!</b>\n👤 <b>Admin ID:</b> <code>${ctx.from.id}</code>\n\n👉 Open panel using /adminPanel`);
  }
  return ctx.replyWithHTML("⚠️ You are not authorized to access admin panel.");
});

async function sendAdminPanel(ctx) {
  if (!isAdmin(ctx.from.id)) return ctx.replyWithHTML("⚠️ You are not authorized to access admin panel.");
  const enabled = getEnabledEngines();
  const rows = [];

  for (let i = 0; i < enabled.length; i += 2) {
    rows.push(
      enabled.slice(i, i + 2).map((eng) => ({
        text: `Upload ${ENGINE_META[eng].short}`,
        callback_data: `stock_engine_${eng}`,
        style: ENGINE_META[eng].priceStyle,
        icon_custom_emoji_id: ENGINE_META[eng].icon_id
      }))
    );
  }
  rows.push([
    { text: "View Stock", callback_data: "open_stock_menu", style: "primary", icon_custom_emoji_id: BTN_ICONS.stock },
    { text: "Set User Price", callback_data: "manage_prices_menu", style: "success", icon_custom_emoji_id: BTN_ICONS.prices }
  ]);
  rows.push([
    { text: "Set FamAPI Key", callback_data: "admin_set_famapi", style: "primary", icon_custom_emoji_id: BTN_ICONS.balance },
    { text: "View Resellers", callback_data: "admin_view_resellers", style: "success", icon_custom_emoji_id: BTN_ICONS.confirm }
  ]);
  rows.push([
    { text: "Private Log", callback_data: "admin_set_log", style: "primary" },
    { text: "User Log", callback_data: "admin_set_user_log", style: "primary" }
  ]);
  rows.push([
    { text: "Remove Reseller", callback_data: "admin_rem_reseller", style: "danger", icon_custom_emoji_id: BTN_ICONS.cancel },
    { text: "Broadcast", callback_data: "admin_broadcast", style: "success", icon_custom_emoji_id: BTN_ICONS.purchase }
  ]);

  await ctx.replyWithHTML(
    `👋 <b>Hello ${ctx.from.first_name}</b>\n\n` +
      `Welcome to <b>Admin Panel</b> of @${ctx.botInfo.username}\n` +
      `🗄️ <b>DB:</b> PostgreSQL Connected\n` +
      `• Add Balance: <code>/addbalance USERID AMOUNT</code>\n` +
      `• Team List: <code>/teamlist</code>\n` +
      `• Fake Stock: <code>/fake all</code> | <code>/unfake all</code>\n` +
      `• Test Price: <code>/fakeprice all</code>`,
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
      enabled.slice(i, i + 2).map((eng) => ({
        text: ENGINE_META[eng].short,
        callback_data: `mp_${eng}`,
        style: ENGINE_META[eng].priceStyle,
        icon_custom_emoji_id: ENGINE_META[eng].icon_id
      }))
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
  const rows = [[{ text: "All Engines Stock", callback_data: "view_all_stock", style: "success", icon_custom_emoji_id: BTN_ICONS.stock }]];
  for (let i = 0; i < enabled.length; i += 2) {
    rows.push(
      enabled.slice(i, i + 2).map((eng) => ({
        text: ENGINE_META[eng].short,
        callback_data: `check_stk_${eng}`,
        style: ENGINE_META[eng].priceStyle,
        icon_custom_emoji_id: ENGINE_META[eng].icon_id
      }))
    );
  }
  await ctx.replyWithHTML(`📦 <b>Select Engine to Check Stock:</b>`, { reply_markup: { inline_keyboard: rows } });
}

async function showAllStock(ctx) {
  const adminFlag = isAdmin(ctx.from.id);
  let msg = `📊 <b>ALL ENGINE STOCK</b>\n━━━━━━━━━━━━━━━━━━\n\n`;
  for (const eng of getEnabledEngines()) {
    msg += `<b>${ENGINE_META[eng].title}</b>\n`;
    for (const k of ENGINE_KEYS[eng]) {
      const count = getStockArr(k, adminFlag).length;
      const dot = count > 0 ? "🟢" : "🔴";
      const label = k.replace(`${eng}_`, "").replace("_", " ").toUpperCase() + "D";
      msg += `${dot} ${label} ➜ <code>${count}</code>\n`;
    }
    msg += "\n";
  }
  await ctx.replyWithHTML(msg.trim());
}

bot.hears(["Check Stock", "📦 Check Stock"], showStockSelectionMenu);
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
bot.command(
  ["stockSnakeEngine", "stockKosEngine", "stockBoltEngine", "stockAimAI", "stockShinigami", "stockRexoEngine", "stockKuroEngine"],
  async (ctx) => {
    if (!isAdmin(ctx.from.id)) return;
    const t = ctx.message.text.toLowerCase();
    let eng = "aimai";
    if (t.includes("snake")) eng = "snake";
    else if (t.includes("kos")) eng = "kos";
    else if (t.includes("bolt")) eng = "bolt";
    else if (t.includes("shinigami")) eng = "shinigami";
    else if (t.includes("rexo")) eng = "rexo";
    else if (t.includes("kuro")) eng = "kuro";
    await promptStockGame(ctx, eng);
  }
);

async function promptStockGame(ctx, eng) {
  setProp(`stk_eng_${ctx.from.id}`, eng);
  if (eng === "shinigami" || eng === "kuro") {
    return ctx.reply("Select Game:", {
      reply_markup: { inline_keyboard: [[{ text: "Carrom", callback_data: "stk_game_carrom", icon_custom_emoji_id: GAME_ICONS.carrom }]] }
    });
  }
  return ctx.reply("Select Game:", {
    reply_markup: {
      inline_keyboard: [
        [{ text: "8 Ball Pool", callback_data: "stk_game_8bp", icon_custom_emoji_id: GAME_ICONS["8bp"] }],
        [{ text: "Carrom", callback_data: "stk_game_carrom", icon_custom_emoji_id: GAME_ICONS.carrom }]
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

  let rows = [];
  if (eng === "snake") {
    rows = [
      [{ text: "3 Days", callback_data: "stk_dur_3" }, { text: "10 Days", callback_data: "stk_dur_10" }],
      [{ text: "30 Days", callback_data: "stk_dur_30" }, { text: "90 Days", callback_data: "stk_dur_90" }]
    ];
  } else if (eng === "kos") {
    rows = [
      [{ text: "1 Day", callback_data: "stk_dur_1" }, { text: "7 Days", callback_data: "stk_dur_7" }],
      [{ text: "15 Days", callback_data: "stk_dur_15" }, { text: "30 Days", callback_data: "stk_dur_30" }]
    ];
  } else if (eng === "bolt") {
    rows = [
      [{ text: "1 Day", callback_data: "stk_dur_1" }, { text: "3 Days", callback_data: "stk_dur_3" }],
      [{ text: "7 Days", callback_data: "stk_dur_7" }, { text: "15 Days", callback_data: "stk_dur_15" }],
      game === "8bp"
        ? [{ text: "30 Days", callback_data: "stk_dur_30" }]
        : [{ text: "30 Days", callback_data: "stk_dur_30" }, { text: "90 Days", callback_data: "stk_dur_90" }]
    ];
  } else {
    rows = [
      [{ text: "1 Day", callback_data: "stk_dur_1" }, { text: "3 Days", callback_data: "stk_dur_3" }],
      [{ text: "7 Days", callback_data: "stk_dur_7" }, { text: "15 Days", callback_data: "stk_dur_15" }],
      [{ text: "30 Days", callback_data: "stk_dur_30" }, { text: "90 Days", callback_data: "stk_dur_90" }]
    ];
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

// ---------- BALANCE & HISTORY ----------
bot.hears(["Check Balance", "💳 Check Balance"], (ctx) => {
  const uid = String(ctx.from.id);
  ctx.replyWithHTML(
    `💳 <b>Balance Info</b>\n🆔 ID: <code>${uid}</code>\n👑 Role: ${isReseller(uid) ? "Reseller" : "User"}\n💰 Balance: <b>₹${getBalance(uid)}</b>`
  );
});

bot.hears(["Purchase History", "🧾 Purchase History"], (ctx) => {
  const hist = getProp(`${ctx.from.id}_history`, []);
  if (!Array.isArray(hist) || hist.length === 0) return ctx.replyWithHTML("🧾 Abhi koi purchase history nahi hai.");
  const text = hist.slice(0, 10).map((h, i) => `${i + 1}. <code>${h.item}</code> — ₹${h.price}\n🔑 <code>${h.key}</code>`).join("\n\n");
  ctx.replyWithHTML(`🧾 <b>Recent Purchases</b>\n\n${text}`);
});

// ---------- ADMIN INLINE ACTIONS ----------
const simpleAction = (cb, action, msg) =>
  bot.action(cb, async (ctx) => {
    await ctx.answerCbQuery();
    if (!isAdmin(ctx.from.id)) return;
    setUserState(ctx.from.id, { action });
    await ctx.replyWithHTML(msg);
  });

simpleAction("admin_set_famapi", "set_fam_api", "🔑 Apni <b>FamGateway API Key (`FG_API_KEY`)</b> paste karke bhejein:");
simpleAction("admin_set_log", "set_log_channel", "📢 Apna Private Log Channel ID (`-100...` ya `@channel`) bhejein:");
simpleAction("admin_set_user_log", "set_user_log_channel", "📣 Apna Public User Log Channel ID (`-100...` ya `@channel`) bhejein:");
simpleAction("admin_rem_reseller", "rem_reseller", "🚫 Hatane ke liye Reseller User ID bhejein:");
simpleAction("admin_broadcast", "broadcast", "📢 Broadcast message likh kar bhejein:");

bot.action("admin_view_resellers", async (ctx) => {
  await ctx.answerCbQuery();
  if (!isAdmin(ctx.from.id)) return;
  const list = getProp("team_list", []);
  await ctx.replyWithHTML(
    Array.isArray(list) && list.length
      ? `💼 <b>Resellers List:</b>\n\n${list.map((i) => `• <code>${i}</code>`).join("\n")}\n\n👉 Shortcut: <code>/addreseller ${list.join(" ")}</code>`
      : "💼 No resellers added."
  );
});

// ---------- UNIFIED TEXT HANDLER ----------
bot.on("text", async (ctx) => {
  const uid = String(ctx.from.id);
  const state = getUserState(uid);
  if (!state) return;
  const txt = ctx.message.text.trim();

  if (state.action === "awaiting_deposit_amount") {
    const amount = parseFloat(txt);
    if (isNaN(amount) || amount < 1) {
      return ctx.replyWithHTML(
        `❌ <b>Invalid Amount:</b> Sahi number likhein (minimum ₹1).`,
        { reply_markup: { inline_keyboard: [[{ text: "Try Again", callback_data: "d_retry", style: "primary", icon_custom_emoji_id: BTN_ICONS.stock }]] } }
      );
    }
    return startFamGatewayOrder(ctx, amount);
  }

  if (state.action === "user_yes_no" && (txt === "Yes" || txt === "✅ Yes")) {
    const bal = getBalance(uid);
    const stockCount = getStockArr(state.key, isAdmin(ctx.from.id)).length;
    if (bal < state.price) {
      clearUserState(uid);
      return ctx.replyWithHTML(`🔴 <b>Insufficient Balance!</b>\n💵 Price: <b>₹${state.price}</b>\n💰 Balance: <b>₹${bal}</b>`, getMainKeyboard());
    }
    if (stockCount <= 0) {
      clearUserState(uid);
      return ctx.replyWithHTML(`🔴 <b>Out of Stock!</b>\n📦 Product: ${state.appName} (${state.game.toUpperCase()} - ${state.duration} Days)`, getMainKeyboard());
    }

    setUserState(uid, { action: "final_confirm_buy", key: state.key, qty: 1 });
    return ctx.replyWithHTML(
      `🧾 <b>FINAL ORDER INVOICE</b>\n━━━━━━━━━━━━━━━━━━\n` +
        `📦 Product: ${state.appName}\n🎮 Game: ${state.game.toUpperCase()}\n⏳ Duration: ${state.duration} Days\n` +
        `🔢 Quantity: <b>1 Key</b>\n💰 <b>Total Payable: ₹${state.price}</b>\n💳 Remaining Balance After Pay: ₹${bal - state.price}\n\n` +
        `Tap <b>Confirm Order</b> to receive your key instantly:`,
      {
        reply_markup: {
          keyboard: [
            [
              { text: "Confirm Order", style: "success", icon_custom_emoji_id: BTN_ICONS.confirm },
              { text: "Cancel", style: "danger", icon_custom_emoji_id: BTN_ICONS.cancel }
            ]
          ],
          resize_keyboard: true
        }
      }
    );
  }

  if (state.action === "reseller_select_qty") {
    let qty = 0;
    if (txt.includes("All Stock")) qty = state.stockCount;
    else {
      const m = txt.match(/^(\d+)/);
      if (m) qty = Number(m[1]);
    }
    if (!qty || qty <= 0 || qty > state.stockCount) {
      return ctx.reply("⚠️ Valid quantity button select karein.");
    }

    const total = qty * state.price;
    const bal = getBalance(uid);
    if (bal < total) {
      clearUserState(uid);
      return ctx.replyWithHTML(`🔴 <b>Insufficient Balance!</b>\n💵 Total for ${qty} keys: <b>₹${total}</b>\n💰 Your Balance: <b>₹${bal}</b>`, getMainKeyboard());
    }

    setUserState(uid, { action: "final_confirm_buy", key: state.key, qty });
    return ctx.replyWithHTML(
      `🧾 <b>FINAL RESELLER INVOICE</b>\n━━━━━━━━━━━━━━━━━━\n` +
        `📦 Product: ${state.appName}\n🎮 Game: ${state.game.toUpperCase()}\n⏳ Duration: ${state.duration} Days\n` +
        `🔢 Quantity: <b>${qty} Key${qty > 1 ? "s" : ""}</b>\n💵 Rate: ₹${state.price}/key\n💰 <b>Total Payable: ₹${total}</b>\n` +
        `💳 Remaining Balance After Pay: ₹${bal - total}\n\nTap <b>Confirm Order</b> to receive your keys instantly:`,
      {
        reply_markup: {
          keyboard: [
            [
              { text: "Confirm Order", style: "success", icon_custom_emoji_id: BTN_ICONS.confirm },
              { text: "Cancel", style: "danger", icon_custom_emoji_id: BTN_ICONS.cancel }
            ]
          ],
          resize_keyboard: true
        }
      }
    );
  }

  if (state.action === "final_confirm_buy" && (txt === "Confirm Order" || txt === "✅ Confirm" || txt === "✅ Confirm Order")) {
    return completePurchase(ctx, state.key, state.qty);
  }

  if (!isAdmin(ctx.from.id)) return;

  if (state.action === "set_fam_api") {
    setProp("FG_API_KEY", txt);
    clearUserState(uid);
    return ctx.replyWithHTML("✅ <b>FamGateway API Key (FG_API_KEY) saved permanently!</b>");
  }

  if (state.action === "set_log_channel") {
    setProp("log_channel", txt);
    clearUserState(uid);
    return ctx.replyWithHTML(`✅ Private Log Channel set: <code>${txt}</code>`);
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

    const logChannel = getProp("log_channel");
    if (logChannel) {
      bot.telegram.sendMessage(
        logChannel,
        `📦 <b>STOCK ADDED</b>\n\n📦 <b>Engine:</b> ${engineName}\n🎮 <b>Game:</b> ${state.game.toUpperCase()}\n` +
          `⏳ <b>Duration:</b> ${state.dur} Days\n\n➕ <b>Added Keys:</b> ${newKeys.length}\n📦 <b>Total Stock:</b> ${updated.length}\n\n` +
          `🔑 <b>Keys Added:</b>\n\n<code>${newKeys.join("\n")}</code>`,
        { parse_mode: "HTML" }
      ).catch(() => {});
    }

    const userLogChannel = getProp("user_log_channel");
    if (userLogChannel) {
      bot.telegram.sendMessage(
        userLogChannel,
        `🎉 <b>NEW STOCK AVAILABLE!</b> 🎉\n\n📦 <b>Engine:</b> ${engineName}\n🎮 <b>Game:</b> ${state.game.toUpperCase()}\n` +
          `⏳ <b>Duration:</b> ${state.dur} Days\n➕ <b>New Keys Added:</b> ${newKeys.length}\n\n👇 <i>Click the button below to buy now!</i>`,
        {
          parse_mode: "HTML",
          reply_markup: {
            inline_keyboard: [[{ text: "Buy Now", url: `https://t.me/${ctx.botInfo.username}?start=start`, icon_custom_emoji_id: BTN_ICONS.purchase }]]
          }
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

// ---------- AUTO-START: HTTP + DB + TELEGRAM POLLING ----------
const PORT = process.env.PORT || 3000;
http.createServer((req, res) => {
  res.writeHead(200, { "Content-Type": "text/plain" });
  res.end("Techno Aabid Store (PostgreSQL) is running on Render!");
}).listen(PORT, () => console.log(`HTTP listening on port ${PORT}`));

initDB()
  .then(() => bot.telegram.deleteWebhook({ drop_pending_updates: true }))
  .then(() => bot.launch())
  .then(() => console.log("🚀 Techno Aabid Store Bot started with 7 Engines + FamGateway + /testicon!"))
  .catch((err) => {
    console.error("Startup error:", err);
    process.exit(1);
  });

process.once("SIGINT", () => bot.stop("SIGINT"));
process.once("SIGTERM", () => bot.stop("SIGTERM"));
