import { useGameStore } from '@/state/gameStore'
import { MainMenu } from '@/ui/MainMenu'
import { GameScreen } from '@/ui/GameScreen'
import { AccountPanel, CloudNotice, ConflictDialog } from '@/ui/cloud/Cloud'

function App() {
  const screen = useGameStore((s) => s.screen)
  return (
    <div className="app-root">
      {screen === 'menu' ? <MainMenu /> : <GameScreen />}
      <AccountPanel />
      <ConflictDialog />
      <CloudNotice />
    </div>
  )
}

export default App
