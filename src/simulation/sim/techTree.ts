import type { Good, WorldEntity } from '@/domain/schemas'

/**
 * The technology tree: about sixty technologies from 2027 onward, in eight
 * branches. Everything that already exists in 2027 is part of the starting
 * world (and of the countries' real economies), so the tree starts at the
 * frontier: a few countries already hold some nodes (startWith), the rest
 * is to be discovered. Each node has real, specific effects (applied by
 * sim/research.ts) -- no node is decorative.
 */
export type TechBranch = 'computing' | 'industry' | 'energy' | 'health' | 'agriculture' | 'transport' | 'military' | 'space'

export interface TechEffects {
  /** Lift to the level of GDP, %, phased in over five years of adoption. */
  growth?: number
  /** Cut in energy and electricity use per unit of output, share (0.02 = 2%). */
  efficiency?: number
  /** Extra share of new generating capacity that is renewable. */
  renewable?: number
  /** Military technology level, points (0-100 scale). */
  military?: number
  /** Life expectancy, years (and a matching fall in the death rate). */
  life?: number
  /** Output of farm goods, share. */
  food?: number
  /** Output of particular goods, share. */
  goods?: Partial<Record<Good, number>>
  /** Change in the country's own use of particular goods, share (-0.03 = 3% less). */
  demand?: Partial<Record<Good, number>>
  /** Research productivity, share (compounds with later research). */
  research?: number
}

export interface TechNode {
  id: string
  name: string
  branch: TechBranch
  /** 1 (near) to 5 (far frontier). */
  tier: number
  prereqs: string[]
  effects: TechEffects
  /** What it means in the game, for the UI. */
  description: string
  /** Countries that already hold it in 2027. */
  startWith?: string[]
  /** Or a rule for who holds it in 2027. */
  startIf?: (e: WorldEntity) => boolean
  /** Unlocks construction projects / space missions (ids). */
  unlocks?: string[]
}

/** Research cost by tier, $B of national research spending (public and business). */
export const TIER_COST_B = [0, 120, 350, 900, 2200, 5000]

const rich = (pc: number) => (e: WorldEntity) => e.economy.gdpPerCapitaUsd >= pc

