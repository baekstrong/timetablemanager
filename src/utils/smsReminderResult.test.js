import { describe, it, expect } from 'vitest';
import { scheduledAtMs, isReminderDueForCheck, reminderEntryFromGroup, reminderGroupIdOf, smsChip } from './smsStatus';

const reg = (reminder, extra = {}) => ({ smsLog: { reminder }, ...extra });

describe('입학반 리마인더 실제 발송 결과', () => {
  it('예약 시각을 한국 시각으로 해석한다', () => {
    expect(scheduledAtMs('2026-12-09T09:00:00+09:00')).toBe(Date.parse('2026-12-09T00:00:00Z'));
    expect(scheduledAtMs('2026-12-09 09:00:00')).toBe(Date.parse('2026-12-09T00:00:00Z'));
    expect(scheduledAtMs('엉망')).toBeNull();
  });

  it('예약 시각이 지난 예약 건만 확인 대상', () => {
    const r = reg({ status: 'scheduled', scheduledAt: '2026-12-09T09:00:00+09:00', groupId: 'G4V20261203132348PW48AVLVNTDRHZV' });
    expect(isReminderDueForCheck(r, Date.parse('2026-12-09T00:00:30Z'))).toBe(false);
    expect(isReminderDueForCheck(r, Date.parse('2026-12-09T00:02:00Z'))).toBe(true);
    expect(isReminderDueForCheck({ ...r, smsLog: { reminder: { ...r.smsLog.reminder, status: 'sent' } } }, Date.now())).toBe(false);
    // 예전 기록: groupId가 최상위 reminderGroupId에만 있음
    const legacy = reg({ status: 'scheduled', scheduledAt: '2026-12-09T09:00:00+09:00' }, { reminderGroupId: 'G4VOLD1234567890ABCD' });
    expect(reminderGroupIdOf(legacy)).toBe('G4VOLD1234567890ABCD');
    expect(isReminderDueForCheck(legacy, Date.parse('2026-12-10T00:00:00Z'))).toBe(true);
    expect(isReminderDueForCheck(reg({ status: 'scheduled', scheduledAt: '2026-12-09T09:00:00+09:00' }), Date.parse('2026-12-10T00:00:00Z'))).toBe(false);
  });

  it('완료 그룹은 발송완료(완료 시각), 실패·취소는 실패, 진행 중은 그대로', () => {
    const entry = { status: 'scheduled', scheduledAt: '2026-12-09T09:00:00+09:00', groupId: 'G' };
    const sent = reminderEntryFromGroup(entry, { status: 'COMPLETE', count: { sentSuccess: 1, sentFailed: 0 }, dateCompleted: '2026-12-09T00:00:17.360Z' });
    expect(sent).toMatchObject({ status: 'sent', scheduledAt: entry.scheduledAt, groupId: 'G', at: Date.parse('2026-12-09T00:00:17.360Z') });
    expect(smsChip(sent).kind).toBe('sent');
    expect(reminderEntryFromGroup(entry, { status: 'COMPLETE', count: { sentSuccess: 0, sentFailed: 1 } }).status).toBe('failed');
    expect(reminderEntryFromGroup(entry, { status: 'DELETED', count: {} }).status).toBe('failed');
    expect(reminderEntryFromGroup(entry, { status: 'SCHEDULED', count: {} })).toBeNull();
    expect(reminderEntryFromGroup(entry, { status: 'SENDING', count: { sentPending: 1 } })).toBeNull();
    expect(reminderEntryFromGroup(entry, { error: 404 })).toBeNull();
    expect(reminderEntryFromGroup(entry, undefined)).toBeNull();
  });
});
