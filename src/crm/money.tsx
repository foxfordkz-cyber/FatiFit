import { useState } from 'react'
import { addMonths, dayMonth, dayShort, monthEnd, monthName } from '../shared/dates.ts'
import { count, money } from '../shared/format.ts'
import type { ClientRow, Forecast, Money, Payment, Role } from '../shared/types.ts'
import { useData } from './api.ts'
import { debtText, METHODS, Pay, UndoPayment } from './client.tsx'
import { Empty, go, Icon, initials, Load, Ring, wa } from './ui.tsx'

/** «2 раза», «1 раз», «2,5 раза»: a fraction always takes «раза». */
const times = (n: number) =>
  Number.isInteger(n) ? count(n, 'раз', 'раза', 'раз') : `${n.toLocaleString('ru-RU')} раза`
const capital = (s: string) => s[0].toUpperCase() + s.slice(1)

export function MoneyPage({ month, today }: { month: string; today: string; role: Role }) {
  const data = useData<Money>(`/money?month=${month}`)
  const clients = useData<ClientRow[]>('/clients')
  const plate = (id: number, name: string) => (
    <Ring pass={clients.data?.find((c) => c.id === id)?.pass} size={48}>
      <b>{initials(name)}</b>
    </Ring>
  )
  const [paying, setPaying] = useState<Money['debts'][number] | null>(null)
  const [undo, setUndo] = useState<Payment | null>(null)
  const current = today.slice(0, 7)
  const open = (m: string) => go(m === current ? '/money' : `/money/${m}`)
  return (
    <>
      <header className="page">
        <h1>Деньги</h1>
        <div className="stepper">
          <button className="icon" onClick={() => open(addMonths(month, -1))} aria-label="Прошлый месяц">
            <Icon name="left" />
          </button>
          <span>
            {capital(monthName(month))} {month.slice(0, 4)}
          </span>
          <button
            className="icon"
            onClick={() => open(addMonths(month, 1))}
            disabled={month >= addMonths(current, 1)}
            aria-label="Следующий месяц"
          >
            <Icon name="right" />
          </button>
        </div>
      </header>
      <Load from={data}>
        {({ forecast, next, payments, byMethod, debts: allDebts, history }) => {
          // A later month shows only what falls due in it: overdue debts are expected now.
          const debts = month > current ? allDebts.filter((d) => d.dueOn?.startsWith(month)) : allDebts
          const got = Object.values(byMethod).reduce((a, b) => a + b, 0)
          const owed = debts.reduce((total, d) => total + d.amount, 0)
          return (
            <>
              <Outlook f={forecast} got={got} payments={payments} month={month} today={today} />

              {month <= current && (
                <dl className="sums small">
                  {METHODS.map(([key, name]) => (
                    <div key={key}>
                      <dt>{name}</dt>
                      <dd>{money(byMethod[key])}</dd>
                    </div>
                  ))}
                  {next && (
                    <div>
                      <dt>Прогноз на {monthName(next.month)}</dt>
                      <dd>
                        <button className="link" onClick={() => open(next.month)}>
                          {money(next.total)}
                        </button>
                      </dd>
                    </div>
                  )}
                </dl>
              )}

              {month >= current && (
                <div className="columns">
                  <section className="block plates">
                    <h2>
                      Должны <span className="bad">{owed > 0 && money(owed)}</span>
                    </h2>
                    {!debts.length && (
                      <p className="soft">
                        {month > current ? 'На этот месяц обещанных доплат нет.' : 'Все абонементы оплачены.'}
                      </p>
                    )}
                    <ul className="rows">
                      {debts.map((d) => (
                        <li key={d.passId}>
                          {plate(d.clientId, d.client)}
                          <span>
                            <a href={`#/clients/${d.clientId}`}>{d.client}</a>
                            <small className={d.dueOn && d.dueOn < today ? 'bad' : ''}>
                              {d.dueOn
                                ? d.dueOn < today
                                  ? `срок был ${dayShort(d.dueOn)}`
                                  : `до ${dayMonth(d.dueOn)}`
                                : `без срока, с ${dayShort(d.soldOn)}`}
                            </small>
                          </span>
                          <b>{money(d.amount)}</b>
                          <span className="links">
                            {d.phone && (
                              <a
                                className="btn quiet"
                                href={wa(d.phone, debtText(d.client, d.amount))}
                                target="_blank"
                                rel="noopener"
                              >
                                Напомнить
                              </a>
                            )}
                            <button className="btn quiet" onClick={() => setPaying(d)}>
                              Принять
                            </button>
                          </span>
                        </li>
                      ))}
                    </ul>
                  </section>
                  <section className="block plates">
                    <h2>Купят следующий абонемент</h2>
                    {!forecast?.list.length && <p className="soft">В этом месяце ни у кого не заканчивается.</p>}
                    <ul className="rows">
                      {forecast?.list.map((r) => (
                        <li key={`${r.clientId} ${r.kind} ${r.date}`}>
                          {plate(r.clientId, r.client)}
                          <span>
                            <a href={`#/clients/${r.clientId}`}>{r.client}</a>
                            <small>
                              {r.left ? `осталось ${r.left}, ` : 'закончился, '}
                              {r.guess ? 'считаем 2 раза в неделю' : `ходит ${times(r.perWeek)} в неделю`}
                            </small>
                          </span>
                          <b>
                            {money(r.amount)}
                            <small>{r.date > today ? `≈ ${dayShort(r.date)}` : 'сейчас'}</small>
                          </b>
                        </li>
                      ))}
                    </ul>
                  </section>
                </div>
              )}

              {month <= current && (
                <>
                  <Chart
                    history={history}
                    month={month}
                    expected={month === current && forecast ? forecast.debts + forecast.renewals : 0}
                  />
                  <section className="block plates">
                    <h2>Оплаты</h2>
                    {payments.length ? (
                      <>
                        <ul className="rows pays">
                          {payments.map((p) => (
                            <li key={p.id} className={p.voidedBy ? 'void' : ''}>
                              <i className="mono" aria-hidden="true">
                                {initials(p.client)}
                              </i>
                              <span>
                                <a href={`#/clients/${p.clientId}`}>{p.client}</a>
                                <small>
                                  {dayShort(p.paidOn)},{' '}
                                  {p.method === 'kaspi'
                                    ? 'Kaspi'
                                    : METHODS.find(([m]) => m === p.method)![1].toLowerCase()}
                                  {p.voidedBy ? `, отменил(а) ${p.voidedBy}` : p.by && `, принял(а) ${p.by}`}
                                </small>
                              </span>
                              <b>{money(p.amount)}</b>
                              {!p.voidedBy && (
                                <button className="link" onClick={() => setUndo(p)}>
                                  Отменить
                                </button>
                              )}
                            </li>
                          ))}
                        </ul>
                        <p className="end">
                          <a className="link" href={`/api/export/payments?month=${month}`} download>
                            Скачать для Excel
                          </a>
                        </p>
                      </>
                    ) : (
                      <Empty title="Оплат за этот месяц нет">
                        <p>Они появятся после продажи абонемента в карточке клиентки.</p>
                      </Empty>
                    )}
                  </section>
                </>
              )}
            </>
          )
        }}
      </Load>
      {paying && (
        <Pay
          pass={{ id: paying.passId, name: paying.pass, price: paying.amount, paid: 0 }}
          today={today}
          close={() => setPaying(null)}
        />
      )}
      {undo && <UndoPayment payment={undo} close={() => setUndo(null)} />}
    </>
  )
}

