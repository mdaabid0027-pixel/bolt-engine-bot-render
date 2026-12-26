// 1️⃣ PEHLE PRICE CHECK (Price set nahi -> User ko message + Admin ko request)
if (price <= 0) {
  clearUserState(uid);
  // ... admin request bhejega
  return ctx.replyWithHTML(
    `⚠️ <b>Price Not Confirmed / Set Yet!</b>\n\n` +
      `📦 Product: ${appName}\n` +
      `🎮 Game: ${game.toUpperCase()}\n` +
      `⏳ Duration: ${duration} Days\n\n` +
      `📩 <b>Your request has been sent to Admin.</b>`,
    getMainKeyboard()
  );
}

// 2️⃣ PHIR BALANCE CHECK (User ko Price + Balance dono dikhega)
if (bal < price) {
  clearUserState(uid);
  return ctx.replyWithHTML(
    `🔴 <b>Insufficient Balance!</b>\n\n` +
      `📦 Product: ${appName} (${game.toUpperCase()} - ${duration} Days)\n` +
      `💵 <b>Price: ₹${price}</b>\n` +
      `💰 <b>Your Balance: ₹${bal}</b>\n\n` +
      `Please add balance first using <b>➕ Add Balance</b>.`,
    getMainKeyboard()
  );
}
