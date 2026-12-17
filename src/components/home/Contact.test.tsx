import { StrictMode } from 'react';
import {
  act,
  render as rtlRender,
  screen,
  waitFor,
} from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderRoute } from '../../test/render';
import Contact from './Contact';

const completeForm = async (
  user: ReturnType<typeof import('@testing-library/user-event').default.setup>
) => {
  await user.type(screen.getByLabelText('Full name'), 'Jamie Cruz');
  await user.type(screen.getByLabelText('Email address'), 'jamie@example.com');
  await user.type(screen.getByLabelText('Subject'), 'Record correction');
  await user.type(
    screen.getByLabelText('Message'),
    'Please review this record.'
  );
};

// Stands in for the hidden input Turnstile adds to the form once solved.
const addToken = (container: HTMLElement, value = 'widget-token') => {
  const token = document.createElement('input');
  token.type = 'hidden';
  token.name = 'cf-turnstile-response';
  token.value = value;
  container.querySelector('form')?.append(token);
};

const SCRIPT = 'https://challenges.cloudflare.com/turnstile/v0/api.js';

describe('Contact', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn());
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    document.head.querySelectorAll('script').forEach(node => node.remove());
    vi.stubGlobal('turnstile', undefined);
  });

  it('submits JSON to /api/contact, confirms success, and clears fields', async () => {
    vi.mocked(fetch).mockResolvedValue(new Response(null, { status: 200 }));
    const { user, container } = renderRoute(<Contact />);
    addToken(container);
    await completeForm(user);
    let dismissToast = () => undefined;
    const setTimeout = window.setTimeout.bind(window);
    vi.spyOn(window, 'setTimeout').mockImplementation(
      (handler: TimerHandler, timeout?: number, ...args: unknown[]) => {
        if (timeout === 5000) {
          dismissToast = handler as () => void;
          return 1;
        }
        return setTimeout(handler, timeout, ...args);
      }
    );

    await user.click(screen.getByRole('button', { name: 'Send message' }));

    await waitFor(() =>
      expect(screen.getByRole('status')).toHaveTextContent('Message sent')
    );
    expect(fetch).toHaveBeenCalledWith(
      '/api/contact',
      expect.objectContaining({
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
      })
    );
    const [, init] = vi.mocked(fetch).mock.calls[0];
    expect(JSON.parse(String(init?.body))).toEqual({
      name: 'Jamie Cruz',
      email: 'jamie@example.com',
      subject: 'Record correction',
      message: 'Please review this record.',
      'bot-field': '',
      'cf-turnstile-response': 'widget-token',
    });
    expect(screen.getByLabelText('Full name')).toHaveValue('');

    act(() => dismissToast());
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });

  it('offers the club email when submission fails', async () => {
    vi.mocked(fetch).mockResolvedValue(new Response(null, { status: 500 }));
    const { user, container } = renderRoute(<Contact />);
    addToken(container);
    await completeForm(user);

    await user.click(screen.getByRole('button', { name: 'Send message' }));

    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent(
        'Message could not be sent'
      )
    );
    expect(
      screen.getByRole('link', { name: 'raczambowest1@gmail.com' })
    ).toHaveAttribute('href', 'mailto:raczambowest1@gmail.com');
    await user.click(
      screen.getByRole('button', { name: 'Close notification' })
    );
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('sends the Turnstile token and resets that widget after every attempt', async () => {
    vi.stubEnv('VITE_TURNSTILE_SITE_KEY', 'site-key');
    const reset = vi.fn();
    vi.stubGlobal('turnstile', {
      render: vi.fn(() => 'widget-1'),
      reset,
      remove: vi.fn(),
    });
    vi.mocked(fetch).mockResolvedValue(new Response(null, { status: 502 }));
    const { user, container } = renderRoute(<Contact />);
    addToken(container);
    await completeForm(user);

    await user.click(screen.getByRole('button', { name: 'Send message' }));

    await waitFor(() => expect(screen.getByRole('alert')).toBeInTheDocument());
    const [, init] = vi.mocked(fetch).mock.calls[0];
    expect(JSON.parse(String(init?.body))['cf-turnstile-response']).toBe(
      'widget-token'
    );
    expect(reset).toHaveBeenCalledTimes(1);
    expect(reset).toHaveBeenCalledWith('widget-1');
  });

  it('does not submit without a Turnstile token and asks for the check', async () => {
    vi.stubEnv('VITE_TURNSTILE_SITE_KEY', 'site-key');
    vi.stubGlobal('turnstile', {
      render: vi.fn(() => 'widget-1'),
      reset: vi.fn(),
      remove: vi.fn(),
    });
    const { user } = renderRoute(<Contact />);
    await completeForm(user);

    await user.click(screen.getByRole('button', { name: 'Send message' }));

    expect(fetch).not.toHaveBeenCalled();
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Please complete the verification check'
    );
    expect(screen.getByLabelText('Full name')).toHaveValue('Jamie Cruz');
    expect(screen.getByRole('button', { name: 'Send message' })).toBeEnabled();
  });

  it('reports a missing site key in production without crashing or blocking the form', async () => {
    vi.stubEnv('VITE_TURNSTILE_SITE_KEY', '');
    const { user } = renderRoute(<Contact />);
    expect(console.error).toHaveBeenCalledTimes(1);
    expect(console.error).toHaveBeenCalledWith(
      expect.stringContaining('VITE_TURNSTILE_SITE_KEY')
    );
    await completeForm(user);

    await user.click(screen.getByRole('button', { name: 'Send message' }));

    expect(fetch).not.toHaveBeenCalled();
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Please complete the verification check'
    );
  });

  describe('Turnstile widget', () => {
    it('loads nothing without a public site key', () => {
      vi.stubEnv('VITE_TURNSTILE_SITE_KEY', '');
      renderRoute(<Contact />);
      expect(document.head.querySelector('script')).toBeNull();
    });

    it('loads the explicit-render script once and renders the widget when it loads', () => {
      vi.stubEnv('VITE_TURNSTILE_SITE_KEY', 'site-key');
      const first = renderRoute(<Contact />);
      const script = document.head.querySelector('script');
      expect(script?.getAttribute('src')).toBe(`${SCRIPT}?render=explicit`);
      first.unmount();

      renderRoute(<Contact />); // reuses the in-flight script
      expect(document.head.querySelectorAll('script')).toHaveLength(1);
      const render = vi.fn();
      vi.stubGlobal('turnstile', { render, reset: vi.fn(), remove: vi.fn() });
      script?.dispatchEvent(new Event('load'));
      expect(render).toHaveBeenCalledTimes(1);
      expect(render).toHaveBeenCalledWith(expect.any(HTMLElement), {
        sitekey: 'site-key',
      });
    });

    it('removes the widget on unmount and ignores a late script load', () => {
      vi.stubEnv('VITE_TURNSTILE_SITE_KEY', 'site-key');
      const first = renderRoute(<Contact />);
      const script = document.head.querySelector('script');
      const render = vi.fn(() => 'widget-1');
      const remove = vi.fn();
      vi.stubGlobal('turnstile', { render, reset: vi.fn(), remove });
      script?.dispatchEvent(new Event('load'));
      expect(render).toHaveBeenCalledTimes(1);
      script?.dispatchEvent(new Event('load')); // a repeat load never double-renders
      expect(render).toHaveBeenCalledTimes(1);

      first.unmount();
      expect(remove).toHaveBeenCalledWith('widget-1');
      script?.dispatchEvent(new Event('load'));
      expect(render).toHaveBeenCalledTimes(1);
    });

    it('keeps one widget per container under StrictMode double effects', () => {
      vi.stubEnv('VITE_TURNSTILE_SITE_KEY', 'site-key');
      let next = 0;
      const render = vi.fn(() => `widget-${++next}`);
      const remove = vi.fn();
      vi.stubGlobal('turnstile', { render, reset: vi.fn(), remove });
      rtlRender(
        <StrictMode>
          <Contact />
        </StrictMode>
      );
      expect(render.mock.calls.length - remove.mock.calls.length).toBe(1);
    });

    it('renders immediately when the script is already loaded', () => {
      vi.stubEnv('VITE_TURNSTILE_SITE_KEY', 'site-key');
      const render = vi.fn();
      vi.stubGlobal('turnstile', { render, reset: vi.fn(), remove: vi.fn() });
      renderRoute(<Contact />);
      expect(render).toHaveBeenCalledTimes(1);
      expect(document.head.querySelector('script')).toBeNull();
    });
  });
});
