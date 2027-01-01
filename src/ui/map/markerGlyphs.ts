import { MARKER, type MarkerGroup, type MarkerType } from '@/simulation/sim/ops'

/** The symbols of the operations map, drawn on a 24 by 24 grid. Each is a
 *  list of filled (F) and outlined (S) shapes, used by the canvas of the map
 *  and by the legend alike. The plate behind them tells the group. */
const circle = (x: number, y: number, r: number) => `M${x - r} ${y}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0-${2 * r} 0z`
const PLANE = 'M11 2.5h2l1 6.5 7.5 4v2.2L14 13l-.5 5 2.5 2v1.2l-4-1-4 1V20l2.5-2-.5-5-7.5 2.2V13L10 9z'
const ANCHOR = 'M12 7.5V20M8.5 10.5h7M5.5 13c0 4.5 3 7 6.5 7s6.5-2.5 6.5-7'
const BURST = 'M12 2l2 6 6-3-3 6 5 3-6 1 1 6-5-4-5 4 1-6-6-1 5-3-3-6 6 3z'
const WAVE = 'M3 20c2-2 4-2 6 0s4 2 6 0 4-2 6 0'
const SHIELD = 'M12 2.5l7.5 3v5.5c0 5-3.2 8.5-7.5 10.5-4.3-2-7.5-5.5-7.5-10.5V5.5z'
type Shape = [mode: 'F' | 'S', d: string]
export const GLYPH: Record<MarkerType, Shape[]> = {
  invasion: [['F', 'M3 8.5h10V4l8 8-8 8v-4.5H3z']],
  advance: [['S', 'M5 5l7 7-7 7M12 5l7 7-7 7']],
  defence: [['F', SHIELD]],
  reinforcement: [['S', 'M12 20V9M6.5 13.5L12 8l5.5 5.5M6 4h12']],
  staging: [['S', 'M3 20L12 5l9 15zM12 5v15']],
  encircled: [['S', circle(12, 12, 8.5)], ['F', circle(12, 12, 3.5)]],
  division: [['S', 'M3 6h18v12H3zM3 6l18 12M21 6L3 18']],
  air_wing: [['F', 'M12 6l10 8v3.5l-10-6-10 6V14z']],
  allied_force: [['S', 'M3 6h18v12H3z'], ['F', 'M12 8l1.2 2.8 3 .3-2.3 2 .7 3-2.6-1.6-2.6 1.6.7-3-2.3-2 3-.3z']],
  retreat: [['S', 'M20 19c0-7-5-10-14-10M11 4L6 9l5 5']],
  occupation: [['F', 'M5 2h2v14H5zM7 3h12l-3.5 3.5L19 10H7zM2 18h20v3.5H2z']],
  border: [['S', 'M3 9h18M3 15h18M7 4v16M17 4v16']],
  withdrawal: [['S', 'M17 12H4M9 6l-6 6 6 6M21 5v14']],
  checkpoint: [['S', 'M5 21V7M5 10h16M9 10l2 4M14 10l2 4M2 21h6']],
  frontline: [['S', 'M2 15l4-6 4 6 4-6 4 6 4-6']],
  contested: [['S', 'M4 4l14 14M20 4L6 18M3 15l6 6M21 15l-6 6']],
  supply: [['S', 'M4 7.5L12 3l8 4.5v9L12 21l-8-4.5zM4 7.5l8 4.5 8-4.5M12 12v9']],
  coalition: [['S', circle(8.5, 12, 5.5) + circle(15.5, 12, 5.5)]],
  joint: [['F', 'M12 2.5l2.8 6 6.5.7-4.9 4.4 1.4 6.5L12 16.8l-5.8 3.3 1.4-6.5-4.9-4.4 6.5-.7z']],
  airstrike: [['S', circle(12, 12, 6.5) + 'M12 2v6M12 16v6M2 12h6M16 12h6']],
  strike_area: [['F', BURST]],
  air_defence: [['F', 'M12 2l3 5v7H9V7z'], ['S', 'M4 20h16M6 16l3-3M18 16l-3-3']],
  air_patrol: [['S', 'M4 12a8 8 0 1 1 3.5 6.6M4 20.5l3.5-1.9-1.9-3.5'], ['F', circle(12, 12, 2.6)]],
  air_deploy: [['F', PLANE]],
  recon: [['S', 'M2 12c3-5 6.5-7 10-7s7 2 10 7c-3 5-6.5 7-10 7s-7-2-10-7z'], ['F', circle(12, 12, 3)]],
  no_fly: [['S', circle(12, 12, 9) + 'M5.6 5.6l12.8 12.8'], ['F', 'M11.3 6h1.4l.6 4 4.7 2.5V14l-4.6-1.3-.3 3 1.5 1.3v1l-2.6-.7-2.6.7v-1l1.5-1.3-.3-3L6 14v-1.5L10.7 10z']],
  violation: [['S', 'M12 3l10 17.5H2zM12 9.5v5M12 17v.8']],
  clash: [['F', 'M14 1.5L4.5 14H11l-1.5 8.5L19.5 10H13z']],
  damaged_airfield: [['S', 'M4 21L9.5 3M20 21L14.5 3M12 4v3M8 13l8 6M16 13l-8 6']],
  fleet: [['F', 'M2 14h20l-3.5 6h-13zM6.5 13V9H11V4h2.5v5h4v4z']],
  carrier: [['F', 'M1 11h22l-3.5 8h-15zM13 10V5h5v5zM3 9l8-1.5V10H3z']],
  sub_patrol: [['F', 'M2 14.5C2 11.5 5 10 10 10h2V6h4v4c4 0 6 2 6 4.5S20 19 16 19H8c-4 0-6-1.5-6-4.5z']],
  blockade: [['S', 'M2 12h20M6 7v10M12 7v10M18 7v10']],
  exclusion: [['S', ANCHOR + circle(12, 5, 2.4) + 'M3 3l18 18']],
  naval_battle: [['F', 'M12 1l1.7 4.5 4.5-2.2-2.2 4.5 4 2-4.7 1 .7 4.7-4-2.8-4 2.8.7-4.7-4.7-1 4-2L5.8 3.3l4.5 2.2z'], ['S', WAVE]],
  naval_patrol: [['S', ANCHOR + circle(12, 5, 2.4)]],
  amphibious: [['S', WAVE + 'M12 2v12M6.5 9l5.5 5.5L17.5 9']],
  port_occupation: [['S', ANCHOR + circle(12, 5, 2.4) + 'M3 3v18h18V3z']],
  maritime_security: [['S', SHIELD], ['F', 'M7 12.5h10l-2 3.5H9zM11 7h2v5h-2z']],
  peacekeepers: [['F', 'M3 15c0-7 4-10.5 9-10.5S21 8 21 15h1.5v3h-21v-3z']],
  observers: [['S', circle(7, 15, 4.5) + circle(17, 15, 4.5) + 'M5 10.5L6.5 4H10v7M19 10.5L17.5 4H14v7']],
  monitoring: [['S', 'M5 4h14v17H5zM9 4V2h6v2M8.5 13l2.5 3 4.5-6']],
  withdrawal_watch: [['S', 'M3 8.5C5.5 5 8.5 3.5 12 3.5s6.5 1.5 9 5c-2.5 3.5-5.5 5-9 5s-6.5-1.5-9-5zM20 18.5H5M8.5 15L5 18.5 8.5 22'], ['F', circle(12, 8.5, 2.2)]],
  dmz: [['S', 'M3 7h4M10 7h4M17 7h4M3 17h4M10 17h4M17 17h4M7 12h10']],
  advisory: [['F', circle(12, 7, 4) + 'M4 21c0-6 3.5-8.5 8-8.5s8 2.5 8 8.5z']],
  training: [['F', 'M1.5 9L12 4l10.5 5L12 14z'], ['S', 'M6 12v5c3.5 2.5 8.5 2.5 12 0v-5M22 9.5V16']],
  un_admin: [['S', circle(12, 12, 9) + 'M3 12h18M12 3c-5.5 5-5.5 13 0 18M12 3c5.5 5 5.5 13 0 18']],
  corridor: [['F', 'M12 20.5C4 15 3 11 3 8.5A4.7 4.7 0 0 1 12 6.5a4.7 4.7 0 0 1 9 2C21 11 20 15 12 20.5z']],
  occupied: [['S', 'M4 4h16v16H4zM4 12l8-8M4 20L20 4M12 20l8-8']],
  annexed: [['S', 'M4 4h16v16H4zM12 8v8M8 12h8']],
  disputed: [['S', 'M7.5 8.5a4.5 4.5 0 1 1 6.3 4.2c-1.3.6-1.8 1.2-1.8 2.8M12 19.2v.8']],
  separatist: [['S', 'M12 21v-8M12 13L5.5 4M12 13l6.5-9M4 8.5L5.5 4l4.5 1M20 8.5L18.5 4 14 5']],
  rebel: [['F', 'M12.5 1.5c1 5 6.5 6.5 6.5 13a7 7 0 0 1-14 0c0-3.5 2.2-5 2.2-8.5C9.5 7 10.5 8.5 10.5 11c1.7-2.2 2.7-5.5 2-9.5z']],
  government: [['F', 'M12 2l10 6H2zM4.5 10H7v7H4.5zM10.7 10h2.6v7h-2.6zM17 10h2.5v7H17zM2 18.5h20V22H2z']],
  autonomous: [['S', 'M4 20V10.5L12 4l8 6.5V20zM10 20v-6h4v6']],
  new_state: [['S', 'M2 19h20M6 19a6 6 0 0 1 12 0M12 4v4.5M4 8l3 3M20 8l-3 3']],
  recognized_border: [['S', 'M2 19h5M10 19h4M17 19h5M6 9l4.5 5L19 4']],
  claim: [['S', 'M3 4h18v12.5H11L6 21v-4.5H3zM8 10.2h8']],
  new_base: [['S', 'M5 21V3h14M5 8l5-5M17 3v7M13 14h8v7h-8zM2 21h6']],
  airbase: [['F', PLANE]],
  base: [['F', 'M3 21V10l5 3.5V10l5 3.5V10l3 2V4h5v17z']],
}
export const GROUP_COLOR: Record<MarkerGroup, string> = { ground: '#a83a2c', air: '#b8661b', naval: '#235f92', international: '#2f86c5', humanitarian: '#2c8757', territory: '#6a53a0', installation: '#55636f' }
const OWN_COLOR: Partial<Record<MarkerType, string>> = { airstrike: '#d11f1f', strike_area: '#d11f1f', defence: '#3c6e47', supply: '#7a6328', contested: '#a88312', withdrawal: '#4c6a58', retreat: '#6d5a52', naval_battle: '#b3282d', blockade: '#a52a3a', reinforcement: '#3c6e47' }
export const colorOf = (t: MarkerType): string => OWN_COLOR[t] ?? GROUP_COLOR[MARKER[t][1]]
/** Round plates for what flies or keeps the peace, square ones for the rest. */
export const isRound = (t: MarkerType): boolean => ['air', 'international', 'humanitarian'].includes(MARKER[t][1])
