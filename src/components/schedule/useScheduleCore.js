import { scheduleOnDate } from '../../utils/contractChange';
import { totalPayment } from '../../utils/splitPayment';
import { useCallback, useMemo } from 'react';
import { useWeeklyData } from '../../hooks/useWeeklyData';
import {
    getStudentField,
    parseHoldingStatus,
    parseSheetDate as parseSheetDateSvc,
} from '../../services/googleSheetsService';
import {
    parseScheduleString,
    parseSheetDate,
    parseAgreedAbsenceDates,
    formatDateISO,
    weekDateToISO,
    transformGoogleSheetsData,
    getScheduleSortKey,
    isDelayedReregistration,
} from '../../utils/scheduleUtils';
import { MOCK_DATA, MAX_CAPACITY, KOREAN_HOLIDAYS, PERIODS } from '../../data/mockData';
import { getMakeupRequestsByWeek, getAbsencesByDate } from '../../services/firebaseService';
import { getUnpaidStudentNames } from '../../utils/studentList';
import { secondClassDayISO, cappedEndForFirstClassMove } from '../../utils/makeupEndDate';
import { computeSlotOccupancy, getPendingNamesForSlot } from '../../utils/slotOccupancy';
import { nextRegistrationSlotState } from '../../utils/nextRegistrationSlot';

/**
 * 코치/학생 시간표 양쪽이 쓰는 파생 데이터와 헬퍼를 한 훅으로 집중.
 * useWeeklyData(주간 Firebase 데이터)를 내부에서 래핑하여 함께 노출한다.
 */
