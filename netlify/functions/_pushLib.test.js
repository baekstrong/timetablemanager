import process from 'node:process';
import { afterEach, describe, it, expect } from 'vitest';
import { buildMessage, verifyPathFor, filterTargets } from './_pushLib.js';

const coach = { name: '백관장', isCoach: true };
const student = { name: '김수강', isCoach: false };

describe('verifyPathFor — 무엇을 대조할지', () => {
  it('공지는 대조할 문서가 없다', () => {
    expect(verifyPathFor({ type: 'notice' })).toBeNull();
  });
  it('댓글·답글·보강자리는 각자의 문서를 가리킨다', () => {
    expect(verifyPathFor({ type: 'comment', postId: 'p1' })).toEqual(['posts', 'p1']);
    expect(verifyPathFor({ type: 'reply', postId: 'p1', parentId: 'c1' }))
      .toEqual(['posts', 'p1', 'comments', 'c1']);
    expect(verifyPathFor({ type: 'makeupSeat', waitlistId: 'w1' })).toEqual(['makeupWaitlists', 'w1']);
  });
  it('식별자가 없으면 undefined — 핸들러가 400으로 끊는다', () => {
    expect(verifyPathFor({ type: 'comment' })).toBeUndefined();
    expect(verifyPathFor({ type: 'reply', postId: 'p1' })).toBeUndefined();
    expect(verifyPathFor({ type: 'makeupSeat' })).toBeUndefined();
  });
});

describe('buildMessage — 공지', () => {
  it('학생이 부르면 null (자유 텍스트는 코치만)', () => {
    expect(buildMessage({ type: 'notice', names: ['A'], title: 'x' }, student, null)).toBeNull();
  });
  it('코치는 받은 이름 그대로 대상', () => {
    const m = buildMessage({ type: 'notice', names: ['A', 'B'], title: '휴관 안내', content: '내용' }, coach, null);
    expect(m.names).toEqual(['A', 'B']);
    expect(m.title).toContain('휴관 안내');
    expect(m.body).toBe('내용');
  });
  it('대상이 비면 null (전원 발송 사고 방지)', () => {
    expect(buildMessage({ type: 'notice', names: [], title: 'x' }, coach, null)).toBeNull();
  });
  it('길이는 잘린다', () => {
    const m = buildMessage({ type: 'notice', names: ['A'], title: 'ㄱ'.repeat(99), content: 'ㄴ'.repeat(999) }, coach, null);
    expect(m.body.length).toBe(120);
  });
  // 예전엔 cut()이 \s+를 공백 하나로 뭉개서 문단이 전부 한 줄로 붙어 나왔다.
  it('본문의 줄바꿈은 살린다 (문단이 붙어 나오던 문제)', () => {
    const m = buildMessage(
      { type: 'notice', names: ['A'], title: 'x', content: '첫 문단\r\n\n  둘째  문단  \n\n\n셋째 문단' },
      coach, null,
    );
    expect(m.body).toBe('첫 문단\n둘째 문단\n셋째 문단');
  });
  it('제목은 여전히 한 줄 (알림 제목은 줄바꿈이 없어야 한다)', () => {
    const m = buildMessage({ type: 'notice', names: ['A'], title: '휴관\n안내', content: 'x' }, coach, null);
    expect(m.title).toBe('📢 휴관 안내');
  });
});

describe('buildMessage — 댓글/답글', () => {
  it('대상은 클라이언트가 아니라 조회한 글의 작성자', () => {
    const m = buildMessage({ type: 'comment', postId: 'p1', to: '엉뚱한사람' }, student, { author: '박학생' });
    expect(m.names).toEqual(['박학생']);
    expect(m.title).toBe('김수강님이 댓글을 남겼습니다');
  });

  it('본문에 클라이언트 텍스트가 섞이지 않는다', () => {
    const m = buildMessage({ type: 'comment', postId: 'p1', preview: '악성문구' }, student, { author: '박학생' });
    expect(JSON.stringify(m)).not.toContain('악성문구');
  });

  it('답글은 부모 댓글 작성자에게, 답글 문구로', () => {
    const m = buildMessage({ type: 'reply', postId: 'p1', parentId: 'c1' }, student, { author: '박학생' });
    expect(m.names).toEqual(['박학생']);
    expect(m.title).toContain('답글');
  });

  it('글이 없거나 삭제됐거나 본인 글이면 null', () => {
    expect(buildMessage({ type: 'comment', postId: 'p1' }, student, null)).toBeNull();
    expect(buildMessage({ type: 'comment', postId: 'p1' }, student, { author: '박학생', deleted: true })).toBeNull();
    expect(buildMessage({ type: 'comment', postId: 'p1' }, student, { author: '김수강' })).toBeNull();
  });
});

