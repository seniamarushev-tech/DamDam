const miniAppUrl = "https://damdam.seniamarushev.workers.dev/";

export default {
  async fetch(request, env) {
    if (new URL(request.url).pathname !== "/telegram/webhook") {
      return env.ASSETS.fetch(request);
    }
    if (request.method !== "POST") {
      return new Response(null, { status: 405, headers: { Allow: "POST" } });
    }
    if (!env.BOT_TOKEN || !env.TELEGRAM_WEBHOOK_SECRET) {
      return new Response(null, { status: 503 });
    }

    const secret = request.headers.get("X-Telegram-Bot-Api-Secret-Token") || "";
    const encoder = new TextEncoder();
    const [actual, expected] = await Promise.all(
      [secret, env.TELEGRAM_WEBHOOK_SECRET].map(value =>
        crypto.subtle.digest("SHA-256", encoder.encode(value))
      )
    );
    if (!crypto.subtle.timingSafeEqual(actual, expected)) {
      return new Response(null, { status: 403 });
    }

    const update = await request.json().catch(() => null);
    if (!update) return new Response(null, { status: 400 });

    const message = update.message;
    const command = message?.text?.trim().split(/[@\s]/, 1)[0];
    if (!message?.chat?.id || !["/start", "/ping"].includes(command)) {
      return new Response(null, { status: 204 });
    }

    const reply = { chat_id: message.chat.id, text: "pong" };
    if (command === "/start") {
      reply.text = "Dam Dam — знакомства в Telegram ⭐\n18+";
      reply.reply_markup = {
        inline_keyboard: [[{ text: "Открыть Dam Dam", web_app: { url: miniAppUrl } }]],
      };
    }

    try {
      const result = await fetch(`https://api.telegram.org/bot${env.BOT_TOKEN}/sendMessage`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(reply),
      });
      if (result.ok) return new Response(null, { status: 204 });
      console.error("Telegram sendMessage returned status", result.status);
      if ([400, 403].includes(result.status)) return new Response(null, { status: 204 });
    } catch {
      console.error("Telegram sendMessage request failed");
    }
    return new Response(null, { status: 502 });
  },
};
