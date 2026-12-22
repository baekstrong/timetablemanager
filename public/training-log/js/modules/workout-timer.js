// 운동 타이머·세트 카운터 화면 (수강생 훈련일지).
// 세트 진행은 자체 세션(localStorage)에 두고, 끝날 때만 기존 입력칸에 채워 addRecord()로 저장한다
// → 신기록·훈련량·오프라인 저장·실패 복구가 전부 기존 경로 그대로 적용된다.
import { state } from '../state.js';
import { renderSets, sanitizeSet } from './sets.js?v=20260925-student-ux';
import { isRegisteredExercise } from './admin.js?v=20260925-student-ux';
import { cloneSets, escapeHTML, localDate, setSummary } from './student-workspace-logic.js?v=20260925-student-ux';
import { REST_PRESETS, DEFAULT_REST, MIN_REST, MAX_REST, adjustRest, clampRest, completeSet, createSession, editIndex, editSet, fillBlankSets, formatClock, formatRest, phaseOf, restoreSession, shouldAlarm, skipRest, trimBlankTail, undoSet } from './workout-timer-logic.js?v=20261222-workout-timer-7';
import { ALARM_SOUNDS, findAlarmSound, scheduleAlarm } from './workout-timer-sounds.js?v=20261222-workout-timer-6';

const TAP_GUARD_MS = 700;           // 단계가 막 바뀐 직후의 탭(더블탭, 휴식 종료 순간 '건너뛰기') 무시
const AWAKE_LIMIT_MS = 15 * 60_000; // 방치하면 화면 켜짐 유지를 푼다
const STALE_ALARM_MS = 60_000;      // 한참 지난 휴식은 다시 열었을 때 뒤늦게 울리지 않는다

let session = null;
let user = null;
let ticker = null;
let audio = null;
let wakeLock = null;
let wakePending = false;
let shownPhase = '';
let phaseChangedAt = 0;
let saving = false;

const $ = id => document.getElementById(id);
const sessionKey = () => `workoutTimer_v1_${user}`;
const restKey = () => `workoutTimerRest_v1_${user}`;
function read(key) {
    try { return JSON.parse(localStorage.getItem(key) || 'null'); } catch { return null; }
}
function write(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* 보관 실패해도 이 화면의 타이머는 계속 돈다 */ }
}
const isUsable = set => (set.intensity.unit === '맨몸' || set.intensity.value) && set.reps.value;
const selectedExercise = () => ($('exercise')?.readOnly ? $('exercise').value.trim() : '');
const writingDate = () => state.studentWriteDate || localDate();
const isOnForm = () => Boolean(session && selectedExercise() === session.exercise && writingDate() === session.date);

function savedRest(exercise) {
    const saved = read(restKey());
    return clampRest(saved?.map?.[exercise] ?? saved?.last ?? DEFAULT_REST);
}
function rememberRest(exercise, seconds) {
    const saved = read(restKey());
    write(restKey(), { map: { ...saved?.map, ...(exercise ? { [exercise]: seconds } : {}) }, last: seconds });
}

