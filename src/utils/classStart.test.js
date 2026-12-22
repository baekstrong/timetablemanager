import process from 'node:process';
import { afterEach, describe, expect, it } from 'vitest';
import { classStartAt } from './classStart';
import { isBeforeHoldingDeadline, holdingEntryState } from './holdingEligibility';
import { getClassDateTime } from './scheduleUtils';
import { classStartMs } from '../components/schedule/studentClassModel';

const originalTZ = process.env.TZ;
afterEach(() => { if (originalTZ === undefined) delete process.env.TZ; else process.env.TZ = originalTZ; });

describe.each(['Asia/Seoul', 'Asia/Ho_Chi_Minh', 'America/New_York', 'Pacific/Auckland'])('폰 시간대가 %s여도 마감은 한국 시각', zone => {
    it('수업 시작 시각이 같다', () => {
        process.env.TZ = zone;
        const expected = Date.parse('2026-12-21T19:50:00+09:00');
        expect(classStartAt('2026-12-21', 5).getTime()).toBe(expected);
        expect(getClassDateTime('2026-12-21', 5).getTime()).toBe(expected);
        expect(classStartMs({ date: '2026-12-21', period: 5 })).toBe(expected);
    });
    it('한국 18:06:57의 5교시 홀딩은 막고 17:49는 허용한다', () => {
        process.env.TZ = zone;
        expect(isBeforeHoldingDeadline('2026-12-21', 5, 120, new Date('2026-12-21T18:06:57+09:00'))).toBe(false);
        expect(isBeforeHoldingDeadline('2026-12-21', 5, 120, new Date('2026-12-21T17:49:00+09:00'))).toBe(true);
        expect(holdingEntryState('2026-12-21', 5, new Date('2026-12-21T19:41:00+09:00')).disabled).toBe(true);
    });
});

it('실제로 시간대가 바뀐 상태에서 검사한다', () => {
    process.env.TZ = 'Asia/Ho_Chi_Minh';
    expect(new Date('2026-12-21T00:00:00Z').getHours()).toBe(7);
});
