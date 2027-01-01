import { describe, it, expect, vi } from 'vitest';
import { createRequire } from 'node:module';
const { checkStudentWrite, parseRowRange, contractRow, contractRows } = createRequire(import.meta.url)('./_sheetOwnership.js');

const SHEET = '등록생 목록(26년11월)';
// 5행 = 김기안, 6행 = 홍길동, 7행 = 빈 행, 8행 = 이름만 빈 행(다른 칸에 값)
const ROWS = { 5: ['1', '김기안'], 6: ['2', '홍길동'], 7: [], 8: ['3', '', '2'] };
const readNames = vi.fn(async ranges => ranges.map(r => ROWS[Number(r.match(/R(\d+)$/)[1])] ?? []));
const CONTRACT = { 이름: '김기안', 주횟수: '2', '요일 및 시간': '월1수1', 특이사항: '', 시작날짜: '261201', 종료날짜: '261224',
    결제금액: '31', 결제일: '', 결제유무: 'X', 결제방식: '', '홀딩 사용여부': 'X', 핸드폰: '010-0000-0000', 성별: '남', 직업: '' };
const expected = async sheet => (sheet === SHEET ? contractRows(CONTRACT) : null);
const notYet = async () => false;
const agreedRow = (patch = {}) => { const row = contractRow({ ...CONTRACT, ...patch }); row[0] = '42'; return row; };
const values = items => ({ kind: 'values', items });

