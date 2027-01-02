import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import React, { createElement } from 'react';
import { TaskSection } from './TodayViews';
import { attendingNames, automaticLessonId, currentLessonId, lessonRefreshId, buildCoachTaskGroups, buildNewWaitlistGroup } from './todayModel';

beforeEach(() => vi.stubGlobal('React', React));
afterEach(() => vi.unstubAllGlobals());

describe('오늘 화면 표시 규칙', () => {
    it.each([true, false])('코치 여부 %s: 모든 할 일 완료 시 제목과 여백까지 제거', coach => {
        const html = renderToStaticMarkup(createElement(TaskSection, { coach, groups: [{ id: 'a', items: [{ id: 'done', completed: true }] }] }));
        expect(html).toBe('');
    });
    it('보강 참석자는 포함하고 홀딩·결석·이동한 사람은 메모 대상에서 제외', () => {
        expect(attendingNames({ regularStudentsPresent: ['정규', '이동', '결석', '합의', '홀딩'], makeupMovedStudents: ['이동'], absenceStudents: ['결석'], agreedAbsenceStudents: ['합의'], holdingStudents: ['홀딩'], makeupStudents: ['보강', '정규'], subs: [{ name: '대타' }] })).toEqual(['정규', '보강', '대타']);
    });
    const lessons = [{ id: 1, startMinute: 600, endMinute: 690 }, { id: 4, startMinute: 1080, endMinute: 1170 }];
    it('각 수업 30분 전 경계에서만 자동 갱신 대상을 바꾼다', () => {
        expect(lessonRefreshId(lessons, 569)).toBeNull();
        expect(lessonRefreshId(lessons, 570)).toBe(1);
        expect(lessonRefreshId(lessons, 600)).toBe(1);
        expect(lessonRefreshId(lessons, 690)).toBe(1);
        expect(lessonRefreshId(lessons, 1049)).toBe(1);
        expect(lessonRefreshId(lessons, 1050)).toBe(4);
        expect(lessonRefreshId(lessons, 1170)).toBe(4);
        expect(lessonRefreshId([], 1050)).toBeNull();
        expect(currentLessonId(lessons, 570)).toBeNull();
    });
    it('실제 교시와 다음 수업을 분리하고 종료 경계에서 현재 강조를 해제', () => {
        expect(currentLessonId(lessons, 600)).toBe(1);
        expect(currentLessonId(lessons, 690)).toBeNull();
        expect(automaticLessonId(lessons, 690)).toBe(4);
        expect(automaticLessonId(lessons, 1170)).toBeNull();
    });
});

