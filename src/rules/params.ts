// Param validation for rules. A rule with missing or invalid params is skipped with a reason.

export type RawParams = Record<string, unknown>;

/** Thrown inside a rule's param parser; turned into a `skipped` result by `defineRule`. */
export class ParamError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ParamError';
  }
}

const isNumber = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** Required integer >= min. */
export function intParam(raw: RawParams, key: string, min: number): number {
  const v = raw[key];
  if (v === undefined || v === null) throw new ParamError(`${key} is missing`);
  if (!isNumber(v) || !Number.isInteger(v)) throw new ParamError(`${key} must be an integer`);
  if (v < min) throw new ParamError(`${key} must be at least ${min}`);
  return v;
}

/** Required finite number >= min (or > min when `exclusive`). */
export function numParam(raw: RawParams, key: string, min: number, exclusive = false): number {
  const v = raw[key];
  if (v === undefined || v === null) throw new ParamError(`${key} is missing`);
  if (!isNumber(v)) throw new ParamError(`${key} must be a number`);
  if (exclusive ? v <= min : v < min) {
    throw new ParamError(`${key} must be ${exclusive ? 'greater than' : 'at least'} ${min}`);
  }
  return v;
}

/** Optional map of ad set id -> positive integer cents. */
export function optionalCentsMap(raw: RawParams, key: string): Record<string, number> {
  const v = raw[key];
  if (v === undefined || v === null) return {};
  if (typeof v !== 'object' || Array.isArray(v)) throw new ParamError(`${key} must be an object`);
  const out: Record<string, number> = {};
  for (const [id, cents] of Object.entries(v as Record<string, unknown>)) {
    if (!isNumber(cents) || !Number.isInteger(cents) || cents < 1) {
      throw new ParamError(`${key}.${id} must be a positive integer`);
    }
    out[id] = cents;
  }
  return out;
}
