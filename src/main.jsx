import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './fonts.css'
import './index.css'
import App from './App.jsx'
import { startCourseNoticeSession } from './utils/courseNoticeSession'
import { captureInstallPrompt } from './utils/installPrompt'
import { initSentry } from './utils/initSentry'

startCourseNoticeSession()
captureInstallPrompt()

initSentry()

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
