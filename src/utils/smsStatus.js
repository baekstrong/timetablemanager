// 신규 수강생 자동 문자 상황판: 상태 매핑/집계 순수 로직

export const SMS_TYPES = [
  { key: 'reception', label: '접수확인' },
  { key: 'approval', label: '승인문자' },
  { key: 'reminder', label: '입학반 리마인더' },
];

// 'YYYY-MM-DD HH:mm:ss' 예약 시각 → 'M/D HH:mm' (파싱 실패 시 null)
export function formatScheduledAt(scheduledAt) {
  if (!scheduledAt || typeof scheduledAt !== 'string') return null;
  const m = scheduledAt.match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/);
  if (!m) return null;
  return `${parseInt(m[2], 10)}/${parseInt(m[3], 10)} ${m[4]}:${m[5]}`;
}

// ms 타임스탬프 → 'M/D HH:mm' (파싱 실패 시 null)
export function formatAt(ms) {
  if (typeof ms !== 'number' || !Number.isFinite(ms) || ms <= 0) return null;
  const d = new Date(ms);
  if (Number.isNaN(d.getTime())) return null;
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getMonth() + 1}/${d.getDate()} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

// 로그 엔트리 → 칩 표시 {kind, label}
// 발송/실패는 기록 시각(at), 예약은 발송 예정 시각(scheduledAt)을 함께 보여준다.
export function smsChip(entry) {
  if (entry && entry.status === 'sent') {
    const at = formatAt(entry.at);
    return { kind: 'sent', label: at ? `${at} 발송완료` : '발송완료' };
  }
  if (entry && entry.status === 'scheduled') {
    const at = formatScheduledAt(entry.scheduledAt);
    return { kind: 'scheduled', label: at ? `${at} 예약완료` : '예약완료' };
  }
  if (entry && entry.status === 'failed') {
    const at = formatAt(entry.at);
    return { kind: 'failed', label: at ? `${at} 실패` : '실패' };
  }
  return { kind: 'none', label: '미발송' };
}

// scheduledAt 미기록(과거 데이터) 시 "입학반 3일 전 오전 9시" 규칙으로 예약 시각 추정.
// 추정 시각이 이미 지났으면 즉시 발송됐을 수도 있어 단정하지 않는다(null).
export function expectedReminderAt(reg, now = new Date()) {
  if (!reg || !reg.entranceDate) return null;
  const d = new Date(reg.entranceDate + 'T00:00:00');
  if (Number.isNaN(d.getTime())) return null;
  d.setDate(d.getDate() - 3);
  d.setHours(9, 0, 0, 0);
  if (d.getTime() <= now.getTime()) return null;
  return `${d.getMonth() + 1}/${d.getDate()} 09:00`;
}

// 입학반 리마인더가 기대되는 등록인지 (입학반 정보 있을 때만)
export function isReminderExpected(reg) {
  return Boolean(reg && reg.entranceClassDate && reg.entranceDate);
}

// 입학반 날짜가 미래라 리마인더 재예약이 가능한지
export function isReminderResendable(reg) {
  if (!reg || !reg.entranceDate) return false;
  const t = new Date(reg.entranceDate).getTime();
  if (Number.isNaN(t)) return false;
  return t > Date.now();
}

// 등록 건의 누락/실패 문자 개수 (수강생 3종 기준; 승인/리마인더는 해당될 때만)
export function smsIssueCount(reg) {
  // smsLog 필드 자체가 없으면 로깅 도입 이전 데이터 → 실제로는 발송됐을 수 있어 단정 불가.
  // (로깅 도입 후 생성분은 자가신청=reception, 코치등록=approval 이 항상 기록된다)
  if (!reg || !reg.smsLog) return 0;
  const log = reg.smsLog;
  let issues = 0;
  const bad = (e) => !e || e.status === 'failed';
  // 코치 직접 등록(재등록 포함)은 접수확인 문자를 안 보냄 → 그 항목만 집계 제외
  if (!reg.registeredByCoach && bad(log.reception)) issues++;
  if (reg.status === 'approved') {
    if (bad(log.approval)) issues++;
    if (isReminderExpected(reg) && bad(log.reminder)) issues++;
  }
  return issues;
}

// ─── 입학반 리마인더 실제 발송 결과 확인 (2026-12-12) ───
// 예약해 둔 리마인더는 예약 시각이 지나도 smsLog가 'scheduled'로 남는다.
// 신규 화면을 열 때 예약 시각이 지난 건만 Solapi 그룹 상태로 확인해 'sent'/'failed'로 바꾼다.

export function reminderGroupIdOf(reg) {
  return reg?.smsLog?.reminder?.groupId || reg?.reminderGroupId || null;
}

// 'YYYY-MM-DDTHH:mm:ss+09:00' 또는 오프셋 없는 'YYYY-MM-DD HH:mm:ss'(한국 시각) → ms
export function scheduledAtMs(scheduledAt) {
  if (!scheduledAt || typeof scheduledAt !== 'string') return null;
  const m = scheduledAt.match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?/);
  if (!m) return null;
  const hasOffset = /(Z|[+-]\d{2}:?\d{2})$/.test(scheduledAt.trim());
  const ms = hasOffset
    ? Date.parse(scheduledAt.trim().replace(' ', 'T'))
    : Date.parse(`${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6] || '00'}+09:00`);
  return Number.isFinite(ms) ? ms : null;
}

// 예약 시각이 지나(+1분 여유) 실제 결과를 확인해야 하는 리마인더인지
export function isReminderDueForCheck(reg, now = Date.now()) {
  const entry = reg?.smsLog?.reminder;
  if (!entry || entry.status !== 'scheduled') return false;
  if (!reminderGroupIdOf(reg)) return false;
  const due = scheduledAtMs(entry.scheduledAt);
  if (due == null) return false;
  return due + 60 * 1000 <= now;
}

// Solapi 그룹 정보 → 새 smsLog.reminder 항목. 아직 결과가 안 나왔으면 null(그대로 둠).
export function reminderEntryFromGroup(entry, group) {
  if (!group || typeof group !== 'object') return null;
  const base = { ...(entry || {}) };
  const count = group.count || {};
  const atOf = (...vals) => {
    for (const v of vals) {
      const t = Date.parse(v || '');
      if (Number.isFinite(t)) return t;
    }
    return Date.now();
  };
  if (group.status === 'DELETED' || group.status === 'CANCELED' || group.status === 'CANCELLED') {
    return { ...base, status: 'failed', at: atOf(group.dateUpdated), reason: 'cancelled' };
  }
  if (group.status === 'COMPLETE' || group.status === 'FAILED') {
    if ((count.sentSuccess || 0) > 0) {
      return { ...base, status: 'sent', at: atOf(group.dateCompleted, group.dateSent) };
    }
    if ((count.sentFailed || 0) > 0 || (count.registeredFailed || 0) > 0 || group.status === 'FAILED') {
      return { ...base, status: 'failed', at: atOf(group.dateCompleted, group.dateSent) };
    }
  }
  return null;
}
