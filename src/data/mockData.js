// Enhanced Mock Data with Start/End Dates and Holding Features
export const PERIODS = [
    { id: 1, name: '1교시', time: '10:00 ~ 11:30', startHour: 10, startMinute: 0 },
    { id: 2, name: '2교시', time: '12:00 ~ 13:30', startHour: 12, startMinute: 0 },
    { id: 3, name: '3교시(자율)', time: '15:00 ~ 17:00', type: 'free', startHour: 15, startMinute: 0 },
    { id: 4, name: '4교시', time: '18:00 ~ 19:30', startHour: 18, startMinute: 0 },
    { id: 5, name: '5교시', time: '19:50 ~ 21:20', startHour: 19, startMinute: 50 },
    { id: 6, name: '6교시', time: '21:40 ~ 23:10', startHour: 21, startMinute: 40 },
];

export const DAYS = ['월', '화', '수', '목', '금'];

// Max capacity per slot setup
export const MAX_CAPACITY = 7;

// PR 반복 기준형 "다음 중량으로" 통과 기준 (종목명 정확 일치). ⚠️ 종목명 변경 시 깨짐.
export const PR_REP_THRESHOLDS = {
    '12분 맨메이커': 200,
    '5분 한팔 스윙': 100,
    '5분 하이풀': 100,
    '5분 스내치': 100,
};

// Student Membership Information
export const STUDENT_MEMBERSHIPS = [
    {
        studentName: '수강생02',
        startDate: '2026-01-01',
        endDate: '2026-01-31',
        daysRemaining: 22,
        totalHoldingDays: 0
    },
    {
        studentName: '수강생24',
        startDate: '2026-01-05',
        endDate: '2026-02-04',
        daysRemaining: 26,
        totalHoldingDays: 0
    },
    {
        studentName: '수강생09',
        startDate: '2025-12-20',
        endDate: '2026-01-19',
        daysRemaining: 10,
        totalHoldingDays: 2
    },
    {
        studentName: '수강생36',
        startDate: '2026-01-03',
        endDate: '2026-02-02',
        daysRemaining: 24,
        totalHoldingDays: 0
    },
    {
        studentName: '수강생35',
        startDate: '2026-01-10',
        endDate: '2026-02-09',
        daysRemaining: 31,
        totalHoldingDays: 0
    },
    {
        studentName: '수강생71',
        startDate: '2025-12-25',
        endDate: '2026-01-24',
        daysRemaining: 15,
        totalHoldingDays: 1
    },
    {
        studentName: '수강생37',
        startDate: '2026-01-08',
        endDate: '2026-02-07',
        daysRemaining: 29,
        totalHoldingDays: 0
    }
];

// Mock Database replicating Google Sheets structure
export const MOCK_DATA = {
    // Regular Enrolled Students (Fixed Schedule)
    regularEnrollments: [
        { day: '월', period: 1, names: ['수강생14', '수강생70', '수강생17', '수강생56', '수강생62'] },
        { day: '수', period: 1, names: ['수강생14', '수강생70', '수강생62'] },
        { day: '금', period: 1, names: ['수강생14', '수강생69', '수강생56'] },

        { day: '화', period: 2, names: ['수강생02', '수강생24', '수강생09', '수강생36'] },
        { day: '목', period: 2, names: ['수강생24', '수강생03', '수강생51', '수강생09', '수강생36'] },

        { day: '화', period: 4, names: ['수강생35', '수강생71', '수강생37', '수강생18'] },
        { day: '수', period: 4, names: ['수강생72', '수강생37', '수강생66'] },
        { day: '목', period: 4, names: ['수강생52', '수강생18', '수강생44', '수강생57', '수강생37', '수강생71'] },
        { day: '금', period: 4, names: ['수강생71', '수강생37', '수강생33', '수강생46', '수강생57'] },

        { day: '화', period: 5, names: ['수강생48', '수강생25', '수강생15', '수강생01', '수강생33', '수강생42', '수강생05', '수강생13'] },
        { day: '수', period: 5, names: ['수강생48', '수강생15', '수강생01', '수강생33', '수강생26', '수강생01', '수강생05', '수강생31'] },
        { day: '목', period: 5, names: ['수강생48', '수강생16', '수강생25', '수강생01', '수강생33', '수강생26', '수강생01', '수강생11'] },
        { day: '금', period: 5, names: ['수강생48', '수강생16', '수강생15', '수강생01', '수강생13', '수강생27', '수강생40', '수강생21'] },

        { day: '월', period: 6, names: ['수강생27', '수강생40', '수강생19', '수강생04', '수강생29', '수강생22'] },
        { day: '수', period: 6, names: ['수강생04', '수강생41', '수강생22'] },
        { day: '목', period: 6, names: ['수강생04', '수강생27', '수강생22'] },
        { day: '금', period: 6, names: ['수강생04', '수강생27', '수강생22'] },
    ],

    // Temporary Holds (Absence) - Creates an empty spot
    holds: [
        { date: '2026-01-13', day: '월', period: 6, name: '수강생29', reason: '병원' },
        { date: '2026-01-14', day: '화', period: 2, name: '수강생09', reason: '여행' },
        { date: '2026-01-15', day: '수', period: 4, name: '수강생37', reason: '개인사정' },
    ],

    // One-time Substitutes (Filling the empty spots)
    substitutes: [
        { date: '2026-01-13', day: '월', period: 6, name: '수강생21', originalStudent: '수강생29' },
        { date: '2026-01-15', day: '수', period: 4, name: '수강생33', originalStudent: '수강생37' },
    ]
};

