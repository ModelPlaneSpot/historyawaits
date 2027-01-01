# Development plan and status

The working document for the "Grand Civilization Expansion": what exists, what is being built, and what has not been started. Update it with every major change.

**Statuses:** Not started · Researching · Architecture complete · In development · Integrated · Testing · Verified · Blocked.
"Verified" means automated tests pass and, where there is an interface, a browser check does too. A system that covers only part of its brief says so under *Missing*.

## 1. Technical audit (December 2026)

| Layer | Where | Rule |
|---|---|---|
| Authoritative state | `WorldState` (`src/domain/schemas`), with the living world under `state.sim` | Only validators and simulation stages change it |
| Derived values | functions such as `nationalAccounts()`, `medianAge()`, `METRICS` | Never stored, so they cannot disagree with the state |
| Scheduler | `STAGES` in `engine/turnEngine.ts` | One tick is 3 days; each stage runs every tick or every month (10 ticks), in a fixed order |
| AI decisions | `igpt/brain.ts` (every tick), `sim/strategy.ts` (monthly moves, half-yearly budgets) | Scoring rules only; no language model decides or changes figures |
| Events and history | `pushNews()` → `sim.history` | Every event has a date, category, countries, importance, causes and consequences |
| Narrative | `sim/newspaper.ts`, `modules/story.ts` | Written from history records, never the reverse |
| Orders | text → `command/` → `StructuredAction` → `validators/` | Everything the player does goes through one checked path |
| Storage | IndexedDB, `migrateSave.ts`, `registerUpgrade(version, fn)` | Old saves are upgraded in place; new fields are optional in the schemas |

**Decisions that affect new work**

- GDP is in **constant prices**: starting growth rates are real growth statistics. Do not subtract inflation from growth.
- Systems influence growth and inflation only through named entries in `nation.bonuses` (`GROWTH_PARTS`, `INFLATION_PARTS` in `sim/budget.ts`).
- The total tax rate is authoritative; `taxMix` only divides it. Public services are sized for the revenue of recent years (`servicesTaxPct`): a tax rise improves the budget at once, and spending grows into it over about six years.
- Stability and unrest return to each country's own normal level (`settle()` in `modules/government.ts`). Give shocks as one-off changes; do not add constant pushes without checking a 25-year run.
- Orders of the newer systems use one action, `civic_order`, and register in `sim/civicOrders.ts` with their wording, checks, effect, headline and whether parliament must vote.
- Countries can appear mid-game (rebels, independence). Use `registerNationUpgrade`, which also runs for them.
- `advanceTurns` works on one private copy of the state; `advanceTurn` uses immer. A test checks that they agree.

## 2. Backlog

### Built in this phase

| ID | System | Status | Data | Logic | Interface | Tests | Missing |
|---|---|---|---|---|---|---|---|
| FIN-1 | Budget by line, fiscal impulse, national accounts | Verified | `NationFinance` | `sim/finance.ts` | Economy & Finance tab | `economy.test.ts` | Regional budgets |
| TAX-1 | Taxes by type: income, social contributions, corporate, VAT, property; effects on growth, inequality, prices, profits and approval | Verified | `finance.taxMix` | `sim/taxes.ts` | Economy & Finance tab | `economy.test.ts` | Brackets, exemptions, tax evasion; AI governments change only the total. The starting split is approximate |
| FIN-2 | Central banks, currency unions, exchange rates, pegs | Verified | same | same | same | same | Capital controls; interventions |
| FIN-3 | Ratings, bond yields, default | Verified | same | same | same | same | Individual bonds; creditor negotiations |
| FIN-4 | Banks and contagion | Verified | same | same | same | same | Individual banks' balance sheets |
| FIN-5 | Price groups | Verified | same | same | same | same | |
| SOC-1 | Cohorts by age and sex, births, deaths, aging | Verified | `NationSociety` | `sim/society.ts` | Society tab | same | Cohorts by education, income, region |
| SOC-2 | Migration (balanced worldwide) and refugees | Verified | same | same | same | same | Visa types; diaspora; country-to-country flows |
| SOC-3 | Poverty, inequality, schooling, health, housing, crime | Integrated | same | same | same | partly | Effects are national averages, coefficients are judgement, not estimates |
| COR-1 | Companies, accounts, competition, startups, bankruptcy | Verified | `Company` | `sim/companies.ts` | Companies tab | same | Subsidiaries; product lines; suppliers |
| COR-2 | Stock exchanges | Verified | `stockIndex` | same | same | same | Investors; bond market; player trading |
| COR-3 | Takeovers with competition review | Integrated | same | same | same | stress test only | Player approval of takeovers |
| COR-4 | Nationalize, privatize, bail out, subsidize | Verified | same | `validators/economyActions.ts` | same | same | Tenders; partial stakes |
| AI-1 | Fiscal policy of AI governments | Integrated | `nation.bonuses` | `sim/strategy.ts` | news | stress test only | AI does not nationalize or subsidize |
| MAP-1 | Layers: growth, debt, inflation, median age, population growth, migration | Integrated | | `ui/map/mapLayers.ts` | map | types only | Layers for companies, energy, health |