export function useScheduleCore({
    user,
    students,
    mode,
    studentData,
    refresh,
    pendingRegistrations = [],
    readOnly = false,
}) {
    const weeklyData = useWeeklyData({ user, students, studentData, mode, refresh, readOnly });
    const { weekMakeupRequests, weekHoldings, weekAbsences, weekHolidays, currentWeekStart } = weeklyData;

    // ── Student holding period (from Sheets N/O columns) ──
    const studentHoldingRange = useMemo(() => {
        if (!studentData) return null;
        const holdingStatus = getStudentField(studentData, '홀딩 사용여부');
        const holdingInfo = parseHoldingStatus(holdingStatus);
        if (!holdingInfo.isCurrentlyUsed) return null;
        const startStr = getStudentField(studentData, '홀딩 시작일');
        const endStr = getStudentField(studentData, '홀딩 종료일');
        if (!startStr || !endStr) return null;
        const start = parseSheetDateSvc(startStr);
        const end = parseSheetDateSvc(endStr);
        if (!start || !end) return null;
        return { start: formatDateISO(start), end: formatDateISO(end) };
    }, [studentData]);

    // 홀딩 날짜 체크: holdingDates 배열이 있으면 개별 날짜 비교, 없으면 범위 폴백
    const isDateHeld = (holding, date) => {
        if (holding.holdingDates && holding.holdingDates.length > 0) {
            return holding.holdingDates.includes(date);
        }
        return holding.startDate <= date && holding.endDate >= date;
    };

    // 임의 날짜가 본인(학생) 홀딩 기간 내인지 판정
    const isMyHoldingDate = (date) => {
        if (!date) return false;
        const myHolding = weekHoldings.find(h => h.studentName === user?.username);
        if (myHolding) return isDateHeld(myHolding, date);
        if (!studentHoldingRange) return false;
        return date >= studentHoldingRange.start && date <= studentHoldingRange.end;
    };

    // 보강 목적지가 본인(학생) 홀딩 기간 내인지 판정
    const isMakeupHeld = (makeup) => isMyHoldingDate(makeup.makeupClass?.date);

    const studentSchedule = useMemo(() => {
        if (!studentData) return [];
        const scheduleStr = getStudentField(studentData, '요일 및 시간');
        return parseScheduleString(scheduleStr);
    }, [studentData]);

    const scheduleData = useMemo(() => {
        // 학생의 여석 판단에 예시 명단을 사용하지 않는다. 기존 코치 표시만 유지한다.
        if (!students || students.length === 0) return !readOnly && (user?.role === 'coach' || mode === 'studentForce') ? MOCK_DATA : transformGoogleSheetsData([]);
        return transformGoogleSheetsData(students);
    }, [students, readOnly, user?.role, mode]);

    // 코치 "신규 전용"을 정본으로 현재 활성 시간표 + 다음 등록 시간표(시작지연) + pending 신규 신청을 센다.
    // 외부 신규 신청 페이지와 같은 계산을 공유해 두 화면의 여석을 일치시킨다.
    const newStudentSlotOccupancy = useMemo(
        () => computeSlotOccupancy(students || [], pendingRegistrations, parseScheduleString),
        [students, pendingRegistrations]
    );

    // 미결제(K열=X) 수강생 이름 집합 — 코치 시간표 배지용
    const unpaidStudentNames = useMemo(() => {
        if (user?.role !== 'coach') return new Set();
        return getUnpaidStudentNames(students || []);
    }, [user, students]);

    // Week dates (Mon-Fri) as { '월': 'M/D', ... }
    const weekDates = useMemo(() => {
        const monday = new Date(`${currentWeekStart}T00:00:00`);

        const dates = {};
        const dayNames = ['월', '화', '수', '목', '금'];
        dayNames.forEach((dayName, index) => {
            const date = new Date(monday);
            date.setDate(monday.getDate() + index);
            dates[dayName] = `${date.getMonth() + 1}/${date.getDate()}`;
        });
        return dates;
    }, [currentWeekStart]);

    // ── Effective end date (considering makeup requests) ──
    const getEffectiveEndDate = useCallback((student, endDate) => {
        if (!endDate || !weekMakeupRequests || weekMakeupRequests.length === 0) return endDate;
        const name = student['이름'];
        if (!name) return endDate;

        const endDateStr = formatDateISO(endDate);
        const isActiveOrCompleted = (m) => m.status === 'active' || m.status === 'completed';
        const isMakeupForCurrentMembership = (m) =>
            m.studentName === name &&
            isActiveOrCompleted(m) &&
            m.originalClass?.date &&
            m.originalClass.date <= endDateStr;

        // 종료일 이후 보강 중, 기존 수강 기간 안의 수업을 옮긴 보강만 종료일 연장에 반영한다.
        // 이미 종료된 뒤 남아 있는 정규 시간표에서 신청한 보강은 재등록 지연 판정을 가리면 안 된다.
        const makeupsAfterEnd = weekMakeupRequests.filter(m =>
            isMakeupForCurrentMembership(m) &&
            m.makeupClass?.date > endDateStr
        );

        // 종료일 당일 수업을 보강으로 옮긴 경우
        const makeupFromEndDate = weekMakeupRequests.find(m =>
            isMakeupForCurrentMembership(m) &&
            m.originalClass.date === endDateStr &&
            m.makeupClass?.date
        );

        // 종료일 이후 보강이 있으면, 가장 늦은 보강일을 effective end로
        if (makeupsAfterEnd.length > 0) {
            // 종료일이 그 주 '첫 수업일'인 경우: 그 종료일 수업을 뒤로 옮겨도
            // '두번째 수업일'(그 수업도 보강이면 그 보강일)까지만 인정. (makeupEndDate 규칙)
            const scheduleStr = student['요일 및 시간'] || '';
            const secondScheduledISO = secondClassDayISO(scheduleStr, endDateStr);
            let secondMakeupISO = null;
            if (secondScheduledISO) {
                const secondM = weekMakeupRequests.find(m =>
                    m.studentName === name && isActiveOrCompleted(m) &&
                    m.originalClass?.date === secondScheduledISO
                );
                secondMakeupISO = secondM?.makeupClass?.date || null;
            }

            let latestDate = new Date(endDate);
            for (const m of makeupsAfterEnd) {
                let makeupISO = m.makeupClass.date;
                // 종료일(첫 수업일) 수업을 전진 보강한 건만 두번째 수업일로 캡
                if (secondScheduledISO && m.originalClass.date === endDateStr) {
                    const capped = cappedEndForFirstClassMove({
                        scheduleStr, endDateISO: endDateStr, firstMakeupISO: makeupISO, secondMakeupISO,
                    });
                    if (capped) makeupISO = capped.capISO;
                }
                const makeupDate = new Date(makeupISO + 'T00:00:00');
                if (makeupDate > latestDate) latestDate = makeupDate;
            }
            return latestDate;
        }

        // 종료일 당일 수업만 옮긴 경우 (보강일이 종료일 이전)
        if (makeupFromEndDate) {
            const makeupDate = new Date(makeupFromEndDate.makeupClass.date + 'T00:00:00');

            // 종료일 이전에 남아있는 마지막 정규 수업일 찾기
            const schedule = student['요일 및 시간'] || '';
            const parsed = parseScheduleString(schedule);
            const scheduleDays = parsed.map(p => p.day);
            const dayNames = ['일', '월', '화', '수', '목', '금', '토'];

            let lastRegularDate = null;
            const checkDate = new Date(endDate);
            for (let i = 0; i < 7; i++) {
                checkDate.setDate(checkDate.getDate() - 1);
                const dayName = dayNames[checkDate.getDay()];
                if (scheduleDays.includes(dayName)) {
                    lastRegularDate = new Date(checkDate);
                    break;
                }
            }

            // 보강일 vs 마지막 정규수업일 중 더 늦은 날짜 반환
            if (lastRegularDate && lastRegularDate > makeupDate) {
                return lastRegularDate;
            }
            return makeupDate;
        }
        return endDate;
    }, [weekMakeupRequests]);

    // ── Coach banners: last day students & delayed re-registration ──
    const lastDayStudents = useMemo(() => {
        if (user?.role !== 'coach' || !students || students.length === 0) return [];
        const today = new Date();
        today.setHours(0, 0, 0, 0);
        const todayDayNames = ['일', '월', '화', '수', '목', '금', '토'];
        const todayDay = todayDayNames[today.getDay()];
        const todayStr = formatDateISO(today);

        const endsToday = (student, endDateStr, schedule) => {
            if (!endDateStr) return false;
            const endDate = parseSheetDate(endDateStr);
            if (!endDate) return false;
            endDate.setHours(0, 0, 0, 0);
            const effectiveEnd = getEffectiveEndDate({ ...student, '요일 및 시간': schedule }, endDate);
            effectiveEnd.setHours(0, 0, 0, 0);
            return effectiveEnd.getTime() === today.getTime();
        };
        // 재등록 공백 기간(직전 등록 종료~미리 등록 시작 전)엔 다음 등록 행이 대표라 직전 등록도 본다(2026-12-18 수강생27).
        return students.map(student => {
            if (endsToday(student, student['종료날짜'], student['요일 및 시간'])) return { student, schedule: student['요일 및 시간'] || '' };
            const prevSchedule = student._prevSchedule || student['요일 및 시간'] || '';
            if (student._prevEndDate && endsToday(student, student._prevEndDate, prevSchedule)) return { student, schedule: prevSchedule, prev: true };
            return null;
        }).filter(Boolean).map(({ student: s, schedule, prev }) => {
            const name = s['이름'];
            if (!name) return null;
            // 직전 등록이면 대표 행(다음 등록)이 아니라 직전 등록의 결제금액을 보인다.
            const payment = prev ? (s._prevPayment || '') : totalPayment(s);

            const makeupToday = weekMakeupRequests && weekMakeupRequests.find(m =>
                m.studentName === name &&
                m.makeupClass.date === todayStr &&
                (m.status === 'active' || m.status === 'completed')
            );

            let todayPeriod;
            if (makeupToday) {
                todayPeriod = makeupToday.makeupClass.period;
            } else {
                const parsed = parseScheduleString(schedule);
                const todayClass = parsed.find(p => p.day === todayDay);
                todayPeriod = todayClass ? todayClass.period : 999;
            }
            // fromPrev: 직전(결제된) 등록의 마지막 수업 — 대표 행(미리 등록)의 미결제를 붙이지 않는다.
            return { name, schedule, payment, todayPeriod, ...(s._registeredMonths ? { registeredMonths: s._registeredMonths } : {}), ...(prev ? { fromPrev: true } : {}) };
        }).filter(Boolean).sort((a, b) => a.todayPeriod - b.todayPeriod);
    }, [user, students, weekMakeupRequests, getEffectiveEndDate]);

    // 이름 → 마지막 수업 { 날짜ISO, 교시 }. 셀에서 "(마지막)" 표기용.
    // effectiveEnd(보강 반영 종료일)이 떨어지는 날짜의 교시(보강이면 보강 교시, 아니면 정규 교시).
    const lastClassByName = useMemo(() => {
        const map = new Map();
        if (user?.role !== 'coach' || !students || students.length === 0) return map;
        const dayNames = ['일', '월', '화', '수', '목', '금', '토'];
        const lastClassOf = (student, endDateStr, schedule) => {
            const name = student['이름'];
            if (!name || !endDateStr) return null;
            const endDate = parseSheetDate(endDateStr);
            if (!endDate) return null;
            endDate.setHours(0, 0, 0, 0);
            const effectiveEnd = getEffectiveEndDate({ ...student, '요일 및 시간': schedule }, endDate);
            effectiveEnd.setHours(0, 0, 0, 0);
            const dateISO = formatDateISO(effectiveEnd);

            const makeup = weekMakeupRequests && weekMakeupRequests.find(m =>
                m.studentName === name &&
                m.makeupClass?.date === dateISO &&
                (m.status === 'active' || m.status === 'completed')
            );
            let period;
            if (makeup) {
                period = makeup.makeupClass.period;
            } else {
                const cls = parseScheduleString(schedule || '').find(p => p.day === dayNames[effectiveEnd.getDay()]);
                period = cls ? cls.period : null;
            }
            return period == null ? null : { dateISO, period };
        };
        students.forEach(student => {
            const name = student['이름'];
            if (!name) return;
            // 직전 등록이 끝나고 다음 등록 시작 전(공백 기간)엔 다음 등록 행이 대표로 잡히므로,
            // 직전 등록의 마지막 수업(보강 반영)도 후보로 본다(2026-12-18 수강생27: 12/16 종료 → 12/18 보강이 마지막인데 1/20로 계산됨).
            const candidates = [
                lastClassOf(student, student['종료날짜'], student['요일 및 시간']),
                student._prevEndDate ? lastClassOf(student, student._prevEndDate, student._prevSchedule || student['요일 및 시간']) : null,
            ].filter(Boolean);
            candidates.forEach(lc => {
                // 이름당 하나 — 보는 주(월요일) 이후 가장 가까운 마지막 수업, 없으면 가장 늦은 것
                const prev = map.get(name);
                const upcoming = d => d.dateISO >= currentWeekStart;
                if (!prev
                    || (upcoming(lc) && (!upcoming(prev) || lc.dateISO < prev.dateISO))
                    || (!upcoming(lc) && !upcoming(prev) && lc.dateISO > prev.dateISO)) map.set(name, lc);
            });
        });
        return map;
    }, [user, students, weekMakeupRequests, getEffectiveEndDate, currentWeekStart]);

    const delayedReregistrationStudents = useMemo(() => {
        if (user?.role !== 'coach' || !students || students.length === 0) return [];
        const today = new Date();
        today.setHours(0, 0, 0, 0);

        const latestByName = {};
        students.forEach(student => {
            const name = student['이름'];
            if (!name) return;
            const endDateStr = student['종료날짜'];
            if (!endDateStr) return;
            const endDate = parseSheetDate(endDateStr);
            if (!endDate) return;
            if (!latestByName[name] || endDate > latestByName[name].endDate) {
                latestByName[name] = { student, endDate };
            }
        });

        return Object.values(latestByName).filter(({ student, endDate }) => {
            const ed = new Date(endDate);
            ed.setHours(0, 0, 0, 0);
            const effectiveEnd = getEffectiveEndDate(student, ed);
            effectiveEnd.setHours(0, 0, 0, 0);
            return isDelayedReregistration({
                effectiveEnd,
                today,
                schedule: student['요일 및 시간'],
                hasNextRegistration: !!student._nextStartDate,
            });
        }).map(({ student, endDate }) => {
            const name = student['이름'];
            const schedule = student['요일 및 시간'] || '';
            const payment = totalPayment(student);
            const endDateFormatted = `${endDate.getMonth() + 1}/${endDate.getDate()}`;
            return { name, schedule, payment, endDate: endDateFormatted, ...(student._registeredMonths ? { registeredMonths: student._registeredMonths } : {}) };
        }).sort((a, b) => getScheduleSortKey(a.schedule) - getScheduleSortKey(b.schedule));
    }, [user, students, getEffectiveEndDate]);

    // ── Cell data computation ──
    // fresh: { makeups, absences } — 저장 직전 서버에서 다시 읽은 그 날짜 기록. 없으면 화면 데이터 사용.
    function getCellData(day, periodObj, fresh = null) {
        const cellMakeups = fresh?.makeups ?? weekMakeupRequests;
        const cellAbsences = fresh?.absences ?? weekAbsences;
        const regularClass = scheduleData.regularEnrollments.find(
            e => e.day === day && e.period === periodObj.id
        );
        const cellISO = weekDates[day] ? weekDateToISO(weekDates[day]) : '';
        const changedStudents = (students || []).filter(s => String(getStudentField(s, '특이사항') || '').includes('[계약변경이력:'));
        const changedNames = new Set(changedStudents.map(s => s['이름']));
        const studentNames = (regularClass ? [...regularClass.names] : []).filter(name => !changedNames.has(name));
        if (cellISO) changedStudents.forEach(s => {
            if (parseScheduleString(scheduleOnDate(s, cellISO, getStudentField)).some(slot => slot.day === day && slot.period === periodObj.id)) studentNames.push(s['이름']);
        });
        // 다음(미리) 등록의 시간표가 다르면: 시작 전엔 새 칸을 '미리 잡은 자리'(시작지연·자리 차지), 시작 후 날짜는 새 시간표로 바꿔 보인다.
        const reservedNames = [];
        if (cellISO) (students || []).forEach(s => {
            const name = s['이름'];
            const state = nextRegistrationSlotState({ currentSchedule: scheduleOnDate(s, cellISO, getStudentField), nextSchedule: s._nextSchedule,
                nextStartDate: s._nextStartDate, day, period: periodObj.id, dateISO: cellISO });
            if (!state || !name) return;
            const at = studentNames.indexOf(name);
            if (state === 'moved-out') { if (at !== -1) studentNames.splice(at, 1); return; }
            if (at === -1) studentNames.push(name);
            if (state === 'reserved') reservedNames.push(name);
        });

        const subs = scheduleData.substitutes.filter(
            s => s.day === day && s.period === periodObj.id
        );

        let makeupStudents = [];
        let makeupHeldStudents = [];
        let makeupAbsentOnMakeupSlot = [];
        let makeupMovedStudents = [];
        let absenceStudents = [];
        let agreedAbsenceStudents = [];
        let holdingStudents = [];
        let delayedStartStudents = [];
        let newStudents = [];

        const dateStr = weekDates[day];
        if (dateStr) {
            const slotDate = weekDateToISO(dateStr);

            // 보강 목적지 슬롯: 결석/홀딩 여부에 따라 분류
            const makeupRequestsForSlot = cellMakeups.filter(m =>
                m.makeupClass.day === day &&
                m.makeupClass.period === periodObj.id &&
                m.makeupClass.date === slotDate
            );
            for (const m of makeupRequestsForSlot) {
                const name = m.studentName;
                const isAbsent = cellAbsences.some(a =>
                    a.studentName === name && a.date === slotDate
                );
                if (isAbsent) {
                    makeupAbsentOnMakeupSlot.push(name);
                    continue;
                }
                const isHeld = weekHoldings.some(h =>
                    h.studentName === name && isDateHeld(h, slotDate)
                );
                if (isHeld) {
                    makeupHeldStudents.push(name);
                } else {
                    makeupStudents.push(name);
                }
            }

            // 그 칸으로 보강 오는 사람은 정규·시작지연으로 다시 넣지 않는다 — 보강으로만 보이고 자리도 한 번만 센다
            // (2026-12-18 수강생27: 마지막 수업을 미리 등록 시간표의 금5로 옮겨 보강+시작지연 이중 표시·2자리 계산).
            const makeupHere = new Set([...makeupStudents, ...makeupHeldStudents, ...makeupAbsentOnMakeupSlot]);

            // 보강 원래 자리: 다른 시간으로 이동한 학생 (보강이동 표시)
            makeupMovedStudents = cellMakeups
                .filter(m =>
                    m.originalClass.day === day &&
                    m.originalClass.period === periodObj.id &&
                    m.originalClass.date === slotDate
                )
                .map(m => m.studentName);

            holdingStudents = weekHoldings
                .filter(h => isDateHeld(h, slotDate))
                .map(h => h.studentName)
                .filter(name => studentNames.includes(name));

            const slotDateObj = new Date(slotDate + 'T00:00:00');
            const delayedStudentsRaw = students.filter(s => {
                const name = s['이름'];
                if (!name || !studentNames.includes(name)) return false;
                if (holdingStudents.includes(name)) return false;
                const startDateStr = s['시작날짜'];
                if (!startDateStr) return false;
                const startDate = parseSheetDate(startDateStr);
                if (!startDate || startDate <= slotDateObj) return false;
                const hasActiveEnrollment = students.some(other => {
                    if (other === s || other['이름'] !== name) return false;
                    const endDateStr = other['종료날짜'];
                    if (!endDateStr) return false;
                    const endDate = parseSheetDate(endDateStr);
                    return endDate && endDate >= slotDateObj;
                });
                if (hasActiveEnrollment) return false;
                const prevEndDateStr = s._prevEndDate;
                if (prevEndDateStr) {
                    const prevEndDate = parseSheetDate(prevEndDateStr);
                    if (prevEndDate && prevEndDate >= slotDateObj) return false;
                }
                return true;
            });

            newStudents = delayedStudentsRaw
                .filter(s => getStudentField(s, '신규/재등록') === '신규')
                .map(s => s['이름']);
            const delayedAll = [...new Set([...delayedStudentsRaw
                .filter(s => getStudentField(s, '신규/재등록') !== '신규')
                .map(s => s['이름']), ...reservedNames])];
            delayedAll.filter(name => makeupHere.has(name)).forEach(name => {
                const at = studentNames.indexOf(name);
                if (at !== -1) studentNames.splice(at, 1);
            });
            delayedStartStudents = delayedAll.filter(name => !makeupHere.has(name));

            absenceStudents = cellAbsences
                .filter(a => a.date === slotDate && studentNames.includes(a.studentName))
                .map(a => a.studentName)
                .filter(name => !makeupMovedStudents.includes(name));

            agreedAbsenceStudents = students
                .filter(s => {
                    const name = s['이름'];
                    if (!name || !studentNames.includes(name)) return false;
                    if (makeupMovedStudents.includes(name) || absenceStudents.includes(name)) return false;
                    const notes = s['특이사항'] || getStudentField(s, '특이사항') || '';
                    return parseAgreedAbsenceDates(notes).includes(slotDate);
                })
                .map(s => s['이름']);
        }

        const allAbsentStudents = [...new Set([...makeupMovedStudents, ...absenceStudents, ...agreedAbsenceStudents])];
        const activeStudents = studentNames.filter(name =>
            !allAbsentStudents.includes(name) &&
            !holdingStudents.includes(name) &&
            !delayedStartStudents.includes(name) &&
            !newStudents.includes(name)
        );

        const regularStudentsPresent = studentNames.filter(name =>
            !holdingStudents.includes(name) &&
            !delayedStartStudents.includes(name) &&
            !newStudents.includes(name)
        );

        let currentCount, availableSeats, isFull;
        // 승인 전 신청은 코치에게만 표시하며 실제 출석/보강 여석 계산에 섞지 않는다.
        const pendingNames = user?.role === 'coach'
            ? getPendingNamesForSlot(pendingRegistrations, day, periodObj.id)
            : [];

        if (mode === 'student' && user?.role === 'coach') {
            // Coach "신규 전용" mode: 현재 활성 시간표 + 다음 등록 시간표 + pending 신규 신청
            currentCount = newStudentSlotOccupancy[`${day}-${periodObj.id}`] || 0;
            availableSeats = Math.max(0, MAX_CAPACITY - currentCount);
            isFull = availableSeats === 0;
        } else {
            // 시작지연(재등록·미리 잡은 자리)은 아직 오지 않지만 그 사람 자리이므로 찬 것으로 센다(2026-12-03 사용자 결정).
            currentCount = activeStudents.length + subs.length + makeupStudents.length + delayedStartStudents.length;
            availableSeats = Math.max(0, MAX_CAPACITY - currentCount);
            isFull = availableSeats === 0;
        }

        return {
            studentNames,
            subs,
            currentCount,
            availableSeats,
            isFull,
            activeStudents,
            makeupStudents,
            makeupHeldStudents,
            makeupAbsentOnMakeupSlot,
            makeupMovedStudents,
            absenceStudents,
            agreedAbsenceStudents,
            holdingStudents,
            delayedStartStudents,
            newStudents,
            pendingNames,
            regularStudentsPresent,
        };
    }

    // 보강을 확정하기 직전, 그 칸 인원을 서버 최신 기록으로 다시 센다.
    // 화면을 오래 열어 둔 사이 다른 수강생이 자리를 채웠으면 정원(7명)을 넘기므로 막아야 한다.
    // 이번 주 화면 밖 날짜는 판단할 수 없어 null. 조회 실패는 호출자에게 throw.
    async function getFreshCellData(slot) {
        const periodObj = PERIODS.find(p => p.id === Number(slot.period));
        if (!periodObj || !weekDates[slot.day] || weekDateToISO(weekDates[slot.day]) !== slot.date) return null;
        const [makeups, absences] = await Promise.all([
            getMakeupRequestsByWeek(slot.date, slot.date),
            getAbsencesByDate(slot.date),
        ]);
        return getCellData(slot.day, periodObj, { makeups, absences });
    }

    // ── Holiday detection for a slot ──
    function getHolidayInfo(day) {
        if (!weekDates[day]) return null;
        const slotDateStr = weekDateToISO(weekDates[day]);

        const firebaseMatch = weekHolidays.find(h => h.date === slotDateStr);
        if (firebaseMatch) return firebaseMatch.reason || '';

        if (KOREAN_HOLIDAYS[slotDateStr]) return KOREAN_HOLIDAYS[slotDateStr];
        return null;
    }

    return {
        ...weeklyData,
        studentHoldingRange,
        studentSchedule,
        scheduleData,
        newStudentSlotOccupancy,
        weekDates,
        isDateHeld,
        isMyHoldingDate,
        isMakeupHeld,
        getEffectiveEndDate,
        lastDayStudents,
        delayedReregistrationStudents,
        lastClassByName,
        getCellData,
        getFreshCellData,
        getHolidayInfo,
        unpaidStudentNames,
    };
}
