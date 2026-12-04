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
bot.catch((error, ctx) => console.error('Ошибка обработки', ctx.updateType, error.name));

for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => bot.stop(signal));
bot.launch().catch((error) => {
  console.error('Не удалось запустить бота:', error.name);
  process.exitCode = 1;
});
