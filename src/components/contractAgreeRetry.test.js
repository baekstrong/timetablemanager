// 시트 등록은 됐는데 동의가 끝나지 않은 계약서를 다시 누르면, 등록을 늘리지 않고 동의만 끝나야 한다 (2027-01-02)
// 가짜 시트 앞에 실제 서버 검사(_sheetOwnership)를 그대로 세운다.
import React from 'react';
import { createRequire } from 'node:module';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ states: [], cursor: 0, effects: [], contracts: [], failAgree: 0 }));
vi.mock('react', async original => ({
    ...await original(),
    useState: initial => {
        const index = h.cursor++;
        if (!(index in h.states)) h.states[index] = initial;
        return [h.states[index], next => { h.states[index] = next; }];
    },
    useEffect: effect => { h.effects.push(effect); },
}));
const pending = () => h.contracts.find(contract => contract.status === 'pending');
vi.mock('../services/firebaseService', () => ({
    getPendingContractForStudent: async () => pending() || null,
    agreeToContract: async id => {
        if (h.failAgree-- > 0) throw new Error('동의 표시 저장 실패');
        h.contracts.find(contract => contract.id === id).status = 'agreed';
    },
}));
import ContractView from './ContractView';
const ownership = createRequire(import.meta.url)('../../netlify/functions/_sheetOwnership.js');

const SHEET = '등록생 목록(27년1월)';
const contract = {
    이름: '김기안', 주횟수: '2', '요일 및 시간': '화4목4', 특이사항: '', 시작날짜: '270105', 종료날짜: '270128', 결제금액: '31',
    결제일: '', 결제유무: 'X', 결제방식: '', '홀딩 사용여부': 'X', 핸드폰: '010-0000-0000', 성별: '남', 직업: '',
};
const split = { ...contract, 결제금액: '20', 결제일: '270102', 결제유무: 'O', 결제방식: '카드', 분할결제: [{ 금액: '11', 방식: '제로페이' }] };
const send = (...data) => { h.contracts = data.map((registrationData, i) => ({ id: `c${i}`, status: 'pending', targetSheet: SHEET, registrationData })); };
const statuses = () => h.contracts.map(({ status }) => status);

let sheet, dropResponse, asCoach;
const mine = () => sheet.filter(row => ['김기안', '""'].includes(row[1])).length;
const respond = (body, status = 200) => ({ status, ok: status < 400, json: async () => body });
const fakeServer = async (url, options) => {
    const path = url.split('?')[0].split('/').pop();
    if (path === 'read') return respond({ success: true, values: asCoach ? sheet : ownership.redactForStudent(`'${SHEET}'!A1:R99`, sheet, '김기안') });
    if (path !== 'write') return respond({ success: true });
    const { range, values } = JSON.parse(options.body);
    const denied = asCoach ? null : await ownership.checkStudentWrite({ kind: 'values', items: [{ range, values }] }, '김기안',
        async ranges => ranges.map(r => sheet[Number(r.match(/A(\d+):/)[1]) - 1] || []),
        async () => pending() ? ownership.contractRows(pending().registrationData) : null,
        async (_, row) => sheet.some(r => r[1] === row[1] && r[5] === '재등록' && r[6] === row[6]));
    if (denied) return respond({ success: false, error: denied }, 403);
    const first = Number(range.match(/!A(\d+)/)[1]) - 1;
    values.forEach((row, i) => { sheet[first + i] = row.map(String); });
    if (dropResponse) { dropResponse = false; throw new TypeError('Failed to fetch'); }
    return respond({ success: true });
};

const elements = node => Array.isArray(node) ? node.flatMap(elements)
    : React.isValidElement(node) ? [node, ...elements(node.props.children)] : [];
const openAndAgree = async () => {
    const draw = () => { h.cursor = 0; h.effects = []; return ContractView({ user: { username: '김기안' }, onBack: () => {} }); };
    h.states = [];
    draw(); h.effects[0](); await new Promise(resolve => setTimeout(resolve));
    elements(draw()).find(node => node.props.type === 'checkbox').props.onChange({ target: { checked: true } });
    await elements(draw()).find(node => node.props.className === 'contract-agree-btn').props.onClick();
    expect(elements(draw()).some(node => node.props.children === '처리 중...')).toBe(false); // 버튼이 잠긴 채 남지 않는다
    return alert.mock.calls.at(-1)[0];
};

beforeEach(() => {
    sheet = [[], ['번호', '이름'], ['1', '수강생01', '2', '월1수1', '', '재등록', '270105']];
    dropResponse = false; asCoach = false; h.failAgree = 0;
    vi.stubGlobal('React', React); vi.stubGlobal('alert', vi.fn()); vi.stubGlobal('fetch', vi.fn(fakeServer));
    vi.spyOn(console, 'error').mockImplementation(() => {}); vi.spyOn(console, 'log').mockImplementation(() => {});
});
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

it.each([['한 번에 결제', contract, 1], ['분할결제', split, 2]])('%s: 보통은 등록과 동의가 한 번에 끝난다', async (_, data, lines) => {
    send(data);
    expect(await openAndAgree()).toContain('등록이 완료');
    expect([mine(), statuses()]).toEqual([lines, ['agreed']]);
});

it.each([['한 번에 결제', contract, 1], ['분할결제', split, 2]])('%s: 등록은 됐는데 응답이 끊기면 다시 눌러 동의를 끝낸다', async (_, data, lines) => {
    send(data); dropResponse = true;
    await openAndAgree();
    expect([mine(), statuses()]).toEqual([lines, ['pending']]);
    expect(await openAndAgree()).toContain('등록이 완료');
    expect([mine(), statuses()]).toEqual([lines, ['agreed']]);
});

it.each([['수강생이', false], ['코치가 수강생 화면으로', true]])('동의 표시만 실패한 뒤 %s 다시 눌러도 등록은 한 건이다', async (_, coach) => {
    send(contract); h.failAgree = 1; asCoach = coach;
    await openAndAgree();
    expect(await openAndAgree()).toContain('등록이 완료');
    expect([mine(), statuses()]).toEqual([1, ['agreed']]);
});

it('그 사이 코치가 결제 확인을 했어도 동의를 끝낸다', async () => {
    send(contract); h.failAgree = 1;
    await openAndAgree();
    Object.assign(sheet[3], { 9: '270103', 10: 'O', 11: '카드' });
    await openAndAgree();
    expect([mine(), statuses()]).toEqual([1, ['agreed']]);
});

it('같은 계약서를 두 번 보냈으면 둘 다 동의되고 등록은 한 건이다', async () => {
    send(split, split);
    await openAndAgree(); await openAndAgree();
    expect([mine(), statuses()]).toEqual([2, ['agreed', 'agreed']]);
});

it.each([
    ['개월 수가 다름', { ...contract, 종료날짜: '270325', 결제금액: '93', '홀딩 사용여부': 'X(0/3)' }],
    ['나눠 낸 줄 수가 다름', { ...contract, 분할결제: [{ 금액: '11', 방식: '카드' }] }],
])('이미 있는 등록과 %s: 쓰지도 동의하지도 않고 코치에게 묻게 한다', async (_, other) => {
    send(contract, other);
    await openAndAgree();
    expect(await openAndAgree()).toContain('코치에게 문의');
    expect([mine(), statuses()]).toEqual([1, ['agreed', 'pending']]);
});
