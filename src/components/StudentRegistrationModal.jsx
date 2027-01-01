import { useState, useEffect, useMemo, useRef } from 'react';
import {
    getAllSheetNames,
    getCurrentSheetName,
    findStudentAcrossSheets,
    getStudentField,
    readSheetData,
    writeSheetData,
    calculateEndDateWithHolidays,
    formatCellsAsync,
    parseScheduleString,
    isHolidayDate,
    getHolidayName
} from '../services/googleSheetsService';
import { getHolidays, createRenewalContract, createNewStudentRegistration, getEntranceClasses, updateEntranceClass, updateNewStudentRegistration, ensureUserAccount } from '../services/firebaseService';
import { setStudentPassword } from '../services/authService';
import { sendApprovalNotifications } from '../services/smsService';
import { formatEntranceDate } from '../utils/dateUtils';
import { defaultRegistrationSheet } from '../utils/registrationTargetSheet';
import { nextClassDayAfter } from '../utils/registrationStartDate';
import { REGISTRATION_MONTH_OPTIONS, firstRenewalAmount, previousRegistrationMonths, renewalMonthsFields, unusedHoldingStatus } from '../utils/renewalMonths';
import { MAX_SPLIT_LINES, PAYMENT_METHODS, SPLIT_METHOD, resolvePayment, splitPaymentRows, splitRemainder, totalPayment } from '../utils/splitPayment';
import { stripContractChange } from '../utils/contractChange';
import { db } from '../config/firebase';
import { doc, getDoc, setDoc, serverTimestamp } from 'firebase/firestore';
import { CONTRACT_VERSION } from '../data/contractTerms';
import './StudentRegistrationModal.css';

// 결제방식 한글 → SMS 코드 매핑 (smsService 호환)
const PAYMENT_CODE_MAP = {
    '네이버': 'naver',
    '카드': 'card',
    '제로페이': 'zeropay',
    '계좌': 'cash'
};

// YYYY-MM-DD → YYMMDD
const convertToYYMMDD = (dateStr) => {
    if (!dateStr) return '';
    return dateStr.slice(2).replace(/-/g, '');
};

// Date → YYMMDD
const formatYYMMDD = (date) => {
    const year = String(date.getFullYear()).slice(2);
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    return `${year}${month}${day}`;
};

// Date → YYYY-MM-DD
const formatDateInput = (date) => {
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
};

// 오늘 → YYYY-MM-DD
const formatToday = () => formatDateInput(new Date());

// YYMMDD → Date
const convertYYMMDDtoDate = (yymmdd) => {
    if (!yymmdd || yymmdd.length !== 6) return null;
    const year = 2000 + parseInt(yymmdd.slice(0, 2));
    const month = parseInt(yymmdd.slice(2, 4)) - 1;
    const day = parseInt(yymmdd.slice(4, 6));
    return new Date(year, month, day);
};

const EMPTY_SPLIT_LINES = [{ 방식: '', 금액: '' }, { 방식: '', 금액: '' }];

const DAY_MAP = { '월': 1, '화': 2, '수': 3, '목': 4, '금': 5 };

// 시작날짜 선택용 미니 달력 (일~토, 공휴일·직접지정 휴일 빨간 표시 + 클릭 선택 + 휴일 경고)
// 주말은 표시만 (일=빨강/토=파랑, 선택 불가 — 수업은 월~금)
const START_CAL_WEEKDAYS = ['일', '월', '화', '수', '목', '금', '토'];

