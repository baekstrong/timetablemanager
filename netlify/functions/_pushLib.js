// 푸시 본문 생성 — firebase-admin에 의존하지 않아 테스트에서 그냥 import 된다 (_authLib.js와 같은 이유)
const cut = (v, n) => String(v || '').replace(/\s+/g, ' ').trim().slice(0, n);

// 공지 본문은 줄바꿈을 살린다 — cut()은 \s+를 뭉개서 문단이 한 덩어리로 붙어버렸다.
// 빈 줄은 지운다: 알림창은 보이는 줄 수가 곧 공간이라 빈 줄에 한 줄을 내줄 여유가 없다.
const cutBody = (v, n) => String(v || '')
  .split(/\r?\n/)
  .map((line) => line.replace(/\s+/g, ' ').trim())
  .filter(Boolean)
  .join('\n')
  .slice(0, n);

const PERIOD_LABELS = { 1: '1교시', 2: '2교시', 3: '3교시(자율)', 4: '4교시', 5: '5교시', 6: '6교시' };
const DAY_NAMES = ['일', '월', '화', '수', '목', '금', '토'];

// 서버(Netlify)는 UTC라 한국 자정을 만들어 로컬 날짜로 읽으면 하루 전이 나온다. 날짜 문자열의 달력 날짜만 쓴다.
function formatDateText(dateStr) {
  const d = new Date(`${dateStr}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return String(dateStr || '');
  return `${d.getUTCMonth() + 1}/${d.getUTCDate()}(${DAY_NAMES[d.getUTCDay()]})`;
}

/**
 * 이 요청을 보내도 되는지 확인하려면 어떤 문서를 읽어야 하는가.
 * 핸들러가 이 경로를 읽어 buildMessage에 record로 넘긴다. null이면 조회 불필요(공지).
 */
function verifyPathFor(req) {
  switch (req.type) {
    case 'comment':
      return req.postId ? ['posts', req.postId] : undefined;
    case 'reply':
      return req.postId && req.parentId ? ['posts', req.postId, 'comments', req.parentId] : undefined;
    case 'makeupSeat':
    case 'makeupSwap':
      return req.waitlistId ? ['makeupWaitlists', req.waitlistId] : undefined;
    default:
      return null; // 조회 불필요
  }
}

/**
 * 본문은 전부 여기서 만든다 — 클라이언트가 준 텍스트는 코치 공지 말고는 쓰지 않는다.
 * 대상(names)도 클라이언트 말이 아니라 조회한 문서에서 뽑는다.
 * @param {object} req    클라이언트 요청
 * @param {{name:string,isCoach:boolean}} caller  ID 토큰 클레임
 * @param {object|null} record  verifyPathFor가 가리킨 문서 데이터 (없으면 null)
 * @returns {{names: string[], title: string, body: string, tag: string, url: string, ttl: number} | null}
 */
function buildMessage(req, caller, record) {
  switch (req.type) {
    case 'notice':
      // 자유 텍스트는 여기뿐 — 코치만.
      if (!caller.isCoach) return null;
      if (!Array.isArray(req.names) || req.names.length === 0) return null;
      return {
        names: req.names,
        title: `📢 ${cut(req.title, 60)}`,
        body: cutBody(req.content, 120),
        tag: 'notice',
        url: req.postId ? `./?post=${req.postId}` : './',
        ttl: 604800, // 1주 — 폰을 꺼두고 잔 사람도 켜면 받아야 한다
      };

    case 'comment':
    case 'reply': {
      // 대상은 실제 글/부모댓글 작성자. 본인에게는 안 보낸다.
      // ponytail: 호출자가 정말 댓글을 달았는지까지는 확인 안 함(문서 1개 더 읽어야 함).
      //           남는 위험은 "실재하는 글쓴이에게 자기 이름으로 반복 알림" — 문구가 고정이고
      //           발신자가 이름으로 드러나므로 여기서 끊는다. 악용 사례가 생기면 댓글 문서까지 대조.
      const author = record?.author;
      const name = String(caller.name || '').normalize('NFC').trim();
      if (!author || !name || record.deleted
          || String(author).normalize('NFC').trim() === name
          || (record.isCoach && caller.isCoach)) return null;
      return {
        names: [author],
        title: `${caller.name}님이 ${req.type === 'reply' ? '답글' : '댓글'}을 남겼습니다`,
        body: req.type === 'reply' ? '내 댓글에 답글이 달렸습니다.' : '내 글에 새 댓글이 달렸습니다.',
        tag: 'board',
        url: `./?post=${req.postId}`,
        ttl: 86400, // 하루 지나서 뜨는 댓글 알림은 의미가 없다
      };
    }

    case 'makeupSeat': {
      // 실제로 자리 안내가 나간(notified) 대기 항목에만. 날짜·교시도 그 문서에서 읽는다.
      if (!record || record.status !== 'notified' || !record.studentName) return null;
      const label = PERIOD_LABELS[record.period] || `${record.period}교시`;
      return {
        names: [record.studentName],
        title: `보강 자리가 났습니다 — ${formatDateText(record.date)} ${label}`,
        body: '1시간 내에 앱 시간표에서 [보강승인중] 칸을 눌러 수락해주세요. 미응답 시 다음 대기자에게 넘어갑니다.',
        tag: 'makeup-seat',
        url: './?page=schedule',
        ttl: 3600, // 수락 데드라인과 같게 — 늦게 도착하면 이미 다음 순번으로 넘어갔다
      };
    }

    case 'makeupSwap': {
      // 맞교환 확정(2026-11-11) — 상대가 내 대기를 받아줬다. 받아준 사람(호출자)만 보낼 수 있고,
      // 대상은 그 대기의 주인. 대기 문서가 accepted이고 swapWith가 호출자 이름이어야 한다.
      const caller_ = String(caller.name || '').normalize('NFC').trim();
      const partner = String(record?.swapWith || '').normalize('NFC').trim();
      if (!record || record.status !== 'accepted' || !record.studentName || !partner || partner !== caller_) return null;
      // 대기 문서는 로그인한 수강생이 쓸 수 있으므로 날짜·교시를 엄격히 확인해 임의 문구가 끼지 않게 한다.
      const from = record.originalClass || {};
      const okDate = (d) => /^\d{4}-\d{2}-\d{2}$/.test(String(d || ''));
      const okPeriod = (p) => Object.prototype.hasOwnProperty.call(PERIOD_LABELS, String(p));
      if (!okDate(from.date) || !okDate(record.date) || !okPeriod(from.period) || !okPeriod(record.period)) return null;
      const label = (p) => PERIOD_LABELS[String(p)];
      return {
        names: [record.studentName],
        title: '보강 맞교환이 확정됐어요',
        body: `${cut(record.swapWith, 20)}님과 자리를 바꿨어요. ${formatDateText(from.date)} ${label(from.period)} → ${formatDateText(record.date)} ${label(record.period)}`,
        tag: 'makeup-swap',
        url: './?page=schedule',
        ttl: 86400,
      };
    }

    default:
      return null;
  }
}

// 같은 기기를 다른 계정으로 쓴 흔적이 있어도 댓글 알림을 발신 기기로 되돌려 보내지 않는다.
function filterTargets(req, targets, callerToken) {
  if (!['comment', 'reply'].includes(req.type) || !callerToken) return targets;
  return targets.filter(target => target.token !== callerToken);
}

module.exports = { buildMessage, verifyPathFor, filterTargets };
