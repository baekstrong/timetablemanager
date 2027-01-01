// 오류 수집으로 나가는 내용에서 개인정보를 뺀다.
// 보낼 항목만 골라 새로 만든다. 모르는 항목은 기본으로 버리므로 SDK가 바뀌어도 새 항목이 그대로 나가지 않는다.

export const HIDDEN = '[가림]';
const HIDDEN_MESSAGE = '[내용 가림]';

const NON_ASCII_LETTER = /(?![A-Za-z])\p{L}/u; // 한글(자모 분해 포함) 등
const ENCODED_TEXT = /%[c-f][0-9a-f]%|\\u[0-9a-f]{4}/i; // URL·JSON으로 바꿔 적은 한글
const JSON_PARSE_ERROR = /JSON/; // 브라우저가 응답 원문 일부를 오류에 그대로 넣는다

/** 문서 주소는 컬렉션 이름까지만 남긴다(문서 번호가 이름인 컬렉션이 있다). */
const maskDocumentPaths = (text) => text.replace(/(\/documents\/[A-Za-z]+)[/:?][^\n]*/g, `$1/${HIDDEN}`);

/** 안전하다고 볼 수 없는 문장은 일부만 지우지 않고 통째로 가린다. */
export function safeText(value) {
  if (typeof value !== 'string') return undefined;
  const text = maskDocumentPaths(value)
    .replace(/https?:\/\/[^\s"'<>)]+/g, safeUrl)
    .replace(/[^\s@"'<>]+@[^\s@"'<>]+\.[A-Za-z]{2,}/g, HIDDEN)
    .replace(/(?:\+?82[- ]?|0)1\d[- .]?\d{3,4}[- .]?\d{4}/g, HIDDEN);
  const rest = text.split(HIDDEN).join('');
  if (NON_ASCII_LETTER.test(rest) || ENCODED_TEXT.test(rest)) return HIDDEN_MESSAGE;
  if (JSON_PARSE_ERROR.test(rest)) return rest.replace(/["'`][\s\S]*/, HIDDEN);
  return text;
}

/** 주소는 ?·# 뒤를 버리고, 영문·숫자가 아닌 경로 조각은 가린다. */
export function safeUrl(value) {
  if (typeof value !== 'string') return undefined;
  if (/^(?:sms|tel|mailto|data|blob):/i.test(value)) return `${value.split(':')[0]}:${HIDDEN}`;
  return maskDocumentPaths(value.split(/[?#]/)[0])
    .split('/')
    .map((part) => (part === HIDDEN || /^[\w.:()@~+,-]*$/.test(part) ? part : HIDDEN))
    .join('/');
}

const compact = (object) => Object.fromEntries(Object.entries(object).filter(([, value]) => value !== undefined));
const pick = (object, keys) => compact(Object.fromEntries(keys.map((key) => [key, object?.[key]])));

/** 화면 요소는 태그·클래스만 남긴다(aria-label 등의 속성값에 이름이 들어간다). */
const safeElement = (value) => safeText(typeof value === 'string' ? value.replace(/\[[\w-]+="[\s\S]*?"\]/g, '') : value);

/** 오류 직전 기록. 콘솔 출력은 보내지 않는다. */
export function scrubBreadcrumb(breadcrumb) {
  try {
    const { category = '', data } = breadcrumb;
    const base = pick(breadcrumb, ['timestamp', 'type', 'category', 'level']);
    if (category === 'fetch' || category === 'xhr') {
      return { ...base, data: compact({ ...pick(data, ['method', 'status_code']), url: safeUrl(data?.url) }) };
    }
    if (category === 'navigation') {
      return { ...base, data: compact({ from: safeUrl(data?.from), to: safeUrl(data?.to) }) };
    }
    if (category.startsWith('ui.')) return { ...base, message: safeElement(breadcrumb.message) };
    return null;
  } catch {
    return null;
  }
}

const scrubException = (exception) => compact({
  ...pick(exception, ['module', 'thread_id']),
  type: safeText(exception.type),
  value: safeText(exception.value),
  mechanism: exception.mechanism
    && pick(exception.mechanism, ['type', 'handled', 'synthetic', 'exception_id', 'parent_id', 'is_exception_group']),
  stacktrace: exception.stacktrace && {
    frames: (exception.stacktrace.frames || []).map((frame) => compact({
      ...pick(frame, ['lineno', 'colno', 'in_app']),
      filename: safeUrl(frame.filename),
      function: safeText(frame.function),
    })),
  },
});

/** 오류 한 건. 거르다 실패하면 원문을 보내지 않고 버린다. */
export function scrubEvent(event) {
  try {
    return compact({
      ...pick(event, [
        'event_id', 'timestamp', 'platform', 'level', 'environment', 'release', 'dist', 'sdk', 'debug_meta',
        'sdkProcessingMetadata', // SDK 내부용. 전송 직전에 SDK가 지운다
      ]),
      message: safeText(event.message),
      exception: event.exception && { values: (event.exception.values || []).map(scrubException) },
      breadcrumbs: event.breadcrumbs?.map(scrubBreadcrumb).filter(Boolean),
      request: event.request && compact({
        url: safeUrl(event.request.url),
        headers: pick(event.request.headers, ['User-Agent']),
      }),
      contexts: event.contexts && pick(event.contexts, ['culture', 'trace']),
      tags: event.tags && pick(event.tags, ['pushStep', 'pushReason']),
      extra: event.extra && pick(event.extra, ['userAgent', 'standalone']),
    });
  } catch {
    return null;
  }
}
