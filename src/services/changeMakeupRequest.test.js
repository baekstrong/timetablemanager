import { beforeEach, expect, it, vi } from 'vitest';

const store = vi.hoisted(() => ({ docs: {}, updates: {}, sets: {} }));
vi.mock('../config/firebase', () => ({ db: {}, auth: {}, default: {} }));
vi.mock('firebase/firestore', async importOriginal => ({
    ...(await importOriginal()),
    collection: (_db, name) => ({ name }),
    doc: (parent, col, id) => (col ? { id, path: `${col}/${id}` } : { id: 'new', path: `${parent.name}/new` }),
    serverTimestamp: () => 'now',
    runTransaction: async (_db, run) => run({
        get: async ref => ({ exists: () => !!store.docs[ref.path], data: () => store.docs[ref.path] }),
        set: (ref, data) => { store.sets[ref.path] = data; },
        update: (ref, data) => { store.updates[ref.path] = data; },
    }),
}));
import { changeMakeupRequest } from './firebaseService';

const X = { date: '2099-12-21', day: '월', period: 5, periodName: '5교시' };
const Y = { date: '2099-12-24', day: '목', period: 4, periodName: '4교시' };
const Z = { date: '2099-12-25', day: '금', period: 4, periodName: '4교시' };
const old = { studentName: 'A', originalClass: X, makeupClass: Y, status: 'active' };

beforeEach(() => { store.docs = {}; store.updates = {}; store.sets = {}; vi.spyOn(console, 'error').mockImplementation(() => {}); });

it('새 보강 생성과 기존 보강 취소를 함께 하고, 기존 문서는 규칙이 허용하는 필드만 바꾼다', async () => {
    store.docs['makeupRequests/m1'] = old;
    await changeMakeupRequest('m1', Z, true);
    expect(store.sets['makeupRequests/new']).toMatchObject({ studentName: 'A', originalClass: X, makeupClass: Z, status: 'active', changedFrom: 'm1', freeChange: true });
    expect(store.updates['makeupRequests/m1']).toEqual({ status: 'cancelled', updatedAt: 'now' });
});

it.each([
    ['이미 취소된 보강', { ...old, status: 'cancelled' }, true],
    ['맞교환한 보강', { ...old, swapWith: 'B' }, true],
    ['다른 기기에서 이미 한 번 바꾼 보강을 무료로 안내한 경우', { ...old, freeChange: true }, true],
    ['없는 보강', undefined, true],
])('%s은 아무것도 쓰지 않는다', async (_label, doc, free) => {
    store.docs['makeupRequests/m1'] = doc;
    await expect(changeMakeupRequest('m1', Z, free)).rejects.toThrow('새로고침');
    expect(store.sets).toEqual({});
    expect(store.updates).toEqual({});
});
