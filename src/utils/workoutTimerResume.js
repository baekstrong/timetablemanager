// 훈련일지에서 진행 중이던 운동 타이머를 메인 앱에서도 찾아 이어갈 수 있게 한다.
// 앱이 꺼졌다 켜지면 첫 화면이 '내 수업'이라, 여기서 알려주지 않으면 진행 중인 운동을 잊기 쉽다.
import { formatClock, phaseOf, restoreSession } from '../../public/training-log/js/modules/workout-timer-logic.js';

const keyOf = userName => `workoutTimer_v1_${userName}`; // workout-timer.js의 sessionKey와 같은 값

export function readWorkoutTimer(userName, today, storage = window.localStorage) {
    try { return restoreSession(JSON.parse(storage.getItem(keyOf(userName)) || 'null'), today); } catch { return null; }
}
export function openWorkoutTimer(userName, session, storage = window.localStorage) {
    try { storage.setItem(keyOf(userName), JSON.stringify({ ...session, minimized: false })); } catch { /* 접힌 채로 열려도 이어갈 수 있다 */ }
}
export function describeWorkoutTimer(session, today, now) {
    if (session.date !== today) {
        const [, month, day] = session.date.split('-').map(Number);
        return `${month}/${day} · ${session.done}세트 저장 전`;
    }
    if (phaseOf(session, now) === 'rest') return `${session.done}세트 완료 · 휴식 ${formatClock(session.restEndAt - now)}`;
    return session.done ? `${session.done}세트 완료 · ${session.done + 1}세트 할 차례` : '1세트 할 차례';
}
