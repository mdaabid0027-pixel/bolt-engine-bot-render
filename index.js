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
  if (DEFAULT_ADMINS.includes(id)) return true;
  return getAdminList().includes(id);
};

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

// ---------- ALL 6 ENGINES CONFIG (WITH REXO ENGINE) ----------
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
  ]
};

const TEST_CATALOG = {
  snake: { "8bp": [3, 10, 30, 90], carrom: [3, 10, 30, 90], soccer: [3, 10, 30, 90] },
  kos: { "8bp": [1, 7, 15, 30], carrom: [1, 7, 15, 30] },
  bolt: { "8bp": [1, 3, 7, 15, 30], carrom: [1, 3, 7, 15, 30, 90] },
  aimai: { "8bp": [1, 3, 7, 15, 30, 90], carrom: [1, 3, 7, 15, 30, 90] },
  shinigami: { carrom: [1, 3, 7, 15, 30, 90] },
  rexo: { "8bp": [1, 3, 7, 15, 30, 90], carrom: [1, 3, 7, 15, 30, 90] }
};

const ALL_PRICE_KEYS = [
  ...ENGINE_KEYS.snake,
  ...ENGINE_KEYS.kos,
  ...ENGINE_KEYS.bolt,
  ...ENGINE_KEYS.aimai,
  ...ENGINE_KEYS.shinigami,
  ...ENGINE_KEYS.rexo
];

const APP_NAMES = {
  snake: "Snake Engine",
  kos: "Kos Engine",
  bolt: "Bolt Engine",
  aimai: "AimAI",
  shinigami: "Shinigami Engine",
  rexo: "Rexo Engine"
};

const ENGINE_META = {
  snake: { label: "🐍 Snake Engine", title: "🐍 Snake Engine", emoji: "🐍", style8bp: "primary", styleCarrom: "success", priceStyle: "primary" },
  kos: { label: "🚀 Kos Engine", title: "🚀 KOS Engine", emoji: "🚀", style8bp: "success", styleCarrom: "primary", priceStyle: "success" },
  bolt: { label: "⚡ Bolt Engine", title: "⚡ Bolt Engine", emoji: "⚡", style8bp: "primary", styleCarrom: "success", priceStyle: "primary" },
  aimai: { label: "🤖 AimAI", title: "🤖 AimAI", emoji: "🤖", style8bp: "primary", styleCarrom: "success", priceStyle: "primary" },
  shinigami: { label: "🥷 Shinigami", title: "⚡ Shinigami", emoji: "🥷", style8bp: "primary", styleCarrom: "success", priceStyle: "danger" },
  rexo: { label: "🦖 Rexo Engine", title: "🦖 Rexo Engine", emoji: "🦖", style8bp: "primary", styleCarrom: "success", priceStyle: "primary" }
};

function getPrice(uid, key) {
  const grid = getProp(`${uid}_grid`, {});
  if (isReseller(uid) && grid && grid[key] !== undefined && grid[key] !== null && String(grid[key]) !== "") {
    return Number(grid[key]) || 0;
  }
  return Number(getProp(`${key}_price`, 0)) || 0;
}

function getStockArr(key) {
  const arr = getProp(`${key}_stock`, []);
  return Array.isArray(arr) ? arr : [];
}

// ---------- COLORED MAIN KEYBOARD ----------
function getMainKeyboard() {
  return {
    reply_markup: {
      keyboard: [
        [{ text: "🛒 Purchase Product", style: "primary" }],
        [
          { text: "💳 Check Balance", style: "danger" },
          { text: "➕ Add Balance", style: "danger" }
        ],
        [
          { text: "📦 Check Stock", style: "success" },
          { text: "💰 Prices", style: "primary" }
        ],
        [{ text: "🧾 Purchase History", style: "success" }]
      ],
      resize_keyboard: true
    }
  };
}

