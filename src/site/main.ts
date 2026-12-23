import Lenis from 'lenis'
import { count, money, normalizePhone, showPhone, WEEKDAYS, WEEKDAYS_SHORT } from '../shared/format.ts'
import { today, weekday } from '../shared/dates.ts'
import type { PublicInfo } from '../shared/types.ts'

const $ = <T extends Element>(selector: string) => document.querySelector<T>(selector)!
const root = document.documentElement
const calm = matchMedia('(prefers-reduced-motion: reduce)').matches

/* Smooth wheel scrolling, so the 3D story moves with the hand and not in steps */
const lenis = calm ? null : new Lenis({ anchors: true, autoRaf: true, lerp: 0.12 })
const goTo = (el: HTMLElement) => (lenis ? lenis.scrollTo(el) : el.scrollIntoView())

/* Headlines rise word by word */
if (!calm) {
  root.classList.add('motion')
  const watch = new IntersectionObserver(
    (entries) => {
      for (const { isIntersecting, target } of entries)
        if (isIntersecting) {
          target.classList.add('up')
          watch.unobserve(target)
        }
    },
    { threshold: 0.4 },
  )
  document.querySelectorAll<HTMLElement>('[data-rise]').forEach((el) => {
    const words = el.textContent!.trim().split(/\s+/)
    el.replaceChildren(
      ...words.flatMap((word, i) => {
        const inner = Object.assign(document.createElement('span'), { textContent: word })
        const outer = Object.assign(document.createElement('span'), { className: 'w' })
        outer.style.setProperty('--i', String(i))
        outer.append(inner)
        return [outer, ' ']
      }),
    )
    watch.observe(el)
  })
}

/* Scroll-driven frames: each [data-scrub] section gets --p, 0 when it arrives and 1 when it leaves */
const scrubs = [...document.querySelectorAll<HTMLElement>('[data-scrub]')]
const shots = [...document.querySelectorAll<HTMLElement>('.shot')]
const lights = [...document.querySelectorAll<HTMLElement>('.light')]
const top = $('.top')
const sticky = $('.sticky')
const clamp = (v: number) => Math.min(1, Math.max(0, v))
let lastY = 0
function onScroll() {
  const vh = innerHeight
  for (const el of scrubs) {
    const box = el.getBoundingClientRect()
    if (box.bottom < -vh || box.top > vh * 2) continue
    const pinned = box.height > vh * 1.4
    el.style.setProperty(
      '--p',
      String(pinned ? clamp(-box.top / (box.height - vh)) : clamp((vh - box.top) / (vh + box.height))),
    )
    if (el.classList.contains('reel')) {
      const step = clamp(-box.top / (box.height - vh)) * shots.length
      // Each new shot opens over the previous one, then holds.
      shots.forEach((shot, i) => shot.style.setProperty('--s', String(i ? clamp((step - i + 0.35) / 0.8) : 1)))
      shots.forEach((shot, i) => shot.style.setProperty('--out', String(clamp((step - i - 0.65) / 0.8))))
    }
  }
  const overLight = (y: number) =>
    lights.some((el) => {
      const box = el.getBoundingClientRect()
      return box.top < y && box.bottom > y
    })
  top.classList.toggle('on-light', overLight(40))
  sticky.classList.toggle('on-light', overLight(vh - 40))
  top.classList.toggle('away', scrollY > lastY && scrollY > vh * 0.6)
  if (Math.abs(scrollY - lastY) > 4) lastY = scrollY
}
addEventListener('scroll', onScroll, { passive: true })
addEventListener('resize', onScroll)
onScroll()
requestAnimationFrame(() => root.classList.add('ready'))

/* How long ten sessions last: the numbers regroup into weeks */
const pace = $('#pace')
pace.innerHTML = [1, 2, 3, 4, 5, 6]
  .map(
    (n) => `<label><input type="radio" name="pace" value="${n}" ${n === 3 ? 'checked' : ''}><span>${n}</span></label>`,
  )
  .join('')
const ten = $('#ten')
ten.innerHTML = Array.from({ length: 10 }, (_, i) => `<span>${i + 1}</span>`).join('')
function showPace() {
  const perWeek = Number($<HTMLInputElement>('#pace :checked').value)
  ;[...ten.children].forEach((el, i) => {
    el.classList.toggle('week', i > 0 && i % perWeek === 0)
    el.classList.toggle('odd', Math.floor(i / perWeek) % 2 === 1)
  })
  $('#pace-text').textContent = `Абонемента хватит на ${count(Math.ceil(10 / perWeek), 'неделю', 'недели', 'недель')}.`
}
pace.addEventListener('change', showPace)
showPace()

