// 코치 '결석 처리'로 늘어난 수업이 홀딩 취소·휴일 보강·미리 등록과 겹쳐도 사라지지 않아야 한다 (2026-12-31).
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
    setSheetsTransport, invalidateStudentSheetCache, processStudentAbsence, requestHolding,
    cancelHoldingInSheets, processHolidayMakeupEndDate, processCoachHolding,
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

describe('합의결석일·보강일 홀딩의 종료일 (2026-12-31)', () => {
    const move = (from, to, over = {}) => ({ status: 'completed', originalClass: { date: from }, makeupClass: { date: to }, ...over });
    const hold = (startDate, endDate = startDate, over = {}) => ({ startDate, endDate, ...over });

    it('이미 결석 처리한 날은 수강생·코치 모두 홀딩할 수 없고 시트에 쓰지 않는다', async () => {
        setRows(reg('화4목4', '261201', '261229', { 4: '26.12.10 결석' }));
        await expect(requestHolding('김기안', day('2026-12-10'), day('2026-12-10'))).rejects.toThrow('이미 결석 처리');
        await expect(processCoachHolding('김기안', ['2026-12-10'])).rejects.toMatchObject({ code: 'AGREED_ABSENCE' });
        expect(writes).toBe(0);
    });

    it('결석일을 사이에 둔 홀딩은 결석을 두 번 연장하지 않는다', async () => {
        setRows(reg('화4목4', '261201', '261229', { 4: '26.12.10 결석' }));
        await requestHolding('김기안', day('2026-12-08'), day('2026-12-15'));
        expect(period(0)[1]).toBe('270105'); // 홀딩 2회만 연장
    });

    it('이미 홀딩했거나 결석 처리한 날은 다시 결석 처리하지 않는다', async () => {
        setRows(reg('화4목4', '261201', '261229', { 4: '26.12.10 결석' }));
        await expect(processStudentAbsence('김기안', ['2026-12-10'])).rejects.toThrow('이미 결석 처리');
        await expect(processStudentAbsence('김기안', ['2026-12-15'], [], [], [hold('2026-12-15')])).rejects.toThrow('이미 홀딩');
        expect(writes).toBe(0);
    });

    it('보강일을 홀딩한 1회가 다른 홀딩을 취소해도 사라지지 않는다', async () => {
        const makeups = [move('2026-12-08', '2026-12-11')];
        setRows(reg('화4목4', '261201', '261224', { 12: 'X(0/2)', 2: '1' }));
        rows[2][2] = '2'; rows[2][12] = 'X';
        await requestHolding('김기안', day('2026-12-11'), day('2026-12-11'), null, null, [], [], makeups);
        expect(period(0)[1]).toBe('261229');
        await requestHolding('김기안', day('2026-12-17'), day('2026-12-17'), null, null, [hold('2026-12-11')], [], makeups);
        expect(period(0)[1]).toBe('261231');
        await cancelHoldingInSheets('김기안', [hold('2026-12-11')], [], ['2026-12-08'], day('2026-12-17'), makeups);
        expect(period(0)[1]).toBe('261229');
    });

    it('원래 수업일과 옮긴 날을 한 번에 홀딩해도 1회만 연장한다', async () => {
        setRows(reg('화4목4', '261201', '261224'));
        await requestHolding('김기안', day('2026-12-08'), day('2026-12-11'), null, null, [], [], [move('2026-12-08', '2026-12-11')]);
        expect(period(0)[1]).toBe('261231'); // 12/8(→12/11) + 12/10 = 2회
    });

    it('홀딩한 뒤 그 기간으로 잡은 보강은 출석이므로 연장하지 않는다', async () => {
        setRows(reg('화4목4', '261201', '261229', { 12: 'O', 13: '261210', 14: '261211' }), );
        const holding = hold('2026-12-10', '2026-12-11', { createdAt: new Date('2026-12-05') });
        const makeups = [move('2026-12-15', '2026-12-11', { createdAt: new Date('2026-12-06') })];
        await cancelHoldingInSheets('김기안', [holding], [], [], day('2026-12-17'), makeups);
        expect(period(0)[1]).toBe('261229');
    });

    it('휴일 수업 2회를 보강하면 2회 모두, 시트에 없는 이전 홀딩도 함께 반영한다', async () => {
        setRows(reg('화4금4', '261201', '270108', { 12: 'O', 13: '261215', 14: '261215' }));
        const records = { holdings: [hold('2026-12-15')], makeups: [move('2026-12-25', '2026-12-24'), move('2027-01-01', '2026-12-31')] };
        await processHolidayMakeupEndDate('김기안', ['2026-12-25', '2027-01-01'], [], '2027-01-01', records);
        expect(period(0)[1]).toBe('261229');
        records.holdings.push(hold('2026-12-04'));
        rows[2][7] = '270112';
        await processHolidayMakeupEndDate('김기안', ['2026-12-25', '2027-01-01'], [], '2027-01-01', records);
        expect(period(0)[1]).toBe('270101');
    });
});
