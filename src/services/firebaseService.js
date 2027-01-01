import { db, auth } from '../config/firebase';
import { createMonthlySummaryClient } from '../../public/training-log/js/monthlySummary.js';
import { changeMyPassword } from './authService';
import {
    collection,
    addDoc,
    query,
    where,
    getDocs,
    getDocsFromServer,
    updateDoc,
    deleteDoc as firestoreDeleteDoc,
    doc,
    serverTimestamp,
    Timestamp,
    orderBy,
    limit as queryLimit,
    getDoc,
    setDoc,
    arrayUnion,
    arrayRemove,
    increment,
    writeBatch,
    runTransaction,
    onSnapshot,
    startAfter
} from 'firebase/firestore';
import { hasSameMeasurement } from '../utils/prFormat';
import { scoreToTier, computeActiveScore, compareTiers } from '../utils/tiers';
import { getUnpaidStudentNames } from '../utils/studentList';
import { xpToGrade, gradeRank, FEMALE_COEF, recordVolume, resolveCoef } from '../utils/grades';
import { swapLockId } from '../utils/makeupSwap';
import { isFreeMakeupChange } from '../utils/makeupQuota';
import { PR_REP_THRESHOLDS } from '../data/mockData';

// ============================================
// INTERNAL HELPERS
// ============================================

/**
 * Firebase 사용 가능 여부 확인. 불가 시 fallback 반환 또는 에러 throw.
 * @param {*} fallback - null이 아니면 해당 값을 반환, null이면 에러를 throw
 */
function assertFirebase(fallback = undefined) {
    if (!db) {
        if (fallback !== undefined) {
            console.warn('Firebase not initialized');
            return fallback;
        }
        throw new Error('Firebase가 설정되지 않았습니다. 관리자에게 문의하세요.');
    }
    return null;
}

const HOLIDAY_CACHE_TTL_MS = 5 * 60 * 1000;
let holidaysCache = null;
let holidaysCacheFetchedAt = 0;

function clearHolidaysCache() {
    holidaysCache = null;
    holidaysCacheFetchedAt = 0;
}

function dedupeDocsById(docs) {
    const map = new Map();
    docs.forEach(item => {
        if (item?.id) map.set(item.id, item);
    });
    return Array.from(map.values());
}

/**
 * Firestore 쿼리 실행 후 docs를 { id, ...data() } 형태로 매핑
 */
async function queryDocs(collectionName, ...constraints) {
    const q = constraints.length > 0
        ? query(collection(db, collectionName), ...constraints)
        : query(collection(db, collectionName));
    // getDocs는 연결이 끊기면 오류 대신 메모리에 남은 것(대개 빈 결과)을 돌려줘 '내역 없음'으로 오해하게 한다.
    const snapshot = await getDocsFromServer(q).catch(error => {
        if (error?.code !== 'unavailable') throw error;
        throw Object.assign(new Error('인터넷 연결이 불안정해 최신 정보를 불러오지 못했습니다. 잠시 후 다시 시도해주세요.'), { code: error.code });
    });
    return snapshot.docs.map(d => ({ id: d.id, ...d.data() }));
}

/**
 * 문서의 status 및 추가 필드를 업데이트하는 공통 함수
 */
async function updateDocStatus(collectionName, docId, fields) {
    await updateDoc(doc(db, collectionName, docId), {
        ...fields,
        updatedAt: serverTimestamp()
    });
}

/**
 * 컬렉션에 문서 추가 후 { success: true, id } 반환
 */
async function createDoc(collectionName, data) {
    const docRef = await addDoc(collection(db, collectionName), {
        ...data,
        createdAt: serverTimestamp()
    });
    return { success: true, id: docRef.id };
}

/**
 * 읽기 작업 래퍼: firebase 체크 + 에러 시 fallback 반환
 */
async function safeRead(fallback, fn) {
    const bail = assertFirebase(fallback);
    if (bail !== null) return bail;
    try {
        return await fn();
    } catch (error) {
        console.error(error);
        throw error;
    }
}

/**
 * 쓰기 작업 래퍼: firebase 체크 + 에러 시 throw
 */
async function safeWrite(fn) {
    assertFirebase();
    try {
        return await fn();
    } catch (error) {
        console.error(error);
        throw error;
    }
}

// ============================================
// USERS (계정)
// ============================================

/**
 * users/{userName} 비밀번호 변경 — 현재 비밀번호 일치 검증 후 갱신.
 */
export const updateUserPassword = async (userName, currentPassword, newPassword) => {
    // 서버(auth/change-password)에서 현재 비번 재검증 후 bcrypt 해시 갱신. 평문은 저장하지 않는다.
    await changeMyPassword(userName, currentPassword, newPassword);
    return { success: true };
};

// ============================================
// MAKEUP REQUEST FUNCTIONS (보강)
// ============================================

export const createMakeupRequest = async (studentName, originalClass, makeupClass) => {
    return safeWrite(async () => {
        console.log('보강 신청 생성:', { studentName, originalClass, makeupClass });

        const result = await createDoc('makeupRequests', {
            studentName,
            originalClass: {
                date: originalClass.date,
                day: originalClass.day,
                period: originalClass.period,
                periodName: originalClass.periodName
            },
            makeupClass: {
                date: makeupClass.date,
                day: makeupClass.day,
                period: makeupClass.period,
                periodName: makeupClass.periodName
            },
            status: 'active',
            updatedAt: serverTimestamp()
        });

        console.log('보강 신청 생성 완료:', result.id);
        return result;
    });
};

export const getActiveMakeupRequest = async (studentName) => {
    return safeRead(null, async () => {
        const results = await queryDocs('makeupRequests',
            where('studentName', '==', studentName),
            where('status', '==', 'active')
        );

        if (results.length === 0) {
            console.log('활성 보강 신청 없음:', studentName);
            return null;
        }

        console.log('활성 보강 신청 조회:', results[0]);
        return results[0];
    });
};

export const getActiveMakeupRequests = async (studentName) => {
    return safeRead([], async () => {
        const requests = await queryDocs('makeupRequests',
            where('studentName', '==', studentName),
            where('status', 'in', ['active', 'completed'])
        );

        console.log(`보강 신청 ${requests.length}개 조회 (active+completed):`, studentName);
        return requests;
    });
};

// 주간 보강 쿼터 계산용 — 상태 무관 전체 조회 (cancelled 포함)
// 취소된 보강도 "주 1회" 쿼터를 소진한 것으로 간주하기 위함
export const getWeekMakeupRequests = async (studentName, startDate, endDate) => {
    return safeRead([], async () => {
        const allRequests = await queryDocs('makeupRequests',
            where('studentName', '==', studentName)
        );
        const requests = allRequests.filter(req => {
            const makeupDate = req.makeupClass?.date;
            const originalDate = req.originalClass?.date;
            return (makeupDate >= startDate && makeupDate <= endDate) ||
                   (originalDate >= startDate && originalDate <= endDate);
        });
        console.log(`${studentName} 주간 보강 이력(${startDate}~${endDate}) ${requests.length}개 (전체 상태)`);
        return requests;
    });
};

export const getMakeupRequestsByDate = async (date) => {
    return safeRead([], async () => {
        const requests = await queryDocs('makeupRequests',
            where('makeupClass.date', '==', date),
            where('status', '==', 'active')
        );

        console.log(`${date} 보강 신청 목록:`, requests.length);
        return requests;
    });
};

export const getMakeupRequestsByWeek = async (startDate, endDate) => {
    return safeRead([], async () => {
        const [makeupDateRequests, originalDateRequests] = await Promise.all([
            queryDocs('makeupRequests',
                where('makeupClass.date', '>=', startDate),
                where('makeupClass.date', '<=', endDate)
            ),
            queryDocs('makeupRequests',
                where('originalClass.date', '>=', startDate),
                where('originalClass.date', '<=', endDate)
            )
        ]);

        const requests = dedupeDocsById([...makeupDateRequests, ...originalDateRequests]).filter(req => {
            if (!['active', 'completed'].includes(req.status)) return false;
            const makeupDate = req.makeupClass?.date;
            const originalDate = req.originalClass?.date;
            return (makeupDate >= startDate && makeupDate <= endDate) ||
                   (originalDate >= startDate && originalDate <= endDate);
        });

        console.log(`${startDate} ~ ${endDate} 보강 신청 목록:`, requests.length);
        if (requests.length > 0) {
            console.log('   보강 신청 상세:', requests.map(r => ({
                student: r.studentName,
                original: `${r.originalClass.day} ${r.originalClass.periodName} (${r.originalClass.date})`,
                makeup: `${r.makeupClass.day} ${r.makeupClass.periodName} (${r.makeupClass.date})`
            })));
        }
        return requests;
    });
};

export const getAbsentStudentsByClass = async (date, day, period) => {
    return safeRead([], async () => {
        const results = await queryDocs('makeupRequests',
            where('originalClass.day', '==', day),
            where('originalClass.period', '==', period),
            where('status', '==', 'active')
        );
        return results;
    });
};

export const cancelMakeupRequest = async (requestId) => {
    return safeWrite(async () => {
        console.log('보강 신청 취소:', requestId);
        await updateDocStatus('makeupRequests', requestId, { status: 'cancelled' });
        console.log('보강 신청 취소 완료');
    });
};

/**
 * 보강 시간 변경 — 새 보강 생성과 기존 보강 취소를 한 트랜잭션으로 묶는다(둘 다 되거나 둘 다 안 됨).
 * 첫 변경이면 freeChange:true(주간 횟수에서 제외), 두 번째부터 false. 판정은 서버의 최신 문서로 한다.
 * expectFree: 확인창에서 무료라고 안내했는지 — 그 사이 다른 기기에서 바꿨으면 안내와 달라지므로 멈춘다.
 */
export const changeMakeupRequest = async (requestId, makeupClass, expectFree) => {
    return safeWrite(() => runTransaction(db, async (tx) => {
        const oldRef = doc(db, 'makeupRequests', requestId);
        const snap = await tx.get(oldRef);
        const old = snap.exists() ? snap.data() : null;
        if (!old || old.status !== 'active' || old.swapWith || isFreeMakeupChange(old) !== expectFree) {
            throw new Error('그 사이 보강 신청이 바뀌었어요. 화면을 새로고침한 뒤 다시 확인해주세요.');
        }
        const newRef = doc(collection(db, 'makeupRequests'));
        tx.set(newRef, {
            studentName: old.studentName,
            originalClass: old.originalClass,
            makeupClass: {
                date: makeupClass.date,
                day: makeupClass.day,
                period: makeupClass.period,
                periodName: makeupClass.periodName
            },
            status: 'active',
            changedFrom: requestId,
            freeChange: expectFree,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp()
        });
        // 규칙상 수강생은 기존 보강의 status·updatedAt만 바꿀 수 있다.
        tx.update(oldRef, { status: 'cancelled', updatedAt: serverTimestamp() });
        return { success: true, id: newRef.id };
    }));
};

export const completeMakeupRequest = async (requestId) => {
    return safeWrite(async () => {
        console.log('보강 신청 완료 처리:', requestId);
        await updateDocStatus('makeupRequests', requestId, { status: 'completed' });
        console.log('보강 신청 완료');
    });
};

// ============================================
// HOLDING REQUEST FUNCTIONS (홀딩)
// ============================================

export const createHoldingRequest = async (studentName, startDate, endDate, holdingDates) => {
    return safeWrite(async () => {
        console.log('홀딩 신청 생성:', { studentName, startDate, endDate, holdingDates });

        const result = await createDoc('holdingRequests', {
            studentName,
            startDate,
            endDate,
            holdingDates: holdingDates || [],
            status: 'active',
            // 시트 반영 전. 시트 쓰기까지 성공해야 markHoldingSheetsApplied가 true로 바꾼다.
            // 학생이 신청 직후 탭을 닫으면 시트 쓰기가 통째로 날아가는데(2026-08 수강생01·수강생04),
            // 이 플래그가 없으면 코치 쪽에서 영영 알 수 없다.
            sheetsApplied: false,
            updatedAt: serverTimestamp()
        });

        console.log('홀딩 신청 생성 완료:', result.id);
        // 서버에 실제로 도착한 시각. 연결이 끊긴 채 누른 신청은 한참 뒤에 전송되고 기기 시계도
        // 틀릴 수 있어, 수강생 화면이 이 값으로 마감을 다시 본다. 못 읽으면 기기 시각으로 판정한다.
        const saved = await getDoc(doc(db, 'holdingRequests', result.id)).catch(() => null);
        return { ...result, createdAt: saved?.data()?.createdAt?.toDate?.() || null };
    });
};