All companies are **fictional**. Starting society figures are from the CIA World Factbook (`npm run gen:society`); countries without published figures are marked as estimated in the interface. Starting policy rates and credit ratings are approximate, entered by hand.

### Laws, society, regions and planning (second phase)

| ID | System | Status | Data | Logic | Interface | Tests | Missing |
|---|---|---|---|---|---|---|---|
| LAW-1 | Bills and votes: big decisions in democracies become bills voted a month later; deals, withdrawal, decree, referendum | Verified | `Bill` | `sim/laws.ts`, `parties.ts` | Politics & People | `laws.test.ts` | One bill at a time; a single chamber; party positions are estimates |
| LAB-1 | Wages, unions, strikes, minimum wage, labour law, working week | Verified | `NationLabor` | `sim/labor.ts` | Work & Industry | `labor.test.ts` | Skills; wages by industry |
| EPI-1 | Epidemics spreading through trade ties; measures, travel bans, vaccines | Verified | `Epidemic` | `sim/epidemics.ts` | Climate & Health | `epidemics.test.ts` | Spread between regions of one country |
| CLI-1 | Emissions, warming, carbon price, air, water, droughts, floods | Verified | `NationClimate` | `sim/climate.ts` | Climate & Health, map colours | `climate.test.ts` | Sea level; shared rivers |
| FDI-1 | Foreign direct and portfolio investment, capital controls | Verified | `NationInvestment` | `sim/investment.ts` | Investment & Loans | `capital.test.ts` | Seizing foreign firms |
| IFI-1 | IMF programmes with reviews; World Bank loans | Verified | `RescueProgramme` | `sim/lending.ts` | Investment & Loans | `capital.test.ts` | Debt restructuring talks |
| SWF-1 | National wealth funds, development banks, economic zones | Verified | `NationFund` | `sim/funds.ts` | Investment & Loans, Work & Industry | `industry.test.ts` | Choosing single investments |
| LOB-1 | Lobbying requests, company scandals, industrial clusters | Verified | `LobbyRequest`, `Cluster` | `sim/lobbying.ts` | Work & Industry | `industry.test.ts` | Party donations |
| SEP-1 | Regional governments and unrest; independence movements, self-rule, insurgency, binding referendums | Verified | `Movement` | `sim/regions.ts`, `regionShares.ts` | Regions & Culture | `regions.test.ts` | Regional elections and budgets; population is a real figure only for 373 regions |
| CUL-1 | Tourism, languages, state religion, cultural influence | Verified | `NationCulture` | `sim/culture.ts` | Regions & Culture, map colours | `culture.test.ts` | Languages and religions do not change over time |
| FUT-1 | Look ahead and what-if from today or any save (three paired runs in extra workers); documentary | Verified | none stored | `simulation/projection.ts`, `sim/documentary.ts` | Cabinet & Plans, Documentary | `planning.test.ts` | Book of records |
| PLAN-1 | National plans judged at the end; cabinet meeting; policy simulator | Verified | `NationPlan` | `sim/plans.ts`, `cabinet.ts` | Cabinet & Plans | `planning.test.ts` | Several plans at once |
| UI-1 | CSV and JSON export, saved views, notification settings, grouped menu | Verified | browser storage | `state/preferences.ts`, `exportData.ts` | Data & Settings | `planning.test.ts` | Importing data |