describe('코치 첫 화면 종료 안내', () => {
    const last = { name: '마지막 신규', schedule: '월1금1', payment: '39', todayPeriod: 1 };
    const expired = { name: '종료 미결제', schedule: '화2목2', payment: '31', endDate: '9/30' };
    const unpaid = name => ({ 이름: name, 결제유무: 'X', _foundSheetName: '시트', _rowIndex: 2 });
    it('진행 중 미결제는 별도 목록에 결제 확인과 함께 보인다', () => {
        const row = { ...unpaid('진행 중 미결제'), '요일 및 시간': '화4목4', 결제금액: '31', 시작날짜: '261222', 종료날짜: '270119' };
        const groups = buildCoachTaskGroups({ lastDayStudents: [last], delayedStudents: [expired], unpaidRows: [row] });
        expect(groups.map(group => group.title)).toEqual(['오늘 마지막 수업', '수강 종료·미재등록', '미결제']);
        expect(groups.map(group => group.items.map(item => item.name))).toEqual([[last.name], [expired.name], ['진행 중 미결제']]);
        expect(groups[2].items[0]).toMatchObject({ type: 'payment', student: row, title: '진행 중 미결제(화4목4, 31)', description: '수강 기간: 12/22 ~ 1/19', actionLabel: '결제 확인' });
    });
    it('이미 다른 목록에서 결제 확인을 주는 등록은 미결제 목록에 두 번 띄우지 않는다', () => {
        const groups = buildCoachTaskGroups({ lastDayStudents: [last], delayedStudents: [expired], unpaidRows: [unpaid(last.name), unpaid(expired.name)] });
        expect(groups[2].items).toEqual([]);
    });
    it('미리 등록한 다음 수강의 미결제는 마지막 수업 줄이 아니라 미결제 목록에 뜬다', () => {
        const next = { ...unpaid(last.name), 시작날짜: '270105', 종료날짜: '270130', _rowIndex: 9 };
        // 직전 등록이 아직 대표 행인 경우
        const before = buildCoachTaskGroups({ lastDayStudents: [last], upcomingUnpaidRows: [next] });
        // 직전 등록이 끝나 다음 등록이 대표 행인 경우
        const gap = buildCoachTaskGroups({ lastDayStudents: [{ ...last, fromPrev: true }], unpaidRows: [next] });
        for (const groups of [before, gap]) {
            expect(groups[0].items[0].unpaid).toBeUndefined();
            expect(groups[2].items).toHaveLength(1);
            expect(groups[2].items[0].student).toBe(next);
        }
        expect(before[2].items[0].description).toBe('수강 기간: 1/5 ~ 1/30');
    });
    it('신규/미결제 마지막 수업도 안내를 유지하고 결제 확인을 함께 제공한다', () => {
        const row = unpaid(last.name);
        const item = buildCoachTaskGroups({ lastDayStudents: [last], unpaidRows: [row] })[0].items[0];
        expect(item).toMatchObject({ type: 'renewal', actionLabel: '재등록', unpaid: true, paymentAction: { type: 'payment', student: row } });
    });
    it('3개월 이상 다닌 사람은 마지막 수업·미재등록 모두 리뷰 부탁을 띄우고, 이미 부탁했거나 기록을 못 읽었으면 뺀다', () => {
        const long = { ...last, registeredMonths: 3 };
        const itemOf = (student, reviewAsked) => buildCoachTaskGroups({ lastDayStudents: [student], reviewAsked })[0].items[0];
        expect(itemOf(long, {})).toMatchObject({ actionLabel: '재등록', reviewNote: '리뷰 부탁하기 · 3개월 이상 수강', reviewAction: { type: 'review', name: last.name } });
        expect(itemOf({ ...last, registeredMonths: 2 }, {}).reviewAction).toBeUndefined();
        expect(itemOf(long, { [last.name]: '2026-12-24' }).reviewAction).toBeUndefined();
        expect(itemOf(long, null).reviewAction).toBeUndefined();
        const late = buildCoachTaskGroups({ delayedStudents: [{ ...expired, registeredMonths: 6 }], reviewAsked: {} })[1].items[0];
        expect(late).toMatchObject({ description: '종료: 9/30', reviewNote: '리뷰 부탁하기 · 3개월 이상 수강', reviewAction: { type: 'review', name: expired.name } });
        const html = renderToStaticMarkup(createElement(TaskSection, { coach: true, groups: buildCoachTaskGroups({ lastDayStudents: [long], reviewAsked: {} }) }));
        expect(html).toContain('리뷰 요청함');
        expect(html).toContain(`<p class="today-task-review">`);
    });
    it('직전(결제된) 등록의 마지막 수업이면 미리 등록 행의 미결제·결제 확인을 붙이지 않는다', () => {
        const item = buildCoachTaskGroups({ lastDayStudents: [{ ...last, fromPrev: true }], unpaidRows: [unpaid(last.name)] })[0].items[0];
        expect(item.unpaid).toBeUndefined();
        expect(item.paymentAction).toBeUndefined();
        expect(item.actionLabel).toBe('재등록');
    });
    it('종료 미결제는 재등록과 선택 등록의 결제 확인을 모두 제공한다', () => {
        const row = unpaid(expired.name);
        const item = buildCoachTaskGroups({ delayedStudents: [expired], unpaidRows: [row], periodFor: () => 2 })[1].items[0];
        expect(item).toMatchObject({ type: 'renewal', period: 2, description: '종료: 9/30', unpaid: true, paymentAction: { student: row } });
        const html = renderToStaticMarkup(createElement(TaskSection, { coach: true, groups: [{ id: 'delayed', title: '수강 종료·미재등록', items: [item] }] }));
        expect(html).toContain('미결제');
        expect(html).toContain('종료 미결제 결제 확인');
        expect(html).toContain('재등록</button>');
    });
    it('과거 결제된 종료 등록에 미결제 표시를 붙이지 않고 중복 이름을 합친다', () => {
        const groups = buildCoachTaskGroups({ delayedStudents: [expired, expired] });
        expect(groups[1].items).toHaveLength(1);
        expect(groups[1].items[0].unpaid).toBeUndefined();
        expect(groups[1].items[0].paymentAction).toBeUndefined();
    });
    it('대상이 없으면 첫 화면 업무 영역을 숨긴다', () => {
        const groups = buildCoachTaskGroups({});
        expect(renderToStaticMarkup(createElement(TaskSection, { coach: true, groups }))).toBe('');
    });
});

