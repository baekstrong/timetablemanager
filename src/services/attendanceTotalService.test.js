import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../config/firebase', () => ({
    db: { app: { options: { projectId: 'demo' } } },
    auth: { currentUser: { getIdToken: async () => 'token' } },
}));

import { getAttendanceTotal } from './attendanceTotalService';
import { summarizeAttendance } from '../utils/attendanceTotal';

const NAME = '가명수강생';
let docs, requests, store;

beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-27T16:00:00Z')); // 한국 12/28 01시
    store = new Map();
    vi.stubGlobal('localStorage', { getItem: key => store.get(key) ?? null, setItem: (key, value) => store.set(key, value) });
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

describe('누적 출석', () => {
    it('같은 날 여러 기록은 1회, 형식이 틀리거나 미래인 날짜는 제외한다', () => {
        expect(summarizeAttendance(['2026-01-06', '2026-01-06', '2026-12-28', '2026-12-29', '', undefined, '260107'], '2026-12-28'))
            .toEqual({ count: 2, since: '2026-01-06' });
    });

    it('훈련일지와 자율운동을 날짜로 합치고 본인 날짜 칸만 읽는다', async () => {
        docs.records = ['2026-01-06', '2026-01-06', '2026-12-28'];
        docs.freeWorkoutAttendance = ['2026-01-06', '2026-02-03'];
        await expect(getAttendanceTotal(NAME)).resolves.toEqual({ count: 3, since: '2026-01-06' });
        for (const { query } of requests) {
            expect(query.select.fields).toEqual([{ fieldPath: 'date' }]);
            expect(query.where.fieldFilter.value.stringValue).toBe(NAME);
        }
    });

    it('두 번째부터는 최근 기록만 다시 읽고 추가·삭제를 반영한다', async () => {
        docs.records = ['2026-01-06', '2026-12-20', '2026-12-22'];
        await getAttendanceTotal(NAME);
        requests.length = 0;
        docs.records = ['2026-01-06', '2026-12-22', '2026-12-28'];
        await expect(getAttendanceTotal(NAME)).resolves.toEqual({ count: 3, since: '2026-01-06' });
        expect(requests.find(request => request.id === 'records').from).toBe('2026-11-23');
    });

    it('30일이 지나면 지난 기록 전체를 다시 읽는다', async () => {
        docs.records = ['2026-01-06'];
        await getAttendanceTotal(NAME);
        requests.length = 0;
        vi.setSystemTime(new Date('2027-01-28T03:00:00Z'));
        await getAttendanceTotal(NAME);
        expect(requests.find(request => request.id === 'records').from).toBe('');
    });

    it('조회에 실패하면 0회로 바꾸지 않고 오류를 던진다', async () => {
        fetch.mockResolvedValue({ ok: false, status: 403 });
        await expect(getAttendanceTotal(NAME)).rejects.toThrow('403');
        expect(store.size).toBe(0);
    });
});
