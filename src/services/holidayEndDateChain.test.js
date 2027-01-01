// 코치가 휴일을 추가·삭제할 때 미리 등록·오래된 결제월·연휴가 겹쳐도 수업이 사라지지 않아야 한다 (2027-01-01).
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { contractChangeNotesInline } from '../utils/contractChange';
import { setSheetsTransport, invalidateStudentSheetCache, applyHolidayDeltaToEndDates } from './googleSheetsService';

const HEADERS = ['번호', '이름', '주횟수', '요일 및 시간', '특이사항', '신규/재등록', '시작날짜', '종료날짜',
    '결제금액', '결제일', '결제유무', '결제방식', '홀딩 사용여부', '홀딩 시작일', '홀딩 종료일', '핸드폰', '성별', '직업'];
const reg = (start, end, over = {}) => {
    const r = Array(18).fill('');
    Object.assign(r, { 1: '김기안', 2: '2', 3: '화4목4', 6: start, 7: end, 12: 'X', ...over });
    return r;
};
const tab = (yy, m) => `등록생 목록(${yy}년${m}월)`;
const NOV = tab(26, 11), DEC = tab(26, 12);
const COPY = `${DEC}의 사본`;
const TABS = [tab(26, 5), tab(26, 9), NOV, DEC, COPY]; // 탭 목록은 앱이 잠시 기억하므로 테스트마다 바꾸지 않는다
let sheets, writes, reads;
const setSheets = (data) => {
    sheets = Object.fromEntries(TABS.map(name => [name, [Array(18).fill(''), HEADERS, ...(data[name] || [])]]));
};
const period = (name, i = 0) => sheets[name][i + 2].slice(6, 8);
const change = (mode, dates, all = mode === 'add' ? dates : []) =>
    applyHolidayDeltaToEndDates({ changedDates: dates, mode, firebaseHolidays: all.map(date => ({ date })) });

beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 11, 2, 12));
    vi.spyOn(console, 'log').mockImplementation(() => {});
    writes = []; reads = 0;
    invalidateStudentSheetCache();
    setSheetsTransport({
        get: async () => ({ sheets: ['수익', ...TABS] }),
        post: async (path, body) => {
            if (path === '/batchGet') {
                reads += 1;
                return { valueRanges: body.ranges.map(r => ({ values: structuredClone(sheets[r.split('!')[0]]) })) };
            }
            if (path === '/batchUpdate') {
                writes.push(body.data.map(d => d.range));
                body.data.forEach(({ range, values }) => {
                    const [name, cell] = range.split('!');
                    sheets[name][Number(cell.slice(1)) - 1][cell.charCodeAt(0) - 65] = values[0][0];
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

describe('휴일 추가', () => {
    it.each([['같은 달', DEC], ['다른 달', NOV]])('미리 등록이 %s 시트에 있어도 겹치지 않게 민다', async (_, first) => {
        const next = reg('261229', '270121');
        setSheets(first === DEC ? { [DEC]: [reg('261201', '261224'), next] } : { [NOV]: [reg('261201', '261224')], [DEC]: [next] });
        const r = await change('add', ['2026-12-10']);
        expect(period(first)).toEqual(['261201', '261229']);
        expect(period(DEC, first === DEC ? 1 : 0)).toEqual(['261231', '270126']);
        expect(r).toMatchObject({ affectedStudents: 1, errors: [] });
        expect([reads, writes.length]).toEqual([1, 1]);
    });

    it('연휴가 현재 등록과 미리 등록에 모두 걸려도 한꺼번에 추가한 결과가 맞다', async () => {
        setSheets({ [DEC]: [reg('261201', '261224'), reg('261229', '270121')] });
        const r = await change('add', ['2026-12-24', '2026-12-29']);
        expect(period(DEC, 0)).toEqual(['261201', '261231']);
        expect(period(DEC, 1)).toEqual(['270105', '270128']);
        expect(r.affectedStudents).toBe(1);
        expect(new Set(writes[0]).size).toBe(writes[0].length); // 같은 칸을 두 번 쓰지 않는다
    });

    it('나흘짜리 연휴로 현재 등록이 미리 등록 안까지 밀려도 이어진다', async () => {
        setSheets({ [DEC]: [reg('261201', '261224'), reg('261229', '270121')] });
        await change('add', ['2026-12-22', '2026-12-24', '2026-12-29', '2026-12-31']);
        expect(period(DEC, 0)).toEqual(['261201', '270107']);
        expect(period(DEC, 1)).toEqual(['270112', '270204']);
    });

    it('결제한 달이 휴일보다 4개월 앞선 등록도 연장한다', async () => {
        setSheets({ [tab(26, 5)]: [reg('260630', '260922', { 2: '1', 3: '화4', 12: 'X(0/3)' })] });
        await change('add', ['2026-09-15']);
        expect(period(tab(26, 5))).toEqual(['260630', '260929']);
    });

    it('미리 등록이 두 건이면 둘 다 차례로 민다', async () => {
        setSheets({ [NOV]: [reg('261201', '261224')], [DEC]: [reg('261229', '270121'), reg('270126', '270218')] });
        await change('add', ['2026-12-10']);
        expect(period(DEC, 0)).toEqual(['261231', '270126']);
        expect(period(DEC, 1)).toEqual(['270128', '270223']);
    });

    it('겹치지 않으면 일부러 띄운 미리 등록은 그대로 둔다', async () => {
        setSheets({ [DEC]: [reg('261201', '261224'), reg('270112', '270204')] });
        await change('add', ['2026-12-10']);
        expect(period(DEC, 1)).toEqual(['270112', '270204']);
    });

    it('미리 등록을 밀어도 그 등록의 결석·홀딩 연장분을 지킨다', async () => {
        // 1/5 홀딩(시트에 안 남은 것) + 1/12 홀딩 + 1/19 결석 → 저장된 종료일 2/2
        setSheets({ [NOV]: [reg('261201', '261224')], [DEC]: [reg('261229', '270202', { 4: '27.1.19 결석', 12: 'O', 13: '270112', 14: '270112' })] });
        await change('add', ['2026-12-10']);
        expect(period(DEC)).toEqual(['261231', '270204']);
    });

    // 시트에 오타나 겹친 행이 있어도 수강 중인 등록을 몇 달씩 밀면 안 된다
    it.each([
        ['다음 등록의 시작연도 오타', [['261103', '270128'], ['260202', '270225']], [['261103', '270202'], ['260202', '270302']]],
        ['끝난 등록의 종료일 오타', [['260602', '261226'], ['260630', '260723'], ['261201', '261224']], [['260602', '261229'], ['260630', '260723'], ['261201', '261229']]],
        ['종료연도 오타', [['261103', '271126'], ['261201', '261224']], [['261103', '271130'], ['261201', '261229']]],
        ['시작일이 다른 중복 행', [['261201', '261224'], ['261203', '261229']], [['261201', '261229'], ['261203', '261231']]],
        ['긴 등록 안에 다른 등록', [['261006', '261231'], ['261103', '261126'], ['270105', '270128']], [['261006', '270105'], ['261103', '261126'], ['270107', '270202']]],
    ])('%s가 있어도 원래 겹치던 행은 각자 휴일만큼만 늘어나고 겹침을 알린다', async (_, before, after) => {
        setSheets({ [DEC]: before.map(([start, end]) => reg(start, end)) });
        const r = await change('add', ['2026-12-10']);
        expect(r.errors.some(message => message.includes('앞 등록과 겹칩니다'))).toBe(true); // 저절로 풀지 않은 겹침은 알린다
        expect(after.map((_, i) => period(DEC, i))).toEqual(after);
    });

    it('중간에 시간표를 바꾼 등록은 시작일을 옮기지 않고 겹친다고 알린다', async () => {
        const notes = contractChangeNotesInline('', { v: 1, kind: 'scheduleTransfer', from: '2026-12-14', consumed: 4, segments: [{ from: '2026-12-01', until: '2026-12-14', schedule: '화4목4' }] });
        setSheets({ [NOV]: [reg('261103', '261126')], [DEC]: [reg('261201', '261223', { 3: '월4수4', 4: notes })] });
        const r = await change('add', ['2026-11-10', '2026-11-12']);
        expect(period(NOV)).toEqual(['261103', '261203']);
        expect(period(DEC)).toEqual(['261201', '261223']);
        expect(r.errors).toEqual([expect.stringContaining('앞 등록과 겹칩니다')]);
    });

    it('등록생 목록의 사본 탭은 읽지도 쓰지도 않는다', async () => {
        setSheets({ [DEC]: [reg('261203', '261229')], [COPY]: [reg('261201', '261224')] });
        await change('add', ['2026-12-10']);
        expect(period(DEC)).toEqual(['261203', '261231']);
        expect(period(COPY)).toEqual(['261201', '261224']);
    });

    it('분할결제로 이어 적은 줄이 있어도 그 줄은 건드리지 않는다', async () => {
        const split = Object.assign(Array(18).fill(''), { 1: '""', 8: '11', 9: '261120', 10: 'O', 11: '제로페이' });
        setSheets({ [NOV]: [reg('261201', '261224'), [...split]], [DEC]: [reg('261229', '270121'), [...split]] });
        const r = await change('add', ['2026-12-10']);
        expect(period(NOV)).toEqual(['261201', '261229']);
        expect(period(DEC)).toEqual(['261231', '270126']);
        expect([sheets[NOV][3], sheets[DEC][3]]).toEqual([split, split]);
        expect(r).toMatchObject({ affectedStudents: 1, errors: [] });
    });

    it('다른 사람과 시간표가 빈 옛 계약 행은 건드리지 않는다', async () => {
        setSheets({ [DEC]: [reg('261201', '261224'), reg('261229', '270121', { 1: '김기안2' }), reg('261229', '270121', { 3: '' })] });
        await change('add', ['2026-12-10']);
        expect(period(DEC, 1)).toEqual(['261229', '270121']);
        expect(period(DEC, 2)).toEqual(['261229', '270121']);
    });
});

describe('휴일 삭제', () => {
    it.each([['하루', ['2026-12-10']], ['연휴', ['2026-12-24', '2026-12-29']]])('%s를 추가했다가 지우면 두 등록 모두 원래 날짜로 돌아온다', async (_, dates) => {
        setSheets({ [NOV]: [reg('261201', '261224')], [DEC]: [reg('261229', '270121')] });
        await change('add', dates);
        for (let i = 0; i < dates.length; i++) await change('delete', [dates[i]], dates.slice(i + 1)); // 앱은 하루씩 지운다
        expect(period(NOV)).toEqual(['261201', '261224']);
        expect(period(DEC)).toEqual(['261229', '270121']);
    });

    it('지난 휴일을 지워도 미리 등록의 시작일을 지난 날로 당기지 않는다', async () => {
        vi.setSystemTime(new Date(2026, 11, 30, 12));
        setSheets({ [NOV]: [reg('261201', '261224')], [DEC]: [reg('261231', '270126')] });
        await change('delete', ['2026-12-29']);
        expect(period(DEC)).toEqual(['261231', '270126']);
    });

    it('지난 날짜를 잘못 추가했다가 지우면 이미 시작한 등록도 원래대로 돌아온다', async () => {
        vi.setSystemTime(new Date(2027, 0, 6, 12));
        setSheets({ [NOV]: [reg('261201', '261224')], [DEC]: [reg('261229', '270121')] });
        await change('add', ['2026-12-10']);
        expect(period(DEC)).toEqual(['261231', '270126']);
        await change('delete', ['2026-12-10']);
        expect(period(DEC)).toEqual(['261229', '270121']);
    });

    it('이미 시작한 등록은 지난 휴일을 지워도 시작일을 당기지 않는다', async () => {
        vi.setSystemTime(new Date(2027, 0, 10, 12));
        setSheets({ [NOV]: [reg('261201', '261224')], [DEC]: [reg('261231', '270126')] });
        await change('delete', ['2026-12-29']);
        expect(period(DEC)).toEqual(['261231', '270126']);
    });

    it('일부러 띄운 미리 등록은 당기지 않는다', async () => {
        setSheets({ [DEC]: [reg('261201', '261229'), reg('270112', '270204')] });
        await change('delete', ['2026-12-10']);
        expect(period(DEC, 0)).toEqual(['261201', '261224']);
        expect(period(DEC, 1)).toEqual(['270112', '270204']);
    });
});
