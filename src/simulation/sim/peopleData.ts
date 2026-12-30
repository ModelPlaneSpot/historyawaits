/**
 * Data for the people of the living world (sim/people.ts).
 *
 * - BIRTH_YEARS: real officeholders (scripts/data/leaders.json), from public
 *   biographies. Anyone missing gets a plausible generated age.
 * - HEIRS: the designated heir of each reigning monarch, and the name they
 *   would reign under (constitutional order of succession).
 * - SUCCESSORS: who constitutionally steps in for a president who dies in
 *   office, where that is a named person today.
 * - NAME_POOLS: names for generated ministers, officials, party leaders and
 *   heirs, by language/culture, with each country mapped to one.
 *
 * Generated people are never given scandals or crimes in the name of a real
 * person: only fictional (generated) officials can be caught in scandals.
 */

export const BIRTH_YEARS: Record<string, number> = {
  'Donald Trump': 1946, 'Xi Jinping': 1953, 'Li Qiang': 1959, 'Vladimir Putin': 1952, 'Mikhail Mishustin': 1966,
  'Narendra Modi': 1950, 'Droupadi Murmu': 1958, 'Friedrich Merz': 1955, 'Frank-Walter Steinmeier': 1956,
  'Emmanuel Macron': 1977, 'Sébastien Lecornu': 1986, 'Charles III': 1948, 'Andy Burnham': 1970, 'Giorgia Meloni': 1977,
  'Sergio Mattarella': 1941, 'Naruhito': 1960, 'Sanae Takaichi': 1961, 'Mark Carney': 1965, 'Anthony Albanese': 1963,
  'Luiz Inácio Lula da Silva': 1945, 'Javier Milei': 1970, 'Claudia Sheinbaum': 1962, 'Recep Tayyip Erdoğan': 1954,
  'Volodymyr Zelenskyy': 1978, 'Isaac Herzog': 1960, 'Gadi Eisenkot': 1960, 'Mohammed bin Salman': 1985,
  'Salman bin Abdulaziz Al Saud': 1935, 'Mohammed Bin Zayed Al Nahyan': 1961, 'Mohammed bin Rashid Al Maktoum': 1949,
  'Tamim bin Hamad Al Thani': 1980, 'Mohammed bin Abdulrahman Al Thani': 1980, 'Mojtaba Khamenei': 1969, 'Masoud Pezeshkian': 1954,
  'Kim Jong-un': 1984, 'Lee Jae Myung': 1963, 'Lai Ching-te': 1959, 'Cho Jung-tai': 1958, 'Prabowo Subianto': 1951,
  'Bongbong Marcos': 1957, 'Anwar Ibrahim': 1947, 'Ibrahim Iskandar': 1958, 'Lawrence Wong': 1972, 'Tharman Shanmugaratnam': 1957,
  'Shehbaz Sharif': 1951, 'Asif Ali Zardari': 1955, 'Abdel Fattah el-Sisi': 1954, 'Mostafa Madbouly': 1966, 'Abiy Ahmed': 1976,
  'Taye Atske Selassie': 1956, 'William Ruto': 1966, 'Bola Tinubu': 1952, 'Cyril Ramaphosa': 1952, 'Abdelmadjid Tebboune': 1945,
  'Mohammed VI': 1963, 'Abdullah II': 1962, 'Kais Saied': 1958, 'Paul Biya': 1933, 'Yoweri Museveni': 1944, 'Paul Kagame': 1957,
  'Emmerson Mnangagwa': 1942, 'Hakainde Hichilema': 1962, 'Samia Suluhu Hassan': 1960, 'John Mahama': 1958,
  'Alassane Ouattara': 1942, 'Félix Tshisekedi': 1963, 'Denis Sassou-Nguesso': 1943, 'Teodoro Obiang': 1942,
  'Isaias Afwerki': 1946, 'Ismail Omar Guelleh': 1947, 'Alexander Lukashenko': 1954, 'Kassym-Jomart Tokayev': 1953,
  'Shavkat Mirziyoyev': 1957, 'Emomali Rahmon': 1952, 'Ilham Aliyev': 1961, 'Nikol Pashinyan': 1975, 'Aleksandar Vučić': 1970,
  'Péter Magyar': 1981, 'Robert Fico': 1964, 'Peter Pellegrini': 1975, 'Andrej Babiš': 1954, 'Petr Pavel': 1961,
  'Donald Tusk': 1957, 'Karol Nawrocki': 1983, 'Pedro Sánchez': 1972, 'Felipe VI': 1968, 'Luís Montenegro': 1973,
  'António José Seguro': 1962, 'Alexander Van der Bellen': 1944, 'Christian Stocker': 1960, 'Bart De Wever': 1970,
  'Philippe': 1960, 'Willem-Alexander': 1967, 'Rob Jetten': 1987, 'Mette Frederiksen': 1977, 'Frederik X': 1968,
  'Ulf Kristersson': 1963, 'Carl XVI Gustaf': 1946, 'Jonas Gahr Støre': 1960, 'Haakon VIII': 1973, 'Alexander Stubb': 1968,
  'Petteri Orpo': 1969, 'Kyriakos Mitsotakis': 1968, 'Konstantinos Tasoulas': 1959, 'Andrej Plenković': 1970,
  'Zoran Milanović': 1966, 'Gitanas Nausėda': 1964, 'Maia Sandu': 1972, 'Nicușor Dan': 1969, 'Nicos Christodoulides': 1973,
  'Hun Manet': 1977, 'Norodom Sihamoni': 1953, 'Maha Vajiralongkorn': 1952, 'Anutin Charnvirakul': 1966, 'Tô Lâm': 1957,
  'Min Aung Hlaing': 1956, 'Nayib Bukele': 1981, 'Daniel Noboa': 1987, 'José Antonio Kast': 1966, 'Keiko Fujimori': 1975,
  'Bernardo Arévalo de León': 1958, 'Luis Abinader': 1967, 'José Raúl Mulino': 1959, 'Yamandú Orsi': 1967,
  'Miguel Díaz-Canel': 1960, 'Manuel Marrero Cruz': 1963, 'Delcy Rodríguez': 1969, 'Daniel Ortega & Rosario Murillo': 1945,
  'Christopher Luxon': 1970, 'James Marape': 1971, 'Sitiveni Rabuka': 1948, 'Hassanal Bolkiah': 1946,
  'Haitham bin Tarik Al Said': 1955, 'Hamad bin Isa Al Khalifa': 1950, 'Salman bin Hamad Al Khalifa': 1969,
  'Mishal Al-Ahmad Al-Jaber Al-Sabah': 1940, 'Ahmed al-Sharaa': 1982, 'Joseph Aoun': 1964, 'Nawaf Salam': 1953,
  'Mahmoud Abbas': 1935, 'Mohammad Mustafa': 1954, 'Mahamat Déby': 1984, 'Ibrahim Traoré': 1988, 'Assimi Goïta': 1983,
  'Abdourahamane Tiani': 1964, 'Mamadi Doumbouya': 1980, 'Brice Clotaire Oligui Nguema': 1975, 'Abdel Fattah al-Burhan': 1960,
  'Salva Kiir Mayardit': 1951, 'Hassan Sheikh Mohamud': 1955, 'Mohamed Ould Ghazouani': 1956, 'Bassirou Diomaye Faye': 1980,
  'Julius Maada Bio': 1964, 'Joseph Boakai': 1944, 'Adama Barrow': 1965, 'João Lourenço': 1954, 'Daniel Chapo': 1977,
  'Duma Boko': 1969, 'Netumbo Nandi-Ndaitwah': 1952, 'Peter Mutharika': 1940, 'Mswati III': 1968, 'Letsie III': 1963,
  'Faustin-Archange Touadéra': 1957, 'Évariste Ndayishimiye': 1968, 'Azali Assoumani': 1959, 'Mohamed Muizzu': 1978,
  'Tshering Tobgay': 1965, 'Jigme Khesar Namgyel Wangchuck': 1980, 'Anura Kurankan Dissanayake': 1968, 'Harini Amarasuriya': 1970,
  'Ram Chandra Poudel': 1944, 'Balendra Shah': 1990, 'Khurelsukh Ukhnaa': 1968, 'Sadyr Japarov': 1968,
  'Serdar Berdimuhamedow': 1981, 'Tupou VI': 1959, 'Hans-Adam II': 1945, 'Albert II': 1958, 'Guillaume V': 1981,
  'Leo XIV': 1955, 'Irfaan Ali': 1980, 'Mia Mottley': 1965, 'Andrew Holness': 1972, 'Kamla Persad-Bissessar': 1952,
  'Halla Tómasdóttir': 1968, 'Kristrún Mjöll Frostadóttir': 1988, 'Catherine Connolly': 1957, 'Micheál Martin': 1960,
  'Albin Kurti': 1975, 'Edi Rama': 1964, 'Bajram Begaj': 1967, 'Mikheil Kavelashvili': 1971, 'Irakli Kobakhidze': 1978,
  'Iliana Iotova': 1964, 'Rumen Radev': 1963, 'Abd al-Hamid Al-Dabiba': 1959, 'Mohamed al-Menfi': 1976,
  'José Ramos-Horta': 1949, 'Xanana Gusmão': 1946, 'Edgars Rinkēvičs': 1973, 'Kristen Michal': 1975, 'Alar Karis': 1958,
  'Nataša Pirc Musar': 1968, 'Janez Janša': 1958, 'Gordana Siljanovska-Davkova': 1953, 'Hristijan Mickoski': 1977,
  'Jakov Milatović': 1986, 'Milojko Spajić': 1987, 'Robert Abela': 1977, 'Myriam Spiteri Debono': 1952, 'Luc Frieden': 1963,
  'Guy Parmelin': 1959, 'Xavier Espot Zamora': 1979, 'Rodrigo Paz': 1967, 'Nasry Asfura': 1958, 'Laura Fernández': 1986,
  'Romuald Wadagni': 1976, 'Faure Essozimna Gnassingbé': 1966, 'Michael Randrianirina': 1974, 'Navin Ramgoolam': 1947,
  'Hilda Heine': 1951, 'Surangel Whipps Jr.': 1968, 'David Adeang': 1969, 'Feleti Teo': 1962, 'Taneti Maamau': 1960,
  'Gaston Browne': 1967, 'Philip "Brave" Davis': 1951, 'Johnny Briceño': 1960, 'Dickon Mitchell': 1978, 'Terrance Drew': 1976,
  'Philip J. Pierre': 1954, 'Roosevelt Skerrit': 1972, 'Godwin Friday': 1959, 'Jennifer Geerlings-Simons': 1953,
  'Tufan Erhürman': 1970, 'Patrick Herminie': 1962, 'Pedro Alliana': 1983, 'Abdirahman Mohamed Abdullahi': 1955,
  'Brahim Ghali': 1949, 'Sam Matekane': 1958, 'Moctar Ould Djay': 1975, 'Shaya al-Zindani': 1954, 'Rashad al-Alimi': 1954,
  'Vahagn Khachatryan': 1959, 'Wesley Simina': 1961, 'Ünal Üstel': 1964, 'Jafar Hassan': 1968,
}

