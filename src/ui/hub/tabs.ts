import type { HubTab } from '@/state/gameStore'

/** The pages of the World window, in groups. */
export const HUB_GROUPS: { title: string; tabs: { id: HubTab; label: string; hint: string }[] }[] = [
  { title: 'Your desk', tabs: [
    { id: 'planning', label: 'Cabinet & Plans', hint: 'Advice from your ministers, national plans, and what-if futures' },
    { id: 'newspaper', label: 'Newspaper', hint: "This turn's edition, written from what actually happened" },
    { id: 'data', label: 'Data & Settings', hint: 'Exports, saved views and notifications' },
  ] },
  { title: 'Country', tabs: [
    { id: 'politics', label: 'Politics & People', hint: 'Leaders, cabinets, parliaments, approval and elections' },
    { id: 'cabinet', label: 'Government Watch', hint: 'Ratings of ministers, polls, promises, regional elections, party alliances, investigations and succession' },
    { id: 'command', label: 'Military Command', hint: 'Every branch of your forces, divisions and commanders, arms programmes, supply and readiness' },
    { id: 'forces', label: 'Armed Forces', hint: 'Doctrine, readiness, arms suppliers, tenders and the nuclear balance' },
    { id: 'navy', label: 'Navies & Fleets', hint: 'Your fleets and their orders, every navy at sea, and foreign warships off your coasts' },
    { id: 'regions', label: 'Regions & Culture', hint: 'Regional governments, separatism, tourism, languages and religions' },
    { id: 'people', label: 'Population & Cities', hint: 'Demographics, migration, homes, schools and hospitals, regions and the largest cities' },
    { id: 'society', label: 'Society', hint: 'Age structure, births, migration and living conditions' },
    { id: 'climate', label: 'Climate & Health', hint: 'Emissions, air, water, disasters and epidemics' },
    { id: 'infrastructure', label: 'Infrastructure', hint: 'Transport, power, construction and what they do for growth' },
  ] },
  { title: 'Economy', tabs: [
    { id: 'econdash', label: 'Economic Dashboard', hint: 'The whole economy on one page: accounts, charts, budget, industries, resources, megaprojects and foreign investment' },
    { id: 'economy', label: 'Economy & Finance', hint: 'Budget, central bank, debt, currency, banks and national accounts' },
    { id: 'money', label: 'Economy Watch', hint: 'Debt clock, foreign investors, risk of bankruptcy, forecasts, industry and currencies' },
    { id: 'work', label: 'Work & Industry', hint: 'Wages, strikes, industrial clusters, zones and lobbying' },
    { id: 'investment', label: 'Investment & Loans', hint: 'Foreign investment, the IMF, the World Bank and national funds' },
    { id: 'fdi', label: 'Investment Tracker', hint: 'Who owns what where in the world, the largest flows, and where economic influence is shifting' },
    { id: 'companies', label: 'Companies', hint: 'Corporations, their accounts and the stock exchanges' },
    { id: 'supply', label: 'Supply & Straits', hint: 'Straits and canals, dependence on imports, industry, skilled people and living standards' },
    { id: 'markets', label: 'Markets & Trade', hint: 'Commodity prices, supply chains, trade of every country' },
  ] },
  { title: 'World', tabs: [
    { id: 'geo', label: 'Geopolitical Intelligence', hint: 'Threats, countries turning hostile, possible allies, openings, warnings and recommended actions, each with its reasons' },
    { id: 'order', label: 'World Order', hint: 'Power blocs, leaders, ambitions, rivals, influence and reputation' },
    { id: 'affairs', label: 'Foreign Affairs', hint: 'Trust, priorities, mediation, voting records, invitations, broken agreements and recognition' },
    { id: 'operations', label: 'Military Operations', hint: 'Every invasion, deployment, zone, mission and withdrawal in the world, and the archive of those that ended' },
    { id: 'milintel', label: 'Military Intelligence', hint: 'Foreign forces, arms industries, deployments and the balance of power: what is confirmed and what is estimated' },
    { id: 'watch', label: 'Defence Watch', hint: 'Alerts, defence budgets compared, renewed equipment, arms exports and people in uniform' },
    { id: 'atlas', label: 'World Atlas', hint: 'National profiles and flags, capitals, universities, museum loans and solidarity after disasters' },
    { id: 'un', label: 'United Nations', hint: 'Drafts, votes, vetoes and how to win a majority' },
    { id: 'diary', label: 'World Diary', hint: 'Meetings, deliveries, openings, budgets, sport, festivals and other smaller news, and what is under way' },
    { id: 'diplolife', label: 'Diplomatic Life', hint: 'State visits, embassies, protests, statements, aid requests, visas and scholarships' },
    { id: 'nationlife', label: 'Leaders & Nations', hint: 'Leader approval, credit ratings, national days, parades, new infrastructure and cabinet changes' },
    { id: 'calendar', label: 'Calendar', hint: 'Elections, votes, conferences and deadlines to come' },
    { id: 'events', label: 'World Events', hint: 'What is happening between countries, why, and what you can do about it' },
    { id: 'rankings', label: 'Rankings', hint: 'Global statistics and comparisons' },
    { id: 'diplomacy', label: 'Diplomacy', hint: 'International organizations, memberships, conferences and votes' },
    { id: 'intelligence', label: 'Intelligence', hint: 'Your agency, what it knows, covert operations and reports' },
    { id: 'crises', label: 'Crises', hint: 'Escalating confrontations, who backs whom, and your options' },
    { id: 'research', label: 'Research', hint: 'The technology tree, research budgets and who leads' },
    { id: 'space', label: 'Space', hint: 'Space agencies, missions, satellites and the space race' },
  ] },
  { title: 'History', tabs: [
    { id: 'timeline', label: 'Timeline', hint: 'Everything that has happened, searchable, and a look back at any year' },
    { id: 'documentary', label: 'Documentary', hint: 'The story of the campaign, chapter by chapter' },
  ] },
]
export const ALL_TABS = HUB_GROUPS.flatMap((g) => g.tabs)
