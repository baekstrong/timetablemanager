import { REVIEW_MIN_MONTHS } from '../../utils/reviewRequest';
import { totalPayment } from '../../utils/splitPayment';

// Shared display rules. Data loading and writes belong to the calling screen.
export function visibleTaskGroups(groups = []) {
    return groups.map(group => ({ ...group, items: group.items.filter(item => !item.completed) }))
        .filter(group => group.items.length > 0);
}

export function attendingNames(cell) {
    if (!cell) return [];
    const excluded = new Set([
        ...(cell.makeupMovedStudents || []), ...(cell.absenceStudents || []),
        ...(cell.agreedAbsenceStudents || []), ...(cell.holdingStudents || []),
        ...(cell.makeupHeldStudents || []), ...(cell.makeupAbsentOnMakeupSlot || []),
    ]);
    return [...new Set([
        ...(cell.regularStudentsPresent || []).filter(name => !excluded.has(name)),
        ...(cell.makeupStudents || []).filter(name => !excluded.has(name)),
        ...(cell.subs || []).map(sub => sub.name),
    ])];
}

export function currentLessonId(lessons, minutes) {
    return lessons.find(lesson => minutes >= lesson.startMinute && minutes < lesson.endMinute)?.id ?? null;
}

// 마지막으로 지난 사전 갱신 경계. 시작/종료 시각에는 다시 바뀌지 않는다.
export function lessonRefreshId(lessons, minutes) {
    return lessons.filter(lesson => minutes >= lesson.startMinute - 30)
        .reduce((latest, lesson) => !latest || lesson.startMinute > latest.startMinute ? lesson : latest, null)?.id ?? null;
}

export function automaticLessonId(lessons, minutes) {
    return currentLessonId(lessons, minutes)
        ?? lessons.find(lesson => lesson.startMinute > minutes)?.id
        ?? null;
}

export function sortedWeekLessons(lessons, startISO, endISO) {
    return lessons.filter(lesson => lesson.date >= startISO && lesson.date <= endISO)
        .toSorted((a, b) => a.date.localeCompare(b.date) || a.startMinute - b.startMinute);
}

const sheetDay = value => {
    const digits = String(value || '').replace(/\D/g, '');
    return digits.length === 6 ? `${Number(digits.slice(2, 4))}/${Number(digits.slice(4))}` : '';
};

// 미결제(K=X) 등록 한 줄. 결제 확인은 이 등록 행에만 저장된다.
function unpaidItem(row) {
    const start = sheetDay(row['시작날짜']);
    const end = sheetDay(row['종료날짜']);
    const detail = [row['요일 및 시간'], totalPayment(row)].filter(Boolean).join(', ');
    const description = row._pausedTotal ? '일시정지 중'
        : start && end ? `수강 기간: ${start} ~ ${end}` : '';
    return {
        id: `unpaid-${row._foundSheetName}-${row._rowIndex}`, type: 'payment', name: row['이름'], student: row,
        title: `${row['이름']}${detail ? `(${detail})` : ''}`, actionLabel: '결제 확인',
        ...(description ? { description } : {}),
    };
}

