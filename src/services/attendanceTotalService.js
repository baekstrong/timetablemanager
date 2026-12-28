import { auth, db } from '../config/firebase';
import { koreanDate, shiftDate, summarizeAttendance } from '../utils/attendanceTotal';

// 훈련 기록은 문서 하나가 수 KB라 전부 내려받으면 느리다. 웹 SDK에는 필드 선택이 없어
// REST runQuery의 select로 날짜 칸만 받는다(조회 전용).
const TIMEOUT_MS = 20_000;
// 지난 기록 전체는 기기마다 30일에 한 번만 읽고, 그 사이에는 최근 35일만 다시 읽는다.
// 35일보다 오래된 날짜를 뒤늦게 추가·삭제하면 다음 전체 조회 때 반영된다.
const FULL_READ_DAYS = 30;
const RECENT_DAYS = 35;
const cacheKey = name => `attendanceDays_v1_${name}`;

async function readDates(collectionId, nameField, name, from) {
    if (!db || !auth?.currentUser) throw new Error('로그인 정보를 확인할 수 없습니다.');
    const token = await auth.currentUser.getIdToken();
    const filter = (field, op, value) => ({ fieldFilter: { field: { fieldPath: field }, op, value: { stringValue: value } } });
    const byName = filter(nameField, 'EQUAL', name);
    const where = from
        ? { compositeFilter: { op: 'AND', filters: [byName, filter('date', 'GREATER_THAN_OR_EQUAL', from)] } }
        : byName;
    const response = await fetch(
        `https://firestore.googleapis.com/v1/projects/${db.app.options.projectId}/databases/(default)/documents:runQuery`,
        {
            method: 'POST',
            headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
            body: JSON.stringify({ structuredQuery: { select: { fields: [{ fieldPath: 'date' }] }, from: [{ collectionId }], where } }),
            signal: AbortSignal.timeout(TIMEOUT_MS),
        },
    );
    if (!response.ok) throw new Error(`출석 기록 조회 실패 (${response.status})`);
    return (await response.json()).map(row => row.document?.fields?.date?.stringValue).filter(Boolean);
}

function readCache(name, today) {
    try {
        const cached = JSON.parse(localStorage.getItem(cacheKey(name)));
        if (!Array.isArray(cached?.days) || cached.readOn > today || cached.readOn < shiftDate(today, -FULL_READ_DAYS)) return null;
        return cached.days;
    } catch { return null; }
}

async function readRecordDays(name, today) {
    const cached = readCache(name, today);
    if (cached) {
        const from = shiftDate(today, -RECENT_DAYS);
        return [...cached.filter(date => date < from), ...await readDates('records', 'userName', name, from)];
    }
    const days = [...new Set(await readDates('records', 'userName', name))];
    try { localStorage.setItem(cacheKey(name), JSON.stringify({ readOn: today, days })); } catch { /* 저장 공간이 없으면 다음에 다시 읽는다 */ }
    return days;
}

/** 처음 기록부터 오늘까지의 누적 출석. 조회에 실패하면 0으로 바꾸지 않고 오류를 던진다. */
export async function getAttendanceTotal(userName) {
    const name = String(userName || '').trim();
    if (!name) throw new Error('수강생 이름이 필요합니다.');
    const today = koreanDate();
    const [recordDays, freeDays] = await Promise.all([
        readRecordDays(name, today),
        readDates('freeWorkoutAttendance', 'studentName', name),
    ]);
    return summarizeAttendance([...recordDays, ...freeDays], today);
}
