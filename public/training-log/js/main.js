import * as Admin from './modules/admin.js?v=20260925-student-ux';
import { renderLoginScreen, renderStudentScreen, renderCoachScreen, renderAdminModalHTML, renderStampModalHTML } from './ui.js?v=20261222-escape';

import { state, db, firebaseInitialized } from './state.js';
import { loadSavedLogin } from './utils.js';
// Import all functions to expose to window
import * as Auth from './modules/auth.js?v=20261230-set-detail';
import * as Sets from './modules/sets.js?v=20260925-student-ux';
import * as Records from './modules/records.js?v=20261230-set-detail';
import * as Calendar from './modules/calendar.js?v=20261023-memo-checklist';
import * as Coach from './modules/coach.js?v=20261230-set-detail';
import * as Stamp from './modules/stamp.js?v=20261014-analytics';
import * as OneRM from './modules/onerm.js?v=20261228-local-date';
import * as StudentWorkspace from './modules/student-workspace.js?v=20261224-first-set';
import * as WorkoutTimer from './modules/workout-timer.js?v=20261223-timer-memo-2';
import { syncCoachRenewalPush, stopCoachRenewalPush } from './coachRenewalPush.js?v=20261016-renewal-today-only';
import { syncContractNotice } from './contract-notice.js?v=20261231-contract-notice';

// ============================================
// Auto Save Logic (DOM Dependent)
// ============================================

window.autoSaveFormData = function () {
    StudentWorkspace.saveStudentDraft();
    window.updatePinButton?.();
};
function loadAutoSavedData() {
    // Drafts are restored deliberately when opening their writing date/exercise.
    StudentWorkspace.updateStudentStartButton();
}
window.clearAutoSave = function () {
    // Kept for older modules; successful saves clear only that date/exercise draft.
    if (state.currentUser) localStorage.removeItem(`autoSave_${state.currentUser}`);
};

// Navigate back to timetable app while preserving login session
window.navigateToTimetable = function () {
    // Set a one-time flag for auto-login (using sessionStorage for single use)
    sessionStorage.setItem('quickReturn', 'true');

    // Also ensure credentials are available for auto-login
    const savedUser = localStorage.getItem('savedUser');
    if (savedUser) {
        try {
            const user = JSON.parse(savedUser);
            const credentials = {
                username: user.name,
                password: user.password,
                autoLogin: true // Enable auto-login temporarily
            };
            localStorage.setItem('login_credentials', JSON.stringify(credentials));
        } catch (err) {
            console.error('Failed to prepare credentials:', err);
        }
    }

    // Navigate back to timetable app
    window.location.href = '/timetablemanager/';
}

// ============================================
// Bottom Navigation
// ============================================

window.bottomNavNavigate = function (page) {
    if (page === 'training-log') { if (!state.isCoach) StudentWorkspace.showStudentCalendar(); return; }
    StudentWorkspace.saveStudentDraft();

    // Prepare credentials for auto-login back in React app
    sessionStorage.setItem('quickReturn', 'true');
    const savedUser = localStorage.getItem('savedUser');
    if (savedUser) {
        try {
            const user = JSON.parse(savedUser);
            const credentials = {
                username: user.name,
                password: user.password,
                autoLogin: true
            };
            localStorage.setItem('login_credentials', JSON.stringify(credentials));
        } catch (err) {
            console.error('Failed to prepare credentials:', err);
        }
    }

    // Store target page so React app navigates there after auto-login
    sessionStorage.setItem('targetPage', page);
    window.location.href = '/timetablemanager/';
}

function updateBottomNav() {
    const nav = document.getElementById('bottomNav');
    if (!nav) return;

    if (!state.currentUser) {
        nav.style.display = 'none';
        return;
    }

    nav.style.display = 'flex';

    nav.dataset.role = state.isCoach ? 'coach' : 'student';
    nav.querySelectorAll('.bottom-nav-tab').forEach(tab => {
        if (tab.dataset.page === 'training-log') tab.setAttribute('aria-current', 'page');
        else tab.removeAttribute('aria-current');
    });
    const scheduleLabel = nav.querySelector('[data-page="schedule"] .tab-label');
    if (scheduleLabel) scheduleLabel.textContent = state.isCoach ? '시간표' : '내 수업';

    // Show/hide role-specific tabs
    const coachTabs = nav.querySelectorAll('.coach-tab');
    const studentTabs = nav.querySelectorAll('.student-tab');

    coachTabs.forEach(tab => {
        tab.style.display = state.isCoach ? 'flex' : 'none';
    });
    studentTabs.forEach(tab => {
        tab.style.display = state.isCoach ? 'none' : 'flex';
    });
}

