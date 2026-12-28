import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../config/firebase', () => ({
    db: { app: { options: { projectId: 'demo' } } },
    auth: { currentUser: { getIdToken: async () => 'token' } },
}));

const users = new Map();
vi.mock('firebase/firestore', () => {
    const snapshot = name => ({ exists: () => users.has(name), data: () => users.get(name) });
    return {
        doc: (_db, _collection, name) => name,
        getDoc: async name => snapshot(name),
        runTransaction: async (_db, run) => run({
            get: async name => snapshot(name),
            update: (name, patch) => users.set(name, { ...users.get(name), ...patch }),
        }),
    };
});

import { acknowledgeWorkoutDays, checkWorkoutDaysCelebration, getWorkoutDaysTotal } from './workoutDaysService';
import { planWorkoutDaysCelebration, uniqueWorkoutDays, workoutDaysMessage } from '../../public/shared/workoutDays.js';

const NAME = '가명수강생';
let docs, requests, store;

beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-27T16:00:00Z')); // 한국 12/28 01시
    store = new Map();
    vi.stubGlobal('localStorage', { getItem: key => store.get(key) ?? null, setItem: (key, value) => store.set(key, value) });
    users.clear();
    users.set(NAME, {});
    requests = [];
    docs = { records: [], freeWorkoutAttendance: [] };
    vi.stubGlobal('fetch', vi.fn(async (_url, init) => {
        const query = JSON.parse(init.body).structuredQuery;
        const id = query.from[0].collectionId;
        const from = query.where.compositeFilter?.filters[1].fieldFilter.value.stringValue || '';
        requests.push({ id, from, query });
        const rows = docs[id].filter(date => date >= from).map(date => ({ document: { fields: { date: { stringValue: date } } } }));
        return { ok: true, json: async () => rows.length ? rows : [{ readTime: 'now' }] };
    }));
});

describe('누적 운동일', () => {
    it('같은 날 여러 기록은 1일, 형식이 틀리거나 미래인 날짜는 제외한다', () => {
        expect(uniqueWorkoutDays(['2026-01-06', '2026-01-06', '2026-12-28', '2026-12-29', '', undefined, '260107'], '2026-12-28'))
            .toEqual(['2026-01-06', '2026-12-28']);
    });

    it('훈련일지와 자율운동을 날짜로 합치고 본인 날짜 칸만 읽는다', async () => {
        docs.records = ['2026-01-06', '2026-01-06', '2026-12-28'];
        docs.freeWorkoutAttendance = ['2026-01-06', '2026-02-03'];
        await expect(getWorkoutDaysTotal(NAME)).resolves.toEqual({ count: 3, since: '2026-01-06' });
        for (const { query } of requests) {
            expect(query.select.fields).toEqual([{ fieldPath: 'date' }]);
            expect(query.where.fieldFilter.value.stringValue).toBe(NAME);
        }
    });

    it('두 번째부터는 최근 기록만 다시 읽고 추가·삭제를 반영한다', async () => {
        docs.records = ['2026-01-06', '2026-12-20', '2026-12-22'];
        await getWorkoutDaysTotal(NAME);
        requests.length = 0;
        docs.records = ['2026-01-06', '2026-12-22', '2026-12-28'];
        await expect(getWorkoutDaysTotal(NAME)).resolves.toEqual({ count: 3, since: '2026-01-06' });
        expect(requests.find(request => request.id === 'records').from).toBe('2026-11-23');
    });

    it('30일이 지나면 지난 기록 전체를 다시 읽는다', async () => {
        docs.records = ['2026-01-06'];
        await getWorkoutDaysTotal(NAME);
        requests.length = 0;
        vi.setSystemTime(new Date('2027-01-28T03:00:00Z'));
        await getWorkoutDaysTotal(NAME);
        expect(requests.find(request => request.id === 'records').from).toBe('');
    });

    it('조회에 실패하면 0일로 바꾸지 않고 오류를 던진다', async () => {
        fetch.mockResolvedValue({ ok: false, status: 403 });
        await expect(getWorkoutDaysTotal(NAME)).rejects.toThrow('403');
        expect(store.size).toBe(0);
    });
});

const daysBefore = (count, last = '2026-12-27') => Array.from({ length: count }, (_, index) => {
    const date = new Date(`${last}T00:00:00Z`);
    date.setUTCDate(date.getUTCDate() - index);
    return date.toISOString().slice(0, 10);
});

describe('누적 운동일 10일마다 축하', () => {
    it('처음 확인할 때 이미 지난 횟수는 축하하지 않고 기준만 남긴다', async () => {
        docs.records = daysBefore(87);
        await expect(checkWorkoutDaysCelebration(NAME)).resolves.toBe(null);
        expect(users.get(NAME).workoutDaysSeen).toBe(80);
    });

    it('처음 확인하는 날이라도 오늘 90일을 채웠으면 축하한다', async () => {
        docs.records = [...daysBefore(89), '2026-12-28'];
        await expect(checkWorkoutDaysCelebration(NAME)).resolves.toBe(90);
        expect(users.get(NAME).workoutDaysSeen).toBe(80);
    });

    it('자율운동으로 채운 횟수는 확인할 때까지 알리고 확인한 뒤에는 다시 알리지 않는다', async () => {
        users.set(NAME, { workoutDaysSeen: 80 });
        docs.records = daysBefore(89, '2026-12-26');
        docs.freeWorkoutAttendance = ['2026-12-27'];
        await expect(checkWorkoutDaysCelebration(NAME)).resolves.toBe(90);
        await expect(checkWorkoutDaysCelebration(NAME)).resolves.toBe(90);
        await acknowledgeWorkoutDays(NAME, 90);
        await expect(checkWorkoutDaysCelebration(NAME)).resolves.toBe(null);
    });

    it('축하할 것이 없으면 3시간 동안 다시 읽지 않는다', async () => {
        await checkWorkoutDaysCelebration(NAME);
        requests.length = 0;
        await checkWorkoutDaysCelebration(NAME);
        expect(requests).toHaveLength(0);
        vi.setSystemTime(new Date('2026-12-27T19:01:00Z'));
        await checkWorkoutDaysCelebration(NAME);
        expect(requests).not.toHaveLength(0);
    });

    it('기록을 지웠다가 다시 써도 같은 횟수를 또 축하하지 않고 확인한 횟수를 낮추지 않는다', async () => {
        expect(planWorkoutDaysCelebration({ days: daysBefore(89), seen: 90 }).celebrate).toBe(null);
        expect(planWorkoutDaysCelebration({ days: daysBefore(90), seen: 90 }).celebrate).toBe(null);
        users.set(NAME, { workoutDaysSeen: 100 });
        await acknowledgeWorkoutDays(NAME, 90);
        expect(users.get(NAME).workoutDaysSeen).toBe(100);
    });

    it('50일 단위만 특별 축하다', () => {
        expect([10, 50, 90, 100, 150].map(count => workoutDaysMessage(count).special)).toEqual([false, true, false, true, true]);
    });
});
