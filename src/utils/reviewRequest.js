// 코치 '오늘 마지막 수업'에 리뷰 부탁을 띄우는 기준 (2026-12-24 사용자 결정)
export const REVIEW_MIN_MONTHS = 3;

/**
 * 오늘까지 시작한 등록의 개월 수 합계. 쉬었다 돌아와도 실제 등록한 개월만 센다.
 * - 계약변경 행은 이전 등록을 이어 쓰는 행이라 세지 않는다.
 * - 같은 등록이 두 시트에 중복돼 있으면(시작날짜 동일) 한 번만 센다.
 * @param {Array<{type: string, start: Date|null, months: number}>} registrations
 */
export const sumRegisteredMonths = (registrations, today = new Date()) => {
    const monthsByStart = new Map();
    for (const { type, start, months } of registrations) {
        if (!start || start > today || String(type || '').trim() === '계약변경') continue;
        const key = start.toDateString();
        monthsByStart.set(key, Math.max(monthsByStart.get(key) || 0, months));
    }
    return [...monthsByStart.values()].reduce((sum, months) => sum + months, 0);
};