// ============================================
// Utility / Helper UI Updates
// ============================================

window.updatePinButton = function () {
    // Button removed from UI, so this function does nothing.
    // Kept to prevent errors if called from other modules.
}

function setupCoachMemosListener() {
    if (!state.currentUser || state.isCoach || !firebaseInitialized || !db) return;

    if (state.coachMemosUnsubscribe) state.coachMemosUnsubscribe();

    state.coachMemosUnsubscribe = db.collection('coachPinnedMemos')
        .doc(state.currentUser)
        .onSnapshot((doc) => {
            if (doc.exists) {
                state.coachPinnedMemos = doc.data().memos || [];
            } else {
                state.coachPinnedMemos = [];
            }
            Records.updatePinnedDisplay(false);
        }, (error) => {
            console.error('❌ 코치 메모 리스너 오류:', error);
        });
}

function setupStudentPinnedMemosListener() {
    console.log('Hooking up listener for:', state.currentUser);

    if (!state.currentUser) { console.error('No currentUser'); return; }
    if (state.isCoach) { console.log('Is coach, skipping'); return; }
    if (!db) { console.error('No DB'); return; }

    console.log('Listener checks passed. Attaching to:', state.currentUser);

    if (state.studentPinnedMemosUnsubscribe) state.studentPinnedMemosUnsubscribe();

    state.studentPinnedMemosUnsubscribe = db.collection('pinnedMemos')
        .doc(state.currentUser)
        .onSnapshot((doc) => {
            if (doc.exists) {
                const data = doc.data();
                console.log('🔥 Realtime Update detected:', data);
                state.pinnedExercises = data.memos || [];

                console.log('✅ Updated state.pinnedExercises:', state.pinnedExercises);

                // 동기화: 최신 데이터를 로컬 스토리지에도 저장 (오프라인/빠른 로드용)
                localStorage.setItem(`pinnedExercises_${state.currentUser}`, JSON.stringify(state.pinnedExercises));
            } else {
                // 문서가 없으면(삭제됨) 빈 배열
                // state.pinnedExercises = []; 
                // 주의: 네트워크 오류로 일시적으로 없을 수도 있으므로 신중해야 하지만,
                // 코치/사용자가 삭제했다면 반영해야 함. 일단 유지.
            }
            Records.updatePinnedDisplay(false);
        }, (error) => {
            console.error('❌ 수강생 메모 리스너 오류:', error);
        });
}

// 화면 뼈대만 그린다 — Firestore 조회는 하지 않는다.
// 규칙이 signedIn을 요구하므로 데이터는 인증(autoLogin)이 끝난 뒤 render()가 채운다.
function paintShell() {
    const app = document.getElementById('app');
    if (!app) return;
    updateBottomNav();
    app.innerHTML = state.isCoach
        ? renderCoachScreen() + renderAdminModalHTML() + renderStampModalHTML()
        : renderStudentScreen();
}

window.render = async function () {
    const app = document.getElementById('app');
    if (!app) return;

    syncCoachRenewalPush();
    syncContractNotice(db, state.isCoach ? null : state.currentUser);
    updateBottomNav();
    WorkoutTimer.unmountWorkoutTimer(); // 로그아웃·계정 전환 시 남은 타이머 화면 제거

    if (!state.currentUser) {
        app.innerHTML = renderLoginScreen();
    } else if (state.isCoach) {
        app.innerHTML = renderCoachScreen() + renderAdminModalHTML() + renderStampModalHTML();

        // * Default Date: Set to Today
        const today = new Date();
        const yyyy = today.getFullYear();
        const mm = String(today.getMonth() + 1).padStart(2, '0');
        const dd = String(today.getDate()).padStart(2, '0');
        state.selectedDate = `${yyyy}-${mm}-${dd}`;

        const dateInput = document.getElementById('coachDateFilter');
        if (dateInput) {
            dateInput.value = state.selectedDate;
        }

        Coach.loadStudentList(); // 완료 후 내부에서 필요 시 기록/메모 로드
        Coach.setupRealtimePinnedMemosListener();
        Admin.loadExercisesList();
    } else {
        const today = new Date();
        state.selectedDate = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
        state.calendarYear = today.getFullYear();
        state.calendarMonth = today.getMonth();
        app.innerHTML = renderStudentScreen();
        StudentWorkspace.initializeStudentWorkspace();
        Admin.loadMyCustomExercises(); // 내 개인 종목(localStorage) 로드 → 자동완성에 병합
        Sets.renderSets(); // 세트 수 드롭다운 + 기본 1세트를 폼 로드 시 바로 표시
        WorkoutTimer.mountWorkoutTimer(); // 휴식 타이머 카드 + 진행 중이던 운동 이어가기
        // 리스너는 즉시 설정 (Promise 아님)
        setupCoachMemosListener();
        setupStudentPinnedMemosListener(); // 실시간 내 메모(코멘트 포함) 리스너

        // Firestore 쿼리 병렬 실행
        await Promise.all([
            Records.loadMyRecords(),
            Calendar.renderCalendar(),
            Admin.loadExercisesList(), // Load exercises for Datalist
        ]);

        Records.updatePinnedDisplay(false);
        Records.loadMyXpState(); // 레벨(XP) 상태 로드/시딩 — 기록 저장 시 증분 기준
        Stamp.loadMyStamp();
        setTimeout(loadAutoSavedData, 100);
    }
}

