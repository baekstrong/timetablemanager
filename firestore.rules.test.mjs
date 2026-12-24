// Firestore 보안 규칙 테스트 — 본인(학생)/코치/비로그인 3개 시나리오.
//
// ⚠️ 일반 `npm test`(vitest run)에 포함되지 않음. Firestore 에뮬레이터가 필요하다.
// 실행:
//   1) 최초 1회:  npm i -D @firebase/rules-unit-testing firebase-tools
//                 (+ Java 17+ 설치 필요 — 에뮬레이터 런타임)
//   2) 실행:      npx firebase emulators:exec --only firestore --project demo-strength \
//                   "npx vitest run firestore.rules.test.mjs"
//
// 목적: 규칙이 (a) 비인증의 전체 덤프를 차단하고, (b) 앱이 실제 쓰는 모든 접근을
//       인증 사용자에게 허용하며, (c) userSecrets 를 전면 봉인하는지 검증.

import { readFileSync } from 'fs';
import { beforeAll, afterAll, beforeEach, describe, it } from 'vitest';
import {
  initializeTestEnvironment,
  assertSucceeds,
  assertFails,
} from '@firebase/rules-unit-testing';
import {
  doc, getDoc, setDoc, updateDoc, deleteDoc,
  collection, getDocs, addDoc, writeBatch, serverTimestamp,
} from 'firebase/firestore';

let testEnv;

beforeAll(async () => {
  testEnv = await initializeTestEnvironment({
    projectId: 'demo-strength',
    firestore: {
      rules: readFileSync('firestore.rules', 'utf8'),
      host: '127.0.0.1',
      port: 8080,
    },
  });
});

afterAll(async () => { await testEnv?.cleanup(); });

// 매 테스트 전 규칙 우회로 시드 주입
beforeEach(async () => {
  await testEnv.clearFirestore();
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, 'userSecrets', '홍길동'), { hash: '$2a$10$abc' });
    await setDoc(doc(db, 'users', '홍길동'), { isCoach: false, tier: 'core' });
    await setDoc(doc(db, 'users', '김코치'), { isCoach: true });
    await setDoc(doc(db, 'holidays', 'h1'), { date: '2026-07-04' });
    await setDoc(doc(db, 'disabledClasses', '월-1'), { off: true });
    await setDoc(doc(db, 'entranceClasses', 'e1'), { when: '7월' });
    await setDoc(doc(db, 'registrationFAQ', 'f1'), { q: 'x' });
    await setDoc(doc(db, 'newStudentRegistrations', 'r1'), { name: '신규', status: 'pending' });
    await setDoc(doc(db, 'recruitmentMonths', '2099-11'), { month: '2099-11', status: 'open', notice: '', inquiryPhone: '' });
    await setDoc(doc(db, 'recruitmentMonths', '2099-10'), { month: '2099-10', status: 'closed', notice: '', inquiryPhone: '' });
    await setDoc(doc(db, 'entranceClasses', 'nov-open'), { date: '2099-11-07', isActive: true, closed: false, maxCapacity: 6, currentCount: 1 });
    await setDoc(doc(db, 'makeupRequests', 'm1'), { studentName: '홍길동', status: 'active' });
    await setDoc(doc(db, 'records', 'rec1'), { userName: '홍길동' });
    await setDoc(doc(db, 'posts', 'p1'), { author: '홍길동', isCoach: false, category: 'free', pinned: false, title: 't', likes: [], commentCount: 0, deleted: false });
    await setDoc(doc(db, 'posts', 'p1', 'comments', 'c1'), { author: '홍길동', isCoach: false, content: 'c', deleted: false });
  });
});

const student = () => testEnv.authenticatedContext('u_hong', { name: '홍길동', isCoach: false }).firestore();
const coach   = () => testEnv.authenticatedContext('u_coach', { name: '김코치', isCoach: true }).firestore();
const anon    = () => testEnv.unauthenticatedContext().firestore();