// ── 소리·진동·화면 켜짐 ──
// 아이폰은 사용자가 누른 순간에만 소리를 열 수 있어 시작·세트 완료 버튼에서 매번 부른다.
function unlockSound() {
    try {
        const Context = window.AudioContext || window.webkitAudioContext;
        if (!Context) return;
        if (!audio || audio.state === 'closed') {
            audio = new Context();
            audio.onstatechange = () => { if (session) draw(); };
        }
        if (audio.state !== 'running') audio.resume?.().catch(() => {});
    } catch { /* 소리를 못 써도 화면 표시는 남는다 */ }
}
// 새로고침·앱 전환 뒤에는 한 번 눌러야 소리가 다시 열린다.
const soundBlocked = () => Boolean(window.AudioContext || window.webkitAudioContext) && audio?.state !== 'running';
const SOUND_KEY = 'workoutTimerSound_v1';
const chosenSound = () => findAlarmSound(read(SOUND_KEY)).id;
let ringing = [];
let sessionReset = null;
// 아이폰은 기본값이면 무음 스위치를 따라 소리가 꺼진다. 울리는 동안만 '재생'으로 바꾼다 —
// 계속 '재생'이면 듣던 음악이 운동 내내 멈출 수 있다.
const SILENT_KEY = 'workoutTimerSilentRing_v1';
const canRingInSilent = () => Boolean(navigator.audioSession);
const ringsInSilent = () => read(SILENT_KEY) !== false;
function setAudioSession(type) {
    try { if (navigator.audioSession) navigator.audioSession.type = type; } catch { /* 지원하지 않는 값이면 기본 동작 */ }
}
function stopRinging() {
    clearTimeout(sessionReset);
    for (const tone of ringing) { try { tone.stop(); } catch { /* 이미 끝난 소리 */ } }
    if (ringing.length) setAudioSession('auto');
    ringing = [];
}
function beep() {
    if (!audio) return;
    stopRinging();
    if (ringsInSilent()) setAudioSession('playback');
    const askedAt = Date.now();
    const play = () => {
        // 소리가 막혀 있다가 한참 뒤 다른 버튼에서 풀리면 뒤늦게 울리지 않는다.
        if (Date.now() - askedAt > 1000) { setAudioSession('auto'); return; }
        ringing = scheduleAlarm(audio, audio.currentTime + 0.1, chosenSound());
        sessionReset = setTimeout(stopRinging, 3500);
    };
    try {
        if (audio.state === 'running') play();
        else audio.resume?.().then(play).catch(() => setAudioSession('auto'));
    } catch { setAudioSession('auto'); }
}
function ring() {
    beep();
    navigator.vibrate?.([300, 150, 300, 150, 500]);
}
async function keepAwake() {
    if (wakeLock || wakePending || !navigator.wakeLock || document.visibilityState !== 'visible') return;
    wakePending = true;
    try {
        const lock = await navigator.wakeLock.request('screen');
        if (!session) { lock.release().catch(() => {}); return; }
        wakeLock = lock;
        lock.addEventListener('release', () => { if (wakeLock === lock) wakeLock = null; });
    } catch { /* 저전력 모드 등에서 거부될 수 있다 */ } finally { wakePending = false; }
}
function letSleep() {
    wakeLock?.release().catch(() => {});
    wakeLock = null;
}

// ── 세션 ──
function setSession(next) {
    session = next;
    if (session) write(sessionKey(), session);
    else localStorage.removeItem(sessionKey());
    draw();
}
function tick() {
    if (!session) return;
    const now = Date.now();
    if (shouldAlarm(session, now)) {
        if (now - session.restEndAt < STALE_ALARM_MS) ring();
        setSession({ ...session, alarmed: true });
    } else drawClock(now);
    if (now - Math.max(session.lastActionAt, session.restEndAt || 0) > AWAKE_LIMIT_MS) letSleep();
    else keepAwake();
}
function startTicking() {
    clearInterval(ticker);
    ticker = setInterval(tick, 250);
}
function endSession() {
    clearInterval(ticker);
    ticker = null;
    letSleep();
    stopRinging();
    setSession(null);
}

