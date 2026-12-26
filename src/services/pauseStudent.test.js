import { describe, it, expect } from 'vitest';
import { countRemainingSessions, todaySessionDone, firstClassDayOnOrAfter, calculatePausedStudentResumePlan } from './googleSheetsService';

describe('countRemainingSessions (양끝 포함, 공휴일 제외)', () => {
  it('화/목 주2회, 6/17~6/30 → 18·23·25·30 = 4회', () => {
    expect(countRemainingSessions(new Date('2026-06-17T00:00:00'), new Date('2026-06-30T00:00:00'), '화5목5', [])).toBe(4);
  });
  it('미리등록 주2회 한 달치(시작일부터, 8번째 수업일까지) → 8회', () => {
    // 월/목 주2회, 7/2(목)~7/27(월): 2,6,9,13,16,20,23,27 = 8 (calculateEndDate가 잡는 종료일)
    expect(countRemainingSessions(new Date('2026-07-02T00:00:00'), new Date('2026-07-27T00:00:00'), '월2목2', [])).toBe(8);
  });
  it('공휴일은 제외 (firebase 공휴일 6/18)', () => {
    expect(countRemainingSessions(new Date('2026-06-17T00:00:00'), new Date('2026-06-30T00:00:00'), '화5목5', [{ date: '2026-06-18' }])).toBe(3);
  });
});

describe('todaySessionDone (오늘 교시 종료 여부)', () => {
  it('화 2교시(끝 13:30) — 13:31이면 끝남', () => {
    expect(todaySessionDone('화2', new Date('2026-06-16T13:31:00'))).toBe(true);
  });
  it('화 2교시 — 11:59면 아직 안 끝남(시작 전)', () => {
    expect(todaySessionDone('화2', new Date('2026-06-16T11:59:00'))).toBe(false);
  });
  it('오늘(화) 수업 없으면 false', () => {
    expect(todaySessionDone('월5목5', new Date('2026-06-16T23:00:00'))).toBe(false);
  });
});

describe('firstClassDayOnOrAfter (재개 시작일 보정)', () => {
  it('화(6/16)에서 월/수 스케줄 → 다음 수업일 수(6/17)', () => {
    const d = firstClassDayOnOrAfter(new Date('2026-06-16T00:00:00'), '월5수5');
    expect([d.getMonth() + 1, d.getDate()]).toEqual([6, 17]);
  });
  it('이미 수업일이면 그 날 그대로', () => {
    const d = firstClassDayOnOrAfter(new Date('2026-06-17T00:00:00'), '월5수5'); // 6/17=수
    expect([d.getMonth() + 1, d.getDate()]).toEqual([6, 17]);
  });
});

describe('calculatePausedStudentResumePlan (재개 모달 종료일 미리보기)', () => {
  const registrations = [{ n: 3 }, { n: 2 }];

  it('선택한 시간표에 맞춰 실제 시작일과 최종 종료일을 다시 계산', () => {
    const mondayWednesday = calculatePausedStudentResumePlan(
      registrations,
      new Date(2026, 5, 16),
      '월1수1',
      [],
    );
    const tuesdayThursday = calculatePausedStudentResumePlan(
      registrations,
      new Date(2026, 5, 16),
      '화2목2',
      [],
    );

    expect(mondayWednesday.map(plan => [plan.start, plan.end])).toEqual([
      ['260617', '260624'],
      ['260629', '260701'],
    ]);
    expect(tuesdayThursday.map(plan => [plan.start, plan.end])).toEqual([
      ['260616', '260623'],
      ['260625', '260630'],
    ]);
  });

  it('선택한 슬롯 수를 새 주횟수로 사용', () => {
    const [plan] = calculatePausedStudentResumePlan(
      [{ n: 4 }],
      new Date(2026, 5, 16),
      '화2목2금2',
      [],
      3,
    );
    expect(plan).toMatchObject({ schedule: '화2목2금2', weekly: '3', start: '260616', end: '260623' });
  });

  it('주횟수와 시간표 개수가 다르면 거부', () => {
    expect(() => calculatePausedStudentResumePlan(
      [{ n: 4 }],
      new Date(2026, 5, 16),
      '화2목2',
      [],
      3,
    )).toThrow('주 3회에 맞게 시간표를 3개 선택해주세요.');
  });

  it('주횟수는 평일 기준 1~5회만 허용', () => {
    expect(() => calculatePausedStudentResumePlan(
      [{ n: 4 }],
      new Date(2026, 5, 16),
      '월1화1수1목1금1',
      [],
      6,
    )).toThrow('주횟수는 1회부터 5회까지 선택할 수 있습니다.');
  });

  it('직접 입력한 종료일은 마지막 정지 등록의 자동 종료일을 덮어쓴다', () => {
    const plan = calculatePausedStudentResumePlan(
      [{ n: 3 }, { n: 2 }],
      new Date(2026, 5, 16),
      '월1수1',
      [],
      2,
      '2026-07-10',
    );
    expect(plan.map(item => [item.start, item.end])).toEqual([
      ['260617', '260624'],
      ['260629', '260710'],
    ]);
  });

  it('직접 입력한 종료일이 마지막 등록 시작일보다 빠르면 거부', () => {
    expect(() => calculatePausedStudentResumePlan(
      [{ n: 3 }, { n: 2 }],
      new Date(2026, 5, 16),
      '월1수1',
      [],
      2,
      '2026-06-28',
    )).toThrow('종료일은 마지막 등록 시작일(2026-06-29) 이후로 선택해주세요.');
  });

  it('존재하지 않는 종료일은 거부', () => {
    expect(() => calculatePausedStudentResumePlan(
      [{ n: 3 }],
      new Date(2026, 5, 16),
      '월1수1',
      [],
      2,
      '2026-02-30',
    )).toThrow('종료일을 확인해주세요.');
  });

  it('같은 요일에 두 교시를 선택한 시간표는 거부', () => {
    expect(() => calculatePausedStudentResumePlan(
      [{ n: 4 }],
      new Date(2026, 5, 16),
      '화1화2',
      [],
    )).toThrow('같은 요일에는 한 교시만 선택할 수 있습니다.');
  });
});
