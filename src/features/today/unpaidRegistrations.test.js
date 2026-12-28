import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { getUnpaidStudentNames } from '../../utils/studentList';
import { buildCoachTaskGroups } from './todayModel';

beforeEach(() => {
    vi.resetModules();
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 11, 28, 14));
    vi.spyOn(console, 'log').mockImplementation(() => {});
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

// 2026-12-28 사례: 코치가 다음 달 시트에 넣은 1월 시작 재등록(K=X)이 할 일에 없었다.
it('다음 달 시트에 미리 등록한 미결제를 직전 등록이 진행 중이든 끝났든 한 번씩 띄운다', async () => {
    const headers = ['번호', '이름', '주횟수', '요일 및 시간', '특이사항', '신규/재등록', '시작날짜', '종료날짜', '결제금액', '결제일', '결제유무', '결제방식', '홀딩 사용여부'];
    const row = (name, start, end, paid) => ['', name, '2', '월4수4', '', '재등록', start, end, '31', '', paid, '카드', 'X'];
    const rows = {
        '등록생 목록(26년12월)': [[], headers, row('진행중', '261207', '261230', 'O'), row('끝남', '261123', '261216', 'O'), row('완납', '261207', '261230', 'O')],
        '등록생 목록(27년1월)': [[], headers, row('진행중', '270104', '270127', 'X'), row('끝남', '270104', '270127', 'X'), row('오랜만', '270105', '270128', 'X'), row('완납', '270104', '270127', 'O')],
    };
    vi.stubGlobal('fetch', vi.fn(async (url, options) => {
        const response = data => ({ status: 200, json: async () => data });
        if (String(url).endsWith('/info')) return response({ success: true, sheets: Object.keys(rows) });
        return response({ success: true, valueRanges: JSON.parse(options.body).ranges.map(range => ({ range, values: rows[range.split('!')[0]] })) });
    }));
    const { getAllStudentsFromAllSheets } = await import('../../services/googleSheetsService');
    const students = await getAllStudentsFromAllSheets();
    const names = getUnpaidStudentNames(students);
    expect(names.has('진행중')).toBe(false); // 지금 수강의 미결제 칩은 그대로 붙지 않는다
    const items = buildCoachTaskGroups({
        unpaidRows: students.filter(student => names.has(student['이름'])),
        upcomingUnpaidRows: students.flatMap(student => student._unpaidUpcoming || []),
    }).find(group => group.id === 'unpaid').items;
    expect(items.map(item => item.name).sort()).toEqual(['끝남', '오랜만', '진행중']);
    for (const item of items) expect(item.student).toMatchObject({ _foundSheetName: '등록생 목록(27년1월)', 결제유무: 'X' });
    expect(items.find(item => item.name === '진행중')).toMatchObject({ description: '수강 기간: 1/4 ~ 1/27', student: { _rowIndex: 0, 종료날짜: '270127' } });
});