describe('buildMessage — 보강 자리', () => {
  const entry = { status: 'notified', studentName: '박학생', date: '2026-09-01', period: 5 };

  it('notified 대기 항목의 날짜·교시로 문구를 만든다', () => {
    const m = buildMessage({ type: 'makeupSeat', waitlistId: 'w1' }, student, entry);
    expect(m.names).toEqual(['박학생']);
    expect(m.title).toBe('보강 자리가 났습니다 — 9/1(화) 5교시');
    expect(m.body).toContain('보강승인중');
  });

  it('3교시는 자율 표기', () => {
    const m = buildMessage({ type: 'makeupSeat', waitlistId: 'w1' }, student, { ...entry, period: 3 });
    expect(m.title).toContain('3교시(자율)');
  });

  it('아직 안내되지 않았거나 없는 항목이면 null (가짜 자리 알림 차단)', () => {
    expect(buildMessage({ type: 'makeupSeat', waitlistId: 'w1' }, student, { ...entry, status: 'waiting' })).toBeNull();
    expect(buildMessage({ type: 'makeupSeat', waitlistId: 'w1' }, student, null)).toBeNull();
  });
});

it('모르는 타입은 null', () => {
  expect(buildMessage({ type: '해킹' }, coach, null)).toBeNull();
});

describe('TTL — 오프라인이었던 사람에게 언제까지 유효한가', () => {
  it('공지는 1주, 댓글은 하루, 보강 자리는 수락 데드라인과 같은 1시간', () => {
    expect(buildMessage({ type: 'notice', names: ['A'], title: 'x' }, coach, null).ttl).toBe(604800);
    expect(buildMessage({ type: 'comment', postId: 'p1' }, student, { author: '박학생' }).ttl).toBe(86400);
    expect(buildMessage({ type: 'makeupSeat', waitlistId: 'w1' }, student,
      { status: 'notified', studentName: '박학생', date: '2026-09-01', period: 5 }).ttl).toBe(3600);
  });
});

describe('url — 알림을 누르면 어디로 가는가', () => {
  it('댓글·답글은 그 글로', () => {
    expect(buildMessage({ type: 'comment', postId: 'p1' }, student, { author: '박학생' }).url).toBe('./?post=p1');
    expect(buildMessage({ type: 'reply', postId: 'p1', parentId: 'c1' }, student, { author: '박학생' }).url).toBe('./?post=p1');
  });
  it('공지는 그 공지로, postId가 없으면 앱 첫 화면으로', () => {
    expect(buildMessage({ type: 'notice', names: ['A'], title: 'x', postId: 'n1' }, coach, null).url).toBe('./?post=n1');
    expect(buildMessage({ type: 'notice', names: ['A'], title: 'x' }, coach, null).url).toBe('./');
  });
  it('보강 자리는 시간표로 (거기서 보강승인중을 눌러야 하니까)', () => {
    expect(buildMessage({ type: 'makeupSeat', waitlistId: 'w1' }, student,
      { status: 'notified', studentName: '박학생', date: '2026-09-01', period: 5 }).url).toBe('./?page=schedule');
  });
});


describe('본인 답글·같은 기기 알림 방지', () => {
  it.each(['comment', 'reply'])('%s: 본인·표시 이름이 다른 코치·한글 인코딩 차이를 제외한다', type => {
    const req = { type, postId: 'p1', parentId: 'c1' };
    expect(buildMessage(req, student, { author: ' 김수강 ' })).toBeNull();
    expect(buildMessage(req, student, { author: '김수강'.normalize('NFD') })).toBeNull();
    expect(buildMessage(req, coach, { author: '예전 코치 이름', isCoach: true })).toBeNull();
    expect(buildMessage(req, { name: '', isCoach: false }, { author: '박학생' })).toBeNull();
  });
  it.each(['comment', 'reply'])('%s: 다른 계정에 남은 발신 기기 토큰도 제외한다', type => {
    expect(filterTargets({ type }, [{ name: 'A', token: 'mine' }, { name: 'B', token: 'other' }], 'mine'))
      .toEqual([{ name: 'B', token: 'other' }]);
  });
  it('공지·보강 알림과 발신자 토큰이 없는 정상 수신자는 유지한다', () => {
    const targets = [{ name: 'A', token: 'mine' }];
    expect(filterTargets({ type: 'notice' }, targets, 'mine')).toEqual(targets);
    expect(filterTargets({ type: 'makeupSeat' }, targets, 'mine')).toEqual(targets);
    expect(filterTargets({ type: 'reply' }, targets, null)).toEqual(targets);
  });
});

