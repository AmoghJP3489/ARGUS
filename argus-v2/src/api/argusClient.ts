const API_BASE_URL = (
  import.meta.env.VITE_API_URL || 'http://localhost:8080'
).replace(/\/+$/, '')

const TOKEN_STORAGE_KEY = 'argus_jwt_token'

export function getAuthToken(): string | null {
  try {
    return window.localStorage.getItem(TOKEN_STORAGE_KEY)
  } catch {
    return null
  }
}

export function setAuthToken(token: string): void {
  try {
    window.localStorage.setItem(TOKEN_STORAGE_KEY, token)
  } catch {
    // Ignore storage quota errors
  }
}

export function clearAuthToken(): void {
  try {
    window.localStorage.removeItem(TOKEN_STORAGE_KEY)
  } catch {
    // Ignore storage errors
  }
}

export function getGoogleOAuthUrl(): string {
  return `${API_BASE_URL}/oauth2/authorization/google`
}

export type SupplierVerificationStatus =
  | 'PENDING'
  | 'VERIFIED'
  | 'REJECTED'
  | 'FAILED'

export type RiskLevel = 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL'

export interface SupplierProfile {
  id: number
  name: string
  address?: string | null
  goods?: string | null
  email: string
  role: string
  verificationStatus: SupplierVerificationStatus
  cin?: string | null
  gstin?: string | null
  verificationReason?: string | null
  riskScore?: number | null
  riskLevel?: RiskLevel | null
  riskUpdatedAt?: string | null
}

export interface DocUploadResponse {
  docId: string
  supId: string
  supName: string
}

export interface RiskResponseItem {
  articleTitle: string
  riskScore: number
  riskLevel: string
  reason: string
}

export interface QueryResponsePayload {
  queries: Array<{ query: string }>
}

export interface NewsDocumentItem {
  id?: string
  text?: string
  metadata?: Record<string, unknown>
}

export interface LocationPoint {
  supplierId?: string
  name?: string
  city: string
  state: string
  lat: number
  lon: number
}

export interface SimulateSwitchRequest {
  buyer: LocationPoint
  supplierA: LocationPoint
  supplierB: LocationPoint
  cargoWeightKg: number
  isQ4Peak: boolean
  weatherMode: 'LIVE' | 'MANUAL'
  originRain3dMm?: number
  destRain3dMm?: number
}

export interface SimulateSwitchResponse {
  modelVersion: string
  transitDaysDelta: number
  standardError: number
  ci95Lower: number
  ci95Upper: number
  isStatisticallySignificant: boolean
  breakdown?: Record<string, unknown>
  scenario?: Record<string, unknown>
  indiaCorridorAlert?: Record<string, unknown> | null
  recommendation: string
}

export class ApiError extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.name = 'ApiError'
    this.status = status
  }
}

async function apiFetch<T>(
  path: string,
  options: RequestInit & { timeoutMs?: number } = {}
): Promise<T> {
  const { timeoutMs, ...fetchOptions } = options
  const token = getAuthToken()
  const headers = new Headers(fetchOptions.headers)

  if (token) {
    headers.set('Authorization', `Bearer ${token}`)
  }

  const isFormData = fetchOptions.body instanceof FormData
  if (!isFormData && fetchOptions.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json')
  }

  const controller = timeoutMs ? new AbortController() : null
  const timerId =
    controller && timeoutMs
      ? window.setTimeout(() => controller.abort(), timeoutMs)
      : null

  let response: Response
  try {
    response = await fetch(`${API_BASE_URL}${path}`, {
      ...fetchOptions,
      headers,
      signal: controller ? controller.signal : fetchOptions.signal,
    })
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw new ApiError(
        408,
        `Request timed out after ${Math.round((timeoutMs ?? 0) / 1000)}s.`
      )
    }
    throw err
  } finally {
    if (timerId !== null) {
      window.clearTimeout(timerId)
    }
  }

  if (!response.ok) {
    let message = `Request failed (${response.status})`
    try {
      const text = await response.text()
      if (text) {
        try {
          const json = JSON.parse(text) as { message?: string; error?: string }
          message = json.message || json.error || text
        } catch {
          message = text
        }
      }
    } catch {
      // Keep default status message
    }
    throw new ApiError(response.status, message)
  }

  const contentType = response.headers.get('content-type') || ''
  if (contentType.includes('application/json')) {
    return (await response.json()) as T
  }
  return (await response.text()) as unknown as T
}

export async function getCurrentSupplier(): Promise<SupplierProfile> {
  return apiFetch<SupplierProfile>('/api/supplier/me')
}

export async function updateSupplierProfile(payload: {
  goods: string
  address: string
}): Promise<SupplierProfile> {
  return apiFetch<SupplierProfile>('/api/supplier/me', {
    method: 'PUT',
    body: JSON.stringify(payload),
  })
}

export async function uploadSupplierDoc(
  file: File
): Promise<DocUploadResponse> {
  const formData = new FormData()
  formData.append('file', file)
  return apiFetch<DocUploadResponse>('/api/supplier/docs/upload', {
    method: 'POST',
    body: formData,
  })
}

export async function getRiskQueries(
  supplierId?: number,
  timeoutMs = 300_000
): Promise<QueryResponsePayload> {
  const query =
    supplierId !== undefined ? `?supplierId=${encodeURIComponent(supplierId)}` : ''
  return apiFetch<QueryResponsePayload>(`/api/query${query}`, { timeoutMs })
}

export async function fetchRiskNews(
  supplierId?: number,
  timeoutMs = 300_000
): Promise<NewsDocumentItem[]> {
  const query =
    supplierId !== undefined ? `?supplierId=${encodeURIComponent(supplierId)}` : ''
  return apiFetch<NewsDocumentItem[]>(`/api/async${query}`, { timeoutMs })
}

export async function getRiskAnalysis(
  supplierId?: number,
  timeoutMs = 600_000
): Promise<RiskResponseItem[]> {
  const query =
    supplierId !== undefined ? `?supplierId=${encodeURIComponent(supplierId)}` : ''
  return apiFetch<RiskResponseItem[]>(`/api/risk${query}`, { timeoutMs })
}

export async function simulateCausalSwitch(
  payload: SimulateSwitchRequest
): Promise<SimulateSwitchResponse> {
  return apiFetch<SimulateSwitchResponse>('/api/causal/simulate-switch', {
    method: 'POST',
    body: JSON.stringify(payload),
  })
}