export const TECHS: TechNode[] = [
  // ---------------------------------------------------------------- computing
  { id: 'gen_ai', name: 'Generative AI at scale', branch: 'computing', tier: 1, prereqs: [], effects: { growth: 0.8, research: 0.05 }, description: 'AI assistants across offices, services and software.', startWith: ['USA', 'CHN', 'GBR', 'FRA', 'ISR', 'KOR', 'JPN', 'CAN', 'DEU', 'ARE', 'SGP', 'IND'] },
  { id: 'chips_2nm', name: '2-nanometre chips', branch: 'computing', tier: 2, prereqs: [], effects: { goods: { semiconductors: 0.08, high_tech: 0.03 }, growth: 0.2 }, description: 'Leading-edge chip manufacturing.', startWith: ['TWN', 'KOR', 'USA'] },
  { id: 'quantum_1', name: 'Error-corrected quantum computers', branch: 'computing', tier: 3, prereqs: ['gen_ai'], effects: { research: 0.06, growth: 0.3 }, description: 'Useful quantum computing for chemistry, logistics and codebreaking.' },
  { id: 'ai_agents', name: 'Autonomous AI agents', branch: 'computing', tier: 2, prereqs: ['gen_ai'], effects: { growth: 1.2, research: 0.05 }, description: 'AI that carries out whole tasks, from coding to customer service.' },
  { id: 'ai_scientists', name: 'AI scientists', branch: 'computing', tier: 4, prereqs: ['ai_agents', 'quantum_1'], effects: { research: 0.2, growth: 0.8 }, description: 'AI systems that design and run experiments: research itself speeds up.' },
  { id: 'neuromorphic', name: 'Neuromorphic chips', branch: 'computing', tier: 3, prereqs: ['chips_2nm'], effects: { efficiency: 0.02, goods: { semiconductors: 0.06 } }, description: 'Brain-like chips that cut the power cost of computing.' },
  { id: 'net_6g', name: '6G networks', branch: 'computing', tier: 2, prereqs: [], effects: { growth: 0.3 }, description: 'Next-generation mobile networks.' },
  { id: 'quantum_net', name: 'Quantum-secure networks', branch: 'computing', tier: 4, prereqs: ['quantum_1', 'net_6g'], effects: { military: 2, growth: 0.2 }, description: 'Unbreakable communications for government and banks.' },
  { id: 'agi', name: 'General artificial intelligence', branch: 'computing', tier: 5, prereqs: ['ai_scientists'], effects: { growth: 5, research: 0.3, military: 5 }, description: 'AI that matches human ability across almost all work.' },

  // ---------------------------------------------------------------- industry
  { id: 'robotics_2', name: 'General-purpose robots', branch: 'industry', tier: 2, prereqs: [], effects: { growth: 0.6, goods: { machinery: 0.05, vehicles: 0.03 } }, description: 'Robots that learn new factory and warehouse tasks.', startWith: ['CHN', 'JPN', 'KOR', 'DEU'] },
  { id: 'additive_mfg', name: 'Industrial 3D printing', branch: 'industry', tier: 1, prereqs: [], effects: { growth: 0.2, goods: { machinery: 0.03 } }, description: 'Printed parts for aircraft, engines and machinery.', startIf: rich(35000) },
  { id: 'smart_logistics', name: 'Automated logistics', branch: 'industry', tier: 1, prereqs: [], effects: { growth: 0.3 }, description: 'Self-running warehouses and ports.', startWith: ['USA', 'CHN', 'NLD', 'SGP', 'KOR', 'DEU', 'JPN', 'ARE'] },
  { id: 'dark_factories', name: 'Fully automated factories', branch: 'industry', tier: 3, prereqs: ['robotics_2', 'ai_agents'], effects: { growth: 1.0, goods: { machinery: 0.08, vehicles: 0.08, high_tech: 0.05 } }, description: 'Factories that run without workers on the line.' },
  { id: 'advanced_materials', name: 'Advanced materials', branch: 'industry', tier: 2, prereqs: ['additive_mfg'], effects: { goods: { steel: 0.03, aluminum: 0.03 }, efficiency: 0.01 }, description: 'Lighter, stronger alloys and composites.' },
  { id: 'nano_mfg', name: 'Nanomanufacturing', branch: 'industry', tier: 4, prereqs: ['advanced_materials', 'dark_factories'], effects: { growth: 0.8, goods: { high_tech: 0.1, semiconductors: 0.1 } }, description: 'Building products atom by atom.' },
  { id: 'digital_currency', name: 'Central bank digital currency', branch: 'industry', tier: 1, prereqs: [], effects: { growth: 0.1 }, description: 'Faster, cheaper payments; better tax collection.', startWith: ['CHN', 'IND', 'BHS', 'NGA', 'JAM'] },
  { id: 'circular_economy', name: 'Circular manufacturing', branch: 'industry', tier: 2, prereqs: ['advanced_materials'], effects: { goods: { copper: 0.04, aluminum: 0.04, rare_earths: 0.05 }, efficiency: 0.01 }, description: 'Recycling metals and rare earths at industrial scale.' },

  // ---------------------------------------------------------------- energy
  { id: 'cheap_storage', name: 'Grid-scale batteries', branch: 'energy', tier: 1, prereqs: [], effects: { renewable: 0.08 }, description: 'Cheap storage that makes solar and wind reliable.', startWith: ['CHN', 'USA', 'AUS', 'DEU', 'GBR', 'KOR', 'JPN'] },
  { id: 'perovskite_solar', name: 'Perovskite solar cells', branch: 'energy', tier: 2, prereqs: [], effects: { renewable: 0.08 }, description: 'Solar panels a third more efficient and cheaper to make.' },
  { id: 'smr', name: 'Small modular reactors', branch: 'energy', tier: 2, prereqs: [], effects: { renewable: 0.03 }, description: 'Factory-built nuclear reactors: cheaper, faster nuclear plants.', startWith: ['RUS', 'CHN'], unlocks: ['smr_plant'] },
  { id: 'green_hydrogen', name: 'Green hydrogen', branch: 'energy', tier: 2, prereqs: ['cheap_storage'], effects: { efficiency: 0.02, demand: { gas: -0.05, coal: -0.03 } }, description: 'Hydrogen from renewables replaces gas in steel and chemicals.' },
  { id: 'deep_geothermal', name: 'Deep geothermal', branch: 'energy', tier: 3, prereqs: ['advanced_materials'], effects: { renewable: 0.06 }, description: 'Drilling deep enough for heat anywhere on Earth.' },
  { id: 'superconductors', name: 'High-temperature superconductors', branch: 'energy', tier: 4, prereqs: ['advanced_materials', 'quantum_1'], effects: { efficiency: 0.05, growth: 0.3 }, description: 'Lossless power lines, cheaper motors and magnets.' },
  { id: 'fusion_demo', name: 'Fusion demonstration', branch: 'energy', tier: 3, prereqs: ['superconductors_lite'], effects: { research: 0.03 }, description: 'A fusion reactor that produces more energy than it consumes.' },
  { id: 'superconductors_lite', name: 'Fusion magnets', branch: 'energy', tier: 2, prereqs: [], effects: { research: 0.02 }, description: 'The magnets fusion reactors need.', startWith: ['USA', 'GBR', 'FRA', 'JPN', 'CHN', 'KOR'] },
  { id: 'fusion_power', name: 'Commercial fusion power', branch: 'energy', tier: 5, prereqs: ['fusion_demo', 'superconductors'], effects: { renewable: 0.2, growth: 1.5 }, description: 'Clean, limitless power plants.', unlocks: ['fusion_plant'] },
  { id: 'carbon_capture', name: 'Direct air carbon capture', branch: 'energy', tier: 3, prereqs: ['green_hydrogen'], effects: { efficiency: 0.01 }, description: 'Pulling carbon dioxide out of the air at scale.' },

  // ---------------------------------------------------------------- health
  { id: 'mrna', name: 'mRNA medicine platforms', branch: 'health', tier: 1, prereqs: [], effects: { life: 0.5 }, description: 'Fast vaccines and new treatments.', startWith: ['USA', 'DEU', 'GBR', 'CHN', 'JPN', 'KOR', 'CAN', 'FRA', 'CHE', 'BEL'] },
  { id: 'cancer_vaccines', name: 'Personal cancer vaccines', branch: 'health', tier: 2, prereqs: ['mrna'], effects: { life: 1.2 }, description: 'Vaccines tailored to each patient’s tumour.' },
  { id: 'ai_diagnostics', name: 'AI diagnostics', branch: 'health', tier: 1, prereqs: ['gen_ai'], effects: { life: 0.6, growth: 0.1 }, description: 'AI reading scans and test results, early and cheaply.', startWith: ['USA', 'CHN', 'GBR', 'ISR', 'KOR'] },
  { id: 'gene_therapy', name: 'Gene editing therapies', branch: 'health', tier: 2, prereqs: ['mrna'], effects: { life: 0.8 }, description: 'Cures for inherited diseases.', startWith: ['USA', 'GBR', 'CHN'] },
  { id: 'pandemic_shield', name: 'Pandemic shield', branch: 'health', tier: 2, prereqs: ['mrna', 'ai_diagnostics'], effects: { life: 0.3, growth: 0.1 }, description: 'Vaccines for a new virus within 100 days; less damage from epidemics.' },
  { id: 'organ_printing', name: 'Printed organs', branch: 'health', tier: 3, prereqs: ['gene_therapy', 'additive_mfg'], effects: { life: 1.0 }, description: 'Lab-grown kidneys, livers and hearts for transplant.' },
  { id: 'anti_aging', name: 'Treatments for ageing', branch: 'health', tier: 4, prereqs: ['gene_therapy', 'ai_scientists'], effects: { life: 4, growth: 0.5 }, description: 'Slowing ageing itself: longer, healthier working lives.' },
  { id: 'neural_interfaces', name: 'Neural interfaces', branch: 'health', tier: 4, prereqs: ['neuromorphic', 'gene_therapy'], effects: { life: 0.3, growth: 0.3 }, description: 'Brain implants restoring movement, sight and speech.' },

  // ---------------------------------------------------------------- agriculture
  { id: 'precision_farming', name: 'Precision farming', branch: 'agriculture', tier: 1, prereqs: [], effects: { food: 0.04 }, description: 'Drones, sensors and AI for every field.', startIf: rich(25000) },
  { id: 'drought_crops', name: 'Drought-resistant crops', branch: 'agriculture', tier: 2, prereqs: ['gene_therapy_lite'], effects: { food: 0.06 }, description: 'Gene-edited crops that need far less water.' },
  { id: 'gene_therapy_lite', name: 'Gene-edited crops', branch: 'agriculture', tier: 1, prereqs: [], effects: { food: 0.04 }, description: 'CRISPR-edited varieties with better yields.', startWith: ['USA', 'CHN', 'ARG', 'BRA', 'JPN', 'CAN', 'AUS', 'IND'] },
  { id: 'vertical_farms', name: 'Vertical farms', branch: 'agriculture', tier: 2, prereqs: ['cheap_storage'], effects: { food: 0.03, goods: { grain: 0.02 } }, description: 'City farms growing food indoors all year.' },
  { id: 'cultivated_meat', name: 'Cultivated meat', branch: 'agriculture', tier: 3, prereqs: ['gene_therapy_lite', 'vertical_farms'], effects: { food: 0.08 }, description: 'Meat grown from cells: less land and feed.' },
  { id: 'cheap_desalination', name: 'Cheap desalination', branch: 'agriculture', tier: 2, prereqs: ['cheap_storage'], effects: { food: 0.05 }, description: 'Fresh water from the sea for farms and cities.', startWith: ['ISR', 'SAU', 'ARE'] },
  { id: 'nitrogen_fixing', name: 'Self-fertilising crops', branch: 'agriculture', tier: 3, prereqs: ['drought_crops'], effects: { food: 0.08, demand: { gas: -0.02 } }, description: 'Cereals that fix their own nitrogen: less fertiliser.' },

  // ---------------------------------------------------------------- transport
  { id: 'autonomous_trucks', name: 'Self-driving trucks', branch: 'transport', tier: 2, prereqs: ['gen_ai'], effects: { growth: 0.4, efficiency: 0.01 }, description: 'Driverless freight on highways.', startWith: ['CHN', 'USA'] },
  { id: 'robotaxis', name: 'Robotaxis', branch: 'transport', tier: 2, prereqs: ['autonomous_trucks'], effects: { growth: 0.3 }, description: 'Driverless cars in every city.' },
  { id: 'ev_dominance', name: 'Cheap electric vehicles', branch: 'transport', tier: 1, prereqs: ['cheap_storage'], effects: { efficiency: 0.01, demand: { oil: -0.06 } }, description: 'Electric cars cheaper than petrol ones.', startWith: ['CHN', 'NOR', 'USA', 'DEU', 'KOR'] },
  { id: 'maglev', name: 'High-speed maglev', branch: 'transport', tier: 3, prereqs: ['superconductors_lite'], effects: { growth: 0.2 }, description: '600 km/h trains.', startWith: ['CHN', 'JPN'] },
  { id: 'electric_aviation', name: 'Electric aviation', branch: 'transport', tier: 3, prereqs: ['cheap_storage', 'advanced_materials'], effects: { efficiency: 0.01, demand: { oil: -0.03 } }, description: 'Electric regional aircraft and air taxis.' },
  { id: 'hypersonic_travel', name: 'Hypersonic airliners', branch: 'transport', tier: 4, prereqs: ['electric_aviation', 'hypersonics'], effects: { growth: 0.2 }, description: 'Two hours from London to Sydney.' },

  // ---------------------------------------------------------------- military
  { id: 'drone_swarms', name: 'Drone swarms', branch: 'military', tier: 1, prereqs: [], effects: { military: 4 }, description: 'Hundreds of cheap drones fighting as one.', startWith: ['USA', 'CHN', 'ISR', 'TUR', 'UKR', 'RUS', 'IRN'] },
  { id: 'hypersonics', name: 'Hypersonic missiles', branch: 'military', tier: 2, prereqs: [], effects: { military: 4 }, description: 'Missiles at Mach 5+ that are hard to intercept.', startWith: ['RUS', 'CHN', 'USA', 'PRK'] },
  { id: 'missile_defense', name: 'Layered missile defence', branch: 'military', tier: 2, prereqs: [], effects: { military: 4 }, description: 'Shields against rockets and missiles.', startWith: ['ISR', 'USA'] },
  { id: 'directed_energy', name: 'Laser air defence', branch: 'military', tier: 3, prereqs: ['missile_defense'], effects: { military: 5 }, description: 'Lasers that shoot down drones and rockets for a few dollars a shot.', startWith: ['ISR'] },
  { id: 'cyber_weapons', name: 'Offensive cyber capability', branch: 'military', tier: 1, prereqs: [], effects: { military: 2 }, description: 'Attacking enemy networks, grids and command systems.', startWith: ['USA', 'CHN', 'RUS', 'ISR', 'GBR', 'IRN', 'PRK', 'FRA'] },
  { id: 'autonomous_warfare', name: 'Autonomous weapons', branch: 'military', tier: 3, prereqs: ['drone_swarms', 'ai_agents'], effects: { military: 6 }, description: 'Unmanned tanks, ships and aircraft.' },
  { id: 'sixth_gen_fighters', name: 'Sixth-generation fighters', branch: 'military', tier: 3, prereqs: ['advanced_materials'], effects: { military: 5 }, description: 'Stealth fighters leading drone wingmen.' },
  { id: 'space_weapons', name: 'Anti-satellite weapons', branch: 'military', tier: 3, prereqs: ['hypersonics', 'reusable_rockets'], effects: { military: 3 }, description: 'Weapons that can blind an enemy in orbit.', startWith: ['USA', 'RUS', 'CHN', 'IND'] },

  // ---------------------------------------------------------------- space
  { id: 'reusable_rockets', name: 'Reusable rockets', branch: 'space', tier: 1, prereqs: [], effects: {}, description: 'Launch costs fall by ten: cheaper satellites and missions.', startWith: ['USA', 'CHN'], unlocks: ['megaconstellation'] },
  { id: 'crewed_spaceflight', name: 'Crewed spaceflight', branch: 'space', tier: 2, prereqs: [], effects: {}, description: 'Putting astronauts into orbit.', startWith: ['USA', 'RUS', 'CHN'], unlocks: ['crewed_flight'] },
  { id: 'orbital_station', name: 'Space station', branch: 'space', tier: 3, prereqs: ['crewed_spaceflight'], effects: { research: 0.02 }, description: 'A permanently crewed laboratory in orbit.', startWith: ['USA', 'RUS', 'CHN'], unlocks: ['space_station'] },
  { id: 'lunar_landing', name: 'Crewed lunar landing', branch: 'space', tier: 3, prereqs: ['crewed_spaceflight'], effects: {}, description: 'Astronauts on the Moon.', startWith: ['USA'], unlocks: ['lunar_landing'] },
  { id: 'lunar_base', name: 'Lunar base', branch: 'space', tier: 4, prereqs: ['lunar_landing', 'orbital_station'], effects: { research: 0.03 }, description: 'A permanent base at the lunar south pole.', unlocks: ['lunar_base'] },
  { id: 'mars_mission', name: 'Crewed Mars mission', branch: 'space', tier: 5, prereqs: ['lunar_base', 'reusable_rockets'], effects: { research: 0.03 }, description: 'Humans on Mars.', unlocks: ['mars_crewed'] },
  { id: 'asteroid_mining', name: 'Asteroid mining', branch: 'space', tier: 5, prereqs: ['lunar_base', 'dark_factories'], effects: { goods: { rare_earths: 0.25, copper: 0.05 } }, description: 'Metals and rare earths from near-Earth asteroids.', unlocks: ['asteroid_mining'] },
  { id: 'space_solar', name: 'Space solar power', branch: 'space', tier: 4, prereqs: ['reusable_rockets', 'perovskite_solar'], effects: { renewable: 0.05 }, description: 'Orbital solar arrays beaming power to Earth.', unlocks: ['space_solar'] },
]