describe('buildMessage — 보강 맞교환 확정', () => {
  const record = {
    status: 'accepted', studentName: '가상A', swapWith: '김수강',
    date: '2026-09-03', period: 4, originalClass: { date: '2026-09-01', period: 5 },
  };
  it('받아준 사람(호출자)이 대기 주인에게 보낸다', () => {
    expect(verifyPathFor({ type: 'makeupSwap', waitlistId: 'w1' })).toEqual(['makeupWaitlists', 'w1']);
    const m = buildMessage({ type: 'makeupSwap', waitlistId: 'w1' }, student, record);
    expect(m.names).toEqual(['가상A']);
    expect(m.title).toBe('보강 맞교환이 확정됐어요');
    expect(m.body).toBe('김수강님과 자리를 바꿨어요. 9/1(화) 5교시 → 9/3(목) 4교시');
  });
  it('확정되지 않았거나 호출자가 교환 상대가 아니면 보내지 않는다', () => {
    expect(buildMessage({ type: 'makeupSwap', waitlistId: 'w1' }, student, { ...record, status: 'waiting' })).toBeNull();
    expect(buildMessage({ type: 'makeupSwap', waitlistId: 'w1' }, { name: '다른사람', isCoach: false }, record)).toBeNull();
    expect(buildMessage({ type: 'makeupSwap', waitlistId: 'w1' }, student, null)).toBeNull();
    expect(verifyPathFor({ type: 'makeupSwap' })).toBeUndefined();
  });
});

describe('makeupSwap 날짜·교시 형식 검증', () => {
  const base = { status: 'accepted', studentName: '가상A', swapWith: '가상B', date: '2099-11-19', period: 4, originalClass: { date: '2099-11-17', period: 5 } };
  const req = { type: 'makeupSwap', waitlistId: 'w1' };
  it('정상 문서는 통과', () => {
    expect(buildMessage(req, { name: '가상B' }, base)).not.toBeNull();
  });
  it('날짜·교시에 임의 문구가 있으면 보내지 않는다', () => {
    expect(buildMessage(req, { name: '가상B' }, { ...base, date: '피싱 링크 http://x' })).toBeNull();
    expect(buildMessage(req, { name: '가상B' }, { ...base, period: '9 클릭하세요' })).toBeNull();
    expect(buildMessage(req, { name: '가상B' }, { ...base, originalClass: { date: '2099-11-17', period: 'x' } })).toBeNull();
  });
});

// 서버(Netlify)는 UTC로 돈다. 한국 자정을 로컬 날짜로 읽으면 9/1 수업이 '8/31(월)'로 나갔다(2026-12-26).
describe('서버 시간대와 상관없이 수업 날짜 그대로 안내한다', () => {
  const originalTZ = process.env.TZ;
  afterEach(() => { if (originalTZ === undefined) delete process.env.TZ; else process.env.TZ = originalTZ; });

  it.each(['UTC', 'Asia/Seoul', 'America/Los_Angeles', 'Pacific/Auckland'])('%s', zone => {
    process.env.TZ = zone;
    const seat = date => buildMessage({ type: 'makeupSeat', waitlistId: 'w1' }, student, { status: 'notified', studentName: '박학생', date, period: 5 }).title;
    expect(seat('2026-09-01')).toContain('9/1(화) 5교시');
    expect(seat('2027-01-01')).toContain('1/1(금) 5교시');
    expect(buildMessage({ type: 'makeupSwap', waitlistId: 'w1' }, student, {
      status: 'accepted', studentName: '가상A', swapWith: '김수강',
      date: '2026-12-31', period: 4, originalClass: { date: '2026-12-28', period: 5 },
    }).body).toContain('12/28(월) 5교시 → 12/31(목) 4교시');
  });
});
