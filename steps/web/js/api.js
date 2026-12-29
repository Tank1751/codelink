// Talks to the server and remembers who this phone belongs to.
const KEY = 'stepoff.me';
const LAST = 'stepoff.last';

const read = (k) => { try { return localStorage.getItem(k); } catch { return null; } };
const write = (k, v) => { try { v === null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch { /* storage is blocked or full */ } };

export const token = () => read(KEY);
export function setToken(t) {
  if (t !== token()) write(LAST, null);
  write(KEY, t);
}

export const lastState = () => { try { return JSON.parse(read(LAST)); } catch { return null; } };
export const keepState = (s) => write(LAST, JSON.stringify(s));

export class ApiError extends Error {
  constructor(message, status) { super(message); this.status = status; }
}

export async function call(path, body, as = token()) {
  let r;
  try {
    r = await fetch('/api/' + path, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { ...(as ? { authorization: `Bearer ${as}` } : {}), ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(15000),
    });
  } catch {
    throw new ApiError("Can't reach Stepoff. Check your connection.", 0);
  }
  const data = await r.json().catch(() => null);
  if (!r.ok || !data) throw new ApiError(data?.error || 'Something went wrong. Please try again.', r.ok ? 500 : r.status);
  return data;
}
