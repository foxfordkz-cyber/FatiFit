import { useState } from 'react'
import { addDays, dayFull, dayMonth, dayShort } from '../shared/dates.ts'
import { count, money, showPhone } from '../shared/format.ts'
import type { ClientCard, Method, Pass, Payment, Plan, Role, Slot, Visit } from '../shared/types.ts'
import { newKey, refresh, request, useData, type ApiError } from './api.ts'
import { ClientForm } from './clients.tsx'
import { Choice, Dialog, Empty, Field, firstName, Form, go, KIND, Load, Ring, text, toast, wa, whole } from './ui.tsx'

export const METHODS: [Method, string][] = [
  ['kaspi', 'Kaspi'],
  ['cash', 'Наличные'],
  ['card', 'Карта'],
]
const methodName = (m: Method) => METHODS.find(([key]) => key === m)![1]
const owes = (p: Pass) => (p.price === undefined ? 0 : Math.max(0, p.price - p.paid!))
export const debtText = (name: string, sum: number) =>
  `Здравствуйте, ${firstName(name)}! Это FatiFit. По абонементу осталось доплатить ${money(sum)}. Когда вам удобно?`

type Open =
  'edit' | 'sell' | 'book' | 'erase' | { pay: Pass } | { change: Pass } | { cancel: Pass } | { undo: Payment } | null