/** Heir to each reigning monarch: who they are and the name they would reign under. */
export const HEIRS: Record<string, { name: string; regnal: string; born: number; female?: boolean }> = {
  'William V': { name: 'Prince George of Wales', regnal: 'George VII', born: 2013 },
  'Charles III': { name: 'William, Prince of Wales', regnal: 'William V', born: 1982 },
  'Naruhito': { name: 'Crown Prince Fumihito', regnal: 'Fumihito', born: 1965 },
  'Philippe': { name: 'Princess Elisabeth, Duchess of Brabant', regnal: 'Elisabeth', born: 2001, female: true },
  'Felipe VI': { name: 'Leonor, Princess of Asturias', regnal: 'Leonor', born: 2005, female: true },
  'Willem-Alexander': { name: 'Catharina-Amalia, Princess of Orange', regnal: 'Amalia', born: 2003, female: true },
  'Carl XVI Gustaf': { name: 'Crown Princess Victoria', regnal: 'Victoria', born: 1977, female: true },
  'Frederik X': { name: 'Crown Prince Christian', regnal: 'Christian XI', born: 2005 },
  'Haakon VIII': { name: 'Princess Ingrid Alexandra', regnal: 'Ingrid Alexandra', born: 2004, female: true },
  'Hans-Adam II': { name: 'Hereditary Prince Alois', regnal: 'Alois', born: 1968 },
  'Albert II': { name: 'Hereditary Prince Jacques', regnal: 'Jacques I', born: 2014 },
  'Guillaume V': { name: 'Prince Charles of Luxembourg', regnal: 'Charles', born: 2020 },
  'Maha Vajiralongkorn': { name: 'Prince Dipangkorn Rasmijoti', regnal: 'Dipangkorn', born: 2005 },
  'Mohammed VI': { name: 'Crown Prince Moulay Hassan', regnal: 'Hassan III', born: 2003 },
  'Abdullah II': { name: 'Crown Prince Hussein', regnal: 'Hussein II', born: 1994 },
  'Hassanal Bolkiah': { name: 'Crown Prince Al-Muhtadee Billah', regnal: 'Al-Muhtadee Billah', born: 1974 },
  'Salman bin Abdulaziz Al Saud': { name: 'Mohammed bin Salman', regnal: 'Mohammed bin Salman Al Saud', born: 1985 },
  'Tamim bin Hamad Al Thani': { name: 'Sheikh Abdullah bin Hamad Al Thani', regnal: 'Abdullah bin Hamad Al Thani', born: 1988 },
  'Hamad bin Isa Al Khalifa': { name: 'Salman bin Hamad Al Khalifa', regnal: 'Salman bin Hamad Al Khalifa', born: 1969 },
  'Mishal Al-Ahmad Al-Jaber Al-Sabah': { name: 'Sabah Al-Khalid Al-Sabah', regnal: 'Sabah Al-Khalid Al-Sabah', born: 1953 },
  'Haitham bin Tarik Al Said': { name: 'Theyazin bin Haitham', regnal: 'Theyazin bin Haitham Al Said', born: 1990 },
  'Mohammed Bin Zayed Al Nahyan': { name: 'Khaled bin Mohamed Al Nahyan', regnal: 'Khaled bin Mohamed Al Nahyan', born: 1982 },
  'Letsie III': { name: 'Prince Lerotholi Seeiso', regnal: 'Lerotholi', born: 2007 },
  'Tupou VI': { name: "Crown Prince Tupouto'a 'Ulukalala", regnal: 'Tupou VII', born: 1985 },
  'Jigme Khesar Namgyel Wangchuck': { name: 'Prince Jigme Namgyel Wangchuck', regnal: 'Jigme Namgyel Wangchuck', born: 2016 },
  'Ibrahim Iskandar': { name: 'Sultan Nazrin Shah', regnal: 'Nazrin Shah', born: 1956 },
}

