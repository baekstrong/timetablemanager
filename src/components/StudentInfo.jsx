import { useState, useMemo, useEffect } from 'react';
import { useGoogleSheets } from '../contexts/GoogleSheetsContext';
// isExpiringSoon, isExpired 사용하지 않음 - 추후 필요시 복원
import { getActiveMakeupRequests, getHoldingHistory, getHolidays } from '../services/firebaseService';
import { getMembershipRegistrations, getMembershipHoldings, registrationContainsDate } from '../utils/membershipRegistrations';
import { getWorkoutDaysTotal } from '../services/workoutDaysService';
import WorkoutDaysTotal from './WorkoutDaysTotal';
import ContractHistory from './ContractHistory';
import PasswordChangeCard from './PasswordChangeCard';
import './StudentInfo.css';

// 시트가 오기 전 잠깐만 쓰이는 빈 값 (로딩 오버레이가 가린다).
// 끝내 안 오면 아래 '정보 없음' 화면으로 빠지므로 이 값이 노출되는 일은 없다.
// ⚠️ 예전엔 여기에 그럴싸한 목 데이터(2025-12-20~2026-01-19, 주2회, 남은 8회)가 있었다.
// 오버레이가 Firebase만 기다리고 시트는 안 기다려서, 수강생 화면에 남의 날짜가 1~2초
// 진짜처럼 떴다가 바뀌었다. 시트에 행이 없는 계정은 그 가짜가 영구히 보였다.
const infoServices = { getActiveMakeupRequests, getHoldingHistory, getHolidays, getWorkoutDaysTotal };

const EMPTY_MEMBERSHIP = {
    studentName: '', startDate: '', endDate: '', weeklyFrequency: 0,
    totalSessions: 0, completedSessions: 0, remainingSessions: 0,
    remainingHolding: 0, totalHolding: 0, usedHolding: 0,
    registrationMonths: 0, attendanceCount: 0, totalClasses: 0,
};

