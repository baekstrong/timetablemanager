// 누적 운동일 = 실제 운동 기록이 남은 날의 수(훈련일지를 쓴 날 ∪ 자율운동 출석, 하루 1일).
// 티어의 활동일(tiers.js computeActiveScore)과 같은 기준이며, 예정 수업일은 세지 않는다.
// 시간표로 거꾸로 세지 않는 이유: 등록이 끝나면 시트의 요일·시간이 지워지고 없는 월 시트도 있어
// 지난 수업을 복원할 수 없다(2026-12-28 확인).
// 메인 앱과 훈련일지가 함께 쓰므로 Firebase SDK를 import하지 않는다.

// 훈련 기록은 문서 하나가 수 KB라 전부 내려받으면 느리다. 웹 SDK에는 필드 선택이 없어
// REST runQuery의 select로 날짜 칸만 받는다(조회 전용).
const TIMEOUT_MS = 20_000;
// 지난 기록 전체는 기기마다 30일에 한 번만 읽고, 그 사이에는 최근 35일만 다시 읽는다.
// 35일보다 오래된 날짜를 다른 기기에서 추가·삭제하면 다음 전체 조회 때 반영된다.
const FULL_READ_DAYS = 30;
const RECENT_DAYS = 35;
const cacheKey = name => `attendanceDays_v1_${name}`;

export const MILESTONE_STEP = 10;
const SPECIAL_STEP = 50;

export function koreanDate(now = new Date()) {
    return new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Seoul' }).format(now);
}

export function shiftDate(date, days) {
    const value = new Date(`${date}T00:00:00Z`);
    value.setUTCDate(value.getUTCDate() + days);
    return value.toISOString().slice(0, 10);
}

/** 여러 출처의 날짜를 하루 1일로 합쳐 정렬한다. 형식이 틀린 값과 오늘 이후 날짜는 뺀다. */
export function uniqueWorkoutDays(dates, today = koreanDate()) {
    return [...new Set(dates)]
        .filter(date => /^\d{4}-\d{2}-\d{2}$/.test(date || '') && date <= today)
        .sort();
}

function readCache(name, today) {
    try {
        const cached = JSON.parse(localStorage.getItem(cacheKey(name)));
        if (!Array.isArray(cached?.days) || cached.readOn > today || cached.readOn < shiftDate(today, -FULL_READ_DAYS)) return null;
        return cached;
    } catch { return null; }
}

function writeCache(name, value) {
    try { localStorage.setItem(cacheKey(name), JSON.stringify(value)); } catch { /* 저장 공간이 없으면 다음에 다시 읽는다 */ }
}

/**
 * 처음 기록부터 오늘까지 운동한 날짜 목록. 조회에 실패하면 빈 목록으로 바꾸지 않고 오류를 던진다.
 * savedDate: 방금 이 기기에서 저장한 기록의 날짜. 35일보다 오래된 날짜도 바로 반영한다.
 */
export async function readWorkoutDays({ userName, projectId, getToken, savedDate = null }) {
    const name = String(userName || '').trim();
    if (!name) throw new Error('수강생 이름이 필요합니다.');
    const token = await getToken();
    const today = koreanDate();

    const readDates = async (collectionId, nameField, from) => {
        const filter = (field, op, value) => ({ fieldFilter: { field: { fieldPath: field }, op, value: { stringValue: value } } });
        const byName = filter(nameField, 'EQUAL', name);
        const where = from
            ? { compositeFilter: { op: 'AND', filters: [byName, filter('date', 'GREATER_THAN_OR_EQUAL', from)] } }
            : byName;
        const response = await fetch(
            `https://firestore.googleapis.com/v1/projects/${projectId}/databases/(default)/documents:runQuery`,
            {
                method: 'POST',
                headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
                body: JSON.stringify({ structuredQuery: { select: { fields: [{ fieldPath: 'date' }] }, from: [{ collectionId }], where } }),
                signal: AbortSignal.timeout(TIMEOUT_MS),
            },
        );
        if (!response.ok) throw new Error(`운동 기록 조회 실패 (${response.status})`);
        return (await response.json()).map(row => row.document?.fields?.date?.stringValue).filter(Boolean);
    };

    const readRecordDays = async () => {
        const cached = readCache(name, today);
        if (cached) {
            const from = shiftDate(today, -RECENT_DAYS);
            const recent = await readDates('records', 'userName', from);
            if (savedDate && savedDate < from && !cached.days.includes(savedDate)) {
                cached.days.push(savedDate);
                writeCache(name, cached);
            }
            return [...cached.days.filter(date => date < from), ...recent];
        }
        const days = [...new Set(await readDates('records', 'userName'))];
        writeCache(name, { readOn: today, days });
        return days;
    };

    const [recordDays, freeDays] = await Promise.all([readRecordDays(), readDates('freeWorkoutAttendance', 'studentName')]);
    return uniqueWorkoutDays([...recordDays, ...freeDays], today);
}

const milestoneOf = count => Math.floor(count / MILESTONE_STEP) * MILESTONE_STEP;

/**
 * 축하할 횟수 판정. seen = users/{이름}.workoutDaysSeen(축하했거나 이미 지난 가장 큰 10일 단위).
 * 처음 보는 사람은 방금 더해진 날(freshDate)을 뺀 횟수를 기준으로 잡아, 이미 지난 횟수는 축하하지 않는다.
 */
export function planWorkoutDaysCelebration({ days, seen, freshDate = koreanDate() }) {
    const known = typeof seen === 'number' && Number.isFinite(seen);
    const baseline = known ? seen : milestoneOf(days.filter(date => date !== freshDate).length);
    const reached = milestoneOf(days.length);
    return { baseline: known ? null : baseline, celebrate: reached > baseline ? reached : null };
}

export function workoutDaysMessage(count) {
    const special = count % SPECIAL_STEP === 0;
    const text = !special ? '꾸준함이 쌓이고 있어요. 다음 10일도 같이 가요!'
        : count === 50 ? '벌써 50일이나 운동했어요. 이제 운동이 습관이 됐어요!'
            : count === 100 ? '운동한 날이 100일이 됐어요. 정말 대단해요!'
                : `운동한 날이 ${count}일이 됐어요. 여기까지 해낸 나를 칭찬해 주세요!`;
    return { special, title: `누적 운동 ${count}일!`, text };
}
