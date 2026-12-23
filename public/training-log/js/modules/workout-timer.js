// 운동 타이머·세트 카운터 화면 (수강생 훈련일지).
// 세트 진행은 자체 세션(localStorage)에 두고, 끝날 때만 기존 입력칸에 채워 addRecord()로 저장한다
// → 신기록·훈련량·오프라인 저장·실패 복구가 전부 기존 경로 그대로 적용된다.
import { state } from '../state.js';
import { renderSets, sanitizeSet } from './sets.js?v=20260925-student-ux';
import { isRegisteredExercise } from './admin.js?v=20260925-student-ux';
import { memoItems, memoListHTML } from '../ui.js?v=20261222-escape';
import { coachChecklistListHTML } from './coach-checklist-card.js?v=20261105-record-coach-checklist';
import { cloneSets, escapeHTML, localDate, setSummary } from './student-workspace-logic.js?v=20260925-student-ux';
import { REST_PRESETS, DEFAULT_REST, MIN_REST, MAX_REST, adjustRest, blankIntensityIndex, changeIntensityUnit, changeRest, clampRest, completeSet, createSession, editIndex, editSet, fillBlankSets, fillFollowing, formatClock, formatRest, phaseOf, progressText, restoreSession, setDots, shouldAlarm, skipRest, trimBlankTail, undoSet } from './workout-timer-logic.js?v=20261223-timer-unit-2';
import { ALARM_SOUNDS, alarmFile, findAlarmSound, loadAlarm } from './workout-timer-sounds.js?v=20261222-workout-timer-15';

const TAP_GUARD_MS = 700;           // 단계가 막 바뀐 직후의 탭(더블탭, 휴식 종료 순간 '건너뛰기') 무시
const AWAKE_LIMIT_MS = 15 * 60_000; // 방치하면 화면 켜짐 유지를 푼다
const RING_RETRIES = 4;             // 소리가 안 나가면 약 1초마다 다시 튼다
const INTENSITY_UNITS = ['kg', '높이', '맨몸', '자율']; // 입력칸(sets.js)과 같은 목록
const LATE_ALARM_MS = 3_000;        // 이보다 늦게 울렸으면 화면이 꺼졌거나 다른 앱을 보던 중이었다
const STALE_ALARM_MS = 60_000;      // 한참 지난 휴식은 다시 열었을 때 뒤늦게 울리지 않는다