// 시트(M/N/O + 종료일)까지 반영 완료 표시. 이 호출이 실패하면 코치 화면에 미반영으로
// 뜨는데, 헛경보가 조용한 유실보다 낫다.
export const markHoldingSheetsApplied = async (holdingId) => {
    return safeWrite(async () => {
        await updateDocStatus('holdingRequests', holdingId, { sheetsApplied: true });
        return { success: true };
    });
};

// 시트 미반영 홀딩 (코치 경고용). sheetsApplied 필드가 아예 없는 옛 문서는
// '==false'에 걸리지 않으므로 자동으로 제외된다.
export const getUnappliedHoldings = async () => {
    return safeRead([], async () => {
        return await queryDocs('holdingRequests',
            where('status', '==', 'active'),
            where('sheetsApplied', '==', false)
        );
    });
};

export const getAllActiveHoldings = async () => {
    return safeRead([], async () => {
        return await queryDocs('holdingRequests',
            where('status', '==', 'active')
        );
    });
};

export const getActiveHolding = async (studentName) => {
    return safeRead(null, async () => {
        const results = await queryDocs('holdingRequests',
            where('studentName', '==', studentName),
            where('status', '==', 'active')
        );
        return results.length > 0 ? results[0] : null;
    });
};

export const getHoldingsByStudent = async (studentName) => {
    return safeRead([], async () => {
        const holdings = await queryDocs('holdingRequests',
            where('studentName', '==', studentName),
            where('status', '==', 'active')
        );
        console.log(`${studentName} 홀딩 목록 조회:`, holdings.length);
        return holdings;
    });
};

export const getHoldingHistory = async (studentName) => {
    if (!db) return [];

    try {
        const holdings = await queryDocs('holdingRequests',
            where('studentName', '==', studentName)
        );
        return holdings.sort((a, b) => (b.startDate || '').localeCompare(a.startDate || ''));
    } catch (error) {
        console.error('홀딩 이력 조회 실패:', error);
        return [];
    }
};

export const getHoldingsByWeek = async (startDate, endDate) => {
    return safeRead([], async () => {
        const possibleHoldings = await queryDocs('holdingRequests',
            where('endDate', '>=', startDate)
        );
        const holdings = possibleHoldings.filter(h =>
            h.status === 'active' &&
            h.endDate >= startDate &&
            h.startDate <= endDate
        );
        console.log(`${startDate} ~ ${endDate} 홀딩 목록:`, holdings.length);
        return holdings;
    });
};

export const cancelHolding = async (holdingId) => {
    return safeWrite(async () => {
        console.log('홀딩 취소:', holdingId);
        await updateDocStatus('holdingRequests', holdingId, { status: 'cancelled' });
        console.log('홀딩 취소 완료');
    });
};

// ============================================
// ABSENCE REQUEST FUNCTIONS (결석)
// ============================================

export const createAbsenceRequest = async (studentName, date) => {
    return safeWrite(async () => {
        console.log('결석 신청 생성:', { studentName, date });

        const result = await createDoc('absenceRequests', {
            studentName,
            date,
            status: 'active'
        });

        console.log('결석 신청 생성 완료:', result.id);
        return result;
    });
};

export const getAbsencesByStudent = async (studentName) => {
    return safeRead([], async () => {
        return queryDocs('absenceRequests',
            where('studentName', '==', studentName),
            where('status', '==', 'active')
        );
    });
};

export const getAbsencesByDate = async (date) => {
    return safeRead([], async () => {
        return queryDocs('absenceRequests',
            where('date', '==', date),
            where('status', '==', 'active')
        );
    });
};

export const cancelAbsence = async (absenceId) => {
    return safeWrite(async () => {
        console.log('결석 취소:', absenceId);
        await updateDoc(doc(db, 'absenceRequests', absenceId), {
            status: 'cancelled'
        });
        console.log('결석 취소 완료');
    });
};

// ============================================
// ANNOUNCEMENT FUNCTIONS (공지사항)
// ============================================

export const createAnnouncement = async (title, content, important = false) => {
    return safeWrite(async () => {
        console.log('공지사항 생성:', { title, important });

        const result = await createDoc('announcements', {
            title,
            content,
            important,
            date: new Date().toISOString().split('T')[0],
            updatedAt: serverTimestamp()
        });

        console.log('공지사항 생성 완료:', result.id);
        return result;
    });
};

export const getAnnouncements = async () => {
    return safeRead([], async () => {
        const announcements = await queryDocs('announcements');

        const filtered = announcements
            .filter(a => !a.deleted)
            .sort((a, b) => {
                if (a.important && !b.important) return -1;
                if (!a.important && b.important) return 1;
                return (b.date || '').localeCompare(a.date || '');
            });

        console.log('공지사항 조회:', filtered.length);
        return filtered;
    });
};

export const updateAnnouncement = async (announcementId, data) => {
    return safeWrite(async () => {
        console.log('공지사항 수정:', announcementId, data);
        await updateDocStatus('announcements', announcementId, data);
        console.log('공지사항 수정 완료');
    });
};

export const deleteAnnouncement = async (announcementId) => {
    return safeWrite(async () => {
        console.log('공지사항 삭제:', announcementId);
        await updateDocStatus('announcements', announcementId, { deleted: true });
        console.log('공지사항 삭제 완료');
    });
};

// ============================================
// HOLIDAY FUNCTIONS (코치용 휴일 설정)
// ============================================

export const createHoliday = async (date, reason = '') => {
    return safeWrite(async () => {
        console.log('휴일 추가:', { date, reason });
        const result = await createDoc('holidays', { date, reason });
        clearHolidaysCache();
        console.log('휴일 추가 완료:', result.id);
        return result;
    });
};

export const getHolidays = async () => {
    return safeRead([], async () => {
        const now = Date.now();
        if (holidaysCache && now - holidaysCacheFetchedAt < HOLIDAY_CACHE_TTL_MS) {
            return holidaysCache;
        }
        const holidays = await queryDocs('holidays');
        holidaysCache = holidays;
        holidaysCacheFetchedAt = now;
        console.log('휴일 목록 조회:', holidays.length);
        return holidays;
    });
};

export const deleteHoliday = async (holidayId) => {
    return safeWrite(async () => {
        console.log('휴일 삭제:', holidayId);
        await firestoreDeleteDoc(doc(db, 'holidays', holidayId));
        clearHolidaysCache();
        console.log('휴일 삭제 완료');
    });
};

/**
 * 홀딩 취소 (Google Sheets도 함께 초기화)
 * Firebase 홀딩 상태만 cancelled로 변경 (Sheets 업데이트는 호출측에서 처리)
 */
export const cancelHoldingWithSheets = async (holdingId, studentName) => {
    return safeWrite(async () => {
        console.log('홀딩 취소 (Firebase + Sheets):', holdingId, studentName);
        if (holdingId) {
            await updateDocStatus('holdingRequests', holdingId, { status: 'cancelled' });
        }
        console.log('홀딩 취소 완료');
    });
};

// ============================================
// DISABLED CLASSES FUNCTIONS
// ============================================

export const getDisabledClasses = async ({ strict = false } = {}) => {
    if (!db) {
        if (strict) throw new Error('수업 설정에 연결하지 못했습니다.');
        return [];
    }

    try {
        const docs = await queryDocs('disabledClasses');
        const disabledKeys = docs.map(d => d.key);
        console.log('비활성화된 수업 조회:', disabledKeys);
        return disabledKeys;
    } catch (error) {
        console.error('비활성화된 수업 조회 실패:', error);
        if (strict) throw error;
        return [];
    }
};

export const toggleDisabledClass = async (key) => {
    return safeWrite(async () => {
        const existing = await queryDocs('disabledClasses', where('key', '==', key));

        if (existing.length === 0) {
            await addDoc(collection(db, 'disabledClasses'), {
                key,
                createdAt: serverTimestamp()
            });
            console.log('수업 비활성화:', key);
            return true;
        } else {
            await firestoreDeleteDoc(doc(db, 'disabledClasses', existing[0].id));
            console.log('수업 활성화:', key);
            return false;
        }
    });
};

// ============================================
// LOCKED SLOTS FUNCTIONS (보강 차단)
// ============================================

export const getLockedSlots = async ({ strict = false } = {}) => {
    if (!db) {
        if (strict) throw new Error('수업 설정에 연결하지 못했습니다.');
        return [];
    }

    try {
        const docs = await queryDocs('lockedSlots');

        const today = new Date();
        today.setHours(0, 0, 0, 0);
        const todayStr = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;

        const activeKeys = [];

        for (const d of docs) {
            if (!d.date || d.date >= todayStr) activeKeys.push(d.key);
        }

        // 조회는 읽기만 수행한다. 만료 항목은 화면에서 제외하며 학생에게 삭제 권한을 요구하지 않는다.
        console.log('잠긴 슬롯 조회:', activeKeys);
        return activeKeys;
    } catch (error) {
        console.error('잠긴 슬롯 조회 실패:', error);
        if (strict) throw error;
        return [];
    }
};

export const toggleLockedSlot = async (key, date) => {
    return safeWrite(async () => {
        const existing = await queryDocs('lockedSlots',
            where('key', '==', key),
            where('date', '==', date)
        );

        if (existing.length === 0) {
            await addDoc(collection(db, 'lockedSlots'), {
                key,
                date,
                createdAt: serverTimestamp()
            });
            console.log('슬롯 잠금:', key, date);
            return true;
        } else {
            await firestoreDeleteDoc(doc(db, 'lockedSlots', existing[0].id));
            console.log('슬롯 잠금 해제:', key, date);
            return false;
        }
    });
};

// ============================================
// NEW STUDENT REGISTRATION FUNCTIONS
// ============================================

export const createNewStudentRegistration = async (data, status = 'pending') => {
    return safeWrite(async () => {
        return createDoc('newStudentRegistrations', {
            ...data,
            status,
            isWaitlist: status === 'waitlist',
            coachSeen: false,
            questionSeen: false,
            updatedAt: serverTimestamp()
        });
    });
};

export const getNewStudentRegistrations = async (status = null) => {
    return safeRead([], async () => {
        const constraints = status ? [where('status', '==', status)] : [];
        const registrations = await queryDocs('newStudentRegistrations', ...constraints);

        return registrations.sort((a, b) => {
            const aTime = a.createdAt?.toMillis?.() || 0;
            const bTime = b.createdAt?.toMillis?.() || 0;
            return bTime - aTime;
        });
    });
};

export const getPendingRegistrationCount = async () => {
    if (!db) return 0;

    try {
        const q = query(
            collection(db, 'newStudentRegistrations'),
            where('status', 'in', ['pending', 'waitlist'])
        );
        const [snapshot, consultations] = await Promise.all([getDocs(q), getDocs(query(collection(db, 'recruitmentConsultations'), where('status', '==', 'pending')))]);
        return snapshot.size + consultations.size;
    } catch (error) {
        console.error('대기 등록 수 조회 실패:', error);
        return 0;
    }
};

export const updateNewStudentRegistration = async (id, data) => {
    return safeWrite(async () => {
        await updateDocStatus('newStudentRegistrations', id, data);
    });
};

export const deleteNewStudentRegistration = async (id) => {
    return safeWrite(async () => {
        await firestoreDeleteDoc(doc(db, 'newStudentRegistrations', id));
    });
};

// ============================================
// STUDENT TERMINATION FUNCTIONS (수강 종료 기록)
// ============================================

export const createStudentTermination = async (studentName, reason = '') => {
    return safeWrite(async () => {
        return createDoc('studentTerminations', {
            studentName,
            terminatedBy: 'coach',
            reason,
            terminatedAt: serverTimestamp(),
        });
    });
};

export const getTerminations = async () => {
    return safeRead([], async () => {
        return queryDocs('studentTerminations');
    });
};

