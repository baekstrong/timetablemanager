import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';

const slots = [{ day: '화', period: 1 }, { day: '목', period: 1 }];
const data = { weeklyFrequency: 2, name: '예시', phone: '010-0000-0000', recruitmentMonth: '2026-11', entranceClassId: 'ec1', entranceDate: '2026-11-07', entranceInquiry: '', requestedSlots: slots };
const consultation = { requestedSlots: ['월', '화', '수', '목'].map(day => ({ day, period: 1 })), name: ' 예시 ', phone: '010-0000-0000', recruitmentMonth: '2026-11', message: '상담 원합니다', wantsFourTimes: true };
const month = status => ({ name: 'x/recruitmentMonths/2026-11', fields: { month: { stringValue: '2026-11' }, status: { stringValue: status } } });
const entrance = (change = {}) => ({ name: 'x/entranceClasses/ec1', fields: { date: { stringValue: '2026-11-07' }, isActive: { booleanValue: true }, maxCapacity: { integerValue: '6' }, currentCount: { integerValue: '1' }, ...change } });
const reply = (body, status = 200) => ({ ok: status < 400, status, json: async () => body });
const offline = () => { throw new TypeError('Failed to fetch'); };

let api;
let server; // 서버 흉내: 상태를 바꾸면 다음 조회부터 반영된다
const commits = () => fetch.mock.calls.filter(([url]) => url.endsWith(':commit')).map(([, options]) => JSON.parse(options.body).writes[0]);
beforeEach(async () => {
    vi.resetModules();
    vi.useFakeTimers(); vi.setSystemTime(new Date('2026-10-20T03:00:00Z'));
    server = { months: [month('open')], entrances: [entrance()], commit: () => reply({}), occupancy: () => reply({ success: true, occupancy: { '월-4': 7 } }), sms: () => reply({ success: true, studentSMS: true, coachSMS: true }) };
    vi.stubGlobal('fetch', vi.fn(async url => {
        if (url.endsWith(':commit')) return server.commit(commits().length);
        if (url.includes('/recruitmentMonths')) return reply({ documents: server.months });
        if (url.includes('/entranceClasses')) return reply({ documents: server.entrances });
        if (url.includes('/disabledClasses')) return reply({ documents: [{ name: 'x/d', fields: { key: { stringValue: '수-1' } } }] });
        if (url.endsWith('/occupancy')) return server.occupancy();
        if (url.endsWith('/registration-received')) return server.sms();
        throw new Error(url);
    }));
    api = await import('./publicApi');
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); delete globalThis.__registrationPrefetch; });

describe('모집 정보·시간표 조회', () => {
    it('모집월과 입학반을 화면이 쓰는 값으로 바꾼다', async () => {
        expect(await api.getOverview()).toEqual({ at: Date.now(), configs: [{ id: '2026-11', month: '2026-11', status: 'open' }],
            entrances: [{ id: 'ec1', date: '2026-11-07', isActive: true, maxCapacity: 6, currentCount: 1 }] });
    });
    it('숨긴(비활성) 입학반은 보여주지 않는다', async () => {
        const hidden = entrance(); hidden.fields = { ...hidden.fields, isActive: { booleanValue: false } };
        server.entrances = [hidden];
        expect((await api.getOverview()).entrances).toEqual([]);
    });
    it('미리 부른 응답은 한 번만 쓰고, 1분이 지났으면 버리고 새로 확인한다', async () => {
        const early = at => ({ at, response: Promise.resolve({ documents: [month('closed')] }) });
        globalThis.__registrationPrefetch = { months: early(Date.now() - 1000) };
        expect((await api.getOverview()).configs[0].status).toBe('closed');
        expect((await api.getOverview()).configs[0].status).toBe('open');
        globalThis.__registrationPrefetch = { months: early(Date.now() - 61000) };
        expect((await api.getOverview()).configs[0].status).toBe('open');
    });
    it('미리 부르기가 실패했으면 새로 부르고, 계속 실패하면 빈 정보로 위장하지 않는다', async () => {
        const failed = Promise.reject(new Error('offline')); failed.catch(() => {});
        globalThis.__registrationPrefetch = { occupancy: { at: Date.now(), response: failed } };
        expect(await api.getSchedule()).toEqual({ occupancy: { '월-4': 7 }, disabled: ['수-1'] });
        vi.setSystemTime(Date.now() + 61000);
        server.occupancy = offline;
        await expect(api.getSchedule()).rejects.toThrow();
        server.occupancy = () => reply({ success: false });
        await expect(api.getSchedule()).rejects.toThrow('빈자리');
    });
    it('시간표는 1분 동안 같은 응답을 함께 쓰고 그 뒤에는 다시 센다', async () => {
        await Promise.all([api.getSchedule(), api.getSchedule()]);
        expect(fetch).toHaveBeenCalledTimes(2);
        vi.setSystemTime(Date.now() + 61000);
        await api.getSchedule();
        expect(fetch).toHaveBeenCalledTimes(4);
    });
    it('사전 확인 요청이 붙는 헤더를 쓰지 않는다', async () => {
        await api.getOverview(); await api.getSchedule(); await api.submitRegistration(data, 'pending', 'id');
        for (const [, options] of fetch.mock.calls) expect(Object.entries(options.headers || {})).toEqual(options.method === 'POST' ? [['Content-Type', 'text/plain']] : []);
    });
});

