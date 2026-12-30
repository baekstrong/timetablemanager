import { cloneSets, escapeHTML } from './student-workspace-logic.js?v=20260925-student-ux';

// 저장된 기록 카드의 세트 표시(수강생·코치 공용). 표시만 바꾸며 저장 데이터는 세트마다 그대로다.
function setParts({ intensity, reps }) {
    const weight = intensity.unit === '맨몸' ? '맨몸'
        : intensity.unit === '자율' ? (intensity.value || '자율')
        : `${intensity.value}${intensity.unit}`;
    const count = reps.unit === '초 x 회' ? `${reps.value}초 × ${reps.count || '?'}회` : `${reps.value}${reps.unit}`;
    return [weight, count];
}

// 이어서 한 같은 세트만 묶는다. 떨어져 있는 같은 세트는 실제로 한 순서가 보이게 따로 둔다.
function groupSets(parts) {
    const groups = [];
    for (const part of parts) {
        const label = part.join(' ');
        const last = groups.at(-1);
        if (last?.label === label) last.count += 1;
        else groups.push({ label, count: 1 });
    }
    return groups;
}

const line = text => `<div class="text-sm text-gray-600">${escapeHTML(text)}</div>`;

// 버튼은 바로 앞의 두 칸(묶은 표시·세트별 표시)을 바꿔 보인다. 저장된 값은 핸들러에 넣지 않는다.
const TOGGLE = "const open = this.getAttribute('aria-expanded') !== 'true'; const [grouped, detail] = this.parentElement.children; grouped.hidden = open; detail.hidden = !open; this.setAttribute('aria-expanded', open); this.textContent = open ? '접기' : '자세히 보기'";

export function savedSetsHTML(data) {
    if (!Array.isArray(data.sets)) { // 세트 배열이 없던 옛 기록
        return data.weight != null ? line(`${data.weight}kg ${data.reps}회 ${data.sets}세트`) : '';
    }
    const parts = cloneSets(data.sets).map(setParts);
    const groups = groupSets(parts);
    const grouped = groups.map(({ label, count }) => line(`${label} ${count}세트`)).join('');
    if (groups.length === parts.length) return grouped; // 묶인 세트가 없으면 펼칠 것도 없다
    const detail = parts.map((part, index) => line(`${index + 1}세트: ${part.join(' × ')}`)).join('');
    return `<div><div>${grouped}</div><div hidden>${detail}</div><button type="button" aria-expanded="false" onclick="${TOGGLE}" style="padding-left:0" class="text-xs text-[#329BE7] hover:text-[#327AB8] py-1">자세히 보기</button></div>`;
}