/** Named constitutional successors of presidents who hold power. */
export const SUCCESSORS: Record<string, { name: string; title: string; born: number }> = {
  USA: { name: 'JD Vance', title: 'Vice President of the United States', born: 1984 },
}

export type NamePool = { m: string[]; f: string[]; s: string[] }

export const NAME_POOLS: Record<string, NamePool> = {
  anglo: { m: ['James', 'Michael', 'Robert', 'David', 'Daniel', 'Thomas', 'Andrew', 'Mark', 'Richard', 'Paul', 'Simon', 'Peter'], f: ['Sarah', 'Emma', 'Catherine', 'Rachel', 'Helen', 'Laura', 'Jennifer', 'Claire'], s: ['Smith', 'Johnson', 'Walker', 'Harris', 'Clarke', 'Bennett', 'Hughes', 'Morgan', 'Reid', 'Turner', 'Collins', 'Foster', 'Hayes', 'Murray', 'Brooks', 'Campbell'] },
  hispanic: { m: ['José', 'Carlos', 'Luis', 'Javier', 'Miguel', 'Alejandro', 'Fernando', 'Ricardo', 'Diego', 'Andrés', 'Raúl', 'Sergio'], f: ['María', 'Carmen', 'Lucía', 'Isabel', 'Ana', 'Gabriela', 'Patricia', 'Verónica'], s: ['García', 'Martínez', 'López', 'Hernández', 'Gómez', 'Díaz', 'Ramírez', 'Torres', 'Vargas', 'Castillo', 'Morales', 'Ortega', 'Rojas', 'Navarro', 'Romero', 'Herrera'] },
  lusophone: { m: ['João', 'Pedro', 'António', 'Paulo', 'Marcos', 'Rui', 'Fernando', 'Ricardo', 'Eduardo', 'Tiago'], f: ['Ana', 'Mariana', 'Beatriz', 'Fernanda', 'Luísa', 'Helena', 'Cláudia'], s: ['Silva', 'Santos', 'Oliveira', 'Pereira', 'Costa', 'Rodrigues', 'Almeida', 'Carvalho', 'Ferreira', 'Sousa', 'Lima', 'Ribeiro', 'Martins', 'Barbosa'] },
  french: { m: ['Jean', 'Pierre', 'François', 'Nicolas', 'Laurent', 'Olivier', 'Julien', 'Philippe', 'Antoine', 'Thierry', 'Mathieu'], f: ['Marie', 'Sophie', 'Claire', 'Isabelle', 'Nathalie', 'Camille', 'Élise', 'Valérie'], s: ['Martin', 'Bernard', 'Dubois', 'Laurent', 'Lefebvre', 'Moreau', 'Girard', 'Fontaine', 'Rousseau', 'Mercier', 'Lambert', 'Faure', 'Garnier', 'Chevalier'] },
  francophone_africa: { m: ['Moussa', 'Ibrahim', 'Amadou', 'Jean-Pierre', 'Boubacar', 'Didier', 'Ousmane', 'Serge', 'Mamadou', 'Patrice', 'Abdoulaye'], f: ['Aminata', 'Fatoumata', 'Mariam', 'Clarisse', 'Aïssata', 'Béatrice', 'Rokia'], s: ['Traoré', 'Diallo', 'Koné', 'Ouédraogo', 'Camara', 'Sow', 'Kaboré', 'Ndiaye', 'Mbeki', 'Kouassi', 'Touré', 'Sylla', 'Bamba', 'Mabiala', 'Nzeyimana', 'Kalala'] },
  german: { m: ['Thomas', 'Michael', 'Stefan', 'Andreas', 'Markus', 'Christian', 'Matthias', 'Jens', 'Florian', 'Lukas', 'Martin'], f: ['Anna', 'Katharina', 'Julia', 'Sabine', 'Petra', 'Claudia', 'Lena', 'Ursula'], s: ['Müller', 'Schmidt', 'Schneider', 'Fischer', 'Weber', 'Wagner', 'Becker', 'Hoffmann', 'Schulz', 'Koch', 'Richter', 'Wolf', 'Neumann', 'Braun', 'Krüger', 'Hartmann'] },
  dutch: { m: ['Jan', 'Pieter', 'Willem', 'Joost', 'Sander', 'Bas', 'Ruben', 'Maarten', 'Thijs'], f: ['Anouk', 'Sanne', 'Femke', 'Ingrid', 'Marieke', 'Lotte'], s: ['de Vries', 'Jansen', 'Bakker', 'Visser', 'Smit', 'Meijer', 'de Boer', 'Mulder', 'Bos', 'Vos', 'Peters', 'Hendriks'] },
  italian: { m: ['Marco', 'Giuseppe', 'Luca', 'Francesco', 'Alessandro', 'Matteo', 'Andrea', 'Paolo', 'Stefano', 'Roberto'], f: ['Giulia', 'Francesca', 'Chiara', 'Elena', 'Valentina', 'Laura', 'Silvia'], s: ['Rossi', 'Russo', 'Ferrari', 'Esposito', 'Bianchi', 'Romano', 'Colombo', 'Ricci', 'Marino', 'Greco', 'Bruno', 'Gallo', 'Conti', 'Costa'] },
  nordic: { m: ['Lars', 'Anders', 'Erik', 'Magnus', 'Johan', 'Henrik', 'Mikael', 'Jonas', 'Mats', 'Pekka', 'Jukka'], f: ['Ingrid', 'Karin', 'Anna', 'Sofia', 'Maja', 'Linnea', 'Elina', 'Hanna'], s: ['Andersson', 'Johansson', 'Nielsen', 'Hansen', 'Larsen', 'Lindqvist', 'Berg', 'Halvorsen', 'Virtanen', 'Korhonen', 'Eriksson', 'Holm', 'Dahl', 'Sigurðsson'] },
  russian: { m: ['Sergei', 'Alexei', 'Dmitry', 'Andrei', 'Igor', 'Nikolai', 'Pavel', 'Mikhail', 'Oleg', 'Yuri', 'Viktor'], f: ['Elena', 'Olga', 'Tatiana', 'Natalia', 'Irina', 'Svetlana', 'Anastasia'], s: ['Ivanov', 'Petrov', 'Sokolov', 'Volkov', 'Kuznetsov', 'Morozov', 'Novikov', 'Lebedev', 'Kozlov', 'Orlov', 'Belov', 'Zaitsev', 'Pavlov', 'Semenov'] },
  ukrainian: { m: ['Oleksandr', 'Andriy', 'Taras', 'Mykola', 'Serhiy', 'Yuriy', 'Dmytro', 'Bohdan', 'Vasyl'], f: ['Olena', 'Iryna', 'Oksana', 'Yulia', 'Nataliya', 'Halyna'], s: ['Shevchenko', 'Kovalenko', 'Bondarenko', 'Tkachenko', 'Kravchenko', 'Melnyk', 'Boyko', 'Moroz', 'Lysenko', 'Marchenko', 'Hrytsenko'] },
  west_slavic: { m: ['Piotr', 'Tomasz', 'Krzysztof', 'Jakub', 'Marek', 'Pavel', 'Jan', 'Martin', 'Ondřej', 'Michal'], f: ['Anna', 'Katarzyna', 'Magdalena', 'Agnieszka', 'Zuzana', 'Petra', 'Lucie'], s: ['Nowak', 'Kowalski', 'Wiśniewski', 'Wójcik', 'Kamiński', 'Lewandowski', 'Dvořák', 'Novotný', 'Horváth', 'Svoboda', 'Kováč', 'Zieliński'] },
  south_slavic: { m: ['Milan', 'Nikola', 'Dragan', 'Goran', 'Marko', 'Ivan', 'Zoran', 'Stefan', 'Dimitar', 'Aleksandar'], f: ['Ana', 'Jelena', 'Maja', 'Ivana', 'Milica', 'Snežana', 'Elena'], s: ['Petrović', 'Jovanović', 'Nikolić', 'Marković', 'Horvat', 'Kovačević', 'Babić', 'Popović', 'Dimitrov', 'Georgiev', 'Novak', 'Ilić', 'Stojanovski'] },
  baltic: { m: ['Andris', 'Jānis', 'Mindaugas', 'Tomas', 'Kaspars', 'Martin', 'Rasmus', 'Linas'], f: ['Inga', 'Laura', 'Kristina', 'Liis', 'Ieva', 'Rūta'], s: ['Bērziņš', 'Kalniņš', 'Ozoliņš', 'Kazlauskas', 'Petrauskas', 'Jankauskas', 'Tamm', 'Saar', 'Kask', 'Mägi'] },
  hungarian: { m: ['László', 'István', 'Zoltán', 'Gábor', 'Péter', 'Attila', 'Balázs', 'Tamás'], f: ['Katalin', 'Eszter', 'Zsuzsanna', 'Anikó', 'Judit', 'Réka'], s: ['Nagy', 'Kovács', 'Tóth', 'Szabó', 'Horváth', 'Varga', 'Kiss', 'Molnár', 'Németh', 'Farkas'] },
  romanian: { m: ['Andrei', 'Mihai', 'Ion', 'Alexandru', 'Bogdan', 'Cristian', 'Vlad', 'Ștefan', 'Igor'], f: ['Ioana', 'Elena', 'Andreea', 'Mihaela', 'Natalia', 'Cristina'], s: ['Popescu', 'Ionescu', 'Popa', 'Dumitru', 'Stan', 'Stoica', 'Munteanu', 'Rusu', 'Ciobanu', 'Lungu', 'Moraru'] },
  greek: { m: ['Georgios', 'Dimitrios', 'Konstantinos', 'Nikolaos', 'Andreas', 'Christos', 'Panagiotis', 'Ioannis'], f: ['Maria', 'Eleni', 'Katerina', 'Sofia', 'Dimitra', 'Anna'], s: ['Papadopoulos', 'Georgiou', 'Nikolaidis', 'Christodoulou', 'Papageorgiou', 'Konstantinou', 'Vlachos', 'Ioannou', 'Antoniou', 'Pappas'] },
  turkish: { m: ['Mehmet', 'Mustafa', 'Ahmet', 'Ali', 'Hüseyin', 'Emre', 'Murat', 'Kemal', 'Elchin', 'Rashad'], f: ['Ayşe', 'Fatma', 'Zeynep', 'Elif', 'Leyla', 'Aynur'], s: ['Yılmaz', 'Kaya', 'Demir', 'Şahin', 'Çelik', 'Yıldız', 'Aydın', 'Öztürk', 'Arslan', 'Doğan', 'Aliyev', 'Mammadov', 'Hasanov'] },
  central_asian: { m: ['Nurlan', 'Askar', 'Bakhtiyor', 'Rustam', 'Daniyar', 'Timur', 'Azamat', 'Dilshod', 'Bekzod'], f: ['Aigerim', 'Dilnoza', 'Gulnara', 'Madina', 'Saule', 'Zarina'], s: ['Nazarbayev', 'Abdullayev', 'Karimov', 'Tokhtarov', 'Rakhimov', 'Saidov', 'Nurmagambetov', 'Usmonov', 'Ismoilov', 'Atambayev'] },
  mongolian: { m: ['Batbayar', 'Ganbold', 'Enkhbold', 'Tsogt', 'Bat-Erdene', 'Munkh'], f: ['Oyunchimeg', 'Sarnai', 'Enkhjargal', 'Bolormaa'], s: ['Batjargal', 'Dorj', 'Sukhbaatar', 'Ganbaatar', 'Tsedev', 'Purev'] },
  caucasus: { m: ['Davit', 'Giorgi', 'Levan', 'Armen', 'Tigran', 'Aram', 'Zurab', 'Hayk'], f: ['Nino', 'Tamar', 'Anahit', 'Lusine', 'Mariam', 'Ketevan'], s: ['Beridze', 'Kapanadze', 'Gelashvili', 'Melikishvili', 'Hakobyan', 'Grigoryan', 'Sargsyan', 'Petrosyan', 'Avetisyan', 'Lomidze'] },
  arabic: { m: ['Mohammed', 'Ahmed', 'Khalid', 'Omar', 'Youssef', 'Hassan', 'Abdullah', 'Faisal', 'Tariq', 'Karim', 'Sami', 'Nabil'], f: ['Fatima', 'Layla', 'Noura', 'Rania', 'Hala', 'Mariam', 'Salma', 'Amal'], s: ['Al-Hashimi', 'Al-Masri', 'Haddad', 'Al-Khatib', 'Mansour', 'Al-Otaibi', 'Nasser', 'Saleh', 'Al-Amin', 'Khoury', 'Al-Tamimi', 'Barakat', 'Al-Sayed', 'Hamdan', 'Benali', 'Bouazizi'] },
  persian: { m: ['Ali', 'Mohammad', 'Hossein', 'Reza', 'Mehdi', 'Abbas', 'Hamid', 'Ahmad', 'Abdul', 'Gul'], f: ['Zahra', 'Maryam', 'Fatemeh', 'Shirin', 'Nasrin', 'Roya'], s: ['Hosseini', 'Rezaei', 'Mohammadi', 'Karimi', 'Moradi', 'Jafari', 'Rahimi', 'Sadeghi', 'Ahmadzai', 'Karzai', 'Haqqani', 'Mansouri'] },
  hebrew: { m: ['Yossi', 'Avi', 'David', 'Moshe', 'Eitan', 'Yair', 'Gilad', 'Amir', 'Ron', 'Noam', 'Itai', 'Uri'], f: ['Michal', 'Noa', 'Tamar', 'Yael', 'Orly', 'Shira', 'Dana', 'Hila'], s: ['Cohen', 'Levi', 'Mizrahi', 'Peretz', 'Biton', 'Friedman', 'Shapira', 'Avraham', 'Katz', 'Golan', 'Ben-David', 'Azoulay', 'Dahan', 'Ben-Ami'] },
  indian: { m: ['Rajesh', 'Amit', 'Suresh', 'Arun', 'Vikram', 'Sanjay', 'Anil', 'Rahul', 'Prakash', 'Ravi', 'Deepak', 'Arjun'], f: ['Priya', 'Sunita', 'Anjali', 'Kavita', 'Meera', 'Lakshmi', 'Nirmala', 'Pooja'], s: ['Sharma', 'Patel', 'Singh', 'Kumar', 'Gupta', 'Reddy', 'Iyer', 'Nair', 'Rao', 'Joshi', 'Verma', 'Mehta', 'Chatterjee', 'Pillai', 'Desai', 'Thapa'] },
  south_asian_muslim: { m: ['Muhammad', 'Imran', 'Faisal', 'Asif', 'Tariq', 'Kamal', 'Shafiq', 'Rashid', 'Nadeem', 'Zahid'], f: ['Ayesha', 'Fatima', 'Sadia', 'Nusrat', 'Rubina', 'Farzana'], s: ['Khan', 'Ahmed', 'Hussain', 'Chaudhry', 'Malik', 'Qureshi', 'Rahman', 'Islam', 'Hossain', 'Siddiqui', 'Butt', 'Mirza'] },
  sinhala: { m: ['Nimal', 'Sunil', 'Ranil', 'Mahinda', 'Kumara', 'Dinesh', 'Ruwan'], f: ['Chandrika', 'Dilani', 'Nirosha', 'Sanduni'], s: ['Perera', 'Fernando', 'Silva', 'Jayasuriya', 'Bandara', 'Gunawardena', 'Herath', 'Dissanayaka'] },
  chinese: { m: ['Wei', 'Jun', 'Ming', 'Hao', 'Jian', 'Lei', 'Bo', 'Qiang', 'Yong', 'Tao', 'Zhiwei', 'Guoqiang'], f: ['Li', 'Fang', 'Mei', 'Xiu', 'Yan', 'Hui', 'Ying', 'Lan'], s: ['Wang', 'Zhang', 'Liu', 'Chen', 'Yang', 'Huang', 'Zhao', 'Wu', 'Zhou', 'Xu', 'Sun', 'Ma', 'Hu', 'Guo', 'Lin', 'Gao'] },
  japanese: { m: ['Hiroshi', 'Takeshi', 'Kenji', 'Yoshihiko', 'Taro', 'Ichiro', 'Shinjiro', 'Masahiro', 'Katsunobu', 'Daisuke'], f: ['Yoko', 'Keiko', 'Yuko', 'Akiko', 'Haruka', 'Seiko'], s: ['Sato', 'Suzuki', 'Takahashi', 'Tanaka', 'Watanabe', 'Ito', 'Yamamoto', 'Nakamura', 'Kobayashi', 'Kato', 'Yoshida', 'Yamada', 'Matsumoto', 'Inoue'] },
  korean: { m: ['Min-jun', 'Ji-ho', 'Seung-hoon', 'Dong-hyun', 'Jae-won', 'Sung-min', 'Young-ho', 'Kyung-soo', 'Chol', 'Myong-guk'], f: ['Ji-yeon', 'Soo-jin', 'Hye-jin', 'Eun-ji', 'Mi-kyung', 'Song-hui'], s: ['Kim', 'Lee', 'Park', 'Choi', 'Jung', 'Kang', 'Cho', 'Yoon', 'Jang', 'Lim', 'Han', 'Ri', 'Pak'] },
  vietnamese: { m: ['Minh', 'Hùng', 'Tuấn', 'Dũng', 'Quang', 'Thắng', 'Phúc', 'Long'], f: ['Lan', 'Hương', 'Mai', 'Thảo', 'Ngọc', 'Hà'], s: ['Nguyễn', 'Trần', 'Lê', 'Phạm', 'Hoàng', 'Phan', 'Vũ', 'Đặng', 'Bùi', 'Đỗ', 'Võ'] },
  thai: { m: ['Somchai', 'Prayut', 'Anan', 'Chatchai', 'Surasak', 'Kittisak', 'Thanakorn', 'Somsak', 'Bounleuth', 'Sokha', 'Vanna'], f: ['Suda', 'Ratana', 'Nittaya', 'Malee', 'Kanya', 'Sopheap'], s: ['Srisuk', 'Chaiyaporn', 'Wongsawat', 'Rattanakul', 'Thongchai', 'Suwan', 'Sok', 'Chea', 'Sisavath', 'Phomvihane', 'Keomany'] },
  burmese: { m: ['Aung', 'Kyaw', 'Thein', 'Myint', 'Zaw', 'Htun', 'Soe'], f: ['Khin', 'Thida', 'May', 'Su', 'Nwe'], s: ['Win', 'Oo', 'Naing', 'Lwin', 'Tun', 'Htet', 'Aye', 'Shwe', 'Myat'] },
  malay_indonesian: { m: ['Ahmad', 'Budi', 'Agus', 'Hendra', 'Rizal', 'Faizal', 'Hafiz', 'Joko', 'Bambang', 'Azman'], f: ['Siti', 'Dewi', 'Nurul', 'Sri', 'Aisyah', 'Rina', 'Fauziah'], s: ['Santoso', 'Wijaya', 'Hidayat', 'Saputra', 'Kusuma', 'Pratama', 'Abdullah', 'Rahman', 'Ismail', 'Hassan', 'Yusof', 'Harahap'] },
  filipino: { m: ['Jose', 'Juan', 'Antonio', 'Ramon', 'Manuel', 'Rodrigo', 'Eduardo', 'Ferdinand'], f: ['Maria', 'Corazon', 'Leni', 'Grace', 'Risa', 'Liza'], s: ['Santos', 'Reyes', 'Cruz', 'Bautista', 'Ocampo', 'Garcia', 'Mendoza', 'Villanueva', 'Aquino', 'Dela Cruz', 'Ramos', 'Castro'] },
  east_african: { m: ['John', 'Joseph', 'Peter', 'Samuel', 'Daniel', 'Abebe', 'Tesfaye', 'Musa', 'Emmanuel', 'Moses', 'Gabriel'], f: ['Grace', 'Mary', 'Esther', 'Agnes', 'Tigist', 'Zawadi', 'Amina', 'Rose'], s: ['Kamau', 'Otieno', 'Mwangi', 'Wanjiru', 'Kiprop', 'Mutua', 'Okello', 'Mugisha', 'Haile', 'Bekele', 'Tesfaye', 'Mwakyusa', 'Banda', 'Phiri', 'Deng', 'Garang'] },
  west_african: { m: ['Chukwuemeka', 'Oluwaseun', 'Kwame', 'Kofi', 'Ibrahim', 'Abubakar', 'Emeka', 'Tunde', 'Yaw', 'Sorie', 'Musa'], f: ['Ngozi', 'Amina', 'Folake', 'Abena', 'Akosua', 'Hauwa', 'Fatmata', 'Chiamaka'], s: ['Okafor', 'Adeyemi', 'Mensah', 'Boateng', 'Bello', 'Abubakar', 'Okonkwo', 'Owusu', 'Kamara', 'Sesay', 'Danjuma', 'Adebayo', 'Asante', 'Johnson', 'Jallow'] },
  southern_african: { m: ['Thabo', 'Sipho', 'Tendai', 'Themba', 'Mpho', 'Kagiso', 'Tafadzwa', 'Bongani', 'Hage'], f: ['Nomvula', 'Thandiwe', 'Lindiwe', 'Naledi', 'Chipo', 'Nandi', 'Ndapewa'], s: ['Dlamini', 'Nkosi', 'Ndlovu', 'Mokoena', 'Moyo', 'Mahlangu', 'Khumalo', 'Sithole', 'Chiwenga', 'Masire', 'Shikongo', 'Molefe'] },
  pacific: { m: ['Josaia', 'Peter', 'Ratu', 'Sione', 'Taniela', 'Manasseh', 'Fiame', 'Kausea'], f: ['Mere', 'Losana', 'Salote', 'Litia', 'Ana'], s: ['Waqa', 'Tuilaepa', 'Sogavare', 'Natano', 'Tonga', 'Vaipulu', 'Namaliu', 'Temaki', 'Kabua', 'Tuiloma'] },
  albanian: { m: ['Arben', 'Ilir', 'Besnik', 'Fatmir', 'Gëzim', 'Driton', 'Agron', 'Blerim'], f: ['Elira', 'Albana', 'Vjosa', 'Mimoza', 'Teuta', 'Arta'], s: ['Hoxha', 'Berisha', 'Krasniqi', 'Gashi', 'Shala', 'Kelmendi', 'Leka', 'Dervishi', 'Basha', 'Morina'] },
  somali: { m: ['Abdi', 'Mohamed', 'Hassan', 'Ahmed', 'Abdirahman', 'Omar', 'Yusuf'], f: ['Fadumo', 'Hodan', 'Asha', 'Hibo', 'Maryan'], s: ['Abdullahi', 'Farah', 'Warsame', 'Hussein', 'Jama', 'Ali', 'Osman', 'Egal', 'Duale'] },
  malagasy: { m: ['Andry', 'Hery', 'Rivo', 'Tiana', 'Fidy', 'Nirina'], f: ['Lalao', 'Voahangy', 'Hanitra', 'Rindra'], s: ['Rakotomalala', 'Randriamampionona', 'Rasolofo', 'Andrianarivo', 'Razafindrabe', 'Rakotondrabe'] },
  caribbean: { m: ['Kenneth', 'Wayne', 'Dwayne', 'Marlon', 'Terrence', 'Keith', 'Ralph'], f: ['Shirley', 'Marcia', 'Camille', 'Simone', 'Janelle'], s: ['Charles', 'Joseph', 'Baptiste', 'Williams', 'Thomas', 'Edwards', 'James', 'Francis', 'Alexander', 'Henry'] },
}

