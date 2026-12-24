import { StrictMode } from 'react'
import type { Root } from 'react-dom/client'
import 'flag-icons/css/flag-icons.min.css'
import './index.css'
import App from './App.tsx'

export function start(root: Root) {
  root.render(
    <StrictMode>
      <App />
    </StrictMode>,
  )
}
