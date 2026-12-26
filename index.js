const { Telegraf, Markup } = require("telegraf");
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

const isAdmin = (userId) => {
  const id = Number(userId);
  if (DEFAULT_ADMINS.includes(id)) return true;
  const list = getProp("admin_list", DEFAULT_ADMINS);
  return Array.isArray(list) && list.map(Number).includes(id);
};

const setUserState = (uid, obj) => setProp(`state_${uid}`, obj);
const getUserState = (uid) => getProp(`state_${uid}`, null);
const clearUserState = (uid) => {
  delete db[`state_${uid}`];
  saveDB();
};

const trackUser = (uid) => {
  let users = getProp("all_users", []);
  if (!Array.isArray(users)) users = [];
  if (!users.includes(uid)) {
    users.push(uid);
    setProp("all_users", users);
  }
};

const getBalance = (uid) => Number(getProp(`bal_${uid}`, 0)) || 0;
const setBalance = (uid, amt) => setProp(`bal_${uid}`, Math.max(0, Number(amt) || 0));

// ---------- GAME CONFIG ----------
const GAMES = [
  { name: "🎱 8 Ball Pool", key: "8bp", days: ["1", "3", "7", "15", "30"] },
  { name: "🎯 Carrom Pool", key: "carrom", days: ["1", "3", "7", "15", "30", "90"] }
];

const getMainKeyboard = () =>
  Markup.keyboard([
    ["📦 Check Stock", "🛒 Purchase Now"],
    ["📲 Get File", "🎥 Intro Video"],
    ["💰 My Balance"]
  ]).resize();

// ---------- /start & /startt ----------
bot.command(["start", "startt"], async (ctx) => {
  trackUser(ctx.from.id);
  clearUserState(ctx.from.id);

  await ctx.replyWithHTML(
    `╔════════════════════╗\n` +
      `  ⚡ <b>TECHNO AABID STORE</b> ⚡\n` +
      `╚════════════════════╝\n\n` +
      `👋 <b>Hello, ${ctx.from.first_name}!</b>\n` +
      `🚀 Welcome to <b>Bolt Engine Official Bot</b>\n\n` +
      `🟢 <b>Status:</b> Auto-Running on Render\n` +
      `👇 <i>Choose an option from the menu below:</i>`,
    getMainKeyboard()
  );
});

// ---------- /adminLogin & /adminPanel ----------
bot.command(["adminLogin", "adminlogin", "login", "setting"], async (ctx) => {
  if (isAdmin(ctx.from.id)) {
    return ctx.replyWithHTML(
      `🟢 <b>Admin Login Successful!</b>\n` +
        `👤 <b>Admin ID:</b> <code>${ctx.from.id}</code>\n\n` +
        `👉 Open panel using /admin or /adminPanel`
    );
  }
  return ctx.replyWithHTML(`🔴 <i>You are not authorized to access the admin panel.</i>`);
});

async function sendAdminPanel(ctx) {
  if (!isAdmin(ctx.from.id)) {
    return ctx.replyWithHTML("🔴 <b>You are not authorized to access admin panel.</b>");
  }

  await ctx.replyWithHTML(
    `╔════════════════════╗\n` +
      `     👑 <b>ADMIN PANEL</b> 👑\n` +
      `╚════════════════════╝\n\n` +
      `👋 <b>Hello, ${ctx.from.first_name}!</b>\n` +
      `⚙️ <i>Manage your store from options below:</i>`,
    Markup.inlineKeyboard([
      [
        Markup.button.callback("🟢 Upload Stock", "admin_upload_stock"),
        Markup.button.callback("🔵 View Stock", "admin_view_stock")
      ],
      [
        Markup.button.callback("📲 Set Bolt File", "admin_set_file"),
        Markup.button.callback("🔴 Remove File", "admin_remove_file")
      ],
      [
        Markup.button.callback("🎥 Set Intro Video", "admin_set_intro"),
        Markup.button.callback("🔴 Remove Video", "admin_remove_intro")
      ],
      [
        Markup.button.callback("💲 Set Bolt Price", "admin_set_price"),
        Markup.button.callback("💼 View Resellers", "admin_view_resellers")
      ],
      [
        Markup.button.callback("🟢 Add Reseller", "admin_add_reseller"),
        Markup.button.callback("🔴 Remove Reseller", "admin_remove_reseller")
      ],
      [
        Markup.button.callback("➕ Add Balance", "admin_add_bal"),
        Markup.button.callback("➖ Remove Balance", "admin_rem_bal")
      ],
      [
        Markup.button.callback("📢 Broadcast", "admin_broadcast"),
        Markup.button.callback("🖼️ Change QR", "admin_change_qr")
      ],
      [
        Markup.button.callback("🧪 Add Fake Keys", "admin_fake_help"),
        Markup.button.callback("🧹 Remove Fake Keys", "admin_unfake")
      ]
    ])
  );
}