const StudentInfo = ({ user, studentData, isLoading = false, isImpersonating = false, readOnly = false, onNavigate, onLogout, hasPendingContract = false, services = infoServices }) => {
    const { getActiveMakeupRequests, getHoldingHistory, getHolidays } = services;
    const { calculateMembershipStats, generateAttendanceHistory } = useGoogleSheets();
    const [activeMakeups, setActiveMakeups] = useState([]);
    const [holdingHistory, setHoldingHistory] = useState([]);
    const [firebaseHolidays, setFirebaseHolidays] = useState([]);
    const [showContractHistory, setShowContractHistory] = useState(false);
    const [loading, setLoading] = useState(true);
    // 구글 시트(studentData)는 App이 로그인 직후 백그라운드로 받아온다 — 그게 제일 느리므로
    // Firebase 3건과 함께 기다린다.
    const stillLoading = loading || isLoading;

    // Firebase에서 보강 신청 + 홀딩 이력 + 공휴일 로드
    useEffect(() => {
        const loadData = async () => {
            if (!user) return;
            setLoading(true);
            // 하나가 실패해도 받은 것은 쓴다. 휴일까지 버리면 남은 횟수가 틀리게 보인다.
            const [makeups, holdings, holidays] = (await Promise.allSettled([
                getActiveMakeupRequests(user.username),
                getHoldingHistory(user.username),
                getHolidays()
            ])).map(result => {
                if (result.status === 'rejected') console.error('데이터 조회 실패:', result.reason);
                return result.value || [];
            });
            setActiveMakeups(makeups.filter(m => m.status === 'active'));
            setHoldingHistory(holdings.filter(h => h.status !== 'cancelled'));
            setFirebaseHolidays(holidays);
            setLoading(false);
        };
        loadData();
    }, [user, getActiveMakeupRequests, getHoldingHistory, getHolidays]);

    // 구글 시트 데이터로부터 수강권 정보 계산
    const membershipInfo = useMemo(
        () => (studentData ? calculateMembershipStats(studentData, firebaseHolidays, { holdings: holdingHistory, makeups: activeMakeups }) : EMPTY_MEMBERSHIP),
        [studentData, calculateMembershipStats, firebaseHolidays, holdingHistory, activeMakeups]
    );

    // 현재+미리 등록의 실제 기간에 속한 사용만 표시한다. 지난 등록/취소 건은 제외한다.
    const currentHoldings = useMemo(
        () => getMembershipHoldings(studentData, holdingHistory, activeMakeups),
        [studentData, holdingHistory, activeMakeups]
    );
    const actualRemainingHolding = membershipInfo.remainingHolding;

    // 출석 내역 생성 (보강 + 홀딩 데이터 반영)
    const attendanceHistory = useMemo(() => {
        if (!studentData) return [];

        // 구글 시트에서 출석 내역 생성
        let history = generateAttendanceHistory(studentData, firebaseHolidays);

        // 보강 신청 반영 (복수 건)
        if (activeMakeups.length > 0) {
            const today = new Date();
            today.setHours(0, 0, 0, 0);

            for (const makeup of activeMakeups) {
                if (!getMembershipRegistrations(studentData).some(registration =>
                    registrationContainsDate(registration, makeup.originalClass?.date))) continue;
                const originalDate = makeup.originalClass.date;
                const makeupDate = makeup.makeupClass.date;
                const makeupPeriod = `${makeup.makeupClass.period}교시`;

                // 원래 수업일 → 보강변경 표시
                history = history.map(record => {
                    if (record.date === originalDate) {
                        return { ...record, status: '보강변경', type: '정규→보강' };
                    }
                    return record;
                });

                // 보강 날짜가 오늘 이전이면 출석 내역에 추가
                const makeupDateObj = new Date(makeupDate + 'T00:00:00');
                if (makeupDateObj <= today) {
                    const existingMakeup = history.find(r => r.date === makeupDate && r.type === '보강');
                    if (!existingMakeup) {
                        history.push({
                            date: makeupDate,
                            period: makeupPeriod,
                            type: '보강',
                            status: '출석'
                        });
                    }
                }
            }
        }

        // 홀딩 기간 + 보강변경 날짜는 출석 내역에서 제외 (출석한 것만 표시)
        history = history.filter(record => {
            if (record.status === '보강변경') return false;
            if (currentHoldings.some(h => record.date >= h.startDate && record.date <= h.endDate)) return false;
            return true;
        });

        // 날짜순 정렬 (최신순). 등록 회차 전부 표시 (주2회=8 / 주3회=12 / 주4회=16회차)
        history.sort((a, b) => new Date(b.date) - new Date(a.date));
        return history;
    }, [studentData, generateAttendanceHistory, activeMakeups, currentHoldings, firebaseHolidays]);

    const getStatusColor = (status) => {
        switch (status) {
            case '출석': return 'attended';
            case '홀딩': return 'holding';
            case '결석': return 'absent';
            case '보강변경': return 'makeup-changed';
            default: return '';
        }
    };

    const attendanceRate = membershipInfo.totalClasses > 0
        ? Math.min(100, (membershipInfo.attendanceCount / membershipInfo.totalClasses) * 100).toFixed(1)
        : '0.0';

    const attendanceTotal = user?.username
        ? <WorkoutDaysTotal userName={user.username} load={services.getWorkoutDaysTotal} />
        : null;

    return (
        <div className="student-info-container">
            {stillLoading && (
                <div style={{
                    position: 'fixed', top: 0, left: 0, right: 0, bottom: 0,
                    background: 'rgba(255,255,255,0.85)', zIndex: 9999,
                    display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center',
                    backdropFilter: 'blur(2px)'
                }}>
                    <div style={{
                        width: '40px', height: '40px', border: '4px solid #e5e7eb',
                        borderTop: '4px solid var(--accent)', borderRadius: '50%',
                        animation: 'spin 1s linear infinite'
                    }} />
                    <p style={{ marginTop: '16px', color: '#4b5563', fontSize: '15px', fontWeight: 500 }}>
                        정보를 받아오고 있습니다...
                    </p>
                    <style>{`@keyframes spin { to { transform: rotate(360deg); } }`}</style>
                </div>
            )}
            <div className="student-info-header">
                <h1 className="student-info-title">내 정보</h1>
                {!readOnly && onLogout && <button type="button" className="student-info-logout" onClick={onLogout}>로그아웃</button>}
            </div>

            {!readOnly && hasPendingContract && onNavigate && (
                <div className="student-account-actions">
                    <button type="button" onClick={() => onNavigate('contractView')}>재등록 계약서 확인 <span aria-hidden="true">→</span></button>
                </div>
            )}

            {/* 시트에 행이 없으면 studentData가 끝내 안 채워진다. 예전엔 그 자리에 목 데이터가
                그려져 남의 수강 기간이 진짜처럼 보였다 → 못 찾았다고 그대로 말한다. */}
            {!stillLoading && !studentData ? (
                <div className="student-info-content">
                    <div className="membership-card">
                        <h2>수강 정보</h2>
                        <p style={{ color: 'var(--text-secondary)', lineHeight: 1.7, margin: '0.75rem 0 0' }}>
                            수강 정보를 찾을 수 없습니다.<br />
                            등록이 아직 반영되지 않았을 수 있으니 코치에게 문의해주세요.
                        </p>
                    </div>
                    {!readOnly && !isImpersonating && <PasswordChangeCard userName={user.username} />}
                </div>
            ) : (!stillLoading && studentData?._pausedTotal !== undefined) ? (
                /* 정지 중: 기간·진행률 대신 남은 횟수만 보여준다 (자율 전용이면 주간 차감 안내) */
                <div className="student-info-content">
                    <div className="membership-card">
                        <div className="card-header">
                            <h2>수강 정보</h2>
                        </div>
                        <div className="membership-details">
                            <div className="detail-row">
                                <span className="detail-label">수강생</span>
                                <span className="detail-value">{user.username}</span>
                            </div>
                            <div className="detail-row">
                                <span className="detail-label">상태</span>
                                <span className="detail-value">{studentData._freeOnly ? '일시정지 (자율운동 이용)' : '일시정지'}</span>
                            </div>
                            <div className="detail-row">
                                <span className="detail-label">남은 횟수</span>
                                <span className="detail-value highlight">{studentData._pausedTotal}회</span>
                            </div>
                            {studentData._freeOnly?.nextDeduction && (
                                <div className="detail-row">
                                    <span className="detail-label">다음 차감</span>
                                    <span className="detail-value">
                                        {studentData._freeOnly.nextDeduction.getMonth() + 1}월 {studentData._freeOnly.nextDeduction.getDate()}일 (매주 1회)
                                    </span>
                                </div>
                            )}
                        </div>
                        <p style={{ color: 'var(--text-secondary)', lineHeight: 1.7, margin: '0.75rem 0 0', fontSize: '0.9em' }}>
                            {studentData._freeOnly
                                ? '정규 수업 대신 자율운동으로 이용 중이라 일주일마다 1회씩 차감됩니다. 수업 재개는 코치에게 문의해주세요.'
                                : '수강이 일시정지된 상태입니다. 재개는 코치에게 문의해주세요.'}
                        </p>
                    </div>
                    <div className="stats-card">
                        <h2>출석 통계</h2>
                        {attendanceTotal}
                    </div>
                    {!readOnly && !isImpersonating && <PasswordChangeCard userName={user.username} />}
                </div>
            ) : (
            <div className="student-info-content">
                {/* 수강권 정보 카드 */}
                <div className="membership-card">
                    <div className="card-header">
                        <h2>수강 정보</h2>
                        {membershipInfo.remainingSessions <= 2 && membershipInfo.remainingSessions > 0 && (
                            <span className="warning-badge">⚠️ 만료 임박</span>
                        )}
                        {membershipInfo.remainingSessions === 0 && membershipInfo.endDate && new Date(membershipInfo.endDate) < new Date() && (
                            <span className="expired-badge">❌ 만료됨</span>
                        )}
                    </div>

                    <div className="membership-details">
                        <div className="detail-row">
                            <span className="detail-label">수강생</span>
                            <span className="detail-value">{membershipInfo.studentName}</span>
                        </div>
                        <div className="detail-row">
                            <span className="detail-label">주횟수</span>
                            <span className="detail-value">주 {membershipInfo.weeklyFrequency}회</span>
                        </div>
                        <div className="detail-row">
                            <span className="detail-label">시작일</span>
                            <span className="detail-value">{membershipInfo.startDate}</span>
                        </div>
                        <div className="detail-row">
                            <span className="detail-label">종료일</span>
                            <span className="detail-value highlight">{membershipInfo.endDate}</span>
                        </div>
                        <div className="detail-row">
                            <span className="detail-label">남은 횟수</span>
                            <span className={`detail-value ${membershipInfo.remainingSessions <= 2 ? 'warning' : ''}`}>
                                {membershipInfo.remainingSessions}회
                            </span>
                        </div>
                        <div className="detail-row">
                            <span className="detail-label">홀딩</span>
                            <span className="detail-value">
                                {actualRemainingHolding}회 남음
                                {membershipInfo.registrationMonths > 1 && (
                                    <span style={{ fontSize: '0.85em', color: 'var(--text-secondary)', marginLeft: '8px' }}>
                                        ({membershipInfo.registrationMonths}개월 등록)
                                    </span>
                                )}
                            </span>
                        </div>
                        {/* 홀딩 사용 기간 표시 (현재 등록 기간 내 홀딩만, 취소 제외) */}
                        {currentHoldings.length > 0 && (
                            <div className="holding-periods">
                                <span className="detail-label" style={{ marginBottom: '4px', display: 'block' }}>홀딩 사용 기간</span>
                                {currentHoldings.map((h, idx) => (
                                    <div key={h.id || idx} className="holding-period-item">
                                        <span className="holding-status-dot completed" />
                                        <span className="holding-period-dates">
                                            {h.startDate} ~ {h.endDate}
                                        </span>
                                    </div>
                                ))}
                            </div>
                        )}
                    </div>

                    {/* 진행률 바 */}
                    <div className="progress-section">
                        <div className="progress-header">
                            <span>수업 진행률</span>
                            <span>{membershipInfo.remainingSessions}회 남음</span>
                        </div>
                        <div className="progress-bar">
                            <div
                                className="progress-fill"
                                style={{
                                    width: `${Math.max(0, Math.min(100, ((membershipInfo.totalSessions - membershipInfo.remainingSessions) / (membershipInfo.totalSessions || 1)) * 100))}%`,
                                    background: membershipInfo.remainingSessions <= 2
                                        ? 'var(--error)'
                                        : 'var(--accent)'
                                }}
                            />
                        </div>
                    </div>

                    {membershipInfo.remainingSessions <= 2 && membershipInfo.remainingSessions > 0 && (
                        <div className="alert-box warning">
                            <span className="alert-icon">⚠️</span>
                            <div className="alert-content">
                                <strong>수강권 만료 임박</strong>
                                <p>수강권이 {membershipInfo.remainingSessions}회 남았습니다. 연장을 원하시면 문의해주세요.</p>
                            </div>
                        </div>
                    )}
                </div>

                {/* 출석 통계 카드 */}
                <div className="stats-card">
                    <h2>출석 통계</h2>
                    {attendanceTotal}
                    <h3 className="stats-subtitle">
                        이번 수강권
                        <span>{membershipInfo.startDate} ~ {membershipInfo.endDate}</span>
                    </h3>
                    <div className="stats-grid">
                        <div className="stat-item">
                            <div className="stat-icon">📊</div>
                            <div className="stat-info">
                                <div className="stat-value">{attendanceRate}%</div>
                                <div className="stat-label">출석률</div>
                            </div>
                        </div>
                        <div className="stat-item">
                            <div className="stat-icon">✅</div>
                            <div className="stat-info">
                                <div className="stat-value">{membershipInfo.attendanceCount}회</div>
                                <div className="stat-label">출석</div>
                            </div>
                        </div>
                        <div className="stat-item">
                            <div className="stat-icon">📚</div>
                            <div className="stat-info">
                                <div className="stat-value">{membershipInfo.totalClasses}회</div>
                                <div className="stat-label">등록한 수업</div>
                            </div>
                        </div>
                        <div className="stat-item">
                            <div className="stat-icon">⏸️</div>
                            <div className="stat-info">
                                <div className="stat-value">{actualRemainingHolding}회</div>
                                <div className="stat-label">남은 홀딩</div>
                            </div>
                        </div>
                    </div>
                </div>

                {/* 출석 내역 카드 */}
                <div className="attendance-card">
                    <h2>출석 내역</h2>
                    <div className="attendance-list">
                        {attendanceHistory.map((record, index) => (
                            <div key={index} className="attendance-item">
                                <div className="attendance-date">{record.date}</div>
                                <div className="attendance-period">{record.period}</div>
                                <div className={`attendance-type ${record.type === '보강' ? 'makeup' : ''}`}>{record.type}</div>
                                <div className={`attendance-status ${getStatusColor(record.status)}`}>
                                    {record.status}
                                </div>
                            </div>
                        ))}
                    </div>
                </div>

                {/* 계약 이력 */}
                <div className="contract-history-card" style={{
                    background: 'white',
                    borderRadius: '16px',
                    padding: '1.25rem',
                    marginTop: '1rem',
                    border: '1px solid var(--hairline)'
                }}>
                    <button
                        type="button"
                        disabled={readOnly}
                        title={readOnly ? '실데이터 조회 전용 화면에서는 계약 이력을 열지 않습니다.' : undefined}
                        onClick={() => setShowContractHistory(true)}
                        style={{
                            width: '100%',
                            padding: '0.75rem',
                            background: 'var(--canvas-tint)',
                            border: '1.5px solid var(--hairline)',
                            borderRadius: '10px',
                            fontSize: '0.95rem',
                            fontWeight: '600',
                            color: 'var(--text)',
                            cursor: readOnly ? 'default' : 'pointer',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            gap: '0.5rem'
                        }}
                    >
                        {readOnly ? '계약 이력 · 조회 전용 화면에서 제외' : '계약 이력 보기'}
                    </button>
                </div>

                {/* 비밀번호 변경 (빙의 모드에서는 숨김) */}
                {!readOnly && !isImpersonating && <PasswordChangeCard userName={user.username} />}
            </div>
            )}

            {!readOnly && showContractHistory && (
                <ContractHistory
                    studentName={user.username}
                    loadHistory={services.getContractHistory}
                    isCoach={false}
                    onClose={() => setShowContractHistory(false)}
                />
            )}
        </div>
    );
};

export default StudentInfo;