// ─────────────────────────────────────────────────────────────
describe('비로그인(anon) — 덤프 차단 + 신규등록 funnel만 허용', () => {
  it('신규등록 funnel 공개 read 허용', async () => {
    const db = anon();
    await assertSucceeds(getDoc(doc(db, 'holidays', 'h1')));
    await assertSucceeds(getDoc(doc(db, 'disabledClasses', '월-1')));
    await assertSucceeds(getDoc(doc(db, 'entranceClasses', 'e1')));
    await assertSucceeds(getDoc(doc(db, 'registrationFAQ', 'f1')));
    await assertSucceeds(getDoc(doc(db, 'newStudentRegistrations', 'r1')));
  });

  it('모집월 없는 구버전 신청은 거부하고 접수 문자 결과 갱신은 허용', async () => {
    const db = anon();
    await assertFails(setDoc(doc(db, 'newStudentRegistrations', 'r2'), { name: '새신규', status: 'pending' }));
    await assertSucceeds(updateDoc(doc(db, 'newStudentRegistrations', 'r1'), { 'smsLog.reception': { status: 'sent' } }));
  });

  it('users / userSecrets / 운영 컬렉션 read 전면 차단', async () => {
    const db = anon();
    await assertFails(getDoc(doc(db, 'users', '홍길동')));
    await assertFails(getDocs(collection(db, 'users')));       // 예전엔 전체 덤프됐던 경로
    await assertFails(getDoc(doc(db, 'userSecrets', '홍길동')));
    await assertFails(getDoc(doc(db, 'makeupRequests', 'm1')));
    await assertFails(getDoc(doc(db, 'posts', 'p1')));
    await assertFails(getDoc(doc(db, 'records', 'rec1')));
  });
});

describe('월별 모집의 서버 접수 차단', () => {
  const registration = { weeklyFrequency: 2, name: '예시', phone: '010-1234-5678', recruitmentMonth: '2099-11', status: 'pending', entranceClassId: 'nov-open', entranceDate: '2099-11-07', entranceInquiry: '', entranceInquiryReason: '' };
  it('비로그인도 열린 월의 입학반으로만 신청할 수 있다', async () => {
    await assertSucceeds(setDoc(doc(anon(), 'newStudentRegistrations', 'open-month'), registration));
  });
  it('설정은 비로그인·학생도 조회 가능하지만 코치만 수정 가능', async () => {
    await assertSucceeds(getDoc(doc(anon(), 'recruitmentMonths', '2099-11')));
    await assertFails(updateDoc(doc(anon(), 'recruitmentMonths', '2099-11'), { status: 'closed' }));
    await assertFails(updateDoc(doc(student(), 'recruitmentMonths', '2099-11'), { status: 'closed' }));
    await assertSucceeds(updateDoc(doc(coach(), 'recruitmentMonths', '2099-11'), { status: 'closed' }));
  });
  it('입력 중 코치가 마감하면 최종 서버 쓰기를 거부한다', async () => {
    await updateDoc(doc(coach(), 'recruitmentMonths', '2099-11'), { status: 'closed' });
    await assertFails(setDoc(doc(anon(), 'newStudentRegistrations', 'late-month'), registration));
  });
  it.each(['inquiry', 'closed'])('%s 상태에서는 접수를 거부한다', async status => {
    await updateDoc(doc(coach(), 'recruitmentMonths', '2099-11'), { status });
    await assertFails(setDoc(doc(anon(), 'newStudentRegistrations', 'no-apply'), registration));
  });
  it('미설정 월과 다른 달의 입학반 선택을 거부한다', async () => {
    await assertFails(setDoc(doc(anon(), 'newStudentRegistrations', 'unknown-month'), { ...registration, recruitmentMonth: '2099-12' }));
    await assertFails(setDoc(doc(anon(), 'newStudentRegistrations', 'wrong-month'), { ...registration, entranceDate: '2099-10-07' }));
  });
  it.each([{ closed: true }, { currentCount: 6 }, { isActive: false }, { date: '2099-11-14' }])('입학반 마감·만석·비활성·날짜 변경을 거부한다', async change => {
    await updateDoc(doc(coach(), 'entranceClasses', 'nov-open'), change);
    await assertFails(setDoc(doc(anon(), 'newStudentRegistrations', 'invalid-entrance'), registration));
  });
  it('다른 날 문의도 열린 월 안의 날짜와 사유가 필요하다', async () => {
    const inquiry = { ...registration, entranceClassId: null, entranceDate: '', entranceInquiry: '2099-11-14', entranceInquiryReason: '출장' };
    await assertSucceeds(setDoc(doc(anon(), 'newStudentRegistrations', 'inquiry'), inquiry));
    await assertFails(setDoc(doc(anon(), 'newStudentRegistrations', 'wrong-inquiry'), { ...inquiry, entranceInquiry: '2099-12-05' }));
    await assertFails(setDoc(doc(anon(), 'newStudentRegistrations', 'empty-reason'), { ...inquiry, entranceInquiryReason: '' }));
  });
  it('신청 생성 이후 모집월·신청 상태를 공개 수정으로 우회할 수 없다', async () => {
    const ref = doc(anon(), 'newStudentRegistrations', 'immutable-month');
    await setDoc(ref, registration);
    await assertFails(updateDoc(ref, { recruitmentMonth: '2099-10' }));
    await assertFails(updateDoc(ref, { status: 'approved' }));
    await assertSucceeds(updateDoc(ref, { 'smsLog.reception': { status: 'sent' } }));
  });
  it('차단 명단의 이름 또는 번호면 공개 신청을 거부하고, 명단은 코치만 본다', async () => {
    await setDoc(doc(coach(), 'registrationBlocklist', 'main'), { entries: [], names: ['홍길동'], phones: ['01099998888'] });
    await assertSucceeds(setDoc(doc(anon(), 'newStudentRegistrations', 'not-blocked'), registration));
    await assertFails(setDoc(doc(anon(), 'newStudentRegistrations', 'blocked-name'), { ...registration, name: '홍 길동' }));
    await assertFails(setDoc(doc(anon(), 'newStudentRegistrations', 'blocked-phone'), { ...registration, phone: '010-9999-8888' }));
    await assertFails(getDoc(doc(anon(), 'registrationBlocklist', 'main')));
    await assertFails(getDoc(doc(student(), 'registrationBlocklist', 'main')));
    await assertSucceeds(setDoc(doc(coach(), 'newStudentRegistrations', 'coach-blocked'), { ...registration, name: '홍길동' }));
  });
  it('코치 직접 등록과 기존 신청의 후속 처리는 유지한다', async () => {
    await assertSucceeds(setDoc(doc(coach(), 'newStudentRegistrations', 'direct-coach'), { name: '직접', status: 'approved', registeredByCoach: true }));
    await assertSucceeds(updateDoc(doc(coach(), 'newStudentRegistrations', 'r1'), { status: 'completed' }));
  });
});