export const TECH_BY_ID: Record<string, TechNode> = Object.fromEntries(TECHS.map((t) => [t.id, t]))

export const BRANCH_LABEL: Record<TechBranch, string> = {
  computing: 'Computing & AI',
  industry: 'Industry',
  energy: 'Energy',
  health: 'Health',
  agriculture: 'Food & water',
  transport: 'Transport',
  military: 'Military',
  space: 'Space',
}

/** Find a technology from free text ("quantum computing", "fusion", "smr"). */
export function findTech(text: string | null | undefined): TechNode | null {
  if (!text) return null
  const t = text.toLowerCase().replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim()
  const exact = TECHS.find((x) => x.id === t.replace(/ /g, '_') || x.name.toLowerCase() === t)
  if (exact) return exact
  const ALIASES: [RegExp, string][] = [
    [/\bagi\b|general (artificial )?intelligence|superintelligen/, 'agi'],
    [/quantum (net|comm|secure|internet)/, 'quantum_net'],
    [/quantum/, 'quantum_1'],
    [/ai scientist|automated research/, 'ai_scientists'],
    [/ai agent|autonomous ai|agentic/, 'ai_agents'],
    [/generative|\bai\b|artificial intelligence|chatbot/, 'gen_ai'],
    [/2 ?nm|chip|semiconductor/, 'chips_2nm'],
    [/neuromorphic/, 'neuromorphic'],
    [/6g/, 'net_6g'],
    [/commercial fusion|fusion power|fusion plant|fusion energy/, 'fusion_power'],
    [/fusion/, 'fusion_demo'],
    [/small modular|\bsmr\b|modular reactor/, 'smr'],
    [/hydrogen/, 'green_hydrogen'],
    [/geothermal/, 'deep_geothermal'],
    [/superconduct/, 'superconductors'],
    [/battery|batteries|storage/, 'cheap_storage'],
    [/perovskite|solar cell|solar panel|better solar/, 'perovskite_solar'],
    [/space solar/, 'space_solar'],
    [/carbon capture/, 'carbon_capture'],
    [/robot/, 'robotics_2'],
    [/3d print|additive/, 'additive_mfg'],
    [/automated factor|dark factor|lights out/, 'dark_factories'],
    [/nano/, 'nano_mfg'],
    [/material|alloy|composite/, 'advanced_materials'],
    [/digital currency|cbdc/, 'digital_currency'],
    [/recycl|circular/, 'circular_economy'],
    [/logistic/, 'smart_logistics'],
    [/mrna/, 'mrna'],
    [/cancer/, 'cancer_vaccines'],
    [/diagnos/, 'ai_diagnostics'],
    [/gene therap|genetic medicine|crispr therap/, 'gene_therapy'],
    [/pandemic|vaccine/, 'pandemic_shield'],
    [/organ/, 'organ_printing'],
    [/ageing|aging|longevity/, 'anti_aging'],
    [/neural|brain/, 'neural_interfaces'],
    [/precision farm|smart farm/, 'precision_farming'],
    [/drought/, 'drought_crops'],
    [/gene edit|gm crop|crispr/, 'gene_therapy_lite'],
    [/vertical farm|indoor farm/, 'vertical_farms'],
    [/cultivated|lab grown meat|lab meat/, 'cultivated_meat'],
    [/desalinat/, 'cheap_desalination'],
    [/nitrogen|fertili/, 'nitrogen_fixing'],
    [/truck/, 'autonomous_trucks'],
    [/robotaxi|self driving car|driverless car|autonomous car/, 'robotaxis'],
    [/electric vehicle|\bev\b|electric car/, 'ev_dominance'],
    [/maglev/, 'maglev'],
    [/electric (aviation|plane|aircraft)|air taxi/, 'electric_aviation'],
    [/hypersonic (airliner|travel|jet)/, 'hypersonic_travel'],
    [/drone/, 'drone_swarms'],
    [/hypersonic/, 'hypersonics'],
    [/laser|directed energy/, 'directed_energy'],
    [/missile defen|iron dome|air defen/, 'missile_defense'],
    [/cyber/, 'cyber_weapons'],
    [/autonomous weapon|killer robot|unmanned/, 'autonomous_warfare'],
    [/sixth|6th gen|fighter/, 'sixth_gen_fighters'],
    [/anti satellite|asat|space weapon/, 'space_weapons'],
    [/reusable|rocket/, 'reusable_rockets'],
    [/crewed space|human spaceflight|astronaut/, 'crewed_spaceflight'],
    [/space station/, 'orbital_station'],
    [/lunar base|moon base/, 'lunar_base'],
    [/moon|lunar/, 'lunar_landing'],
    [/mars/, 'mars_mission'],
    [/asteroid/, 'asteroid_mining'],
  ]
  for (const [re, id] of ALIASES) if (re.test(t)) return TECH_BY_ID[id]
  return TECHS.find((x) => x.name.toLowerCase().includes(t)) ?? null
}
