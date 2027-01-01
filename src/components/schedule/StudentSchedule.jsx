import { isOwnTimetableSlot, isDateInAnyRegistration, timetableSlotsOn, OWN_TIMETABLE_SLOT_MESSAGE } from '../../utils/ownTimetableSlot';
import { Fragment, useState, useMemo, useEffect, useRef } from 'react';
import { PERIODS, DAYS, MAX_CAPACITY, KOREAN_HOLIDAYS } from '../../data/mockData';
import {
    getActiveMakeupRequests,
    getWeekMakeupRequests,
    createMakeupRequest,
    cancelMakeupRequest,
    changeMakeupRequest,
    completeMakeupRequest,
    getHolidays,
    getHoldingsByStudent,
    createMakeupWaitlist,
    getActiveMakeupWaitlists,
    updateMakeupWaitlistStatus,
    acceptMakeupWaitlist,
    keepMakeupWaitlistAfterOriginal,
    cancelAbsence,
    declineMakeupWaitlist,
} from '../../services/firebaseService';
import { normalizeWaitlistEntry, onSeatFreed, onSeatsFreedForDates, releaseSiblingWaits } from '../../services/makeupWaitlistService';
import { countHeldSeats, isNotificationExpired, getNotificationDeadline, isLiveWaitlist, isReleasedByOriginalStart, isOriginalClassStarted, canConvertWaitToMakeup } from '../../utils/makeupWaitlist';
import { processHolidayMakeupEndDate, getStudentField, calculateMembershipStats } from '../../services/googleSheetsService';
import {
    weekDateToISO,
    isClassWithinMinutes,
    getThisWeekRange,
    getWaitlistCountForSlot,
    parseSheetDate,
    formatDateISO,
    wouldDoubleBookDay,
} from '../../utils/scheduleUtils';
import { getMakeupWeeklyLimit, countWeekMakeupUsage, isFreeMakeupChange, canAffordMakeupChange } from '../../utils/makeupQuota';
import { secondClassDayISO, cappedEndForFirstClassMove } from '../../utils/makeupEndDate';
import MakeupModal from './MakeupModal';
import MakeupWaitlistResponseModal from './MakeupWaitlistModal';
import { StudentTag, AvailableSeatsCell, HolidayCell } from './ScheduleCell';
import StudentClassView from './StudentClassView';
import MakeupSwapBoard from './MakeupSwapBoard';
import { swapBoardEntries, mySessionForSwap, siblingWaits, swapOffersFor, MAX_WAIT_TARGETS } from '../../utils/makeupSwap';
import { acceptSwapRequest, tryAutoSwap } from '../../services/makeupSwapService';
import StudentMakeupSlot from './StudentMakeupSlot';
import ReviewModal from '../../features/today/ReviewModal';
import { getPushPermission, initPush, isPushAvailable } from '../../services/pushService';
import { pushBlockedGuide, resolvePushState } from '../../utils/pushStatus';
import { buildStudentWeek, studentWeekDays, classLabel, periodClassLabel, classStartMs, sourceUnavailableReason, studentDateISO } from './studentClassModel';

const DEFAULT_SERVICES = { getActiveMakeupRequests, getWeekMakeupRequests, createMakeupRequest, cancelMakeupRequest, changeMakeupRequest, completeMakeupRequest, getHolidays, getHoldingsByStudent, createMakeupWaitlist, getActiveMakeupWaitlists, updateMakeupWaitlistStatus, acceptMakeupWaitlist, declineMakeupWaitlist, onSeatFreed, processHolidayMakeupEndDate, keepMakeupWaitlistAfterOriginal, cancelAbsence, onSeatsFreedForDates, acceptSwapRequest, tryAutoSwap, releaseSiblingWaits };
const EMPTY_LIST = [];
const denyReadOnlyWrite = async () => { throw new Error('실데이터 조회 전용 화면에서는 신청·취소를 할 수 없습니다.'); };
const READ_ONLY_WRITES = { createMakeupRequest: denyReadOnlyWrite, cancelMakeupRequest: denyReadOnlyWrite, changeMakeupRequest: denyReadOnlyWrite, completeMakeupRequest: denyReadOnlyWrite, createMakeupWaitlist: denyReadOnlyWrite, updateMakeupWaitlistStatus: denyReadOnlyWrite, acceptMakeupWaitlist: denyReadOnlyWrite, declineMakeupWaitlist: denyReadOnlyWrite, onSeatFreed: denyReadOnlyWrite, processHolidayMakeupEndDate: denyReadOnlyWrite, keepMakeupWaitlistAfterOriginal: denyReadOnlyWrite, cancelAbsence: denyReadOnlyWrite, onSeatsFreedForDates: denyReadOnlyWrite, acceptSwapRequest: denyReadOnlyWrite, tryAutoSwap: denyReadOnlyWrite, releaseSiblingWaits: denyReadOnlyWrite };

const KOR_DAYS = ['일', '월', '화', '수', '목', '금', '토'];
// "2026-06-24" → "6월 24일(수)"
function formatKoreanDate(iso) {
    const d = new Date(iso + 'T00:00:00');
    if (Number.isNaN(d.getTime())) return iso;
    return `${d.getMonth() + 1}월 ${d.getDate()}일(${KOR_DAYS[d.getDay()]})`;
}

/**
 * 학생 모드(mode === 'student') 화면 전체를 렌더.
 * 실제 학생(user.role === 'student')과 코치의 "신규 전용" 뷰(user.role === 'coach' && mode === 'student') 모두 처리.
 *
 * 코치의 신규 전용 뷰에서의 셀 클릭(만석/여석 → 대기/직접 이동)은 부모의 CoachWaitlistModal에 위임하기 위해
 * onCoachCellClick 콜백으로 올려보낸다.
 */
export default function StudentSchedule(props) {
    // A new week cannot retain a previous week's selected class or open request.
    return <CurrentWeekStudentSchedule key={`${props.user?.username || ''}-${props.weekDates?.['월'] || ''}`} {...props} />;
}