export function startWorkoutTimer() {
    if (session) { setSession({ ...session, minimized: false }); return; }
    const exercise = selectedExercise();
    if (!exercise || !isRegisteredExercise(exercise)) { alert('운동 종목을 검색해서 먼저 선택해주세요.'); return; }
    const sets = cloneSets(fillBlankSets(trimBlankTail(state.currentSets.map(sanitizeSet))).filter(isUsable));
    if (!sets.length) { alert('첫 세트의 강도와 횟수를 입력해주세요.'); return; }
    const restSec = readRestInput();
    rememberRest(exercise, restSec);
    unlockSound();
    window.saveStudentDraft?.();
    phaseChangedAt = Date.now();
    setSession(createSession({ date: writingDate(), exercise, sets, restSec }, Date.now()));
    startTicking();
    keepAwake();
}
function onMainButton() {
    const now = Date.now();
    if (!session || saving || now - phaseChangedAt < TAP_GUARD_MS) return;
    stopRinging();
    unlockSound();
    const phase = phaseOf(session, now);
    if (phase === 'rest') { setSession(skipRest(session, now)); return; }
    // 직전 휴식 종료를 tick이 아직 처리하지 않았으면 버튼은 '건너뛰기'로 보였을 수 있다.
    if (shownPhase !== 'work') { draw(); return; }
    setSession(completeSet(session, now));
}
// 완료한 세트만 기존 입력칸에 채우고 평소의 '기록 저장'을 그대로 실행한다.
async function saveSets(count) {
    if (saving || !session || !count) return;
    saving = true;
    const target = session;
    const targetUser = user;
    try {
        setSession({ ...target, minimized: true });
        window.startStudentRecord?.(target.date, target.exercise);
        state.currentSets = cloneSets(target.sets.slice(0, count));
        renderSets();
        await window.addRecord();
    } finally {
        saving = false;
        // 저장되면 completeStudentRecord → finishWorkoutTimer가 세션을 지운다. 남아 있으면 실패한 것.
        if (session && user === targetUser) setSession({ ...session, minimized: false });
    }
}
// 기록이 실제로 저장된 뒤 student-workspace가 부른다.
export function finishWorkoutTimer(date, exercise) {
    if (session && session.date === date && session.exercise === exercise) endSession();
}
function stopWithoutSaving() {
    if (!session || saving) return;
    if (!confirm(session.done ? `완료한 ${session.done}세트를 기록하지 않고 끝낼까요?` : '타이머를 끝낼까요?')) return;
    // 타이머에서 고친 값은 입력칸으로 돌려준다.
    const restore = isOnForm() ? cloneSets(session.sets.slice(0, session.planned)) : null;
    endSession();
    if (restore) { state.currentSets = restore; renderSets(); window.saveStudentDraft?.(); }
}
function finishAndSave() {
    if (!session?.done || saving) return;
    if (confirm(`${session.done}세트로 운동을 끝내고 저장할까요?`)) saveSets(session.done);
}

