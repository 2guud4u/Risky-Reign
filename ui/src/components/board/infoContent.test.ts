import { describe, expect, it } from 'vitest';
import { buildInfoEntries, searchEntries, type PieceFlags } from './infoContent';

const all: PieceFlags = { cannons: true, walls: true, ships: true };
const none: PieceFlags = { cannons: false, walls: false, ships: false };
const turnMode = { build: 'single', action: 'single', secondRoll: false } as const;

const textOf = (flags: PieceFlags) =>
  buildInfoEntries({ flags, turnMode })
    .flatMap((e) => [e.name, e.group, e.rule, e.keywords, ...(e.bullets ?? [])])
    .join(' ')
    .toLowerCase();

describe('info content piece flags', () => {
  it('drops every mention of a disabled piece, in entries and inside shared bullets', () => {
    const text = textOf(none);
    for (const word of ['cannon', 'wall', 'ship', 'admiral', 'sail']) expect(text).not.toContain(word);
  });

  it('keeps shared bullets minus the clauses of a disabled piece', () => {
    const entries = buildInfoEntries({ flags: { ...none, cannons: true }, turnMode });
    const cannon = entries.find((e) => e.id === 'cannon')!;
    expect(cannon.bullets!.join(' ').toLowerCase()).not.toMatch(/wall|ship/);
    expect(entries.some((e) => e.id === 'cost-explosive')).toBe(false);
    expect(buildInfoEntries({ flags: all, turnMode }).some((e) => e.id === 'cost-explosive')).toBe(true);
  });
});

describe('searchEntries', () => {
  const entries = buildInfoEntries({ flags: all, turnMode });

  it('requires every word and ignores **emphasis** markers', () => {
    const hits = searchEntries(entries, 'robber 8 or more').map((e) => e.id);
    expect(hits).toContain('robber');
    expect(searchEntries(entries, 'robber zzzz')).toEqual([]);
  });

  it('finds a piece by its cost', () => {
    const ids = searchEntries(entries, '2 brick').map((e) => e.id);
    expect(ids).toEqual(expect.arrayContaining(['wall', 'cost-wall']));
  });

  it('finds the ship-settle row by its new price but not by ore', () => {
    const hits = searchEntries(entries, '1 brick 1 wheat').map((e) => e.id);
    expect(hits).toContain('cost-ship-settle');
    expect(searchEntries(entries, 'ore').map((e) => e.id)).not.toContain('cost-ship-settle');
  });

  it('returns everything for a blank query', () => {
    expect(searchEntries(entries, '   ')).toBe(entries);
  });
});
