import { describe, it, expect } from 'vitest';
import { getPeriodEndMinutes, isPeriodImminentOrOngoing, wouldDoubleBookDay, isDelayedReregistration, slotsOf, getThisWeekRange, weekDateToISO } from './scheduleUtils';

const P5 = { id: 5, name: '5교시', time: '19:50 ~ 21:20', startHour: 19, startMinute: 50 };
const P3 = { id: 3, name: '3교시(자율)', time: '15:00 ~ 17:00', type: 'free', startHour: 15, startMinute: 0 };

const at = (h, m) => new Date(2026, 5, 12, h, m); // 임의의 날짜, 시각만 의미 있음

describe('일요일부터 전환하는 이번 주 시간표', () => {
    it('토요일은 지난 월~금, 일요일 0시부터 다음 월~금이다', () => {
        expect(getThisWeekRange(new Date(2026, 8, 26, 23, 59, 59)))
            .toEqual({ start: '2026-09-21', end: '2026-09-25' });
        expect(getThisWeekRange(new Date(2026, 8, 27, 0, 0, 0)))
            .toEqual({ start: '2026-09-28', end: '2026-10-02' });
        expect(getThisWeekRange(new Date(2026, 8, 28, 9)))
            .toEqual({ start: '2026-09-28', end: '2026-10-02' });
    });
    it('연말·연초에도 월~금 날짜와 M/D의 실제 연도를 유지한다', () => {
        expect(getThisWeekRange(new Date(2026, 11, 27)))
            .toEqual({ start: '2026-12-28', end: '2027-01-01' });
        expect(getThisWeekRange(new Date(2027, 0, 1)))
            .toEqual({ start: '2026-12-28', end: '2027-01-01' });
        expect(getThisWeekRange(new Date(2027, 0, 3)))
            .toEqual({ start: '2027-01-04', end: '2027-01-08' });
        expect(weekDateToISO('1/1', new Date(2026, 11, 27))).toBe('2027-01-01');
        expect(weekDateToISO('12/28', new Date(2027, 0, 1))).toBe('2026-12-28');
        expect(weekDateToISO('1/4', new Date(2027, 0, 3))).toBe('2027-01-04');
    });
});

describe('getPeriodEndMinutes', () => {
    it('time 문자열의 끝 시간을 분으로 반환한다', () => {
        expect(getPeriodEndMinutes(P5)).toBe(21 * 60 + 20);
        expect(getPeriodEndMinutes(P3)).toBe(17 * 60); // 자율은 120분
    });
    it('time 파싱 실패 시 시작+90분으로 폴백한다', () => {
        expect(getPeriodEndMinutes({ startHour: 10, startMinute: 0, time: '이상한값' })).toBe(10 * 60 + 90);
    });
});

describe('wouldDoubleBookDay (보강 이중 수강 차단)', () => {
    // 수강생33: 월4목4
    const schedule = [{ day: '월', period: 4 }, { day: '목', period: 4 }];

    it('다른 날 수업을 이미 수업 있는 요일로 옮기면 차단 (버그 케이스: 월4→목1)', () => {
        const orig = { day: '월', period: 4 };
        expect(wouldDoubleBookDay(schedule, [], orig, '목', '2026-07-16')).toBe(true);
    });
    it('같은 날 안에서 시간만 옮기면 허용 (목4→목1)', () => {
        const orig = { day: '목', period: 4 };
        expect(wouldDoubleBookDay(schedule, [], orig, '목', '2026-07-16')).toBe(false);
    });
    it('정규 수업이 없는 요일로 옮기면 허용 (월4→화1)', () => {
        const orig = { day: '월', period: 4 };
        expect(wouldDoubleBookDay(schedule, [], orig, '화', '2026-07-14')).toBe(false);
    });
    it('대상 요일 정규 수업을 이미 다른 날로 비웠어도 다른 날 수업은 못 옮겨온다 (교차 이동 차단)', () => {
        const orig = { day: '월', period: 4 };
        const moved = [{ originalClass: { day: '목', period: 4, date: '2026-07-16' } }];
        expect(wouldDoubleBookDay(schedule, moved, orig, '목', '2026-07-16')).toBe(true);
    });
    it('수강생65 사례: 화1→월5, 목1→화5, 수5→목5 중 정규 수업 요일로 가는 두 건은 차단', () => {
        const chaSchedule = [{ day: '화', period: 1 }, { day: '수', period: 5 }, { day: '목', period: 1 }];
        const moves = [
            { originalClass: { day: '화', period: 1, date: '2026-11-10' } },
            { originalClass: { day: '목', period: 1, date: '2026-11-12' } },
        ];
        expect(wouldDoubleBookDay(chaSchedule, [], { day: '화', period: 1 }, '월', '2026-11-09')).toBe(false);
        expect(wouldDoubleBookDay(chaSchedule, moves, { day: '목', period: 1 }, '화', '2026-11-10')).toBe(true);
        expect(wouldDoubleBookDay(chaSchedule, moves, { day: '수', period: 5 }, '목', '2026-11-12')).toBe(true);
        // 상식적인 이동(목1→목5)은 허용
        expect(wouldDoubleBookDay(chaSchedule, [], { day: '목', period: 1 }, '목', '2026-11-12')).toBe(false);
    });
    it('한 요일에 정규가 둘일 때 같은 날 이동은 허용 (목1↔목4 사이 이동)', () => {
        const twice = [{ day: '목', period: 1 }, { day: '목', period: 4 }];
        const orig = { day: '목', period: 1 };
        expect(wouldDoubleBookDay(twice, [], orig, '목', '2026-07-16')).toBe(false);
    });
});

