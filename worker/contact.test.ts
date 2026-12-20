// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { handleContact, type Env } from './contact';

const SITEVERIFY = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';
const RESEND = 'https://api.resend.com/emails';
// sha256('tok-123'), computed independently with `shasum -a 256`.
const TOKEN_HASH =
  'c8963414bf6c4c869eeac5f8a057c3dc574d422f1b108397b66f67bab3d2f981';

const env: Env = {
  ASSETS: { fetch: vi.fn() },
  TURNSTILE_SECRET_KEY: 'turnstile-secret-value',
  RESEND_API_KEY: 're_secret_api_key',
  CONTACT_TO_EMAIL: 'club@recipient.test',
  CONTACT_FROM_EMAIL: 'site@sender.test',
};

const goodFields = {
  name: 'Jamie Cruz',
  email: 'jamie@example.com',
  subject: 'Record correction',
  message: 'Please review this record.',
  'cf-turnstile-response': 'tok-123',
};

type Upstream = {
  verify?: unknown;
  resend?: Response | Error;
};

function upstream({ verify, resend }: Upstream = {}) {
  return vi.fn(async (url: string | URL | Request, _init?: RequestInit) => {
    const target = String(url);
    if (target === SITEVERIFY)
      return Response.json(
        verify ?? { success: true, hostname: 'rotaract.test' }
      );
    if (target === RESEND) {
      if (resend instanceof Error) throw resend;
      return resend ?? Response.json({ id: 'email-1' });
    }
    throw new Error(`unexpected upstream ${target}`);
  });
}

function post(
  fields: Record<string, string> = goodFields,
  init: {
    headers?: Record<string, string>;
    json?: boolean;
    body?: string;
    method?: string;
  } = {}
) {
  const json = init.json ?? false;
  return new Request('https://rotaract.test/api/contact', {
    method: init.method ?? 'POST',
    headers: {
      'content-type': json
        ? 'application/json'
        : 'application/x-www-form-urlencoded',
      origin: 'https://rotaract.test',
      'cf-connecting-ip': '203.0.113.9',
      accept: 'application/json',
      ...init.headers,
    },
    body:
      init.body ??
      (json ? JSON.stringify(fields) : new URLSearchParams(fields).toString()),
  });
}

async function run(
  request: Request,
  fetchMock = upstream(),
  testEnv: Env = env
) {
  const response = await handleContact(request, testEnv, fetchMock);
  return { response, fetchMock, text: await response.clone().text() };
}

function resendCall(fetchMock: ReturnType<typeof upstream>) {
  const call = fetchMock.mock.calls.find(([url]) => String(url) === RESEND);
  expect(call).toBeDefined();
  const init = call![1] as unknown as RequestInit;
  return {
    headers: new Headers(init.headers),
    body: JSON.parse(String(init.body)),
  };
}