function Outlook({
  f,
  got,
  payments,
  month,
  today,
}: {
  f: Forecast | null
  got: number
  payments: Payment[]
  month: string
  today: string
}) {
  const current = month === today.slice(0, 7)
  const parts =
    f &&
    ([
      ['got', 'Получено', f.received],
      ['due', 'Отдадут долги', f.debts],
      ['new', 'Купят новые', f.renewals],
    ] as const)
  return (
    <section className="outlook">
      <p>{!f ? 'Получено за месяц' : current ? 'К концу месяца соберёте' : `Прогноз на ${monthName(month)}`}</p>
      <strong>{money(f ? f.total : got)}</strong>
      {month <= today.slice(0, 7) ? (
        <Curve payments={payments} month={month} today={today} total={f ? f.total : got} />
      ) : (
        f!.total > 0 && (
          <div className="bar" aria-hidden="true">
            {parts!.map(([key, , value]) => value > 0 && <i key={key} className={key} style={{ flexGrow: value }} />)}
          </div>
        )
      )}
      {parts && (
        <dl>
          {parts.map(([key, name, value]) => (
            <div key={key}>
              <dt>
                <i className={key} />
                {name}
              </dt>
              <dd>{money(value)}</dd>
            </div>
          ))}
        </dl>
      )}
      {f?.list.some((r) => r.guess) && (
        <p className="soft">
          Примерный расчёт: у {count(f.list.filter((r) => r.guess).length, 'клиентки', 'клиенток', 'клиенток')} мало
          посещений, поэтому взяты две тренировки в неделю.
        </p>
      )}
    </section>
  )
}