function CurrentWeekStudentSchedule({
    user,
    suppressCourseNotice = false,
    // scheduleCore 파생 데이터
    weekDates,
    weekAbsences,
    weekWaitlist,
    studentSchedule,
    studentData,
    isMyHoldingDate,
    isMakeupHeld,
    getCellData: getRawCellData,
    getFreshCellData,
    getHolidayInfo,
    loadWeeklyData,
    refreshStudents,
    // 셀 상태 판정
    isClassDisabled,
    isSlotLocked,
    // 코치 신규 전용 연동
    newStudentWaitlist = [],
    onCoachCellClick,
    freeWorkoutByDate = {},
    // 코치 "수강생 전용(강제)" 모드 — 시간 데드라인/주 1회/홀딩 제약 우회
    forceMode = false,
    onNavigate,
    weekHolidays = EMPTY_LIST,
    weekHoldings = EMPTY_LIST,
    weeklyDataLoaded = true,
    weeklyDataError = '',
    studentDataLoading = false,
    requestDataLoaded = weeklyDataLoaded,
    requestDataError = weeklyDataError,
    personalRefreshKey = 0,
    getEffectiveEndDate,
    services = DEFAULT_SERVICES,
    now: suppliedNow,
    readOnly = false,
    initialTab = 'mine',
}) {
    const effectiveServices = readOnly ? { ...services, ...READ_ONLY_WRITES } : services;
    const { getActiveMakeupRequests, getWeekMakeupRequests, createMakeupRequest, cancelMakeupRequest, changeMakeupRequest, completeMakeupRequest, getHolidays, getHoldingsByStudent, createMakeupWaitlist, getActiveMakeupWaitlists, updateMakeupWaitlistStatus, acceptMakeupWaitlist, declineMakeupWaitlist, onSeatFreed, processHolidayMakeupEndDate, keepMakeupWaitlistAfterOriginal, cancelAbsence, onSeatsFreedForDates, acceptSwapRequest, tryAutoSwap, releaseSiblingWaits } = effectiveServices;
    const [clockNow, setClockNow] = useState(() => new Date());
    const now = suppliedNow || clockNow;
    const [studentTab, setStudentTab] = useState(initialTab === 'all' ? 'all' : 'mine');
    const [personalReload, setPersonalReload] = useState(0);
    const [makeupDataState, setMakeupDataState] = useState('loading');
    const personalRequestKey = `${personalRefreshKey}:${personalReload}`;
    const loadedPersonalKey = useRef(personalRequestKey);
    const personalDataReady = makeupDataState === 'loaded' && loadedPersonalKey.current === personalRequestKey;
    const [flowStep, setFlowStep] = useState(null);
    const [flowTarget, setFlowTarget] = useState(null);
    const [flowWaiting, setFlowWaiting] = useState(false);
    const isRealStudent = user?.role !== 'coach';
    const modernStudent = isRealStudent && !forceMode;
    const studentRequestDataError = modernStudent
        ? requestDataError || weeklyDataError || (makeupDataState === 'error'
            ? '보강 정보를 불러오지 못했어요. 새로고침 후 다시 확인해주세요.'
            : !requestDataLoaded || !weeklyDataLoaded || studentDataLoading || !personalDataReady
            ? '최신 시간표 정보를 확인한 뒤 다시 신청해주세요.'
            : !studentData ? '수강 정보를 찾을 수 없어요. 등록 상태를 코치에게 확인해주세요.' : '')
        : '';
    const days = studentWeekDays(weekDates, 0, now);
    useEffect(() => {
        if (suppliedNow) return;
        const interval = setInterval(() => setClockNow(new Date()), 30000);
        return () => clearInterval(interval);
    }, [suppliedNow]);

    // ── 학생 전용 state ──
    const [showMakeupModal, setShowMakeupModal] = useState(false);
    const [selectedMakeupSlot, setSelectedMakeupSlot] = useState(null);
    const [selectedOriginalClass, setSelectedOriginalClass] = useState(null);
    // 이번 주 보강 이력 (cancelled 포함 — 주 수강 횟수별 쿼터 계산용)
    const [myWeekMakeupHistory, setMyWeekMakeupHistory] = useState([]);
    const makeupWeeklyLimit = useMemo(
        () => getMakeupWeeklyLimit(studentData, studentSchedule),
        [studentData, studentSchedule]
    );
    // 활성/완료 보강만 — 그리드/패널 렌더링용
    const activeMakeupRequests = useMemo(
        () => myWeekMakeupHistory.filter(m => m.status !== 'cancelled'),
        [myWeekMakeupHistory]
    );
    const [isSubmittingMakeup, setIsSubmittingMakeup] = useState(false);
    // '시간 변경'으로 다른 시간으로 옮기는 중인 보강
    const [changingMakeup, setChangingMakeup] = useState(null);

    // ── 만석 슬롯 보강 대기 ──
    const [activeWaitlists, setActiveWaitlists] = useState([]); // 전체 활성 대기 (슬롯별 대기 인원 표시용)
    const [showWaitlistRequest, setShowWaitlistRequest] = useState(false);
    const [waitlistSlot, setWaitlistSlot] = useState(null);            // { day, period, periodName, date }
    const [waitlistOriginalClass, setWaitlistOriginalClass] = useState(null);
    const [respondingWaitlist, setRespondingWaitlist] = useState(null); // notified 항목
    const [isSubmittingWaitlist, setIsSubmittingWaitlist] = useState(false);
    // 대기 신청 뒤 알림이 꺼져 있으면 띄우는 안내 — 'off' | 'denied' | 'unsupported' | 'enabling'
    const [pushPrompt, setPushPrompt] = useState(null);
    // '다른 시간으로 보강 변경' 중인 보강 대기 — 여석 칸을 고르면 대기를 정식 보강으로 바꾼다
    const [convertingWait, setConvertingWait] = useState(null);
    // 같은 원래 수업으로 한 번에 대기를 걸 만석 칸들 (최대 MAX_WAIT_TARGETS, 2026-11-12)
    const [waitPicks, setWaitPicks] = useState([]);
    const [waitDoneCount, setWaitDoneCount] = useState(0);

    const myWaitlists = useMemo(
        () => activeWaitlists.filter(w => w.studentName === user?.username),
        [activeWaitlists, user]
    );

    // 이번 주 보강 사용 횟수(취소 포함). 대기는 성공해야 1회로 센다(2026-11-11 사용자 결정).
    const myWeekCommitments = useMemo(() => countWeekMakeupUsage(myWeekMakeupHistory), [myWeekMakeupHistory]);
    const myQuotaUsed = myWeekCommitments;
    // 빈자리를 고를 수 있는 횟수가 있는가 — 시간 변경 중이면 첫 변경은 횟수를 다 썼어도 된다
    const quotaAllowsTarget = changingMakeup
        ? canAffordMakeupChange(changingMakeup, myQuotaUsed, makeupWeeklyLimit)
        : myQuotaUsed < makeupWeeklyLimit;

    const allHolidays = [...Object.entries(KOREAN_HOLIDAYS).map(([date, reason]) => ({ date, reason })), ...weekHolidays];
    // Sheets의 현재 홀딩도 보존하되 실제 선택 날짜가 있는 Firebase 홀딩을 먼저 쓴다.
    const personalHoldings = [...weekHoldings];
    for (const registration of [studentData, studentData?._prevRegistration, studentData?._nextRegistration].filter(Boolean)) {
        const startDate = studentDateISO(registration['홀딩 시작일']);
        const endDate = studentDateISO(registration['홀딩 종료일']);
        if (startDate && endDate && String(registration['홀딩 사용여부'] || '').startsWith('O') && !personalHoldings.some(item => item.studentName === user?.username && item.startDate === startDate && item.endDate === endDate)) personalHoldings.push({ studentName: user?.username, startDate, endDate });
    }
    const personalSessions = buildStudentWeek({ days, studentData, studentName: user?.username, makeups: myWeekMakeupHistory, holdings: personalHoldings, absences: weekAbsences, holidays: allHolidays, isClassDisabled, freeWorkoutByDate });
    // 정지 중이면 종료일 없이 남은 횟수(자율 전용 주간 차감 반영)만 보여준다.
    const membership = studentData?._pausedTotal !== undefined
        ? { remainingSessions: studentData._pausedTotal, endDate: null }
        : studentData && studentDateISO(getStudentField(studentData, '종료날짜')) ? calculateMembershipStats(studentData, weekHolidays) : null;
    if (membership?.endDate && getEffectiveEndDate) {
        const effective = getEffectiveEndDate(studentData, new Date(`${membership.endDate}T00:00:00`));
        if (effective) membership.endDate = formatDateISO(effective);
    }
    const validWaits = myWaitlists.filter(entry => isLiveWaitlist(entry, now));

    function changeStudentTab(tab) {
        setStudentTab(tab);
    }

    function chooseOriginal(session) {
        const original = { date: session.date, day: session.day, period: session.period, periodName: session.periodName };
        if (selectedOriginalClass?.date !== original.date || Number(selectedOriginalClass?.period) !== Number(original.period)) setWaitPicks([]);
        setSelectedOriginalClass(original);
        setWaitlistOriginalClass(original);
    }

    /** 골라 둔 옮길 수업을 다시 누르면 선택과 대기 체크를 모두 푼다(2026-11-12 사용자 요청) */
    function clearOriginal() {
        setSelectedOriginalClass(null);
        setWaitlistOriginalClass(null);
        setWaitPicks([]);
    }

    function startStudentMakeup(session) {
        if (!validateStudentDataReady()) return;
        setChangingMakeup(null);
        setConvertingWait(null);
        chooseOriginal(session);
        setStudentTab('all');
    }

    function closeStudentFlow() {
        if (isSubmittingMakeup || isSubmittingWaitlist) return;
        setFlowStep(null);
        setFlowTarget(null);
    }

    /** 대기 확인 창 → 이 칸은 체크해 둔 채 시간표로 돌아가 만석 칸을 더 고른다(2026-11-12 사용자 요청) */
    function startMultiWait() {
        if (isSubmittingWaitlist || !flowTarget || !selectedOriginalClass) return;
        setWaitPicks([flowTarget]);
        setStudentTab('all');
        setFlowStep(null);
        setFlowTarget(null);
    }

    function validateStudentOriginal(original, { forWait = false, adding = 1 } = {}) {
        if (!modernStudent) return true;
        if (!validateStudentDataReady()) return false;
        const session = personalSessions.find(item => item.date === original?.date && Number(item.period) === Number(original?.period));
        const error = !session ? '등록 기간 안의 원래 수업을 다시 선택해주세요.' : sourceUnavailableReason(session, { now: new Date(), quotaUsed: myWeekCommitments, quotaLimit: makeupWeeklyLimit, waits: validWaits, forWait, adding });
        if (error) { alert(error); return false; }
        return true;
    }

    function validateStudentDataReady() {
        if (studentRequestDataError) { alert(studentRequestDataError); return false; }
        return true;
    }

    async function retryStudentData() {
        setPersonalReload(value => value + 1);
        // 명단 오류도 복구해야 하므로 주간 Firestore 조회와 Sheets 조회를 함께 다시 한다.
        await Promise.allSettled([loadWeeklyData(), refreshStudents?.()]);
    }

    // 원래 시간표 칸(시트 D열 요일·교시)으로는 보강·대기 불가 — 등록 기간 밖 날짜 포함(2026-11-04)
    function isOwnSlot(slot) {
        return Boolean(slot) && isOwnTimetableSlot(studentData, slot.date, slot.day, slot.period);
    }

    // ── 보강 맞교환 (2026-11-11) ──
    // 현황판에서 내가 이 요청을 받아줄 수 있는가. 요청자 쪽 규칙은 대기를 걸 때 이미 확인됐다.
    function checkSwap(entry) {
        const session = mySessionForSwap(entry, personalSessions);
        if (!session) return { session: null, reason: '' };
        const target = entry.originalClass;
        const reason = sourceUnavailableReason(session, { now, quotaUsed: myQuotaUsed, quotaLimit: makeupWeeklyLimit, waits: validWaits })
            || (isOwnSlot(target) ? '내 원래 시간표 칸이라 받을 수 없어요.' : '')
            || (personalSessions.some(s => s.date === target.date && Number(s.period) === Number(target.period) && ['regular', 'makeup'].includes(s.type)) ? '그 시간엔 이미 내 수업이 있어요.' : '')
            || (wouldDoubleBookStudent(session, target.day, target.date) ? `${target.day}요일엔 정규 수업이 있어 그 시간으로 갈 수 없어요.` : '')
            || (isSlotLocked(target.day, Number(target.period)) ? '코치가 보강을 막아 둔 시간이에요.' : '')
            || (isMyHoldingDate?.(target.date) ? '홀딩 기간이라 받을 수 없어요.' : '');
        return { session, reason };
    }

    async function handleSwapAccept(entry, session) {
        if (readOnly) { alert('실데이터 조회 전용 화면에서는 신청·취소를 할 수 없습니다.'); return false; }
        if (!validateStudentDataReady()) return false;
        const { reason } = checkSwap(entry);
        if (reason) { alert(reason); return false; }
        if (!confirmEndDateShift(session, entry.originalClass)) return false;
        try {
            await acceptSwapRequest(entry, user.username, new Date(), { myLimit: makeupWeeklyLimit });
            alert(`맞교환 완료!\n${classLabel(session)} → ${classLabel(entry.originalClass)}\n${entry.studentName}님에게 알림을 보냈어요.`);
            setStudentTab('mine');
            await settleReloads([reloadMyWaitlists(), reloadStudentMakeups(), loadWeeklyData()]);
            return true;
        } catch (error) {
            alert(`맞교환 실패: ${error.message}`);
            await reloadMyWaitlists().catch(() => {});
            return false;
        }
    }

    function wouldDoubleBookStudent(original, day, date, makeups = activeMakeupRequests) {
        // 등록 교체가 주중에 있으면 대표 등록 한 행의 요일로 판단하지 않는다.
        // 종료일 뒤 날짜는 이번 주 수업 목록에 정규 수업이 없으므로 원래 시간표(합집합)로 본다 —
        // 마지막 수업(월4)을 종료 뒤 수5로 옮기면 재등록 시 수4와 겹친다(수강생68 11/16→11/18, 2026-11-18).
        const schedule = modernStudent && studentData && !isDateInAnyRegistration(studentData, date)
            ? timetableSlotsOn(studentData, date)
            : modernStudent && days.some(item => item.date === date)
                ? personalSessions.filter(item => item.origin?.date === item.date && Number(item.origin?.period) === item.period).map(item => ({ day: item.day, period: item.period }))
                : studentSchedule;
        return wouldDoubleBookDay(schedule, makeups, original, day, date);
    }

    async function reloadMyWaitlists() {
        const list = await getActiveMakeupWaitlists();
        setActiveWaitlists(list.map(normalizeWaitlistEntry));
    }

    // 해당 슬롯(날짜+요일+교시)의 유효 대기 인원 수
    function getSeatWaitCount(date, day, periodId) {
        if (!date) return 0;
        return activeWaitlists.filter(w =>
            w.date === date && w.day === day && w.period === periodId && isLiveWaitlist(w, now)
        ).length;
    }

    // 자리 안내(notified)를 받고 수락을 기다리는 다른 수강생 몫은 찬 자리로 센다(2026-11-03 사용자 결정).
    // 대기 알림 계산(onSeatFreed → resolveToTarget)은 안내 중 인원을 따로 빼므로 거기엔 getRawCellData를 넘긴다.
    function withHeldSeats(data, slot, waitlists = activeWaitlists) {
        const held = countHeldSeats(waitlists, slot, user?.username, now);
        if (!held) return data;
        const currentCount = data.currentCount + held;
        const availableSeats = Math.max(0, MAX_CAPACITY - currentCount);
        return { ...data, heldSeats: held, currentCount, availableSeats, isFull: availableSeats === 0 };
    }

    function getCellData(day, periodObj) {
        const data = getRawCellData(day, periodObj);
        const date = weekDates[day] ? weekDateToISO(weekDates[day]) : null;
        return date ? withHeldSeats(data, { date, day, period: periodObj.id }) : data;
    }

    async function syncHolidayMakeupEndDate(makeupRequests, referenceDate = null) {
        // 종료일을 시작일부터 다시 세므로 이미 끝난(completed) 휴일 보강도 함께 넘겨야 한다.
        // 빼면 휴일 보강을 두 번 했을 때 앞의 1회가 사라져 종료일이 1회 늦어진다(2026-12-31).
        const countedHolidayDates = (makeupRequests || [])
            .filter(m => ['active', 'completed'].includes(m.status))
            .map(m => m.originalClass?.date)
            .filter(Boolean);

        if (referenceDate && !countedHolidayDates.includes(referenceDate)) {
            countedHolidayDates.push(referenceDate);
        }

        if (countedHolidayDates.length === 0) {
            return { success: true, updated: false };
        }

        const [firebaseHolidays, holdings] = await Promise.all([getHolidays().catch(() => []), getHoldingsByStudent(user.username)]);
        return await processHolidayMakeupEndDate(
            user.username,
            countedHolidayDates,
            firebaseHolidays,
            referenceDate || countedHolidayDates[0],
            { holdings, makeups: makeupRequests || [] }
        );
    }

    // ── 보강 데이터 로드 ──
    useEffect(() => {
        if (!user?.username || user?.role === 'coach') return;
        let cancelled = false;
        setMakeupDataState('loading');
        async function loadStudentMakeupData() {
            try {
                // 세 조회는 서로 결과를 안 쓴다(getWeekMakeupRequests는 status 필터가 없어
                // 자동완료 전환에도 영향받지 않는다) → 병렬. 자동완료도 건별 독립이라 Promise.all.
                const { start, end } = getThisWeekRange();
                const [activeAndCompleted, thisWeekMakeups, waitlists] = await Promise.all([
                    getActiveMakeupRequests(user.username),
                    getWeekMakeupRequests(user.username, start, end),
                    getActiveMakeupWaitlists(),
                ]);
                if (cancelled) return;
                setMyWeekMakeupHistory(thisWeekMakeups);
                setActiveWaitlists(waitlists.map(normalizeWaitlistEntry));
                loadedPersonalKey.current = personalRequestKey;
                // 원래 수업이 시작된 내 대기는 자동 취소 (화면에서는 이미 isLiveWaitlist로 빠져 있다)
                if (!readOnly) waitlists
                    .filter(w => w.studentName === user.username && isReleasedByOriginalStart(w))
                    .forEach(w => updateMakeupWaitlistStatus(w.id, 'cancelled').catch(() => {}));
                setMakeupDataState('loaded');

                // 지난 보강 자동 완료 처리 (active → completed)
                await Promise.all((readOnly ? [] : activeAndCompleted)
                    .filter(m => m.status === 'active' && isClassWithinMinutes(m.makeupClass.date, m.makeupClass.period, 0))
                    .map(m => completeMakeupRequest(m.id)
                        .then(() => { m.status = 'completed'; })
                        .catch(err => console.error('수강생 보강 자동 완료 실패:', m.id, err))));
            } catch (error) {
                if (!cancelled) setMakeupDataState('error');
                console.error('Failed to load student makeup data:', error);
            }
        }
        loadStudentMakeupData();
        return () => { cancelled = true; };
        // 개인 조회는 공통 주간 자료/전체 명단을 기다리지 않는다. 주간 갱신 완료만으로
        // 재조회하지 않고, 직접 새로고침이나 신청 처리 후에 필요한 자료를 갱신한다.
    }, [user?.username, user?.role, personalRequestKey, completeMakeupRequest, getActiveMakeupRequests, getWeekMakeupRequests, getActiveMakeupWaitlists, updateMakeupWaitlistStatus, readOnly]);

    // ── 헬퍼 ──
    // 보강 자리가 비었을 때(취소·시간 변경) 대기 1순위에게 알림. 취소된 보강생은 아직 주간 상태에
    // 남아 currentCount에 잡히므로 1명 뺀 값이 실제 인원. 이번 주 슬롯이 아니면 1자리 가정(null).
    async function notifyMakeupSeatFreed(mc) {
        try {
            const periodObj = PERIODS.find(p => p.id === mc.period);
            const expectedDate = weekDates[mc.day] ? weekDateToISO(weekDates[mc.day]) : null;
            const seats = (periodObj && expectedDate === mc.date)
                ? Math.max(0, MAX_CAPACITY - (getRawCellData(mc.day, periodObj).currentCount - 1))
                : null;
            await onSeatFreed(mc.date, mc.day, mc.period, seats);
        } catch (e) {
            console.error('보강 대기 알림 트리거 실패:', e);
        }
    }

    // 원래 수업 슬롯이 지금 만석인지 — 보강으로 나간 본인은 이미 인원에서 빠져 있으므로
    // isFull이면 "돌아가면 정원 초과". 이번 주 화면 범위 밖이면 판단하지 않는다(false).
    function isOriginalSlotFull(originalClass) {
        if (!originalClass) return false;
        const periodObj = PERIODS.find(p => p.id === originalClass.period);
        const expectedDate = weekDates[originalClass.day] ? weekDateToISO(weekDates[originalClass.day]) : null;
        if (!periodObj || expectedDate !== originalClass.date) return false;
        return getCellData(originalClass.day, periodObj).isFull;
    }

    // 종료일(그 주 첫 수업일) 수업을 '두번째 수업일'보다 뒤로 옮기면 표시상 종료일이 당겨짐 — 안내(취소 가능).
    // 진행해도 되면 true.
    function confirmEndDateShift(originalClass, targetSlot) {
        const endISO = (() => {
            const ed = parseSheetDate(getStudentField(studentData, '종료날짜'));
            return ed ? formatDateISO(ed) : null;
        })();
        if (!endISO || originalClass.date !== endISO) return true;

        const scheduleStr = getStudentField(studentData, '요일 및 시간') || '';
        const secondISO = secondClassDayISO(scheduleStr, endISO);
        if (!secondISO || targetSlot.date <= secondISO) return true;

        const secondM = myWeekMakeupHistory.find(m =>
            m.originalClass?.date === secondISO && (m.status === 'active' || m.status === 'completed')
        );
        const capped = cappedEndForFirstClassMove({
            scheduleStr, endDateISO: endISO,
            firstMakeupISO: targetSlot.date,
            secondMakeupISO: secondM?.makeupClass?.date || null,
        });
        return window.confirm(
            `이 수업이 ${forceMode ? '해당 수강생의 ' : ''}마지막 수업이에요.\n` +
            `보강으로 옮기면 수강 종료일(마지막 수업)이 ${formatKoreanDate(capped.capISO)}로 변경됩니다.\n\n계속하시겠어요?`
        );
    }

    async function reloadStudentMakeups() {
        const { start, end } = getThisWeekRange();
        const thisWeekMakeups = await getWeekMakeupRequests(user.username, start, end);
        setMyWeekMakeupHistory(thisWeekMakeups);
    }

    // 저장은 이미 끝났으므로 다시 읽기 실패를 신청 실패로 알리지 않는다. 대신 새로고침 전까지 추가 신청을 막는다.
    async function settleReloads(reloads) {
        const failed = (await Promise.allSettled(reloads)).find(result => result.status === 'rejected');
        if (!failed) return;
        console.error('저장 후 다시 읽기 실패:', failed.reason);
        setMakeupDataState('error');
    }

    // 화면의 보강 내역은 낡았을 수 있어 저장 직전에 서버 기록으로 다시 본다. 조회 실패는 throw(저장하지 않음).
    async function assertMakeupStillAllowed(original) {
        const { start, end } = getThisWeekRange(new Date(`${original.date}T00:00:00`));
        const latest = await getWeekMakeupRequests(user.username, start, end);
        const moved = latest.some(m => m.status !== 'cancelled' && m.originalClass?.date === original.date && Number(m.originalClass?.period) === Number(original.period));
        if (!moved && (forceMode || countWeekMakeupUsage(latest) < makeupWeeklyLimit)) return;
        await settleReloads([reloadStudentMakeups()]);
        throw new Error(moved ? '이미 다른 시간으로 옮긴 수업이에요. 내 일정을 확인해주세요.' : `이번 주 보강 횟수(주 ${makeupWeeklyLimit}회)를 모두 사용했어요.`);
    }

    // ── 핸들러 ──
    function handleAvailableSeatClick(day, periodId, date) {
        if (user?.role === 'coach') return;
        if (!validateStudentDataReady()) return;

        if (isSlotLocked(day, periodId)) {
            alert('해당 시간은 코치에 의해 보강이 차단되었습니다.');
            return;
        }

        // 본인이 이 날짜 홀딩 중이면 보강 관련 클릭 전부 차단 (강제 모드에선 우회)
        if (!forceMode && isMyHoldingDate?.(date)) {
            alert('홀딩 기간 중에는 보강 신청을 할 수 없습니다.\n홀딩이 끝난 뒤 신청해주세요.');
            return;
        }

        // 주 수강 횟수만큼 당주 보강 신청 가능 (취소 내역도 소진으로 간주, 대기는 성공해야 1회)
        if (!forceMode && !quotaAllowsTarget) {
            alert(`보강은 주 ${makeupWeeklyLimit}회까지 신청 가능합니다.\n이번 주 보강 신청 내역(취소 포함)이 있어 추가 신청이 불가합니다.`);
            return;
        }

        const today = new Date();
        today.setHours(0, 0, 0, 0);
        if (new Date(date + 'T00:00:00') < today) {
            alert('과거 날짜로는 보강 신청을 할 수 없습니다.');
            return;
        }

        if (!forceMode && isClassWithinMinutes(date, periodId, 120)) {
            const period = PERIODS.find(p => p.id === periodId);
            alert(`${period?.name} 수업이 곧 시작됩니다.\n수업 시작 2시간 전까지만 보강 신청이 가능합니다.`);
            return;
        }

        // 이중 수강(원래 수업일이 있는 요일로 다른 날 수업을 옮겨오는 것)은 원래 수업 선택 후
        // 모달/제출 단계에서 wouldDoubleBookDay로 차단한다(같은 날 이동은 허용해야 하므로 여기선 막지 않음).
        const period = PERIODS.find(p => p.id === periodId);
        const slot = { day, period: periodId, periodName: period.name, date };

        // 시간 변경 중이면 원래 수업이 이미 정해져 있으므로 모달 없이 바로 교체한다.
        if (changingMakeup) {
            submitMakeupChange(slot);
            return;
        }
        if (convertingWait) {
            submitWaitConversion(slot);
            return;
        }

        setSelectedMakeupSlot(slot);
        if (modernStudent) {
            setFlowTarget(slot);
            setFlowWaiting(false);
            setFlowStep(selectedOriginalClass ? 'confirm' : 'source');
        } else setShowMakeupModal(true);
    }

    // 확정 직전 서버 최신 기록으로 그 칸이 아직 비어 있는지 다시 센다.
    // 화면을 오래 열어 둔 사이 다른 수강생이 자리를 채웠으면 정원(7명)을 넘기므로 막는다(2026-11-03 화5 8명 사례).
    async function isSeatStillOpen(slot) {
        if (!getFreshCellData) return true;
        let fresh;
        try {
            const [cell, waitlists] = await Promise.all([getFreshCellData(slot), getActiveMakeupWaitlists()]);
            fresh = cell && withHeldSeats(cell, slot, waitlists.map(normalizeWaitlistEntry));
        } catch (error) {
            console.error('최신 자리 확인 실패:', error);
            alert('최신 자리 정보를 확인하지 못했어요.\n잠시 후 다시 시도해주세요.');
            return false;
        }
        if (!fresh?.isFull) return true;
        alert(`그 사이 ${classLabel(slot)} 자리가 다 찼어요.\n시간표를 새로 불러올게요. 다른 시간을 선택해주세요.`);
        loadWeeklyData?.()?.catch(() => {});
        return false;
    }

    async function handleMakeupSubmit() {
        if (readOnly) { alert('실데이터 조회 전용 화면에서는 신청·취소를 할 수 없습니다.'); return; }
        if (!selectedOriginalClass || !selectedMakeupSlot) return;
        if (!validateStudentOriginal(selectedOriginalClass)) return;
        if (modernStudent && (isClassWithinMinutes(selectedMakeupSlot.date, selectedMakeupSlot.period, 120) || isSlotLocked(selectedMakeupSlot.day, selectedMakeupSlot.period) || isMyHoldingDate?.(selectedMakeupSlot.date))) {
            alert('선택한 보강 수업을 지금 신청할 수 없어요. 다른 시간을 선택해주세요.');
            return;
        }

        if (selectedOriginalClass.day === selectedMakeupSlot.day &&
            selectedOriginalClass.period === selectedMakeupSlot.period &&
            selectedOriginalClass.date === selectedMakeupSlot.date) {
            alert('같은 수업으로 보강 신청할 수 없습니다.\n다른 시간을 선택해주세요.');
            return;
        }

        if (isOwnSlot(selectedMakeupSlot)) {
            alert(OWN_TIMETABLE_SLOT_MESSAGE);
            return;
        }

        // 이중·교차 수강 방지: 다른 날 수업을 정규 수업이 있는 요일로 옮기면 차단 — 그 요일 수업을 비웠어도(같은 날 이동만 허용)
        if (wouldDoubleBookStudent(selectedOriginalClass, selectedMakeupSlot.day, selectedMakeupSlot.date)) {
            alert('그 요일은 원래 수업이 있는 날이에요.\n그날 수업은 같은 날 다른 시간으로만 옮길 수 있어요.\n다른 요일을 선택해주세요.');
            return;
        }

        if (!forceMode && isClassWithinMinutes(selectedOriginalClass.date, selectedOriginalClass.period, 120)) {
            alert(`${selectedOriginalClass.day}요일 ${selectedOriginalClass.periodName} 수업이 이미 시작되었거나 곧 시작됩니다.\n원래 수업 시작 2시간 전까지만 보강 신청이 가능합니다.`);
            return;
        }

        if (!forceMode && isMyHoldingDate?.(selectedOriginalClass.date)) {
            alert('홀딩 기간 중인 수업은 보강 신청할 수 없습니다.\n홀딩이 끝난 뒤 신청해주세요.');
            return;
        }

        if (!confirmEndDateShift(selectedOriginalClass, selectedMakeupSlot)) return;

        setIsSubmittingMakeup(true);
        try {
            if (!(await isSeatStillOpen(selectedMakeupSlot))) return;
            await assertMakeupStillAllowed(selectedOriginalClass);
            await createMakeupRequest(user.username, selectedOriginalClass, selectedMakeupSlot);
            let endDateMessage = '';
            try {
                const activeAndCompleted = await getActiveMakeupRequests(user.username);
                const endDateResult = await syncHolidayMakeupEndDate(activeAndCompleted, selectedOriginalClass.date);
                if (endDateResult.updated && endDateResult.newEndDate) {
                    endDateMessage = `\n새 종료일: ${endDateResult.newEndDate}`;
                    await refreshStudents?.();
                }
            } catch (endDateError) {
                console.error('휴일 보강 종료일 재계산 실패:', endDateError);
                // 휴일 수업을 옮긴 게 아니면 종료일은 바뀌지 않으므로 알릴 것이 없다.
                if (allHolidays.some(item => item.date === selectedOriginalClass.date)) endDateMessage = `\n※ 보강 신청은 완료되었지만 종료일 자동 조정에 실패했습니다. 코치에게 문의해주세요.${endDateError?.message ? `\n사유: ${endDateError.message}` : ''}`;
            }

            alert(`보강 신청 완료!\n${selectedOriginalClass.day}요일 ${selectedOriginalClass.periodName} → ${selectedMakeupSlot.day}요일 ${selectedMakeupSlot.periodName}${endDateMessage}`);
            await settleReloads([reloadStudentMakeups(), loadWeeklyData()]);
            setShowMakeupModal(false);
            setSelectedMakeupSlot(null);
            setSelectedOriginalClass(null);
            setFlowStep(null);
            setFlowTarget(null);
            setStudentTab('mine');
        } catch (error) {
            alert(`보강 신청 실패: ${error.message}`);
        } finally {
            setIsSubmittingMakeup(false);
        }
    }

    async function handleMakeupCancel(makeupId) {
        if (readOnly) { alert('실데이터 조회 전용 화면에서는 신청·취소를 할 수 없습니다.'); return; }
        if (!validateStudentDataReady()) return;
        if (!makeupId) return;
        const makeup = activeMakeupRequests.find(m => m.id === makeupId);
        // 맞교환한 보강은 상대가 이미 내 자리에 들어와 있어 취소하면 정원을 넘긴다(2026-11-11 사용자 결정)
        if (!forceMode && makeup?.swapWith) {
            alert(`${makeup.swapWith}님과 맞교환한 수업이라 취소하거나 바꿀 수 없어요.`);
            return;
        }
        if (!forceMode && makeup && isClassWithinMinutes(makeup.makeupClass.date, makeup.makeupClass.period, 60)) {
            alert('보강 수업 시작 1시간 전부터는 보강 취소가 불가합니다.');
            return;
        }
        // 보강으로 비운 원래 자리는 그 사이 다른 수강생이 채울 수 있다. 그 상태로 그냥 취소하면
        // 원래 수업이 정원(7명)을 넘기므로, 취소 대신 '다른 시간으로 변경'만 허용한다.
        const mo = makeup?.originalClass;
        const remaining = Math.max(0, makeupWeeklyLimit - myWeekCommitments);
        // 원래 수업이 이미 시작됐으면 취소해도 돌아갈 수업이 없다 — 그 수업은 그대로 소진된다(2026-12-24).
        const originalStarted = Boolean(mo) && isClassWithinMinutes(mo.date, mo.period, 0);
        const canChange = canAffordMakeupChange(makeup, myWeekCommitments, makeupWeeklyLimit);
        if (!forceMode && makeup && !originalStarted && isOriginalSlotFull(mo)) {
            if (!canChange) {
                alert(`원래 수업(${mo.day}요일 ${mo.periodName})이 지금 만석이라 돌아갈 자리가 없어요.\n`
                    + '이번 주 보강 횟수도 모두 사용해 시간 변경도 어렵습니다.\n코치에게 문의해주세요.');
                return;
            }
            if (!confirm(`원래 수업(${mo.day}요일 ${mo.periodName})이 지금 만석이라 돌아갈 자리가 없어요.\n\n`
                + '대신 보강을 다른 시간으로 옮길 수 있어요.\n확인을 누른 뒤 여석이 있는 칸을 선택해주세요.')) return;
            startMakeupChange(makeupId);
            return;
        }
        const cancelMsg = originalStarted ? `원래 수업(${mo.day}요일 ${mo.periodName})이 이미 지나 돌아갈 수업이 없어요.\n`
            + '지금 취소하면 이 수업 1회는 사라지고, 종료일도 늘어나지 않아요.\n\n'
            + (canChange ? '못 오시는 거라면 취소 대신 [시간 변경]으로 다른 시간에 들으실 수 있어요.\n\n' : '')
            + '그래도 보강을 취소할까요?'
            : '이 보강 신청을 취소하시겠습니까?\n\n'
            + (mo ? `취소하면 원래 수업(${mo.day}요일 ${mo.periodName})에 출석하셔야 해요.\n` : '')
            + '보강은 취소해도 이번 주 횟수가 복구되지 않습니다.\n'
            + (remaining > 0
                ? `(이번 주 남은 보강 ${remaining}회 — 다른 시간으로 다시 신청하실 수 있어요)`
                : '(이번 주 남은 보강 0회 — 다시 신청할 수 없어요)');
        if (!confirm(cancelMsg)) return;
        try {
            await cancelMakeupRequest(makeupId);

            // 보강 취소로 빠진 자리 → 대기자 알림 (실제 여석 기준, 만석 오알림 방지)
            if (makeup) await notifyMakeupSeatFreed(makeup.makeupClass);

            alert('보강 신청이 취소되었습니다.');
            await settleReloads([reloadStudentMakeups(), loadWeeklyData()]);
        } catch (error) {
            alert(`보강 신청 취소 실패: ${error.message}`);
        }
    }

    /** 보강 '시간 변경' 시작 — 보강 시간표에서 옮길 빈자리를 고르게 한다(2026-12-24 사용자 결정). */
    function startMakeupChange(makeupId) {
        if (readOnly) { alert('실데이터 조회 전용 화면에서는 신청·취소를 할 수 없습니다.'); return; }
        if (!validateStudentDataReady() || isSubmittingMakeup) return;
        const makeup = activeMakeupRequests.find(m => m.id === makeupId);
        const error = makeupChangeError(makeup);
        if (error) { alert(error); return; }
        setConvertingWait(null);
        clearOriginal();
        setFlowStep(null);
        setFlowTarget(null);
        setChangingMakeup(makeup);
        if (modernStudent) setStudentTab('all');
    }

    function makeupChangeError(makeup) {
        if (!makeup || makeup.status !== 'active') return '이미 바뀌었거나 끝난 보강이에요.';
        if (makeup.swapWith) return `${makeup.swapWith}님과 맞교환한 수업이라 취소하거나 바꿀 수 없어요.`;
        if (forceMode) return '';
        if (isClassWithinMinutes(makeup.makeupClass.date, makeup.makeupClass.period, 60)) return '보강 수업 시작 1시간 전부터는 시간을 바꿀 수 없어요.';
        if (!canAffordMakeupChange(makeup, myWeekCommitments, makeupWeeklyLimit)) return '이 보강은 이미 한 번 바꿨고, 이번 주 보강 횟수도 모두 사용해 더 바꿀 수 없어요.';
        return '';
    }

    /**
     * '보강 시간 변경' — 새 보강 생성과 기존 보강 취소를 한 번에 처리한다.
     * 원래 수업은 그대로이므로 종료일 재계산(휴일 보강)은 결과가 같아 생략.
     */
    async function submitMakeupChange(newSlot) {
        if (readOnly) { alert('실데이터 조회 전용 화면에서는 신청·취소를 할 수 없습니다.'); return; }
        if (!validateStudentDataReady()) return;
        const target = changingMakeup;
        if (!target) return;
        const changeError = makeupChangeError(target);
        if (changeError) { alert(changeError); setChangingMakeup(null); return; }
        const oc = target.originalClass;
        const mc = target.makeupClass;
        const free = isFreeMakeupChange(target);

        if (newSlot.day === mc.day && newSlot.period === mc.period && newSlot.date === mc.date) {
            alert('지금 신청된 보강과 같은 시간이에요.\n다른 시간을 선택해주세요.');
            return;
        }
        if (newSlot.day === oc.day && newSlot.period === oc.period && newSlot.date === oc.date) {
            alert('같은 수업으로 보강 신청할 수 없습니다.\n다른 시간을 선택해주세요.');
            return;
        }
        if (isOwnSlot(newSlot)) {
            alert(OWN_TIMETABLE_SLOT_MESSAGE);
            return;
        }
        // 옮기려는 보강 자신은 이중 수강 판정에서 제외 — 그 자리는 곧 비운다.
        const otherMakeups = activeMakeupRequests.filter(m => m.id !== target.id);
        if (wouldDoubleBookStudent(oc, newSlot.day, newSlot.date, otherMakeups)) {
            alert('그 요일은 원래 수업이 있는 날이에요.\n그날 수업은 같은 날 다른 시간으로만 옮길 수 있어요.\n다른 요일을 선택해주세요.');
            return;
        }
        if (!confirmEndDateShift(oc, newSlot)) return;
        if (!confirm(`보강 시간을 옮길까요?\n\n${mc.day}요일 ${mc.periodName} → ${newSlot.day}요일 ${newSlot.periodName}\n`
            + `(원래 수업: ${oc.day}요일 ${oc.periodName})\n\n${free ? '※ 이번 변경은 보강 횟수에 포함되지 않아요. 다음 변경부터는 1회로 계산돼요.' : '※ 이번 변경은 이번 주 보강 1회로 계산돼요.'}`)) return;

        setIsSubmittingMakeup(true);
        try {
            if (!(await isSeatStillOpen(newSlot))) return;
            await changeMakeupRequest(target.id, newSlot, free);
            await notifyMakeupSeatFreed(mc); // 비운 기존 보강 자리 → 대기자 알림
            setChangingMakeup(null);
            if (modernStudent) setStudentTab('mine');
            alert(`보강 시간이 변경되었습니다!\n${newSlot.day}요일 ${newSlot.periodName}`);
            await settleReloads([reloadStudentMakeups(), loadWeeklyData()]);
        } catch (error) {
            alert(`보강 시간 변경 실패: ${error.message}`);
        } finally {
            setIsSubmittingMakeup(false);
        }
    }

    // ── 보강 대기 핸들러 ──
    function openWaitlistRequest(day, periodId, date) {
        if (!validateStudentDataReady()) return;
        if (isSlotLocked(day, periodId)) {
            alert('해당 시간은 코치에 의해 보강이 차단되었습니다.');
            return;
        }
        if (!forceMode && isMyHoldingDate?.(date)) {
            alert('홀딩 기간 중에는 보강 대기를 신청할 수 없습니다.');
            return;
        }
        const today = new Date();
        today.setHours(0, 0, 0, 0);
        if (new Date(date + 'T00:00:00') < today) {
            alert('과거 날짜로는 대기 신청을 할 수 없습니다.');
            return;
        }
        if (isClassWithinMinutes(date, periodId, 0)) {
            alert('이미 시작된 수업입니다.');
            return;
        }
        // 대기는 성공해야 1회지만, 이미 다 썼으면 자리가 나도 수락할 수 없으므로 미리 차단.
        if (!forceMode && myWeekCommitments >= makeupWeeklyLimit) {
            alert(`이번 주 보강 횟수(주 ${makeupWeeklyLimit}회)를 모두 사용하셔서 대기 신청을 할 수 없어요.`);
            return;
        }
        // 이중 수강 차단은 원래 수업 선택 후(대기 모달·수락 단계)에서 처리 — 같은 날 이동은 허용해야 하므로.
        const period = PERIODS.find(p => p.id === periodId);
        const slot = { day, period: periodId, periodName: period?.name || '', date };
        if (!modernStudent && !confirm(`이 시간은 현재 만석입니다.\n${day}요일 ${period?.name}에 보강 대기를 신청하시겠습니까?\n자리가 나면 선착순으로 문자 안내를 드립니다.`)) return;
        if (modernStudent && selectedOriginalClass) {
            toggleWaitPick(slot);
            return;
        }
        setWaitlistSlot(slot);
        if (modernStudent) {
            setWaitPicks([]);
            setWaitlistOriginalClass(selectedOriginalClass);
            setFlowTarget(slot);
            setFlowWaiting(true);
            setFlowStep(selectedOriginalClass ? 'confirm' : 'source');
        } else { setWaitlistOriginalClass(null); setShowWaitlistRequest(true); }
    }

    /** 대기할 만석 칸 고르기/해제 — 같은 원래 수업으로 최대 MAX_WAIT_TARGETS곳 (이미 건 대기 포함) */
    function toggleWaitPick(slot) {
        const same = item => item.date === slot.date && Number(item.period) === Number(slot.period);
        if (waitPicks.some(same)) { setWaitPicks(waitPicks.filter(item => !same(item))); return; }
        const reason = waitTargetError(selectedOriginalClass, slot);
        if (reason) { alert(reason); return; }
        if (!validateStudentOriginal(selectedOriginalClass, { forWait: true, adding: waitPicks.length + 1 })) return;
        setWaitPicks([...waitPicks, slot].sort((a, b) => classStartMs(a) - classStartMs(b)));
    }

    function waitTargetError(original, slot) {
        if (!original || !slot) return '옮길 수업을 먼저 선택해주세요.';
        if (isOwnSlot(slot)) return OWN_TIMETABLE_SLOT_MESSAGE;
        if (original.date === slot.date && Number(original.period) === Number(slot.period)) return '원래 수업과 다른 시간을 선택해주세요.';
        if (isClassWithinMinutes(slot.date, slot.period, 0) || isSlotLocked(slot.day, slot.period) || isMyHoldingDate?.(slot.date)) return `${classLabel(slot)}은 지금 대기를 신청할 수 없어요.`;
        if (wouldDoubleBookStudent(original, slot.day, slot.date)) return `${classLabel(slot)} — 이날 이미 다른 수업이 있어요.`;
        return '';
    }

    function openWaitPicksConfirm() {
        if (!waitPicks.length || !selectedOriginalClass) return;
        setWaitlistOriginalClass(selectedOriginalClass);
        setWaitlistSlot(waitPicks[0]);
        setFlowTarget(waitPicks[0]);
        setFlowWaiting(true);
        setFlowStep('confirm');
    }

    async function handleWaitlistRequestSubmit() {
        if (readOnly) { alert('실데이터 조회 전용 화면에서는 신청·취소를 할 수 없습니다.'); return; }
        if (!waitlistOriginalClass || !waitlistSlot) return;
        const targets = modernStudent && waitPicks.length ? waitPicks : [waitlistSlot];
        if (!validateStudentOriginal(waitlistOriginalClass, { forWait: true, adding: targets.length })) return;
        for (const target of targets) {
            const error = modernStudent ? waitTargetError(waitlistOriginalClass, target) : isOwnSlot(target) ? OWN_TIMETABLE_SLOT_MESSAGE : '';
            if (error) { alert(error); return; }
        }
        setIsSubmittingWaitlist(true);
        try {
            const phone = String(getStudentField(studentData, '핸드폰') || '').trim();
            // 칸마다 대기 문서 하나(같은 원래 수업 = 한 묶음). 하나가 성사되면 나머지는 취소된다.
            const createdIds = [];
            for (const target of targets) {
                const created = await createMakeupWaitlist(user.username, phone, target, waitlistOriginalClass, makeupWeeklyLimit);
                createdIds.push(typeof created === 'string' ? created : created?.id);
            }
            // 서로 상대 칸을 원하는 대기가 이미 있으면 바로 맞교환(자동 맞교환). 실패해도 대기는 그대로 둔다.
            let swapped = null;
            for (const createdId of createdIds.filter(Boolean)) {
                if (swapped || !tryAutoSwap) break;
                try {
                    swapped = await tryAutoSwap(createdId, user.username);
                } catch (swapError) {
                    console.error('자동 맞교환 실패(대기는 유지):', swapError);
                }
            }
            if (swapped) {
                alert(`맞교환 완료!\n${classLabel(waitlistOriginalClass)} → ${classLabel(swapped.partner.originalClass)}\n같은 자리를 바꾸고 싶던 ${swapped.partner.studentName}님과 바로 자리를 바꿨어요.${targets.length > 1 ? '\n함께 걸었던 다른 대기는 취소됐어요.' : ''}`);
                await reloadStudentMakeups().catch(() => {});
                loadWeeklyData?.()?.catch?.(() => {});
            } else {
                const pushState = await currentPushState();
                if (pushState === 'on') alert(`보강 대기 신청 완료!${targets.length > 1 ? ` (${targets.length}곳)\n그중 먼저 성사되는 한 곳으로 옮겨지고 나머지는 취소돼요.` : ''}\n자리가 나면 앱 알림으로 안내드립니다 (선착순).\n이번 주 맞교환 목록에도 올라가요.`);
                else { setWaitDoneCount(targets.length); setPushPrompt(pushState); }
            }
            setShowWaitlistRequest(false);
            setWaitlistSlot(null);
            setWaitlistOriginalClass(null);
            setSelectedOriginalClass(null);
            setWaitPicks([]);
            setFlowStep(null);
            setFlowTarget(null);
            setStudentTab('mine');
            await settleReloads([reloadMyWaitlists()]);
        } catch (error) {
            alert(`대기 신청 실패: ${error.message}`);
        } finally {
            setIsSubmittingWaitlist(false);
        }
    }

    async function currentPushState() {
        const available = await isPushAvailable();
        const permission = getPushPermission();
        const token = available && permission === 'granted' ? await initPush(user.username) : null;
        return resolvePushState({ available, permission, token });
    }

    // 아이폰은 사용자 제스처 안에서만 권한 팝업이 뜨므로 버튼 클릭 핸들러에서 바로 요청한다.
    async function enablePushFromPrompt() {
        setPushPrompt('enabling');
        const token = await initPush(user.username, true);
        if (token) {
            setPushPrompt(null);
            alert('알림이 켜졌어요. 보강 자리가 나면 바로 알려드릴게요.');
            return;
        }
        const state = await currentPushState();
        setPushPrompt(state === 'on' ? null : state);
    }

    function handleWaitlistChipClick(entry) {
        if (readOnly) { alert('실데이터 조회 전용 화면에서는 신청·취소를 할 수 없습니다.'); return; }
        if (!validateStudentDataReady()) return;
        // 만료된 자리 안내 — 어느 경로로 클릭되든 정리 후 재신청 가능 상태로 전환
        if (entry.status === 'notified' && isNotificationExpired(entry)) {
            updateMakeupWaitlistStatus(entry.id, 'expired').catch(() => {});
            setActiveWaitlists(prev => prev.filter(w => w.id !== entry.id));
            alert('이전 자리 안내의 수락 시간이 지나 만료되었습니다.\n만석 칸을 다시 누르면 새로 대기 신청할 수 있습니다.');
            return;
        }
        if (entry.status === 'notified') {
            setRespondingWaitlist(entry);
            return;
        }
        if (entry.status === 'waiting') {
            // 같은 원래 수업으로 건 다른 칸 대기가 남아 있으면 '대기 유지' 결석은 그대로 둔다(묶음이 함께 쓴다).
            const othersLeft = siblingWaits(entry, validWaits, now).length > 0;
            const restoresOriginal = entry.keepAfterOriginal && !isOriginalClassStarted(entry) && !othersLeft;
            const message = restoresOriginal
                ? '이 시간의 보강 대기를 취소하시겠습니까?\n원래 수업의 결석 처리도 함께 취소되어 원래 수업에 나오시면 됩니다.'
                : '이 시간의 보강 대기를 취소하시겠습니까?';
            if (confirm(message)) {
                updateMakeupWaitlistStatus(entry.id, 'cancelled')
                    .then(() => othersLeft ? null : releaseKeptAbsence(entry))
                    .then(reloadMyWaitlists)
                    .catch(err => alert(`대기 취소 실패: ${err.message}`));
            }
        }
    }

    /** 대기 묶음 전체 취소 (같은 원래 수업으로 건 여러 칸) */
    async function handleCancelWaitGroup(entries) {
        if (readOnly) { alert('실데이터 조회 전용 화면에서는 신청·취소를 할 수 없습니다.'); return; }
        if (!validateStudentDataReady() || !entries?.length) return;
        const first = entries[0];
        const restoresOriginal = first.keepAfterOriginal && !isOriginalClassStarted(first);
        if (!confirm(`${classLabel(first.originalClass)} 수업으로 건 대기 ${entries.length}곳을 모두 취소할까요?${restoresOriginal ? '\n원래 수업의 결석 처리도 함께 취소되어 원래 수업에 나오시면 됩니다.' : ''}`)) return;
        try {
            await Promise.all(entries.map(entry => updateMakeupWaitlistStatus(entry.id, 'cancelled')));
            // 자리 안내 중이던 칸은 다음 순번에게
            entries.filter(entry => entry.status === 'notified').forEach(entry => onSeatFreed?.(entry.date, entry.day, entry.period)?.catch?.(() => {}));
            await releaseKeptAbsence(first);
        } catch (err) {
            alert(`대기 취소 실패: ${err.message}`);
        }
        await reloadMyWaitlists().catch(() => {});
    }

    /** 묶음 중 하나가 보강으로 확정되면 나머지 칸 대기는 취소한다(묶음 = 보강 1회). 실패해도 보강은 유지. */
    function releaseSiblings(entry) {
        releaseSiblingWaits?.(entry)?.catch?.(err => console.error('대기 묶음 정리 실패(보강은 확정됨):', err));
    }

    // '대기 유지'로 만든 결석은 원래 수업 시작 전에 대기를 그만두면 되돌린다(원래 수업에 나올 수 있게).
    // 원래 수업이 지난 뒤면 그 수업은 소진이라 결석을 그대로 둔다.
    async function releaseKeptAbsence(entry) {
        if (!entry.keepAfterOriginal || !entry.keptAbsenceId || isOriginalClassStarted(entry)) return;
        await cancelAbsence?.(entry.keptAbsenceId);
        loadWeeklyData?.();
    }

    function startWaitConversion(entry) {
        if (readOnly) { alert('실데이터 조회 전용 화면에서는 신청·취소를 할 수 없습니다.'); return; }
        if (!validateStudentDataReady() || isSubmittingWaitlist) return;
        if (!canConvertWaitToMakeup(entry)) { alert('원래 수업이 이미 시작되어 보강으로 바꿀 수 없습니다.'); reloadMyWaitlists(); return; }
        setChangingMakeup(null);
        setSelectedOriginalClass(null);
        setFlowStep(null);
        setFlowTarget(null);
        setConvertingWait(entry);
        setStudentTab('all');
    }

    /**
     * 보강 대기 → 여석 있는 다른 시간 정식 보강 (2026-10-30 사용자 결정).
     * 원래 수업 2시간 전 마감은 면제(원래 수업 시작 전까지), 보강 수업 쪽 마감은 일반 규칙 그대로.
     * 새 보강을 먼저 만들고 대기를 취소한다 — 중간에 실패해도 대기는 남는다.
     */
    async function submitWaitConversion(slot) {
        if (readOnly) { alert('실데이터 조회 전용 화면에서는 신청·취소를 할 수 없습니다.'); return; }
        if (!validateStudentDataReady() || isSubmittingMakeup) return;
        const entry = convertingWait;
        if (!entry) return;
        const oc = entry.originalClass;
        if (!canConvertWaitToMakeup(entry)) {
            alert('원래 수업이 이미 시작되어 보강으로 바꿀 수 없습니다.');
            setConvertingWait(null);
            await reloadMyWaitlists();
            return;
        }
        if (slot.date === oc.date && Number(slot.period) === Number(oc.period)) {
            alert('같은 수업으로 보강 신청할 수 없습니다.\n다른 시간을 선택해주세요.');
            return;
        }
        if (isOwnSlot(slot)) {
            alert(OWN_TIMETABLE_SLOT_MESSAGE);
            return;
        }
        if (wouldDoubleBookStudent(oc, slot.day, slot.date)) {
            alert('그 요일은 원래 수업이 있는 날이에요.\n그날 수업은 같은 날 다른 시간으로만 옮길 수 있어요.\n다른 요일을 선택해주세요.');
            return;
        }
        const duplicateOriginal = activeMakeupRequests.some(m =>
            m.status === 'active' && m.originalClass.date === oc.date && Number(m.originalClass.period) === Number(oc.period)
        );
        if (duplicateOriginal) {
            alert('이 원래 수업은 이미 다른 보강으로 옮겨져 있습니다.');
            return;
        }
        if (!confirmEndDateShift(oc, slot)) return;
        if (!confirm(`보강 대기를 다른 시간 보강으로 바꿀까요?\n\n${classLabel(oc)} → ${classLabel(slot)}\n`
            + `(대기하던 ${classLabel(entry)}는 취소돼요)\n\n※ 이번 주 보강 1회를 사용해요 (변경 후 ${myWeekCommitments + 1}/${makeupWeeklyLimit}회).`)) return;

        setIsSubmittingMakeup(true);
        try {
            if (!(await isSeatStillOpen(slot))) return;
            await assertMakeupStillAllowed(oc);
            await createMakeupRequest(user.username, oc, slot);
            try {
                await updateMakeupWaitlistStatus(entry.id, 'cancelled');
            } catch (statusError) {
                // 보강은 이미 확정됨 — 원래 수업이 보강이동이라 대기는 시작 시각에 백스톱이 정리한다
                console.error('보강 대기 취소 실패 (보강은 생성됨):', entry.id, statusError);
            }
            releaseSiblings(entry);
            if (entry.keepAfterOriginal && entry.keptAbsenceId) {
                // '대기 유지'로 만든 결석은 보강이동으로 바뀌었으므로 지운다(자리는 이미 비어 있음).
                await cancelAbsence?.(entry.keptAbsenceId)?.catch(err => console.error('대기 유지 결석 정리 실패:', err));
            } else {
                // 원래 수업 자리가 새로 비었다 → 그 수업 대기자에게 안내
                onSeatsFreedForDates?.([oc.date], `${oc.day}${oc.period}`)?.catch(e => console.error('보강 대기 알림 트리거 실패:', e));
            }
            let endDateMessage = '';
            try {
                const activeAndCompleted = await getActiveMakeupRequests(user.username);
                const endDateResult = await syncHolidayMakeupEndDate(activeAndCompleted, oc.date);
                if (endDateResult.updated && endDateResult.newEndDate) {
                    endDateMessage = `\n새 종료일: ${endDateResult.newEndDate}`;
                    await refreshStudents?.();
                }
            } catch (endDateError) {
                console.error('대기 → 보강 변경 후 종료일 재계산 실패:', endDateError);
            }
            setConvertingWait(null);
            setStudentTab('mine');
            alert(`보강으로 변경되었습니다!\n${classLabel(oc)} → ${classLabel(slot)}${endDateMessage}`);
            await settleReloads([reloadMyWaitlists(), reloadStudentMakeups(), loadWeeklyData()]);
        } catch (error) {
            alert(`보강 변경 실패: ${error.message}`);
        } finally {
            setIsSubmittingMakeup(false);
        }
    }

    async function handleKeepAfterOriginal(entry) {
        if (readOnly) { alert('실데이터 조회 전용 화면에서는 신청·취소를 할 수 없습니다.'); return; }
        if (!validateStudentDataReady() || isSubmittingWaitlist || !keepMakeupWaitlistAfterOriginal) return;
        if (isOriginalClassStarted(entry)) { alert('원래 수업이 이미 시작되어 선택할 수 없습니다.'); await reloadMyWaitlists(); return; }
        if (!confirm(`원래 수업(${classLabel(entry.originalClass)})은 결석 처리되고, 그 자리는 다른 수강생에게 열려요.\n\n${classLabel(entry)} 보강 자리가 나면 알림을 드려요.\n끝내 자리가 안 나면 원래 수업은 소진돼요(종료일 연장 없음).\n\n원래 수업을 빠지고 대기를 유지할까요?`)) return;
        setIsSubmittingWaitlist(true);
        try {
            await keepMakeupWaitlistAfterOriginal(entry, siblingWaits(entry, validWaits, now).map(item => item.id));
            alert('원래 수업은 결석 처리되었고, 보강 대기는 유지됩니다.');
            const { date, day, period } = entry.originalClass;
            onSeatsFreedForDates?.([date], `${day}${period}`)?.catch(e => console.error('보강 대기 알림 트리거 실패:', e));
            await settleReloads([reloadMyWaitlists(), loadWeeklyData?.()]);
        } catch (error) {
            alert(`처리 실패: ${error.message}`);
        } finally {
            setIsSubmittingWaitlist(false);
        }
    }

    async function handleWaitlistAccept() {
        if (readOnly) { alert('실데이터 조회 전용 화면에서는 신청·취소를 할 수 없습니다.'); return; }
        if (!validateStudentDataReady()) return;
        const entry = respondingWaitlist;
        if (!entry || isSubmittingWaitlist) return;
        if (isNotificationExpired(entry)) {
            alert('수락 가능 시간이 지났습니다. 다음 기회에 다시 신청해주세요.');
            setRespondingWaitlist(null);
            await reloadMyWaitlists();
            return;
        }
        // 원래 수업이 이미 시작/종료된 경우 — 출석한 수업을 보강으로 옮길 수 없음
        // ('원래 수업 빠지고 대기 유지'를 고른 대기는 원래 수업이 결석 처리돼 있으므로 예외)
        if (!entry.keepAfterOriginal && isClassWithinMinutes(entry.originalClass.date, entry.originalClass.period, 0)) {
            alert('옮기려던 원래 수업이 이미 시작되어 수락할 수 없습니다.');
            updateMakeupWaitlistStatus(entry.id, 'expired').catch(() => {});
            setRespondingWaitlist(null);
            await reloadMyWaitlists();
            return;
        }
        if (!forceMode && myWeekCommitments >= makeupWeeklyLimit) {
            alert(`보강은 주 ${makeupWeeklyLimit}회까지 가능합니다.\n이번 주 보강 한도를 모두 사용해 수락할 수 없습니다.`);
            return;
        }
        // 같은 원래 수업으로 이미 보강을 신청한 경우 중복 생성 방지
        const duplicateOriginal = activeMakeupRequests.some(m =>
            m.status === 'active' &&
            m.originalClass.date === entry.originalClass.date &&
            m.originalClass.day === entry.originalClass.day &&
            m.originalClass.period === entry.originalClass.period
        );
        if (duplicateOriginal) {
            alert('이 원래 수업은 이미 다른 보강으로 옮겨져 있습니다.\n대기를 거절 처리해주세요.');
            return;
        }
        if (isOwnSlot(entry)) {
            alert('원래 수업 시간표(요일·교시)라 보강으로 수락할 수 없습니다.\n대기를 거절 처리해주세요.');
            return;
        }
        // 이중 수강 방지: 다른 날 수업을 이미 정규 수업이 있는 요일로 옮기는 수락은 차단(같은 날 이동은 허용)
        if (wouldDoubleBookStudent(entry.originalClass, entry.day, entry.date)) {
            alert('그 날 이미 다른 정규 수업이 있어 수락할 수 없습니다.');
            return;
        }
        setIsSubmittingWaitlist(true);
        try {
            // 여석 재확인 (그 사이 다시 만석이 됐을 수 있음). 화면 숫자가 아니라 서버 최신 기록으로 센다 —
            // 안내를 받고 한참 뒤 수락하면 화면이 낡아 정원을 넘길 수 있다. 이번 주 화면 밖 날짜는 화면 기준.
            let fresh = null;
            if (getFreshCellData) {
                try {
                    const [cell, waitlists] = await Promise.all([getFreshCellData(entry), getActiveMakeupWaitlists()]);
                    fresh = cell && withHeldSeats(cell, entry, waitlists.map(normalizeWaitlistEntry));
                } catch (checkError) {
                    console.error('최신 자리 확인 실패:', checkError);
                    alert('최신 자리 정보를 확인하지 못했어요.\n잠시 후 다시 시도해주세요.');
                    return;
                }
            }
            if (!fresh) {
                const expectedDate = weekDates[entry.day] ? weekDateToISO(weekDates[entry.day]) : null;
                const periodObj = PERIODS.find(p => p.id === entry.period);
                if (expectedDate === entry.date && periodObj) fresh = getCellData(entry.day, periodObj);
            }
            if (fresh?.isFull) {
                alert('그 사이 자리가 다시 찼습니다. 자리가 나면 다시 안내드리겠습니다.');
                // notified로 두면 만석인데도 수락 프롬프트가 계속 떠 반복 실패하므로 대기 상태로 되돌림.
                await updateMakeupWaitlistStatus(entry.id, 'waiting').catch(() => {});
                setRespondingWaitlist(null);
                loadWeeklyData?.()?.catch(() => {});
                await reloadMyWaitlists();
                return;
            }
            await assertMakeupStillAllowed(entry.originalClass);
            await createMakeupRequest(user.username, entry.originalClass, {
                date: entry.date, day: entry.day, period: entry.period, periodName: entry.periodName,
            });
            try {
                await acceptMakeupWaitlist(entry.id);
            } catch (statusError) {
                // 보강은 이미 확정됨 — 대기 상태 전환 실패는 치명적이지 않음 (백스톱이 정리)
                console.error('보강 대기 accepted 전환 실패 (보강은 생성됨):', entry.id, statusError);
            }
            releaseSiblings(entry);
            // '대기 유지'로 만든 결석은 정식 보강(보강이동)으로 바뀌었으므로 지운다.
            if (entry.keepAfterOriginal && entry.keptAbsenceId) {
                await cancelAbsence?.(entry.keptAbsenceId)?.catch(err => console.error('대기 유지 결석 정리 실패:', err));
            }
            try {
                const activeAndCompleted = await getActiveMakeupRequests(user.username);
                await syncHolidayMakeupEndDate(activeAndCompleted, entry.originalClass.date);
            } catch (endDateError) {
                console.error('보강 대기 수락 후 종료일 재계산 실패:', endDateError);
            }
            alert(`보강이 확정되었습니다!\n${entry.originalClass.day}요일 ${entry.originalClass.periodName} → ${entry.day}요일 ${entry.periodName} (${entry.date})`);
            setRespondingWaitlist(null);
            if (modernStudent) setStudentTab('mine');
            // 셋 다 서로 다른 state를 채우는 읽기 전용 리로드 → 병렬 (alert 이후 대기)
            await settleReloads([reloadMyWaitlists(), reloadStudentMakeups(), loadWeeklyData()]);
        } catch (error) {
            alert(`수락 실패: ${error.message}`);
        } finally {
            setIsSubmittingWaitlist(false);
        }
    }

    async function handleWaitlistDecline() {
        if (readOnly) { alert('실데이터 조회 전용 화면에서는 신청·취소를 할 수 없습니다.'); return; }
        if (!validateStudentDataReady()) return;
        const entry = respondingWaitlist;
        if (!entry || isSubmittingWaitlist) return;
        if (isNotificationExpired(entry)) {
            alert('수락 가능 시간이 이미 지나 자동 만료되었습니다.');
            updateMakeupWaitlistStatus(entry.id, 'expired').catch(() => {});
            setRespondingWaitlist(null);
            await reloadMyWaitlists();
            return;
        }
        if (!confirm('이 보강 자리를 거절하시겠습니까?\n다음 대기자에게 순번이 넘어갑니다.')) return;
        setIsSubmittingWaitlist(true);
        try {
            await declineMakeupWaitlist(entry.id);
            await releaseKeptAbsence(entry).catch(err => console.error('대기 유지 결석 되돌리기 실패:', err));
            // 거절은 실제로 자리를 비우지 않으므로(거절자는 자리를 점유한 적 없음) 실제 여석 기준으로만 다음 순번 알림.
            const dPeriodObj = PERIODS.find(p => p.id === entry.period);
            const dExpectedDate = weekDates[entry.day] ? weekDateToISO(weekDates[entry.day]) : null;
            const dSeats = (dPeriodObj && dExpectedDate === entry.date)
                ? getRawCellData(entry.day, dPeriodObj).availableSeats
                : null;
            await onSeatFreed(entry.date, entry.day, entry.period, dSeats);
            setRespondingWaitlist(null);
            await settleReloads([reloadMyWaitlists()]);
        } catch (error) {
            alert(`거절 처리 실패: ${error.message}`);
        } finally {
            setIsSubmittingWaitlist(false);
        }
    }

    function handleCellClick(day, periodObj, cellData) {
        if (periodObj.type === 'free') return;

        if (user?.role === 'coach') {
            onCoachCellClick?.(day, periodObj.id, cellData);
            return;
        }
        if ((changingMakeup || convertingWait) && cellData.isFull) {
            alert('만석인 시간으로는 옮길 수 없어요.\n여석이 있는 칸을 선택해주세요.');
            return;
        }
        if (cellData.isFull) {
            const dateStr = weekDates[day];
            if (!dateStr) return;
            const date = weekDateToISO(dateStr);
            const myWait = myWaitlists.find(w =>
                w.date === date && w.day === day && w.period === periodObj.id &&
                (w.status === 'waiting' || w.status === 'notified')
            );
            if (myWait) {
                handleWaitlistChipClick(myWait);
                return;
            }
            openWaitlistRequest(day, periodObj.id, date);
        } else {
            const dateStr = weekDates[day];
            if (dateStr) {
                handleAvailableSeatClick(day, periodObj.id, weekDateToISO(dateStr));
            }
        }
    }

    // ── 셀 렌더 ──
    function renderStudentCell(day, periodObj) {
        const data = getCellData(day, periodObj);
        const holidayReason = getHolidayInfo(day);
        const isHoliday = holidayReason !== null;

        // Holiday cell (not for coach's "신규 전용" mode)
        if (isHoliday && user?.role !== 'coach') {
            return <HolidayCell reason={holidayReason} />;
        }

        // 셀 강조용 슬롯 단위 판정(요일+교시). 보강 신청 차단(요일 단위)과는 목적이 다름.
        const myClass = studentSchedule.some(s => s.day === day && s.period === periodObj.id);
        const cellClick = () => handleCellClick(day, periodObj, data);

        // Makeup status for this cell
        let isMakeupFrom = false;
        let isMakeupTo = false;
        let isMakeupToHeld = false;
        let isMakeupToAbsent = false;
        let isMakeupFromHeld = false;
        if (activeMakeupRequests.length > 0 && weekDates[day]) {
            const cellDate = weekDateToISO(weekDates[day]);
            const makeupFrom = activeMakeupRequests.find(m =>
                m.originalClass.date === cellDate &&
                m.originalClass.day === day &&
                m.originalClass.period === periodObj.id
            );
            const makeupTo = activeMakeupRequests.find(m =>
                m.makeupClass.date === cellDate &&
                m.makeupClass.day === day &&
                m.makeupClass.period === periodObj.id
            );
            isMakeupFrom = !!makeupFrom;
            isMakeupTo = !!makeupTo;
            if (makeupTo) {
                isMakeupToHeld = isMakeupHeld(makeupTo);
                isMakeupToAbsent = weekAbsences.some(a =>
                    a.studentName === user?.username && a.date === cellDate
                );
            }
            if (makeupFrom) isMakeupFromHeld = isMakeupHeld(makeupFrom);
        }

        // My class
        if (myClass) {
            const cellDateISO = weekDates[day] ? weekDateToISO(weekDates[day]) : null;
            const isHoldingToday = cellDateISO ? (isMyHoldingDate?.(cellDateISO) ?? false) : false;

            if (isHoldingToday) {
                return (
                    <div
                        className="schedule-cell cell-available my-class"
                        onClick={cellClick}
                        style={{
                            borderColor: '#9ca3af',
                            borderWidth: '2px',
                            opacity: 0.7,
                            background: 'var(--canvas-tint)'
                        }}
                    >
                        <div className="cell-content">
                            <span className="seat-count">{data.availableSeats}/{MAX_CAPACITY}</span>
                            <span className="my-class-badge" style={{ backgroundColor: 'rgba(0,0,0,0.6)', color: '#fff' }}>홀딩</span>
                        </div>
                    </div>
                );
            }

            // 보강이 홀딩된 경우: 원래 수업은 다시 정상 (보강이동이 아님)
            const showMakeupMoved = isMakeupFrom && !isMakeupFromHeld;
            return (
                <div
                    className={`schedule-cell cell-available my-class ${showMakeupMoved ? 'makeup-moved' : ''}`}
                    onClick={cellClick}
                >
                    <div className="cell-content">
                        <span className="seat-count">{data.availableSeats}/{MAX_CAPACITY}</span>
                        {showMakeupMoved ? (
                            <span className="my-class-badge" style={{ backgroundColor: '#FAEAC2', color: '#92400e' }}>보강이동</span>
                        ) : (
                            <span className="my-class-badge">MY</span>
                        )}
                    </div>
                </div>
            );
        }

        // 보강 대기 칩 (만석 슬롯에서 대기중/보강승인중 표시)
        const waitCellDate = weekDates[day] ? weekDateToISO(weekDates[day]) : null;
        const myWaitHere = waitCellDate ? myWaitlists.find(w =>
            w.date === waitCellDate && w.day === day && w.period === periodObj.id &&
            (w.status === 'waiting' || (w.status === 'notified' && !isNotificationExpired(w)))
        ) : null;
        if (myWaitHere && !myClass) {
            const isNotified = myWaitHere.status === 'notified';
            const seatWaitCount = getSeatWaitCount(waitCellDate, day, periodObj.id);
            return (
                <div
                    className="schedule-cell cell-available"
                    onClick={() => handleWaitlistChipClick(myWaitHere)}
                    style={isNotified
                        ? { borderColor: 'var(--accent)', borderWidth: '2px', backgroundColor: 'var(--accent-10)' }
                        : { borderColor: '#EDBC40', borderWidth: '2px', backgroundColor: '#EDBC401A' }}
                >
                    <div className="cell-content">
                        <span className="seat-count">{data.availableSeats}/{MAX_CAPACITY}</span>
                        <span className="my-class-badge" style={isNotified
                            ? { backgroundColor: 'var(--accent)', color: '#fff', fontSize: '0.65rem' }
                            : { backgroundColor: '#EDBC40', color: '#5c4a0e', fontSize: '0.7rem' }}>
                            {isNotified ? '보강승인중' : '대기중'}
                        </span>
                        {seatWaitCount > 0 && (
                            <span style={{ fontSize: '0.65rem', color: '#9a7a12', fontWeight: 700, marginTop: '2px' }}>
                                대기 {seatWaitCount}명
                            </span>
                        )}
                    </div>
                </div>
            );
        }

        // Makeup TO cell
        if (isMakeupTo) {
            if (isMakeupToAbsent) {
                return (
                    <div
                        className="schedule-cell cell-available makeup-absent"
                        onClick={cellClick}
                        style={{ borderColor: '#E94E58', borderWidth: '2px' }}
                    >
                        <div className="cell-content">
                            <span className="seat-count">{data.availableSeats}/{MAX_CAPACITY}</span>
                            <span className="my-class-badge" style={{ backgroundColor: '#F8D2D5', color: '#991b1b' }}>보강결석</span>
                        </div>
                    </div>
                );
            }
            if (isMakeupToHeld) {
                return (
                    <div
                        className="schedule-cell cell-available"
                        onClick={cellClick}
                        style={{ borderColor: '#9ca3af', borderWidth: '2px', opacity: 0.7 }}
                    >
                        <div className="cell-content">
                            <span className="seat-count">{data.availableSeats}/{MAX_CAPACITY}</span>
                            <span className="my-class-badge" style={{ backgroundColor: 'rgba(0,0,0,0.6)', color: '#fff', fontSize: '0.65rem' }}>보강홀딩</span>
                        </div>
                    </div>
                );
            }
            return (
                <div
                    className="schedule-cell cell-available makeup-class"
                    onClick={cellClick}
                    style={{ borderColor: '#327AB8', borderWidth: '2px' }}
                >
                    <div className="cell-content">
                        <span className="seat-count">{data.availableSeats}/{MAX_CAPACITY}</span>
                        <span className="my-class-badge" style={{ backgroundColor: '#327AB8', color: '#fff' }}>보강</span>
                    </div>
                </div>
            );
        }

        // Disabled class
        if (isClassDisabled(day, periodObj.id)) {
            return <div className="schedule-cell cell-empty"><span style={{ color: '#999' }}>수업 없음</span></div>;
        }

        // Locked slot
        if (isSlotLocked(day, periodObj.id)) {
            return (
                <div className="schedule-cell" style={{ backgroundColor: '#E94E581A', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center' }}>
                    <span style={{ fontSize: '1.2rem' }}>🔒</span>
                    <span style={{ color: '#E94E58', fontSize: '0.8rem', fontWeight: 'bold', marginTop: '2px' }}>보강 불가</span>
                </div>
            );
        }

        // Empty or all-on-hold: show available seats
        if (!data.studentNames.length || (data.currentCount === 0 && data.studentNames.length > 0)) {
            return <AvailableSeatsCell seats={data.availableSeats} onClick={cellClick} />;
        }

        // Full
        if (data.isFull) {
            const waitCount = getWaitlistCountForSlot(day, periodObj.id, weekWaitlist, newStudentWaitlist);
            const seatWaitCount = getSeatWaitCount(waitCellDate, day, periodObj.id);
            return (
                <div className="schedule-cell cell-full" onClick={cellClick}>
                    <span className="cell-full-text">Full</span>
                    <span style={{ fontSize: '0.8em' }}>(만석)</span>
                    {waitCount > 0 && user?.role === 'coach' && (
                        <span style={{ fontSize: '0.7em', color: '#fff', fontWeight: 'bold' }}>대기 {waitCount}명</span>
                    )}
                    {isRealStudent && seatWaitCount > 0 && (
                        <span style={{ fontSize: '0.7em', color: '#fff', fontWeight: 'bold' }}>보강 대기 {seatWaitCount}명</span>
                    )}
                </div>
            );
        }

        // Available seats
        return <AvailableSeatsCell seats={data.availableSeats} onClick={cellClick} />;
    }

    function renderCell(day, periodObj) {
        if (periodObj.type === 'free') {
            const dISO = weekDates[day] ? weekDateToISO(weekDates[day]) : null;
            const names = (dISO && freeWorkoutByDate[dISO]) || [];
            // ponytail: 출석자 명단·추가는 코치 전용 뷰(CoachSchedule)에서만. 여기선 본인 출석만 표시
            const attended = names.some(n => n.studentName === user?.username);
            return (
                <div className="schedule-cell cell-free" style={{ flexDirection: 'column', gap: '4px' }}>
                    <div style={{ fontSize: '0.72rem', color: '#9a7a12', fontWeight: 700 }}>자율 운동</div>
                    {attended && (
                        <span style={{
                            display: 'inline-block', padding: '2px 10px', borderRadius: '8px',
                            background: '#166534', color: '#fff', border: '1px solid #0f4424',
                            fontSize: '0.72rem', fontWeight: 700,
                        }}>출석</span>
                    )}
                </div>
            );
        }
        return renderStudentCell(day, periodObj);
    }

    const waitPickMode = Boolean(selectedOriginalClass) && !changingMakeup && !convertingWait;

    function renderModernGrid() {
        return <><div className="student-class-grid-legend" aria-label="시간표 색상 안내"><span className="is-lesson">수업</span><span className="is-free">자율운동</span><span className="is-empty">수업 없음</span></div><p className="student-class-grid-scroll-hint">시간표가 잘리면 좌우로 밀어보세요.</p><div className="student-class-grid" role="region" tabIndex={0} aria-label="이번 주 보강 가능한 시간표, 화면이 좁으면 좌우로 스크롤">
            <span className="student-class-grid-heading-cell">시간</span>{days.map(item => <div className="student-class-grid-heading-cell" key={item.date}>{item.day}<br />{item.dateNumber}</div>)}
            {PERIODS.map(period => <Fragment key={period.id}><div className="student-class-grid-time"><strong>{period.id}교시</strong>{period.type === 'free' && <span>(자율)</span>}<span>{period.time.split(' ~ ')[0]}</span><span>~ {period.time.split(' ~ ')[1]}</span></div>{days.map(({ day, date }) => {
                const data = getCellData(day, period);
                const slot = { date, day, period: period.id };
                const existingWait = validWaits.find(item => item.date === date && Number(item.period) === period.id);
                const session = personalSessions.find(item => item.date === date && item.period === period.id);
                const source = changingMakeup?.originalClass || convertingWait?.originalClass || selectedOriginalClass;
                // 옮길 수업은 시간표의 내 수업 칸을 눌러 고른다(2026-11-11 사용자 요청, 위의 '옮길 수업' 카드 제거)
                const pickable = !changingMakeup && !convertingWait && session?.type === 'regular' && !studentRequestDataError
                    && !sourceUnavailableReason(session, { now, quotaUsed: myWeekCommitments, quotaLimit: makeupWeeklyLimit, waits: validWaits, forWait: true });
                const isWaitPick = waitPicks.some(item => item.date === date && Number(item.period) === period.id);
                const isPickedSource = Boolean(source) && source.date === date && Number(source.period) === period.id;
                const otherMakeups = changingMakeup ? activeMakeupRequests.filter(item => item.id !== changingMakeup.id) : activeMakeupRequests;
                let reason = '';
                let label = data.isFull ? '대기 가능' : `${data.availableSeats}자리`;
                if (period.type === 'free') reason = label = '자율 운동';
                else if (getHolidayInfo(day) !== null) reason = label = '휴일';
                else if (isClassDisabled(day, period.id)) reason = label = '수업 없음';
                else if (isSlotLocked(day, period.id)) reason = label = '신청 불가';
                else if (isMyHoldingDate?.(date)) reason = label = '홀딩';
                else if (classStartMs(slot) - now.getTime() <= (data.isFull && !convertingWait && !changingMakeup ? 0 : 120 * 60 * 1000)) reason = label = '마감';
                else if (pickable) label = isPickedSource ? '옮길 수업 ✓' : '눌러서 선택';
                else if (session && ['regular', 'makeup'].includes(session.type)) reason = label = session.type === 'makeup' ? '내 보강' : '내 수업';
                else if (isOwnSlot(slot)) reason = label = '내 시간표';
                else if (source && wouldDoubleBookStudent(source, day, date, otherMakeups)) reason = label = '선택 불가';
                else if (!quotaAllowsTarget) reason = '이번 주 보강 횟수를 모두 사용했어요.';
                if (existingWait) { reason = ''; label = existingWait.status === 'notified' ? '자리 도착' : '대기 중'; }
                // 대기로 고를 수 있는 만석 칸은 체크박스로 보여준다(여러 칸 선택 가능하다는 표시)
                const checkable = waitPickMode && data.isFull && !reason && !existingWait;
                if (checkable) label = isWaitPick ? '대기' : '만석';
                if ((convertingWait || changingMakeup) && data.isFull && !reason) reason = existingWait ? label : (label = '만석');
                return <StudentMakeupSlot key={date} session={session} now={now} label={label} reason={reason}
                    isFull={data.isFull} existingWait={existingWait} checked={checkable ? isWaitPick : undefined}
                    waitCount={data.isFull && !reason ? getSeatWaitCount(date, day, period.id) : 0}
                    className={`slot-kind-${getHolidayInfo(day) !== null || isClassDisabled(day, period.id) ? 'empty' : period.type === 'free' ? 'free' : 'lesson'}${isPickedSource || isWaitPick ? ' is-source' : ''}`}
                    disabled={Boolean(reason) || isSubmittingMakeup || isSubmittingWaitlist}
                    ariaLabel={`${classLabel(slot)} ${label}${reason && reason !== label ? ` · ${reason}` : ''}`}
                    onClick={() => pickable ? (isPickedSource ? clearOriginal() : chooseOriginal(session)) : existingWait ? handleWaitlistChipClick(existingWait) : handleCellClick(day, period, data)} />;
            })}</Fragment>)}
        </div></>;
    }

    // 같은 원래 수업으로 이미 건 대기 + 지금 칸을 빼고 더 고를 수 있는 칸 수
    const flowExistingWaits = selectedOriginalClass ? validWaits.filter(entry => entry.originalClass?.date === selectedOriginalClass.date && Number(entry.originalClass?.period) === Number(selectedOriginalClass.period)).length : 0;
    const flowMoreWaits = MAX_WAIT_TARGETS - flowExistingWaits - 1;
    const flowSourceSession = personalSessions.find(item => item.date === selectedOriginalClass?.date && item.period === selectedOriginalClass?.period);
    const flowWaitTargets = flowWaiting && waitPicks.length ? waitPicks : flowTarget ? [flowTarget] : [];
    const flowSourceError = studentRequestDataError || (flowSourceSession ? sourceUnavailableReason(flowSourceSession, { now, quotaUsed: myWeekCommitments, quotaLimit: makeupWeeklyLimit, waits: validWaits, forWait: flowWaiting, adding: flowWaitTargets.length || 1 }) : '옮길 수업을 선택해주세요.');
    const flowDoubleBooking = selectedOriginalClass && flowTarget && wouldDoubleBookStudent(selectedOriginalClass, flowTarget.day, flowTarget.date);
    const sameFlowSlot = selectedOriginalClass?.date === flowTarget?.date && selectedOriginalClass?.period === flowTarget?.period;
    const flowTargetError = flowWaiting && waitPicks.length ? waitPicks.map(slot => waitTargetError(selectedOriginalClass, slot)).find(Boolean) || '' : isOwnSlot(flowTarget) ? '원래 수업 시간표에는 보강을 신청할 수 없어요. 다른 시간을 선택해주세요.' : flowDoubleBooking ? '이날 이미 다른 수업이 있어요. 다른 시간을 선택해주세요.' : sameFlowSlot ? '원래 수업과 다른 시간을 선택해주세요.' : '';
    const personalLoading = studentDataLoading || !weeklyDataLoaded || !personalDataReady;
    const swapWeek = getThisWeekRange(now);
    const swapEntries = swapBoardEntries(activeWaitlists, { weekStart: swapWeek.start, weekEnd: swapWeek.end, now });
    const personalError = weeklyDataError || (makeupDataState === 'error' ? '보강 정보를 불러오지 못했어요.' : '')
        || (!studentDataLoading && !studentData ? '수강 정보를 찾을 수 없어요. 등록 상태를 코치에게 확인해주세요.' : '');

    return (
        <>
            {modernStudent && <StudentClassView
                readOnly={readOnly}
                suppressCourseNotice={suppressCourseNotice}
                studentName={user?.username}
                days={days} sessions={personalSessions} now={now} tab={studentTab} onTabChange={changeStudentTab}
                loading={personalLoading} error={personalError} onRetry={retryStudentData}
                requestUnavailableReason={studentRequestDataError} requestError={requestDataError}
                membership={membership} waitPickMode={waitPickMode} source={changingMakeup?.originalClass || convertingWait?.originalClass || selectedOriginalClass} quotaUsed={myQuotaUsed} quotaLimit={makeupWeeklyLimit}
                waits={validWaits} onWaitlist={handleWaitlistChipClick} onKeepWait={handleKeepAfterOriginal} onConvertWait={startWaitConversion} onCancelWaitGroup={handleCancelWaitGroup}
                swapOffers={acceptSwapRequest && !readOnly && !studentRequestDataError ? swapOffersFor(swapEntries, user?.username, checkSwap) : []}
                onMakeup={startStudentMakeup} onCancelMakeup={handleMakeupCancel} onChangeMakeup={startMakeupChange} changingMakeup={changingMakeup} onNavigate={onNavigate}
                swapBoard={acceptSwapRequest && <MakeupSwapBoard entries={swapEntries}
                    myName={user?.username} check={checkSwap} onAccept={handleSwapAccept} quotaUsed={myQuotaUsed} quotaLimit={makeupWeeklyLimit}
                    readOnly={readOnly} disabledReason={studentRequestDataError} />}
            >
                {changingMakeup && <div className="student-class-notice"><strong>보강 시간 변경 중</strong><p>지금 보강은 {classLabel(changingMakeup.makeupClass)}이에요. 옮길 빈자리를 누르세요. 고르기 전까지 지금 보강은 그대로 유지돼요.</p><p>{isFreeMakeupChange(changingMakeup) ? '이번 변경은 보강 횟수에 포함되지 않아요.' : '이번 변경은 이번 주 보강 1회로 계산돼요.'}</p><button type="button" className="student-class-link" onClick={() => setChangingMakeup(null)}>변경 그만두기</button></div>}
                {convertingWait && <div className="student-class-notice"><strong>대기를 보강으로 변경 중</strong><p>{classLabel(convertingWait.originalClass)} 수업을 옮길 빈자리를 선택해주세요. 고르면 {classLabel(convertingWait)} 대기는 취소돼요.</p><button type="button" className="student-class-link" onClick={() => setConvertingWait(null)}>변경 그만두기</button></div>}
                {!studentRequestDataError && renderModernGrid()}
                {/* 고른 만석 칸이 있으면 화면 아래에 따라붙는 실행 줄 */}
                {waitPickMode && waitPicks.length > 0 && <div className="student-class-wait-bar" role="region" aria-label="고른 대기 칸">
                    <p><strong>대기 {waitPicks.length}곳</strong> · {waitPicks.map(slot => periodClassLabel(slot)).join(', ')}</p>
                    <div className="student-class-actions"><button type="button" className="student-class-button" onClick={() => setWaitPicks([])}>선택 해제</button><button type="button" className="student-class-button primary" disabled={isSubmittingWaitlist} onClick={openWaitPicksConfirm}>{waitPicks.length}곳 대기 걸기</button></div>
                </div>}
            </StudentClassView>}
            {!modernStudent && <>
            {/* Student usage guide */}
            {isRealStudent && !forceMode && (
                <div style={{
                    margin: '0 0 12px',
                    padding: '10px 14px',
                    borderRadius: '8px',
                    backgroundColor: '#329BE71A',
                    border: '1px solid #329BE74D',
                    fontSize: '0.82rem',
                    color: '#327AB8',
                    lineHeight: '1.6'
                }}>
                    <strong>이용 안내</strong>
                    <div style={{ marginTop: '4px' }}>
                        · 여석이 있는 칸을 눌러 <strong>보강 신청</strong>할 수 있습니다 (1회성 수업 이동)<br/>
                        · 만석(Full) 칸을 누르면 <strong>보강 대기</strong>를 신청할 수 있습니다 — 자리가 나면 문자로 안내드립니다<br/>
                        · 시간표 변경은 코치에게 문의해주세요
                    </div>
                    <div style={{ marginTop: '8px', paddingTop: '8px', borderTop: '1px solid #329BE74D' }}>
                        <strong>📌 보강 신청 조건</strong>
                        <div style={{ marginTop: '4px' }}>
                            · 원래 수업과 보강 대상 수업 모두 시작 <strong>2시간 전</strong>까지 신청 가능<br/>
                            · 주 수강 횟수만큼 당주 보강 신청 가능 <strong>(주2회=2회, 주3회=3회, 주4회=4회)</strong>
                        </div>
                    </div>
                    <div style={{ marginTop: '8px', paddingTop: '8px', borderTop: '1px solid #329BE74D' }}>
                        <strong>📌 보강 취소 조건</strong>
                        <div style={{ marginTop: '4px' }}>
                            · 보강 수업 시작 <strong>1시간 전</strong>까지 취소 가능<br/>
                            · <strong>취소해도 이번 주 보강 횟수는 복구되지 않습니다</strong> (취소한 신청도 1회로 계산)<br/>
                            · 남은 횟수가 있으면 다른 시간으로 다시 신청할 수 있어요 (이번 주 {myWeekCommitments}/{makeupWeeklyLimit}회 사용)
                        </div>
                    </div>
                </div>
            )}

            {/* 보강 시간 변경 모드 */}
            {isRealStudent && changingMakeup && (
                <div style={{
                    margin: '0 0 12px',
                    padding: '12px 14px',
                    borderRadius: 'var(--r-md)',
                    backgroundColor: 'var(--accent-10)',
                    border: '1px solid var(--accent-30)',
                    color: '#327AB8',
                    fontSize: '0.85rem',
                    lineHeight: '1.6',
                }}>
                    <strong>보강 시간 변경 중</strong>
                    <div style={{ marginTop: '4px' }}>
                        <strong>여석이 있는 칸</strong>을 눌러 옮길 시간을 선택해주세요.
                    </div>
                    <button
                        onClick={() => setChangingMakeup(null)}
                        style={{
                            marginTop: '8px', padding: '6px 14px', borderRadius: 'var(--r-chip)',
                            border: '1px solid var(--hairline)', background: 'var(--canvas)',
                            color: 'var(--text-secondary)', fontSize: '0.8rem', fontWeight: 700, cursor: 'pointer',
                        }}
                    >
                        그만두기
                    </button>
                </div>
            )}

            {/* Active makeup banners (시간표 위에 노출하여 취소 버튼을 쉽게 찾도록) */}
            {isRealStudent && activeMakeupRequests.length > 0 && (
                <div className="active-makeup-banner">
                    <div className="banner-header" style={{ marginBottom: '8px', fontSize: '0.9rem', color: 'rgba(0,0,0,0.6)' }}>
                        🔄 이번 주 보강 ({activeMakeupRequests.length}/{makeupWeeklyLimit}개)
                    </div>
                    {activeMakeupRequests.map((makeup, index) => {
                        const held = isMakeupHeld(makeup);
                        return (
                            <div key={makeup.id} className="banner-content" style={{
                                marginBottom: index < activeMakeupRequests.length - 1 ? '8px' : '0',
                                ...(held ? { background: '#A7A7AA' } : {})
                            }}>
                                <div className="banner-text" style={{ whiteSpace: 'normal' }}>
                                    {makeup.originalClass.day}요일 {makeup.originalClass.periodName} → {makeup.makeupClass.day}요일 {makeup.makeupClass.periodName}
                                    {held && <span style={{ marginLeft: '6px', fontWeight: 700 }}>홀딩</span>}
                                    {!held && makeup.status === 'completed' && <span style={{ marginLeft: '6px', color: '#2a8f46', fontWeight: 700 }}>완료</span>}
                                </div>
                                {!held && makeup.status === 'active' && (forceMode || !isClassWithinMinutes(makeup.makeupClass.date, makeup.makeupClass.period, 60)) && (
                                    <>
                                        <button className="banner-cancel-btn" onClick={() => handleMakeupCancel(makeup.id)}>취소</button>
                                        <button className="banner-cancel-btn" onClick={() => startMakeupChange(makeup.id)}>시간 변경</button>
                                    </>
                                )}
                            </div>
                        );
                    })}
                </div>
            )}

            {/* Schedule grid */}
            <div className="schedule-grid">
                <div className="grid-header"></div>
                {DAYS.map(day => (
                    <div key={day} className="grid-header">
                        {day} ({weekDates[day]})
                    </div>
                ))}

                {PERIODS.map(period => (
                    <>
                        <div className="time-header">
                            <div className="period-name">{period.name}</div>
                            <div className="period-time">{period.time}</div>
                        </div>
                        {DAYS.map(day => (
                            <div key={`${day}-${period.id}`} style={{ display: 'contents' }}>
                                {renderCell(day, period)}
                            </div>
                        ))}
                    </>
                ))}
            </div>

            {/* Legend */}
            <div className="legend">
                {isRealStudent ? (
                    <>
                        <div className="legend-item"><span className="legend-color" style={{ background: '#E94E58' }}></span> 만석 (대기 가능)</div>
                        <div className="legend-item"><span className="legend-color" style={{ background: 'white', border: '1px solid #ccc' }}></span> 신청 가능 (숫자: 여석)</div>
                        <div className="legend-item"><span className="legend-color" style={{ background: '#EDBC40' }}></span> 자율 운동</div>
                    </>
                ) : (
                    <>
                        <div className="legend-item"><span className="legend-color" style={{ background: 'white', border: '1px solid #ccc' }}></span> 여석 있음 (클릭: 시간표 이동)</div>
                        <div className="legend-item"><span className="legend-color" style={{ background: '#E94E58' }}></span> 만석 (클릭: 대기 등록)</div>
                    </>
                )}
            </div>

            </>}

            {modernStudent && flowStep && <ReviewModal title={flowStep === 'source' ? '옮길 수업 선택' : flowWaiting ? '보강 대기 확인' : '보강 신청 확인'} busy={isSubmittingMakeup || isSubmittingWaitlist} onClose={closeStudentFlow}>
                <div className="student-class-modal">
                    {flowStep === 'source' ? <>
                        <p className="student-class-help">이번 주 내 수업 중 옮길 수업을 선택하세요.</p>
                        {personalSessions.filter(item => ['regular', 'holiday'].includes(item.type)).map(session => {
                            const error = studentRequestDataError || sourceUnavailableReason(session, { now, quotaUsed: myWeekCommitments, quotaLimit: makeupWeeklyLimit, waits: validWaits, forWait: flowWaiting });
                            return <button type="button" key={`${session.date}-${session.period}`} className="student-class-choice" disabled={Boolean(error)} aria-pressed={selectedOriginalClass?.date === session.date && selectedOriginalClass?.period === session.period} onClick={() => chooseOriginal(session)}><strong>{classLabel(session)}</strong><small>{error || (session.type === 'holiday' ? '휴일 수업 · 보강 시 종료일이 앞당겨질 수 있어요.' : '정규 수업')}</small></button>;
                        })}
                        {!personalSessions.some(item => ['regular', 'holiday'].includes(item.type)) && <p className="student-class-help">이 주에는 옮길 수 있는 정규 수업이 없어요.</p>}
                        <div className="student-class-actions"><button type="button" className="student-class-button primary" disabled={Boolean(flowSourceError)} onClick={() => { setStudentTab('all'); setFlowStep(flowTarget ? 'confirm' : null); }}>보강 시간 선택</button></div>
                    </> : <>
                        <div className="student-class-route"><div><span>원래 수업</span><strong>{classLabel(selectedOriginalClass)}</strong></div><span aria-hidden="true">↓</span><div><span>{flowWaiting ? (flowWaitTargets.length > 1 ? `대기할 수업 ${flowWaitTargets.length}곳 (먼저 성사되는 한 곳)` : '대기할 수업') : '보강 수업'}</span>{flowWaiting ? flowWaitTargets.map(slot => <strong key={`${slot.date}-${slot.period}`}>{classLabel(slot)}</strong>) : <strong>{classLabel(flowTarget)}</strong>}</div></div>
                        <p className="student-class-help">{flowWaiting ? (flowWaitTargets.length > 1 ? '자리가 나거나 맞교환이 되는 한 곳으로 옮겨지고, 나머지 대기는 자동으로 취소돼요. 그 전까지 원래 수업은 유지돼요.' : '자리를 수락하기 전까지 원래 수업은 유지돼요.') : '확정하면 원래 수업 대신 선택한 시간에 참석해요.'}</p>
                        {flowSourceSession?.type === 'holiday' && <p className="student-class-notice">휴일 수업을 미리 수강하면 수강 종료일이 앞당겨질 수 있어요.</p>}
                        <p className="student-class-help">{flowWaiting ? <>대기는 보강이 확정될 때 1회를 써요 (지금 {myWeekCommitments}/{makeupWeeklyLimit}회)<br />그 전에 보강 횟수를 다 쓰면 자리가 나도 안내되지 않고 대기가 취소돼요.</> : <>신청 후 이번 주 보강 {myWeekCommitments + 1}/{makeupWeeklyLimit}회<br />확정한 뒤 시간 변경은 1번까지 횟수에 포함되지 않아요.<br />보강을 취소해도 사용 횟수는 돌아오지 않아요.</>}</p>
                        {(flowSourceError || flowTargetError) && <p className="student-class-notice" role="alert">{flowSourceError || flowTargetError}</p>}
                        {flowWaiting && !waitPicks.length && flowMoreWaits > 0 && !flowSourceError && !flowTargetError && !readOnly && <button type="button" className="student-class-button student-class-multi-wait" disabled={isSubmittingWaitlist} onClick={startMultiWait}>대기 여러 곳 하기 ({flowMoreWaits}곳 더 가능)</button>}
                        <div className="student-class-actions"><button type="button" className="student-class-button" disabled={isSubmittingMakeup || isSubmittingWaitlist} onClick={closeStudentFlow}>다른 시간 선택</button><button type="button" className="student-class-button primary" disabled={readOnly || Boolean(flowSourceError || flowTargetError) || isSubmittingMakeup || isSubmittingWaitlist} onClick={flowWaiting ? handleWaitlistRequestSubmit : handleMakeupSubmit}>{readOnly ? '실데이터 조회 전용' : isSubmittingMakeup || isSubmittingWaitlist ? '신청 중…' : flowWaiting ? (flowWaitTargets.length > 1 ? `${flowWaitTargets.length}곳 대기 신청` : '대기 신청') : '보강 확정'}</button></div>
                    </>}
                </div>
            </ReviewModal>}

            {/* Makeup Request Modal (real student only) */}
            {showMakeupModal && isRealStudent && selectedMakeupSlot && (
                <MakeupModal
                    selectedMakeupSlot={selectedMakeupSlot}
                    selectedOriginalClass={selectedOriginalClass}
                    setSelectedOriginalClass={setSelectedOriginalClass}
                    studentSchedule={studentSchedule}
                    weekDates={weekDates}
                    activeMakeupRequests={activeMakeupRequests}
                    isSubmittingMakeup={isSubmittingMakeup}
                    getHolidayInfo={getHolidayInfo}
                    isMyHoldingDate={isMyHoldingDate}
                    forceMode={forceMode}
                    onSubmit={handleMakeupSubmit}
                    onClose={() => {
                        setShowMakeupModal(false);
                        setSelectedMakeupSlot(null);
                        setSelectedOriginalClass(null);
                    }}
                />
            )}

            {/* 보강 대기 신청 모달 (만석 슬롯) — MakeupModal 재사용 */}
            {showWaitlistRequest && isRealStudent && waitlistSlot && (
                <MakeupModal
                    title="보강 대기 신청"
                    submitLabel="대기 신청"
                    submittingLabel="신청 중..."
                    selectedMakeupSlot={waitlistSlot}
                    selectedOriginalClass={waitlistOriginalClass}
                    setSelectedOriginalClass={setWaitlistOriginalClass}
                    studentSchedule={studentSchedule}
                    weekDates={weekDates}
                    activeMakeupRequests={activeMakeupRequests}
                    isSubmittingMakeup={isSubmittingWaitlist}
                    getHolidayInfo={getHolidayInfo}
                    isMyHoldingDate={isMyHoldingDate}
                    forceMode={forceMode}
                    onSubmit={handleWaitlistRequestSubmit}
                    onClose={() => {
                        setShowWaitlistRequest(false);
                        setWaitlistSlot(null);
                        setWaitlistOriginalClass(null);
                    }}
                />
            )}

            {/* 보강 대기 신청 완료 + 알림 꺼짐 안내 */}
            {pushPrompt && <ReviewModal title="보강 대기 신청 완료" busy={pushPrompt === 'enabling'} onClose={() => { if (pushPrompt !== 'enabling') setPushPrompt(null); }}>
                <div className="student-class-modal">
                    <p className="student-class-help">{waitDoneCount > 1 ? `대기 ${waitDoneCount}곳을 걸었어요. 먼저 성사되는 한 곳으로 옮겨지고 나머지는 자동 취소돼요. ` : ''}자리가 나면 선착순으로 안내드리고, 이번 주 맞교환 목록에도 올라가요.</p>
                    <p className="student-class-notice"><strong>지금은 앱 알림이 꺼져 있어요.</strong> 자리가 나면 1시간 안에 수락해야 해서, 알림이 없으면 다음 사람에게 넘어갈 수 있어요.</p>
                    {(pushPrompt === 'denied' || pushPrompt === 'unsupported') && <p className="student-class-help">{pushBlockedGuide(pushPrompt, /iPad|iPhone|iPod/.test(navigator.userAgent))}</p>}
                    <div className="student-class-actions">
                        <button type="button" className="student-class-button" disabled={pushPrompt === 'enabling'} onClick={() => setPushPrompt(null)}>닫기</button>
                        {(pushPrompt === 'off' || pushPrompt === 'enabling') && <button type="button" className="student-class-button primary" disabled={pushPrompt === 'enabling'} onClick={enablePushFromPrompt}>{pushPrompt === 'enabling' ? '설정 중…' : '알림 켜기'}</button>}
                    </div>
                </div>
            </ReviewModal>}

            {/* 보강 대기 수락/거절 모달 */}
            {respondingWaitlist && modernStudent && <ReviewModal title="기다리던 자리 확인" busy={isSubmittingWaitlist} onClose={() => { if (!isSubmittingWaitlist) setRespondingWaitlist(null); }}>
                <div className="student-class-modal">
                    <div className="student-class-route"><div><span>원래 수업</span><strong>{classLabel(respondingWaitlist.originalClass)}</strong></div><span aria-hidden="true">↓</span><div><span>수락할 보강 수업</span><strong>{classLabel(respondingWaitlist)}</strong></div></div>
                    <p className="student-class-help">수락하기 전까지 원래 수업은 유지돼요. 수락하면 선택한 보강 시간으로 이동해요.</p>
                    <p className="student-class-notice">{getNotificationDeadline(respondingWaitlist)?.toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false })}까지 수락할 수 있어요.</p>
                    {studentRequestDataError && <p className="student-class-notice" role="alert">{studentRequestDataError}</p>}
                    <div className="student-class-actions"><button type="button" className="student-class-button" disabled={readOnly || Boolean(studentRequestDataError) || isSubmittingWaitlist} onClick={handleWaitlistDecline}>이번에는 거절</button><button type="button" className="student-class-button primary" disabled={readOnly || Boolean(studentRequestDataError) || isSubmittingWaitlist || isNotificationExpired(respondingWaitlist, now)} onClick={handleWaitlistAccept}>{isSubmittingWaitlist ? '처리 중…' : '자리 수락'}</button></div>
                </div>
            </ReviewModal>}
            {respondingWaitlist && isRealStudent && !modernStudent && (
                <MakeupWaitlistResponseModal
                    entry={respondingWaitlist}
                    isSubmitting={isSubmittingWaitlist}
                    onAccept={handleWaitlistAccept}
                    onDecline={handleWaitlistDecline}
                    onClose={() => setRespondingWaitlist(null)}
                />
            )}

        </>
    );
}