// ---------- PRICE LIST HELPER ----------
function buildPriceListText(uid, engine) {
  const p = (eng, game, days) => getPrice(uid, `${eng}_${game}_${days}`);
  let text = `💰 Current Price List\n\n${ENGINE_META[engine].title}\n\n`;

  if (engine === "snake") {
    text += `🎮 <b>8BP:</b>\n• 3 Days — ₹${p("snake", "8bp", "3")}\n• 10 Days — ₹${p("snake", "8bp", "10")}\n• 30 Days — ₹${p("snake", "8bp", "30")}\n• 90 Days — ₹${p("snake", "8bp", "90")}\n\n`;
    text += `🎮 <b>Carrom:</b>\n• 3 Days — ₹${p("snake", "carrom", "3")}\n• 10 Days — ₹${p("snake", "carrom", "10")}\n• 30 Days — ₹${p("snake", "carrom", "30")}\n• 90 Days — ₹${p("snake", "carrom", "90")}`;
  } else if (engine === "kos") {
    text += `🎮 <b>8BP:</b>\n• 1 Day — ₹${p("kos", "8bp", "1")}\n• 7 Days — ₹${p("kos", "8bp", "7")}\n• 15 Days — ₹${p("kos", "8bp", "15")}\n• 30 Days — ₹${p("kos", "8bp", "30")}\n\n`;
    text += `🎮 <b>Carrom:</b>\n• 1 Day — ₹${p("kos", "carrom", "1")}\n• 7 Days — ₹${p("kos", "carrom", "7")}\n• 15 Days — ₹${p("kos", "carrom", "15")}\n• 30 Days — ₹${p("kos", "carrom", "30")}`;
  } else if (engine === "bolt") {
    text += `🎮 <b>8BP:</b>\n• 1 Day — ₹${p("bolt", "8bp", "1")}\n• 3 Days — ₹${p("bolt", "8bp", "3")}\n• 7 Days — ₹${p("bolt", "8bp", "7")}\n• 15 Days — ₹${p("bolt", "8bp", "15")}\n• 30 Days — ₹${p("bolt", "8bp", "30")}\n\n`;
    text += `🎮 <b>Carrom:</b>\n• 1 Day — ₹${p("bolt", "carrom", "1")}\n• 3 Days — ₹${p("bolt", "carrom", "3")}\n• 7 Days — ₹${p("bolt", "carrom", "7")}\n• 15 Days — ₹${p("bolt", "carrom", "15")}\n• 30 Days — ₹${p("bolt", "carrom", "30")}\n• 90 Days — ₹${p("bolt", "carrom", "90")}`;
  } else if (engine === "aimai") {
    text += `🎮 <b>8BP:</b>\n• 1 Day — ₹${p("aimai", "8bp", "1")}\n• 3 Days — ₹${p("aimai", "8bp", "3")}\n• 7 Days — ₹${p("aimai", "8bp", "7")}\n• 15 Days — ₹${p("aimai", "8bp", "15")}\n• 30 Days — ₹${p("aimai", "8bp", "30")}\n• 90 Days — ₹${p("aimai", "8bp", "90")}\n\n`;
    text += `🎮 <b>Carrom:</b>\n• 1 Day — ₹${p("aimai", "carrom", "1")}\n• 3 Days — ₹${p("aimai", "carrom", "3")}\n• 7 Days — ₹${p("aimai", "carrom", "7")}\n• 15 Days — ₹${p("aimai", "carrom", "15")}\n• 30 Days — ₹${p("aimai", "carrom", "30")}\n• 90 Days — ₹${p("aimai", "carrom", "90")}`;
  } else if (engine === "shinigami") {
    text += `🎮 <b>Carrom:</b>\n• 1 Day — ₹${p("shinigami", "carrom", "1")}\n• 3 Days — ₹${p("shinigami", "carrom", "3")}\n• 7 Days — ₹${p("shinigami", "carrom", "7")}\n• 15 Days — ₹${p("shinigami", "carrom", "15")}\n• 30 Days — ₹${p("shinigami", "carrom", "30")}\n• 90 Days — ₹${p("shinigami", "carrom", "90")}`;
  } else if (engine === "rexo") {
    text += `🎮 <b>8BP:</b>\n• 1 Day — ₹${p("rexo", "8bp", "1")}\n• 3 Days — ₹${p("rexo", "8bp", "3")}\n• 7 Days — ₹${p("rexo", "8bp", "7")}\n• 15 Days — ₹${p("rexo", "8bp", "15")}\n• 30 Days — ₹${p("rexo", "8bp", "30")}\n• 90 Days — ₹${p("rexo", "8bp", "90")}\n\n`;
    text += `🎮 <b>Carrom:</b>\n• 1 Day — ₹${p("rexo", "carrom", "1")}\n• 3 Days — ₹${p("rexo", "carrom", "3")}\n• 7 Days — ₹${p("rexo", "carrom", "7")}\n• 15 Days — ₹${p("rexo", "carrom", "15")}\n• 30 Days — ₹${p("rexo", "carrom", "30")}\n• 90 Days — ₹${p("rexo", "carrom", "90")}`;
  }

  return text;
}

