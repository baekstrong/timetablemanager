import { doc, getDoc, runTransaction } from 'firebase/firestore';
import { auth, db } from '../config/firebase';
import { planWorkoutDaysCelebration, readWorkoutDays } from '../../public/shared/workoutDays.js';

// 훈련일지 밖(자율운동 출석 등)에서 채운 10일 단위는 앱을 열 때 확인한다. 열 때마다 읽지 않도록 간격을 둔다.
const CHECK_INTERVAL_MS = 3 * 60 * 60 * 1000;
const checkedKey = name => `workoutDaysCheckedAt_v1_${name}`;

async function readDays(userName) {
    if (!db || !auth?.currentUser) throw new Error('로그인 정보를 확인할 수 없습니다.');
    return readWorkoutDays({ userName, projectId: db.app.options.projectId, getToken: () => auth.currentUser.getIdToken() });
}

/** 처음 기록부터 오늘까지의 누적 운동일. 조회에 실패하면 0으로 바꾸지 않고 오류를 던진다. */
export async function getWorkoutDaysTotal(userName) {
    const days = await readDays(userName);
    return { count: days.length, since: days[0] || null };
}

/** 확인한 횟수를 저장한다. 다른 기기에서 더 큰 횟수를 먼저 확인했어도 낮추지 않는다. */
export async function acknowledgeWorkoutDays(userName, count) {
    const reference = doc(db, 'users', userName);
    await runTransaction(db, async transaction => {
        const snapshot = await transaction.get(reference);
        if (!snapshot.exists() || snapshot.data().workoutDaysSeen >= count) return;
        transaction.update(reference, { workoutDaysSeen: count });
    });
}

/** 새로 채운 10일 단위(없으면 null). 본인 화면에서만 부른다. */
export async function checkWorkoutDaysCelebration(userName) {
    const name = String(userName || '').trim();
    try {
        const elapsed = Date.now() - Number(localStorage.getItem(checkedKey(name)) || 0);
        if (elapsed >= 0 && elapsed < CHECK_INTERVAL_MS) return null;
    } catch { /* 저장소를 쓸 수 없으면 매번 확인한다 */ }
    const [days, snapshot] = await Promise.all([readDays(name), getDoc(doc(db, 'users', name))]);
    if (!snapshot.exists()) return null;
    const { baseline, celebrate } = planWorkoutDaysCelebration({ days, seen: snapshot.data().workoutDaysSeen });
    if (baseline !== null) await acknowledgeWorkoutDays(name, baseline);
    // 축하가 남아 있으면 확인할 때까지 다음에도 다시 알린다.
    if (celebrate === null) {
        try { localStorage.setItem(checkedKey(name), String(Date.now())); } catch { /* 다음에 다시 확인한다 */ }
    }
    return celebrate;
}