// ── 입력칸 아래 시작 카드 ──
function readRestInput() {
    const select = $('workoutTimerRest');
    return clampRest(select?.value === 'custom' ? $('workoutTimerRestCustom').value : select?.value);
}
function drawCard() {
    const saveButton = $('addRecordBtn');
    if (!saveButton || state.isCoach) return;
    let card = $('workoutTimerCard');
    if (!card) {
        card = document.createElement('div');
        card.id = 'workoutTimerCard';
        saveButton.before(card);
    }
    // 타이머로 진행 중인 종목은 입력칸과 저장 버튼을 숨긴다 — 하지 않은 세트까지 저장되는 것을 막는다.
    const running = isOnForm();
    $('setsContainer').style.display = running ? 'none' : '';
    saveButton.style.display = running ? 'none' : '';
    if (session) {
        card.innerHTML = running
            ? '<button type="button" class="workout-timer-start" id="workoutTimerStart">진행 중인 타이머 열기</button>'
            : `<p class="student-help">${escapeHTML(session.exercise)} 타이머가 진행 중이에요.</p>`;
        $('workoutTimerStart')?.addEventListener('click', startWorkoutTimer);
        return;
    }
    if (writingDate() !== localDate()) { card.innerHTML = ''; return; } // 지난 날짜 기록에는 타이머가 필요 없다
    const rest = savedRest(selectedExercise());
    const custom = !REST_PRESETS.includes(rest);
    card.innerHTML = `
        <div class="workout-timer-rest">
            <label for="workoutTimerRest">세트 사이 휴식</label>
            <select id="workoutTimerRest">${REST_PRESETS.map(seconds => `<option value="${seconds}" ${seconds === rest ? 'selected' : ''}>${formatRest(seconds)}</option>`).join('')}<option value="custom" ${custom ? 'selected' : ''}>직접 입력</option></select>
            <span id="workoutTimerCustomWrap" ${custom ? '' : 'hidden'}><input id="workoutTimerRestCustom" type="number" inputmode="numeric" min="${MIN_REST}" max="${MAX_REST}" value="${rest}" aria-label="휴식 시간(초)"> 초</span>
        </div>
        <div class="workout-timer-rest">
            <label for="workoutTimerSoundPick">알림 소리</label>
            <select id="workoutTimerSoundPick">${ALARM_SOUNDS.map(({ id, name }) => `<option value="${id}" ${id === chosenSound() ? 'selected' : ''}>${name}</option>`).join('')}</select>
            <button type="button" id="workoutTimerSound">소리 듣기</button>
        </div>
        <button type="button" class="workout-timer-start" id="workoutTimerStart">타이머로 운동 시작</button>
        ${canRingInSilent() ? `<label class="student-pain-label workout-timer-silent"><input type="checkbox" id="workoutTimerSilent" ${ringsInSilent() ? 'checked' : ''}> 무음 모드에서도 울리기</label>` : ''}
        <p class="student-help">1세트만 입력해도 돼요. 세트 수는 완료한 만큼 기록돼요.</p>
        <p class="student-help">휴식 알림은 이 화면을 켜 둔 동안 울려요.${canRingInSilent() ? ' 음악을 들을 때 알림에 음악이 멈추면 무음 모드 울리기를 꺼주세요.' : ''}</p>`;
    $('workoutTimerSilent')?.addEventListener('change', event => write(SILENT_KEY, event.target.checked));
    $('workoutTimerRest').addEventListener('change', event => {
        $('workoutTimerCustomWrap').hidden = event.target.value !== 'custom';
        if (event.target.value === 'custom') $('workoutTimerRestCustom').focus();
    });
    $('workoutTimerSoundPick').addEventListener('change', event => { write(SOUND_KEY, event.target.value); unlockSound(); ring(); });
    $('workoutTimerSound').addEventListener('click', () => { unlockSound(); ring(); });
    $('workoutTimerStart').addEventListener('click', startWorkoutTimer);
}

