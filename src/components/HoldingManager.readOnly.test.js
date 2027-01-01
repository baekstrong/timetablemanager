import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// 화면에 자료가 도착한 상태를 주입하고 실제 이벤트 핸들러를 호출한다.
// Firebase/Sheets/알림 모듈은 전부 모의하므로 운영 요청은 발생하지 않는다.
const harness = vi.hoisted(() => ({ states: [], setters: [], requestHolding: vi.fn(), refresh: vi.fn() }));
vi.mock('react', async importOriginal => ({
    ...await importOriginal(),
    useState: initial => {
        const index = harness.setters.length;
        const setter = vi.fn();
        harness.setters.push(setter);
        return [index < harness.states.length ? harness.states[index] : typeof initial === 'function' ? initial() : initial, setter];
    },
    useMemo: compute => compute(),
    useEffect: () => {},
}));
vi.mock('../contexts/GoogleSheetsContext', () => ({
    useGoogleSheets: () => ({ requestHolding: harness.requestHolding, refresh: harness.refresh }),
}));
vi.mock('../services/googleSheetsService', () => ({
    getStudentField: (student, field) => student?.[field],
    parseHoldingStatus: () => ({ months: 1, used: 0, total: 1, isCurrentlyUsed: false }),
    cancelHoldingInSheets: vi.fn(),
}));
vi.mock('../services/firebaseService', () => ({
    createHoldingRequest: vi.fn(), markHoldingSheetsApplied: vi.fn(), createAbsenceRequest: vi.fn(),
    getHoldingsByStudent: vi.fn(), getAbsencesByStudent: vi.fn(), cancelHolding: vi.fn(),
    cancelAbsence: vi.fn(), getHolidays: vi.fn(), getActiveMakeupRequests: vi.fn(),
}));
vi.mock('../services/makeupWaitlistService', () => ({ onSeatsFreedForDates: vi.fn(), cancelWaitlistsForHeldDates: vi.fn() }));

import HoldingManager from './HoldingManager';

const studentData = { '시작날짜': '260901', '종료날짜': '260930', '요일 및 시간': '화5목5', '주횟수': '2', '홀딩 사용여부': 'X' };
const mutationNames = ['createHoldingRequest', 'markHoldingSheetsApplied', 'createAbsenceRequest', 'cancelHolding', 'cancelAbsence', 'cancelHoldingInSheets', 'onSeatsFreedForDates'];
const servicesForTest = () => Object.fromEntries([
    ...mutationNames.map(name => [name, vi.fn().mockResolvedValue(name === 'createHoldingRequest' ? { id: 'new-holding' } : undefined)]),
    ...['getHoldingsByStudent', 'getAbsencesByStudent', 'getActiveMakeupRequests', 'getHolidays'].map(name => [name, vi.fn().mockResolvedValue([])]),
]);
const elements = node => {
    if (Array.isArray(node)) return node.flatMap(elements);
    if (!React.isValidElement(node)) return [];
    return [node, ...elements(node.props.children)];
};
const textOf = node => {
    if (Array.isArray(node)) return node.map(textOf).join('');
    if (React.isValidElement(node)) return textOf(node.props.children);
    return typeof node === 'string' || typeof node === 'number' ? String(node) : '';
};
const render = ({ readOnly, requestType = 'holding', selectedDates = ['2026-09-17'], holdings = [], absences = [], notes = '', dataState = 'ready' } = {}) => {
    harness.setters = [];
    // requestType, dates, submitting, confirmation, holdings, absences, holidays,
    // makeups, loading state, calendar year/month의 로딩 완료 상태.
    harness.states = [requestType, selectedDates, false, true, holdings, absences, {}, [], dataState, 2026, 8];
    const services = servicesForTest();
    const tree = HoldingManager({ user: { username: '검토 수강생' }, studentData: { ...studentData, 특이사항: notes }, initialDate: '2026-09-17', services, readOnly });
    return { services, nodes: elements(tree) };
};
const button = (nodes, label) => nodes.find(node => node.type === 'button' && textOf(node) === label);
const expectNoWrites = services => {
    mutationNames.forEach(name => expect(services[name]).not.toHaveBeenCalled());
    expect(harness.requestHolding).not.toHaveBeenCalled();
    expect(harness.refresh).not.toHaveBeenCalled();
};

