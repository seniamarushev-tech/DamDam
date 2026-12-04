const path = require('node:path');
require('dotenv').config({ path: path.resolve(__dirname, '../.env'), quiet: true });
const { Telegraf, Markup } = require('telegraf');

const token = process.env.BOT_TOKEN;
const configuredUrl = process.env.MINI_APP_URL || process.env.MINIAPP_URL;
let url;
try { url = new URL(configuredUrl); } catch { /* Report the configuration error below. */ }
if (!token || url?.protocol !== 'https:' || url.hostname === 'example.com') {
  throw new Error('Для запуска нужны BOT_TOKEN и HTTPS-адрес MINI_APP_URL (или MINIAPP_URL).');
}

const bot = new Telegraf(token);
function open(ctx) {
  if (ctx.chat?.type !== 'private') return;
  return ctx.reply(
    'Dam Dam — знакомства 18+. Поставь звезду. Если она взаимная, вы увидите контакты друг друга.',
    Markup.inlineKeyboard([Markup.button.webApp('Открыть Dam Dam', url.href)])
  );
}
bot.start(open);
bot.command('app', open);
bot.command('ping', (ctx) => ctx.reply('pong'));
async function reportPayment(type, payer, payment) {
  const response = await fetch(new URL('/api/payment-event', url), {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    body: JSON.stringify({ type, payer, payment }),
    signal: AbortSignal.timeout(6000),
  });
  if (response.status >= 500) throw new Error('Платёжный API недоступен');
  return response.json();
}

bot.on('pre_checkout_query', async (ctx) => {
  let accepted = false;
  try {
    ({ accepted } = await reportPayment('checkout', ctx.from.id, ctx.preCheckoutQuery));
  } catch {
    console.error('Платёжный API недоступен при проверке заказа');
  }
  if (accepted) await ctx.answerPreCheckoutQuery(true);
  else await ctx.answerPreCheckoutQuery(false, 'Заказ недоступен. Открой Dam Dam и проверь анкету.');
});

bot.on('successful_payment', async (ctx) => {
  const payment = ctx.message.successful_payment;
  let result;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      result = await reportPayment('paid', ctx.from.id, payment);
      break;
    } catch {
      if (attempt < 2) await new Promise((resolve) => setTimeout(resolve, 750));
    }
  }
  if (result?.gift) {
    try {
      await ctx.telegram.callApi('sendGift', {
        user_id: Number(result.gift.recipient),
        gift_id: result.gift.id,
        text: 'Анонимный подарок от пользователя Dam Dam 🎁',
      });
    } catch (error) {
      // A transport failure can mean Telegram delivered the gift before the response was lost.
      if (!error.response || ![400, 403, 429].includes(error.response.error_code)) {
        await ctx.reply('Статус доставки подарка уточняется. Сохрани чек и отправь /paysupport.');
        return;
      }
      await reportPayment('giftRejected', ctx.from.id, payment);
      result.refund = true;
    }
    if (!result.refund) {
      await reportPayment('giftDelivered', ctx.from.id, payment);
      await ctx.reply('Анонимный подарок отправлен.');
      return;
    }
  }
  if (result?.refund) {
    await ctx.telegram.callApi('refundStarPayment', {
      user_id: ctx.from.id,
      telegram_payment_charge_id: payment.telegram_payment_charge_id,
    });
    await ctx.reply('Заказ не удалось выполнить. Оплату вернули.');
  } else if (!result?.accepted) {
    console.error('Получена оплата без соответствующего заказа');
    await ctx.reply('Оплата требует проверки. Используй /paysupport.');
  }
});

bot.command('paysupport', (ctx) => ctx.reply(
  'Если звезда не появилась после оплаты, сохрани чек Telegram и напиши владельцу Dam Dam, который указан в описании бота.'
));
bot.catch((error, ctx) => console.error('Ошибка обработки', ctx.updateType, error.name));

for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => bot.stop(signal));
bot.launch({}, () => {
  console.log('Telegram подтвердил подключение @' + bot.botInfo.username);
}).catch((error) => {
  const code = error.response?.error_code || error.cause?.code || error.code;
  const detail = String(error.response?.description || error.message || error.name)
    .split(token).join('[скрыто]')
    .replace(/bot\d+:[A-Za-z0-9_-]+/g, 'bot[скрыто]');
  console.error('Не удалось запустить бота:', code || '', detail);
  process.exitCode = 1;
});
