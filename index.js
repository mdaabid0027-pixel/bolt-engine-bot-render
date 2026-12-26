const { Telegraf } = require("telegraf");
const http = require("http");
const fs = require("fs");
const path = require("path");

const BOT_TOKEN = process.env.BOT_TOKEN;
if (!BOT_TOKEN) {
  console.error("❌ BOT_TOKEN missing! Set it in Render Environment Variables.");
  process.exit(1);
}

const bot = new Telegraf(BOT_TOKEN);

const DEFAULT_ADMINS = (process.env.ADMIN_IDS || "5006281199")
  .split(",")
  .map((id) => Number(id.trim()))
  .filter(Boolean);

const MAIN_ADMIN_ID = DEFAULT_ADMINS[0];

// ---------- LOCAL JSON STORAGE (data.json) ----------
const DB_FILE = path.join(__dirname, "data.json");
let db = {};

function loadDB() {
  try {
    if (fs.existsSync(DB_FILE)) {
      db = JSON.parse(fs.readFileSync(DB_FILE, "utf8") || "{}");
    }
  } catch (e) {
    db = {};
  }
}

function saveDB() {
  try {
    fs.writeFileSync(DB_FILE, JSON.stringify(db, null, 2), "utf8");
  } catch (e) {
    console.error("DB Save Error:", e);
  }
}

loadDB();

const getProp = (key, fallback = null) =>
  db[key] !== undefined && db[key] !== null ? db[key] : fallback;

const setProp = (key, value) => {
  db[key] = value;
  saveDB();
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
  saveDB();
};

// ---------- ALL 5 ENGINES CONFIG ----------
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
  ]
};

const ALL_PRICE_KEYS = [
  ...ENGINE_KEYS.snake,
  ...ENGINE_KEYS.kos,
  ...ENGINE_KEYS.bolt,
  ...ENGINE_KEYS.aimai,
  ...ENGINE_KEYS.shinigami
];

const ENGINE_META = {
  snake: { label: "🐍 Snake Engine", title: "🐍 Snake Engine", emoji: "🐍", style8bp: "primary", styleCarrom: "success", priceStyle: "primary" },
  kos: { label: "🚀 Kos Engine", title: "🚀 KOS Engine", emoji: "🚀", style8bp: "success", styleCarrom: "primary", priceStyle: "success" },
  bolt: { label: "⚡ Bolt Engine", title: "⚡ Bolt Engine", emoji: "⚡", style8bp: "primary", styleCarrom: "success", priceStyle: "primary" },
  aimai: { label: "🤖 AimAI", title: "🤖 AimAI", emoji: "🤖", style8bp: "primary", styleCarrom: "success", priceStyle: "primary" },
  shinigami: { label: "🥷 Shinigami", title: "⚡ Shinigami", emoji: "🥷", style8bp: "primary", styleCarrom: "success", priceStyle: "danger" }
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
          { text: "🧾 Purchase History", style: "success" }
        ]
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
  }

  return text;
}

// ---------- selectGameMenu (Converted from BJS) ----------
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
          [{ text: "🔙 Back", style: "danger" }]
        ]
      : [
          [{ text: "8BP", style: meta.style8bp }],
          [{ text: "Carrom", style: meta.styleCarrom }],
          [{ text: "🔙 Back", style: "danger" }]
        ];

  await ctx.replyWithHTML(
    `🙏 Thanks for Choosing ${meta.title.replace(/^[^\s]+\s/, "")}!\n\n` +
      `🎮 Select your game below.\n\n` +
      `💰 Want to check ${meta.title.replace(/^[^\s]+\s/, "")} prices?\n` +
      `👇 Tap the button below to view the current price list. 👇`,
    {
      reply_markup: {
        keyboard: keyboardRows,
        resize_keyboard: true
      }
    }
  );

  await ctx.replyWithHTML(
    `${meta.title} Price List\n\n👇 Check your prices below 👇`,
    {
      reply_markup: {
        inline_keyboard: [
          [
            {
              text: `${meta.emoji} 💰 Check ${app.toUpperCase()} Price`,
              callback_data: `pricelist_${app}`,
              style: meta.priceStyle
            }
          ]
        ]
      }
    }
  );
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

  // Bot ID auto-increment
  let botId = getProp(`${uid}_botid`);
  if (!botId) {
    let nextBotId = parseInt(getProp("next_botid", 0)) + 1;
    botId = nextBotId;
    setProp("next_botid", nextBotId);
    setProp(`${uid}_botid`, botId);
    setProp(`botid_${botId}`, uid);
  }

  // 500 users per list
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

