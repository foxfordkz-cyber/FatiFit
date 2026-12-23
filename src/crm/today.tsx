import { useDeferredValue, useState, type ReactNode } from 'react'
import { addDays, dayFull, weekday } from '../shared/dates.ts'
import { count, money, WEEKDAYS_SHORT } from '../shared/format.ts'
import type { ClientRow, Day, DayGroup, Kind, Role, Visit, VisitStatus } from '../shared/types.ts'
import { ApiError, newKey, refresh, request, useData } from './api.ts'
import { Choice, Dialog, Empty, Field, Form, go, Icon, initials, KIND, Load, Ring, text, toast } from './ui.tsx'

type Target = { slotId: number | null; time: string; kind: Kind }

const clock = () => new Date(Date.now() + 5 * 3_600_000).toISOString().slice(11, 16)
const groupId = (g: DayGroup) => `g${g.time.replace(':', '')}${g.kind}${g.slotId ?? ''}`
const taken = (g: DayGroup) => g.visits.filter((v) => v.status !== 'missed').length
const seats = (g: DayGroup) =>
  g.capacity ? `${taken(g)} из ${g.capacity}` : count(taken(g), 'человек', 'человека', 'человек')
const capital = (s: string) => s[0].toUpperCase() + s.slice(1)

type Passes = Map<number, ClientRow['pass']>

export function Today({ date, today, role }: { date: string; today: string; role: Role }) {
  const day = useData<Day>(`/day/${date}`)
  const clients = useData<ClientRow[]>('/clients')
  const passes: Passes = new Map(clients.data?.map((c) => [c.id, c.pass]))
  const [adding, setAdding] = useState<Target | null>(null)
  const monday = addDays(date, -weekday(date))
  const open = (d: string) => go(d === today ? '/day' : `/day/${d}`)
  return (
    <>
      <Hero day={day.data} date={date} today={today} passes={passes}>
        <button className="btn quiet" onClick={() => setAdding({ slotId: null, time: '', kind: 'group' })}>
          Записать вне расписания
        </button>
      </Hero>

      <div className="week">
        <button className="icon" onClick={() => open(addDays(date, -7))} aria-label="Прошлая неделя">
          <Icon name="left" />
        </button>
        {WEEKDAYS_SHORT.map((name, i) => {
          const d = addDays(monday, i)
          return (
            <button
              key={d}
              onClick={() => open(d)}
              aria-current={d === date ? 'date' : undefined}
              className={d === today ? 'now' : ''}
            >
              {name} <b>{Number(d.slice(8))}</b>
            </button>
          )
        })}
        <button className="icon" onClick={() => open(addDays(date, 7))} aria-label="Следующая неделя">
          <Icon name="right" />
        </button>
      </div>

      <Load from={day}>
        {({ groups }) => (
          <>
            {role === 'owner' && clients.data?.length === 0 && (
              <section className="block start">
                <h2>С чего начать</h2>
                <ol>
                  <li>
                    <a href="#/settings/timetable">Внесите расписание</a> по дням недели.
                  </li>
                  <li>
                    <a href="#/settings/site">Укажите телефон и WhatsApp</a>: они появятся на сайте.
                  </li>
                  <li>
                    <a href="#/clients">Заведите клиенток</a>. Если абонемент уже начат, при продаже откройте «Скидка,
                    другая дата, уже ходила».
                  </li>
                  <li>
                    <a href="#/settings/staff">Добавьте администратора и тренера</a>, если они есть: у каждого свой
                    вход.
                  </li>
                </ol>
              </section>
            )}
            {!groups.length && (
              <Empty title={weekday(date) === 6 ? 'Воскресенье, выходной' : 'На этот день тренировок нет'}>
                <p>
                  {role === 'owner' ? (
                    <>
                      Расписание по дням недели задаётся в <a href="#/settings/timetable">настройках</a>.
                    </>
                  ) : (
                    'Можно записать клиентку вне расписания.'
                  )}
                </p>
              </Empty>
            )}
            {groups.map((g) => (
              <section className="group" key={groupId(g)} id={groupId(g)}>
                <header>
                  <h2>{g.time}</h2>
                  <p>
                    {KIND[g.kind]}
                    {g.coach && `, ${g.coach}`}
                  </p>
                  <b>{seats(g)}</b>
                </header>
                <ul className="tiles">
                  {g.visits.map((v) => (
                    <Tile key={v.id} visit={v} pass={passes.get(v.clientId)} past={date <= today} />
                  ))}
                  <li className="tile add">
                    <button className="face" onClick={() => setAdding(g)} aria-label={`Записать на ${g.time}`}>
                      <span className="ring">
                        <Icon name="plus" />
                      </span>
                      <strong>Записать</strong>
                      <span>
                        {g.capacity
                          ? g.capacity > taken(g)
                            ? count(g.capacity - taken(g), 'место', 'места', 'мест')
                            : 'мест нет'
                          : 'ещё одну'}
                      </span>
                    </button>
                  </li>
                </ul>
              </section>
            ))}
          </>
        )}
      </Load>
      {adding && <Book date={date} today={today} target={adding} close={() => setAdding(null)} />}
    </>
  )
}

