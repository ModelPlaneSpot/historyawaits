/**
 * National days: month-day, name, and the year they recall (0 when no single
 * year fits). Days that move with another calendar are given at their usual
 * or original date.
 */
const IND = 'Independence Day'
const NAT = 'National Day'
const REP = 'Republic Day'
export interface NationalDay { md: string; name: string; year: number }
const D: Record<string, [string, string, number]> = {
  AFG: ['08-19', IND, 1919], AGO: ['11-11', IND, 1975], ALB: ['11-28', IND, 1912], AND: ['09-08', NAT, 0], ARE: ['12-02', NAT, 1971], ARG: ['07-09', IND, 1816], ARM: ['09-21', IND, 1991], ATG: ['11-01', IND, 1981], AUS: ['01-26', 'Australia Day', 1788], AUT: ['10-26', NAT, 1955],
  AZE: ['05-28', IND, 1918], BDI: ['07-01', IND, 1962], BEL: ['07-21', NAT, 1831], BEN: ['08-01', IND, 1960], BFA: ['12-11', REP, 1958], BGD: ['03-26', IND, 1971], BGR: ['03-03', 'Liberation Day', 1878], BHR: ['12-16', NAT, 1971], BHS: ['07-10', IND, 1973], BIH: ['03-01', IND, 1992],
  BLR: ['07-03', IND, 1944], BLZ: ['09-21', IND, 1981], BOL: ['08-06', IND, 1825], BRA: ['09-07', IND, 1822], BRB: ['11-30', IND, 1966], BRN: ['02-23', NAT, 1984], BTN: ['12-17', NAT, 1907], BWA: ['09-30', IND, 1966], CAF: ['12-01', REP, 1958], CAN: ['07-01', 'Canada Day', 1867],
  CHE: ['08-01', NAT, 1291], CHL: ['09-18', IND, 1810], CHN: ['10-01', NAT, 1949], CIV: ['08-07', IND, 1960], CMR: ['05-20', NAT, 1972], COD: ['06-30', IND, 1960], COG: ['08-15', IND, 1960], COL: ['07-20', IND, 1810], COM: ['07-06', IND, 1975], CPV: ['07-05', IND, 1975],
  CRI: ['09-15', IND, 1821], CUB: ['01-01', 'Triumph of the Revolution', 1959], CYP: ['10-01', IND, 1960], CZE: ['10-28', 'Czechoslovak Independence Day', 1918], DEU: ['10-03', 'German Unity Day', 1990], DJI: ['06-27', IND, 1977], DMA: ['11-03', IND, 1978], DNK: ['06-05', 'Constitution Day', 1849], DOM: ['02-27', IND, 1844], DZA: ['07-05', IND, 1962],
  ECU: ['08-10', IND, 1809], EGY: ['07-23', 'Revolution Day', 1952], ERI: ['05-24', IND, 1993], ESP: ['10-12', NAT, 0], EST: ['02-24', IND, 1918], ETH: ['05-28', NAT, 1991], FIN: ['12-06', IND, 1917], FJI: ['10-10', 'Fiji Day', 1970], FRA: ['07-14', 'Bastille Day', 1789], FSM: ['11-03', IND, 1986],
  GAB: ['08-17', IND, 1960], GBR: ['06-13', "the King's Official Birthday", 0], GEO: ['05-26', IND, 1918], GHA: ['03-06', IND, 1957], GIN: ['10-02', IND, 1958], GMB: ['02-18', IND, 1965], GNB: ['09-24', IND, 1973], GNQ: ['10-12', IND, 1968], GRC: ['03-25', IND, 1821], GRD: ['02-07', IND, 1974],
  GTM: ['09-15', IND, 1821], GUY: ['02-23', REP, 1970], HND: ['09-15', IND, 1821], HRV: ['05-30', 'Statehood Day', 1990], HTI: ['01-01', IND, 1804], HUN: ['08-20', "Saint Stephen's Day", 1000], IDN: ['08-17', IND, 1945], IND: ['08-15', IND, 1947], IRL: ['03-17', "Saint Patrick's Day", 0], IRN: ['02-11', 'Revolution Day', 1979],
  IRQ: ['10-03', NAT, 1932], ISL: ['06-17', NAT, 1944], ISR: ['05-14', IND, 1948], ITA: ['06-02', REP, 1946], JAM: ['08-06', IND, 1962], JOR: ['05-25', IND, 1946], JPN: ['02-11', 'National Foundation Day', 0], KAZ: ['12-16', IND, 1991], KEN: ['12-12', 'Jamhuri Day', 1963], KGZ: ['08-31', IND, 1991],
  KHM: ['11-09', IND, 1953], KIR: ['07-12', IND, 1979], KNA: ['09-19', IND, 1983], KOR: ['08-15', 'Liberation Day', 1945], KWT: ['02-25', NAT, 1961], LAO: ['12-02', NAT, 1975], LBN: ['11-22', IND, 1943], LBR: ['07-26', IND, 1847], LBY: ['12-24', IND, 1951], LCA: ['02-22', IND, 1979],
  LIE: ['08-15', NAT, 0], LKA: ['02-04', IND, 1948], LSO: ['10-04', IND, 1966], LTU: ['02-16', 'State Restoration Day', 1918], LUX: ['06-23', NAT, 0], LVA: ['11-18', IND, 1918], MAR: ['07-30', 'Throne Day', 1999], MCO: ['11-19', NAT, 0], MDA: ['08-27', IND, 1991], MDG: ['06-26', IND, 1960],
  MDV: ['07-26', IND, 1965], MEX: ['09-16', IND, 1810], MHL: ['05-01', 'Constitution Day', 1979], MKD: ['09-08', IND, 1991], MLI: ['09-22', IND, 1960], MLT: ['09-21', IND, 1964], MMR: ['01-04', IND, 1948], MNE: ['07-13', 'Statehood Day', 1878], MNG: ['07-11', 'Naadam', 1921], MOZ: ['06-25', IND, 1975],
  MRT: ['11-28', IND, 1960], MUS: ['03-12', NAT, 1968], MWI: ['07-06', IND, 1964], MYS: ['08-31', IND, 1957], NAM: ['03-21', IND, 1990], NER: ['12-18', REP, 1958], NGA: ['10-01', IND, 1960], NIC: ['09-15', IND, 1821], NLD: ['04-27', "King's Day", 0], NOR: ['05-17', 'Constitution Day', 1814],
  NPL: ['09-20', 'Constitution Day', 2015], NRU: ['01-31', IND, 1968], NZL: ['02-06', 'Waitangi Day', 1840], OMN: ['11-20', NAT, 1744], PAK: ['08-14', IND, 1947], PAN: ['11-03', 'Separation Day', 1903], PER: ['07-28', IND, 1821], PHL: ['06-12', IND, 1898], PLW: ['10-01', IND, 1994], PNG: ['09-16', IND, 1975],
  POL: ['11-11', IND, 1918], PRK: ['09-09', 'Foundation Day', 1948], PRT: ['06-10', 'Portugal Day', 0], PRY: ['05-15', IND, 1811], QAT: ['12-18', NAT, 1878], ROU: ['12-01', 'Great Union Day', 1918], RUS: ['06-12', 'Russia Day', 1990], RWA: ['07-04', 'Liberation Day', 1994], SAU: ['09-23', NAT, 1932], SDN: ['01-01', IND, 1956],
  SEN: ['04-04', IND, 1960], SGP: ['08-09', NAT, 1965], SLB: ['07-07', IND, 1978], SLE: ['04-27', IND, 1961], SLV: ['09-15', IND, 1821], SMR: ['09-03', 'Foundation Day', 301], SOM: ['07-01', IND, 1960], SRB: ['02-15', 'Statehood Day', 1804], SSD: ['07-09', IND, 2011], STP: ['07-12', IND, 1975],
  SUR: ['11-25', IND, 1975], SVK: ['09-01', 'Constitution Day', 1992], SVN: ['06-25', 'Statehood Day', 1991], SWE: ['06-06', NAT, 1523], SWZ: ['09-06', IND, 1968], SYC: ['06-29', IND, 1976], SYR: ['04-17', 'Evacuation Day', 1946], TCD: ['08-11', IND, 1960], TGO: ['04-27', IND, 1960], THA: ['12-05', NAT, 1927],
  TJK: ['09-09', IND, 1991], TKM: ['09-27', IND, 1991], TLS: ['05-20', IND, 2002], TON: ['11-04', NAT, 1875], TTO: ['08-31', IND, 1962], TUN: ['03-20', IND, 1956], TUR: ['10-29', REP, 1923], TUV: ['10-01', IND, 1978], TWN: ['10-10', NAT, 1911], TZA: ['12-09', IND, 1961], UGA: ['10-09', IND, 1962],
  UKR: ['08-24', IND, 1991], URY: ['08-25', IND, 1825], USA: ['07-04', IND, 1776], UZB: ['09-01', IND, 1991], VAT: ['02-11', 'Lateran Treaty Day', 1929], VCT: ['10-27', IND, 1979], VEN: ['07-05', IND, 1811], VNM: ['09-02', NAT, 1945], VUT: ['07-30', IND, 1980], WSM: ['06-01', IND, 1962],
  YEM: ['05-22', 'Unity Day', 1990], ZAF: ['04-27', 'Freedom Day', 1994], ZMB: ['10-24', IND, 1964], ZWE: ['04-18', IND, 1980], PSE: ['11-15', IND, 1988], ESH: ['02-27', NAT, 1976], XKX: ['02-17', IND, 2008], CYN: ['11-15', REP, 1983], SOL: ['05-18', IND, 1991],
}
export const NATIONAL_DAY: Record<string, NationalDay> = Object.fromEntries(Object.entries(D).map(([id, [md, name, year]]) => [id, { md, name, year }]))
/** md -> countries. */
export const BY_DAY = Object.entries(D).reduce<Record<string, string[]>>((m, [id, [md]]) => { (m[md] ??= []).push(id); return m }, {})
