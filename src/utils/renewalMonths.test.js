import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { previousRegistrationMonths, renewalMonthsFields, unusedHoldingStatus } from './renewalMonths';

describe('재등록 때 직전 등록 개월 수 불러오기', () => {
    it.each([
        ['X', 1], ['O', 1], ['X(0/2)', 2], ['O(1/3)', 3], ['O(3/3)', 3], ['x (0/3)', 3],
    ])('%s → %i개월', (status, months) => {
        expect(previousRegistrationMonths(status)).toBe(months);
    });

    it.each(['', undefined, null, '환불', '3', 'X(0/0)'])('알 수 없는 값(%s)은 1개월로 추정하지 않는다', (status) => {
        expect(previousRegistrationMonths(status)).toBeNull();
    });

    it('불러온 개월 수로 새 등록의 홀딩 횟수를 0회 사용으로 채운다', () => {
        expect(renewalMonthsFields(3)).toEqual({ 등록개월수: '3', '홀딩 사용여부': 'X(0/3)' });
        expect(renewalMonthsFields(1)).toEqual({ 등록개월수: '1', '홀딩 사용여부': 'X' });
        expect(unusedHoldingStatus('2')).toBe('X(0/2)');
    });

    it('모르거나 선택지에 없는 개월 수는 비워 둬 코치가 고르게 한다', () => {
        expect(renewalMonthsFields(null).등록개월수).toBe('');
        expect(renewalMonthsFields(6).등록개월수).toBe('');
    });
});

// 이 저장소엔 jsdom이 없어 등록 창의 연결은 소스로 확인한다.
describe('StudentRegistrationModal 연결', () => {
    const src = readFileSync(new URL('../components/StudentRegistrationModal.jsx', import.meta.url), 'utf8');
    const search = src.slice(src.indexOf('const handleSearchStudent'), src.indexOf('const handleSubmit'));

    it('검색하면 직전 개월 수를 채운다', () => {
        expect(search).toContain('...renewalMonthsFields(prevMonths)');
    });

    it('즉시 등록·계약 전송 모두 개월 수를 확인한다', () => {
        expect(src.match(/if \(!confirmMonthsSelected\(\)\) return;/g)).toHaveLength(2);
    });

    it('신규 탭으로 바꾸면 화면에 안 보이는 개월 수를 1개월로 되돌린다', () => {
        expect(src).toMatch(/type === 'new' \? 1 : renewPrevMonths/);
    });
});
