// World regions for the Region dropdown on the Destinations page.
// Each continent comes first in its group, then its sub-regions (based on the
// UN geographic regions, with travel names such as "Middle East").
// Shared by the page and the server, which only accepts these values.

export const REGION_GROUPS = [
  { continent: "Africa", regions: ["Africa", "North Africa", "West Africa", "Central Africa", "East Africa", "Southern Africa", "Indian Ocean Islands"] },
  { continent: "Americas", regions: ["Americas", "North America", "Central America", "Caribbean", "South America"] },
  { continent: "Antarctica", regions: ["Antarctica"] },
  { continent: "Asia", regions: ["Asia", "East Asia", "Southeast Asia", "South Asia", "Central Asia", "Middle East"] },
  { continent: "Europe", regions: ["Europe", "Northern Europe", "Western Europe", "Southern Europe", "Eastern Europe"] },
  { continent: "Oceania", regions: ["Oceania", "Australia & New Zealand", "Melanesia", "Micronesia", "Polynesia"] },
];

export const REGIONS = REGION_GROUPS.flatMap((g) => g.regions);

// Countries (and popular territories) for the Country dropdown, by region.
// Picking a country fills in this region; the admin can change it.
const COUNTRIES_BY_REGION = {
  "North Africa": ["Algeria", "Egypt", "Libya", "Morocco", "Sudan", "Tunisia"],
  "West Africa": ["Benin", "Burkina Faso", "Cabo Verde", "Côte d'Ivoire", "Gambia", "Ghana", "Guinea", "Guinea-Bissau", "Liberia", "Mali", "Mauritania", "Niger", "Nigeria", "Senegal", "Sierra Leone", "Togo"],
  "Central Africa": ["Angola", "Cameroon", "Central African Republic", "Chad", "Democratic Republic of the Congo", "Equatorial Guinea", "Gabon", "Republic of the Congo", "São Tomé and Príncipe"],
  "East Africa": ["Burundi", "Djibouti", "Eritrea", "Ethiopia", "Kenya", "Malawi", "Mozambique", "Rwanda", "Somalia", "South Sudan", "Tanzania", "Uganda", "Zambia", "Zimbabwe"],
  "Southern Africa": ["Botswana", "Eswatini", "Lesotho", "Namibia", "South Africa"],
  "Indian Ocean Islands": ["Comoros", "Madagascar", "Mauritius", "Réunion", "Seychelles"],
  "North America": ["Bermuda", "Canada", "Greenland", "Mexico", "United States"],
  "Central America": ["Belize", "Costa Rica", "El Salvador", "Guatemala", "Honduras", "Nicaragua", "Panama"],
  "Caribbean": ["Antigua and Barbuda", "Aruba", "Bahamas", "Barbados", "Cayman Islands", "Cuba", "Curaçao", "Dominica", "Dominican Republic", "Grenada", "Haiti", "Jamaica", "Puerto Rico", "Saint Kitts and Nevis", "Saint Lucia", "Saint Vincent and the Grenadines", "Trinidad and Tobago"],
  "South America": ["Argentina", "Bolivia", "Brazil", "Chile", "Colombia", "Ecuador", "Guyana", "Paraguay", "Peru", "Suriname", "Uruguay", "Venezuela"],
  "Antarctica": ["Antarctica"],
  "East Asia": ["China", "Hong Kong", "Japan", "Macau", "Mongolia", "North Korea", "South Korea", "Taiwan"],
  "Southeast Asia": ["Brunei", "Cambodia", "Indonesia", "Laos", "Malaysia", "Myanmar", "Philippines", "Singapore", "Thailand", "Timor-Leste", "Vietnam"],
  "South Asia": ["Afghanistan", "Bangladesh", "Bhutan", "India", "Maldives", "Nepal", "Pakistan", "Sri Lanka"],
  "Central Asia": ["Kazakhstan", "Kyrgyzstan", "Tajikistan", "Turkmenistan", "Uzbekistan"],
  "Middle East": ["Bahrain", "Iran", "Iraq", "Israel", "Jordan", "Kuwait", "Lebanon", "Oman", "Palestine", "Qatar", "Saudi Arabia", "Syria", "Turkey", "United Arab Emirates", "Yemen"],
  "Northern Europe": ["Denmark", "Estonia", "Faroe Islands", "Finland", "Iceland", "Ireland", "Latvia", "Lithuania", "Norway", "Sweden", "United Kingdom"],
  "Western Europe": ["Austria", "Belgium", "France", "Germany", "Liechtenstein", "Luxembourg", "Monaco", "Netherlands", "Switzerland"],
  "Southern Europe": ["Albania", "Andorra", "Bosnia and Herzegovina", "Croatia", "Cyprus", "Greece", "Italy", "Kosovo", "Malta", "Montenegro", "North Macedonia", "Portugal", "San Marino", "Serbia", "Slovenia", "Spain", "Vatican City"],
  "Eastern Europe": ["Armenia", "Azerbaijan", "Belarus", "Bulgaria", "Czechia", "Georgia", "Hungary", "Moldova", "Poland", "Romania", "Russia", "Slovakia", "Ukraine"],
  "Australia & New Zealand": ["Australia", "New Zealand"],
  "Melanesia": ["Fiji", "New Caledonia", "Papua New Guinea", "Solomon Islands", "Vanuatu"],
  "Micronesia": ["Guam", "Kiribati", "Marshall Islands", "Micronesia (Federated States)", "Nauru", "Palau"],
  "Polynesia": ["Cook Islands", "French Polynesia", "Samoa", "Tonga", "Tuvalu"],
};

const REGION_OF = new Map(Object.entries(COUNTRIES_BY_REGION).flatMap(([region, names]) => names.map((n) => [n, region])));

/** Every country name, A to Z. */
export const COUNTRY_NAMES = [...REGION_OF.keys()].sort((a, b) => a.localeCompare(b, "en"));

/** The usual region for a country name, or "" if it isn't in the list. */
export const regionOf = (name) => REGION_OF.get(name) ?? "";

// The booking site's built-in "Korea" is South Korea.
const SAME_AS = { "south korea": "korea" };

/** A key for "is this the same country?", so South Korea and Korea count as one. */
export const countryKey = (name) => {
  const k = String(name).trim().toLowerCase();
  return SAME_AS[k] ?? k;
};