const StartDateCalendar = ({ value, onChange, holidays }) => {
    const [open, setOpen] = useState(false);
    const base = value ? new Date(value + 'T00:00:00') : new Date();
    const [view, setView] = useState({ year: base.getFullYear(), month: base.getMonth() });

    // 외부에서 값이 바뀌면(자동 세팅 등) 그 달로 이동
    useEffect(() => {
        if (value) {
            const d = new Date(value + 'T00:00:00');
            setView({ year: d.getFullYear(), month: d.getMonth() });
        }
    }, [value]);

    const weeks = useMemo(() => {
        const { year, month } = view;
        const daysInMonth = new Date(year, month + 1, 0).getDate();
        const cells = [];
        for (let d = 1; d <= daysInMonth; d++) {
            const dow = new Date(year, month, d).getDay(); // 0=일 ~ 6=토
            const iso = `${year}-${String(month + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
            cells.push({
                day: d, col: dow, iso,
                weekend: dow === 0 ? 'sun' : dow === 6 ? 'sat' : null,
                holidayName: getHolidayName(new Date(year, month, d), holidays),
            });
        }
        const rows = [];
        let row = new Array(7).fill(null);
        for (const c of cells) {
            row[c.col] = c;
            if (c.col === 6) { rows.push(row); row = new Array(7).fill(null); }
        }
        if (row.some(Boolean)) rows.push(row);
        return rows;
    }, [view, holidays]);

    const shift = (delta) => setView(v => {
        const m = v.month + delta;
        return { year: v.year + Math.floor(m / 12), month: ((m % 12) + 12) % 12 };
    });

    const selectedHolidayName = value ? getHolidayName(new Date(value + 'T00:00:00'), holidays) : null;

    return (
        <div className="reg-startcal">
            <button type="button" className="reg-startcal-field" onClick={() => setOpen(o => !o)}>
                {value || '날짜 선택'}
                <span className="reg-startcal-caret">▾</span>
            </button>
            {selectedHolidayName && (
                <div className="reg-startcal-warn">⚠️ {value}은(는) {selectedHolidayName}입니다. 시작날짜로 맞는지 확인하세요.</div>
            )}
            {open && (
                <div className="reg-startcal-pop">
                    <div className="reg-startcal-nav">
                        <button type="button" onClick={() => shift(-1)} aria-label="이전 달">‹</button>
                        <span>{view.year}년 {view.month + 1}월</span>
                        <button type="button" onClick={() => shift(1)} aria-label="다음 달">›</button>
                    </div>
                    <div className="reg-startcal-grid">
                        {START_CAL_WEEKDAYS.map((w, i) => (
                            <div key={w} className={`reg-startcal-wd${i === 0 ? ' sun' : i === 6 ? ' sat' : ''}`}>{w}</div>
                        ))}
                        {weeks.map((row, ri) => row.map((c, ci) => (
                            <button
                                type="button"
                                key={`${ri}-${ci}`}
                                className={`reg-startcal-cell${!c ? ' empty' : ''}${c && c.weekend ? ` ${c.weekend}` : ''}${c && !c.weekend && c.holidayName ? ' holiday' : ''}${c && c.iso === value ? ' selected' : ''}`}
                                disabled={!c || !!c.weekend}
                                title={c && c.holidayName ? c.holidayName : ''}
                                onClick={() => { if (c && !c.weekend) { onChange(c.iso); setOpen(false); } }}
                            >
                                {c ? c.day : ''}
                            </button>
                        )))}
                    </div>
                </div>
            )}
        </div>
    );
};

const StudentRegistrationModal = ({ onClose, onSuccess, initialRenewalName, initialEntranceId }) => {
    const [registrationType, setRegistrationType] = useState(initialRenewalName ? 'renew' : 'new');
    const [targetSheet, setTargetSheet] = useState('');
    // 코치가 드롭다운으로 직접 고르면 그 선택을 유지하고 자동 기본값을 덮어쓰지 않는다.
    const [sheetTouched, setSheetTouched] = useState(false);
    const [availableSheets, setAvailableSheets] = useState([]);
    const [holidays, setHolidays] = useState([]);
    const [submitting, setSubmitting] = useState(false);
    const [searchLoading, setSearchLoading] = useState(false);

    // 재등록: 직전 등록 종료일(YYYY-MM-DD). 시간표를 바꾸면 이 날 다음 수업일로 시작날짜를 다시 맞춘다.
    const [renewPrevEnd, setRenewPrevEnd] = useState('');
    // 재등록: 직전 등록 개월 수. null = 아직 안 불러옴, 0 = 불러왔지만 시트에서 알 수 없음
    const [renewPrevMonths, setRenewPrevMonths] = useState(null);
    // 직전 등록이 신규면 결제금액을 기본 수강료 × 개월로 채운다. 코치가 금액을 직접 고치면 더는 바꾸지 않는다.
    // 재등록끼리는 사람마다 할인이 달라 직전 금액을 그대로 쓴다(2026-12-31 사용자 결정).
    const [autoFirstRenewalAmount, setAutoFirstRenewalAmount] = useState(false);
    const holidaysRef = useRef([]);
    holidaysRef.current = holidays;

    const [absenceDates, setAbsenceDates] = useState([]);
    const [absenceDateInput, setAbsenceDateInput] = useState('');

    // 입학반 선택 (신규 모드 전용)
    const [entranceClasses, setEntranceClasses] = useState([]);
    const [selectedEntranceId, setSelectedEntranceId] = useState('');

    const [form, setForm] = useState({
        이름: '',
        주횟수: '',
        등록개월수: '1',
        '요일 및 시간': '',
        특이사항: '',
        시작날짜: '',
        종료날짜: '',
        결제금액: '',
        결제일: formatToday(),
        결제유무: '',
        결제방식: '',
        '홀딩 사용여부': 'X',
        핸드폰: '',
        성별: '',
        직업: '',
        비밀번호: ''
    });

    // 분할결제(재등록 전용): 낸 순서대로 한 줄씩. 마지막 줄 금액은 나머지로 자동 계산한다.
    const [splitLines, setSplitLines] = useState(EMPTY_SPLIT_LINES);
    const isSplit = form.결제방식 === SPLIT_METHOD;
    const splitRest = isSplit ? splitRemainder(form.결제금액, splitLines) : null;
    const changeSplitLine = (index, field, value) => setSplitLines(prev =>
        prev.map((line, i) => (i === index ? { ...line, [field]: value } : line)));

    // 시트 목록 & 공휴일 로드
    useEffect(() => {
        getAllSheetNames().then(sheets => {
            const filtered = sheets.filter(s => s.includes('등록생 목록'));
            setAvailableSheets(filtered);
            setTargetSheet(getCurrentSheetName());
        }).catch(err => console.error('시트 목록 로드 실패:', err));

        getHolidays().then(setHolidays).catch(err => console.error('공휴일 로드 실패:', err));
    }, []);

    // 입학반 목록 로드 (신규 모드 전용, 다가오는 활성 입학반만)
    useEffect(() => {
        if (registrationType !== 'new') return;
        getEntranceClasses(false).then(list => {
            const today = new Date();
            today.setHours(0, 0, 0, 0);
            const upcoming = (list || [])
                .filter(ec => {
                    if (!ec.isActive || !ec.date) return false;
                    const d = new Date(ec.date + 'T23:59:59');
                    return d >= today;
                })
                .sort((a, b) => (a.date || '').localeCompare(b.date || ''));
            setEntranceClasses(upcoming);

            // 기본값: initialEntranceId 우선, 없으면 만석이 아닌 가장 가까운 ec
            if (initialEntranceId && upcoming.some(ec => ec.id === initialEntranceId)) {
                setSelectedEntranceId(initialEntranceId);
            } else {
                const firstAvailable = upcoming.find(
                    ec => (ec.currentCount || 0) < (ec.maxCapacity || 0)
                );
                setSelectedEntranceId(firstAvailable ? firstAvailable.id : '');
            }
        }).catch(err => console.error('입학반 조회 실패:', err));
    }, [registrationType, initialEntranceId]);

    // 재등록 이름 자동 입력 & 자동 검색
    const [autoSearchTriggered, setAutoSearchTriggered] = useState(false);
    useEffect(() => {
        if (initialRenewalName && !autoSearchTriggered) {
            setForm(prev => ({ ...prev, 이름: initialRenewalName }));
            setAutoSearchTriggered(true);
        }
    }, [initialRenewalName, autoSearchTriggered]);

    useEffect(() => {
        if (autoSearchTriggered && form.이름 === initialRenewalName && !searchLoading) {
            handleSearchStudent();
        }
    }, [autoSearchTriggered, form.이름]);

    // 종료날짜 자동 계산 (결석일 반영)
    useEffect(() => {
        if (!form.시작날짜 || !form.주횟수 || !form['요일 및 시간'] || !form.등록개월수) {
            setForm(prev => ({ ...prev, 종료날짜: '' }));
            return;
        }
        const startDate = new Date(form.시작날짜 + 'T00:00:00');
        const weeklyFreq = parseInt(form.주횟수);
        if (isNaN(weeklyFreq) || weeklyFreq <= 0) return;

        const registrationMonths = parseInt(form.등록개월수 || '1');
        const totalSessions = weeklyFreq * 4 * registrationMonths;
        const endDate = calculateEndDateWithHolidays(
            startDate, totalSessions, form['요일 및 시간'], holidays, absenceDates
        );
        if (endDate) {
            setForm(prev => ({ ...prev, 종료날짜: formatYYMMDD(endDate) }));
        }
    }, [form.시작날짜, form.주횟수, form.등록개월수, form['요일 및 시간'], holidays, absenceDates]);

    // 대상 시트 기본값: 신규는 시작날짜의 달, 재등록은 이번 달 (직접 고른 뒤엔 유지)
    useEffect(() => {
        if (sheetTouched || availableSheets.length === 0) return;
        setTargetSheet(defaultRegistrationSheet({ type: registrationType, startDate: form.시작날짜, availableSheets }));
    }, [registrationType, form.시작날짜, availableSheets, sheetTouched]);

    // 요일 및 시간 변경 시 시작날짜 자동 세팅 (2026-12-21)
    // 신규 = 오늘 다음 수업일, 재등록 = 직전 등록 종료일 다음 수업일. 공휴일·코치 휴일은 건너뛴다.
    // 예: 직전 12/18(금) 종료, 화4목4 → 12/22, 월4수4금4로 바꾸면 → 12/21.
    // 휴일 목록이 늦게 와도 코치가 고른 날짜를 덮지 않도록 시간표·모드 변경에만 반응한다.
    useEffect(() => {
        if (!form['요일 및 시간']) return;
        let from;
        if (registrationType === 'new') from = new Date();
        else if (renewPrevEnd) from = new Date(renewPrevEnd + 'T00:00:00');
        else return;
        const nextDay = nextClassDayAfter(from, form['요일 및 시간'], (d) => !!getHolidayName(d, holidaysRef.current));
        if (nextDay) {
            setForm(prev => ({ ...prev, 시작날짜: formatDateInput(nextDay) }));
        }
    }, [form['요일 및 시간'], registrationType, renewPrevEnd]);

    // 예정 출석일 달력 데이터
    const calendarData = useMemo(() => {
        if (!form.시작날짜 || !form.종료날짜 || !form['요일 및 시간']) return [];

        const startDate = new Date(form.시작날짜 + 'T00:00:00');
        const endDate = convertYYMMDDtoDate(form.종료날짜);
        if (!startDate || !endDate || endDate < startDate) return [];

        const schedule = parseScheduleString(form['요일 및 시간']);
        const classDays = schedule.map(s => DAY_MAP[s.day]).filter(d => d !== undefined);
        if (classDays.length === 0) return [];

        // 월 범위 수집
        const months = [];
        let cur = new Date(startDate.getFullYear(), startDate.getMonth(), 1);
        const lastMonth = new Date(endDate.getFullYear(), endDate.getMonth(), 1);
        while (cur <= lastMonth) {
            months.push({ year: cur.getFullYear(), month: cur.getMonth() });
            cur = new Date(cur.getFullYear(), cur.getMonth() + 1, 1);
        }

        let totalClassDays = 0;

        const result = months.map(({ year, month }) => {
            const daysInMonth = new Date(year, month + 1, 0).getDate();
            const days = [];

            for (let d = 1; d <= daysInMonth; d++) {
                const date = new Date(year, month, d);
                const dayOfWeek = date.getDay();
                if (dayOfWeek === 0 || dayOfWeek === 6) continue;

                const dateStr = `${year}-${String(month + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
                const inRange = date >= startDate && date <= endDate;
                const isScheduleDay = classDays.includes(dayOfWeek);
                const holiday = inRange && isScheduleDay && isHolidayDate(date, holidays);
                const absence = inRange && absenceDates.includes(dateStr);
                const classDay = inRange && isScheduleDay && !holiday && !absence;

                if (classDay) totalClassDays++;

                days.push({ date: d, dayOfWeek, inRange, classDay, holiday, absence });
            }

            // 주 단위로 분할
            const weeks = [];
            let currentWeek = new Array(5).fill(null);
            for (const day of days) {
                const col = day.dayOfWeek - 1;
                currentWeek[col] = day;
                if (col === 4) {
                    weeks.push(currentWeek);
                    currentWeek = new Array(5).fill(null);
                }
            }
            if (currentWeek.some(d => d !== null)) weeks.push(currentWeek);

            return { year, month, weeks };
        });

        return { months: result, totalClassDays };
    }, [form.시작날짜, form.종료날짜, form['요일 및 시간'], holidays, absenceDates]);

    const handleChange = (field, value) => {
        if (field === '결제금액') setAutoFirstRenewalAmount(false);
        setForm(prev => {
            const updated = { ...prev, [field]: value };
            // 등록개월수 변경 시 홀딩 사용여부 자동 설정 (재등록 모드에서만)
            if (field === '등록개월수' && registrationType === 'renew') {
                updated['홀딩 사용여부'] = unusedHoldingStatus(value);
            }
            if (autoFirstRenewalAmount && registrationType === 'renew' && ['등록개월수', '주횟수'].includes(field)) {
                updated.결제금액 = firstRenewalAmount(updated.주횟수, updated.등록개월수) ?? updated.결제금액;
            }
            return updated;
        });
    };

    // 개월 수 칸은 재등록에만 보인다. 신규로 바꾸면 1개월로 되돌려야 불러온 3개월이 숨은 채 저장되지 않는다.
    const changeRegistrationType = (type) => {
        if (type === registrationType) return;
        setRegistrationType(type);
        setForm(prev => ({
            ...prev,
            ...renewalMonthsFields(type === 'new' ? 1 : renewPrevMonths ?? 1),
            ...(prev.결제방식 === SPLIT_METHOD ? { 결제방식: '' } : {}),
        }));
    };

    const confirmMonthsSelected = () => {
        if (form.등록개월수) return true;
        alert('등록개월수를 선택해주세요.');
        return false;
    };

    // 재등록 모드: 이름 검색
    const handleSearchStudent = async () => {
        if (!form.이름.trim()) {
            alert('이름을 입력해주세요.');
            return;
        }
        setSearchLoading(true);
        try {
            // requireActive:false — 재등록은 직전 수강이 끝나고 며칠 뒤라 '오늘 활성 등록'은
            // 거의 없지만 직전 등록 행은 최근 시트에 그대로 있다(실제 421건 중 75.8%).
            // 활성 여부로 폴백을 걸면 전 시트를 한 번 더 읽어 왕복만 늘어난다.
            const result = await findStudentAcrossSheets(form.이름.trim(), { requireActive: false });
            if (result) {
                const scheduleStr = result.student['요일 및 시간'] || getStudentField(result.student, '요일 및 시간') || '';
                const endDateStr = getStudentField(result.student, '종료날짜') || '';

                // 시작날짜 자동 계산: 기존 종료일 다음 수업일 (시간표를 바꾸면 위 effect가 다시 맞춘다)
                let autoStartDate = '';
                const prevEndDate = endDateStr ? convertYYMMDDtoDate(endDateStr) : null;
                setRenewPrevEnd(prevEndDate ? formatDateInput(prevEndDate) : '');
                const prevMonths = previousRegistrationMonths(getStudentField(result.student, '홀딩 사용여부'));
                setRenewPrevMonths(prevMonths ?? 0);
                const weeklyFrequency = result.student['주횟수'] || getStudentField(result.student, '주횟수') || '';
                const isFirstRenewal = String(getStudentField(result.student, '신규/재등록') || '').trim() === '신규';
                setAutoFirstRenewalAmount(isFirstRenewal);
                if (prevEndDate && scheduleStr) {
                    const nextDay = nextClassDayAfter(prevEndDate, scheduleStr, (d) => !!getHolidayName(d, holidays));
                    if (nextDay) autoStartDate = formatDateInput(nextDay);
                }

                setForm(prev => ({
                    ...prev,
                    주횟수: weeklyFrequency,
                    '요일 및 시간': scheduleStr,
                    특이사항: stripContractChange(getStudentField(result.student, '특이사항')),
                    핸드폰: getStudentField(result.student, '핸드폰') || '',
                    성별: getStudentField(result.student, '성별') || '',
                    직업: getStudentField(result.student, '직업') || '',
                    ...renewalMonthsFields(prevMonths),
                    결제금액: (isFirstRenewal && firstRenewalAmount(weeklyFrequency, prevMonths)) || totalPayment(result.student),
                    시작날짜: autoStartDate,
                }));
                alert(`${result.foundSheetName}에서 정보를 불러왔습니다.\n${prevMonths ? `직전 등록: ${prevMonths}개월` : '직전 등록 개월 수를 알 수 없습니다. 등록개월수를 직접 선택해주세요.'}`);
            } else {
                setRenewPrevEnd('');
                setRenewPrevMonths(null);
                setAutoFirstRenewalAmount(false);
                setForm(prev => ({ ...prev, ...renewalMonthsFields(1) }));
                alert('수강생을 찾을 수 없습니다.');
            }
        } catch (err) {
            console.error('검색 실패:', err);
            alert('검색 중 오류가 발생했습니다.');
        }
        setSearchLoading(false);
    };

    // 제출
    const handleSubmit = async () => {
        if (!form.이름 || !form.주횟수 || !form['요일 및 시간'] || !form.시작날짜 || !targetSheet) {
            alert('필수 항목을 모두 입력해주세요.\n(이름, 주횟수, 요일 및 시간, 시작날짜, 대상 시트)');
            return;
        }
        if (!confirmMonthsSelected()) return;
        const payment = resolvePayment(form, splitLines);
        if (payment.error) {
            alert(payment.error);
            return;
        }
        // 신규 등록은 로그인 계정 생성을 위해 비밀번호 필수
        if (registrationType === 'new' && !form.비밀번호.trim()) {
            alert('신규 등록은 로그인 비밀번호를 입력해야 합니다.');
            return;
        }

        setSubmitting(true);
        try {
            // ⚠️ 중단 조건은 전부 시트 기록 **전에** 검사한다.
            // 시트 행을 쓴 뒤에 중단하면 빈 행이 남고, 신규는 로그인 계정까지 이미
            // 만들어진 상태라 다시 등록하려 하면 이름 충돌 검사에 걸려 코치가 갇힌다.
            // (예전엔 입학반 정원 검사만 시트 쓰기 뒤에 있었다)
            //
            // 세 조회는 서로 결과를 안 쓰므로 한 번에 띄운다.
            const needsEntranceCheck = registrationType === 'new' && Boolean(selectedEntranceId);
            const [dupSnap, rows, entranceList] = await Promise.all([
                registrationType === 'new'
                    ? getDoc(doc(db, 'users', form.이름.trim()))
                    : Promise.resolve(null),
                readSheetData(`${targetSheet}!A:B`),
                needsEntranceCheck
                    ? getEntranceClasses(false).catch((ecErr) => { console.warn('입학반 검증 실패:', ecErr); return null; })
                    : Promise.resolve(null),
            ]);

            // (1) 이름 충돌
            if (dupSnap?.exists()) {
                alert('❌ 이미 동일한 이름의 계정이 존재합니다. 등록을 중단합니다. (동명이인은 이름 뒤 구분자 사용)');
                setSubmitting(false);
                return;
            }

            // (2) 입학반 정원 — 조회 자체가 실패하면(entranceList === null) 종전처럼 그냥 진행한다
            let linkedEntrance = null;
            let linkedEntranceClassDate = '';
            if (needsEntranceCheck && entranceList) {
                const ec = entranceList.find(c => c.id === selectedEntranceId);
                if (!ec) {
                    alert('선택한 입학반이 더 이상 존재하지 않습니다. 입학반 선택을 변경해주세요.');
                    setSubmitting(false);
                    return;
                }
                if ((ec.currentCount || 0) >= (ec.maxCapacity || 0)) {
                    alert('선택한 입학반이 만석입니다. 다른 입학반을 선택해주세요.');
                    setSubmitting(false);
                    return;
                }
                linkedEntrance = ec;
                linkedEntranceClassDate = `${formatEntranceDate(ec.date)} ${ec.time || ''}${ec.endTime ? ' ~ ' + ec.endTime : ''}`.trim();
            }

            const startDateYYMMDD = convertToYYMMDD(form.시작날짜);
            const 결제일YYMMDD = form.결제일 ? convertToYYMMDD(form.결제일) : '';

            // 시트의 마지막 데이터 행 찾기 (B열=이름 기준)
            let lastDataRowIndex = 1; // 기본값: 헤더행 (index 1 = sheet row 2)
            for (let i = rows.length - 1; i >= 2; i--) {
                if (rows[i] && rows[i][1]) { // index 1 = B열 (이름)
                    lastDataRowIndex = i;
                    break;
                }
            }
            const nextSheetRow = lastDataRowIndex + 1 + 1; // array→sheet 변환(+1) + 다음 행(+1)

            // A열에서 가장 큰 번호 찾기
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

            // 결석 날짜가 있으면 특이사항에 추가
            let finalNotes = form.특이사항;
            if (absenceDates.length > 0) {
                const absenceTexts = absenceDates.map(dateStr => {
                    const d = new Date(dateStr + 'T00:00:00');
                    const yy = String(d.getFullYear()).slice(2);
                    const m = d.getMonth() + 1;
                    const day = d.getDate();
                    return `${yy}.${m}.${day}`;
                });
                const absenceNote = `${absenceTexts.join(', ')} 결석`;
                finalNotes = finalNotes ? `${finalNotes}, ${absenceNote}` : absenceNote;
            }

            const rowData = [
                newNumber,                                                       // A: 번호 (자동 부여)
                form.이름,                                                   // B: 이름
                form.주횟수,                                                 // C: 주횟수
                form['요일 및 시간'],                                        // D: 요일 및 시간
                finalNotes,                                                  // E: 특이사항 (결석 포함)
                registrationType === 'new' ? '신규' : '재등록',              // F: 신규/재등록
                startDateYYMMDD,                                             // G: 시작날짜
                form.종료날짜,                                               // H: 종료날짜
                payment.결제금액,                                            // I: 결제금액
                결제일YYMMDD,                                                // J: 결제일
                form.결제유무,                                               // K: 결제유무
                payment.결제방식,                                            // L: 결제방식
                form['홀딩 사용여부'],                                       // M: 홀딩 사용여부
                '',                                                          // N: 홀딩 시작일
                '',                                                          // O: 홀딩 종료일
                form.핸드폰,                                                 // P: 핸드폰
                form.성별,                                                   // Q: 성별
                form.직업                                                    // R: 직업
            ];

            // 분할결제면 나머지 결제를 바로 아래 줄에 한 번에 이어 적는다.
            const sheetRows = [rowData, ...splitPaymentRows({ 분할결제: payment.분할결제, 결제일: 결제일YYMMDD, 결제유무: form.결제유무 })];
            await writeSheetData(`${targetSheet}!A${nextSheetRow}:R${nextSheetRow + sheetRows.length - 1}`, sheetRows);

            // 신규 등록: 로그인 계정 생성
            if (registrationType === 'new') {
                const userRef = doc(db, 'users', form.이름.trim());
                try {
                    await setDoc(userRef, {
                        isCoach: false,
                        createdAt: serverTimestamp()
                    });
                    const saved = JSON.parse(localStorage.getItem('savedUser') || '{}');
                    const coachName = saved.name, coachPassword = saved.password;
                    await setStudentPassword(coachName, coachPassword, form.이름.trim(), form.비밀번호.trim());
                } catch (acctErr) {
                    console.warn('로그인 계정 생성 실패 (시트 등록은 완료):', acctErr);
                    alert('⚠️ 시트 등록은 됐지만 로그인 계정 생성에 실패했습니다. 다시 시도하거나 코치에게 문의하세요.');
                }
            } else {
                // 앱 생기기 전부터 다니던 수강생은 재등록해도 계정이 없어 로그인이 막힌다.
                // 계정이 없을 때만 만들고 비번은 전화번호 뒤 4자리. (있으면 아무것도 안 함)
                try {
                    if (await ensureUserAccount(form.이름.trim())) {
                        const tempPw = String(form.핸드폰 || '').replace(/\D/g, '').slice(-4);
                        const saved = JSON.parse(localStorage.getItem('savedUser') || '{}');
                        if (tempPw.length === 4 && saved.name && saved.password) {
                            await setStudentPassword(saved.name, saved.password, form.이름.trim(), tempPw);
                            alert(`ℹ️ ${form.이름}님은 로그인 계정이 없어 새로 만들었습니다.\n비밀번호: ${tempPw} (전화번호 뒤 4자리)`);
                        } else {
                            alert(`⚠️ ${form.이름}님은 로그인 계정이 없었습니다. 수강생 관리에서 '비번초기화'를 눌러 비밀번호를 설정해 주세요.`);
                        }
                    }
                } catch (acctErr) {
                    console.warn('재등록 계정 확인 실패 (시트 등록은 완료):', acctErr);
                }
            }

            // 서식 적용 (신규만 주황색, 미결제는 빨간색)
            try {
                if (registrationType === 'new') {
                    const columns = 'ABCDEFGHIJKLMNOPQR'.split('');
                    const cellRanges = columns.map(col => `${col}${nextSheetRow}`);
                    formatCellsAsync(cellRanges, targetSheet, { red: 1.0, green: 0.87, blue: 0.68 });
                }

                // 결제일(J), 결제유무(K), 결제방식(L)이 비어있으면 빨간색 음영
                const paymentEmpty = [];
                if (!결제일YYMMDD) paymentEmpty.push(`J${nextSheetRow}`);
                if (!form.결제유무) paymentEmpty.push(`K${nextSheetRow}`);
                if (!form.결제방식) paymentEmpty.push(`L${nextSheetRow}`);
                if (paymentEmpty.length > 0) {
                    formatCellsAsync(paymentEmpty, targetSheet, { red: 0.92, green: 0.36, blue: 0.36 });
                }
            } catch (err) {
                console.warn('서식 적용 실패:', err);
            }

            // 신규 수강생 관리 페이지에 승인 이력 남기기
            let createdRegId = null;
            try {
                const regPayload = {
                    name: form.이름,
                    phone: form.핸드폰 || '',
                    gender: form.성별 || '',
                    occupation: form.직업 || '',
                    weeklyFrequency: parseInt(form.주횟수),
                    scheduleString: form['요일 및 시간'],
                    paymentMethod: payment.결제방식 || '',
                    registeredByCoach: true,
                    approvedAt: new Date()
                };
                if (linkedEntrance) {
                    regPayload.entranceClassId = linkedEntrance.id;
                    regPayload.entranceDate = linkedEntrance.date;
                    regPayload.entranceClassDate = linkedEntranceClassDate;
                }
                const createResult = await createNewStudentRegistration(regPayload, 'approved');
                createdRegId = createResult?.id || null;
            } catch (regErr) {
                console.warn('신규 수강생 이력 저장 실패 (시트 등록은 완료):', regErr);
            }

            // 입학반 currentCount 증가
            if (linkedEntrance) {
                try {
                    await updateEntranceClass(linkedEntrance.id, {
                        currentCount: (linkedEntrance.currentCount || 0) + 1
                    });
                } catch (ecUpdateErr) {
                    console.warn('입학반 인원 업데이트 실패:', ecUpdateErr);
                }
            }

            // SMS 발송 (신규 모드 + 핸드폰 입력 시)
            let smsWarning = '';
            if (registrationType === 'new' && form.핸드폰) {
                try {
                    const smsResults = await sendApprovalNotifications(form.핸드폰, form.이름, {
                        paymentMethod: PAYMENT_CODE_MAP[form.결제방식] || 'cash',
                        weeklyFrequency: parseInt(form.주횟수) || 0,
                        scheduleString: form['요일 및 시간'] || '',
                        entranceDate: linkedEntrance ? linkedEntrance.date : '',
                        entranceClassDate: linkedEntranceClassDate,
                        startDate: form.시작날짜,
                        endDate: form.종료날짜
                    });

                    const failed = [];
                    if (!smsResults.approvalSMS) failed.push('승인 문자');
                    // 코치 직접 등록도 승인문자·리마인더는 실제로 나가므로 smsLog에 남겨
                    // 신규 페이지 SMS 상황판에서 예약 상태 확인/재발송이 가능하게 한다.
                    const smsLogUpdate = {
                        'smsLog.approval': { status: smsResults.approvalSMS ? 'sent' : 'failed', at: Date.now() },
                    };
                    if (linkedEntrance) {
                        const reminder = smsResults.reminderSMS;
                        const obj = reminder && typeof reminder === 'object' ? reminder : null;
                        const groupId = obj?.groupId || null;
                        if (!reminder) failed.push('입학반 리마인더');
                        smsLogUpdate['smsLog.reminder'] = !reminder
                            ? { status: 'failed', at: Date.now() }
                            : obj?.scheduledAt
                                ? { status: 'scheduled', at: Date.now(), scheduledAt: obj.scheduledAt, ...(groupId ? { groupId } : {}) }
                                : { status: 'sent', at: Date.now() };
                        if (groupId) smsLogUpdate.reminderGroupId = groupId;
                    }
                    if (createdRegId) {
                        try {
                            await updateNewStudentRegistration(createdRegId, smsLogUpdate);
                        } catch (logErr) {
                            console.warn('smsLog 저장 실패:', logErr);
                        }
                    }
                    if (failed.length > 0) {
                        smsWarning = `\n\n⚠ ${failed.join(', ')} 발송에 실패했습니다.`;
                    }
                } catch (smsError) {
                    console.error('SMS 발송 오류:', smsError);
                    smsWarning = '\n\n⚠ 안내 문자 발송에 실패했습니다.';
                }
            }

            alert('수강생이 등록되었습니다.' + smsWarning);
            onSuccess();
        } catch (err) {
            console.error('등록 실패:', err);
            alert('등록에 실패했습니다: ' + err.message);
        }
        setSubmitting(false);
    };

    // 계약 전송 (재등록 모드 전용)
    const handleSendContract = async () => {
        if (!form.이름 || !form.주횟수 || !form['요일 및 시간'] || !form.시작날짜 || !targetSheet) {
            alert('필수 항목을 모두 입력해주세요.\n(이름, 주횟수, 요일 및 시간, 시작날짜, 대상 시트)');
            return;
        }
        if (!confirmMonthsSelected()) return;
        const payment = resolvePayment(form, splitLines);
        if (payment.error) {
            alert(payment.error);
            return;
        }

        setSubmitting(true);
        try {
            const startDateYYMMDD = convertToYYMMDD(form.시작날짜);
            const 결제일YYMMDD = form.결제일 ? convertToYYMMDD(form.결제일) : '';

            // 결석 날짜가 있으면 특이사항에 추가
            let finalNotes = form.특이사항;
            if (absenceDates.length > 0) {
                const absenceTexts = absenceDates.map(dateStr => {
                    const d = new Date(dateStr + 'T00:00:00');
                    const yy = String(d.getFullYear()).slice(2);
                    const m = d.getMonth() + 1;
                    const day = d.getDate();
                    return `${yy}.${m}.${day}`;
                });
                const absenceNote = `${absenceTexts.join(', ')} 결석`;
                finalNotes = finalNotes ? `${finalNotes}, ${absenceNote}` : absenceNote;
            }

            await createRenewalContract({
                studentName: form.이름,
                registrationData: {
                    이름: form.이름,
                    주횟수: form.주횟수,
                    등록개월수: form.등록개월수 || '1',
                    '요일 및 시간': form['요일 및 시간'],
                    특이사항: finalNotes,
                    시작날짜: startDateYYMMDD,
                    종료날짜: form.종료날짜,
                    결제금액: payment.결제금액,
                    결제일: 결제일YYMMDD,
                    결제유무: form.결제유무,
                    결제방식: payment.결제방식,
                    ...(payment.분할결제.length ? { 분할결제: payment.분할결제 } : {}),
                    '홀딩 사용여부': form['홀딩 사용여부'],
                    핸드폰: form.핸드폰,
                    성별: form.성별,
                    직업: form.직업
                },
                targetSheet,
                absenceDates: [...absenceDates],
                contractVersion: CONTRACT_VERSION
            });

            alert('계약서가 수강생에게 전송되었습니다.\n수강생이 동의하면 자동으로 등록됩니다.');
            onSuccess();
        } catch (err) {
            console.error('계약 전송 실패:', err);
            alert('계약 전송에 실패했습니다: ' + err.message);
        }
        setSubmitting(false);
    };

    return (
        <div className="reg-modal-overlay">
            <div className="reg-modal-content">
                <h2 className="reg-modal-title">수강생 등록</h2>

                {/* 탭 토글 */}
                <div className="reg-tab-toggle">
                    <button
                        className={`reg-tab-btn ${registrationType === 'new' ? 'active' : ''}`}
                        onClick={() => changeRegistrationType('new')}
                    >
                        신규
                    </button>
                    <button
                        className={`reg-tab-btn ${registrationType === 'renew' ? 'active' : ''}`}
                        onClick={() => changeRegistrationType('renew')}
                    >
                        재등록
                    </button>
                </div>

                {/* 대상 시트 선택 */}
                <div className="reg-field-group">
                    <label>대상 시트 *</label>
                    <select value={targetSheet} onChange={(e) => { setSheetTouched(true); setTargetSheet(e.target.value); }}>
                        <option value="">시트를 선택하세요</option>
                        {availableSheets.map(sheet => (
                            <option key={sheet} value={sheet}>{sheet}</option>
                        ))}
                    </select>
                </div>

                <hr className="reg-section-divider" />

                {/* 재등록 모드: 이름 검색 */}
                {registrationType === 'renew' && (
                    <div className="reg-search-row">
                        <input
                            type="text"
                            placeholder="수강생 이름 입력"
                            value={form.이름}
                            onChange={(e) => handleChange('이름', e.target.value)}
                            onKeyDown={(e) => { if (e.key === 'Enter' && !searchLoading) handleSearchStudent(); }}
                        />
                        <button
                            className="reg-search-btn"
                            onClick={handleSearchStudent}
                            disabled={searchLoading}
                        >
                            {searchLoading ? '검색 중...' : '검색'}
                        </button>
                    </div>
                )}

                {/* 이름 (신규 모드) */}
                {registrationType === 'new' && (
                    <div className="reg-field-group">
                        <label>이름 *</label>
                        <input
                            type="text"
                            value={form.이름}
                            onChange={(e) => handleChange('이름', e.target.value)}
                            placeholder="수강생 이름"
                        />
                    </div>
                )}

                {/* 등록개월수 (재등록 모드에서만 표시) */}
                {registrationType === 'renew' && (
                    <div className="reg-field-group">
                        <label>등록개월수</label>
                        <select
                            value={form.등록개월수}
                            onChange={(e) => handleChange('등록개월수', e.target.value)}
                        >
                            {!form.등록개월수 && <option value="">선택하세요</option>}
                            {REGISTRATION_MONTH_OPTIONS.map(m => <option key={m} value={m}>{m}개월</option>)}
                        </select>
                        {renewPrevMonths === 0 && !form.등록개월수 && (
                            <div className="reg-startcal-warn">직전 등록 개월 수를 알 수 없습니다. 직접 선택해주세요.</div>
                        )}
                        {renewPrevMonths > 0 && (String(renewPrevMonths) === form.등록개월수 ? (
                            <div className="reg-startcal-hint">직전 등록과 같은 {renewPrevMonths}개월</div>
                        ) : (
                            <div className="reg-startcal-warn">직전 등록은 {renewPrevMonths}개월이었습니다. 개월 수와 결제금액을 확인하세요.</div>
                        ))}
                        {parseInt(form.등록개월수) > 1 && (
                            <div className="field-hint">
                                홀딩 사용여부: {form['홀딩 사용여부']}
                            </div>
                        )}
                    </div>
                )}

                {/* 주횟수 / 요일 및 시간 */}
                <div className="reg-field-row">
                    <div className="reg-field-group">
                        <label>주횟수 *</label>
                        <input
                            type="number"
                            min="1"
                            max="7"
                            value={form.주횟수}
                            onChange={(e) => handleChange('주횟수', e.target.value)}
                            placeholder="예: 2"
                        />
                    </div>
                    <div className="reg-field-group">
                        <label>요일 및 시간 *</label>
                        <input
                            type="text"
                            value={form['요일 및 시간']}
                            onChange={(e) => handleChange('요일 및 시간', e.target.value)}
                            placeholder="예: 월1수1"
                        />
                        <div className="field-hint">요일+교시 (월~금, 1~6교시)</div>
                    </div>
                </div>

                {/* 특이사항 */}
                <div className="reg-field-group">
                    <label>특이사항</label>
                    <textarea
                        value={form.특이사항}
                        onChange={(e) => handleChange('특이사항', e.target.value)}
                        placeholder="특이사항 입력 (선택)"
                    />
                </div>

                {/* 결석 날짜 입력 */}
                <div className="reg-field-group">
                    <label>결석 날짜 (선택)</label>
                    <div className="reg-absence-input-row">
                        <input
                            type="date"
                            value={absenceDateInput}
                            onChange={(e) => setAbsenceDateInput(e.target.value)}
                        />
                        <button
                            type="button"
                            className="reg-absence-add-btn"
                            onClick={() => {
                                if (!absenceDateInput) return;
                                if (absenceDates.includes(absenceDateInput)) {
                                    alert('이미 추가된 날짜입니다.');
                                    return;
                                }
                                setAbsenceDates(prev => [...prev, absenceDateInput].sort());
                                setAbsenceDateInput('');
                            }}
                        >
                            추가
                        </button>
                    </div>
                    {absenceDates.length > 0 && (
                        <div className="reg-absence-list">
                            {absenceDates.map(date => {
                                const d = new Date(date + 'T00:00:00');
                                const dayNames = ['일', '월', '화', '수', '목', '금', '토'];
                                return (
                                    <span key={date} className="reg-absence-tag">
                                        {date} ({dayNames[d.getDay()]})
                                        <button
                                            type="button"
                                            onClick={() => setAbsenceDates(prev => prev.filter(x => x !== date))}
                                        >
                                            X
                                        </button>
                                    </span>
                                );
                            })}
                        </div>
                    )}
                    <div className="field-hint">수업일에 해당하는 결석만큼 종료날짜가 자동 연장됩니다.</div>
                </div>

                {/* 시작날짜 / 종료날짜 */}
                <div className="reg-field-row">
                    <div className="reg-field-group">
                        <label>시작날짜 *</label>
                        <StartDateCalendar
                            value={form.시작날짜}
                            onChange={(v) => handleChange('시작날짜', v)}
                            holidays={holidays}
                        />
                        {registrationType === 'renew' && renewPrevEnd && (
                            <div className="reg-startcal-hint">
                                직전 종료 {Number(renewPrevEnd.slice(5, 7))}/{Number(renewPrevEnd.slice(8, 10))} 다음 수업일 · 시간표를 바꾸면 자동으로 바뀝니다
                            </div>
                        )}
                    </div>
                    <div className="reg-field-group">
                        <label>종료날짜 (자동계산)</label>
                        <div className={`reg-end-date-display ${form.종료날짜 ? '' : 'empty'}`}>
                            {form.종료날짜 || (form.등록개월수 ? '시작날짜, 주횟수, 요일을 입력하세요' : '등록개월수를 선택하세요')}
                        </div>
                    </div>
                </div>

                {/* 예정 출석일 달력 */}
                {calendarData && calendarData.months && calendarData.months.length > 0 && (
                    <div className="reg-calendar-section">
                        <div className="reg-calendar-header">
                            예정 출석일
                            <span className="reg-calendar-count">{calendarData.totalClassDays}회</span>
                        </div>
                        <div className="reg-calendar-legend">
                            <span className="reg-legend-item"><span className="reg-legend-dot class" />수업</span>
                            <span className="reg-legend-item"><span className="reg-legend-dot holiday" />공휴일</span>
                            <span className="reg-legend-item"><span className="reg-legend-dot absence" />결석</span>
                        </div>
                        {calendarData.months.map(({ year, month, weeks }) => (
                            <div key={`${year}-${month}`} className="reg-calendar-month">
                                <div className="reg-calendar-month-title">{year}년 {month + 1}월</div>
                                <div className="reg-calendar-grid">
                                    <div className="reg-calendar-weekday">월</div>
                                    <div className="reg-calendar-weekday">화</div>
                                    <div className="reg-calendar-weekday">수</div>
                                    <div className="reg-calendar-weekday">목</div>
                                    <div className="reg-calendar-weekday">금</div>
                                    {weeks.map((week, wi) =>
                                        week.map((day, di) => (
                                            <div
                                                key={`${wi}-${di}`}
                                                className={`reg-calendar-cell${
                                                    !day ? ' empty' :
                                                    !day.inRange ? ' out-of-range' :
                                                    day.classDay ? ' class-day' :
                                                    day.holiday ? ' holiday' :
                                                    day.absence ? ' absence' : ''
                                                }`}
                                            >
                                                {day ? day.date : ''}
                                            </div>
                                        ))
                                    )}
                                </div>
                            </div>
                        ))}
                    </div>
                )}

                <hr className="reg-section-divider" />

                {/* 결제 정보 */}
                <div className="reg-field-row-3">
                    <div className="reg-field-group">
                        <label>결제금액</label>
                        <input
                            type="text"
                            value={form.결제금액}
                            onChange={(e) => handleChange('결제금액', e.target.value)}
                            placeholder="예: 300000"
                        />
                        {registrationType === 'renew' && autoFirstRenewalAmount && form.결제금액 === firstRenewalAmount(form.주횟수, form.등록개월수) && (
                            <div className="reg-startcal-hint">신규의 첫 재등록이라 기본 수강료 × {form.등록개월수}개월로 채웠어요 (입학비 제외)</div>
                        )}
                    </div>
                    <div className="reg-field-group">
                        <label>결제유무</label>
                        <select value={form.결제유무} onChange={(e) => handleChange('결제유무', e.target.value)}>
                            <option value="">선택</option>
                            <option value="O">O</option>
                            <option value="X">X</option>
                        </select>
                    </div>
                    <div className="reg-field-group">
                        <label>결제방식</label>
                        <select value={form.결제방식} onChange={(e) => handleChange('결제방식', e.target.value)}>
                            <option value="">선택</option>
                            {PAYMENT_METHODS.map(method => <option key={method} value={method}>{method}</option>)}
                            {registrationType === 'renew' && <option value={SPLIT_METHOD}>분할결제</option>}
                        </select>
                    </div>
                </div>

                {isSplit && (
                    <div className="reg-split">
                        <div className="reg-split-title">나눠서 낸 금액 (만원)</div>
                        {splitLines.map((line, i) => {
                            const isLast = i === splitLines.length - 1;
                            return (
                                <div className="reg-split-row" key={i}>
                                    <select aria-label={`${i + 1}번째 결제방식`} value={line.방식} onChange={(e) => changeSplitLine(i, '방식', e.target.value)}>
                                        <option value="">결제방식</option>
                                        {PAYMENT_METHODS.map(method => <option key={method} value={method}>{method}</option>)}
                                    </select>
                                    {isLast ? (
                                        <div className={`reg-split-rest${splitRest !== null && splitRest <= 0 ? ' invalid' : ''}`} aria-live="polite">
                                            {splitRest === null ? '자동 계산' : `${splitRest} (나머지)`}
                                        </div>
                                    ) : (
                                        <input type="text" inputMode="decimal" aria-label={`${i + 1}번째 결제금액`} placeholder="예: 20"
                                            value={line.금액} onChange={(e) => changeSplitLine(i, '금액', e.target.value)} />
                                    )}
                                    {splitLines.length > 2 && (
                                        <button type="button" className="reg-split-remove" aria-label={`${i + 1}번째 결제 빼기`}
                                            onClick={() => setSplitLines(prev => prev.filter((_, index) => index !== i))}>✕</button>
                                    )}
                                </div>
                            );
                        })}
                        {splitLines.length < MAX_SPLIT_LINES && (
                            <button type="button" className="reg-split-add"
                                onClick={() => setSplitLines(prev => [...prev, { 방식: '', 금액: '' }])}>+ 결제 추가</button>
                        )}
                        <div className="field-hint">같은 카드 결제라도 카드가 다르면 줄을 나눠 적으세요. 시트에는 한 줄씩 기록됩니다.</div>
                    </div>
                )}

                {/* 결제일 */}
                <div className="reg-field-group">
                    <label>결제일</label>
                    <div className="reg-date-wrapper">
                        <input
                            type="date"
                            value={form.결제일}
                            onChange={(e) => handleChange('결제일', e.target.value)}
                        />
                        <button
                            type="button"
                            className="reg-date-clear-btn"
                            onClick={() => handleChange('결제일', '')}
                        >
                            X
                        </button>
                    </div>
                </div>

                {/* 입학반 선택 (신규 모드 전용) */}
                {registrationType === 'new' && (
                    <div className="reg-field-group">
                        <label>입학반</label>
                        <select
                            value={selectedEntranceId}
                            onChange={(e) => setSelectedEntranceId(e.target.value)}
                        >
                            <option value="">선택 안 함</option>
                            {entranceClasses.map(ec => {
                                const isFull = (ec.currentCount || 0) >= (ec.maxCapacity || 0);
                                const dateLabel = formatEntranceDate(ec.date);
                                const timeLabel = `${ec.time || ''}${ec.endTime ? ` ~ ${ec.endTime}` : ''}`.trim();
                                const capacityLabel = `${ec.currentCount || 0}/${ec.maxCapacity || 0}명`;
                                return (
                                    <option
                                        key={ec.id}
                                        value={ec.id}
                                        disabled={isFull && ec.id !== selectedEntranceId}
                                    >
                                        {dateLabel} {timeLabel} ({capacityLabel}){isFull ? ' (만석)' : ''}
                                    </option>
                                );
                            })}
                        </select>
                        <div className="field-hint">기본값은 가장 가까운 다가오는 입학반입니다. "선택 안 함" 시 입학반 미연결로 등록됩니다.</div>
                    </div>
                )}

                {/* 신규 모드에서만 추가 개인정보 */}
                {registrationType === 'new' && (
                    <>
                        <hr className="reg-section-divider" />
                        <div className="reg-field-row-3">
                            <div className="reg-field-group">
                                <label>핸드폰</label>
                                <input
                                    type="tel"
                                    value={form.핸드폰}
                                    onChange={(e) => handleChange('핸드폰', e.target.value)}
                                    placeholder="010-0000-0000"
                                />
                            </div>
                            <div className="reg-field-group">
                                <label>성별</label>
                                <select value={form.성별} onChange={(e) => handleChange('성별', e.target.value)}>
                                    <option value="">선택</option>
                                    <option value="남">남</option>
                                    <option value="여">여</option>
                                </select>
                            </div>
                            <div className="reg-field-group">
                                <label>직업</label>
                                <input
                                    type="text"
                                    value={form.직업}
                                    onChange={(e) => handleChange('직업', e.target.value)}
                                    placeholder="직업"
                                />
                            </div>
                        </div>
                        <div className="reg-field-group">
                            <label>로그인 비밀번호 *</label>
                            <input
                                type="text"
                                autoComplete="new-password"
                                value={form.비밀번호}
                                onChange={(e) => handleChange('비밀번호', e.target.value)}
                                placeholder="수강생이 로그인할 비밀번호"
                            />
                        </div>
                    </>
                )}

                {/* 버튼 */}
                <div className="reg-modal-actions">
                    <button className="reg-cancel-btn" onClick={onClose} disabled={submitting}>
                        취소
                    </button>
                    {registrationType === 'renew' && (
                        <button className="reg-contract-btn" onClick={handleSendContract} disabled={submitting}>
                            {submitting ? '전송 중...' : '계약 전송'}
                        </button>
                    )}
                    <button className="reg-submit-btn" onClick={handleSubmit} disabled={submitting}>
                        {submitting ? '등록 중...' : '즉시 등록'}
                    </button>
                </div>
            </div>
        </div>
    );
};

export default StudentRegistrationModal;