describe('request gating', () => {
  it('rejects non-POST methods with 405 and Allow: POST', async () => {
    const { response, fetchMock } = await run(
      new Request('https://rotaract.test/api/contact', { method: 'GET' })
    );
    expect(response.status).toBe(405);
    expect(response.headers.get('allow')).toBe('POST');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each(['text/plain', 'multipart/form-data; boundary=x', ''])(
    'rejects content-type %j with 415',
    async type => {
      const { response, fetchMock } = await run(
        post(goodFields, { headers: { 'content-type': type }, body: 'x=1' })
      );
      expect(response.status).toBe(415);
      expect(fetchMock).not.toHaveBeenCalled();
    }
  );

  it('rejects a cross-origin Origin with 403', async () => {
    const { response, fetchMock } = await run(
      post(goodFields, { headers: { origin: 'https://evil.test' } })
    );
    expect(response.status).toBe(403);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('accepts a request with no Origin header', async () => {
    const request = post(goodFields);
    request.headers.delete('origin');
    expect((await run(request)).response.status).toBe(200);
  });

  it('accepts JSON bodies as well as urlencoded forms', async () => {
    const { response } = await run(post(goodFields, { json: true }));
    expect(response.status).toBe(200);
  });

  it('rejects an oversized body while streaming, without a Content-Length', async () => {
    const chunk = new TextEncoder().encode('a'.repeat(4096));
    let sent = 0;
    const body = new ReadableStream({
      pull(controller) {
        if (sent++ >= 64) return controller.close(); // 256 KiB
        controller.enqueue(chunk);
      },
    });
    const request = new Request('https://rotaract.test/api/contact', {
      method: 'POST',
      headers: {
        'content-type': 'application/x-www-form-urlencoded',
        origin: 'https://rotaract.test',
      },
      body,
      duplex: 'half',
    } as RequestInit);
    expect(request.headers.get('content-length')).toBeNull();
    const { response, fetchMock } = await run(request);
    expect(response.status).toBe(413);
    expect(sent).toBeLessThan(64); // stopped reading early
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('rejects an oversized declared Content-Length with 413', async () => {
    const { response, fetchMock } = await run(
      post(goodFields, { headers: { 'content-length': '999999' } })
    );
    expect(response.status).toBe(413);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('sends no CORS headers and always sets Cache-Control: no-store', async () => {
    for (const request of [
      post(),
      post(goodFields, { headers: { origin: 'https://evil.test' } }),
      new Request('https://rotaract.test/api/contact'),
    ]) {
      const { response } = await run(request);
      expect(response.headers.get('cache-control')).toBe('no-store');
      expect(
        [...response.headers.keys()].filter(k =>
          k.startsWith('access-control-')
        )
      ).toEqual([]);
    }
  });
});

describe('field validation', () => {
  it.each([
    ['name', 'n'.repeat(101)],
    ['email', 'a'.repeat(250) + '@example.com'],
    ['subject', 's'.repeat(201)],
    ['message', 'm'.repeat(5001)],
    ['name', ''],
    ['message', '   '],
    ['email', 'not-an-email'],
    ['email', 'jamie@example.com\r\nBcc: evil@example.com'],
    ['email', 'two@example.com, other@example.com'],
    ['cf-turnstile-response', ''],
    ['cf-turnstile-response', 't'.repeat(2049)],
  ])('rejects %s = %j with 400 and no upstream call', async (field, value) => {
    const { response, fetchMock } = await run(
      post({ ...goodFields, [field]: value })
    );
    expect(response.status).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('rejects an overlong pathological email quickly, before any upstream call', async () => {
    const email = 'a@' + '.'.repeat(30000) + ',';
    const started = performance.now();
    const { response, fetchMock } = await run(post({ ...goodFields, email }));
    expect(performance.now() - started).toBeLessThan(100);
    expect(response.status).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('accepts an email of exactly 254 chars and rejects 255', async () => {
    const ofLength = (n: number) =>
      'a'.repeat(n - '@example.com'.length) + '@example.com';
    const ok = await run(post({ ...goodFields, email: ofLength(254) }));
    expect(ok.response.status).toBe(200);
    const bad = await run(post({ ...goodFields, email: ofLength(255) }));
    expect(bad.response.status).toBe(400);
    expect(bad.fetchMock).not.toHaveBeenCalled();
  });

  it('rejects a missing token with 400', async () => {
    const { 'cf-turnstile-response': _omit, ...noToken } = goodFields;
    const { response, fetchMock } = await run(post(noToken));
    expect(response.status).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('accepts a 2048-char token', async () => {
    const { response } = await run(
      post({ ...goodFields, 'cf-turnstile-response': 't'.repeat(2048) })
    );
    expect(response.status).toBe(200);
  });

  it('silently accepts and drops honeypot submissions', async () => {
    const { response, fetchMock, text } = await run(
      post({ ...goodFields, 'bot-field': 'gotcha' })
    );
    expect(response.status).toBe(200);
    expect(JSON.parse(text)).toEqual({ ok: true });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('Turnstile verification', () => {
  it('posts secret, response and the CF-Connecting-IP to siteverify', async () => {
    const { fetchMock } = await run(post());
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(SITEVERIFY);
    expect(init.method).toBe('POST');
    const sent = new URLSearchParams(String(init.body));
    expect(Object.fromEntries(sent)).toEqual({
      secret: 'turnstile-secret-value',
      response: 'tok-123',
      remoteip: '203.0.113.9',
    });
  });

  it.each([['invalid-input-response'], ['timeout-or-duplicate']])(
    'rejects a failed verification (%s) and sends no email',
    async code => {
      const fetchMock = upstream({
        verify: { success: false, 'error-codes': [code] },
      });
      const { response, text } = await run(post(), fetchMock);
      expect(response.status).toBe(400);
      expect(JSON.parse(text)).toEqual({ ok: false, error: 'verification' });
      expect(fetchMock.mock.calls.map(c => String(c[0]))).toEqual([SITEVERIFY]);
    }
  );

  it('returns a retryable error when siteverify itself is unreachable', async () => {
    const fetchMock = vi.fn().mockRejectedValue(new Error('network down'));
    const { response, text } = await run(post(), fetchMock);
    expect(response.status).toBe(503);
    expect(JSON.parse(text)).toEqual({ ok: false, error: 'retry' });
  });

  it('bounds siteverify with a timeout and maps a timeout to a retryable error', async () => {
    const timeout = new DOMException(
      'signal timed out for tok-123',
      'TimeoutError'
    );
    const fetchMock = vi.fn().mockRejectedValue(timeout);
    const { response, text } = await run(post(), fetchMock);
    const [, init] = fetchMock.mock.calls[0];
    expect(init.signal).toBeInstanceOf(AbortSignal);
    expect(init.signal.aborted).toBe(false);
    expect(response.status).toBe(503);
    expect(JSON.parse(text)).toEqual({ ok: false, error: 'retry' });
    expect(text).not.toContain('tok-123');
  });

  it('enforces ALLOWED_HOSTNAMES against the returned hostname when set', async () => {
    const strict = {
      ...env,
      ALLOWED_HOSTNAMES: 'rotaract.example, www.example',
    };
    const wrong = await run(post(), upstream(), strict);
    expect(wrong.response.status).toBe(400);
    const right = await run(
      post(),
      upstream({ verify: { success: true, hostname: 'www.example' } }),
      strict
    );
    expect(right.response.status).toBe(200);
  });

  it('skips the hostname check when ALLOWED_HOSTNAMES is unset', async () => {
    const { response } = await run(
      post(),
      upstream({ verify: { success: true, hostname: 'anything.test' } })
    );
    expect(response.status).toBe(200);
  });
});

describe('email delivery', () => {
  it('sends one Resend email with env-only recipients and an idempotency key', async () => {
    const { response, fetchMock, text } = await run(post());
    expect(response.status).toBe(200);
    expect(JSON.parse(text)).toEqual({ ok: true });
    const { headers, body } = resendCall(fetchMock);
    expect(headers.get('authorization')).toBe('Bearer re_secret_api_key');
    expect(headers.get('content-type')).toBe('application/json');
    expect(headers.get('idempotency-key')).toBe(TOKEN_HASH);
    expect(body.from).toBe('site@sender.test');
    expect(body.to).toEqual(['club@recipient.test']);
    expect(body.reply_to).toBe('jamie@example.com');
    expect(body.subject).toBe('[Rotaract website] Record correction');
    expect(body.text).toContain('Please review this record.');
    expect(body.text).toContain('Jamie Cruz');
  });

  it('never lets the request choose recipients or sender', async () => {
    const { fetchMock } = await run(
      post({
        ...goodFields,
        to: 'evil@example.com',
        from: 'evil@example.com',
        cc: 'evil@example.com',
        bcc: 'evil@example.com',
        reply_to: 'evil@example.com',
        replyTo: 'evil@example.com',
        CONTACT_TO_EMAIL: 'evil@example.com',
      })
    );
    const { body } = resendCall(fetchMock);
    expect(Object.keys(body).sort()).toEqual(
      ['from', 'reply_to', 'subject', 'text', 'to'].sort()
    );
    expect(body.to).toEqual(['club@recipient.test']);
    expect(body.from).toBe('site@sender.test');
    expect(body.reply_to).toBe('jamie@example.com');
    expect(JSON.stringify(body)).not.toContain('evil@example.com');
  });

  it('strips CR/LF from the subject and name', async () => {
    const { fetchMock } = await run(
      post({
        ...goodFields,
        subject: 'Hello\r\nBcc: evil@example.com',
        name: 'Jamie\nCruz\rX',
      })
    );
    const { body } = resendCall(fetchMock);
    expect(body.subject).not.toMatch(/[\r\n]/);
    expect(body.subject).toContain('Hello');
    expect(body.text.split('\n')[0]).not.toContain('\r');
    expect(body.text).not.toContain('Jamie\nCruz');
  });

  it('answers a retryable 502 and leaks nothing when Resend fails', async () => {
    const fetchMock = upstream({
      resend: new Response(
        JSON.stringify({ message: 'API key re_secret_api_key is invalid' }),
        { status: 401 }
      ),
    });
    const { response, text } = await run(post(), fetchMock);
    expect(response.status).toBe(502);
    expect(JSON.parse(text)).toEqual({ ok: false, error: 'retry' });
    for (const secret of [
      're_secret_api_key',
      'turnstile-secret-value',
      'club@recipient.test',
      'invalid',
    ])
      expect(text).not.toContain(secret);
  });

  it('answers a retryable 502 when the Resend request throws', async () => {
    const { response, text } = await run(
      post(),
      upstream({ resend: new Error('socket hang up for jamie@example.com') })
    );
    expect(response.status).toBe(502);
    expect(text).not.toContain('socket');
    expect(text).not.toContain('jamie');
  });

  it('bounds the Resend call with a timeout and maps a timeout to a retryable 502', async () => {
    const fetchMock = upstream({
      resend: new DOMException(
        'timed out for jamie@example.com',
        'TimeoutError'
      ),
    });
    const { response, text } = await run(post(), fetchMock);
    const resendCall = fetchMock.mock.calls.find(
      ([url]) => String(url) === RESEND
    );
    expect(resendCall?.[1]?.signal).toBeInstanceOf(AbortSignal);
    expect(response.status).toBe(502);
    expect(JSON.parse(text)).toEqual({ ok: false, error: 'retry' });
    expect(text).not.toContain('jamie');
  });

  it('logs no email, message or IP', async () => {
    const spies = (['log', 'info', 'warn', 'error'] as const).map(m =>
      vi.spyOn(console, m).mockImplementation(() => undefined)
    );
    await run(post(), upstream({ resend: new Response('x', { status: 500 }) }));
    await run(post(), upstream({ verify: { success: false } }));
    const logged = JSON.stringify(spies.flatMap(s => s.mock.calls));
    for (const pii of [
      'jamie@example.com',
      'Please review',
      '203.0.113.9',
      're_secret_api_key',
    ])
      expect(logged).not.toContain(pii);
  });
});

describe('response format and configuration', () => {
  it('returns plain text instead of JSON when JSON is not requested', async () => {
    const request = post();
    request.headers.delete('accept');
    const { response, text } = await run(request);
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toMatch(/^text\/plain/);
    expect(text).not.toContain('{');
  });

  it.each([
    'TURNSTILE_SECRET_KEY',
    'RESEND_API_KEY',
    'CONTACT_TO_EMAIL',
    'CONTACT_FROM_EMAIL',
  ] as const)(
    'answers 500 with no upstream call when %s is unset',
    async key => {
      const { response, fetchMock, text } = await run(post(), upstream(), {
        ...env,
        [key]: '',
      });
      expect(response.status).toBe(500);
      expect(JSON.parse(text)).toEqual({ ok: false, error: 'config' });
      expect(fetchMock).not.toHaveBeenCalled();
    }
  );

  it('rate limits per client IP when a limiter is bound', async () => {
    const limit = vi.fn().mockResolvedValue({ success: false });
    const { response, fetchMock } = await run(post(), upstream(), {
      ...env,
      CONTACT_LIMITER: { limit },
    });
    expect(limit).toHaveBeenCalledWith({ key: '203.0.113.9' });
    expect(response.status).toBe(429);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
