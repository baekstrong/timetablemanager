import { getLoginPage } from './utils/appNavigation';
import { logoutSession } from './services/authService';

import { useState, useEffect, useRef, lazy, Suspense } from 'react';
import { GoogleSheetsProvider, useGoogleSheets } from './contexts/GoogleSheetsContext';
import Login from './components/Login';
import PageLoading from './components/PageLoading';
const Dashboard = lazy(() => import('./components/Dashboard'));
import WeeklySchedule from './components/WeeklySchedule';
import HoldingManager from './components/HoldingManager';
const HolidayManager = lazy(() => import('./components/HolidayManager'));
import StudentInfo from './components/StudentInfo';
const StudentManager = lazy(() => import('./components/StudentManager'));
import GoogleSheetsTest from './components/GoogleSheetsTest';
import NewStudentRegistration from './components/NewStudentRegistration';
const CoachNewStudents = lazy(() => import('./components/CoachNewStudents'));
import ContractView from './components/ContractView';
// recharts(gzip 기준 번들의 ~30%)를 쓰는 화면만 lazy 분리 — 초기 번들에서 제외
const Ranking = lazy(() => import('./components/Ranking'));
const AnalyticsDashboard = lazy(() => import('./components/AnalyticsDashboard'));
import BottomNav from './components/BottomNav';
import WorkoutTimerResume from './components/WorkoutTimerResume';
import ImpersonationBanner from './components/ImpersonationBanner';
import UpdateBanner from './components/UpdateBanner';
import StudentGrowthModal from './components/StudentGrowthModal';
import WorkoutDaysCelebration from './components/WorkoutDaysCelebration';
import RenewalContractPopup from './components/RenewalContractPopup';
import { contractNoticeSession } from './utils/courseNoticeSession';
import CoachRenewalReminder from './features/today/CoachRenewalReminder';
import { useStudentGrowth } from './hooks/useStudentGrowth';
import { startVersionCheck } from './utils/versionCheck';
import { createVisibleTask } from './utils/visibleTask';
import { getPendingRegistrationCount, getActiveWaitlistRequests, getPendingContractForStudent, subscribePendingContract, getLatestPostCreatedAt, getNewStudentRegistrations, isMonthlyStampDone } from './services/firebaseService';
import { doc, getDoc } from 'firebase/firestore';
import { db } from './config/firebase';
import './App.css';

const IMPERSONATION_STORAGE_KEY = 'impersonation_origin';
const NOTIFICATION_POLL_INTERVAL = 15 * 60 * 1000;

// 본인 등록은 오늘 활성인 행이 없으면 과거 시트까지 확인한다.
// 정지 후 재개한 등록은 오래된 결제월에 남고, 최근 시트에는 다음 등록만 있을 수 있다.
const STUDENT_LOOKUP = { requireActive: true };

