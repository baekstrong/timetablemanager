import { auth } from '../config/firebase';
import { registrationReceivedText, coachNewRegistrationText, makeupSeatText } from '../utils/smsTexts';
/**
 * Solapi 문자 발송 서비스
 * 신규 수강 접수/승인/입학반 알림 문자 발송
 */

// SMS Netlify Function URL
const getSmsBaseUrl = () => {
  const functionsUrl = import.meta.env.VITE_FUNCTIONS_URL;
  if (functionsUrl) {
    // VITE_FUNCTIONS_URL이 sheets 함수 경로를 포함하면 sms로 교체
    // 예: https://xxx.netlify.app/.netlify/functions/sheets → .../functions/sms
    // 예: http://localhost:5001 → http://localhost:5001/sms
    const base = functionsUrl.replace(/\/sheets\/?$/, '');
    return `${base}/sms`;
  }
  if (import.meta.env.PROD) {
    return '/.netlify/functions/sms';
  }
  return 'http://localhost:5001/sms';
};

// 로그인한 사람의 증표. 자유 문구 발송(/send, /send-batch)은 서버가 코치만 허용한다(2026-11-04).
const authHeaders = async () => {
  const token = auth?.currentUser ? await auth.currentUser.getIdToken().catch(() => null) : null;
  return token ? { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` } : { 'Content-Type': 'application/json' };
};

// SMS 설정 캐시
let smsSettingsCache = null;
let smsSettingsCacheTime = 0;
const CACHE_TTL = 5 * 60 * 1000; // 5분

/**
 * SMS 설정 정보 조회 (코치 전화번호, 스마트스토어 링크, 준비물 안내 등)
 */
export const getSmsSettings = async () => {
  const now = Date.now();
  if (smsSettingsCache && (now - smsSettingsCacheTime) < CACHE_TTL) {
    return smsSettingsCache;
  }

  try {
    const baseUrl = getSmsBaseUrl();
    const response = await fetch(`${baseUrl}/settings`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({})
    });

    const data = await response.json();
    if (data.success && data.settings) {
      smsSettingsCache = data.settings;
      smsSettingsCacheTime = now;
      return data.settings;
    }
    return null;
  } catch (error) {
    console.error('SMS 설정 조회 실패:', error.message);
    return null;
  }
};

/**
 * SMS 단일 발송 (내부 API 호출)
 */
const sendSMS = async (to, text, scheduledDate = null) => {
  const baseUrl = getSmsBaseUrl();
  const url = `${baseUrl}/send`;

  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: await authHeaders(),
      body: JSON.stringify({ to, text, scheduledDate })
    });

    if (!response.ok) {
      let errorMsg = `SMS API 응답 오류 (HTTP ${response.status})`;
      try {
        const errorData = await response.json();
        errorMsg = errorData.error || errorMsg;
      } catch {}
      throw new Error(errorMsg);
    }

    const data = await response.json();
    if (!data.success) {
      throw new Error(data.error || 'SMS 발송 실패');
    }
    return data;
  } catch (error) {
    if (error.name === 'TypeError' && error.message.includes('fetch')) {
      console.error(`SMS 서버 연결 실패 (${url}):`, error.message);
      throw new Error(`SMS 서버에 연결할 수 없습니다. Functions URL을 확인해주세요: ${url}`);
    }
    console.error('SMS 발송 실패:', error.message);
    throw error;
  }
};

/**
 * 예약 SMS 취소 (groupId 기반)
 */
export const cancelScheduledSMS = async (groupId) => {
  if (!groupId) return false;
  try {
    const baseUrl = getSmsBaseUrl();
    if (!auth?.currentUser) throw new Error('로그인이 필요합니다.');
    const idToken = await auth.currentUser.getIdToken();
    const response = await fetch(`${baseUrl}/cancel-scheduled`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ groupId, idToken })
    });
    const data = await response.json();
    if (data.success) {
      console.log('예약 SMS 취소 성공:', groupId);
      return true;
    }
    console.warn('예약 SMS 취소 실패:', data.error);
    return false;
  } catch (error) {
    console.error('예약 SMS 취소 오류:', error.message);
    return false;
  }
};

/**
 * 예약 문자 그룹들의 실제 발송 결과 조회 (코치 전용)
 * @returns {Promise<Object<string, object>>} groupId → Solapi 그룹 요약
 */
export const getSmsGroupStatuses = async (groupIds) => {
  const ids = [...new Set((groupIds || []).filter(Boolean))].slice(0, 50);
  if (ids.length === 0) return {};
  const baseUrl = getSmsBaseUrl();
  if (!auth?.currentUser) throw new Error('로그인이 필요합니다.');
  const idToken = await auth.currentUser.getIdToken();
  const response = await fetch(`${baseUrl}/group-status`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${idToken}` },
    body: JSON.stringify({ groupIds: ids })
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || !data.success) throw new Error(data.error || `발송 결과 조회 실패 (${response.status})`);
  return data.groups || {};
};