/** Money day by day: every step is a payment, the dotted line leads to the forecast. */
function Curve({
  payments,
  month,
  today,
  total,
}: {
  payments: Payment[]
  month: string
  today: string
  total: number
}) {
  const [at, setAt] = useState<number | null>(null)
  const days = Number(monthEnd(month).slice(8))
  const last = month === today.slice(0, 7) ? Number(today.slice(8)) : days
  const sums = Array(last + 1).fill(0) as number[]
  for (const p of payments) if (!p.voidedBy) sums[Math.min(last, Number(p.paidOn.slice(8)))] += p.amount
  for (let d = 1; d <= last; d++) sums[d] += sums[d - 1]
  const top = Math.max(total, sums[last])
  if (!top) return null
  const x = (d: number) => (d / days) * 100
  const y = (v: number) => 100 - (v / top) * 94
  const line = sums.reduce((path, v, d) => (d ? `${path} H${x(d)} V${y(v)}` : path), `M0 ${y(0)}`)
  const day = at ?? last
  const more = total - sums[last]
  const date = `${month}-${String(day).padStart(2, '0')}`
  return (
    <div
      className="curve"
      role="img"
      aria-label={`К ${dayMonth(`${month}-${String(last).padStart(2, '0')}`)} получено ${money(sums[last])}${more > 0 ? `, к концу месяца ожидается ${money(total)}` : ''}`}
      onPointerMove={(e) => {
        const box = e.currentTarget.getBoundingClientRect()
        setAt(Math.max(1, Math.min(last, Math.round(((e.clientX - box.left) / box.width) * days))))
      }}
      onPointerLeave={() => setAt(null)}
    >
      <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
        <path className="area" d={`${line} V100 H0Z`} />
        <path className="line" d={line} />
        {more > 0 && last < days && <path className="ahead" d={`M${x(last)} ${y(sums[last])} L100 ${y(total)}`} />}
      </svg>
      {more > 0 && last < days && <i className="end" style={{ left: '100%', top: `${y(total)}%` }} />}
      <i className="at" style={{ left: `${x(day)}%`, top: `${y(sums[day])}%` }} />
      <span className="read" style={{ left: `max(120px, ${x(day)}%)`, top: `${y(sums[day])}%` }}>
        <b>{money(sums[day])}</b>
        {dayMonth(date)}
      </span>
      <span className="from">1</span>
      <span className="to">{days}</span>
    </div>
  )
}

function Chart({ history, month, expected }: { history: Money['history']; month: string; expected: number }) {
  const [at, setAt] = useState<number | null>(null)
  const max = Math.max(...history.map((h, i) => h.received + (i === history.length - 1 ? expected : 0)))
  if (!max) return null
  const last = history.length - 1
  return (
    <section className="block">
      <h2>Полгода, тыс. ₸</h2>
      {expected > 0 && (
        <p className="legend">
          <span>
            <i className="got" />
            получено
          </span>
          <span>
            <i className="rest" />
            ещё ожидается
          </span>
        </p>
      )}
      <ol className="chart">
        {history.map((h, i) => {
          const more = i === last ? expected : 0
          return (
            <li key={h.month}>
              <a
                href={`#/money/${h.month}`}
                aria-current={h.month === month ? 'true' : undefined}
                aria-label={`${monthName(h.month)}: получено ${money(h.received)}${more ? `, ожидается ещё ${money(more)}` : ''}`}
                onPointerEnter={() => setAt(i)}
                onPointerLeave={() => setAt(null)}
                onFocus={() => setAt(i)}
                onBlur={() => setAt(null)}
              >
                <span className="col">
                  {more > 0 && <i className="rest" style={{ height: `${(more / max) * 100}%` }} />}
                  <i className="got" style={{ height: `${(h.received / max) * 100}%` }} />
                </span>
                <b>{Math.round(h.received / 1000)}</b>
                <span>{monthName(h.month).slice(0, 3)}</span>
                {at === i && (
                  <span className="tip" aria-hidden="true">
                    {money(h.received)}
                    {more > 0 && <small>и ещё ≈ {money(more)}</small>}
                  </span>
                )}
              </a>
            </li>
          )
        })}
      </ol>
    </section>
  )
}