export function ClientPage({ id, today, role }: { id: number; today: string; role: Role }) {
  const card = useData<ClientCard>(`/clients/${id}`)
  const [open, setOpen] = useState<Open>(null)
  const close = () => setOpen(null)
  const desk = role !== 'coach'

  async function archive(archived: boolean) {
    try {
      await request('POST', `/clients/${id}/archive`, { archived }, newKey())
      refresh()
      toast(archived ? 'Карточка в архиве' : 'Карточка возвращена')
    } catch (e) {
      toast((e as ApiError).message)
    }
  }

  return (
    <Load from={card}>
      {({ client: c, passes, visits, payments }) => {
        const debtor = passes.filter((p) => owes(p) > 0)
        const coming = visits.filter((v) => v.day >= today && v.status === 'booked').reverse()
        const past = visits.filter((v) => !coming.includes(v))
        return (
          <>
            <a className="back" href="#/clients">
              Все клиентки
            </a>
            <header className="page person">
              <Ring pass={c.pass} size={168}>
                <b className={c.left <= 2 ? 'warn' : ''}>{c.left}</b>
                <small>осталось</small>
              </Ring>
              <h1>{c.name}</h1>
              {desk && !c.archivedAt && (
                <button className="btn quiet" onClick={() => setOpen('edit')}>
                  Изменить
                </button>
              )}
            </header>
            {c.archivedAt && (
              <p className="notice">
                Карточка в архиве с {dayMonth(c.archivedAt)}.{' '}
                {desk && (
                  <button className="link" onClick={() => archive(false)}>
                    Вернуть
                  </button>
                )}
              </p>
            )}
            <div className="contact">
              {c.phone && <a href={`tel:+${c.phone}`}>{showPhone(c.phone)}</a>}
              {c.phone && (
                <a
                  href={wa(
                    c.phone,
                    c.debt ? debtText(c.name, c.debt) : `Здравствуйте, ${firstName(c.name)}! Это FatiFit. `,
                  )}
                  target="_blank"
                  rel="noopener"
                >
                  {c.debt ? 'Напомнить о долге в WhatsApp' : 'Написать в WhatsApp'}
                </a>
              )}
              {c.goal && <span>{c.goal}</span>}
            </div>
            {c.note && <p className="note">{c.note}</p>}

            <dl className="sums">
              {c.debt !== undefined && (
                <div>
                  <dt>Долг</dt>
                  <dd className={c.debt ? 'bad' : ''}>{money(c.debt)}</dd>
                </div>
              )}
              {c.withoutPass > 0 && (
                <div>
                  <dt>Без абонемента</dt>
                  <dd className="bad">{c.withoutPass}</dd>
                </div>
              )}
            </dl>

            {!c.archivedAt && (
              <div className="buttons">
                {debtor.length > 0 && (
                  <button className="btn" onClick={() => setOpen({ pay: debtor.at(-1)! })}>
                    Принять оплату
                  </button>
                )}
                {desk && (
                  <button className={debtor.length ? 'btn quiet' : 'btn'} onClick={() => setOpen('sell')}>
                    Продать абонемент
                  </button>
                )}
                <button className="btn quiet" onClick={() => setOpen('book')}>
                  Записать на тренировку
                </button>
              </div>
            )}

            <section className="block">
              <h2>Абонементы</h2>
              {!passes.length && <p className="soft">Абонементов ещё не было.</p>}
              <ul className="passes">
                {passes.map((p) => (
                  <li key={p.id}>
                    <Ring pass={{ ...p, price: p.price ?? 0, paid: p.paid ?? 0 }} size={72}>
                      <b>{p.sessions - p.used}</b>
                    </Ring>
                    <p>
                      <strong>{p.name}</strong> от {dayMonth(p.soldOn)}
                      {p.saleNote && <span className="soft">, {p.saleNote}</span>}
                    </p>
                    <p>
                      Прошло {p.used} из {p.sessions}
                    </p>
                    {p.price !== undefined && (
                      <p className={owes(p) ? 'bad' : ''}>
                        {owes(p) ? `Оплачено ${money(p.paid!)} из ${money(p.price)}` : `Оплачен, ${money(p.price)}`}
                        {owes(p) > 0 && p.dueOn && `, доплатит до ${dayShort(p.dueOn)}`}
                      </p>
                    )}
                    {desk && (
                      <p className="links">
                        {owes(p) > 0 && (
                          <button className="link" onClick={() => setOpen({ pay: p })}>
                            Принять оплату
                          </button>
                        )}
                        <button className="link" onClick={() => setOpen({ change: p })}>
                          Изменить
                        </button>
                        {!p.paid && (
                          <button className="link" onClick={() => setOpen({ cancel: p })}>
                            Отменить продажу
                          </button>
                        )}
                      </p>
                    )}
                  </li>
                ))}
              </ul>
            </section>

            <div className="columns">
              <section className="block">
                <h2>Тренировки</h2>
                {!visits.length && <p className="soft">Записей пока нет.</p>}
                {coming.length > 0 && <History title="Впереди" visits={coming} />}
                {past.length > 0 && <History title="Прошли" visits={past} />}
              </section>
              {desk && (
                <section className="block">
                  <h2>Оплаты</h2>
                  {!payments.length && <p className="soft">Оплат пока нет.</p>}
                  <ul className="rows">
                    {payments.map((p) => (
                      <li key={p.id} className={p.voidedBy ? 'void' : ''}>
                        <span>{dayShort(p.paidOn)}</span>
                        <span>
                          <b>{money(p.amount)}</b> {methodName(p.method)}
                          <small>{p.voidedBy ? `Отменил(а) ${p.voidedBy}` : p.by}</small>
                        </span>
                        {!p.voidedBy && (
                          <button className="link" onClick={() => setOpen({ undo: p })}>
                            Отменить
                          </button>
                        )}
                      </li>
                    ))}
                  </ul>
                </section>
              )}
            </div>

            {desk && !c.archivedAt && (
              <p className="end">
                <button className="link" onClick={() => archive(true)}>
                  Убрать в архив
                </button>
                {role === 'owner' && (
                  <button className="link bad" onClick={() => setOpen('erase')}>
                    Удалить персональные данные
                  </button>
                )}
              </p>
            )}

            {open === 'edit' && <ClientForm client={c} close={close} saved={() => toast('Сохранено')} />}
            {open === 'sell' && <Sell clientId={id} today={today} close={close} />}
            {open === 'book' && <BookAhead clientId={id} today={today} close={close} />}
            {open === 'erase' && (
              <Dialog title="Удалить персональные данные?" onClose={close}>
                <Form
                  danger
                  submit="Удалить навсегда"
                  save={(_, { key }) => request('POST', `/clients/${id}/erase`, {}, key)}
                  done={() => {
                    toast('Данные удалены')
                    go('/clients')
                  }}
                >
                  <p>
                    Имя, телефон, цель и заметки сотрутся без возможности вернуть. Суммы оплат и число тренировок
                    останутся в отчётах без имени. В резервных копиях данные исчезнут через две недели.
                  </p>
                </Form>
              </Dialog>
            )}
            {open && typeof open === 'object' && 'pay' in open && <Pay pass={open.pay} today={today} close={close} />}
            {open && typeof open === 'object' && 'change' in open && <Change pass={open.change} close={close} />}
            {open && typeof open === 'object' && 'cancel' in open && (
              <Dialog title="Отменить продажу?" onClose={close}>
                <Form
                  danger
                  submit="Отменить продажу"
                  save={(_, { key }) => request('DELETE', `/passes/${open.cancel.id}`, {}, key)}
                  done={() => {
                    toast('Продажа отменена')
                    close()
                  }}
                >
                  <p>
                    Абонемент «{open.cancel.name}» от {dayMonth(open.cancel.soldOn)} исчезнет, долг по нему тоже.
                    Посещения останутся без абонемента.
                  </p>
                </Form>
              </Dialog>
            )}
            {open && typeof open === 'object' && 'undo' in open && <UndoPayment payment={open.undo} close={close} />}
          </>
        )
      }}
    </Load>
  )
}

