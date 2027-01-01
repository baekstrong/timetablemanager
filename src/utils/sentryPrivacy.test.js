import { afterEach, describe, expect, it } from 'vitest';
import * as Sentry from '@sentry/react';
import { sentryOptions } from './initSentry';
import { HIDDEN, safeText, safeUrl, scrubBreadcrumb, scrubEvent } from './sentryPrivacy';

const NAME = '김기안'; // 테스트 계정
const ENCODED = encodeURIComponent(NAME);
const leaks = (value) => {
  const text = JSON.stringify(value) ?? '';
  return [NAME, ENCODED, NAME.normalize('NFD'), '1234-5678', 'Gian'].filter((secret) => text.includes(secret));
};

describe('오류 수집 개인정보 가리기', () => {
  afterEach(() => Sentry.getClient()?.close());

  it('개인정보가 든 문장은 가리고, 원인을 찾는 데 쓰는 영문 오류는 남긴다', () => {
    for (const text of [
      `학생 정보를 찾을 수 없습니다: ${NAME}`,
      `not found: ${NAME.normalize('NFD')}`,
      `GET /x/${ENCODED} failed`,
      'No document to update: projects/p/databases/(default)/documents/users/Gian Kim',
      `Unexpected token 'G', "Gian 010-1234-5678" is not valid JSON`,
      'call 010-1234-5678',
      'call +82 10-1234-5678',
    ]) expect(leaks(safeText(text)), text).toEqual([]);
    const plain = "Cannot read properties of undefined (reading 'map')";
    expect(safeText(plain)).toBe(plain);
  });

  it('주소는 경로만 남기고 이름 조각을 가린다', () => {
    expect(safeUrl(`https://a.com/v1/projects/p/databases/(default)/documents/users/${ENCODED}?key=1`))
      .toBe(`https://a.com/v1/projects/p/databases/(default)/documents/users/${HIDDEN}`);
    expect(safeUrl(`/app/${NAME}/x?post=1#${NAME}`)).toBe(`/app/${HIDDEN}/x`);
    expect(safeUrl('https://a.com/app/assets/index-Ab_1.js')).toBe('https://a.com/app/assets/index-Ab_1.js');
    expect(leaks(safeUrl('sms:010-1234-5678?body=x'))).toEqual([]);
  });

  it('직전 기록에서 콘솔 출력은 버리고 누른 곳·요청은 이름 없이 남긴다', () => {
    expect(scrubBreadcrumb({ category: 'console', message: NAME, data: { arguments: [NAME] } })).toBeNull();
    expect(scrubBreadcrumb({ category: 'ui.click', message: 'div#root > button.chip[aria-label="Gian 삭제"][title="x"]' }))
      .toEqual({ category: 'ui.click', message: 'div#root > button.chip' });
    expect(scrubBreadcrumb({ category: 'fetch', data: { method: 'GET', status_code: 500, url: `/a/${NAME}`, body: NAME } }))
      .toEqual({ category: 'fetch', data: { method: 'GET', status_code: 500, url: `/a/${HIDDEN}` } });
  });

  it('거르다 실패하면 원문을 보내지 않는다', () => {
    expect(scrubEvent({ exception: { values: [null] }, message: NAME })).toBeNull();
  });

  it('실제 SDK가 전송하는 내용 전체에 개인정보가 없다', async () => {
    const sent = [];
    Sentry.init({
      dsn: 'https://key@example.com/1',
      ...sentryOptions,
      transport: () => ({ send: async (envelope) => { sent.push(envelope); return {}; }, flush: async () => true }),
    });
    Sentry.setUser({ username: NAME });
    Sentry.setTag('student', NAME);
    Sentry.setContext('student', { name: NAME });
    Sentry.addBreadcrumb({ category: 'custom', message: NAME });
    console.log('조회', NAME, { phone: '010-1234-5678' });
    const cause = new Error(`documents/users/${NAME}`);
    Sentry.captureException(new Error(`${NAME} 실패`, { cause }), { extra: { raw: { name: NAME } } });
    Sentry.captureException({ name: NAME, phone: '010-1234-5678' });
    Sentry.captureMessage('Push setup failed: token: timeout', { tags: { pushStep: 'token' }, extra: { standalone: true } });
    await Sentry.flush(1000);

    const events = sent.flatMap(([, items]) => items).filter(([head]) => head.type === 'event').map(([, body]) => body);
    expect(events).toHaveLength(3);
    expect(leaks(sent)).toEqual([]);
    expect(events[0].exception.values.at(-1).stacktrace.frames.length).toBeGreaterThan(0);
    expect(events[2]).toMatchObject({
      message: 'Push setup failed: token: timeout', tags: { pushStep: 'token' }, extra: { standalone: true },
    });
  });
});