/**
 * SMS 일괄 발송 (내부 API 호출)
 */
const sendBatchSMS = async (messages) => {
  try {
    const baseUrl = getSmsBaseUrl();
    const response = await fetch(`${baseUrl}/send-batch`, {
      method: 'POST',
      headers: await authHeaders(),
      body: JSON.stringify({ messages })
    });

    const data = await response.json();
    return data;
  } catch (error) {
    console.warn('SMS 일괄 발송 실패:', error.message);
    throw error;
  }
};

/**
 * KST 날짜 포맷 (Solapi 예약 발송용)
 * ⚠ 반드시 +09:00 오프셋을 명시해야 한다 — 시간대 없는 "YYYY-MM-DD HH:mm:ss"는
 * Solapi가 UTC로 해석해 9시간 늦게(오전 9시 예약 → 오후 6시) 발송되는 버그가 있었음.
 * @param {Date} date - 로컬(KST) 기준 Date
 * @returns {string} "YYYY-MM-DDTHH:mm:ss+09:00" (ISO 8601)
 */
const formatScheduleDate = (date) => {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  const hours = String(date.getHours()).padStart(2, '0');
  const minutes = String(date.getMinutes()).padStart(2, '0');
  const seconds = String(date.getSeconds()).padStart(2, '0');
  return `${year}-${month}-${day}T${hours}:${minutes}:${seconds}+09:00`;
};

// ============================================
// 수강생 안내문자 1: 신규 수강 접수 직후
// ============================================
/**
 * 수강생에게 접수 확인 문자 발송
 * "신규 수강 신청 내역이 코치에게 전달되었습니다. 수강이 승인되면 연락 드리겠습니다"
 */
export const sendStudentRegistrationSMS = async (studentPhone, studentName, isWaitlist = false) => {
  const text = registrationReceivedText(studentName, isWaitlist);

  try {
    await sendSMS(studentPhone, text);
    console.log('수강생 안내문자 1 발송 완료:', studentName);
    return true;
  } catch (error) {
    console.error('수강생 안내문자 1 발송 실패:', studentName, '-', error.message);
    return false;
  }
};

// ============================================
// 코치 안내문자 1: 신규 수강 접수 알림
// ============================================
/**
 * 코치에게 신규 접수 알림 문자 발송
 * "신규 수강 신청이 접수되었습니다"
 */
export const sendCoachNewRegistrationSMS = async (studentName, details, studentPhone, isWaitlist = false) => {
  const settings = await getSmsSettings();
  if (!settings) {
    console.error('SMS 설정을 가져올 수 없습니다. 서버 연결 상태를 확인해주세요.');
    return false;
  }
  if (!settings.isConfigured) {
    console.error('SMS 서비스가 설정되지 않았습니다. Netlify 환경변수(SOLAPI_API_KEY, SOLAPI_API_SECRET, SOLAPI_SENDER_PHONE)를 확인해주세요.');
    return false;
  }
  if (!settings.coachPhone) {
    console.error('코치 전화번호(COACH_PHONE)가 설정되지 않아 문자를 발송할 수 없습니다.');
    return false;
  }

  const text = coachNewRegistrationText({ ...details, name: studentName, phone: studentPhone, isWaitlist });

  try {
    await sendSMS(settings.coachPhone, text);
    console.log('코치 안내문자 1 발송 완료');
    return true;
  } catch (error) {
    console.error('코치 안내문자 1 발송 실패:', error.message);
    return false;
  }
};

// ============================================
// 수강생 안내문자 2: 신규 수강 승인 직후
// ============================================
// 등록 기간 표기: 'YYYY-MM-DD' 또는 시트의 'YYMMDD' → '2026.11.17(화)'. 못 읽으면 ''
export const formatRegistrationDate = (value) => {
  const str = String(value || '').trim();
  let m = str.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) {
    const yy = str.match(/^(\d{2})(\d{2})(\d{2})$/);
    if (yy) m = [str, `20${yy[1]}`, yy[2], yy[3]];
  }
  if (!m) return '';
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  if (isNaN(d.getTime()) || d.getMonth() !== Number(m[2]) - 1) return '';
  const dayNames = ['일', '월', '화', '수', '목', '금', '토'];
  return `${m[1]}.${m[2]}.${m[3]}(${dayNames[d.getDay()]})`;
};