const STATUS = { booked: 'записана', came: 'была', missed: 'не пришла' }
function History({ title, visits }: { title: string; visits: Visit[] }) {
  const [all, setAll] = useState(false)
  return (
    <>
      <h3>{title}</h3>
      <ul className="rows">
        {visits.slice(0, all ? undefined : 8).map((v) => (
          <li key={v.id}>
            <span>{dayShort(v.day)}</span>
            <span>
              {v.time} {KIND[v.kind].toLowerCase()}
            </span>
            <span className={v.status === 'came' ? '' : 'soft'}>
              {v.status === 'came' && !v.passId ? <b className="bad">без абонемента</b> : STATUS[v.status]}
            </span>
          </li>
        ))}
      </ul>
      {!all && visits.length > 8 && (
        <button className="link" onClick={() => setAll(true)}>
          Показать все {visits.length}
        </button>
      )}
    </>
  )
}

export function UndoPayment({ payment, close }: { payment: Payment; close: () => void }) {
  return (
    <Dialog title="Отменить оплату?" onClose={close}>
      <Form
        danger
        submit="Отменить оплату"
        save={(_, { key }) => request('DELETE', `/payments/${payment.id}`, {}, key)}
        done={() => {
          toast('Оплата отменена')
          close()
        }}
      >
        <p>
          {money(payment.amount)} от {dayMonth(payment.paidOn)}, {payment.client}. Сумма вернётся в долг, а запись
          останется в списке зачёркнутой с вашим именем.
        </p>
      </Form>
    </Dialog>
  )
}

export function Pay({
  pass,
  today,
  close,
}: {
  pass: Pick<Pass, 'id' | 'name' | 'price' | 'paid'>
  today: string
  close: () => void
}) {
  const debt = pass.price! - pass.paid!
  return (
    <Dialog title="Принять оплату" onClose={close}>
      <Form
        submit="Принять"
        save={(f, { key }) =>
          request(
            'POST',
            '/payments',
            { passId: pass.id, amount: whole(f, 'amount'), method: text(f, 'method'), paidOn: text(f, 'paidOn') },
            key,
          )
        }
        done={() => {
          toast('Оплата принята')
          close()
        }}
      >
        <Field label="Сумма, ₸" hint={`${pass.name}: осталось доплатить ${money(debt)}`}>
          <input
            name="amount"
            inputMode="numeric"
            pattern="[\d\s]+"
            required
            defaultValue={debt}
            autoFocus
            onFocus={(e) => e.target.select()}
          />
        </Field>
        <Choice name="method" label="Как заплатила" options={METHODS} />
        <Field label="Когда">
          <input type="date" name="paidOn" required max={today} defaultValue={today} />
        </Field>
      </Form>
    </Dialog>
  )
}

function Change({ pass, close }: { pass: Pass; close: () => void }) {
  return (
    <Dialog title="Изменить абонемент" onClose={close}>
      <Form
        submit="Сохранить"
        save={(f, { key }) =>
          request(
            'PATCH',
            `/passes/${pass.id}`,
            { usedBefore: whole(f, 'usedBefore'), dueOn: text(f, 'dueOn') || null, saleNote: text(f, 'saleNote') },
            key,
          )
        }
        done={() => {
          toast('Сохранено')
          close()
        }}
      >
        <Field
          label="Прошло тренировок до учёта здесь"
          hint={`Отмечено в программе: ${pass.used - pass.usedBefore}. Всего в абонементе ${pass.sessions}.`}
        >
          <input name="usedBefore" type="number" min={0} max={pass.sessions} required defaultValue={pass.usedBefore} />
        </Field>
        <Field label="Доплатит до">
          <input name="dueOn" type="date" defaultValue={pass.dueOn ?? ''} />
        </Field>
        <Field label="Условия продажи" hint="Тренер их не видит.">
          <input name="saleNote" maxLength={500} defaultValue={pass.saleNote} />
        </Field>
      </Form>
    </Dialog>
  )
}

function Sell({ clientId, today, close }: { clientId: number; today: string; close: () => void }) {
  const plans = useData<Plan[]>('/plans')
  return (
    <Dialog title="Продать абонемент" onClose={close}>
      <Load from={plans} rows={4}>
        {(all) => {
          const active = all.filter((p) => p.active)
          return active.length ? (
            <SellForm {...{ clientId, today, close, plans: active }} />
          ) : (
            <Empty title="Нет ни одного вида абонемента">
              <p>Владелец может добавить его в настройках.</p>
            </Empty>
          )
        }}
      </Load>
    </Dialog>
  )
}

