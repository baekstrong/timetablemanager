// 신규 대기 '수강 승인'을 확인창에서 취소하거나 승인이 실패하면 신청서를 건드리지 않아야 한다 (2026-12-31).
// 예전엔 확인창보다 먼저 고른 칸으로 신청서를 덮어써서 대기자가 적은 나머지 희망 시간이 사라졌다.
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ states: {}, cursor: 0, fb: {} }));
vi.mock('react', async original => ({
    ...await original(),
    useState: initial => {
        const i = h.cursor++;
        return [i in h.states ? h.states[i] : typeof initial === 'function' ? initial() : initial, vi.fn()];
    },
    useEffect: () => {},
}));
const stub = vi.hoisted(() => async (original, over = {}) => Object.fromEntries(
    Object.keys(await original()).map(name => [name, over[name] || (async () => [])])));
vi.mock('../config/firebase', () => ({ db: {}, auth: {} }));
vi.mock('firebase/firestore', async original => ({ ...await original(), doc: vi.fn(), setDoc: vi.fn() }));
vi.mock('../services/authService', () => ({ setStudentPassword: vi.fn() }));
vi.mock('../services/firebaseService', original => stub(original, {
    updateNewStudentRegistration: (...args) => h.fb.update(...args),
    getEntranceClasses: async () => h.states[23],
}));
vi.mock('../services/smsService', original => stub(original, { sendApprovalNotifications: async () => ({ approvalSMS: true, reminderSMS: true }) }));
vi.mock('../services/calendarService', original => stub(original));
vi.mock('../services/googleSheetsService', async original => ({
    ...await original(), readSheetData: async () => [], writeSheetData: (...args) => h.fb.write(...args), formatCellsAsync: vi.fn(),
}));
vi.mock('../contexts/GoogleSheetsContext', () => ({ useGoogleSheets: () => ({ refresh: async () => {}, students: [] }) }));

import CoachNewStudents from './CoachNewStudents';

const wanted = [{ day: '월', period: 4 }, { day: '화', period: 5 }, { day: '수', period: 4 }, { day: '목', period: 5 }];
const waiting = { id: 'w1', name: '김기안', status: 'waitlist', isWaitlist: true, weeklyFrequency: 2, requestedSlots: wanted, scheduleString: '월4화5수4목5', password: '0000' };
const entrance = { id: 'e1', date: '2027-01-09', time: '10:00', endTime: '13:00', currentCount: 1, maxCapacity: 6, isActive: true };
const elements = node => Array.isArray(node) ? node.flatMap(elements)
    : React.isValidElement(node) ? [node, ...elements(node.props.children)] : [];

// useState 순서: 10 승인 창 신청서, 11 입학반 id, 12 고른 칸, 23 입학반 목록
const approve = async (slots) => {
    h.cursor = 0;
    h.states = { 10: waiting, 11: 'e1', 12: slots, 23: [entrance] };
    const button = elements(CoachNewStudents({ initialFilter: 'waitlist' }))
        .find(n => n.type === 'button' && [n.props.children].flat().join('').startsWith('승인 (2/2)'));
    await button.props.onClick();
};

beforeEach(() => {
    vi.stubGlobal('React', React);
    vi.stubGlobal('alert', vi.fn());
    vi.stubGlobal('localStorage', { getItem: () => null });
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
    h.fb = { update: vi.fn(async () => {}), write: vi.fn(async () => {}) };
});
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('신규 대기 수강 승인', () => {
    const picked = [{ day: '수', period: 4 }, { day: '월', period: 4 }];

    it('마지막 확인창에서 취소하면 신청서를 고치지 않는다', async () => {
        vi.stubGlobal('confirm', vi.fn(() => false));
        await approve(picked);
        expect(confirm).toHaveBeenCalledOnce();
        expect(h.fb.update).not.toHaveBeenCalled();
    });

    it('시트 저장이 실패해도 신청서를 고치지 않는다', async () => {
        vi.stubGlobal('confirm', vi.fn(() => true));
        h.fb.write = vi.fn(async () => { throw new Error('연결 끊김'); });
        await approve(picked);
        expect(alert.mock.calls[0][0]).toContain('승인 실패');
        expect(h.fb.update).not.toHaveBeenCalled();
    });

    it('같은 요일 두 칸이면 창을 닫기 전에 알리고 아무것도 저장하지 않는다', async () => {
        vi.stubGlobal('confirm', vi.fn(() => true));
        await approve([{ day: '화', period: 4 }, { day: '화', period: 5 }]);
        expect(alert.mock.calls[0][0]).toContain('같은 요일');
        expect(confirm).not.toHaveBeenCalled();
        expect(h.fb.update).not.toHaveBeenCalled();
    });

    it('승인이 끝나면 고른 칸·입학반·승인 상태를 한 번에 저장한다', async () => {
        vi.stubGlobal('confirm', vi.fn(() => true));
        await approve(picked);
        expect(h.fb.write.mock.calls[0][1][0].slice(1, 4)).toEqual(['김기안', '2', '월4수4']);
        expect(h.fb.update.mock.calls[0]).toEqual(['w1', expect.objectContaining({
            status: 'approved', isWaitlist: false, scheduleString: '월4수4', weeklyFrequency: 2,
            requestedSlots: [{ day: '월', period: 4 }, { day: '수', period: 4 }],
            coachSelectedSlots: picked, entranceClassId: 'e1', entranceDate: '2027-01-09',
        })]);
    });
});
