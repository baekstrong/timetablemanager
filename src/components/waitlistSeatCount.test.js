// 신규 화면의 대기 승인 창·SMS 안내가 '오늘'·신규 전용 시간표와 같은 빈자리를 써야 한다 (2027-01-02).
// 예전엔 지금 시간표만 세어, 승인 대기 신청과 미리 등록한 다음 시간표로 이미 찬 칸을 빈자리로 보여 정원을 넘겨 승인하게 했다.
import React from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ states: [], cursor: 0, fb: {}, sms: null, students: [] }));
vi.mock('react', async original => ({
    ...await original(),
    useState: initial => {
        const i = h.cursor++;
        if (!(i in h.states)) h.states[i] = typeof initial === 'function' ? initial() : initial;
        return [h.states[i], next => { h.states[i] = typeof next === 'function' ? next(h.states[i]) : next; }];
    },
    useEffect: () => {},
}));
const stub = vi.hoisted(() => async (original, over = {}) => Object.fromEntries(
    Object.keys(await original()).map(name => [name, over[name] || (async () => [])])));
vi.mock('../config/firebase', () => ({ db: {}, auth: {} }));
vi.mock('../services/authService', () => ({ setStudentPassword: vi.fn() }));
vi.mock('../services/firebaseService', async original => ({
    ...await stub(original, { getNewStudentRegistrations: status => h.fb.registrations(status), getDisabledClasses: async () => h.fb.disabled }),
    checkWaitlistAvailability: (await original()).checkWaitlistAvailability,
}));
vi.mock('../services/smsService', original => stub(original, { sendWaitlistAvailableSMS: (...args) => h.sms(...args) }));
vi.mock('../services/calendarService', original => stub(original));
vi.mock('../contexts/GoogleSheetsContext', () => ({ useGoogleSheets: () => ({ refresh: async () => {}, students: h.students }) }));

import CoachNewStudents from './CoachNewStudents';
import { checkWaitlistAvailability } from '../services/firebaseService';

const slot = (day, period) => ({ day, period });
const waiting = { id: 'w1', name: '김기안', phone: '010-0000-0000', status: 'waitlist', isWaitlist: true, weeklyFrequency: 2, requestedSlots: [slot('화', 4), slot('수', 5), slot('목', 4)] };
const elements = node => Array.isArray(node) ? node.flatMap(elements)
    : React.isValidElement(node) ? [node, ...elements(node.props.children)] : [];
const label = node => [node.props.children].flat(9).filter(x => ['string', 'number'].includes(typeof x)).join('').trim();
const render = () => { h.cursor = 0; return elements(CoachNewStudents({ initialFilter: 'waitlist' })); };
const press = async text => { await render().find(n => n.type === 'button' && label(n) === text).props.onClick(); };
// 승인 창 칸: 화4 = 첫 줄 등, key로 찾는다
const cell = key => label(render().find(n => n.type === 'div' && n.key === key && n.props.onClick));

beforeEach(() => {
    vi.stubGlobal('React', React);
    vi.stubGlobal('alert', vi.fn());
    vi.stubGlobal('confirm', vi.fn(() => true));
    vi.stubGlobal('localStorage', { getItem: () => null });
    vi.spyOn(console, 'error').mockImplementation(() => {});
    // 화4·목4: 지금 5명 + 다음 시간표로 올 1명 + 승인 대기 1명 = 7명(만석). 수5는 1명.
    h.students = [...[1, 2, 3, 4, 5].map(n => ({ 이름: `수강생0${n}`, '요일 및 시간': '화4목4' })), { 이름: '수강생06', '요일 및 시간': '월5수5', _nextSchedule: '화4목4' }];
    h.fb = { disabled: [], registrations: async () => [{ id: 'p1', name: '수강생07', status: 'pending', requestedSlots: [slot('화', 4), slot('목', 4)] }] };
    h.sms = vi.fn(async () => true);
    h.states = [];
    render();
    h.states[h.states.findIndex(s => Array.isArray(s))] = [waiting]; // 첫 배열 상태 = 신청 목록
});
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

it('승인 대기 신청과 다음 시간표로 찬 칸은 만석으로 보이고 미리 고르지 않는다', async () => {
    await press('수강 승인');
    expect([cell('화-4'), cell('목-4'), cell('수-5')]).toEqual(['만석', '만석', '✓']);
});

it('SMS 안내는 지금 빈 칸만 보내고, 주횟수에 모자라면 먼저 알린다', async () => {
    await press('SMS 안내');
    expect(confirm.mock.calls[0][0]).toContain('안내할 시간: 수5');
    expect(confirm.mock.calls[0][0]).toContain('주2회인데 빈자리가 있는 요일은 1일뿐');
    expect(h.sms.mock.calls[0][2]).toEqual([slot('수', 5)]);
    h.students = h.students.slice(1); // 한 명이 빠져 화4·목4도 한 자리씩 남
    await press('SMS 안내');
    expect(confirm.mock.calls[1][0]).not.toContain('⚠️');
    expect(h.sms.mock.calls[1][2]).toEqual(waiting.requestedSlots);
});

it.each(['SMS 안내', '수강 승인'])('빈자리를 확인하는 동안에는 %s 등 두 버튼을 다시 누를 수 없다', async text => {
    let answer;
    h.fb.registrations = () => new Promise(resolve => { answer = () => resolve([]); });
    const first = press(text);
    await new Promise(resolve => setTimeout(resolve));
    const buttons = render().filter(n => n.type === 'button' && ['SMS 안내', '수강 승인', '처리 중…', '처리 중...'].includes(label(n)));
    expect(buttons.map(n => !!n.props.disabled)).toEqual([true, true]);
    for (const button of buttons) await button.props.onClick(); // 눌려도 아무 일도 없다
    answer(); await first;
    expect(h.sms).toHaveBeenCalledTimes(text === 'SMS 안내' ? 1 : 0);
    expect(render().filter(n => n.type === 'button' && ['SMS 안내', '수강 승인'].includes(label(n))).map(n => !!n.props.disabled)).toEqual([false, false]);
});

it('빈 칸이 없으면 먼저 알리고, 취소하면 보내지 않는다', async () => {
    h.fb.disabled = ['수-5'];
    confirm.mockReturnValue(false);
    await press('SMS 안내');
    expect(confirm.mock.calls[0][0]).toContain('빈자리가 없습니다');
    expect(h.sms).not.toHaveBeenCalled();
});

it('승인 대기 신청을 못 읽으면 빈자리로 보여주지 않는다', async () => {
    h.fb.registrations = async () => { throw new Error('연결 끊김'); };
    await press('수강 승인');
    expect([cell('화-4'), cell('목-4'), cell('수-5')]).toEqual(['?', '?', '?']);
    await press('SMS 안내');
    expect(confirm.mock.calls[0][0]).toContain('빈자리를 확인하지 못했습니다');
});

it('같은 요일 두 칸만 비었으면 자리가 났다고 표시하지 않는다', () => {
    const reg = { id: 'w2', weeklyFrequency: 2, hasAvailableSlots: true, requestedSlots: [slot('화', 4), slot('화', 5), slot('목', 4)] };
    expect(checkWaitlistAvailability([reg], { '목-4': 7 }, [], 7)).toEqual([{ regId: 'w2', hasAvailableSlots: false, availableSlots: [slot('화', 4), slot('화', 5)] }]);
    expect(checkWaitlistAvailability([reg], {}, [], 7)).toEqual([]);
});
