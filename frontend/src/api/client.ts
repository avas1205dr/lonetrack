export class ApiError extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

// В вебе работает прокси /api. В мобильном приложении задай VITE_API_URL (например https://api.example.com)
export const API_BASE: string = import.meta.env.VITE_API_URL ?? '/api'
export const streamUrl = (trackId: number, version?: string) => `${API_BASE}/tracks/${trackId}/stream${version ? `?load=${encodeURIComponent(version)}` : ''}`

export async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${API_BASE}${path}`, {
    ...init,
    headers: { 'Content-Type': 'application/json', ...init?.headers },
  })
  if (!res.ok) {
    const body = await res.json().catch(() => null)
    throw new ApiError(res.status, typeof body?.detail === 'string' ? body.detail : res.statusText)
  }
  return res.json() as Promise<T>
}
