// 홀딩으로 실제로 쉰 수업을 '원래 수업일' 기준으로 구한다. 종료일은 원래 수업일을 하루씩 세어 정하므로,
// 보강으로 옮긴 날을 홀딩하면 옮기기 전 수업일을 건너뛰어야 1회가 연장된다(2026-12-31).
const pad = n => String(n).padStart(2, '0');
const iso = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const createdMs = item => {
    const at = item?.createdAt;
    const ms = at?.toMillis ? at.toMillis() : at?.seconds ? at.seconds * 1000 : at ? new Date(at).getTime() : NaN;
    return Number.isFinite(ms) ? ms : null;
};
// 홀딩한 뒤에 그 기간 안으로 잡은 보강은 쉬는 게 아니라 출석하는 수업이다. 시각을 모르면 홀딩이 나중이라고 본다.
const bookedAfter = (makeup, holding) => {
    const made = createdMs(makeup), held = createdMs(holding);
    return made !== null && held !== null && made > held;
};

/**
 * @param {Array} holdings - {startDate, endDate, createdAt?}
 * @param {Array} makeups - 보강(active·completed만 반영)
 * @param {number[]} classDays - 정규 수업 요일(0=일)
 * @returns {{regular: Set<string>, makeup: Set<string>}} 원래 수업일(YYYY-MM-DD). makeup = 보강으로 옮긴 뒤 홀딩한 수업
 */
export function heldSessions(holdings = [], makeups = [], classDays = []) {
    const moves = makeups.filter(m => (!m.status || ['active', 'completed'].includes(m.status))
        && m.originalClass?.date && m.makeupClass?.date);
    const movedDates = new Set(moves.map(m => m.originalClass.date));
    const result = { regular: new Set(), makeup: new Set() };
    for (const holding of holdings) {
        if (!holding?.startDate || !holding?.endDate) continue;
        const day = new Date(`${holding.startDate}T00:00:00`);
        for (let guard = 0; guard < 366 && iso(day) <= holding.endDate; guard++, day.setDate(day.getDate() + 1)) {
            // 다른 날로 옮긴 수업은 여기서 쉰 게 아니다. 옮긴 날까지 홀딩했으면 아래에서 한 번만 센다.
            if (classDays.includes(day.getDay()) && !movedDates.has(iso(day))) result.regular.add(iso(day));
        }
        moves.filter(m => m.makeupClass.date >= holding.startDate && m.makeupClass.date <= holding.endDate && !bookedAfter(m, holding))
            .forEach(m => result.makeup.add(m.originalClass.date));
    }
    return result;
}