/** The photograph opens the day and answers the first question at the desk: who is coming next. */
function Hero({
  day,
  date,
  today,
  passes,
  children,
}: {
  day: Day | undefined
  date: string
  today: string
  passes: Passes
  children: ReactNode
}) {
  const groups = day?.groups ?? []
  const visits = groups.flatMap((g) => g.visits)
  const came = visits.filter((v) => v.status === 'came').length
  const next = date === today ? groups.find((g) => g.time > clock()) : undefined
  return (
    <header className="hero">
      <div>
        <p>{date === today ? `Сегодня, ${dayFull(date)}` : date < today ? 'Прошедший день' : 'Впереди'}</p>
        <h1>
          {date !== today
            ? capital(dayFull(date))
            : next
              ? `Следующая в ${next.time}`
              : groups.length
                ? 'На сегодня всё'
                : 'Сегодня'}
        </h1>
        {next && (
          <p>
            {KIND[next.kind]}, записаны {seats(next)}
          </p>
        )}
        {next && next.visits.length > 0 && (
          <button
            className="stack"
            aria-label={`К списку на ${next.time}`}
            onClick={() => document.getElementById(groupId(next))?.scrollIntoView({ behavior: 'smooth' })}
          >
            {next.visits.slice(0, 8).map((v) => (
              <Ring key={v.id} pass={passes.get(v.clientId)} size={44}>
                <b>{initials(v.client)}</b>
              </Ring>
            ))}
          </button>
        )}
      </div>
      <div className="hero-side">
        {visits.length > 0 && date <= today && (
          <p>
            Пришли <b>{came}</b> из <b>{visits.length}</b>
            {!!day?.received && (
              <>
                , получено <b>{money(day.received)}</b>
              </>
            )}
          </p>
        )}
        {children}
      </div>
    </header>
  )
}

type Act = VisitStatus | 'gone'

/** One tap on the tile marks that she came. Everything rarer is behind the dots. */
function Tile({ visit: v, pass, past }: { visit: Visit; pass: ClientRow['pass'] | undefined; past: boolean }) {
  const [busy, setBusy] = useState<Act | null>(null)
  const [more, setMore] = useState(false)
  const status = busy && busy !== 'gone' ? busy : v.status
  async function act(next: Act) {
    if (busy) return
    setMore(false)
    setBusy(next)
    try {
      if (next === 'gone') await request('DELETE', `/visits/${v.id}`, {}, newKey())
      else await request('PATCH', `/visits/${v.id}`, { status: next }, newKey())
      if (next === 'booked') toast(`${v.client}: отметка снята`)
      refresh()
    } catch (e) {
      toast((e as ApiError).message)
    }
    setBusy(null)
  }
  const about =
    status === 'missed' ? (
      <span>не пришла</span>
    ) : v.status === 'came' && !v.passId ? (
      <span className="bad">без абонемента</span>
    ) : v.debt ? (
      <span className="bad">долг {money(v.debt)}</span>
    ) : v.left > 0 ? (
      <span className={v.left <= 2 ? 'warn' : ''}>осталось {v.left}</span>
    ) : (
      <span className="bad">закончился</span>
    )
  return (
    <li className={`tile ${status} ${busy === 'gone' ? 'leaving' : ''}`}>
      <button
        className="face"
        aria-label={past ? `Пришла: ${v.client}` : v.client}
        aria-pressed={past ? status === 'came' : undefined}
        onClick={() => (past ? act(status === 'came' ? 'booked' : 'came') : setMore(true))}
      >
        <Ring pass={pass} size={84}>
          <b>{initials(v.client)}</b>
        </Ring>
        <strong>{v.client}</strong>
        {about}
        <em>
          <Icon name="check" />
        </em>
      </button>
      <button className="dots" aria-label={`Ещё: ${v.client}`} onClick={() => setMore(true)}>
        <Icon name="more" />
      </button>
      {more && (
        <Dialog title={v.client} onClose={() => setMore(false)}>
          <p className="soft">
            {v.left > 0
              ? `Осталось ${count(v.left, 'тренировка', 'тренировки', 'тренировок')}`
              : 'Абонемент закончился'}
            {!!v.debt && `, долг ${money(v.debt)}`}
          </p>
          <div className="menu">
            {past && status !== 'came' && (
              <button className="btn" onClick={() => act('came')}>
                Пришла
              </button>
            )}
            {past && status !== 'missed' && (
              <button className="btn quiet" onClick={() => act('missed')}>
                Не пришла
              </button>
            )}
            {status !== 'booked' && (
              <button className="btn quiet" onClick={() => act('booked')}>
                Снять отметку
              </button>
            )}
            {status === 'booked' && (
              <button className="btn quiet" onClick={() => act('gone')}>
                Убрать запись
              </button>
            )}
            <a className="btn quiet" href={`#/clients/${v.clientId}`}>
              Открыть карточку
            </a>
          </div>
        </Dialog>
      )}
    </li>
  )
}