// ── 전체 화면 / 접은 줄 ──
// 버튼은 한 번만 만들고 글자만 바꾼다. 다시 그리면 입력칸 포커스가 빠지는 순간의 탭이 사라진다.
function ensurePanel() {
    if ($('workoutTimerPanel')) return;
    const panel = document.createElement('div');
    panel.id = 'workoutTimerPanel';
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-modal', 'true');
    panel.setAttribute('aria-labelledby', 'workoutTimerTitle');
    panel.innerHTML = `
        <div class="workout-timer-body">
            <header><h2 id="workoutTimerTitle"></h2><button type="button" id="workoutTimerMinimize">접기</button></header>
            <p id="workoutTimerProgress"></p>
            <div id="workoutTimerDots" aria-hidden="true"></div>
            <div class="workout-timer-main">
                <p id="workoutTimerLabel" role="status"></p>
                <p id="workoutTimerBig"></p>
                <p id="workoutTimerNext"></p>
                <div id="workoutTimerAdjust"><button type="button" data-delta="-15">−15초</button><button type="button" data-delta="15">+15초</button></div>
            </div>
            <div id="workoutTimerEdit"></div>
            <button type="button" id="workoutTimerUndo">방금 세트 취소</button>
        </div>
        <footer>
            <button type="button" id="workoutTimerMain"></button>
            <button type="button" id="workoutTimerFinish"></button>
            <button type="button" id="workoutTimerStop">기록 없이 끝내기</button>
        </footer>`;
    const bar = document.createElement('button');
    bar.type = 'button';
    bar.id = 'workoutTimerBar';
    document.body.append(panel, bar);

    bar.addEventListener('click', () => { unlockSound(); if (session) setSession({ ...session, minimized: false }); });
    $('workoutTimerMinimize').addEventListener('click', () => { if (session) setSession({ ...session, minimized: true }); });
    $('workoutTimerMain').addEventListener('click', onMainButton);
    $('workoutTimerUndo').addEventListener('click', () => { if (session && !saving) setSession(undoSet(session, Date.now())); });
    $('workoutTimerStop').addEventListener('click', stopWithoutSaving);
    $('workoutTimerFinish').addEventListener('click', finishAndSave);
    $('workoutTimerAdjust').addEventListener('click', event => {
        const delta = Number(event.target.dataset?.delta);
        if (delta && session) setSession(adjustRest(session, delta, Date.now()));
    });
    $('workoutTimerEdit').addEventListener('input', onEditInput);
    $('workoutTimerEdit').addEventListener('focusout', () => setTimeout(() => { if (session) drawEdit(Date.now()); }, 0));
    panel.addEventListener('keydown', event => {
        if (event.key === 'Escape' && session) setSession({ ...session, minimized: true });
    });
}
function onEditInput(event) {
    const { field, index } = event.target.dataset;
    const old = session?.sets[index];
    if (!field || !old) return;
    const [group, key] = field.split('.');
    const edited = sanitizeSet({ ...old, [group]: { ...old[group], [key]: event.target.value } });
    if (event.target.value !== edited[group][key]) event.target.value = edited[group][key];
    if (!edited[group][key]) return; // 비운 값은 저장하지 않는다 — 칸을 벗어나면 이전 값이 돌아온다
    session = editSet(session, Number(index), edited);
    write(sessionKey(), session);
    drawClock(Date.now());
}
function drawEdit(now) {
    const edit = $('workoutTimerEdit');
    if (!edit || edit.contains(document.activeElement)) return; // 입력 중이면 칸을 벗어난 뒤 갱신
    const index = editIndex(session, now);
    const set = session.sets[index];
    edit.dataset.index = index;
    const field = (name, value, unit, numeric = true) => `<label><input type="text" inputmode="${numeric ? 'decimal' : 'text'}" data-field="${name}" data-index="${index}" value="${escapeHTML(value)}" aria-label="${index + 1}세트 ${escapeHTML(unit)}"> ${escapeHTML(unit)}</label>`;
    const { intensity, reps } = set;
    edit.innerHTML = `<p>${phaseOf(session, now) === 'work' ? `${index + 1}세트` : `방금 한 ${index + 1}세트`} · 다르게 했다면 고쳐주세요</p><div>${
        intensity.unit === '맨몸' ? '<span>맨몸</span>' : field('intensity.value', intensity.value, intensity.unit, intensity.unit === 'kg')
    }${reps.unit === '초 x 회' ? field('reps.value', reps.value, '초') + field('reps.count', reps.count || '', '회') : field('reps.value', reps.value, reps.unit)}</div>`;
}
function drawClock(now) {
    const phase = phaseOf(session, now);
    if (phase !== shownPhase) { draw(); return; }
    if ($('workoutTimerEdit').dataset.index !== String(editIndex(session, now))) drawEdit(now); // 입력 중에 휴식이 끝났던 경우
    const next = session.sets[session.done];
    const over = session.restEndAt && phase === 'work' ? now - session.restEndAt : null;
    const clock = phase === 'rest' ? formatClock(session.restEndAt - now) : '';
    const overClock = over === null ? '' : `+${formatClock(Math.floor(over / 1000) * 1000)}`;
    const text = (id, value) => { const element = $(id); if (element.textContent !== value) element.textContent = value; };
    text('workoutTimerBig', phase === 'rest' ? clock : setSummary(next));
    text('workoutTimerNext', phase === 'rest' ? `다음 ${session.done + 1}세트 · ${setSummary(next)}` : over === null ? '' : `휴식 끝난 지 ${overClock}`);
    text('workoutTimerBar', `${session.exercise} ${phase === 'rest' ? `${session.done}세트 완료 · 휴식 ${clock}` : `${session.done + 1}세트 · ${over === null ? '진행 중' : `휴식 끝 ${overClock}`}`}`);
}
function draw() {
    drawCard();
    const open = Boolean(session && !session.minimized);
    if (session) ensurePanel();
    const panel = $('workoutTimerPanel');
    if (panel) {
        const wasOpen = !panel.hidden && panel.dataset.ready;
        panel.hidden = !open;
        $('workoutTimerBar').hidden = !session || open;
        panel.dataset.ready = '1';
        for (const id of ['app', 'bottomNav']) if ($(id)) $(id).inert = open;
        document.body.classList.toggle('workout-timer-open', open);
        document.body.classList.toggle('workout-timer-docked', Boolean(session) && !open);
        if (session) drawPanel();
        if (open && !wasOpen) {
            $('workoutTimerMain').focus({ preventScroll: true });
            // 실수로 뒤로가기를 눌러도 훈련일지를 나가지 않고 타이머만 접히게 한다.
            if (!history.state?.workoutTimer) history.pushState({ workoutTimer: true }, '');
        }
    }
    if (!session) shownPhase = '';
}
function drawPanel() {
    const now = Date.now();
    const phase = phaseOf(session, now);
    if (phase !== shownPhase) { shownPhase = phase; phaseChangedAt = now; }
    const restOver = phase === 'work' && Boolean(session.restEndAt);
    $('workoutTimerPanel').dataset.phase = restOver ? 'over' : phase;
    $('workoutTimerBar').dataset.phase = restOver ? 'over' : phase;
    $('workoutTimerTitle').textContent = session.exercise;
    $('workoutTimerProgress').textContent = session.done ? `${session.done}세트 완료` : '첫 세트';
    $('workoutTimerDots').innerHTML = '<i class="done"></i>'.repeat(session.done) + '<i class="now"></i>';
    $('workoutTimerLabel').textContent = phase === 'rest' ? (soundBlocked() ? '휴식 중 · 화면을 누르면 소리가 켜져요' : '휴식 중') : restOver ? `휴식 끝! ${session.done + 1}세트 시작하세요` : `${session.done + 1}세트`;
    $('workoutTimerAdjust').hidden = phase !== 'rest';
    $('workoutTimerUndo').hidden = !session.done;
    $('workoutTimerFinish').hidden = !session.done;
    $('workoutTimerFinish').textContent = `운동 끝내기 · ${session.done}세트 저장`;
    $('workoutTimerMain').textContent = phase === 'rest' ? '휴식 건너뛰기' : `${session.done + 1}세트 완료`;
    drawEdit(now);
    drawClock(now);
}