// ─────────────────────────────────────────────────────────────
describe('학생 본인(홍길동) — 앱이 쓰는 접근 허용, 코치권한/서버시크릿 차단', () => {
  it('users broad read(뱃지 getDocs) 허용', async () => {
    const db = student();
    await assertSucceeds(getDoc(doc(db, 'users', '김코치')));
    await assertSucceeds(getDocs(collection(db, 'users')));
  });

  it('운영/훈련일지/게시판 read·write 허용', async () => {
    const db = student();
    await assertSucceeds(getDoc(doc(db, 'makeupRequests', 'm1')));
    await assertSucceeds(setDoc(doc(db, 'makeupRequests', 'm2'), { studentName: '홍길동', status: 'active' }));
    await assertSucceeds(setDoc(doc(db, 'records', 'rec2'), { userName: '홍길동' }));
    await assertSucceeds(setDoc(doc(db, 'personalBests', '홍길동__스쿼트'), { userName: '홍길동' }));
    await assertSucceeds(addDoc(collection(db, 'posts'), { author: '홍길동', isCoach: false, category: 'free' }));
    await assertSucceeds(updateDoc(doc(db, 'posts', 'p1'), { likes: ['홍길동'] }));
    await assertSucceeds(setDoc(doc(db, 'posts', 'p1', 'comments', 'c2'), { author: '홍길동', isCoach: false }));
  });

  it('본인 users 문서에 티어/학년 필드 갱신 허용(merge)', async () => {
    const db = student();
    await assertSucceeds(setDoc(doc(db, 'users', '홍길동'), { tier: 'iron', tierMonth: '2026-07', xp: 100 }, { merge: true }));
  });

  it('userSecrets 차단 / isCoach 자가승격 차단 / 타인 users 쓰기 차단', async () => {
    const db = student();
    await assertFails(getDoc(doc(db, 'userSecrets', '홍길동')));
    await assertFails(setDoc(doc(db, 'users', '홍길동'), { isCoach: true }, { merge: true }));   // 권한상승 차단
    await assertFails(setDoc(doc(db, 'users', '김코치'), { tier: 'iron' }, { merge: true }));      // 타인 문서 차단
  });
});