bot.command(["adminPanel", "adminpanel", "admin"], sendAdminPanel);

// ---------- ONE-SHOT PRICE SETTER ----------
async function openPriceGameSelector(ctx) {
  if (!isAdmin(ctx.from.id)) return;
  await ctx.replyWithHTML(
    `💲 <b>Set Bolt Engine Price (Ek Hi Baar Mein)</b>\n👇 Kis game ka price set karna hai select karein:`,
    Markup.inlineKeyboard([
      [
        Markup.button.callback("🎯 Carrom Pool (6 Plans)", "price_game_carrom"),
        Markup.button.callback("🎱 8 Ball Pool (5 Plans)", "price_game_8bp")
      ]
    ])
  );
}

bot.command(["setboltprice", "managePrices", "manageprices", "setprice"], openPriceGameSelector);
bot.action("admin_set_price", async (ctx) => {
  await ctx.answerCbQuery();
  await openPriceGameSelector(ctx);
});

bot.command(["boltcarromdays", "carromprice"], async (ctx) => {
  if (!isAdmin(ctx.from.id)) return;
  setUserState(ctx.from.id, { action: "bulk_price", gameKey: "carrom" });
  await ctx.replyWithHTML(
    `🎯 <b>Carrom Pool — Bulk Price</b>\nOrder: <b>1, 3, 7, 15, 30, 90 Days</b>\n\n` +
      `👇 6 prices bhejein:\n<code>100 200 350 600 1000 2500</code>`
  );
});

bot.command(["bolt8bpdays", "8bpprice"], async (ctx) => {
  if (!isAdmin(ctx.from.id)) return;
  setUserState(ctx.from.id, { action: "bulk_price", gameKey: "8bp" });
  await ctx.replyWithHTML(
    `🎱 <b>8 Ball Pool — Bulk Price</b>\nOrder: <b>1, 3, 7, 15, 30 Days</b>\n\n` +
      `👇 5 prices bhejein:\n<code>100 200 350 600 1000</code>`
  );
});

bot.action(/^price_game_(.+)$/, async (ctx) => {
  await ctx.answerCbQuery();
  if (!isAdmin(ctx.from.id)) return;
  const gameKey = ctx.match[1];
  const game = GAMES.find((g) => g.key === gameKey);
  if (!game) return;

  const prices = getProp("prices", {});
  const current = game.days.map((d) => `${d}D: ₹${prices[`${gameKey}_${d}`] || 0}`).join(" | ");
  const sample = game.days.map((_, i) => (i + 1) * 100).join(" ");

  setUserState(ctx.from.id, { action: "bulk_price", gameKey });
  await ctx.replyWithHTML(
    `💲 <b>${game.name} — Bulk Price Setup</b>\n` +
      `Current: <code>${current}</code>\n\n` +
      `Order: <b>${game.days.join(", ")} Days</b>\n` +
      `👇 Ek line mein <b>${game.days.length} prices</b> bhejein:\n<code>${sample}</code>`
  );
});

// ---------- STOCK / FILES / BALANCE ----------
async function showStock(ctx) {
  const admin = isAdmin(ctx.from.id);
  let msg = `╔════════════════════╗\n  ⚡ <b>BOLT ENGINE STOCK</b> ⚡\n╚════════════════════╝\n\n`;
  for (const g of GAMES) {
    msg += `<b>${g.name}</b>\n━━━━━━━━━━━━━━━━━━\n`;
    for (const d of g.days) {
      let arr = getProp(`bolt_${g.key}_${d}_stock`, []);
      if (!Array.isArray(arr)) arr = [];
      const count = admin ? arr.length : arr.filter((k) => !String(k).startsWith("TEST-")).length;
      msg += `${count > 0 ? "🟢" : "🔴"} <b>${d} Days</b> ➜ <code>${count}</code> keys\n`;
    }
    msg += "\n";
  }
  await ctx.replyWithHTML(msg.trim());
}

bot.hears(["📦 Check Stock", "Check Stock"], showStock);
bot.command(["viewStock", "viewstock", "stock"], showStock);
bot.action("admin_view_stock", async (ctx) => {
  await ctx.answerCbQuery();
  await showStock(ctx);
});

