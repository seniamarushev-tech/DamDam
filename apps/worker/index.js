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
    if (new URL(request.url).pathname !== '/api/damdam') return env.ASSETS.fetch(request);
    if (request.method !== 'POST') return json({ error: 'Метод недоступен.' }, 405);
    if (!env.BOT_TOKEN) return json({ error: 'Dam Dam ещё подключается к Telegram.' }, 503);
    const user = await telegramUser(request.headers.get('X-Telegram-Init-Data'), env.BOT_TOKEN);
    if (!user) return json({ error: 'Открой Dam Dam заново через бота.' }, 401);
    const raw = await request.text();
    if (raw.length > 4096) return json({ error: 'Запрос слишком длинный.' }, 413);
    let data;
    try { data = JSON.parse(raw); } catch { return json({ error: 'Некорректный запрос.' }, 400); }
    return env.DAMDAM.get(env.DAMDAM.idFromName('profiles')).fetch('https://damdam.internal/', {
      method: 'POST',
      body: JSON.stringify({ user, data }),
    });
  },
};

export class DamDam {
  constructor(state) {
    this.sql = state.storage.sql;
    this.sql.exec('CREATE TABLE IF NOT EXISTS profiles (id TEXT PRIMARY KEY, name TEXT, username TEXT, city TEXT, city_key TEXT, bio TEXT, photo TEXT)');
    if (!this.sql.exec('PRAGMA table_info(profiles)').toArray().some(({ name }) => name === 'photo')) {
      this.sql.exec('ALTER TABLE profiles ADD COLUMN photo TEXT');
    }
    this.sql.exec('CREATE TABLE IF NOT EXISTS stars (sender TEXT, recipient TEXT, PRIMARY KEY (sender, recipient))');
    this.sql.exec('CREATE INDEX IF NOT EXISTS profiles_city ON profiles(city_key)');
  }

  async fetch(request) {
    const { user, data } = await request.json();
    const id = String(user.id);
    const username = /^[A-Za-z0-9_]{5,32}$/.test(user.username || '') ? user.username : '';
    const action = data?.action;
    const photo = typeof user.photo_url === 'string' && user.photo_url.startsWith('https://') ? user.photo_url : '';
    const name = [user.first_name, user.last_name].filter(Boolean).join(' ').trim().slice(0, 40);
    const identity = { name, photo };
    const find = (key) => this.sql.exec('SELECT * FROM profiles WHERE id = ?', key).toArray()[0];
    if (action === 'save') {
      const city = typeof data.city === 'string' ? data.city.trim().replace(/\s+/g, ' ') : '';
      const bio = typeof data.bio === 'string' ? data.bio.trim() : '';
      if (!data.adult || !username || !name || name.length > 40 || city.length < 2 || city.length > 60 || bio.length > 200) {
        return json({ error: 'Проверь имя, город и подтверждение 18+. Для анкеты нужен Telegram-юзернейм.' }, 400);
      }
      this.sql.exec(
        'INSERT OR REPLACE INTO profiles (id, name, username, city, city_key, bio, photo) VALUES (?, ?, ?, ?, ?, ?, ?)',
        id, name, username, city, city.toLocaleLowerCase('ru'), bio, photo
      );
    } else if (action === 'star') {
      const me = find(id);
      const target = typeof data.target === 'string' ? find(data.target) : null;
      if (!me || !target || target.id === id || me.city_key !== target.city_key || !target.username || !username) {
        return json({ error: 'Анкета недоступна.' }, 404);
      }
      this.sql.exec('INSERT OR IGNORE INTO stars VALUES (?, ?)', id, target.id);
    } else if (action === 'delete') {
      this.sql.exec('DELETE FROM profiles WHERE id = ?', id);
      this.sql.exec('DELETE FROM stars WHERE sender = ? OR recipient = ?', id, id);
    } else if (action !== 'load') {
      return json({ error: 'Неизвестное действие.' }, 400);
    }
    const me = find(id);
    if (!me) return json({ profile: null, identity, canPublish: Boolean(username), people: [], matches: [] });
    if (me.username !== username || me.photo !== photo || me.name !== name) {
      this.sql.exec('UPDATE profiles SET username = ?, photo = ?, name = ? WHERE id = ?', username, photo, name, id);
    }
    const people = username ? this.sql.exec(
      "SELECT p.id, p.name, p.city, p.bio, p.photo, EXISTS(SELECT 1 FROM stars WHERE sender = ? AND recipient = p.id) AS starred FROM profiles p WHERE p.city_key = ? AND p.id != ? AND p.username != '' ORDER BY starred, p.id LIMIT 50",
      id, me.city_key, id
    ).toArray() : [];
    const matches = username ? this.sql.exec(
      "SELECT p.id, p.name, p.username FROM profiles p JOIN stars outgoing ON outgoing.recipient = p.id AND outgoing.sender = ? JOIN stars incoming ON incoming.sender = p.id AND incoming.recipient = ? WHERE p.username != '' ORDER BY p.name",
      id, id
    ).toArray() : [];
    return json({ identity, profile: { name, city: me.city, bio: me.bio }, canPublish: Boolean(username), people, matches });
  }
}
