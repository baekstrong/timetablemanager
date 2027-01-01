// 분할결제(카드 두 장, 카드+제로페이 등)의 시트 형식 (2027-01-01 사용자 요청).
// 코치가 손으로 적던 모양 그대로: 첫 결제는 등록 행에, 나머지 결제는 바로 아래 줄에
// 이름 칸 `""`(위와 같음) + 결제금액·결제일·결제유무·결제방식(I~L)만 적는다.
// 시트 오른쪽 집계가 결제방식별로 I열을 더하므로 금액을 한 칸에 합쳐 적으면 안 된다.
// 이름 칸을 비우면 다음 등록이 B열 기준으로 '마지막 줄'을 찾다가 그 줄을 덮어쓴다.
export const SPLIT_ROW_NAME = '""';
export const SPLIT_METHOD = '분할결제';
export const PAYMENT_METHODS = ['카드', '계좌', '제로페이', '네이버'];
export const MAX_SPLIT_LINES = 4;

const text = value => String(value ?? '').trim();
const toAmount = value => {
    const raw = text(value).replace(/,/g, '');
    return /^\d+(\.\d+)?$/.test(raw) ? Number(raw) : null;
};
const round = value => Math.round(value * 10000) / 10000;

/** 마지막 줄에 자동으로 들어갈 나머지 금액. 아직 계산할 수 없으면 null */
export function splitRemainder(total, lines) {
    const amounts = [toAmount(total), ...lines.slice(0, -1).map(line => toAmount(line.금액))];
    if (amounts.some(amount => amount === null)) return null;
    return round(amounts[0] - amounts.slice(1).reduce((sum, amount) => sum + amount, 0));
}

/**
 * 등록 창의 입력 → 시트에 적을 결제 값. 분할이 아니면 입력 그대로다.
 * @returns {{결제금액, 결제방식, 분할결제: Array<{금액:string, 방식:string}>} | {error: string}}
 */
export function resolvePayment(form, lines) {
    if (form.결제방식 !== SPLIT_METHOD) return { 결제금액: form.결제금액, 결제방식: form.결제방식, 분할결제: [] };
    if (!toAmount(form.결제금액)) return { error: '결제금액에 전체 금액을 숫자로 입력해주세요.' };
    if (form.결제유무 !== 'O' || !form.결제일) return { error: '분할결제는 결제를 마친 뒤에 적는 기록입니다.\n결제유무를 O로 고르고 결제일을 입력해주세요.' };
    if (lines.some(line => !line.방식)) return { error: '나눠서 낸 결제방식을 모두 골라주세요.' };
    const remainder = splitRemainder(form.결제금액, lines);
    if (remainder === null || lines.slice(0, -1).some(line => !toAmount(line.금액))) return { error: '나눠서 낸 금액을 모두 숫자로 입력해주세요.' };
    if (remainder <= 0) return { error: '나눠서 낸 금액이 전체 결제금액보다 작아야 합니다.' };
    const paid = lines.map((line, i) => ({
        금액: String(i === lines.length - 1 ? remainder : toAmount(line.금액)), 방식: line.방식,
    }));
    return { 결제금액: paid[0].금액, 결제방식: paid[0].방식, 분할결제: paid.slice(1) };
}

/** 등록 행 아래에 이어 적을 줄들(A:R). 분할이 아니면 빈 배열 */
export const splitPaymentRows = ({ 분할결제, 결제일, 결제유무 }) => (분할결제 || []).map(({ 금액, 방식 }) => [
    '', SPLIT_ROW_NAME, '', '', '', '', '', '', 금액, 결제일, 결제유무, 방식, '', '', '', '', '', '',
]);

/** 읽은 시트 줄이 바로 위 등록의 분할결제 줄인지. 2026년 8·9월까지는 이름 칸을 비워 적었다. */
export function isSplitPaymentRow(row) {
    const name = text(row['이름']);
    if (name === SPLIT_ROW_NAME) return true;
    return !name && text(row['결제방식']) !== '' && toAmount(row['결제금액']) !== null
        && !text(row['신규/재등록']) && !text(row['시작날짜']) && !text(row['요일 및 시간']);
}

/** 등록 한 건의 전체 결제금액(시트 값 모양 그대로). 분할결제면 아래 줄까지 더한다. */
export function totalPayment(student) {
    const own = student?.['결제금액'] || student?.['결제\n금액'] || '';
    const extra = student?._splitPayments || [];
    if (!extra.length) return own;
    return String(round([own, ...extra.map(line => line.금액)].reduce((sum, value) => sum + (toAmount(value) || 0), 0)));
}

/** 계약서에 보여줄 금액·방식. 예: 31만원 / 카드 20만원 + 제로페이 11만원 */
export function contractPaymentText(data) {
    const extra = data.분할결제 || [];
    if (!extra.length) return { amount: data.결제금액 ? `${data.결제금액}만원` : '-', method: data.결제방식 || '-' };
    return {
        amount: `${totalPayment({ 결제금액: data.결제금액, _splitPayments: extra })}만원`,
        method: [{ 금액: data.결제금액, 방식: data.결제방식 }, ...extra].map(line => `${line.방식} ${line.금액}만원`).join(' + '),
    };
}
