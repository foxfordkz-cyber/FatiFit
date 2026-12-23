import { useState } from 'react'
import { dayShort, today } from '../shared/dates.ts'
import { count, money, showPhone, WEEKDAYS, WEEKDAYS_SHORT } from '../shared/format.ts'
import type { Copies, LogEntry, Plan, Role, Settings, SiteLink, Slot, User } from '../shared/types.ts'
import { ApiError, forget, newKey, refresh, request, useData } from './api.ts'
import { setLook, useLook } from './look.ts'
import { Choice, Dialog, Empty, Field, Form, KIND, Load, text, toast, whole } from './ui.tsx'

const ROLE: Record<Role, string> = { owner: 'Владелец', admin: 'Администратор', coach: 'Тренер' }
const CAN: Record<Role, string> = {
  owner: 'видит и меняет всё',
  admin: 'ведёт клиенток, оплаты и заявки',
  coach: 'отмечает посещения, не видит деньги и телефоны',
}
const SECTIONS = {
  timetable: 'Расписание',
  plans: 'Абонементы',
  site: 'Контакты и правила',
  staff: 'Сотрудники',
  log: 'Журнал',
  me: 'Мой вход',
}
type Section = keyof typeof SECTIONS

async function act(work: Promise<unknown>, done: string) {
  try {
    await work
    refresh()
    toast(done)
  } catch (e) {
    toast((e as ApiError).message)
  }
}

export function SettingsPage({ user, section }: { user: User; section: string }) {
  const open = (Object.keys(SECTIONS) as Section[]).filter((s) => user.role === 'owner' || s === 'me')
  const current = open.find((s) => s === section) ?? open[0]
  return (
    <>
      <header className="page">
        <h1>Настройки</h1>
      </header>
      {open.length > 1 && (
        <nav className="tabs" aria-label="Настройки">
          {open.map((s) => (
            <a key={s} href={`#/settings/${s}`} aria-current={s === current ? 'page' : undefined}>
              {SECTIONS[s]}
            </a>
          ))}
        </nav>
      )}
      {current === 'timetable' && <Timetable />}
      {current === 'plans' && <Plans />}
      {current === 'site' && <Site />}
      {current === 'staff' && <Staff me={user} />}
      {current === 'log' && <Log />}
      {current === 'me' && <Mine user={user} />}
    </>
  )
}

