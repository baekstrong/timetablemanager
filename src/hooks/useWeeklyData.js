import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import {
    getStudentField,
    parseHoldingStatus,
} from '../services/googleSheetsService';
import {
    completeMakeupRequest,
    getMakeupRequestsByWeek,
    getAbsencesByDate,
    getHolidays,
    getAllActiveWaitlist,
    getHoldingsByWeek,
    getFreeWorkoutByDateRange,
    getFreeWorkoutRoster,
} from '../services/firebaseService';
import {
    parseSheetDate,
    formatDateISO,
    isClassWithinMinutes,
    getThisWeekRange,
} from '../utils/scheduleUtils';

/**
 * 주간 Firebase 데이터(보강, 홀딩, 결석, 공휴일, 대기) 로딩 + 자동 리프레시 훅
 */
export function useWeeklyData({ user, students, studentData, mode, readOnly = false }) {
    const [currentWeekStart, setCurrentWeekStart] = useState(() => getThisWeekRange().start);
    const [weekMakeupRequests, setWeekMakeupRequests] = useState([]);
    const [firebaseHoldings, setFirebaseHoldings] = useState([]);
    const [weekAbsences, setWeekAbsences] = useState([]);
    const [weekHolidays, setWeekHolidays] = useState([]);
    const [weekWaitlist, setWeekWaitlist] = useState([]);
    const [weekFreeWorkout, setWeekFreeWorkout] = useState([]); // 이번 주 자율운동 출석(날짜별)
    const [freeWorkoutRoster, setFreeWorkoutRoster] = useState([]); // 자율운동 고정 명단(요일별, 화면 전용)
    // 주간 Firebase 데이터(보강/홀딩/결석 등) 최초 로드 완료 여부 — 보강대기 백스톱이 여석을
    // 잘못 계산(보강 인원 0으로)하지 않도록 게이트하는 데 사용.
    const [weeklyDataLoaded, setWeeklyDataLoaded] = useState(false);
    const [loadedWeekStart, setLoadedWeekStart] = useState(null);
    const [weeklyDataError, setWeeklyDataError] = useState('');
    const requestId = useRef(0);
    const isCoach = user?.role === 'coach';
    const username = user?.username;

    // Check only at the Sunday boundary or when returning to an open tab. This
    // updates the week without reintroducing periodic Firestore polling.
    useEffect(() => {
        const updateWeek = () => setCurrentWeekStart(getThisWeekRange().start);
        const now = new Date();
        const nextSunday = new Date(`${currentWeekStart}T00:00:00`);
        nextSunday.setDate(nextSunday.getDate() + 6);
        const timer = window.setTimeout(updateWeek, Math.max(0, nextSunday.getTime() - now.getTime()));
        const onVisible = () => { if (document.visibilityState === 'visible') updateWeek(); };
        document.addEventListener('visibilitychange', onVisible);
        window.addEventListener('focus', updateWeek);
        return () => {
            window.clearTimeout(timer);
            document.removeEventListener('visibilitychange', onVisible);
            window.removeEventListener('focus', updateWeek);
        };
    }, [currentWeekStart]);

    // 시트 변경은 홀딩 계산만 갱신한다. Firebase 10여 건을 다시 읽지 않는다.
    const weekHoldings = useMemo(() => {
        const monday = new Date(`${currentWeekStart}T00:00:00`);
        const friday = new Date(monday);
        friday.setDate(monday.getDate() + 4);
        const start = formatDateISO(monday);
        const end = formatDateISO(friday);
        const datesByHolding = new Map(firebaseHoldings.map(h => [`${h.studentName}|${h.startDate}|${h.endDate}`, h.holdingDates]));
        // 전체 명단보다 본인 수강권이 먼저 도착해도 선택한 홀딩 날짜를 정확히 표시한다.
        // 명단이 도착하면 기존 명단 계산을 사용하며, 이 보강은 여석 계산에는 사용하지 않는다.
        const holdingStudents = [...(students || [])];
        if (studentData && !holdingStudents.some(student => student['이름'] === studentData['이름'])) {
            holdingStudents.push(...[studentData, studentData._prevRegistration, studentData._nextRegistration].filter(Boolean));
        }
        return holdingStudents.flatMap(student => {
            if (!parseHoldingStatus(getStudentField(student, '홀딩 사용여부')).isCurrentlyUsed) return [];
            const from = parseSheetDate(getStudentField(student, '홀딩 시작일'));
            const to = parseSheetDate(getStudentField(student, '홀딩 종료일'));
            if (!from || !to) return [];
            const startDate = formatDateISO(from);
            const endDate = formatDateISO(to);
            if (endDate < start || startDate > end) return [];
            const studentName = student['이름'];
            const holdingDates = datesByHolding.get(`${studentName}|${startDate}|${endDate}`);
            return [{ studentName, startDate, endDate, ...(holdingDates?.length ? { holdingDates } : {}) }];
        });
    }, [students, studentData, firebaseHoldings, currentWeekStart]);

    const loadWeeklyData = useCallback(async () => {
        const id = ++requestId.current;
        // 로드 시작 시 게이트를 다시 잠근다 — 로드 실패(catch에서 배열을 비움)나 낡은/부분 스냅샷으로
        // 보강대기 백스톱이 만석 슬롯을 빈자리로 오판해 오알림하는 것을 막는다. 성공 완료 시에만 다시 연다.
        setWeeklyDataLoaded(false);
        setWeeklyDataError('');
        try {
            const monday = new Date(`${currentWeekStart}T00:00:00`);

            const startDate = formatDateISO(monday);
            const nextFriday = new Date(monday);
            nextFriday.setDate(monday.getDate() + 11);
            const endDate = formatDateISO(nextFriday);

            const currentFriday = new Date(monday);
            currentFriday.setDate(monday.getDate() + 4);
            const thisWeekEndDate = formatDateISO(currentFriday);

            // Firebase calls in parallel
            const dates = [];
            for (let i = 0; i < 5; i++) {
                const date = new Date(monday);
                date.setDate(monday.getDate() + i);
                dates.push(formatDateISO(date));
            }

            const [makeups, absenceArrays, holidays, waitlist, firebaseHoldings, freeWorkout, roster] = await Promise.all([
                getMakeupRequestsByWeek(startDate, endDate),
                Promise.all(dates.map(date => getAbsencesByDate(date))),
                getHolidays(),
                getAllActiveWaitlist(),
                getHoldingsByWeek(startDate, thisWeekEndDate),
                getFreeWorkoutByDateRange(startDate, endDate),
                getFreeWorkoutRoster()
            ]);
            if (id !== requestId.current) return;

            const allAbsences = absenceArrays.flat();

            // 지난 보강 자동 완료 (병렬). 코치는 전체, 수강생은 본인 것만 — 남의 보강은 바꾸지 않는다.
            const passedActiveMakeups = readOnly ? [] : (makeups || []).filter(m =>
                m.status === 'active' && (isCoach || m.studentName === username)
                && isClassWithinMinutes(m.makeupClass.date, m.makeupClass.period, 0)
            );
            await Promise.all(passedActiveMakeups.map(async (makeup) => {
                try {
                    await completeMakeupRequest(makeup.id);
                    makeup.status = 'completed';
                } catch (err) {
                    console.error('보강 자동 완료 실패:', makeup.id, err);
                }
            }));

            if (id !== requestId.current) return;
            setWeekMakeupRequests(makeups || []);
            setFirebaseHoldings(firebaseHoldings || []);
            setWeekAbsences(allAbsences || []);
            setWeekHolidays(holidays || []);
            setWeekWaitlist(waitlist || []);
            setWeekFreeWorkout(freeWorkout || []);
            setFreeWorkoutRoster(roster || []);
            setLoadedWeekStart(currentWeekStart);
            setWeeklyDataLoaded(true);
        } catch (error) {
            if (id !== requestId.current) return;
            console.error('Failed to load weekly data:', error);
            setWeeklyDataError('최신 시간표 정보를 불러오지 못했습니다. 새로고침을 눌러 다시 확인해주세요.');
            // 마지막 정상 화면 유지. 불완전한 조회로 여석 백스톱을 열지 않는다.
            throw error;
        }
    }, [readOnly, currentWeekStart, isCoach, username]);

    const cancelPending = useCallback(() => { requestId.current++; }, []);
    useEffect(() => {
        const timeoutId = window.setTimeout(() => {
            void loadWeeklyData().catch(() => {});
        }, 0);
        return () => { window.clearTimeout(timeoutId); cancelPending(); };
    }, [mode, loadWeeklyData, cancelPending]);

    // No periodic network polling: load on entry, week rollover, or manual refresh.

    return {
        currentWeekStart,
        weeklyDataLoaded: weeklyDataLoaded && loadedWeekStart === currentWeekStart,
        weeklyDataError,
        weekFreeWorkout,
        freeWorkoutRoster,
        weekMakeupRequests,
        setWeekMakeupRequests,
        weekHoldings,
        weekAbsences,
        weekHolidays,
        weekWaitlist,
        setWeekWaitlist,
        loadWeeklyData,
    };
}