function SellForm({
  clientId,
  today,
  close,
  plans,
}: {
  clientId: number
  today: string
  close: () => void
  plans: Plan[]
}) {
  const [plan, setPlan] = useState(plans[0])
  const [price, setPrice] = useState(String(plan.price))
  const [paid, setPaid] = useState(String(plan.price))
  const [mode, setMode] = useState<'full' | 'part' | 'none'>('full')
  const num = (s: string) => Number(s.replace(/\s/g, '')) || 0
  const rest = num(price) - (mode === 'full' ? num(price) : mode === 'none' ? 0 : num(paid))
  return (
    <Form
      submit="Продать"
      save={(f, { key }) =>
        request(
          'POST',
          '/passes',
          {
            clientId,
            planId: plan.id,
            price: num(price),
            paid: num(price) - rest,
            method: text(f, 'method') || undefined,
            soldOn: text(f, 'soldOn'),
            dueOn: text(f, 'dueOn') || null,
            usedBefore: whole(f, 'usedBefore'),
            saleNote: text(f, 'saleNote'),
          },
          key,
        )
      }
      done={() => {
        toast('Абонемент продан')
        close()
      }}
    >
      <fieldset className="field">
        <legend>Абонемент</legend>
        <div className="plans">
          {plans.map((p) => (
            <label key={p.id}>
              <input
                type="radio"
                name="plan"
                checked={p === plan}
                onChange={() => {
                  setPlan(p)
                  setPrice(String(p.price))
                  setPaid(String(p.price))
                }}
              />
              <span>
                <b>{p.name}</b>
                {count(p.sessions, 'тренировка', 'тренировки', 'тренировок')}, {money(p.price)}
              </span>
            </label>
          ))}
        </div>
      </fieldset>
      <Choice
        name="mode"
        label="Оплата"
        value={mode}
        onChange={setMode}
        options={[
          ['full', 'Вся сумма'],
          ['part', 'Часть'],
          ['none', 'Позже'],
        ]}
      />
      {mode === 'part' && (
        <Field label="Заплатила сейчас, ₸">
          <input
            value={paid}
            onChange={(e) => setPaid(e.target.value)}
            inputMode="numeric"
            pattern="[\d\s]+"
            required
            autoFocus
            onFocus={(e) => e.target.select()}
          />
        </Field>
      )}
      {mode !== 'none' && <Choice name="method" label="Как заплатила" options={METHODS} />}
      {rest > 0 && (
        <Field label="Доплатит до" hint={`Останется долг ${money(rest)}. С датой он попадёт в прогноз нужного месяца.`}>
          <input type="date" name="dueOn" min={today} defaultValue={addDays(today, 14)} />
        </Field>
      )}
      <details>
        <summary>Скидка, другая дата, уже ходила</summary>
        <Field label="Цена для неё, ₸">
          <input
            value={price}
            onChange={(e) => setPrice(e.target.value)}
            inputMode="numeric"
            pattern="[\d\s]+"
            required
          />
        </Field>
        <Field label="Дата продажи">
          <input type="date" name="soldOn" required max={today} defaultValue={today} />
        </Field>
        <Field label="Уже прошло тренировок" hint="Если абонемент куплен до того, как вы начали вести учёт здесь.">
          <input name="usedBefore" type="number" min={0} max={plan.sessions} defaultValue={0} />
        </Field>
        <Field label="Условия продажи" hint="Тренер их не видит.">
          <input name="saleNote" maxLength={500} />
        </Field>
      </details>
    </Form>
  )
}

function BookAhead({ clientId, today, close }: { clientId: number; today: string; close: () => void }) {
  const slots = useData<Slot[]>('/slots')
  return (
    <Dialog title="Записать на тренировку" onClose={close}>
      <Load from={slots} rows={5}>
        {(all) => {
          const days = Array.from({ length: 14 }, (_, i) => addDays(today, i))
          const options = days.flatMap((day) =>
            all.filter((s) => s.weekday === (new Date(day).getUTCDay() + 6) % 7).map((slot) => ({ day, slot })),
          )
          if (!options.length)
            return (
              <Empty title="Расписание ещё не заполнено">
                <p>Записать на любое время можно на странице «Сегодня», кнопкой «Записать вне расписания».</p>
              </Empty>
            )
          return (
            <Form
              submit="Записать"
              save={(f, { key, force }) => {
                const [day, slotId] = text(f, 'when').split(' ')
                return request('POST', '/visits', { clientId, day, slotId: Number(slotId), force }, key)
              }}
              done={() => {
                toast('Записана')
                close()
              }}
            >
              <Field label="Когда" hint="Ближайшие две недели.">
                <select
                  name="when"
                  required
                  size={Math.min(9, options.length)}
                  defaultValue={`${options[0].day} ${options[0].slot.id}`}
                >
                  {options.map(({ day, slot }) => (
                    <option key={`${day} ${slot.id}`} value={`${day} ${slot.id}`}>
                      {dayFull(day)}, {slot.time}, {KIND[slot.kind].toLowerCase()}
                    </option>
                  ))}
                </select>
              </Field>
            </Form>
          )
        }}
      </Load>
    </Dialog>
  )
}
