import { describe, expect, it, vi } from 'vitest';
const io = vi.hoisted(() => ({ getDocs: vi.fn(), update: vi.fn(), remove: vi.fn() }));
vi.mock('../config/firebase', () => ({ db: {} }));
vi.mock('firebase/firestore', () => ({
    collection: (_, path) => ({ path }), doc: (_, path, id) => ({ path: `${path}/${id}` }),
    getDocsFromServer: io.getDocs, updateDoc: io.update, deleteDoc: io.remove,
    serverTimestamp: () => 'server-time',
}));
import { getConsultations, completeConsultation } from './consultationService';

// 상담 접수 저장은 src/registration/publicApi.test.js
describe('수강 신청과 분리된 상담 접수', () => {
    it('대기 상담을 완료 상담보다 먼저 표시하고 완료 처리는 상담 문서만 수정한다', async () => {
        io.getDocs.mockResolvedValue({ docs: [{ id: 'done', data: () => ({ status: 'completed' }) }, { id: 'waiting', data: () => ({ status: 'pending' }) }] });
        expect((await getConsultations()).map(r => r.id)).toEqual(['waiting', 'done']);
        await completeConsultation('waiting');
        expect(io.update).toHaveBeenCalledWith({ path: 'recruitmentConsultations/waiting' }, { status: 'completed', updatedAt: 'server-time' });
    });

});