### Existed before (sections of the brief they cover)

| ID | System | Status | Missing from the brief |
|---|---|---|---|
| POL-1 | Leaders, cabinets, parties, seats, elections, approval, scandals (5) | Verified | Bills, constitutions, courts, bureaucracy, opinion polls, campaigns, regional governments |
| DIP-1 | Relations, treaties, sanctions, conferences, negotiation (6, 14) | Verified | Treaty clauses, compliance checks, international courts |
| PERF-1 | War stage cost: home regions indexed instead of scanned (`homeRegions`) | Verified | |
| MIL-1 | Forces, wars, moving front lines, air campaigns (7) | Verified | Supply lines, named units and commanders, naval warfare, procurement |
| INT-1 | Agencies, covert operations, fog of war, crises (8) | Verified | Cyber infrastructure, disinformation campaigns |
| INF-1 | Transport, power, construction projects (9) | Verified | Traffic, individual networks, maintenance backlog |
| ENE-1 | 20-odd traded goods, energy mix, reserves, shortages (10) | Verified | Deposits and depletion, water, pollution |
| SCI-1 | Technology tree, research, space programmes (11) | Verified | Individual universities, scientists, patents by company |
| MED-1 | Newspaper, world news, searchable timeline (12, 19) | Verified | Media outlets, press freedom, public opinion by outlet |
| HIS-1 | History records, causes, rankings, snapshots (15) | Verified | See FUT below |

### Next

Every system planned from the brief is built. What each one still lacks is in its *Missing* column.

## 3. Validation

`sim/soak.ts` runs after every long simulation and fails on: numbers that are not finite, national accounts that do not add up, age groups that differ from the population, world net migration that is not zero, company accounts that do not add up, runaway debt, collapsing economies, one-sided wars, allies at war, duplicate office holders, repeated articles, stuck projects and prices out of range.

| Script | Purpose |
|---|---|
| `scripts/stress-test.ts [years] [countries]` | Ten campaign types: speed, memory, save size, events, save and reload |
| `scripts/economy-report.ts [years] [countries]` | Year-by-year figures for balancing |
| `scripts/smoke-test-systems.mjs [url]` | Browser check of the second-phase pages, the what-if comparison, plans, referendum, export and settings |
| `scripts/smoke-test-economy.mjs [url]` | Browser check of the three tabs and their orders |

### Results

Measured on the development PC with every country on AI. The 5- and 50-year runs use the final rules.

| Run | Result |
|---|---|
| 5 years, all ten campaign types | No problems; every save reloaded and continued |
| 50 years, USA and Nigeria | No problems. Weighted world debt 67-78% of GDP; the USA goes from 116% to 110%; Nigeria's economy grows 7.8 times. World population 10.5-10.7 billion |
| Speed | About 2.2-2.9 s per simulated year, 3.6 s after 50 years |
| Save size | About 9 MB after 5 years, 17 MB after 50 |

Found and fixed in the second phase:

- Stability rose to 100 and unrest fell to 0 in almost every country within two years. They now settle around a normal level; 25-year runs with three seeds give 14-16 civil wars, 32-43 coups and 1-2 countries born by referendum.
- 90% of a tax rise was spent the moment it came in, so taxes could not repair a budget.
- Pay kept rising with past inflation after prices had calmed down (real wages up 46% in Argentina while output per worker fell).
- Every region of a country had about the same population (Ceuta as large as Madrid).

Balance problems found and fixed earlier (use `scripts/debt-report.ts` to see what moves debt and growth):