describe('수강생 시트 쓰기는 본인 행만', () => {
    it.each([
        ['홀딩: 본인 행 M/N/O/H', [{ range: `${SHEET}!M5`, values: [['O(1/3)']] }, { range: `${SHEET}!N5:O5`, values: [['261105', '261106']] }, { range: `${SHEET}!H5`, values: [[261210]] }]],
        ['홀딩 취소: 빈칸으로', [{ range: `${SHEET}!N5`, values: [['']] }, { range: `${SHEET}!M5`, values: [['X']] }]],
        ['메모', [{ range: `${SHEET}!E5`, values: [['26.2.10 결석']] }]],
        ['시간표 변경: D/G', [{ range: `${SHEET}!D5`, values: [['화4목4']] }, { range: `${SHEET}!G5`, values: [['261110']] }]],
        ['이름 앞뒤 공백', [{ range: `${SHEET}!H5`, values: [['261210']] }]],
    ])('%s → 허용', async (_label, items) => {
        expect(await checkStudentWrite(values(items), ' 김기안 ', readNames)).toBeNull();
    });

    it('재등록 계약: 빈 행에 계약서와 같은 A:R 한 줄 → 허용', async () => {
        expect(await checkStudentWrite(values([{ range: `${SHEET}!A7:R7`, values: [agreedRow()] }]), '김기안', readNames, expected, notYet)).toBeNull();
    });

    it('재등록 계약: 이미 같은 재등록 행이 있으면(재전송) 거부', async () => {
        expect(await checkStudentWrite(values([{ range: `${SHEET}!A7:R7`, values: [agreedRow()] }]), '김기안', readNames, expected, async () => true)).toMatch('이미');
    });

    it.each([
        ['H에 수식 아닌 이상한 값', 'H5', '1+1'],
        ['M에 임의 문자', 'M5', 'IMPORTXML'],
        ['D에 수식', 'D5', '=A1'],
        ['E에 + 시작', 'E5', '+SUM(1)'],
        ['E에 공백 뒤 =', 'E5', '  =1'],
    ])('열 형식 위반: %s → 거부', async (_label, cell, v) => {
        expect(await checkStudentWrite(values([{ range: `${SHEET}!${cell}`, values: [[v]] }]), '김기안', readNames)).toEqual(expect.any(String));
    });

    it.each([
        ['결제유무를 O로 바꿈', agreedRow({ 결제유무: 'O' }), 7, SHEET],
        ['계약서 없는 탭', agreedRow(), 7, '등록생 목록(26년10월)'],
        ['이름만 빈 행(다른 칸 값 있음)', agreedRow(), 8, SHEET],
    ])('재등록 계약 위조: %s → 거부', async (_label, row, r, sheet) => {
        expect(await checkStudentWrite(values([{ range: `${sheet}!A${r}:R${r}`, values: [row] }]), '김기안', readNames, expected, notYet)).toEqual(expect.any(String));
    });

    describe('분할결제 계약', () => {
        const SPLIT = { ...CONTRACT, 결제금액: '20', 결제일: '261130', 결제유무: 'O', 결제방식: '카드', 분할결제: [{ 금액: '11', 방식: '제로페이' }] };
        const rows = () => { const list = contractRows(SPLIT); list[0][0] = '42'; return list; };
        const read = async ranges => ranges.map(r => (/A(7|9):/.test(r) ? ROWS[7] : /A10:/.test(r) ? [] : ROWS[8]));
        const check = (sheetRows, range, readRows = read, exists = notYet) => checkStudentWrite(
            values([{ range: `${SHEET}!${range}`, values: sheetRows }]), '김기안', readRows, async () => contractRows(SPLIT), exists);

        it('계약서와 같은 두 줄 → 허용', async () => {
            expect(await check(rows(), 'A9:R10')).toBeNull();
        });
        it('둘째 줄을 빼거나 값을 바꾸면 거부', async () => {
            expect(await check([rows()[0]], 'A9:R9')).toMatch('계약서');
            const changed = rows(); changed[1][8] = '1';
            expect(await check(changed, 'A9:R10')).toMatch('계약서');
            const formula = rows(); formula[1][4] = '=A1';
            expect(await check(formula, 'A9:R10')).toMatch('수식');
            expect(await check(rows(), 'A9:R11')).toMatch('형식');
        });
        it('둘째 줄 자리에 다른 값이 있거나 이미 등록됐으면 거부', async () => {
            expect(await check(rows(), 'A7:R8')).toMatch('다른 사람');
            expect(await check(rows(), 'A9:R10', read, async () => true)).toMatch('이미');
        });
        it('한 줄 계약서로 줄을 더 쓸 수 없다', async () => {
            const extra = [agreedRow(), rows()[1]];
            expect(await checkStudentWrite(values([{ range: `${SHEET}!A9:R10`, values: extra }]), '김기안', read, expected, notYet)).toMatch('계약서');
        });
    });

    it('수식·등록생 목록 밖 탭 → 거부', async () => {
        expect(await checkStudentWrite(values([{ range: `${SHEET}!E5`, values: [['=IMPORTRANGE("x","A1")']] }]), '김기안', readNames)).toMatch('수식');
        expect(await checkStudentWrite(values([{ range: `${SHEET}!E5`, values: [['-A1']] }]), '김기안', readNames)).toMatch('수식');
        expect(await checkStudentWrite(values([{ range: '집계!H5', values: [['1']] }]), '김기안', readNames)).toMatch('탭');
    });

    it.each([
        ['남의 행', [{ range: `${SHEET}!H6`, values: [['261231']] }]],
        ['본인 행 결제유무(K)', [{ range: `${SHEET}!K5`, values: [['O']] }]],
        ['본인 행 이름(B)', [{ range: `${SHEET}!B5`, values: [['홍길동']] }]],
        ['본인 행 연락처까지(A:R)', [{ range: `${SHEET}!A5:R5`, values: [Array(18).fill('')] }]],
        ['빈 행에 남의 이름', [{ range: `${SHEET}!A7:R7`, values: [['1', '홍길동']] }]],
        ['빈 행 일부 칸', [{ range: `${SHEET}!H7`, values: [['261231']] }]],
        ['여러 행 범위', [{ range: `${SHEET}!H5:H6`, values: [['1'], ['2']] }]],
        ['열 전체', [{ range: `${SHEET}!A:R`, values: [] }]],
        ['헤더 행', [{ range: `${SHEET}!H2`, values: [['x']] }]],
        ['본인 행과 남의 행 섞임', [{ range: `${SHEET}!H5`, values: [['1']] }, { range: `${SHEET}!H6`, values: [['1']] }]],
    ])('%s → 거부', async (_label, items) => {
        expect(await checkStudentWrite(values(items), '김기안', readNames)).toEqual(expect.any(String));
    });

    it('색칠: 본인 행은 어느 열이든, 남의 행은 거부', async () => {
        expect(await checkStudentWrite({ kind: 'format', sheetName: SHEET, items: [{ range: 'J5' }, { range: 'K5' }] }, '김기안', readNames)).toBeNull();
        expect(await checkStudentWrite({ kind: 'format', sheetName: SHEET, items: [{ range: 'H6' }] }, '김기안', readNames)).toEqual(expect.any(String));
    });

    it('이름 확인은 한 번에 모아 읽는다', async () => {
        readNames.mockClear();
        await checkStudentWrite(values([{ range: `${SHEET}!M5`, values: [['O']] }, { range: `${SHEET}!H5`, values: [['1']] }]), '김기안', readNames);
        expect(readNames).toHaveBeenCalledTimes(1);
        expect(readNames.mock.calls[0][0]).toEqual([`'${SHEET}'!A5:R5`]);
    });

    it('따옴표 시트 이름도 읽는다', () => {
        expect(parseRowRange("'A''s'!H12")).toEqual({ sheet: "A's", row: 12, c1: 7, c2: 7 });
    });
});

