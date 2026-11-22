// A small fake of Google Drive, ClickUp, Slack and SMTP that keeps state, so onboarding tests can count
// what really got created (one folder, one list, one channel) across failures and retries.
import { generateKeyPairSync } from 'node:crypto';
import type { FetchLike } from '../src/connections/types.js';
import type { MailTransport } from '../src/outputs/email.js';

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

export interface World {
  fetch: FetchLike;
  mail: () => MailTransport;
  folders: { id: string; name: string; parent: string }[];
  lists: { id: string; name: string; space: string }[];
  tasks: Map<string, { name: string; due_date: number }[]>;
  channels: { id: string; name: string; members: string[]; pinned: string[] }[];
  posts: { channel: string; text: string; blocks?: unknown }[];
  mails: { to: string; subject: string; text: string; replyTo?: string; from: string }[];
  slackUsers: Record<string, string>;
  /** Make the next N calls matching a URL part fail with a 500. */
  failNext: (urlPart: string, times: number) => void;
  calls: string[];
  keyFile: string;
}

export function makeWorld(): World {
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048, privateKeyEncoding: { type: 'pkcs8', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } });
  const keyFile = JSON.stringify({ type: 'service_account', client_email: 'agency@proj.iam.gserviceaccount.com', private_key: privateKey });
  let n = 0;
  const id = (p: string) => `${p}${++n}`;
  const failures: { part: string; left: number }[] = [];

  const w: World = {
    folders: [], lists: [], tasks: new Map(), channels: [], posts: [], mails: [], calls: [], keyFile,
    slackUsers: { 'maya@agency.test': 'U_MAYA', 'karim@agency.test': 'U_KARIM' },
    failNext: (part, times) => failures.push({ part, left: times }),
    mail: () => ({
      verify: async () => true,
      sendMail: async (m) => {
        w.mails.push({ to: m.to, subject: m.subject, text: m.text, from: m.from, ...(m.replyTo ? { replyTo: m.replyTo } : {}) });
        return {};
      },
    }),
    fetch: async (url, init) => {
      w.calls.push(url);
      const f = failures.find((x) => x.left > 0 && url.includes(x.part));
      if (f) {
        f.left--;
        return new Response('upstream error', { status: 500 });
      }
      const u = new URL(url);
      const body = init?.body && typeof init.body === 'string' && init.body.startsWith('{') ? JSON.parse(init.body) : {};

      // Google
      if (u.host === 'oauth2.googleapis.com') return json({ access_token: 'g-token' });
      if (u.host === 'www.googleapis.com') {
        if (u.pathname.startsWith('/drive/v3/drives/')) return json({ id: u.pathname.split('/').pop(), name: 'Clients' });
        if (u.pathname === '/drive/v3/files' && init?.method === 'POST') {
          const folder = { id: id('fld'), name: body.name, parent: body.parents[0] };
          w.folders.push(folder);
          return json({ id: folder.id });
        }
        if (u.pathname === '/drive/v3/files') {
          const q = u.searchParams.get('q')!;
          const name = /name = '((?:[^'\\]|\\.)*)'/.exec(q)![1]!.replace(/\\'/g, "'").replace(/\\\\/g, '\\');
          const parent = /'([^']+)' in parents/.exec(q)![1]!;
          return json({ files: w.folders.filter((x) => x.name === name && x.parent === parent).map((x) => ({ id: x.id, name: x.name })) });
        }
        if (init?.method === 'DELETE') {
          const fid = u.pathname.split('/').pop();
          w.folders = w.folders.filter((x) => x.id !== fid);
          return new Response(null, { status: 204 });
        }
      }

      // ClickUp
      if (u.host === 'api.clickup.com') {
        const p = u.pathname.replace('/api/v2', '');
        if ((init?.headers as Record<string, string>)?.Authorization !== 'pk_test_token') return json({ err: 'Token invalid', ECODE: 'OAUTH_025' }, 401);
        if (p === '/team') return json({ teams: [{ id: 'T1', name: 'Harbor' }] });
        if (p === '/team/T1/space') return json({ spaces: [{ id: 'S1', name: 'Clients' }] });
        const spaceList = /^\/space\/(\w+)\/list$/.exec(p);
        if (spaceList && init?.method === 'POST') {
          const list = { id: id('lst'), name: body.name, space: spaceList[1]! };
          w.lists.push(list);
          w.tasks.set(list.id, []);
          return json({ id: list.id });
        }
        if (spaceList) return json({ lists: w.lists.filter((l) => l.space === spaceList[1]).map((l) => ({ id: l.id, name: l.name })) });
        const taskPath = /^\/list\/(\w+)\/task$/.exec(p);
        if (taskPath && init?.method === 'POST') {
          w.tasks.get(taskPath[1]!)!.push({ name: body.name, due_date: body.due_date });
          return json({ id: id('tsk') });
        }
        if (taskPath) return json({ tasks: w.tasks.get(taskPath[1]!) ?? [] });
      }

      // Slack
      if (u.host === 'slack.com') {
        const method = u.pathname.replace('/api/', '');
        if (method === 'conversations.create') {
          if (w.channels.some((c) => c.name === body.name)) return json({ ok: false, error: 'name_taken' });
          const ch = { id: id('C'), name: body.name, members: [], pinned: [] as string[] };
          w.channels.push(ch);
          return json({ ok: true, channel: { id: ch.id, name: ch.name } });
        }
        if (method.startsWith('users.lookupByEmail')) {
          const email = u.searchParams.get('email')!;
          return w.slackUsers[email] ? json({ ok: true, user: { id: w.slackUsers[email] } }) : json({ ok: false, error: 'users_not_found' });
        }
        if (method === 'conversations.invite') {
          const ch = w.channels.find((c) => c.id === body.channel)!;
          for (const m of String(body.users).split(',')) if (!ch.members.includes(m)) ch.members.push(m);
          return json({ ok: true });
        }
        if (method === 'chat.postMessage') {
          w.posts.push({ channel: body.channel, text: body.text, blocks: body.blocks });
          return json({ ok: true, ts: `${w.posts.length}.0001` });
        }
        if (method === 'pins.add') {
          w.channels.find((c) => c.id === body.channel)?.pinned.push(body.timestamp);
          return json({ ok: true });
        }
      }
      throw new Error(`unexpected request ${init?.method ?? 'GET'} ${url}`);
    },
  };
  return w;
}
