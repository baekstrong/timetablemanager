import { KOREAN_HOLIDAYS } from '../data/mockData';
import ReviewModal from '../features/today/ReviewModal';
import { useState, useMemo, useEffect } from 'react';
import { useGoogleSheets } from '../contexts/GoogleSheetsContext';
import { getStudentField, parseHoldingStatus } from '../services/googleSheetsService';
import {
    createHoldingRequest,
    markHoldingSheetsApplied,
    createAbsenceRequest,
    getHoldingsByStudent,
    getAbsencesByStudent,
    cancelHolding,
    cancelAbsence,
    getHolidays,
    getActiveMakeupRequests
} from '../services/firebaseService';
import { cancelHoldingInSheets } from '../services/googleSheetsService';
import { cancelWaitlistsForHeldDates, onSeatsFreedForDates } from '../services/makeupWaitlistService';
import { validateHoldingDates } from '../utils/holdingDates';
import { isWithinRegisteredPeriod } from '../utils/membershipDates';
import { parseHoldingDate, getHoldingClass, getHoldingExtensionClasses, visibleHoldingExtensions, pruneHoldingExtensions, getHoldingRequestDateError, isBeforeHoldingDeadline, agreedAbsenceDates } from '../utils/holdingEligibility';
import { formatMonthDay } from '../utils/dateUtils';
import './HoldingManager.css';

const holdingServices = { createHoldingRequest, markHoldingSheetsApplied, createAbsenceRequest, getHoldingsByStudent, getAbsencesByStudent, cancelHolding, cancelAbsence, getHolidays, getActiveMakeupRequests, cancelHoldingInSheets, onSeatsFreedForDates, cancelWaitlistsForHeldDates };

// 로컬 날짜를 YYYY-MM-DD 형식으로 변환 (timezone 문제 방지)
const formatLocalDate = (date) => {
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
};

const originalDatesOf = makeups => [...new Set(makeups.map(m => m.originalClass?.date).filter(Boolean))];

// 한국 공휴일은 mockData의 KOREAN_HOLIDAYS 하나만 쓴다(연도별 사본을 두면 새해 추가를 빠뜨린다).
const KOREAN_HOLIDAYS_2026 = KOREAN_HOLIDAYS;

// 특정 날짜가 공휴일인지 확인
const isHoliday = (date) => {
    const dateStr = formatLocalDate(date);
    return KOREAN_HOLIDAYS_2026[dateStr];
};

