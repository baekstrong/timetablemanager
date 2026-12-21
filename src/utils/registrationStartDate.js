// 코치 직접 등록의 시작날짜 자동 계산.
// 기준일(신규=오늘, 재등록=직전 등록 종료일) 다음 날부터 시간표의 첫 수업일을 찾는다.
// 공휴일·코치 휴일은 수업이 없으므로 건너뛴다.
const DAY_MAP = { '월': 1, '화': 2, '수': 3, '목': 4, '금': 5 };

export const scheduleClassDays = (scheduleStr) => {
    const days = [];
    for (const ch of String(scheduleStr || '')) {
        const d = DAY_MAP[ch];
        if (d !== undefined && !days.includes(d)) days.push(d);
    }
    return days;
};

/**
 * @param {Date} fromDate 기준일 (이 날은 제외)
 * @param {string} scheduleStr '월4수4금4'
 * @param {(d: Date) => boolean} [isHoliday]
 * @returns {Date|null}
 */
export const nextClassDayAfter = (fromDate, scheduleStr, isHoliday = () => false) => {
    const classDays = scheduleClassDays(scheduleStr);
    if (!fromDate || classDays.length === 0) return null;
    const date = new Date(fromDate.getFullYear(), fromDate.getMonth(), fromDate.getDate());
    date.setDate(date.getDate() + 1);
    for (let i = 0; i < 60; i++) {
        if (classDays.includes(date.getDay()) && !isHoliday(date)) return new Date(date);
        date.setDate(date.getDate() + 1);
    }
    return null;
};
