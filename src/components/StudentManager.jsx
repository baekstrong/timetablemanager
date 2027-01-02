import { useState, useMemo, useEffect } from 'react';
import { useGoogleSheets } from '../contexts/GoogleSheetsContext';
import { getStudentField, clearStudentScheduleAllSheets, processStudentAbsence, processCoachHolding, cancelHoldingInSheets, pauseStudent, resumeStudent, getPausedStudentResumeInfo, setFreeOnlyPause } from '../services/googleSheetsService';
import { createHoldingRequest, markHoldingSheetsApplied, getHoldingsByStudent, cancelHolding, getActiveMakeupRequests, createStudentTermination, deleteAllStudentAppData, recordStudentCount, getGradeMap, getGraduatedMap, setStudentGraduated, ensureUserAccount, getUnappliedHoldings } from '../services/firebaseService';
import { getCoachStudentListStatus, shouldShowInCoachStudentList, isPausedRegistration } from '../utils/studentList';
import { cancelWaitlistsForHeldDates, onSeatsFreedForDates } from '../services/makeupWaitlistService';
import { agreedAbsenceDates } from '../utils/holdingEligibility';
import { formatMonthDay } from '../utils/dateUtils';
import { setStudentPassword } from '../services/authService';
import GoogleSheetsEmbed from './GoogleSheetsEmbed';
import StudentRegistrationModal from './StudentRegistrationModal';
import ContractHistory from './ContractHistory';
import SentContracts from './SentContracts';
import ContractChangeModal from './ContractChangeModal';
import SmsSendModal from './SmsSendModal';
import GradeBadge from './GradeBadge';
import GraduateBadge from './GraduateBadge';
import ResumeStudentModal from './ResumeStudentModal';
import AdjustPausedSessionsModal from './AdjustPausedSessionsModal';
import './StudentManager.css';

// 목록에 보이는 등록이 아닌 다른 등록(미리 등록·끝난 등록)에 적었으면 어느 등록인지 알린다.
const registrationLabel = (start, student) => start && start !== String(student['시작날짜'] || '').trim() ? `[${start} 시작 등록]\n` : '';
const overlapWarning = overlaps => overlaps?.length
    ? `\n\n⚠️ ${overlaps.join(', ')} 시작 등록이 앞 등록과 겹칩니다. 시작일과 종료일을 직접 확인해주세요.` : '';