- AI countries bought weapons on credit, because the treasury refills to 1% of GDP by borrowing: 17% of GDP in six years for Denmark. Extra weapons and research now need savings, or a war.
- The chance of a random recession rose so fast with debt that the USA had more than one a year. It is now about one in eight years, one in five for heavily indebted countries.
- Long-run growth was set at a nominal rate although GDP is in constant prices; it is now 1.8% for rich countries, up to 4.8% for the poorest.
- AI deficit limits tighten with debt; the USA no longer raises and cuts defence spending in turn.
- A full history archive deleted the newest minor records first; it now removes old ones first.
- Earlier: stock prices rising without limit, food companies all losing money when food prices fall.

Known weaknesses: world population reaches 10.5-10.7 billion after 50 years, somewhat above the UN's central projection; companies almost never go bankrupt (0-2 in 50 years); some countries start with a sales tax rate that is too high (India 34%); every run has about four bank crises in its first five years, more than later; saves keep growing with companies and history.

## 4. Statecraft: annexation, talks, relations and war (December 2026)

| System | Where | What it does |
| --- | --- | --- |
| Sovereignty | `modules/sovereignty.ts` | `countryId` is the legal owner, `controllerId` who holds the land. Six statuses are derived from the data. `incorporate` is the only way land changes legal owner: it clears claims, moves people, output, resources and sites, and files an ownership record. `settleIndependence` does the same for a region that is let go. |
| Relations | `sim/relations.ts` | Score −100..100 with seven levels, a separate threat estimate with reasons, lasting memories, and each country's credibility, prestige and aggression. |
| Reactions | `sim/worldReaction.ts` | Every government weighs a major act by its own interests and says nothing if it has no stake. |
| Agreements | `sim/agreements.ts` | Weighs, counters, signs and carries out proposals. Only `signDeal` may lead to the word "signed". |
| Talks | `sim/talks.ts` (shown in `ui/chat/`, see section 10) | Reads the player's message and answers by rules from the live state (no language model). Worker message `TALK`. |
| Peace | `modules/peace.ts` | Peace terms, how a government judges them, and carrying them out. |
| War | `modules/war.ts`, `front.ts`, `warSupport.ts` | Phases, air control, ammunition, advantage tiers, intervention, foreign aid. Defeat leaves land occupied, not annexed. |
| Monthly stage | `sim/statecraft.ts` | Obligations, treaties, forces, nuclear programmes, and deals between AI countries. |

Defence alliances do not admit a country that is at war, and AI countries do
not sign defence pacts with one: before this rule, chains of new pacts turned
one war into a world war in test runs.

Tests: `sim/statecraft.test.ts` (the six scenarios of the brief) and
`scripts/smoke-test-statecraft.mjs` (in the browser).

## 5. Understanding any order (December 2026)

| Part | File | What it does |
|---|---|---|
| Plain wording | `command/plainWords.ts` | Removes politeness, turns "500b euros" into dollars, reads everyday phrases the exact rules miss or would misread |
| Names and spelling | `sim/mentions.ts` | "Chinese goods", "Macron", "Moscow" to countries; typos in order words |
| New orders | `sim/publicOrders.ts` | `social_law`, `regime`, `postpone_election`, `gesture`, `peacekeepers`, `expel_member`, `initiative` |
| Requests in talks | `sim/requests.ts` | "sanction Russia", "leave NATO", questions, apologies, insults; decided by interests, carried out before the answer says so |

Order of reading: plain wording, exact rules, corrected spelling, last resort
(a gesture, a message to the country named, or a government programme).
Corrected spelling and programmes stay below 0.8 confidence, so the player
confirms them. What the game cannot do (nuclear strikes, killing a leader)
is answered with the nearest order that exists. Currency rates are fixed
constants. Tests: `command/plainWords.test.ts`.

## 6. International events (December 2026)

200 kinds of event in ten fields. None is a random headline: each has
conditions on the live state, changes the world, and can be answered.

