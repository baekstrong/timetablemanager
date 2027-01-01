// 결제 확인 창이 앞사람의 결제일·방식을 들고 나와 시트에 틀린 값을 저장하던 문제 (2027-01-01)
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { describe, expect, it } from 'vitest';
import { paymentDefaults } from './todayModel';

const now = new Date(2027, 0, 1, 9);

describe('결제 확인 창 기본값', () => {
    it.each(['카드', '네이버', '제로페이', '계좌'])('시트에 적힌 결제방식 %s을 그대로 고른다', method => {
        expect(paymentDefaults({ 결제방식: ` ${method} ` }, now)).toEqual({ date: '2027-01-01', method });
    });
    it.each([undefined, '', '현금'])('결제방식이 %s이면 예전처럼 카드로 둔다', method => {
        expect(paymentDefaults({ 결제방식: method }, now).method).toBe('카드');
    });

    it('창을 열 때마다 앞사람이 고른 값을 지우고 그 사람 값으로 다시 정한다', () => {
        const source = readFileSync(new URL('./CoachHome.jsx', import.meta.url), 'utf8');
        const start = source.indexOf('const onAction = item =>');
        const end = source.indexOf('async function markReview', start);
        const state = {};
        const set = key => value => { state[key] = value; };
        const context = vm.createContext({
            paymentDefaults: student => paymentDefaults(student, now),
            setError: () => {}, setPayment: set('payment'), setPaymentDate: set('date'), setMethod: set('method'),
        });
        vm.runInContext(`${source.slice(start, end)}; globalThis.onAction = onAction;`, context);
        Object.assign(state, { date: '2026-12-20', method: '카드' }); // 앞사람 창에서 고친 값
        const student = { 이름: '예시나', 결제방식: '제로페이' };
        context.onAction({ type: 'payment', student });
        expect(state).toEqual({ payment: student, date: '2027-01-01', method: '제로페이' });
    });
});