bot.hears("🔙 Back", runStartt);

// ---------- /adminLogin & COLORED /adminPanel ----------
bot.command(["adminLogin", "adminlogin", "login", "setting"], async (ctx) => {
  if (isAdmin(ctx.from.id)) {
    return ctx.replyWithHTML(
      `🟢 <b>Admin Login Successful!</b>\n👤 <b>Admin ID:</b> <code>${ctx.from.id}</code>\n\n👉 Open panel using /adminPanel`
    );
  }
  return ctx.replyWithHTML("⚠️ You are not authorized to access admin panel.");
});

async function sendAdminPanel(ctx) {
  const userId = ctx.from.id;
  if (!isAdmin(userId)) {
    const username = ctx.from.username ? "@" + ctx.from.username : "NoUsername";
    if (MAIN_ADMIN_ID) {
      bot.telegram.sendMessage(
        MAIN_ADMIN_ID,
        `🚨 <b>Unauthorized Admin Panel Access Attempt</b>\n\n👤 Username: ${username}\n🆔 ID: <code>${userId}</code>`,
        { parse_mode: "HTML" }
      ).catch(() => {});
    }
    return ctx.replyWithHTML("⚠️ You are not authorized to access admin panel.");
  }

  const text =
    `👋 <b>Hello ${ctx.from.first_name}</b>\n\n` +
    `Welcome to <b>Admin Panel</b> of @${ctx.botInfo.username}\n\n` +
    `Manage your bot from options below:`;

  await ctx.replyWithHTML(text, {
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
          { text: "📊 View Stock", callback_data: "view_all_stock", style: "primary" }
        ],
        [
          { text: "💲 Set User Price", callback_data: "manage_prices_menu", style: "primary" },
          { text: "💼 View Resellers", callback_data: "admin_view_resellers", style: "success" }
        ],
        [
          { text: "🔐 Add Reseller", callback_data: "admin_add_reseller_help", style: "success" },
          { text: "🚫 Remove Reseller", callback_data: "admin_rem_reseller", style: "danger" }
        ],
        [
          { text: "➕ Add Balance", callback_data: "admin_add_bal", style: "success" },
          { text: "➖ Remove Balance", callback_data: "admin_rem_bal", style: "danger" }
        ],
        [
          { text: "📄 Change QR", callback_data: "admin_change_qr", style: "primary" },
          { text: "📢 Broadcast", callback_data: "admin_broadcast", style: "success" }
        ]
      ]
    }
  });
}

bot.command(["adminPanel", "adminpanel", "admin"], sendAdminPanel);

// ---------- COLORED /managePrices (XX GRID) ----------
async function showManagePricesEngine(ctx, engine) {
  if (!isAdmin(ctx.from.id)) return ctx.reply("❌ Only admin allowed.");

  if (engine && ENGINE_KEYS[engine]) {
    const keys = ENGINE_KEYS[engine];
    const oldText = keys.map((k) => `${k}=${getProp(`${k}_price`, 0)}`).join("\n");
    const gridText = keys.map((k) => `${k}=XX`).join("\n");

    await ctx.replyWithHTML(
      `📋 <b>CURRENT USER PRICES (${engine.toUpperCase()})</b>\n\n<pre>${oldText}</pre>`
    );
    await ctx.replyWithHTML(
      `💲 <b>Send New User Price Grid</b>\n\n` +
        `Jiska price change karna hai usmein <code>XX</code> hata kar rate likhein (jiska <code>XX</code> rahega uska old price nahi badlega):\n\n` +
        `<pre>${gridText}</pre>`
    );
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
          { text: "🥷 Shinigami", callback_data: "mp_shinigami", style: "danger" }
        ]
      ]
    }
  });
}

