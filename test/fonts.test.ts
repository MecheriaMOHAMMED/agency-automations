import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/web/app.js';
import { FONT_FILES } from '../src/web/fonts.js';
import type { PostgresStore } from '../src/store/postgres.js';
import { closeStore, emptyStore } from './runner-helpers.js';

let store: PostgresStore;
beforeEach(async () => { store = await emptyStore(); });
afterEach(async () => { await closeStore(store); });

const app = () => createApp({ db: store.db, bootProblem: null, now: () => new Date('2026-11-25T07:00:00Z'), appSecret: 'test-app-secret-0123456789abcdef' });

describe('bundled fonts', () => {
  it('serves both font files from the app itself, cached, without signing in', async () => {
    for (const f of FONT_FILES) {
      const res = await app().request(`/fonts/${f}`);
      expect(res.status).toBe(200);
      expect(res.headers.get('content-type')).toBe('font/woff2');
      expect(res.headers.get('cache-control')).toContain('immutable');
      expect(new TextDecoder().decode((await res.arrayBuffer()).slice(0, 4))).toBe('wOF2');
    }
  });

  it('serves nothing else from the fonts path', async () => {
    expect((await app().request('/fonts/OFL-Archivo.txt')).status).toBe(404);
    expect((await app().request('/fonts/..%2Fstyles.ts')).status).toBe(404);
  });

  it('pages reference only the app itself: no outside fonts, styles or scripts', async () => {
    const html = await (await app().request('/setup/owner')).text();
    expect(html).toContain('/fonts/archivo.woff2');
    expect(html).not.toMatch(/(src|href)=["']?https?:\/\//);
    expect(html).not.toMatch(/url\(\s*["']?https?:/);
  });
});