// 코치 첫 화면에는 수강 종료와 관련된 두 목록과 미결제 목록을 표시한다.
// 미결제는 신규·재등록·미리 등록 모두 대상이며, 위 두 목록에서 이미 결제 확인을 주는 등록은 빼서 두 번 뜨지 않게 한다.
// 3개월 이상 다닌 사람은 마지막 수업·미재등록 줄 모두에 리뷰 부탁을 함께 띄운다. reviewAsked가 null이면(기록 로드 전/실패) 띄우지 않는다.
// 신규/미결제 여부가 마지막 수업·미재등록 안내를 가리지 않게 한다.
export function buildCoachTaskGroups({ lastDayStudents = [], delayedStudents = [], unpaidRows = [], upcomingUnpaidRows = [], reviewAsked = null, periodFor = () => undefined }) {
    const unpaidByName = new Map(unpaidRows.map(student => [student['이름'], student]));
    const describe = (student, period) => `${student.name}(${student.schedule}${student.payment ? `, ${student.payment}` : ''})${period && period !== 999 ? ` · ${period}교시` : ''}`;
    const itemFor = (student, delayed) => {
        const period = delayed ? periodFor(student.name) : student.todayPeriod;
        // 직전 등록으로 뜬 마지막 수업이면 미결제는 다음(미리) 등록 것이라 붙이지 않는다(2026-12-18 수강생27).
        const unpaid = student.fromPrev ? null : unpaidByName.get(student.name);
        const askReview = reviewAsked && !reviewAsked[student.name] && student.registeredMonths >= REVIEW_MIN_MONTHS;
        return {
            id: `${delayed ? 'late' : 'end'}-${student.name}`,
            title: describe(student, period), period, type: 'renewal', name: student.name,
            actionLabel: '재등록',
            ...(delayed ? { description: `종료: ${student.endDate}` } : {}),
            ...(askReview ? { reviewNote: `리뷰 부탁하기 · ${REVIEW_MIN_MONTHS}개월 이상 수강`, reviewAction: { type: 'review', name: student.name, actionLabel: '리뷰 요청함' } } : {}),
            ...(unpaid ? { unpaid: true, paymentAction: { type: 'payment', student: unpaid, actionLabel: '결제 확인' } } : {}),
        };
    };
    const unique = rows => [...new Map(rows.map(student => [student.name, student])).values()];
    const lastItems = unique(lastDayStudents).map(student => itemFor(student, false));
    const delayedItems = unique(delayedStudents).map(student => itemFor(student, true));
    const shown = new Set([...lastItems, ...delayedItems].filter(item => item.unpaid).map(item => item.name));
    const byStart = (a, b) => String(a['시작날짜'] || '').localeCompare(String(b['시작날짜'] || ''));
    return [
        { id: 'renewal', title: '오늘 마지막 수업', items: lastItems },
        { id: 'delayed', title: '수강 종료·미재등록', items: delayedItems },
        { id: 'unpaid', title: '미결제', items: [
            ...[...unpaidByName.values()].filter(row => !shown.has(row['이름'])), ...upcomingUnpaidRows,
        ].sort(byStart).map(unpaidItem) },
    ];
}

// 신규 대기(만석) 신청을 코치 할 일에 보여준다. 여석 판정은 checkWaitlistAvailability와 같은 기준
// (신규 전용 점유 < 정원, 휴강 칸 제외, 희망 칸 중 여석 수 ≥ 주횟수). 자리가 난 사람만 승인 버튼을 준다.
// ready=false(시트·휴강 로드 전/실패)면 빈 점유로 오판하지 않도록 자리 여부를 판정하지 않는다.
export function buildNewWaitlistGroup({ waitlist = [], occupancy = {}, disabledClasses = [], maxCapacity = 7, ready = false }) {
    const label = slot => `${slot.day}${slot.period}`;
    const items = waitlist.map((reg, index) => {
        const requested = reg.requestedSlots || [];
        const frequency = reg.weeklyFrequency || 2;
        const open = ready ? requested.filter(slot => {
            const key = `${slot.day}-${slot.period}`;
            return !disabledClasses.includes(key) && (occupancy[key] || 0) < maxCapacity;
        }) : [];
        const seatOpen = ready && open.length >= frequency;
        const wish = requested.map(label).join('·') || '희망 시간 없음';
        const state = !ready ? '여석 확인 중' : seatOpen ? `자리 생김: ${open.map(label).join(', ')}` : open.length ? `자리 ${open.length}/${frequency}칸` : '자리 없음';
        return {
            id: `wait-${reg.id}`, type: 'newWaitlist', regId: reg.id, name: reg.name, seatOpen, order: index,
            title: `${reg.name}(주${frequency}회)`,
            description: `대기 ${index + 1}번 · 희망 ${wish} · ${state}`,
            ...(seatOpen ? { actionLabel: '수강 승인' } : { statusLabel: state === '여석 확인 중' ? '확인 중' : '대기' }),
        };
    }).sort((a, b) => Number(b.seatOpen) - Number(a.seatOpen) || a.order - b.order);
    return { id: 'newWaitlist', title: '신규 대기(만석)', items };
}

export const PAYMENT_METHODS = ['카드', '네이버', '제로페이', '계좌'];
/** 결제 확인 창을 열 때마다 새로 정하는 기본값: 결제일은 오늘, 방식은 그 등록의 시트 L열(빈칸이면 카드). */
export const paymentDefaults = (student, now = new Date()) => {
    const method = String(student?.['결제방식'] || '').trim();
    return { date: now.toLocaleDateString('sv-SE'), method: PAYMENT_METHODS.includes(method) ? method : '카드' };
};
