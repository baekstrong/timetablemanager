import { cloneSets, escapeHTML } from './student-workspace-logic.js?v=20260925-student-ux';

// 저장된 기록 카드의 세트 표시(수강생·코치 공용). 표시만 바꾸며 저장 데이터는 세트마다 그대로다.
function setLabel({ intensity, reps }) {
    const weight = intensity.unit === '맨몸' ? '맨몸'
        : intensity.unit === '자율' ? (intensity.value || '자율')
        : `${intensity.value}${intensity.unit}`;
    const count = reps.unit === '초 x 회' ? `${reps.value}초 × ${reps.count || '?'}회` : `${reps.value}${reps.unit}`;
    return `${weight} ${count}`;
}

// 이어서 한 같은 세트만 묶는다. 떨어져 있는 같은 세트는 실제로 한 순서가 보이게 따로 둔다.
export function groupSavedSets(sets) {
    const groups = [];
    for (const set of cloneSets(sets)) {
        const label = setLabel(set);
        const last = groups.at(-1);
        if (last?.label === label) last.count += 1;
        else groups.push({ label, count: 1 });
    }
    return groups;
}

export function savedSetsHTML(data) {
    const groups = Array.isArray(data.sets) ? groupSavedSets(data.sets)
        : data.weight != null ? [{ label: `${data.weight}kg ${data.reps}회`, count: data.sets }] : []; // 세트 배열이 없던 옛 기록
    return groups.map(({ label, count }) => `<div class="text-sm text-gray-600">${escapeHTML(label)} ${escapeHTML(count)}세트</div>`).join('');
}