/**
 * 승인 문자 본문 (순수 함수 — 테스트용 분리)
 * details: { paymentMethod, weeklyFrequency, scheduleString, entranceDate, entranceClassDate, startDate, endDate }
 */
export const buildStudentApprovalText = (studentName, details, settings) => {
  // 입학반 날짜/시간 포맷
  let entranceDateTimeStr = '';
  let entranceTimeRange = '';
  try {
    if (details.entranceDate) {
      const d = new Date(details.entranceDate + 'T00:00:00');
      if (!isNaN(d.getTime())) {
        const dayNames = ['일', '월', '화', '수', '목', '금', '토'];
        const month = d.getMonth() + 1;
        const day = d.getDate();
        const dayOfWeek = dayNames[d.getDay()];
        // entranceClassDate에서 시간 범위 추출
        const timeRangeMatch = (details.entranceClassDate || '').match(/(\d{1,2}:\d{2})\s*~\s*(\d{1,2}:\d{2})/);
        if (timeRangeMatch) {
          entranceTimeRange = `${timeRangeMatch[1]} ~ ${timeRangeMatch[2]}`;
          entranceDateTimeStr = `${month}월 ${day}일(${dayOfWeek}) ${entranceTimeRange}`;
        } else {
          const timeMatch = (details.entranceClassDate || '').match(/(\d{1,2}:\d{2})/);
          const timeStr = timeMatch ? ` ${timeMatch[1]}` : '';
          entranceDateTimeStr = `${month}월 ${day}일(${dayOfWeek})${timeStr}`;
        }
      }
    }
  } catch (e) { /* 파싱 실패 시 생략 */ }

  // 시간표 문자열 (예: "화2목2")
  const scheduleStr = details.scheduleString || '';

  let text = `[근력학교] ${studentName}님, 신규 수강이 승인되었습니다.`;

  // 입학반 정보 + 정규 수업 시작 안내
  if (entranceDateTimeStr) {
    text += `\n\n입학반: ${entranceDateTimeStr}`;
    text += `\n입학반 수강 후 다음 주부터 정규 수업이 시작됩니다.`;
  }

  // 등록 시간·기간 (기간은 시트 G/H에 쓰는 시작·종료일. 입학반 미정이면 없음 → 줄 생략)
  const startStr = formatRegistrationDate(details.startDate);
  const endStr = formatRegistrationDate(details.endDate);
  if (scheduleStr || (startStr && endStr)) text += `\n`;
  if (scheduleStr) {
    text += `\n등록 시간: ${scheduleStr} (주${details.weeklyFrequency}회)`;
  }
  if (startStr && endStr) {
    text += `\n등록 기간: ${startStr} ~ ${endStr}`;
  }

  // 결제 안내
  if (details.paymentMethod === 'naver' && settings?.naverStoreLinks) {
    const link = settings.naverStoreLinks[details.weeklyFrequency];
    if (link) {
      text += `\n\n아래 네이버 스마트스토어 링크를 통해서 결제해주세요.`;
      text += `\n\n네이버 결제 링크(주${details.weeklyFrequency}회):\n${link}`;
    }
  } else {
    if (entranceDateTimeStr) {
      text += `\n\n입학반날 방문하셔서 결제해주세요!`;
    } else {
      text += `\n\n입학반 날 방문하셔서 결제해주세요!`;
    }
  }

  // 교시 안내
  text += `\n\n[교시 안내]`;
  text += `\n1교시 10:00 ~ 11:30`;
  text += `\n2교시 12:00 ~ 13:30`;
  text += `\n4교시 18:00 ~ 19:30`;
  text += `\n5교시 19:50 ~ 21:20`;
  text += `\n6교시 21:40 ~ 23:10`;

  return text;
};

/**
 * 수강생에게 승인 확인 문자 발송
 * "신규 수강이 승인되었습니다." + 입학반·등록 시간/기간 + 네이버 결제 링크
 */
export const sendStudentApprovalSMS = async (studentPhone, studentName, details) => {
  const settings = await getSmsSettings();
  const text = buildStudentApprovalText(studentName, details, settings);

  try {
    await sendSMS(studentPhone, text);
    console.log('수강생 안내문자 2 발송 완료:', studentName);
    return true;
  } catch (error) {
    console.error('수강생 안내문자 2 발송 실패:', error.message);
    return false;
  }
};

