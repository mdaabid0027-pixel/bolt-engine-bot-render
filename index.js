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

  // 1️⃣ PEHLE PRICE CHECK (Price set nahi -> User ko message + Admin ko request)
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

  // 2️⃣ BALANCE CHECK
  if (bal < price) {
    clearUserState(uid);
    return ctx.replyWithHTML(
      `🔴 <b>Insufficient Balance!</b>\n\n` +
        `💵 Price: <b>₹${price}</b>\n` +
        `💰 Your Balance: <b>₹${bal}</b>\n\n` +
        `Please add balance first using <b>➕ Add Balance</b>.`,
      getMainKeyboard()
    );
  }

  // 3️⃣ STOCK CHECK
  if (stockCount <= 0) {
    clearUserState(uid);
    return ctx.replyWithHTML(
      `🔴 <b>Out of Stock!</b>\n\n` +
        `📦 Product: ${appName}\n` +
        `🎮 Game: ${game.toUpperCase()}\n` +
        `⏳ Duration: ${duration} Days\n\n` +
        `Please check back later.`,
      getMainKeyboard()
    );
  }

  // 4️⃣ RESELLER (Bulk Qty) vs NORMAL USER (Price + Yes/No)
  if (reseller) {
    const keyboard = [];
    const maxQty = Math.max(1, Math.min(stockCount, 10));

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
      `🛒 <b>Confirm Purchase</b>\n\n` +
        `📦 Product: ${appName}\n` +
        `🎮 Game: ${game.toUpperCase()}\n` +
        `⏳ Duration: ${duration} Days\n` +
        `💰 Price per key: <b>₹${price}</b>\n` +
        `📊 Stock Available: ${stockCount}\n` +
        `👤 Role: Reseller\n\n` +
        `Select quantity:`,
      { reply_markup: { keyboard, resize_keyboard: true } }
    );
  } else {
    setUserState(uid, { action: "user_yes_no", key: baseKey, qty: 1, price, appName, game, duration });
    return ctx.replyWithHTML(
      `🛒 <b>Confirm Purchase</b>\n\n` +
        `📦 Product: ${appName}\n` +
        `🎮 Game: ${game.toUpperCase()}\n` +
        `⏳ Duration: ${duration} Days\n` +
        `💰 Price: <b>₹${price}</b>\n` +
        `📊 Stock Available: ${stockCount}\n` +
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
