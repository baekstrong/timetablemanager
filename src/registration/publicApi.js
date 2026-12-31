// 신규 신청 화면 전용 통신. 신청자는 처음 접속한 휴대폰이라 Firebase SDK(로그인·실시간 연결 포함)를 받지 않고
// Firestore REST를 직접 부른다. 권한·모집월·입학반·차단 명단은 firestore.rules가 저장 순간에 검사한다.
import { publicRequests, documentsUrl, sheetsUrlFrom, smsUrl, textPost } from './publicRequests';
import { validateRecruitmentSubmission, assertRegularSlots, normalizeInquiryPhone } from '../utils/recruitment';
import { validateConsultation } from '../utils/consultationRequest';
import { DAYS } from '../data/mockData';

const ENV = import.meta.env;
const SHEETS_URL = sheetsUrlFrom(ENV, ENV.PROD);
const REQUESTS = publicRequests({ projectId: ENV.VITE_FIREBASE_PROJECT_ID, sheetsUrl: SHEETS_URL });
const DOCUMENTS = documentsUrl(ENV.VITE_FIREBASE_PROJECT_ID);
const documentName = path => `projects/${ENV.VITE_FIREBASE_PROJECT_ID}/databases/(default)/documents/${path}`;
const READ_TIMEOUT_MS = 20000;
const WRITE_TIMEOUT_MS = 15000;
/** 받은 지 이만큼 안 된 모집 정보·빈자리는 방금 확인한 것으로 본다. */
export const FRESH_MS = 60000;

// ── Firestore 값 ↔ 자바스크립트 값 ──
const decodeValue = value => {
    const [type, raw] = Object.entries(value)[0];
    if (type === 'integerValue') return Number(raw);
    if (type === 'nullValue') return null;
    if (type === 'arrayValue') return (raw.values || []).map(decodeValue);
    if (type === 'mapValue') return decodeFields(raw.fields);
    return raw; // 문자열·참거짓·실수. 시각은 문자열 그대로(신청 화면은 쓰지 않는다)
};
const decodeFields = (fields = {}) => Object.fromEntries(Object.entries(fields).map(([key, value]) => [key, decodeValue(value)]));
const decodeDocument = document => ({ ...decodeFields(document.fields), id: document.name.split('/').pop() });
export const encodeValue = value => value === null || value === undefined ? { nullValue: null }
    : typeof value === 'boolean' ? { booleanValue: value }
        : typeof value === 'number' ? (Number.isInteger(value) ? { integerValue: String(value) } : { doubleValue: value })
            : Array.isArray(value) ? { arrayValue: { values: value.map(encodeValue) } }
                : typeof value === 'object' ? { mapValue: { fields: encodeFields(value) } } : { stringValue: String(value) };
const encodeFields = data => Object.fromEntries(Object.entries(data).map(([key, value]) => [key, encodeValue(value)]));

// ── 조회 ──
async function requestJson([url, options], timeoutMs = READ_TIMEOUT_MS) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    let response;
    let data;
    try {
        response = await fetch(url, { ...options, signal: controller.signal });
        data = await response.json().catch(() => null);
    } finally { clearTimeout(timer); }
    if (!response.ok || !data) throw Object.assign(new Error('정보를 불러오지 못했습니다.'), { status: response.status });
    return data;
}

// index.html이 미리 부른 응답은 한 번만 쓰고, 오래됐거나 실패했으면 새로 부른다. 조회는 한 번 더 시도한다.
async function read(name) {
    const early = globalThis.__registrationPrefetch?.[name];
    if (early) {
        delete globalThis.__registrationPrefetch[name];
        if (Date.now() - early.at < FRESH_MS) {
            try { return { data: await early.response, at: early.at }; } catch { /* 아래에서 새로 부른다 */ }
        }
    }
    for (let attempt = 0; ; attempt++) {
        const at = Date.now();
        try { return { data: await requestJson(REQUESTS[name]), at }; } catch (error) {
            if (attempt || (error.status >= 400 && error.status < 500 && error.status !== 429)) throw error;
        }
    }
}
const listed = result => (result.data.documents || []).map(decodeDocument);
const listedActive = result => listed(result).filter(item => item.isActive === true);

/** 월별 모집 설정과 입학반. at은 서버에 물어본 시각 */
export async function getOverview() {
    const [months, entrances] = await Promise.all([read('months'), read('entrances')]);
    return { configs: listed(months), entrances: listedActive(entrances), at: Math.min(months.at, entrances.at) };
}

let schedule = null;
/** 칸별 인원(서버가 센 숫자)과 휴강 칸. 1분 안에는 같은 응답을 함께 쓴다. */
export function getSchedule() {
    if (schedule && Date.now() - schedule.at < FRESH_MS) return schedule.promise;
    const early = globalThis.__registrationPrefetch?.occupancy;
    const current = { at: early && Date.now() - early.at < FRESH_MS ? early.at : Date.now() };
    current.promise = Promise.all([read('occupancy'), read('disabled')]).then(([occupancy, disabled]) => {
        if (!occupancy.data.success || !occupancy.data.occupancy) throw new Error('빈자리를 확인하지 못했습니다.');
        return { occupancy: occupancy.data.occupancy, disabled: listed(disabled).map(item => item.key) };
    });
    current.promise.catch(() => { if (schedule === current) schedule = null; });
    schedule = current;
    return current.promise;
}

export const getFAQs = async () => listedActive(await read('faqs')).sort((a, b) => (a.order || 0) - (b.order || 0));
export const getCoachPhone = async () => (await read('settings')).data.settings?.coachPhone || '';