describe('홀딩·결석 조회 전용 화면', () => {
    beforeEach(() => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date('2026-09-16T09:00:00+09:00'));
        vi.stubGlobal('React', React);
        vi.stubGlobal('alert', vi.fn());
        vi.stubGlobal('confirm', vi.fn(() => true));
        vi.spyOn(console, 'log').mockImplementation(() => {});
        harness.requestHolding.mockReset().mockResolvedValue(undefined);
        harness.refresh.mockReset().mockResolvedValue(undefined);
    });
    afterEach(() => {
        vi.useRealTimers();
        vi.unstubAllGlobals();
        vi.restoreAllMocks();
    });

    it.each(['holding', 'absence'])('%s 확인 화면까지 열되 확정 핸들러를 직접 호출해도 저장·알림을 실행하지 않는다', async requestType => {
        const { services, nodes } = render({ readOnly: true, requestType });
        const reviewButton = button(nodes, requestType === 'holding' ? '홀딩 신청하기' : '결석 신청하기');
        expect(reviewButton.props.disabled).toBe(false);
        reviewButton.props.onClick();
        expect(harness.setters[3]).toHaveBeenCalledWith(true);
        const finalButton = button(nodes, '조회 전용 · 신청 불가');
        expect(finalButton.props.disabled).toBe(true);
        finalButton.props.onClick();
        await Promise.resolve();
        expectNoWrites(services);
    });

    it('날짜 선택과 홀딩·결석 유형 전환은 계속 사용할 수 있다', () => {
        const { services, nodes } = render({ readOnly: true, selectedDates: [] });
        const selectDate = button(nodes, '9월 17일 수업 선택하기');
        expect(selectDate.props.disabled).toBe(false);
        selectDate.props.onClick();
        expect(harness.setters[1]).toHaveBeenCalledWith(['2026-09-17']);
        for (const type of ['holding', 'absence']) {
            const radio = nodes.find(node => node.type === 'input' && node.props.value === type);
            expect(radio.props.disabled).not.toBe(true);
            radio.props.onChange();
            expect(harness.setters[0]).toHaveBeenCalledWith(type);
        }
        expectNoWrites(services);
    });

    it('아직 취소 가능한 홀딩·결석도 취소 버튼과 핸들러 양쪽에서 차단한다', async () => {
        const { services, nodes } = render({
            readOnly: true,
            holdings: [{ id: 'holding', startDate: '2026-09-17', endDate: '2026-09-17', holdingDates: ['2026-09-17'] }],
            absences: [{ id: 'absence', date: '2026-09-22' }],
        });
        const cancelButtons = nodes.filter(node => node.type === 'button' && textOf(node) === '취소');
        expect(cancelButtons).toHaveLength(2);
        for (const cancelButton of cancelButtons) {
            expect(cancelButton.props.disabled).toBe(true);
            await cancelButton.props.onClick();
        }
        expect(confirm).not.toHaveBeenCalled();
        expectNoWrites(services);
    });

    it.each(['holding', 'absence'])('readOnly를 생략한 기존 %s 신청은 기존 서비스와 알림을 실행한다', async requestType => {
        const { services, nodes } = render({ requestType });
        const finalButton = button(nodes, '신청 확정');
        expect(finalButton.props.disabled).toBe(false);
        finalButton.props.onClick();
        await vi.runAllTimersAsync();
        if (requestType === 'holding') {
            expect(services.createHoldingRequest).toHaveBeenCalledWith('검토 수강생', '2026-09-17', '2026-09-17', ['2026-09-17']);
            expect(harness.requestHolding).toHaveBeenCalledOnce();
            expect(services.markHoldingSheetsApplied).toHaveBeenCalledWith('new-holding');
        } else {
            expect(services.createAbsenceRequest).toHaveBeenCalledWith('검토 수강생', '2026-09-17');
            expect(harness.requestHolding).not.toHaveBeenCalled();
        }
        expect(services.onSeatsFreedForDates).toHaveBeenCalledWith(['2026-09-17'], '목5');
    });

    it('수업 2시간 전이 지나면 날짜 선택·신청·확정 버튼이 모두 비활성화된다', async () => {
        vi.setSystemTime(new Date('2026-09-17T17:49:00+09:00'));
        expect(button(render().nodes, '홀딩 신청하기').props.disabled).toBe(false);
        vi.setSystemTime(new Date('2026-09-17T17:50:00+09:00'));
        expect(button(render({ selectedDates: [] }).nodes, '9월 17일 수업 선택 불가').props.disabled).toBe(true);
        const { services, nodes } = render();
        expect(button(nodes, '홀딩 신청하기').props.disabled).toBe(true);
        const finalButton = button(nodes, '신청 확정');
        expect(finalButton.props.disabled).toBe(true);
        finalButton.props.onClick();
        await vi.runAllTimersAsync();
        expectNoWrites(services);
        // 결석은 10분 전까지 그대로 가능
        expect(button(render({ requestType: 'absence' }).nodes, '결석 신청하기').props.disabled).toBe(false);
    });

    it('마감 전에 눌렀어도 서버에 마감 뒤 도착한 홀딩은 취소하고 시트에 쓰지 않는다', async () => {
        vi.setSystemTime(new Date('2026-09-17T17:45:00+09:00'));
        const { services, nodes } = render();
        services.createHoldingRequest.mockResolvedValue({ id: 'late', createdAt: new Date('2026-09-17T18:06:57+09:00') });
        vi.spyOn(console, 'error').mockImplementation(() => {});
        button(nodes, '신청 확정').props.onClick();
        await vi.runAllTimersAsync();
        expect(services.cancelHolding).toHaveBeenCalledWith('late');
        expect(harness.requestHolding).not.toHaveBeenCalled();
        expect(services.markHoldingSheetsApplied).not.toHaveBeenCalled();
        expect(services.onSeatsFreedForDates).not.toHaveBeenCalled();
    });

    it.each(['holding', 'absence'])('합의결석일은 달력과 내역에 표시되고 %s 신청을 할 수 없다', async requestType => {
        const { services, nodes } = render({ requestType, notes: '허리 조심, 26.9.17 결석' });
        expect(nodes.some(node => node.props.className === 'absence-badge' && textOf(node) === '합의결석')).toBe(true);
        expect(nodes.some(node => node.type === 'strong' && textOf(node) === '합의결석')).toBe(true);
        expect(button(nodes, requestType === 'holding' ? '홀딩 신청하기' : '결석 신청하기').props.disabled).toBe(true);
        button(nodes, '신청 확정').props.onClick();
        await vi.runAllTimersAsync();
        expectNoWrites(services);
    });

    it('보강 기록을 읽지 못하면 홀딩을 저장하거나 취소하지 않는다', async () => {
        vi.spyOn(console, 'error').mockImplementation(() => {});
        const { services, nodes } = render({ holdings: [{ id: 'h', startDate: '2026-09-24', endDate: '2026-09-24', holdingDates: ['2026-09-24'] }] });
        services.getActiveMakeupRequests.mockRejectedValue(new Error('연결 끊김'));
        button(nodes, '신청 확정').props.onClick();
        await vi.runAllTimersAsync();
        await button(nodes, '취소').props.onClick();
        expectNoWrites(services);
    });

    // 2027-01-01: 화면을 연 뒤 다른 기기에서 먼저 신청하거나, 끊긴 채 화면을 열어 내역이 비어 보이면 두 번 저장됐다
    it.each([
        ['holding', 'getHoldingsByStudent', { id: 'h', startDate: '2026-09-17', endDate: '2026-09-17', holdingDates: ['2026-09-17'] }],
        ['absence', 'getHoldingsByStudent', { id: 'h', startDate: '2026-09-17', endDate: '2026-09-17', holdingDates: ['2026-09-17'] }],
        ['holding', 'getAbsencesByStudent', { id: 'a', date: '2026-09-17', status: 'active' }],
        ['absence', 'getAbsencesByStudent', { id: 'a', date: '2026-09-17', status: 'active' }],
    ])('화면에는 없지만 서버에 이미 있는 신청이면 %s을 저장하지 않는다 (%s)', async (requestType, read, existing) => {
        vi.spyOn(console, 'error').mockImplementation(() => {});
        const { services, nodes } = render({ requestType });
        services[read].mockResolvedValue([existing]);
        button(nodes, '신청 확정').props.onClick();
        await vi.runAllTimersAsync();
        expectNoWrites(services);
        expect(alert.mock.calls.at(-1)[0]).toContain('이미');
        expect(harness.setters[1]).toHaveBeenCalledWith([]); // 고른 날짜를 비운다
    });

    it.each(['holding', 'absence'])('다른 기기에서 이미 다른 날로 옮긴 수업이면 %s을 저장하지 않는다', async requestType => {
        vi.spyOn(console, 'error').mockImplementation(() => {});
        const { services, nodes } = render({ requestType });
        services.getActiveMakeupRequests.mockResolvedValue([{ id: 'm', status: 'active', originalClass: { date: '2026-09-17', day: '목', period: 5 }, makeupClass: { date: '2026-09-18', day: '금', period: 4 } }]);
        button(nodes, '신청 확정').props.onClick();
        await vi.runAllTimersAsync();
        expectNoWrites(services);
    });

    it('다른 기기에서 먼저 한 홀딩까지 넘겨 종료일을 계산한다', async () => {
        const { services, nodes } = render();
        const other = { id: 'h', startDate: '2026-09-08', endDate: '2026-09-08', holdingDates: ['2026-09-08'] };
        services.getHoldingsByStudent.mockResolvedValue([other]);
        button(nodes, '신청 확정').props.onClick();
        await vi.runAllTimersAsync();
        expect(harness.requestHolding.mock.calls[0][3]).toEqual([other]);
    });

    it.each([['holding', 'getHoldingsByStudent'], ['absence', 'getAbsencesByStudent']])('%s을 저장한 뒤 다시 읽기만 실패하면 실패로 알리지 않고 추가 신청만 막는다', async (requestType, read) => {
        vi.spyOn(console, 'error').mockImplementation(() => {});
        const { services, nodes } = render({ requestType });
        services[read].mockResolvedValueOnce([]).mockRejectedValue(new Error('연결 끊김'));
        button(nodes, '신청 확정').props.onClick();
        await vi.runAllTimersAsync();
        const messages = alert.mock.calls.map(([message]) => message).join('\n');
        expect(messages).toContain('완료되었습니다');
        expect(messages).not.toContain('실패');
        expect(services.cancelHolding).not.toHaveBeenCalled();
        expect(harness.setters[8]).toHaveBeenCalledWith('error');
        expect(services.onSeatsFreedForDates).toHaveBeenCalledOnce();
    });

    it('결석을 취소한 뒤 다시 읽기만 실패해도 취소한 결석을 목록에서 빼고, 남은 신청을 수업 시작됨으로 잘못 보이지 않는다', async () => {
        vi.spyOn(console, 'error').mockImplementation(() => {});
        const absences = [{ id: 'a', date: '2026-09-22' }, { id: 'b', date: '2026-09-24' }];
        const { services, nodes } = render({ absences });
        services.getAbsencesByStudent.mockRejectedValue(new Error('연결 끊김'));
        await button(nodes, '취소').props.onClick();
        expect(harness.setters[5]).toHaveBeenCalledWith([absences[1]]);
        expect(alert.mock.calls.at(-1)[0]).toBe('결석이 취소되었습니다.');
        const shown = textOf(render({ absences: [absences[1]], dataState: 'error' }).nodes[0]);
        expect(shown).toContain('확인 필요');
        expect(shown).not.toContain('수업 시작됨');
    });
});
