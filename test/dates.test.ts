import { describe, expect, it } from 'vitest';
import {
  addDays,
  compareDates,
  daysInMonth,
  daysRemainingInMonth,
  diffDays,
  isFirstOfMonth,
  isLeapYear,
  isValidDate,
  monthEnd,
  monthStart,
  range,
  subDays,
  windowEnding,
} from '../src/domain/dates.js';

describe('addDays / subDays', () => {
  it('moves within a month', () => {
    expect(addDays('2026-11-16', 1)).toBe('2026-11-17');
    expect(subDays('2026-11-16', 1)).toBe('2026-11-15');
    expect(addDays('2026-11-16', 0)).toBe('2026-11-16');
  });

  it('crosses month boundaries', () => {
    expect(addDays('2026-11-30', 1)).toBe('2026-12-01');
    expect(subDays('2026-11-01', 1)).toBe('2026-10-31');
    expect(subDays('2026-03-01', 1)).toBe('2026-02-28');
  });

  it('crosses year boundaries', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(subDays('2027-01-01', 1)).toBe('2026-12-31');
  });

  it('handles leap days', () => {
    expect(addDays('2028-02-28', 1)).toBe('2028-02-29');
    expect(addDays('2028-02-29', 1)).toBe('2028-03-01');
    expect(subDays('2028-03-01', 1)).toBe('2028-02-29');
    expect(addDays('2027-02-28', 1)).toBe('2027-03-01');
    expect(addDays('2028-02-29', 365)).toBe('2029-02-28');
  });

  it('handles large offsets', () => {
    expect(subDays('2026-11-15', 89)).toBe('2026-08-18');
    expect(addDays('1970-01-01', 0)).toBe('1970-01-01');
    expect(subDays('1970-01-01', 1)).toBe('1969-12-31');
  });
});

describe('diffDays / compareDates', () => {
  it('counts signed days', () => {
    expect(diffDays('2026-08-18', '2026-11-15')).toBe(89);
    expect(diffDays('2026-11-15', '2026-08-18')).toBe(-89);
    expect(diffDays('2028-02-28', '2028-03-01')).toBe(2);
  });

  it('compares', () => {
    expect(compareDates('2026-11-15', '2026-11-16')).toBe(-1);
    expect(compareDates('2026-11-16', '2026-11-16')).toBe(0);
    expect(compareDates('2026-12-01', '2026-11-30')).toBe(1);
  });
});

describe('leap years and month lengths', () => {
  it('applies the Gregorian rule', () => {
    expect(isLeapYear(2024)).toBe(true);
    expect(isLeapYear(2026)).toBe(false);
    expect(isLeapYear(1900)).toBe(false);
    expect(isLeapYear(2000)).toBe(true);
  });

  it('knows month lengths', () => {
    expect(daysInMonth(2026, 2)).toBe(28);
    expect(daysInMonth(2028, 2)).toBe(29);
    expect(daysInMonth(2026, 4)).toBe(30);
    expect(daysInMonth(2026, 11)).toBe(30);
    expect(daysInMonth(2026, 12)).toBe(31);
  });
});

describe('month start, end and days remaining', () => {
  it('finds month start and end', () => {
    expect(monthStart('2026-11-16')).toBe('2026-11-01');
    expect(monthEnd('2026-11-16')).toBe('2026-11-30');
    expect(monthEnd('2028-02-10')).toBe('2028-02-29');
    expect(monthEnd('2026-02-10')).toBe('2026-02-28');
    expect(monthEnd('2026-12-31')).toBe('2026-12-31');
  });

  it('counts remaining days inclusive of the given day', () => {
    expect(daysRemainingInMonth('2026-11-16')).toBe(15);
    expect(daysRemainingInMonth('2026-11-30')).toBe(1);
    expect(daysRemainingInMonth('2026-11-01')).toBe(30);
    expect(daysRemainingInMonth('2028-02-29')).toBe(1);
    expect(daysRemainingInMonth('2028-02-01')).toBe(29);
  });

  it('detects the first day of a month', () => {
    expect(isFirstOfMonth('2026-11-01')).toBe(true);
    expect(isFirstOfMonth('2026-11-02')).toBe(false);
    expect(isFirstOfMonth('2027-01-01')).toBe(true);
    expect(isFirstOfMonth('2028-03-01')).toBe(true);
  });
});

describe('range / windowEnding', () => {
  it('lists dates inclusively', () => {
    expect(range('2026-11-13', '2026-11-15')).toEqual(['2026-11-13', '2026-11-14', '2026-11-15']);
    expect(range('2026-11-15', '2026-11-15')).toEqual(['2026-11-15']);
    expect(range('2026-11-16', '2026-11-15')).toEqual([]);
  });

  it('crosses a leap day', () => {
    expect(range('2028-02-28', '2028-03-01')).toEqual(['2028-02-28', '2028-02-29', '2028-03-01']);
  });

  it('covers the 90-day demo span', () => {
    const days = range('2026-08-18', '2026-11-15');
    expect(days).toHaveLength(90);
    expect(days[0]).toBe('2026-08-18');
    expect(days[89]).toBe('2026-11-15');
  });

  it('builds windows ending on a date', () => {
    expect(windowEnding('2026-11-15', 5)).toEqual([
      '2026-11-11', '2026-11-12', '2026-11-13', '2026-11-14', '2026-11-15',
    ]);
    expect(windowEnding('2026-11-02', 3)).toEqual(['2026-10-31', '2026-11-01', '2026-11-02']);
    expect(windowEnding('2026-11-15', 0)).toEqual([]);
  });
});

describe('validation', () => {
  it('accepts valid dates and rejects invalid ones', () => {
    expect(isValidDate('2026-11-16')).toBe(true);
    expect(isValidDate('2028-02-29')).toBe(true);
    expect(isValidDate('2026-02-29')).toBe(false);
    expect(isValidDate('2026-13-01')).toBe(false);
    expect(isValidDate('2026-11-31')).toBe(false);
    expect(isValidDate('2026-1-5')).toBe(false);
    expect(isValidDate('')).toBe(false);
  });

  it('throws on invalid input to arithmetic', () => {
    expect(() => addDays('2026-02-30', 1)).toThrow(/Invalid date/);
    expect(() => monthEnd('nope')).toThrow(/Invalid date/);
  });
});
