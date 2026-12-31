// 신규 신청 화면(?register=true) 전용 진입점. 앱 본체(시간표·로그인·Firebase SDK)를 받지 않는다.
// index.html이 주소를 보고 이 파일과 src/main.jsx 중 하나만 받는다(vite-registration-page.js).
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import '../index.css'
import NewStudentRegistration from '../components/NewStudentRegistration.jsx'

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <NewStudentRegistration />
  </StrictMode>,
)

// 글꼴 목록과 오류 수집은 화면이 뜬 뒤에 받는다. 그 전에는 휴대폰 기본 글꼴로 보인다.
const afterLoad = () => {
  import('../fonts.css').catch(() => {})
  import('../utils/initSentry').then(({ initSentry }) => initSentry()).catch(() => {})
}
if (document.readyState === 'complete') afterLoad()
else window.addEventListener('load', afterLoad)
