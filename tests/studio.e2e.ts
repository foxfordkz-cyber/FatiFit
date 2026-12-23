import { expect, test, type Page } from '@playwright/test'
import { DEMO } from '../server/demo-user.ts'

let errors: string[]
test.beforeEach(({ page }) => {
  errors = []
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()))
  page.on('pageerror', (e) => errors.push(e.message))
})
test.afterEach(() => expect(errors).toEqual([]))

async function signIn(page: Page, login: string) {
  await page.goto('/admin')
  await page.getByLabel('Логин').fill(login)
  await page.getByLabel('Пароль').fill(DEMO.password)
  await page.getByRole('button', { name: 'Войти' }).click()
  await expect(page.locator('.hero')).toBeVisible()
}
const fits = (page: Page) =>
  expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0)

test('from a request on the site to a paid pass', async ({ page }, info) => {
  const name = info.project.name === 'phone' ? 'Проверка Телефон' : 'Проверка Компьютер'
  const phone = info.project.name === 'phone' ? '8 700 000 05 01' : '8 700 000 05 02'

  await page.goto('/')
  const form = page.locator('#lead')
  await form.scrollIntoViewIfNeeded()
  await form.getByRole('button', { name: 'Записаться' }).click()
  await expect(form.locator('[aria-invalid=true]').first()).toBeFocused()
  await form.getByLabel('Как вас зовут').fill(name)
  await form.getByLabel('Телефон').fill(phone)
  await form.getByRole('checkbox').check()
  await form.getByRole('button', { name: 'Записаться' }).click()
  await expect(page.locator('.done')).toBeVisible()

  await signIn(page, DEMO.login)
  await page.getByRole('link', { name: /Заявки/ }).click()
  await page.locator('.leads li', { hasText: name }).getByRole('button', { name: 'Завести карточку' }).click()
  await page.getByRole('button', { name: 'Сохранить' }).click()
  await expect(page.getByRole('heading', { name })).toBeVisible()

  await page.getByRole('button', { name: 'Продать абонемент' }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('radio', { name: 'Часть' }).check()
  await dialog.getByLabel('Заплатила сейчас, ₸').fill('10 000')
  await expect(dialog.getByText('Останется долг 15 000 ₸')).toBeVisible()
  await dialog.getByRole('button', { name: 'Продать' }).click()
  await expect(dialog).toBeHidden()
  const debt = page.locator('.sums div', { hasText: 'Долг' })
  await expect(debt).toContainText('15 000 ₸')

  await page.getByRole('button', { name: 'Принять оплату' }).first().click()
  await dialog.getByLabel('Сумма, ₸').fill('16000')
  await dialog.getByRole('button', { name: 'Принять' }).click()
  await expect(dialog.getByRole('alert')).toContainText('Осталось доплатить')
  await dialog.getByLabel('Сумма, ₸').fill('15000')
  await dialog.getByRole('button', { name: 'Принять' }).click()
  await expect(debt).toContainText('0 ₸')

  // She came without booking: one tap, one session.
  await page.getByRole('link', { name: 'Сегодня' }).click()
  await page.getByRole('button', { name: 'Записать вне расписания' }).click()
  await dialog.getByLabel('Время').fill(info.project.name === 'phone' ? '08:15' : '08:45')
  await dialog.getByLabel('Кого записать').fill(name)
  await dialog.getByRole('button', { name }).click()
  await dialog.getByRole('button', { name: 'Записать' }).click()
  const tile = page.locator('.tile', { hasText: name })
  const face = tile.getByRole('button', { name: 'Пришла' })
  await expect(tile).toContainText('осталось 10')
  await face.click()
  await expect(tile).toContainText('осталось 9')
  await expect(face).toHaveAttribute('aria-pressed', 'true')
  await expect(tile.locator('.used')).toHaveCount(1)
  await face.click()
  await expect(tile).toContainText('осталось 10')
  await tile.getByRole('button', { name: 'Ещё' }).click()
  await dialog.getByRole('button', { name: 'Убрать запись' }).click()
  await expect(tile).toHaveCount(0)
  errors = errors.filter((e) => !/status of 400/.test(e)) // The refused 16 000 above.
})

test('a coach has no way to money in the menu or by address', async ({ page }) => {
  await signIn(page, DEMO.coach)
  await expect(page.getByRole('link', { name: 'Деньги' })).toHaveCount(0)
  await page.goto('/admin#/money')
  await expect(page.locator('.hero')).toBeVisible()
  await expect(page.locator('main')).not.toContainText('₸')
})

test('every screen fits its width and opens without errors', async ({ page }) => {
  for (const path of ['/', '/privacy.html']) {
    await page.goto(path)
    await fits(page)
  }
  await signIn(page, DEMO.login)
  for (const hash of [
    'clients',
    'clients/1',
    'money',
    'leads',
    'settings/timetable',
    'settings/plans',
    'settings/site',
    'settings/staff',
    'settings/log',
    'settings/me',
  ]) {
    await page.goto(`/admin#/${hash}`)
    await expect(page.locator('main h1')).toBeVisible()
    await expect(page.locator('.bones')).toHaveCount(0)
    await fits(page)
  }
})

test('a wrong address opens the screen for today, not an empty page', async ({ page }) => {
  await signIn(page, DEMO.login)
  for (const [hash, sign] of [
    ['day/nonsense', '.hero'],
    ['money/2026-99', '.curve'],
    ['nowhere/at/all', '.hero'],
  ]) {
    await page.goto(`/admin#/${hash}`)
    await expect(page.locator(sign)).toBeVisible()
  }
})

test('the chosen light or dark view stays after a reload', async ({ page }) => {
  await signIn(page, DEMO.login)
  const theme = () => page.evaluate(() => document.documentElement.dataset.theme)
  const before = await theme()
  await page.getByRole('button', { name: /Включить/ }).click()
  expect(await theme()).not.toBe(before)
  await page.reload()
  await expect(page.locator('.hero')).toBeVisible()
  expect(await theme()).not.toBe(before)
  await page.goto('/admin#/settings/me')
  await page.getByRole('radio', { name: 'По времени суток' }).check()
  expect(await theme()).toBe(before)
})

test('a day in the timetable leads to a filled request', async ({ page }) => {
  await page.goto('/')
  await page.locator('.days button').last().click()
  const slot = page.locator('.slot').first()
  const time = await slot.locator('b').textContent()
  await slot.click()
  await expect
    .poll(() => page.locator('#lead').evaluate((f) => JSON.stringify([...new FormData(f as HTMLFormElement)])))
    .toContain(time!)
})

test('the site reads without motion and without scripts', async ({ browser }) => {
  const context = await browser.newContext({ javaScriptEnabled: false })
  const page = await context.newPage()
  await page.goto('/')
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
  await expect(page.getByText('25 000 ₸')).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Два формата' })).toBeVisible()
  await context.close()
})