// 회원 앱 데이터 전부 삭제 (수강 종료 '전부 삭제' 경로). 되돌릴 수 없음.
// 삭제: 로그인 계정 + 보강/홀딩/결석/대기 + 훈련일지 활동(records/PR/1RM/도장/자율운동) + 고정메모.
// 보존: 구글 시트 등록·결제 행, 게시판 글·댓글, 등록/계약/종료·유입경로 등 매출·통계용 기록.
export const deleteAllStudentAppData = async (name) => {
    return safeWrite(async () => {
        const trimmed = String(name || '').trim();
        if (!trimmed) throw new Error('이름이 필요합니다.');

        // 1) 문서 ID가 이름인 컬렉션 (없어도 삭제는 무해)
        const byId = ['users', 'oneRMRecords', 'coachPinnedMemos', 'pinnedMemos'];
        await Promise.all(byId.map(coll =>
            firestoreDeleteDoc(doc(db, coll, trimmed)).catch(() => {})
        ));

        // 2) 필드로 학생을 가리키는 컬렉션 — 조회 후 개별 삭제 (batch 500 제한 회피)
        const byField = [
            ['makeupRequests', 'studentName'],
            ['holdingRequests', 'studentName'],
            ['absenceRequests', 'studentName'],
            ['waitlistRequests', 'studentName'],
            ['makeupWaitlists', 'studentName'],
            ['freeWorkoutAttendance', 'studentName'],
            ['freeWorkoutRoster', 'studentName'],
            ['personalBests', 'userName'],
            ['monthlyStamps', 'userName'],
            ['records', 'userName'],
        ];
        // 컬렉션끼리 서로 참조가 없어 순서가 필요 없다. 직렬로 돌면 조회 10회가
        // 그대로 더해져 '기록 전부 삭제'가 눈에 띄게 느려진다 → 위 byId와 같이 병렬로.
        await Promise.all(byField.map(async ([coll, field]) => {
            const docs = await queryDocs(coll, where(field, '==', trimmed));
            await Promise.all(docs.map(d => firestoreDeleteDoc(doc(db, coll, d.id))));
        }));

        return { success: true };
    });
};

// ── 월별 총 수강생수 스냅샷 (수강생 관리 기준 활성 수강생 수를 매달 기록) ──
// doc id = 'YYYY-MM'. 시트 등록행 수가 아니라 코치 화면의 활성 수강생 수를 보존하기 위함.
export const recordStudentCount = async (ym, count) => {
    return safeWrite(async () => {
        return setDoc(doc(db, 'studentCountSnapshots', ym),
            { ym, count, updatedAt: serverTimestamp() }, { merge: true });
    });
};

export const getStudentCountSnapshots = async () => {
    return safeRead({}, async () => {
        const snap = await getDocs(collection(db, 'studentCountSnapshots'));
        const out = {};
        snap.forEach(d => { out[d.id] = d.data().count; });
        return out;
    });
};

// ── 자율운동(3교시) 출석 — 횟수 차감/종료일 영향 없음, 일시정지자도 가능 ──
export const addFreeWorkout = async (studentName, date) => {
    return safeWrite(async () => {
        const existing = await queryDocs('freeWorkoutAttendance',
            where('studentName', '==', studentName), where('date', '==', date));
        if (existing.length > 0) return { success: true, id: existing[0].id, already: true };
        return createDoc('freeWorkoutAttendance', { studentName, date });
    });
};

export const removeFreeWorkout = async (id) => {
    return safeWrite(async () => {
        await firestoreDeleteDoc(doc(db, 'freeWorkoutAttendance', id));
        return { success: true };
    });
};

export const getFreeWorkoutByDateRange = async (startDate, endDate) => {
    return safeRead([], async () => {
        return queryDocs('freeWorkoutAttendance',
            where('date', '>=', startDate), where('date', '<=', endDate));
    });
};

// ── 자율운동 고정 명단 — 요일 기반(매주 자동 표시). 화면 표시 전용, 티어 활동일 미집계 ──
export const getFreeWorkoutRoster = async () => {
    return safeRead([], async () => queryDocs('freeWorkoutRoster'));
};

export const addFreeWorkoutRosterMember = async (studentName, day) => {
    return safeWrite(async () => {
        const existing = await queryDocs('freeWorkoutRoster',
            where('studentName', '==', studentName), where('day', '==', day));
        if (existing.length > 0) return { success: true, id: existing[0].id, already: true };
        return createDoc('freeWorkoutRoster', { studentName, day });
    });
};

export const removeFreeWorkoutRosterMember = async (id) => {
    return safeWrite(async () => {
        await firestoreDeleteDoc(doc(db, 'freeWorkoutRoster', id));
        return { success: true };
    });
};

// ============================================
// ENTRANCE CLASS FUNCTIONS
// ============================================

export const createEntranceClass = async (data) => {
    return safeWrite(async () => {
        return createDoc('entranceClasses', {
            ...data,
            currentCount: 0,
            isActive: true
        });
    });
};

export const getEntranceClasses = async (activeOnly = true) => {
    return safeRead([], async () => {
        const constraints = activeOnly ? [where('isActive', '==', true)] : [];
        const classes = await queryDocs('entranceClasses', ...constraints);
        return classes.sort((a, b) => (b.date || '').localeCompare(a.date || ''));
    });
};

export const updateEntranceClass = async (id, data) => {
    return safeWrite(async () => {
        await updateDoc(doc(db, 'entranceClasses', id), data);
    });
};

export const deleteEntranceClass = async (id) => {
    return safeWrite(async () => {
        await firestoreDeleteDoc(doc(db, 'entranceClasses', id));
    });
};

// ============================================
// REGISTRATION FAQ FUNCTIONS
// ============================================

export const createFAQ = async (data) => {
    return safeWrite(async () => {
        return createDoc('registrationFAQ', {
            ...data,
            isActive: true,
            updatedAt: serverTimestamp()
        });
    });
};

export const getFAQs = async (activeOnly = true) => {
    return safeRead([], async () => {
        const constraints = activeOnly ? [where('isActive', '==', true)] : [];
        const faqs = await queryDocs('registrationFAQ', ...constraints);
        return faqs.sort((a, b) => (a.order || 0) - (b.order || 0));
    });
};

export const updateFAQ = async (id, data) => {
    return safeWrite(async () => {
        await updateDocStatus('registrationFAQ', id, data);
    });
};

export const deleteFAQ = async (id) => {
    return safeWrite(async () => {
        await firestoreDeleteDoc(doc(db, 'registrationFAQ', id));
    });
};

// ============================================
// WAITLIST FUNCTIONS (대기 신청)
// ============================================

/**
 * 특정 학생+목표 슬롯의 활성 대기 신청 조회 (내부 전용)
 */
async function getActiveWaitlistByDesiredSlot(studentName, day, period) {
    if (!db) return null;

    try {
        const results = await queryDocs('waitlistRequests',
            where('studentName', '==', studentName),
            where('desiredSlot.day', '==', day),
            where('desiredSlot.period', '==', period),
            where('status', 'in', ['waiting', 'notified'])
        );
        return results.length > 0 ? results[0] : null;
    } catch (error) {
        console.error('대기 신청 조회 실패:', error);
        return null;
    }
}

export const createWaitlistRequest = async (studentName, currentSlot, desiredSlot) => {
    return safeWrite(async () => {
        const existing = await getActiveWaitlistByDesiredSlot(studentName, desiredSlot.day, desiredSlot.period);
        if (existing) {
            throw new Error('이미 해당 시간에 대기 신청이 되어 있습니다.');
        }

        const result = await createDoc('waitlistRequests', {
            studentName,
            currentSlot: {
                day: currentSlot.day,
                period: currentSlot.period,
                periodName: currentSlot.periodName
            },
            desiredSlot: {
                day: desiredSlot.day,
                period: desiredSlot.period,
                periodName: desiredSlot.periodName
            },
            status: 'waiting',
            notifiedAt: null,
            respondedAt: null,
            updatedAt: serverTimestamp()
        });

        console.log('대기 신청 생성 완료:', result.id);
        return result;
    });
};

export const getActiveWaitlistRequests = async (studentName) => {
    if (!db) return [];

    try {
        return queryDocs('waitlistRequests',
            where('studentName', '==', studentName),
            where('status', 'in', ['waiting', 'notified'])
        );
    } catch (error) {
        console.error('대기 신청 목록 조회 실패:', error);
        return [];
    }
};

export const getAllActiveWaitlist = async () => {
    if (!db) return [];

    try {
        const results = await queryDocs('waitlistRequests',
            where('status', 'in', ['waiting', 'notified'])
        );
        return results.sort((a, b) => {
            const aTime = a.createdAt?.toMillis?.() || 0;
            const bTime = b.createdAt?.toMillis?.() || 0;
            return aTime - bTime;
        });
    } catch (error) {
        console.error('대기 목록 조회 실패:', error);
        return [];
    }
};

export const cancelWaitlistRequest = async (waitlistId) => {
    return safeWrite(async () => {
        await updateDocStatus('waitlistRequests', waitlistId, { status: 'cancelled' });
        console.log('대기 신청 취소 완료');
    });
};

export const notifyWaitlistRequest = async (waitlistId) => {
    return safeWrite(async () => {
        await updateDocStatus('waitlistRequests', waitlistId, {
            status: 'notified',
            notifiedAt: serverTimestamp()
        });
        console.log('대기 알림 발송 완료:', waitlistId);
    });
};

export const revertWaitlistNotification = async (waitlistId) => {
    return safeWrite(async () => {
        await updateDocStatus('waitlistRequests', waitlistId, {
            status: 'waiting',
            notifiedAt: null
        });
        console.log('대기 승인 취소 완료:', waitlistId);
    });
};

export const acceptWaitlistRequest = async (waitlistId) => {
    return safeWrite(async () => {
        await updateDocStatus('waitlistRequests', waitlistId, {
            status: 'accepted',
            respondedAt: serverTimestamp()
        });
        console.log('대기 수락 완료:', waitlistId);
    });
};

// ============================================
// WAITLIST AVAILABILITY FUNCTIONS (대기 여석 감지)
// ============================================

/**
 * 대기 건의 여석 정보 업데이트
 */
export const updateWaitlistAvailability = async (regId, availabilityData) => {
    return safeWrite(async () => {
        await updateDocStatus('newStudentRegistrations', regId, availabilityData);
        console.log('대기 여석 정보 업데이트:', regId, availabilityData.hasAvailableSlots);
    });
};

/**
 * 코치가 대기 건의 시간표(requestedSlots) 수동 수정
 */
export const updateWaitlistRequestedSlots = async (regId, newSlots, newScheduleString) => {
    return safeWrite(async () => {
        await updateDocStatus('newStudentRegistrations', regId, {
            requestedSlots: newSlots,
            scheduleString: newScheduleString
        });
        console.log('대기 시간표 수정 완료:', regId, newScheduleString);
    });
};

/**
 * 대기 건들의 여석 체크 (슬롯 점유율 기반)
 * @param {Array} waitlistRegs - status === 'waitlist'인 등록 목록
 * @param {Object} slotOccupancy - { "월-1": 5, "화-2": 7, ... }
 * @param {Array} disabledClasses - ["월-3", ...] 비활성 슬롯
 * @param {number} maxCapacity - 슬롯당 최대 인원
 * @returns {Array} 업데이트가 필요한 건 목록 [{ regId, hasAvailableSlots, availableSlots }]
 */
export const checkWaitlistAvailability = (waitlistRegs, slotOccupancy, disabledClasses, maxCapacity) => {
    const updates = [];

    for (const reg of waitlistRegs) {
        const requestedSlots = reg.requestedSlots || [];
        const weeklyFrequency = reg.weeklyFrequency || 2;

        // requestedSlots 중 현재 여석이 있는 슬롯
        const availableSlots = requestedSlots.filter(slot => {
            const key = `${slot.day}-${slot.period}`;
            if (disabledClasses.includes(key)) return false;
            const occ = slotOccupancy[key] || 0;
            return occ < maxCapacity;
        });

        const hasAvailableSlots = availableSlots.length >= weeklyFrequency;
        const prevHas = reg.hasAvailableSlots || false;

        // 상태가 변경된 경우만 업데이트
        if (hasAvailableSlots !== prevHas) {
            updates.push({
                regId: reg.id,
                hasAvailableSlots,
                availableSlots
            });
        }
    }

    return updates;
};

// ============================================
// RENEWAL CONTRACT FUNCTIONS (재등록 계약)
// ============================================

export const createRenewalContract = async (data) => {
    return safeWrite(async () => {
        const result = await createDoc('renewalContracts', {
            ...data,
            status: 'pending',
            agreedAt: null,
            updatedAt: serverTimestamp()
        });
        console.log('재등록 계약 생성 완료:', result.id);
        return result;
    });
};