function Book({ date, today, target, close }: { date: string; today: string; target: Target; close: () => void }) {
  const clients = useData<ClientRow[]>('/clients')
  const [query, setQuery] = useState('')
  const [picked, setPicked] = useState<ClientRow | null>(null)
  const needle = useDeferredValue(query.trim().toLowerCase())
  return (
    <Dialog title={target.slotId ? `Записать на ${target.time}` : 'Записать вне расписания'} onClose={close}>
      <Form
        submit="Записать"
        save={(f, { key, force }) => {
          if (!picked) throw new ApiError('Выберите клиентку из списка.', 400)
          const own = target.slotId ? { slotId: target.slotId } : { time: text(f, 'time'), kind: text(f, 'kind') }
          const status = f.get('came') ? 'came' : 'booked'
          return request('POST', '/visits', { clientId: picked.id, day: date, ...own, status, force }, key)
        }}
        done={() => {
          toast(`${picked!.name}: записана`)
          close()
        }}
      >
        {!target.slotId && (
          <div className="pair">
            <Field label="Время">
              <input type="time" name="time" required defaultValue={target.time} />
            </Field>
            <Choice
              name="kind"
              label="Формат"
              value={target.kind}
              options={[
                ['group', 'Группа'],
                ['solo', 'Личная'],
              ]}
            />
          </div>
        )}
        {picked ? (
          <div className="picked">
            <span>{picked.name}</span>
            <button type="button" className="link" onClick={() => setPicked(null)}>
              Выбрать другую
            </button>
          </div>
        ) : (
          <>
            <Field label="Кого записать">
              <input
                type="search"
                autoFocus
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Имя или телефон"
              />
            </Field>
            <Load from={clients} rows={4}>
              {(all) => {
                const digits = needle.replace(/\D/g, '')
                const found = all.filter(
                  (c) =>
                    !c.archivedAt &&
                    (c.name.toLowerCase().includes(needle) || (digits.length > 2 && c.phone?.includes(digits))),
                )
                return (
                  <ul className="picker">
                    {found.slice(0, 30).map((c) => (
                      <li key={c.id}>
                        <button type="button" onClick={() => setPicked(c)}>
                          {c.name}
                          <span className={c.left ? '' : 'bad'}>
                            {c.left ? `осталось ${c.left}` : 'нет абонемента'}
                          </span>
                        </button>
                      </li>
                    ))}
                    {!found.length && (
                      <li className="none">Никого не нашли. Новую карточку можно завести в разделе «Клиентки».</li>
                    )}
                  </ul>
                )
              }}
            </Load>
          </>
        )}
        {date <= today && (
          <label className="check">
            <input type="checkbox" name="came" />
            Уже пришла, сразу отметить
          </label>
        )}
      </Form>
    </Dialog>
  )
}