bot.hears(["📲 Get File", "Get File"], async (ctx) => {
  const fileId = getProp("bolt_file_id");
  if (!fileId) return ctx.replyWithHTML("🟡 <b>Bolt Engine APK is currently unavailable.</b>");
  await ctx.replyWithDocument(fileId, { caption: "⚡ <b>Bolt Engine Official APK</b>", parse_mode: "HTML" });
});

bot.hears(["🎥 Intro Video", "Intro Video"], async (ctx) => {
  const videoId = getProp("intro_video_id");
  if (!videoId) return ctx.replyWithHTML("🟡 <b>Intro video is not set yet.</b>");
  await ctx.replyWithVideo(videoId, { caption: "🎥 <b>Bolt Engine Intro Video</b>", parse_mode: "HTML" });
});

bot.hears(["💰 My Balance", "My Balance"], async (ctx) => {
  const bal = getBalance(ctx.from.id);
  const resellers = getProp("resellers", []);
  const role = Array.isArray(resellers) && resellers.includes(ctx.from.id) ? "💼 Reseller" : "👤 Regular User";
  await ctx.replyWithHTML(
    `💰 <b>Your Account</b>\n🆔 ID: <code>${ctx.from.id}</code>\n🏷️ Role: ${role}\n💵 Balance: <b>₹${bal}</b>`
  );
});

// ---------- PURCHASE FLOW ----------
async function showPurchaseGames(ctx) {
  const buttons = GAMES.map((g) => [Markup.button.callback(g.name, `buy_game_${g.key}`)]);
  await ctx.replyWithHTML(`🛒 <b>Select Game:</b>`, Markup.inlineKeyboard(buttons));
}

bot.hears(["🛒 Purchase Now", "Purchase Now"], showPurchaseGames);
bot.command(["purchaseNow", "purchasenow", "buy"], showPurchaseGames);

bot.action(/^buy_game_(.+)$/, async (ctx) => {
  await ctx.answerCbQuery();
  const gameKey = ctx.match[1];
  const game = GAMES.find((g) => g.key === gameKey);
  if (!game) return;

  const prices = getProp("prices", {});
  const rows = game.days.map((d) => {
    const p = prices[`${gameKey}_${d}`] || 0;
    let stock = getProp(`bolt_${gameKey}_${d}_stock`, []);
    if (!Array.isArray(stock)) stock = [];
    const real = stock.filter((k) => !String(k).startsWith("TEST-")).length;
    return [Markup.button.callback(`${real > 0 ? "🟢" : "🔴"} ${d} Days • ₹${p} (${real} left)`, `buy_plan_${gameKey}_${d}`)];
  });

  await ctx.editMessageText(`<b>${game.name}</b> — Select Plan:`, {
    parse_mode: "HTML",
    ...Markup.inlineKeyboard(rows)
  });
});

bot.action(/^buy_plan_(.+)_(\d+)$/, async (ctx) => {
  await ctx.answerCbQuery();
  const [gameKey, days] = [ctx.match[1], ctx.match[2]];
  const price = Number((getProp("prices", {}))[`${gameKey}_${days}`] || 0);
  if (price <= 0) return ctx.replyWithHTML("🟡 <b>Price is not set for this plan yet.</b>");

  let stock = getProp(`bolt_${gameKey}_${days}_stock`, []);
  if (!Array.isArray(stock)) stock = [];
  const idx = stock.findIndex((k) => !String(k).startsWith("TEST-"));
  if (idx === -1) return ctx.replyWithHTML("🔴 <b>Out of Stock!</b>");

  const bal = getBalance(ctx.from.id);
  if (bal < price) return ctx.replyWithHTML(`🔴 <b>Insufficient Balance!</b>\nPrice: ₹${price} | Balance: ₹${bal}`);

  const key = stock.splice(idx, 1)[0];
  setProp(`bolt_${gameKey}_${days}_stock`, stock);
  setBalance(ctx.from.id, bal - price);

  await ctx.replyWithHTML(
    `🟢 <b>Purchase Successful!</b>\n🎮 Game: ${gameKey.toUpperCase()} (${days}D)\n💵 Paid: ₹${price}\n\n🔑 <b>Key:</b>\n<code>${key}</code>`
  );
});