| Part | File | What it does |
|---|---|---|
| Catalogue | `sim/events/catalog/*.ts` | One line per kind: candidates, conditions (`when`), story (`tell`), changes (`run`), answers, and what opens when it is finished (`finish`) |
| Conditions and effects | `sim/events/context.ts` | Every condition records its reason, every effect writes the sentence that describes it. In a dry run only the sentence, so previews cannot differ from what happens |
| Answers | `sim/events/answers.ts` | What a government can do; the same list for the player's buttons and the AI countries |
| Engine | `sim/events/engine.ts` | About six events a month: samples kinds and countries, weighs them, follows events until they end |
| Screen | `ui/hub/EventsTab.tsx` | World → World Events; "Decisions (n)" in the top bar; headlines link to their event |

Rules worth knowing:

- What the player's own government would decide is a proposal and does nothing
  until the player agrees (on IGPT autopilot the AI decides). An open decision
  waits at least one full turn; no answer counts as "take no action".
- The same event cannot return to the same countries for `gap` years, and two
  countries sign at most one agreement in 18 months (`eventLog`).
- Lasting effects reach the economy monthly through `eventGrowth`,
  `eventInflation`, `eventCost` and `eventMood` (`sim/budget.ts`).
- Most damage to relations fades when an event is over. Without this, quarrels
  piled up and wars became twice as common in test runs.
- A ceasefire (`War.ceasefireUntil`) stops the fighting; an offensive ends it.
- AI countries sign at most two trade agreements and one defence pact a month
  worldwide (`maySign` in `igpt/context.ts`). Before, 43% of all news were
  trade agreements.

Tests: `sim/events/events.test.ts` (every kind happens, has reasons, changes
something and can be answered), `ui/hub/eventsTab.test.tsx` and
`scripts/smoke-test-world-events.mjs` (in the browser).

## 7. The world order (December 2026)

`src/simulation/sim/order` runs one monthly round (`advanceOrder`, stage `order`), right before the AI decides. State: `sim.order` for the world, `nation.power` for a country, `military.doctrine/ready/upkeep/alert` for armies. All optional in the save; upgrade 21 fills them for old saves.

| File | What it does |
| --- | --- |
| `leaders.ts` | A leader's character. Starting leaders match their country's doctrine; successors bend it (`leaderBias`, read by `igpt/doctrines.ts`). `rapport` says how two leaders get on. |
| `blocs.ts` | Great powers by share of world power, ties to them, blocs, influence campaigns, regional leaders, rivalries and arms races, neutrality, `relationship` and `reputation`. |
| `forces.ts` | Doctrines, readiness, arms suppliers, tenders, nuclear balance and limits. Readiness changes real fighting strength. |
| `supply.ts` | Nine straits and canals, supply risks, industrial capacity, skilled people. |
| `un.ts` | Drafts from real situations, votes from each government's interests, vetoes, lobbying, effects. |
| `pacts.ts` | Secret pacts and how they come to light; ultimatums and what follows. |
| `nation.ts` | National ambitions (always a measured figure), political course, gradual changes of government, end of military rule, living standards. |
| `coalition.ts` | The player's coalition talks after an election without a majority. |
| `desk.ts` | Read-only: the calendar and the intelligence desk. |
| `bias.ts` | What all this adds to AI decisions (small numbers; the brain stays in charge). |
| `orders.ts` | The player's orders. Registered before the older ones; `kind` must be unique over all order files. |

Rules: growth, inflation, cost and mood change only through `nation.bonuses` parts (`routeGrowth`, `talentGrowth`, `routeInflation`, `orderCost`, `orderMood`). At most three foreign reports a month. Ties are updated for a third of the countries each month to save time.

## 8. Public and diplomatic life (December 2026)

`src/simulation/sim/life/` (stage `life`, every tick; most of it at month end; saves from version 22 on). Pages: "Diplomatic Life" and "Leaders & Nations" (`src/ui/hub/LifeTabs.tsx`).

- `store.ts`: the records (`sim.life`), free of other imports so events, people and orders can write to them (`grieve`, `noteMinister`).
- `days.ts`: the national day of every country. Movable ones are fixed at their usual or original date.
- `abroad.ts`: embassies (starting networks are estimated from size, distance, trade and relations; not real lists), visa rules (a usual rule from union, relations and income, plus changes), scholarships, state visits.
- `words.ts`: protest notes and condemnations (both start from what governments remember of each other), leaders' statements on the month's news, aid requests (from real need: losses, epidemics, war, refugees, no lenders).
- `home.ts`: national days, parades, mourning, public works (real projects, paid and built), cabinet reshuffles, leader approval, credit outlook (half-year movement of the score).
- `orders.ts`: the player's orders.

