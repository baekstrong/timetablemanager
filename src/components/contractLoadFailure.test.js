// 계약서·내 정보 조회가 실패했을 때 '없음'이나 틀린 값으로 보이지 않아야 한다 (2027-01-01)
import React from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const harness = vi.hoisted(() => ({ states: [], cursor: 0, effects: [] }));
vi.mock('react', async original => ({
    ...await original(),
    useState: initial => {
        const index = harness.cursor++;
        if (!(index in harness.states)) harness.states[index] = initial;
        return [harness.states[index], next => { harness.states[index] = next; }];
    },
    useMemo: compute => compute(),
    useEffect: effect => { harness.effects.push(effect); },
}));
const services = vi.hoisted(() => ({ getPendingContractForStudent: vi.fn(), agreeToContract: vi.fn(), getActiveMakeupRequests: vi.fn(), getHoldingHistory: vi.fn(), getHolidays: vi.fn() }));
vi.mock('../services/firebaseService', () => services);
const stats = vi.hoisted(() => vi.fn(() => ({})));
vi.mock('../services/googleSheetsService', async original => ({ ...await original(), readSheetData: vi.fn(), writeSheetData: vi.fn(), formatCellsAsync: vi.fn() }));
vi.mock('../contexts/GoogleSheetsContext', () => ({ useGoogleSheets: () => ({ calculateMembershipStats: stats, generateAttendanceHistory: () => [] }) }));
vi.mock('./ContractHistory', () => ({ default: () => null }));
vi.mock('./PasswordChangeCard', () => ({ default: () => null }));
vi.mock('../services/workoutDaysService', () => ({ getWorkoutDaysTotal: vi.fn() }));
import ContractView from './ContractView';
import StudentInfo from './StudentInfo';

const elements = node => Array.isArray(node) ? node.flatMap(elements)
    : React.isValidElement(node) ? [node, ...elements(node.props.children)] : [];
const textOf = node => Array.isArray(node) ? node.map(textOf).join('')
    : React.isValidElement(node) ? textOf(node.props.children) : typeof node === 'string' ? node : '';
const user = { username: '김기안' };
const render = (component, props) => { harness.cursor = 0; harness.effects = []; return component({ user, onBack: () => {}, ...props }); };
const settle = async () => { harness.effects[0](); await new Promise(resolve => setTimeout(resolve)); };

beforeEach(() => {
    harness.states = [];
    vi.stubGlobal('React', React);
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(console, 'log').mockImplementation(() => {});
});
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

it('계약서를 못 불러오면 없다고 하지 않고, 다시 불러오기로 계약서를 연다', async () => {
    services.getPendingContractForStudent.mockRejectedValueOnce(new Error('연결 끊김'))
        .mockResolvedValueOnce({ id: 'c', registrationData: { 이름: '김기안', 주횟수: '2' } });
    render(ContractView); await settle();
    const failed = render(ContractView);
    expect(textOf(failed)).toContain('계약서를 불러오지 못했어요');
    expect(textOf(failed)).not.toContain('계약서가 없습니다');
    elements(failed).find(node => node.type === 'button' && textOf(node) === '다시 불러오기').props.onClick();
    expect(textOf(render(ContractView))).toContain('불러오는 중'); await settle();
    expect(textOf(render(ContractView))).toContain('동의합니다');
});

it('정말 없으면 예전처럼 대기 중인 계약서가 없다고 한다', async () => {
    services.getPendingContractForStudent.mockResolvedValueOnce(null);
    render(ContractView); await settle();
    expect(textOf(render(ContractView))).toContain('대기 중인 계약서가 없습니다');
});

it('내 정보에서 보강 조회만 실패하면 휴일은 그대로 남은 횟수 계산에 쓴다', async () => {
    const holidays = [{ date: '2027-01-14' }];
    services.getActiveMakeupRequests.mockRejectedValue(new Error('연결 끊김'));
    services.getHoldingHistory.mockResolvedValue([]);
    services.getHolidays.mockResolvedValue(holidays);
    const props = { studentData: { 이름: '김기안', 시작날짜: '270105', 종료날짜: '270202', '요일 및 시간': '화4목4', 주횟수: '2' }, services };
    render(StudentInfo, props);
    await settle();
    render(StudentInfo, props);
    expect(stats.mock.calls.at(-1)[1]).toEqual(holidays);
});
