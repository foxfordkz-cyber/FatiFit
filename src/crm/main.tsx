import { StrictMode, useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { isDay } from '../shared/dates.ts'
import type { Me, Role } from '../shared/types.ts'
import { forget, request, useData } from './api.ts'
import { ClientPage } from './client.tsx'
import { Clients } from './clients.tsx'
import './crm.css'
import { Leads } from './leads.tsx'
import { applyLook, setLook, useTheme } from './look.ts'
import { MoneyPage } from './money.tsx'
import { SettingsPage } from './settings.tsx'
import { Today } from './today.tsx'
import { Field, Form, go, Icon, Load, text, Toaster } from './ui.tsx'

const NAV: { path: string; label: string; icon: Parameters<typeof Icon>[0]['name']; roles: Role[] }[] = [
  { path: 'day', label: 'Сегодня', icon: 'day', roles: ['owner', 'admin', 'coach'] },
  { path: 'clients', label: 'Клиентки', icon: 'people', roles: ['owner', 'admin', 'coach'] },
  { path: 'money', label: 'Деньги', icon: 'money', roles: ['owner', 'admin'] },
  { path: 'leads', label: 'Заявки', icon: 'leads', roles: ['owner', 'admin'] },
  { path: 'settings', label: 'Настройки', icon: 'settings', roles: ['owner', 'admin', 'coach'] },
]

function useRoute() {
  const read = () => location.hash.replace(/^#\/?/, '').split('/')
  const [route, setRoute] = useState(read)
  useEffect(() => {
    const change = () => {
      setRoute(read())
      scrollTo(0, 0)
    }
    addEventListener('hashchange', change)
    return () => removeEventListener('hashchange', change)
  }, [])
  return route
}

function App() {
  const me = useData<Me>('/me')
  const [section = 'day', arg = ''] = useRoute()
  useEffect(() => {
    // The day changes and requests arrive while the tab stays open on the desk.
    const check = () => {
      applyLook()
      if (document.visibilityState === 'visible') me.reload()
    }
    const timer = setInterval(check, 60_000)
    document.addEventListener('visibilitychange', check)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', check)
    }
  }, [me.reload])

  return (
    <Load from={me}>
      {({ user, needsSetup, today, newLeads }) => {
        if (!user) return <SignIn setup={needsSetup} />
        const nav = NAV.filter((n) => n.roles.includes(user.role))
        const current = nav.find((n) => n.path === section) ?? nav[0]
        const props = { today, role: user.role }
        return (
          <div className="shell" data-at={current.path}>
            <nav className="nav" aria-label="Разделы">
              <a className="brand" href="#/day">
                FatiFit
              </a>
              {nav.map((n) => (
                <a key={n.path} href={`#/${n.path}`} aria-current={n === current ? 'page' : undefined}>
                  <Icon name={n.icon} />
                  <span>{n.label}</span>
                  {n.path === 'leads' && newLeads > 0 && <b aria-label={`новых: ${newLeads}`}>{newLeads}</b>}
                </a>
              ))}
            </nav>
            <LookButton />
            <main>
              {current.path === 'day' && <Today key={arg} {...props} date={isDay(arg) ? arg : today} />}
              {current.path === 'clients' &&
                (arg ? <ClientPage key={arg} {...props} id={Number(arg)} /> : <Clients {...props} />)}
              {current.path === 'money' && (
                <MoneyPage {...props} month={isDay(`${arg}-01`) ? arg : today.slice(0, 7)} />
              )}
              {current.path === 'leads' && <Leads />}
              {current.path === 'settings' && <SettingsPage user={user} section={arg} />}
            </main>
          </div>
        )
      }}
    </Load>
  )
}

function LookButton() {
  const theme = useTheme()
  return (
    <button
      className="look"
      onClick={() => setLook(theme === 'dark' ? 'light' : 'dark')}
      aria-label={theme === 'dark' ? 'Включить светлый вид' : 'Включить тёмный вид'}
    >
      <Icon name={theme === 'dark' ? 'sun' : 'moon'} />
      <span>{theme === 'dark' ? 'Светлый вид' : 'Тёмный вид'}</span>
    </button>
  )
}

function SignIn({ setup }: { setup: boolean }) {
  // On the studio's own computer studio.ts opens the page with the code already in the address.
  const [section, given] = useRoute()
  const code = section === 'code' ? given : undefined
  return (
    <main className="signin">
      <div>
        <h1>FatiFit</h1>
        <Form
          submit={setup ? 'Создать владельца' : 'Войти'}
          save={(f) =>
            request('POST', setup ? '/setup' : '/login', {
              login: text(f, 'login'),
              password: String(f.get('password')),
              ...(setup && { name: text(f, 'name'), code: text(f, 'code') }),
            })
          }
          done={() => {
            if (code) go('/day')
            forget()
          }}
        >
          {setup && (
            <>
              <p>Первый вход. Создайте учётную запись владельца студии.</p>
              {code ? (
                <input type="hidden" name="code" value={code} />
              ) : (
                <Field label="Код из журнала сервера">
                  <input name="code" required autoComplete="off" />
                </Field>
              )}
              <Field label="Ваше имя">
                <input name="name" required autoComplete="name" />
              </Field>
            </>
          )}
          <Field label="Логин">
            <input name="login" required autoFocus autoComplete="username" autoCapitalize="none" spellCheck={false} />
          </Field>
          <Field label="Пароль" hint={setup && 'От 10 символов. Удобно взять фразу из нескольких слов.'}>
            <input
              name="password"
              type="password"
              required
              minLength={setup ? 10 : 1}
              autoComplete={setup ? 'new-password' : 'current-password'}
            />
          </Field>
        </Form>
      </div>
    </main>
  )
}

applyLook()
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
    <Toaster />
  </StrictMode>,
)
