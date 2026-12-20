import { expect, it, vi } from 'vitest';
import { execFileSync } from 'node:child_process';

it.each([
  [undefined, 'https://rotaract.rotaryzcwest.org'],
  ['', 'https://rotaract.rotaryzcwest.org'],
  [
    'https://preview.example.workers.dev',
    'https://preview.example.workers.dev',
  ],
])(
  'sets the social image origin for OG_IMAGE_ORIGIN=%j',
  (origin, expected) => {
    vi.stubEnv('OG_IMAGE_ORIGIN', origin);
    const output = execFileSync(
      process.execPath,
      [
        '--input-type=module',
        '-e',
        `
      import { loadConfigFromFile } from 'vite';
      const { config } = await loadConfigFromFile(
        { command: 'build', mode: 'production' }, 'vite.config.ts', undefined, 'silent'
      );
      process.stdout.write(config.define['import.meta.env.VITE_OG_IMAGE_ORIGIN']);
    `,
      ],
      { encoding: 'utf8' }
    );
    expect(JSON.parse(output)).toBe(expected);
  }
);