// 종목·작성일이 바뀔 때 student-workspace가 부른다.
export function refreshWorkoutTimer() {
    if (user && user === state.currentUser && !state.isCoach) drawCard();
}
export function unmountWorkoutTimer() {
    clearInterval(ticker);
    ticker = null;
    letSleep();
    session = null;
    user = null;
    draw();
}
export function mountWorkoutTimer() {
    unmountWorkoutTimer();
    if (!state.currentUser || state.isCoach) return;
    user = state.currentUser;
    session = restoreSession(read(sessionKey()), localDate());
    // 오래 놔둔 운동은 화면을 덮지 않고 아래 줄로만 알린다.
    if (session && Date.now() - Math.max(session.lastActionAt || 0, session.restEndAt || 0) > AWAKE_LIMIT_MS) session = { ...session, minimized: true };
    draw();
    if (session) startTicking();
}

if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', () => {
        if (document.visibilityState !== 'visible') return;
        if (session && audio && audio.state !== 'running') unlockSound();
        tick();
    });
    // 아이폰 사파리는 빈 곳을 누르면 click이 생기지 않아 touchend도 함께 듣는다.
    for (const type of ['touchend', 'click']) document.addEventListener(type, () => { if (session && soundBlocked()) unlockSound(); }, true);
    window.addEventListener('popstate', () => { if (session && !session.minimized) setSession({ ...session, minimized: true }); });
}
