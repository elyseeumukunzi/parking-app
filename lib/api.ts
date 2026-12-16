import axios from 'axios';
import CONFIG from './config';

export class ApiError extends Error {
  status: number;
  constructor(message: string, status = 0) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
  }
}

let token: string | null = null;
let onUnauthorized: () => void = () => {};

export const setAuthToken = (t: string | null) => { token = t; };
export const setOnUnauthorized = (fn: () => void) => { onUnauthorized = fn; };

export async function api<T>(endpoint: string, body: object = {}, opts: { timeoutMs?: number } = {}): Promise<T> {
  let res;
  try {
    res = await axios.post(CONFIG.API_BASE_URL + endpoint, body, {
      headers: token ? { Authorization: `Bearer ${token}` } : undefined,
      timeout: opts.timeoutMs ?? 20000,
      validateStatus: () => true,
    });
  } catch {
    throw new ApiError('Network error');
  }
  const json = res.data;
  if (res.status === 401) onUnauthorized();
  if (json && json.success === true && res.status < 400) return json.data as T;
  throw new ApiError(json?.error || `Request failed (${res.status})`, res.status);
}
