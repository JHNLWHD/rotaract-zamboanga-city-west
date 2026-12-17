// POST /api/contact: Turnstile siteverify, then one Resend email.
// Recipients and sender come only from env, never from the request.

export interface Env {
  ASSETS: { fetch(request: Request): Promise<Response> };
  // Worker secrets
  TURNSTILE_SECRET_KEY: string;
  RESEND_API_KEY: string;
  // Worker vars
  CONTACT_TO_EMAIL: string;
  CONTACT_FROM_EMAIL: string;
  ALLOWED_HOSTNAMES?: string; // comma-separated; checked when set
  // Optional Workers Rate Limiting binding (see wrangler.jsonc)
  CONTACT_LIMITER?: {
    limit(options: { key: string }): Promise<{ success: boolean }>;
  };
}

const SITEVERIFY = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';
const RESEND = 'https://api.resend.com/emails';
const MAX_BODY_BYTES = 32 * 1024;
const MAX_TOKEN = 2048;
const LIMITS = { name: 100, email: 254, subject: 200, message: 5000 };
const EMAIL = /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/;

type Code =
  | 'ok'
  | 'invalid'
  | 'verification'
  | 'retry'
  | 'config'
  | 'limit'
  | 'method'
  | 'type'
  | 'origin'
  | 'size';
const STATUS: Record<Code, number> = {
  ok: 200,
  invalid: 400,
  verification: 400,
  retry: 502,
  config: 500,
  limit: 429,
  method: 405,
  type: 415,
  origin: 403,
  size: 413,
};

function reply(
  request: Request,
  code: Code,
  status = STATUS[code],
  headers: Record<string, string> = {}
) {
  const wantsJson = (request.headers.get('accept') ?? '').includes(
    'application/json'
  );
  const h = new Headers(headers);
  h.set('Cache-Control', 'no-store');
  if (wantsJson) {
    return Response.json(
      code === 'ok' ? { ok: true } : { ok: false, error: code },
      { status, headers: h }
    );
  }
  h.set('Content-Type', 'text/plain; charset=utf-8');
  return new Response(
    code === 'ok' ? 'Message sent.' : 'Message could not be sent.',
    { status, headers: h }
  );
}

// Reads the body, giving up as soon as the cap is crossed (Content-Length may lie or be absent).
async function readCapped(request: Request): Promise<string | null> {
  if (Number(request.headers.get('content-length') ?? 0) > MAX_BODY_BYTES)
    return null;
  if (!request.body) return '';
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_BODY_BYTES) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  const all = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    all.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(all);
}

function parseFields(
  type: string,
  text: string
): Record<string, unknown> | null {
  if (type === 'application/json') {
    try {
      const data = JSON.parse(text);
      return data && typeof data === 'object' && !Array.isArray(data)
        ? data
        : null;
    } catch {
      return null;
    }
  }
  const out: Record<string, unknown> = {};
  for (const [key, value] of new URLSearchParams(text))
    if (!(key in out)) out[key] = value;
  return out;
}

const oneLine = (value: string) => value.replace(/[\r\n]+/g, ' ').trim();

async function sha256Hex(value: string) {
  const digest = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(value)
  );
  return [...new Uint8Array(digest)]
    .map(b => b.toString(16).padStart(2, '0'))
    .join('');
}

export async function handleContact(
  request: Request,
  env: Env,
  fetchImpl: typeof fetch = fetch
): Promise<Response> {
  if (request.method !== 'POST')
    return reply(request, 'method', 405, { Allow: 'POST' });
  if (
    !env.TURNSTILE_SECRET_KEY ||
    !env.RESEND_API_KEY ||
    !env.CONTACT_TO_EMAIL ||
    !env.CONTACT_FROM_EMAIL
  ) {
    console.error('contact: config');
    return reply(request, 'config');
  }
  const origin = request.headers.get('origin');
  if (origin !== null && origin !== new URL(request.url).origin)
    return reply(request, 'origin');
  const type = (request.headers.get('content-type') ?? '')
    .split(';')[0]
    .trim()
    .toLowerCase();
  if (
    type !== 'application/x-www-form-urlencoded' &&
    type !== 'application/json'
  )
    return reply(request, 'type');

  const ip = request.headers.get('cf-connecting-ip') ?? '';
  if (
    env.CONTACT_LIMITER &&
    !(await env.CONTACT_LIMITER.limit({ key: ip || 'unknown' })).success
  ) {
    return reply(request, 'limit');
  }

  const text = await readCapped(request);
  if (text === null) return reply(request, 'size');
  const fields = parseFields(type, text);
  if (!fields) return reply(request, 'invalid');

  // Honeypot: look like a success so bots learn nothing.
  if (fields['bot-field']) return reply(request, 'ok');

  const get = (key: string) =>
    typeof fields[key] === 'string' ? (fields[key] as string).trim() : '';
  const name = get('name');
  const email = get('email');
  const subject = get('subject');
  const message = get('message');
  const token =
    typeof fields['cf-turnstile-response'] === 'string'
      ? fields['cf-turnstile-response']
      : '';
  if (
    !name ||
    name.length > LIMITS.name ||
    email.length > LIMITS.email || // before the regex: it backtracks quadratically on long input
    !EMAIL.test(email) ||
    !subject ||
    subject.length > LIMITS.subject ||
    !message ||
    message.length > LIMITS.message ||
    !token ||
    token.length > MAX_TOKEN
  ) {
    return reply(request, 'invalid');
  }

  let verdict: { success?: boolean; hostname?: string };
  try {
    const verify = await fetchImpl(SITEVERIFY, {
      method: 'POST',
      body: new URLSearchParams({
        secret: env.TURNSTILE_SECRET_KEY,
        response: token,
        remoteip: ip,
      }),
      signal: AbortSignal.timeout(8000),
    });
    if (!verify.ok) throw new Error(String(verify.status));
    verdict = (await verify.json()) as typeof verdict;
  } catch {
    console.error('contact: siteverify unavailable');
    return reply(request, 'retry', 503);
  }
  const allowed = (env.ALLOWED_HOSTNAMES ?? '')
    .split(',')
    .map(h => h.trim().toLowerCase())
    .filter(Boolean);
  if (
    !verdict.success ||
    (allowed.length > 0 &&
      !allowed.includes(String(verdict.hostname).toLowerCase()))
  ) {
    return reply(request, 'verification');
  }

  try {
    const sent = await fetchImpl(RESEND, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${env.RESEND_API_KEY}`,
        'Content-Type': 'application/json',
        'Idempotency-Key': await sha256Hex(token),
      },
      body: JSON.stringify({
        from: env.CONTACT_FROM_EMAIL,
        to: [env.CONTACT_TO_EMAIL],
        reply_to: email,
        subject: `[Rotaract website] ${oneLine(subject)}`,
        text: `From: ${oneLine(name)} <${email}>\n\n${message}`,
      }),
      signal: AbortSignal.timeout(10000),
    });
    if (!sent.ok) throw new Error(String(sent.status));
  } catch (error) {
    console.error(
      'contact: resend failed',
      error instanceof Error && /^\d+$/.test(error.message)
        ? error.message
        : 'network'
    );
    return reply(request, 'retry');
  }
  return reply(request, 'ok');
}
