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
export function createSession({ date, exercise, sets, restSec }, now) {
    return { date, exercise, sets, restSec: clampRest(restSec), done: 0, restEndAt: null, alarmed: true, minimized: false, lastActionAt: now };
}
// localStorage에서 읽은 값 검사. 손상됐거나, 지난 날짜인데 한 세트도 안 한 것은 버린다.
export function restoreSession(raw, today) {
    if (!raw || typeof raw !== 'object' || !raw.exercise || !/^\d{4}-\d{2}-\d{2}$/.test(raw.date || '')) return null;
    if (!Array.isArray(raw.sets) || !raw.sets.length || !Number.isInteger(raw.done) || raw.done < 0 || raw.done > raw.sets.length) return null;
    if (raw.date !== today && raw.done === 0) return null;
    return raw;
}
// work: 세트 할 차례 / rest: 휴식 중 / finished: 전부 했지만 아직 저장 안 됨
export function phaseOf(session, now) {
    if (session.done >= session.sets.length) return 'finished';
    return session.restEndAt && session.restEndAt > now ? 'rest' : 'work';
}
// 마지막 세트 뒤에는 휴식을 만들지 않는다.
export function completeSet(session, now) {
    if (session.done >= session.sets.length) return session;
    const done = session.done + 1;
    const last = done >= session.sets.length;
    return { ...session, done, restEndAt: last ? null : now + session.restSec * 1000, alarmed: last, lastActionAt: now };
}
export function undoSet(session, now) {
    if (!session.done) return session;
    return { ...session, done: session.done - 1, restEndAt: null, alarmed: true, lastActionAt: now };
}
export function skipRest(session, now) {
    return { ...session, restEndAt: null, alarmed: true, lastActionAt: now };
}
export function adjustRest(session, deltaSec, now) {
    if (phaseOf(session, now) !== 'rest') return session;
    return { ...session, restEndAt: Math.max(now, session.restEndAt + deltaSec * 1000), lastActionAt: now };
}
export const shouldAlarm = (session, now) => Boolean(session.restEndAt && !session.alarmed && now >= session.restEndAt);
// 휴식 중·저장 대기에는 방금 한 세트를, 세트 차례에는 이번 세트를 고친다.
export function editIndex(session, now) {
    return phaseOf(session, now) === 'work' ? session.done : session.done - 1;
}
