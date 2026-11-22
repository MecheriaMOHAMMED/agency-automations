// Onboarding templates: folders, tasks (with days after the start date) and access checklist items,
// per service, stored in the app so nobody hunts for template ids in Drive or ClickUp.
import type { Db } from '../store/db.js';

export interface TaskTemplate { name: string; offsetDays: number }
export interface ChecklistItem { item: string; howTo: string }
export interface ServiceTemplate {
  service: string;
  folders: string[];
  tasks: TaskTemplate[];
  checklist: ChecklistItem[];
}

/** Applies to every client, whatever services they buy. */
export const BASE = 'Every client';

export const DEFAULT_TEMPLATES: ServiceTemplate[] = [
  {
    service: BASE,
    folders: ['Contracts', 'Reports', 'Assets', 'Meeting notes'],
    tasks: [
      { name: 'Kickoff call', offsetDays: 2 },
      { name: 'Confirm goals and KPIs', offsetDays: 3 },
      { name: 'Collect brand assets', offsetDays: 5 },
      { name: 'First weekly report', offsetDays: 14 },
    ],
    checklist: [],
  },
  {
    service: 'Meta Ads',
    folders: ['Ads/Meta'],
    tasks: [
      { name: 'Audit Meta ad account', offsetDays: 3 },
      { name: 'Install or check the Meta pixel', offsetDays: 4 },
      { name: 'Launch first Meta campaigns', offsetDays: 10 },
    ],
    checklist: [
      { item: 'Add our agency as a partner in Meta Business Manager', howTo: 'Business settings, then Partners, then Add, then Give a partner access to your assets.' },
      { item: 'Give access to the ad account and the Facebook page', howTo: 'In the same partner screen, tick the ad account and page with full control.' },
    ],
  },
  {
    service: 'Google Ads',
    folders: ['Ads/Google'],
    tasks: [
      { name: 'Audit Google Ads account', offsetDays: 3 },
      { name: 'Check conversion tracking', offsetDays: 4 },
      { name: 'Launch first Google campaigns', offsetDays: 10 },
    ],
    checklist: [
      { item: 'Accept our manager account link request in Google Ads', howTo: 'Admin, then Access and security, then Managers, then Accept.' },
    ],
  },
  {
    service: 'Analytics (GA4)',
    folders: ['Analytics'],
    tasks: [{ name: 'Check GA4 setup and key events', offsetDays: 4 }],
    checklist: [
      { item: 'Add our email as Editor in Google Analytics', howTo: 'Admin, then Property access management, then +, then Editor.' },
    ],
  },
];

interface Row { service: string; folder_tree: string[]; task_list: TaskTemplate[]; access_checklist: ChecklistItem[] }
const toTemplate = (r: Row): ServiceTemplate => ({ service: r.service, folders: r.folder_tree, tasks: r.task_list, checklist: r.access_checklist });

/** Creates the default templates when none exist yet. Safe to call any number of times. */
export async function ensureDefaultTemplates(db: Db): Promise<void> {
  const existing = await db.query(`SELECT 1 FROM onboarding_templates LIMIT 1`);
  if (existing.length > 0) return;
  for (const t of DEFAULT_TEMPLATES) await saveTemplate(db, t);
}

export async function listTemplates(db: Db): Promise<ServiceTemplate[]> {
  await ensureDefaultTemplates(db);
  return (await db.query<Row>(`SELECT * FROM onboarding_templates ORDER BY seq`)).map(toTemplate);
}

export async function saveTemplate(db: Db, t: ServiceTemplate): Promise<void> {
  await db.query(
    `INSERT INTO onboarding_templates (service, folder_tree, task_list, access_checklist) VALUES ($1, $2::jsonb, $3::jsonb, $4::jsonb)
     ON CONFLICT (service) DO UPDATE SET folder_tree = EXCLUDED.folder_tree, task_list = EXCLUDED.task_list, access_checklist = EXCLUDED.access_checklist`,
    [t.service, JSON.stringify(t.folders), JSON.stringify(t.tasks), JSON.stringify(t.checklist)],
  );
}

export async function deleteTemplate(db: Db, service: string): Promise<void> {
  if (service !== BASE) await db.query(`DELETE FROM onboarding_templates WHERE service = $1`, [service]);
}

/** The base template plus the chosen services, merged in order without duplicates. */
export function mergeTemplates(all: ServiceTemplate[], services: string[]): ServiceTemplate {
  const chosen = all.filter((t) => t.service === BASE || services.includes(t.service));
  const uniq = <T>(xs: T[], key: (x: T) => string) => xs.filter((x, i) => xs.findIndex((y) => key(y) === key(x)) === i);
  return {
    service: services.join(', '),
    folders: uniq(chosen.flatMap((t) => t.folders), (f) => f),
    tasks: uniq(chosen.flatMap((t) => t.tasks), (t) => t.name),
    checklist: uniq(chosen.flatMap((t) => t.checklist), (c) => c.item),
  };
}

// ---------- Plain-text editing (one item per line) ----------

export const foldersToText = (f: string[]): string => f.join('\n');
export const tasksToText = (t: TaskTemplate[]): string => t.map((x) => `${x.name} | ${x.offsetDays}`).join('\n');
export const checklistToText = (c: ChecklistItem[]): string => c.map((x) => `${x.item} | ${x.howTo}`).join('\n');

const lines = (s: string) => s.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);

export function parseTemplateText(service: string, folders: string, tasks: string, checklist: string): ServiceTemplate | string {
  if (!service.trim()) return 'Give the service a name.';
  const ts: TaskTemplate[] = [];
  for (const l of lines(tasks)) {
    const [name, days = '0'] = l.split('|').map((x) => x.trim());
    const n = Number(days);
    if (!name || !Number.isInteger(n) || n < 0) return `Write each task as "Task name | days after start", like "Kickoff call | 2". Check: "${l}".`;
    ts.push({ name, offsetDays: n });
  }
  const cs: ChecklistItem[] = lines(checklist).map((l) => {
    const [item, ...rest] = l.split('|');
    return { item: item!.trim(), howTo: rest.join('|').trim() };
  });
  return { service: service.trim(), folders: lines(folders).map((f) => f.replace(/^\/+|\/+$/g, '')), tasks: ts, checklist: cs };
}
