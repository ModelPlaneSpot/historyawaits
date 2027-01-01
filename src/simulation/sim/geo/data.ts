/** Wars between today's states since 1945 (years; `to` null: no end yet).
 *  Wars the game itself simulates are added as they happen. */
export const PAST_WARS: [a: string, b: string, from: number, to: number | null, name: string][] = [
  ['IND', 'PAK', 1947, 1949, 'the first Kashmir war'], ['IND', 'PAK', 1965, 1965, 'the war of 1965'], ['IND', 'PAK', 1971, 1971, 'the war that created Bangladesh'], ['IND', 'PAK', 1999, 1999, 'the Kargil war'],
  ['EGY', 'ISR', 1948, 1949, 'the Arab-Israeli war of 1948'], ['EGY', 'ISR', 1956, 1956, 'the Suez war'], ['EGY', 'ISR', 1967, 1967, 'the Six-Day War'], ['EGY', 'ISR', 1973, 1973, 'the October war'],
  ['ISR', 'SYR', 1948, 1949, 'the Arab-Israeli war of 1948'], ['ISR', 'SYR', 1967, 1967, 'the Six-Day War'], ['ISR', 'SYR', 1973, 1973, 'the October war'], ['ISR', 'JOR', 1948, 1949, 'the Arab-Israeli war of 1948'], ['ISR', 'JOR', 1967, 1967, 'the Six-Day War'],
  ['ISR', 'LBN', 1982, 1985, 'the first Lebanon war'], ['ISR', 'LBN', 2006, 2006, 'the war with Hezbollah'], ['ISR', 'LBN', 2023, 2024, 'the second war with Hezbollah'], ['ISR', 'IRN', 2025, 2025, 'the twelve-day war'],
  ['IRN', 'IRQ', 1980, 1988, 'the Iran-Iraq war'], ['IRQ', 'KWT', 1990, 1991, 'the invasion of Kuwait'], ['IRQ', 'USA', 1991, 1991, 'the Gulf War'], ['IRQ', 'USA', 2003, 2011, 'the Iraq war'],
  ['KOR', 'PRK', 1950, 1953, 'the Korean War'], ['PRK', 'USA', 1950, 1953, 'the Korean War'], ['CHN', 'USA', 1950, 1953, 'the Korean War'], ['CHN', 'KOR', 1950, 1953, 'the Korean War'],
  ['USA', 'VNM', 1965, 1973, 'the Vietnam War'], ['CHN', 'VNM', 1979, 1979, 'the border war of 1979'], ['KHM', 'VNM', 1978, 1989, 'the Cambodian-Vietnamese war'], ['CHN', 'IND', 1962, 1962, 'the Himalayan border war'], ['KHM', 'THA', 2025, 2025, 'the border clashes of 2025'],
  ['ARM', 'AZE', 1988, 1994, 'the first Karabakh war'], ['ARM', 'AZE', 2020, 2020, 'the second Karabakh war'], ['GEO', 'RUS', 2008, 2008, 'the war over South Ossetia'], ['CYP', 'TUR', 1974, 1974, 'the Turkish landing in Cyprus'],
  ['ERI', 'ETH', 1998, 2000, 'the Badme war'], ['ETH', 'SOM', 1977, 1978, 'the Ogaden war'], ['TZA', 'UGA', 1978, 1979, 'the war that toppled Idi Amin'], ['LBY', 'TCD', 1978, 1987, 'the wars over the Aouzou strip'], ['COD', 'RWA', 1998, 2003, 'the second Congo war'], ['COD', 'UGA', 1998, 2003, 'the second Congo war'],
  ['SDN', 'SSD', 2012, 2012, 'the Heglig clashes'], ['DZA', 'MAR', 1963, 1963, 'the Sand War'], ['HRV', 'SRB', 1991, 1995, 'the Croatian war of independence'], ['SRB', 'XKX', 1998, 1999, 'the Kosovo war'], ['SRB', 'USA', 1999, 1999, 'the NATO air campaign'],
  ['RUS', 'UKR', 2014, 2015, 'the annexation of Crimea and the war in the Donbas'], ['ARG', 'GBR', 1982, 1982, 'the Falklands war'], ['HND', 'SLV', 1969, 1969, 'the hundred-hour war'], ['ECU', 'PER', 1995, 1995, 'the Cenepa war'], ['SAU', 'YEM', 2015, 2022, 'the intervention in Yemen'],
]

/** Open border and maritime disputes that no map colour shows: two states
 *  claim the same ground or sea. They can be settled in the game. */
export const BORDER_DISPUTES: [a: string, b: string, what: string][] = [
  ['IND', 'PAK', 'Kashmir'], ['CHN', 'IND', 'the Himalayan border (Aksai Chin and Arunachal Pradesh)'], ['CHN', 'JPN', 'the Senkaku/Diaoyu islands'], ['CHN', 'PHL', 'the South China Sea'], ['CHN', 'VNM', 'the Paracel and Spratly islands'], ['CHN', 'MYS', 'the South China Sea'],
  ['JPN', 'RUS', 'the southern Kuril islands'], ['JPN', 'KOR', 'the Dokdo/Takeshima islets'], ['KHM', 'THA', 'the border around Preah Vihear'], ['GRC', 'TUR', 'the Aegean Sea'], ['ISR', 'SYR', 'the Golan Heights'], ['ISR', 'LBN', 'the Shebaa Farms and the land border'],
  ['ARE', 'IRN', 'Abu Musa and the Tunb islands'], ['ARM', 'AZE', 'their undemarcated border'], ['GEO', 'RUS', 'Abkhazia and South Ossetia'], ['ARG', 'GBR', 'the Falkland Islands (Malvinas)'], ['ESP', 'GBR', 'Gibraltar'], ['ESP', 'MAR', 'Ceuta and Melilla'],
  ['SDN', 'SSD', 'the Abyei region'], ['EGY', 'SDN', 'the Halaib Triangle'], ['ERI', 'ETH', 'their border after the war of 1998–2000'], ['ETH', 'SDN', 'the Al-Fashaga farmland'], ['AFG', 'PAK', 'the Durand Line'], ['KEN', 'SOM', 'their sea border in the Indian Ocean'],
  ['BLZ', 'GTM', 'the territory Guatemala claims in Belize'], ['BOL', 'CHL', 'access to the Pacific'], ['COL', 'NIC', 'the waters around San Andrés'], ['GAB', 'GNQ', 'the Mbanié islands'], ['HRV', 'SVN', 'the Bay of Piran'], ['KGZ', 'TJK', 'the Fergana Valley border'],
  ['IRQ', 'KWT', 'the Khor Abdullah waterway'], ['BHR', 'QAT', 'their sea border in the Gulf'],
]