## 9. The world diary (December 2026)

`src/simulation/sim/diary/` (stage `diary`, once a month; saves from version 23 on). Page: "World Diary" (`src/ui/hub/DiaryTab.tsx`). Thirty small kinds of news, each drawn from the state of the world and each with a small, real effect.

- `data.ts`: real cities with their position, treaty dates, known bases abroad, census years, competitions and festivals. The strength of sports teams is a rough estimate.
- `store.ts`: the records (`sim.diary`), free of other imports: `jot` writes an entry, `shipOut` queues bought weapons (arms contracts now arrive in batches instead of at once).
- `base.ts`: `add` and `publish`. At most three foreign entries a month reach the news; the rest stay in the diary.
- `diplomacy.ts`, `forces.ts`, `economy.ts`, `society.ts`: the thirty kinds. Defence budgets, ministers, elections, UN votes and losses are only reported when they really happened.
- `orders.ts`: the player's orders. `diaryOrder` runs before all other rules (`command/plainWords.ts`), so keep its patterns narrow.

## 10. International Chat (December 2026)

`src/simulation/sim/chat/` (stage `chat`, every tick; saves from version 24 on; worker message `CHAT`) and `src/ui/chat/`. Conversations with one government or any number of them. No language model: what a government says is computed from the state of the world, so nothing it says contradicts the game.

- `store.ts`: the records (`sim.chats`). Keep it free of imports from talks and actions; `worldTalk` is a hook that breaks the import cycle conferences, war, talks.
- `topic.ts`: what a message is about, who is spoken to, what it asks for.
- `positions.ts`: each participant's position (a score) and the facts it can bring up, each read from the state.
- `converse.ts`: two stages. `relevance` ranks all participants (cheap, any number); `speak` writes for the few that have most reason to. Also replies between governments, common positions, compromises, invitations, walk-outs.
- `account.ts`: a government explains itself: why it supports or opposes somebody, what it would sign, its interests, how it takes a complaint.
- `phrases.ts`: wording by temperament. `chat.said` keeps a phrase or fact from coming back.
- `actions.ts`: formal proposals. Each has a `judge` (accept, refuse, other terms, or an answer in a few days) and a `carry` (what it changes). Nothing changes without a yes. Treaties go through `agreements.ts`, like everywhere else.
- `advance.ts`: late answers, lapsing offers, and what governments write on their own; each message needs a cause in the state, and at most one new matter arises at a time.

A private conversation is the old bilateral talk (`talks.ts`), mirrored line by line. Deleting a conversation never touches treaties.

## 11. Public affairs (December 2026)

`src/simulation/sim/affairs/` (stage `affairs`; saves from version 25 on; schema `src/domain/schemas/affairs.ts`). Pages: "Foreign Affairs", "Defence Watch", "Government Watch", "Economy Watch", "World Atlas", and "Look back" on the Timeline page. Forty ideas in five files, each computed from the state of the world:

- `store.ts`: the records (`sim.affairs`), free of other imports. `noteBallot`, `noteSale` and `noteRecognition` are called where votes, arms sales and recognitions really happen.
- `abroad.ts`: trust, priorities, mediation, voting records, quarrels among allies, broken agreements, invitations, recognition. `unReport` and `lastVotes` count every UN vote; `ui/UnReport.tsx` shows the count after a turn, and `order/un.ts` writes it into the news.
- `forces.ts`: alerts, renewal programmes and their delays, arms exports.
- `home.ts`: ratings of ministers, cabinet approval, regional elections, joint lists, promises, polls, investigations, succession.
- `economy.ts`: debt clock, investors, risk of bankruptcy, industry, relocations, labour agreements, forecasts, currencies.
- `world.ts`: flags (`flagCode` starting with `x`; the picture is made by `ui/FlagStyles.tsx`), capitals, universities, profiles, museum loans, condolences, and a page for every year (`yearPage`).
- `orders.ts`: the player's orders. `affairsOrder` runs before the diary's, so keep its patterns narrow.