/* Sign-up form */
const form = $<HTMLFormElement>('#lead')
const errorBox = $('#lead-error')

function pick(kind: string, message?: string) {
  const radio = form.querySelector<HTMLInputElement>(`[name=kind][value=${kind}]`)
  if (radio) radio.checked = true
  if (message) form.querySelector<HTMLInputElement>('[name=message]')!.value = message
}
document
  .querySelectorAll<HTMLElement>('[data-pick]')
  .forEach((el) => el.addEventListener('click', () => pick(el.dataset.pick!)))

function fail(message: string, field?: string) {
  form.querySelectorAll('[aria-invalid]').forEach((el) => el.removeAttribute('aria-invalid'))
  errorBox.textContent = message
  if (!field) return
  const input = form.querySelector<HTMLInputElement>(`[name=${field}]`)!
  input.setAttribute('aria-invalid', 'true')
  input.focus()
}

/** The site that lives apart from the CRM keeps nobody's data: it only puts a message together. */
const APART = import.meta.env.MODE === 'site'
let whatsapp: string | null = null

async function compose({ name, kind, message }: Record<string, string>) {
  const how = { group: ' в группе', solo: ' индивидуально' }[kind] ?? ''
  const words = [
    `Здравствуйте! Меня зовут ${name.trim()}.`,
    `Хочу записаться на первую тренировку${how}.`,
    message.trim(),
  ]
  const text = words.join(' ').trim()
  const chat = whatsapp ? `https://wa.me/${whatsapp}?text=${encodeURIComponent(text)}` : 'https://ig.me/m/kenje_gauhar'
  if (whatsapp) window.open(chat, '_blank', 'noopener')
  // Instagram cannot take a ready text from a link.
  const copied =
    !whatsapp &&
    (await navigator.clipboard.writeText(text).then(
      () => true,
      () => false,
    ))
  const done = document.createElement('div')
  done.className = 'done'
  done.innerHTML =
    '<h3 tabindex="-1">Осталось отправить</h3><p></p><blockquote></blockquote><a class="btn btn-dark btn-big" target="_blank" rel="noopener"></a>'
  done.querySelector('p')!.textContent = whatsapp
    ? 'Сообщение уже набрано в WhatsApp, нажмите там «Отправить».'
    : `${copied ? 'Мы скопировали сообщение.' : 'Скопируйте сообщение.'} Откройте чат с Гаухар и вставьте его.`
  done.querySelector('blockquote')!.textContent = text
  const link = done.querySelector('a')!
  link.href = chat
  link.textContent = whatsapp ? 'Открыть WhatsApp' : 'Открыть Instagram'
  form.replaceChildren(done)
  done.querySelector('h3')!.focus()
}

form.addEventListener('input', () => errorBox.textContent && fail(''))
form.addEventListener('submit', async (e) => {
  e.preventDefault()
  const data = Object.fromEntries(new FormData(form)) as Record<string, string>
  if (!data.name.trim()) return fail('Напишите, как к вам обращаться.', 'name')
  if (APART) return compose(data)
  if (!normalizePhone(data.phone)) return fail('Проверьте номер: нужно 11 цифр, например +7 700 123 45 67.', 'phone')
  if (!data.agree) return fail('Нужно согласие на обработку данных, иначе мы не сможем вам позвонить.', 'agree')
  fail('')
  const button = form.querySelector('button')!
  button.disabled = true
  button.textContent = 'Отправляем…'
  try {
    const res = await fetch('/api/public/leads', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...data, agree: true }),
    })
    if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error)
    const done = document.createElement('div')
    done.className = 'done'
    done.innerHTML =
      '<h3 tabindex="-1"></h3><p>Мы свяжемся с вами по номеру <b></b> и подберём время первой тренировки.</p>'
    done.querySelector('h3')!.textContent = `${data.name.trim()}, вы записаны`
    done.querySelector('b')!.textContent = showPhone(normalizePhone(data.phone)!)
    form.replaceChildren(done)
    done.querySelector('h3')!.focus()
  } catch (err) {
    fail((err as Error).message || 'Заявка не отправилась. Проверьте интернет и попробуйте ещё раз.')
    button.disabled = false
    button.textContent = 'Записаться'
  }
})

/* Phone button: hidden while the section on screen has its own */
const seen = new Map<Element, boolean>()
const watch = new IntersectionObserver((entries) => {
  for (const entry of entries) seen.set(entry.target, entry.isIntersecting)
  sticky.classList.toggle('on', ![...seen.values()].some(Boolean))
})
for (const el of [$('.hero'), $('.ways'), $('#signup'), $('#place')]) watch.observe(el)

