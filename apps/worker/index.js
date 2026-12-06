const STAR_PRICE = 1;
async function telegramCall(token, method, body = {}) {
  const response = await fetch('https://api.telegram.org/bot' + token + '/' + method, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(7000),
  });
  return response.json();
}

async function anonymousGift(token) {
  const catalogue = await telegramCall(token, 'getAvailableGifts');
  if (!catalogue.ok || !Array.isArray(catalogue.result?.gifts)) return null;
  const balance = await telegramCall(token, 'getMyStarBalance');
  if (!balance.ok || !Number.isSafeInteger(balance.result?.amount)) return null;
  const gift = catalogue.result.gifts.filter(({ id, star_count, total_count }) =>
    typeof id === 'string' && Number.isSafeInteger(star_count) && star_count > 0 && star_count <= balance.result.amount && !total_count
  ).sort((a, b) => a.star_count - b.star_count)[0];
  return gift ? { id: gift.id, price: gift.star_count, emoji: gift.sticker?.emoji || '🎁' } : null;
}
const json = (body, status = 200) =>
  Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } });

async function signature(key, message) {
  const encoder = new TextEncoder();
  const secret = await crypto.subtle.importKey('raw', key, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return new Uint8Array(await crypto.subtle.sign('HMAC', secret, encoder.encode(message)));
}

async function telegramUser(initData, token) {
  const fields = new URLSearchParams(initData);
  const hash = fields.get('hash');
  const timestamp = Number(fields.get('auth_date'));
  const age = Date.now() / 1000 - timestamp;
  if (!hash || !/^[a-f0-9]{64}$/.test(hash) || !timestamp || age < -60 || age > 86400) return null;
  fields.delete('hash');
  fields.sort();
  const data = [...fields].map(([key, value]) => key + '=' + value).join('\n');
  const key = await signature(new TextEncoder().encode('WebAppData'), token);
  const expected = await signature(key, data);
  let difference = 0;
  for (let i = 0; i < expected.length; i++) difference |= expected[i] ^ parseInt(hash.slice(i * 2, i * 2 + 2), 16);
  if (difference) return null;
  try {
    const user = JSON.parse(fields.get('user'));
    return Number.isSafeInteger(user?.id) && user.id > 0 ? user : null;
  } catch {
    return null;
  }
}

export default {
  async fetch(request, env) {
    const pathname = new URL(request.url).pathname;
    if (!['/api/damdam', '/api/payment-event'].includes(pathname)) return env.ASSETS.fetch(request);
    if (request.method !== 'POST') return json({ error: 'Метод недоступен.' }, 405);
    if (!env.BOT_TOKEN) return json({ error: 'Dam Dam ещё подключается к Telegram.' }, 503);
    const ledger = env.DAMDAM.get(env.DAMDAM.idFromName('profiles'));
    if (pathname === '/api/payment-event') {
      if (request.headers.get('Authorization') !== 'Bearer ' + env.BOT_TOKEN) return json({}, 401);
      return ledger.fetch('https://damdam.internal/payment', { method: 'POST', body: request.body });
    }
    const user = await telegramUser(request.headers.get('X-Telegram-Init-Data'), env.BOT_TOKEN);
    if (!user) return json({ error: 'Открой Dam Dam заново через бота.' }, 401);
    const raw = await request.text();
    if (raw.length > 4096) return json({ error: 'Запрос слишком длинный.' }, 413);
    let data;
    try { data = JSON.parse(raw); } catch { return json({ error: 'Некорректный запрос.' }, 400); }
    if (['giftQuote', 'giftInvoice'].includes(data?.action)) {
      let gift;
      try { gift = await anonymousGift(env.BOT_TOKEN); } catch { /* Telegram catalogue unavailable. */ }
      if (!gift) return json({ error: 'Сейчас Telegram не предлагает доступных подарков.' }, 503);
      if (data.action === 'giftQuote') return json({ gift });
      if (gift.price !== data.price || gift.id !== data.gift) return json({ error: 'Подарок или его цена изменились. Открой предложение снова.' }, 409);
      data = { action: 'giftInvoice', target: data.target, gift };
    }
    const result = await ledger.fetch('https://damdam.internal/', {
      method: 'POST',
      body: JSON.stringify({ user, data }),
    });
    if (!result.ok) return result;
    if (data?.action === 'profilePhoto') {
      const { target, index } = await result.json();
      try {
        const list = await telegramCall(env.BOT_TOKEN, 'getUserProfilePhotos', { user_id: Number(target), offset: index, limit: 1 });
        if (!list.ok) return json({}, 502);
        const sizes = list.result?.photos?.[0];
        const image = sizes?.at(-1);
        if (!image?.file_id) return json({}, 404);
        const file = await telegramCall(env.BOT_TOKEN, 'getFile', { file_id: image.file_id });
        const path = file.result?.file_path;
        if (!file.ok || typeof path !== 'string' || !/^photos\/[\w.-]+$/.test(path)) return json({}, 502);
        const photo = await fetch('https://api.telegram.org/file/bot' + env.BOT_TOKEN + '/' + path, { signal: AbortSignal.timeout(7000) });
        if (!photo.ok) return json({}, 502);
        return new Response(photo.body, { headers: {
          'Content-Type': 'image/jpeg',
          'Cache-Control': 'private, no-store',
          'X-Content-Type-Options': 'nosniff',
          'X-Profile-Photo-Count': String(list.result.total_count),
        } });
      } catch {
        return json({}, 502);
      }
    }
    if (!['invoice', 'giftInvoice'].includes(data?.action)) return result;
    const { payload, amount } = await result.json();
    const isGift = data.action === 'giftInvoice';
    try {
      const invoice = await telegramCall(env.BOT_TOKEN, 'createInvoiceLink', {
        title: isGift ? 'Анонимный подарок Dam Dam' : 'Звезда Dam Dam',
        description: isGift
          ? 'Dam Dam отправит Telegram-подарок от имени бота. Получатель не увидит, кто оплатил подарок.'
          : 'Отправка звезды за 1 ⭐. Получатель может ответить взаимностью. Контакты открываются при мэтче.',
        payload,
        currency: 'XTR',
        prices: [{ label: isGift ? 'Telegram-подарок' : 'Отправить звезду', amount }],
      });
      if (invoice.ok && typeof invoice.result === 'string') return json({ invoice: invoice.result });
    } catch { /* The client can retry opening the order. */ }
    return json({ error: 'Telegram не смог открыть оплату. Попробуй ещё раз.' }, 502);
  },
};

export class DamDam {
  constructor(state) {
    this.storage = state.storage;
    this.sql = state.storage.sql;
    this.sql.exec('CREATE TABLE IF NOT EXISTS profiles (id TEXT PRIMARY KEY, name TEXT, username TEXT, city TEXT, city_key TEXT, bio TEXT, photo TEXT, gender TEXT, gallery INTEGER NOT NULL DEFAULT 0)');
    const profileColumns = this.sql.exec('PRAGMA table_info(profiles)').toArray().map(({ name }) => name);
    if (!profileColumns.includes('photo')) {
      this.sql.exec('ALTER TABLE profiles ADD COLUMN photo TEXT');
    }
    if (!profileColumns.includes('gallery')) {
      this.sql.exec('ALTER TABLE profiles ADD COLUMN gallery INTEGER NOT NULL DEFAULT 0');
    }
    if (!profileColumns.includes('gender')) {
      this.sql.exec('ALTER TABLE profiles ADD COLUMN gender TEXT');
    }
    this.sql.exec('CREATE TABLE IF NOT EXISTS stars (sender TEXT, recipient TEXT, PRIMARY KEY (sender, recipient))');
    this.sql.exec('CREATE TABLE IF NOT EXISTS star_orders (payload TEXT PRIMARY KEY, sender TEXT, recipient TEXT, created INTEGER, checkout TEXT, charge TEXT UNIQUE, gift TEXT, amount INTEGER NOT NULL DEFAULT 1, delivery TEXT)');
    const orderColumns = this.sql.exec('PRAGMA table_info(star_orders)').toArray().map(({ name }) => name);
    if (!orderColumns.includes('gift')) this.sql.exec('ALTER TABLE star_orders ADD COLUMN gift TEXT');
    if (!orderColumns.includes('amount')) this.sql.exec('ALTER TABLE star_orders ADD COLUMN amount INTEGER NOT NULL DEFAULT 1');
    if (!orderColumns.includes('delivery')) this.sql.exec('ALTER TABLE star_orders ADD COLUMN delivery TEXT');
    this.sql.exec('CREATE INDEX IF NOT EXISTS star_orders_pair ON star_orders(sender, recipient, created)');
    this.sql.exec('CREATE INDEX IF NOT EXISTS stars_recipient ON stars(recipient)');
    this.sql.exec('CREATE INDEX IF NOT EXISTS profiles_city ON profiles(city_key)');
  }

  eligible(sender, recipient, isGift = false) {
    return Boolean(this.sql.exec(
      "SELECT 1 FROM profiles a JOIN profiles b ON a.city_key = b.city_key WHERE a.id = ? AND b.id = ? AND ((a.gender = 'man' AND b.gender = 'woman') OR (a.gender = 'woman' AND b.gender = 'man')) AND a.username != '' AND b.username != '' AND (? OR NOT EXISTS (SELECT 1 FROM stars WHERE sender = a.id AND recipient = b.id))",
      sender, recipient, Number(isGift)
    ).toArray()[0]);
  }

  payment(event) {
    const { type, payer, payment } = event;
    if (payment?.currency !== 'XTR' || typeof payment.invoice_payload !== 'string') {
      return json({ accepted: false }, 400);
    }
    return this.storage.transactionSync(() => {
      const order = this.sql.exec('SELECT * FROM star_orders WHERE payload = ?', payment.invoice_payload).toArray()[0];
      if (!order || order.sender !== String(payer) || payment.total_amount !== order.amount) return json({ accepted: false }, 404);
      if (type === 'giftDelivered' || type === 'giftRejected') {
        if (!order.gift || order.charge !== payment.telegram_payment_charge_id) return json({ accepted: false }, 409);
        const delivery = type === 'giftDelivered' ? 'delivered' : 'rejected';
        if (order.delivery === 'sending') {
          this.sql.exec('UPDATE star_orders SET delivery = ? WHERE payload = ?', delivery, order.payload);
        }
        return json({ accepted: true });
      }
      if (type === 'checkout') {
        const accepted = !order.charge && Date.now() - order.created < 30 * 60_000 &&
          typeof payment.id === 'string' && (!order.checkout || order.checkout === payment.id) &&
          this.eligible(order.sender, order.recipient, Boolean(order.gift));
        if (accepted && !order.checkout) {
          this.sql.exec('UPDATE star_orders SET checkout = ? WHERE payload = ?', payment.id, order.payload);
        }
        return json({ accepted });
      }
      const charge = payment.telegram_payment_charge_id;
      if (type !== 'paid' || !order.checkout || typeof charge !== 'string' || !charge) {
        return json({ accepted: false }, 400);
      }
      if (order.charge === charge) {
        return json({ accepted: true, refund: order.delivery === 'rejected' });
      }
      if (order.charge || !this.eligible(order.sender, order.recipient, Boolean(order.gift))) {
        return json({ accepted: false, refund: true });
      }
      if (order.gift) {
        this.sql.exec("UPDATE star_orders SET charge = ?, delivery = 'sending' WHERE payload = ?", charge, order.payload);
        return json({ accepted: true, gift: { id: order.gift, recipient: order.recipient } });
      }
      this.sql.exec('UPDATE star_orders SET charge = ? WHERE payload = ?', charge, order.payload);
      this.sql.exec('INSERT INTO stars VALUES (?, ?)', order.sender, order.recipient);
      return json({ accepted: true });
    });
  }

  async fetch(request) {
    const body = await request.json();
    if (new URL(request.url).pathname === '/payment') return this.payment(body);
    const { user, data } = body;
    const id = String(user.id);
    const username = /^[A-Za-z0-9_]{5,32}$/.test(user.username || '') ? user.username : '';
    const action = data?.action;
    const photo = typeof user.photo_url === 'string' && user.photo_url.startsWith('https://') ? user.photo_url : '';
    const name = [user.first_name, user.last_name].filter(Boolean).join(' ').trim().slice(0, 40);
    const identity = { name, photo };
    const find = (key) => this.sql.exec('SELECT * FROM profiles WHERE id = ?', key).toArray()[0];
    if (action === 'profilePhoto') {
      const target = typeof data.target === 'string' ? find(data.target) : null;
      const index = data.index;
      if (!target?.gallery || !Number.isSafeInteger(index) || index < 0 ||
          (target.id !== id && (!username || !this.eligible(id, target.id, true)))) {
        return json({}, 404);
      }
      return json({ target: target.id, index });
    }
    if (action === 'save') {
      const city = typeof data.city === 'string' ? data.city.trim().replace(/\s+/g, ' ') : '';
      const gender = data.gender;
      if (gender !== 'man' && gender !== 'woman') return json({ error: 'Выбери пол в анкете.' }, 400);
      const bio = typeof data.bio === 'string' ? data.bio.trim() : '';
      if (!data.adult || !username || !name || name.length > 40 || city.length < 2 || city.length > 60 || bio.length > 200) {
        return json({ error: 'Проверь имя, город и подтверждение 18+. Для анкеты нужен Telegram-юзернейм.' }, 400);
      }
      this.sql.exec(
        'INSERT OR REPLACE INTO profiles (id, name, username, city, city_key, bio, photo, gender, gallery) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
        id, name, username, city, city.toLocaleLowerCase('ru'), bio, photo, gender, Number(data.gallery === 'on')
      );
    } else if (action === 'invoice' || action === 'giftInvoice') {
      const gift = action === 'giftInvoice' ? data.gift : null;
      const amount = gift?.price || STAR_PRICE;
      const target = data.target;
      if (!username || typeof target !== 'string' || !this.eligible(id, target, Boolean(gift))) {
        return json({ error: 'Анкета недоступна или звезда уже отправлена.' }, 409);
      }
      const existing = this.sql.exec(
        'SELECT payload FROM star_orders WHERE sender = ? AND recipient = ? AND gift IS ? AND amount = ? AND charge IS NULL AND created > ? ORDER BY created DESC LIMIT 1',
        id, target, gift?.id || null, amount, Date.now() - 30 * 60_000
      ).toArray()[0];
      const payload = existing?.payload || crypto.randomUUID();
      if (!existing) this.sql.exec('INSERT INTO star_orders (payload, sender, recipient, created, gift, amount) VALUES (?, ?, ?, ?, ?, ?)', payload, id, target, Date.now(), gift?.id || null, amount);
      return json({ payload, amount });
    } else if (action === 'delete') {
      this.sql.exec('DELETE FROM profiles WHERE id = ?', id);
      this.sql.exec('DELETE FROM stars WHERE sender = ? OR recipient = ?', id, id);
    } else if (action !== 'load') {
      return json({ error: 'Неизвестное действие.' }, 400);
    }
    const me = find(id);
    if (!me) return json({ profile: null, identity, canPublish: Boolean(username), people: [], matches: [], incoming: [], sent: [], outgoing: [] });
    if (me.username !== username || me.photo !== photo || me.name !== name) {
      this.sql.exec('UPDATE profiles SET username = ?, photo = ?, name = ? WHERE id = ?', username, photo, name, id);
    }
    const opposite = me.gender === 'man' ? 'woman' : me.gender === 'woman' ? 'man' : null;
    const people = username && opposite ? this.sql.exec(
      "SELECT p.id, p.name, p.city, p.bio, p.photo, p.gallery, EXISTS(SELECT 1 FROM stars WHERE sender = ? AND recipient = p.id) AS starred FROM profiles p WHERE p.city_key = ? AND p.gender = ? AND p.id != ? AND p.username != '' ORDER BY starred, p.id LIMIT 50",
      id, me.city_key, opposite, id
    ).toArray() : [];
    const matches = username && opposite ? this.sql.exec(
      "SELECT p.id, p.name, p.username FROM profiles p JOIN stars outgoing ON outgoing.recipient = p.id AND outgoing.sender = ? JOIN stars incoming ON incoming.sender = p.id AND incoming.recipient = ? WHERE p.gender = ? AND p.username != '' ORDER BY p.name",
      id, id, opposite
    ).toArray() : [];
    const incoming = username && opposite ? this.sql.exec(
      "SELECT p.id, p.name, p.city, p.bio, p.photo, p.gallery, (p.city_key = ?) AS can_reply FROM stars s JOIN profiles p ON p.id = s.sender WHERE s.recipient = ? AND p.gender = ? AND p.username != '' AND NOT EXISTS (SELECT 1 FROM stars WHERE sender = ? AND recipient = p.id) ORDER BY p.name",
      me.city_key, id, opposite, id
    ).toArray() : [];
    const sent = this.sql.exec('SELECT recipient FROM stars WHERE sender = ?', id).toArray().map(({ recipient }) => recipient);
    const outgoing = username && opposite ? this.sql.exec(
      "SELECT p.id, p.name, p.city, p.bio, p.photo, p.gallery, (p.city_key = ?) AS can_gift FROM stars s JOIN profiles p ON p.id = s.recipient WHERE s.sender = ? AND p.gender = ? AND p.username != '' ORDER BY p.name, p.id",
      me.city_key, id, opposite
    ).toArray() : [];
    return json({ identity, profile: { name, city: me.city, bio: me.bio, gender: me.gender, gallery: Boolean(me.gallery) }, canPublish: Boolean(username), people, matches, incoming, sent, outgoing });
  }
}
