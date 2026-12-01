
const API_BASE_URL =
  import.meta.env.VITE_API_BASE_URL ||
  'http://localhost:4000/api/v1'

export interface BookingRequest {
  officeId: string
  serviceId: string
  citizenName: string
  citizenEmail?: string
  citizenPhone?: string
  notificationConsent?: boolean
  idempotencyKey: string
}

export interface BookingResponse {
  data: {
    id: string
    trackingReference: string
    [key: string]: unknown
  }
  replayed?: boolean
}

export async function bookToken(
  booking: BookingRequest
): Promise<BookingResponse> {
  const response = await fetch(`${API_BASE_URL}/tokens`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(booking),
  })

  const result = await response.json()

  if (!response.ok) {
    throw new Error(
      result?.error?.message ||
      result?.message ||
      'Unable to book token'
    )
  }

  return result as BookingResponse
}

export interface Office { id: string; name: string }
export type Schedule = {id:string;weekday:number;opensAt:string;closesAt:string}
export interface Service { schedules?: Schedule[]; department?: {name:string;office:{timezone:string}}; id: string; name: string; description: string | null; averageDurationMinutes: number; dailyTokenLimit: number }
export async function getOffices(): Promise<Office[]> {
  const response = await fetch(`${API_BASE_URL}/offices`)
  if (!response.ok) throw new Error('Unable to load offices')
  return (await response.json()).data as Office[]
}
export async function getServices(officeId: string): Promise<Service[]> {
  const response = await fetch(`${API_BASE_URL}/offices/${encodeURIComponent(officeId)}/services`)
  if (!response.ok) throw new Error('Unable to load services')
  return (await response.json()).data as Service[]
}
export async function trackToken(reference: string, signal?: AbortSignal): Promise<Record<string, unknown>> {
  const response = await fetch(`${API_BASE_URL}/queue/${encodeURIComponent(reference)}`, { signal })
  const result = await response.json()
  if (!response.ok) throw new Error(result?.error?.message || 'Token not found')
  return result.data as Record<string, unknown>
}

export type StaffSession = { accessToken: string; user: { id: string; name: string; role: 'STAFF' | 'ADMIN'; officeId: string; counterId?: string | null } }
export type QueueToken = { id: string; trackingReference: string; status: 'WAITING' | 'CALLED' | 'IN_PROGRESS'; estimatedWaitMinutes: number | null; counterId?: string | null; priority?: boolean }
async function apiRequest<T>(path: string, accessToken: string, method = 'GET', payload?: object): Promise<T> {
  const response = await fetch(`${API_BASE_URL}${path}`, { method, headers: { Authorization: `Bearer ${accessToken}`, ...(payload ? { 'Content-Type': 'application/json' } : {}) }, ...(payload ? { body: JSON.stringify(payload) } : {}) })
  const result = await response.json().catch(() => null)
  if (!response.ok) throw new Error(result?.error?.message || (response.status === 429 ? 'Too many requests. Please try again later.' : `Request failed (${response.status})`))
  if (!result || !('data' in result)) throw new Error('Unexpected server response')
  return result.data as T
}
export async function loginStaff(email: string, password: string): Promise<StaffSession> {
  const response = await fetch(`${API_BASE_URL}/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password }) })
  const result = await response.json()
  if (!response.ok) throw new Error(result?.error?.message || 'Unable to sign in')
  return result as StaffSession
}
export const getStaffQueue = (token: string) => apiRequest<QueueToken[]>('/queue', token)
export const callStaffNext = (token: string, counterId?: string | null) => apiRequest<QueueToken>('/queue/next', token, 'POST', counterId ? { counterId } : {})
export const updateStaffToken = (token: string, id: string, action: 'start' | 'complete' | 'skip') => apiRequest<QueueToken>(`/tokens/${encodeURIComponent(id)}/${action}`, token, 'POST')
export const updateStaffCounter = (token: string, id: string, paused: boolean) => apiRequest<unknown>(`/counters/${encodeURIComponent(id)}/${paused ? 'pause' : 'resume'}`, token, 'POST')

export type AdminMetrics = { satisfaction: {responses:number;average:number|null;distribution:{rating:number;count:number}[]}; daily:{date:string;booked:number;completed:number}[]; issued: number; waiting: number; scheduled: number; completed: number; cancelled: number; completionRate: number; skipped: number; averageWaitMinutes: number | null; waitSampleSize: number; todayIssued: number; todayCompleted: number; counterPerformance: {name: string; completed: number}[]; hourly: {hour: number; booked: number}[]; date: string; timezone: string }
export const getAdminMetrics = (token: string) => apiRequest<AdminMetrics>('/admin/metrics', token)

export type Counter = { id: string; name: string; status: 'ACTIVE' | 'PAUSED' | 'INACTIVE' }
export type ManagementService = Service & { active: boolean }
export type ManagementData = { office: { id: string; name: string; address: string; timezone: string }; departments: { id: string; name: string; active: boolean; services: ManagementService[] }[]; counters: Counter[]; staff: { id: string; name: string; email: string; active: boolean; counterId: string | null }[] }
export type AuditEntry = { id: string; action: string; entityType: string; entityId: string; createdAt: string; actor: { name: string } | null }
export const getCounters = (token: string) => apiRequest<Counter[]>('/counters', token)
export const getManagement = (token: string) => apiRequest<ManagementData>('/admin/management', token)
export const getAudit = (token: string) => apiRequest<AuditEntry[]>('/admin/audit', token)
export const changeManagement = (token: string, operation: string, payload: object) => apiRequest<{id: string}>(`/admin/management/${operation}`, token, 'POST', payload)

export async function cancelBooking(id: string, reference: string) {
  const response = await fetch(`${API_BASE_URL}/tokens/${encodeURIComponent(id)}/cancel`, {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({trackingReference:reference})})
  const result = await response.json()
  if (!response.ok) throw new Error(result?.error?.message || 'Unable to cancel booking')
  return result.data
}

export type NotificationJob = {id:string;channel:string;eventType:string;status:string;attemptCount:number;createdAt:string;sentAt?:string|null;lastError?:string|null}
export const getNotifications = (token:string) => apiRequest<NotificationJob[]>('/admin/notifications',token)
export async function notificationConfig(): Promise<{email:boolean;sms:boolean}> {const r=await fetch(`${API_BASE_URL}/notifications/config`); if(!r.ok) throw new Error('Notification status unavailable'); return (await r.json()).data}

export const changeTokenPriority = (token:string,id:string,priority:boolean,reason:string)=>apiRequest<QueueToken>(`/admin/tokens/${encodeURIComponent(id)}/priority`,token,'POST',{priority,reason})
export const reassignToken = (token:string,id:string,counterId:string,reason:string)=>apiRequest<QueueToken>(`/admin/tokens/${encodeURIComponent(id)}/reassign`,token,'POST',{counterId,reason})
export async function rescheduleBooking(id:string,reference:string,bookingDate:string) {const response=await fetch(`${API_BASE_URL}/tokens/${encodeURIComponent(id)}/reschedule`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({trackingReference:reference,bookingDate})});const result=await response.json();if(!response.ok)throw new Error(result?.error?.message||'Unable to reschedule booking');return result.data}

export async function submitFeedback(id:string,trackingReference:string,rating:number){
  const response=await fetch(`${API_BASE_URL}/tokens/${encodeURIComponent(id)}/feedback`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({trackingReference,rating})})
  const result=await response.json().catch(()=>null)
  if(!response.ok)throw new Error(result?.error?.message||'Unable to submit feedback')
  return result.data as {submitted:boolean}
}
