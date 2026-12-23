export type Kind = 'group' | 'solo'
export type Role = 'owner' | 'admin' | 'coach'
export type VisitStatus = 'booked' | 'came' | 'missed'
export type Method = 'kaspi' | 'cash' | 'card'
export type LeadStatus = 'new' | 'called' | 'won' | 'lost'

export type PublicInfo = {
  plans: { kind: Kind; name: string; price: number; sessions: number }[]
  slots: { weekday: number; time: string; kind: Kind; left: number; capacity: number }[]
  phone: string | null
  whatsapp: string | null
  mapUrl: string | null
  /** When this was true. Free seats are not shown the next day, until the CRM sends new ones. */
  day: string
  /** An invented studio: the page asks not to leave a real number. */
  demo: boolean
}

export type User = { id: number; name: string; login: string; role: Role; active: number }

export type Plan = { id: number; name: string; kind: Kind; price: number; sessions: number; active: number }

export type Slot = {
  id: number
  weekday: number
  time: string
  kind: Kind
  capacity: number
  coachId: number | null
  coach: string | null
}

/** `used` counts sessions spent before the CRM plus visits charged to the pass. Money fields are absent for coaches. */
export type Pass = {
  id: number
  clientId: number
  name: string
  kind: Kind
  sessions: number
  used: number
  usedBefore: number
  soldOn: string
  /** Discount or other terms, for the desk only. */
  saleNote?: string
  price?: number
  paid?: number
  dueOn?: string | null
}

export type Payment = {
  id: number
  passId: number
  clientId: number
  client: string
  pass: string
  amount: number
  method: Method
  paidOn: string
  by: string
  voidedBy: string | null
}

export type Visit = {
  id: number
  clientId: number
  client: string
  phone: string | null
  day: string
  time: string
  kind: Kind
  slotId: number | null
  status: VisitStatus
  passId: number | null
  left: number
  debt?: number
}

export type Client = {
  id: number
  name: string
  phone: string | null
  goal: string
  note: string
  createdAt: string
  archivedAt: string | null
}

export type ClientRow = Client & {
  pass: Pick<Pass, 'id' | 'name' | 'kind' | 'sessions' | 'used' | 'price' | 'paid'> | null
  left: number
  withoutPass: number
  lastVisit: string | null
  nextVisit: { day: string; time: string } | null
  debt?: number
}

export type ClientCard = { client: ClientRow; passes: Pass[]; visits: Visit[]; payments: Payment[] }

export type DayGroup = {
  slotId: number | null
  time: string
  kind: Kind
  capacity: number | null
  coach: string | null
  visits: Visit[]
}

export type Day = { date: string; groups: DayGroup[]; received?: number }

export type Debt = {
  clientId: number
  client: string
  phone: string | null
  passId: number
  pass: string
  amount: number
  dueOn: string | null
  soldOn: string
}

export type Renewal = {
  clientId: number
  client: string
  phone: string | null
  kind: Kind
  left: number
  perWeek: number
  /** True when there were too few visits to measure the pace, so the usual two a week is assumed. */
  guess: boolean
  date: string
  amount: number
}

export type Forecast = {
  month: string
  received: number
  debts: number
  renewals: number
  total: number
  list: Renewal[]
}

export type Money = {
  month: string
  payments: Payment[]
  byMethod: Record<Method, number>
  debts: Debt[]
  /** Absent for months that are over. */
  forecast: Forecast | null
  next: Forecast | null
  history: { month: string; received: number }[]
}

export type Lead = {
  id: number
  name: string
  phone: string
  kind: Kind | 'unsure'
  message: string
  status: LeadStatus
  createdAt: string
  clientId: number | null
}

export type Copies = { copy: string | null; flashCopy: string | null }

export type Settings = {
  phone: string
  whatsapp: string
  mapUrl: string
  chargeMissed: boolean
  publish: boolean
  /** The office opens from a phone inside the NetBird network. */
  remote: boolean
}

/** The public site that gets its prices and times from this CRM. */
export type SiteLink = { url: string; failed: boolean }

export type Me = { user: User | null; needsSetup: boolean; today: string; newLeads: number }

export type LogEntry = { id: number; at: string; by: string | null; what: string; client: string | null }