describe('신규 신청 저장', () => {
    it('왕복 한 번으로 새 문서만 만들고 서버 시각을 쓴다', async () => {
        await api.submitRegistration(data, 'waitlist', 'new-id');
        expect(fetch).toHaveBeenCalledTimes(1);
        const [write] = commits();
        expect(write.update.name).toMatch(/\/newStudentRegistrations\/new-id$/);
        expect(write.update.fields).toMatchObject({ status: { stringValue: 'waitlist' }, isWaitlist: { booleanValue: true }, coachSeen: { booleanValue: false }, weeklyFrequency: { integerValue: '2' },
            requestedSlots: { arrayValue: { values: [{ mapValue: { fields: { day: { stringValue: '화' }, period: { integerValue: '1' } } } }, expect.anything()] } } });
        expect(write.currentDocument).toEqual({ exists: false });
        expect(write.updateTransforms.map(item => item.fieldPath)).toEqual(['createdAt', 'updatedAt']);
    });
    it('같은 요일 두 교시는 보내기 전에 거부한다', async () => {
        await expect(api.submitRegistration({ ...data, requestedSlots: [slots[0], slots[0]] }, 'pending', 'id')).rejects.toThrow('같은 요일');
        expect(fetch).not.toHaveBeenCalled();
    });
    it.each([
        ['모집 마감', () => { server.months = [month('closed')]; }, '모집'],
        ['입학반 마감', () => { server.entrances = [entrance({ closed: { booleanValue: true } })]; }, '입학반'],
        ['입학반 만석', () => { server.entrances = [entrance({ currentCount: { integerValue: '6' } })]; }, '입학반'],
        ['입학반 날짜 변경', () => { server.entrances = [entrance({ date: { stringValue: '2026-11-14' } })]; }, '입학반'],
    ])('작성 중 %s: 서버가 거부하면 최신 정보로 이유를 알린다', async (_, change, message) => {
        change(); server.commit = () => reply({}, 403);
        await expect(api.submitRegistration(data, 'pending', 'id')).rejects.toThrow(message);
        expect(commits()).toHaveLength(1);
    });
    it('모집이 열려 있는데 거부되면 차단으로 구분한다', async () => {
        server.commit = () => reply({}, 403);
        await expect(api.submitRegistration(data, 'pending', 'id')).rejects.toMatchObject({ code: 'permission-denied' });
    });
    it('응답이 끊기면 같은 번호로 한 번 더 보내고, 이미 저장됐으면 완료로 본다', async () => {
        server.commit = count => count === 1 ? offline() : reply({}, 409);
        await api.submitRegistration(data, 'pending', 'same-id');
        expect(new Set(commits().map(write => write.update.name)).size).toBe(1);
        server.commit = count => count === 3 ? offline() : count === 4 ? reply({}, 403) : reply({}); // 거부 → 이미 있는지 확인
        await api.submitRegistration(data, 'pending', 'other-id');
        expect(commits().at(-1)).toMatchObject({ update: { fields: {} }, currentDocument: { exists: true } });
    });
    it('계속 끊기면 완료로 처리하지 않고, 다시 눌러도 같은 번호면 한 건이다', async () => {
        server.commit = offline;
        await expect(api.submitRegistration(data, 'pending', 'id')).rejects.toThrow('접수 여부를 확인하지 못했습니다');
        server.commit = () => reply({}, 409);
        await expect(api.submitRegistration(data, 'pending', 'id')).resolves.toBeUndefined();
    });
});

