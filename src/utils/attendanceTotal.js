// 내 정보 '누적 출석' = 실제 운동 기록이 남은 날의 수(훈련일지를 쓴 날 ∪ 자율운동 출석).
// 티어의 활동일(tiers.js computeActiveScore)과 같은 기준이며, 예정 수업일은 출석으로 세지 않는다.
// 시간표로 거꾸로 세지 않는 이유: 등록이 끝나면 시트의 요일·시간이 지워지고 없는 월 시트도 있어
// 지난 수업을 복원할 수 없다(2026-12-28 확인).

export function koreanDate(now = new Date()) {
    return new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Seoul' }).format(now);
}

export function shiftDate(date, days) {
    const value = new Date(`${date}T00:00:00Z`);
    value.setUTCDate(value.getUTCDate() + days);
    return value.toISOString().slice(0, 10);
}

/** 여러 출처의 날짜를 하루 1회로 합친다. 형식이 틀린 값과 오늘 이후 날짜는 세지 않는다. */
export function summarizeAttendance(dates, today = koreanDate()) {
    const days = [...new Set(dates)]
        .filter(date => /^\d{4}-\d{2}-\d{2}$/.test(date || '') && date <= today)
        .sort();
    return { count: days.length, since: days[0] || null };
}