// ─────────────────────────────────────────────────────────────
describe('훈련 기록(records) — 쓰기는 본인 또는 코치만', () => {
  const other = () => testEnv.authenticatedContext('uid-other', { name: '이학생', isCoach: false }).firestore();

  it('본인은 생성·순서 변경·삭제할 수 있다', async () => {
    const db = student();
    await assertSucceeds(setDoc(doc(db, 'records', 'mine'), { userName: '홍길동', order: 0 }));
    await assertSucceeds(updateDoc(doc(db, 'records', 'mine'), { order: 1 }));
    await assertSucceeds(deleteDoc(doc(db, 'records', 'mine')));
    await assertSucceeds(deleteDoc(doc(db, 'records', 'mine'))); // 이미 없는 기록(다른 기기에서 삭제)
  });

  it('남은 조회만 되고 생성·수정·삭제·가로채기는 거부된다', async () => {
    const db = other();
    await assertSucceeds(getDoc(doc(db, 'records', 'rec1')));
    await assertFails(setDoc(doc(db, 'records', 'fake'), { userName: '홍길동' }));
    await assertFails(updateDoc(doc(db, 'records', 'rec1'), { order: 1 }));
    await assertFails(updateDoc(doc(db, 'records', 'rec1'), { userName: '이학생' }));
    await assertFails(deleteDoc(doc(db, 'records', 'rec1')));
  });

  it('본인도 기록을 남의 이름으로 바꾸지 못한다', async () => {
    await assertFails(updateDoc(doc(student(), 'records', 'rec1'), { userName: '이학생' }));
  });

  it('코치는 피드백·삭제를 할 수 있다', async () => {
    const db = coach();
    await assertSucceeds(updateDoc(doc(db, 'records', 'rec1'), { feedback: '좋아요' }));
    await assertSucceeds(deleteDoc(doc(db, 'records', 'rec1')));
  });
});

// ─────────────────────────────────────────────────────────────
describe('메모·1RM·공식 기록 — 쓰기는 본인 또는 코치만', () => {
  const other = () => testEnv.authenticatedContext('uid-other', { name: '이학생', isCoach: false }).firestore();

  it.each(['pinnedMemos', 'archivedMemos', 'coachPinnedMemos', 'oneRMRecords'])('%s', async (col) => {
    await assertSucceeds(setDoc(doc(student(), col, '홍길동'), { memos: [] }));
    await assertSucceeds(updateDoc(doc(coach(), col, '홍길동'), { memos: ['a'] }));
    await assertSucceeds(getDoc(doc(other(), col, '홍길동')));
    await assertFails(setDoc(doc(other(), col, '홍길동'), { memos: [] }));
    await assertFails(deleteDoc(doc(other(), col, '홍길동')));
    await assertFails(updateDoc(doc(student(), col, '홍길동'), { userName: '이학생' }));
    await assertSucceeds(deleteDoc(doc(student(), col, '홍길동')));
  });

  it('personalBests — 남의 기록 수정·삭제·문서 id 선점 거부', async () => {
    const id = '홍길동__데드리프트';
    await assertFails(setDoc(doc(other(), 'personalBests', id), { userName: '이학생' }));
    await assertSucceeds(setDoc(doc(student(), 'personalBests', id), { userName: '홍길동' }));
    await assertFails(updateDoc(doc(other(), 'personalBests', id), { note: 'x' }));
    await assertFails(updateDoc(doc(student(), 'personalBests', id), { userName: '이학생' }));
    await assertFails(deleteDoc(doc(other(), 'personalBests', id)));
    await assertSucceeds(updateDoc(doc(coach(), 'personalBests', id), { note: 'x' }));
    await assertSucceeds(deleteDoc(doc(student(), 'personalBests', id)));
  });
});

