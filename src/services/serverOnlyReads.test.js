// 연결이 끊기면 getDocs는 오류 대신 빈 결과를 준다. 그것을 '내역 없음'으로 보면 같은 신청이 두 번 저장된다 (2027-01-01).
import { beforeEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ getDocs: vi.fn(), getDocsFromServer: vi.fn() }));
vi.mock('../config/firebase', () => ({ db: {}, auth: null }));
vi.mock('./authService', () => ({ changeMyPassword: vi.fn() }));
vi.mock('firebase/firestore', async original => ({
    ...await original(), collection: () => ({}), query: () => ({}), where: () => ({}), ...mocks,
}));
import { getActiveMakeupRequests, getHoldingsByStudent, getAbsencesByStudent, getWeekMakeupRequests, getHolidays } from './firebaseService';

const reads = [
    ['홀딩', () => getHoldingsByStudent('김기안')],
    ['결석', () => getAbsencesByStudent('김기안')],
    ['보강', () => getActiveMakeupRequests('김기안')],
    ['주간 보강', () => getWeekMakeupRequests('김기안', '2026-09-14', '2026-09-18')],
    ['휴일', () => getHolidays()],
];
beforeEach(() => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(console, 'log').mockImplementation(() => {});
    mocks.getDocs.mockReset().mockResolvedValue({ docs: [], metadata: { fromCache: true } });
    mocks.getDocsFromServer.mockReset();
});

it.each(reads)('연결이 끊긴 채 읽은 %s 내역은 빈 목록이 아니라 쉬운 말의 오류다', async (_, read) => {
    mocks.getDocsFromServer.mockRejectedValue(Object.assign(new Error('Failed to get documents from server.'), { code: 'unavailable' }));
    await expect(read()).rejects.toThrow('인터넷 연결이 불안정해');
});

it('연결되면 서버 내용을 그대로 돌려주고, 다른 오류는 바꾸지 않는다', async () => {
    mocks.getDocsFromServer.mockResolvedValueOnce({ docs: [] });
    await expect(getHoldingsByStudent('김기안')).resolves.toEqual([]);
    mocks.getDocsFromServer.mockRejectedValueOnce(Object.assign(new Error('Missing permissions'), { code: 'permission-denied' }));
    await expect(getHoldingsByStudent('김기안')).rejects.toThrow('Missing permissions');
});
