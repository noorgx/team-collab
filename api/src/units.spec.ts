import { describe, expect, it } from 'vitest';
import { BadRequestException } from '@nestjs/common';
import { z } from 'zod';
import { positionBetween } from './boards/boards';
import { mentionHandles } from './chat/chat';
import { Zod } from './common/zod';

describe('mentions', () => {
  it('finds handles, lowercases them, drops punctuation and duplicates', () => {
    expect(mentionHandles('Thanks @Ana.Silva, and @ben! cc @ben')).toEqual([
      'ana.silva',
      'ben',
    ]);
  });
  it('ignores email addresses and lone @', () => {
    expect(mentionHandles('mail ana@example.com or @ here')).toEqual([]);
  });
});

describe('card positions', () => {
  it('places a card between two neighbours, at the top and at the bottom', () => {
    const a = positionBetween(null, null);
    const c = positionBetween(a, null);
    const b = positionBetween(a, c);
    const top = positionBetween(null, a);
    expect([top, a, b, c]).toEqual([top, a, b, c].slice().sort());
  });
  it('1,000 inserts at the same spot stay ordered and distinct', () => {
    const lo = positionBetween(null, null);
    let hi = positionBetween(lo, null);
    const keys = [lo, hi];
    for (let i = 0; i < 1000; i++) {
      hi = positionBetween(lo, hi);
      keys.push(hi);
    }
    expect(new Set(keys).size).toBe(keys.length);
    expect(keys.slice(1).every((k) => k > lo)).toBe(true);
  });
  it('neighbours out of order (a concurrent move) does not throw', () => {
    const a = positionBetween(null, null);
    const b = positionBetween(a, null);
    expect(positionBetween(b, a) > b).toBe(true);
  });
});

describe('validation pipe', () => {
  it('lists failing fields', () => {
    const pipe = new Zod(
      z.object({ body: z.string().min(1), clientMsgId: z.string().min(8) }),
    );
    try {
      pipe.transform({ body: '', clientMsgId: 'x' });
      throw new Error('should have failed');
    } catch (e) {
      expect(e).toBeInstanceOf(BadRequestException);
      const r = (e as BadRequestException).getResponse() as {
        errors: { field: string }[];
      };
      expect(r.errors.map((x) => x.field).sort()).toEqual([
        'body',
        'clientMsgId',
      ]);
    }
  });
});