function AppContent() {
  const [user, setUser] = useState(null);
  const [studentData, setStudentData] = useState(null);
  const studentLookupRequest = useRef(0);
  const [currentPage, setCurrentPage] = useState('login');
  const [holdingInitialDate, setHoldingInitialDate] = useState('');
  const [newStudentFilter, setNewStudentFilter] = useState('approved');
  const [newStudentApproveId, setNewStudentApproveId] = useState('');
  const [calendarDay, setCalendarDay] = useState(() => new Date().toLocaleDateString('sv-SE'));
  useEffect(() => {
    const timer = setInterval(() => setCalendarDay(new Date().toLocaleDateString('sv-SE')), 30_000);
    return () => clearInterval(timer);
  }, []);

  // 알림 클릭 → 그 글로 이동. 앱이 이미 떠 있으면 서비스워커가 메시지로 알려준다
  // (콜드 스타트는 주소의 ?post= 를 Dashboard가 직접 읽는다)
  const [deepLinkPost, setDeepLinkPost] = useState(null);
  useEffect(() => {
    const sw = navigator.serviceWorker;
    if (!sw) return;
    const onMessage = (e) => {
      if (e.data?.type !== 'notificationClick') return;
      if (e.data.page) { setCurrentPage(e.data.page); return; }
      if (e.data.postId) { setDeepLinkPost(e.data.postId); setCurrentPage('dashboard'); }
    };
    sw.addEventListener('message', onMessage);
    return () => sw.removeEventListener('message', onMessage);
  }, []);
  const [rankingInitialTab, setRankingInitialTab] = useState('ranking');
  const [rankingInitialStudent, setRankingInitialStudent] = useState('');
  const [impersonationOrigin, setImpersonationOrigin] = useState(null); // 코치 본체 (빙의 중일 때만 채워짐)
  const [hasNewStudentNotification, setHasNewStudentNotification] = useState(false);
  const [studentTransfers, setStudentTransfers] = useState({ name: '', entries: [] });
  const hasWaitlistNotification = studentTransfers.name === user?.username && studentTransfers.entries.some(item => item.status === 'notified');
  const [pendingContract, setPendingContract] = useState(null);
  const [dismissedContractId, setDismissedContractId] = useState('');
  const hasContractNotification = Boolean(pendingContract);
  const [hasNewPostNotification, setHasNewPostNotification] = useState(false);
  const [hasStampPendingNotification, setHasStampPendingNotification] = useState(false);
  const [isStudentDataLoading, setIsStudentDataLoading] = useState(false);
  const [updateAvailable, setUpdateAvailable] = useState(false);
  const { findStudentAcrossSheets, students, loading: sheetsLoading } = useGoogleSheets();
  const growthGender = (students?.find(student => (student['이름'] || '').trim() === user?.username && (student['성별'] || '').trim())?.['성별'] || '').trim();
  let growthReadOnly = Boolean(impersonationOrigin);
  // 빙의 복원 effect보다 먼저 시작되는 조회도 본인 미확인 알림을 소비하지 않는다.
  try { growthReadOnly ||= JSON.parse(sessionStorage.getItem(IMPERSONATION_STORAGE_KEY) || 'null')?.impersonatedName === user?.username && Boolean(user?.username); }
  catch { /* 저장소를 사용할 수 없으면 현재 메모리의 빙의 상태를 따른다. */ }
  const studentGrowth = useStudentGrowth({ user, gender: growthGender,
    ready: !sheetsLoading && Boolean(students?.length), readOnly: growthReadOnly, month: calendarDay.slice(0, 7) });

  // 새 빌드 배포 감지 → 상단 새로고침 안내 배너
  useEffect(() => {
    return startVersionCheck(() => setUpdateAvailable(true));
  }, []);

  // Poll for pending registrations (coach only)
  useEffect(() => {
    if (!user || user.role !== 'coach') return;

    const checkPending = async () => {
      try {
        const count = await getPendingRegistrationCount();
        // 대기(만석) 건 중 여석 발생한 건도 체크
        const waitlistRegs = await getNewStudentRegistrations('waitlist');
        const hasAvailable = waitlistRegs.some(r => r.hasAvailableSlots);
        setHasNewStudentNotification(count > 0 || hasAvailable);
      } catch {
        // ignore polling errors
      }
    };

    const checkPendingIfVisible = createVisibleTask(checkPending);

    checkPendingIfVisible();
    const interval = setInterval(checkPendingIfVisible, NOTIFICATION_POLL_INTERVAL);
    const onVisible = () => checkPendingIfVisible();
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      clearInterval(interval);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [user]);

  // 코치: 이번 달 도장 미완료면 훈련일지 탭에 빨간점
  useEffect(() => {
    if (!user || user.role !== 'coach') return;

    const checkStamp = async () => {
      try {
        const now = new Date();
        const monthStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
        const done = await isMonthlyStampDone(monthStr);
        setHasStampPendingNotification(!done);
      } catch {
        // ignore polling errors
      }
    };

    const checkIfVisible = createVisibleTask(checkStamp);
    checkIfVisible();
    const interval = setInterval(checkIfVisible, NOTIFICATION_POLL_INTERVAL);
    const onVisible = () => checkIfVisible();
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      clearInterval(interval);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [user]);

  const updateStudentTransfer = (id, status) => {
    setStudentTransfers(previous => ({ ...previous, entries: previous.entries.flatMap(item =>
      item.id !== id ? [item] : ['waiting', 'notified'].includes(status) ? [{ ...item, status }] : []) }));
  };

  // Poll for waitlist + contract notifications (student only)
  useEffect(() => {
    setPendingContract(null);
    if (!user || user.role === 'coach') return;

    const checkStudentNotifications = async () => {
      try {
        const [waitlist, contract] = await Promise.all([
          getActiveWaitlistRequests(user.username),
          getPendingContractForStudent(user.username)
        ]);
        setStudentTransfers({ name: user.username, entries: waitlist });
        setPendingContract(contract && contract.studentName === user.username ? contract : null);
      } catch {
        // ignore polling errors
      }
    };

    const checkStudentNotificationsIfVisible = createVisibleTask(checkStudentNotifications);
    // 계약서는 보내는 즉시 떠야 한다. 아래 주기 확인(15분·화면 복귀)은 실시간 연결이 끊겼을 때의 대비다.
    const stopContract = subscribePendingContract(user.username, setPendingContract);

    checkStudentNotificationsIfVisible();
    const interval = setInterval(checkStudentNotificationsIfVisible, NOTIFICATION_POLL_INTERVAL);
    const onVisible = () => checkStudentNotificationsIfVisible();
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      stopContract();
      clearInterval(interval);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [user]);

  // 새 게시글 알림: 전체 posts 실시간 구독 대신 최신 1건만 저빈도 조회
  useEffect(() => {
    if (!user) return;

    const checkNewPostIfVisible = createVisibleTask(async () => {
      try {
        const lastSeen = parseInt(localStorage.getItem('board_last_seen') || '0');
        const latestPostTime = await getLatestPostCreatedAt();
        setHasNewPostNotification(latestPostTime > lastSeen);
      } catch {
        // ignore polling errors
      }
    });

    checkNewPostIfVisible();
    const interval = setInterval(checkNewPostIfVisible, NOTIFICATION_POLL_INTERVAL);
    const onVisible = () => checkNewPostIfVisible();
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      clearInterval(interval);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [user]);

  const handleLogin = async (userData) => {
    studentLookupRequest.current += 1;
    setStudentData(null);
    setUser(userData);

    // Check if there's a target page from bottom nav (e.g. navigating from training log)
    const targetPage = sessionStorage.getItem('targetPage');
    if (targetPage) sessionStorage.removeItem('targetPage');
    setCurrentPage(getLoginPage({
      role: userData.role, targetPage,
      hasPost: new URLSearchParams(window.location.search).has('post'),
    }));

    if (userData.role === 'student') void loadStudentDataInBackground(userData.username);
  };

  const loadStudentDataInBackground = (studentName, { showLoading = true, throwOnError = false } = {}) => {
    const request = ++studentLookupRequest.current;
    if (showLoading) setIsStudentDataLoading(true);
    return (async () => {
      try {
        const result = await findStudentAcrossSheets(studentName, STUDENT_LOOKUP);
        if (request !== studentLookupRequest.current) return;
        if (result) setStudentData(result.student);
        else if (throwOnError) throw new Error('최신 수강 정보를 찾을 수 없습니다.');
        else console.warn('❌ Student not found in any sheet');
      } catch (error) {
        console.error('Failed to load student data:', error);
        if (throwOnError) throw error;
      } finally {
        if (request === studentLookupRequest.current) setIsStudentDataLoading(false);
      }
    })();
  };

  const refreshStudentData = () => user?.role === 'student'
    ? loadStudentDataInBackground(user.username, { showLoading: false, throwOnError: true })
    : Promise.resolve();

  const handleStartImpersonation = async (student) => {
    if (!user || user.role !== 'coach') return;
    const studentName = student?.['이름'];
    if (!studentName) return;

    const origin = user;
    setImpersonationOrigin(origin);

    // 훈련일지 서브앱이 localStorage.savedUser로 세션 판별하므로 학생 계정으로 갈아끼움
    // 원래 코치 savedUser/login_credentials는 백업해뒀다가 빙의 종료 시 복원
    // (훈련일지 복귀 시 학생 savedUser 기반으로 login_credentials를 덮어쓰므로 둘 다 백업 필요)
    const savedUserBackup = localStorage.getItem('savedUser');
    const loginCredentialsBackup = localStorage.getItem('login_credentials');
    let studentPassword = '';
    try {
      if (db) {
        const snap = await getDoc(doc(db, 'users', studentName));
        if (snap.exists()) studentPassword = snap.data()?.password || '';
      }
    } catch (err) {
      console.warn('Failed to fetch student password for impersonation:', err);
    }
    try {
      localStorage.setItem('savedUser', JSON.stringify({
        name: studentName,
        password: studentPassword,
        isCoach: false
      }));
    } catch { /* Storage may be unavailable. */ }

    try {
      sessionStorage.setItem(IMPERSONATION_STORAGE_KEY, JSON.stringify({
        originUser: origin,
        impersonatedName: studentName,
        savedUserBackup,
        loginCredentialsBackup
      }));
    } catch (err) {
      console.warn('Failed to persist impersonation:', err);
    }

    setUser({ username: studentName, role: 'student' });
    setStudentData(null);
    setCurrentPage('schedule');
    window.scrollTo(0, 0);
    loadStudentDataInBackground(studentName);
  };

  const handleExitImpersonation = () => {
    const origin = impersonationOrigin;

    // 백업해둔 코치 savedUser + login_credentials 복원
    // (훈련일지 복귀 시 학생용으로 덮어써졌을 수 있으므로 둘 다 복원)
    try {
      const raw = sessionStorage.getItem(IMPERSONATION_STORAGE_KEY);
      const parsed = raw ? JSON.parse(raw) : null;
      if (parsed?.savedUserBackup) {
        localStorage.setItem('savedUser', parsed.savedUserBackup);
      } else {
        localStorage.removeItem('savedUser');
      }
      if (parsed?.loginCredentialsBackup) {
        localStorage.setItem('login_credentials', parsed.loginCredentialsBackup);
      }
    } catch (err) {
      console.warn('Failed to restore savedUser:', err);
    }

    try { sessionStorage.removeItem(IMPERSONATION_STORAGE_KEY); } catch { /* Storage may be unavailable. */ }
    setImpersonationOrigin(null);
    setStudentData(null);
    if (origin) {
      setUser(origin);
      setCurrentPage('students');
    } else {
      setUser(null);
      setCurrentPage('login');
    }
    window.scrollTo(0, 0);
  };

  // 새로고침/훈련일지 복귀 후 빙의 상태 복원
  // - 훈련일지에서 돌아오면 login_credentials가 학생용으로 덮어써져 학생으로 auto-login 됨
  //   → user.role과 무관하게 sessionStorage에 빙의 데이터 있으면 강제로 빙의 모드로 진입
  useEffect(() => {
    if (!user) return;
    try {
      const raw = sessionStorage.getItem(IMPERSONATION_STORAGE_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw);
      if (!parsed?.impersonatedName || !parsed?.originUser) return;

      const alreadyImpersonatingTarget =
        user.role === 'student' && user.username === parsed.impersonatedName;

      if (alreadyImpersonatingTarget) {
        // 이미 빙의 대상으로 로그인되어 있음 → origin만 복원해서 배너 띄움
        if (!impersonationOrigin) {
          setImpersonationOrigin(parsed.originUser);
          if (!studentData) loadStudentDataInBackground(parsed.impersonatedName);
        }
      } else if (!impersonationOrigin) {
        // 다른 계정으로 로그인되어 있으면 빙의 대상으로 강제 전환
        setImpersonationOrigin(parsed.originUser);
        setUser({ username: parsed.impersonatedName, role: 'student' });
        setStudentData(null);
        loadStudentDataInBackground(parsed.impersonatedName);
      }
    } catch (err) {
      console.warn('Failed to restore impersonation:', err);
    }
  }, [user]);

  const handleLogout = async () => {
    try { await logoutSession(); }
    catch { window.alert('로그아웃에 실패했습니다. 다시 시도해주세요.'); return; }
    studentLookupRequest.current += 1;
    setIsStudentDataLoading(false);
    // Disable auto-login but preserve saved credentials if "Remember Me" was checked
    const savedCredentials = localStorage.getItem('login_credentials');
    if (savedCredentials) {
      try {
        const credentials = JSON.parse(savedCredentials);
        credentials.autoLogin = false; // Disable auto-login
        delete credentials.password; // 로그아웃 후에는 저장한 이름만 유지
        localStorage.setItem('login_credentials', JSON.stringify(credentials));
      } catch (err) {
        console.error('Failed to update credentials:', err);
      }
    }

    // Clear training log session to sync logout
    localStorage.removeItem('savedUser');
    localStorage.removeItem('coachSelectedStudents');
    localStorage.removeItem('trainingLogSlot');
    try { sessionStorage.removeItem('quickReturn'); sessionStorage.removeItem('targetPage'); sessionStorage.removeItem(IMPERSONATION_STORAGE_KEY); } catch { /* Storage may be unavailable. */ }

    setUser(null);
    setStudentData(null);
    setImpersonationOrigin(null);
    setCurrentPage('login');
  };

  const handleNavigate = (page, subTab, student) => {
    if (page === 'logout') { handleLogout(); return; }
    if (page === 'training-log') {
      if (subTab?.attendees && user?.role === 'coach') {
        localStorage.setItem('coachSelectedStudents', JSON.stringify(subTab.attendees));
        localStorage.setItem('trainingLogSlot', JSON.stringify({ date: calendarDay, dayLabel: ['일','월','화','수','목','금','토'][new Date().getDay()], periodId: subTab.id, names: subTab.attendees }));
      }
      window.location.assign('./training-log/index.html'); return;
    }
    if (page === 'holding') setHoldingInitialDate(typeof subTab === 'string' ? subTab : '');
    if (page === 'post') { setDeepLinkPost(subTab); setCurrentPage('dashboard'); return; }
    if (page === 'newstudents') {
      // 오늘 할 일의 신규 대기 '수강 승인'은 { filter, approveId }로 와서 그 신청의 승인 창을 연다.
      setNewStudentFilter(subTab?.filter || subTab || 'approved');
      setNewStudentApproveId(subTab?.approveId || '');
    }

    if (page === 'dashboard') {
      localStorage.setItem('board_last_seen', String(Date.now()));
      setHasNewPostNotification(false);
    }
    if (page === 'ranking') {
      setRankingInitialTab(subTab || 'ranking');
      setRankingInitialStudent(student || '');
    }
    setCurrentPage(page);
    window.scrollTo(0, 0);
  };

  const handleBackToDashboard = () => {
    setCurrentPage(user?.role === 'coach' ? 'today' : 'schedule');
    window.scrollTo(0, 0);
  };

  // Render current page
  const renderPage = () => {
    switch (currentPage) {
      case 'login':
        return <Login onLogin={handleLogin} />;

      case 'today':
        if (user?.role !== 'coach') return <WeeklySchedule key={`${user?.role}-${user?.username}-${calendarDay}`} user={user} studentData={studentData} studentGrowth={studentGrowth} pushReadOnly={growthReadOnly} isStudentDataLoading={isStudentDataLoading} onStudentDataRefresh={refreshStudentData} onNavigate={handleNavigate} hasContractNotification={hasContractNotification} studentTransfers={studentTransfers.name === user?.username ? studentTransfers.entries : null} onStudentTransferUpdate={updateStudentTransfer} />;
        return <WeeklySchedule key={`${user?.role}-${user?.username}-${calendarDay}`} user={user} studentData={studentData} onNavigate={handleNavigate} onBack={handleBackToDashboard} view="today" hasNewPostNotification={hasNewPostNotification} />;

      case 'dashboard':
        return <Dashboard user={user} onNavigate={handleNavigate} onLogout={handleLogout} deepLinkPost={deepLinkPost} onDeepLinkDone={() => setDeepLinkPost(null)} />;

      case 'schedule':
        return <WeeklySchedule key={`${user?.role}-${user?.username}-${calendarDay}`} user={user} studentData={studentData} studentGrowth={studentGrowth} pushReadOnly={growthReadOnly} isStudentDataLoading={isStudentDataLoading} onStudentDataRefresh={refreshStudentData} onBack={handleBackToDashboard} onNavigate={handleNavigate} hasContractNotification={hasContractNotification} studentTransfers={studentTransfers.name === user?.username ? studentTransfers.entries : null} onStudentTransferUpdate={updateStudentTransfer} />;

      case 'holding':
        return <HoldingManager onStudentDataRefresh={refreshStudentData} key={holdingInitialDate} initialDate={holdingInitialDate} user={user} studentData={studentData} isLoading={isStudentDataLoading} onBack={handleBackToDashboard} />;

      case 'myinfo':
        return <StudentInfo user={user} studentData={studentData} isLoading={isStudentDataLoading} isImpersonating={Boolean(impersonationOrigin)} onNavigate={handleNavigate} onLogout={handleLogout} hasPendingContract={hasContractNotification} onBack={handleBackToDashboard} />;

      case 'students':
        return <StudentManager user={user} onBack={handleBackToDashboard} onImpersonate={handleStartImpersonation} onNavigate={handleNavigate} />;

      case 'holidays':
        return <HolidayManager user={user} onBack={handleBackToDashboard} />;

      case 'newstudents':
        return <CoachNewStudents key={newStudentFilter} initialFilter={newStudentFilter} initialApproveId={newStudentApproveId} onInitialApproveDone={() => setNewStudentApproveId('')} user={user} onBack={handleBackToDashboard} />;

      case 'contractView':
        return <ContractView user={user} onBack={handleBackToDashboard} onAgreed={() => setPendingContract(null)} />;

      case 'ranking':
        return (
          <Suspense fallback={<div className="loading-container"><div className="loading-spinner"></div></div>}>
            <Ranking user={user} onBack={handleBackToDashboard} initialTab={rankingInitialTab} initialStudent={rankingInitialStudent} />
          </Suspense>
        );

      case 'analytics':
        return (
          <Suspense fallback={<div className="loading-container"><div className="loading-spinner"></div></div>}>
            <AnalyticsDashboard onBack={() => setCurrentPage('students')} />
          </Suspense>
        );

      case 'training':
        return (
          <div className="coming-soon">
            <button onClick={handleBackToDashboard} className="back-button">뒤로가기</button>
            <h1>훈련일지</h1>
            <p>준비 중입니다...</p>
          </div>
        );

      case 'test':
        return <GoogleSheetsTest />;

      default:
        return <Login onLogin={handleLogin} />;
    }
  };

  // 재등록 계약서: 어느 화면이든 팝업. '나중에'는 이번 실행 동안만 숨기고 재접속하면 다시 뜬다.
  const showContractPopup = user?.role === 'student' && Boolean(pendingContract?.id)
    && currentPage !== 'contractView' && currentPage !== 'login'
    && dismissedContractId !== pendingContract.id && !contractNoticeSession.isDismissed(pendingContract.id);
  const dismissContractPopup = () => {
    if (!pendingContract?.id) return;
    contractNoticeSession.dismiss(pendingContract.id);
    setDismissedContractId(pendingContract.id);
  };

  return (
    <div className={`app${user?.role === 'student' ? ' student-app' : ''}`}>
      {updateAvailable && <UpdateBanner />}
      {impersonationOrigin && user && user.role === 'student' && (
        <ImpersonationBanner studentName={user.username} onExit={handleExitImpersonation} />
      )}
      {currentPage !== 'login' && user?.role === 'student' && (
        <WorkoutTimerResume key={user.username} userName={user.username} onOpen={() => handleNavigate('training-log')} />
      )}
      <Suspense fallback={<PageLoading />}>
        {renderPage()}
      </Suspense>
      {showContractPopup && (
        <RenewalContractPopup contract={pendingContract} onLater={dismissContractPopup}
          onOpen={() => { dismissContractPopup(); handleNavigate('contractView'); }} />
      )}
      {!showContractPopup && user?.role === 'student' && ['schedule', 'today'].includes(currentPage) && studentGrowth.showNotice && (
        <StudentGrowthModal tierChange={studentGrowth.tierChange} gradeChange={studentGrowth.gradeChange}
          busy={studentGrowth.busy} error={studentGrowth.confirmError} onConfirm={studentGrowth.confirm} onLater={studentGrowth.later} />
      )}
      {user?.role === 'student' && !growthReadOnly && currentPage === 'schedule' && (
        <WorkoutDaysCelebration key={user.username} userName={user.username}
          hold={Boolean(showContractPopup || studentGrowth.loading || studentGrowth.showNotice)} />
      )}
      {currentPage !== 'login' && user && (
        <BottomNav
          currentPage={currentPage}
          user={user}
          onNavigate={handleNavigate}
          hasNewStudentNotification={hasNewStudentNotification}
          hasWaitlistNotification={hasWaitlistNotification}
          hasContractNotification={hasContractNotification}
          hasNewPostNotification={hasNewPostNotification}
          hasStampPendingNotification={hasStampPendingNotification}
        />
      )}
      {currentPage === 'today' && user?.role === 'coach' && (
        <CoachRenewalReminder user={user} students={students} onNavigate={handleNavigate} />
      )}
    </div>
  );
}

function App() {
  const registrationMode = new URLSearchParams(window.location.search).get('register') === 'true';
  return (
    <GoogleSheetsProvider>
      {registrationMode ? <NewStudentRegistration /> : <AppContent />}
    </GoogleSheetsProvider>
  );
}

export default App;
