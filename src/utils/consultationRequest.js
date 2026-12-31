import { isRecruitmentMonth, koreanDate, normalizeInquiryPhone } from './recruitment';
import { DAYS, PERIODS } from '../data/mockData';

const regularPeriods = PERIODS.filter(p => p.type !== 'free').map(p => p.id);

function validateConsultationSlots(data) {
    const slots = data.requestedSlots || [];
    if (!Array.isArray(slots) || (data.wantsFourTimes === true
        ? slots.length !== 4 || new Set(slots.map(s => s?.day)).size !== 4 ||
            slots.some(s => !s || !DAYS.includes(s.day) || !regularPeriods.includes(s.period))
        : slots.length !== 0)) {
        throw new Error('주4회 희망 시간을 서로 다른 요일로 4개 선택해주세요.');
    }
}

export function validateConsultation(data) {
    validateConsultationSlots(data);
    if (!isRecruitmentMonth(data.recruitmentMonth) || data.recruitmentMonth < koreanDate().slice(0, 7)) {
        throw new Error('모집월을 다시 확인해주세요.');
    }
    if (!data.name?.trim() || data.name.trim().length > 50) throw new Error('이름을 50자 이내로 입력해주세요.');
    if (!/^010\d{8}$/.test(normalizeInquiryPhone(data.phone))) throw new Error('연락처를 010으로 시작하는 11자리로 입력해주세요.');
    if (String(data.message || '').length > 1000) throw new Error('상담 내용은 1,000자 이내로 입력해주세요.');
}

