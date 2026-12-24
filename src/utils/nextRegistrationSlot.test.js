import { describe, expect, it } from 'vitest';
import { nextRegistrationSlotState } from './nextRegistrationSlot';

// 수강생50님 사례: 지금 화2목2(~12/10), 다음 등록을 시작 전에 월4수4금4로 계약변경(12/14 시작)
const base = { currentSchedule: '화2목2', nextSchedule: '월4수4금4', nextStartDate: '261214' };
describe('다음 등록 시간표가 다른 칸', () => {
    it('다음 등록 시작 전에는 새 칸을 미리 잡은 자리로 본다', () => {
        expect(nextRegistrationSlotState({ ...base, day: '월', period: 4, dateISO: '2026-12-07' })).toBe('reserved');
        expect(nextRegistrationSlotState({ ...base, day: '금', period: 4, dateISO: '2026-12-11' })).toBe('reserved');
        expect(nextRegistrationSlotState({ ...base, day: '화', period: 2, dateISO: '2026-12-08' })).toBe(null);
    });
    it('시작 후 날짜는 새 시간표로 바꿔 보인다', () => {
        expect(nextRegistrationSlotState({ ...base, day: '월', period: 4, dateISO: '2026-12-14' })).toBe('moved-in');
        expect(nextRegistrationSlotState({ ...base, day: '화', period: 2, dateISO: '2026-12-15' })).toBe('moved-out');
    });
    it('시간표가 같거나 다음 등록이 없으면 그대로', () => {
        expect(nextRegistrationSlotState({ ...base, nextSchedule: '화2목2', day: '화', period: 2, dateISO: '2026-12-15' })).toBe(null);
        expect(nextRegistrationSlotState({ ...base, nextSchedule: '', day: '월', period: 4, dateISO: '2026-12-07' })).toBe(null);
    });
});
