import process from 'node:process';
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { formatMonthDay } from './dateUtils';
import { formatDate } from '../../public/training-log/js/utils.js';
import { state } from '../../public/training-log/js/state.js';

// 고른 날짜·저장 날짜가 하루 전으로 보이거나 남지 않는지 여러 시간대에서 확인한다.
const originalTZ = process.env.TZ;
afterEach(() => {
    if (originalTZ === undefined) delete process.env.TZ; else process.env.TZ = originalTZ;
    vi.useRealTimers(); vi.unstubAllGlobals(); vi.doUnmock('../../public/training-log/js/state.js'); vi.resetModules();
});

describe.each(['Asia/Seoul', 'UTC', 'America/New_York', 'Pacific/Auckland'])('기기 시간대 %s', zone => {
    it('달력 날짜를 그 날짜 그대로 보여준다', () => {
        process.env.TZ = zone;
        expect(formatMonthDay('2026-12-01')).toBe('12월 1일');
        expect(formatDate('2026-12-28')).toBe('12월 28일 (월)');
        expect(formatDate('2027-01-01')).toBe('1월 1일 (금)');
    });
});

it('시각이 있는 값은 기기 시각의 날짜로, 빈 값은 빈칸으로 보여준다', () => {
    process.env.TZ = 'Asia/Seoul';
    expect(formatDate('2026-12-27T16:00:00.000Z')).toBe('12월 28일 (월)');
    expect(formatDate('')).toBe('');
    expect(formatMonthDay('')).toBe('');
    expect(formatMonthDay(undefined)).toBe('');
});

it.each([['HoldingManager'], ['HolidayManager']])('%s의 고른 날짜는 날짜 문자열 그대로 표시한다', name => {
    const source = readFileSync(new URL(`../components/${name}.jsx`, import.meta.url), 'utf8');
    expect(source).toMatch(/className="selected-date-chip">\s*\{formatMonthDay\(dateStr\)\}/);
});

it.each([
    ['2026-12-28T00:00:00+09:00', '2026-12-28'],
    ['2026-12-28T08:59:00+09:00', '2026-12-28'],
    ['2026-12-28T23:59:00+09:00', '2026-12-28'],
])('한국에서 %s에 저장한 1RM은 %s로 남는다', async (now, expected) => {
    process.env.TZ = 'Asia/Seoul';
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(now));
    const set = vi.fn(async () => {});
    vi.doMock('../../public/training-log/js/state.js', () => ({
        state: { ...state, currentUser: '김기안' },
        db: { collection: () => ({ doc: () => ({ get: async () => ({ exists: false }), set }) }) },
    }));
    vi.resetModules();
    const fields = { onermExercise: '스쿼트', onermWeight: '100', onermReps: '5' };
    vi.stubGlobal('window', { firebase: { firestore: { FieldValue: { serverTimestamp: () => 0 } } } });
    vi.stubGlobal('document', { getElementById: id => (id in fields ? { value: fields[id] } : null) });
    const { saveOneRM } = await import('../../public/training-log/js/modules/onerm.js');
    await saveOneRM();
    expect(set.mock.calls[0][0].map['스쿼트'].date).toBe(expected);
});

it('한국 오전 8시에 훈련일지를 열면 로그인 확인 중의 첫 화면 날짜도 오늘이다', async () => {
    process.env.TZ = 'Asia/Seoul';
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-28T08:00:00+09:00'));
    vi.resetModules();
    const fresh = await import('../../public/training-log/js/state.js');
    expect(fresh.state.selectedDate).toBe('2026-12-28');
});
