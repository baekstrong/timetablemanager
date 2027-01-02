// 코치가 결석·홀딩 처리한 날이 미리 등록이나 이미 끝난 등록에 속하면, 그 등록에 적고 종료일을 늘려야 한다 (2027-01-02).
// 예전엔 늘 '오늘' 등록에 적어 어느 종료일도 늘지 않고 수업 1회가 사라졌다.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { setSheetsTransport, invalidateStudentSheetCache, processStudentAbsence, processCoachHolding } from './googleSheetsService';

const SHEETS = ['등록생 목록(26년12월)', '등록생 목록(27년1월)'];
const HEADERS = ['번호', '이름', '주횟수', '요일 및 시간', '특이사항', '신규/재등록', '시작날짜', '종료날짜',
    '결제금액', '결제일', '결제유무', '결제방식', '홀딩 사용여부', '홀딩 시작일', '홀딩 종료일', '핸드폰', '성별', '직업'];
const reg = (start, end, over = {}) => Object.assign(Array(18).fill(''), { 1: '김기안', 2: '2', 3: '화4목4', 6: start, 7: end, 12: 'X', ...over });
const today = (month, date) => vi.setSystemTime(new Date(2026, month - 1, date, 12));
let book; let writes; let reads;
// 첫 등록은 12월 시트, 나머지는 1월 시트(결제한 달이 다른 흔한 모양)
const setRows = (first, ...rest) => { book = [first ? [[], HEADERS, first] : [[], HEADERS], [[], HEADERS, ...rest]]; };
const all = () => book.flatMap(rows => rows.slice(2));
const periods = () => all().map(row => `${row[6]}~${row[7]}`);
const notes = () => all().map(row => row[4]);

beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    today(12, 2);
    vi.spyOn(console, 'log').mockImplementation(() => {});
    writes = 0; reads = 0;
    invalidateStudentSheetCache();
    setSheetsTransport({
        get: async () => ({ sheets: SHEETS }),
        post: async (path, body) => {
            if (path === '/batchGet') {
                reads += 1;
                return { valueRanges: body.ranges.map(range => ({ values: structuredClone(book[SHEETS.indexOf(range.split('!')[0])]) })) };
            }
            if (path === '/batchUpdate') {
                writes += 1;
                expect(new Set(body.data.map(({ range }) => range)).size).toBe(body.data.length); // 같은 칸을 두 번 쓰지 않는다
                body.data.forEach(({ range, values }) => {
                    const [sheet, cell] = range.split('!');
                    book[SHEETS.indexOf(sheet)][Number(cell.slice(1)) - 1][cell.charCodeAt(0) - 65] = values[0][0];
                });
            }
            return {};
        },
    });
});
afterEach(() => { setSheetsTransport(null); invalidateStudentSheetCache(); vi.restoreAllMocks(); vi.useRealTimers(); });

describe('코치 결석 처리', () => {
    it('미리 등록 기간의 결석은 미리 등록에 적고 그 종료일을 늘린다', async () => {
        setRows(reg('261201', '261224'), reg('261229', '270121'));
        const result = await processStudentAbsence('김기안', ['2026-12-31']);
        expect(periods()).toEqual(['261201~261224', '261229~270126']);
        expect(notes()).toEqual(['', '26.12.31 결석']);
        expect(result).toMatchObject({ validAbsenceCount: 1, newEndDate: '270126', overlaps: [], registrations: [{ startDate: '261229' }] });
    });

    it('끝난 등록의 결석을 뒤늦게 처리하면 그 등록을 늘리고, 겹친 만큼만 지금 등록을 민다', async () => {
        today(12, 30);
        // 지금 등록은 홀딩 2회(1/12·14)가 종료일에 들어 있고 시트에는 마지막 홀딩만 남아 있다
        setRows(reg('261201', '261224'), reg('261229', '270128', { 12: 'O(2/2)', 13: '270114', 14: '270114' }));
        await processStudentAbsence('김기안', ['2026-12-24']);
        expect(periods()).toEqual(['261201~261229', '261231~270202']);
        expect(notes()).toEqual(['26.12.24 결석', '']);
    });

    it('두 등록에 걸친 결석은 나눠 적고, 읽기와 쓰기는 한 번씩이다', async () => {
        setRows(reg('261201', '261224', { 4: '허리 조심' }), reg('270105', '270128'));
        const result = await processStudentAbsence('김기안', ['2027-01-12', '2026-12-10']);
        expect(periods()).toEqual(['261201~261229', '270105~270202']);
        expect(notes()).toEqual(['허리 조심, 26.12.10 결석', '27.1.12 결석']);
        expect(result.registrations).toHaveLength(2);
        expect([reads, writes]).toEqual([1, 1]);
    });

    it('앞 결석으로 늘어난 기간에 든 다음 결석은 앞 등록에 이어 적는다', async () => {
        setRows(reg('261201', '261224'), reg('261229', '270121'));
        await processStudentAbsence('김기안', ['2026-12-24', '2026-12-29']);
        expect(periods()).toEqual(['261201~261231', '270105~270128']);
        expect(notes()).toEqual(['26.12.24, 26.12.29 결석', '']);
    });

    it('미리 등록이 2건이면 겹친 것까지 차례로 밀고, 띄워 둔 시작일은 그대로 둔다', async () => {
        setRows(reg('261201', '261224'), reg('261229', '270121'), reg('270126', '270218'), reg('270302', '270325'));
        await processStudentAbsence('김기안', ['2026-12-10']);
        expect(periods()).toEqual(['261201~261229', '261231~270126', '270128~270223', '270302~270325']);
    });

    it('원래부터 겹쳐 있던 지금 등록은 옮기지 않고 알린다', async () => {
        today(12, 30);
        setRows(reg('261201', '261224'), reg('261222', '270114'));
        expect((await processStudentAbsence('김기안', ['2026-12-10'])).overlaps).toEqual(['261222']);
        expect(periods()).toEqual(['261201~261229', '261222~270114']);
    });

    it('종료일이 빈 미리 등록도 겹치면 밀면서 종료일을 채운다', async () => {
        setRows(reg('261201', '261224'), reg('261229', ''));
        await processStudentAbsence('김기안', ['2026-12-10']);
        expect(periods()).toEqual(['261201~261229', '261231~270126']);
    });

    it('어느 등록에도 들지 않는 날은 예전처럼 오늘 등록에 적기만 한다', async () => {
        setRows(reg('261201', '261224'), reg('270112', '270204'));
        await processStudentAbsence('김기안', ['2026-12-31']);
        expect(periods()).toEqual(['261201~261224', '270112~270204']);
        expect(notes()).toEqual(['26.12.31 결석', '']);
    });
});