// ============================================
// Window Loading & Initialization
// ============================================

async function initApp() {
    // Expose all imported module functions to window
    Object.assign(window, Auth);
    Object.assign(window, Sets);
    Object.assign(window, Records);
    Object.assign(window, Calendar);
    Object.assign(window, Coach);
    Object.assign(window, Admin);
    Object.assign(window, Stamp);
    Object.assign(window, OneRM);
    Object.assign(window, StudentWorkspace);
    Object.assign(window, WorkoutTimer);
    window.stopCoachRenewalPush = stopCoachRenewalPush;

    window.loadAutoSavedData = loadAutoSavedData; // Explicitly assign local function

    // Init logic
    state.currentSets = [];

    // 코치 모드 필터 상태를 autoLogin/render 전에 미리 복원
    // (autoLogin 내부에서 render()를 호출하므로 그 전에 설정해야 함)
    const savedMemoFilter = localStorage.getItem('coachPinnedMemoFilter');
    if (savedMemoFilter === null || savedMemoFilter === 'true') {
        state.pinnedMemoFilter = true;
    }
    if (localStorage.getItem('coachPainFilter') === 'true') {
        state.painFilter = true;
    }

    // 흰 화면 제거: 저장된 세션이 있으면 인증을 기다리기 전에 뼈대부터 그린다.
    // autoLogin은 Auth 상태 복원(최대 2.5초 대기) + 실패 시 서버 재인증까지 갈 수 있는데,
    // 예전엔 그동안 #app이 통째로 비어 있어 앱 간 이동이 백지로 보였다.
    //
    // ⚠️ 그리고 나서 state를 반드시 되돌린다. 아래 판정은 예전 그대로 state.currentUser 하나뿐이고,
    // autoLogin의 반환값 같은 새 계약을 만들지 않는다 — 훈련일지 JS는 해시 없는 ES 모듈이라
    // 브라우저가 main.js와 auth.js를 따로 캐시 갱신한다. 실제로 그 조합(새 main + 옛 auth)에서
    // 코치가 로그인 화면으로 튕기고 수강생 목록이 '로딩중'에 멈췄다.
    const saved = loadSavedLogin();
    if (saved && saved.name) {
        state.currentUser = saved.name;
        state.isCoach = saved.isCoach || false;
        paintShell();
        // 명단은 캐시(localStorage)로 즉시 그린다 — autoLogin이 끝날 때까지(세션 복원 0.3초,
        // 최악은 2.5초 타임아웃 + Netlify 재로그인 3.6초) '수강생 목록 로딩 중'만 보이던 구간.
        // ⚠️ 옵셔널 호출 — 훈련일지 JS는 해시 없는 ES 모듈이라 '새 main + 옛 coach' 조합이
        //    실제로 뜬다. 없으면 그냥 예전 동작(로딩 중 표시)으로 떨어져야 한다.
        if (state.isCoach && Coach.paintCachedStudentList) Coach.paintCachedStudentList();
        state.currentUser = null;
        state.isCoach = false;
    }

    // Auto Login 먼저 시도 (성공하면 autoLogin 안에서 render()가 불려 데이터가 채워진다)
    if (!state.currentUser) {
        await Auth.autoLogin();
    }

    // autoLogin이 render()를 호출하지 않은 경우 (비로그인 상태) 렌더링
    if (!state.currentUser) {
        window.render();
    }

    console.log('✅ Web App Initialized (Fast Mode)');
}

// Run initialization as soon as DOM is ready, don't wait for images/stylesheets
if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initApp);
} else {
    initApp();
}
