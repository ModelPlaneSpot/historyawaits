import { createRoot } from 'react-dom/client'

// "/" is the website and "/play" is the game. Each loads only its own code
// and styles, so visitors don't download the game until they press Play.
const path = location.pathname.slice(import.meta.env.BASE_URL.length).replace(/\/+$/, '')
const root = createRoot(document.getElementById('root')!)

// Keep these as separate statements: written as `play ? import(a) : import(b)`,
// the production build loads b's stylesheet for both pages.
async function openGame() {
  const { start } = await import('./game')
  start(root)
}
async function openSite() {
  const { start } = await import('./site/start')
  start(root)
}

if (path === 'play') void openGame()
else void openSite()
