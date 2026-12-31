import { db } from '../config/firebase';
import {
    collection, doc, documentId, getDocsFromServer,
    query, where, setDoc, serverTimestamp,
} from 'firebase/firestore';
import {
    koreanDate, isRecruitmentMonth, shiftMonth, monthEntrances, isEntranceAvailable,
    normalizeInquiryPhone, isInquiryPhone, RECRUITMENT_STATUSES,
} from '../utils/recruitment';

function requireDb() {
    if (!db) throw new Error('모집 정보를 불러올 수 없습니다. 잠시 후 다시 시도해주세요.');
}
const list = snapshot => snapshot.docs.map(d => ({ ...d.data(), id: d.id }));

export async function getRecruitmentMonths({ includePast = false } = {}) {
    requireDb();
    const current = koreanDate().slice(0, 7);
    return list(await getDocsFromServer(query(collection(db, 'recruitmentMonths'),
        ...(!includePast ? [where(documentId(), '>=', current)] : []), where(documentId(), '<=', shiftMonth(current, 12)))));
}

async function getRecruitmentOverview() {
    requireDb();
    const [configs, entrances] = await Promise.all([
        getRecruitmentMonths(),
        getDocsFromServer(query(collection(db, 'entranceClasses'), where('isActive', '==', true))).then(list),
    ]);
    return { configs, entrances };
}

export async function saveRecruitmentMonth(month, data) {
    requireDb();
    if (!isRecruitmentMonth(month) || month < koreanDate().slice(0, 7) || month > shiftMonth(koreanDate().slice(0, 7), 12)) {
        throw new Error('현재 달부터 12개월 뒤까지 모집월을 선택해주세요.');
    }
    if (!RECRUITMENT_STATUSES[data.status]) throw new Error('모집 상태를 선택해주세요.');
    const phone = normalizeInquiryPhone(data.inquiryPhone);
    if (phone && !isInquiryPhone(phone)) throw new Error('문자 문의번호를 확인해주세요.');
    if (String(data.notice || '').length > 300) throw new Error('모집 안내는 300자 이내로 입력해주세요.');
    if (data.status === 'open') {
        const { entrances } = await getRecruitmentOverview();
        if (!monthEntrances(entrances, month).some(isEntranceAvailable)) {
            throw new Error('먼저 해당 월에 신청 가능한 입학반 날짜·시간·정원을 등록해주세요.');
        }
    }
    await setDoc(doc(db, 'recruitmentMonths', month), {
        month, status: data.status, inquiryPhone: phone, notice: String(data.notice || '').trim(),
        updatedAt: serverTimestamp(),
    });
}
