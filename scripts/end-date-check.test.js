import { describe, expect, it } from 'vitest';
import { checkEndDates, registrationsFromSheet } from './end-date-check';

const HEADERS = ['번호', '이름', '주횟수', '요일 및 시간', '특이사항', '신규/재등록', '시작날짜', '종료날짜',
    '결제금액', '결제일', '결제유무', '결제방식', '홀딩 사용여부', '홀딩 시작일', '홀딩 종료일'];
const row = (name, schedule, notes, start, end, holding = 'X', holdStart = '', holdEnd = '') =>
    ['1', name, '2', schedule, notes, '재등록', start, end, '', '', '', '', holding, holdStart, holdEnd];
const check = (rows, extra = {}) => checkEndDates(registrationsFromSheet('등록생 목록(26년12월)', [[], HEADERS, ...rows]), { today: '2026-12-20', ...extra });

describe('종료일이 틀렸을 수 있는 수강생 찾기', () => {
    it('결석이 있는데 늘지 않은 종료일을 찾고, 맞게 늘어난 것은 넘긴다', () => {
        const { short, other } = check([
            row('가상A', '화4목4', '26.12.10 결석', '261201', '261224'),
            row('가상B', '화4목4', '26.12.10 결석', '261201', '261229'),
            row('가상C', '화4목4', '', '261201', '261224'),
        ]);
        expect(short.map(r => [r.name, r.rowNumber, r.stored, r.expected])).toEqual([['가상A', 3, '2026-12-24', '2026-12-29']]);
        expect(other).toEqual([]);
    });

    it('다음 등록과 겹치는 날짜, 다음 등록의 결석까지 본다', () => {
        const { overlap, short } = check([
            row('가상A', '화4목4', '26.12.10 결석', '261201', '261229'),
            row('가상A', '화4목4', '27.1.12 결석', '261229', '270121'),
        ]);
        expect(overlap.map(r => [r.stored, r.nextStart, r.nextRow])).toEqual([['2026-12-29', '2026-12-29', 4]]);
        expect(short.map(r => [r.rowNumber, r.expected])).toEqual([[4, '2027-01-26']]);
    });

    it('홀딩(앱 기록과 시트를 겹쳐 세지 않음)·코치 휴일·휴일 보강을 반영한다', () => {
        const holding = { studentName: '가상A', status: 'active', startDate: '2026-12-08', endDate: '2026-12-10' };
        const result = check([row('가상A', '화4목4', '', '261201', '270105', 'O', '261208', '261210')], {
            holdings: [holding, { ...holding, startDate: '2026-12-15', endDate: '2026-12-15', status: 'cancelled' }],
            holidays: [{ date: '2026-12-17' }, { date: '2026-12-22' }],
            makeups: [{ studentName: '가상A', status: 'completed', originalClass: { date: '2026-12-22' } }],
        });
        expect(result).toEqual({ short: [], overlap: [], other: [] });
    });

    it('시간표가 지워진 이전 행과 오래전에 끝난 등록은 보지 않는다', () => {
        expect(check([
            row('가상A', '', '26.12.10 결석', '261201', '261224'),
            row('가상B', '화4목4', '26.6.11 결석', '260602', '260625'),
        ])).toEqual({ short: [], overlap: [], other: [] });
    });
});