// ---------- /fake & /unfake ----------
bot.command("fake", async (ctx) => {
  if (!isAdmin(ctx.from.id)) return;
  const [, gameKey, days, countStr] = ctx.message.text.trim().split(/\s+/);
  const count = Number(countStr || 5);
  if (!gameKey || !days) return ctx.replyWithHTML("Usage: <code>/fake carrom 7 5</code>");
  const propKey = `bolt_${gameKey}_${days}_stock`;
  let arr = getProp(propKey, []);
  if (!Array.isArray(arr)) arr = [];
  for (let i = 0; i < count; i++) arr.push(`TEST-${gameKey.toUpperCase()}-${days}D-${Date.now()}-${i}`);
  setProp(propKey, arr);
  await ctx.replyWithHTML(`🟢 Added <b>${count}</b> TEST keys to <code>${propKey}</code>.`);
});

function removeAllFakeKeys(ctx) {
  if (!isAdmin(ctx.from.id)) return;
  let removed = 0;
  for (const g of GAMES) {
    for (const d of g.days) {
      const k = `bolt_${g.key}_${d}_stock`;
      let arr = getProp(k, []);
      if (!Array.isArray(arr)) continue;
      const cleaned = arr.filter((x) => !String(x).startsWith("TEST-"));
      removed += arr.length - cleaned.length;
      setProp(k, cleaned);
    }
  }
  ctx.replyWithHTML(`🧹 Removed <b>${removed}</b> TEST keys.`);
}

bot.command("unfake", removeAllFakeKeys);
bot.action("admin_unfake", async (ctx) => {
  await ctx.answerCbQuery();
  removeAllFakeKeys(ctx);
});
bot.action("admin_fake_help", async (ctx) => {
  await ctx.answerCbQuery();
  await ctx.replyWithHTML("Send: <code>/fake carrom 7 5</code>");
});

// ---------- ADMIN ACTIONS ----------
const simpleStateAction = (cb, action, msg) =>
  bot.action(cb, async (ctx) => {
    await ctx.answerCbQuery();
    if (!isAdmin(ctx.from.id)) return;
    setUserState(ctx.from.id, { action });
    await ctx.replyWithHTML(msg);
  });

simpleStateAction("admin_upload_stock", "upload_stock", "📦 Format:\n<code>carrom 7\nKEY-1\nKEY-2</code>");
simpleStateAction("admin_set_file", "set_bolt_file", "📲 <b>Ab Bolt Engine APK Document send karein.</b>");
simpleStateAction("admin_set_intro", "set_intro_video", "🎥 <b>Ab Intro Video send karein.</b>");
simpleStateAction("admin_add_bal", "add_bal", "➕ Format: <code>userId amount</code>");
simpleStateAction("admin_rem_bal", "rem_bal", "➖ Format: <code>userId amount</code>");
simpleStateAction("admin_add_reseller", "add_reseller", "🔐 Reseller User ID bhejein:");
simpleStateAction("admin_remove_reseller", "rem_reseller", "🚫 Hatane ke liye User ID bhejein:");
simpleStateAction("admin_broadcast", "broadcast", "📢 Broadcast message likh kar bhejein:");
simpleStateAction("admin_change_qr", "change_qr", "🖼️ Naya Payment QR Photo send karein:");

bot.action("admin_remove_file", async (ctx) => {
  await ctx.answerCbQuery();
  if (!isAdmin(ctx.from.id)) return;
  setProp("bolt_file_id", null);
  await ctx.replyWithHTML("🗑️ Bolt File removed.");
});
bot.action("admin_remove_intro", async (ctx) => {
  await ctx.answerCbQuery();
  if (!isAdmin(ctx.from.id)) return;
  setProp("intro_video_id", null);
  await ctx.replyWithHTML("🗑️ Intro Video removed.");
});
bot.action("admin_view_resellers", async (ctx) => {
  await ctx.answerCbQuery();
  if (!isAdmin(ctx.from.id)) return;
  const list = getProp("resellers", []);
  await ctx.replyWithHTML(
    Array.isArray(list) && list.length ? `💼 <b>Resellers:</b>\n${list.map((i) => `• <code>${i}</code>`).join("\n")}` : "💼 No resellers added."
  );
});

// ---------- MEDIA & TEXT HANDLERS ----------
bot.on("document", (ctx) => {
  if (getUserState(ctx.from.id)?.action === "set_bolt_file" && isAdmin(ctx.from.id)) {
    setProp("bolt_file_id", ctx.message.document.file_id);
    clearUserState(ctx.from.id);
    return ctx.replyWithHTML("🟢 <b>Bolt Engine APK saved!</b>");
  }
});
bot.on("video", (ctx) => {
  if (getUserState(ctx.from.id)?.action === "set_intro_video" && isAdmin(ctx.from.id)) {
    setProp("intro_video_id", ctx.message.video.file_id);
    clearUserState(ctx.from.id);
    return ctx.replyWithHTML("🟢 <b>Intro Video saved!</b>");
  }
});
bot.on("photo", (ctx) => {
  if (getUserState(ctx.from.id)?.action === "change_qr" && isAdmin(ctx.from.id)) {
    setProp("payment_qr_id", ctx.message.photo.pop().file_id);
    clearUserState(ctx.from.id);
    return ctx.replyWithHTML("🟢 <b>Payment QR updated!</b>");
  }
});