describe('코치 첫 화면 신규 대기(만석)', () => {
    const waitlist = [
        { id: 'a', name: '먼저', weeklyFrequency: 2, requestedSlots: [{ day: '화', period: 5 }, { day: '목', period: 5 }] },
        { id: 'b', name: '나중', weeklyFrequency: 2, requestedSlots: [{ day: '월', period: 1 }, { day: '수', period: 1 }, { day: '금', period: 1 }] },
    ];
    const occupancy = { '화-5': 7, '목-5': 6, '월-1': 6, '수-1': 3, '금-1': 7 };
    it('희망 칸 중 여석이 주횟수 이상이면 승인 버튼, 아니면 대기 표시 — 자리 난 사람이 위로', () => {
        const group = buildNewWaitlistGroup({ waitlist, occupancy, disabledClasses: [], maxCapacity: 7, ready: true });
        expect(group.items.map(item => item.name)).toEqual(['나중', '먼저']);
        expect(group.items[0]).toMatchObject({ actionLabel: '수강 승인', seatOpen: true, regId: 'b' });
        expect(group.items[0].description).toBe('대기 2번 · 희망 월1·수1·금1 · 자리 생김: 월1, 수1');
        expect(group.items[1].actionLabel).toBeUndefined();
        expect(group.items[1].description).toContain('대기 1번');
        expect(group.items[1].description).toContain('자리 1/2칸');
    });
    it('같은 요일의 빈 칸 두 개는 한 자리로 세어, 승인할 수 없는 사람에게 승인 버튼을 띄우지 않는다', () => {
        const slots = [{ day: '화', period: 4 }, { day: '화', period: 5 }, { day: '목', period: 4 }];
        const [item] = buildNewWaitlistGroup({ waitlist: [{ id: 'c', name: '하루뿐', weeklyFrequency: 2, requestedSlots: slots }], occupancy: { '목-4': 7 }, maxCapacity: 7, ready: true }).items;
        expect(item).toMatchObject({ seatOpen: false, statusLabel: '대기' });
        expect(item.description).toContain('자리 1/2칸');
    });
    it('휴강 칸은 여석으로 보지 않는다', () => {
        const group = buildNewWaitlistGroup({ waitlist, occupancy, disabledClasses: ['수-1'], maxCapacity: 7, ready: true });
        expect(group.items.every(item => !item.seatOpen)).toBe(true);
    });
    it('시트·휴강 로드 전에는 빈 점유로 승인 버튼을 띄우지 않는다', () => {
        const group = buildNewWaitlistGroup({ waitlist, occupancy: {}, disabledClasses: [], maxCapacity: 7, ready: false });
        expect(group.items.every(item => !item.actionLabel && item.statusLabel === '확인 중')).toBe(true);
    });
    it('승인 가능 항목은 노란 버튼, 자리 없는 항목은 버튼 없이 대기 표시', () => {
        const group = buildNewWaitlistGroup({ waitlist, occupancy, disabledClasses: [], maxCapacity: 7, ready: true });
        const html = renderToStaticMarkup(createElement(TaskSection, { coach: true, groups: [group], onAction: () => {} }));
        expect(html).toContain('today-button-pending');
        expect((html.match(/<button/g) || []).length).toBe(1);
        expect(html).toContain('신규 대기(만석)');
    });
});
