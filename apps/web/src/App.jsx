import { useEffect, useState } from 'react';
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
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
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
      if (action === 'save' || action === 'delete') setEditing(false);
      if (action === 'star' && result.matches.some(({ id }) => id === fields.target)) setTab('matches');
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return <main className="shell">
    <header className="brand"><span>DAM<br />DAM<span className="dot">.</span></span><small>18+</small></header>
    {error && <p role="alert" className="error">{error}</p>}
    {!telegram?.initData ? <section className="panel"><h1>Знакомства начинаются со звезды</h1>
      <a className="primary" href="https://t.me/damdam_appbot">Открыть в Telegram</a>
    </section> : !data ? <section className="panel">
      {error ? <button disabled={busy} onClick={() => run('load')}>Повторить</button> : <p role="status">Загружаем Dam Dam…</p>}
    </section> : !data.profile && !adult ? <section className="panel">
      <h1>Знакомства начинаются со звезды</h1>
      <p>Если звезда взаимная, вы увидите Telegram друг друга.</p>
      <button className="primary" onClick={() => setAdult(true)}>Мне есть 18 лет</button>
    </section> : !data.profile || editing ? <section className="panel">
      <h1>Твоя анкета</h1>
      {!data.canPublish && <p>Добавь имя пользователя в настройках Telegram, затем открой Dam Dam заново.</p>}
      <form onSubmit={(event) => {
        event.preventDefault();
        run('save', { ...Object.fromEntries(new FormData(event.currentTarget)), adult: adult || Boolean(data.profile) });
      }}>
        <label>Имя<input name="name" required maxLength={40} defaultValue={data.profile?.name || telegram.initDataUnsafe?.user?.first_name} /></label>
        <label>Город<input name="city" required minLength={2} maxLength={60} placeholder="Москва" defaultValue={data.profile?.city} /></label>
        <label>О себе<textarea name="bio" maxLength={200} defaultValue={data.profile?.bio} /></label>
        <button className="primary" disabled={busy || !data.canPublish}>Сохранить анкету</button>
        {editing && <button type="button" disabled={busy} onClick={() => setEditing(false)}>Отмена</button>}
      </form>
    </section> : <>
      <nav aria-label="Разделы">
        <button aria-pressed={tab === 'people'} onClick={() => { setTab('people'); if (!busy) run('load'); }}>Диванчик</button>
        <button aria-pressed={tab === 'matches'} onClick={() => { setTab('matches'); if (!busy) run('load'); }}>Мэтчи · {data.matches.length}</button>
      </nav>
      <section className="panel">
        <h1>{tab === 'people' ? data.profile.city : 'Взаимные звёзды'}</h1>
        {!data.canPublish && <p>Добавь имя пользователя в Telegram и открой Dam Dam заново.</p>}
        {tab === 'people' ? (data.people.length ? data.people.map((person) => <article key={person.id}>
          <h2>{person.name}</h2><p>{person.bio}</p>
          <button className="primary" disabled={busy || Boolean(person.starred)} onClick={() => run('star', { target: person.id })}>
            {person.starred ? '★ Звезда отправлена' : '☆ Поставить звезду'}
          </button>
        </article>) : <p>Пока в этом городе нет других анкет.</p>) :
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
