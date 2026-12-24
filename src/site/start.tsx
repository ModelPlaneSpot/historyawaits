import { StrictMode } from 'react'
import type { Root } from 'react-dom/client'
import { Site } from './Site'

export function start(root: Root) {
  root.render(
    <StrictMode>
      <Site />
    </StrictMode>,
  )
}