/** Each country's name pool (anything unlisted uses its region's default). */
const POOL_OF: Record<string, string> = {}
const assign = (pool: string, ids: string) => ids.split(' ').forEach((id) => (POOL_OF[id] = pool))
assign('anglo', 'USA GBR CAN AUS NZL IRL')
assign('caribbean', 'JAM BHS BRB ATG BLZ GRD KNA LCA VCT TTO GUY DMA HTI')
assign('hispanic', 'ESP MEX ARG CHL COL PER VEN ECU BOL PRY URY CUB DOM GTM HND SLV NIC CRI PAN GNQ AND')
assign('lusophone', 'BRA PRT AGO MOZ CPV GNB STP TLS')
assign('french', 'FRA BEL MCO LUX')
assign('francophone_africa', 'SEN CIV MLI BFA NER GIN TGO BEN CMR GAB COG COD CAF TCD COM DJI BDI RWA')
assign('german', 'DEU AUT LIE CHE')
assign('dutch', 'NLD SUR')
assign('italian', 'ITA SMR VAT MLT')
assign('nordic', 'SWE NOR DNK ISL FIN')
assign('russian', 'RUS BLR')
assign('ukrainian', 'UKR')
assign('west_slavic', 'POL CZE SVK')
assign('south_slavic', 'SRB HRV BIH MNE MKD SVN BGR')
assign('baltic', 'LTU LVA EST')
assign('hungarian', 'HUN')
assign('romanian', 'ROU MDA')
assign('greek', 'GRC CYP')
assign('turkish', 'TUR CYN AZE')
assign('central_asian', 'KAZ UZB KGZ TJK TKM')
assign('mongolian', 'MNG')
assign('caucasus', 'ARM GEO')
assign('arabic', 'SAU ARE QAT KWT BHR OMN YEM IRQ SYR JOR LBN PSE GAZ EGY LBY TUN DZA MAR ESH SDN MRT')
assign('persian', 'IRN AFG')
assign('hebrew', 'ISR')
assign('indian', 'IND NPL BTN MUS FJI')
assign('south_asian_muslim', 'PAK BGD MDV')
assign('sinhala', 'LKA')
assign('chinese', 'CHN TWN SGP')
assign('japanese', 'JPN')
assign('korean', 'KOR PRK')
assign('vietnamese', 'VNM')
assign('thai', 'THA LAO KHM')
assign('burmese', 'MMR')
assign('malay_indonesian', 'IDN MYS BRN')
assign('filipino', 'PHL')
assign('east_african', 'KEN TZA UGA ETH ERI SSD MWI ZMB')
assign('west_african', 'NGA GHA SLE GMB LBR')
assign('southern_african', 'ZAF ZWE BWA NAM LSO SWZ')
assign('pacific', 'PNG SLB VUT WSM TON KIR TUV NRU FSM MHL PLW')
assign('albanian', 'ALB XKX')
assign('somali', 'SOM SOL')
assign('malagasy', 'MDG')
assign('francophone_africa', 'SYC')

