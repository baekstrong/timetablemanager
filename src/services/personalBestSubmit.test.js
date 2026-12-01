import { describe, it, expect, vi, beforeEach } from 'vitest';

const store = vi.hoisted(() => ({ data: null, writes: 0 }));
vi.mock('../config/firebase', () => ({ db: {}, auth: null }));
vi.mock('firebase/firestore', async importOriginal => ({
    ...(await importOriginal()),
    doc: () => ({}),
    serverTimestamp: () => 'now',
    arrayUnion: item => ({ union: item }),
    runTransaction: async (_db, run) => run({
        get: async () => ({ exists: () => Boolean(store.data), data: () => store.data }),
        set: (_ref, data) => { store.writes++; store.data = data; },
        update: (_ref, { history, ...rest }) => {
            store.writes++;
            store.data = { ...store.data, ...rest, history: [...store.data.history, history.union] };
        },
    }),
}));
const { submitPersonalBest } = await import('./firebaseService');

const submit = (reps, extra = {}) => submitPersonalBest({
    userName: '예시', exercise: '시험 운동', prType: 'weightThenReps',
    intensity: { value: '8', unit: 'kg' }, reps: { value: String(reps), unit: '회' }, date: '2026-12-01', note: '', ...extra,
});

describe('공식 측정 등록', () => {
    beforeEach(() => { store.data = null; store.writes = 0; });

    it('첫 기록은 신기록, 낮은 기록은 이력만 쌓고 이전 최고 기록을 돌려준다', async () => {
        expect(await submit(100)).toMatchObject({ updated: true, best: null });
        expect(await submit(70)).toMatchObject({ updated: false, duplicate: false, best: { reps: { value: '100' } } });
        expect(store.data.reps.value).toBe('100');
        expect(store.data.history).toHaveLength(2);
    });

    it('같은 날 같은 기록을 다시 등록하면 쓰지 않고 중복으로 알린다', async () => {
        await submit(100);
        await submit(70);
        expect(await submit(70)).toMatchObject({ updated: false, duplicate: true, milestone: false });
        expect(store.writes).toBe(2);
        expect(await submit(70, { date: '2026-12-02' })).toMatchObject({ duplicate: false });
        expect(store.writes).toBe(3);
    });

    it('최고 기록이 낮게 고쳐졌으면 이력에 있던 값도 신기록으로 받는다', async () => {
        await submit(100);
        store.data.reps = { value: '50', unit: '회' };
        expect(await submit(100)).toMatchObject({ updated: true, duplicate: false });
        expect(store.data.reps.value).toBe('100');
    });
});