let session = null;
let user = null;
let ticker = null;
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
// 알림음은 음원 파일(<audio>)로 재생한다. 아이폰에서 Web Audio를 휴식 내내 열어 두면 화면 전환·전화·다른 앱
// 소리에 중간에 끊겨, 정작 울릴 때 소리가 안 날 수 있다. <audio>는 울릴 때만 쓰고 무음 스위치도 따르지 않는다.
const SOUND_KEY = 'workoutTimerSound_v1';
const chosenSound = () => findAlarmSound(read(SOUND_KEY)).id;
const SILENT_KEY = 'workoutTimerSilentRing_v1';
const canRingInSilent = () => Boolean(navigator.audioSession);
const ringsInSilent = () => read(SILENT_KEY) !== false;
const soundUrls = {};
let player = null;
let unlocked = false; // 이 화면에서 사용자가 누른 순간에 한 번 재생해 두었는가
let unlocking = false;
let rendering = null;
function prepareSounds() {
    rendering ||= (async () => {
        for (const id of new Set([chosenSound(), ...ALARM_SOUNDS.map(sound => sound.id)])) soundUrls[id] ||= await loadAlarm(id);
    })().catch(() => { rendering = null; }); // 다음에 다시 받는다
}
// 미리 받은 음원이 없거나(direct) 재생이 안 되면 파일 주소로 바로 튼다.
function loadSound(direct = false) {
    prepareSounds();
    const id = chosenSound();
    const url = (!direct && soundUrls[id]) || alarmFile(id);
    player ||= new Audio();
    player.preload = 'auto';
    if (player.src !== url) player.src = url;
    // ambient는 무음 스위치를 따르고 듣던 음악과 섞인다.
    const type = ringsInSilent() ? 'playback' : 'ambient';
    try { if (navigator.audioSession && navigator.audioSession.type !== type) navigator.audioSession.type = type; } catch { /* 지원하지 않는 값이면 기본 동작 */ }
}
let ringId = 0;    // 울리는 중인 알림 번호. 멈추면 바뀌어 다시 시도하지 않는다
let stale = false; // 화면을 벗어났다 왔다 — 아이폰이 소리를 끊었을 수 있어 다음에 누를 때 조용히 다시 연다
// 아이폰은 누른 순간에 한 번 재생한 플레이어만 나중에 스스로 울릴 수 있다. 음소거로 재생했다 바로 멈춘다.
function unlockSound() {
    if ((unlocked && !stale) || unlocking) return;
    if (player && !player.paused && !player.muted && player.currentTime > 0) return; // 지금 울리는 중
    ringId++;
    loadSound();
    unlocking = true;
    player.muted = true;
    // 재생 응답이 영영 안 오는 경우가 있어 다음에 누를 때 다시 열 수 있게 푼다.
    const giveUp = setTimeout(() => { unlocking = false; }, 1500);
    player.play().then(() => {
        unlocked = true;
        stale = false;
        if (player.muted) { player.pause(); player.currentTime = 0; }
    }).catch(() => {}).finally(() => { clearTimeout(giveUp); unlocking = false; if (session) draw(); });
}
// 새로고침 뒤에는 한 번 눌러야 소리가 다시 열린다.
const soundBlocked = () => !unlocked;
function stopRinging() {
    ringId++;
    if (player && !unlocking) player.pause();
}
// 틀었다고 끝내지 않고 실제로 소리가 나아가는지 보고, 아니면 다시 튼다(전화·다른 앱·화면 접기로 끊긴 경우).
function beep(attempt = 0) {
    const id = ++ringId;
    loadSound(attempt % 2 === 1);
    unlocking = false; // 준비용 재생이 진행 중이면 그대로 실제 재생으로 바꾼다
    player.muted = false;
    player.currentTime = 0;
    player.play().then(() => { unlocked = true; stale = false; }).catch(() => {});
    let before = -1;
    setTimeout(() => { before = player.currentTime; }, 500);
    setTimeout(() => {
        if (id !== ringId || (!player.paused && player.currentTime > before)) return;
        if (attempt < RING_RETRIES) { beep(attempt + 1); return; }
        unlocked = false;
        if (session) draw();
    }, 900);
}
function ring() {
    beep();
    navigator.vibrate?.([300, 150, 300, 150, 500]);
}
let sleepy = false; // 화면 켜짐 유지가 안 되는 상태(저전력 모드 등) — 화면이 꺼지면 울리지 않는다고 알린다
function setSleepy(value) {
    if (sleepy === value) return;
    sleepy = value;
    if (session) draw();
}
async function keepAwake() {
    if (!navigator.wakeLock) setSleepy(true);
    if (wakeLock || wakePending || !navigator.wakeLock || document.visibilityState !== 'visible') return;
    wakePending = true;
    try {
        const lock = await navigator.wakeLock.request('screen');
        if (!session) { lock.release().catch(() => {}); return; }
        wakeLock = lock;
        setSleepy(false);
        lock.addEventListener('release', () => { if (wakeLock === lock) wakeLock = null; });
    } catch { if (document.visibilityState === 'visible') setSleepy(true); } finally { wakePending = false; }
}
function letSleep() {
    wakeLock?.release().catch(() => {});
    wakeLock = null;
}