// ─────────────────────────────────────────────────────────────
describe('홀딩·결석·시간 변경·도장·게시판 — 본인과 코치만', () => {
  const other = () => testEnv.authenticatedContext('uid-other', { name: '이학생', isCoach: false }).firestore();

  it.each([['holdingRequests', 'active'], ['absenceRequests', 'active'], ['waitlistRequests', 'waiting']])('%s — 본인 신청·취소만', async (col, status) => {
    const data = { studentName: '홍길동', status };
    await assertFails(setDoc(doc(other(), col, 'a'), data));
    await assertSucceeds(setDoc(doc(student(), col, 'a'), data));
    await assertSucceeds(getDoc(doc(other(), col, 'a')));
    await assertFails(updateDoc(doc(other(), col, 'a'), { status: 'cancelled' }));
    await assertFails(updateDoc(doc(student(), col, 'a'), { studentName: '이학생' }));
    await assertSucceeds(updateDoc(doc(student(), col, 'a'), { status: 'cancelled' }));
    await assertFails(updateDoc(doc(student(), col, 'a'), { status }));
    await assertFails(deleteDoc(doc(student(), col, 'a')));
    await assertSucceeds(deleteDoc(doc(coach(), col, 'a')));
  });

  it('시간 변경은 코치가 승인한 뒤에만 수락할 수 있다', async () => {
    const ref = db => doc(db, 'waitlistRequests', 'w');
    await setDoc(ref(student()), { studentName: '홍길동', status: 'waiting' });
    await assertFails(updateDoc(ref(student()), { status: 'notified' }));
    await assertFails(updateDoc(ref(student()), { status: 'accepted' }));
    await assertSucceeds(updateDoc(ref(coach()), { status: 'notified' }));
    await assertSucceeds(updateDoc(ref(student()), { status: 'accepted' }));
  });

  it('도장은 코치가 찍고 본인은 확인만 한다', async () => {
    const ref = db => doc(db, 'monthlyStamps', '홍길동__2026-12');
    await assertFails(setDoc(ref(student()), { userName: '홍길동', grade: 'great' }));
    await assertSucceeds(setDoc(ref(coach()), { userName: '홍길동', grade: 'good', seenByStudent: false }));
    await assertFails(updateDoc(ref(student()), { grade: 'great' }));
    await assertFails(updateDoc(ref(other()), { seenByStudent: true }));
    await assertSucceeds(updateDoc(ref(student()), { seenByStudent: true }));
  });

  it.each(['exercises', 'studentTerminations', 'freeWorkoutAttendance', 'freeWorkoutRoster'])('%s — 코치만 쓴다', async col => {
    await assertFails(setDoc(doc(student(), col, 'x'), { studentName: '홍길동' }));
    await assertSucceeds(setDoc(doc(coach(), col, 'x'), { studentName: '홍길동' }));
    await assertSucceeds(getDoc(doc(student(), col, 'x')));
  });

  it('남의 글·댓글은 내 좋아요와 댓글 수만 바꿀 수 있다', async () => {
    const post = db => doc(db, 'posts', 'p1');
    const comment = db => doc(db, 'posts', 'p1', 'comments', 'c1');
    for (const ref of [post, comment]) {
      await assertFails(updateDoc(ref(other()), { content: 'x' }));
      await assertFails(updateDoc(ref(other()), { deleted: true }));
      await assertFails(updateDoc(ref(other()), { likes: ['홍길동'] }));
      await assertSucceeds(updateDoc(ref(other()), { likes: ['이학생'] }));
      await assertSucceeds(updateDoc(ref(student()), { content: 'x' }));
      await assertSucceeds(updateDoc(ref(coach()), { deleted: true }));
    }
    await assertSucceeds(updateDoc(post(other()), { commentCount: 1 }));
    await assertFails(updateDoc(post(other()), { commentCount: 9 }));
  });

  it.each([{ author: '이학생' }, { isCoach: true }, { category: 'notice' }, { category: 'column' }, { pinned: true }])('수강생은 사칭·공지·고정 글을 쓸 수 없다 %o', async change => {
    const data = { author: '홍길동', isCoach: false, category: 'free', pinned: false, ...change };
    await assertFails(addDoc(collection(student(), 'posts'), data));
    await assertSucceeds(addDoc(collection(coach(), 'posts'), data));
  });
});

// ─────────────────────────────────────────────────────────────
describe('보강·보강 대기 — 본인과 코치만, 남의 것은 맞교환·자리 안내만', () => {
  const X = { date: '2099-12-23', day: '수', period: 5 };
  const Y = { date: '2099-12-24', day: '목', period: 4 };
  const wait = { studentName: '이학생', ...Y, originalClass: X, status: 'waiting', notifiedAt: null };
  const makeup = (studentName, originalClass, makeupClass, swapWith) => ({ studentName, originalClass, makeupClass, status: 'active', swapId: 'w1', swapWith });
  beforeEach(() => testEnv.withSecurityRulesDisabled(async ctx => {
    await setDoc(doc(ctx.firestore(), 'makeupWaitlists', 'w1'), wait);
    await setDoc(doc(ctx.firestore(), 'makeupRequests', 'other'), { studentName: '이학생', originalClass: X, makeupClass: Y, status: 'active' });
  }));
  const swap = (db, { mine = true, accept = true } = {}) => {
    const batch = writeBatch(db);
    batch.set(doc(db, 'makeupRequests', 'swap__이학생__2099-12-23__5'), makeup('이학생', X, Y, '홍길동'));
    if (mine) batch.set(doc(db, 'makeupRequests', 'swap__홍길동__2099-12-24__4'), makeup('홍길동', Y, X, '이학생'));
    if (accept) batch.update(doc(db, 'makeupWaitlists', 'w1'), { status: 'accepted', swapWith: '홍길동' });
    return batch.commit();
  };

  it('맞교환은 두 보강과 상대 대기를 함께 바꿀 때만 허용', async () => {
    await assertFails(swap(student(), { mine: false }));
    await assertFails(swap(student(), { accept: false }));
    await assertSucceeds(swap(student()));
  });

  it('남의 보강·대기 취소 차단, 다음 순번 안내는 서버 시각으로만 허용', async () => {
    const db = student();
    await assertFails(updateDoc(doc(db, 'makeupRequests', 'other'), { status: 'cancelled' }));
    await assertFails(updateDoc(doc(db, 'makeupWaitlists', 'w1'), { status: 'cancelled' }));
    await assertFails(updateDoc(doc(db, 'makeupWaitlists', 'w1'), { status: 'notified', notifiedAt: new Date(0) }));
    await assertSucceeds(updateDoc(doc(db, 'makeupWaitlists', 'w1'), { status: 'notified', notifiedAt: serverTimestamp() }));
  });
});

