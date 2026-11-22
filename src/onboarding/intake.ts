// Reading an intake from a Tally form webhook. Fields are matched by their labels, so the agency can
// word the form its own way. Pure.
import type { IntakeInput } from './run.js';

interface TallyOption { id: string; text: string }
interface TallyField { key?: string; label?: string; type?: string; value?: unknown; options?: TallyOption[] }
export interface TallyBody { eventId?: string; data?: { fields?: TallyField[] } }

const text = (f: TallyField | undefined): string => {
  if (!f) return '';
  const v = f.value;
  if (Array.isArray(v)) return v.map((x) => f.options?.find((o) => o.id === x)?.text ?? String(x)).join(', ');
  if (typeof v === 'string') return f.options?.find((o) => o.id === v)?.text ?? v;
  return v === null || v === undefined ? '' : String(v);
};

const list = (f: TallyField | undefined): string[] => {
  if (!f) return [];
  if (Array.isArray(f.value)) return f.value.map((x) => f.options?.find((o) => o.id === x)?.text ?? String(x));
  return text(f).split(/[,;\n]+/).map((s) => s.trim()).filter(Boolean);
};

export function parseTally(body: TallyBody, users: { name: string; email: string }[]): { input: IntakeInput; eventId: string | null } {
  const fields = body.data?.fields ?? [];
  const find = (re: RegExp, not?: RegExp) => fields.find((f) => re.test(f.label ?? '') && !(not && not.test(f.label ?? '')));
  const am = text(find(/account manager|manager/i));
  const amUser = users.find((u) => u.email.toLowerCase() === am.toLowerCase() || u.name.toLowerCase() === am.toLowerCase());
  const emailField = find(/contact.*e-?mail|e-?mail/i, /team|manager/i) ?? fields.find((f) => f.type === 'INPUT_EMAIL');
  return {
    eventId: body.eventId ?? null,
    input: {
      clientName: text(find(/client|company|business/i, /contact|e-?mail/i)),
      contactName: text(find(/contact.*name|your name|full name/i)),
      contactEmail: text(emailField),
      services: list(find(/service/i)),
      accountManagerEmail: amUser?.email ?? am,
      teamEmails: list(find(/team/i)),
      startDate: text(find(/start/i)).slice(0, 10),
      notes: text(find(/note|anything else|comment/i)),
    },
  };
}
