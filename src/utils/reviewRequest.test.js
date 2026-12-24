import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { sumRegisteredMonths } from './reviewRequest';

const today = new Date(2026, 11, 24);
const reg = (month, day, months = 1, type = '재등록') => ({ type, start: new Date(2026, month - 1, day), months });

it('시작한 등록의 개월 수만 더한다(미리 등록·날짜 없음 제외)', () => {
    expect(sumRegisteredMonths([reg(9, 1, 1, '신규'), reg(10, 1, 2), { ...reg(12, 28), type: '재등록' }, { type: '재등록', start: null, months: 3 }], today)).toBe(3);
});
it('계약변경 행과 두 시트에 중복된 같은 등록은 두 번 세지 않는다', () => {
    expect(sumRegisteredMonths([reg(10, 1, 2), reg(10, 1, 2), reg(11, 3, 2, '계약변경')], today)).toBe(2);
});

beforeEach(() => {
    vi.resetModules();
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(today);
    vi.spyOn(console, 'log').mockImplementation(() => {});
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

it('코치 명단이 여러 달 시트의 등록 개월을 합산해 싣는다(시간표가 비워진 지난 등록 포함)', async () => {
    const headers = ['번호', '이름', '주횟수', '요일 및 시간', '특이사항', '신규/재등록', '시작날짜', '종료날짜', '결제금액', '결제일', '결제유무', '결제방식', '홀딩 사용여부'];
    const row = (name, schedule, type, start, end, holding) => ['', name, '2', schedule, '', type, start, end, '', '', 'O', '', holding];
    const rows = {
        '등록생 목록(26년9월)': [[], headers, row('오래', '', '신규', '260928', '261126', 'X(0/2)')],
        '등록생 목록(26년11월)': [[], headers, row('오래', '화1목1', '재등록', '261201', '261224', 'X'), row('처음', '화1목1', '신규', '261201', '261224', 'X')],
    };
    vi.stubGlobal('fetch', vi.fn(async (url, options) => {
        const response = data => ({ status: 200, json: async () => data });
        if (String(url).endsWith('/info')) return response({ success: true, sheets: Object.keys(rows) });
        return response({ success: true, valueRanges: JSON.parse(options.body).ranges.map(range => ({ range, values: rows[range.split('!')[0]] })) });
    }));
    const { getAllStudentsFromAllSheets } = await import('../services/googleSheetsService');
    const students = await getAllStudentsFromAllSheets();
    expect(Object.fromEntries(students.map(student => [student['이름'], student._registeredMonths]))).toEqual({ 오래: 3, 처음: 1 });
});