// ── 세션 ──
let late = false;  // 이번 휴식 알림이 늦게 울렸는가
let picked = null; // 위쪽 세트 버튼으로 골라 고치는 중인 세트. null이면 방금 한 세트(휴식)나 이번 세트
const shownSet = now => picked ?? editIndex(session, now);
function pickSet(index) {
    if (!session || saving) return;
    const edit = $('workoutTimerEdit');
    // 아이폰은 버튼을 눌러도 입력칸 포커스가 남아 수정칸이 바뀌지 않는다.
    if (edit.contains(document.activeElement)) document.activeElement.blur();
    picked = index;
    drawPanel();
    if (index !== null) edit.scrollIntoView({ block: 'nearest' });
}
function setSession(next) {
    if (!next?.restEndAt || next.restEndAt !== session?.restEndAt) late = false;
    if (next?.done !== session?.done) picked = null; // 세트를 완료·취소하면 원래 흐름으로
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
        late = now - session.restEndAt > LATE_ALARM_MS;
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
    if ($('workoutTimerMemo')) $('workoutTimerMemo').value = ''; // 다음 종목으로 넘어가지 않게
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
// 단위를 바꾸고 값을 안 적은 세트가 있으면 그 칸으로 데려가고 true.
function askBlankIntensity(count) {
    session = fillFollowing(session); // 아이폰은 버튼을 눌러도 입력칸 포커스가 남는다
    const blank = blankIntensityIndex(session, count);
    if (blank < 0) return false;
    pickSet(blank);
    alert(`${blank + 1}세트의 강도를 입력해주세요.`);
    $('workoutTimerEdit').querySelector('input')?.focus();
    return true;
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
    if (askBlankIntensity(session.done + 1)) return;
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
    if (!session?.done || saving || askBlankIntensity(session.done)) return;
    if (confirm(`${session.done}세트로 운동을 끝내고 저장할까요?`)) {
        addMemo(); // 적어만 두고 추가를 안 누른 메모도 남긴다
        saveSets(session.done);
    }
}

// 훈련일지의 '내 운동 메모'에 한 줄 추가한다. 저장은 기존 addMemoItem(records.js) 그대로.
let memoAddedTimer = null;
function addMemo() {
    const input = $('workoutTimerMemo');
    const text = input?.value.trim();
    if (!text || !session || !window.addMemoItem) return false;
    window.addMemoItem(session.exercise, text);
    input.value = '';
    $('workoutTimerMemoDone').textContent = '✓ 메모가 추가됐어요';
    clearTimeout(memoAddedTimer);
    memoAddedTimer = setTimeout(() => { $('workoutTimerMemoDone').textContent = ''; }, 2500);
    drawMemos();
    return true;
}
// 메모 보기 — 기록 카드와 같은 읽기 전용 목록. 고치기·체크는 훈련일지 메모 카드에서 한다.
const pinnedMemo = () => state.pinnedExercises.find(memo => memo.exercise === session.exercise);
function drawMemos() {
    const pinned = pinnedMemo();
    const count = memoItems(pinned).length;
    $('workoutTimerMemoOpen').textContent = count ? `메모 보기 ${count}` : '메모 보기';
    if ($('workoutTimerMemoSheet').hidden) return;
    $('workoutTimerMemoTitle').textContent = `${session.exercise} 메모`;
    $('workoutTimerMemoList').innerHTML = coachChecklistListHTML(state.coachPinnedMemos, session.exercise) + memoListHTML(pinned)
        || '<p>아직 남긴 메모가 없어요.</p>';
}
function showMemos(open) {
    const sheet = $('workoutTimerMemoSheet');
    if (!session || sheet.hidden === !open) return;
    sheet.hidden = !open;
    drawMemos();
    $(open ? 'workoutTimerMemoClose' : 'workoutTimerMemoOpen').focus({ preventScroll: true });
}

// ── 입력칸 아래 시작 카드 ──
const restOptions = rest => `${REST_PRESETS.map(seconds => `<option value="${seconds}" ${seconds === rest ? 'selected' : ''}>${formatRest(seconds)}</option>`).join('')}<option value="custom" ${rest && !REST_PRESETS.includes(rest) ? 'selected' : ''}>직접 입력</option>`;
const soundOptions = () => ALARM_SOUNDS.map(({ id, name }) => `<option value="${id}" ${id === chosenSound() ? 'selected' : ''}>${name}</option>`).join('');
// 시작 카드와 타이머 화면이 같은 값을 쓴다. 고르면 바로 들려준다.
function pickSound(event) {
    write(SOUND_KEY, event.target.value);
    ring();
}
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
            <select id="workoutTimerRest">${restOptions(rest)}</select>
            <span id="workoutTimerCustomWrap" ${custom ? '' : 'hidden'}><input id="workoutTimerRestCustom" type="number" inputmode="numeric" min="${MIN_REST}" max="${MAX_REST}" value="${rest}" aria-label="휴식 시간(초)"> 초</span>
        </div>
        <div class="workout-timer-rest">
            <label for="workoutTimerSoundPick">알림 소리</label>
            <select id="workoutTimerSoundPick">${soundOptions()}</select>
            <button type="button" id="workoutTimerSound">소리 듣기</button>
        </div>
        <button type="button" class="workout-timer-start" id="workoutTimerStart">타이머로 운동 시작</button>
        ${canRingInSilent() ? `<label class="student-pain-label workout-timer-silent"><input type="checkbox" id="workoutTimerSilent" ${ringsInSilent() ? 'checked' : ''}> 무음 모드에서도 울리기</label>` : ''}
        <p class="student-help">1세트만 입력해도 돼요. 여러 세트를 채워 두면 목표 세트가 되고, 완료한 만큼만 기록돼요.</p>
        <p class="student-help">휴식 알림은 이 화면을 켜 둔 동안 울려요.${canRingInSilent() ? ' 음악을 들을 때 알림에 음악이 멈추면 무음 모드 울리기를 꺼주세요.' : ''}</p>`;
    $('workoutTimerSilent')?.addEventListener('change', event => write(SILENT_KEY, event.target.checked));
    $('workoutTimerRest').addEventListener('change', event => {
        $('workoutTimerCustomWrap').hidden = event.target.value !== 'custom';
        if (event.target.value === 'custom') $('workoutTimerRestCustom').focus();
    });
    $('workoutTimerSoundPick').addEventListener('change', pickSound);
    $('workoutTimerSound').addEventListener('click', ring);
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
            <header><h2 id="workoutTimerTitle"></h2><button type="button" id="workoutTimerMemoOpen" aria-haspopup="dialog"></button><button type="button" id="workoutTimerMinimize">접기</button></header>
            <p id="workoutTimerProgress"></p>
            <div id="workoutTimerDots" role="group" aria-label="고칠 세트 선택"></div>
            <div class="workout-timer-main">
                <p id="workoutTimerLabel" role="status"></p>
                <p id="workoutTimerBig"></p>
                <p id="workoutTimerNext"></p>
                <div id="workoutTimerAdjust"><button type="button" data-delta="-15">−15초</button><button type="button" data-delta="15">+15초</button></div>
                <button type="button" id="workoutTimerUndo"></button>
            </div>
            <div id="workoutTimerEdit"></div>
            <button type="button" id="workoutTimerEditDone">수정 마치기</button>
            <div id="workoutTimerMemoRow"><input type="text" id="workoutTimerMemo" maxlength="200" placeholder="메모 한 줄 추가" aria-label="내 운동 메모 한 줄 추가"><button type="button" id="workoutTimerMemoAdd">추가</button><p id="workoutTimerMemoDone" role="status"></p></div>
            <div class="workout-timer-rest workout-timer-sound" id="workoutTimerPanelRestRow">
                <label for="workoutTimerPanelRest">휴식 시간</label>
                <select id="workoutTimerPanelRest">${restOptions()}</select>
                <span id="workoutTimerPanelCustomWrap"><input id="workoutTimerPanelRestCustom" type="number" inputmode="numeric" min="${MIN_REST}" max="${MAX_REST}" aria-label="휴식 시간(초)"> 초</span>
            </div>
            <div class="workout-timer-rest workout-timer-sound">
                <label for="workoutTimerPanelSound">알림 소리</label>
                <select id="workoutTimerPanelSound">${soundOptions()}</select>
                <button type="button" id="workoutTimerPanelListen">소리 듣기</button>
            </div>
        </div>
        <footer>
            <button type="button" id="workoutTimerMain"></button>
            <button type="button" id="workoutTimerFinish"></button>
            <button type="button" id="workoutTimerStop">기록 없이 끝내기</button>
        </footer>
        <div id="workoutTimerMemoSheet" role="dialog" aria-modal="true" aria-labelledby="workoutTimerMemoTitle" hidden>
            <div><h3 id="workoutTimerMemoTitle"></h3><div id="workoutTimerMemoList"></div><button type="button" id="workoutTimerMemoClose">닫기</button></div>
        </div>`;
    const bar = document.createElement('button');
    bar.type = 'button';
    bar.id = 'workoutTimerBar';
    document.body.append(panel, bar);

    bar.addEventListener('click', () => { unlockSound(); if (session) setSession({ ...session, minimized: false }); });
    $('workoutTimerMinimize').addEventListener('click', () => { if (session) setSession({ ...session, minimized: true }); });
    $('workoutTimerMain').addEventListener('click', onMainButton);
    $('workoutTimerUndo').addEventListener('click', () => {
        // 초기화 직후 한 번 더 눌러 앞 세트까지 취소되는 것을 막는다.
        if (!session || saving || Date.now() - phaseChangedAt < TAP_GUARD_MS) return;
        stopRinging();
        setSession(undoSet(session, Date.now()));
    });
    $('workoutTimerDots').addEventListener('click', event => {
        const button = event.target.closest('button');
        if (button) pickSet(picked === Number(button.dataset.set) ? null : Number(button.dataset.set));
    });
    $('workoutTimerPanelRest').addEventListener('change', event => {
        if (event.target.value !== 'custom') { applyRest(event.target.value); return; }
        $('workoutTimerPanelCustomWrap').hidden = false;
        $('workoutTimerPanelRestCustom').value = session.restSec;
        $('workoutTimerPanelRestCustom').focus();
    });
    $('workoutTimerPanelRestCustom').addEventListener('change', event => { if (event.target.value) applyRest(event.target.value); });
    $('workoutTimerPanelRestCustom').addEventListener('blur', () => { if (session) drawRest(true); });
    $('workoutTimerPanelSound').addEventListener('change', pickSound);
    $('workoutTimerPanelListen').addEventListener('click', ring);
    $('workoutTimerEditDone').addEventListener('click', () => pickSet(null));
    $('workoutTimerMemoAdd').addEventListener('click', () => { if (!addMemo()) $('workoutTimerMemo').focus(); });
    $('workoutTimerMemo').addEventListener('keydown', event => {
        if (event.key === 'Enter' && !event.isComposing) { event.preventDefault(); addMemo(); }
    });
    $('workoutTimerMemoOpen').addEventListener('click', () => showMemos(true));
    $('workoutTimerMemoClose').addEventListener('click', () => showMemos(false));
    $('workoutTimerMemoSheet').addEventListener('click', event => { if (event.target === event.currentTarget) showMemos(false); });
    $('workoutTimerStop').addEventListener('click', stopWithoutSaving);
    $('workoutTimerFinish').addEventListener('click', finishAndSave);
    $('workoutTimerAdjust').addEventListener('click', event => {
        const delta = Number(event.target.dataset?.delta);
        if (delta && session) setSession(adjustRest(session, delta, Date.now()));
    });
    $('workoutTimerEdit').addEventListener('input', onEditInput);
    $('workoutTimerEdit').addEventListener('focusout', () => setTimeout(() => {
        if (!session || $('workoutTimerEdit').contains(document.activeElement)) return;
        session = fillFollowing(session);
        write(sessionKey(), session);
        drawEdit(Date.now());
        drawClock(Date.now());
    }, 0));
    panel.addEventListener('keydown', event => {
        if (event.key === 'Escape' && !$('workoutTimerMemoSheet').hidden) showMemos(false);
        else if (event.key === 'Escape' && session) setSession({ ...session, minimized: true });
    });
}
function applyRest(value) {
    if (!session || saving) return;
    const seconds = clampRest(value);
    rememberRest(session.exercise, seconds);
    setSession(changeRest(session, seconds, Date.now()));
    drawRest(true);
}
function drawRest(force = false) {
    if (!force && $('workoutTimerPanelRestRow').contains(document.activeElement)) return; // 고르는 중에는 건드리지 않는다
    const custom = !REST_PRESETS.includes(session.restSec);
    $('workoutTimerPanelRest').value = custom ? 'custom' : session.restSec;
    $('workoutTimerPanelCustomWrap').hidden = !custom;
    $('workoutTimerPanelRestCustom').value = session.restSec;
}
function onEditInput(event) {
    const { field, index } = event.target.dataset;
    const old = session?.sets[index];
    if (!field || !old) return;
    if (field === 'intensity.unit') {
        session = changeIntensityUnit(session, Number(index), event.target.value);
        write(sessionKey(), session);
        drawEdit(Date.now(), true);
        drawClock(Date.now());
        $('workoutTimerEdit').querySelector('[data-field="intensity.value"]')?.focus();
        return;
    }
    const [group, key] = field.split('.');
    const edited = sanitizeSet({ ...old, [group]: { ...old[group], [key]: event.target.value } });
    if (event.target.value !== edited[group][key]) event.target.value = edited[group][key];
    if (!edited[group][key]) return; // 비운 값은 저장하지 않는다 — 칸을 벗어나면 이전 값이 돌아온다
    session = editSet(session, Number(index), edited);
    write(sessionKey(), session);
    drawClock(Date.now());
}
function drawEdit(now, force = false) {
    const edit = $('workoutTimerEdit');
    if (!edit || (!force && edit.contains(document.activeElement))) return; // 입력 중이면 칸을 벗어난 뒤 갱신
    const index = shownSet(now);
    const set = session.sets[index];
    edit.dataset.index = index;
    const field = (name, value, unit) => `<label><input type="text" inputmode="decimal" data-field="${name}" data-index="${index}" value="${escapeHTML(value)}" aria-label="${index + 1}세트 ${escapeHTML(unit)}"> ${escapeHTML(unit)}</label>`;
    const { intensity, reps } = set;
    const title = picked !== null ? `${index + 1}세트 수정 중 · 고치면 바로 반영돼요`
        : `${phaseOf(session, now) === 'work' ? '' : '방금 한 '}${index + 1}세트 · 다르게 했다면 고쳐주세요`;
    const unitSelect = `<select data-field="intensity.unit" data-index="${index}" aria-label="${index + 1}세트 강도 단위">${INTENSITY_UNITS.map(unit => `<option ${unit === intensity.unit ? 'selected' : ''}>${unit}</option>`).join('')}</select>`;
    edit.innerHTML = `<p>${title}</p><div><span class="workout-timer-intensity">${
        intensity.unit === '맨몸' ? '' : `<input type="text" inputmode="${intensity.unit === 'kg' ? 'decimal' : 'text'}" data-field="intensity.value" data-index="${index}" value="${escapeHTML(intensity.value)}" aria-label="${index + 1}세트 강도(${escapeHTML(intensity.unit)})">`
    }${unitSelect}</span>${reps.unit === '초 x 회' ? field('reps.value', reps.value, '초') + field('reps.count', reps.count || '', '회') : field('reps.value', reps.value, reps.unit)}</div>`;
}
function drawClock(now) {
    const phase = phaseOf(session, now);
    if (phase !== shownPhase) { draw(); return; }
    if ($('workoutTimerEdit').dataset.index !== String(shownSet(now))) drawEdit(now); // 입력 중에 휴식이 끝났던 경우
    const next = session.sets[session.done];
    const over = session.restEndAt && phase === 'work' ? now - session.restEndAt : null;
    const clock = phase === 'rest' ? formatClock(session.restEndAt - now) : '';
    const overClock = over === null ? '' : `+${formatClock(Math.floor(over / 1000) * 1000)}`;
    const text = (id, value) => { const element = $(id); if (element.textContent !== value) element.textContent = value; };
    text('workoutTimerBig', phase === 'rest' ? clock : setSummary(next));
    text('workoutTimerNext', phase === 'rest' ? `다음 ${session.done + 1}세트 · ${setSummary(next)}` : over === null ? '세트를 끝낸 뒤 완료를 누르면 휴식이 시작돼요' : `휴식 끝난 지 ${overClock}${late ? ' · 화면이 꺼지거나 다른 앱을 보면 바로 울리지 않아요' : ''}`);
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
        if (!open) $('workoutTimerMemoSheet').hidden = true;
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
// 버튼을 새로 만들지 않고 고쳐 쓴다 — 입력칸을 벗어나며 누른 탭이 사라지지 않게.
function drawSetButtons(now) {
    const box = $('workoutTimerDots');
    const dots = setDots(session);
    while (box.children.length > dots.length) box.lastChild.remove();
    while (box.children.length < dots.length) {
        const button = document.createElement('button');
        button.type = 'button';
        button.dataset.set = box.children.length;
        button.innerHTML = `<i>${box.children.length + 1}</i>`;
        box.append(button);
    }
    box.style.setProperty('--sets', box.children.length); // 많아지면 간격을 줄여 한 줄에 담는다
    [...box.children].forEach((button, index) => {
        button.className = dots[index];
        button.setAttribute('aria-pressed', String(index === shownSet(now)));
        button.setAttribute('aria-label', `${index + 1}세트 고치기`);
    });
}
function drawPanel() {
    const now = Date.now();
    const phase = phaseOf(session, now);
    if (phase !== shownPhase) { shownPhase = phase; phaseChangedAt = now; }
    const restOver = phase === 'work' && Boolean(session.restEndAt);
    $('workoutTimerPanel').dataset.phase = restOver ? 'over' : phase;
    $('workoutTimerBar').dataset.phase = restOver ? 'over' : phase;
    $('workoutTimerTitle').textContent = session.exercise;
    $('workoutTimerProgress').textContent = progressText(session);
    drawSetButtons(now);
    drawMemos();
    drawRest();
    const sound = $('workoutTimerPanelSound');
    if (sound !== document.activeElement) sound.value = chosenSound(); // 고르는 중에는 건드리지 않는다
    $('workoutTimerLabel').textContent = phase === 'rest' ? (soundBlocked() ? '휴식 중 · 화면을 누르면 소리가 켜져요' : sleepy ? '휴식 중 · 화면이 꺼지지 않게 해주세요' : '휴식 중') : restOver ? `휴식 끝! ${session.done + 1}세트 시작하세요` : `${session.done + 1}세트`;
    $('workoutTimerAdjust').hidden = phase !== 'rest';
    $('workoutTimerEditDone').hidden = picked === null;
    $('workoutTimerMemoRow').hidden = !session.done;
    $('workoutTimerUndo').hidden = !session.done || picked !== null;
    $('workoutTimerUndo').textContent = phase === 'rest' ? `↺ 타이머 초기화 · ${session.done}세트 다시 하기` : `${session.done}세트 완료 취소`;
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
    picked = null;
    user = null;
    draw();
}
export function mountWorkoutTimer() {
    unmountWorkoutTimer();
    if (!state.currentUser || state.isCoach) return;
    user = state.currentUser;
    prepareSounds();
    session = restoreSession(read(sessionKey()), localDate());
    // 오래 놔둔 운동은 화면을 덮지 않고 아래 줄로만 알린다.
    if (session && Date.now() - Math.max(session.lastActionAt || 0, session.restEndAt || 0) > AWAKE_LIMIT_MS) session = { ...session, minimized: true };
    draw();
    if (session) startTicking();
}

if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', () => {
        if (document.visibilityState !== 'visible') { stale = true; return; }
        tick();
    });
    // 아이폰 사파리는 빈 곳을 누르면 click이 생기지 않아 touchend도 함께 듣는다.
    for (const type of ['touchend', 'click']) document.addEventListener(type, () => { if (session && (soundBlocked() || stale)) unlockSound(); }, true);
    window.addEventListener('popstate', () => { if (session && !session.minimized) setSession({ ...session, minimized: true }); });
}
