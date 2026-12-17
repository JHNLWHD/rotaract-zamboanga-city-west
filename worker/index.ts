import { handleContact, type Env } from './contact';

// Only /api/* reaches the Worker first (wrangler.jsonc run_worker_first).
export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    if (new URL(request.url).pathname === '/api/contact')
      return handleContact(request, env);
    return new Response('Not found', {
      status: 404,
      headers: { 'Cache-Control': 'no-store' },
    });
  },
};