// ─────────────────────────────────────────────────────────────
describe('운영 설정 — 쓰기는 코치만', () => {
  it.each(['holidays', 'disabledClasses', 'entranceClasses', 'registrationFAQ', 'studentMeta', 'lockedSlots', 'studentCountSnapshots'])('%s', async name => {
    await assertFails(setDoc(doc(student(), name, 'cfg'), { a: 1 }));
    await assertFails(setDoc(doc(anon(), name, 'cfg'), { a: 1 }));
    await assertSucceeds(setDoc(doc(coach(), name, 'cfg'), { a: 1 }));
    await assertSucceeds(getDoc(doc(student(), name, 'cfg')));
  });
});

// ─────────────────────────────────────────────────────────────
describe('코치(김코치) — 계정 쓰기 허용, 서버시크릿은 코치도 차단', () => {
  it('users read/write/create 허용', async () => {
    const db = coach();
    await assertSucceeds(getDocs(collection(db, 'users')));
    await assertSucceeds(updateDoc(doc(db, 'users', '홍길동'), { tier: 'iron' }));
    await assertSucceeds(updateDoc(doc(db, 'users', '홍길동'), { isCoach: true }));   // 코치는 isCoach도 가능
    await assertSucceeds(setDoc(doc(db, 'users', '새학생'), { isCoach: false, createdAt: 1 })); // 계정 생성
  });

  it('운영 컬렉션 read/write + 신규신청 delete 허용', async () => {
    const db = coach();
    await assertSucceeds(setDoc(doc(db, 'holidays', 'h2'), { date: '2026-07-05' }));
    await assertSucceeds(setDoc(doc(db, 'makeupRequests', 'm3'), { studentName: '홍길동', status: 'active' }));
    await assertSucceeds(deleteDoc(doc(db, 'newStudentRegistrations', 'r1')));
  });

  it('userSecrets 는 코치도 read/write 차단(서버 Admin 전용)', async () => {
    const db = coach();
    await assertFails(getDoc(doc(db, 'userSecrets', '홍길동')));
    await assertFails(setDoc(doc(db, 'userSecrets', '홍길동'), { hash: 'x' }));
  });
});

describe('보강 시간 변경 (2026-12-24)', () => {
  const change = (db, id, name) => {
    const batch = writeBatch(db);
    batch.set(doc(db, 'makeupRequests', 'changed'), { studentName: name, status: 'active', changedFrom: id, freeChange: true });
    batch.update(doc(db, 'makeupRequests', id), { status: 'cancelled', updatedAt: serverTimestamp() });
    return batch.commit();
  };
  it('본인 보강은 새 보강 생성 + 기존 취소를 한 번에 할 수 있다', async () => {
    await assertSucceeds(change(student(), 'm1', '홍길동'));
  });
  it('남의 보강이나 맞교환한 보강은 바꿀 수 없다', async () => {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'makeupRequests', 'theirs'), { studentName: '이학생', status: 'active' });
      await setDoc(doc(ctx.firestore(), 'makeupRequests', 'swapped'), { studentName: '홍길동', status: 'active', swapWith: '이학생' });
    });
    await assertFails(change(student(), 'theirs', '홍길동'));
    await assertFails(change(student(), 'swapped', '홍길동'));
  });
});
