import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { firstRenewalAmount, previousRegistrationMonths, renewalMonthsFields, unusedHoldingStatus } from './renewalMonths';
import { stripContractChange } from './contractChange';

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

describe('신규의 첫 재등록 금액', () => {
    it.each([['2', '1', '31'], ['3', '1', '39'], [4, 1, '45'], ['2', '3', '93']])('주%s회 %s개월 → %s만원', (freq, months, amount) => {
        expect(firstRenewalAmount(freq, months)).toBe(amount);
    });
    it('요금표에 없는 주횟수나 모르는 개월 수면 계산하지 않는다', () => {
        expect(firstRenewalAmount('1', '1')).toBeNull();
        expect(firstRenewalAmount('2', '')).toBeNull();
        expect(firstRenewalAmount('2', null)).toBeNull();
    });
});

// 이 저장소엔 jsdom이 없어 등록 창의 연결은 소스로 확인한다.
describe('StudentRegistrationModal 연결', () => {
    const src = readFileSync(new URL('../components/StudentRegistrationModal.jsx', import.meta.url), 'utf8');
    const search = src.slice(src.indexOf('const handleSearchStudent'), src.indexOf('const handleSubmit'));

    it('검색하면 직전 개월 수를 채운다', () => {
        expect(search).toContain('...renewalMonthsFields(prevMonths)');
    });

    it('직전이 신규일 때만 계산한 금액을 채우고, 나머지는 직전 금액을 그대로 둔다', () => {
        expect(search).toContain("=== '신규'");
        expect(search).toContain("(isFirstRenewal && firstRenewalAmount(weeklyFrequency, prevMonths)) || getStudentField(result.student, '결제금액')");
    });

    it('특이사항에서 계약변경 내부 태그만 빼고 사람이 쓴 메모는 남긴다', () => {
        expect(stripContractChange('허리 주의\n[계약변경이력:%7B%7D]')).toBe('허리 주의');
        expect(search).toContain("특이사항: stripContractChange(");
    });

    it('즉시 등록·계약 전송 모두 개월 수를 확인한다', () => {
        expect(src.match(/if \(!confirmMonthsSelected\(\)\) return;/g)).toHaveLength(2);
    });

    it('신규 탭으로 바꾸면 화면에 안 보이는 개월 수를 1개월로 되돌린다', () => {
        expect(src).toMatch(/type === 'new' \? 1 : renewPrevMonths/);
    });
});