export const getPendingContractForStudent = async (studentName) => {
    return safeRead(null, async () => {
        const results = await queryDocs('renewalContracts',
            where('studentName', '==', studentName),
            where('status', '==', 'pending')
        );
        return results.length > 0 ? results[0] : null;
    });
};

// 수강생: 본인 대기 계약서를 실시간으로 받는다. 코치가 보내면 앱을 다시 켜지 않아도 바로 뜬다.
// 캐시만 보고 낸 결과(오프라인·재연결 직후)는 믿지 않는다 — 이미 동의한 계약서가 다시 뜨거나 도착한 것이 사라진다.
export const subscribePendingContract = (studentName, onChange) => {
    if (!db || !studentName) return () => {};
    const q = query(collection(db, 'renewalContracts'),
        where('studentName', '==', studentName), where('status', '==', 'pending'));
    return onSnapshot(q, { includeMetadataChanges: true }, snapshot => {
        if (snapshot.metadata.fromCache) return;
        const first = snapshot.docs[0];
        onChange(first ? { id: first.id, ...first.data() } : null);
    }, error => console.warn('계약서 실시간 확인 실패(주기 확인으로 계속):', error));
};

// 코치: 동의 대기 전부 + 최근 7일에 보낸 계약서. 표시할 것은 sentContractRows가 고른다.
export const subscribeSentContracts = (onChange, onError) => {
    if (!db) return () => {};
    const contracts = collection(db, 'renewalContracts');
    const weekAgo = Timestamp.fromMillis(Date.now() - 7 * 24 * 60 * 60 * 1000);
    const results = [null, null];
    const listen = (index, q) => onSnapshot(q, snapshot => {
        results[index] = snapshot.docs.map(d => ({ id: d.id, ...d.data({ serverTimestamps: 'estimate' }) }));
        // 최근 목록을 뒤에 둬서, 같은 문서면 상태가 바뀐 쪽이 남는다.
        if (results.every(Boolean)) onChange(dedupeDocsById([...results[0], ...results[1]]));
    }, onError);
    const stops = [
        listen(0, query(contracts, where('status', '==', 'pending'))),
        listen(1, query(contracts, where('createdAt', '>=', weekAgo))),
    ];
    return () => stops.forEach(stop => stop());
};

export const getContractHistory = async (studentName) => {
    return safeRead([], async () => {
        const contracts = await queryDocs('renewalContracts',
            where('studentName', '==', studentName)
        );
        return contracts.sort((a, b) => {
            const aTime = a.createdAt?.toMillis?.() || 0;
            const bTime = b.createdAt?.toMillis?.() || 0;
            return bTime - aTime;
        });
    });
};

export const agreeToContract = async (contractId) => {
    return safeWrite(async () => {
        await updateDocStatus('renewalContracts', contractId, {
            status: 'agreed',
            agreedAt: serverTimestamp()
        });
        console.log('계약 동의 완료:', contractId);
    });
};

export const cancelContract = async (contractId) => {
    return safeWrite(async () => {
        await updateDocStatus('renewalContracts', contractId, {
            status: 'cancelled'
        });
        console.log('계약 취소 완료:', contractId);
    });
};

// ============================================
// MAKEUP WAITLIST (만석 슬롯 보강 대기)
// ============================================
// status: waiting → notified → accepted | declined | expired | cancelled

export const createMakeupWaitlist = async (studentName, phone, slot, originalClass, weeklyLimit = null) => {
    return safeWrite(async () => {
        const existing = await queryDocs('makeupWaitlists',
            where('studentName', '==', studentName),
            where('date', '==', slot.date),
            where('period', '==', slot.period),
            where('status', 'in', ['waiting', 'notified'])
        );
        if (existing.length > 0) throw new Error('이미 이 시간에 보강 대기를 신청했습니다.');
        return createDoc('makeupWaitlists', {
            studentName,
            phone: phone || '',
            date: slot.date,
            day: slot.day,
            period: slot.period,
            periodName: slot.periodName,
            originalClass: {
                date: originalClass.date,
                day: originalClass.day,
                period: originalClass.period,
                periodName: originalClass.periodName,
            },
            status: 'waiting',
            // 신청 때 주간 보강 한도 — 자리 안내 직전에 남은 횟수 확인용(대기는 성공해야 1회, 2026-11-11)
            ...(Number.isFinite(Number(weeklyLimit)) && Number(weeklyLimit) >= 1 ? { weeklyLimit: Number(weeklyLimit) } : {}),
            notifiedAt: null,
            respondedAt: null,
            updatedAt: serverTimestamp(),
        });
    });
};

export const getMakeupWaitlistsByStudent = async (studentName) => {
    return safeRead([], () => queryDocs('makeupWaitlists',
        where('studentName', '==', studentName),
        where('status', 'in', ['waiting', 'notified'])
    ));
};

export const getActiveMakeupWaitlists = async () => {
    return safeRead([], () => queryDocs('makeupWaitlists',
        where('status', 'in', ['waiting', 'notified'])
    ));
};

export const updateMakeupWaitlistStatus = async (id, status) => {
    return safeWrite(() => updateDocStatus('makeupWaitlists', id, { status }));
};

export const notifyMakeupWaitlist = async (id) => {
    return safeWrite(() => updateDocStatus('makeupWaitlists', id, {
        status: 'notified', notifiedAt: serverTimestamp(),
    }));
};

/**
 * '원래 수업 빠지고 대기 유지' (2026-10-30 사용자 결정).
 * 원래 수업 날짜에 결석을 만들어 시간표에 결석으로 보이고 그 자리를 비운 뒤,
 * 대기에 keepAfterOriginal을 표시해 원래 수업이 지나도 대기를 유지한다.
 * 결석은 종료일을 바꾸지 않으므로 자리가 끝내 안 나면 그 수업은 소진된다.
 */
export const keepMakeupWaitlistAfterOriginal = async (entry, siblingIds = []) => {
    const absence = await createAbsenceRequest(entry.studentName, entry.originalClass.date);
    try {
        // 같은 원래 수업의 대기 묶음은 결석 하나를 함께 쓴다(묶음 중 하나만 성사되므로).
        await safeWrite(() => Promise.all([entry.id, ...siblingIds].map(id => updateDocStatus('makeupWaitlists', id, {
            keepAfterOriginal: true, keptAbsenceId: absence.id, keptAt: serverTimestamp(),
        }))));
    } catch (err) {
        await cancelAbsence(absence.id).catch(() => {});
        throw err;
    }
    return absence.id;
};

export const acceptMakeupWaitlist = async (id) => {
    return safeWrite(() => updateDocStatus('makeupWaitlists', id, {
        status: 'accepted', respondedAt: serverTimestamp(),
    }));
};

/**
 * 보강 맞교환 확정 (2026-11-11). 두 사람의 보강 기록을 한 트랜잭션으로 만든다 — 한쪽만 옮겨진 상태 금지.
 * 요청자 대기(waitId)가 아직 waiting인지 트랜잭션 안에서 다시 읽어, 두 사람이 동시에 받아주는 경우 한 명만 성공.
 * partnerWaitId가 있으면(자동 맞교환) 상대 대기도 waiting이어야 하며 함께 accepted로 바꾼다.
 * 대기 문서에 swapWith(상대 이름)를 남긴다 — 서버가 확정 알림을 보낼 때 이 문서로 대상·호출자를 확인한다.
 *
 * 2026-11-12 보강: 한 수업으로 대기를 여러 칸 걸 수 있게 되면서
 * - 보강 문서 id를 swapLockId(이름·원래 수업)로 고정해 잠금으로 쓴다. 같은 원래 수업이 두 번 옮겨지면 거부.
 * - cancelIds(같은 묶음의 다른 대기)를 같은 트랜잭션에서 취소한다. 자리 안내 중(notified)이던 것은
 *   반환값 freedSlots로 넘겨 호출자가 다음 순번에게 자리를 넘긴다.
 * @param {{ requester: object, partner: object }} makeups - buildSwapMakeups 결과
 */
export const confirmMakeupSwap = async ({ waitId, partnerWaitId = null, makeups, cancelIds = [] }) => {
    return safeWrite(() => runTransaction(db, async (tx) => {
        const waitRef = doc(db, 'makeupWaitlists', waitId);
        const partnerRef = partnerWaitId ? doc(db, 'makeupWaitlists', partnerWaitId) : null;
        const requesterRef = doc(db, 'makeupRequests', swapLockId(makeups.requester.studentName, makeups.requester.originalClass));
        const partnerMakeupRef = doc(db, 'makeupRequests', swapLockId(makeups.partner.studentName, makeups.partner.originalClass));
        const siblingRefs = [...new Set(cancelIds)].filter(id => id !== waitId && id !== partnerWaitId)
            .map(id => doc(db, 'makeupWaitlists', id));
        // 트랜잭션은 읽기를 모두 끝낸 뒤 쓴다.
        const waitSnap = await tx.get(waitRef);
        const partnerSnap = partnerRef ? await tx.get(partnerRef) : null;
        const lockSnaps = [await tx.get(requesterRef), await tx.get(partnerMakeupRef)];
        const siblingSnaps = [];
        for (const ref of siblingRefs) siblingSnaps.push(await tx.get(ref));
        if (!waitSnap.exists() || waitSnap.data().status !== 'waiting') {
            throw new Error('그 사이 상대의 교환 요청이 마감되었거나 다른 사람과 교환되었어요.');
        }
        if (partnerSnap && (!partnerSnap.exists() || partnerSnap.data().status !== 'waiting')) {
            throw new Error('그 사이 상대의 대기가 바뀌었어요.');
        }
        if (lockSnaps.some(snap => snap.exists() && snap.data().status !== 'cancelled')) {
            throw new Error('그 사이 이 수업이 이미 다른 시간으로 옮겨졌어요.');
        }
        const swapId = waitId;
        for (const [ref, m] of [[requesterRef, makeups.requester], [partnerMakeupRef, makeups.partner]]) {
            tx.set(ref, {
                studentName: m.studentName,
                originalClass: m.originalClass,
                makeupClass: m.makeupClass,
                status: 'active',
                swapId,
                swapWith: m.swapWith,
                createdAt: serverTimestamp(),
                updatedAt: serverTimestamp(),
            });
        }
        const done = (swapWith) => ({ status: 'accepted', respondedAt: serverTimestamp(), swapWith, swapAt: serverTimestamp(), updatedAt: serverTimestamp() });
        tx.update(waitRef, done(makeups.partner.studentName));
        if (partnerRef) tx.update(partnerRef, done(makeups.requester.studentName));
        const freedSlots = [];
        siblingSnaps.forEach((snap, i) => {
            const data = snap.exists() ? snap.data() : null;
            if (!data || !['waiting', 'notified'].includes(data.status)) return;
            tx.update(siblingRefs[i], { status: 'cancelled', cancelReason: 'swap-group', swapId, updatedAt: serverTimestamp() });
            if (data.status === 'notified') freedSlots.push({ date: data.date, day: data.day, period: data.period });
        });
        return {
            swapId,
            requesterMakeupId: requesterRef.id,
            partnerMakeupId: partnerMakeupRef.id,
            keptAbsenceIds: [waitSnap.data().keptAbsenceId, partnerSnap?.data()?.keptAbsenceId].filter(Boolean),
            freedSlots,
        };
    }));
};

export const declineMakeupWaitlist = async (id) => {
    return safeWrite(() => updateDocStatus('makeupWaitlists', id, {
        status: 'declined', respondedAt: serverTimestamp(),
    }));
};

// ============================================
// BOARD - POSTS
// ============================================

export const createPost = async (data) => {
    return safeWrite(async () => {
        const result = await createDoc('posts', {
            ...data,
            likes: [],
            commentCount: 0,
            deleted: false,
            updatedAt: serverTimestamp(),
        });
        return result;
    });
};

export const getPosts = async (category = null, limitCount = 20) => {
    return safeRead([], async () => {
        const constraints = category && category !== 'all'
            ? [where('category', '==', category)]
            : [];
        const posts = await queryDocs('posts', ...constraints);
        const filtered = posts.filter(p => !p.deleted);
        return filtered.sort((a, b) => {
            const aPinned = a.pinned && a.category === 'notice';
            const bPinned = b.pinned && b.category === 'notice';
            if (aPinned && !bPinned) return -1;
            if (!aPinned && bPinned) return 1;
            const aTime = a.createdAt?.toMillis?.() || 0;
            const bTime = b.createdAt?.toMillis?.() || 0;
            return bTime - aTime;
        }).slice(0, limitCount);
    });
};

