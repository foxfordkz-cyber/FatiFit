import { useDeferredValue, useState } from 'react'
import { addDays, dayShort } from '../shared/dates.ts'
import { count, money, showPhone } from '../shared/format.ts'
import type { ClientRow, Role } from '../shared/types.ts'
import { request, useData } from './api.ts'
import { Dialog, Empty, Field, Form, go, initials, Load, Ring, text, toast } from './ui.tsx'

const FILTERS = {
  all: ['Все', () => true],
  debt: ['Должны', (c) => !!c.debt || c.withoutPass > 0],
  ending: ['Заканчивается', (c) => !!c.pass && c.left <= 2 && !!c.lastVisit],
  lost: ['Пропали', (c, today) => !!c.pass && (c.lastVisit ?? c.createdAt) < addDays(today, -14) && !c.nextVisit],
  archive: ['Архив', (c) => !!c.archivedAt],
} satisfies Record<string, [string, (c: ClientRow, today: string) => boolean]>
type Filter = keyof typeof FILTERS

export function Clients({ today, role }: { today: string; role: Role }) {
  const clients = useData<ClientRow[]>('/clients')
  const [filter, setFilter] = useState<Filter>('all')
  const [query, setQuery] = useState('')
  const [adding, setAdding] = useState(false)
  const needle = useDeferredValue(query.trim().toLowerCase())
  const desk = role !== 'coach'
  const fits = (c: ClientRow, f: Filter) => (f === 'archive' || !c.archivedAt) && FILTERS[f][1](c, today)
  return (
    <>
      <header className="page">
        <h1>Клиентки</h1>
        {desk && (
          <button className="btn" onClick={() => setAdding(true)}>
            Новая клиентка
          </button>
        )}
      </header>
      <Load from={clients} rows={9}>
        {(all) => {
          const digits = needle.replace(/\D/g, '')
          const found = all.filter(
            (c) =>
              fits(c, filter) &&
              (!needle || c.name.toLowerCase().includes(needle) || (digits.length > 2 && c.phone?.includes(digits))),
          )
          return (
            <>
              <div className="tools">
                <input
                  type="search"
                  aria-label="Поиск"
                  placeholder={desk ? 'Имя или телефон' : 'Имя'}
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                />
                <div className="tabs" role="group" aria-label="Фильтр">
                  {(Object.keys(FILTERS) as Filter[])
                    .filter((f) => desk || f !== 'debt')
                    .map((f) => (
                      <button key={f} aria-pressed={f === filter} onClick={() => setFilter(f)}>
                        {FILTERS[f][0]} <b>{all.filter((c) => fits(c, f)).length}</b>
                      </button>
                    ))}
                </div>
              </div>
              {found.length ? (
                <ul className="tiles">
                  {found.map((c) => (
                    <li key={c.id} className="tile">
                      <a className="face" href={`#/clients/${c.id}`}>
                        <Ring pass={c.pass} size={84}>
                          <b>{initials(c.name)}</b>
                        </Ring>
                        <strong>{c.name}</strong>
                        {c.debt ? (
                          <span className="bad">долг {money(c.debt)}</span>
                        ) : c.withoutPass ? (
                          <span className="bad">{count(c.withoutPass, 'раз', 'раза', 'раз')} без оплаты</span>
                        ) : filter === 'lost' ? (
                          <span>{c.lastVisit ? `была ${dayShort(c.lastVisit)}` : 'ещё не приходила'}</span>
                        ) : c.pass ? (
                          <span className={c.left <= 2 ? 'warn' : ''}>осталось {c.left}</span>
                        ) : (
                          <span>нет абонемента</span>
                        )}
                      </a>
                    </li>
                  ))}
                </ul>
              ) : all.length ? (
                <Empty title={needle ? 'Никого не нашли' : 'Здесь пусто'}>
                  <p>{needle ? 'Проверьте имя или фильтр.' : 'В этом списке сейчас никого нет.'}</p>
                </Empty>
              ) : (
                <Empty title="Пока нет ни одной карточки">
                  <p>
                    Заведите клиенток, которые уже ходят. При продаже абонемента можно указать, сколько тренировок уже
                    прошло.
                  </p>
                </Empty>
              )}
            </>
          )
        }}
      </Load>
      {adding && (
        <ClientForm
          close={() => setAdding(false)}
          saved={(id) => {
            toast('Карточка создана')
            go(`/clients/${id}`)
          }}
        />
      )}
    </>
  )
}

type Draft = { id?: number; name: string; phone: string | null; goal?: string; note?: string; leadId?: number }
export function ClientForm({
  client,
  close,
  saved,
}: {
  client?: Draft
  close: () => void
  saved: (id: number) => void
}) {
  const id = client?.id
  return (
    <Dialog title={id ? 'Изменить карточку' : 'Новая клиентка'} onClose={close}>
      <Form
        submit="Сохранить"
        save={(f, { key, force }) =>
          request(
            id ? 'PATCH' : 'POST',
            id ? `/clients/${id}` : '/clients',
            {
              name: text(f, 'name'),
              phone: text(f, 'phone'),
              goal: text(f, 'goal'),
              note: text(f, 'note'),
              leadId: client?.leadId,
              force,
            },
            key,
          )
        }
        done={(result) => {
          close()
          saved(id ?? (result as { id: number }).id)
        }}
      >
        <Field label="Имя и фамилия">
          <input name="name" required maxLength={80} defaultValue={client?.name} autoFocus autoComplete="off" />
        </Field>
        <Field label="Телефон">
          <input
            name="phone"
            type="tel"
            inputMode="tel"
            placeholder="+7 700 123 45 67"
            defaultValue={client?.phone ? showPhone(client.phone) : ''}
            autoComplete="off"
          />
        </Field>
        <Field label="Цель">
          <input name="goal" maxLength={200} placeholder="Снизить вес, укрепить мышцы" defaultValue={client?.goal} />
        </Field>
        <Field label="Заметка для тренера" hint="Видна всем сотрудникам. Диагнозы сюда лучше не писать.">
          <textarea name="note" rows={3} maxLength={1000} defaultValue={client?.note} />
        </Field>
      </Form>
    </Dialog>
  )
}