bot.command(
  ["managePrices", "manageprices", "priceSnakeEngine", "priceKosEngine", "priceBoltEngine", "priceAimAI", "priceShinigami"],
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

// ---------- /addreseller (FULL 5-ENGINE XX GRID) ----------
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
        const val = oldGrid[key];
        if (val !== undefined && val !== null && String(val).trim() !== "" && String(val) !== "XX") {
          oldText += `${key}=${val}\n`;
        }
      }
      if (oldText) {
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

bot.action("admin_add_reseller_help", async (ctx) => {
  await ctx.answerCbQuery();
  await ctx.replyWithHTML("Send command:\n<code>/addreseller USERID</code>");
});

// ---------- /pricelist (COMMAND + INLINE CALLBACK) ----------
bot.command(["pricelist", "priceList"], async (ctx) => {
  const uid = String(ctx.from.id);
  const args = ctx.message.text.trim().split(/\s+/);
  if (args.length < 2) {
    return ctx.reply(
      "❌ Please select an engine.\n\nExample:\n/pricelist snake\n/pricelist kos\n/pricelist bolt\n/pricelist aimai\n/pricelist shinigami"
    );
  }

  const engine = args[1].toLowerCase();
  if (!ENGINE_KEYS[engine]) {
    return ctx.reply("❌ Invalid engine.\n\nAvailable:\n🐍 snake\n🚀 kos\n⚡ bolt\n🤖 aimai\n⚡ shinigami");
  }

  await ctx.replyWithHTML(buildPriceListText(uid, engine));
});

bot.action(/^pricelist_(.+)$/, async (ctx) => {
  await ctx.answerCbQuery();
  const engine = ctx.match[1].toLowerCase();
  if (!ENGINE_KEYS[engine]) return;
  await ctx.replyWithHTML(buildPriceListText(String(ctx.from.id), engine));
});

// ---------- CHECK STOCK & UPLOAD STOCK ----------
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

bot.hears(["📦 Check Stock", "Check Stock"], showAllStock);
bot.command(["viewStock", "viewstock", "stock"], showAllStock);
bot.action("view_all_stock", async (ctx) => {
  await ctx.answerCbQuery();
  await showAllStock(ctx);
});

bot.action(/^stock_engine_(.+)$/, async (ctx) => {
  await ctx.answerCbQuery();
  if (!isAdmin(ctx.from.id)) return;
  const eng = ctx.match[1];
  const keys = ENGINE_KEYS[eng];
  if (!keys) return;

  const buttons = keys.map((k) => [
    {
      text: `➕ ${k} (${getStockArr(k).length})`,
      callback_data: `up_key_${k}`,
      style: getStockArr(k).length > 0 ? "success" : "primary"
    }
  ]);
  await ctx.replyWithHTML(
    `📦 <b>${ENGINE_META[eng].title} — Select Plan to Upload Keys:</b>`,
    { reply_markup: { inline_keyboard: buttons } }
  );
});

bot.action(/^up_key_(.+)$/, async (ctx) => {
  await ctx.answerCbQuery();
  if (!isAdmin(ctx.from.id)) return;
  const key = ctx.match[1];
  setUserState(ctx.from.id, { action: "upload_stock_keys", targetKey: key });
  await ctx.replyWithHTML(
    `📦 <b>Send keys for</b> <code>${key}</code> (one key per line):`
  );
});

// ---------- PURCHASE FLOW (selectGameMenu + Inline) ----------
bot.hears(["🛒 Purchase Product", "Purchase Product"], async (ctx) => {
  await ctx.replyWithHTML(`🛒 <b>Select Engine to Purchase:</b>`, {
    reply_markup: {
      inline_keyboard: [
        [
          { text: "🐍 Snake Engine", callback_data: "buy_eng_snake", style: "success" },
          { text: "🚀 Kos Engine", callback_data: "buy_eng_kos", style: "primary" }
        ],
        [
          { text: "⚡ Bolt Engine", callback_data: "buy_eng_bolt", style: "success" },
          { text: "🤖 AimAI", callback_data: "buy_eng_aimai", style: "primary" }
        ],
        [
          { text: "🥷 Shinigami", callback_data: "buy_eng_shinigami", style: "danger" }
        ]
      ]
    }
  });
});

// Direct engine text shortcuts (e.g., "AimAI", "Snake Engine", "Kos Engine", "Bolt Engine", "Shinigami")
bot.hears(["Snake Engine", "🐍 Snake Engine"], (ctx) => showSelectGameMenu(ctx, "snake"));
bot.hears(["Kos Engine", "KOS Engine", "🚀 Kos Engine"], (ctx) => showSelectGameMenu(ctx, "kos"));
bot.hears(["Bolt Engine", "⚡ Bolt Engine"], (ctx) => showSelectGameMenu(ctx, "bolt"));
bot.hears(["AimAI", "AimAi", "🤖 AimAI"], (ctx) => showSelectGameMenu(ctx, "aimai"));
bot.hears(["Shinigami", "🥷 Shinigami"], (ctx) => showSelectGameMenu(ctx, "shinigami"));

// Inline engine selection -> open selectGameMenu
bot.action(/^buy_eng_(.+)$/, async (ctx) => {
  await ctx.answerCbQuery();
  const eng = ctx.match[1];
  if (!ENGINE_KEYS[eng]) return;
  await showSelectGameMenu(ctx, eng);
});

// 8BP / Carrom reply keyboard buttons
bot.hears(["8BP", "Carrom"], async (ctx) => {
  const uid = String(ctx.from.id);
  const eng = getProp(`${uid}_selected_app`);
  const game = ctx.message.text.toLowerCase(); // "8bp" or "carrom"

  if (!eng || !ENGINE_KEYS[eng]) {
    return ctx.replyWithHTML("⚠️ Please select an engine first using <b>🛒 Purchase Product</b>.");
  }

  const prefix = `${eng}_${game}_`;
  const matchingKeys = ENGINE_KEYS[eng].filter((k) => k.startsWith(prefix));
  if (!matchingKeys.length) {
    return ctx.replyWithHTML(`⚠️ <b>${game.toUpperCase()}</b> is not available for ${ENGINE_META[eng].title}.`);
  }

  const buttons = matchingKeys.map((k) => {
    const p = getPrice(uid, k);
    const c = getStockArr(k).length;
    const days = k.replace(prefix, "");
    return [
      {
        text: `${c > 0 ? "🟢" : "🔴"} ${days} Day${days === "1" ? "" : "s"} — ₹${p} (${c} left)`,
        callback_data: `buy_item_${k}`,
        style: c > 0 ? "success" : "danger"
      }
    ];
  });

  await ctx.replyWithHTML(
    `<b>${ENGINE_META[eng].title} — ${game.toUpperCase()}</b>\n👇 Select duration to buy:`,
    { reply_markup: { inline_keyboard: buttons } }
  );
});

bot.action(/^buy_item_(.+)$/, async (ctx) => {
  await ctx.answerCbQuery();
  const key = ctx.match[1];
  const uid = String(ctx.from.id);
  const price = getPrice(uid, key);

  if (price <= 0) return ctx.replyWithHTML("⚠️ Price is not set for this plan yet.");

  const stock = getStockArr(key);
  if (stock.length === 0) return ctx.replyWithHTML("🔴 <b>Out of Stock!</b>");

  const bal = getBalance(uid);
  if (bal < price) {
    return ctx.replyWithHTML(`🔴 <b>Insufficient Balance!</b>\nPrice: ₹${price} | Balance: ₹${bal}`);
  }

  const deliveredKey = stock.shift();
  setProp(`${key}_stock`, stock);
  setBalance(uid, bal - price);

  let hist = getProp(`${uid}_history`, []);
  if (!Array.isArray(hist)) hist = [];
  hist.unshift({ item: key, price, key: deliveredKey, date: new Date().toLocaleString("en-IN") });
  setProp(`${uid}_history`, hist.slice(0, 20));

  await ctx.replyWithHTML(
    `🟢 <b>Purchase Successful!</b>\n━━━━━━━━━━━━━━━━━━\n` +
      `📦 <b>Plan:</b> <code>${key}</code>\n` +
      `💵 <b>Paid:</b> ₹${price}\n\n` +
      `🔑 <b>Your Key:</b>\n<code>${deliveredKey}</code>\n\n` +
      `💰 Remaining Balance: <b>₹${bal - price}</b>`
  );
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

// ---------- ADMIN ACTIONS ----------
const simpleAction = (cb, action, msg) =>
  bot.action(cb, async (ctx) => {
    await ctx.answerCbQuery();
    if (!isAdmin(ctx.from.id)) return;
    setUserState(ctx.from.id, { action });
    await ctx.replyWithHTML(msg);
  });

simpleAction("admin_rem_reseller", "rem_reseller", "🚫 Hatane ke liye Reseller User ID bhejein:");
simpleAction("admin_add_bal", "add_bal", "➕ Format: <code>userId amount</code>");
simpleAction("admin_rem_bal", "rem_bal", "➖ Format: <code>userId amount</code>");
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

// ---------- TEXT INPUT HANDLERS (GRIDS, STOCK, BALANCE) ----------
bot.on("text", async (ctx) => {
  const state = getUserState(ctx.from.id);
  if (!state || !isAdmin(ctx.from.id)) return;
  const txt = ctx.message.text.trim();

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
    clearUserState(ctx.from.id);
    if (updatedCount === 0) return ctx.reply("⚠️ Koi bhi price change nahi hua (sabhi XX the).");
    return ctx.replyWithHTML(
      `✅ <b>User Prices Updated Successfully!</b>\n\n🔄 <b>Total Updated:</b> ${updatedCount}\n\n${summary.trim()}`
    );
  }

  if (state.action === "resellerGridInput") {
    const targets = getProp("reseller_add_targets", []);
    const lines = txt.split("\n");
    const parsed = {};
    for (const line of lines) {
      if (!line.includes("=")) continue;
      const [k, ...rest] = line.split("=");
      const key = k.trim().toLowerCase();
      const valRaw = rest.join("=").trim();
      if (valRaw.toUpperCase() === "XX" || valRaw === "") continue;
      const val = Number(valRaw);
      if (!isNaN(val) && val >= 0) parsed[key] = val;
    }
    for (const id of (Array.isArray(targets) ? targets : [])) {
      const oldGrid = getProp(`${id}_grid`, {}) || {};
      setProp(`${id}_grid`, { ...oldGrid, ...parsed });
    }
    clearUserState(ctx.from.id);
    return ctx.replyWithHTML(
      `✅ <b>Reseller Grid Saved!</b>\nResellers: <code>${targets.join(", ")}</code>\nUpdated Rates: <b>${Object.keys(parsed).length}</b>`
    );
  }

  if (state.action === "upload_stock_keys") {
    const keys = txt.split("\n").map((l) => l.trim()).filter(Boolean);
    if (!keys.length) return ctx.reply("⚠️ Valid keys bhejein.");
    const arr = getStockArr(state.targetKey);
    arr.push(...keys);
    setProp(`${state.targetKey}_stock`, arr);
    clearUserState(ctx.from.id);
    return ctx.replyWithHTML(`🟢 Added <b>${keys.length}</b> keys to <code>${state.targetKey}</code>.`);
  }

  if (state.action === "add_bal") {
    const [uid, amt] = txt.split(/\s+/);
    const next = getBalance(uid) + Number(amt || 0);
    setBalance(uid, next);
    clearUserState(ctx.from.id);
    return ctx.replyWithHTML(`🟢 Added ₹${amt} to <code>${uid}</code>. Balance: <b>₹${next}</b>`);
  }

  if (state.action === "rem_bal") {
    const [uid, amt] = txt.split(/\s+/);
    const next = Math.max(0, getBalance(uid) - Number(amt || 0));
    setBalance(uid, next);
    clearUserState(ctx.from.id);
    return ctx.replyWithHTML(`🟢 Removed ₹${amt} from <code>${uid}</code>. Balance: <b>₹${next}</b>`);
  }

  if (state.action === "rem_reseller") {
    const uid = txt.trim();
    const list = (getProp("team_list", []) || []).map(String).filter((i) => i !== uid);
    setProp("team_list", list);
    clearUserState(ctx.from.id);
    return ctx.replyWithHTML(`🟢 Removed reseller <code>${uid}</code>.`);
  }

  if (state.action === "broadcast") {
    const users = getProp("user_list", []);
    let sent = 0;
    for (const uid of (Array.isArray(users) ? users : [])) {
      try {
        await bot.telegram.sendMessage(uid, txt, { parse_mode: "HTML" });
        sent++;
      } catch (e) {}
    }
    clearUserState(ctx.from.id);
    return ctx.replyWithHTML(`📢 Broadcast sent to <b>${sent}</b> users.`);
  }
});

// ---------- AUTO-START HTTP SERVER + POLLING ----------
const PORT = process.env.PORT || 3000;
http.createServer((req, res) => {
  res.writeHead(200, { "Content-Type": "text/plain" });
  res.end("Techno Aabid Store (All 5 Engines) is auto-running on Render!");
}).listen(PORT, () => console.log(`HTTP listening on port ${PORT}`));

bot.telegram.deleteWebhook({ drop_pending_updates: true })
  .then(() => bot.launch())
  .then(() => console.log("🚀 Techno Aabid Store Bot started automatically!"))
  .catch((err) => console.error("Bot launch error:", err));

process.once("SIGINT", () => bot.stop("SIGINT"));
process.once("SIGTERM", () => bot.stop("SIGTERM"));
