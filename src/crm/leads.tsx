import { useState } from 'react'
import { dayShort, today } from '../shared/dates.ts'
import { showPhone } from '../shared/format.ts'
import type { Lead, LeadStatus } from '../shared/types.ts'
import { newKey, refresh, request, useData, type ApiError } from './api.ts'
import { ClientForm } from './clients.tsx'
import { Dialog, Empty, firstName, Form, go, initials, Load, toast, wa } from './ui.tsx'

const STATUS: Record<LeadStatus, string> = {
  new: 'Новая',
  called: 'Созвонились',
  won: 'Ходит к нам',
  lost: 'Отказалась',
}
const WANTS = { group: 'В группе', solo: 'Индивидуально', unsure: 'Пока не знает' }

export function Leads() {
  const [limit, setLimit] = useState(200)
  const leads = useData<Lead[]>(`/leads?limit=${limit}`)
  const [gone, setGone] = useState<Lead | null>(null)
  const [card, setCard] = useState<Lead | null>(null)
  async function move(lead: Lead, status: string) {
    try {
      await request('PATCH', `/leads/${lead.id}`, { status }, newKey())
      refresh()
    } catch (e) {
      toast((e as ApiError).message)
    }
  }
  return (
    <>
      <header className="page">
        <h1>Заявки</h1>
        <p>С формы на сайте</p>
      </header>
      <Load from={leads}>
        {(all) =>
          all.length ? (
            <ul className="leads">
              {all.map((l) => (
                <li key={l.id} className={l.status}>
                  <div>
                    <i className="mono" aria-hidden="true">
                      {initials(l.name)}
                    </i>
                    <strong>{l.name}</strong>
                    <a href={`tel:+${l.phone}`}>{showPhone(l.phone)}</a>
                    <a
                      href={wa(
                        l.phone,
                        `Здравствуйте, ${firstName(l.name)}! Это FatiFit, вы оставляли заявку на тренировку.`,
                      )}
                      target="_blank"
                      rel="noopener"
                    >
                      WhatsApp
                    </a>
                  </div>
                  <p>
                    {WANTS[l.kind]}
                    {l.message && `. ${l.message}`}
                    {all.filter((other) => other.phone === l.phone).length > 1 && (
                      <small>С этого номера несколько заявок. Уточните у человека, все ли от него.</small>
                    )}
                  </p>
                  <p className="soft">
                    {dayShort(today(Date.parse(l.createdAt)))},{' '}
                    {new Date(l.createdAt).toLocaleTimeString('ru-RU', {
                      hour: '2-digit',
                      minute: '2-digit',
                      timeZone: 'Etc/GMT-5',
                    })}
                  </p>
                  <div className="act">
                    <select aria-label={`Статус: ${l.name}`} value={l.status} onChange={(e) => move(l, e.target.value)}>
                      {Object.entries(STATUS).map(([key, name]) => (
                        <option key={key} value={key}>
                          {name}
                        </option>
                      ))}
                    </select>
                    {l.clientId ? (
                      <a className="link" href={`#/clients/${l.clientId}`}>
                        Открыть карточку
                      </a>
                    ) : (
                      l.status !== 'lost' && (
                        <button className="btn quiet" onClick={() => setCard(l)}>
                          Завести карточку
                        </button>
                      )
                    )}
                    <button className="link soft" onClick={() => setGone(l)}>
                      Удалить
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <Empty title="Заявок пока нет">
              <p>
                Когда кто-то оставит номер в форме, заявка появится здесь, а в меню загорится счётчик. Если на сайте
                кнопка WhatsApp или Instagram, сообщения приходят туда.
              </p>
            </Empty>
          )
        }
      </Load>
      {leads.data?.length === limit && (
        <button className="btn quiet more" onClick={() => setLimit(limit + 200)}>
          Показать ещё
        </button>
      )}
      {gone && (
        <Dialog title="Удалить заявку?" onClose={() => setGone(null)}>
          <Form
            danger
            submit="Удалить"
            save={(_, { key }) => request('DELETE', `/leads/${gone.id}`, {}, key)}
            done={() => {
              toast('Заявка удалена')
              setGone(null)
            }}
          >
            <p>
              {gone.name}, {showPhone(gone.phone)}. Вернуть заявку будет нельзя.
            </p>
          </Form>
        </Dialog>
      )}
      {card && (
        <ClientForm
          client={{ name: card.name, phone: card.phone, note: card.message, leadId: card.id }}
          close={() => setCard(null)}
          saved={(id) => {
            toast('Карточка создана')
            go(`/clients/${id}`)
          }}
        />
      )}
    </>
  )
}