// ============================================
// 수강생 안내문자 3: 입학반 일정 3일 전
// ============================================
/**
 * 수강생에게 입학반 3일 전 리마인더 발송
 * "입학반 수강 3일 전입니다." + 준비물 안내
 *
 * 승인 시점에 Solapi 예약 발송 기능으로 스케줄링합니다.
 * - 입학반이 3일 이상 남은 경우: 3일 전 오전 9시에 예약 발송
 * - 입학반이 1~3일 남은 경우: 즉시 발송
 * - 입학반이 이미 지난 경우: 발송하지 않음
 */
export const scheduleEntranceReminderSMS = async (studentPhone, studentName, details, customReminderAt = null) => {
  // 날짜/시간 포맷: "2026-02-28" → "2월 28일(토)", 시간은 entranceClassDate에서 추출
  let dateTimeStr = details.entranceClassDate || '';
  try {
    const d = new Date(details.entranceDate + 'T00:00:00');
    if (!isNaN(d.getTime())) {
      const dayNames = ['일', '월', '화', '수', '목', '금', '토'];
      const month = d.getMonth() + 1;
      const day = d.getDate();
      const dayOfWeek = dayNames[d.getDay()];
      // entranceClassDate에서 시간 부분 추출 → "오전 10시 ~ 오후 1시" 형태로 변환
      const timeMatch = dateTimeStr.match(/(\d{1,2})(?::(\d{2}))?\s*~\s*(\d{1,2})(?::(\d{2}))?/);
      let timeStr = '';
      if (timeMatch) {
        const startH = parseInt(timeMatch[1]);
        const startM = parseInt(timeMatch[2] || '0');
        const endH = parseInt(timeMatch[3]);
        const endM = parseInt(timeMatch[4] || '0');
        const fmt = (h, m) => {
          const period = h < 12 ? '오전' : '오후';
          const displayH = h === 0 ? 12 : (h > 12 ? h - 12 : h);
          const minPart = m > 0 ? ` ${m}분` : '';
          return `${period} ${displayH}시${minPart}`;
        };
        timeStr = ` ${fmt(startH, startM)} ~ ${fmt(endH, endM)}`;
      }
      dateTimeStr = `${month}월 ${day}일(${dayOfWeek})${timeStr}`;
    }
  } catch (e) { /* 파싱 실패 시 원본 사용 */ }

  let text = `⭐️근력학교 입학반 안내⭐️\n\n안녕하세요 근력학교입니다!\n\n<${dateTimeStr}> 입학반 예정입니다.\n\n준비물은 물 드실 텀블러만 챙겨오시면 되구요.\n옷, 수건 제공해드리니 가져오시지 않아도 됩니다.\n참고로, 수업은 맨발로 진행되니, 신발도 필요없습니다!\n\n이날 늦지 않게 와주시면 감사하겠습니다!`;

  const now = new Date();
  const entranceDate = new Date(details.entranceDate + 'T00:00:00');

  if (isNaN(entranceDate.getTime())) {
    console.error('입학반 날짜 파싱 실패:', details.entranceDate);
    return false;
  }

  // 예약 시각: 커스텀 지정 있으면 그 시각, 없으면 입학반 3일 전 오전 9시
  let reminderDate;
  if (customReminderAt) {
    reminderDate = new Date(customReminderAt);
    if (isNaN(reminderDate.getTime())) {
      console.error('커스텀 예약 시각 파싱 실패:', customReminderAt);
      return false;
    }
  } else {
    reminderDate = new Date(entranceDate);
    reminderDate.setDate(reminderDate.getDate() - 3);
    reminderDate.setHours(9, 0, 0, 0);
  }

  if (reminderDate > now) {
    // 3일 이상 남음 → 예약 발송
    const scheduledDate = formatScheduleDate(reminderDate);
    console.log('📅 리마인더 예약 발송 시도:', { studentName, scheduledDate, entranceDate: details.entranceDate, now: now.toISOString(), reminderDate: reminderDate.toISOString() });
    try {
      const result = await sendSMS(studentPhone, text, scheduledDate);
      console.log('수강생 안내문자 3 예약 완료:', studentName, scheduledDate, '| 서버 응답:', result);
      // groupId(예약 취소용) + scheduledAt(상황판 예약 시각 표시용) 반환
      // 예약 발송은 /messages/v4/send-many/detail → 응답이 groupInfo로 감싸짐,
      // 즉시 발송은 /messages/v4/send → 최상위 groupId. 둘 다 대응.
      const groupId = result?.result?.groupId || result?.result?.groupInfo?.groupId || result?.result?.groupInfo?._id || null;
      return { sent: true, groupId, scheduledAt: scheduledDate };
    } catch (error) {
      console.error('수강생 안내문자 3 예약 실패:', error.message);
      return false;
    }
  } else if (entranceDate > now) {
    // 입학반이 아직 안 지났지만 3일 이내 → 즉시 발송
    try {
      await sendSMS(studentPhone, text);
      console.log('수강생 안내문자 3 즉시 발송:', studentName);
      return true;
    } catch (error) {
      console.error('수강생 안내문자 3 발송 실패:', error.message);
      return false;
    }
  } else {
    // 입학반이 이미 지남 → 발송하지 않음
    console.log('입학반이 이미 지나 문자를 발송하지 않습니다:', studentName);
    return false;
  }
};