## The United Nations hall

Rules live in `src/simulation/sim/order`, the window in `src/ui/un`.

- `un.ts`: Council seats (real for 2026 and 2027, then two-year terms by regional group), `positionOn` (score, vote and weighed reasons), `isAbsent`, `countUp`. Assembly texts are recommendations, Council texts bind.
- `assembly.ts`: seating, ambassadors, presidents, meetings (`un.sessions`), amendments. `speech.ts` writes speeches from facts of the world. `hallOrders.ts` holds the orders given in the hall; no time passes for those in `HALL_ORDERS`.
- `hallLayout.ts` places the desks: it must never let two overlap (`hallLayout.test.ts`). `AssemblyHall.tsx` draws the room, `CouncilChamber.tsx` the horseshoe table, `HallPanel.tsx` the debate and one delegation, `VoteMap.tsx` the map, `UnPages.tsx` meetings and the list.
- Before a vote the lamps are outlines (expected votes); after it they are filled. `tallyOf` in `hallData.ts` feeds desks, board and map alike.
- Save upgrade 27 adds all this to older games and takes the Holy See, an observer, off the member list.
- The game autosaves after every order that is carried out.
- Browser checks: `scripts/smoke-test-un.mjs` and `scripts/smoke-test-un-hall.mjs`.

## Navies

Fleets live in `src/simulation/sim/navy` only (seas and lanes in `seas.ts`, fleets and battles in `fleets.ts`, orders in `orders.ts`); `ui/map/fleetLayer.ts` draws them.

## Military operations and map markers

Rules live in `src/simulation/sim/ops`, state in `sim.ops` (`domain/schemas/ops.ts`). A marker is never decoration: each one is drawn from an operation, a fleet, a war or a base that exists in the world.

- `kinds.ts` lists the kinds of operation, `data.ts` the real missions at the start, `geo.ts` the routes. `core.ts` starts, moves and ends them; `month.ts` has their monthly effects and what other governments decide, from `opsRng` so that nothing else in the world changes.
- `sync.ts` keeps operations in step with wars, occupations, fleets and events. It runs after every order and every stage of a turn.
- `orders.ts` reads orders (`operation`, `end_operation`). An order that cannot be carried out is refused with the reason.
- `markers.ts` turns the world into markers for the map, the filters and the legend: add a marker type there and its drawing in `ui/map/markerGlyphs.ts`.
- `ui/map/OpsOverlay.tsx` draws on its own canvas above the map; forces move after the turn summary closes. `ui/hub/OperationsTab.tsx` is the list and the archive.
- Save upgrade 28 adds operations to older games.
- Browser check: `scripts/smoke-test-operations.mjs`.

## Geopolitical intelligence

Code in `src/simulation/sim/geo`, state in `sim.geo` (`domain/schemas/geo.ts`), page in `ui/hub/GeoTab.tsx` and `GeoWorld.tsx`.

- `record.ts` is the file on every two countries. Trust, wars and incidents are stored for pairs with a history; the rest of `dossier()` is read from the world. `data.ts` has the real wars since 1945 and the long-standing border disputes. Record anything important between two countries with `noteIncident` or `remember`.
- `assess.ts` is how a government decides: eight scored questions give a posture, and the posture tilts the IGPT brain (`postureBias`). `crisisMove` picks a government's step in a crisis. Both return the reasons that the player reads.
- `month.ts` runs once a month: records, postures, territorial talks, alliances without trust, news about relations that changed level. It has its own dice (`geoRng`).
- `world.ts` works out the dashboard and the values behind the map overlays. Nothing in it is stored.
- News and decisions must name their causes. A shift without a recorded cause is not reported.
- Save upgrade 31 opens the files in older games.
- Checks: `geo.test.ts`, `scripts/smoke-test-geo.mjs` and `scripts/smoke-test-geo-world.mjs`.
