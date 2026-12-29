import type { FlagDesign } from '@/domain/schemas'
import { useGameStore } from '@/state/gameStore'
import { flagKey } from '@/simulation/sim/affairs'

const EMBLEM: Record<FlagDesign['emblem'], (c: string) => string> = {
  none: () => '',
  star: (c) => `<path fill="${c}" d="M320 130l25 77h81l-66 48 25 77-65-48-65 48 25-77-66-48h81z"/>`,
  sun: (c) => `<g fill="${c}"><circle cx="320" cy="240" r="58"/>${Array.from({ length: 12 }, (_, i) => `<path transform="rotate(${i * 30} 320 240)" d="M312 172h16l-8-34z"/>`).join('')}</g>`,
  crescent: (c) => `<path fill="${c}" d="M350 150a92 92 0 1 0 0 180 74 74 0 1 1 0-180z"/>`,
  circle: (c) => `<circle cx="320" cy="240" r="82" fill="${c}"/>`,
}
const flagSvg = (d: FlagDesign): string => {
  const n = d.colors.length
  const stripes = d.colors.map((c, i) => (d.dir === 'h' ? `<path fill="${c}" d="M0 ${(480 / n) * i}h640v${480 / n + 1}H0z"/>` : `<path fill="${c}" d="M${(640 / n) * i} 0h${640 / n + 1}v480h-${640 / n + 1}z"/>`)).join('')
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 480">${stripes}${EMBLEM[d.emblem](d.emblemColor)}</svg>`
}

/** Flags adopted during the campaign, for every place that shows flags. */
export function FlagStyles() {
  const flags = useGameStore((s) => s.worldState?.sim?.affairs?.flags)
  if (!flags) return null
  return <style>{Object.entries(flags).map(([id, f]) => `.fi-${flagKey(id)}{background-image:url("data:image/svg+xml,${encodeURIComponent(flagSvg(f.design)).replace(/'/g, '%27')}")}`).join('\n')}</style>
}
