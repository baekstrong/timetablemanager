// 운동 타이머·세트 카운터 순수 로직 (DOM/Firebase 의존 없음).
// 휴식은 남은 초가 아니라 '끝나는 시각'(restEndAt)으로 들고 있는다 — 화면이 잠기거나 앱을 나갔다 와
// 타이머 콜백이 멈춰도 돌아왔을 때 남은 시간이 정확하다.
export const REST_PRESETS = [60, 90, 120, 180, 300];
export const DEFAULT_REST = 120;
export const MIN_REST = 10;
export const MAX_REST = 1800;

export function clampRest(value) {
    const seconds = Math.round(Number(value));
    if (!Number.isFinite(seconds) || seconds <= 0) return DEFAULT_REST;
    return Math.min(MAX_REST, Math.max(MIN_REST, seconds));
}
export function formatRest(seconds) {
    const minutes = Math.floor(seconds / 60);
    const rest = seconds % 60;
    return [minutes && `${minutes}분`, rest && `${rest}초`].filter(Boolean).join(' ') || '0초';
}
export function formatClock(ms) {
    const total = Math.max(0, Math.ceil(ms / 1000));
    return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}

// 첫 세트만 채우고 시작해도 되게, 빈 칸은 바로 앞 세트 값으로 채운다.
export function fillBlankSets(sets) {
    const filled = [];
    for (const set of sets) {
        const prev = filled.at(-1);
        const noIntensity = set.intensity.unit !== '맨몸' && !set.intensity.value;
        filled.push(!prev ? set : {
            intensity: noIntensity ? { ...prev.intensity } : set.intensity,
            reps: set.reps.value ? set.reps : { ...prev.reps },
        });
    }
    return filled;
}
// 뒤쪽의 완전히 빈 칸은 계획이 아니다. 세트 수는 실제로 한 만큼 정해진다.
export function trimBlankTail(sets) {
    let end = sets.length;
    while (end && !sets[end - 1].reps.value && (sets[end - 1].intensity.unit === '맨몸' || !sets[end - 1].intensity.value)) end--;
    return sets.slice(0, end);
}
// 입력해 둔 세트(planned)를 다 하면 직전 세트를 복사해 다음 세트를 계속 만든다 → sets에는 항상 다음 세트가 있다.
function withNextSet(session) {
    if (session.sets.length > session.done) return session;
    const { intensity, reps } = session.sets.at(-1);
    return { ...session, sets: [...session.sets, { intensity: { ...intensity }, reps: { ...reps } }] };
}
export function createSession({ date, exercise, sets, restSec }, now) {
    return { date, exercise, sets, planned: sets.length, restSec: clampRest(restSec), done: 0, restEndAt: null, alarmed: true, minimized: false, lastActionAt: now };
}
// localStorage에서 읽은 값 검사. 손상됐거나, 지난 날짜인데 한 세트도 안 한 것은 버린다.
export function restoreSession(raw, today) {
    if (!raw || typeof raw !== 'object' || !raw.exercise || !/^\d{4}-\d{2}-\d{2}$/.test(raw.date || '')) return null;
    if (!Array.isArray(raw.sets) || !raw.sets.length || !Number.isInteger(raw.done) || raw.done < 0 || raw.done > raw.sets.length) return null;
    if (raw.date !== today && raw.done === 0) return null;
    return withNextSet({ ...raw, planned: raw.planned || raw.sets.length }); // planned 없는 값 = 세트 수를 미리 정하던 이전 버전
}
// work: 세트 할 차례 / rest: 휴식 중. 끝은 사용자가 '운동 끝내기'로 정한다.
export const phaseOf = (session, now) => (session.restEndAt && session.restEndAt > now ? 'rest' : 'work');
export function completeSet(session, now) {
    return withNextSet({ ...session, done: session.done + 1, restEndAt: now + session.restSec * 1000, alarmed: false, lastActionAt: now });
}
export function undoSet(session, now) {
    if (!session.done) return session;
    const done = session.done - 1;
    return { ...session, done, sets: session.sets.slice(0, Math.max(session.planned, done + 1)), restEndAt: null, alarmed: true, lastActionAt: now };
}
// 방금 한 세트의 강도를 고치면 복사로 만든 다음 세트도 그 강도로 맞춘다. 직접 입력해 둔 세트는 건드리지 않는다.
export function editSet(session, index, edited) {
    const followNext = index === session.done - 1 && session.done >= session.planned;
    return {
        ...session,
        sets: session.sets.map((set, i) => {
            if (i === index) return edited;
            return followNext && i === session.done ? { ...set, intensity: { ...edited.intensity } } : set;
        }),
    };
}
export function skipRest(session, now) {
    return { ...session, restEndAt: null, alarmed: true, lastActionAt: now };
}
export function adjustRest(session, deltaSec, now) {
    if (phaseOf(session, now) !== 'rest') return session;
    return { ...session, restEndAt: Math.max(now, session.restEndAt + deltaSec * 1000), lastActionAt: now };
}
export const shouldAlarm = (session, now) => Boolean(session.restEndAt && !session.alarmed && now >= session.restEndAt);
// 휴식 중에는 방금 한 세트를, 세트 차례에는 이번 세트를 고친다.
export function editIndex(session, now) {
    return phaseOf(session, now) === 'work' ? session.done : session.done - 1;
}
