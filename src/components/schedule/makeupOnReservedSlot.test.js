import { beforeEach, expect, it, vi } from 'vitest';

// 2026-12-18 수강생27 사례: 현재 등록(월6수6, ~12/16)의 마지막 수업을 미리 등록(월6수6금5, 12/21~)의
// 금5로 보강 옮김 → 그 칸에 '보강'과 '시작지연'이 함께 잡혀 첫 화면엔 시작지연만 보이고 2자리로 셌다.
vi.mock('react', async original => ({
    ...await original(),
    useMemo: compute => compute(),
    useCallback: callback => callback,
}));
const weekly = vi.hoisted(() => ({ value: null }));
vi.mock('../../hooks/useWeeklyData', () => ({ useWeeklyData: () => weekly.value }));
vi.mock('../../services/firebaseService', () => ({ getMakeupRequestsByWeek: vi.fn(), getAbsencesByDate: vi.fn() }));
import { useScheduleCore } from './useScheduleCore';

const FRI = { date: '2026-12-18', day: '금', period: 5, periodName: '5교시' };
const makeup = name => ({
    studentName: name, status: 'active',
    originalClass: { date: '2026-12-16', day: '수', period: 6, periodName: '6교시' },
    makeupClass: { ...FRI },
});
const regular = name => ({ 이름: name, 주횟수: '2', '요일 및 시간': '화5금5', 시작날짜: '261201', 종료날짜: '261231', '홀딩 사용여부': 'X', '신규/재등록': '재등록' });
const reserver = name => ({
    이름: name, 주횟수: '2', '요일 및 시간': '월6수6', 시작날짜: '261109', 종료날짜: '261216', '홀딩 사용여부': 'X', '신규/재등록': '재등록',
    _nextStartDate: '261221', _nextSchedule: '월6수6금5',
});

function setWeek(makeups) {
    weekly.value = {
        weekMakeupRequests: makeups, weekHoldings: [], weekAbsences: [], weekHolidays: [],
        currentWeekStart: '2026-12-14', weeklyDataLoaded: true,
    };
}

function useFriday5() {
    return useScheduleCore({
        user: { username: '코치', role: 'coach' }, mode: 'coach',
        students: [regular('정규A'), regular('정규B'), reserver('수강생27')],
        studentData: null, refresh: vi.fn(),
    }).getCellData('금', { id: 5 });
}

beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-18T12:00:00'));
});

it('미리 잡은 칸으로 보강 오면 보강으로만 보이고 한 자리만 센다', () => {
    setWeek([makeup('수강생27')]);
    const c = useFriday5();
    expect(c.makeupStudents).toEqual(['수강생27']);
    expect(c.delayedStartStudents).not.toContain('수강생27');
    expect(c.currentCount).toBe(3);
});

it('보강이 없으면 예전처럼 시작지연으로 자리를 차지한다', () => {
    setWeek([]);
    const c = useFriday5();
    expect(c.delayedStartStudents).toEqual(['수강생27']);
    expect(c.makeupStudents).toEqual([]);
    expect(c.currentCount).toBe(3);
});

// 실제 12/18 모양: 직전 등록(월6수6 ~12/16)이 끝나 다음 등록 행(월6수6금5 12/21~)이 대표, 직전 정보는 _prev*.
const gapRow = name => ({
    이름: name, 주횟수: '3', '요일 및 시간': '월6수6금5', 시작날짜: '261221', 종료날짜: '270120', '홀딩 사용여부': 'X', '신규/재등록': '재등록',
    결제금액: '38', 결제유무: 'X', _prevEndDate: '261216', _prevSchedule: '월6수6', _prevPayment: '29',
});

function useGapCore() {
    return useScheduleCore({
        user: { username: '코치', role: 'coach' }, mode: 'coach',
        students: [regular('정규A'), regular('정규B'), gapRow('수강생27')],
        studentData: null, refresh: vi.fn(),
    });
}

it('공백 기간에도 직전 등록의 마지막 수업(보강)에 마지막 표시가 남는다', () => {
    setWeek([makeup('수강생27')]);
    const c = useGapCore();
    expect(c.lastClassByName.get('수강생27')).toEqual({ dateISO: '2026-12-18', period: 5 });
    const cellData = c.getCellData('금', { id: 5 });
    expect(cellData.makeupStudents).toEqual(['수강생27']);
    expect(cellData.delayedStartStudents).not.toContain('수강생27');
    expect(cellData.currentCount).toBe(3);
});

it('직전 마지막 수업이 지난 주면 다음 등록의 마지막 수업을 쓴다', () => {
    setWeek([]);
    weekly.value.currentWeekStart = '2027-01-18';
    expect(useGapCore().lastClassByName.get('수강생27')?.dateISO).toBe('2027-01-20');
});

it('공백 기간에도 직전 등록의 마지막 수업 날이면 오늘 마지막 수업 할 일에 뜬다', () => {
    setWeek([makeup('수강생27')]);
    expect(useGapCore().lastDayStudents).toEqual([{ name: '수강생27', schedule: '월6수6', payment: '29', todayPeriod: 5, fromPrev: true }]);
});

it('직전 등록의 마지막 수업 날이 아니면 뜨지 않는다', () => {
    setWeek([]);
    expect(useGapCore().lastDayStudents).toEqual([]);
});