export function poolFor(countryId: string): NamePool {
  return NAME_POOLS[POOL_OF[countryId] ?? POOL_OF[countryId.split('-')[0]] ?? 'anglo']
}

/** Generic titles for each cabinet post, used with the country's name. */
export const PORTFOLIO_TITLES: Record<string, string> = {
  finance: 'Minister of Finance',
  foreign: 'Minister of Foreign Affairs',
  defense: 'Minister of Defence',
  interior: 'Minister of the Interior',
  economy: 'Minister of the Economy',
  health: 'Minister of Health',
  education: 'Minister of Education',
  energy: 'Minister of Energy',
  infrastructure: 'Minister of Transport and Infrastructure',
  justice: 'Minister of Justice',
  science: 'Minister of Science and Technology',
}

/** Country-specific titles where the usual name is well known. */
export const PORTFOLIO_TITLE_OVERRIDES: Record<string, Partial<Record<string, string>>> = {
  USA: { finance: 'Secretary of the Treasury', foreign: 'Secretary of State', defense: 'Secretary of Defense', interior: 'Secretary of Homeland Security', economy: 'Secretary of Commerce', health: 'Secretary of Health and Human Services', education: 'Secretary of Education', energy: 'Secretary of Energy', infrastructure: 'Secretary of Transportation', justice: 'Attorney General', science: 'Director of the Office of Science and Technology Policy' },
  GBR: { finance: 'Chancellor of the Exchequer', foreign: 'Foreign Secretary', defense: 'Defence Secretary', interior: 'Home Secretary', economy: 'Business Secretary', health: 'Health Secretary', education: 'Education Secretary', energy: 'Energy Secretary', infrastructure: 'Transport Secretary', justice: 'Justice Secretary', science: 'Science Secretary' },
}

export const PERSONALITIES = ['pragmatic', 'ideological', 'cautious', 'combative', 'charismatic', 'technocratic', 'populist', 'consensus-seeking', 'ambitious', 'loyalist']
