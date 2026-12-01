// 공식 측정(PR) 표시용 순수 함수. 랭킹 화면과 등록 모달이 함께 쓴다.
export const formatPRValue = (pr) => {
    const i = pr.intensity || {};
    const r = pr.reps || {};
    switch (pr.prType) {
        case 'oneRM':
            return `${i.value}${i.unit || 'kg'}`;
        case 'weightThenReps':
            return `${i.value}${i.unit || 'kg'} × ${r.value}회`;
        case 'timeHold':
            return `${r.value}초`;
        case 'bodyweightReps':
            return `${r.value}회`;
        default:
            return '-';
    }
};

const num = value => parseFloat(value) || 0;

// 같은 날 같은 값·같은 메모의 측정이 이력에 이미 있는지. 저장이 느려 다시 등록한 중복을 거른다.
export function hasSameMeasurement(existing, entry) {
    const key = item => JSON.stringify([
        item.date, num(item.intensity?.value), item.intensity?.unit || '',
        num(item.reps?.value), item.reps?.unit || '', (item.note || '').trim(),
    ]);
    return (existing?.history || []).some(item => key(item) === key(entry));
}

// 저장은 됐지만 최고 기록을 넘지 못한 경우의 안내. 신기록·첫 기록이면 null.
// 아무 말 없이 창만 닫혀 저장이 안 된 줄 알고 다시 등록한 사례(2026-12-01) 때문에 반드시 보여준다.
export function unbeatenRecordNotice(result, entry) {
    if (!result || result.updated || !result.best) return null;
    const best = result.best;
    const current = entry.prType === 'oneRM' ? entry.intensity?.value : entry.reps?.value;
    const top = entry.prType === 'oneRM' ? best.intensity?.value : best.reps?.value;
    const same = num(current) === num(top);
    const duplicate = result.duplicate === true;
    return {
        title: duplicate ? '이미 등록된 기록이에요' : same ? '최고 기록과 같아요' : '최고 기록보다 낮아요',
        current: formatPRValue(entry),
        best: formatPRValue({ ...best, prType: entry.prType }),
        bestDate: best.date || '',
        message: duplicate ? '같은 날짜에 같은 기록이 이미 저장돼 있어요. 다시 등록하지 않아도 돼요.' : '기록은 저장됐어요. 최고 기록은 그대로 유지되고, 이번 기록은 내 PR의 이력에서 볼 수 있어요.',
    };
}