describe('isPeriodImminentOrOngoing', () => {
    it('수업 시작 30분 전부터 true', () => {
        expect(isPeriodImminentOrOngoing(P5, at(19, 20))).toBe(true);
        expect(isPeriodImminentOrOngoing(P5, at(19, 19))).toBe(false);
    });
    it('수업 중에는 true, 종료 후 false', () => {
        expect(isPeriodImminentOrOngoing(P5, at(20, 30))).toBe(true);
        expect(isPeriodImminentOrOngoing(P5, at(21, 20))).toBe(true);
        expect(isPeriodImminentOrOngoing(P5, at(21, 21))).toBe(false);
    });
});

describe('isDelayedReregistration (재등록X 배지)', () => {
    const today = new Date('2026-07-16T00:00:00');
    const d = (iso) => new Date(iso + 'T00:00:00');

    it('수강생63 케이스: 종료일(7/16)보다 앞선 날(7/15)로 보강해 마지막 수업이 앞당겨졌어도, 이미 재등록했으면 지연 아님', () => {
        expect(isDelayedReregistration({
            effectiveEnd: d('2026-07-15'), // 보강으로 앞당겨진 마지막 실제 수업일
            today,
            schedule: '목1',
            hasNextRegistration: true,     // 어제 재등록함
        })).toBe(false);
    });

    it('재등록 안 했고 마지막 수업이 지났으면 지연으로 표시', () => {
        expect(isDelayedReregistration({
            effectiveEnd: d('2026-07-15'),
            today,
            schedule: '목1',
            hasNextRegistration: false,
        })).toBe(true);
    });

    it('마지막 수업일이 아직 오늘 이후면 지연 아님', () => {
        expect(isDelayedReregistration({
            effectiveEnd: d('2026-07-20'),
            today,
            schedule: '목1',
            hasNextRegistration: false,
        })).toBe(false);
    });

    it('시간표가 없으면(빈 문자열) 지연 아님', () => {
        expect(isDelayedReregistration({
            effectiveEnd: d('2026-07-15'),
            today,
            schedule: '',
            hasNextRegistration: false,
        })).toBe(false);
    });
});

describe('slotsOf', () => {
    it('requestedSlots가 있으면 그대로 쓴다', () => {
        const slots = [{ day: '화', period: 2 }];
        expect(slotsOf({ requestedSlots: slots, scheduleString: '월6수6' })).toBe(slots);
    });

    // 코치 직접 등록 건은 requestedSlots가 없다 → 입학반 변경 시 시작/종료일 재계산이 무력화됐던 버그
    it('requestedSlots가 없으면 scheduleString에서 복원한다', () => {
        expect(slotsOf({ scheduleString: '월6수6' })).toEqual([
            { day: '월', period: 6 },
            { day: '수', period: 6 },
        ]);
    });

    it('둘 다 없으면 빈 배열', () => {
        expect(slotsOf({})).toEqual([]);
        expect(slotsOf(null)).toEqual([]);
    });
});