// ── 저장 ──
export const newDocumentId = () => Array.from(crypto.getRandomValues(new Uint8Array(20)),
    byte => 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789'[byte % 62]).join('');

const commit = write => requestJson([`${DOCUMENTS}:commit`, textPost({ writes: [write] })], WRITE_TIMEOUT_MS);
const serverTimes = fields => fields.map(fieldPath => ({ fieldPath, setToServerValue: 'REQUEST_TIME' }));
const UNSURE_MESSAGE = '연결이 끊겨 접수 여부를 확인하지 못했습니다. 이 화면에서 다시 눌러주세요. 같은 신청은 한 번만 접수됩니다.';

// 새 문서만 만든다(exists:false). 응답을 못 받으면 같은 번호로 한 번 더 보내므로 신청이 두 건이 되지 않는다.
// 응답을 못 받은 번호는 unsure에 남긴다 — 다음 거부가 '이미 저장됨'일 수 있어서다.
const unsure = new Set();
async function createOnce(path, data) {
    const write = {
        update: { name: documentName(path), fields: encodeFields(data) },
        updateTransforms: serverTimes(['createdAt', 'updatedAt']),
        currentDocument: { exists: false },
    };
    for (let attempt = 0; ; attempt++) {
        try {
            await commit(write);
            unsure.delete(path);
            return;
        } catch (error) {
            if (error.status === 409 && unsure.has(path)) { unsure.delete(path); return; }
            if (error.status >= 400 && error.status < 500 && error.status !== 429) throw error;
            unsure.add(path);
            if (attempt) throw new Error(UNSURE_MESSAGE, { cause: error });
        }
    }
}

/**
 * 신규 신청 저장. 서버가 저장했다고 답한 뒤에만 끝난다.
 * 모집월 접수중·입학반 날짜/마감/정원·차단 명단은 규칙이 저장과 같은 순간에 검사하고, 거부되면 그때 최신 정보로 이유를 찾는다.
 */
export async function submitRegistration(data, status, id) {
    if (!['pending', 'waitlist'].includes(status)) throw new Error('모집월과 신청 내용을 다시 확인해주세요.');
    if (status === 'pending') assertRegularSlots(data.requestedSlots, data.weeklyFrequency);
    const path = `newStudentRegistrations/${id}`;
    try {
        await createOnce(path, { ...data, status, isWaitlist: status === 'waitlist', coachSeen: false, questionSeen: false });
    } catch (error) {
        if (error.status !== 403) throw error;
        if (unsure.has(path) && await registrationExists(path)) { unsure.delete(path); return; }
        const { configs, entrances } = await getOverview();
        validateRecruitmentSubmission(configs.find(config => config.id === data.recruitmentMonth), data,
            entrances.find(entrance => entrance.id === data.entranceClassId));
        throw Object.assign(error, { code: 'permission-denied' });
    }
}

// 신청서는 코치만 읽을 수 있다. 공개로 허용된 '수정 시각만 갱신'이 되면 이미 저장된 신청이다.
const registrationExists = path => commit({
    update: { name: documentName(path), fields: {} }, updateMask: { fieldPaths: [] },
    updateTransforms: serverTimes(['updatedAt']), currentDocument: { exists: true },
}).then(() => true, () => false);

export async function submitConsultation(data, id) {
    validateConsultation(data);
    const path = `recruitmentConsultations/${id}`;
    try {
        await createOnce(path, {
            recruitmentMonth: data.recruitmentMonth, name: data.name.trim().normalize('NFC'), phone: normalizeInquiryPhone(data.phone),
            message: String(data.message || '').trim(), wantsFourTimes: data.wantsFourTimes === true,
            requestedSlots: (data.requestedSlots || []).map(({ day, period }) => ({ day, period }))
                .sort((a, b) => DAYS.indexOf(a.day) - DAYS.indexOf(b.day)),
            status: 'pending',
        });
    } catch (error) {
        if (error.status !== 403) throw error;
        const { configs } = await getOverview();
        if (configs.find(config => config.id === data.recruitmentMonth)?.status !== 'open') {
            throw new Error('선택한 월의 모집이 마감되었습니다. 모집 안내를 다시 확인해주세요.');
        }
        // 상담 요청은 공개로 확인할 방법이 없다. 앞선 전송의 응답을 못 받았다면 접수됐을 수 있다고 그대로 알린다.
        if (unsure.has(path)) throw new Error('이미 접수되었을 수 있습니다. 근력학교로 확인해주세요.');
        throw Object.assign(error, { code: 'permission-denied' });
    }
}

/**
 * 접수 안내 문자(신청자+코치)를 요청하고 결과를 신청서에 남긴다. 문구·수신번호는 서버가 신청서에서 만든다(2026-11-04).
 * 신청은 이미 저장됐으므로 화면은 기다리지 않는다. keepalive라 신청 직후 화면을 닫아도 요청은 나간다.
 */
export async function sendReceivedNotice(id) {
    const response = await fetch(smsUrl(SHEETS_URL, 'registration-received'), { ...textPost({ registrationId: id }), keepalive: true });
    const result = await response.json().catch(() => ({}));
    const sent = response.ok && result.success && result.studentSMS === true;
    if (!sent || !result.coachSMS) console.warn('안내 문자 발송 실패:', result.error || `HTTP ${response.status}`);
    await commit({
        update: { name: documentName(`newStudentRegistrations/${id}`),
            fields: encodeFields({ smsLog: { reception: { status: sent ? 'sent' : 'failed', at: Date.now() } } }) },
        updateMask: { fieldPaths: ['smsLog.reception'] },
        updateTransforms: serverTimes(['updatedAt']), currentDocument: { exists: true },
    });
    return sent;
}
