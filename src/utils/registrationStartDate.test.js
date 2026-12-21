import { describe, it, expect } from 'vitest';
import { nextClassDayAfter } from './registrationStartDate';

const iso = (d) => d && `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

describe('nextClassDayAfter', () => {
    const prevEnd = new Date(2026, 11, 18); // 12/18(금) 직전 등록 종료

    it('재등록 시간표를 화목 → 월수금으로 바꾸면 시작일이 12/22 → 12/21', () => {
        expect(iso(nextClassDayAfter(prevEnd, '화4목4'))).toBe('2026-12-22');
        expect(iso(nextClassDayAfter(prevEnd, '월4수4금4'))).toBe('2026-12-21');
    });

    it('기준일 당일은 제외한다', () => {
        expect(iso(nextClassDayAfter(new Date(2026, 11, 21), '월4수4'))).toBe('2026-12-23');
    });

    it('공휴일은 건너뛴다', () => {
        const isHoliday = (d) => iso(d) === '2026-12-25';
        expect(iso(nextClassDayAfter(new Date(2026, 11, 24), '금4', isHoliday))).toBe('2027-01-01');
        const both = (d) => ['2026-12-25', '2027-01-01'].includes(iso(d));
        expect(iso(nextClassDayAfter(new Date(2026, 11, 24), '금4', both))).toBe('2027-01-08');
    });

    it('시간표가 없으면 null', () => {
        expect(nextClassDayAfter(prevEnd, '')).toBeNull();
    });
});
