import { parseHoldingStatus } from '../services/googleSheetsService';
import { PRICING } from '../data/mockData';

// 재등록 창에서 고를 수 있는 개월 수
export const REGISTRATION_MONTH_OPTIONS = ['1', '2', '3'];

/**
 * 직전 등록의 개월 수. 시트에는 개월 칸이 따로 없고 M열 홀딩 사용여부의 분모가 개월 수다
 * (`X`/`O` = 1개월, `O(1/3)` = 3개월).
 * parseHoldingStatus는 모르는 값도 1개월로 돌려주므로, 빈칸·`환불` 등은 여기서 먼저 null로 걸러
 * 여러 달 등록이 조용히 1개월이 되지 않게 한다.
 * @returns {number|null}
 */
export const previousRegistrationMonths = (holdingStatus) => {
    const status = String(holdingStatus ?? '').trim();
    if (!/^[XO](\s*\(\d+\/[1-9]\d*\))?$/i.test(status)) return null;
    return parseHoldingStatus(status).months;
};

/** 선택한 개월 수에 맞는 M열 값 (새 등록이라 사용 횟수는 0) */
export const unusedHoldingStatus = (months) => (Number(months) > 1 ? `X(0/${Number(months)})` : 'X');

/** 재등록 창의 개월 수 선택값. 모르면 빈 값이라 코치가 직접 골라야 한다. */
export const renewalMonthsFields = (months) => {
    const selected = REGISTRATION_MONTH_OPTIONS.includes(String(months)) ? String(months) : '';
    return { 등록개월수: selected, '홀딩 사용여부': unusedHoldingStatus(selected) };
};

/**
 * 신규가 처음 재등록할 때의 결제금액(시트 단위: 만원) = 기본 수강료 × 개월 수. 직전 금액에는 입학비가 들어 있어 쓰지 않는다.
 * 요금표에 없는 주횟수이거나 개월 수를 모르면 null — 화면의 금액을 그대로 둔다.
 */
export const firstRenewalAmount = (weeklyFrequency, months) => {
    const pricing = PRICING.find(p => p.frequency === Number(weeklyFrequency));
    return pricing && Number(months) > 0 ? String((pricing.baseCost / 10000) * Number(months)) : null;
};