// Pricing constants for new student registration
export const PRICING = [
    { frequency: 4, baseCost: 450000, totalWithEntrance: 530000, label: '주4회' },
    { frequency: 3, baseCost: 390000, totalWithEntrance: 470000, label: '주3회' },
    { frequency: 2, baseCost: 310000, totalWithEntrance: 390000, label: '주2회' },
];
export const ENTRANCE_FEE = 80000;

// 한국 공휴일 데이터 (2026~2027년). 앱 전체의 단일 정본 — 다른 파일에 사본을 만들지 말 것.
// 매년 말에 다음 해를 추가해야 한다(2027년분이 빠져 1/1이 수업일로 계산된 사고, 2026-12-03).
export const KOREAN_HOLIDAYS = {
    '2026-01-01': '신정',
    '2026-02-16': '설날',
    '2026-02-17': '설날',
    '2026-02-18': '설날',
    '2026-03-01': '3·1절',
    '2026-05-01': '노동절',
    '2026-05-05': '어린이날',
    '2026-05-25': '부처님 오신 날',
    '2026-06-06': '현충일',
    '2026-08-15': '광복절',
    '2026-09-24': '추석',
    '2026-09-25': '추석',
    '2026-09-26': '추석',
    '2026-10-03': '개천절',
    '2026-10-09': '한글날',
    '2026-12-25': '크리스마스',
    // 2027년 (2026-12-03 추가). 대체공휴일은 관공서 공휴일 규정 기준.
    // 제헌절(7/17 토)의 대체공휴일 여부는 확정 전이라 넣지 않았다 — 필요하면 코치 휴일 관리에서 추가.
    '2027-01-01': '신정',
    '2027-02-06': '설날',
    '2027-02-07': '설날',
    '2027-02-08': '설날',
    '2027-02-09': '설날 대체공휴일',
    '2027-03-01': '3·1절',
    '2027-05-01': '노동절',
    '2027-05-05': '어린이날',
    '2027-05-13': '부처님 오신 날',
    '2027-06-06': '현충일',
    '2027-07-17': '제헌절',
    '2027-08-15': '광복절',
    '2027-08-16': '광복절 대체공휴일',
    '2027-09-14': '추석',
    '2027-09-15': '추석',
    '2027-09-16': '추석',
    '2027-10-03': '개천절',
    '2027-10-04': '개천절 대체공휴일',
    '2027-10-09': '한글날',
    '2027-10-11': '한글날 대체공휴일',
    '2027-12-25': '크리스마스',
    '2027-12-27': '크리스마스 대체공휴일'
};

// Helper function to calculate days remaining
export const calculateDaysRemaining = (endDate) => {
    const today = new Date('2026-01-09'); // Current date for simulation
    const end = new Date(endDate);
    const diffTime = end - today;
    const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24));
    return diffDays;
};

// Helper function to check if membership is expiring soon (within 7 days)
export const isExpiringSoon = (daysRemaining) => {
    return daysRemaining > 0 && daysRemaining <= 7;
};

// Helper function to check if membership is expired
export const isExpired = (daysRemaining) => {
    return daysRemaining <= 0;
};
