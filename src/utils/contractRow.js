// 재등록 계약서와 같은 등록이 이미 시트에 있는지 찾는다 (2027-01-02).
// 시트 저장 뒤 응답이나 동의 표시만 실패하거나 같은 계약서를 두 번 보내면, 다시 쓰지 않고 동의만 끝내기 위해서다.
import { SPLIT_ROW_NAME } from './splitPayment';

const text = value => String(value ?? '').normalize('NFC').trim();
const plain = value => text(value).replace(/,/g, '').replace(/^(\d+)\.0+$/, '$1');

/**
 * @param {any[][]} rows 시트 A:R 전체(1·2행은 헤더)
 * @param {object} data 계약서의 registrationData
 * @returns {{same: boolean} | null} 이름·`재등록`·시작날짜가 같은 행(서버 중복 검사와 같은 기준). 없으면 null
 */
export function findContractRow(rows, data) {
    const index = rows.findIndex((row, i) => i >= 2 && text(row?.[1]) === text(data.이름)
        && text(row[5]) === '재등록' && text(row[6]) === text(data.시작날짜));
    if (index < 0) return null;
    const row = rows[index];
    // 수강생에게는 이어지는 결제 줄의 금액·방식이 가려져 오므로 줄 수만 비교할 수 있다.
    let splitLines = 0;
    while (text(rows[index + 1 + splitLines]?.[1]) === SPLIT_ROW_NAME) splitLines++;
    const expected = [[2, data.주횟수], [3, data['요일 및 시간']], [7, data.종료날짜], [8, data.결제금액], [12, data['홀딩 사용여부']]];
    // 미결제로 보낸 계약은 그 사이 코치가 결제 확인을 했을 수 있어 결제 칸을 비교하지 않는다.
    if (data.결제유무 === 'O') expected.push([9, data.결제일], [10, 'O'], [11, data.결제방식]);
    return {
        same: splitLines === (data.분할결제 || []).length
            && expected.every(([column, value]) => plain(row[column]) === plain(value)),
    };
}
