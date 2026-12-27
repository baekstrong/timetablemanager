import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createMemoryFirestore } from '../../../src/preview/trainingLogReviewFirebase.js';
import html from '../index.html?raw';

// 10.12.0보다 낮은 Firebase는 통신 조각 경계에서 한글 한 글자가 잘리면 글자를 깨뜨리고 조회를 멈춘다.
// 느린 통신에서 코치 훈련일지가 '불러오는 중…'에 머물렀다(2026-12-27, scripts/measure-startup.mjs --only=coach-log로 재현).
describe('훈련일지 Firestore 수신 방식', () => {
    beforeEach(() => { vi.resetModules(); vi.unstubAllGlobals(); });

    it('한글이 깨지는 fetch 수신을 다른 Firestore 호출보다 먼저 끈다', async () => {
        const calls = [];
        const db = {
            settings: value => calls.push(['settings', value]),
            enablePersistence: async () => { calls.push(['enablePersistence']); },
        };
        vi.stubGlobal('window', { firebase: { initializeApp: () => {}, firestore: () => db } });
        const module = await import('./state.js');
        expect(module.firebaseInitialized).toBe(true);
        expect(calls).toEqual([['settings', { useFetchStreams: false, merge: true }], ['enablePersistence']]);
    });

    it('예시 데이터 검토 화면의 가짜 Firebase로도 초기화된다', async () => {
        const memory = createMemoryFirestore();
        const db = memory.db || memory;
        vi.stubGlobal('window', { firebase: { initializeApp: () => {}, firestore: () => db } });
        expect((await import('./state.js')).firebaseInitialized).toBe(true);
    });

    it('이 설정을 확인한 Firebase 버전 그대로다 — 버전을 바꾸면 옛 탭과의 캐시 충돌과 이 설정을 다시 확인할 것', () => {
        expect([...html.matchAll(/firebasejs\/([\d.]+)\//g)].map(match => match[1])).toEqual(['10.7.1', '10.7.1', '10.7.1']);
    });
});