export const getPostsPage = async (category = 'all', pageSize = 10, cursor = null) => {
    assertFirebase();
    const size = Math.max(1, Math.min(100, Math.floor(Number(pageSize)) || 10));
    const toSummary = (post) => {
        const images = post.images;
        const likes = post.likes;
        const summary = { ...post };
        delete summary.content;
        delete summary.images;
        delete summary.likes;
        return {
            ...summary,
            imageCount: Array.isArray(images) ? images.length : 0,
            likeCount: Array.isArray(likes) ? likes.length : 0,
        };
    };

    return safeRead({ posts: [], nextCursor: null, hasNextPage: false }, async () => {
        // 분류 탭도 전체 탭과 같은 문서 커서를 쓴다.
        // 필요한 복합 인덱스: posts(category ASC, createdAt DESC).
        const baseConstraints = category && category !== 'all' ? [where('category', '==', category)] : [];

        const includePinnedNotices = !cursor && (!category || category === 'all' || category === 'notice');
        const pinnedSnapshotPromise = includePinnedNotices
            ? getDocs(query(
                collection(db, 'posts'),
                where('pinned', '==', true)
            ))
            : Promise.resolve({ docs: [] });

        // 삭제 글/고정 공지를 건너뛰면서 표시 가능한 글을 정확히 pageSize개 채운다.
        // - 삭제 글: 쿼리 결과에서 슬롯만 차지하고 화면에서 빠지면 페이지당 글 수가 줄어드는 문제 방지
        // - 고정 공지: 첫 페이지 상단에서만 노출하고 날짜순 목록에서는 제외 (페이지 중간 중복 노출 방지)
        const isDisplayable = (data) => !data.deleted && !(data.pinned && data.category === 'notice');

        const loadPageDocs = async () => {
            const displayDocs = []; // 마지막 1개는 다음 페이지 존재 판정용
            let probeDoc = cursor;
            let exhausted = false;
            while (displayDocs.length < size + 1 && !exhausted) {
                const batchQuery = query(
                    collection(db, 'posts'),
                    ...baseConstraints,
                    orderBy('createdAt', 'desc'),
                    ...(probeDoc ? [startAfter(probeDoc)] : []),
                    queryLimit(size + 1)
                );
                const snapshot = await getDocs(batchQuery);
                for (const d of snapshot.docs) {
                    if (isDisplayable(d.data())) {
                        displayDocs.push(d);
                        if (displayDocs.length >= size + 1) break;
                    }
                }
                probeDoc = snapshot.docs[snapshot.docs.length - 1] || probeDoc;
                exhausted = snapshot.docs.length < size + 1;
            }
            return displayDocs;
        };

        const [displayDocs, pinnedSnapshot] = await Promise.all([loadPageDocs(), pinnedSnapshotPromise]);

        const hasNextPage = displayDocs.length > size;
        const pageDocs = displayDocs.slice(0, size);
        const pagePosts = pageDocs.map(d => ({ id: d.id, ...d.data() }));

        const pinnedPosts = pinnedSnapshot.docs
            .map(d => ({ id: d.id, ...d.data() }))
            .filter(p => !p.deleted && p.category === 'notice')
            .sort((a, b) => (b.createdAt?.toMillis?.() || 0) - (a.createdAt?.toMillis?.() || 0) || a.id.localeCompare(b.id));
        const posts = [...pinnedPosts, ...pagePosts].map(toSummary);

        return {
            posts,
            // 다음 페이지는 "이번 페이지 마지막 표시 글" 이후부터 — 사이에 끼인 삭제/고정 글은 다음 호출에서 다시 건너뜀
            nextCursor: hasNextPage ? pageDocs[pageDocs.length - 1] : null,
            hasNextPage,
        };
    });
};

export const getLatestPostCreatedAt = async () => {
    return safeRead(0, async () => {
        const q = query(collection(db, 'posts'), orderBy('createdAt', 'desc'), queryLimit(1));
        const snapshot = await getDocs(q);
        if (snapshot.empty) return 0;
        const data = snapshot.docs[0].data();
        if (data.deleted) return 0;
        return data.createdAt?.toMillis?.() || 0;
    });
};

export const subscribePosts = (category, limitCount, callback) => {
    if (!db) {
        callback([]);
        return () => {};
    }
    const constraints = category && category !== 'all'
        ? [where('category', '==', category)]
        : [];
    const q = query(collection(db, 'posts'), ...constraints);
    return onSnapshot(q, (snapshot) => {
        const posts = snapshot.docs
            .map(d => ({ id: d.id, ...d.data() }))
            .filter(p => !p.deleted);
        const sorted = posts.sort((a, b) => {
            const aPinned = a.pinned && a.category === 'notice';
            const bPinned = b.pinned && b.category === 'notice';
            if (aPinned && !bPinned) return -1;
            if (!aPinned && bPinned) return 1;
            const aTime = a.createdAt?.toMillis?.() || 0;
            const bTime = b.createdAt?.toMillis?.() || 0;
            return bTime - aTime;
        }).slice(0, limitCount);
        callback(sorted);
    }, (error) => {
        console.error('게시글 실시간 구독 실패:', error);
        callback([]);
    });
};

export const getPost = async (postId) => {
    return safeRead(null, async () => {
        const docRef = doc(db, 'posts', postId);
        const docSnap = await getDoc(docRef);
        if (!docSnap.exists()) return null;
        return { id: docSnap.id, ...docSnap.data() };
    });
};

export const updatePost = async (postId, data) => {
    return safeWrite(async () => {
        await updateDocStatus('posts', postId, data);
    });
};

export const deletePost = async (postId) => {
    return safeWrite(async () => {
        await updateDocStatus('posts', postId, { deleted: true });
    });
};

export const toggleLike = async (postId, username) => {
    return safeWrite(async () => {
        const postRef = doc(db, 'posts', postId);
        const docSnap = await getDoc(postRef);
        if (!docSnap.exists()) throw new Error('게시글을 찾을 수 없습니다.');
        const likes = docSnap.data().likes || [];
        const isLiked = likes.includes(username);
        await updateDoc(postRef, {
            likes: isLiked ? arrayRemove(username) : arrayUnion(username),
        });
        return !isLiked;
    });
};

// ============================================
// BOARD - COMMENTS
// ============================================

export const getComments = async (postId) => {
    return safeRead([], async () => {
        const commentsRef = collection(db, 'posts', postId, 'comments');
        const q = query(commentsRef, orderBy('createdAt', 'asc'));
        const snapshot = await getDocs(q);
        return snapshot.docs
            .map(d => ({ id: d.id, ...d.data() }))
            .filter(c => !c.deleted);
    });
};

export const createComment = async (postId, data) => {
    return safeWrite(async () => {
        const batch = writeBatch(db);
        const commentRef = doc(collection(db, 'posts', postId, 'comments'));
        batch.set(commentRef, {
            ...data,
            deleted: false,
            createdAt: serverTimestamp(),
        });
        const postRef = doc(db, 'posts', postId);
        batch.update(postRef, { commentCount: increment(1) });
        await batch.commit();
        return { success: true, id: commentRef.id };
    });
};

export const deleteComment = async (postId, commentId) => {
    return safeWrite(async () => {
        const batch = writeBatch(db);
        const commentRef = doc(db, 'posts', postId, 'comments', commentId);
        batch.update(commentRef, { deleted: true });
        const postRef = doc(db, 'posts', postId);
        batch.update(postRef, { commentCount: increment(-1) });
        await batch.commit();
    });
};

export const updateComment = async (postId, commentId, content, image) => {
    return safeWrite(async () => {
        const commentRef = doc(db, 'posts', postId, 'comments', commentId);
        const updateData = { content, updatedAt: serverTimestamp() };
        if (image !== undefined) {
            updateData.image = image;
        }
        await updateDoc(commentRef, updateData);
    });
};

export const toggleCommentLike = async (postId, commentId, username) => {
    return safeWrite(async () => {
        const commentRef = doc(db, 'posts', postId, 'comments', commentId);
        const docSnap = await getDoc(commentRef);
        if (!docSnap.exists()) throw new Error('댓글을 찾을 수 없습니다.');
        const likes = docSnap.data().likes || [];
        const isLiked = likes.includes(username);
        await updateDoc(commentRef, {
            likes: isLiked ? arrayRemove(username) : arrayUnion(username),
        });
        return !isLiked;
    });
};

// ============================================
// PERSONAL BEST (PR) FUNCTIONS — 공식 측정 기록
// ============================================

const PR_TYPES = ['oneRM', 'weightThenReps', 'timeHold', 'bodyweightReps'];