// ============================================
// 신규 접수 시 일괄 발송 (수강생 SMS 1 + 코치 SMS 1)
// ============================================
/**
 * 신규 수강 접수 시 수강생/코치에게 동시 발송
 * 실패해도 등록 자체에 영향을 주지 않음
 */
export const sendRegistrationNotifications = async (studentPhone, studentName, details) => {
  const results = {
    studentSMS: false,
    coachSMS: false
  };

  // 병렬로 수강생/코치 문자 발송
  const isWaitlist = details.isWaitlist || false;
  const [studentResult, coachResult] = await Promise.allSettled([
    sendStudentRegistrationSMS(studentPhone, studentName, isWaitlist),
    sendCoachNewRegistrationSMS(studentName, details, studentPhone, isWaitlist)
  ]);

  results.studentSMS = studentResult.status === 'fulfilled' && studentResult.value;
  results.coachSMS = coachResult.status === 'fulfilled' && coachResult.value;

  if (studentResult.status === 'rejected') {
    console.error('수강생 문자 발송 실패:', studentResult.reason?.message || studentResult.reason);
  }
  if (coachResult.status === 'rejected') {
    console.error('코치 문자 발송 실패:', coachResult.reason?.message || coachResult.reason);
  }

  return results;
};

// ============================================
// 코치 수동 문자 발송 (수강생 관리 → 문자 보내기)
// ============================================
/**
 * 여러 수신자에게 같은 내용 발송, 수신자별 성공/실패 결과 반환.
 * sendBatchSMS는 그룹 단위 결과만 반환하므로 개별 sendSMS를 병렬 호출한다.
 * @param {Array<{name: string, phone: string}>} recipients
 * @param {string} text
 * @returns {Promise<Array<{name, phone, success, error}>>}
 */
export const sendManualSMS = async (recipients, text) => {
  const results = await Promise.allSettled(
    recipients.map(r => sendSMS(r.phone, text))
  );
  return recipients.map((r, i) => ({
    name: r.name,
    phone: r.phone,
    success: results[i].status === 'fulfilled',
    error: results[i].status === 'rejected'
      ? (results[i].reason?.message || '발송 실패')
      : null,
  }));
};

// ============================================
// 대기(만석) 수강생에게 여석 안내 SMS
// ============================================
/**
 * 대기 수강생에게 여석 발생 안내 SMS 발송
 * @param {string} studentPhone - 수강생 연락처
 * @param {string} studentName - 수강생 이름
 * @param {Array} requestedSlots - [{day: '화', period: 2}, ...]
 * @param {Array} PERIODS - 교시 정보 배열
 * @returns {Promise<boolean>}
 */
export const sendWaitlistAvailableSMS = async (studentPhone, studentName, requestedSlots, PERIODS) => {
  const slotLines = requestedSlots
    .map(s => {
      const periodInfo = PERIODS.find(p => p.id === s.period);
      const periodName = periodInfo ? periodInfo.name : `${s.period}교시`;
      const periodTime = periodInfo ? periodInfo.time : '';
      return `${s.day}요일 ${periodName}(${periodTime})`;
    })
    .join('\n');

  const text = `안녕하세요! 근력학교입니다.\n\n요청하신 시간표에 여석이 발생해서 연락드립니다\n${slotLines}\n\n이 시간에 들어가실 수 있으신가요?\n\n답변 주시면 감사하겠습니다!`;

  try {
    await sendSMS(studentPhone, text);
    console.log('대기 여석 안내 SMS 발송 완료:', studentName);
    return true;
  } catch (error) {
    console.error('대기 여석 안내 SMS 발송 실패:', studentName, '-', error.message);
    return false;
  }
};

