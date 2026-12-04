import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App'
import { HardwareProvider } from './hardware/HardwareProvider'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <HardwareProvider>
      <App />
    </HardwareProvider>
  </StrictMode>,
)
