import { useSyncExternalStore } from 'react'

/** The studio opens in daylight and closes in the dark, so the CRM follows the clock until someone picks a side. */
export type Look = 'auto' | 'light' | 'dark'
const KEY = 'look'
const listeners = new Set<() => void>()

export const getLook = () => (localStorage.getItem(KEY) as Look | null) ?? 'auto'
function shown() {
  const look = getLook()
  const hour = new Date().getHours()
  return look === 'auto' ? (hour >= 7 && hour < 18 ? 'light' : 'dark') : look
}
export function applyLook() {
  const theme = shown()
  if (document.documentElement.dataset.theme === theme) return
  document.documentElement.dataset.theme = theme
  document.querySelector<HTMLMetaElement>('meta[name=theme-color]')!.content = theme === 'dark' ? '#15191b' : '#e3e8e8'
}
export function setLook(look: Look) {
  localStorage.setItem(KEY, look)
  applyLook()
  for (const tell of listeners) tell()
}
const subscribe = (tell: () => void) => {
  listeners.add(tell)
  return () => void listeners.delete(tell)
}
export const useLook = () => useSyncExternalStore(subscribe, getLook)
export const useTheme = () => useSyncExternalStore(subscribe, shown)
