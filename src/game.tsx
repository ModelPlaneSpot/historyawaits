import { StrictMode } from 'react'
import type { Root } from 'react-dom/client'
import 'flag-icons/css/flag-icons.min.css'
import './index.css'
import App from './App.tsx'
import { initCloud } from './cloud/cloud'

export function start(root: Root) {
  // The player's account and cloud saves (does nothing without a server).
  void initCloud()
  root.render(
    <StrictMode>
      <App />
    </StrictMode>,
  )
}
