import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import registrationPage from './vite-registration-page.js'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), registrationPage()],
  base: '/timetablemanager/',
})
