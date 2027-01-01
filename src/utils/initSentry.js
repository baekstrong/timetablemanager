import * as Sentry from '@sentry/react'
import { scrubBreadcrumb, scrubEvent } from './sentryPrivacy'

const sentryDsn = import.meta.env.VITE_SENTRY_DSN || 'https://375bce57e593bf9c92392de6903fcc64@o4511409251811328.ingest.us.sentry.io/4511409283596288'

// 나가는 내용은 반드시 sentryPrivacy를 거친다. 두 함수를 빼거나 로그·화면 녹화 수집을 켜지 말 것.
export const sentryOptions = {
  sendDefaultPii: false,
  beforeBreadcrumb: scrubBreadcrumb,
  beforeSend: scrubEvent,
  // 인앱 브라우저(WKWebView)가 주입한 스크립트 에러 — 우리 코드 아님
  ignoreErrors: [/window\.webkit\.messageHandlers/],
}

export function initSentry() {
  if (sentryDsn && import.meta.env.PROD) {
    Sentry.init({ dsn: sentryDsn, ...sentryOptions })
  }
}