bot.on("text", async (ctx) => {
  const state = getUserState(ctx.from.id);
  if (!state || !isAdmin(ctx.from.id)) return;
  const txt = ctx.message.text.trim();

  if (state.action === "bulk_price") {
    const game = GAMES.find((g) => g.key === state.gameKey);
    const nums = txt.split(/[\s,]+/).filter(Boolean).map(Number);
    if (!game || nums.length !== game.days.length || nums.some((n) => isNaN(n) || n < 0)) {
      return ctx.replyWithHTML(`🔴 Poore <b>${game ? game.days.length : 0}</b> numbers bhejein.`);
    }
    const prices = getProp("prices", {});
    let out = `🟢 <b>${game.name} — Prices Saved!</b>\n`;
    game.days.forEach((d, i) => {
      prices[`${game.key}_${d}`] = nums[i];
      out += `• ${d} Days ➜ ₹${nums[i]}\n`;
    });
    setProp("prices", prices);
    clearUserState(ctx.from.id);
    return ctx.replyWithHTML(out);
  }

  if (state.action === "upload_stock") {
    const lines = txt.split("\n").map((l) => l.trim()).filter(Boolean);
    const [g, d] = (lines[0] || "").split(/\s+/);
    const keys = lines.slice(1);
    if (!g || !d || !keys.length) return ctx.replyWithHTML("🔴 Format: <code>carrom 7\nKEY-1</code>");
    const k = `bolt_${g}_${d}_stock`;
    let arr = getProp(k, []);
    if (!Array.isArray(arr)) arr = [];
    arr.push(...keys);
    setProp(k, arr);
    clearUserState(ctx.from.id);
    return ctx.replyWithHTML(`🟢 Added <b>${keys.length}</b> keys to <code>${k}</code>.`);
  }

  if (state.action === "add_bal") {
    const [uid, amt] = txt.split(/\s+/);
    const next = getBalance(uid) + Number(amt || 0);
    setBalance(uid, next);
    clearUserState(ctx.from.id);
    return ctx.replyWithHTML(`🟢 Balance updated for <code>${uid}</code>: <b>₹${next}</b>`);
  }

  if (state.action === "rem_bal") {
    const [uid, amt] = txt.split(/\s+/);
    const next = Math.max(0, getBalance(uid) - Number(amt || 0));
    setBalance(uid, next);
    clearUserState(ctx.from.id);
    return ctx.replyWithHTML(`🟢 Balance updated for <code>${uid}</code>: <b>₹${next}</b>`);
  }

  if (state.action === "add_reseller") {
    const uid = Number(txt);
    let list = getProp("resellers", []);
    if (!Array.isArray(list)) list = [];
    if (!list.includes(uid)) list.push(uid);
    setProp("resellers", list);
    clearUserState(ctx.from.id);
    return ctx.replyWithHTML(`🟢 Added reseller <code>${uid}</code>.`);
  }

  if (state.action === "rem_reseller") {
    const uid = Number(txt);
    let list = getProp("resellers", []);
    setProp("resellers", (Array.isArray(list) ? list : []).filter((i) => i !== uid));
    clearUserState(ctx.from.id);
    return ctx.replyWithHTML(`🟢 Removed reseller <code>${uid}</code>.`);
  }

  if (state.action === "broadcast") {
    const users = getProp("all_users", []);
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

// ---------- AUTO-START HTTP SERVER + TELEGRAM POLLING ----------
const PORT = process.env.PORT || 3000;
http.createServer((req, res) => {
  res.writeHead(200, { "Content-Type": "text/plain" });
  res.end("Bolt Engine Bot is alive and auto-running!");
}).listen(PORT, () => console.log(`HTTP keep-alive listening on port ${PORT}`));

// Remove any old webhook so polling works automatically
bot.telegram.deleteWebhook({ drop_pending_updates: true }).then(() => {
  return bot.launch();
}).then(() => {
  console.log("🚀 Bolt Engine Bot started automatically via polling!");
}).catch((err) => {
  console.error("Bot launch error:", err);
});

process.once("SIGINT", () => bot.stop("SIGINT"));
process.once("SIGTERM", () => bot.stop("SIGTERM"));
