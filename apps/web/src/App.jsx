import { useEffect, useRef, useState } from 'react';
import './App.css';

const telegram = window.Telegram?.WebApp;
async function api(action, fields = {}) {
  const response = await fetch('/api/damdam', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Telegram-Init-Data': telegram.initData },
    body: JSON.stringify({ action, ...fields }),
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error);
  return result;
}

export default function App() {
  const [data, setData] = useState(null);
  const [adult, setAdult] = useState(false);
  const [tab, setTab] = useState('people');
  const [editing, setEditing] = useState(false);
  const [skipped, setSkipped] = useState([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [gift, setGift] = useState(null);
  useEffect(() => {
    telegram?.ready();
    telegram?.expand();
    if (!telegram?.initData) return;
    let active = true;
    api('load').then((result) => { if (active) setData(result); })
      .catch((err) => { if (active) setError(err.message); });
    return () => { active = false; };
  }, []);

  async function run(action, fields) {
    setBusy(true);
    setError('');
    try {
      const result = await api(action, fields);
      setData(result);
      if (action === 'save' || action === 'delete') { setEditing(false); setSkipped([]); }
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function sendStar(target) {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      if (!telegram.openInvoice) throw new Error('Обнови Telegram, чтобы оплатить звезду.');
      const { invoice } = await api('invoice', { target });
      const status = await new Promise((resolve) => telegram.openInvoice(invoice, resolve));
      if (status === 'failed') throw new Error('Telegram не подтвердил оплату.');
      if (status === 'cancelled') return;
      if (status === 'paid' || status === 'pending') {
        setNotice('Проверяем оплату в Telegram…');
        for (let attempt = 0; attempt < 5; attempt++) {
          const result = await api('load');
          setData(result);
          if (result.matches.some(({ id }) => id === target)) {
            setTab('matches');
            setNotice('У вас мэтч!');
            return;
          }
          if (result.sent.includes(target)) {
            setNotice('Звезда отправлена.');
            return;
          }
          await new Promise((resolve) => setTimeout(resolve, 1200));
        }
        setNotice('Оплата обрабатывается. Обнови раздел чуть позже. Если звезда не появится, отправь боту /paysupport.');
      }
    } catch (err) {
      setError(err.message);
      setNotice('');
    } finally {
      setBusy(false);
    }
  }

  async function prepareGift(target) {
    setBusy(true);
    setError('');
    try {
      const { gift: offer } = await api('giftQuote');
      setGift({ ...offer, target });
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function sendGift() {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      if (!telegram.openInvoice) throw new Error('Обнови Telegram, чтобы оплатить подарок.');
      const { invoice } = await api('giftInvoice', { target: gift.target, gift: gift.id, price: gift.price });
      const status = await new Promise((resolve) => telegram.openInvoice(invoice, resolve));
      if (status === 'failed') throw new Error('Telegram не подтвердил оплату.');
      if (status === 'paid' || status === 'pending') {
        setGift(null);
        setNotice('Результат отправки подарка придёт в чат с ботом.');
      }
    } catch (err) {
      setGift(null);
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  const outgoing = data?.outgoing || [];
  const sectionTitle = {
    people: data?.profile?.city,
    incoming: 'Входящие звёзды',
    outgoing: 'Отправленные звёзды',
    matches: 'Взаимные звёзды',
  }[tab];
  const person = data?.people.find((entry) => !entry.starred && !skipped.includes(entry.id));

  return <main className="shell">
    <header className="brand"><span>dam<span className="dot">.</span>dam</span><small>18+</small></header>
    {error && <p role="alert" className="error">{error}</p>}
    {notice && <p role="status">{notice}</p>}
    {gift && <section className="panel" aria-label="Анонимный подарок">
      <h2>{gift.emoji} Анонимный Telegram-подарок</h2>
      <p>Получатель увидит подарок от Dam Dam. Подарок не ставит звезду и не открывает контакт.</p>
      <button className="primary" disabled={busy} onClick={sendGift}>Оплатить · {gift.price} ⭐</button>
      <button disabled={busy} onClick={() => setGift(null)}>Отмена</button>
    </section>}
    {!telegram?.initData ? <section className="panel"><h1>Знакомства начинаются со звезды</h1>
      <a className="primary" href="https://t.me/damdam_appbot">Открыть в Telegram</a>
    </section> : !data ? <section className="panel">
      {error ? <button disabled={busy} onClick={() => run('load')}>Повторить</button> : <p role="status">Загружаем Dam Dam…</p>}
    </section> : !data.profile && !adult ? <section className="panel">
      <div className="welcome-art">
        <img src="/welcome.webp" alt="" width="1199" height="630" />
        <span className="star-sticker star-sticker-left" aria-hidden="true" />
        <span className="star-sticker star-sticker-right" aria-hidden="true" />
      </div>
      <h1>Тебе уже есть 18?</h1>
      <p>Если звезда взаимная, вы увидите Telegram друг друга.</p>
      <button className="primary" onClick={() => setAdult(true)}>Мне есть 18 лет</button>
    </section> : !data.profile?.gender || editing ? <section className="panel">
      <img className="editorial-art profile-art" src="/profile.webp" alt="" width="736" height="736" />
      <h1>Твоя анкета</h1>
      {data.profile && !data.profile.gender && <p>Укажи пол, чтобы открыть анкеты для знакомств.</p>}
      {!data.canPublish && <p>Добавь имя пользователя в настройках Telegram, затем открой Dam Dam заново.</p>}
      <form onSubmit={(event) => {
        event.preventDefault();
        run('save', { ...Object.fromEntries(new FormData(event.currentTarget)), adult: adult || Boolean(data.profile) });
      }}>
        <div className="identity"><Avatar key={data.identity.photo} profile={data.identity} /><strong>{data.identity.name}</strong></div>
        <label>Пол
          <select name="gender" required defaultValue={data.profile?.gender || ''}>
            <option value="" disabled>Выбрать</option>
            <option value="man">Мужчина</option>
            <option value="woman">Женщина</option>
          </select>
        </label>
        <label>Город<input name="city" required minLength={2} maxLength={60} placeholder="Москва" defaultValue={data.profile?.city} /></label>
        <label className="gallery-consent"><input type="checkbox" name="gallery" defaultChecked={data.profile?.gallery ?? true} /> Показывать в анкете все фото профиля, доступные Dam Dam в Telegram</label>
        <label>О себе<textarea name="bio" maxLength={200} defaultValue={data.profile?.bio} /></label>
        <button className="primary" disabled={busy || !data.canPublish}>{data.profile ? 'Сохранить анкету' : 'Создать анкету'}</button>
        {editing && <button type="button" disabled={busy} onClick={() => setEditing(false)}>Отмена</button>}
      </form>
    </section> : <>
      <nav aria-label="Разделы">
        <button aria-pressed={tab === 'people'} onClick={() => { setTab('people'); if (!busy) run('load'); }}>Диванчик</button>
        <button aria-pressed={tab === 'incoming'} disabled={busy} onClick={() => { setTab('incoming'); run('load'); }}>Входящие · {data.incoming?.length || 0}</button>
        <button aria-pressed={tab === 'outgoing'} disabled={busy} onClick={() => { setTab('outgoing'); run('load'); }}>Отправленные · {outgoing.length}</button>
        <button aria-pressed={tab === 'matches'} onClick={() => { setTab('matches'); if (!busy) run('load'); }}>Мэтчи · {data.matches.length}</button>
      </nav>
      <section className="panel">
        {tab === 'matches' && <img className="editorial-art match-art" src="/matches.webp" alt="" width="600" height="450" />}
        <h1>{sectionTitle}</h1>
        {!data.canPublish && <p>Добавь имя пользователя в Telegram и открой Dam Dam заново.</p>}
        {tab === 'people' ? (person ? <article className="dating-card" key={person.id}>
          <PhotoGallery key={person.id} profile={person} />
          <div className="card-copy"><h2>{person.name}</h2><p>{person.city}</p>{person.bio && <p>{person.bio}</p>}</div>
          <div className="card-actions">
            <button type="button" disabled={busy} onClick={() => setSkipped([...skipped, person.id])}>Пропустить</button>
            <button type="button" className="primary" disabled={busy} onClick={() => sendStar(person.id)}>Поставить звезду · 1 ⭐</button>
            <button type="button" disabled={busy || Boolean(gift)} onClick={() => prepareGift(person.id)}>🎁 Анонимный подарок</button>
          </div>
        </article> : skipped.length ? <button onClick={() => setSkipped([])}>Посмотреть анкеты снова</button> : <p>Пока нет новых анкет в этом городе.</p>) :
          tab === 'incoming' ? (data.incoming?.length ? data.incoming.map((sender) => <article className="dating-card" key={sender.id}>
            <PhotoGallery key={sender.id} profile={sender} />
            <div className="card-copy"><h2>{sender.name}</h2><p>{sender.city}</p>{sender.bio && <p>{sender.bio}</p>}</div>
            {Boolean(sender.can_reply) && <div className="card-actions">
              <button className="primary" disabled={busy} onClick={() => sendStar(sender.id)}>Ответить звездой · 1 ⭐</button>
              <button type="button" disabled={busy || Boolean(gift)} onClick={() => prepareGift(sender.id)}>🎁 Анонимный подарок</button>
            </div>}
          </article>) : <p>Пока никто не отправил тебе звезду.</p>) :
          tab === 'outgoing' ? (outgoing.length ? outgoing.map((recipient) => <article className="dating-card" key={recipient.id}>
            <PhotoGallery key={recipient.id} profile={recipient} />
            <div className="card-copy"><h2>{recipient.name}</h2><p>{recipient.city}</p>{recipient.bio && <p>{recipient.bio}</p>}</div>
            <div className="card-actions">
              {recipient.can_gift
                ? <button className="primary" type="button" disabled={busy || Boolean(gift)} onClick={() => prepareGift(recipient.id)}>🎁 Анонимный подарок</button>
                : <p>Подарок доступен, пока вы в одном городе.</p>}
            </div>
          </article>) : <p>Здесь появятся анкеты, которым ты отправил звезду.</p>) :
          (data.matches.length ? data.matches.map((person) => <article key={person.id}>
            <h2>{person.name}</h2><a className="primary" href={'https://t.me/' + person.username}>Написать @{person.username}</a>
          </article>) : <p>Здесь появятся люди, с которыми у тебя взаимная звезда.</p>)}
      </section>
      <footer>
        <button disabled={busy} onClick={() => setEditing(true)}>Редактировать анкету</button>
        <button disabled={busy} onClick={() => {
          if (window.confirm('Удалить анкету, звёзды и мэтчи?')) run('delete');
        }}>Удалить анкету</button>
      </footer>
    </>}
  </main>;
}

function Avatar({ profile }) {
  const [failed, setFailed] = useState(false);
  return <div className="avatar">
    {profile.photo && !failed ? <img src={profile.photo} alt="" referrerPolicy="no-referrer" onError={() => setFailed(true)} />
      : <span aria-hidden="true">{profile.name?.trim().charAt(0).toUpperCase() || '★'}</span>}
  </div>;
}

function PhotoGallery({ profile }) {
  const [index, setIndex] = useState(0);
  const [photo, setPhoto] = useState(null);
  const [total, setTotal] = useState(0);
  const touchStart = useRef(null);
  useEffect(() => {
    if (!profile.gallery) return;
    const controller = new AbortController();
    let objectUrl;
    fetch('/api/damdam', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Telegram-Init-Data': telegram.initData },
      body: JSON.stringify({ action: 'profilePhoto', target: profile.id, index }),
      signal: controller.signal,
    }).then(async (response) => {
      if (!response.ok) return;
      const blob = await response.blob();
      if (controller.signal.aborted) return;
      objectUrl = URL.createObjectURL(blob);
      setTotal(Number(response.headers.get('X-Profile-Photo-Count')) || 1);
      setPhoto({ url: objectUrl, index });
    }).catch(() => { /* Keep the Telegram avatar as a fallback. */ });
    return () => {
      controller.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [index, profile.id, profile.gallery]);

  const move = (offset) => setIndex((current) => Math.max(0, Math.min(total - 1, current + offset)));
  return <div className="photo-gallery"
    onTouchStart={(event) => {
      const { clientX, clientY } = event.touches[0];
      touchStart.current = { clientX, clientY };
    }}
    onTouchEnd={(event) => {
      if (total < 2 || !touchStart.current) return;
      const { clientX, clientY } = event.changedTouches[0];
      const dx = clientX - touchStart.current.clientX;
      const dy = clientY - touchStart.current.clientY;
      touchStart.current = null;
      if (Math.abs(dx) >= 45 && Math.abs(dx) > Math.abs(dy)) move(dx < 0 ? 1 : -1);
    }}>
    <Avatar profile={photo?.index === index && profile.gallery ? { ...profile, photo: photo.url } : profile} key={photo?.index === index && profile.gallery ? photo.url : profile.photo} />
    {profile.gallery && total > 1 && <div className="gallery-controls" aria-label="Фотографии анкеты">
      <button type="button" aria-label="Предыдущее фото" disabled={index === 0} onClick={() => move(-1)}>‹</button>
      <span aria-live="polite">{index + 1} / {total}</span>
      <button type="button" aria-label="Следующее фото" disabled={index >= total - 1} onClick={() => move(1)}>›</button>
    </div>}
  </div>;
}