describe('코치 홀딩 처리', () => {
    it('미리 등록 기간의 홀딩은 미리 등록의 홀딩 횟수와 종료일에 반영한다', async () => {
        setRows(reg('261201', '261229', { 12: 'O', 13: '261210', 14: '261210' }), reg('261231', '270126'));
        // 지금 등록의 홀딩 기록이 함께 와도 미리 등록 계산에 섞이지 않는다
        const result = await processCoachHolding('김기안', ['2027-01-05', '2027-01-07'], [], [], { holdings: [{ startDate: '2026-12-10', endDate: '2026-12-10' }] });
        expect(periods()).toEqual(['261201~261229', '261231~270202']);
        expect(all().map(row => row.slice(12, 15))).toEqual([['O', '261210', '261210'], ['O', '270105', '270107']]);
        expect(result).toMatchObject({ registrationStart: '261231', newEndDate: '270202' });
    });

    it('끝난 등록의 홀딩을 뒤늦게 처리해도 쉬었다 시작한 지금 등록을 당기지 않는다', async () => {
        today(12, 30);
        setRows(reg('261117', '261210'), reg('261229', '270121'));
        await processCoachHolding('김기안', ['2026-12-10']);
        expect(periods()).toEqual(['261117~261215', '261229~270121']);
    });

    it('쉬는 사이 끝난 등록을 홀딩 처리해도 띄워 둔 미리 등록을 지난 날로 당기지 않는다', async () => {
        today(12, 30);
        setRows(reg('261117', '261210'), reg('270105', '270128'));
        await processCoachHolding('김기안', ['2026-12-10']);
        expect(periods()).toEqual(['261117~261215', '270105~270128']);
    });

    it('미리 등록을 홀딩해도 띄워 둔 그다음 등록은 그대로 두고, 이어져 있으면 민다', async () => {
        setRows(reg('261201', '261224'), reg('261229', '270121'), reg('270302', '270325'));
        await processCoachHolding('김기안', ['2027-01-12']);
        expect(periods()).toEqual(['261201~261224', '261229~270126', '270302~270325']);
        setRows(reg('261201', '261224'), reg('261229', '270121'), reg('270126', '270223'), reg('270225', '270323'));
        invalidateStudentSheetCache();
        await processCoachHolding('김기안', ['2027-01-12']);
        expect(periods()).toEqual(['261201~261224', '261229~270126', '270128~270225', '270302~270325']);
    });

    it('보강으로 옮긴 날을 쉬면, 그날이 다음 등록 기간이어도 원래 수업의 등록에 적는다', async () => {
        setRows(reg('261112', '261208'), reg('261210', '270105'));
        const makeups = [{ status: 'active', originalClass: { date: '2026-12-08' }, makeupClass: { date: '2026-12-11' } }];
        await processCoachHolding('김기안', ['2026-12-11'], [], [], { makeups });
        expect(all().map(row => row[12])).toEqual(['O', 'X']);
        expect(periods()).toEqual(['261112~261210', '261215~270107']);
    });

    it('끝난 등록의 홀딩으로 지금 등록과 겹치면 겹친 만큼만 민다', async () => {
        today(12, 30);
        setRows(reg('261201', '261224'), reg('261229', '270121'));
        await processCoachHolding('김기안', ['2026-12-24']);
        expect(periods()).toEqual(['261201~261229', '261231~270126']);
    });
});
