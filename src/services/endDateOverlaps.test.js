// 코치 '결석 처리'로 늘어난 수업이 홀딩 취소·휴일 보강·미리 등록과 겹쳐도 사라지지 않아야 한다 (2026-12-31).
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
    setSheetsTransport, invalidateStudentSheetCache, processStudentAbsence, requestHolding,
    cancelHoldingInSheets, processHolidayMakeupEndDate,
} from './googleSheetsService';

const SHEET = '등록생 목록(26년12월)';
const HEADERS = ['번호', '이름', '주횟수', '요일 및 시간', '특이사항', '신규/재등록', '시작날짜', '종료날짜',
    '결제금액', '결제일', '결제유무', '결제방식', '홀딩 사용여부', '홀딩 시작일', '홀딩 종료일', '핸드폰', '성별', '직업'];
const reg = (schedule, start, end, over = {}) => {
    const r = Array(18).fill('');
    Object.assign(r, { 1: '김기안', 2: '2', 3: schedule, 6: start, 7: end, 12: 'X', ...over });
    return r;
};
const day = (iso) => new Date(`${iso}T00:00:00`);
let rows;
let writes;
const setRows = (...data) => { rows = [Array(18).fill(''), HEADERS, ...data]; };
const period = (i) => [rows[i + 2][6], rows[i + 2][7]];

beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 11, 2, 12));
    vi.spyOn(console, 'log').mockImplementation(() => {});
    writes = 0;
    invalidateStudentSheetCache();
    // 메모리 시트: 쓴 값이 다음 처리에 그대로 이어진다
    setSheetsTransport({
        get: async () => ({ sheets: [SHEET] }),
        post: async (path, body) => {
            if (path === '/batchGet') return { valueRanges: body.ranges.map(() => ({ values: structuredClone(rows) })) };
            if (path === '/batchUpdate') {
                writes += 1;
                body.data.forEach(({ range, values }) => {
                    const cell = range.split('!')[1];
                    rows[Number(cell.slice(1)) - 1][cell.charCodeAt(0) - 65] = values[0][0];
                });
            }
            return {};
        },
    });
});
afterEach(() => {
    setSheetsTransport(null);
    invalidateStudentSheetCache();
    vi.restoreAllMocks();
    vi.useRealTimers();
});

describe('코치 결석 처리와 다른 처리가 겹칠 때 종료일', () => {
    it('결석 → 홀딩 → 홀딩 취소하면 결석으로 늘어난 종료일로 돌아온다', async () => {
        setRows(reg('화4목4', '261201', '261224'));
        await processStudentAbsence('김기안', ['2026-12-10']);
        expect(period(0)).toEqual(['261201', '261229']);
        await requestHolding('김기안', day('2026-12-17'), day('2026-12-17'));
        expect(period(0)).toEqual(['261201', '261231']);
        await cancelHoldingInSheets('김기안', [], [], [], day('2026-12-17'));
        expect(period(0)).toEqual(['261201', '261229']);
    });

    it('결석이 없으면 홀딩 취소 뒤 원래 종료일로 돌아온다', async () => {
        setRows(reg('화4목4', '261201', '261224', { 4: '허리 조심' }));
        await requestHolding('김기안', day('2026-12-17'), day('2026-12-17'));
        await cancelHoldingInSheets('김기안', [], [], [], day('2026-12-17'));
        expect(period(0)).toEqual(['261201', '261224']);
    });

    it('결석 처리한 등록의 휴일 수업을 보강해도 1회만 앞당겨진다', async () => {
        setRows(reg('화4금4', '261201', '261229')); // 12/25 성탄절
        await processStudentAbsence('김기안', ['2026-12-08']);
        expect(period(0)[1]).toBe('270105'); // 1/1 신정 제외
        await processHolidayMakeupEndDate('김기안', ['2026-12-25'], [], '2026-12-25');
        expect(period(0)[1]).toBe('261229');
    });

    it('결석으로 늘어난 종료일이 미리 등록과 겹치면 다음 등록을 한 번의 쓰기로 함께 민다', async () => {
        setRows(reg('화4목4', '261201', '261224'), reg('화4목4', '261229', '270121'));
        await processStudentAbsence('김기안', ['2026-12-10']);
        expect(period(0)).toEqual(['261201', '261229']);
        expect(period(1)).toEqual(['261231', '270126']);
        expect(writes).toBe(1);
    });

    it('겹치지 않으면 일부러 띄운 미리 등록 시작일을 건드리지 않는다', async () => {
        setRows(reg('화4목4', '261201', '261224'), reg('화4목4', '270112', '270204'));
        await processStudentAbsence('김기안', ['2026-12-10']);
        expect(period(1)).toEqual(['270112', '270204']);
    });

    it('수업이 없는 날의 결석이라 종료일이 그대로면 다음 등록도 그대로 둔다', async () => {
        setRows(reg('화4목4', '261201', '261224'), reg('화4목4', '261224', '270119'));
        await processStudentAbsence('김기안', ['2026-12-09']);
        expect(period(0)).toEqual(['261201', '261224']);
        expect(period(1)).toEqual(['261224', '270119']);
    });

    it('다음 등록을 밀 때 그 등록에 이미 있는 홀딩과 결석을 보존한다', async () => {
        // 다음 등록: 1/12~14 홀딩 2회 + 1/19 결석 1회
        setRows(reg('화4목4', '261201', '261224'),
            reg('화4목4', '261229', '270202', { 4: '27.1.19 결석', 12: 'O', 13: '270112', 14: '270114' }));
        await requestHolding('김기안', day('2026-12-17'), day('2026-12-17'));
        expect(period(0)).toEqual(['261201', '261229']);
        expect(period(1)).toEqual(['261231', '270204']);
    });
});