// ============================================
// 대기(만석) 수강 취소/삭제 안내 SMS
// ============================================
/**
 * 대기 수강생에게 대기 취소 안내 SMS 발송
 */
export const sendWaitlistCancelledSMS = async (studentPhone, studentName) => {
  const text = `[근력학교] ${studentName}님, 신규 수강 대기 신청이 취소되었습니다.\n추후 수강을 원하시면 다시 신청해 주세요.\n문의사항은 코치에게 연락 부탁드립니다.`;

  try {
    await sendSMS(studentPhone, text);
    console.log('대기 취소 안내 SMS 발송 완료:', studentName);
    return true;
  } catch (error) {
    console.error('대기 취소 안내 SMS 발송 실패:', studentName, '-', error.message);
    return false;
  }
};

// ============================================
// 승인 시 일괄 발송 (수강생 SMS 2 + 수강생 SMS 3 예약)
// ============================================
/**
 * 수강 승인 시 수강생에게 승인 문자 + 입학반 리마인더 예약
 * 실패해도 승인 자체에 영향을 주지 않음
 */
export const sendApprovalNotifications = async (studentPhone, studentName, details) => {
  const results = {
    approvalSMS: false,
    reminderSMS: false
  };

  // 승인 문자와 리마인더 예약은 서로 독립이다 — 직렬로 기다리면 코치가 승인 버튼 앞에서
  // Solapi 왕복을 2번 기다린다. 병렬로 보내고 결과만 각각 받는다.
  console.log('📅 리마인더 체크 - entranceDate:', details.entranceDate, '| entranceClassDate:', details.entranceClassDate);
  const wantsReminder = Boolean(details.entranceDate && details.entranceClassDate);
  const [approval, reminder] = await Promise.allSettled([
    sendStudentApprovalSMS(studentPhone, studentName, details),
    wantsReminder ? scheduleEntranceReminderSMS(studentPhone, studentName, details) : Promise.resolve(false),
  ]);

  if (approval.status === 'fulfilled') results.approvalSMS = approval.value;
  else console.error('승인 문자 발송 실패:', approval.reason?.message);

  if (reminder.status === 'fulfilled') results.reminderSMS = reminder.value;
  else console.error('입학반 리마인더 예약 실패:', reminder.reason?.message);

  return results;
};

// ============================================
// 만석 슬롯 보강 대기 — 자리 발생 안내 SMS
// ============================================
/**
 * 대기 순번이 된 수강생에게 자리 발생 안내 발송.
 * "1시간 내" + "앱 시간표에서 수락" 문구를 반드시 포함한다.
 */
export const sendMakeupSeatAvailableSMS = async (studentPhone, studentName, dateText, periodLabel) => {
  const text = makeupSeatText(studentName, dateText, periodLabel);
  try {
    await sendSMS(studentPhone, text);
    console.log('보강 대기 자리 안내 SMS 발송 완료:', studentName);
    return true;
  } catch (error) {
    console.error('보강 대기 자리 안내 SMS 발송 실패:', studentName, '-', error.message);
    return false;
  }
};

// ============================================
// 코치가 아닌 쪽의 자동 안내(2026-11-04): 문서 id만 보내면 서버가 문서를 읽어 정해진 문구로 보낸다.
// ============================================
const requestTemplatedSMS = async (path, payload, withToken) => {
  const response = await fetch(`${getSmsBaseUrl()}/${path}`, {
    method: 'POST',
    headers: withToken ? await authHeaders() : { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || !data.success) throw new Error(data.error || `문자 요청 실패 (HTTP ${response.status})`);
  return data;
};

/** 공개 신규 신청 직후 접수 안내(신청자 + 코치). 반환 {studentSMS, coachSMS}. */
export const requestRegistrationReceivedSMS = async (registrationId) => {
  const data = await requestTemplatedSMS('registration-received', { registrationId }, false);
  return { studentSMS: !!data.studentSMS, coachSMS: !!data.coachSMS };
};

/** 보강 대기 자리 안내 문자(푸시 실패 시 폴백). 성공 여부 반환. */
export const requestMakeupSeatSMS = async (waitlistId) => {
  try {
    await requestTemplatedSMS('makeup-seat', { waitlistId }, true);
    return true;
  } catch (error) {
    console.error('보강 대기 자리 안내 SMS 요청 실패:', waitlistId, '-', error.message);
    return false;
  }
};