const StudentManager = ({ onImpersonate, onNavigate }) => {
    const {
        students,
        isConnected,
        updateStudent,
        loading,
        error,
        refresh,
        holidays
    } = useGoogleSheets();
    const normalizedHolidays = useMemo(
        () => holidays.map(holiday => typeof holiday === 'string' ? { date: holiday } : holiday),
        [holidays],
    );
    const [editingStudent, setEditingStudent] = useState(null);
    const [editForm, setEditForm] = useState({});
    const [viewMode, setViewMode] = useState('table'); // 'table' or 'sheet'
    const [renewalStudentName, setRenewalStudentName] = useState(() => {
        const name = sessionStorage.getItem('renewalStudentName');
        if (name) sessionStorage.removeItem('renewalStudentName');
        return name;
    });
    const [showRegistrationModal, setShowRegistrationModal] = useState(Boolean(renewalStudentName));
    const [absenceTarget, setAbsenceTarget] = useState(null); // 결석 대상 수강생
    const [absenceDates, setAbsenceDates] = useState([]); // 결석 날짜 목록
    const [absenceDateInput, setAbsenceDateInput] = useState(''); // 날짜 입력
    const [absenceProcessing, setAbsenceProcessing] = useState(false);
    const [contractHistoryTarget, setContractHistoryTarget] = useState(null);
    const [holdingTarget, setHoldingTarget] = useState(null); // 홀딩 대상 수강생
    const [existingHoldings, setExistingHoldings] = useState([]); // 기존 활성 홀딩 목록
    const [allHoldings, setAllHoldings] = useState([]); // 미리 등록·지난 등록 기간까지 포함한 홀딩(종료일 계산용)
    const [holdingCancelling, setHoldingCancelling] = useState(false); // 홀딩 취소 처리 중
    const [holdingDates, setHoldingDates] = useState([]); // 홀딩 날짜 목록
    const [holdingDateInput, setHoldingDateInput] = useState(''); // 날짜 입력
    const [holdingProcessing, setHoldingProcessing] = useState(false);
    const [searchQuery, setSearchQuery] = useState(''); // 수강생 검색어
    const [actionProcessing, setActionProcessing] = useState(''); // 작업(종료/일시정지/재개) 처리 중 메시지
    const [adjustmentTarget, setAdjustmentTarget] = useState(null);
    const [contractChangeTarget, setContractChangeTarget] = useState(null);
    const [resumeTarget, setResumeTarget] = useState(null); // 재개 모달 대상
    const [resumeRegistrations, setResumeRegistrations] = useState([]); // 정지된 등록별 남은 횟수/원래 일정
    const [resumeInfoLoading, setResumeInfoLoading] = useState(false);
    const [resumeInfoError, setResumeInfoError] = useState('');
    const [endTarget, setEndTarget] = useState(null); // 수강 종료 대상 (보존/전부삭제 선택 모달)
    const [pwResetting, setPwResetting] = useState(''); // 비밀번호 초기화 중인 수강생 이름
    const [showSmsModal, setShowSmsModal] = useState(false);
    const [gradeMap, setGradeMap] = useState({}); // 이름→학년키 (수강생 레벨 표시용)
    const [graduatedMap, setGraduatedMap] = useState({}); // 이름→true 명예 졸업 (게시판 졸업 칩)
    const [unappliedHoldings, setUnappliedHoldings] = useState([]); // 시트 미반영 홀딩(경고용)
    const [dismissingHolding, setDismissingHolding] = useState(''); // '확인함' 처리 중인 홀딩 id

    // 학년 맵 로드(게시판과 동일 캐시 소스). 코치 백필이 채운 grade를 읽음.
    useEffect(() => {
        let cancel = false;
        getGradeMap().then(map => { if (!cancel && map) setGradeMap(map); });
        getGraduatedMap().then(map => { if (!cancel && map) setGraduatedMap(map); }).catch(() => {});
        return () => { cancel = true; };
    }, []);

    // 시트 미반영 홀딩 경고. 학생이 신청 직후 앱을 닫으면 Firestore만 남고 시트(M/N/O·종료일)가
    // 안 밀려서, 코치는 홀딩을 쓴 줄 모르고 학생은 수업을 잃는다.
    // ponytail: 자동 재반영은 안 한다 — 시트 쓰기는 성공했는데 플래그만 실패한 경우
    // 재시도하면 홀딩이 2회로 중복 계산된다. 코치가 보고 직접 처리하는 게 안전.
    useEffect(() => {
        let cancel = false;
        getUnappliedHoldings().then(list => { if (!cancel) setUnappliedHoldings(list || []); });
        return () => { cancel = true; };
    }, []);

    // 경고에서 한 건 내리기. 시트 쓰기는 성공했는데 마크만 실패한 경우 이 버튼이 없으면
    // 고칠 게 없는 경고가 영영 남아, 나중엔 배너 자체를 안 보게 된다.
    const handleDismissUnappliedHolding = async (h) => {
        const ok = confirm(
            `${h.studentName} — ${h.startDate} ~ ${h.endDate}\n\n` +
            `시트의 홀딩 열(M/N/O)과 종료일을 확인하셨나요?\n` +
            `확인함으로 표시하면 이 경고가 사라집니다.`
        );
        if (!ok) return;
        setDismissingHolding(h.id);
        try {
            await markHoldingSheetsApplied(h.id);
            setUnappliedHoldings(prev => prev.filter(x => x.id !== h.id));
        } catch (e) {
            alert(`처리에 실패했습니다: ${e.message}`);
        } finally {
            setDismissingHolding('');
        }
    };

    const originalDatesOf = makeups => [...new Set(makeups.map(m => m.originalClass?.date).filter(Boolean))];
    const agreedAbsenceError = (student, dates) => {
        const agreed = agreedAbsenceDates(student);
        const overlap = dates.filter(date => agreed.has(date));
        return overlap.length ? `${overlap.map(formatMonthDay).join(', ')}은 이미 결석 처리되어 종료일이 연장된 날이라 홀딩할 수 없습니다.` : '';
    };

    // Start editing a student
    const handleEdit = (student, index) => {
        setEditingStudent(index);
        setEditForm({
            ...student,
            rowIndex: student._rowIndex // Use original row index
        });
    };

    // Cancel editing
    const handleCancel = () => {
        setEditingStudent(null);
        setEditForm({});
    };

    // Save changes
    const handleSave = async () => {
        try {
            await updateStudent(editForm.rowIndex, editForm);
            setEditingStudent(null);
            setEditForm({});
            alert('수강생 정보가 성공적으로 업데이트되었습니다.');
        } catch (err) {
            console.error('Failed to update student:', err);
            alert('수강생 정보 업데이트에 실패했습니다.');
        }
    };

    // 졸업 표시 취소 (재등록해서 목록에 다시 보이는 졸업생, 또는 실수로 누른 경우)
    const handleGraduateCancel = async (name) => {
        if (!confirm(`${name} 님의 명예 졸업 표시를 취소할까요?`)) return;
        try {
            await setStudentGraduated(name, false);
            setGraduatedMap(prev => { const next = { ...prev }; delete next[name]; return next; });
        } catch (err) {
            console.error('졸업 취소 실패:', err);
            alert('졸업 표시 취소에 실패했습니다.');
        }
    };

    // End class — 종료 방식(기록 보존 / 전부 삭제)을 고르는 모달을 연다
    const handleEndClass = (student) => setEndTarget(student);

    // 실제 종료 처리. wipe=true면 앱 기록 전부 삭제, false면 기록 보존(나중에 이어서).
    // graduate=true(명예 졸업)는 기록 보존 종료 + users/{이름}.graduated → 게시판에 졸업 칩.
    const runEndClass = async (student, wipe, graduate = false) => {
        const name = student['이름'];
        if (wipe && !confirm(`정말 ${name} 회원의 앱 기록을 전부 삭제할까요?\n이 작업은 되돌릴 수 없습니다.`)) {
            return;
        }
        if (graduate && !confirm(`${name} 님을 명예 졸업 처리할까요?\n\n- 기록 보존하고 수강 종료(시간표에서 제거)합니다.\n- 게시판 이름 앞에 졸업 칩이 붙습니다.`)) {
            return;
        }
        setEndTarget(null);
        setActionProcessing(wipe ? '회원 기록 삭제 중...' : graduate ? '명예 졸업 처리 중...' : '수강 종료 처리 중...');
        try {
            // 모든 시트에서 스케줄 삭제 (시간표에서 제거) — 두 방식 공통
            await clearStudentScheduleAllSheets(name);
            // 이탈 통계용 종료 기록 (실패해도 종료 처리는 유지)
            try {
                await createStudentTermination(name, graduate ? '명예 졸업' : '');
            } catch (recErr) {
                console.warn('종료 기록 저장 실패:', recErr);
            }
            // 전부 삭제 선택 시 앱 데이터 삭제 (시트/게시판/통계 기록은 보존)
            if (wipe) {
                await deleteAllStudentAppData(name);
            }
            // 명예 졸업 표시 (실패해도 종료는 유지 — 알림으로만 알린다)
            let graduateNote = '';
            if (graduate) {
                try {
                    const ok = await setStudentGraduated(name, true);
                    if (ok) setGraduatedMap(prev => ({ ...prev, [name]: true }));
                    else graduateNote = '\n(앱 계정이 없어 게시판 졸업 표시는 붙지 않았습니다)';
                } catch (gErr) {
                    console.warn('졸업 표시 저장 실패:', gErr);
                    graduateNote = '\n(졸업 표시 저장에 실패했습니다. 다시 시도해주세요)';
                }
            }
            if (refresh) await refresh();
            if (graduate) {
                alert(`🎓 ${name} 님을 명예 졸업 처리했습니다.\n(시간표에서 제거, 기록 보존, 게시판 졸업 표시)${graduateNote}`);
                return;
            }
            alert(wipe
                ? `${name} 회원의 앱 기록을 모두 삭제했습니다.\n(시트 등록·결제 이력, 게시판 글은 보존)`
                : '수강 종료 처리되었습니다. (시간표에서 제거, 기록 보존)');
        } catch (err) {
            console.error('Failed to end class:', err);
            alert(wipe ? '회원 기록 삭제에 실패했습니다.' : '수강 종료 처리에 실패했습니다.');
        } finally {
            setActionProcessing('');
        }
    };

    // 일시정지 (주횟수·요일/시간 비우고 종료날짜를 "N회"로 — 모든 시트의 등록 행)
    const handlePause = async (student) => {
        if (!confirm(`${student['이름']} 수강생을 일시정지하시겠습니까?\n\n- 주횟수, 요일 및 시간을 비웁니다.\n- 종료날짜에 남은 횟수(예: "5회")를 기록합니다.\n- 오늘 수업이 끝난 후면 오늘은 횟수에서 제외됩니다.\n- 미리 등록이 있으면 함께 정지(시작날짜도 비움)됩니다.`)) {
            return;
        }
        setActionProcessing('일시정지 처리 중...');
        try {
            const results = await pauseStudent(student['이름'], normalizedHolidays);
            if (refresh) await refresh();
            const summary = results
                .map(r => `${r.notStarted ? '미리 등록' : '현재 등록'}: ${r.n}회${r.notStarted ? ' (시작 전)' : ''}`)
                .join('\n');
            alert(`일시정지 처리 완료!\n\n${summary}`);
        } catch (err) {
            console.error('일시정지 실패:', err);
            alert('일시정지 처리에 실패했습니다: ' + err.message);
        } finally {
            setActionProcessing('');
        }
    };

    const loadResumeInfo = async (student) => {
        setResumeInfoLoading(true);
        setResumeInfoError('');
        setResumeRegistrations([]);
        try {
            const registrations = await getPausedStudentResumeInfo(student['이름']);
            setResumeRegistrations(registrations);
        } catch (err) {
            console.error('재개 정보 조회 실패:', err);
            setResumeInfoError(err.message || '정지된 수강 정보를 불러오지 못했습니다.');
        } finally {
            setResumeInfoLoading(false);
        }
    };

    // 자율 전용: 정지 상태로 두고 매주 월요일 1회씩 자동 차감 (출석 안 셈)
    const handleToggleFreeOnly = async (student) => {
        const name = student['이름'];
        const on = Boolean(student._freeOnly);
        const message = on
            ? `${name}님의 자율 전용을 해제할까요?\n\n지금까지 차감된 횟수를 시트에 기록하고 일반 정지로 돌아갑니다.`
            : `${name}님을 자율 전용으로 설정할까요?\n\n정지 상태는 그대로 두고, 다가오는 월요일부터 1주가 지날 때마다 남은 횟수를 1회씩 줄입니다.\n(출석은 세지 않습니다)`;
        if (!window.confirm(message)) return;
        setActionProcessing(on ? '자율 전용 해제 중...' : '자율 전용 설정 중...');
        try {
            const result = await setFreeOnlyPause(name, !on);
            if (refresh) {
                try { await refresh(); } catch (refreshError) { console.warn('자율 전용 후 목록 새로고침 실패:', refreshError); }
            }
            alert(on
                ? `자율 전용을 해제했습니다. 남은 횟수 ${result.total}회`
                : `자율 전용으로 설정했습니다.\n남은 ${result.total}회, ${result.anchor.getMonth() + 1}/${result.anchor.getDate()}(월)부터 매주 1회씩 차감됩니다.`);
        } catch (err) {
            console.error('자율 전용 설정 실패:', err);
            alert('자율 전용 설정에 실패했습니다: ' + err.message);
        } finally {
            setActionProcessing('');
        }
    };

    // 재개 버튼 → 날짜·시간표·자동 종료일 모달
    const handleResume = (student) => {
        setResumeTarget(student);
        loadResumeInfo(student);
    };

    const handleResumeSubmit = async ({ restartDate, schedule, weeklyFrequency, endDate }) => {
        if (!resumeTarget) return;
        setActionProcessing('재개 처리 중...');
        try {
            const results = await resumeStudent(
                resumeTarget['이름'], restartDate, schedule, normalizedHolidays, weeklyFrequency, endDate
            );
            setResumeTarget(null);
            setResumeRegistrations([]);
            setResumeInfoError('');
            if (refresh) {
                try {
                    await refresh();
                } catch (refreshError) {
                    console.warn('재개 후 목록 새로고침 실패:', refreshError);
                }
            }
            const summary = results
                .map(r => `주${r.weekly}회 ${r.schedule} (${r.n}회): ${r.start} ~ ${r.end}`)
                .join('\n');
            alert(`재개 처리 완료!\n\n${summary}`);
        } catch (err) {
            console.error('재개 실패:', err);
            alert('재개 처리에 실패했습니다: ' + err.message);
        } finally {
            setActionProcessing('');
        }
    };

    // 비밀번호 초기화 — 임시비번 = 전화번호 뒤 4자리. 서버 set-password(코치 재인증)로 해시 갱신.
    const handleResetPassword = async (student) => {
        const name = student['이름'];
        const phoneDigits = String(getStudentField(student, '핸드폰') || '').replace(/\D/g, '');
        let tempPw = phoneDigits.slice(-4);
        if (tempPw.length < 4) {
            tempPw = (window.prompt(`${name}님은 전화번호가 없어 자동 생성을 못 합니다.\n임시 비밀번호를 직접 입력하세요 (4자 이상):`, '') || '').trim();
            if (tempPw.length < 4) { if (tempPw) alert('임시 비밀번호는 4자 이상이어야 합니다.'); return; }
        }
        if (!confirm(`${name}님의 비밀번호를 초기화할까요?\n\n임시 비밀번호: ${tempPw}\n\n학생이 로그인 후 '내 정보 → 비밀번호 변경'에서 바꾸도록 안내하세요.`)) return;
        const saved = JSON.parse(localStorage.getItem('savedUser') || '{}');
        if (!saved.name || !saved.password) { alert('코치 인증 정보를 찾을 수 없습니다. 다시 로그인해 주세요.'); return; }
        setPwResetting(name);
        try {
            // 앱 이전부터 다니던 수강생은 계정 자체가 없다 — 있으면 no-op
            const created = await ensureUserAccount(name);
            await setStudentPassword(saved.name, saved.password, name, tempPw);
            alert(`✅ ${name}님 ${created ? '로그인 계정을 새로 만들고 비밀번호를' : '비밀번호가'} "${tempPw}"(으)로 ${created ? '설정했습니다' : '초기화되었습니다'}.\n전화번호 뒤 4자리입니다. 학생에게 로그인 후 변경하도록 안내하세요.`);
        } catch (err) {
            alert(`❌ 비밀번호 초기화 실패: ${err.message || '다시 시도해 주세요.'}`);
        } finally {
            setPwResetting('');
        }
    };

    // 결석 모달 열기
    const handleOpenAbsence = (student) => {
        setAbsenceTarget(student);
        setAbsenceDates([]);
        setAbsenceDateInput('');
    };

    // 결석 날짜 추가
    const handleAddAbsenceDate = () => {
        if (!absenceDateInput) return;
        if (absenceDates.includes(absenceDateInput)) {
            alert('이미 추가된 날짜입니다.');
            return;
        }
        setAbsenceDates(prev => [...prev, absenceDateInput].sort());
        setAbsenceDateInput('');
    };

    // 결석 날짜 삭제
    const handleRemoveAbsenceDate = (dateToRemove) => {
        setAbsenceDates(prev => prev.filter(d => d !== dateToRemove));
    };

    // 결석 처리 실행
    const handleSubmitAbsence = async () => {
        if (!absenceTarget || absenceDates.length === 0) {
            alert('결석 날짜를 최소 1개 이상 선택해주세요.');
            return;
        }

        const dateTexts = absenceDates.map(d => {
            const date = new Date(d + 'T00:00:00');
            return `${date.getMonth() + 1}/${date.getDate()}`;
        }).join(', ');

        if (!confirm(`${absenceTarget['이름']} 수강생의 결석 처리를 진행하시겠습니까?\n\n결석일: ${dateTexts}\n\n- 특이사항에 결석 내용이 기록됩니다.\n- 종료날짜가 결석 횟수만큼 연장됩니다.`)) {
            return;
        }

        setAbsenceProcessing(true);
        try {
            const [makeups, holdings] = await Promise.all([
                getActiveMakeupRequests(absenceTarget['이름']), getHoldingsByStudent(absenceTarget['이름']),
            ]);
            const result = await processStudentAbsence(
                absenceTarget['이름'],
                absenceDates,
                holidays,
                originalDatesOf(makeups),
                holdings
            );
            const changed = result.registrations.map(reg => `${registrationLabel(reg.startDate, absenceTarget)}새 종료날짜: ${reg.newEndDate}\n특이사항: ${reg.notesText}`).join('\n\n');
            alert(`✅ 결석 처리 완료!\n\n수업일 결석: ${result.validAbsenceCount}일\n${changed}${overlapWarning(result.overlaps)}`);

            // 빠진 자리의 보강 대기자에게 순차 알림 (실패해도 처리 자체에는 영향 없음)
            try {
                await onSeatsFreedForDates(absenceDates, absenceTarget['요일 및 시간'] || '');
            } catch (e) {
                console.error('보강 대기 알림 트리거 실패:', e);
            }

            setAbsenceTarget(null);
            setAbsenceDates([]);
            if (refresh) refresh();
        } catch (err) {
            console.error('결석 처리 실패:', err);
            alert('결석 처리에 실패했습니다: ' + err.message);
        }
        setAbsenceProcessing(false);
    };

    // Handle form field changes
    const handleFieldChange = (field, value) => {
        setEditForm(prev => ({
            ...prev,
            [field]: value
        }));
    };

    // 등록 성공 시 모달 닫기 + 새로고침
    const handleRegistrationSuccess = () => {
        setShowRegistrationModal(false);
        if (refresh) refresh();
    };

    // 홀딩 모달 열기
    const handleOpenHolding = async (student) => {
        setHoldingTarget(student);
        setHoldingDates([]);
        setHoldingDateInput('');
        // 기존 활성 홀딩 목록 조회 (현재 등록 기간 내 홀딩만)
        try {
            const holdings = await getHoldingsByStudent(student['이름']);
            const regStart = student['시작날짜'] || '';
            const regEnd = student['종료날짜'] || '';
            const filtered = holdings.filter(h => {
                if (!regStart || !regEnd) return true;
                // 시작날짜/종료날짜는 YYMMDD 형식, 홀딩의 startDate/endDate는 YYYY-MM-DD 형식
                const regStartISO = `20${regStart.substring(0,2)}-${regStart.substring(2,4)}-${regStart.substring(4,6)}`;
                const regEndISO = `20${regEnd.substring(0,2)}-${regEnd.substring(2,4)}-${regEnd.substring(4,6)}`;
                return h.startDate >= regStartISO && h.startDate <= regEndISO;
            });
            setExistingHoldings(filtered);
            setAllHoldings(holdings);
        } catch (err) {
            console.error('홀딩 목록 조회 실패:', err);
            setExistingHoldings([]);
            setAllHoldings([]);
        }
    };

    // 홀딩 취소 처리
    const handleCancelHolding = async (holdingData) => {
        if (!confirm(`홀딩을 취소하시겠습니까?\n기간: ${holdingData.startDate} ~ ${holdingData.endDate}`)) {
            return;
        }
        setHoldingCancelling(true);
        try {
            // 보강 기록 없이 다시 계산하면 보강일에 쓴 홀딩이 빠지므로 취소 전에 먼저 읽는다.
            const makeups = await getActiveMakeupRequests(holdingTarget['이름']);
            // Firebase 홀딩 취소
            await cancelHolding(holdingData.id);
            // 남은 홀딩 목록 계산
            const remainingHoldingsList = existingHoldings.filter(h => h.id !== holdingData.id);
            // Google Sheets 홀딩 정보 업데이트 (종료일 재계산)
            await cancelHoldingInSheets(holdingTarget['이름'], remainingHoldingsList, normalizedHolidays, originalDatesOf(makeups), undefined, makeups);
            // 상태 업데이트
            setExistingHoldings(remainingHoldingsList);
            setAllHoldings(prev => prev.filter(h => h.id !== holdingData.id));
            if (refresh) await refresh();
            alert('홀딩이 취소되었습니다.');
        } catch (err) {
            console.error('홀딩 취소 실패:', err);
            alert('홀딩 취소에 실패했습니다: ' + err.message);
        }
        setHoldingCancelling(false);
    };

    // 홀딩 날짜 추가
    const handleAddHoldingDate = () => {
        if (!holdingDateInput) return;
        if (holdingDates.includes(holdingDateInput)) {
            alert('이미 추가된 날짜입니다.');
            return;
        }
        const absenceError = agreedAbsenceError(holdingTarget, [holdingDateInput]);
        if (absenceError) { alert(absenceError); return; }
        setHoldingDates(prev => [...prev, holdingDateInput].sort());
        setHoldingDateInput('');
    };

    // 홀딩 날짜 삭제
    const handleRemoveHoldingDate = (dateToRemove) => {
        setHoldingDates(prev => prev.filter(d => d !== dateToRemove));
    };

    // 홀딩 처리 실행
    const handleSubmitHolding = async () => {
        if (!holdingTarget || holdingDates.length === 0) {
            alert('홀딩 날짜를 최소 1개 이상 선택해주세요.');
            return;
        }

        const sortedDates = [...holdingDates].sort();
        const dateTexts = sortedDates.map(d => {
            const date = new Date(d + 'T00:00:00');
            return `${date.getMonth() + 1}/${date.getDate()}`;
        }).join(', ');

        if (!confirm(`${holdingTarget['이름']} 수강생의 홀딩을 처리하시겠습니까?\n\n홀딩일: ${dateTexts}\n\n- Google Sheets + Firebase에 모두 기록됩니다.\n- 종료날짜가 자동으로 연장됩니다.\n- 미리 등록이 있으면 일정이 자동 조정됩니다.`)) {
            return;
        }

        setHoldingProcessing(true);
        let created = null;
        try {
            const startDate = sortedDates[0];
            const endDate = sortedDates[sortedDates.length - 1];

            const makeups = await getActiveMakeupRequests(holdingTarget['이름']);
            // 1. Firebase에 홀딩 기록
            created = await createHoldingRequest(holdingTarget['이름'], startDate, endDate, sortedDates);

            // 2. Google Sheets 업데이트 (종료일 재계산 + 다음 등록 조정)
            const result = await processCoachHolding(
                holdingTarget['이름'],
                sortedDates,
                holidays,
                originalDatesOf(makeups),
                { makeups, holdings: allHoldings }
            );
            if (created?.id) await markHoldingSheetsApplied(created.id).catch(() => {});

            // 홀딩한 수업을 옮기려던 보강 대기는 의미가 없으므로 취소한다.
            const cancelledWaits = await cancelWaitlistsForHeldDates(holdingTarget['이름'], sortedDates)
                .catch(e => { console.error('보강 대기 자동 취소 실패:', e); return 0; });

            alert(`홀딩 처리 완료!\n\n홀딩 기간: ${startDate} ~ ${endDate}\n${registrationLabel(result.registrationStart, holdingTarget)}새 종료날짜: ${result.newEndDate}\n홀딩 상태: ${result.holdingStatus}${overlapWarning(result.overlaps)}${cancelledWaits ? `\n보강 대기 ${cancelledWaits}건 자동 취소` : ''}`);

            // 빠진 자리의 보강 대기자에게 순차 알림 (실패해도 처리 자체에는 영향 없음)
            try {
                await onSeatsFreedForDates(sortedDates, holdingTarget['요일 및 시간'] || '');
            } catch (e) {
                console.error('보강 대기 알림 트리거 실패:', e);
            }

            setHoldingTarget(null);
            setHoldingDates([]);
            if (refresh) refresh();
        } catch (err) {
            console.error('홀딩 처리 실패:', err);
            // 결석일이라 시트에 쓰기 전에 멈춘 경우엔 방금 만든 홀딩 기록도 되돌린다.
            if (err.code === 'AGREED_ABSENCE' && created?.id) await cancelHolding(created.id).catch(e => console.error('홀딩 기록 되돌리기 실패:', e));
            alert('홀딩 처리에 실패했습니다: ' + err.message);
        }
        setHoldingProcessing(false);
    };

    // 스케줄이 남아있는 수강생을 코치 관리 목록에 표시 + 이름순(ㄱ→ㅎ) 정렬
    const activeStudents = useMemo(() => {
        return students
            .filter(shouldShowInCoachStudentList)
            .sort((a, b) => (a['이름'] || '').localeCompare(b['이름'] || '', 'ko'));
    }, [students]);

    // 이번 달 총 수강생수(활성) 스냅샷 기록 — 매출 통계의 총 수강생 추세용 (앞으로 누적)
    useEffect(() => {
        if (activeStudents.length === 0) return; // 로딩 중 0 기록 방지
        const now = new Date();
        const ym = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
        recordStudentCount(ym, activeStudents.length).catch(() => {});
    }, [activeStudents.length]);

    // 이름 부분 일치 + 전화번호 숫자 부분 일치 필터
    const filteredStudents = useMemo(() => {
        const q = searchQuery.trim().toLowerCase();
        if (!q) return activeStudents;
        const qDigits = q.replace(/\D/g, '');
        return activeStudents.filter(s => {
            const name = (s['이름'] || '').toLowerCase();
            if (name.includes(q)) return true;
            if (!qDigits) return false;
            const phone = String(getStudentField(s, '핸드폰') || '').replace(/\D/g, '');
            return phone.includes(qDigits);
        });
    }, [activeStudents, searchQuery]);

    // 문자 발송 수신자 목록 — 같은 이름 여러 행이면 전화번호 있는 행 우선
    const smsRecipients = useMemo(() => {
        const seen = new Map();
        activeStudents.forEach(s => {
            const name = s['이름'];
            if (!name) return;
            const phone = String(getStudentField(s, '핸드폰') || '').trim();
            if (!seen.has(name) || (!seen.get(name).phone && phone)) {
                seen.set(name, { name, phone });
            }
        });
        return Array.from(seen.values());
    }, [activeStudents]);

    // 시트 임베드 모드인 경우
    if (viewMode === 'sheet') {
        return <GoogleSheetsEmbed onBack={() => setViewMode('table')} />;
    }

    if (!isConnected) {
        return (
            <div className="student-manager-container">
                <div className="student-header">
                    <h1 className="student-title">수강생 관리</h1>
                </div>
                <div className="not-connected-message">
                    <div className="warning-icon">⚠️</div>
                    <h3>Google Sheets에 연결되지 않았습니다</h3>
                    <p>대시보드에서 Google 계정을 연결해주세요.</p>
                </div>
            </div>
        );
    }

    return (
        <div className="student-manager-container">
            {actionProcessing && (
                <div style={{
                    position: 'fixed', inset: 0, zIndex: 3000,
                    background: 'rgba(0,0,0,0.4)',
                    display: 'flex', alignItems: 'center', justifyContent: 'center',
                }}>
                    <div style={{
                        background: '#fff', borderRadius: '16px', padding: '28px 32px',
                        display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '14px',
                        boxShadow: '0 8px 30px rgba(0,0,0,0.18)',
                    }}>
                        <div style={{
                            width: '34px', height: '34px', borderRadius: '50%',
                            border: '3px solid #EFEFF0', borderTopColor: '#329BE7',
                            animation: 'spin 0.8s linear infinite',
                        }} />
                        <span style={{ fontWeight: 700, color: 'var(--text)' }}>{actionProcessing}</span>
                    </div>
                </div>
            )}
            <div className="student-header">
                <h1 className="student-title">수강생 관리</h1>
            </div>
            {unappliedHoldings.length > 0 && (
                <div style={{
                    margin: '0 0 16px', padding: '14px 16px',
                    background: 'rgba(233,78,88,0.1)', border: '1px solid rgba(233,78,88,0.3)',
                    borderRadius: 'var(--r-md)', color: 'var(--text)', fontSize: '14px',
                }}>
                    <strong style={{ color: 'var(--error)' }}>⚠️ 시트에 반영 안 된 홀딩 {unappliedHoldings.length}건</strong>
                    <div style={{ margin: '8px 0 10px' }}>
                        {unappliedHoldings.map(h => (
                            <div key={h.id} style={{
                                display: 'flex', alignItems: 'center', gap: '10px',
                                flexWrap: 'wrap', padding: '3px 0',
                            }}>
                                <span>· {h.studentName} — {h.startDate} ~ {h.endDate}</span>
                                <button
                                    onClick={() => handleDismissUnappliedHolding(h)}
                                    disabled={dismissingHolding === h.id}
                                    style={{
                                        padding: '3px 10px', fontSize: '12px', fontWeight: 700,
                                        color: 'var(--text-secondary)', background: 'var(--canvas)',
                                        border: '1px solid var(--hairline)', borderRadius: 'var(--r-chip)',
                                        cursor: dismissingHolding === h.id ? 'default' : 'pointer',
                                        opacity: dismissingHolding === h.id ? 0.5 : 1,
                                    }}
                                >
                                    {dismissingHolding === h.id ? '처리 중…' : '확인함'}
                                </button>
                            </div>
                        ))}
                    </div>
                    신청은 접수됐지만 시트의 홀딩 열(M/N/O)과 종료일이 안 바뀌었습니다.
                    시트에서 직접 수정하거나, 위 수강생의 <strong>홀딩</strong> 버튼으로 같은 날짜를 다시 처리해 주세요.
                    시트가 이미 멀쩡하거나 처리를 마쳤으면 <strong>확인함</strong>을 눌러 내리시면 됩니다.
                </div>
            )}
            <SentContracts />
            <div className="student-header-actions-mobile">
                <div className="info-message-mobile">
                    📋 관리 대상 수강생 조회 중 (요일 및 시간 기준)
                </div>
                <div className="header-buttons-row">
                    <button onClick={() => setShowRegistrationModal(true)} className="register-btn">
                        + 수강생 등록
                    </button>
                    <button onClick={() => setViewMode('sheet')} className="view-switch-btn">
                        📊 구글 시트로 보기
                    </button>
                    <button
                      type="button"
                      className="analytics-entry-btn"
                      onClick={() => onNavigate && onNavigate('analytics')}
                    >
                      📈 매출·통계
                    </button>
                    <button
                      type="button"
                      className="view-switch-btn"
                      onClick={() => onNavigate && onNavigate('holidays')}
                    >
                      🗓️ 휴일설정
                    </button>
                    <button
                        type="button"
                        className="view-switch-btn"
                        onClick={() => setShowSmsModal(true)}
                    >
                        ✉️ 문자 보내기
                    </button>
                    <button className="view-switch-btn" onClick={() => onNavigate('newstudents')}>신규·입학반 관리</button>
                    <div className="student-count">총 {activeStudents.length}명</div>
                </div>
                <input
                    type="search"
                    aria-label="수강생 검색"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="이름·전화번호 검색"
                    style={{
                        width: '100%',
                        marginTop: '8px',
                        padding: '8px 12px',
                        fontSize: '0.9rem',
                        border: '1px solid var(--hairline)',
                        borderRadius: '8px',
                        background: 'var(--surface)',
                        color: 'var(--text)',
                        boxSizing: 'border-box',
                    }}
                />
            </div>

            {error && (
                <div className="error-banner">
                    <span>⚠️ {error}</span>
                </div>
            )}

            {loading ? (
                <div className="loading-container">
                    <div className="loading-spinner"></div>
                    <p>데이터를 불러오는 중...</p>
                </div>
            ) : (
                <div className="student-content">
                    <div className="student-table-container">
                        <table className="student-table">
                            <thead>
                                <tr>
                                    <th>이름</th>
                                    <th>주횟수</th>
                                    <th>요일 및 시간</th>
                                    <th>시작날짜</th>
                                    <th>종료날짜</th>
                                    <th>홀딩 사용</th>
                                    <th>홀딩 시작일</th>
                                    <th>홀딩 종료일</th>
                                    <th>작업</th>
                                </tr>
                            </thead>
                            <tbody>
                                {filteredStudents.length === 0 ? (
                                    <tr>
                                        <td colSpan="9" className="empty-message">
                                            {searchQuery.trim() ? '검색 결과가 없습니다.' : '등록된 수강생이 없습니다.'}
                                        </td>
                                    </tr>
                                ) : (
                                    filteredStudents.map((student, index) => (
                                        <tr key={index} className={editingStudent === index ? 'editing' : ''}>
                                            <td className="student-name">
                                                {student['이름'] || '-'}
                                                {String(getStudentField(student, '결제유무') || '').trim().toUpperCase() === 'X' && (
                                                    <span className="student-status-badge unpaid">미결제</span>
                                                )}
                                                {student['이름'] && <GraduateBadge graduated={graduatedMap[student['이름']]} onCancel={() => handleGraduateCancel(student['이름'])} style={{ marginLeft: '4px', marginRight: 0 }} />}
                                                {student['이름'] && <GradeBadge grade={gradeMap[student['이름']]} style={{ marginLeft: '4px', marginRight: 0 }} />}
                                                {onNavigate && student['이름'] && (
                                                    <button
                                                        type="button"
                                                        title="성장 그래프 보기"
                                                        onClick={() => onNavigate('ranking', 'graph', student['이름'])}
                                                        style={{ marginLeft: '4px', border: 'none', background: 'transparent', cursor: 'pointer', fontSize: '0.85rem', padding: 0, verticalAlign: 'middle' }}
                                                    >📈</button>
                                                )}
                                            </td>

                                            {/* 주횟수 */}
                                            <td>
                                                {editingStudent === index ? (
                                                    <input
                                                        type="text"
                                                        value={editForm['주횟수'] || ''}
                                                        onChange={(e) => handleFieldChange('주횟수', e.target.value)}
                                                        className="edit-input"
                                                    />
                                                ) : (
                                                    student['주횟수'] || '-'
                                                )}
                                            </td>

                                            {/* 요일 및 시간 */}
                                            <td>
                                                {editingStudent === index ? (
                                                    <input
                                                        type="text"
                                                        value={editForm['요일 및 시간'] || ''}
                                                        onChange={(e) => handleFieldChange('요일 및 시간', e.target.value)}
                                                        className="edit-input"
                                                        placeholder="예: 월수금 10:00"
                                                    />
                                                ) : (
                                                    student['요일 및 시간'] || '-'
                                                )}
                                            </td>

                                            {/* 시작날짜 */}
                                            <td>{student['시작날짜'] || '-'}</td>

                                            {/* 종료날짜 */}
                                            <td>
                                                {isPausedRegistration(student) ? `총 ${student._pausedTotal ?? parseInt(student['종료날짜'], 10)}회${student._pausedCount > 1 ? ` (등록 ${student._pausedCount}건)` : ''}` : student['종료날짜'] || '-'}
                                                {isPausedRegistration(student) && (
                                                    <span className="student-status-badge paused">일시정지</span>
                                                )}
                                                {isPausedRegistration(student) && student._freeOnly && (
                                                    <span className="student-status-badge paused" title={student._freeOnly.nextDeduction ? `다음 차감 ${student._freeOnly.nextDeduction.getMonth() + 1}/${student._freeOnly.nextDeduction.getDate()}` : '소진 완료'}>
                                                        자율 전용 · 매주 1회
                                                    </span>
                                                )}
                                                {getCoachStudentListStatus(student) === 'expired' && (
                                                    <span className="student-status-badge expired">종료일 지남</span>
                                                )}
                                            </td>

                                            {/* 홀딩 사용여부 */}
                                            <td>
                                                {editingStudent === index ? (
                                                    <select
                                                        value={getStudentField(editForm, '홀딩 사용여부') || 'X'}
                                                        onChange={(e) => handleFieldChange('홀딩 사용여부', e.target.value)}
                                                        className="edit-select"
                                                    >
                                                        <option value="O">O</option>
                                                        <option value="X">X</option>
                                                    </select>
                                                ) : (
                                                    <span className={`holding-status ${getStudentField(student, '홀딩 사용여부') === 'O' ? 'active' : 'inactive'}`}>
                                                        {getStudentField(student, '홀딩 사용여부') || 'X'}
                                                    </span>
                                                )}
                                            </td>

                                            {/* 홀딩 시작일 */}
                                            <td>
                                                {editingStudent === index ? (
                                                    <input
                                                        type="date"
                                                        value={getStudentField(editForm, '홀딩 시작일') || ''}
                                                        onChange={(e) => handleFieldChange('홀딩 시작일', e.target.value)}
                                                        className="edit-input"
                                                    />
                                                ) : (
                                                    getStudentField(student, '홀딩 시작일') || '-'
                                                )}
                                            </td>

                                            {/* 홀딩 종료일 */}
                                            <td>
                                                {editingStudent === index ? (
                                                    <input
                                                        type="date"
                                                        value={getStudentField(editForm, '홀딩 종료일') || ''}
                                                        onChange={(e) => handleFieldChange('홀딩 종료일', e.target.value)}
                                                        className="edit-input"
                                                    />
                                                ) : (
                                                    getStudentField(student, '홀딩 종료일') || '-'
                                                )}
                                            </td>

                                            {/* 작업 버튼 */}
                                            <td className="action-cell">
                                                {editingStudent === index ? (
                                                    <div className="action-buttons">
                                                        <button onClick={handleCancel} className="cancel-btn">
                                                            취소
                                                        </button>
                                                        <button onClick={handleSave} className="save-btn">
                                                            저장
                                                        </button>
                                                    </div>
                                                ) : (
                                                    <div className="action-buttons">
                                                        <button onClick={() => handleEdit(student, index)} className="edit-btn">
                                                            수정
                                                        </button>
                                                        <button onClick={() => handleOpenHolding(student)} className="holding-btn" title="홀딩 처리">
                                                            홀딩
                                                        </button>
                                                        <button onClick={() => handleOpenAbsence(student)} className="absence-btn" title="결석 처리">
                                                            결석
                                                        </button>
                                                        {!isPausedRegistration(student) && <button onClick={() => setContractChangeTarget(student)} className="contract-btn">계약변경</button>}
                                                        <button onClick={() => setContractHistoryTarget(student['이름'])} className="contract-btn" title="계약 이력">
                                                            계약
                                                        </button>
                                                        <button onClick={() => handleResetPassword(student)} className="reset-pw-btn" title="비밀번호 초기화 (전화번호 뒤 4자리)" disabled={pwResetting === student['이름']}>
                                                            {pwResetting === student['이름'] ? '...' : '비번초기화'}
                                                        </button>
                                                        {isPausedRegistration(student) ? (
                                                            <>
                                                                <button onClick={() => handleResume(student)} className="resume-btn" title="재개 (정지 해제 + 종료날짜 재계산)">재개</button>
                                                                <button onClick={() => setAdjustmentTarget(student['이름'])} className="resume-btn">잔여 조정</button>
                                                                <button onClick={() => handleToggleFreeOnly(student)} className="resume-btn" title="정지 상태로 두고 매주 월요일 1회씩 자동 차감">
                                                                    {student._freeOnly ? '자율 전용 해제' : '자율 전용'}
                                                                </button>
                                                            </>
                                                        ) : (
                                                            <button onClick={() => handlePause(student)} className="pause-btn" title="일시정지 (남은 횟수 기록 후 시간표에서 제거)">
                                                                일시정지
                                                            </button>
                                                        )}
                                                        <button onClick={() => handleEndClass(student)} className="end-class-btn" title="수강 종료 (시간표에서 제거)">
                                                            종료
                                                        </button>
                                                        {onImpersonate && (
                                                            <button
                                                                onClick={() => onImpersonate(student)}
                                                                className="impersonate-btn"
                                                                title="이 수강생 화면으로 보기"
                                                                style={{
                                                                    background: '#dc2626',
                                                                    color: '#fff',
                                                                    border: 'none',
                                                                    padding: '4px 8px',
                                                                    borderRadius: '4px',
                                                                    cursor: 'pointer',
                                                                    fontSize: '0.72rem'
                                                                }}
                                                            >
                                                                👤 빙의
                                                            </button>
                                                        )}
                                                    </div>
                                                )}
                                            </td>
                                        </tr>
                                    ))
                                )}
                            </tbody>
                        </table>
                    </div>
                </div>
            )}

            {showRegistrationModal && (
                <StudentRegistrationModal
                    onClose={() => { setShowRegistrationModal(false); setRenewalStudentName(null); }}
                    onSuccess={handleRegistrationSuccess}
                    initialRenewalName={renewalStudentName}
                />
            )}

            {contractChangeTarget && <ContractChangeModal student={contractChangeTarget} onClose={() => setContractChangeTarget(null)} onSaved={() => { setContractChangeTarget(null); refresh(); }} />}
            {adjustmentTarget && <AdjustPausedSessionsModal
                studentName={adjustmentTarget}
                onClose={() => setAdjustmentTarget(null)}
                onSaved={async () => {
                    setAdjustmentTarget(null);
                    try { if (refresh) await refresh(); }
                    catch { alert('차감 저장은 완료됐지만 목록 갱신에 실패했습니다. 새로고침해주세요.'); return; }
                    alert('잔여 횟수 조정을 저장했습니다.');
                }}
            />}

            {resumeTarget && (
                <ResumeStudentModal
                    key={resumeInfoLoading ? 'loading' : resumeInfoError ? 'error' : resumeRegistrations.map(item => `${item.origStartDigits}-${item.n}`).join('|')}
                    studentName={resumeTarget['이름']}
                    registrations={resumeRegistrations}
                    loading={resumeInfoLoading}
                    loadError={resumeInfoError}
                    holidays={normalizedHolidays}
                    processing={actionProcessing === '재개 처리 중...'}
                    onRetry={() => loadResumeInfo(resumeTarget)}
                    onClose={() => {
                        if (actionProcessing === '재개 처리 중...') return;
                        setResumeTarget(null);
                        setResumeRegistrations([]);
                        setResumeInfoError('');
                    }}
                    onSubmit={handleResumeSubmit}
                />
            )}

            {/* 계약 이력 모달 */}
            {contractHistoryTarget && (
                <ContractHistory
                    studentName={contractHistoryTarget}
                    isCoach={true}
                    onClose={() => setContractHistoryTarget(null)}
                />
            )}

            {/* 결석 처리 모달 */}
            {absenceTarget && (
                <div className="absence-modal-overlay" onClick={(e) => { if (e.target === e.currentTarget) setAbsenceTarget(null); }}>
                    <div className="absence-modal-content">
                        <h2 className="absence-modal-title">결석 처리</h2>
                        <p className="absence-modal-student">{absenceTarget['이름']} ({absenceTarget['요일 및 시간'] || '-'})</p>

                        <div className="absence-date-input-row">
                            <input
                                type="date"
                                value={absenceDateInput}
                                onChange={(e) => setAbsenceDateInput(e.target.value)}
                                className="absence-date-input"
                            />
                            <button onClick={handleAddAbsenceDate} className="absence-add-btn">
                                추가
                            </button>
                        </div>

                        {absenceDates.length > 0 && (
                            <div className="absence-date-list">
                                {absenceDates.map(date => {
                                    const d = new Date(date + 'T00:00:00');
                                    const dayNames = ['일', '월', '화', '수', '목', '금', '토'];
                                    return (
                                        <div key={date} className="absence-date-item">
                                            <span>{date} ({dayNames[d.getDay()]})</span>
                                            <button onClick={() => handleRemoveAbsenceDate(date)} className="absence-remove-btn">X</button>
                                        </div>
                                    );
                                })}
                            </div>
                        )}

                        <div className="absence-info-box">
                            <p>- 특이사항에 결석 날짜가 기록됩니다.</p>
                            <p>- 수업일에 해당하는 결석만큼 종료날짜가 연장됩니다.</p>
                        </div>

                        <div className="absence-modal-actions">
                            <button
                                className="absence-cancel-btn"
                                onClick={() => setAbsenceTarget(null)}
                                disabled={absenceProcessing}
                            >
                                취소
                            </button>
                            <button
                                className="absence-submit-btn"
                                onClick={handleSubmitAbsence}
                                disabled={absenceProcessing || absenceDates.length === 0}
                            >
                                {absenceProcessing ? '처리 중...' : `결석 처리 (${absenceDates.length}일)`}
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {/* 수강 종료 모달 — 기록 보존 / 전부 삭제 선택 */}
            {endTarget && (
                <div className="absence-modal-overlay" onClick={(e) => { if (e.target === e.currentTarget) setEndTarget(null); }}>
                    <div className="absence-modal-content">
                        <h2 className="absence-modal-title">수강 종료</h2>
                        <p className="absence-modal-student">{endTarget['이름']} ({endTarget['요일 및 시간'] || '-'})</p>

                        <div className="absence-info-box">
                            <p>· 두 방식 모두 시간표에서 제거됩니다.</p>
                            <p>· <strong>기록 보존</strong>: 보강·훈련일지·계정 등을 남겨 나중에 이어서 할 수 있어요.</p>
                            <p>· <strong>전부 삭제</strong>: 앱 기록(계정·보강·홀딩·결석·대기·훈련일지·PR·1RM·도장·자율운동·고정메모)을 삭제합니다. 되돌릴 수 없어요.</p>
                            <p>· <strong>명예 졸업</strong>: 기록 보존 종료와 같고, 게시판 이름 앞에 졸업 칩이 붙어요. 칩을 눌러 취소할 수 있어요.</p>
                            <p>· 시트 등록·결제 이력과 게시판 글은 모든 경우 보존됩니다.</p>
                        </div>

                        <div className="absence-modal-actions end-class-actions">
                            <button className="absence-cancel-btn" onClick={() => setEndTarget(null)}>
                                취소
                            </button>
                            <button className="absence-submit-btn" onClick={() => runEndClass(endTarget, false)}>
                                기록 보존하고 종료
                            </button>
                            <button
                                className="absence-submit-btn"
                                style={{ backgroundColor: 'var(--cta-dark)', borderColor: 'var(--cta-dark)', color: '#fff' }}
                                onClick={() => runEndClass(endTarget, false, true)}
                            >
                                🎓 명예 졸업
                            </button>
                            <button
                                className="absence-submit-btn"
                                style={{ backgroundColor: 'var(--error)', borderColor: 'var(--error)', color: '#fff' }}
                                onClick={() => runEndClass(endTarget, true)}
                            >
                                전부 삭제
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {showSmsModal && (
                <SmsSendModal
                    recipients={smsRecipients}
                    onClose={() => setShowSmsModal(false)}
                />
            )}

            {/* 홀딩 처리 모달 */}
            {holdingTarget && (
                <div className="absence-modal-overlay" onClick={(e) => { if (e.target === e.currentTarget) setHoldingTarget(null); }}>
                    <div className="absence-modal-content">
                        <h2 className="absence-modal-title">홀딩 처리</h2>
                        <p className="absence-modal-student">{holdingTarget['이름']} ({holdingTarget['요일 및 시간'] || '-'})</p>
                        <p style={{ fontSize: '13px', color: '#6b7280', marginBottom: '12px' }}>
                            수강기간: {holdingTarget['시작날짜'] || '-'} ~ {holdingTarget['종료날짜'] || '-'}
                            {' | '}홀딩: {getStudentField(holdingTarget, '홀딩 사용여부') || 'X'}
                        </p>

                        {/* 기존 활성 홀딩 목록 */}
                        {existingHoldings.length > 0 && (
                            <div style={{ marginBottom: '16px' }}>
                                <p style={{ fontSize: '13px', fontWeight: '600', color: '#374151', marginBottom: '8px' }}>활성 홀딩 목록</p>
                                {existingHoldings.map(h => (
                                    <div key={h.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '10px 12px', background: 'var(--accent-10)', borderRadius: '8px', border: '1px solid var(--accent-30)', marginBottom: '6px' }}>
                                        <div>
                                            <span style={{ fontSize: '14px', color: '#374151' }}>
                                                {h.startDate} ~ {h.endDate}
                                            </span>
                                            <span style={{ marginLeft: '8px', color: '#6b7280', fontSize: '12px' }}>
                                                ({h.dates ? h.dates.length : '?'}일)
                                            </span>
                                        </div>
                                        <button
                                            onClick={() => handleCancelHolding(h)}
                                            disabled={holdingCancelling}
                                            style={{
                                                padding: '5px 12px',
                                                background: '#dc2626',
                                                color: 'white',
                                                border: 'none',
                                                borderRadius: '6px',
                                                cursor: holdingCancelling ? 'not-allowed' : 'pointer',
                                                fontSize: '13px',
                                                opacity: holdingCancelling ? 0.6 : 1
                                            }}
                                        >
                                            {holdingCancelling ? '처리 중...' : '취소'}
                                        </button>
                                    </div>
                                ))}
                            </div>
                        )}

                        {agreedAbsenceDates(holdingTarget).size > 0 && (
                            <p style={{ fontSize: '13px', color: 'var(--error)', marginBottom: '12px' }}>
                                합의결석(이미 연장됨): {[...agreedAbsenceDates(holdingTarget)].sort().map(formatMonthDay).join(', ')}
                            </p>
                        )}

                        {/* 새 홀딩 추가 */}
                        <p style={{ fontSize: '13px', fontWeight: '600', color: '#374151', marginBottom: '8px' }}>새 홀딩 추가</p>
                        <div className="absence-date-input-row">
                            <input
                                type="date"
                                value={holdingDateInput}
                                onChange={(e) => setHoldingDateInput(e.target.value)}
                                className="absence-date-input"
                            />
                            <button onClick={handleAddHoldingDate} className="absence-add-btn">
                                추가
                            </button>
                        </div>

                        {holdingDates.length > 0 && (
                            <div className="absence-date-list">
                                {holdingDates.map(date => {
                                    const d = new Date(date + 'T00:00:00');
                                    const dayNames = ['일', '월', '화', '수', '목', '금', '토'];
                                    return (
                                        <div key={date} className="absence-date-item">
                                            <span>{date} ({dayNames[d.getDay()]})</span>
                                            <button onClick={() => handleRemoveHoldingDate(date)} className="absence-remove-btn">X</button>
                                        </div>
                                    );
                                })}
                            </div>
                        )}

                        <div className="absence-info-box">
                            <p>- Google Sheets + Firebase에 모두 기록됩니다.</p>
                            <p>- 홀딩 기간만큼 종료날짜가 자동 연장됩니다.</p>
                            <p>- 미리 등록이 있으면 시작일/종료일이 자동 조정됩니다.</p>
                        </div>

                        <div className="absence-modal-actions">
                            <button
                                className="absence-cancel-btn"
                                onClick={() => setHoldingTarget(null)}
                                disabled={holdingProcessing}
                            >
                                취소
                            </button>
                            <button
                                className="absence-submit-btn"
                                onClick={handleSubmitHolding}
                                disabled={holdingProcessing || holdingDates.length === 0}
                                style={{ background: 'var(--accent)' }}
                            >
                                {holdingProcessing ? '처리 중...' : `홀딩 처리 (${holdingDates.length}일)`}
                            </button>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
};

export default StudentManager;
