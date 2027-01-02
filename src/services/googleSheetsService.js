import { heldSessions } from '../utils/heldSessions.js';
import { preferScheduledRegistrations, scheduleOnDate, contractCalculationBase, readContractChange, contractChangeNotesInline } from '../utils/contractChange';
import { getMembershipRegistrations, getRegistrationHoldings } from '../utils/membershipRegistrations';
import { isPausedRegistration } from '../utils/studentList';
import { planPausedSessionAdjustment, pausedRegistrationSnapshot } from '../utils/pausedSessions';
import {
  applyFreeOnlyDecay, replaceFreeOnlyTag, addWeeks, nextMondayOnOrAfter, FREE_ONLY_TAG_RE,
} from '../utils/freeOnlyPause';
import {
  parseAbsenceDatesFromNotes,
  isHolidayRelevantToStudent,
  shiftEndDateBySessions,
  filterEffectiveHolidayDeltaDates,
  extendEndDateForHeldSessions,
  previousRegistration,
  planHolidayShift,
} from './holidayEndDateDelta.js';
import { PERIODS, KOREAN_HOLIDAYS } from '../data/mockData';
import { filterRecentStudentSheets } from '../utils/recentSheets';
import { sumRegisteredMonths } from '../utils/reviewRequest';
import { isSplitPaymentRow, totalPayment } from '../utils/splitPayment';

// Backend Functions URL
// 로컬 테스트: http://localhost:5001
// Production: VITE_FUNCTIONS_URL 환경 변수 사용 (GitHub Pages + Netlify Functions)
// import.meta.env가 없는 서버 번들(공개 빈자리 계산)에서도 이 모듈을 그대로 쓴다.
const ENV = import.meta.env || {};
const FUNCTIONS_BASE_URL = ENV.VITE_FUNCTIONS_URL ||
  (ENV.PROD
    ? '/.netlify/functions/sheets'
    : 'http://localhost:5001');
const SPREADSHEET_ID = ENV.VITE_GOOGLE_SHEETS_ID;

// 시트 서버 함수는 로그인한 사람만 쓴다(2026-11-04). 로그인 증표(Firebase ID 토큰)는
// config/firebase가 등록한 공급자에서 받는다 — 이 모듈이 firebase를 직접 import하면 서버 번들이 깨진다.
let sheetsTokenProvider = null;
export const setSheetsTokenProvider = (provider) => { sheetsTokenProvider = provider; };
export const sheetsAuthHeaders = async () => {
  const token = sheetsTokenProvider ? await sheetsTokenProvider() : null;
  return token ? { Authorization: `Bearer ${token}` } : {};
};
// 서버 번들은 fetch 대신 시트 API를 직접 부르는 통로를 꽂는다({ get(path), post(path, body) }).
let sheetsTransport = null;
export const setSheetsTransport = (transport) => { sheetsTransport = transport; };

// ─── 호환성 함수 (서비스 계정 방식에서는 불필요하나 GoogleSheetsContext에서 import) ───

export const initializeGoogleAPI = async () => {
  console.log('Using Firebase Functions - no client initialization needed');
};

export const initializeGIS = async () => {
  console.log('Using Firebase Functions - no GIS initialization needed');
};

export const signInToGoogle = async () => {
  console.log('Using service account - no sign-in needed');
};

export const signOutFromGoogle = () => {
  console.log('Using service account - no sign-out needed');
};

export const isSignedIn = () => true;

// ─── 내부 유틸리티 ───

/**
 * 공통 API GET 호출
 * @param {string} path - URL 경로 (쿼리 포함, 예: "/read?range=...")
 * @param {string} errorContext - 에러 로그용 문맥 설명
 * @returns {Promise<Object>} - 서버 응답의 data 객체
 */
// 할당량/레이트리밋 에러 판별 (상태코드 또는 메시지)
export function isQuotaError(status, message) {
  if (status === 429) return true;
  const m = String(message || '').toLowerCase();
  return m.includes('quota') || m.includes('rate limit') || m.includes('ratelimit') || m.includes('resource_exhausted');
}

const QUOTA_MAX_RETRIES = 2;
const QUOTA_BASE_DELAY_MS = 600;
// 재시도까지 포함한 한 API 작업의 전체 시간 예산. 20초씩 5번 기다리지 않는다.
const REQUEST_TIMEOUT_MS = 20000;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const backoffDelay = (attempt) => QUOTA_BASE_DELAY_MS * (2 ** attempt) + Math.floor(Math.random() * 200);

// fetch + JSON + success 검사. 할당량(429/quota) 에러면 지수 백오프로 재시도.
async function requestWithRetry(url, options, errorContext) {
  let lastError;
  const deadline = Date.now() + REQUEST_TIMEOUT_MS;
  const isRead = !options?.method || /\/batchGet$/.test(url);
  const token = sheetsTokenProvider ? await sheetsTokenProvider() : null;
  if (token) options = { ...(options || {}), headers: { ...(options?.headers || {}), Authorization: `Bearer ${token}` } };
  for (let attempt = 0; attempt <= QUOTA_MAX_RETRIES; attempt++) {
    const remaining = deadline - Date.now();
    if (remaining <= 0) throw lastError || new Error('요청 시간이 초과되었습니다. 잠시 후 다시 확인해주세요.');
    let response;
    let data;
    try {
      // 타임아웃: 응답이 없으면 무한 대기하지 않도록 abort
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), remaining);
      try {
        response = await fetch(url, { ...(options || {}), signal: controller.signal });
        data = await response.json();
      } finally {
        clearTimeout(timer);
      }
    } catch (netErr) {
      // 빠른 읽기 실패만 남은 예산 안에서 재시도. 타임아웃과 쓰기 응답 유실은 종료.
      lastError = netErr.name === 'AbortError'
        ? new Error('응답을 확인하지 못했습니다. 잠시 후 최신 상태를 확인해주세요.')
        : netErr;
      const delay = backoffDelay(attempt);
      // 쓰기는 서버 반영 후 응답만 유실됐을 수 있다. 자동 재전송하지 않는다.
      if (isRead && netErr.name !== 'AbortError' && attempt < QUOTA_MAX_RETRIES && Date.now() + delay < deadline) {
        await sleep(delay); continue;
      }
      throw lastError;
    }
    if (data && data.success) return data;
    const message = (data && data.error) || `Failed to ${errorContext}`;
    lastError = Object.assign(new Error(message), { status: response.status });
    const delay = backoffDelay(attempt);
    if (isQuotaError(response.status, message) && attempt < QUOTA_MAX_RETRIES && Date.now() + delay < deadline) {
      console.warn(`⏳ Sheets 할당량 초과 — 재시도 ${attempt + 1}/${QUOTA_MAX_RETRIES} (${errorContext})`);
      await sleep(delay);
      continue;
    }
    throw lastError;
  }
  throw lastError || new Error(`Failed to ${errorContext}`);
}

async function apiGet(path, errorContext) {
  if (sheetsTransport) return sheetsTransport.get(path);
  return requestWithRetry(`${FUNCTIONS_BASE_URL}${path}`, undefined, errorContext);
}

/**
 * 공통 API POST 호출
 * @param {string} path - URL 경로 (예: "/write")
 * @param {Object} body - JSON body
 * @param {string} errorContext - 에러 로그용 문맥 설명
 * @returns {Promise<Object>} - 서버 응답의 data 객체
 */