function Timetable() {
  const slots = useData<Slot[]>('/slots')
  const coaches = useData<{ id: number; name: string }[]>('/coaches')
  const [adding, setAdding] = useState(false)
  return (
    <section className="block">
      <p className="lead">Это же расписание видят посетители сайта, вместе с числом свободных мест.</p>
      <button className="btn" onClick={() => setAdding(true)}>
        Добавить тренировку
      </button>
      <Load from={slots}>
        {(all) =>
          all.length ? (
            <div className="timetable">
              {WEEKDAYS.map((name, day) => {
                const list = all.filter((s) => s.weekday === day)
                return (
                  list.length > 0 && (
                    <section key={name}>
                      <h3>{name}</h3>
                      <ul className="rows">
                        {list.map((s) => (
                          <li key={s.id}>
                            <b>{s.time}</b>
                            <span>
                              {KIND[s.kind]}
                              <small>
                                {count(s.capacity, 'место', 'места', 'мест')}
                                {s.coach && `, ${s.coach}`}
                              </small>
                            </span>
                            <button
                              className="link"
                              onClick={() =>
                                act(
                                  request('DELETE', `/slots/${s.id}`, {}, newKey()),
                                  'Тренировка убрана из расписания',
                                )
                              }
                            >
                              Убрать
                            </button>
                          </li>
                        ))}
                      </ul>
                    </section>
                  )
                )
              })}
            </div>
          ) : (
            <Empty title="Расписание пустое">
              <p>
                Добавьте тренировки, которые повторяются каждую неделю. Пока их нет, сайт предлагает оставить номер и
                подобрать время.
              </p>
            </Empty>
          )
        }
      </Load>
      {adding && (
        <Dialog title="Новая тренировка" onClose={() => setAdding(false)}>
          <Form
            submit="Добавить"
            save={async (f, { key }) => {
              // Several days at once: the same hour usually repeats through the week.
              const days = f.getAll('day')
              if (!days.length) throw new ApiError('Выберите хотя бы один день.', 400)
              for (const day of days)
                await request(
                  'POST',
                  '/slots',
                  {
                    weekday: Number(day),
                    time: text(f, 'time'),
                    kind: text(f, 'kind'),
                    capacity: whole(f, 'capacity'),
                    coachId: whole(f, 'coach') || null,
                  },
                  `${key}-${day}`,
                )
            }}
            done={() => {
              toast('Расписание обновлено')
              setAdding(false)
            }}
          >
            <fieldset className="field">
              <legend>Дни</legend>
              <div className="choice">
                {WEEKDAYS_SHORT.map((name, i) => (
                  <label key={name}>
                    <input type="checkbox" name="day" value={i} />
                    <span>{name}</span>
                  </label>
                ))}
              </div>
            </fieldset>
            <div className="pair">
              <Field label="Время">
                <input type="time" name="time" required />
              </Field>
              <Field label="Мест">
                <input type="number" name="capacity" min={1} max={200} required defaultValue={8} />
              </Field>
            </div>
            <Choice
              name="kind"
              label="Формат"
              options={[
                ['group', 'Группа'],
                ['solo', 'Личная'],
              ]}
            />
            <Field label="Тренер">
              <select name="coach">
                <option value="">Не указан</option>
                {coaches.data?.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </Field>
          </Form>
        </Dialog>
      )}
    </section>
  )
}

function Plans() {
  const plans = useData<Plan[]>('/plans')
  const [open, setOpen] = useState<Plan | 'new' | null>(null)
  const plan = open === 'new' ? null : open
  return (
    <section className="block">
      <p className="lead">
        Новая цена действует для следующих продаж и сразу видна на сайте. Уже проданные абонементы не меняются.
      </p>
      <button className="btn" onClick={() => setOpen('new')}>
        Добавить абонемент
      </button>
      <Load from={plans} rows={3}>
        {(all) => (
          <ul className="rows">
            {all.map((p) => (
              <li key={p.id} className={p.active ? '' : 'off'}>
                <span>
                  <strong>{p.name}</strong>
                  <small>
                    {KIND[p.kind]}, {count(p.sessions, 'тренировка', 'тренировки', 'тренировок')}
                    {!p.active && ', не продаётся'}
                  </small>
                </span>
                <b>{money(p.price)}</b>
                <button className="link" onClick={() => setOpen(p)}>
                  Изменить
                </button>
              </li>
            ))}
          </ul>
        )}
      </Load>
      {open && (
        <Dialog title={plan ? 'Изменить абонемент' : 'Новый абонемент'} onClose={() => setOpen(null)}>
          <Form
            submit="Сохранить"
            save={(f, { key }) =>
              request(
                plan ? 'PATCH' : 'POST',
                plan ? `/plans/${plan.id}` : '/plans',
                {
                  name: text(f, 'name'),
                  kind: text(f, 'kind'),
                  price: whole(f, 'price'),
                  sessions: whole(f, 'sessions'),
                  active: !plan || f.get('active') === 'on',
                },
                key,
              )
            }
            done={() => {
              toast('Сохранено')
              setOpen(null)
            }}
          >
            <Field label="Название">
              <input name="name" required maxLength={60} defaultValue={plan?.name} />
            </Field>
            <Choice
              name="kind"
              label="Формат"
              value={plan?.kind}
              options={[
                ['group', 'Группа'],
                ['solo', 'Личные'],
              ]}
            />
            <div className="pair">
              <Field label="Цена, ₸">
                <input name="price" inputMode="numeric" pattern="[\d\s]+" required defaultValue={plan?.price} />
              </Field>
              <Field label="Тренировок">
                <input name="sessions" type="number" min={1} max={1000} required defaultValue={plan?.sessions ?? 10} />
              </Field>
            </div>
            {plan && (
              <label className="check">
                <input type="checkbox" name="active" defaultChecked={!!plan.active} />
                Продаётся и показан на сайте
              </label>
            )}
          </Form>
        </Dialog>
      )}
    </section>
  )
}

function Site() {
  const settings = useData<Settings & { site: SiteLink | null; entry: { url: string | null } | null }>('/settings')
  return (
    <section className="block narrow">
      <Load from={settings} rows={4}>
        {(s) => (
          <Form
            submit="Сохранить"
            save={(f, { key }) =>
              request(
                'PUT',
                '/settings',
                {
                  phone: text(f, 'phone'),
                  whatsapp: text(f, 'whatsapp'),
                  mapUrl: text(f, 'mapUrl'),
                  chargeMissed: f.get('chargeMissed') === 'on',
                  publish: f.get('publish') === 'on',
                  remote: f.get('remote') === 'on',
                },
                key,
              )
            }
            done={() => toast('Сохранено')}
          >
            <Field label="Телефон студии на сайте">
              <input
                name="phone"
                type="tel"
                placeholder="+7 700 123 45 67"
                defaultValue={s.phone && showPhone(s.phone)}
              />
            </Field>
            <Field label="WhatsApp студии на сайте">
              <input
                name="whatsapp"
                type="tel"
                placeholder="+7 700 123 45 67"
                defaultValue={s.whatsapp && showPhone(s.whatsapp)}
              />
            </Field>
            <Field label="Ссылка на 2ГИС" hint="Пока её нет, кнопка на сайте открывает поиск FatiFit в 2ГИС.">
              <input name="mapUrl" type="url" placeholder="https://2gis.kz/…" defaultValue={s.mapUrl} />
            </Field>
            <label className="check">
              <input type="checkbox" name="chargeMissed" defaultChecked={s.chargeMissed} />
              Списывать тренировку, если клиентка записалась и не пришла
            </label>
            {s.site && (
              <>
                <label className="check">
                  <input type="checkbox" name="publish" defaultChecked={s.publish} />
                  Показывать на сайте расписание, цены и контакты отсюда
                </label>
                <p className="lead">
                  <a href={s.site.url} target="_blank" rel="noopener">
                    {s.site.url.replace('https://', '')}
                  </a>{' '}
                  {!s.publish
                    ? 'пока показывает обычные цены без расписания. Имён клиенток на сайте не бывает.'
                    : s.site.failed
                      ? 'не обновляется: проверьте интернет. Как только он появится, данные уйдут сами.'
                      : 'обновляется сам в течение двух минут.'}
                </p>
              </>
            )}
            {s.entry && (
              <>
                <label className="check">
                  <input type="checkbox" name="remote" defaultChecked={s.remote} />
                  Открывать админку с телефона через NetBird
                </label>
                <p className="lead">
                  {!s.remote ? (
                    'Сейчас админка открывается только на этом компьютере.'
                  ) : s.entry.url ? (
                    <>
                      Адрес для телефона: <b>{s.entry.url}</b>. Входит каждый под своим логином из раздела «Сотрудники».
                    </>
                  ) : (
                    'NetBird на этом компьютере не подключён. Подключите его, и адрес для телефона появится здесь.'
                  )}
                </p>
              </>
            )}
          </Form>
        )}
      </Load>
    </section>
  )
}

function Staff({ me }: { me: User }) {
  const users = useData<User[]>('/users')
  const [open, setOpen] = useState<User | 'new' | null>(null)
  const user = open === 'new' ? null : open
  return (
    <section className="block">
      <p className="lead">У каждого свой вход: тогда в журнале видно, кто принял или отменил оплату.</p>
      <button className="btn" onClick={() => setOpen('new')}>
        Добавить сотрудника
      </button>
      <Load from={users} rows={3}>
        {(all) => (
          <ul className="rows">
            {all.map((u) => (
              <li key={u.id} className={u.active ? '' : 'off'}>
                <span>
                  <strong>{u.name}</strong>
                  <small>
                    {ROLE[u.role]}, логин {u.login}
                    {!u.active && ', вход закрыт'}
                  </small>
                </span>
                {u.id === me.id ? (
                  <span className="soft">это вы</span>
                ) : (
                  <button className="link" onClick={() => setOpen(u)}>
                    Изменить доступ
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
      </Load>
      {open && (
        <Dialog title={user ? user.name : 'Новый сотрудник'} onClose={() => setOpen(null)}>
          <Form
            submit="Сохранить"
            save={(f, { key }) => {
              const password = String(f.get('password'))
              const role = text(f, 'role')
              return user
                ? request(
                    'PATCH',
                    `/users/${user.id}`,
                    { role, active: f.get('active') === 'on', ...(password && { password }) },
                    key,
                  )
                : request('POST', '/users', { name: text(f, 'name'), login: text(f, 'login'), role, password }, key)
            }}
            done={() => {
              toast('Доступ сохранён')
              setOpen(null)
            }}
          >
            {!user && (
              <div className="pair">
                <Field label="Имя">
                  <input name="name" required maxLength={60} autoComplete="off" />
                </Field>
                <Field label="Логин">
                  <input
                    name="login"
                    required
                    minLength={3}
                    maxLength={40}
                    autoComplete="off"
                    autoCapitalize="none"
                    spellCheck={false}
                  />
                </Field>
              </div>
            )}
            <fieldset className="field">
              <legend>Роль</legend>
              <div className="plans">
                {(['coach', 'admin', 'owner'] as const).map((r) => (
                  <label key={r}>
                    <input type="radio" name="role" value={r} defaultChecked={r === (user?.role ?? 'coach')} />
                    <span>
                      <b>{ROLE[r]}</b>
                      {CAN[r]}
                    </span>
                  </label>
                ))}
              </div>
            </fieldset>
            <Field
              label={user ? 'Новый пароль, если нужно сменить' : 'Пароль'}
              hint="От 10 символов. Передайте его лично, потом сотрудник сменит на свой."
            >
              <input name="password" type="password" minLength={10} required={!user} autoComplete="new-password" />
            </Field>
            {user && (
              <label className="check">
                <input type="checkbox" name="active" defaultChecked={!!user.active} />
                Может входить
              </label>
            )}
          </Form>
        </Dialog>
      )}
    </section>
  )
}

function Log() {
  const log = useData<LogEntry[]>('/log')
  const copies = useData<Copies>('/copies')
  return (
    <section className="block">
      <p className="lead">Последние 200 действий с деньгами, доступом и настройками.</p>
      <Load from={log}>
        {(all) => (
          <ul className="rows">
            {all.map((l) => (
              <li key={l.id}>
                <span>
                  {dayShort(today(Date.parse(l.at)))},{' '}
                  {new Date(l.at).toLocaleTimeString('ru-RU', {
                    hour: '2-digit',
                    minute: '2-digit',
                    timeZone: 'Etc/GMT-5',
                  })}
                </span>
                <span>
                  {l.what}
                  {l.client && `: ${l.client}`}
                  <small>{l.by}</small>
                </span>
              </li>
            ))}
          </ul>
        )}
      </Load>
      <p className="end">
        <a className="link" href="/api/export/clients" download>
          Скачать всю базу клиенток
        </a>
      </p>
      <Load from={copies}>
        {({ copy, flashCopy }) =>
          copy && (
            <p className="lead">
              Последняя копия базы: {dayShort(copy)}
              {flashCopy ? `, на флешке: ${dayShort(flashCopy)}` : ', на флешке копий ещё не было'}
            </p>
          )
        }
      </Load>
    </section>
  )
}

function Mine({ user }: { user: User }) {
  const look = useLook()
  const [round, setRound] = useState(0)
  return (
    <section className="block narrow">
      <p className="lead">
        {user.name}, {ROLE[user.role].toLowerCase()}
      </p>
      <Choice
        name="look"
        label="Вид на этом устройстве"
        value={look}
        onChange={setLook}
        options={[
          ['auto', 'По времени суток'],
          ['light', 'Светлый'],
          ['dark', 'Тёмный'],
        ]}
      />
      <Form
        key={round}
        submit="Сменить пароль"
        save={(f, { key }) =>
          request('POST', '/password', { current: String(f.get('current')), next: String(f.get('next')) }, key)
        }
        done={() => {
          toast('Пароль сменён, на других устройствах вы вышли')
          setRound(round + 1)
        }}
      >
        <input hidden autoComplete="username" defaultValue={user.login} />
        <Field label="Текущий пароль">
          <input name="current" type="password" required autoComplete="current-password" />
        </Field>
        <Field label="Новый пароль" hint="От 10 символов. Удобно взять фразу из нескольких слов.">
          <input name="next" type="password" required minLength={10} autoComplete="new-password" />
        </Field>
      </Form>
      <p className="end">
        <button className="link" onClick={() => request('POST', '/logout', {}).then(forget)}>
          Выйти
        </button>
      </p>
    </section>
  )
}
