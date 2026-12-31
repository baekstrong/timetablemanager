import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
const io = vi.hoisted(() => ({ getDocs: vi.fn(), setDoc: vi.fn() }));
vi.mock('../config/firebase', () => ({ db: {} }));
vi.mock('firebase/firestore', () => ({
    collection: (db, path) => ({ path }),
    doc: (db, path, id) => ({ path: path ? `${path}/${id}` : `${db.path}/new-id` }),
    documentId: () => '__name__', query: (ref, ...constraints) => ({ ref, constraints }), where: (...args) => args,
    getDocsFromServer: io.getDocs, setDoc: io.setDoc, serverTimestamp: () => 'server-time',
}));
import { saveRecruitmentMonth } from './recruitmentService';

beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers(); vi.setSystemTime(new Date('2026-10-06T03:00:00Z'));
    io.getDocs.mockResolvedValue({ docs: [] });
});
afterEach(() => vi.useRealTimers());

// 신청 저장·모집 확인은 src/registration/publicApi.test.js
describe('월별 모집 설정 저장', () => {
    it('입학반이 없는 월은 접수중으로 저장하지 않는다', async () => {
        await expect(saveRecruitmentMonth('2026-11', { status: 'open' })).rejects.toThrow('입학반');
        expect(io.setDoc).not.toHaveBeenCalled();
    });
    it('마감 저장은 기존 신청·입학반·운영 시트를 수정하지 않는다', async () => {
        await saveRecruitmentMonth('2026-11', { status: 'closed', notice: '이번 달 마감', inquiryPhone: '010-1234-5678' });
        expect(io.setDoc).toHaveBeenCalledExactlyOnceWith({ path: 'recruitmentMonths/2026-11' }, expect.objectContaining({ status: 'closed', inquiryPhone: '01012345678' }));
    });
});
