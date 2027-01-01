import { describe, expect, it } from 'vitest';
import { contractPaymentText, resolvePayment, splitPaymentRows, splitRemainder, totalPayment } from './splitPayment';
import { parseStudentData } from '../services/googleSheetsService';
import { getUnpaidStudentNames } from './studentList';

const form = { 결제금액: '31', 결제일: '2026-12-31', 결제유무: 'O', 결제방식: '분할결제' };
const lines = [{ 방식: '카드', 금액: '20' }, { 방식: '제로페이', 금액: '' }];

describe('분할결제 입력', () => {
    it('한 가지로 낸 결제는 입력 그대로 두고 줄을 더하지 않는다', () => {
        const payment = resolvePayment({ 결제금액: '31', 결제방식: '카드', 결제유무: '', 결제일: '' }, lines);
        expect(payment).toEqual({ 결제금액: '31', 결제방식: '카드', 분할결제: [] });
        expect(splitPaymentRows(payment)).toEqual([]);
    });
    it('마지막 줄은 나머지 금액이 되고, 아래 줄에는 이름 칸 ""와 결제 칸만 적는다', () => {
        const payment = resolvePayment(form, lines);
        expect(payment).toEqual({ 결제금액: '20', 결제방식: '카드', 분할결제: [{ 금액: '11', 방식: '제로페이' }] });
        expect(splitPaymentRows({ ...payment, 결제일: '261231', 결제유무: 'O' }))
            .toEqual([['', '""', '', '', '', '', '', '', '11', '261231', 'O', '제로페이', '', '', '', '', '', '']]);
    });
    it('카드 두 장·세 번·소수 금액도 합이 맞는다', () => {
        expect(resolvePayment(form, [{ 방식: '카드', 금액: '20' }, { 방식: '카드', 금액: '' }]).분할결제).toEqual([{ 금액: '11', 방식: '카드' }]);
        expect(splitRemainder('35.1', [{ 금액: '10.2' }, { 금액: '20' }, { 금액: '' }])).toBe(4.9);
    });
    it.each([
        ['미결제', { ...form, 결제유무: 'X' }, lines],
        ['결제일 없음', { ...form, 결제일: '' }, lines],
        ['전체 금액 없음', { ...form, 결제금액: '' }, lines],
        ['방식 안 고름', form, [{ 방식: '카드', 금액: '20' }, { 방식: '', 금액: '' }]],
        ['금액 안 적음', form, [{ 방식: '카드', 금액: '' }, { 방식: '카드', 금액: '' }]],
        ['0원', form, [{ 방식: '카드', 금액: '0' }, { 방식: '카드', 금액: '' }]],
        ['나머지가 0', form, [{ 방식: '카드', 금액: '31' }, { 방식: '카드', 금액: '' }]],
    ])('%s이면 저장하지 않는다', (_label, input, splitLines) => {
        expect(resolvePayment(input, splitLines).error).toEqual(expect.any(String));
    });
    it('계약서에는 전체 금액과 나눠 낸 방식을 함께 보여준다', () => {
        expect(contractPaymentText(resolvePayment(form, lines))).toEqual({ amount: '31만원', method: '카드 20만원 + 제로페이 11만원' });
        expect(contractPaymentText({ 결제금액: '31', 결제방식: '카드' })).toEqual({ amount: '31만원', method: '카드' });
        expect(contractPaymentText({})).toEqual({ amount: '-', method: '-' });
    });
});

describe('분할결제 줄이 있는 시트 읽기', () => {
    const headers = ['번호', '이름', '주횟수', '요일 및 시간', '특이사항', '신규/재등록', '시작날짜', '종료날짜', '결제금액', '결제일', '결제유무', '결제방식'];
    const student = (no, name, amount) => [no, name, '2', '월1수1', '', '재등록', '270104', '270127', amount, '261231', 'O', '카드'];
    const extra = (name, paid = 'O') => ['', name, '', '', '', '', '', '', '11', '261231', paid, '제로페이'];

    it.each([['""'], ['']])('이름 칸이 %j인 줄은 수강생이 아니라 위 등록의 결제로 센다', mark => {
        const parsed = parseStudentData([[], headers, student('1', '가나다', '20'), extra(mark, 'X'), student('2', '라마바', '31')]);
        expect(parsed.map(s => [s['이름'], s._rowIndex, totalPayment(s)])).toEqual([['가나다', 0, '31'], ['라마바', 2, '31']]);
        expect(getUnpaidStudentNames(parsed).size).toBe(0);
    });
    it('빈 줄 아래에 떨어져 있는 금액은 위 사람에게 붙이지 않는다', () => {
        const parsed = parseStudentData([[], headers, student('1', '가나다', '20'), [], extra('')]);
        expect(parsed.map(totalPayment)).toEqual(['20']);
    });
});
