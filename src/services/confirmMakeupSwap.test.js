import { beforeEach, expect, it, vi } from 'vitest';

const store = vi.hoisted(() => ({ docs: {}, updates: {}, sets: {} }));
vi.mock('../config/firebase', () => ({ db: {}, auth: {}, default: {} }));
vi.mock('firebase/firestore', async importOriginal => ({
    ...(await importOriginal()),
    doc: (_db, col, id) => ({ id, path: `${col}/${id}` }),
    serverTimestamp: () => 'now',
    runTransaction: async (_db, run) => run({
        get: async ref => ({ exists: () => !!store.docs[ref.path], data: () => store.docs[ref.path] }),
        set: (ref, data) => { store.sets[ref.path] = data; },
        update: (ref, data) => { store.updates[ref.path] = data; },
    }),
}));
import { confirmMakeupSwap } from './firebaseService';
import { buildSwapMakeups } from '../utils/makeupSwap';

const X = { date: '2099-12-23', day: '수', period: 5, periodName: '5교시' };
const wait = { studentName: 'B', date: '2099-12-24', day: '목', period: 4, periodName: '4교시', originalClass: X, status: 'waiting' };

beforeEach(() => { store.docs = {}; store.updates = {}; store.sets = {}; });

// 운영 규칙이 상대의 묶음 취소를 이 swapId로 확인한다 — 빠지면 맞교환 전체가 거부된다.
it('맞교환으로 함께 취소되는 대기에 어느 교환인지(swapId)를 남긴다', async () => {
    store.docs = { 'makeupWaitlists/w1': wait, 'makeupWaitlists/w2': { ...wait, period: 6, status: 'notified' } };
    const result = await confirmMakeupSwap({ waitId: 'w1', makeups: buildSwapMakeups(wait, 'A'), cancelIds: ['w2'] });
    expect(store.updates['makeupWaitlists/w2']).toMatchObject({ status: 'cancelled', cancelReason: 'swap-group', swapId: 'w1' });
    expect(store.updates['makeupWaitlists/w1']).toMatchObject({ status: 'accepted', swapWith: 'A' });
    expect(Object.values(store.sets).map(m => m.swapId)).toEqual(['w1', 'w1']);
    expect(result.freedSlots).toHaveLength(1);
});