async function apiPost(path, body, errorContext) {
  if (sheetsTransport) return sheetsTransport.post(path, body);
  return requestWithRetry(`${FUNCTIONS_BASE_URL}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  }, errorContext);
}

/**
 * 날짜를 YYMMDD 형식으로 변환
 * @param {Date} date
 * @returns {string}
 */
function formatDateToYYMMDD(date) {
  const year = String(date.getFullYear()).slice(2);
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}${month}${day}`;
}

/**
 * 날짜를 YYYY-MM-DD 형식으로 변환
 * @param {Date} date
 * @returns {string}
 */
function formatDateToISO(date) {
  if (!date) return '';
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/**
 * 컬럼 인덱스를 문자로 변환 (0 -> A, 1 -> B, ...)
 * @param {number} index
 * @returns {string}
 */
function getColumnLetter(index) {
  let letter = '';
  while (index >= 0) {
    letter = String.fromCharCode((index % 26) + 65) + letter;
    index = Math.floor(index / 26) - 1;
  }
  return letter;
}

/**
 * 날짜만 비교 (시간 무시)
 */
function isSameOrAfter(date1, date2) {
  const d1 = new Date(date1.getFullYear(), date1.getMonth(), date1.getDate());
  const d2 = new Date(date2.getFullYear(), date2.getMonth(), date2.getDate());
  return d1 >= d2;
}

function isSameOrBefore(date1, date2) {
  const d1 = new Date(date1.getFullYear(), date1.getMonth(), date1.getDate());
  const d2 = new Date(date2.getFullYear(), date2.getMonth(), date2.getDate());
  return d1 <= d2;
}

/**
 * 시트 이름 결정 (year/month 지정 시 해당 시트, 미지정 시 현재 월)
 * @param {number|null} year
 * @param {number|null} month
 * @returns {string}
 */
function resolveSheetName(year, month) {
  if (year && month) {
    return getSheetNameByYearMonth(year, month);
  }
  return getCurrentSheetName();
}

/**
 * 헤더 배열에서 필드명 인덱스 찾기 (공백/개행 변형 모두 검색)
 * @param {Array<string>} headers
 * @param {string} fieldName
 * @returns {number} - 인덱스 또는 -1
 */
function findColumnIndex(headers, fieldName) {
  let index = headers.indexOf(fieldName);
  if (index !== -1) return index;

  index = headers.indexOf(fieldName.replace(/ /g, '\n'));
  if (index !== -1) return index;

  index = headers.indexOf(fieldName.replace(/\n/g, ' '));
  if (index !== -1) return index;

  return -1;
}

/**
 * 시트에서 학생 이름으로 행 찾기 (rows, headers 필요)
 * @param {Array} rows - 시트 전체 행
 * @param {Array} headers - 헤더 행
 * @param {string} studentName
 * @returns {number} - rows 내 행 인덱스 또는 -1
 */
function findStudentRowIndex(rows, headers, studentName) {
  const nameColIndex = headers.indexOf('이름');
  if (nameColIndex === -1) return -1;
  return rows.findIndex((row, idx) => idx >= 2 && row[nameColIndex] === studentName);
}

/**
 * 같은 시트에서 동일 이름의 모든 행 인덱스 찾기
 */
function findAllStudentRowIndices(rows, headers, studentName) {
  const nameColIndex = headers.indexOf('이름');
  if (nameColIndex === -1) return [];
  const indices = [];
  rows.forEach((row, idx) => {
    if (idx >= 2 && row[nameColIndex] === studentName) {
      indices.push(idx);
    }
  });
  return indices;
}

/**
 * 여러 행 중 현재 활성 등록의 행 인덱스 선택 (오늘 기준 수강 기간 내)
 */
function pickActiveRowIndex(rows, headers, indices) {
  if (indices.length === 1) return { activeIndex: indices[0], nextIndex: -1 };

  const today = new Date();
  today.setHours(0, 0, 0, 0);

  const endDateCol = findColumnIndex(headers, '종료날짜');
  const startDateCol = findColumnIndex(headers, '시작날짜');

  // 시작날짜 기준 정렬
  const sorted = [...indices].sort((a, b) => {
    const startA = startDateCol !== -1 ? parseSheetDate(rows[a][startDateCol]) : null;
    const startB = startDateCol !== -1 ? parseSheetDate(rows[b][startDateCol]) : null;
    if (!startA) return 1;
    if (!startB) return -1;
    return startA - startB;
  });

  // 오늘이 수강 기간 내인 행 찾기
  let activeIdx = -1;
  for (let i = 0; i < sorted.length; i++) {
    const start = startDateCol !== -1 ? parseSheetDate(rows[sorted[i]][startDateCol]) : null;
    const end = endDateCol !== -1 ? parseSheetDate(rows[sorted[i]][endDateCol]) : null;
    if (start && end) {
      start.setHours(0, 0, 0, 0);
      end.setHours(0, 0, 0, 0);
      if (today >= start && today <= end) {
        activeIdx = i;
        break;
      }
    }
  }

  if (activeIdx === -1) activeIdx = 0; // 못 찾으면 첫 번째

  const nextIdx = activeIdx < sorted.length - 1 ? sorted[activeIdx + 1] : -1;
  return { activeIndex: sorted[activeIdx], nextIndex: nextIdx };
}

/**
 * 모든 시트에서 학생을 검색하여 현재 활성 등록 행을 반환
 * 같은 이름이 여러 시트/행에 있을 때 오늘 기준 수강 기간 내 등록을 우선 선택
 * @param {string} studentName
 * @param {string} [primarySheetName] - 우선 검색할 시트명 (기본: 현재 월)
 * @param {Date} [referenceDate] - 이 날짜가 수강 기간에 포함된 등록을 우선 선택
 * @returns {Promise<{foundSheetName, rows, headers, studentIndex, nextRegistrationIndex}>}
 */
async function findStudentInSheets(studentName, primarySheetName = null, referenceDate = new Date(), preferred = null) {
  return selectRegistration(await loadRegistrations(studentName, primarySheetName), referenceDate, preferred);
}

/** 이 수강생의 등록을 모든 시트에서 시작날짜 순으로 모은다(시트 읽기 1회). */
async function loadRegistrations(studentName, primarySheetName = null) {
  const primary = primarySheetName || getCurrentSheetName();

  // 모든 시트에서 매치 수집
  const allCandidates = []; // { sheetName, rows, headers, rowIndex, startDate, endDate }

  const collectFromSheet = (sheetName, rows) => {
    if (!rows || rows.length < 2) return;
    const headers = rows[1];
    const indices = findAllStudentRowIndices(rows, headers, studentName);
    if (indices.length === 0) return;

    const startDateCol = findColumnIndex(headers, '시작날짜');
    const endDateCol = findColumnIndex(headers, '종료날짜');

    indices.forEach(idx => {
      const startDate = startDateCol !== -1 ? parseSheetDate(rows[idx][startDateCol]) : null;
      const endDate = endDateCol !== -1 ? parseSheetDate(rows[idx][endDateCol]) : null;
      allCandidates.push({ sheetName, rows, headers, rowIndex: idx, startDate, endDate });
    });
  };

  // 예전엔 시트를 하나씩 순차로 읽어 탭 수만큼(현재 15회) 왕복이 생겼고, 모바일에선 이것만
  // 수 초가 걸렸다. 홀딩/결석/보강 쓰기가 전부 이 함수를 거치므로 그 대기 중에 앱을 닫으면
  // 시트 반영이 통째로 날아간다 → batchGet 1회로 묶는다.
  // 존재하지 않는 범위가 하나라도 섞이면 batchGet 전체가 400이므로 실제 탭만 넣는다.
  const allSheets = await getAllSheetNames();
  const studentSheets = allSheets.filter(name => name.startsWith('등록생 목록'));
  // 정렬 전 수집 순서를 예전과 동일하게(우선 시트 먼저) 유지 — 뒤의 sort가 stable이라
  // 시작날짜가 같거나 없는 후보의 선택 결과가 달라지지 않게 한다.
  const targets = studentSheets.includes(primary)
    ? [primary, ...studentSheets.filter(name => name !== primary)]
    : studentSheets;

  // ponytail: 개별 읽기 폴백 없음. 예전엔 시트 1개 읽기가 실패해도 넘어갔는데, 하필 활성
  // 등록이 든 시트가 실패하면 엉뚱한 행에 홀딩을 쓴다. 통째로 실패해 신청이 롤백되는 게 낫다.
  const valueRanges = await batchReadSheetData(targets.map(n => `${n}!A:R`));
  targets.forEach((name, i) => collectFromSheet(name, valueRanges[i]?.values || []));

  if (allCandidates.length === 0) {
    throw new Error(`학생 정보를 찾을 수 없습니다: ${studentName}`);
  }

  // 이전 계약은 D열만 비워도 결제·기간 이력으로 남는다. 쓰기는 살아 있는 계약을 선택한다.
  const liveCandidates = allCandidates.filter(c => String(getStudentField(buildStudentObject(c.headers, c.rows[c.rowIndex]), '요일 및 시간') || '').trim());
  if (liveCandidates.length) allCandidates.splice(0, allCandidates.length, ...liveCandidates);

  // 시작날짜 기준 정렬
  allCandidates.sort((a, b) => {
    if (!a.startDate) return 1;
    if (!b.startDate) return -1;
    return a.startDate - b.startDate;
  });
  return allCandidates;
}

/** 그날이 수강 기간에 든 등록. 없으면(등록 사이 공백·기간 밖) 오늘 기준으로 고른 등록. */
function registrationOnDate(registrations, dateStr) {
  const day = new Date(`${dateStr}T00:00:00`);
  const on = registrations.find(({ startDate, endDate }) => startDate && endDate && day >= startDate && day <= endDate);
  if (on) return on;
  const found = selectRegistration(registrations);
  return registrations.find(c => c.sheetName === found.foundSheetName && c.rowIndex === found.studentIndex);
}

function selectRegistration(allCandidates, referenceDate = new Date(), preferred = null) {
  // 기준 날짜가 수강 기간에 포함된 등록 찾기
  const targetDate = new Date(referenceDate);
  targetDate.setHours(0, 0, 0, 0);

  let activeIdx = -1;

  // 호출 측이 명시한 행이 있으면 최우선 사용 (UI가 이미 active로 보고 있는 행과 정확히 일치 보장)
  // preferred.rowIndex는 parseStudentData의 _rowIndex 포맷 (data-relative, 0 = 첫 데이터 행)
  // → rows 배열 인덱스로 변환하려면 +2 (헤더 2줄)
  if (preferred && preferred.sheetName && preferred.rowIndex !== undefined && preferred.rowIndex !== null) {
    const preferredRowsIdx = preferred.rowIndex + 2;
    activeIdx = allCandidates.findIndex(c =>
      c.sheetName === preferred.sheetName && c.rowIndex === preferredRowsIdx
    );
    if (activeIdx === -1) {
      console.warn(`⚠️ preferred row 매칭 실패 (${preferred.sheetName} row ${preferredRowsIdx}) — 자동 선택으로 fallback`);
    }
  }

  if (activeIdx === -1) {
    for (let i = 0; i < allCandidates.length; i++) {
      const { startDate, endDate } = allCandidates[i];
      if (startDate && endDate) {
        const s = new Date(startDate); s.setHours(0, 0, 0, 0);
        const e = new Date(endDate); e.setHours(0, 0, 0, 0);
        if (targetDate >= s && targetDate <= e) {
          activeIdx = i;
          break;
        }
      }
    }
  }

  // 활성 등록 못 찾으면: 미래 등록 우선(가장 가까운 미래) → 그것도 없으면 가장 최근(latest)
  // (getAllStudentsFromAllSheets의 dedup 로직과 동일하게 맞춰 UI/쓰기 행 불일치 방지)
  if (activeIdx === -1) {
    for (let i = 0; i < allCandidates.length; i++) {
      const s = allCandidates[i].startDate;
      if (s && s > targetDate) { activeIdx = i; break; }
    }
    if (activeIdx === -1) activeIdx = allCandidates.length - 1;
  }

  const active = allCandidates[activeIdx];

  // 다음 등록 찾기 (활성 등록 바로 다음)
  let nextRegistrationIndex = -1;
  let nextSheetName = null;
  let nextRows = null;
  let nextHeaders = null;
  if (activeIdx < allCandidates.length - 1) {
    const next = allCandidates[activeIdx + 1];
    if (next.sheetName === active.sheetName) {
      // 같은 시트 → 기존 방식
      nextRegistrationIndex = next.rowIndex;
    } else {
      // 다른 시트 → 별도 저장
      nextRegistrationIndex = next.rowIndex;
      nextSheetName = next.sheetName;
      nextRows = next.rows;
      nextHeaders = next.headers;
    }
  }

  console.log(`✅ 학생 찾음 (${active.sheetName}): 행 ${active.rowIndex + 1} (전체 ${allCandidates.length}개 등록 중 선택, 기준일: ${formatDateToISO(targetDate)}, 시작: ${active.startDate ? formatDateToISO(active.startDate) : '?'})`);

  return {
    foundSheetName: active.sheetName,
    rows: active.rows,
    headers: active.headers,
    studentIndex: active.rowIndex,
    nextRegistrationIndex,
    nextSheetName,
    nextRows,
    nextHeaders,
  };
}

/**
 * rows + headers에서 학생 데이터를 Object로 변환
 * @param {Array} headers
 * @param {Array} studentRow
 * @returns {Object}
 */
function buildStudentObject(headers, studentRow) {
  const obj = {};
  headers.forEach((header, idx) => {
    obj[header] = studentRow[idx] || '';
  });
  return obj;
}

// 한국 공휴일은 mockData의 KOREAN_HOLIDAYS 하나만 쓴다(연도별 사본을 두면 새해 추가를 빠뜨린다).
const KOREAN_HOLIDAYS_2026 = KOREAN_HOLIDAYS;

// ─── 시트 이름 ───

/**
 * Get current sheet name based on year and month
 * @param {Date} date - Date object (defaults to current date)
 * @returns {string} - Sheet name in format "등록생 목록(26년1월)"
 */
export const getCurrentSheetName = (date = new Date()) => {
  const year = date.getFullYear().toString().slice(-2);
  const month = date.getMonth() + 1;
  return `등록생 목록(${year}년${month}월)`;
};

/**
 * Get sheet name for a specific year and month
 * @param {number} year - Full year (e.g., 2026)
 * @param {number} month - Month (1-12)
 * @returns {string} - Sheet name in format "등록생 목록(26년1월)"
 */
export const getSheetNameByYearMonth = (year, month) => {
  const yearShort = year.toString().slice(-2);
  return `등록생 목록(${yearShort}년${month}월)`;
};

// ─── 기본 Sheets API 래퍼 ───

/**
 * Get all available sheet names from the spreadsheet
 * @returns {Promise<Array<string>>}
 */
let _cachedSheetNames = null;
let _sheetNamesCacheTime = 0;
const SHEET_NAMES_CACHE_TTL = 60 * 1000; // 1분 캐시

let _sheetNamesInflight = null; // 동시 호출이 같은 /info 요청을 공유 (마운트 시 중복 2회 발사 방지)

export const getAllSheetNames = async () => {
  const now = Date.now();
  if (_cachedSheetNames && (now - _sheetNamesCacheTime) < SHEET_NAMES_CACHE_TTL) {
    return _cachedSheetNames;
  }
  if (_sheetNamesInflight) return _sheetNamesInflight;
  _sheetNamesInflight = apiGet('/info', 'get sheet names')
    .then(data => {
      _cachedSheetNames = data.sheets;
      _sheetNamesCacheTime = Date.now();
      return _cachedSheetNames;
    })
    .finally(() => { _sheetNamesInflight = null; });
  return _sheetNamesInflight;
};

/**
 * Read data from Google Sheets
 * @param {string} range - The A1 notation of the range to retrieve values from
 * @returns {Promise<Array>} - Array of rows
 */
export const readSheetData = async (range = null) => {
  if (!range) {
    range = `${getCurrentSheetName()}!A:Z`;
  }
  const data = await apiGet(`/read?range=${encodeURIComponent(range)}`, 'read sheet data');
  return data.values || [];
};

/**
 * 여러 범위를 한 번의 요청으로 읽기 (할당량 절약 — N개 시트를 1개 요청으로)
 * @param {Array<string>} ranges - A1 표기 범위 배열
 * @returns {Promise<Array<{range:string, values:Array}>>} - 입력 순서대로 반환
 */
export const batchReadSheetData = async (ranges) => {
  if (!ranges || ranges.length === 0) return [];
  const data = await apiPost('/batchGet', { ranges }, 'batch read sheet data');
  return data.valueRanges || [];
};

// ─── 학생 시트 읽기 캐시 + 동시요청 합치기 (Sheets 읽기 할당량 절약) ───
// findStudentAcrossSheets / getAllStudentsFromAllSheets / getAllStudents 가 같은 월 시트를
// 짧은 시간에 반복·동시 호출 → 캐시(30초) + in-flight dedup + batchGet 묶음으로 읽기 횟수를 줄인다.
const _studentSheetCache = new Map();    // sheetName -> { time, students }
const _studentSheetInflight = new Map(); // sheetName -> Promise<students>
// 과거 정지 명단은 B:H만 읽는다. 부분 행이 본인 등록 A:R 캐시를 오염시키지 않게 분리한다.
const _pausedSheetCache = new Map();
const _pausedSheetInflight = new Map();
const STUDENT_SHEET_CACHE_TTL = 30 * 1000;
let studentSheetGeneration = 0;

// 시트에 쓰기가 발생하면 캐시를 비워 read-after-write 정합성을 유지한다.
export const invalidateStudentSheetCache = () => {
  studentSheetGeneration++;
  _studentSheetCache.clear();
  _studentSheetInflight.clear();
  _pausedSheetCache.clear();
  _pausedSheetInflight.clear();
};

const studentSheetStore = (pausedOnly) => (pausedOnly
  ? { cache: _pausedSheetCache, inflight: _pausedSheetInflight, columns: 'B:H' }
  : { cache: _studentSheetCache, inflight: _studentSheetInflight, columns: 'A:R' });

// 실패를 월별 요청으로 증폭시키지 않는다. 빈 시트는 정상 빈 결과다.
// targets: [{ name, pausedOnly }] → 같은 순서의 학생 배열
const _fetchStudentSheets = async (targets) => {
  const generation = studentSheetGeneration;
  const valueRanges = await batchReadSheetData(
    targets.map(({ name, pausedOnly }) => `${name}!${studentSheetStore(pausedOnly).columns}`));
  if (valueRanges.length !== targets.length) throw new Error('시트 응답이 불완전합니다. 다시 확인해주세요.');
  if (generation !== studentSheetGeneration) {
    const maps = await readStudentSheetGroups(targets.map(({ name, pausedOnly }) => ({ sheetNames: [name], pausedOnly })));
    return targets.map(({ name }, i) => maps[i].get(name) || []);
  }
  return targets.map(({ name, pausedOnly }, i) => {
    const parsed = parseStudentData(valueRanges[i]?.values || []);
    const students = pausedOnly ? parsed.filter(isPausedRegistration) : parsed;
    students.forEach(s => { s._foundSheetName = name; });
    studentSheetStore(pausedOnly).cache.set(name, { time: Date.now(), students });
    return students;
  });
};

/**
 * 여러 학생 시트(월별)를 캐시·dedup·batchGet으로 읽어 묶음별 {시트명 → 파싱 학생 배열} 맵 반환.
 * 캐시에 있으면 재사용, 진행 중이면 그 요청을 공유, 미스인 시트만 **묶음이 여럿이어도 한 요청으로** 읽는다.
 * 반환 객체는 호출자별 얕은 복제본이라 자유롭게 변형해도 캐시가 오염되지 않는다.
 * @param {Array<{sheetNames: Array<string>, pausedOnly?: boolean}>} groups - pausedOnly면 과거 시트의 B:H 정지 행만 별도 캐시한다.
 * @returns {Promise<Array<Map<string, Array>>>}
 */
const readStudentSheetGroups = async (groups) => {
  // 미래 월 등 아직 없는 시트가 batchGet 전체를 실패시키지 않도록 필터링.
  const available = new Set(await getAllSheetNames());
  const now = Date.now();
  const toFetch = [];

  const promiseMaps = groups.map(({ sheetNames, pausedOnly = false }) => {
    const { cache, inflight } = studentSheetStore(pausedOnly);
    const promiseByName = new Map();
    for (const name of sheetNames) {
      if (!available.has(name) || promiseByName.has(name)) continue; // 없는 시트·중복 입력 무시
      const cached = cache.get(name);
      if (cached && (now - cached.time) < STUDENT_SHEET_CACHE_TTL) {
        promiseByName.set(name, Promise.resolve(cached.students));
      } else if (inflight.has(name)) {
        promiseByName.set(name, inflight.get(name)); // 진행 중 요청 공유
      } else {
        promiseByName.set(name, null); // 순서를 지키며 아래에서 한 요청으로 채운다
        toFetch.push({ name, pausedOnly, promiseByName });
      }
    }
    return promiseByName;
  });

  if (toFetch.length > 0) {
    const generation = studentSheetGeneration;
    const batchPromise = _fetchStudentSheets(toFetch)
      .finally(() => {
        if (generation !== studentSheetGeneration) return;
        toFetch.forEach(({ name, pausedOnly }) => studentSheetStore(pausedOnly).inflight.delete(name));
      });
    toFetch.forEach(({ name, pausedOnly, promiseByName }, i) => {
      const p = batchPromise.then(lists => lists[i]);
      studentSheetStore(pausedOnly).inflight.set(name, p);
      promiseByName.set(name, p);
    });
  }

  return Promise.all(promiseMaps.map(async promiseByName => {
    const lists = await Promise.all(promiseByName.values());
    return new Map([...promiseByName.keys()].map((name, i) =>
      [name, lists[i].map(s => ({ ...s }))])); // 호출자별 복제본
  }));
};

const readStudentSheets = async (sheetNames) => (await readStudentSheetGroups([{ sheetNames }]))[0];

/**
 * Write data to Google Sheets
 * @param {string} range - The A1 notation of the range to update
 * @param {Array} values - 2D array of values to write
 * @returns {Promise}
 */
export const writeSheetData = async (range, values) => {
  const data = await apiPost('/write', { range, values }, 'write sheet data');
  invalidateStudentSheetCache();
  console.log('Sheet updated:', data);
  return data;
};

/**
 * Batch update Google Sheets
 * @param {Array} updates - Array of {range, values} objects
 * @returns {Promise}
 */
export const batchUpdateSheet = async (updates) => {
  const data = await apiPost('/batchUpdate', { data: updates }, 'batch update sheet');
  invalidateStudentSheetCache();
  console.log('Batch update completed:', data);
  return data;
};

/**
 * Highlight cells with background color
 * @param {Array<string>} ranges - Array of cell ranges (e.g., ["A5", "B5", "C5"])
 * @param {string} sheetName - Sheet name
 * @param {Object} [color] - Optional RGB color {red, green, blue} (0.0~1.0). Defaults to yellow.
 * @returns {Promise}
 */
export const highlightCells = async (ranges, sheetName, color = null) => {
  const body = { ranges, sheetName, color: color || { red: 1.0, green: 1.0, blue: 0.6 } };
  const data = await apiPost('/formatCells', body, 'highlight cells');
  console.log(`✅ Highlighted ${ranges.length} cells`);
  return data;
};

/**
 * 하이라이트를 기다리지 않고 던진다.
 *
 * 색칠은 데이터 쓰기(batchUpdateSheet)가 끝난 뒤의 장식인데, await 하면 왕복 1회
 * (프로덕션 실측 ≈0.73초)만큼 사용자가 "처리 중" 화면에 더 붙잡힌다. 실패해도 데이터는
 * 이미 들어가 있으므로 기다릴 이유가 없다. 쓰기 경로에서는 항상 이걸 쓸 것.
 * @param {Array<string>} ranges
 * @param {string} sheetName
 */
export const highlightAsync = (ranges, sheetName) => {
  highlightCells(ranges, sheetName)
    .catch(e => console.warn('⚠️ 셀 하이라이트 실패 (데이터는 정상 반영됨):', e));
};

/**
 * 배경색 + 정렬을 한 번의 API 호출로 적용
 * @param {Array<string>} ranges
 * @param {string} sheetName
 * @param {object} color - 배경색 { red, green, blue } (0~1)
 * @param {string} horizontalAlignment - 정렬 ('CENTER', 'LEFT', 'RIGHT')
 */
export const formatCellsWithStyle = async (ranges, sheetName, color, horizontalAlignment = 'CENTER') => {
  return await apiPost('/formatCells', { ranges, sheetName, color, horizontalAlignment }, 'format cells');
};

/**
 * 서식을 기다리지 않고 던진다. 이유는 highlightAsync와 같다 — 색칠은 장식이고
 * 데이터는 이미 들어가 있다. 등록 경로처럼 서식을 2번 거는 곳은 둘 다 이걸 쓰면
 * 순차 2왕복이 동시 발사로 바뀐다.
 */
export const formatCellsAsync = (ranges, sheetName, color, horizontalAlignment = 'CENTER') => {
  formatCellsWithStyle(ranges, sheetName, color, horizontalAlignment)
    .catch(e => console.warn('⚠️ 서식 적용 실패 (데이터는 정상 반영됨):', e));
};

// ─── 데이터 파싱 ───

/**
 * Parse student data from Google Sheets
 * Row 1: merged cells, Row 2: headers, Row 3+: data
 */
export const parseStudentData = (rows) => {
  if (!rows || rows.length < 2) return [];

  const headers = rows[1];
  const data = rows.slice(2);

  console.log('📋 Headers from row 2:', headers);

  // 분할결제의 이어 적은 줄은 수강생이 아니다. 바로 위 등록에 `_splitPayments`로 붙인다.
  let above = null;
  return data.map((row, index) => {
    const student = {};
    headers.forEach((header, colIndex) => {
      student[header] = row[colIndex] || '';
    });
    student._rowIndex = index;
    if (isSplitPaymentRow(student)) {
      if (above && student['결제금액']) {
        (above._splitPayments ||= []).push({ 금액: student['결제금액'], 방식: student['결제방식'] });
      }
      return null;
    }
    above = student['이름'] ? student : null;
    return student;
  }).filter(student => student?.['이름']);
};

/**
 * Get student field value with flexible field name matching
 * Handles both space-separated and newline-separated field names
 * @param {Object} student
 * @param {string} fieldName
 * @returns {string}
 */
export const getStudentField = (student, fieldName) => {
  if (!student) return '';

  if (student[fieldName] !== undefined) return student[fieldName];

  const withNewline = fieldName.replace(/ /g, '\n');
  if (student[withNewline] !== undefined) return student[withNewline];

  const withSpace = fieldName.replace(/\n/g, ' ');
  if (student[withSpace] !== undefined) return student[withSpace];

  return '';
};

/**
 * Parse date string from Google Sheets (YYMMDD or YYYYMMDD format)
 * Example: "260111" → Date(2026, 0, 11)
 * @param {string} dateStr
 * @returns {Date|null}
 */
export const parseSheetDate = (dateStr) => {
  if (!dateStr) return null;

  const cleaned = String(dateStr).replace(/\D/g, '');

  if (cleaned.length === 6) {
    return new Date(
      parseInt('20' + cleaned.substring(0, 2)),
      parseInt(cleaned.substring(2, 4)) - 1,
      parseInt(cleaned.substring(4, 6))
    );
  }
  if (cleaned.length === 8) {
    return new Date(
      parseInt(cleaned.substring(0, 4)),
      parseInt(cleaned.substring(4, 6)) - 1,
      parseInt(cleaned.substring(6, 8))
    );
  }

  return null;
};

/**
 * 특정 등록(행)의 수강 기간이 주어진 날짜를 포함하는지 검사 (양 끝 포함)
 * 시작/종료날짜를 해석할 수 없으면 false.
 * @param {Object} student - parseStudentData 결과 객체
 * @param {Date} date
 * @returns {boolean}
 */
export const studentRegistrationCoversDate = (student, date) => {
  const start = parseSheetDate(getStudentField(student, '시작날짜'));
  const end = parseSheetDate(getStudentField(student, '종료날짜'));
  if (!start || !end || !date) return false;
  const d = new Date(date); d.setHours(0, 0, 0, 0);
  start.setHours(0, 0, 0, 0);
  end.setHours(0, 0, 0, 0);
  return d >= start && d <= end;
};

// ─── 홀딩 상태 ───

/**
 * 홀딩 사용여부 필드 파싱 (여러달 수강권 지원)
 * 형식: "X", "O", "X(0/2)", "O(1/3)" 등
 * @param {string} holdingStatusStr
 * @returns {Object} - { months, used, total, isCurrentlyUsed }
 */
export const parseHoldingStatus = (holdingStatusStr) => {
  const DEFAULT = { months: 1, used: 0, total: 1, isCurrentlyUsed: false };

  if (!holdingStatusStr || holdingStatusStr.trim() === '') return DEFAULT;

  const str = holdingStatusStr.trim();

  // X(n/m) 또는 O(n/m) 형식
  const multiMonthMatch = str.match(/^([XOxo])\s*\((\d+)\/(\d+)\)$/);
  if (multiMonthMatch) {
    const status = multiMonthMatch[1].toUpperCase();
    const used = parseInt(multiMonthMatch[2]);
    const total = parseInt(multiMonthMatch[3]);
    return { months: total, used, total, isCurrentlyUsed: status === 'O' };
  }

  // 단순 X 또는 O 형식 (1개월 등록)
  const upperStr = str.toUpperCase();
  if (upperStr === 'X') return DEFAULT;
  if (upperStr === 'O' || upperStr === 'Y' || str === '사용') {
    return { months: 1, used: 1, total: 1, isCurrentlyUsed: true };
  }

  console.warn('알 수 없는 홀딩 상태 형식:', holdingStatusStr);
  return DEFAULT;
};

/**
 * 홀딩 상태 문자열 생성 (여러달 수강권용)
 * @param {boolean} isUsed
 * @param {number} usedCount
 * @param {number} totalCount
 * @returns {string}
 */
export const formatHoldingStatus = (isUsed, usedCount, totalCount) => {
  const status = isUsed ? 'O' : 'X';
  if (totalCount === 1) return status;
  return `${status}(${usedCount}/${totalCount})`;
};

// ─── 공휴일 ───

/**
 * 특정 날짜가 공휴일인지 확인
 */
export const isHolidayDate = (date, firebaseHolidays = []) => {
  const dateStr = formatDateToISO(date);

  if (KOREAN_HOLIDAYS_2026[dateStr]) return true;

  if (firebaseHolidays.length > 0) {
    return firebaseHolidays.some(h => h.date === dateStr);
  }

  return false;
};

/**
 * 공휴일 이름 반환 (공휴일 아니면 null). 공휴일=KOREAN_HOLIDAYS_2026, 커스텀=holidays 컬렉션의 reason
 */
export const getHolidayName = (date, firebaseHolidays = []) => {
  const dateStr = formatDateToISO(date);
  if (KOREAN_HOLIDAYS_2026[dateStr]) return KOREAN_HOLIDAYS_2026[dateStr];
  const custom = firebaseHolidays.find(h => h.date === dateStr);
  return custom ? (custom.reason || '휴일') : null;
};

// ─── 스케줄 파싱 ───

/**
 * 요일 및 시간 문자열 파싱
 * 예: "월5수5" → [{day: '월', period: 5}, {day: '수', period: 5}]
 */
export const parseScheduleString = (scheduleStr) => {
  if (!scheduleStr || typeof scheduleStr !== 'string') return [];

  const result = [];
  const daySet = new Set(['월', '화', '수', '목', '금', '토', '일']);
  const chars = scheduleStr.replace(/\s/g, '');

  let i = 0;
  while (i < chars.length) {
    const char = chars[i];

    if (daySet.has(char)) {
      const day = char;
      i++;

      let periodStr = '';
      while (i < chars.length && /\d/.test(chars[i])) {
        periodStr += chars[i];
        i++;
      }

      if (periodStr) {
        const period = parseInt(periodStr);
        if (period >= 1 && period <= 6) {
          result.push({ day, period });
        }
      }
    } else {
      i++;
    }
  }

  return result;
};

// ─── 종료일 / 세션 계산 ───

const DAY_MAP = { '월': 1, '화': 2, '수': 3, '목': 4, '금': 5, '토': 6, '일': 0 };

/**
 * 스케줄 문자열에서 수업 요일 번호 배열 추출
 * @param {string} scheduleStr
 * @returns {number[]}
 */
function getClassDays(scheduleStr) {
  const schedule = parseScheduleString(scheduleStr);
  return schedule.map(s => DAY_MAP[s.day]).filter(d => d !== undefined);
}

/**
 * Calculate end date based on start date, total sessions, schedule, and optional holding periods
 * @param {Date} startDate
 * @param {number} totalSessions
 * @param {string} scheduleStr
 * @param {Array|Object|null} holdingRanges
 * @param {Array} firebaseHolidays
 * @param {Array<string>} countedHolidayDates - 보강으로 소진한 휴일 원수업일(YYYY-MM-DD)
 * @returns {Date|null}
 */
function calculateEndDate(startDate, totalSessions, scheduleStr, holdingRanges = null, firebaseHolidays = [], countedHolidayDates = []) {
  if (!startDate || !scheduleStr || !totalSessions) return null;

  const classDays = getClassDays(scheduleStr);
  if (classDays.length === 0) return null;
  const countedHolidaySet = new Set(countedHolidayDates || []);

  // 홀딩 기간을 배열로 정규화
  const holdingRangesArray = holdingRanges
    ? (Array.isArray(holdingRanges) ? holdingRanges : [holdingRanges])
    : [];

  let sessionCount = 0;
  const current = new Date(startDate);
  current.setHours(0, 0, 0, 0);
  let maxIterations = 365;

  while (sessionCount < totalSessions && maxIterations > 0) {
    maxIterations--;

    if (classDays.includes(current.getDay())) {
      const isHoliday = isHolidayDate(current, firebaseHolidays);
      const isCountedHoliday = isHoliday && countedHolidaySet.has(formatDateToISO(current));
      const isInHoldingPeriod = holdingRangesArray.some(range =>
        range && isSameOrAfter(current, range.start) && isSameOrBefore(current, range.end)
      );

      if ((!isHoliday || isCountedHoliday) && !isInHoldingPeriod) {
        sessionCount++;
        if (sessionCount === totalSessions) {
          return new Date(current);
        }
      }
    }
    current.setDate(current.getDate() + 1);
  }

  return null;
}

/**
 * Calculate end date with Firebase custom holidays support
 * @param {Date} startDate
 * @param {number} totalSessions
 * @param {string} scheduleStr
 * @param {Array} firebaseHolidays
 * @param {Array<string>} absenceDates - YYYY-MM-DD 형식
 * @returns {Date|null}
 */
export const calculateEndDateWithHolidays = (startDate, totalSessions, scheduleStr, firebaseHolidays = [], absenceDates = []) => {
  let holdingRanges = null;
  if (absenceDates && absenceDates.length > 0) {
    holdingRanges = absenceDates.map(dateStr => {
      const d = new Date(dateStr + 'T00:00:00');
      return { start: d, end: d };
    });
  }
  return calculateEndDate(startDate, totalSessions, scheduleStr, holdingRanges, firebaseHolidays);
};

/**
 * 시작일부터 endDate까지 완료된 수업 횟수 계산 (홀딩 기간·공휴일·결석일 제외)
 * excludeDates: 'YYYY-MM-DD' 배열 (E열 결석 등 종료일을 뒤로 민 날 — 세면 안 됨)
 */
function calculateCompletedSessions(startDate, endDate, scheduleStr, holdingRange = null, firebaseHolidays = [], excludeDates = []) {
  if (!startDate || !scheduleStr || startDate > endDate) return 0;

  const classDays = getClassDays(scheduleStr);
  if (classDays.length === 0) return 0;

  const excluded = new Set(excludeDates);
  let count = 0;
  const current = new Date(startDate);

  while (current <= endDate) {
    if (classDays.includes(current.getDay())) {
      const isInHoldingPeriod = holdingRange &&
        current >= holdingRange.start &&
        current <= holdingRange.end;
      const holiday = isHolidayDate(current, firebaseHolidays);

      if (!isInHoldingPeriod && !holiday && !excluded.has(formatDateToISO(current))) {
        count++;
      }
    }
    current.setDate(current.getDate() + 1);
  }

  return count;
}

/**
 * 학생 데이터에서 총 세션 수 계산
 * @param {number} weeklyFrequency
 * @param {Object} holdingInfo - parseHoldingStatus 결과
 * @returns {number}
 */
function getTotalSessions(weeklyFrequency, holdingInfo) {
  return weeklyFrequency * 4 * holdingInfo.months;
}

// ─── 학생 조회 ───

/**
 * 구글 시트에서 이름으로 수강생 찾기
 * @param {string} studentName
 * @param {number} year
 * @param {number} month
 * @returns {Promise<Object|null>}
 */
export const getStudentByName = async (studentName, year = null, month = null) => {
  const students = await getAllStudents(year, month);
  const allMatches = students.filter(s => s['이름'] === studentName);

  if (allMatches.length === 0) {
    console.warn(`Student "${studentName}" not found in Google Sheets`);
    return null;
  }

  // 같은 시트에 동일 이름이 여러 행 있으면, 오늘 기준 활성 등록을 우선 반환
  if (allMatches.length > 1) {
    const result = pickActiveRegistration(allMatches);
    console.log(`✅ Found student (multiple registrations): ${studentName}`, result);
    return result;
  }

  console.log(`✅ Found student: ${studentName}`, allMatches[0]);
  return allMatches[0];
};

/**
 * 동일 이름의 여러 등록 중 현재 활성 등록을 선택하고 다음 등록 정보를 _nextRegistration으로 첨부
 * @param {Array} registrations - 같은 이름의 등록 배열
 * @returns {Object} - 현재 활성 등록 (+ _nextRegistration)
 */
function pickActiveRegistration(registrations) {
  registrations = preferScheduledRegistrations(registrations, getStudentField);
  const today = new Date();
  today.setHours(0, 0, 0, 0);

  // 시작날짜 기준 정렬
  const sorted = [...registrations].sort((a, b) => {
    const startA = parseSheetDate(getStudentField(a, '시작날짜'));
    const startB = parseSheetDate(getStudentField(b, '시작날짜'));
    if (!startA) return 1;
    if (!startB) return -1;
    return startA - startB;
  });

  // 오늘이 수강 기간 내인 등록 찾기
  let activeIdx = -1;
  for (let i = 0; i < sorted.length; i++) {
    const start = parseSheetDate(getStudentField(sorted[i], '시작날짜'));
    const end = parseSheetDate(getStudentField(sorted[i], '종료날짜'));
    if (start && end) {
      start.setHours(0, 0, 0, 0);
      end.setHours(0, 0, 0, 0);
      if (today >= start && today <= end) {
        activeIdx = i;
        break;
      }
    }
  }

  // 활성 등록이 없으면, 가장 최근 시작하는 등록 (아직 시작 전 포함)
  if (activeIdx === -1) {
    // 아직 시작 전인 등록 중 가장 가까운 것
    for (let i = 0; i < sorted.length; i++) {
      const start = parseSheetDate(getStudentField(sorted[i], '시작날짜'));
      if (start && start > today) {
        activeIdx = i;
        break;
      }
    }
    // 그것도 없으면 마지막(가장 최근) 등록
    if (activeIdx === -1) activeIdx = sorted.length - 1;
  }

  const active = { ...sorted[activeIdx] };

  // 등록별 시간표·홀딩·결석 정보를 보존한다. 합산은 현재+미리 등록만 사용한다.
  // 원본/캐시 객체를 변경하거나 메타데이터를 재귀로 붙이지 않는다.
  const registrationCopy = row => ({
    ...Object.fromEntries(Object.entries(row)
      .filter(([key]) => !['_prevRegistration', '_nextRegistration', '_upcomingRegistrations'].includes(key))),
    // 기존 next/prev 소비자는 줄바꿈 없는 키를 직접 읽으므로 정규화 계약을 유지한다.
    ...Object.fromEntries(['시작날짜', '종료날짜', '요일 및 시간', '주횟수', '특이사항',
      '홀딩 사용여부', '홀딩 시작일', '홀딩 종료일'].map(key => [key, getStudentField(row, key)])),
  });
  if (activeIdx > 0) active._prevRegistration = registrationCopy(sorted[activeIdx - 1]);
  active._upcomingRegistrations = sorted.slice(activeIdx + 1).map(registrationCopy);
  if (active._upcomingRegistrations.length) active._nextRegistration = active._upcomingRegistrations[0];

  console.log(`📅 pickActiveRegistration: ${sorted.length}개 등록 중 #${activeIdx} 선택 (시작: ${getStudentField(active, '시작날짜')})`);
  return active;
}

/**
 * 여러 시트에서 학생 찾기 (±2개월 윈도우 → 필요 시 전체 시트 폴백)
 *
 * requireActive(기본 true): 윈도우에서 찾았더라도 **오늘 활성인** 등록이 없으면 전체를
 * 다시 읽는다. 장기(2~3개월) 등록 행은 결제한 달 시트에 남아 윈도우 밖일 수 있고,
 * 그때 인접 달의 미리등록을 활성으로 오인하면 안 되기 때문 — 학생 로그인·대시보드용.
 *
 * requireActive=false: 윈도우에서 **아무것도 못 찾았을 때만** 폴백한다.
 * **재등록 검색용.** 재등록은 직전 수강이 끝나고 며칠 뒤에 이뤄져서(실측 중앙값 5일,
 * 75%가 8일 이내) '오늘 활성'은 거의 항상 false지만, 직전 등록 행 자체는 최근 시트에
 * 그대로 있다. 실제 재등록 421건을 재보니 **75.8%가 윈도우 안에 행이 있어 폴백이 불필요**했고
 * 정말 필요한 건 10.7%(오래 쉬었다 돌아온 경우)뿐이었다. 재등록 폼은 직전 등록의
 * 주횟수·요일·연락처·종료일만 있으면 되고, 활성 등록이 없을 때 pickActiveRegistration이
 * 가장 최근 등록을 고르므로 윈도우만으로 충분하다.
 *
 * @param {string} studentName
 * @param {{requireActive?: boolean}} [opts]
 * @returns {Promise<Object|null>} - { student, year, month, foundSheetName }
 */
export const findStudentAcrossSheets = async (studentName, { requireActive = true } = {}) => {
  const today = new Date();
  const currentYear = today.getFullYear();
  const currentMonth = today.getMonth() + 1;

  const allMatches = [];

  // 현재 월 ±2개월만 병렬 검색 (미리 등록은 인접 월에 있음)
  const searchMonths = [];
  for (let i = -2; i <= 2; i++) {
    const searchDate = new Date(currentYear, currentMonth - 1 + i, 1);
    searchMonths.push({ year: searchDate.getFullYear(), month: searchDate.getMonth() + 1 });
  }

  // 윈도우 5개 시트를 캐시·dedup·batchGet으로 1회에 읽음 (기존: 5회 개별 읽기)
  const windowSheetNames = searchMonths.map(({ year, month }) => getSheetNameByYearMonth(year, month));
  const windowMap = await readStudentSheets(windowSheetNames);
  searchMonths.forEach(({ year, month }) => {
    const foundSheetName = getSheetNameByYearMonth(year, month);
    (windowMap.get(foundSheetName) || [])
      .filter(s => s['이름'] === studentName)
      .forEach(student => {
        student._foundSheetName = foundSheetName;
        allMatches.push({ student, year, month, foundSheetName });
      });
  });

  // 장기(2~3개월) 등록의 행은 "등록(결제)한 달" 시트에 남아 있어, 현재 월에서 2개월 넘게
  // 떨어진 시트에 있을 수 있다. (예: 2월 시트에 3~6월 수강 등록 행)
  // 이 경우 ±2개월 윈도우가 '오늘 활성인 등록'을 놓치고, 인접 달에 있는 '미리 등록(미래 등록)'을
  // 활성으로 오인한다 → ①아예 못 찾았거나 ②윈도우 안에 오늘 활성 등록이 없으면 전체 시트로 폴백.
  const hasActiveMatch = allMatches.some(m => studentRegistrationCoversDate(m.student, today));
  if (allMatches.length === 0 || (requireActive && !hasActiveMatch)) {
    console.warn(`⚠️ "${studentName}" ±2개월 윈도우에서 못 찾음${requireActive ? '(또는 오늘 활성 등록 없음)' : ''} — 전체 시트 스캔으로 보강`);
    try {
      const allSheets = await getAllSheetNames();
      const windowSet = new Set(windowSheetNames); // 윈도우에서 이미 읽은 시트 제외(중복 방지)
      const studentSheets = allSheets
        .filter(name => name.startsWith('등록생 목록('))
        .filter(name => !windowSet.has(name));

      // 남은 시트들도 캐시·dedup·batchGet으로 1회에 읽음 (기존: 시트당 개별 읽기)
      const fallbackMap = await readStudentSheets(studentSheets);
      studentSheets.forEach(foundSheetName => {
        const match = foundSheetName.match(/등록생 목록\((\d+)년(\d+)월\)/);
        if (!match) return;
        const year = parseInt(match[1]) + 2000;
        const month = parseInt(match[2]);
        (fallbackMap.get(foundSheetName) || [])
          .filter(s => s['이름'] === studentName)
          .forEach(student => {
            student._foundSheetName = foundSheetName;
            allMatches.push({ student, year, month, foundSheetName });
          });
      });
    } catch (err) {
      console.warn('전체 시트 폴백 검색 실패:', err);
      // 불완전한 검색 결과로 미래 등록을 현재 수강 정보처럼 반환하지 않는다.
      throw err;
    }

    if (allMatches.length === 0) {
      console.warn(`❌ Student "${studentName}" not found in any sheet`);
      return null;
    }
    console.log(`✅ 전체 시트 스캔 후 "${studentName}" 등록 ${allMatches.length}건 확보`);
  }

  // 정지 중(오늘 수강 중인 등록 없음)이면 정지 등록 전체 합계를 대표 행에 실어 준다.
  // 예전엔 정지 행 하나가 그대로 넘어가 수강생 화면에 엉뚱한 기간·횟수가 보였다.
  const pausedMatches = allMatches.filter(m => isPausedRegistration(m.student));
  if (pausedMatches.length && !allMatches.some(m => studentRegistrationCoversDate(m.student, today))) {
    const summary = summarizePausedRegistrations(pausedMatches.map(m => m.student), today);
    const info = pausedMatches.find(m => m.student === summary._pausedBase) || pausedMatches[0];
    delete summary._pausedBase;
    return { student: summary, year: info.year, month: info.month, foundSheetName: info.foundSheetName };
  }

  if (allMatches.length === 1) {
    console.log(`✅ Found student "${studentName}" in ${allMatches[0].foundSheetName}`);
    return allMatches[0];
  }

  // 여러 등록 중 활성 등록 선택
  const allStudents = allMatches.map(m => m.student);
  const activeStudent = pickActiveRegistration(allStudents);

  // 활성 학생의 시트 정보 찾기
  const matchInfo = allMatches.find(m =>
    m.student._rowIndex === activeStudent._rowIndex &&
    m.student._foundSheetName === (activeStudent._foundSheetName || m.foundSheetName)
  ) || allMatches[0];

  console.log(`✅ Found student "${studentName}" (active registration) in ${matchInfo.foundSheetName}`);
  return { student: activeStudent, year: matchInfo.year, month: matchInfo.month, foundSheetName: matchInfo.foundSheetName };
};

/**
 * Get all student data from the sheet
 * @param {number} year
 * @param {number} month
 */
export const getAllStudents = async (year = null, month = null) => {
  const foundSheetName = resolveSheetName(year, month);
  console.log(`📖 Reading data from sheet: "${foundSheetName}"`);
  const map = await readStudentSheets([foundSheetName]);
  const parsedData = map.get(foundSheetName) || [];
  console.log(`✨ Parsed ${parsedData.length} students`);
  return parsedData;
};

/**
 * Get all students from all available sheets
 * @returns {Promise<Array>}
 */
export const getAllStudentsFromAllSheets = async () => {
  console.log('🔍 Fetching students from all available sheets...');

  const sheets = await getAllSheetNames();
  console.log('📊 Available sheets:', sheets);

  // 존재하는 전 월 시트를 다 읽으면 매달 로딩이 느려진다 → 최근 창(-6~+2개월)만 읽는다
  const studentSheets = filterRecentStudentSheets(sheets.filter(name => name.startsWith('등록생 목록(')));
  console.log('📋 Student sheets found (recent window):', studentSheets);

  if (studentSheets.length === 0) {
    console.warn('⚠️ No student sheets found');
    return [];
  }

  // 캐시·dedup·batchGet 묶음 읽기 (할당량 절약)
  // 장기 정지는 결제월 창 밖에서도 잔여가 살아 있다. 오래된 시트는 B:H만
  // 현재 창과 한 요청으로 묶어 읽고, 정지 행만 추가한다(매출/연락처 전체 로드 금지).
  // 따로 보내면 쉬던 서버를 하나 더 깨워 코치 첫 화면이 그만큼 늦어진다.
  const olderSheets = sheets.filter(name => name.startsWith('등록생 목록(') && !studentSheets.includes(name));
  const [sheetMap, olderMap] = await readStudentSheetGroups([
    { sheetNames: studentSheets },
    { sheetNames: olderSheets, pausedOnly: true },
  ]);
  const oldPaused = olderSheets.flatMap(name => olderMap.get(name) || []);
  const allStudents = [...studentSheets.flatMap(name => sheetMap.get(name) || []), ...oldPaused];
  console.log(`✨ Total students loaded from all sheets: ${allStudents.length}`);

  // 같은 이름의 수강생이 여러 시트/행에 있으면 현재 활성 등록을 우선 유지
  // 이전 등록의 종료날짜를 _prevEndDate로 보존 (시작지연 판단용)
  const parseSheetMonth = (sheetName) => {
    const match = sheetName.match(/등록생 목록\((\d+)년(\d+)월\)/);
    if (!match) return 0;
    const year = parseInt(match[1]) + 2000;
    const month = parseInt(match[2]);
    return year * 100 + month; // e.g., 202603
  };

  const today = new Date();
  today.setHours(0, 0, 0, 0);

  // 이름별로 모든 등록을 모음
  const byName = {};
  allStudents.forEach(student => {
    const name = student['이름'];
    if (!name) return;
    if (!byName[name]) byName[name] = [];
    byName[name].push({ ...student, _sheetOrder: parseSheetMonth(student._foundSheetName || '') });
  });

  const latestByName = {};
  Object.entries(byName).forEach(([name, registrations]) => {
    // 시간표가 비워진 지난 등록도 실제 다닌 기간이므로 아래에서 거르기 전에 센다.
    const registeredMonths = sumRegisteredMonths(registrations.map(row => ({
      type: getStudentField(row, '신규/재등록'),
      start: parseSheetDate(getStudentField(row, '시작날짜')),
      months: parseHoldingStatus(getStudentField(row, '홀딩 사용여부')).months,
    })), today);
    const paused = registrations.filter(isPausedRegistration);
    if (paused.length && !registrations.some(row => studentRegistrationCoversDate(row, today))) {
      // 원본 H는 유지한다. 합계를 등록별 편집 입력에 섞지 않는다.
      const summary = summarizePausedRegistrations(paused, today);
      delete summary._pausedBase;
      latestByName[name] = summary;
      return;
    }
    registrations = preferScheduledRegistrations(registrations, getStudentField);
    // 0회 정지 행이 정상 등록을 대표하여 가리지 않도록 제외한다.
    registrations = registrations.filter(row => !(String(getStudentField(row, '종료날짜')).trim() === '0회'
      && !String(getStudentField(row, '요일 및 시간')).trim()));
    if (!registrations.length) return;
    if (registrations.length === 1) {
      latestByName[name] = { ...registrations[0], _registeredMonths: registeredMonths };
      return;
    }

    // 날짜를 한 번만 파싱하여 캐싱
    registrations.forEach(r => {
      r._parsedStart = parseSheetDate(getStudentField(r, '시작날짜'));
      r._parsedEnd = parseSheetDate(getStudentField(r, '종료날짜'));
      if (r._parsedStart) r._parsedStart.setHours(0, 0, 0, 0);
      if (r._parsedEnd) r._parsedEnd.setHours(0, 0, 0, 0);
    });

    // 시작날짜 기준 정렬
    registrations.sort((a, b) => {
      if (!a._parsedStart) return 1;
      if (!b._parsedStart) return -1;
      return a._parsedStart - b._parsedStart;
    });

    // 오늘이 수강 기간 내인 등록 찾기.
    // 여러 행이 오늘을 포함하면(옛 시트의 중복/예전 행 vs 현재 시트의 최신 행)
    // "가장 최근 시트(=근본 소스)"의 등록을 우선 — 같은 시트면 더 늦게 시작한 등록.
    // (옛 시트 행이 현재 시트의 최신 등록을 덮어써 날짜가 어긋나던 문제 해결)
    let activeIdx = -1;
    for (let i = 0; i < registrations.length; i++) {
      const { _parsedStart: start, _parsedEnd: end } = registrations[i];
      if (!(start && end && today >= start && today <= end)) continue;
      if (activeIdx === -1) { activeIdx = i; continue; }
      const cur = registrations[activeIdx];
      const curOrder = cur._sheetOrder || 0;
      const iOrder = registrations[i]._sheetOrder || 0;
      if (iOrder > curOrder || (iOrder === curOrder && registrations[i]._parsedStart > cur._parsedStart)) {
        activeIdx = i;
      }
    }

    // 활성 등록이 없으면: 미래 등록 우선, 없으면 가장 최근 등록
    if (activeIdx === -1) {
      const futureIdx = registrations.findIndex(r => r._parsedStart && r._parsedStart > today);

      if (futureIdx !== -1) {
        activeIdx = futureIdx;
      } else {
        activeIdx = registrations.length - 1;
      }
    }

    // 대표 행이 아닌 시작 전(미리) 등록의 미결제 — 코치 할 일의 '미결제' 목록용.
    const unpaidUpcoming = registrations.filter((r, index) => index !== activeIdx && r._parsedStart > today
      && String(getStudentField(r, '결제유무') || '').trim().toUpperCase() === 'X');

    // 캐싱된 파싱 결과 정리
    registrations.forEach(r => { delete r._parsedStart; delete r._parsedEnd; });

    const active = registrations[activeIdx];
    active._registeredMonths = registeredMonths;
    if (unpaidUpcoming.length) active._unpaidUpcoming = unpaidUpcoming;

    // 이전 등록(직전)의 종료날짜 보존
    if (activeIdx > 0) {
      const prev = registrations[activeIdx - 1];
      active._prevEndDate = getStudentField(prev, '종료날짜');
      active._prevSchedule = getStudentField(prev, '요일 및 시간');
      // 재등록 공백 기간의 '오늘 마지막 수업' 줄에 직전 등록 금액을 보이기 위해(2026-12-18 수강생27)
      active._prevPayment = totalPayment(prev);
    }

    // 다음(미리) 등록이 있으면 메타데이터를 보존한다.
    // _nextStartDate는 이미 재등록한 학생을 '재등록 지연'으로 오탐하지 않게 한다.
    // _nextSchedule은 다음 등록 시간표이며, 신규 여석은 현재 D열과 이 값을 모두 찬 자리로 센다.
    if (activeIdx < registrations.length - 1) {
      active._nextStartDate = getStudentField(registrations[activeIdx + 1], '시작날짜');
      active._nextSchedule = getStudentField(registrations[activeIdx + 1], '요일 및 시간');
    }

    latestByName[name] = active;
  });

  const deduplicatedStudents = Object.values(latestByName).map(({ _sheetOrder, _prevSheetOrder, ...student }) => student);
  console.log(`🧹 Deduplicated: ${allStudents.length} → ${deduplicatedStudents.length} students`);

  return deduplicatedStudents;
};

// ─── 수강권 통계 / 출석 내역 ───

/**
 * 수강생 데이터로부터 수강권 통계 계산
 * @param {Object} student
 * @returns {Object|null}
 */
const calculateRegistrationStats = (student, firebaseHolidays = [], { holdings = [], makeups } = {}) => {
  if (!student) return null;

  const startDateStr = getStudentField(student, '시작날짜');
  const endDateStr = getStudentField(student, '종료날짜');
  const scheduleStr = getStudentField(student, '요일 및 시간');
  const weeklyFrequencyStr = getStudentField(student, '주횟수');
  const holdingStatusStr = getStudentField(student, '홀딩 사용여부') ||
    getStudentField(student, '홀딩 상태') ||
    getStudentField(student, '홀딩사용여부');

  const holdingInfo = parseHoldingStatus(holdingStatusStr);

  // E열 결석일은 종료일을 그만큼 뒤로 민 날이므로 수업 회차로 세면 안 된다
  // (안 빼면 남은회차가 부풀어 출석 수가 깎이고, 심하면 0으로 바닥침)
  const absenceDates = parseAbsenceDatesFromNotes(getStudentField(student, '특이사항'));
  const contractChange = readContractChange(getStudentField(student, '특이사항'));
  const effectiveMakeups = makeups ?? contractChange?.reservations ?? [];
  const registrationHoldings = getRegistrationHoldings(student, holdings, effectiveMakeups);


  const startDate = parseSheetDate(startDateStr);
  const today = new Date();
  today.setHours(0, 0, 0, 0);

  const weeklyFrequency = parseInt(weeklyFrequencyStr) || 2;
  const totalSessions = getTotalSessions(weeklyFrequency, holdingInfo);

  const holdingUsed = holdingInfo.isCurrentlyUsed;
  const usedHolding = Math.min(holdingInfo.total, Math.max(holdingInfo.used, registrationHoldings.length));
  const remainingHolding = Math.max(0, holdingInfo.total - usedHolding);

  // 홀딩 기간 정보
  let holdingRange = null;
  const holdingStartDate = parseSheetDate(getStudentField(student, '홀딩 시작일'));
  const holdingEndDate = parseSheetDate(getStudentField(student, '홀딩 종료일'));
  if (holdingUsed && holdingStartDate && holdingEndDate) {
    holdingRange = { start: holdingStartDate, end: holdingEndDate };
  }

  // H열 종료날짜 우선, 없으면 JS 재계산
  let endDate = parseSheetDate(endDateStr);
  if (!endDate && startDate && scheduleStr) {
    endDate = calculateEndDate(startDate, totalSessions, scheduleStr, holdingRange);
  }

  let completedSessions, remainingSessions;

  if (endDate) {
    if (today >= endDate) {
      remainingSessions = 0;
      completedSessions = totalSessions;
    } else if (!startDate || today < startDate) {
      remainingSessions = totalSessions;
      completedSessions = 0;
    } else {
      const tomorrow = new Date(today);
      tomorrow.setDate(tomorrow.getDate() + 1);
      remainingSessions = Math.min(
        totalSessions,
        calculateCompletedSessions(tomorrow, endDate, scheduleStr, holdingRange, firebaseHolidays, absenceDates)
      );
      completedSessions = Math.max(0, totalSessions - remainingSessions);
    }
  } else {
    completedSessions = Math.min(
      totalSessions,
      calculateCompletedSessions(startDate, today, scheduleStr, holdingRange, firebaseHolidays, absenceDates)
    );
    remainingSessions = Math.max(0, totalSessions - completedSessions);
  }

  if (contractChange && startDate && endDate && today >= startDate) {
    // 계약변경은 변경 전 시간표·선택 홀딩·기예약 보강을 같이 사용한다.
    const tomorrow = new Date(today);
    if (todaySessionDone(scheduleOnDate(student, formatDateToISO(today), getStudentField), new Date())) tomorrow.setDate(tomorrow.getDate() + 1);
    const excluded = new Set(absenceDates);
    const heldOn = iso => (holdingRange && iso >= formatDateToISO(holdingRange.start) && iso <= formatDateToISO(holdingRange.end)) ||
      registrationHoldings.some(h => h.holdingDates?.length ? h.holdingDates.includes(iso) : iso >= h.startDate && iso <= h.endDate);
    const regularOn = (date, period) => {
      const iso = formatDateToISO(date);
      return date >= tomorrow && date <= endDate && !excluded.has(iso) && !heldOn(iso) && !isHolidayDate(date, firebaseHolidays) &&
        parseScheduleString(scheduleOnDate(student, iso, getStudentField)).some(s => DAY_MAP[s.day] === date.getDay() && (!period || s.period === Number(period)));
    };
    remainingSessions = 0;
    for (let day = new Date(tomorrow), guard = 0; day <= endDate && guard++ < 1500; day.setDate(day.getDate() + 1)) {
      if (regularOn(day)) remainingSessions++;
    }
    const seenMakeups = new Set();
    for (const makeup of effectiveMakeups) {
      const original = parseSheetDate(makeup.originalClass?.date), moved = parseSheetDate(makeup.makeupClass?.date);
      const key = `${makeup.originalClass?.date}/${makeup.originalClass?.period}`;
      if (seenMakeups.has(key) || !['active', 'completed'].includes(makeup.status) || !original || !moved ||
          original < startDate || original > endDate || heldOn(formatDateToISO(moved))) continue;
      seenMakeups.add(key);
      if (regularOn(original, makeup.originalClass.period)) remainingSessions--;
      if (moved > today || (moved.getTime() === today.getTime() && !todaySessionDone(`${Object.keys(DAY_MAP).find(day => DAY_MAP[day] === moved.getDay())}${makeup.makeupClass.period}`, new Date()))) remainingSessions++;
    }
    remainingSessions = Math.max(0, Math.min(totalSessions, remainingSessions));
    completedSessions = totalSessions - remainingSessions;
  }

  return {
    studentName: getStudentField(student, '이름'),
    startDate: formatDateToISO(startDate),
    endDate: formatDateToISO(endDate),
    weeklyFrequency,
    totalSessions,
    completedSessions,
    remainingSessions,
    remainingHolding,
    totalHolding: holdingInfo.total,
    usedHolding,
    registrationMonths: holdingInfo.months,
    schedule: scheduleStr,
    attendanceCount: Math.max(0, completedSessions),
    totalClasses: totalSessions,
    holdingStartDate: formatDateToISO(holdingStartDate),
    holdingEndDate: formatDateToISO(holdingEndDate),
    isCurrentlyHolding: holdingUsed,
  };
};

// 한 행의 다개월 등록과 여러 행으로 나눈 미리 등록을 같은 기준으로 합산한다.
export const calculateMembershipStats = (student, firebaseHolidays = [], options = {}) => {
  if (!student) return null;
  const stats = getMembershipRegistrations(student)
    .map(registration => calculateRegistrationStats(registration, firebaseHolidays, options));
  const result = { ...stats[0] };
  for (const key of ['totalSessions', 'completedSessions', 'remainingSessions', 'remainingHolding',
    'totalHolding', 'usedHolding', 'registrationMonths', 'attendanceCount', 'totalClasses']) {
    result[key] = stats.reduce((sum, registration) => sum + registration[key], 0);
  }
  result.endDate = stats.map(registration => registration.endDate).filter(Boolean).sort().at(-1) || '';
  return result;
};

/**
 * 출석 내역 생성
 * @param {Object} student
 * @returns {Array}
 */
const generateRegistrationAttendanceHistory = (student, firebaseHolidays = []) => {
  if (!student) return [];

  const startDateStr = getStudentField(student, '시작날짜');
  const scheduleStr = getStudentField(student, '요일 및 시간');
  const holdingStatusStr = getStudentField(student, '홀딩 사용여부');
  const holdingStartStr = getStudentField(student, '홀딩 시작일');
  const holdingEndStr = getStudentField(student, '홀딩 종료일');
  const makeupScheduleStr = getStudentField(student, '보강 요일 및 시간');
  const makeupDateStr = getStudentField(student, '보강 날짜');

  const holdingInfo = parseHoldingStatus(holdingStatusStr);

  const history = [];
  const today = new Date();
  today.setHours(0, 0, 0, 0);

  const startDate = parseSheetDate(startDateStr);
  const endDate = parseSheetDate(getStudentField(student, '종료날짜'));
  const absenceDates = new Set(parseAbsenceDatesFromNotes(getStudentField(student, '특이사항')));
  if (startDate && scheduleStr) {
    const classDaysFor = (date) => parseScheduleString(scheduleOnDate(student, date, getStudentField)).map(s => ({
      day: DAY_MAP[s.day],
      dayName: s.day,
      period: s.period
    })).filter(c => c.day !== undefined);

    const holdingStart = holdingInfo.isCurrentlyUsed ? parseSheetDate(holdingStartStr) : null;
    const holdingEnd = holdingInfo.isCurrentlyUsed ? parseSheetDate(holdingEndStr) : null;

    const current = new Date(startDate);
    while (current <= today && (!endDate || current <= endDate)) {
      const dayOfWeek = current.getDay();
      const classInfo = classDaysFor(formatDateToISO(current)).find(c => c.day === dayOfWeek);

      if (classInfo) {
        if (isHolidayDate(current, firebaseHolidays) || absenceDates.has(formatDateToISO(current))) {
          current.setDate(current.getDate() + 1);
          continue;
        }

        if (holdingStart && holdingEnd &&
          current >= holdingStart && current <= holdingEnd) {
          current.setDate(current.getDate() + 1);
          continue;
        }

        history.push({
          date: formatDateToISO(current),
          period: `${classInfo.period}교시`,
          type: '정규',
          status: '출석'
        });
      }

      current.setDate(current.getDate() + 1);
    }
  }

  if (makeupDateStr && makeupScheduleStr) {
    const makeupDate = parseSheetDate(makeupDateStr);
    if (makeupDate && makeupDate <= today) {
      const makeupSchedule = parseScheduleString(makeupScheduleStr);
      if (makeupSchedule.length > 0) {
        history.push({
          date: formatDateToISO(makeupDate),
          period: `${makeupSchedule[0].period}교시`,
          type: '보강',
          status: '출석'
        });
      }
    }
  }

  history.sort((a, b) => new Date(b.date) - new Date(a.date));

  // ponytail: 자르지 않고 전부 반환 — 홀딩/보강 제외는 StudentInfo에서 하므로 여기서 자르면 그만큼 줄이 사라진다
  return history;
};

export const generateAttendanceHistory = (student, firebaseHolidays = []) => {
  const history = getMembershipRegistrations(student)
    .flatMap(registration => generateRegistrationAttendanceHistory(registration, firebaseHolidays));
  const unique = new Map(history.map(record => [`${record.date}/${record.period}/${record.type}`, record]));
  return [...unique.values()].sort((a, b) => b.date.localeCompare(a.date));
};

// ─── 학생 데이터 업데이트 ───

/**
 * Update student data (주횟수, 요일 및 시간, 홀딩 정보)
 * @param {number} rowIndex - 0-based data row index
 * @param {Object} studentData - fields to update
 * @param {number} year
 * @param {number} month
 */
export const updateStudentData = async (rowIndex, studentData, year = null, month = null) => {
  let foundSheetName;
  if (studentData._foundSheetName) {
    foundSheetName = studentData._foundSheetName;
    console.log(`📍 Using sheet name from student data: ${foundSheetName}`);
  } else {
    foundSheetName = resolveSheetName(year, month);
  }

  const actualRow = rowIndex + 3;
  console.log(`📝 Updating student data for row ${actualRow} in sheet ${foundSheetName}`);

  const columnMap = {
    '주횟수': 'C',
    '요일 및 시간': 'D',
    '시작날짜': 'G',
    '종료날짜': 'H',
    '홀딩 사용여부': 'M',
    '홀딩\n사용여부': 'M',
    '홀딩 시작일': 'N',
    '홀딩\n시작일': 'N',
    '홀딩 종료일': 'O',
    '홀딩\n종료일': 'O'
  };

  // 한 행의 인접 셀들을 필드마다 따로 쓰면 왕복이 필드 수만큼 난다(수정 폼은 학생 객체를
  // 통째로 넘겨서 보통 7칸) → batchUpdate 1회로 묶는다.
  const updates = [];
  for (const [field, value] of Object.entries(studentData)) {
    if (columnMap[field] && value !== undefined) {
      updates.push({ range: `${foundSheetName}!${columnMap[field]}${actualRow}`, values: [[value]] });
    }
  }
  if (updates.length > 0) await batchUpdateSheet(updates);

  console.log(`✨ Successfully updated student data for row ${actualRow} (${updates.length}칸, 왕복 1회)`);
};

// ─── 일시정지 (수강 일시정지) ───

/**
 * from~end(양끝 포함) 사이 수업일 수. 공휴일 제외.
 * ponytail: 미래 홀딩 범위는 미고려 — 드묾, 코치가 숫자 보정. 필요시 holdingRanges 인자 추가.
 */
export const countRemainingSessions = (fromDate, endDate, scheduleStr, firebaseHolidays = []) => {
  const classDays = getClassDays(scheduleStr);
  if (!classDays.length || !fromDate || !endDate) return 0;
  const cur = new Date(fromDate); cur.setHours(0, 0, 0, 0);
  const end = new Date(endDate); end.setHours(0, 0, 0, 0);
  let count = 0, guard = 0;
  while (cur <= end && guard++ < 400) {
    if (classDays.includes(cur.getDay()) && !isHolidayDate(cur, firebaseHolidays)) count++;
    cur.setDate(cur.getDate() + 1);
  }
  return count;
};

/**
 * 오늘 그 수강생 수업이 이미 끝났는지 (오늘 마지막 교시 종료시각 경과 여부).
 * 오늘이 수업일이 아니면 false.
 */
export const todaySessionDone = (scheduleStr, now = new Date()) => {
  const todays = parseScheduleString(scheduleStr).filter(s => DAY_MAP[s.day] === now.getDay());
  if (!todays.length) return false;
  const nowMin = now.getHours() * 60 + now.getMinutes();
  const lastEnd = Math.max(...todays.map(s => {
    const p = PERIODS.find(x => x.id === s.period);
    if (!p) return 0;
    const dur = p.type === 'free' ? 120 : 90;  // 3교시(자율)만 2시간, 나머지 90분
    return p.startHour * 60 + p.startMinute + dur;
  }));
  return nowMin >= lastEnd;
};

/** date 이후(포함) scheduleStr의 첫 수업일. (재개 시작일 보정) */
export const firstClassDayOnOrAfter = (date, scheduleStr) => {
  const classDays = getClassDays(scheduleStr);
  const cur = new Date(date); cur.setHours(0, 0, 0, 0);
  for (let i = 0; i < 14 && classDays.length; i++) {
    if (classDays.includes(cur.getDay())) return new Date(cur);
    cur.setDate(cur.getDate() + 1);
  }
  return new Date(date);
};

const fmtYYMMDD = (d) => {
  const yy = String(d.getFullYear()).slice(2);
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${yy}${mm}${dd}`;
};

// 정지 시 원래 일정을 특이사항(E)에 보존하는 태그: [정지:주횟수/요일및시간/원래시작YYMMDD]
const PAUSE_TAG_RE = /\s*\[정지:([^/\]]*)\/([^/\]]*)\/([^\]]*)\]/;

/**
 * 같은 사람의 정지 행들(파싱된 학생 객체)을 원래 시작일 순으로 묶어 대표 객체 하나로 만든다.
 * `_pausedTotal`은 자율 전용 주간 차감까지 반영한 남은 횟수. 원본 H(종료날짜)는 건드리지 않는다.
 */
const summarizePausedRegistrations = (pausedRows, today = new Date()) => {
  const startKey = row => (String(getStudentField(row, '특이사항') || '').match(PAUSE_TAG_RE)?.[3]) || '99999999';
  const sorted = [...pausedRows].sort((a, b) => startKey(a).localeCompare(startKey(b)));
  const decay = applyFreeOnlyDecay(sorted.map(row => ({
    n: parseInt(getStudentField(row, '종료날짜'), 10) || 0,
    notes: String(getStudentField(row, '특이사항') || ''),
  })), today);
  return {
    ...sorted[0],
    _pausedBase: sorted[0],
    _pausedTotal: decay.total,
    _pausedCount: sorted.length,
    _freeOnly: decay.anchor ? { anchor: decay.anchor, nextDeduction: decay.nextDeduction, weeks: decay.weeks } : null,
  };
};

const normalizeResumeSchedule = (scheduleStr) => {
  const dayOrder = ['월', '화', '수', '목', '금'];
  const slots = parseScheduleString(scheduleStr)
    .filter(slot => dayOrder.includes(slot.day) && PERIODS.some(period => period.id === slot.period && period.type !== 'free'));

  if (!slots.length) throw new Error('재개할 시간표를 선택해주세요.');

  const uniqueDays = new Set(slots.map(slot => slot.day));
  if (uniqueDays.size !== slots.length) {
    throw new Error('같은 요일에는 한 교시만 선택할 수 있습니다.');
  }

  return [...slots]
    .sort((a, b) => dayOrder.indexOf(a.day) - dayOrder.indexOf(b.day) || a.period - b.period)
    .map(slot => `${slot.day}${slot.period}`)
    .join('');
};

/**
 * 이름으로 모든 등록생 시트의 해당 행을 순회 (헤더 인덱스 동봉).
 *
 * ⚠️ 시트를 하나씩 readSheetData 하지 말 것 — 탭 수(현재 15)만큼 왕복이 생겨
 * 왕복당 ≈0.7초씩 쌓인다(일시정지/재개 버튼이 12초 넘게 걸리던 원인).
 * findStudentInSheets와 같은 이유로 batchGet 1회로 읽는다.
 */
const eachStudentRowAcrossSheets = async (studentName, cb) => {
  const allSheets = await getAllSheetNames();
  const studentSheets = allSheets.filter(name => name.startsWith('등록생 목록('));
  const valueRanges = await batchReadSheetData(studentSheets.map(n => `${n}!A:R`));

  for (let si = 0; si < studentSheets.length; si++) {
    const sheetName = studentSheets[si];
    const rows = valueRanges[si]?.values;
    if (!rows || rows.length < 2) continue;
    const headers = rows[1];
    const col = (names) => { for (const n of names) { const i = headers.indexOf(n); if (i !== -1) return i; } return -1; };
    const idx = {
      name: col(['이름']),
      weekly: col(['주횟수']),
      schedule: col(['요일 및 시간', '요일 및\n시간', '요일및시간']),
      start: col(['시작날짜']),
      end: col(['종료날짜']),
      notes: col(['특이사항']),
    };
    if (idx.name === -1) continue;
    for (let r = 2; r < rows.length; r++) {
      if ((rows[r][idx.name] || '') !== studentName) continue;
      await cb({ sheetName, rowIdx: r, row: rows[r], idx });
    }
  }
};

const collectPausedStudentRows = async (studentName) => {
  const collected = [];
  await eachStudentRowAcrossSheets(studentName, async ({ sheetName, rowIdx, row, idx }) => {
    const schedule = idx.schedule !== -1 ? String(row[idx.schedule] || '') : '';
    const endStr = idx.end !== -1 ? String(row[idx.end] || '') : '';
    if (schedule.trim()) return;
    if (!/^\s*\d+\s*회\s*$/.test(endStr) || parseInt(endStr, 10) <= 0) return;

    const notes = idx.notes !== -1 ? String(row[idx.notes] || '') : '';
    const match = notes.match(PAUSE_TAG_RE);
    if (!match) return;

    collected.push({
      sheetName,
      sheetRow: rowIdx + 1,
      idx,
      origWeekly: match[1],
      origSchedule: match[2],
      origStartDigits: match[3] || '99999999',
      n: parseInt(endStr, 10),
      notes,
      restNotes: notes.replace(PAUSE_TAG_RE, '').trim(),
    });
  });
  collected.sort((a, b) => a.origStartDigits.localeCompare(b.origStartDigits));
  return collected;
};

/**
 * 정지 행 + 자율 전용 정산. 쓰기 경로(잔여 조정·재개·자율 전용 해제)는 이걸 쓴다.
 * 반환 rows의 n은 오늘까지의 주간 차감을 뺀 값, notes는 정산 후 특이사항(기준일을 이번 주로 당김).
 * 0회가 된 행은 rows에서 빠지고 settleUpdates로 '0회' + 태그 제거가 기록된다.
 * settleUpdates를 다른 쓰기와 같은 batchUpdate에 실어야 차감분이 사라지거나 두 번 빠지지 않는다.
 */
const collectPausedRowsSettled = async (studentName, today = new Date()) => {
  const collected = await collectPausedStudentRows(studentName);
  const decay = applyFreeOnlyDecay(collected, today);
  if (!decay.anchor || decay.weeks === 0) return { rows: collected, settleUpdates: [], freeOnly: decay.anchor };

  const date = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Seoul' }).format(today);
  const newAnchor = addWeeks(decay.anchor, decay.weeks);
  const settleUpdates = [];
  const rows = [];
  for (const row of decay.rows) {
    const cell = (i, v) => ({ range: `${row.sheetName}!${getColumnLetter(row.idx[i])}${row.sheetRow}`, values: [[v]] });
    if (row.idx.end < 0 || row.idx.notes < 0) throw new Error('잔여 횟수·특이사항 열을 찾지 못했습니다.');
    const audit = row.consumed > 0 ? ` ${date} 자율전용 ${row.consumed}주 차감 ${row.rawN}→${row.n}회` : '';
    if (row.n === 0) {
      const notes = replaceFreeOnlyTag(row.restNotes, null) + audit + ' / 소진 완료';
      settleUpdates.push(cell('end', '0회'), cell('notes', notes.trim()));
      continue;
    }
    const notes = replaceFreeOnlyTag(row.notes, newAnchor) + audit;
    if (row.consumed > 0) settleUpdates.push(cell('end', `${row.n}회`));
    settleUpdates.push(cell('notes', notes));
    rows.push({ ...row, notes, restNotes: notes.replace(PAUSE_TAG_RE, '').trim() });
  }
  return { rows, settleUpdates, freeOnly: newAnchor };
};

/** 같은 셀을 두 번 쓰면 뒤의 값이 남도록 합친다. */
const mergeCellUpdates = (...lists) => {
  const byRange = new Map();
  lists.flat().forEach(update => byRange.set(update.range, update));
  return [...byRange.values()];
};

/**
 * 자율 전용 켜기/끄기. 켜면 모든 정지 행에 같은 기준일(기본: 다가오는 월요일) 태그를 붙인다.
 * 끄면 오늘까지의 차감을 시트에 기록하고 태그를 지운다(일반 정지로 돌아감).
 */
export const setFreeOnlyPause = async (studentName, enable, startDate = null) => {
  const { rows, settleUpdates } = await collectPausedRowsSettled(studentName);
  if (!rows.length) throw new Error('정지 중인 등록을 찾지 못했습니다.');
  const anchor = enable ? (startDate ? new Date(startDate) : nextMondayOnOrAfter(new Date())) : null;
  if (enable && Number.isNaN(anchor.getTime())) throw new Error('시작일을 확인해주세요.');
  const tagUpdates = rows.map(row => ({
    range: `${row.sheetName}!${getColumnLetter(row.idx.notes)}${row.sheetRow}`,
    values: [[replaceFreeOnlyTag(row.notes, anchor)]],
  }));
  await batchUpdateSheet(mergeCellUpdates(settleUpdates, tagUpdates));
  invalidateStudentSheetCache();
  return { total: rows.reduce((sum, row) => sum + row.n, 0), anchor };
};

/** 최신 원본과 미리보기 스냅샷을 비교한 뒤 등록별 잔여·사유를 한 번에 저장한다. */
export const getPausedStudentAdjustmentInfo = async (studentName) => {
  const { rows } = await collectPausedRowsSettled(studentName);
  if (!rows.length) throw new Error('조정할 일시정지 등록을 찾지 못했습니다.');
  return {
    snapshot: pausedRegistrationSnapshot(rows),
    registrations: rows.map(({ sheetName, sheetRow, n, origStartDigits }) => ({ sheetName, sheetRow, n, origStartDigits })),
  };
};

export const adjustPausedStudentSessions = async (studentName, targetTotal, reason, expectedSnapshot) => {
  const cleanReason = String(reason || '').trim();
  if (!cleanReason || cleanReason.length > 300 || /[\r\n[\]]/.test(cleanReason)) {
    throw new Error('조정 사유를 대괄호·줄바꿈 없이 1~300자로 입력해주세요.');
  }
  const { rows, settleUpdates } = await collectPausedRowsSettled(studentName);
  if (!expectedSnapshot || pausedRegistrationSnapshot(rows) !== expectedSnapshot) {
    throw new Error('등록 정보가 변경되었습니다. 창을 닫고 다시 열어 확인해주세요.');
  }
  const plan = planPausedSessionAdjustment(rows, targetTotal);
  const date = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Seoul' }).format(new Date());
  const total = rows.reduce((sum, row) => sum + row.n, 0);
  const updates = plan.filter(row => row.deducted > 0).flatMap(row => {
    if (row.idx.notes < 0 || row.idx.end < 0) throw new Error('잔여 횟수·특이사항 열을 찾지 못했습니다.');
    // 0회는 태그도 제거해 구버전 앱에서도 재개되지 않는다. 결제 행은 보존.
    const notes = row.after === 0 ? row.restNotes : row.notes;
    const audit = `${date} 잔여 조정 ${row.before}→${row.after}회 (전체 ${total}→${Number(targetTotal)}회): ${cleanReason}${row.after === 0 ? ' / 소진 완료' : ''}`;
    return [
      { range: `${row.sheetName}!${getColumnLetter(row.idx.end)}${row.sheetRow}`, values: [[`${row.after}회`]] },
      { range: `${row.sheetName}!${getColumnLetter(row.idx.notes)}${row.sheetRow}`, values: [[`${notes}${notes ? ' ' : ''}${audit}`]] },
    ];
  });
  await batchUpdateSheet(mergeCellUpdates(settleUpdates, updates));
  return plan.map(({ sheetName, sheetRow, before, after, deducted }) => ({ sheetName, sheetRow, before, after, deducted }));
};

const parseResumeEndDateOverride = (value) => {
  if (value === null || value === undefined || value === '') return null;
  if (value instanceof Date) {
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) throw new Error('종료일을 확인해주세요.');
    date.setHours(0, 0, 0, 0);
    return date;
  }

  const match = String(value).match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) throw new Error('종료일을 확인해주세요.');
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(year, month - 1, day);
  if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) {
    throw new Error('종료일을 확인해주세요.');
  }
  return date;
};

const planPausedRegistrations = (
  registrations, restartDate, scheduleFor, firebaseHolidays = [],
  expectedWeeklyFrequency = null, endDateOverride = null
) => {
  const parsedRestart = new Date(restartDate);
  if (Number.isNaN(parsedRestart.getTime())) throw new Error('재시작일을 확인해주세요.');

  const expectedWeekly = expectedWeeklyFrequency === null || expectedWeeklyFrequency === ''
    ? null
    : Number(expectedWeeklyFrequency);
  if (expectedWeekly !== null && (!Number.isInteger(expectedWeekly) || expectedWeekly < 1 || expectedWeekly > 5)) {
    throw new Error('주횟수는 1회부터 5회까지 선택할 수 있습니다.');
  }

  let cursor = parsedRestart;
  cursor.setHours(0, 0, 0, 0);

  const planned = registrations.map((registration, index) => {
    const schedule = normalizeResumeSchedule(scheduleFor(registration, index));
    const scheduleWeekly = parseScheduleString(schedule).length;
    if (expectedWeekly !== null && scheduleWeekly !== expectedWeekly) {
      throw new Error(`주 ${expectedWeekly}회에 맞게 시간표를 ${expectedWeekly}개 선택해주세요.`);
    }
    const start = firstClassDayOnOrAfter(cursor, schedule);
    const end = calculateEndDate(start, registration.n, schedule, null, firebaseHolidays);
    if (!end) throw new Error('종료일을 계산하지 못했습니다. 시간표와 남은 횟수를 확인해주세요.');

    const result = {
      ...registration,
      start: fmtYYMMDD(start),
      end: fmtYYMMDD(end),
      schedule,
      weekly: String(scheduleWeekly),
    };
    cursor = new Date(end);
    cursor.setDate(cursor.getDate() + 1);
    return result;
  });

  const overriddenEndDate = parseResumeEndDateOverride(endDateOverride);
  if (overriddenEndDate && planned.length) {
    const last = planned.at(-1);
    const lastStartDate = parseSheetDate(last.start);
    if (!lastStartDate || overriddenEndDate < lastStartDate) {
      const formattedStart = lastStartDate
        ? `${lastStartDate.getFullYear()}-${String(lastStartDate.getMonth() + 1).padStart(2, '0')}-${String(lastStartDate.getDate()).padStart(2, '0')}`
        : '';
      throw new Error(`종료일은 마지막 등록 시작일${formattedStart ? `(${formattedStart})` : ''} 이후로 선택해주세요.`);
    }
    last.end = fmtYYMMDD(overriddenEndDate);
  }

  return planned;
};

/**
 * 재개 모달용 정지 등록 정보. 쓰기 없이 모든 월 시트를 1회 batchGet으로 읽는다.
 */
export const getPausedStudentResumeInfo = async (studentName) => {
  const { rows: collected } = await collectPausedRowsSettled(studentName);
  if (!collected.length) throw new Error('재개할 정지 등록을 찾지 못했습니다.');
  return collected.map(({ n, origWeekly, origSchedule, origStartDigits }) => ({
    n, origWeekly, origSchedule, origStartDigits,
  }));
};

/**
 * 재개 모달의 즉시 미리보기용 순수 계산. 선택한 시간표를 모든 정지 등록에 적용한다.
 */
export const calculatePausedStudentResumePlan = (
  registrations, restartDate, scheduleStr, firebaseHolidays = [],
  weeklyFrequency = null, endDateOverride = null
) => (
  planPausedRegistrations(
    registrations, restartDate, () => scheduleStr, firebaseHolidays, weeklyFrequency, endDateOverride
  )
);

/**
 * 수강생 일시정지 — 이름으로 모든 시트를 훑어 스케줄이 있는 등록 행을 전부 정지.
 * (현재 등록 + 다른 월 시트의 미리 등록까지 포함)
 * 각 행: 주횟수(C)·요일및시간(D) 비우고, 종료날짜(H)=남은 "N회", 특이사항(E)에 복원 태그 보존.
 * 미시작(미리등록) 행은 시작날짜(G)도 비움. 이미 시작한 행은 오늘 수업이 끝났으면 오늘 제외.
 * @returns {Promise<Array<{n:number, notStarted:boolean, sheetName:string}>>}
 */
export const pauseStudent = async (studentName, firebaseHolidays = []) => {
  const now = new Date();
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const results = [];
  // 행마다 batchUpdateSheet를 부르면 등록 행 수만큼 왕복이 난다 → 전부 모아 1회로 쓴다.
  // batchUpdate의 range는 시트명을 포함하므로 여러 시트를 한 요청에 담을 수 있다.
  const allUpdates = [];

  await eachStudentRowAcrossSheets(studentName, async ({ sheetName, rowIdx, row, idx }) => {
    const schedule = idx.schedule !== -1 ? String(row[idx.schedule] || '') : '';
    if (!schedule.trim()) return;  // 스케줄 없는 행(이미 정지/종료)은 대상 아님

    const startStr = idx.start !== -1 ? row[idx.start] : '';
    const weekly = idx.weekly !== -1 ? String(row[idx.weekly] || '') : '';
    const start = parseSheetDate(startStr);
    const end = parseSheetDate(idx.end !== -1 ? row[idx.end] : '');
    const notStarted = !!(start && start > today);
    if (end && end < today && !notStarted) return;  // 이미 종료된 과거 등록은 정지 대상 아님

    let countFrom;
    if (notStarted) {
      countFrom = start;
    } else {
      countFrom = new Date(today);
      if (todaySessionDone(schedule, now)) countFrom.setDate(countFrom.getDate() + 1);
    }
    const n = countRemainingSessions(countFrom, end, schedule, firebaseHolidays);

    const sheetRow = rowIdx + 1;
    const prevNotes = idx.notes !== -1 ? String(row[idx.notes] || '').replace(PAUSE_TAG_RE, '').trim() : '';
    const origStartDigits = startStr ? String(startStr).replace(/\D/g, '') : '';
    const taggedNotes = `${prevNotes}${prevNotes ? ' ' : ''}[정지:${weekly}/${schedule}/${origStartDigits}]`;
    const cell = (i, v) => ({ range: `${sheetName}!${getColumnLetter(i)}${sheetRow}`, values: [[v]] });

    const updates = [cell(idx.schedule, '')];
    if (idx.weekly !== -1) updates.push(cell(idx.weekly, ''));
    if (idx.end !== -1) updates.push(cell(idx.end, `${n}회`));
    if (idx.notes !== -1) updates.push(cell(idx.notes, taggedNotes));
    if (notStarted && idx.start !== -1) updates.push(cell(idx.start, ''));
    allUpdates.push(...updates);
    results.push({ n, notStarted, sheetName });
  });

  if (!results.length) throw new Error('정지할 등록을 찾지 못했습니다.');
  await batchUpdateSheet(allUpdates);
  return results;
};

/**
 * 수강생 재개 — 정지된(스케줄 비고 종료날짜 "N회") 행을 복원.
 * 특이사항 태그에서 남은 횟수를 읽고, 선택한 시간표로 restartDate부터 종료날짜 재계산.
 * 여러 등록이면 원래 시작일 순으로 이어붙임(앞 등록 종료 다음날부터 다음 등록 시작).
 * @returns {Promise<Array<{start:string, end:string, n:number, schedule:string, weekly:string}>>}
 */
export const resumeStudent = async (
  studentName, restartDate, scheduleOrHolidays, firebaseHolidays = [],
  weeklyFrequency = null, endDateOverride = null
) => {
  const { rows: collected, settleUpdates } = await collectPausedRowsSettled(studentName);

  if (!collected.length) throw new Error('재개할 정지 등록을 찾지 못했습니다.');
  // 이전 호출부(resumeStudent(name, date, holidays))도 정지 당시 시간표 복원 방식으로 호환한다.
  const hasScheduleOverride = typeof scheduleOrHolidays === 'string';
  const holidays = hasScheduleOverride ? firebaseHolidays : (scheduleOrHolidays || []);
  const planned = planPausedRegistrations(
    collected,
    restartDate,
    registration => hasScheduleOverride ? scheduleOrHolidays : registration.origSchedule,
    holidays,
    hasScheduleOverride ? weeklyFrequency : null,
    hasScheduleOverride ? endDateOverride : null,
  );

  const allUpdates = []; // 등록마다 쓰지 않고 모아서 1회로 (pauseStudent와 같은 이유)
  for (const c of planned) {
    const cell = (i, v) => ({ range: `${c.sheetName}!${getColumnLetter(i)}${c.sheetRow}`, values: [[v]] });

    const updates = [cell(c.idx.schedule, c.schedule)];
    if (c.idx.weekly !== -1) updates.push(cell(c.idx.weekly, c.weekly));
    if (c.idx.start !== -1) updates.push(cell(c.idx.start, c.start));
    if (c.idx.end !== -1) updates.push(cell(c.idx.end, c.end));
    // 재개하면 정규 수업으로 돌아가므로 자율 전용 태그도 지운다.
    if (c.idx.notes !== -1) updates.push(cell(c.idx.notes, c.restNotes.replace(FREE_ONLY_TAG_RE, '').trim()));
    allUpdates.push(...updates);
  }
  await batchUpdateSheet(mergeCellUpdates(settleUpdates, allUpdates));
  return planned.map(({ start, end, n, schedule, weekly }) => ({ start, end, n, schedule, weekly }));
};

// ─── 홀딩 신청/취소 ───

const toDayRange = (iso) => {
  const day = new Date(iso + 'T00:00:00');
  return { start: day, end: day };
};

/** 처음부터 다시 셀 때 건너뛸 날(원래 수업일 기준). 보강일을 홀딩한 수업도 빠뜨리지 않는다. */
function heldSkipRanges(holdings, makeups, scheduleStr) {
  const held = heldSessions(holdings, makeups, getClassDays(scheduleStr));
  return [...new Set([...held.regular, ...held.makeup])].map(toDayRange);
}

/** 합의결석(특이사항)은 이미 종료일을 늘려 준 날이라 홀딩까지 하면 두 번 늘어난다(2026-12-31). */
function agreedAbsenceError(message) {
  return Object.assign(new Error(message), { code: 'AGREED_ABSENCE' }); // 시트에 쓰기 전에 멈췄다는 표시
}
function assertNoAgreedAbsence(notes, dates) {
  const agreed = new Set(parseAbsenceDatesFromNotes(notes || ''));
  const overlap = dates.filter(d => agreed.has(d));
  if (overlap.length > 0) {
    throw agreedAbsenceError(`${overlap.map(d => d.slice(5).replace('-', '/')).join(', ')}은 이미 결석 처리되어 종료일이 연장된 날이라 홀딩할 수 없습니다.`);
  }
}

/** 저장된 종료일을 이번 홀딩으로 새로 쉬는 수업 수만큼 뒤로 민다. */
function extendEndDateForHolding({
  storedEndDate, membershipStartDate, scheduleStr, notes, newHolding, priorHoldings, makeups, firebaseHolidays,
}) {
  const classDays = getClassDays(scheduleStr);
  const prior = heldSessions(priorHoldings, makeups, classDays);
  const held = heldSessions([newHolding], makeups, classDays);
  const absences = parseAbsenceDatesFromNotes(notes || '');
  const counted = new Set([...prior.regular, ...prior.makeup, ...absences]);
  const isHoliday = (d) => isHolidayDate(d, firebaseHolidays);
  const start = formatDateToISO(membershipStartDate);
  const end = formatDateToISO(storedEndDate);
  const newlyHeld = [...held.regular].filter(d => d >= start && d <= end && !isHoliday(toDayRange(d).start))
    .concat([...held.makeup])
    .filter(d => !counted.has(d));
  return shiftEndDateBySessions({
    endDate: storedEndDate,
    deltaSessions: newlyHeld.length,
    classDays,
    holdingRanges: [
      ...[...priorHoldings, newHolding].map(h => ({ start: new Date(`${h.startDate}T00:00:00`), end: new Date(`${h.endDate}T00:00:00`) })),
      ...absences.map(toDayRange),
    ],
    isHoliday,
  });
}

/**
 * 홀딩 신청
 * @param {string} studentName
 * @param {Date} holdingStartDate
 * @param {Date} holdingEndDate
 * @param {number} year
 * @param {number} month
 * @param {Array} existingHoldings - [{startDate, endDate}, ...]
 * @param {Array} makeups - 본인 보강(active·completed). 보강일 홀딩을 원래 수업 기준으로 1회만 센다.
 * @returns {Promise<Object>}
 */
export const requestHolding = async (studentName, holdingStartDate, holdingEndDate = null, year = null, month = null, existingHoldings = [], firebaseHolidays = [], makeups = [], targetRegistration = 'current', countedHolidayDates = []) => {
  const endDate = holdingEndDate || holdingStartDate;

  console.log(`🔍 홀딩 신청 시작: ${studentName}, ${holdingStartDate.toISOString().split('T')[0]} ~ ${endDate.toISOString().split('T')[0]} (대상: ${targetRegistration})`);

  const primarySheetName = getCurrentSheetName(holdingStartDate);
  const { foundSheetName, rows, headers, studentIndex, nextRegistrationIndex, nextSheetName, nextRows, nextHeaders } =
    await findStudentInSheets(studentName, primarySheetName, holdingStartDate);

  // 홀딩은 신청 날짜가 포함된 등록 행에 반영한다. 시작 전 미리등록도 이 기준으로 정확히 선택된다.
  const targetSheetName = foundSheetName;
  const targetRows = rows;
  const targetHeaders = headers;
  const targetRowIndex = studentIndex;

  console.log(`📄 최종 선택 시트: ${targetSheetName}, 행: ${targetRowIndex + 1}`);

  const holdingUsedCol = findColumnIndex(targetHeaders, '홀딩 사용여부');
  const holdingStartCol = findColumnIndex(targetHeaders, '홀딩 시작일');
  const holdingEndCol = findColumnIndex(targetHeaders, '홀딩 종료일');
  const endDateCol = findColumnIndex(targetHeaders, '종료날짜');

  console.log(`📍 필드 위치: 사용여부=${holdingUsedCol}, 시작일=${holdingStartCol}, 종료일=${holdingEndCol}, 종료날짜=${endDateCol}`);

  if (holdingUsedCol === -1 || holdingStartCol === -1 || holdingEndCol === -1) {
    console.error('헤더:', targetHeaders);
    throw new Error('홀딩 관련 필드를 찾을 수 없습니다. (홀딩 사용여부, 홀딩 시작일, 홀딩 종료일)');
  }

  const studentRow = targetRows[targetRowIndex];
  const studentData = buildStudentObject(targetHeaders, studentRow);

  const startDateField = getStudentField(studentData, '시작날짜');
  const scheduleStr = getStudentField(studentData, '요일 및 시간');
  const weeklyFrequencyStr = getStudentField(studentData, '주횟수');

  const membershipStartDate = parseSheetDate(startDateField);
  const weeklyFrequency = parseInt(weeklyFrequencyStr) || 2;

  const currentHoldingStatusStr = getStudentField(studentData, '홀딩 사용여부');
  const holdingInfo = parseHoldingStatus(currentHoldingStatusStr);
  const totalSessions = getTotalSessions(weeklyFrequency, holdingInfo);

  console.log(`📊 수강생 정보: 시작일=${startDateField}, 주횟수=${weeklyFrequency}, 등록개월=${holdingInfo.months}, 총 횟수=${totalSessions}`);
  console.log(`📊 홀딩 정보: 사용=${holdingInfo.used}/${holdingInfo.total}`);

  if (!membershipStartDate) {
    throw new Error(`시작날짜를 해석할 수 없습니다: ${startDateField || '비어 있음'}`);
  }
  if (!scheduleStr || getClassDays(scheduleStr).length === 0) {
    throw new Error(`수업 요일을 해석할 수 없습니다: ${scheduleStr || '비어 있음'}`);
  }

  const notes = getStudentField(studentData, '특이사항');
  // 가운데 낀 결석일은 쉬는 날로 보고 이어서 홀딩할 수 있다(연장은 세지 않음). 양 끝은 실제로 고른 날이다.
  assertNoAgreedAbsence(notes, [formatDateToISO(holdingStartDate), formatDateToISO(endDate)]);
  const newHolding = { startDate: formatDateToISO(holdingStartDate), endDate: formatDateToISO(endDate) };

  // 저장된 종료일(H)을 신뢰하고, 이번에 빠지는 수업일 수만큼만 뒤로 민다.
  // 시작일부터 전체 재계산하면 시간표 중간 변경으로 소진한(다른 요일) 수업이
  // 증발해 종료일이 잘못 늘어남 → delta 방식으로 통일.
  const storedEndDate = parseSheetDate(getStudentField(studentData, '종료날짜'));
  let newEndDate;
  if (storedEndDate) {
    newEndDate = extendEndDateForHolding({
      storedEndDate, membershipStartDate, scheduleStr, notes,
      newHolding, priorHoldings: existingHoldings || [], makeups, firebaseHolidays,
    });
  } else {
    // H 없음(구 데이터) → 기존 전체 재계산으로 폴백
    newEndDate = calculateEndDate(
      membershipStartDate, totalSessions, scheduleStr,
      heldSkipRanges([...(existingHoldings || []), newHolding], makeups, scheduleStr),
      firebaseHolidays, countedHolidayDates,
    );
  }

  if (!newEndDate) {
    throw new Error('종료일 계산에 실패했습니다.');
  }

  const startDateStr = formatDateToYYMMDD(holdingStartDate);
  const endDateStr = formatDateToYYMMDD(endDate);
  const newEndDateStr = formatDateToYYMMDD(newEndDate);

  const newUsedCount = holdingInfo.used + 1;
  const newHoldingStatus = formatHoldingStatus(true, newUsedCount, holdingInfo.total);

  console.log(`📝 업데이트할 데이터: 사용여부=${newHoldingStatus}, 시작일=${startDateStr}, 종료일=${endDateStr}, 새 종료날짜=${newEndDateStr}`);

  const updates = [
    { range: `${targetSheetName}!${getColumnLetter(holdingUsedCol)}${targetRowIndex + 1}`, values: [[newHoldingStatus]] },
    { range: `${targetSheetName}!${getColumnLetter(holdingStartCol)}${targetRowIndex + 1}`, values: [[startDateStr]] },
    { range: `${targetSheetName}!${getColumnLetter(holdingEndCol)}${targetRowIndex + 1}`, values: [[endDateStr]] },
  ];

  if (endDateCol !== -1) {
    updates.push({
      range: `${targetSheetName}!${getColumnLetter(endDateCol)}${targetRowIndex + 1}`,
      values: [[newEndDateStr]]
    });
  }

  // 미리 등록 조정분을 먼저 계산해 본 업데이트와 같은 요청에 싣는다.
  // 따로 쓰면 학생이 "신청 중"에서 왕복 1회(≈0.7초)를 더 기다린다.
  const nextUpdates = [];
  let nextSheetForHighlight = null;
  if (nextRegistrationIndex !== -1 && nextRegistrationIndex !== undefined) {
    try {
      nextSheetForHighlight = nextSheetName || foundSheetName;
      const nRows = nextRows || rows;
      const nHeaders = nextHeaders || headers;
      await adjustNextRegistration(
        nextSheetForHighlight, nRows, nHeaders, nextRegistrationIndex, newEndDate, firebaseHolidays, nextUpdates,
      );
    } catch (adjustError) {
      console.warn('⚠️ 다음 등록 자동 조정 실패 (홀딩은 정상 처리됨):', adjustError);
    }
  }

  await batchUpdateSheet([...updates, ...nextUpdates]);

  // 하이라이트는 기다리지 않는다 (실패해도 홀딩 신청은 성공).
  // 데이터는 위 batchUpdateSheet로 이미 들어갔는데, 여기서 한 번 더 왕복을 기다리면
  // 그만큼 학생이 "신청 중" 화면에 붙잡히고 sheetsApplied 마크도 늦어진다.
  highlightAsync(updates.map(u => u.range.split('!')[1]), targetSheetName);
  if (nextUpdates.length > 0) {
    highlightAsync(nextUpdates.map(u => u.range.split('!')[1]), nextSheetForHighlight);
  }

  console.log(`✅ 홀딩 신청 완료: ${studentName}, ${startDateStr} ~ ${endDateStr}`);
  console.log(`📅 종료일 연장: ${newEndDateStr}`);

  return { success: true, newEndDate: newEndDateStr };
};

/**
 * 다음 등록(미리 등록)의 시작일/종료일을 현재 등록 종료일 기준으로 자동 조정
 * @param {string} sheetName - 시트 이름
 * @param {Array} rows - 시트 데이터
 * @param {Array} headers - 헤더
 * @param {number} nextRowIndex - 다음 등록의 행 인덱스
 * @param {Date} currentEndDate - 현재 등록의 새 종료일
 * @param {Array} firebaseHolidays - 커스텀 공휴일
 */
async function adjustNextRegistration(sheetName, rows, headers, nextRowIndex, currentEndDate, firebaseHolidays = [], collector = null) {
  const nextRow = rows[nextRowIndex];
  const nextData = buildStudentObject(headers, nextRow);

  const nextScheduleStr = getStudentField(nextData, '요일 및 시간');
  const nextWeeklyFreq = parseInt(getStudentField(nextData, '주횟수')) || 2;
  const nextHoldingStatus = parseHoldingStatus(getStudentField(nextData, '홀딩 사용여부'));
  const nextTotalSessions = getTotalSessions(nextWeeklyFreq, nextHoldingStatus);

  // 다음 등록의 새 시작일 = 현재 등록 종료일 다음 수업일
  const classDays = getClassDays(nextScheduleStr);
  let newNextStart = new Date(currentEndDate);
  newNextStart.setDate(newNextStart.getDate() + 1);
  let maxIter = 30;
  while (maxIter > 0) {
    if (classDays.includes(newNextStart.getDay()) && !isHolidayDate(newNextStart, firebaseHolidays)) {
      break;
    }
    newNextStart.setDate(newNextStart.getDate() + 1);
    maxIter--;
  }

  // 다음 등록의 새 종료일 계산
  // 다음 등록에 이미 있는 홀딩·합의결석도 건너뛴다. 빼먹으면 밀면서 그 연장분이 사라진다.
  const nextSkipRanges = absenceRangesFromNotes(getStudentField(nextData, '특이사항'));
  const nextHoldStart = parseSheetDate(getStudentField(nextData, '홀딩 시작일'));
  const nextHoldEnd = parseSheetDate(getStudentField(nextData, '홀딩 종료일'));
  if (nextHoldingStatus.isCurrentlyUsed && nextHoldStart && nextHoldEnd) {
    nextSkipRanges.push({ start: nextHoldStart, end: nextHoldEnd });
  }
  const newNextEnd = calculateEndDate(newNextStart, nextTotalSessions, nextScheduleStr, nextSkipRanges, firebaseHolidays);

  if (!newNextEnd) {
    console.warn('⚠️ 다음 등록 종료일 계산 실패');
    return;
  }

  const startDateCol = findColumnIndex(headers, '시작날짜');
  const endDateCol = findColumnIndex(headers, '종료날짜');

  const newNextStartStr = formatDateToYYMMDD(newNextStart);
  const newNextEndStr = formatDateToYYMMDD(newNextEnd);

  const nextUpdates = [];
  if (startDateCol !== -1) {
    nextUpdates.push({
      range: `${sheetName}!${getColumnLetter(startDateCol)}${nextRowIndex + 1}`,
      values: [[newNextStartStr]]
    });
  }
  if (endDateCol !== -1) {
    nextUpdates.push({
      range: `${sheetName}!${getColumnLetter(endDateCol)}${nextRowIndex + 1}`,
      values: [[newNextEndStr]]
    });
  }

  if (nextUpdates.length > 0) {
    // collector가 오면 쓰지 않고 모아만 둔다 — 호출자가 자기 업데이트와 합쳐 1회로 쓴다.
    // (휴일 일괄 변경처럼 이 함수를 학생 수만큼 부르는 경로에서 왕복이 2N회로 불어나는 걸 막음)
    if (collector) {
      collector.push(...nextUpdates);
    } else {
      await batchUpdateSheet(nextUpdates);
      highlightAsync(nextUpdates.map(u => u.range.split('!')[1]), sheetName);
    }
    console.log(`📅 다음 등록 자동 조정: 시작일 ${newNextStartStr}, 종료일 ${newNextEndStr}`);
  }
}

/**
 * 다음 등록(미리 등록) 조정분을 **계산만 해서** 돌려준다 — 시트에 쓰지 않는다.
 *
 * 호출자가 자기 updates와 합쳐 batchUpdateSheet 1회로 쓰라고 만든 것.
 * 예전엔 이 조정이 매번 따로 써서, 미리등록이 있는 수강생은 홀딩·결석·보강 등
 * 어느 경로든 왕복이 1회(≈0.7초)씩 더 늘었다. 실패해도 본 처리는 진행한다.
 *
 * @param {Object} found - findStudentInSheets 반환값
 * @param {Date} newEndDate - 본 등록의 새 종료일
 * @returns {Promise<{updates: Array, sheetName: string|null}>}
 */
async function collectNextRegistrationUpdates(found, newEndDate, firebaseHolidays = []) {
  const { nextRegistrationIndex, nextSheetName, nextRows, nextHeaders, foundSheetName, rows, headers } = found;
  if (nextRegistrationIndex === -1 || nextRegistrationIndex === undefined || nextRegistrationIndex === null) {
    return { updates: [], sheetName: null };
  }
  const sheetName = nextSheetName || foundSheetName;
  try {
    const updates = [];
    await adjustNextRegistration(
      sheetName, nextRows || rows, nextHeaders || headers,
      nextRegistrationIndex, newEndDate, firebaseHolidays, updates,
    );
    return { updates, sheetName };
  } catch (e) {
    console.warn('⚠️ 다음 등록 자동 조정 실패 (본 처리는 정상 진행):', e);
    return { updates: [], sheetName: null };
  }
}

/**
 * 종료일이 늘어난 등록 뒤에 이어지는 등록들을, 새로 겹친 것만 차례로 민다(겹치지 않으면 일부러 띄운 시작일을 지킨다).
 * 이미 시작한 등록은 처음부터 다시 세지 않고 저장된 날짜에서 겹친 만큼만 옮겨, 그동안의 홀딩·결석 연장분을 지킨다.
 * registrations의 날짜와 행 값도 함께 고쳐 다음 계산이 이어받게 한다.
 * @param {Array} registrations - loadRegistrations 결과
 * @param {Object} extended - 늘어난 등록(endDate는 이미 새 값)
 * @param {Date} oldEndDate - 늘어나기 전 종료일
 * @returns {Promise<{updates: Array<{range:string, values:any[][]}>, overlaps: string[]}>} overlaps: 자동으로 못 밀어 겹친 채 남은 등록의 시작날짜
 */
async function pushOverlappedRegistrations(registrations, extended, oldEndDate, firebaseHolidays) {
  const today = toDayRange(formatDateToISO(new Date())).start;
  const isHoliday = (d) => isHolidayDate(d, firebaseHolidays);
  const updates = [];
  let previous = { endDate: oldEndDate, newEnd: extended.endDate };
  for (const reg of registrations.slice(registrations.indexOf(extended) + 1)) {
    if (!reg.startDate || reg.startDate > previous.newEnd) break;
    const { sheetName, rows, headers, rowIndex, startDate, endDate } = reg;
    const data = buildStudentObject(headers, rows[rowIndex]);
    const notes = getStudentField(data, '특이사항');
    if (startDate > today && previous.newEnd === extended.endDate) { // 바로 다음의 미리 등록: 다른 경로와 같은 계산
      const moved = [];
      await adjustNextRegistration(sheetName, rows, headers, rowIndex, previous.newEnd, firebaseHolidays, moved);
      if (moved.length < 2) return { updates, overlaps: [formatDateToYYMMDD(startDate)] };
      [reg.startDate, reg.endDate] = moved.map(u => parseSheetDate(u.values[0][0]));
    } else if (!endDate || startDate <= previous.endDate || readContractChange(notes)?.segments.length) {
      // 종료일이 없거나 원래부터 겹치던 행(날짜 오타·중복 행)과 중간에 시간표를 바꾼 등록은 옮기지 않고 코치에게 알린다.
      return { updates, overlaps: [formatDateToYYMMDD(startDate)] };
    } else {
      const holdStart = parseSheetDate(getStudentField(data, '홀딩 시작일'));
      const holdEnd = parseSheetDate(getStudentField(data, '홀딩 종료일'));
      const skipRanges = absenceRangesFromNotes(notes);
      if (parseHoldingStatus(getStudentField(data, '홀딩 사용여부')).isCurrentlyUsed && holdStart && holdEnd) {
        skipRanges.push({ start: holdStart, end: holdEnd });
      }
      const plan = planHolidayShift({
        reg: { startDate, endDate, classDays: getClassDays(getStudentField(data, '요일 및 시간')), skipRanges, delta: 0 },
        previous, mode: 'add', isHoliday, wasHoliday: isHoliday, today,
      });
      if (!plan) return { updates, overlaps: [formatDateToYYMMDD(startDate)] };
      [reg.startDate, reg.endDate] = [plan.start, plan.end];
    }
    updates.push(...writeRegistrationCells(reg, { 시작날짜: formatDateToYYMMDD(reg.startDate), 종료날짜: formatDateToYYMMDD(reg.endDate) }));
    previous = { endDate: endDate || startDate, newEnd: reg.endDate };
  }
  return { updates, overlaps: [] };
}

/** 등록 행의 칸 값을 메모리에도 고치고, 시트에 쓸 업데이트를 돌려준다. */
function writeRegistrationCells({ sheetName, rows, headers, rowIndex }, values) {
  return Object.entries(values).flatMap(([field, value]) => {
    const col = findColumnIndex(headers, field);
    if (col === -1) return [];
    rows[rowIndex] = [...rows[rowIndex]];
    rows[rowIndex][col] = value;
    return [{ range: `${sheetName}!${getColumnLetter(col)}${rowIndex + 1}`, values: [[value]] }];
  });
}

/** 여러 시트에 걸친 업데이트를 시트별로 나눠 색칠한다(기다리지 않음). */
const highlightUpdates = (updates) => {
  for (const sheetName of new Set(updates.map(u => u.range.split('!')[0]))) {
    highlightAsync(updates.map(u => u.range.split('!')).filter(([sheet]) => sheet === sheetName).map(([, cell]) => cell), sheetName);
  }
};

/** collectNextRegistrationUpdates 결과의 하이라이트를 던진다(기다리지 않음). */
const highlightNextRegistration = (nextReg) => {
  if (nextReg.updates.length > 0) {
    highlightAsync(nextReg.updates.map(u => u.range.split('!')[1]), nextReg.sheetName);
  }
};

/**
 * 휴일 추가/삭제 시 영향받는 수강생의 종료일(H열)을 증분 조정하고, 이어지는 미리 등록도 함께 옮긴다.
 * @param {Object} p
 * @param {string[]} p.changedDates - 방금 추가/삭제된 날짜 'YYYY-MM-DD'
 * @param {'add'|'delete'} p.mode
 * @param {Array<{date:string}>} p.firebaseHolidays - 변경 반영된 전체 커스텀 휴일
 * @returns {Promise<{affectedStudents:number, errors:string[]}>}
 */
export const applyHolidayDeltaToEndDates = async ({ changedDates, mode, firebaseHolidays }) => {
  const result = { affectedStudents: 0, errors: [] };
  if (!changedDates || changedDates.length === 0) return result;

  let existing = [];
  try {
    existing = await getAllSheetNames();
  } catch (e) {
    result.errors.push(`시트 목록 조회 실패: ${e.message}`);
    return result;
  }
  // 행은 '결제한 달' 시트에 있고 종료일과 최대 6개월 벌어진다(recentSheets.js). 미리 등록은 더 뒤의 시트에 있을 수 있다.
  const earliest = new Date([...changedDates].sort()[0] + 'T00:00:00');
  const firstMonth = earliest.getFullYear() * 12 + earliest.getMonth() - 6;
  const sheetNames = existing.filter((n) => {
    const m = n.match(/^등록생 목록\((\d+)년(\d+)월\)$/);
    return m && (2000 + Number(m[1])) * 12 + Number(m[2]) - 1 >= firstMonth;
  });

  // 추가/삭제 모드 모두: 기본 한국 공휴일은 이미 종료일 계산에서 휴일로 취급되므로
  // 커스텀 휴일 delta 대상에서 제외한다. 중복 연장/중복 단축 방지.
  const effectiveChanged = filterEffectiveHolidayDeltaDates({
    changedDates,
    mode,
    isBuiltInHoliday: (ds) => isHolidayDate(new Date(ds + 'T00:00:00'), []),
  });
  if (effectiveChanged.length === 0 || sheetNames.length === 0) return result;

  const isHoliday = (date) => isHolidayDate(date, firebaseHolidays);
  const holidaysBefore = mode === 'delete'
    ? [...firebaseHolidays, ...effectiveChanged.map((date) => ({ date }))]
    : firebaseHolidays;

  // 시트를 하나씩 읽고 쓰면 왕복이 시트·수강생 수만큼 불어난다. 읽기 1회, 쓰기 1회로 묶는다.
  const sheetValueRanges = await batchReadSheetData(sheetNames.map(n => `${n}!A:R`));
  const byStudent = new Map(); // 이름 → 등록들. 현재 등록과 미리 등록은 서로 다른 달 시트에 있을 수 있다.

  sheetNames.forEach((sheetName, sIdx) => {
    const rows = sheetValueRanges[sIdx]?.values;
    if (!rows || rows.length < 3) return;
    const headers = rows[1];
    const nameCol = findColumnIndex(headers, '이름');
    const startCol = findColumnIndex(headers, '시작날짜');
    const endCol = findColumnIndex(headers, '종료날짜');
    const schedCol = findColumnIndex(headers, '요일 및 시간');
    const notesCol = findColumnIndex(headers, '특이사항');
    const holdUsedCol = findColumnIndex(headers, '홀딩 사용여부');
    const holdStartCol = findColumnIndex(headers, '홀딩 시작일');
    const holdEndCol = findColumnIndex(headers, '홀딩 종료일');
    if (endCol === -1 || startCol === -1 || schedCol === -1 || nameCol === -1) {
      result.errors.push(`${sheetName}: 필수 컬럼 없음`);
      return;
    }

    for (let i = 2; i < rows.length; i++) {
      const row = rows[i];
      const name = row && String(row[nameCol] || '').trim();
      if (!name) continue;
      const startDate = parseSheetDate(row[startCol]);
      const endDate = parseSheetDate(row[endCol]);
      const classDays = getClassDays(row[schedCol] || '');
      if (!startDate || !endDate || classDays.length === 0) continue;

      const notes = notesCol !== -1 ? row[notesCol] : '';
      const skipRanges = absenceRangesFromNotes(notes);
      if (parseHoldingStatus(holdUsedCol !== -1 ? row[holdUsedCol] : '').isCurrentlyUsed && holdStartCol !== -1 && holdEndCol !== -1) {
        const start = parseSheetDate(row[holdStartCol]);
        const end = parseSheetDate(row[holdEndCol]);
        if (start && end) skipRanges.push({ start, end });
      }
      const lost = effectiveChanged.filter((ds) => isHolidayRelevantToStudent({
        holidayDate: new Date(ds + 'T00:00:00'), classDays, startDate, endDate,
        holdingRanges: skipRanges, absenceDateSet: null,
      })).length;
      if (!byStudent.has(name)) byStudent.set(name, []);
      byStudent.get(name).push({
        name, sheetName, rowNumber: i + 1, startCol, endCol, startDate, endDate, classDays, skipRanges,
        delta: mode === 'add' ? lost : -lost,
        scheduleChanged: Boolean(readContractChange(notes)?.segments.length),
      });
    }
  });

  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const allUpdates = [];
  const highlights = new Map(); // sheetName → cells
  const write = (r, col, date) => {
    const cell = `${getColumnLetter(col)}${r.rowNumber}`;
    allUpdates.push({ range: `${r.sheetName}!${cell}`, values: [[formatDateToYYMMDD(date)]] });
    highlights.set(r.sheetName, [...(highlights.get(r.sheetName) || []), cell]);
  };

  for (const regs of byStudent.values()) {
    regs.sort((a, b) => a.startDate - b.startDate);
    let changed = false;
    for (const r of regs) {
      const plan = planHolidayShift({
        reg: r, previous: previousRegistration(regs, r), mode, isHoliday, today,
        wasHoliday: (d) => isHolidayDate(d, holidaysBefore),
      });
      if (!plan) {
        result.errors.push(`${r.sheetName} ${r.name}: 종료일 계산 실패 — 건너뜀`);
        continue;
      }
      // 자동으로 밀지 않은 겹침(원래 겹치던 행, 중간에 시간표를 바꾼 등록)은 코치가 볼 수 있게 알린다.
      if (regs.some((e) => e.startDate < r.startDate && e.newEnd > e.endDate && plan.start <= e.newEnd)) result.errors.push(`${r.sheetName} ${r.name}: 앞 등록과 겹칩니다 — 시작일을 직접 확인해주세요`);
      r.newEnd = plan.end;
      if (plan.start.getTime() !== r.startDate.getTime()) write(r, r.startCol, plan.start);
      if (plan.end.getTime() !== r.endDate.getTime()) {
        write(r, r.endCol, plan.end);
        changed = true;
      }
    }
    if (changed) result.affectedStudents += 1;
  }

  if (allUpdates.length > 0) {
    await batchUpdateSheet(allUpdates);
    highlights.forEach((cells, sheetName) => highlightAsync(cells, sheetName));
  }

  return result;
};

/**
 * 홀딩 취소 (Google Sheets에서 홀딩 정보 초기화 + 종료날짜 재계산)
 * @param {string} studentName
 * @param {Array} remainingHoldings - 취소 후 남은 홀딩 목록
 * @param {Date} referenceDate - 취소할 홀딩의 시작일. 생략하면 기존처럼 오늘 등록을 선택한다.
 * @param {Array} makeups - 본인 보강(active·completed). 없으면 보강일에 쓴 남은 홀딩이 재계산에서 빠진다.
 * @returns {Promise<Object>}
 */
export const cancelHoldingInSheets = async (studentName, remainingHoldings = [], firebaseHolidays = [], countedHolidayDates = [], referenceDate = new Date(), makeups = []) => {
  console.log(`🔄 홀딩 취소 시작 (Google Sheets): ${studentName}`);

  const { foundSheetName, rows, headers, studentIndex: activeIndex, nextRegistrationIndex, nextSheetName, nextRows, nextHeaders } =
    await findStudentInSheets(studentName, null, referenceDate);

  const student = buildStudentObject(headers, rows[activeIndex]);
  student._rowIndex = activeIndex - 2; // parseStudentData 호환
  const actualRow = activeIndex + 1; // 시트 행번호 (1-based)

  const holdingUsedCol = findColumnIndex(headers, '홀딩 사용여부');
  const holdingStartCol = findColumnIndex(headers, '홀딩 시작일');
  const holdingEndCol = findColumnIndex(headers, '홀딩 종료일');
  const endDateCol = findColumnIndex(headers, '종료날짜');

  if (holdingUsedCol === -1) {
    throw new Error('홀딩 사용여부 필드를 찾을 수 없습니다.');
  }

  const startDateStr = getStudentField(student, '시작날짜');
  const scheduleStr = getStudentField(student, '요일 및 시간');
  const weeklyFrequencyStr = getStudentField(student, '주횟수');

  const currentHoldingStatusStr = getStudentField(student, '홀딩 사용여부');
  const holdingInfo = parseHoldingStatus(currentHoldingStatusStr);

  const membershipStartDate = parseSheetDate(startDateStr);
  const weeklyFrequency = parseInt(weeklyFrequencyStr) || 2;
  const totalSessions = getTotalSessions(weeklyFrequency, holdingInfo);

  console.log(`📊 홀딩 취소 - 수강생 정보: 등록개월=${holdingInfo.months}, 홀딩 사용=${holdingInfo.used}/${holdingInfo.total}`);

  // 남은 홀딩들을 고려하여 종료날짜 재계산
  let newEndDateStr = '';
  if (membershipStartDate && scheduleStr) {
    const holdingRanges = heldSkipRanges(remainingHoldings || [], makeups, scheduleStr);

    if (holdingRanges.length > 0) {
      console.log(`📊 남은 홀딩 수업 ${holdingRanges.length}개 포함하여 종료일 계산`);
    } else {
      console.log(`📊 남은 홀딩 없음 - 원래 종료일로 계산`);
    }

    // ponytail: 홀딩 취소는 아직 시작일부터 전체 재계산. 취소된 홀딩 날짜를 넘겨받지 못해
    // delta(-N)로 못 줄임 → 시간표 중간 변경 등록은 취소 시 baseline이 어긋날 수 있음.
    // 취소된 홀딩 dates를 파라미터로 받아 shiftEndDateBySessions(-N)로 바꾸면 통일됨(별도 작업).
    const contractBase = contractCalculationBase(student, getStudentField);
    // 처음부터 다시 세므로 코치가 결석 처리해 늘려 준 날(특이사항)도 함께 건너뛰어야 그 연장이 남는다.
    const newEndDate = calculateEndDate(contractBase ? parseSheetDate(contractBase.from) : membershipStartDate,
      totalSessions - (contractBase?.consumed || 0) - (contractBase?.reserved || 0), scheduleStr,
      [...holdingRanges, ...absenceRangesFromNotes(getStudentField(student, '특이사항'))], firebaseHolidays, countedHolidayDates);
    if (newEndDate) {
      newEndDateStr = formatDateToYYMMDD(newEndDate);
    }
  }

  const newUsedCount = Math.max(0, holdingInfo.used - 1);
  const newHoldingStatus = formatHoldingStatus(false, newUsedCount, holdingInfo.total);

  console.log(`📝 홀딩 취소 - 새 상태: ${newHoldingStatus}`);

  const updates = [
    { range: `${foundSheetName}!${getColumnLetter(holdingUsedCol)}${actualRow}`, values: [[newHoldingStatus]] },
  ];

  if (holdingStartCol !== -1) {
    updates.push({ range: `${foundSheetName}!${getColumnLetter(holdingStartCol)}${actualRow}`, values: [['']] });
  }
  if (holdingEndCol !== -1) {
    updates.push({ range: `${foundSheetName}!${getColumnLetter(holdingEndCol)}${actualRow}`, values: [['']] });
  }
  if (endDateCol !== -1 && newEndDateStr) {
    updates.push({ range: `${foundSheetName}!${getColumnLetter(endDateCol)}${actualRow}`, values: [[newEndDateStr]] });
    console.log(`📅 종료날짜 재계산: ${newEndDateStr}`);
  }

  // 다음 등록(미리 등록) 조정분을 모아 본 업데이트와 한 요청으로 쓴다
  const parsedNewEnd = newEndDateStr ? parseSheetDate(newEndDateStr) : null;
  const nextReg = parsedNewEnd
    ? await collectNextRegistrationUpdates(
      { nextRegistrationIndex, nextSheetName, nextRows, nextHeaders, foundSheetName, rows, headers },
      parsedNewEnd, firebaseHolidays,
    )
    : { updates: [], sheetName: null };

  await batchUpdateSheet([...updates, ...nextReg.updates]);
  highlightNextRegistration(nextReg);

  console.log(`✅ 홀딩 취소 완료 (Google Sheets): ${studentName}`);
  return { success: true, newEndDate: newEndDateStr };
};

// ─── 스케줄 삭제 ───

/**
 * 모든 시트에서 해당 학생의 '요일 및 시간' 컬럼을 비움 (종료 처리)
 * @param {string} studentName
 * @returns {Promise<number>} - 업데이트된 시트 수
 */
export const clearStudentScheduleAllSheets = async (studentName) => {
  console.log(`🔄 모든 시트에서 ${studentName}의 스케줄 삭제 시작...`);

  const allSheets = await getAllSheetNames();
  const studentSheets = allSheets.filter(name => name.startsWith('등록생 목록('));

  // 예전엔 시트를 하나씩 읽고(탭 수만큼 왕복) 지울 셀 하나마다 writeSheetData를 또 불렀다.
  // 종료 버튼 한 번에 왕복이 17~19회까지 났다 → 읽기 1회 + 쓰기 1회.
  // A:Z가 아니라 A:R로 충분하다(스키마가 A~R이고 쓰는 건 이름·요일및시간 2열뿐).
  const valueRanges = await batchReadSheetData(studentSheets.map(n => `${n}!A:R`));
  const updates = [];
  // 특이사항 기록 형식 YY.M.D (한국 날짜)
  const [ey, em, ed] = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Seoul' }).format(new Date()).split('-');
  const endedOn = `${ey.slice(2)}.${Number(em)}.${Number(ed)}`;

  for (let si = 0; si < studentSheets.length; si++) {
    const sheetName = studentSheets[si];
    const rows = valueRanges[si]?.values;
    if (!rows || rows.length < 2) continue;

    const headers = rows[1];
    const nameColIndex = headers.indexOf('이름');
    if (nameColIndex === -1) continue;

    // '요일 및 시간' 컬럼 찾기 (변형 포함)
    let scheduleColIndex = headers.indexOf('요일 및 시간');
    if (scheduleColIndex === -1) scheduleColIndex = headers.indexOf('요일 및\n시간');
    if (scheduleColIndex === -1) scheduleColIndex = headers.indexOf('요일및시간');
    if (scheduleColIndex === -1) continue;

    const endColIndex = headers.indexOf('종료날짜');
    const notesColIndex = headers.indexOf('특이사항');

    for (let rowIdx = 2; rowIdx < rows.length; rowIdx++) {
      const row = rows[rowIdx];
      if (row[nameColIndex] !== studentName) continue;
      if (row[scheduleColIndex]) {
        const col = getColumnLetter(scheduleColIndex);
        updates.push({ range: `${sheetName}!${col}${rowIdx + 1}`, values: [['']] });
        continue;
      }
      // 일시정지 행은 D가 이미 비어 있어 위의 지우기로는 아무것도 안 바뀐다 — 종료해도
      // 목록에 '일시정지'로 계속 남았다(2026-12-05 수강생65님 사례). H를 '0회'로, 정지·자율전용
      // 태그를 지우고, 남은 횟수는 특이사항에 기록해 둔다(잔여 조정의 0회 소진과 같은 모양).
      const endStr = endColIndex !== -1 ? String(row[endColIndex] || '') : '';
      if (endColIndex === -1 || notesColIndex === -1) continue;
      if (!/^\s*\d+\s*회\s*$/.test(endStr) || parseInt(endStr, 10) <= 0) continue;
      const rest = replaceFreeOnlyTag(String(row[notesColIndex] || '').replace(PAUSE_TAG_RE, ''), null);
      const note = `${endedOn} 수강 종료(정지 잔여 ${parseInt(endStr, 10)}회)`;
      updates.push(
        { range: `${sheetName}!${getColumnLetter(endColIndex)}${rowIdx + 1}`, values: [['0회']] },
        { range: `${sheetName}!${getColumnLetter(notesColIndex)}${rowIdx + 1}`, values: [[`${rest}${rest ? ' ' : ''}${note}`]] },
      );
    }
  }

  if (updates.length > 0) await batchUpdateSheet(updates);

  console.log(`✨ 총 ${updates.length}개 행에서 스케줄 삭제 완료`);
  return updates.length;
};

// ─── 결석 처리 ───

/**
 * 수강생 결석 처리
 * - 특이사항에 "26.M.D, 26.M.D 결석" 형식으로 기록
 * - 종료날짜를 결석 횟수만큼 뒤로 연장
 * @param {string} studentName
 * @param {Array<string>} absenceDates - YYYY-MM-DD 형식
 * @param {Array} firebaseHolidays
 * @returns {Promise<Object>} - { success, newEndDate, notesText, validAbsenceCount }
 */
export const processStudentAbsence = async (studentName, absenceDates, firebaseHolidays = [], countedHolidayDates = [], holdings = []) => {
  const heldDates = absenceDates.filter(d => holdings.some(h => d >= h.startDate && d <= h.endDate));
  if (heldDates.length > 0) {
    throw new Error(`${heldDates.map(d => d.slice(5).replace('-', '/')).join(', ')}은 이미 홀딩한 날이라 종료일이 연장되어 있습니다. 홀딩을 취소한 뒤 결석 처리해주세요.`);
  }
  console.log(`🔄 결석 처리 시작: ${studentName}, 날짜: ${absenceDates.join(', ')}`);

  // 결석한 날이 든 등록에 적는다. 오늘 등록에 적으면 미리 등록·끝난 등록의 결석이 연장되지 않는다(2027-01-02).
  // 앞 날짜의 연장이 뒤 날짜가 속한 등록을 바꿀 수 있어 하루씩 차례로 계산하고, 시트에는 한 번에 쓴다.
  const registrations = (await loadRegistrations(studentName)).map(c => ({ ...c, rows: [...c.rows] }));
  const updates = new Map(); // 칸 → 마지막 값
  const touched = new Map(); // 등록 → { originalNotes, dates }
  const overlaps = new Set();
  let validAbsenceCount = 0;
  const isHoliday = (d) => isHolidayDate(d, firebaseHolidays);

  for (const dateStr of [...new Set(absenceDates)].sort()) {
    const reg = registrationOnDate(registrations, dateStr);
    const student = buildStudentObject(reg.headers, reg.rows[reg.rowIndex]);
    if (findColumnIndex(reg.headers, '종료날짜') === -1 || findColumnIndex(reg.headers, '요일 및 시간') === -1) {
      throw new Error('필요한 필드를 찾을 수 없습니다.');
    }
    const notes = getStudentField(student, '특이사항') || '';
    if (parseAbsenceDatesFromNotes(notes).includes(dateStr)) {
      throw new Error(`${dateStr.slice(5).replace('-', '/')}은 이미 결석 처리된 날입니다.`);
    }
    const scheduleStr = getStudentField(student, '요일 및 시간') || '';
    const classDays = getClassDays(scheduleStr);
    if (classDays.includes(new Date(`${dateStr}T00:00:00`).getDay())) validAbsenceCount += 1;

    const holdingInfo = parseHoldingStatus(getStudentField(student, '홀딩 사용여부'));
    const holdStart = parseSheetDate(getStudentField(student, '홀딩 시작일'));
    const holdEnd = parseSheetDate(getStudentField(student, '홀딩 종료일'));
    const priorHoldingRanges = holdingInfo.isCurrentlyUsed && holdStart && holdEnd ? [{ start: holdStart, end: holdEnd }] : [];

    const entry = touched.get(reg) || { originalNotes: notes, dates: [] };
    touched.set(reg, entry);
    // 저장된 종료일에서 결석한 수업일만큼만 delta로 민다 (홀딩과 동일). 함께 처리하는 다른 결석일도 수업일로 세지 않는다.
    const earlier = entry.dates.map(toDayRange);
    entry.dates.push(dateStr);
    const oldEndDate = reg.endDate;
    const startDate = parseSheetDate(getStudentField(student, '시작날짜'));
    const newEndDate = oldEndDate
      ? extendEndDateForHeldSessions({
        endDate: oldEndDate, startDate, classDays, newHeldDates: [dateStr], isHoliday,
        priorHoldingRanges: [...priorHoldingRanges, ...earlier],
      })
      : calculateEndDate(
        startDate, getTotalSessions(parseInt(getStudentField(student, '주횟수')) || 2, holdingInfo), scheduleStr,
        [...entry.dates.map(toDayRange), ...priorHoldingRanges], firebaseHolidays, countedHolidayDates,
      );
    if (!newEndDate) throw new Error('종료일 계산에 실패했습니다.');

    const absenceTexts = entry.dates.map(d => d.slice(2).split('-').map(Number).join('.'));
    const cells = writeRegistrationCells(reg, {
      특이사항: `${entry.originalNotes ? `${entry.originalNotes}, ` : ''}${absenceTexts.join(', ')} 결석`,
      종료날짜: formatDateToYYMMDD(newEndDate),
    });
    reg.endDate = newEndDate;
    // 이번에 늘어난 종료일과 겹치는 등록만 민다.
    const pushed = !oldEndDate || newEndDate > oldEndDate
      ? await pushOverlappedRegistrations(registrations, reg, oldEndDate || newEndDate, firebaseHolidays)
      : { updates: [], overlaps: [] };
    pushed.overlaps.forEach(start => overlaps.add(start));
    [...cells, ...pushed.updates].forEach(u => updates.set(u.range, u));
  }

  await batchUpdateSheet([...updates.values()]);
  highlightUpdates([...updates.values()]);

  const changed = [...touched.keys()].map(({ startDate, endDate, rows, headers, rowIndex }) => ({
    startDate: startDate ? formatDateToYYMMDD(startDate) : '', newEndDate: formatDateToYYMMDD(endDate),
    notesText: getStudentField(buildStudentObject(headers, rows[rowIndex]), '특이사항'),
  }));
  console.log(`✅ 결석 처리 완료: ${studentName}`, changed);
  return { success: true, newEndDate: changed[0]?.newEndDate, notesText: changed[0]?.notesText, validAbsenceCount, registrations: changed, overlaps: [...overlaps] };
};

/**
 * 코치모드에서 수강생 홀딩 처리 (Google Sheets + Firebase 동시 기록)
 * @param {string} studentName - 수강생 이름
 * @param {Array<string>} holdingDates - 홀딩 날짜 배열 (YYYY-MM-DD)
 * @param {Array} firebaseHolidays - 커스텀 공휴일
 * @returns {Promise<Object>}
 */
export const processCoachHolding = async (studentName, holdingDates, firebaseHolidays = [], countedHolidayDates = [], { makeups = [], holdings = [] } = {}) => {
  if (!holdingDates || holdingDates.length === 0) {
    throw new Error('홀딩 날짜를 선택해주세요.');
  }

  const sortedDates = [...holdingDates].sort();
  const startDate = sortedDates[0];
  const endDate = sortedDates[sortedDates.length - 1];

  console.log(`🔄 코치 홀딩 처리 시작: ${studentName}, ${startDate} ~ ${endDate}`);

  // 1. 시트에서 학생 찾기
  // 홀딩 시작일이 든 등록에 적는다. 오늘 등록에 적으면 미리 등록·끝난 등록의 홀딩이 연장되지 않는다(2027-01-02).
  const registrations = await loadRegistrations(studentName);
  // 보강으로 옮긴 날을 쉬면 원래 수업이 든 등록의 홀딩이다(옮긴 날이 다음 등록 기간이어도).
  const moved = makeups.find(m => ['active', 'completed'].includes(m.status) && m.makeupClass?.date === startDate && m.originalClass?.date);
  const registration = registrationOnDate(registrations, moved ? moved.originalClass.date : startDate);
  const current = selectRegistration(registrations);
  const isCurrent = current.foundSheetName === registration.sheetName && current.studentIndex === registration.rowIndex;
  const { foundSheetName, rows, headers, studentIndex, nextRegistrationIndex, nextSheetName, nextRows, nextHeaders } =
    selectRegistration(registrations, new Date(), { sheetName: registration.sheetName, rowIndex: registration.rowIndex - 2 });

  const studentRow = rows[studentIndex];
  const studentData = buildStudentObject(headers, studentRow);

  const holdingUsedCol = findColumnIndex(headers, '홀딩 사용여부');
  const holdingStartCol = findColumnIndex(headers, '홀딩 시작일');
  const holdingEndCol = findColumnIndex(headers, '홀딩 종료일');
  const endDateCol = findColumnIndex(headers, '종료날짜');
  const startDateFieldCol = findColumnIndex(headers, '시작날짜');

  if (holdingUsedCol === -1) {
    throw new Error('홀딩 사용여부 필드를 찾을 수 없습니다.');
  }

  const membershipStartDate = parseSheetDate(getStudentField(studentData, '시작날짜'));
  const scheduleStr = getStudentField(studentData, '요일 및 시간');
  const weeklyFrequency = parseInt(getStudentField(studentData, '주횟수')) || 2;
  const currentHoldingStatusStr = getStudentField(studentData, '홀딩 사용여부');
  const holdingInfo = parseHoldingStatus(currentHoldingStatusStr);
  const totalSessions = getTotalSessions(weeklyFrequency, holdingInfo);

  // 2. 기존 Firebase 홀딩 조회 (동적 import 방지를 위해 외부에서 전달받지 않고 직접 계산)
  const holdingStartDate = new Date(startDate + 'T00:00:00');
  const holdingEndDate = new Date(endDate + 'T00:00:00');

  const notes = getStudentField(studentData, '특이사항');
  assertNoAgreedAbsence(notes, sortedDates);

  // 3. 종료일 계산 — 저장된 종료일에서 빠진 수업일만큼만 delta로 민다 (requestHolding과 동일)
  const newHolding = { startDate, endDate };
  const existHoldStart = parseSheetDate(getStudentField(studentData, '홀딩 시작일'));
  const existHoldEnd = parseSheetDate(getStudentField(studentData, '홀딩 종료일'));
  // 다른 등록 기간의 홀딩은 그 등록의 종료일에 이미 들어 있으므로 뺀다.
  const ownHoldings = holdings.filter(h => !registration.startDate || !registration.endDate
    || (h.startDate >= formatDateToISO(registration.startDate) && h.startDate <= formatDateToISO(registration.endDate)));
  const priorHoldings = ownHoldings.length > 0 ? ownHoldings
    : holdingInfo.isCurrentlyUsed && existHoldStart && existHoldEnd
      ? [{ startDate: formatDateToISO(existHoldStart), endDate: formatDateToISO(existHoldEnd) }] : [];

  const storedEndDate = parseSheetDate(getStudentField(studentData, '종료날짜'));
  let newEndDate;
  if (storedEndDate) {
    newEndDate = extendEndDateForHolding({
      storedEndDate, membershipStartDate, scheduleStr, notes,
      newHolding, priorHoldings, makeups, firebaseHolidays,
    });
  } else {
    newEndDate = calculateEndDate(
      membershipStartDate, totalSessions, scheduleStr,
      heldSkipRanges([newHolding, ...priorHoldings], makeups, scheduleStr),
      firebaseHolidays, countedHolidayDates,
    );
  }
  if (!newEndDate) {
    throw new Error('종료일 계산에 실패했습니다.');
  }

  // 4. 시트 업데이트
  const newUsedCount = holdingInfo.used + 1;
  const newHoldingStatus = formatHoldingStatus(true, newUsedCount, holdingInfo.total);
  const startDateStr = formatDateToYYMMDD(holdingStartDate);
  const endDateStr = formatDateToYYMMDD(holdingEndDate);
  const newEndDateStr = formatDateToYYMMDD(newEndDate);

  const updates = [
    { range: `${foundSheetName}!${getColumnLetter(holdingUsedCol)}${studentIndex + 1}`, values: [[newHoldingStatus]] },
  ];
  if (holdingStartCol !== -1) {
    updates.push({ range: `${foundSheetName}!${getColumnLetter(holdingStartCol)}${studentIndex + 1}`, values: [[startDateStr]] });
  }
  if (holdingEndCol !== -1) {
    updates.push({ range: `${foundSheetName}!${getColumnLetter(holdingEndCol)}${studentIndex + 1}`, values: [[endDateStr]] });
  }
  if (endDateCol !== -1) {
    updates.push({ range: `${foundSheetName}!${getColumnLetter(endDateCol)}${studentIndex + 1}`, values: [[newEndDateStr]] });
  }

  // 5. 다음 등록 조정분을 모아 본 업데이트와 한 요청으로.
  // 오늘 등록이 아니면(끝난 등록·미리 등록) 다음 등록을 겹친 만큼만 민다. 앞으로 당기면 시작일이 지난 날이 돼 안 한 수업이 소진된다.
  const found = { nextRegistrationIndex, nextSheetName, nextRows, nextHeaders, foundSheetName, rows, headers };
  let next;
  if (!isCurrent) {
    registration.endDate = newEndDate;
    next = await pushOverlappedRegistrations(registrations, registration, storedEndDate || newEndDate, firebaseHolidays);
  } else {
    next = { ...await collectNextRegistrationUpdates(found, newEndDate, firebaseHolidays), overlaps: [] };
  }

  await batchUpdateSheet([...updates, ...next.updates]);
  highlightUpdates([...updates, ...next.updates]);

  console.log(`✅ 코치 홀딩 처리 완료: ${studentName}, ${startDate} ~ ${endDate}, 새 종료일=${newEndDateStr}`);
  return {
    success: true,
    startDate,
    endDate,
    newEndDate: newEndDateStr,
    registrationStart: registration.startDate ? formatDateToYYMMDD(registration.startDate) : '',
    overlaps: next.overlaps,
    holdingStatus: newHoldingStatus
  };
};

/**
 * 휴일 정규 수업을 보강으로 소진한 경우 H열 종료날짜를 다시 계산한다.
 * 일반 종료일 계산은 휴일을 제외하지만, 보강 신청된 휴일 원수업일은 1회 출석으로 카운트한다.
 * @param {string} studentName
 * @param {Array<string>} countedHolidayDates - YYYY-MM-DD 형식
 * @param {Array} firebaseHolidays - 커스텀 공휴일
 * @param {string|null} referenceDateStr - 원수업 날짜(YYYY-MM-DD). 해당 등록 행 선택 기준.
 * @param {{holdings: Array, makeups: Array}} records - 앱의 홀딩·보강 기록. 시트 N/O열에는 마지막 홀딩 하나만 있다.
 * @returns {Promise<Object>}
 */
export const processHolidayMakeupEndDate = async (studentName, countedHolidayDates = [], firebaseHolidays = [], referenceDateStr = null, { holdings = [], makeups = [] } = {}) => {
  const uniqueHolidayDates = [...new Set((countedHolidayDates || []).filter(Boolean))];

  if (uniqueHolidayDates.length === 0) {
    return { success: true, updated: false, reason: 'no-holiday-makeup' };
  }

  // 공휴일 판정은 시트 없이 되는 순수 계산이다. 아래 방어 필터에서 어차피 걸러질
  // 날짜 때문에 전 시트를 읽는 건 낭비 — 실측 보강 641건 중 원수업이 공휴일인 건
  // 7건(1.1%)뿐이라, 나머지 98.9%는 여기서 끝나고 시트를 아예 안 읽는다.
  // ⚠️ 이 사전 필터를 지우면 보강 신청·대기수락마다 전 시트 batchGet이 되살아난다.
  const holidayDates = uniqueHolidayDates.filter((ds) => {
    const d = new Date(ds + 'T00:00:00');
    return !isNaN(d.getTime()) && isHolidayDate(d, firebaseHolidays);
  });
  if (holidayDates.length === 0) {
    return { success: true, updated: false, reason: 'no-holiday-makeup' };
  }

  const referenceDate = referenceDateStr
    ? new Date(referenceDateStr + 'T00:00:00')
    : new Date(uniqueHolidayDates[0] + 'T00:00:00');
  const primarySheetName = getCurrentSheetName(referenceDate);
  const { foundSheetName, rows, headers, studentIndex, nextRegistrationIndex, nextSheetName, nextRows, nextHeaders } =
    await findStudentInSheets(studentName, primarySheetName, referenceDate);

  const studentRow = rows[studentIndex];
  const studentData = buildStudentObject(headers, studentRow);

  const endDateCol = findColumnIndex(headers, '종료날짜');
  if (endDateCol === -1) {
    throw new Error('종료날짜 필드를 찾을 수 없습니다.');
  }

  const membershipStartDate = parseSheetDate(getStudentField(studentData, '시작날짜'));
  const membershipEndDate = parseSheetDate(getStudentField(studentData, '종료날짜'));
  const scheduleStr = getStudentField(studentData, '요일 및 시간');
  const weeklyFrequency = parseInt(getStudentField(studentData, '주횟수')) || 2;
  const holdingInfo = parseHoldingStatus(getStudentField(studentData, '홀딩 사용여부'));
  const totalSessions = getTotalSessions(weeklyFrequency, holdingInfo);

  if (!membershipStartDate) {
    throw new Error(`휴일 보강 종료일 조정 실패: 시작날짜를 해석할 수 없습니다. (${getStudentField(studentData, '시작날짜') || '비어 있음'})`);
  }
  if (!scheduleStr || getClassDays(scheduleStr).length === 0) {
    throw new Error(`휴일 보강 종료일 조정 실패: 수업 요일을 해석할 수 없습니다. (${scheduleStr || '비어 있음'})`);
  }

  // 방어 필터: (1) 공휴일 (2) 현재 등록 기간 내 (3) 정규 수업 요일 — 다른 등록기/스테일 데이터 차단
  const classDayNumbers = getClassDays(scheduleStr);
  const validHolidayDates = holidayDates.filter(dateStr => {
    const d = new Date(dateStr + 'T00:00:00');
    if (isNaN(d.getTime())) return false;
    if (!isHolidayDate(d, firebaseHolidays)) return false;
    if (d < membershipStartDate) return false;
    if (membershipEndDate && d > membershipEndDate) return false;
    if (!classDayNumbers.includes(d.getDay())) return false;
    return true;
  });

  if (validHolidayDates.length === 0) {
    return { success: true, updated: false, reason: 'no-holiday-makeup' };
  }

  console.log(`🔄 휴일 보강 종료일 재계산 시작: ${studentName}, dates=${validHolidayDates.join(',')}`);

  const holdingRanges = [];
  const existHoldStart = parseSheetDate(getStudentField(studentData, '홀딩 시작일'));
  const existHoldEnd = parseSheetDate(getStudentField(studentData, '홀딩 종료일'));
  if (holdings.length > 0) {
    holdingRanges.push(...heldSkipRanges(holdings, makeups, scheduleStr));
  } else if (holdingInfo.isCurrentlyUsed && existHoldStart && existHoldEnd) {
    holdingRanges.push({ start: existHoldStart, end: existHoldEnd });
  }

  // 시간표 변경·계약변경 이력이 있으면 그 기준일부터 남은 회차로 센다(시작일부터 다시 세면
  // 옛 시간표로 들은 수업이 사라져 종료일이 늘어난다).
  const contractBase = contractCalculationBase(studentData, getStudentField);
  const newEndDate = calculateEndDate(
    contractBase ? parseSheetDate(contractBase.from) : membershipStartDate,
    totalSessions - (contractBase?.consumed || 0) - (contractBase?.reserved || 0),
    scheduleStr,
    [...holdingRanges, ...absenceRangesFromNotes(getStudentField(studentData, '특이사항'))],
    firebaseHolidays,
    contractBase ? validHolidayDates.filter(d => d >= contractBase.from) : validHolidayDates
  );

  if (!newEndDate) {
    throw new Error(`휴일 보강 반영 종료일 계산에 실패했습니다. 시작일=${formatDateToYYMMDD(membershipStartDate)}, 주횟수=${weeklyFrequency}, 일정=${scheduleStr}, 휴일보강=${validHolidayDates.join(',')}`);
  }

  const currentEndDateStr = getStudentField(studentData, '종료날짜');
  const newEndDateStr = formatDateToYYMMDD(newEndDate);

  if (currentEndDateStr === newEndDateStr) {
    return { success: true, updated: false, newEndDate: newEndDateStr };
  }

  const updates = [
    { range: `${foundSheetName}!${getColumnLetter(endDateCol)}${studentIndex + 1}`, values: [[newEndDateStr]] }
  ];
  const nextReg = await collectNextRegistrationUpdates(
    { nextRegistrationIndex, nextSheetName, nextRows, nextHeaders, foundSheetName, rows, headers },
    newEndDate, firebaseHolidays,
  );
  try {
    await batchUpdateSheet([...updates, ...nextReg.updates]);
  } catch (error) {
    throw new Error(`휴일 보강 종료일 시트 업데이트 실패: ${error.message} (시트=${foundSheetName}, 행=${studentIndex + 1}, 종료일=${newEndDateStr})`);
  }

  highlightAsync([`${getColumnLetter(endDateCol)}${studentIndex + 1}`], foundSheetName);
  highlightNextRegistration(nextReg);

  console.log(`✅ 휴일 보강 종료일 재계산 완료: ${studentName}, 새 종료일=${newEndDateStr}`);
  return { success: true, updated: true, newEndDate: newEndDateStr };
};

/**
 * 코치가 수강생의 시간표를 다른 슬롯으로 옮길 때 D열(요일 및 시간) + H열(종료날짜) 동시 업데이트.
 * 새 스케줄에 맞춰 수업일이 달라지므로 종료일을 재계산해야 한다.
 * @param {string} studentName
 * @param {string} newScheduleStr - 예: "화2금4"
 * @param {Array} firebaseHolidays - 커스텀 공휴일
 * @returns {Promise<Object>}
 */
/**
 * 주어진 기준일 이후(포함) 첫 수업 가능 일자 (스케줄 요일 매칭 + 공휴일 제외)
 */
function firstClassDayAtOrAfter(refDate, scheduleStr, firebaseHolidays = []) {
  const classDays = getClassDays(scheduleStr);
  if (classDays.length === 0) return null;
  const d = new Date(refDate);
  d.setHours(0, 0, 0, 0);
  let max = 60;
  while (max-- > 0) {
    if (classDays.includes(d.getDay()) && !isHolidayDate(d, firebaseHolidays)) return new Date(d);
    d.setDate(d.getDate() + 1);
  }
  return null;
}

// 특이사항에 적힌 합의결석을 종료일 계산에서 건너뛸 1일짜리 범위로 바꾼다.
const absenceRangesFromNotes = (notes) => parseAbsenceDatesFromNotes(notes || '').map(iso => {
  const day = new Date(iso + 'T00:00:00');
  return { start: day, end: day };
});

/**
 * 다음 등록(미리 등록)에 새 스케줄을 적용 — D/G/H열 모두 갱신
 */
async function applyNewScheduleToNextRegistration(sheetName, rows, headers, nextRowIndex, newScheduleStr, currentEndDate, firebaseHolidays = [], collector = null) {
  const nextRow = rows[nextRowIndex];
  const nextData = buildStudentObject(headers, nextRow);

  const nextWeeklyFreq = parseInt(getStudentField(nextData, '주횟수')) || 2;
  const nextHoldingStatus = parseHoldingStatus(getStudentField(nextData, '홀딩 사용여부'));
  const nextTotalSessions = getTotalSessions(nextWeeklyFreq, nextHoldingStatus);

  // 새 시작일 = 현재 등록의 새 종료일 다음 날부터, 새 스케줄의 첫 수업일
  const dayAfterEnd = new Date(currentEndDate);
  dayAfterEnd.setDate(dayAfterEnd.getDate() + 1);
  const newNextStart = firstClassDayAtOrAfter(dayAfterEnd, newScheduleStr, firebaseHolidays);
  if (!newNextStart) {
    console.warn('⚠️ 다음 등록 시작일 계산 실패 (새 스케줄)');
    return;
  }

  const newNextEnd = calculateEndDate(newNextStart, nextTotalSessions, newScheduleStr,
    absenceRangesFromNotes(getStudentField(nextData, '특이사항')), firebaseHolidays);
  if (!newNextEnd) {
    console.warn('⚠️ 다음 등록 종료일 계산 실패');
    return;
  }

  const scheduleCol = findColumnIndex(headers, '요일 및 시간');
  const startDateCol = findColumnIndex(headers, '시작날짜');
  const endDateCol = findColumnIndex(headers, '종료날짜');

  const updates = [];
  if (scheduleCol !== -1) {
    updates.push({
      range: `${sheetName}!${getColumnLetter(scheduleCol)}${nextRowIndex + 1}`,
      values: [[newScheduleStr]]
    });
  }
  if (startDateCol !== -1) {
    updates.push({
      range: `${sheetName}!${getColumnLetter(startDateCol)}${nextRowIndex + 1}`,
      values: [[formatDateToYYMMDD(newNextStart)]]
    });
  }
  if (endDateCol !== -1) {
    updates.push({
      range: `${sheetName}!${getColumnLetter(endDateCol)}${nextRowIndex + 1}`,
      values: [[formatDateToYYMMDD(newNextEnd)]]
    });
  }

  if (updates.length > 0) {
    // collector가 오면 쓰지 않고 모아만 둔다 (adjustNextRegistration과 같은 규약)
    if (collector) {
      collector.push(...updates);
    } else {
      await batchUpdateSheet(updates);
      highlightAsync(updates.map(u => u.range.split('!')[1]), sheetName);
    }
    console.log(`📅 다음 등록 새 스케줄 적용: D=${newScheduleStr}, G=${formatDateToYYMMDD(newNextStart)}, H=${formatDateToYYMMDD(newNextEnd)}`);
  }
}

/**
 * 진행 중인 등록의 시간표 변경 계산 (순수 함수).
 *
 * 예전엔 시작일부터 전체를 새 시간표로 다시 셌다. 그러면 옛 시간표에만 있던 요일에 이미 들은
 * 수업이 사라져 종료일이 늘어났다(수강생59: 화4금4로 10/20(화) 수업 → 월5목5로 바꾸자 11/12가 11/16).
 * 그래서 계약변경과 같은 방식으로, 저장된 종료일(H) 기준으로 옛 시간표에 남은 정규 회차만 세서
 * 새 시간표에 바꾼 날부터 깐다. H에 이미 반영된 결석·홀딩·휴일 보강 연장도 그대로 보존된다.
 * 결과의 `notes`는 E열에 남길 [계약변경이력] 태그 — 지난 날짜 표시(scheduleOnDate)와
 * 이후 홀딩 취소·휴일 보강 재계산(contractCalculationBase)이 이 기준을 다시 쓴다.
 */
export const planInProgressScheduleTransfer = ({ student, newScheduleStr, firebaseHolidays = [], now = new Date() }) => {
  const start = parseSheetDate(getStudentField(student, '시작날짜'));
  const end = parseSheetDate(getStudentField(student, '종료날짜'));
  const oldSchedule = getStudentField(student, '요일 및 시간');
  if (!start || !end || !oldSchedule) return null;
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const tomorrow = new Date(today); tomorrow.setDate(tomorrow.getDate() + 1);
  // 오늘 옛 수업이 끝났으면 오늘은 소진. 새 시간표의 오늘 수업이 이미 지났으면 새 배치는 내일부터.
  const oldDone = todaySessionDone(oldSchedule, now);
  const newDone = todaySessionDone(newScheduleStr, now);
  const consumptionFrom = oldDone ? tomorrow : today;
  const from = oldDone || newDone ? tomorrow : today;

  const notes = getStudentField(student, '특이사항') || '';
  const excluded = new Set(parseAbsenceDatesFromNotes(notes));
  const holdingInfo = parseHoldingStatus(getStudentField(student, '홀딩 사용여부'));
  const holdingRanges = [];
  const hs = parseSheetDate(getStudentField(student, '홀딩 시작일'));
  const he = parseSheetDate(getStudentField(student, '홀딩 종료일'));
  if (holdingInfo.isCurrentlyUsed && hs && he) holdingRanges.push({ start: hs, end: he });
  const isHeld = d => holdingRanges.some(r => isSameOrAfter(d, r.start) && isSameOrBefore(d, r.end));

  // 옛 시간표로 남은 정규 회차 = 바꾼 날 ~ 저장된 종료일 사이의 수업일 (휴일·홀딩·합의결석 제외)
  let remaining = 0;
  for (let d = new Date(consumptionFrom), guard = 0; d <= end && guard++ < 1500; d.setDate(d.getDate() + 1)) {
    const iso = formatDateToISO(d);
    if (getClassDays(scheduleOnDate(student, iso, getStudentField)).includes(d.getDay()) &&
        !isHolidayDate(d, firebaseHolidays) && !excluded.has(iso) && !isHeld(d)) remaining++;
  }
  if (remaining <= 0) return null; // 이미 다 들은 등록 — 종료일을 바꿀 회차가 없다

  // 남은 회차를 셀 때 뺀 결석은 새로 깔 때도 건너뛴다. 안 그러면 결석만큼 종료일이 짧아진다
  // (수강생55: 12/30·1/4·1/6 결석인데 1/21이 아니라 1/14로 나옴, 2026-12-22).
  const newEnd = calculateEndDate(from, remaining, newScheduleStr,
    [...holdingRanges, ...absenceRangesFromNotes(notes)], firebaseHolidays);
  if (!newEnd) return null;

  const weekly = parseInt(getStudentField(student, '주횟수')) || 2;
  const total = getTotalSessions(weekly, holdingInfo);
  const previous = readContractChange(notes);
  const fromISO = formatDateToISO(from);
  const segments = [...(previous?.segments || []),
    { from: previous?.from || formatDateToISO(start), until: fromISO, schedule: oldSchedule }];
  const metadata = {
    v: 1, kind: 'scheduleTransfer', from: fromISO,
    consumed: Math.max(0, total - remaining - (previous?.reserved || 0)),
    reserved: previous?.reserved || 0, segments,
    ...(previous?.reservations ? { reservations: previous.reservations } : {}),
  };
  const memo = `${fromISO.slice(2).replaceAll('-', '.')}부터 시간표 변경: ${oldSchedule} → ${newScheduleStr} (남은 ${remaining}회)`;
  return { from, newEnd, remaining, metadata, notes: contractChangeNotesInline(notes, metadata, memo) };
};

/**
 * 시간표 영구 변경 처리
 * - 활성 등록 행: D열 + H열 갱신. 시작 전(미래) 등록이면 G열도 새 스케줄의 첫 수업일로 이동.
 * - 진행 중 등록은 지난 수업을 옛 시간표 그대로 두고 남은 회차만 새 시간표로 깐다(planInProgressScheduleTransfer).
 * - 다음 등록(미리 등록) 행이 있으면 D/G/H 모두 새 스케줄로 갱신.
 *
 * @param {string} studentName
 * @param {string} newScheduleStr - 예: "화2금4"
 * @param {Array} firebaseHolidays - 커스텀 공휴일
 * @param {Object} [options]
 * @param {string} [options.preferredSheetName] - UI가 active로 보고 있는 행의 시트명 (불일치 방지용)
 * @param {number} [options.preferredRowIndex] - parseStudentData 기준 _rowIndex (data-relative)
 * @returns {Promise<Object>}
 */
export const processScheduleTransfer = async (studentName, newScheduleStr, firebaseHolidays = [], options = {}) => {
  if (!newScheduleStr) {
    throw new Error('새 시간표가 비어있습니다.');
  }

  console.log(`🔄 시간표 이동 처리 시작: ${studentName}, new=${newScheduleStr}`);

  const preferred = (options.preferredSheetName && options.preferredRowIndex !== undefined && options.preferredRowIndex !== null)
    ? { sheetName: options.preferredSheetName, rowIndex: options.preferredRowIndex }
    : null;

  const { foundSheetName, rows, headers, studentIndex, nextRegistrationIndex, nextSheetName, nextRows, nextHeaders } =
    await findStudentInSheets(studentName, null, new Date(), preferred);

  const studentRow = rows[studentIndex];
  const studentData = buildStudentObject(headers, studentRow);

  const scheduleCol = findColumnIndex(headers, '요일 및 시간');
  const startDateCol = findColumnIndex(headers, '시작날짜');
  const endDateCol = findColumnIndex(headers, '종료날짜');

  if (scheduleCol === -1) {
    throw new Error('요일 및 시간 필드를 찾을 수 없습니다.');
  }

  const today = new Date();
  today.setHours(0, 0, 0, 0);

  const originalStart = parseSheetDate(getStudentField(studentData, '시작날짜'));
  const weeklyFrequency = parseInt(getStudentField(studentData, '주횟수')) || 2;
  const holdingStatusStr = getStudentField(studentData, '홀딩 사용여부');
  const holdingInfo = parseHoldingStatus(holdingStatusStr);
  const totalSessions = getTotalSessions(weeklyFrequency, holdingInfo);

  // 기존 홀딩 범위 포함해 재계산
  const holdingRanges = [];
  const existHoldStart = parseSheetDate(getStudentField(studentData, '홀딩 시작일'));
  const existHoldEnd = parseSheetDate(getStudentField(studentData, '홀딩 종료일'));
  if (holdingInfo.isCurrentlyUsed && existHoldStart && existHoldEnd) {
    holdingRanges.push({ start: existHoldStart, end: existHoldEnd });
  }

  // 미래 등록(시작 전)이면 시작일을 새 스케줄의 첫 수업일로 이동. 진행 중이면 시작일 유지.
  let activeStart = originalStart;
  if (originalStart && originalStart > today) {
    const shifted = firstClassDayAtOrAfter(originalStart, newScheduleStr, firebaseHolidays);
    if (shifted) activeStart = shifted;
  }

  if (!activeStart) {
    throw new Error('시작날짜를 확인할 수 없습니다.');
  }

  // 이미 시작한 등록은 지난 수업을 보존한다. 시작 전 등록·종료일 없는 옛 데이터만 전체 재계산.
  const inProgress = originalStart && originalStart <= today
    ? planInProgressScheduleTransfer({ student: studentData, newScheduleStr, firebaseHolidays })
    : null;
  const contractBase = contractCalculationBase(studentData, getStudentField);
  const newEndDate = inProgress?.newEnd || calculateEndDate(contractBase ? parseSheetDate(contractBase.from) : activeStart,
    totalSessions - (contractBase?.consumed || 0) - (contractBase?.reserved || 0), newScheduleStr,
    [...holdingRanges, ...absenceRangesFromNotes(getStudentField(studentData, '특이사항'))], firebaseHolidays);
  if (!newEndDate) {
    throw new Error('종료일 계산에 실패했습니다.');
  }
  const notesCol = findColumnIndex(headers, '특이사항');

  const newEndDateStr = formatDateToYYMMDD(newEndDate);
  const newStartDateStr = formatDateToYYMMDD(activeStart);
  const startChanged = originalStart && activeStart && originalStart.getTime() !== activeStart.getTime();

  const updates = [
    { range: `${foundSheetName}!${getColumnLetter(scheduleCol)}${studentIndex + 1}`, values: [[newScheduleStr]] },
  ];
  if (startChanged && startDateCol !== -1) {
    updates.push({ range: `${foundSheetName}!${getColumnLetter(startDateCol)}${studentIndex + 1}`, values: [[newStartDateStr]] });
  }
  if (endDateCol !== -1) {
    updates.push({ range: `${foundSheetName}!${getColumnLetter(endDateCol)}${studentIndex + 1}`, values: [[newEndDateStr]] });
  }
  // 수강생 증표 쓰기는 E열을 한 줄·500자까지만 받는다. 그보다 길면 이력 태그만 빼고 종료일은 그대로 바로잡는다.
  if (inProgress && notesCol !== -1 && (!options.studentWrite || /^[^\n]{0,500}$/.test(inProgress.notes))) {
    updates.push({ range: `${foundSheetName}!${getColumnLetter(notesCol)}${studentIndex + 1}`, values: [[inProgress.notes]] });
  }

  // 다음 등록(미리 등록)에도 새 스케줄 적용 (D + G + H 모두) — 본 업데이트와 한 요청으로
  const nextUpdates = [];
  let nextSheetForHighlight = null;
  if (nextRegistrationIndex !== -1 && nextRegistrationIndex !== undefined && nextRegistrationIndex !== null) {
    try {
      nextSheetForHighlight = nextSheetName || foundSheetName;
      const nRows = nextSheetName ? nextRows : rows;
      const nHeaders = nextSheetName ? nextHeaders : headers;
      await applyNewScheduleToNextRegistration(
        nextSheetForHighlight, nRows, nHeaders, nextRegistrationIndex,
        newScheduleStr, newEndDate, firebaseHolidays, nextUpdates,
      );
    } catch (adjustError) {
      console.warn('⚠️ 다음 등록 자동 조정 실패:', adjustError);
    }
  }

  await batchUpdateSheet([...updates, ...nextUpdates]);

  highlightAsync(updates.map(u => u.range.split('!')[1]), foundSheetName);
  if (nextUpdates.length > 0) highlightAsync(nextUpdates.map(u => u.range.split('!')[1]), nextSheetForHighlight);

  console.log(`✅ 시간표 이동 처리 완료: ${studentName}, 시작${startChanged ? '=' + newStartDateStr : ' 유지'}, 종료=${newEndDateStr}`);
  return { success: true, newSchedule: newScheduleStr, newStartDate: newStartDateStr, newEndDate: newEndDateStr, startChanged };
};