describe('수강생 읽기: 남의 행 민감 칸 가리기', () => {
    const { redactForStudent } = createRequire(import.meta.url)('./_sheetOwnership.js');
    const header = ['번호', '이름', '주횟수', '요일 및 시간', '특이사항', '신규/재등록', '시작날짜', '종료날짜', '결제금액', '결제일', '결제유무', '결제방식', '홀딩 사용여부', '홀딩 시작일', '홀딩 종료일', '핸드폰', '성별', '직업'];
    const other = ['2', '홍길동', '2', '월1수1', '허리 디스크 주의 26.2.10 결석 [정지:2/월1수1/260101] [계약변경이력:abc]', '재등록', '260101', '260130', '31', '260101', 'X', '카드', 'X', '', '', '010-1111-2222', '남', '회사원'];
    const mine = ['3', '김기안', '2', '화4목4', '메모', '신규', '260101', '260130', '31', '260101', 'O', '카드', 'X', '', '', '010-3333-4444', '남', '학생'];

    it('A:R: 남의 행은 결제·연락처·직업을 비우고 메모는 계산용 태그·결석 날짜만, 내 행·헤더는 그대로', () => {
        const out = redactForStudent(`'${SHEET}'!A1:R4`, [['병합 헤더'], header, other, mine], '김기안');
        expect(out[0]).toEqual(['병합 헤더']);
        expect(out[1]).toEqual(header);
        expect(out[3]).toEqual(mine);
        expect(out[2]).toEqual(['2', '홍길동', '2', '월1수1', '26.2.10 결석 [정지:2/월1수1/260101] [계약변경이력:abc]', '재등록', '260101', '260130', '', '', '', '', 'X', '', '', '', '남', '']);
    });

    it('B:H 범위도 열 위치를 맞춰 가린다', () => {
        const out = redactForStudent(`'${SHEET}'!B1:H3`, [[], header.slice(1, 8), other.slice(1, 8)], '김기안');
        expect(out[2][3]).toBe('26.2.10 결석 [정지:2/월1수1/260101] [계약변경이력:abc]');
        expect(out[2][0]).toBe('홍길동');
    });

    it('이름 열이 없는 범위·등록생 목록 밖 탭', () => {
        expect(redactForStudent(`'${SHEET}'!I3:L3`, [['31', '260101', 'X', '카드']], '김기안')).toEqual([['', '', '', '']]);
        expect(redactForStudent("'집계'!T2:AF3", [['1']], '김기안')).toEqual([]);
    });
});