const sanitizeIdSegment = (s) => String(s || '').replace(/[/\\.#$[\]]/g, '_').trim();

const buildPRDocId = ({ userName, exercise, prType, intensity }) => {
    const base = `${sanitizeIdSegment(userName)}__${sanitizeIdSegment(exercise)}`;
    if (prType === 'weightThenReps') {
        const intVal = sanitizeIdSegment(intensity?.value);
        const intUnit = sanitizeIdSegment(intensity?.unit || 'kg');
        return `${base}__${intVal}${intUnit}`;
    }
    return base;
};

const numVal = (v) => {
    const n = parseFloat(v);
    return isNaN(n) ? 0 : n;
};

/**
 * 새 측정 결과가 기존 best보다 더 좋은지 판단
 */
const isNewPRBetter = (prType, oldData, newEntry) => {
    if (!oldData) return true;
    switch (prType) {
        case 'oneRM':
            return numVal(newEntry.intensity?.value) > numVal(oldData.intensity?.value);
        case 'weightThenReps':
            // 같은 중량 도큐먼트 내에서 reps 비교 (도큐먼트 분리로 중량은 이미 같음)
            return numVal(newEntry.reps?.value) > numVal(oldData.reps?.value);
        case 'timeHold':
        case 'bodyweightReps':
            return numVal(newEntry.reps?.value) > numVal(oldData.reps?.value);
        default:
            return false;
    }
};

/**
 * PR 측정 결과 등록. 갱신 룰에 따라 best를 갱신하고 history에 추가.
 * @returns { docId, updated, milestone, best, duplicate } — updated=true면 신기록, duplicate=true면 이미 있어 저장하지 않음
 */
export const submitPersonalBest = async ({ userName, exercise, prType, intensity, reps, date, note }) => {
    return safeWrite(async () => {
        if (!userName || !exercise) throw new Error('이름·운동명은 필수입니다.');
        if (!PR_TYPES.includes(prType)) throw new Error(`잘못된 prType: ${prType}`);

        const newEntry = {
            intensity: intensity || { value: '', unit: '' },
            reps: reps || { value: '', unit: '' },
            date: date || new Date().toISOString().slice(0, 10),
            note: note || '',
            recordedAt: new Date().toISOString()
        };

        const docId = buildPRDocId({ userName, exercise, prType, intensity });
        const docRef = doc(db, 'personalBests', docId);
        // 트랜잭션: 느려서 다시 눌러도 같은 측정이 두 번 쌓이지 않고, 오프라인이면 조용히 대기하지 않고 실패로 알린다.
        const { existing, updated, duplicate } = await runTransaction(db, async (tx) => {
            const snap = await tx.get(docRef);
            const existing = snap.exists() ? snap.data() : null;
            const updated = isNewPRBetter(prType, existing, newEntry);
            // 코치가 최고 기록을 낮게 고친 뒤 다시 등록하는 경우는 신기록으로 받는다.
            if (!updated && hasSameMeasurement(existing, newEntry)) return { existing, updated: false, duplicate: true };

            if (existing) {
                // 갱신: best 덮어쓰기 + history 추가 / 갱신 안되면 history만 추가
                const updates = {
                    history: arrayUnion(newEntry),
                    updatedAt: serverTimestamp()
                };
                if (updated) {
                    updates.intensity = newEntry.intensity;
                    updates.reps = newEntry.reps;
                    updates.date = newEntry.date;
                    updates.note = newEntry.note;
                }
                tx.update(docRef, updates);
            } else {
                tx.set(docRef, {
                    userName,
                    exercise,
                    prType,
                    intensity: newEntry.intensity,
                    reps: newEntry.reps,
                    date: newEntry.date,
                    note: newEntry.note,
                    history: [newEntry],
                    createdAt: serverTimestamp(),
                    updatedAt: serverTimestamp()
                });
            }
            return { existing, updated, duplicate: false };
        });
        clearMonthlyPRCache();
        const threshold = PR_REP_THRESHOLDS[exercise];
        const milestone = !duplicate && prType === 'weightThenReps' && threshold != null && Number(reps?.value) >= threshold;
        // best: 이번 등록 전의 최고 기록(없으면 null) — 넘지 못했을 때 안내에 쓴다.
        return { docId, updated, milestone, best: existing, duplicate };
    });
};

/**
 * 코치가 학생 대신 PR 입력 시 해당 학생 다음 접속 때 보여줄 축하 팝업 플래그 저장.
 */
export const setPRCelebrationPending = async (userName, payload) => {
    const name = (userName || '').trim();
    if (!name) return;
    await setDoc(doc(db, 'users', name), {
        prCelebrationPending: { ...payload, at: serverTimestamp() },
    }, { merge: true });
};

/**
 * 학생 접속 시 팝업 플래그를 읽고 동시에 지운다 (1회 소비).
 * @returns { exercise, kind } | null
 */
export const consumePRCelebration = async (userName) => {
    return safeRead(null, async () => {
        const name = (userName || '').trim();
        if (!name) return null;
        const ref = doc(db, 'users', name);
        const snap = await getDoc(ref);
        const p = snap.exists() ? snap.data()?.prCelebrationPending : null;
        if (p) await updateDoc(ref, { prCelebrationPending: null });
        return p || null;
    });
};

/**
 * PR 도큐먼트 삭제 (이력 포함 전체 제거)
 */
export const deletePersonalBest = async (docId) => {
    return safeWrite(async () => {
        if (!docId) throw new Error('docId가 필요합니다.');
        await firestoreDeleteDoc(doc(db, 'personalBests', docId));
        clearMonthlyPRCache();
        return { success: true };
    });
};

/**
 * PR best(최고기록) 직접 수정. history 배열은 그대로 두고 표시값과 메타만 갱신.
 * @param fields { intensity?, reps?, date?, note? }
 */
export const updatePersonalBest = async (docId, fields) => {
    return safeWrite(async () => {
        if (!docId) throw new Error('docId가 필요합니다.');
        const allowed = {};
        if (fields.intensity !== undefined) allowed.intensity = fields.intensity;
        if (fields.reps !== undefined) allowed.reps = fields.reps;
        if (fields.date !== undefined) allowed.date = fields.date;
        if (fields.note !== undefined) allowed.note = fields.note;
        if (Object.keys(allowed).length === 0) return { success: true };
        allowed.updatedAt = serverTimestamp();
        await updateDoc(doc(db, 'personalBests', docId), allowed);
        clearMonthlyPRCache();
        return { success: true };
    });
};

/**
 * 특정 학생의 PR 전체 (내 PR 탭, 그래프 PR 마커용)
 */
export const getPersonalBests = async (userName) => {
    return safeRead([], async () => {
        return queryDocs('personalBests', where('userName', '==', userName));
    });
};

/**
 * 전체 PR 컬렉션 (legacy/admin fallback only).
 * 일반 랭킹 화면에서는 운동별/학생별 범위 쿼리를 우선 사용해 Firestore reads를 줄인다.
 */
export const getAllPersonalBests = async () => {
    return safeRead([], async () => {
        return queryDocs('personalBests');
    });
};

/**
 * 특정 운동의 PR 목록 (종목별 랭킹 탭).
 */
export const getPersonalBestsByExercise = async (exercise) => {
    if (!exercise) return [];
    return safeRead([], async () => {
        return queryDocs('personalBests', where('exercise', '==', exercise));
    });
};

/**
 * 최근 N일 내 PR 갱신/추가된 학생 목록 (이달의 PR 갱신자)
 */
// 랭킹 진입 시 미리 받아 두고 탭 왕복·재진입엔 다시 묻지 않는다(60초). PR 쓰기 뒤엔 비운다.
// ponytail: 탭 하나만의 메모리 캐시, 다른 기기의 등록은 최대 60초 늦게 보인다.
let monthlyPRCache = null;
const clearMonthlyPRCache = () => { monthlyPRCache = null; };
export const getMonthlyPRUpdaters = async (daysAgo = 30) => {
    if (monthlyPRCache?.daysAgo === daysAgo && Date.now() - monthlyPRCache.at < 60_000) return monthlyPRCache.promise;
    const promise = safeRead([], async () => {
        const cutoff = new Date();
        cutoff.setDate(cutoff.getDate() - daysAgo);
        const cutoffTs = Timestamp.fromDate(cutoff);
        return queryDocs(
            'personalBests',
            where('updatedAt', '>=', cutoffTs),
            orderBy('updatedAt', 'desc')
        );
    });
    const entry = { daysAgo, at: Date.now(), promise };
    monthlyPRCache = entry;
    promise.catch(() => { if (monthlyPRCache === entry) monthlyPRCache = null; });
    return promise;
};

/**
 * 코치가 훈련일지에서 관리하는 공식 운동 종목 목록 (`exercises` 컬렉션, name 가나다 정렬)
 * PR 등록 폼의 운동명 드롭다운에 사용 — 일관된 종목명 강제용.
 */
export const getAllExerciseNames = async () => {
    return safeRead([], async () => {
        const docs = await queryDocs('exercises');
        const set = new Set();
        for (const d of docs) {
            const name = (d.name || '').trim();
            if (name) set.add(name);
        }
        return Array.from(set).sort((a, b) => a.localeCompare(b, 'ko'));
    });
};

/**
 * 그래프용: 특정 학생의 일상 훈련 기록 (시계열)
 * 모든 조회에 userName + date 조건을 유지한다. 입력 원문/trim과 대소문자 후보로
 * 이름 호환을 처리하며, 기록이 없거나 조회가 실패해도 전체 기록으로 확대하지 않는다.
 * @param sinceDate 'YYYY-MM-DD'
 */
const personalGraphInflight = new Map();

export const getRecordsByUserSince = async (userName, sinceDate) => {
    assertFirebase();
    const raw = String(userName || '');
    const trimmed = raw.trim();
    if (!trimmed) return [];
    if (!/^\d{4}-\d{2}-\d{2}$/.test(sinceDate || '')) throw new Error('훈련 기록 조회 시작일이 올바르지 않습니다.');
    const names = [...new Set([trimmed, raw].flatMap(name => [name, name.toLowerCase(), name.toUpperCase()]))];
    const key = JSON.stringify([names, sinceDate]);
    if (personalGraphInflight.has(key)) return personalGraphInflight.get(key);
    const request = (async () => {
        const readName = name => queryDocs('records', where('userName', '==', name), where('date', '>=', sinceDate));
        let records = await readName(trimmed);
        if (!records.length && names.length > 1) {
            records = dedupeDocsById((await Promise.all(names.filter(name => name !== trimmed).map(readName))).flat());
        }
        return records.filter(record => record.date && record.date >= sinceDate)
            .sort((a, b) => a.date.localeCompare(b.date));
    })().finally(() => {
        if (personalGraphInflight.get(key) === request) personalGraphInflight.delete(key);
    });
    personalGraphInflight.set(key, request);
    return request;
};

/**
 * 출석/운동량 랭킹: 지정한 달(기본 = 이번 달, 1일~말일) records에서 학생별 출석일·총 운동량 집계
 * @param yearMonth 'YYYY-MM' (생략 시 이번 달)
 */
const loadMonthlyRanking = createMonthlySummaryClient({
    getToken: () => auth.currentUser.getIdToken(),
    getSessionKey: () => auth?.currentUser?.uid || '',
    endpoint: `${(import.meta.env.VITE_FUNCTIONS_URL || 'https://strengthschool.netlify.app/.netlify/functions/sheets').replace(/\/sheets\/?$/, '')}/analytics/monthly`,
});
export const getAttendanceRanking = async (yearMonth, options = {}) => {
    const now = new Date();
    const month = yearMonth || `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
    const summary = await loadMonthlyRanking(month, options);
    // Do not hide network/auth failures as a successful, empty ranking.
    return summary.students.map(({ userName, trainingDays, volume }) => ({ userName, trainingDays, volume }));
};

/**
 * 학생 개인의 월별 출석일·총 운동량 추이 (최근 N개월, 기본 12개월)
 * 비어있는 달도 0으로 채워서 반환 → 그래프에서 끊김 없이 표시
 */
export const getMonthlyAttendanceHistory = async (userName, monthsBack = 12) => {
    const today = new Date();
    const startMonth = new Date(today.getFullYear(), today.getMonth() - (monthsBack - 1), 1);
    const startStr = `${startMonth.getFullYear()}-${String(startMonth.getMonth() + 1).padStart(2, '0')}-01`;
    const records = await getRecordsByUserSince(userName, startStr);
    const byMonth = new Map();
    // 빈 달도 미리 채워둠
    for (let i = 0; i < monthsBack; i++) {
        const d = new Date(today.getFullYear(), today.getMonth() - (monthsBack - 1) + i, 1);
        const ym = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
        byMonth.set(ym, { month: ym, dates: new Set(), volume: 0 });
    }
    for (const r of records) {
        if (!r.date) continue;
        const ym = r.date.slice(0, 7);
        if (!byMonth.has(ym)) continue; // 범위 밖 무시
        const entry = byMonth.get(ym);
        entry.dates.add(r.date);
        // sets가 배열이 아닌 손상된 record는 무시
        const sets = Array.isArray(r.sets) ? r.sets : [];
        for (const set of sets) {
            const intUnit = set?.intensity?.unit;
            const repUnit = set?.reps?.unit;
            if (intUnit === 'kg' && repUnit === '회') {
                entry.volume += numVal(set.intensity?.value) * numVal(set.reps?.value);
            }
        }
    }
    return Array.from(byMonth.values())
        .map(e => ({ month: e.month, trainingDays: e.dates.size, volume: Math.round(e.volume) }))
        .sort((a, b) => a.month.localeCompare(b.month));
};

// ============================================
// 티어(출석 등급) — 지난달 활동일 기반
// ============================================

// 지정 달(ym 'YYYY-MM')의 Firebase 활동 소스 수집. 본인 이름 + 그 달 날짜 범위로 경계해 읽는다.
const getMonthlyActivitySources = async (userName, ym, { strict = false } = {}) => {
    const load = async () => {
        const [y, m] = ym.split('-').map(Number);
        const monthStart = `${ym}-01`;
        const next = new Date(y, m, 1);
        const nextStart = `${next.getFullYear()}-${String(next.getMonth() + 1).padStart(2, '0')}-01`;
        const name = (userName || '').trim();
        // 본인분 + 그 달 범위로 경계해서 읽는다. 무경계(userName만)로 읽으면 재원 기간에
        // 비례해 read가 무한 증가 — 장기 수강생의 매월 첫 접속이 수백 read가 되던 원인.
        // (userName,date) 복합 인덱스는 훈련일지 달력이 상시 쓰는 조합이라 이미 존재.
        // 기존 호출만 실패 시 본인 전체 기록으로 폴백한다. 새 성장 화면(strict)은 오류로 전달한다.
        const inMonth = d => d && d >= monthStart && d < nextStart;
        // freeWorkoutAttendance는 (studentName,date) 복합 인덱스가 없어 범위 쿼리가 매번 실패하고
        // 폴백으로 재조회했다(헛왕복 1회). 기존 제약: 월 티어 갱신 때 본인 전체 자율운동 이력을
        // 한 번 읽고 아래에서 월을 거른다. 학생 이름 조건은 있으나 날짜 범위 조건은 없다.
        const [records, free] = await Promise.all([
            queryDocs('records', where('userName', '==', name), where('date', '>=', monthStart), where('date', '<', nextStart))
                .catch(error => { if (strict) throw error; return queryDocs('records', where('userName', '==', name)); }),
            queryDocs('freeWorkoutAttendance', where('studentName', '==', name)),
        ]);
        const recordDates = new Set(records.filter(r => inMonth(r.date)).map(r => r.date));
        const freeDates = new Set(free.filter(r => inMonth(r.date)).map(r => r.date).filter(Boolean));
        return { recordDates, freeDates };
    };
    // 확인을 유예하는 새 성장 화면은 조회 실패를 0점으로 저장하지 않는다.
    return strict ? load() : safeRead({ recordDates: new Set(), freeDates: new Set() }, load);
};

const growthRefreshInflight = new Map();
function runGrowthRefresh(kind, name, deferSeen, fallback, load) {
    const key = JSON.stringify([kind, name, deferSeen]);
    if (growthRefreshInflight.has(key)) return growthRefreshInflight.get(key);
    const request = (deferSeen
        ? Promise.resolve().then(() => { assertFirebase(); return load(); })
        : safeRead(fallback, load))
        .finally(() => { if (growthRefreshInflight.get(key) === request) growthRefreshInflight.delete(key); });
    growthRefreshInflight.set(key, request);
    return request;
}

function pendingTierResult(data, month) {
    const isNew = !data.prevTier;
    const direction = isNew ? 0 : compareTiers(data.prevTier, data.tier);
    return {
        changed: Boolean(data.tierIntroPending) && (isNew || direction !== 0),
        isNew, direction, tier: data.tier || null, prevTier: data.prevTier || null, month,
    };
}

// 새 달 첫 접속 시 지난달 활동으로 티어 재계산 → users/{이름}에 저장.
// deferSeen은 계산과 실제 확인을 분리한다. 기존 호출자는 종전처럼 조회 시 소비한다.
export const refreshStudentTier = async ({ userName, deferSeen = false }) => {
    const name = (userName || '').trim();
    const now = new Date();
    const ym = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
    return runGrowthRefresh(`tier:${ym}`, name, deferSeen, { changed: false, tier: null }, async () => {
        if (!name) {
            if (deferSeen) throw new Error('성장 정보를 확인할 수강생 이름이 필요합니다.');
            return { changed: false, tier: null };
        }
        const userRef = doc(db, 'users', name);
        const snap = await getDoc(userRef);
        if (!snap.exists()) {
            if (deferSeen) throw new Error('성장 정보를 불러올 사용자 정보를 찾지 못했습니다.');
            return { changed: false, tier: null };
        }
        const u = snap.data() || {};
        if (u.tierMonth === ym) {
            // 이번 달 등급은 이미 매겨짐(백필). 본인이 아직 안내를 못 받았으면 여기서 1회 팝업.
            // 백필이 저장해둔 prevTier로 승급/강등을 판정한다 — 무조건 인트로로 띄우면 승급 축하가 사라진다.
            if (u.tierIntroPending) {
                if (!deferSeen) await updateDoc(userRef, { tierIntroPending: false });
                return pendingTierResult(u, ym);
            }
            return { changed: false, tier: u.tier, month: ym };
        }

        const lm = new Date(now.getFullYear(), now.getMonth() - 1, 1);
        const lastYm = `${lm.getFullYear()}-${String(lm.getMonth() + 1).padStart(2, '0')}`;
        const src = await getMonthlyActivitySources(name, lastYm, { strict: deferSeen });
        const score = computeActiveScore(src);
        const tier = scoreToTier(score);
        if (deferSeen) {
            const result = await runTransaction(db, async transaction => {
                const latest = await transaction.get(userRef);
                if (!latest.exists()) throw new Error('성장 정보를 저장할 사용자 정보를 찾지 못했습니다.');
                const current = latest.data() || {};
                // 다른 탭/백필이 이미 이번 달을 저장하거나 확인했다면 다시 pending으로 만들지 않는다.
                if (/^\d{4}-\d{2}$/.test(current.tierMonth || '') && current.tierMonth >= ym) {
                    return pendingTierResult(current, current.tierMonth);
                }
                const prevTier = current.tier || null;
                const changed = !prevTier || compareTiers(prevTier, tier.key) !== 0;
                const patch = { tier: tier.key, tierMonth: ym, tierScore: score, prevTier, tierIntroPending: changed };
                transaction.update(userRef, { ...patch, tierUpdatedAt: serverTimestamp() });
                return { ...pendingTierResult(patch, ym), score };
            });
            if (usersMapsCache && result.tier) usersMapsCache.tierMap[name] = result.tier;
            return result;
        }
        const prevTier = u.tier || null;
        const isNew = !prevTier; // 첫 계산 → 등급 안내 팝업
        const direction = prevTier ? compareTiers(prevTier, tier.key) : 0;
        await setDoc(userRef, {
            tier: tier.key, tierMonth: ym, tierScore: score,
            prevTier, tierIntroPending: false, tierUpdatedAt: serverTimestamp(),
        }, { merge: true });
        // 캐시를 통째로 비우면 다음 getTierMap이 users 전체를 재스캔한다 → 해당 항목만 제자리 갱신
        if (usersMapsCache) usersMapsCache.tierMap[name] = tier.key;
        // 첫 진입(isNew)이면 무조건 팝업, 이후엔 승급/강등 시에만.
        return { changed: isNew || direction !== 0, isNew, direction, score, tier: tier.key, prevTier, month: ym };
    });
};

// 이름→티어/학년 맵(게시판 뱃지용). users 컬렉션 스캔 1회를 두 맵이 공유한다.
// 이전엔 getTierMap/getGradeMap이 같은 컬렉션을 각자 전체 스캔(+각자 캐시)해
// 대시보드 마운트마다 전체 유저 read가 2배로 나갔다. 5분 캐시 + in-flight dedup.
let usersMapsCache = null; // { tierMap, gradeMap, graduatedMap }
let usersMapsFetchedAt = 0;
let usersMapsInflight = null;
const getUsersMaps = async () => {
    const now = Date.now();
    if (usersMapsCache && now - usersMapsFetchedAt < HOLIDAY_CACHE_TTL_MS) return usersMapsCache;
    if (usersMapsInflight) return usersMapsInflight;
    usersMapsInflight = (async () => {
        const snap = await getDocs(collection(db, 'users'));
        const tierMap = {};
        const gradeMap = {};
        const graduatedMap = {};
        snap.forEach(d => {
            const data = d.data() || {};
            if (data.tier) tierMap[d.id] = data.tier;
            if (data.grade) gradeMap[d.id] = data.grade;
            if (data.graduated === true) graduatedMap[d.id] = true;
        });
        usersMapsCache = { tierMap, gradeMap, graduatedMap };
        usersMapsFetchedAt = Date.now();
        return usersMapsCache;
    })().finally(() => { usersMapsInflight = null; });
    return usersMapsInflight;
};

export const getTierMap = async () => {
    return safeRead({}, async () => (await getUsersMaps()).tierMap);
};

// 이름→true 명예 졸업 맵(게시판 졸업 칩용). 티어·학년과 같은 users 스캔 1회를 공유한다.
export const getGraduatedMap = async () => {
    return safeRead({}, async () => (await getUsersMaps()).graduatedMap || {});
};

// 코치 전용: 명예 졸업 표시/취소. users/{이름}에 graduated·graduatedAt만 merge.
// 계정 문서가 없으면(게시판 글을 쓸 수 없는 사람) 새로 만들지 않고 false를 돌려준다
// — 비밀번호 없는 빈 계정 문서가 생기면 로그인 판정이 꼬인다.
export const setStudentGraduated = async (name, graduated) => {
    return safeWrite(async () => {
        const userRef = doc(db, 'users', name);
        const snap = await getDoc(userRef);
        if (!snap.exists()) return false;
        await updateDoc(userRef, graduated
            ? { graduated: true, graduatedAt: serverTimestamp() }
            : { graduated: false, graduatedAt: null });
        // 캐시를 통째로 비우면 users 전체 재스캔 → 해당 항목만 제자리 갱신
        if (usersMapsCache) {
            const map = { ...(usersMapsCache.graduatedMap || {}) };
            if (graduated) map[name] = true; else delete map[name];
            usersMapsCache.graduatedMap = map;
        }
        return true;
    });
};

// 전원 티어 백필 — 코치 진입 시 호출되지만 studentMeta/tierBackfill 잠금으로 그 달 첫 1회만 실제로 돈다.
// 없으면 앱을 안 여는 학생(= 훈련일지만 쓰는 학생)의 뱃지가 지난달 값에 영구히 멈춘다.
// 옛 백필이 비쌌던 이유는 마운트마다 재실행된 것 — 여기선 월 1회, 컬렉션당 1회 범위 스캔이라
// 지난달 records(~1.5k) + freeWorkout + users 1회가 전부다.
export const backfillTiersForMonth = async () => {
    return safeRead(null, async () => {
        const now = new Date();
        const ym = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
        const lockRef = doc(db, 'studentMeta', 'tierBackfill');
        const lock = await getDoc(lockRef);
        if (lock.exists() && lock.data()?.month === ym) return null; // 이번 달 이미 실행됨
        // 스캔 전에 먼저 잠근다 — 코치 2명·탭 2개가 동시에 들어와도 같은 스캔을 두 번 돌지 않게.
        await setDoc(lockRef, { month: ym, updatedAt: serverTimestamp() }, { merge: true });

        const lm = new Date(now.getFullYear(), now.getMonth() - 1, 1);
        const monthStart = `${lm.getFullYear()}-${String(lm.getMonth() + 1).padStart(2, '0')}-01`;
        const nextStart = `${ym}-01`;
        // 학생별 개별 쿼리(62회)가 아니라 컬렉션당 1회 스캔 → 이름별 날짜 집합으로 그룹핑
        const [records, free] = await Promise.all([
            queryDocs('records', where('date', '>=', monthStart), where('date', '<', nextStart)),
            queryDocs('freeWorkoutAttendance'),
        ]);
        const daysByName = new Map();
        const add = (rawName, date) => {
            const name = (rawName || '').trim();
            if (!name || !date || date < monthStart || date >= nextStart) return;
            if (!daysByName.has(name)) daysByName.set(name, new Set());
            daysByName.get(name).add(date);
        };
        for (const r of records) add(r.userName, r.date);
        for (const r of free) add(r.studentName, r.date);

        const snap = await getDocs(collection(db, 'users'));
        const batch = writeBatch(db);
        let updated = 0;
        snap.forEach(d => {
            const u = d.data() || {};
            if (u.isCoach || u.tierMonth === ym) return; // 코치·본인 접속으로 이미 계산된 학생은 건너뜀
            const score = computeActiveScore({ recordDates: daysByName.get(d.id) });
            const tier = scoreToTier(score);
            batch.update(d.ref, {
                tier: tier.key, tierMonth: ym, tierScore: score, prevTier: u.tier || null,
                // 본인이 다음에 접속할 때 refreshStudentTier가 인트로/승급 팝업을 띄우도록 표시
                tierIntroPending: true, tierUpdatedAt: serverTimestamp(),
            });
            if (usersMapsCache) usersMapsCache.tierMap[d.id] = tier.key;
            updated++;
        });
        if (updated) await batch.commit();
        return { month: ym, updated };
    });
};

// 수강생 주횟수(C열)를 훈련일지 도장 모달이 읽도록 단일 문서에 발행.
// ponytail: 이름→주횟수 맵 1문서. 코치 진입 시 통째로 덮어써 삭제된 학생은 자동 제거.
// 같은 이름 중복 등록(미리 등록)은 마지막 행 값 사용 — 주횟수는 보통 동일.
export const syncStudentFrequencies = async (students) => {
    return safeRead(null, async () => {
        if (!Array.isArray(students) || students.length === 0) return null;
        const map = {};
        for (const s of students) {
            const nm = (s['이름'] || '').trim();
            if (!nm) continue;
            const f = parseInt(s['주횟수'], 10);
            if (f) map[nm] = f;
        }
        await setDoc(doc(db, 'studentMeta', 'frequencies'), { map, updatedAt: serverTimestamp() });
        return map;
    });
};

// 오늘 교시별 '실제 출석 명단'을 발행 — 코치 시간표가 화면에 그리는 그 명단 그대로.
// 보강으로 오는 사람 포함, 홀딩·결석·합의결석·보강이동(다른 슬롯으로 감)·시작 전은 제외.
// 훈련일지(별도 SPA)는 홀딩/보강 판정 로직을 갖고 있지 않으므로 이 문서를 그대로 읽는다.
// ponytail: 같은 내용이면 쓰지 않는다 — 시간표는 자주 리렌더되고 write는 비용이다.
// 날짜별로 남긴다(studentMeta/roster-YYYY-MM-DD) — 지난 수업 명단도 정확해야 하므로.
// studentMeta 컬렉션을 쓰는 이유: 이미 규칙에 열려 있어 새 컬렉션 규칙 배포가 필요 없다.
const lastRosterPayload = {}; // 날짜별 마지막 발행 내용 — 같으면 write 생략
export const publishRoster = async (date, map) => {
    const payload = JSON.stringify(map);
    if (lastRosterPayload[date] === payload) return null;
    return safeRead(null, async () => {
        await setDoc(doc(db, 'studentMeta', `roster-${date}`), { date, map, updatedAt: serverTimestamp() });
        lastRosterPayload[date] = payload;
        return map;
    });
};

// 이름 → 마지막 수업 {date:'YYYY-MM-DD', period}. 훈련일지가 선택 버튼에 '마지막' 칩을 띄우는 유일한 경로
// (종료날짜는 시트 H열에만 있어 훈련일지가 모른다). frequencies/schedules와 같은 단일 문서 패턴.
let lastClassesPayload = null; // 같은 내용이면 write 생략 — 시간표는 자주 리렌더된다
export const publishLastClasses = async (map) => {
    const payload = JSON.stringify(map);
    if (lastClassesPayload === payload || !map || Object.keys(map).length === 0) return null;
    return safeRead(null, async () => {
        await setDoc(doc(db, 'studentMeta', 'lastClasses'), { map, updatedAt: serverTimestamp() });
        lastClassesPayload = payload;
        return map;
    });
};

// 재등록 지연(종료일 지났는데 다음 등록 없음) 이름 목록 — 훈련일지 이름칩 '재등록X' 표기용.
// ⚠️ unpaid와 같은 이유로 coachNotes에 쓴다: studentMeta는 signedIn이면 누구나 읽어
//    수강생끼리 남의 재등록 여부가 보인다. coachNotes/{docId}는 isCoach()만 허용.
// 빈 배열도 발행해야 재등록하면 칩이 사라진다 — 호출부가 '명단 로드 전'만 걸러 준다.
let reregXPayload = null;
export const publishReregX = async (names) => {
    const payload = JSON.stringify(names);
    if (reregXPayload === payload || !Array.isArray(names)) return null;
    return safeRead(null, async () => {
        await setDoc(doc(db, 'coachNotes', 'reregX'), { names, updatedAt: serverTimestamp() });
        reregXPayload = payload;
        return names;
    });
};

// 이름 → 시트 D열 수업 일정('월1수1') 맵을 발행. 훈련일지(별도 SPA)는 시트를 모르므로
// 이 문서가 '지금 수업에 오는 사람' 명단을 계산하는 유일한 경로다. frequencies와 같은 패턴.
// 같은 이름의 행이 여럿(미리 등록)이면 오늘이 수강 기간에 든 행을 우선한다.
export const syncStudentSchedules = async (students) => {
    return safeRead(null, async () => {
        if (!Array.isArray(students) || students.length === 0) return null;
        const today = new Date();
        const todayYY = `${String(today.getFullYear()).slice(2)}${String(today.getMonth() + 1).padStart(2, '0')}${String(today.getDate()).padStart(2, '0')}`;
        const inPeriod = (s) => {
            const start = (s['시작날짜'] || '').trim();
            const end = (s['종료날짜'] || '').trim();
            if (!start || !end) return false;
            return start <= todayYY && todayYY <= end;
        };

        const map = {};
        const active = new Set();
        for (const s of students) {
            const nm = (s['이름'] || '').trim();
            const sch = (s['요일 및 시간'] || '').trim();
            if (!nm || !sch) continue;
            // 수강 기간에 든 행이 한 번 잡히면 다른 행으로 덮어쓰지 않는다
            if (active.has(nm)) continue;
            map[nm] = sch;
            if (inPeriod(s)) active.add(nm);
        }
        await setDoc(doc(db, 'studentMeta', 'schedules'), { map, updatedAt: serverTimestamp() });
        return map;
    });
};

// 미결제(K열=X) 수강생 이름 목록 발행 — 훈련일지 코치 화면 이름칩 '미결제' 표기용.
// ⚠️ studentMeta가 아니라 coachNotes에 쓴다: studentMeta는 규칙상 signedIn이면 누구나 읽을 수
//    있어 수강생끼리 결제 상태가 노출된다. coachNotes/{docId}는 isCoach()만 허용.
let unpaidPayload = null; // 같은 내용이면 write 생략
export const syncUnpaidStudents = async (students) => {
    return safeRead(null, async () => {
        if (!Array.isArray(students) || students.length === 0) return null;
        const names = [...getUnpaidStudentNames(students)].sort(); // Set → 정렬 배열(내용 비교용)
        const payload = JSON.stringify(names);
        if (unpaidPayload === payload) return names;
        await setDoc(doc(db, 'coachNotes', 'unpaid'), { names, updatedAt: serverTimestamp() });
        unpaidPayload = payload;
        return names;
    });
};

// ============================================
// 학년(누적 훈련량 경험치) — 티어 패턴 미러
// ============================================

// 이번 세션(페이지 로드) 동안 XP를 이미 계산한 학생 캐시 — 대시보드 반복 진입 시 records 재조회 방지.
// 새로 접속하면 모듈이 새로 로드돼 캐시가 비므로 XP는 접속마다 최신 계산된다.
const xpSessionCache = new Map(); // name -> { xp, grade }

// 본인 records 전량 재계산 → users/{이름}에 xp/grade 저장. (본인 데이터로 경계됨, 폭증 아님)
export const refreshStudentXP = async ({ userName, gender, deferSeen = false }) => {
    const name = (userName || '').trim();
    const now = new Date();
    const month = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
    return runGrowthRefresh(`xp:${month}:${gender || ''}`, name, deferSeen, { xp: 0, grade: null, isNew: false, promoted: false, fromGrade: null }, async () => {
        if (!name) {
            if (deferSeen) throw new Error('성장 정보를 확인할 수강생 이름이 필요합니다.');
            return { xp: 0, grade: null, isNew: false, promoted: false, fromGrade: null };
        }
        // 이번 세션서 이미 계산했으면 저장값만 반환 — user doc·records 재조회·재팝업 없음.
        // 단, 늦게 도착한 확실한 성별로 계수가 바뀌면(예: 시트 로드 후 '여') 재계산해 오염된 값을 치유한다.
        // 유예 모드는 다른 화면/기기의 확인 결과까지 본인 문서에서 다시 읽는다.
        // 미확인 이벤트를 캐시에서 지우거나 이미 확인한 이벤트를 재생하지 않는다.
        if (!deferSeen && xpSessionCache.has(name)) {
            const c = xpSessionCache.get(name);
            if (resolveCoef(gender, c.coef) === c.coef) {
                return { xp: c.xp, grade: c.grade, isNew: false, promoted: false, fromGrade: null };
            }
        }
        const userRef = doc(db, 'users', name);
        const snap = await getDoc(userRef);
        if (!snap.exists()) {
            if (deferSeen) throw new Error('성장 정보를 불러올 사용자 정보를 찾지 못했습니다.');
            return { xp: 0, grade: null, isNew: false, promoted: false, fromGrade: null };
        }
        const u = snap.data() || {};
        // 성별 미도착(시트 로딩 지연) 시 1로 리셋하지 말고 저장된 xpCoef를 유지 → 학년 하락/깜빡임 방지.
        const coef = resolveCoef(gender, u.xpCoef);
        // 카운터 방식: xpVolume(원시 누적) 하나가 진실. 훈련일지가 기록 저장 시 증분한다.
        // 없으면(기존/최초 학생) 본인 기록으로 1회 시딩 — 전체 컬렉션 스캔 아님(본인분만).
        let xpVolume = typeof u.xpVolume === 'number' ? u.xpVolume : null;
        if (xpVolume == null) {
            const records = await queryDocs('records', where('userName', '==', name));
            let vol = 0; for (const r of records) vol += recordVolume(r);
            xpVolume = vol;
        }
        if (deferSeen) {
            const result = await runTransaction(db, async transaction => {
                const latest = await transaction.get(userRef);
                if (!latest.exists()) throw new Error('성장 정보를 저장할 사용자 정보를 찾지 못했습니다.');
                const current = latest.data() || {};
                // 훈련일지의 증분/확인이 먼저 끝났다면 가장 최근 카운터와 확인값을 보존한다.
                const currentVolume = typeof current.xpVolume === 'number' ? current.xpVolume : xpVolume;
                const currentCoef = resolveCoef(gender, current.xpCoef);
                const xp = Math.round(currentVolume * currentCoef);
                const grade = xpToGrade(xp).key;
                const prevSeen = current.gradeSeen || null;
                const promoted = Boolean(prevSeen) && gradeRank(prevSeen) >= 0 && gradeRank(grade) > gradeRank(prevSeen);
                const patch = { xp, xpVolume: currentVolume, xpCoef: currentCoef, grade };
                if (Object.entries(patch).some(([key, value]) => current[key] !== value)) {
                    transaction.update(userRef, { ...patch, gradeUpdatedAt: serverTimestamp() });
                }
                return { xp, grade, isNew: !prevSeen, promoted, fromGrade: promoted ? prevSeen : null };
            });
            if (usersMapsCache) usersMapsCache.gradeMap[name] = result.grade;
            xpSessionCache.delete(name);
            return result;
        }
        const xp = Math.round(xpVolume * coef);
        const grade = xpToGrade(xp).key;
        // gradeSeen = 학생이 팝업으로 확인한 학년. 한번도 없으면 첫 안내 대상(전원 1회 인트로).
        const prevSeen = u.gradeSeen || null;
        const firstTime = !prevSeen;
        const seenRank = prevSeen ? gradeRank(prevSeen) : -1;
        const newRank = gradeRank(grade);
        // 첫 안내는 인트로만(승급 아님). 이후 gradeSeen 대비 오르면 승급 축하.
        const promoted = !firstTime && seenRank >= 0 && newRank > seenRank;
        // gradeSeen은 최고 학년으로만 전진(강등돼도 내려가지 않음).
        const gradeSeen = seenRank > newRank ? prevSeen : grade;
        await setDoc(userRef, {
            xp, xpVolume, xpCoef: coef, grade, gradeSeen, gradeUpdatedAt: serverTimestamp(),
        }, { merge: true });
        // 매 실행마다 캐시 전체 무효화 → 다음 getGradeMap이 users 전체 재스캔하던 문제. 제자리 갱신으로 대체.
        if (usersMapsCache) usersMapsCache.gradeMap[name] = grade;
        xpSessionCache.set(name, { xp, grade, coef });
        return { xp, grade, isNew: firstTime, promoted, fromGrade: promoted ? prevSeen : null };
    });
};

// 이름→학년키 맵(게시판 뱃지용). getTierMap과 같은 users 스캔 1회를 공유.
export const getGradeMap = async () => {
    return safeRead({}, async () => (await getUsersMaps()).gradeMap);
};

// (제거됨) backfillGradesForStudents — 코치 진입 시 전체 records 스캔으로 전원 XP를 재계산하던
// 함수. 월초 읽기 폭증(1.5만+)의 주범이라 삭제. 이제 XP는 훈련일지 저장 시 users.xpVolume에
// 증분되고, 학년은 그 값에서 파생된다(refreshStudentXP는 본인 문서만 읽음). 게시판은 getGradeMap(저장값)만.

// 이번 달 월간 도장 작업을 했는지 (문서 1개라도 있으면 완료로 간주)
export async function isMonthlyStampDone(monthStr) {
    const q = query(
        collection(db, 'monthlyStamps'),
        where('month', '==', monthStr),
        queryLimit(1)
    );
    const snap = await getDocs(q);
    return !snap.empty;
}

/**
 * users/{name} 계정 문서가 없으면 만든다 (있으면 손대지 않음).
 * 앱이 생기기 전부터 다니던 수강생을 '재등록'으로 넣으면 시트에만 행이 생기고
 * 계정이 없어 로그인이 "등록되지 않은 계정"으로 막힌다.
 * @returns {boolean} 이번 호출로 새로 만들었으면 true
 */
export const ensureUserAccount = async (userName) => {
    const name = (userName || '').trim();
    if (!name) return false;
    const ref = doc(db, 'users', name);
    if ((await getDoc(ref)).exists()) return false;
    await setDoc(ref, { isCoach: false, createdAt: serverTimestamp() });
    return true;
};

// 계약변경 계산은 조회 실패를 빈 홀딩/보강으로 처리하지 않는다.
export const getContractChangeDependencies = async (studentName) => {
    assertFirebase();
    const [holdings, makeups, holidays, disabled] = await Promise.all([
        queryDocs('holdingRequests', where('studentName', '==', studentName)),
        queryDocs('makeupRequests', where('studentName', '==', studentName)),
        queryDocs('holidays'), getDisabledClasses({ strict: true }),
    ]);
    return { holdings: holdings.filter(h => h.status !== 'cancelled'), makeups: makeups.filter(m => ['active', 'completed'].includes(m.status)), holidays, disabled };
};