/* Prices, timetable and contacts come from the CRM */
function render(info: PublicInfo) {
  const demo = document.querySelector<HTMLElement>('#demo')
  if (demo) demo.hidden = !info.demo
  whatsapp = info.whatsapp
  const send = form.querySelector('button')
  if (APART && whatsapp && send) send.textContent = 'Написать в WhatsApp'
  // The studio's computer sleeps at night: yesterday's free seats would mislead.
  const fresh = info.day === today()
  for (const plan of info.plans) {
    const box = document.querySelector(`[data-kind=${plan.kind}]`)
    if (!box) continue
    box.querySelector('[data-price]')!.textContent = money(plan.price)
    box.querySelector('[data-per]')!.textContent = `${money(plan.price / plan.sessions)} за тренировку`
  }
  if (info.mapUrl) $<HTMLAnchorElement>('#map').href = info.mapUrl
  if (info.phone) {
    const call = $<HTMLAnchorElement>('#call')
    call.href = `tel:+${info.phone}`
    call.textContent = showPhone(info.phone)
    call.hidden = false
  }
  if (info.whatsapp) {
    const wa = $<HTMLAnchorElement>('#wa')
    wa.href = `https://wa.me/${info.whatsapp}`
    wa.hidden = false
  }
  if (!info.slots.length) return

  const el = <K extends keyof HTMLElementTagNameMap>(tag: K, props: Partial<HTMLElementTagNameMap[K]> = {}) =>
    Object.assign(document.createElement(tag), props)
  const PHOTOS = { group: ['stretch', 'back', 'group'], solo: ['hand', 'step', 'rack'] }
  const open = [...new Set(info.slots.map((s) => s.weekday))].sort((a, b) => a - b)
  const now = weekday(today())
  const days = el('div', { className: 'days' })
  days.setAttribute('role', 'group')
  days.setAttribute('aria-label', 'День недели')
  const list = el('div', { className: 'slots' })

  function show(day: number) {
    for (const b of days.children) b.setAttribute('aria-pressed', String(b.getAttribute('data-day') === String(day)))
    const seen = { group: 0, solo: 0 }
    list.replaceChildren(
      ...info.slots
        .filter((s) => s.weekday === day)
        .map((slot, i) => {
          const card = el('button', { type: 'button', className: 'slot' })
          card.style.setProperty('--i', String(i))
          const photo = PHOTOS[slot.kind][seen[slot.kind]++ % 3]
          const free = !fresh || slot.left > 0
          card.append(
            el('img', { src: `/photos/${photo}.webp`, alt: '' }),
            el('b', { textContent: slot.time }),
            el('span', {
              textContent:
                slot.kind === 'solo'
                  ? 'Индивидуально, только вы и тренер'
                  : !fresh
                    ? 'Группа'
                    : free
                      ? `Группа, ${slot.left === 1 ? 'осталось' : 'свободно'} ${count(slot.left, 'место', 'места', 'мест')}`
                      : 'Группа, мест нет',
            }),
          )
          if (fresh && slot.kind === 'group' && slot.capacity <= 16) {
            const seats = el('span', { className: 'seats' })
            seats.setAttribute('aria-hidden', 'true')
            for (let n = 0; n < slot.capacity; n++)
              seats.append(el('i', { className: n < slot.capacity - slot.left ? 'taken' : '' }))
            card.append(seats)
          }
          card.append(el('span', { textContent: free ? 'Записаться' : 'Спросить о месте' }))
          card.addEventListener('click', () => {
            pick(slot.kind, `${WEEKDAYS[day]}, ${slot.time}`)
            goTo($('#signup'))
            form.querySelector<HTMLInputElement>('[name=name]')?.focus({ preventScroll: true })
          })
          return card
        }),
    )
  }
  for (const day of open) {
    const button = el('button', { type: 'button' })
    button.dataset.day = String(day)
    button.append(el('span', { textContent: WEEKDAYS[day] }), el('small', { textContent: WEEKDAYS_SHORT[day] }))
    button.addEventListener('click', () => show(day))
    days.append(button)
  }
  show(open.find((d) => d >= now) ?? open[0])
  $('#slots').replaceChildren(days, list)
}
fetch('/api/public')
  .then((r) => (r.ok ? r.json() : Promise.reject(r.status)))
  .then(render)
  .catch(() => {}) // The page already shows the standard prices and address.
