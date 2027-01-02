import { useState, useEffect } from 'react';
import { getPendingContractForStudent, agreeToContract } from '../services/firebaseService';
import { readSheetData, writeSheetData, formatCellsAsync } from '../services/googleSheetsService';
import { CONTRACT_TITLE, TRAINING_RULES, VALID_SESSION_COUNTS, GUARANTEES, RISK_NOTICE, SIGNATURE_STATEMENT } from '../data/contractTerms';
import { contractPaymentText, splitPaymentRows } from '../utils/splitPayment';
import { findContractRow } from '../utils/contractRow';
import './ContractView.css';

// YYMMDD → YYYY-MM-DD 표시용
const formatYYMMDD = (yymmdd) => {
    if (!yymmdd || yymmdd.length !== 6) return yymmdd || '';
    const yy = yymmdd.slice(0, 2);
    const mm = yymmdd.slice(2, 4);
    const dd = yymmdd.slice(4, 6);
    return `20${yy}-${mm}-${dd}`;
};

const ContractView = ({ user, onBack, onAgreed }) => {
    const [contract, setContract] = useState(null);
    const [loading, setLoading] = useState(true);
    const [agreed, setAgreed] = useState(false);
    const [submitting, setSubmitting] = useState(false);
    const [loadFailed, setLoadFailed] = useState(false);
    const [attempt, setAttempt] = useState(0);

    useEffect(() => {
        let alive = true;
        const loadContract = async () => {
            try {
                const c = await getPendingContractForStudent(user.username);
                if (alive) { setContract(c); setLoadFailed(false); }
            } catch (err) {
                console.error('계약서 로드 실패:', err);
                if (alive) setLoadFailed(true);
            }
            if (alive) setLoading(false);
        };
        loadContract();
        return () => { alive = false; };
    }, [user.username, attempt]);

    const handleAgree = async () => {
        if (!agreed) {
            alert('약관에 동의해주세요.');
            return;
        }
        if (!contract) return;

        setSubmitting(true);
        try {
            const { registrationData, targetSheet } = contract;

            // 1. 시트에서 빈 행 위치와 다음 번호 계산
            // (append+OVERWRITE의 표 자동감지는 이 시트의 우측 집계 블록 T~AH 때문에
            //  새 행을 정확한 위치에 기록하지 못하므로, 신규 승인과 동일하게 빈 행을 직접 계산해 update 한다)
            const rows = await readSheetData(`${targetSheet}!A:R`);
            // 이미 시트에 등록된 계약이면 다시 쓰지 않는다(지난번에 응답이나 동의 표시만 실패했거나 같은 계약서가 두 번 온 경우).
            const registered = findContractRow(rows, registrationData);
            if (registered && !registered.same) {
                alert('같은 날 시작하는 재등록이 이미 있는데 이 계약서와 내용이 달라요.\n코치에게 문의해주세요.');
                setSubmitting(false);
                return;
            }
            let lastDataRowIndex = 1;
            for (let i = rows.length - 1; i >= 2; i--) {
                if (rows[i] && rows[i][1]) {
                    lastDataRowIndex = i;
                    break;
                }
            }
            const targetRow = lastDataRowIndex + 1 + 1;

            // A열 번호 자동 부여 (A열 최대값 + 1)
            let maxNumber = 0;
            for (let i = 2; i < rows.length; i++) {
                if (rows[i] && rows[i][0]) {
                    const num = parseInt(rows[i][0]);
                    if (!isNaN(num) && num > maxNumber) {
                        maxNumber = num;
                    }
                }
            }
            const newNumber = maxNumber + 1;

            // 2. 행 데이터 구성
            const rowData = [
                newNumber,                              // A: 번호 (A열 최대값+1)
                registrationData.이름,                  // B: 이름
                registrationData.주횟수,                // C: 주횟수
                registrationData['요일 및 시간'],       // D: 요일 및 시간
                registrationData.특이사항,              // E: 특이사항
                '재등록',                               // F: 신규/재등록
                registrationData.시작날짜,              // G: 시작날짜
                registrationData.종료날짜,              // H: 종료날짜
                registrationData.결제금액,              // I: 결제금액
                registrationData.결제일,                // J: 결제일
                registrationData.결제유무,              // K: 결제유무
                registrationData.결제방식,              // L: 결제방식
                registrationData['홀딩 사용여부'],      // M: 홀딩 사용여부
                '',                                     // N: 홀딩 시작일
                '',                                     // O: 홀딩 종료일
                registrationData.핸드폰,                // P: 핸드폰
                registrationData.성별,                  // Q: 성별
                registrationData.직업                   // R: 직업
            ];

            if (!registered) {
                // 3. 시트의 빈 행에 직접 기록 (행 삽입 없음 → 우측 집계 블록 T~AH 위치 유지)
                // 분할결제면 나머지 결제 줄까지 한 번에 쓴다. 서버(_sheetOwnership)가 계약서와 줄 수·값을 대조한다.
                const sheetRows = [rowData, ...splitPaymentRows(registrationData)];
                await writeSheetData(`${targetSheet}!A${targetRow}:R${targetRow + sheetRows.length - 1}`, sheetRows);
                const appendedRow = targetRow;

                // 4. 서식 적용 (재등록이므로 주황색 없음, 미결제만 빨간색)
                try {
                    const paymentEmpty = [];
                    if (appendedRow && !registrationData.결제일) paymentEmpty.push(`J${appendedRow}`);
                    if (appendedRow && !registrationData.결제유무) paymentEmpty.push(`K${appendedRow}`);
                    if (appendedRow && !registrationData.결제방식) paymentEmpty.push(`L${appendedRow}`);
                    if (appendedRow && paymentEmpty.length > 0) {
                        formatCellsAsync(paymentEmpty, targetSheet, { red: 0.92, green: 0.36, blue: 0.36 });
                    }
                } catch (err) {
                    console.warn('서식 적용 실패:', err);
                }
            }

            // 5. Firebase 상태 업데이트
            await agreeToContract(contract.id);
            onAgreed?.(contract.id);

            alert('계약에 동의하였습니다. 등록이 완료되었습니다.');
            onBack();
        } catch (err) {
            console.error('계약 동의 처리 실패:', err);
            alert('처리 중 오류가 발생했습니다: ' + err.message);
        }
        setSubmitting(false);
    };

    if (loading) {
        return (
            <div className="contract-view-container">
                <div className="contract-loading">계약서를 불러오는 중...</div>
            </div>
        );
    }

    if (!contract) {
        return (
            <div className="contract-view-container">
                <div className="contract-header">
                    <button onClick={onBack} className="contract-back-btn">
                        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
                        </svg>
                        뒤로가기
                    </button>
                </div>
                {/* 못 불러온 것을 '없음'으로 보여주면 도착한 계약서를 못 찾는다 */}
                {loadFailed ? (
                    <div className="contract-empty" role="alert">
                        <p>계약서를 불러오지 못했어요. 인터넷 연결을 확인해주세요.</p>
                        <button className="contract-agree-btn" style={{ marginTop: '1rem' }} onClick={() => { setLoading(true); setAttempt(attempt + 1); }}>다시 불러오기</button>
                    </div>
                ) : <div className="contract-empty">대기 중인 계약서가 없습니다.</div>}
            </div>
        );
    }

    const rd = contract.registrationData;
    const paymentText = contractPaymentText(rd);

    return (
        <div className="contract-view-container">
            <div className="contract-header">
                <button onClick={onBack} className="contract-back-btn">
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
                    </svg>
                    뒤로가기
                </button>
                <h1 className="contract-title">{CONTRACT_TITLE}</h1>
            </div>

            <div className="contract-content">
                {/* 등록 정보 카드 */}
                <div className="contract-info-card">
                    <h2 className="contract-section-title">등록 정보</h2>
                    <div className="contract-info-grid">
                        <div className="contract-info-row">
                            <span className="contract-info-label">이름</span>
                            <span className="contract-info-value">{rd.이름}</span>
                        </div>
                        <div className="contract-info-row">
                            <span className="contract-info-label">주횟수</span>
                            <span className="contract-info-value">주 {rd.주횟수}회</span>
                        </div>
                        <div className="contract-info-row">
                            <span className="contract-info-label">요일/시간</span>
                            <span className="contract-info-value">{rd['요일 및 시간']}</span>
                        </div>
                        <div className="contract-info-row">
                            <span className="contract-info-label">등록기간</span>
                            <span className="contract-info-value">{rd.등록개월수 || '1'}개월</span>
                        </div>
                        <div className="contract-info-row">
                            <span className="contract-info-label">시작일</span>
                            <span className="contract-info-value">{formatYYMMDD(rd.시작날짜)}</span>
                        </div>
                        <div className="contract-info-row">
                            <span className="contract-info-label">종료일</span>
                            <span className="contract-info-value">{formatYYMMDD(rd.종료날짜)}</span>
                        </div>
                        <div className="contract-info-row">
                            <span className="contract-info-label">결제금액</span>
                            <span className="contract-info-value">{paymentText.amount}</span>
                        </div>
                        <div className="contract-info-row">
                            <span className="contract-info-label">결제방식</span>
                            <span className="contract-info-value">{paymentText.method}</span>
                        </div>
                    </div>
                </div>

                {/* 근력학교 정규반 정책 및 규정 */}
                <div className="contract-terms-card">
                    <h2 className="contract-section-title">근력학교 정규반 정책 및 규정</h2>
                    <ol className="contract-terms-list">
                        {TRAINING_RULES.map((rule, i) => (
                            <li key={i}>
                                {rule}
                                {i === 8 && (
                                    <table className="contract-valid-sessions-table">
                                        <thead>
                                            <tr>
                                                {VALID_SESSION_COUNTS.map((row) => (
                                                    <th key={row.frequency}>{row.frequency}</th>
                                                ))}
                                            </tr>
                                        </thead>
                                        <tbody>
                                            <tr>
                                                {VALID_SESSION_COUNTS.map((row) => (
                                                    <td key={row.frequency}>{row.total}</td>
                                                ))}
                                            </tr>
                                        </tbody>
                                    </table>
                                )}
                            </li>
                        ))}
                    </ol>
                </div>

                {/* 회원으로부터 보증, 승인 받은 사항 */}
                <div className="contract-terms-card">
                    <h2 className="contract-section-title">회원으로부터 보증, 승인 받은 사항</h2>
                    <ol className="contract-terms-list">
                        {GUARANTEES.map((item, i) => (
                            <li key={i}>{item}</li>
                        ))}
                    </ol>
                </div>

                {/* 위험에 대한 추정 */}
                <div className="contract-terms-card risk">
                    <h2 className="contract-section-title">위험에 대한 추정</h2>
                    <p className="contract-risk-text">{RISK_NOTICE}</p>
                </div>

                <p className="contract-signature-statement">{SIGNATURE_STATEMENT}</p>

                {/* 동의 체크박스 */}
                <div className="contract-agree-section">
                    <label className="contract-agree-label">
                        <input
                            type="checkbox"
                            checked={agreed}
                            onChange={(e) => setAgreed(e.target.checked)}
                        />
                        <span>위 약관을 모두 읽었으며 동의합니다</span>
                    </label>
                    <button
                        className="contract-agree-btn"
                        onClick={handleAgree}
                        disabled={!agreed || submitting}
                    >
                        {submitting ? '처리 중...' : '동의합니다'}
                    </button>
                </div>
            </div>
        </div>
    );
};

export default ContractView;