function buildEngineStockText(eng) {
  let msg = `📊 <b>${ENGINE_META[eng].title} STOCK</b>\n━━━━━━━━━━━━━━━━━━\n\n`;
  for (const k of ENGINE_KEYS[eng]) {
    const count = getStockArr(k).length;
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
bot.hears(["🔙 Back", "⬅️ Back", "❌ No", "❌ Cancel"], runStartt);

// ---------- DIRECT ADMIN COMMANDS: /addbalance & /removebalance ----------
bot.command(["addbalance", "addBalance"], async (ctx) => {
  if (!isAdmin(ctx.from.id)) return ctx.reply("❌ Only admin allowed.");
  const parts = ctx.message.text.trim().split(/\s+/);
  if (parts.length < 3) {
    return ctx.replyWithHTML("⚠️ Usage:\n<code>/addbalance USERID AMOUNT</code>\nExample: <code>/addbalance 5006281199 500</code>");
  }
  const targetId = String(parts[1]);
  const amt = Number(parts[2]);
  if (isNaN(amt) || amt <= 0) return ctx.reply("❌ Invalid amount.");

  const next = getBalance(targetId) + amt;
  setBalance(targetId, next);
  await ctx.replyWithHTML(
    `✅ <b>Balance Added!</b>\n🆔 User ID: <code>${targetId}</code>\n➕ Added: <b>₹${amt}</b>\n💰 New Balance: <b>₹${next}</b>`
  );
  bot.telegram.sendMessage(
    targetId,
    `💰 <b>₹${amt} added to your wallet!</b>\nNew Balance: <b>₹${next}</b>`,
    { parse_mode: "HTML" }
  ).catch(() => {});
});

bot.command(["removebalance", "removeBalance", "rembalance"], async (ctx) => {
  if (!isAdmin(ctx.from.id)) return ctx.reply("❌ Only admin allowed.");
  const parts = ctx.message.text.trim().split(/\s+/);
  if (parts.length < 3) {
    return ctx.replyWithHTML("⚠️ Usage:\n<code>/removebalance USERID AMOUNT</code>");
  }
  const targetId = String(parts[1]);
  const amt = Number(parts[2]);
  if (isNaN(amt) || amt <= 0) return ctx.reply("❌ Invalid amount.");

  const next = Math.max(0, getBalance(targetId) - amt);
  setBalance(targetId, next);
  await ctx.replyWithHTML(
    `✅ <b>Balance Removed!</b>\n🆔 User ID: <code>${targetId}</code>\n➖ Removed: <b>₹${amt}</b>\n💰 New Balance: <b>₹${next}</b>`
  );
});

// ---------- /fake, /unfake & /fakeprice (TESTING MODE) ----------
bot.command(["fake", "unfake"], async (ctx) => {
  if (!isAdmin(ctx.from.id)) return ctx.reply("❌ Only admin allowed.");

  const text = (ctx.message.text || "").trim();
  const isRemove = text.toLowerCase().startsWith("/unfake");
  const raw = text.replace(/^\/(un)?fake\s*/i, "").trim().toLowerCase();
  const parts = raw ? raw.split(/\s+/) : [];

  if (parts.length === 0) {
    return ctx.replyWithHTML(
      "🧪 <b>Fake Stock Usage:</b>\n\n" +
        "• <code>/fake rexo carrom 1 3 7 15 30 90</code>\n" +
        "• <code>/fake bolt carrom all</code>\n" +
        "• <code>/fake all</code>\n" +
        "• <code>/unfake rexo carrom 3 7</code>\n" +
        "• <code>/unfake all</code> (saare test keys delete)"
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

      const validDays = TEST_CATALOG[eng][g];
      for (const d of validDays) {
        if (targetDays.length > 0 && targetDays[0] !== "all" && !targetDays.includes(String(d))) {
          continue;
        }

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

  return ctx.replyWithHTML(
    isRemove
      ? `🧹 <b>Removed ${count} fake keys!</b> (Real stock safe)`
      : `🧪 <b>Added ${count} fake test keys!</b> (15 per selected plan)`
  );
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
        const pKey = `${eng}_${g}_${d}_price`;
        const price = demoRates[d] || 100;
        setProp(pKey, price);
        updated++;
      }
    }
  }

  return ctx.replyWithHTML(
    `💲 <b>Test Prices Applied!</b>\n` +
      `🎯 Target: <code>${target.toUpperCase()}</code>\n` +
      `🔄 Total Plans Updated: <b>${updated}</b>\n\n` +
      `<i>Demo Rates: 1D=₹50 | 3D=₹100 | 7D=₹200 | 10D=₹250 | 15D=₹350 | 30D=₹600 | 90D=₹1500</i>`
  );
});

// ---------- PURCHASE FLOW (ALL 6 ENGINES) ----------
bot.hears(["🛒 Purchase Product", "Purchase Product"], async (ctx) => {
  clearUserState(ctx.from.id);
  await ctx.replyWithHTML(`🛒 <b>Select Engine to Purchase:</b>`, {
    reply_markup: {
      keyboard: [
        [
          { text: "🐍 Snake Engine", style: "success" },
          { text: "🚀 Kos Engine", style: "primary" }
        ],
        [
          { text: "⚡ Bolt Engine", style: "success" },
          { text: "🤖 AimAI", style: "primary" }
        ],
        [
          { text: "🥷 Shinigami", style: "danger" },
          { text: "🦖 Rexo Engine", style: "primary" }
        ],
        [{ text: "🔙 Back", style: "danger" }]
      ],
      resize_keyboard: true
    }
  });
});

async function showSelectGameMenu(ctx, app) {
  const uid = String(ctx.from.id);
  const meta = ENGINE_META[app];
  if (!meta) return;

  setProp(`${uid}_selected_app`, app);
  setProp(`${uid}_purchase_step`, "game");

  const keyboardRows =
    app === "shinigami"
      ? [
          [{ text: "Carrom", style: meta.styleCarrom }],
          [{ text: "💰 Price List", style: meta.priceStyle }],
          [{ text: "🔙 Back", style: "danger" }]
        ]
      : [
          [{ text: "8BP", style: meta.style8bp }],
          [{ text: "Carrom", style: meta.styleCarrom }],
          [{ text: "💰 Price List", style: meta.priceStyle }],
          [{ text: "🔙 Back", style: "danger" }]
        ];

  await ctx.replyWithHTML(
    `🙏 Thanks for Choosing ${meta.title.replace(/^[^\s]+\s/, "")}!\n\n` +
      `🎮 Select your game below.\n` +
      `💰 Tap <b>💰 Price List</b> to check current rates.`,
    { reply_markup: { keyboard: keyboardRows, resize_keyboard: true } }
  );
}

bot.hears(["Snake Engine", "🐍 Snake Engine"], (ctx) => showSelectGameMenu(ctx, "snake"));
bot.hears(["Kos Engine", "KOS Engine", "🚀 Kos Engine"], (ctx) => showSelectGameMenu(ctx, "kos"));
bot.hears(["Bolt Engine", "⚡ Bolt Engine"], (ctx) => showSelectGameMenu(ctx, "bolt"));
bot.hears(["AimAI", "AimAi", "🤖 AimAI"], (ctx) => showSelectGameMenu(ctx, "aimai"));
bot.hears(["Shinigami", "🥷 Shinigami"], (ctx) => showSelectGameMenu(ctx, "shinigami"));
bot.hears(["Rexo Engine", "Rexo", "🦖 Rexo Engine"], (ctx) => showSelectGameMenu(ctx, "rexo"));

// ---------- PRICES MENU (ALL ENGINES + SPECIFIC) ----------
async function sendAllEnginesPriceList(ctx) {
  const uid = String(ctx.from.id);
  for (const eng of Object.keys(ENGINE_KEYS)) {
    await ctx.replyWithHTML(buildPriceListText(uid, eng));
  }
}

bot.hears(["💰 Prices", "Prices"], async (ctx) => {
  await ctx.replyWithHTML(`💰 <b>Select Engine to View Price List:</b>`, {
    reply_markup: {
      inline_keyboard: [
        [{ text: "📋 All Engines Price List", callback_data: "price_all_engines", style: "success" }],
        [
          { text: "🐍 Snake", callback_data: "price_eng_snake", style: "primary" },
          { text: "🚀 Kos", callback_data: "price_eng_kos", style: "primary" }
        ],
        [
          { text: "⚡ Bolt", callback_data: "price_eng_bolt", style: "success" },
          { text: "🤖 AimAI", callback_data: "price_eng_aimai", style: "success" }
        ],
        [
          { text: "🥷 Shinigami", callback_data: "price_eng_shinigami", style: "danger" },
          { text: "🦖 Rexo", callback_data: "price_eng_rexo", style: "primary" }
        ]
      ]
    }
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

bot.hears(["💰 Price List", "Price List"], (ctx) => {
  const uid = String(ctx.from.id);
  const eng = getProp(`${uid}_selected_app`);
  if (!eng || !ENGINE_KEYS[eng]) {
    return ctx.replyWithHTML(
      "⚠️ Select an engine first or use:\n<code>/pricelist all</code>\n<code>/pricelist snake</code>\n<code>/pricelist kos</code>\n<code>/pricelist bolt</code>\n<code>/pricelist aimai</code>\n<code>/pricelist shinigami</code>\n<code>/pricelist rexo</code>"
    );
  }
  ctx.replyWithHTML(buildPriceListText(uid, eng));
});

bot.command(["pricelist", "priceList"], async (ctx) => {
  const uid = String(ctx.from.id);
  const args = ctx.message.text.trim().split(/\s+/);
  if (args.length < 2) {
    return ctx.reply("Example:\n/pricelist all\n/pricelist snake\n/pricelist kos\n/pricelist bolt\n/pricelist aimai\n/pricelist shinigami\n/pricelist rexo");
  }
  const engine = args[1].toLowerCase();
  if (engine === "all") return sendAllEnginesPriceList(ctx);
  if (!ENGINE_KEYS[engine]) return ctx.reply("❌ Invalid engine.");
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
          [{ text: "3 Days", style: "primary" }, { text: "10 Days", style: "primary" }],
          [{ text: "30 Days", style: "success" }, { text: "90 Days", style: "success" }],
          [{ text: "⬅️ Back", style: "danger" }]
        ],
        resize_keyboard: true
      }
    });
  }

  if (engine === "kos") {
    return ctx.replyWithHTML("⏳ Select Duration", {
      reply_markup: {
        keyboard: [
          [{ text: "1 Day", style: "primary" }, { text: "7 Days", style: "primary" }],
          [{ text: "15 Days", style: "success" }, { text: "30 Days", style: "success" }],
          [{ text: "⬅️ Back", style: "danger" }]
        ],
        resize_keyboard: true
      }
    });
  }

  if (engine === "bolt") {
    const boltKeyboard = [
      [{ text: "1 Day", style: "success" }, { text: "3 Days", style: "primary" }],
      [{ text: "7 Days", style: "success" }, { text: "15 Days", style: "primary" }]
    ];
    if (game === "8bp") {
      boltKeyboard.push([{ text: "30 Days", style: "success" }]);
    } else {
      boltKeyboard.push([{ text: "30 Days", style: "success" }, { text: "90 Days", style: "primary" }]);
    }
    boltKeyboard.push([{ text: "⬅️ Back", style: "danger" }]);
    return ctx.replyWithHTML("⏳ Select Bolt Duration", {
      reply_markup: { keyboard: boltKeyboard, resize_keyboard: true }
    });
  }

  if (engine === "aimai" || engine === "shinigami" || engine === "rexo") {
    return ctx.replyWithHTML(`⏳ Select ${APP_NAMES[engine]} Duration`, {
      reply_markup: {
        keyboard: [
          [{ text: "1 Day", style: "success" }, { text: "3 Days", style: "primary" }],
          [{ text: "7 Days", style: "success" }, { text: "15 Days", style: "primary" }],
          [{ text: "30 Days", style: "success" }, { text: "90 Days", style: "primary" }],
          [{ text: "⬅️ Back", style: "danger" }]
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
  const stock = getStockArr(baseKey);
  const stockCount = stock.length;
  const bal = getBalance(uid);

  // 1️⃣ PRICE CHECK
  if (price <= 0) {
    clearUserState(uid);
    const fullName = `${ctx.from.first_name || ""} ${ctx.from.last_name || ""}`.trim();
    const username = ctx.from.username ? `@${ctx.from.username}` : "NoUsername";

    if (MAIN_ADMIN_ID) {
      bot.telegram.sendMessage(
        MAIN_ADMIN_ID,
        `🚨 <b>PRICE NOT SET — ADMIN REQUEST</b>\n` +
          `━━━━━━━━━━━━━━━━━━\n` +
          `👤 <b>User:</b> ${fullName} (${username})\n` +
          `🆔 <b>User ID:</b> <code>${uid}</code>\n` +
          `👑 <b>Role:</b> ${role}\n` +
          `💰 <b>Balance:</b> ₹${bal}\n\n` +
          `📦 <b>Product:</b> ${appName}\n` +
          `🎮 <b>Game:</b> ${game.toUpperCase()}\n` +
          `⏳ <b>Duration:</b> ${duration} Days\n` +
          `🔑 <b>Key Code:</b> <code>${baseKey}</code>\n\n` +
          `👉 Set price using /managePrices or /addreseller`,
        { parse_mode: "HTML" }
      ).catch(() => {});
    }

    return ctx.replyWithHTML(
      `⚠️ <b>Price Not Confirmed / Set Yet!</b>\n\n` +
        `📦 Product: ${appName}\n` +
        `🎮 Game: ${game.toUpperCase()}\n` +
        `⏳ Duration: ${duration} Days\n\n` +
        `📩 <b>Your request has been sent to Admin.</b> Please try again after price is updated.`,
      getMainKeyboard()
    );
  }

  // 2️⃣ DIRECT INVOICE / CONFIRM PURCHASE
  const sid = Date.now().toString();
  setProp(`${uid}_purchase_sid`, sid);

  if (reseller) {
    const keyboard = [];
    const maxQty = Math.max(1, Math.min(stockCount || 1, 10));

    for (let i = 1; i <= maxQty; i += 2) {
      const row = [{ text: `${i} Key${i > 1 ? "s" : ""}`, style: "primary" }];
      if (i + 1 <= maxQty) {
        row.push({ text: `${i + 1} Keys`, style: "primary" });
      }
      keyboard.push(row);
    }

    if (stockCount > 10) {
      keyboard.push([{ text: "📦 All Stock", style: "success" }]);
    }
    keyboard.push([{ text: "❌ Cancel", style: "danger" }]);

    setUserState(uid, { action: "reseller_select_qty", key: baseKey, price, stockCount, appName, game, duration });

    return ctx.replyWithHTML(
      `🧾 <b>Confirm Purchase (Invoice)</b>\n━━━━━━━━━━━━━━━━━━\n` +
        `📦 Product: ${appName}\n` +
        `🎮 Game: ${game.toUpperCase()}\n` +
        `⏳ Duration: ${duration} Days\n` +
        `💰 Price per key: <b>₹${price}</b>\n` +
        `📊 Stock Available: ${stockCount}\n` +
        `💳 Your Balance: ₹${bal}\n` +
        `👤 Role: Reseller\n\n` +
        `Select quantity:`,
      { reply_markup: { keyboard, resize_keyboard: true } }
    );
  } else {
    setUserState(uid, { action: "user_yes_no", key: baseKey, qty: 1, price, appName, game, duration });
    return ctx.replyWithHTML(
      `🧾 <b>Confirm Purchase (Invoice)</b>\n━━━━━━━━━━━━━━━━━━\n` +
        `📦 Product: ${appName}\n` +
        `🎮 Game: ${game.toUpperCase()}\n` +
        `⏳ Duration: ${duration} Days\n` +
        `💰 Price: <b>₹${price}</b>\n` +
        `📊 Stock Available: ${stockCount}\n` +
        `💳 Your Balance: ₹${bal}\n` +
        `👤 Role: User\n\n` +
        `Do you want to continue?`,
      {
        reply_markup: {
          keyboard: [[{ text: "✅ Yes", style: "success" }, { text: "❌ No", style: "danger" }]],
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
  const stock = getStockArr(key);
  const bal = getBalance(uid);

  if (priceEach <= 0) {
    clearUserState(uid);
    return ctx.replyWithHTML("⚠️ Price is not set for this plan yet.", getMainKeyboard());
  }
  if (bal < total) {
    clearUserState(uid);
    return ctx.replyWithHTML(
      `🔴 <b>Insufficient Balance!</b>\n💵 Total: <b>₹${total}</b>\n💰 Your Balance: <b>₹${bal}</b>`,
      getMainKeyboard()
    );
  }
  if (stock.length < qty) {
    clearUserState(uid);
    return ctx.replyWithHTML(`🔴 <b>Not enough stock!</b> Only <b>${stock.length}</b> left.`, getMainKeyboard());
  }

  const delivered = stock.splice(0, qty);
  setProp(`${key}_stock`, stock);
  setBalance(uid, bal - total);

  let hist = getProp(`${uid}_history`, []);
  if (!Array.isArray(hist)) hist = [];
  hist.unshift({
    item: `${key} x${qty}`,
    price: total,
    key: delivered.join(", "),
    date: new Date().toLocaleString("en-IN")
  });
  setProp(`${uid}_history`, hist.slice(0, 20));

  clearUserState(uid);
  const keysBlock = delivered.map((k) => `<code>${k}</code>`).join("\n");
  await ctx.replyWithHTML(
    `🟢 <b>Purchase Successful!</b>\n━━━━━━━━━━━━━━━━━━\n` +
      `📦 <b>Plan:</b> <code>${key}</code>\n` +
      `🔢 <b>Qty:</b> ${qty}\n` +
      `💵 <b>Paid:</b> ₹${total}\n\n` +
      `🔑 <b>Your Key${qty > 1 ? "s" : ""}:</b>\n${keysBlock}\n\n` +
      `💰 Remaining Balance: <b>₹${bal - total}</b>`,
    getMainKeyboard()
  );
}

// ---------- /addreseller & resellerGridInput ----------
bot.command(["addreseller", "addReseller"], async (ctx) => {
  if (!isAdmin(ctx.from.id)) return ctx.reply("❌ Only admin allowed.");
  const args = ctx.message.text.trim().split(/\s+/);
  if (args.length < 2) {
    return ctx.reply("Usage:\n\n/addreseller USERID USERID");
  }

  const ids = args.slice(1).map(String);
  setProp("reseller_add_targets", ids);

  let team = getProp("team_list", []);
  if (!Array.isArray(team)) team = [];
  team = team.map(String);
  for (const id of ids) {
    if (!team.includes(id)) team.push(id);
  }
  setProp("team_list", team);

  for (const id of ids) {
    const oldGrid = getProp(`${id}_grid`, null);
    if (oldGrid && typeof oldGrid === "object") {
      let oldText = "";
      for (const key of ALL_PRICE_KEYS) {
        const value = oldGrid[key];
        if (value !== undefined && value !== null && String(value).trim() !== "" && String(value) !== "XX") {
          oldText += `${key}=${value}\n`;
        }
      }
      if (oldText !== "") {
        await ctx.replyWithHTML(
          `📋 <b>PREVIOUS RATE SUGGESTION</b>\n\nReseller ID: <code>${id}</code>\n\n<pre>${oldText.trim()}</pre>`
        );
      }
    }
  }

  const grid = ALL_PRICE_KEYS.map((k) => `${k}=XX`).join("\n");
  await ctx.replyWithHTML(
    `📄 <b>Send Full Reseller Price Grid</b>\n\nReplace XX with prices, then copy-paste the complete grid:\n\n<pre>${grid}</pre>`
  );
  setUserState(ctx.from.id, { action: "resellerGridInput" });
});

// ---------- /adminLogin, /adminPanel, /managePrices ----------
bot.command(["adminLogin", "adminlogin", "login", "setting"], async (ctx) => {
  if (isAdmin(ctx.from.id)) {
    return ctx.replyWithHTML(`🟢 <b>Admin Login Successful!</b>\n👤 <b>Admin ID:</b> <code>${ctx.from.id}</code>\n\n👉 Open panel using /adminPanel`);
  }
  return ctx.replyWithHTML("⚠️ You are not authorized to access admin panel.");
});

async function sendAdminPanel(ctx) {
  if (!isAdmin(ctx.from.id)) {
    return ctx.replyWithHTML("⚠️ You are not authorized to access admin panel.");
  }

  await ctx.replyWithHTML(
    `👋 <b>Hello ${ctx.from.first_name}</b>\n\n` +
      `Welcome to <b>Admin Panel</b> of @${ctx.botInfo.username}\n` +
      `🗄️ <b>DB:</b> PostgreSQL Connected (Permanent)\n\n` +
      `• Add Balance: <code>/addbalance USERID AMOUNT</code>\n` +
      `• Remove Balance: <code>/removebalance USERID AMOUNT</code>\n` +
      `• Add Reseller: <code>/addreseller USERID</code>\n` +
      `• Set Price: <code>/managePrices</code>\n` +
      `• View Stock: <code>/viewStock</code>\n` +
      `• Price List: <code>/pricelist all</code>\n` +
      `• Fake Stock: <code>/fake all</code> | <code>/unfake all</code>\n` +
      `• Test Price: <code>/fakeprice all</code>`,
    {
      reply_markup: {
        inline_keyboard: [
          [
            { text: "📦 Upload Snake Stock", callback_data: "stock_engine_snake", style: "success" },
            { text: "📦 Upload Kos Stock", callback_data: "stock_engine_kos", style: "primary" }
          ],
          [
            { text: "📦 Upload Bolt Stock", callback_data: "stock_engine_bolt", style: "success" },
            { text: "📦 Upload AimAi Stock", callback_data: "stock_engine_aimai", style: "primary" }
          ],
          [
            { text: "📦 Upload Shinigami Stock", callback_data: "stock_engine_shinigami", style: "success" },
            { text: "📦 Upload Rexo Stock", callback_data: "stock_engine_rexo", style: "primary" }
          ],
          [
            { text: "📊 View Stock Menu", callback_data: "open_stock_menu", style: "primary" },
            { text: "💲 Set User Price", callback_data: "manage_prices_menu", style: "success" }
          ],
          [
            { text: "💼 View Resellers", callback_data: "admin_view_resellers", style: "success" },
            { text: "🚫 Remove Reseller", callback_data: "admin_rem_reseller", style: "danger" }
          ],
          [
            { text: "📄 Change QR", callback_data: "admin_change_qr", style: "primary" },
            { text: "📢 Broadcast", callback_data: "admin_broadcast", style: "success" }
          ]
        ]
      }
    }
  );
}

bot.command(["adminPanel", "adminpanel", "admin"], sendAdminPanel);

async function showManagePricesEngine(ctx, engine) {
  if (!isAdmin(ctx.from.id)) return ctx.reply("❌ Only admin allowed.");
  if (engine && ENGINE_KEYS[engine]) {
    const keys = ENGINE_KEYS[engine];
    const oldText = keys.map((k) => `${k}=${getProp(`${k}_price`, 0)}`).join("\n");
    const gridText = keys.map((k) => `${k}=XX`).join("\n");
    await ctx.replyWithHTML(`📋 <b>CURRENT USER PRICES (${engine.toUpperCase()})</b>\n\n<pre>${oldText}</pre>`);
    await ctx.replyWithHTML(`💲 <b>Send New User Price Grid</b>\n\nReplace <code>XX</code> with new rate:\n\n<pre>${gridText}</pre>`);
    setUserState(ctx.from.id, { action: "userPriceGridInput" });
    return;
  }
  await ctx.replyWithHTML(`💲 <b>Select Engine to Set User Prices:</b>`, {
    reply_markup: {
      inline_keyboard: [
        [
          { text: "🐍 Snake Engine", callback_data: "mp_snake", style: "success" },
          { text: "🚀 Kos Engine", callback_data: "mp_kos", style: "primary" }
        ],
        [
          { text: "⚡ Bolt Engine", callback_data: "mp_bolt", style: "success" },
          { text: "🤖 AimAI", callback_data: "mp_aimai", style: "primary" }
        ],
        [
          { text: "🥷 Shinigami", callback_data: "mp_shinigami", style: "danger" },
          { text: "🦖 Rexo Engine", callback_data: "mp_rexo", style: "primary" }
        ]
      ]
    }
  });
}

bot.command(
  ["managePrices", "manageprices", "priceSnakeEngine", "priceKosEngine", "priceBoltEngine", "priceAimAI", "priceShinigami", "priceRexoEngine"],
  async (ctx) => {
    const txt = ctx.message.text.toLowerCase();
    const arg = txt.split(/\s+/)[1];
    let eng = arg;
    if (!eng) {
      if (txt.includes("snake")) eng = "snake";
      else if (txt.includes("kos")) eng = "kos";
      else if (txt.includes("bolt")) eng = "bolt";
      else if (txt.includes("aimai")) eng = "aimai";
      else if (txt.includes("shinigami")) eng = "shinigami";
      else if (txt.includes("rexo")) eng = "rexo";
    }
    await showManagePricesEngine(ctx, eng);
  }
);

bot.action("manage_prices_menu", async (ctx) => {
  await ctx.answerCbQuery();
  await showManagePricesEngine(ctx, null);
});
bot.action(/^mp_(.+)$/, async (ctx) => {
  await ctx.answerCbQuery();
  await showManagePricesEngine(ctx, ctx.match[1]);
});

// ---------- CHECK STOCK MENU (BUTTON PER ENGINE + ALL) ----------
async function showStockSelectionMenu(ctx) {
  await ctx.replyWithHTML(`📦 <b>Select Engine to Check Stock:</b>`, {
    reply_markup: {
      inline_keyboard: [
        [{ text: "📊 All Engines Stock", callback_data: "view_all_stock", style: "success" }],
        [
          { text: "🐍 Snake", callback_data: "check_stk_snake", style: "primary" },
          { text: "🚀 Kos", callback_data: "check_stk_kos", style: "primary" }
        ],
        [
          { text: "⚡ Bolt", callback_data: "check_stk_bolt", style: "success" },
          { text: "🤖 AimAI", callback_data: "check_stk_aimai", style: "success" }
        ],
        [
          { text: "🥷 Shinigami", callback_data: "check_stk_shinigami", style: "danger" },
          { text: "🦖 Rexo", callback_data: "check_stk_rexo", style: "primary" }
        ]
      ]
    }
  });
}

async function showAllStock(ctx) {
  let msg = `📊 <b>ALL ENGINE STOCK</b>\n━━━━━━━━━━━━━━━━━━\n\n`;
  for (const [eng, keys] of Object.entries(ENGINE_KEYS)) {
    msg += `<b>${ENGINE_META[eng].title}</b>\n`;
    for (const k of keys) {
      const count = getStockArr(k).length;
      const dot = count > 0 ? "🟢" : "🔴";
      const label = k.replace(`${eng}_`, "").replace("_", " ").toUpperCase() + "D";
      msg += `${dot} ${label} ➜ <code>${count}</code>\n`;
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
  await ctx.replyWithHTML(buildEngineStockText(eng));
});

bot.action(/^stock_engine_(.+)$/, async (ctx) => {
  await ctx.answerCbQuery();
  if (!isAdmin(ctx.from.id)) return;
  const eng = ctx.match[1];
  const keys = ENGINE_KEYS[eng];
  if (!keys) return;
  const buttons = keys.map((k) => [
    { text: `➕ ${k} (${getStockArr(k).length})`, callback_data: `up_key_${k}`, style: getStockArr(k).length > 0 ? "success" : "primary" }
  ]);
  await ctx.replyWithHTML(`📦 <b>${ENGINE_META[eng].title} — Select Plan to Upload Keys:</b>`, {
    reply_markup: { inline_keyboard: buttons }
  });
});

bot.action(/^up_key_(.+)$/, async (ctx) => {
  await ctx.answerCbQuery();
  if (!isAdmin(ctx.from.id)) return;
  setUserState(ctx.from.id, { action: "upload_stock_keys", targetKey: ctx.match[1] });
  await ctx.replyWithHTML(`📦 <b>Send keys for</b> <code>${ctx.match[1]}</code> (one key per line):`);
});

// ---------- BALANCE, ADD BALANCE, HISTORY ----------
bot.hears(["💳 Check Balance", "Check Balance"], (ctx) => {
  const uid = String(ctx.from.id);
  ctx.replyWithHTML(
    `💳 <b>Balance Info</b>\n🆔 ID: <code>${uid}</code>\n👑 Role: ${isReseller(uid) ? "Reseller" : "User"}\n💰 Balance: <b>₹${getBalance(uid)}</b>`
  );
});

bot.hears(["➕ Add Balance", "Add Balance"], (ctx) => {
  const qr = getProp("payment_qr_id");
  const msg = `➕ <b>Add Balance</b>\n\nPay on QR & send screenshot to admin.\nYour User ID: <code>${ctx.from.id}</code>`;
  if (qr) return ctx.replyWithPhoto(qr, { caption: msg, parse_mode: "HTML" });
  return ctx.replyWithHTML(msg);
});

bot.hears(["🧾 Purchase History", "Purchase History"], (ctx) => {
  const hist = getProp(`${ctx.from.id}_history`, []);
  if (!Array.isArray(hist) || hist.length === 0) {
    return ctx.replyWithHTML("🧾 Abhi koi purchase history nahi hai.");
  }
  const text = hist
    .slice(0, 10)
    .map((h, i) => `${i + 1}. <code>${h.item}</code> — ₹${h.price}\n🔑 <code>${h.key}</code>`)
    .join("\n\n");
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

simpleAction("admin_rem_reseller", "rem_reseller", "🚫 Hatane ke liye Reseller User ID bhejein:");
simpleAction("admin_change_qr", "change_qr", "📄 Naya Payment QR Photo send karein:");
simpleAction("admin_broadcast", "broadcast", "📢 Broadcast message likh kar bhejein:");

bot.action("admin_view_resellers", async (ctx) => {
  await ctx.answerCbQuery();
  if (!isAdmin(ctx.from.id)) return;
  const list = getProp("team_list", []);
  await ctx.replyWithHTML(
    Array.isArray(list) && list.length
      ? `💼 <b>Resellers List:</b>\n\n${list.map((i) => `• <code>${i}</code>`).join("\n")}`
      : "💼 No resellers added."
  );
});

bot.on("photo", (ctx) => {
  if (getUserState(ctx.from.id)?.action === "change_qr" && isAdmin(ctx.from.id)) {
    setProp("payment_qr_id", ctx.message.photo.pop().file_id);
    clearUserState(ctx.from.id);
    return ctx.replyWithHTML("🟢 <b>Payment QR updated!</b>");
  }
});

// ---------- UNIFIED TEXT HANDLER ----------
bot.on("text", async (ctx) => {
  const uid = String(ctx.from.id);
  const state = getUserState(uid);
  if (!state) return;
  const txt = ctx.message.text.trim();

  // Normal User Yes -> Check Balance & Stock -> Final Order Invoice
  if (state.action === "user_yes_no" && txt === "✅ Yes") {
    const bal = getBalance(uid);
    const stockCount = getStockArr(state.key).length;

    if (bal < state.price) {
      clearUserState(uid);
      return ctx.replyWithHTML(
        `🔴 <b>Insufficient Balance!</b>\n💵 Price: <b>₹${state.price}</b>\n💰 Balance: <b>₹${bal}</b>`,
        getMainKeyboard()
      );
    }

    if (stockCount <= 0) {
      clearUserState(uid);
      return ctx.replyWithHTML(
        `🔴 <b>Out of Stock!</b>\n📦 Product: ${state.appName} (${state.game.toUpperCase()} - ${state.duration} Days)`,
        getMainKeyboard()
      );
    }

    setUserState(uid, { action: "final_confirm_buy", key: state.key, qty: 1 });
    return ctx.replyWithHTML(
      `🧾 <b>FINAL ORDER INVOICE</b>\n━━━━━━━━━━━━━━━━━━\n` +
        `📦 Product: ${state.appName}\n` +
        `🎮 Game: ${state.game.toUpperCase()}\n` +
        `⏳ Duration: ${state.duration} Days\n` +
        `🔢 Quantity: <b>1 Key</b>\n` +
        `💰 <b>Total Payable: ₹${state.price}</b>\n` +
        `💳 Remaining Balance After Pay: ₹${bal - state.price}\n\n` +
        `Tap <b>✅ Confirm</b> to receive your key instantly:`,
      {
        reply_markup: {
          keyboard: [[{ text: "✅ Confirm", style: "success" }, { text: "❌ Cancel", style: "danger" }]],
          resize_keyboard: true
        }
      }
    );
  }

  // Reseller quantity select -> Check Balance & Stock -> Final Reseller Invoice
  if (state.action === "reseller_select_qty") {
    let qty = 0;
    if (txt.includes("All Stock")) {
      qty = state.stockCount;
    } else {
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
      return ctx.replyWithHTML(
        `🔴 <b>Insufficient Balance!</b>\n💵 Total for ${qty} keys: <b>₹${total}</b>\n💰 Your Balance: <b>₹${bal}</b>`,
        getMainKeyboard()
      );
    }

    setUserState(uid, { action: "final_confirm_buy", key: state.key, qty });
    return ctx.replyWithHTML(
      `🧾 <b>FINAL RESELLER INVOICE</b>\n━━━━━━━━━━━━━━━━━━\n` +
        `📦 Product: ${state.appName}\n` +
        `🎮 Game: ${state.game.toUpperCase()}\n` +
        `⏳ Duration: ${state.duration} Days\n` +
        `🔢 Quantity: <b>${qty} Key${qty > 1 ? "s" : ""}</b>\n` +
        `💵 Rate: ₹${state.price}/key\n` +
        `💰 <b>Total Payable: ₹${total}</b>\n` +
        `💳 Remaining Balance After Pay: ₹${bal - total}\n\n` +
        `Tap <b>✅ Confirm</b> to receive your keys instantly:`,
      {
        reply_markup: {
          keyboard: [[{ text: "✅ Confirm", style: "success" }, { text: "❌ Cancel", style: "danger" }]],
          resize_keyboard: true
        }
      }
    );
  }

  // User or Reseller Final Confirm -> Deliver Keys
  if (state.action === "final_confirm_buy" && txt === "✅ Confirm") {
    return completePurchase(ctx, state.key, state.qty);
  }

  // Admin inputs
  if (!isAdmin(ctx.from.id)) return;

  if (state.action === "userPriceGridInput") {
    const lines = txt.split("\n");
    let updatedCount = 0;
    let summary = "";
    for (const line of lines) {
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
    if (updatedCount === 0) return ctx.reply("⚠️ Koi price change nahi hua.");
    return ctx.replyWithHTML(`✅ <b>User Prices Updated!</b>\n\n${summary.trim()}`);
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

    return ctx.reply(
      `✅ Reseller pricing applied successfully.\n\n👥 Total Updated: ${ids.length}\n💰 Prices Changed: ${Object.keys(parsedGrid).length}`
    );
  }

  if (state.action === "upload_stock_keys") {
    const keys = txt.split("\n").map((l) => l.trim()).filter(Boolean);
    if (!keys.length) return ctx.reply("⚠️ Valid keys bhejein.");
    const arr = getStockArr(state.targetKey);
    arr.push(...keys);
    setProp(`${state.targetKey}_stock`, arr);
    clearUserState(uid);
    return ctx.replyWithHTML(`🟢 Added <b>${keys.length}</b> keys to <code>${state.targetKey}</code>.`);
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
  res.end("Techno Aabid Store (PostgreSQL) is auto-running on Render!");
}).listen(PORT, () => console.log(`HTTP listening on port ${PORT}`));

initDB()
  .then(() => bot.telegram.deleteWebhook({ drop_pending_updates: true }))
  .then(() => bot.launch())
  .then(() => console.log("🚀 Techno Aabid Store Bot started with PostgreSQL!"))
  .catch((err) => {
    console.error("Startup error:", err);
    process.exit(1);
  });

process.once("SIGINT", () => bot.stop("SIGINT"));
process.once("SIGTERM", () => bot.stop("SIGTERM"));