describe('접수 안내 문자', () => {
    it('화면을 닫아도 나가게 요청하고 결과만 신청서에 남긴다', async () => {
        expect(await api.sendReceivedNotice('reg1')).toBe(true);
        expect(fetch.mock.calls[0][1]).toMatchObject({ keepalive: true, body: '{"registrationId":"reg1"}' });
        expect(commits()[0].updateMask.fieldPaths).toEqual(['smsLog.reception']);
        expect(commits()[0].update.fields.smsLog.mapValue.fields.reception.mapValue.fields.status.stringValue).toBe('sent');
    });
    it('문자 실패는 실패로 남긴다', async () => {
        server.sms = () => reply({ success: true, studentSMS: false, coachSMS: true });
        expect(await api.sendReceivedNotice('reg1')).toBe(false);
        expect(JSON.stringify(commits()[0])).toContain('failed');
    });
});

describe('주4회 상담 접수', () => {
    it('희망 시간은 상담 문서에만 저장하고 주횟수·결제·비밀번호를 제외한다', async () => {
        await api.submitConsultation({ ...consultation, weeklyFrequency: 4, password: 'test' }, 'request-1');
        const [write] = commits();
        expect(write.update.name).toMatch(/\/recruitmentConsultations\/request-1$/);
        expect(Object.keys(write.update.fields).sort()).toEqual(['message', 'name', 'phone', 'recruitmentMonth', 'requestedSlots', 'status', 'wantsFourTimes']);
        expect(write.update.fields).toMatchObject({ name: { stringValue: '예시' }, phone: { stringValue: '01000000000' }, wantsFourTimes: { booleanValue: true }, status: { stringValue: 'pending' } });
    });
    it('상담 글에 주4회가 있어도 체크하지 않았다면 희망 표시를 추측하지 않는다', async () => {
        await api.submitConsultation({ ...consultation, message: '주4회가 궁금합니다', wantsFourTimes: false, requestedSlots: [] }, 'request-2');
        expect(commits()[0].update.fields.wantsFourTimes).toEqual({ booleanValue: false });
    });
    it.each(['closed', 'inquiry'])('작성 중 %s 전환은 마감으로 알린다', async status => {
        server.months = [month(status)]; server.commit = () => reply({}, 403);
        await expect(api.submitConsultation(consultation, 'request-1')).rejects.toThrow('마감');
    });
    it.each([{ requestedSlots: [] }, { requestedSlots: consultation.requestedSlots.slice(0, 3) }, { requestedSlots: consultation.requestedSlots.map(s => ({ ...s, period: 3 })) }, { requestedSlots: null }, { name: ' ' }, { phone: '01012' }, { recruitmentMonth: '2026-09' }, { message: 'x'.repeat(1001) }])('잘못된 필수 정보는 보내기 전에 거부한다: %j', async change => {
        await expect(api.submitConsultation({ ...consultation, ...change }, 'bad')).rejects.toThrow();
        expect(fetch).not.toHaveBeenCalled();
    });
    it('연결이 끊긴 뒤 거부되면 완료로 단정하지 않고 확인을 안내한다', async () => {
        server.commit = count => count === 1 ? offline() : reply({}, 403);
        await expect(api.submitConsultation(consultation, 'request-1')).rejects.toThrow('이미 접수되었을 수');
    });
});