const HoldingManager = ({ user, studentData, isLoading, initialDate = '', onBack, onStudentDataRefresh, services = holdingServices, readOnly = false }) => {
    const { createHoldingRequest, markHoldingSheetsApplied, createAbsenceRequest, getHoldingsByStudent, getAbsencesByStudent, cancelHolding, cancelAbsence, getHolidays, getActiveMakeupRequests, cancelHoldingInSheets, onSeatsFreedForDates, cancelWaitlistsForHeldDates } = services;
    const { requestHolding, refresh } = useGoogleSheets();
    const [requestType, setRequestType] = useState('holding'); // 'holding' | 'absence'
    const [selectedDates, setSelectedDates] = useState([]);
    const [isSubmitting, setIsSubmitting] = useState(false);
    const [showConfirmation, setShowConfirmation] = useState(false);
    const [allHoldings, setAllHoldings] = useState([]); // Firebase의 모든 홀딩 내역
    const [absences, setAbsences] = useState([]);
    const [coachHolidays, setCoachHolidays] = useState({}); // 코치가 설정한 휴일
    const [activeMakeups, setActiveMakeups] = useState([]); // 활성 보강 신청
    const [requestDataState, setRequestDataState] = useState('loading');

    // 내 수업에서 선택한 날짜의 달로 이동하되 신청 검증은 기존 선택 핸들러를 거친다.
    const validContextDate = /^\d{4}-\d{2}-\d{2}$/.test(initialDate) ? parseHoldingDate(initialDate) : null;
    const [calendarYear, setCalendarYear] = useState(() => (validContextDate || new Date()).getFullYear());
    const [calendarMonth, setCalendarMonth] = useState(() => (validContextDate || new Date()).getMonth());

    // 화면을 열어 둔 채 마감이 지나도 버튼이 바로 비활성화되도록 시각만 다시 그린다.
    const [, setClockTick] = useState(0);
    useEffect(() => {
        const tick = () => setClockTick(value => value + 1);
        const timer = setInterval(tick, 15_000);
        document.addEventListener('visibilitychange', tick);
        return () => { clearInterval(timer); document.removeEventListener('visibilitychange', tick); };
    }, []);

    // 수강 기간 파싱 (보강으로 연장된 실질적 종료일 반영)
    const membershipPeriod = useMemo(() => {
        if (!studentData) return { start: null, end: null };

        const parseDate = (dateStr) => {
            if (!dateStr) return null;
            const cleaned = dateStr.replace(/\D/g, '');
            if (cleaned.length === 6) {
                const year = parseInt('20' + cleaned.substring(0, 2));
                const month = parseInt(cleaned.substring(2, 4)) - 1;
                const day = parseInt(cleaned.substring(4, 6));
                return new Date(year, month, day);
            } else if (cleaned.length === 8) {
                const year = parseInt(cleaned.substring(0, 4));
                const month = parseInt(cleaned.substring(4, 6)) - 1;
                const day = parseInt(cleaned.substring(6, 8));
                return new Date(year, month, day);
            }
            // YYYY-MM-DD 형식도 지원
            if (dateStr.includes('-')) {
                return new Date(dateStr);
            }
            return null;
        };

        let startDateStr = studentData['시작날짜'];
        // 종료날짜 필드명 확인 (여러 가지 이름 지원)
        let endDateStr = studentData['종료날짜'] || studentData['종료일'] || studentData['endDate'];

        console.log('📅 수강 기간 파싱:', { startDateStr, endDateStr });

        // 이전 등록이 있으면 이전 등록의 시작일부터 포함 (미리 등록으로 다음 계약이 선택된 경우)
        if (studentData._prevRegistration) {
            const prevStartStr = studentData._prevRegistration['시작날짜'];
            const prevStart = parseDate(prevStartStr);
            const currentStart = parseDate(startDateStr);
            if (prevStart && (!currentStart || prevStart < currentStart)) {
                startDateStr = prevStartStr;
                console.log('📅 이전 등록으로 시작일 확장:', prevStartStr);
            }
        }

        // 미리 등록(다음 등록)이 있으면 다음 등록의 종료일까지 기간 확장
        if (studentData._nextRegistration) {
            const nextEndStr = studentData._nextRegistration['종료날짜'];
            const nextEnd = parseDate(nextEndStr);
            const currentEnd = parseDate(endDateStr);
            if (nextEnd && (!currentEnd || nextEnd > currentEnd)) {
                endDateStr = nextEndStr;
                console.log('📅 미리 등록으로 종료일 확장:', nextEndStr);
            }
        }

        let end = parseDate(endDateStr);

        // 활성 보강이 종료일 이후에 있으면 실질적 종료일을 확장
        if (end && activeMakeups.length > 0) {
            const endOnly = new Date(end);
            endOnly.setHours(0, 0, 0, 0);

            activeMakeups.forEach(m => {
                if (m.makeupClass && m.makeupClass.date) {
                    const makeupDate = new Date(m.makeupClass.date + 'T00:00:00');
                    if (makeupDate > endOnly) {
                        end = makeupDate;
                        endOnly.setTime(makeupDate.getTime());
                        console.log('📅 보강으로 실질적 종료일 확장:', m.makeupClass.date);
                    }
                }
            });
        }

        return {
            start: parseDate(startDateStr),
            end: end
        };
    }, [studentData, activeMakeups]);

    // 선택한 날짜의 등록 기준으로 안내한다. 다음 등록의 주횟수가 달라도 현재 값에 묶지 않는다.
    const selectedRegistration = getHoldingClass(parseHoldingDate(selectedDates[0] || initialDate), studentData, activeMakeups)?.registration || studentData;
    const weeklyFrequency = Number.parseInt(selectedRegistration?.['주횟수'], 10) || 2;

    // 홀딩 정보 파싱 (여러달 수강권 지원) - 현재 등록
    const holdingInfo = useMemo(() => {
        if (!studentData) return { months: 1, used: 0, total: 1, isCurrentlyUsed: false };
        const holdingStatusStr = getStudentField(studentData, '홀딩 사용여부');
        return parseHoldingStatus(holdingStatusStr);
    }, [studentData]);

    // 홀딩 정보 파싱 - 다음 등록(미리 등록)이 있으면
    const nextHoldingInfo = useMemo(() => {
        if (!studentData?._nextRegistration) return null;
        const str = studentData._nextRegistration['홀딩 사용여부'];
        return parseHoldingStatus(str);
    }, [studentData]);

    // 남은 홀딩 횟수
    const remainingHoldings = holdingInfo.total - holdingInfo.used;
    const nextRemainingHoldings = nextHoldingInfo
        ? nextHoldingInfo.total - nextHoldingInfo.used
        : 0;

    // 홀딩 사용 완료 여부 (현재+다음 모두 남은 횟수가 0인 경우)
    const hasUsedAllHoldings = [studentData, studentData?._prevRegistration, studentData?._nextRegistration]
        .filter(Boolean).every(registration => {
            const info = parseHoldingStatus(getStudentField(registration, '홀딩 사용여부'));
            return info.total - info.used <= 0;
        });
    const selectedHoldingInfo = parseHoldingStatus(getStudentField(selectedRegistration, '홀딩 사용여부'));
    const selectedRemainingHoldings = Math.max(0, selectedHoldingInfo.total - selectedHoldingInfo.used);

    // 홀딩 내역 조회 (Firebase 데이터 기반 - 현재 등록 기간만 표시)
    const holdingHistory = useMemo(() => {
        if (allHoldings.length === 0) return [];

        // 현재 등록 기간의 시작일 (이전 등록 홀딩 필터용, 7일 여유)
        let cutoffStr = null;
        if (membershipPeriod.start) {
            const cutoff = new Date(membershipPeriod.start);
            cutoff.setDate(cutoff.getDate() - 7);
            cutoffStr = formatLocalDate(cutoff);
        }

        // Firebase 홀딩 데이터를 내역 형식으로 변환 (현재 등록 기간만)
        return allHoldings
            .filter(holding => {
                // 등록 시작 7일 전 이후의 홀딩만 표시 (보강 날짜가 시작일 직전일 수 있음)
                if (cutoffStr && holding.endDate < cutoffStr) return false;
                return true;
            })
            .map(holding => {
                const startDate = new Date(holding.startDate + 'T00:00:00');
                const endDate = new Date(holding.endDate + 'T00:00:00');

                // 홀딩 기간 내 수업일 계산
                const dates = [...(holding.holdingDates || [])];
                const current = new Date(startDate);
                while (!holding.holdingDates?.length && current <= endDate) {
                    if (getHoldingClass(current, studentData, activeMakeups)) {
                        dates.push(formatLocalDate(current));
                    }
                    current.setDate(current.getDate() + 1);
                }

                return {
                    id: holding.id, // Firebase document ID (취소 시 필요)
                    startDate: holding.startDate,
                    endDate: holding.endDate,
                    dates,
                    status: '승인됨'
                };
            }).sort((a, b) => new Date(a.startDate) - new Date(b.startDate)); // 날짜순 정렬
    }, [allHoldings, studentData, activeMakeups, membershipPeriod]);

    // 신청 자격을 결정하는 자료가 모두 도착하기 전에는 선택/신청을 열지 않는다.
    useEffect(() => {
        let cancelled = false;
        const loadData = async () => {
            setRequestDataState('loading');
            if (!user) return;
            try {
                const [holdings, absenceList, makeups, holidays] = await Promise.all([
                    getHoldingsByStudent(user.username), getAbsencesByStudent(user.username),
                    getActiveMakeupRequests(user.username), getHolidays(),
                ]);
                if (cancelled) return;
                setAllHoldings(holdings);
                setAbsences(absenceList);
                setActiveMakeups(makeups.filter(m => m.status === 'active' || m.status === 'completed'));
                setCoachHolidays(Object.fromEntries(holidays.map(item => [item.date, item.reason || '휴일'])));
                setRequestDataState('ready');
            } catch (error) {
                if (cancelled) return;
                setRequestDataState('error');
                console.error('홀딩·결석 신청 정보 조회 실패:', error);
            }
        };
        loadData();
        return () => { cancelled = true; };
    }, [user, getHoldingsByStudent, getAbsencesByStudent, getActiveMakeupRequests, getHolidays]);

    // 달력 생성 (월~금만 표시, 모든 날짜 표시)
    const calendar = useMemo(() => {
        const year = calendarYear;
        const month = calendarMonth;

        const firstDay = new Date(year, month, 1);
        const lastDay = new Date(year, month + 1, 0);

        const dates = [];

        // 첫 평일 (월~금) 찾기
        let firstWeekday = firstDay;
        while (firstWeekday.getDay() === 0 || firstWeekday.getDay() === 6) {
            firstWeekday = new Date(firstWeekday);
            firstWeekday.setDate(firstWeekday.getDate() + 1);
        }

        // 첫 평일이 무슨 요일인지 확인 (1=월, 2=화, 3=수, 4=목, 5=금)
        const firstWeekdayOfWeek = firstWeekday.getDay();

        // 빈 칸 추가 (월요일 = 0칸, 화요일 = 1칸, ...)
        const emptySlots = firstWeekdayOfWeek - 1; // 1(월)=0, 2(화)=1, ...
        for (let i = 0; i < emptySlots; i++) {
            dates.push(null);
        }

        // 이번 달 날짜 (월~금만 표시, 토/일은 건너뛰기)
        for (let day = 1; day <= lastDay.getDate(); day++) {
            const date = new Date(year, month, day);
            const dayOfWeek = date.getDay();

            // 토요일(6) 또는 일요일(0)이면 건너뛰기
            if (dayOfWeek === 0 || dayOfWeek === 6) {
                continue;
            }

            // 모든 평일 날짜 표시 (수강 기간 외의 날짜도 보여줌)
            dates.push(date);
        }

        return { year, month, dates };
    }, [calendarYear, calendarMonth]);

    const agreedAbsences = useMemo(() => agreedAbsenceDates(studentData), [studentData]);
    const agreedAbsenceList = [...agreedAbsences].filter(value => isWithinRegisteredPeriod(parseHoldingDate(value), studentData, activeMakeups)).sort();

    // 남은 수업이 주횟수보다 적어도 연속 N수업일을 채울 수 있게 종료일 뒤 수업일을 홀딩에만 연다.
    const extensionClasses = useMemo(() => getHoldingExtensionClasses(studentData, activeMakeups,
        date => !!(isHoliday(date) || coachHolidays[formatLocalDate(date)] || agreedAbsences.has(formatLocalDate(date)))), [studentData, activeMakeups, coachHolidays, agreedAbsences]);
    const visibleExtensions = requestType === 'holding' ? visibleHoldingExtensions(extensionClasses, selectedDates) : new Set();
    const getExtensionInfo = date => (date && visibleExtensions.has(formatLocalDate(date)) ? extensionClasses.get(formatLocalDate(date)) : null);
    const getClassInfo = date => getHoldingClass(date, studentData, activeMakeups) || getExtensionInfo(date);
    const getTargetRegistrationForDate = date => getClassInfo(date)?.key || null;

    // 전체 표시 범위를 수강 자격으로 쓰면 재등록 사이 공백도 수업일이 된다.
    const isWithinMembershipPeriod = (date) =>
        isWithinRegisteredPeriod(date, studentData, activeMakeups);

    // 이전 달로 이동
    const goToPreviousMonth = () => {
        if (calendarMonth === 0) {
            setCalendarYear(calendarYear - 1);
            setCalendarMonth(11);
        } else {
            setCalendarMonth(calendarMonth - 1);
        }
    };

    // 다음 달로 이동
    const goToNextMonth = () => {
        if (calendarMonth === 11) {
            setCalendarYear(calendarYear + 1);
            setCalendarMonth(0);
        } else {
            setCalendarMonth(calendarMonth + 1);
        }
    };

    const getMakeupForDate = date => getClassInfo(date)?.makeup || null;
    const isClassDay = date => !!getClassInfo(date);
    const getClassPeriod = date => getClassInfo(date)?.period || null;

    // 이미 홀딩 신청한 날짜인지 확인 (정규 수업일 + 홀딩 기간 범위 모두 체크)
    const isHoldingDate = (date) => {
        if (!date) return false;
        const dateStr = formatLocalDate(date);
        return holdingHistory.some(h =>
            h.dates.includes(dateStr) || (dateStr >= h.startDate && dateStr <= h.endDate)
        );
    };

    const getDateRequestError = (date, latest = { holdings: allHoldings, absences }) => {
        if (isLoading || requestDataState !== 'ready') return '수업 정보를 확인한 뒤 다시 선택해주세요.';
        return getHoldingRequestDateError({
            date, classInfo: getClassInfo(date), requestType,
            holiday: date && (isHoliday(date) || coachHolidays[formatLocalDate(date)]),
            ...latest, agreedAbsences,
        });
    };

    // 신청 마감이나 결석 때문에 중간 실제 수업을 건너뛰는 것은 허용하지 않는다.
    const getHoldingDatesError = dates => {
        const classes = dates.map(value => getClassInfo(parseHoldingDate(value)));
        const first = classes[0];
        if (!first || classes.some(item => !item)) return '수강 기간 내의 실제 수업일만 신청할 수 있습니다.';
        if (classes.some(item => item.key !== first.key)) return '하나의 홀딩 신청에는 같은 등록 기간의 날짜만 선택할 수 있습니다.';
        if (first.extension) return '남은 수업일부터 이어서 선택해주세요. 종료일 뒤 수업일만 따로 홀딩할 수는 없습니다.';
        const info = parseHoldingStatus(getStudentField(first.registration, '홀딩 사용여부'));
        if (info.total - info.used <= 0) return `선택한 등록의 홀딩을 모두 사용하셨습니다. (${info.used}/${info.total}회 사용)`;
        return validateHoldingDates(dates, first.weeklyFrequency,
            date => isClassDay(date) && !isHoliday(date) && !coachHolidays[formatLocalDate(date)] && !agreedAbsences.has(formatLocalDate(date)));
    };

    const getAbsenceDatesError = dates => {
        const counts = new Map();
        for (const value of dates) {
            const item = getClassInfo(parseHoldingDate(value));
            if (!item) return '수강 기간 내의 실제 수업일만 신청할 수 있습니다.';
            const count = (counts.get(item.key) || 0) + 1;
            if (count > item.weeklyFrequency) return `한 번에 신청할 수 있는 결석 수업일은 등록별 최대 ${item.weeklyFrequency}일입니다.`;
            counts.set(item.key, count);
        }
        return null;
    };

    // 선택해 둔 날짜가 마감되면 신청 버튼과 확정 버튼을 함께 막는다.
    const selectedDatesError = selectedDates.map(value => getDateRequestError(parseHoldingDate(value))).find(Boolean) || '';
    const contextDateError = validContextDate && requestDataState === 'ready' && !isLoading && !selectedDates.includes(initialDate)
        ? getDateRequestError(validContextDate) : null;

    const handleDateClick = date => {
        if (!date || isSubmitting) return;
        const dateStr = formatLocalDate(date);
        // 시간이 지나 선택 불가가 된 날짜도 해제할 수 있다.
        if (selectedDates.includes(dateStr)) {
            setSelectedDates(pruneHoldingExtensions(extensionClasses, selectedDates.filter(value => value !== dateStr)));
            return;
        }
        const dateError = getDateRequestError(date);
        if (dateError) { alert(dateError); return; }
        const newDates = [...selectedDates, dateStr].sort();
        const validationError = requestType === 'holding' ? getHoldingDatesError(newDates) : getAbsenceDatesError(newDates);
        if (validationError) { alert(validationError); return; }
        setSelectedDates(newDates);
    };

    const refreshStudentData = async () => {
        // 신청 자체가 성공한 뒤 조회 실패를 신청 실패/롤백으로 오해하지 않는다.
        const results = await Promise.allSettled([refresh(), onStudentDataRefresh?.()]);
        if (results.some(result => result.status === 'rejected')) {
            console.error('신청 후 수강 정보 갱신 실패:', results.filter(result => result.status === 'rejected'));
            alert('신청 내용은 저장되었지만 최신 수강 정보를 불러오지 못했습니다. 내 수업에서 새로고침해주세요.');
        }
    };

    // 저장은 이미 끝났으므로 다시 읽기 실패를 신청 실패로 알리지 않는다. 대신 추가 신청을 막는다.
    const reloadAfterSave = (read, apply) => read(user.username).then(apply).catch(error => {
        console.error('저장 후 내역 다시 읽기 실패:', error);
        setRequestDataState('error');
    });

    // 홀딩 신청 핸들러
    const handleSubmit = async () => {
        // 조회 화면은 확인 단계까지만 제공한다. UI를 거치지 않은 호출도 저장하지 않는다.
        if (readOnly || selectedDates.length === 0 || !user || isSubmitting) return;
        // 확인창에 머무는 동안 마감이 지난 경우도 저장 직전에 다시 검사한다.
        const dateError = selectedDates.map(value => getDateRequestError(parseHoldingDate(value))).find(Boolean);
        if (dateError) { alert(dateError); return; }
        const validationError = requestType === 'holding' ? getHoldingDatesError(selectedDates) : getAbsenceDatesError(selectedDates);
        if (validationError) { alert(validationError); return; }
        const targetRegistration = getTargetRegistrationForDate(parseHoldingDate([...selectedDates].sort()[0]));

        setIsSubmitting(true);
        let createdHoldingId = null;
        let sheetsUpdated = false;
        try {
            const sortedDates = [...selectedDates].sort();

            // 화면을 연 뒤 다른 기기 등에서 먼저 신청했을 수 있어 저장 직전에 서버 기록으로 다시 본다.
            const [makeups, holdings, latestAbsences] = await Promise.all([
                getActiveMakeupRequests(user.username), getHoldingsByStudent(user.username), getAbsencesByStudent(user.username),
            ]);
            const takenError = sortedDates.map(parseHoldingDate).map(date => getDateRequestError(date, {
                holdings, absences: latestAbsences, classInfo: getHoldingClass(date, studentData, makeups) || getExtensionInfo(date),
            })).find(Boolean);
            if (takenError) {
                setAllHoldings(holdings);
                setAbsences(latestAbsences);
                setActiveMakeups(makeups);
                setSelectedDates([]);
                throw new Error(takenError);
            }

            if (requestType === 'holding') {
                // 홀딩 신청 - Firebase에 저장
                const startDate = sortedDates[0];
                const endDate = sortedDates[sortedDates.length - 1];

                const createdHolding = await createHoldingRequest(user.username, startDate, endDate, sortedDates);
                createdHoldingId = createdHolding?.id || null;

                // 연결이 끊긴 채 누른 신청은 마감 뒤에야 서버에 도착할 수 있다. 도착 시각으로 다시 보고
                // 늦었으면 시트에 쓰기 전에 멈춘다(아래 catch가 방금 만든 신청을 취소). 1분은 전송 여유.
                const arrivedAt = new Date((createdHolding?.createdAt || new Date()).getTime() - 60_000);
                if (sortedDates.some(value => !isBeforeHoldingDeadline(value, getClassPeriod(parseHoldingDate(value)), 120, arrivedAt))) {
                    throw new Error('신청이 마감 시간(수업 시작 2시간 전)이 지나 도착해 처리되지 않았습니다.');
                }

                // Google Sheets에도 저장 (기존 시스템 호환)
                const parseLocalDate = (dateStr) => {
                    const [year, month, day] = dateStr.split('-').map(Number);
                    return new Date(year, month - 1, day);
                };
                const startDateObj = parseLocalDate(startDate);
                const endDateObj = parseLocalDate(endDate);
                // 기존 홀딩 목록을 전달하여 종료일 계산에 포함
                const holidaysArray = Object.entries(coachHolidays).map(([date, reason]) => ({ date, reason }));
                await requestHolding(user.username, startDateObj, endDateObj, holdings, holidaysArray, makeups, targetRegistration, originalDatesOf(makeups));
                sheetsUpdated = true;
                if (createdHoldingId) await markHoldingSheetsApplied(createdHoldingId).catch(() => {});

                // 홀딩한 수업을 옮기려던 보강 대기는 의미가 없으므로 취소한다.
                const cancelledWaits = cancelWaitlistsForHeldDates
                    ? await cancelWaitlistsForHeldDates(user.username, sortedDates).catch(e => { console.error('보강 대기 자동 취소 실패:', e); return 0; })
                    : 0;

                alert(`홀딩 신청이 완료되었습니다.\n기간: ${startDate} ~ ${endDate}${cancelledWaits ? `\n\n홀딩한 수업의 보강 대기 ${cancelledWaits}건은 자동으로 취소되었습니다.` : ''}`);

                // 리로드 2개는 서로 결과를 안 쓴다 → 병렬 (alert 이후 대기 시간)
                await Promise.all([reloadAfterSave(getHoldingsByStudent, setAllHoldings), refreshStudentData()]);
            } else {
                // 결석 신청 - 날짜별로 독립된 문서 생성이라 직렬로 기다릴 이유가 없다
                await Promise.all(sortedDates.map(date => createAbsenceRequest(user.username, date)));

                alert(`결석 신청이 완료되었습니다.\n날짜: ${sortedDates.join(', ')}`);

                // Reload data
                await Promise.all([reloadAfterSave(getAbsencesByStudent, setAbsences), refreshStudentData()]);
            }

            // 빠진 자리의 보강 대기자 알림 — 실패해도 신청 자체에는 영향이 없고, 이미 완료
            // alert까지 띄운 뒤라 기다릴 이유가 없다. 기다리면 대기자 SMS/푸시가 끝날 때까지
            // 차단 화면이 남는다.
            sortedDates.forEach(value => {
                const date = parseHoldingDate(value);
                const period = getClassPeriod(date);
                const dayName = ['일', '월', '화', '수', '목', '금', '토'][date.getDay()];
                onSeatsFreedForDates([value], `${dayName}${period}`)
                    .catch(e => console.error('보강 대기 알림 트리거 실패:', e));
            });

            setSelectedDates([]);
        } catch (error) {
            if (createdHoldingId && !sheetsUpdated) {
                try {
                    await cancelHolding(createdHoldingId);
                } catch (rollbackError) {
                    console.error('홀딩 Firebase 롤백 실패:', rollbackError);
                }
            }
            alert(`${requestType === 'holding' ? '홀딩' : '결석'} 신청에 실패했습니다: ${error.message}`);
            console.error('홀딩 신청 오류:', error);
        } finally {
            setIsSubmitting(false);
        }
    };

    const canCancelOnDate = (date, minutes) => requestDataState === 'ready' && !isLoading
        && isBeforeHoldingDeadline(date, getClassPeriod(date), minutes);

    const handleCancelHolding = async holding => {
        if (readOnly || isSubmitting || !user) return;
        const date = parseHoldingDate(holding.startDate);
        if (!canCancelOnDate(date, 60)) { alert('홀딩 취소는 수업 시작 1시간 전까지만 가능합니다.'); return; }
        if (!confirm(`홀딩을 취소하시겠습니까?\n기간: ${holding.startDate} ~ ${holding.endDate}`)) return;
        if (!canCancelOnDate(date, 60)) { alert('홀딩 취소 마감 시간이 지났습니다.'); return; }
        setIsSubmitting(true);
        try {
            // 보강 기록 없이 다시 계산하면 보강일에 쓴 홀딩이 빠지므로 취소 전에 먼저 읽는다.
            const makeups = await getActiveMakeupRequests(user.username);
            await cancelHolding(holding.id);
            const remaining = allHoldings.filter(item => item.id !== holding.id);
            const holidays = Object.entries(coachHolidays).map(([value, reason]) => ({ date: value, reason }));
            await cancelHoldingInSheets(user.username, remaining, holidays, originalDatesOf(makeups), date, makeups);
            setAllHoldings(remaining);
            await refreshStudentData();
            alert('홀딩이 취소되었습니다.');
        } catch (error) {
            alert('취소 실패: ' + error.message);
        } finally { setIsSubmitting(false); }
    };

    const handleCancelAbsence = async absence => {
        if (readOnly || isSubmitting || !user) return;
        const date = parseHoldingDate(absence.date);
        if (!canCancelOnDate(date, 0)) { alert('결석 취소는 수업 시작 전까지만 가능합니다.'); return; }
        if (!confirm('결석을 취소하시겠습니까?')) return;
        if (!canCancelOnDate(date, 0)) { alert('결석 취소 마감 시간이 지났습니다.'); return; }
        setIsSubmitting(true);
        try {
            await cancelAbsence(absence.id);
            setAbsences(absences.filter(item => item.id !== absence.id));
            await Promise.all([reloadAfterSave(getAbsencesByStudent, setAbsences), refreshStudentData()]);
            alert('결석이 취소되었습니다.');
        } catch (error) {
            alert('취소 실패: ' + error.message);
        } finally { setIsSubmitting(false); }
    };

    return (
        <div className={`holding-container${readOnly ? ' holding-read-only' : ''}`}>
            {/* 제출 중 전체 차단 안내. 시트 반영이 끝나기 전에 앱을 닫으면 신청이 시트에
                안 들어가 종료일이 안 밀린다(2026-08 실제 유실 2건) → 기다리게 만든다. */}
            {isSubmitting && (
                <div style={{
                    position: 'fixed', inset: 0, zIndex: 10000,
                    background: 'rgba(255,255,255,0.95)',
                    display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center',
                    padding: '24px', textAlign: 'center',
                }}>
                    <div style={{
                        width: '44px', height: '44px', borderRadius: '50%',
                        border: '4px solid var(--hairline)', borderTopColor: 'var(--accent)',
                        animation: 'spin 0.9s linear infinite',
                    }} />
                    <p style={{ marginTop: '20px', fontSize: '17px', fontWeight: 700, color: 'var(--text)' }}>
                        {requestType === 'holding' ? '홀딩' : '결석'} 신청을 처리하고 있습니다
                    </p>
                    <p style={{
                        marginTop: '14px', padding: '12px 16px', maxWidth: '340px',
                        background: 'rgba(233,78,88,0.1)', border: '1px solid rgba(233,78,88,0.3)',
                        borderRadius: 'var(--r-md)', color: 'var(--error)',
                        fontSize: '15px', fontWeight: 700, lineHeight: 1.5,
                    }}>
                        이 화면이 사라질 때까지<br />앱을 끄지 마세요
                    </p>
                    <p style={{ marginTop: '12px', fontSize: '13px', color: 'var(--text-secondary)', lineHeight: 1.6 }}>
                        지금 끄면 신청이 제대로 접수되지 않아<br />수강 종료일이 밀리지 않습니다.
                    </p>
                    <style>{`@keyframes spin { to { transform: rotate(360deg); } }`}</style>
                </div>
            )}
            {(isLoading || requestDataState === 'loading') && (
                <div style={{
                    position: 'fixed', top: 0, left: 0, right: 0, bottom: 0,
                    background: 'rgba(255,255,255,0.85)', zIndex: 9999,
                    display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center',
                    backdropFilter: 'blur(2px)'
                }}>
                    <div style={{
                        width: '40px', height: '40px', border: '4px solid #e5e7eb',
                        borderTop: '4px solid var(--accent)', borderRadius: '50%',
                        animation: 'spin 1s linear infinite'
                    }} />
                    <p style={{ marginTop: '16px', color: '#4b5563', fontSize: '15px', fontWeight: 500 }}>
                        정보를 받아오고 있습니다...
                    </p>
                    <style>{`@keyframes spin { to { transform: rotate(360deg); } }`}</style>
                </div>
            )}
            <div className="holding-header">
                {onBack && <button type="button" className="back-button" onClick={onBack} disabled={isSubmitting}>← 내 수업</button>}
                <h1 className="holding-title">{requestType === 'absence' ? '결석 신청' : '홀딩 신청'}</h1>
            </div>
            {readOnly && <p className="holding-readonly-notice">조회 전용 · 날짜 선택과 신청 내용 확인만 가능합니다.</p>}
            {validContextDate && (
                <div className="student-account-actions">
                    <button type="button" disabled={isSubmitting || isLoading || requestDataState !== 'ready' || selectedDates.includes(initialDate) || Boolean(contextDateError)} onClick={() => handleDateClick(validContextDate)}>
                        {`${validContextDate.getMonth() + 1}월 ${validContextDate.getDate()}일 수업 ${selectedDates.includes(initialDate) ? '선택됨' : contextDateError ? '선택 불가' : '선택하기'}`}
                    </button>
                    {contextDateError && <p className="holding-deadline-notice" role="status">{contextDateError}</p>}
                </div>
            )}

            <div className="holding-content">
                {requestDataState === 'error' && <p role="alert">수업 정보를 불러오지 못했습니다. 화면을 다시 열어주세요.</p>}
                {/* 안내 (홀딩/결석 모드에 따라 전환) */}
                <details className="holding-policy">
                    <summary>{requestType === 'holding' ? '홀딩 신청·취소 기준' : '결석 신청·취소 기준'}</summary>
                <div className={`info-card ${requestType === 'absence' ? 'absence' : ''}`}>
                    <div className="info-icon">ℹ️</div>
                    <div className="info-content">
                        {requestType === 'holding' ? (
                            <>
                                <h3>홀딩 기능 안내</h3>
                                <ul>
                                    <li>홀딩 신청 시 해당 일수만큼 수강권 기간이 자동으로 연장됩니다. (그냥 못 나오는 '결석'과 달리 수업이 차감되지 않습니다)</li>
                                    <li>한 번 신청할 때 연속된 수업일을 최대 <strong>{weeklyFrequency}일</strong>까지 선택할 수 있습니다. (주 {weeklyFrequency}회 기준 한 주 분량)</li>
                                    <li>
                                        {nextHoldingInfo
                                            ? `현재 등록: 총 ${holdingInfo.total}회 홀딩 가능 (남은 횟수: ${remainingHoldings}회)`
                                            : (holdingInfo.total === 1
                                                ? '홀딩은 등록 기간 중 1회만 사용 가능합니다.'
                                                : `${holdingInfo.months}개월 등록: 총 ${holdingInfo.total}회 홀딩 가능 (남은 횟수: ${remainingHoldings}회)`)}
                                    </li>
                                    {nextHoldingInfo && (
                                        <li>
                                            다음 등록: 총 {nextHoldingInfo.total}회 홀딩 가능 (남은 횟수: {nextRemainingHoldings}회)
                                        </li>
                                    )}
                                </ul>
                                <div style={{ marginTop: '12px', paddingTop: '12px', borderTop: '1px solid #e5e7eb' }}>
                                    <strong>📌 홀딩 신청 조건</strong>
                                    <ul style={{ marginTop: '4px', marginBottom: 0 }}>
                                        <li>홀딩 시작일 수업 시작 <strong>2시간 전</strong>까지 신청 가능</li>
                                    </ul>
                                </div>
                                <div style={{ marginTop: '8px' }}>
                                    <strong>📌 홀딩 취소 조건</strong>
                                    <ul style={{ marginTop: '4px', marginBottom: 0 }}>
                                        <li>홀딩 시작일 수업 시작 <strong>1시간 전</strong>까지 취소 가능 (보강일 포함)</li>
                                    </ul>
                                </div>
                            </>
                        ) : (
                            <>
                                <h3>결석 기능 안내</h3>
                                <ul>
                                    <li>결석은 그날 수업에 못 나오는 것을 미리 알리는 기능입니다.</li>
                                    <li>결석한 수업은 <strong>보강으로 대체할 수 없고</strong>, 수강 기간도 연장되지 않습니다. (그날 수업은 차감됩니다)</li>
                                    <li>수업을 미뤄서 나중에 채우고 싶다면 결석이 아니라 <strong>홀딩</strong>을 이용하세요. 홀딩은 미룬 일수만큼 수강 기간이 연장됩니다.</li>
                                </ul>
                                <div style={{ marginTop: '12px', paddingTop: '12px', borderTop: '1px solid #e5e7eb' }}>
                                    <strong>📌 결석 신청 조건</strong>
                                    <ul style={{ marginTop: '4px', marginBottom: 0 }}>
                                        <li>수업 시작 <strong>10분 전</strong>까지 신청 가능</li>
                                    </ul>
                                </div>
                                <div style={{ marginTop: '8px' }}>
                                    <strong>📌 결석 취소 조건</strong>
                                    <ul style={{ marginTop: '4px', marginBottom: 0 }}>
                                        <li>수업 시작 전까지 취소 가능</li>
                                    </ul>
                                </div>
                            </>
                        )}
                    </div>
                </div>

                </details>

                {/* 홀딩 사용 완료 알림 (현재 + 다음 등록 모두 소진된 경우) */}
                {hasUsedAllHoldings && (
                    <div className="info-card" style={{ background: '#fee2e2', borderColor: '#ef4444' }}>
                        <div className="info-icon">⚠️</div>
                        <div className="info-content">
                            <h3 style={{ color: '#dc2626' }}>홀딩 사용 완료</h3>
                            <p style={{ margin: 0, color: '#7f1d1d' }}>
                                홀딩을 모두 사용하셨습니다.
                                {nextHoldingInfo
                                    ? ` (현재 등록 ${holdingInfo.used}/${holdingInfo.total}, 다음 등록 ${nextHoldingInfo.used}/${nextHoldingInfo.total})`
                                    : ` (${holdingInfo.used}/${holdingInfo.total}회 사용)`}
                            </p>
                        </div>
                    </div>
                )}

                {/* 현재 활성 홀딩/결석 목록 - Firebase 데이터 기준 */}
                {(holdingHistory.length > 0 || absences.length > 0 || agreedAbsenceList.length > 0) && (
                    <div className="info-card" style={{ marginBottom: '24px', background: 'var(--accent-10)', borderColor: 'var(--accent-30)' }}>
                        <div className="info-icon">📋</div>
                        <div className="info-content">
                            <h3 style={{ color: 'var(--accent)' }}>현재 신청 내역</h3>

                            {holdingHistory.length > 0 && (
                                <div style={{ marginTop: '12px' }}>
                                    <strong style={{ color: 'var(--accent)' }}>⏸️ 홀딩</strong>
                                    {holdingHistory.map(holdingData => {
                                        // 홀딩 시작일 수업 시작 1시간 전까지 취소 가능 (보강일 포함)
                                        const holdingStartDate = new Date(holdingData.startDate + 'T00:00:00');
                                        const canCancelHolding = canCancelOnDate(holdingStartDate, 60);

                                        return (
                                            <div key={holdingData.id} style={{ marginTop: '8px', padding: '12px', background: '#fff', borderRadius: '8px', border: '1px solid var(--accent-30)' }}>
                                                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                                                    <div>
                                                        <div style={{ fontSize: '14px', color: '#374151' }}>
                                                            {holdingData.startDate} ~ {holdingData.endDate}
                                                            <span style={{ marginLeft: '8px', color: '#6b7280', fontSize: '12px' }}>
                                                                ({holdingData.dates.length}일)
                                                            </span>
                                                        </div>
                                                    </div>
                                                    {canCancelHolding ? (
                                                        <button
                                                            disabled={readOnly || isSubmitting}
                                                            title={readOnly ? '조회 전용 화면에서는 취소할 수 없습니다.' : undefined}
                                                            onClick={() => handleCancelHolding(holdingData)}
                                                            style={{
                                                                padding: '6px 12px',
                                                                background: '#dc2626',
                                                                color: 'white',
                                                                border: 'none',
                                                                borderRadius: '6px',
                                                                cursor: 'pointer',
                                                                fontSize: '13px'
                                                            }}
                                                        >
                                                            취소
                                                        </button>
                                                    ) : (
                                                        <span style={{
                                                            padding: '6px 12px',
                                                            background: '#e5e7eb',
                                                            color: '#6b7280',
                                                            borderRadius: '6px',
                                                            fontSize: '13px'
                                                        }}>
                                                            {requestDataState === 'ready' ? '수업 시작됨' : '확인 필요'}
                                                        </span>
                                                    )}
                                                </div>
                                            </div>
                                        );
                                    })}
                                </div>
                            )}

                            {agreedAbsenceList.length > 0 && (
                                <div style={{ marginTop: '12px' }}>
                                    <strong style={{ color: 'var(--error)' }}>합의결석</strong>
                                    <p style={{ margin: '4px 0 0', fontSize: '13px', color: 'var(--text-secondary)' }}>
                                        코치가 결석 처리해 수강 기간이 이미 연장된 날이에요. 홀딩을 따로 쓰지 않아도 돼요.
                                    </p>
                                    <div style={{ marginTop: '6px', fontSize: '14px', color: 'var(--text)' }}>
                                        {agreedAbsenceList.map(formatMonthDay).join(', ')}
                                    </div>
                                </div>
                            )}

                            {absences.filter(a => {
                                // 현재 등록 기간 내 결석만 표시
                                if (!membershipPeriod.start) return true;
                                const cutoff = new Date(membershipPeriod.start);
                                cutoff.setDate(cutoff.getDate() - 7);
                                return a.date >= formatLocalDate(cutoff);
                            }).length > 0 && (
                                <div style={{ marginTop: '12px' }}>
                                    <strong style={{ color: 'var(--error)' }}>❌ 결석</strong>
                                    {absences.filter(a => {
                                        if (!membershipPeriod.start) return true;
                                        const cutoff = new Date(membershipPeriod.start);
                                        cutoff.setDate(cutoff.getDate() - 7);
                                        return a.date >= formatLocalDate(cutoff);
                                    }).map(absence => {
                                        // 결석 날짜의 수업 시간이 지났는지 확인
                                        const absenceDate = new Date(absence.date + 'T00:00:00');
                                        const canCancelAbsence = canCancelOnDate(absenceDate, 0);

                                        return (
                                            <div key={absence.id} style={{ marginTop: '8px', padding: '12px', background: '#fff', borderRadius: '8px', border: '1px solid #E94E584D' }}>
                                                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                                                    <div style={{ fontSize: '14px', color: '#374151' }}>
                                                        {absence.date}
                                                    </div>
                                                    {canCancelAbsence ? (
                                                        <button
                                                            disabled={readOnly || isSubmitting}
                                                            title={readOnly ? '조회 전용 화면에서는 취소할 수 없습니다.' : undefined}
                                                            onClick={() => handleCancelAbsence(absence)}
                                                            style={{
                                                                padding: '6px 12px',
                                                                background: '#dc2626',
                                                                color: 'white',
                                                                border: 'none',
                                                                borderRadius: '6px',
                                                                cursor: 'pointer',
                                                                fontSize: '13px'
                                                            }}
                                                        >
                                                            취소
                                                        </button>
                                                    ) : (
                                                        <span style={{
                                                            padding: '6px 12px',
                                                            background: '#e5e7eb',
                                                            color: '#6b7280',
                                                            borderRadius: '6px',
                                                            fontSize: '13px'
                                                        }}>
                                                            {requestDataState === 'ready' ? '수업 시작됨' : '확인 필요'}
                                                        </span>
                                                    )}
                                                </div>
                                            </div>
                                        );
                                    })}
                                </div>
                            )}
                        </div>
                    </div>
                )}

                {/* 신청 유형 선택 */}
                <div className="request-type-selector">
                    <label className={`type-option ${requestType === 'holding' ? 'selected' : ''} ${hasUsedAllHoldings ? 'disabled' : ''}`}>
                        <input
                            type="radio"
                            name="requestType"
                            value="holding"
                            checked={requestType === 'holding'}
                            disabled={hasUsedAllHoldings}
                            onChange={() => {
                                setRequestType('holding');
                                setSelectedDates([]);
                            }}
                        />
                        <span className="type-icon">⏸️</span>
                        <span className="type-label">홀딩 신청</span>
                        <span className="type-desc">{hasUsedAllHoldings ? '사용 완료' : `선택한 등록 잔여: ${selectedRemainingHoldings}회`}</span>
                    </label>
                    <label className={`type-option absence ${requestType === 'absence' ? 'selected' : ''}`}>
                        <input
                            type="radio"
                            name="requestType"
                            value="absence"
                            checked={requestType === 'absence'}
                            onChange={() => {
                                setRequestType('absence');
                                setSelectedDates([]);
                            }}
                        />
                        <span className="type-icon">❌</span>
                        <span className="type-label">결석 신청</span>
                        <span className="type-desc">특정 날짜 결석</span>
                    </label>
                </div>

                {/* 달력 */}
                <div className="calendar-card">
                    <h2 className="form-title">{requestType === 'absence' ? '결석 날짜 선택' : '홀딩 날짜 선택'}</h2>
                    <p className="calendar-subtitle">
                        수업일을 클릭하여 {requestType === 'absence' ? '결석할' : '홀딩할'} 날짜를 선택하세요 (여러 날짜 선택 가능)
                    </p>
                    <div className="calendar">
                        <div className="calendar-header">
                            <button onClick={goToPreviousMonth} className="month-nav-button">
                                ◀
                            </button>
                            <h3>{calendar.year}년 {calendar.month + 1}월</h3>
                            <button onClick={goToNextMonth} className="month-nav-button">
                                ▶
                            </button>
                        </div>

                        <div className="calendar-weekdays">
                            {['월', '화', '수', '목', '금'].map(day => (
                                <div key={day} className="weekday">{day}</div>
                            ))}
                        </div>

                        <div className="calendar-grid">
                            {calendar.dates.map((date, index) => {
                                if (!date) {
                                    return <div key={index} className="calendar-day empty"></div>;
                                }

                                const isExtension = visibleExtensions.has(formatLocalDate(date));
                                const isInPeriod = isWithinMembershipPeriod(date) || isExtension;
                                const isClass = isClassDay(date) && isInPeriod; // 수강 기간 내의 수업일만 표시
                                const isMakeupDay = !!getMakeupForDate(date); // 보강 출석일
                                const isHolding = isHoldingDate(date);
                                const isAgreedAbsence = agreedAbsences.has(formatLocalDate(date));
                                const isAbsence = isAgreedAbsence || absences.some(a => a.date === formatLocalDate(date));
                                const isSelected = selectedDates.includes(formatLocalDate(date));
                                const isPast = date < new Date(new Date().setHours(0, 0, 0, 0));
                                const koreanHolidayName = isHoliday(date);
                                const dateStr = formatLocalDate(date);
                                const coachHolidayName = coachHolidays[dateStr];
                                const holidayName = koreanHolidayName || coachHolidayName; // 한국 공휴일 또는 코치 설정 휴일
                                const isOutOfPeriod = !isInPeriod; // 수강 기간 외 날짜
                                const canRequest = !getDateRequestError(date);

                                return (
                                    <div
                                        key={index}
                                        className={`calendar-day
                                            ${isClass ? 'class-day' : ''}
                                            ${isHolding ? 'holding-day' : ''}
                                            ${isAbsence ? 'absence-day' : ''}
                                            ${isAgreedAbsence ? 'agreed-absence-day' : ''}
                                            ${isSelected ? 'selected' : ''}
                                            ${holidayName ? 'holiday-day' : ''}
                                            ${!canRequest ? 'disabled' : ''}
                                            ${isPast ? 'past' : ''}
                                            ${isOutOfPeriod ? 'out-of-period' : ''}`}
                                        onClick={() => handleDateClick(date)}
                                    >
                                        <span className="day-number">{date.getDate()}</span>
                                        {isClass && !isMakeupDay && !isHolding && !isAgreedAbsence && <span className="class-indicator">●</span>}
                                        {isMakeupDay && !isHolding && <span className="class-indicator" style={{ color: 'var(--caution)' }}>●</span>}
                                        {isMakeupDay && !isHolding && <span className="makeup-badge" style={{ fontSize: '9px', color: 'var(--text)', fontWeight: 600 }}>보강</span>}
                                        {isHolding && <span className="holding-badge">홀딩</span>}
                                        {isAbsence && <span className="absence-badge">{isAgreedAbsence ? '합의결석' : '결석'}</span>}
                                        {holidayName && <span className="holiday-badge">{holidayName}</span>}
                                    </div>
                                );
                            })}
                        </div>

                        <div className="calendar-legend">
                            <div className="legend-item">
                                <span className="legend-dot class" /> 수업일
                            </div>
                            <div className="legend-item">
                                <span className="legend-dot makeup" /> 보강
                            </div>
                            <div className="legend-item">
                                <span className="legend-dot holding" /> 홀딩 신청
                            </div>
                            <div className="legend-item">
                                <span className="legend-dot absence" /> 결석·합의결석
                            </div>
                            <div className="legend-item">
                                <span className="legend-dot holiday" /> 공휴일
                            </div>
                            <div className="legend-item">
                                <span className="legend-dot selected" /> 선택됨
                            </div>
                        </div>
                    </div>
                </div>

                {selectedDates.length > 0 && (
                    <div className="selected-info">
                        <p>선택한 날짜: <strong>{selectedDates.length}일</strong></p>
                        <div className="selected-dates-list">
                            {selectedDates.map(dateStr => (
                                <span key={dateStr} className="selected-date-chip">
                                    {formatMonthDay(dateStr)}
                                </span>
                            ))}
                        </div>
                        <button
                            onClick={() => setShowConfirmation(true)}
                            className="submit-button"
                            disabled={isSubmitting || Boolean(selectedDatesError)}
                        >
                            <span>{isSubmitting ? '신청 중...' : (requestType === 'holding' ? '홀딩 신청하기' : '결석 신청하기')}</span>
                            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor">
                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
                            </svg>
                        </button>
                        {selectedDatesError && !isSubmitting && <p className="holding-deadline-notice" role="alert">{selectedDatesError}</p>}
                    </div>
                )}
            </div>

            {showConfirmation && <ReviewModal title={requestType === 'holding' ? '홀딩 신청 확인' : '결석 신청 확인'} busy={isSubmitting} onClose={() => setShowConfirmation(false)}>
                <p className="holding-confirm-dates">{selectedDates.map(date => date.slice(5).replace('-', '/')).join(', ')} · 총 {selectedDates.length}일</p>
                <p className="holding-confirm-description">{requestType === 'holding'
                    ? '선택한 수업을 쉬고, 해당 수업일만큼 수강 기간을 연장합니다. 홀딩 사용 횟수는 1회 차감됩니다.'
                    : '선택한 수업의 결석을 알립니다. 수업 횟수는 차감되며 수강 기간은 연장되지 않습니다.'}</p>
                <div className="holding-confirm-actions">
                    <button type="button" disabled={isSubmitting} onClick={() => setShowConfirmation(false)}>다시 선택</button>
                    <button type="button" disabled={readOnly || isSubmitting || Boolean(selectedDatesError)} onClick={() => { setShowConfirmation(false); void handleSubmit(); }}>{readOnly ? '조회 전용 · 신청 불가' : isSubmitting ? '신청 중…' : '신청 확정'}</button>
                </div>
            </ReviewModal>}

            {/* 홀딩 내역 */}
            <div className="history-card">
                <h2 className="form-title">홀딩 신청 내역</h2>
                <div className="history-list">
                    {holdingHistory.length === 0 ? (
                        <p className="empty-message">홀딩 신청 내역이 없습니다.</p>
                    ) : (
                        holdingHistory.map((item, index) => (
                            <div key={index} className="history-item">
                                <div className="history-info">
                                    <div className="history-date">
                                        {item.startDate === item.endDate
                                            ? item.startDate
                                            : `${item.startDate} ~ ${item.endDate}`}
                                    </div>
                                    <div className="history-days">
                                        {item.dates.length}일
                                    </div>
                                </div>
                                <div className={`history-status approved`}>
                                    {item.status}
                                </div>
                            </div>
                        ))
                    )}
                </div>
            </div>
        </div>
    );
};

export default HoldingManager;
