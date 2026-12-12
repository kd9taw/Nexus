// ---------------------------------------------------------------------------
// THE ARRL 10-METER CONTEST'S STATES, PROVINCES AND MEXICAN STATES — the `arrl10_qth` domain of
// the rules seed, mirrored so the entry strip's while-typing verdict and the multiplier board can
// test a code with no IPC.
//
// ⚠️ A MIRROR, and a guarded one: tempo-core's
// `the_typescript_arrl10_qth_mirror_matches_the_seed_domain` reads this file and fails on any
// code, name or order that differs from the seed. Change the seed and this together.
//
// The codes are INVARIANT TOKENS, as the ARRL Contest Multipliers List prints them (NF, LB, CMX
// and BAC are its own). The names are display text for a tooltip.
// ---------------------------------------------------------------------------

/** One multiplier: the code sent on the air and the place it names. */
export interface Arrl10Qth {
  code: string
  name: string
}

/** The 50 states and DC (Alaska and Hawaii count as US states in this contest, Special Rules
 *  5.2.2.1). */
export const ARRL10_US_QTH: Arrl10Qth[] = [
  { code: 'AL', name: 'Alabama' },
  { code: 'AK', name: 'Alaska' },
  { code: 'AZ', name: 'Arizona' },
  { code: 'AR', name: 'Arkansas' },
  { code: 'CA', name: 'California' },
  { code: 'CO', name: 'Colorado' },
  { code: 'CT', name: 'Connecticut' },
  { code: 'DC', name: 'District of Columbia' },
  { code: 'DE', name: 'Delaware' },
  { code: 'FL', name: 'Florida' },
  { code: 'GA', name: 'Georgia' },
  { code: 'HI', name: 'Hawaii' },
  { code: 'ID', name: 'Idaho' },
  { code: 'IL', name: 'Illinois' },
  { code: 'IN', name: 'Indiana' },
  { code: 'IA', name: 'Iowa' },
  { code: 'KS', name: 'Kansas' },
  { code: 'KY', name: 'Kentucky' },
  { code: 'LA', name: 'Louisiana' },
  { code: 'ME', name: 'Maine' },
  { code: 'MD', name: 'Maryland' },
  { code: 'MA', name: 'Massachusetts' },
  { code: 'MI', name: 'Michigan' },
  { code: 'MN', name: 'Minnesota' },
  { code: 'MS', name: 'Mississippi' },
  { code: 'MO', name: 'Missouri' },
  { code: 'MT', name: 'Montana' },
  { code: 'NE', name: 'Nebraska' },
  { code: 'NV', name: 'Nevada' },
  { code: 'NH', name: 'New Hampshire' },
  { code: 'NJ', name: 'New Jersey' },
  { code: 'NM', name: 'New Mexico' },
  { code: 'NY', name: 'New York' },
  { code: 'NC', name: 'North Carolina' },
  { code: 'ND', name: 'North Dakota' },
  { code: 'OH', name: 'Ohio' },
  { code: 'OK', name: 'Oklahoma' },
  { code: 'OR', name: 'Oregon' },
  { code: 'PA', name: 'Pennsylvania' },
  { code: 'RI', name: 'Rhode Island' },
  { code: 'SC', name: 'South Carolina' },
  { code: 'SD', name: 'South Dakota' },
  { code: 'TN', name: 'Tennessee' },
  { code: 'TX', name: 'Texas' },
  { code: 'UT', name: 'Utah' },
  { code: 'VT', name: 'Vermont' },
  { code: 'VA', name: 'Virginia' },
  { code: 'WA', name: 'Washington' },
  { code: 'WV', name: 'West Virginia' },
  { code: 'WI', name: 'Wisconsin' },
  { code: 'WY', name: 'Wyoming' },
]

/** The Canadian provinces and territories, Labrador included (Special Rules 5.2.2). */
export const ARRL10_VE_QTH: Arrl10Qth[] = [
  { code: 'AB', name: 'Alberta (VE6)' },
  { code: 'BC', name: 'British Columbia (VE7)' },
  { code: 'LB', name: 'Labrador (VO2)' },
  { code: 'MB', name: 'Manitoba (VE4)' },
  { code: 'NB', name: 'New Brunswick (VE9)' },
  { code: 'NF', name: 'Newfoundland and Labrador (VO1/VO2)' },
  { code: 'NS', name: 'Nova Scotia (VE1)' },
  { code: 'NT', name: 'Northwest Territories (VE8)' },
  { code: 'NU', name: 'Nunavut (VY0)' },
  { code: 'ON', name: 'Ontario (VE3)' },
  { code: 'PE', name: 'Prince Edward Island (VY2)' },
  { code: 'QC', name: 'Quebec (VE2)' },
  { code: 'SK', name: 'Saskatchewan (VE5)' },
  { code: 'YT', name: 'Yukon Territories (VY1)' },
]

/** The 32 Mexican states (the ARRL Contest Multipliers List's "Mexican States and Mexico City"). */
export const ARRL10_XE_QTH: Arrl10Qth[] = [
  { code: 'AGS', name: 'Aguascalientes' },
  { code: 'BAC', name: 'Baja California' },
  { code: 'BCS', name: 'Baja California Sur' },
  { code: 'CAM', name: 'Campeche' },
  { code: 'CHI', name: 'Chiapas' },
  { code: 'CHH', name: 'Chihuahua' },
  { code: 'CMX', name: 'Ciudad de México' },
  { code: 'COA', name: 'Coahuila' },
  { code: 'COL', name: 'Colima' },
  { code: 'DGO', name: 'Durango' },
  { code: 'EMX', name: 'Estado de México' },
  { code: 'GTO', name: 'Guanajuato' },
  { code: 'GRO', name: 'Guerrero' },
  { code: 'HGO', name: 'Hidalgo' },
  { code: 'JAL', name: 'Jalisco' },
  { code: 'MIC', name: 'Michoacán' },
  { code: 'MOR', name: 'Morelos' },
  { code: 'NAY', name: 'Nayarit' },
  { code: 'NLE', name: 'Nuevo León' },
  { code: 'OAX', name: 'Oaxaca' },
  { code: 'PUE', name: 'Puebla' },
  { code: 'QRO', name: 'Querétaro' },
  { code: 'QUI', name: 'Quintana Roo' },
  { code: 'SLP', name: 'San Luis Potosí' },
  { code: 'SIN', name: 'Sinaloa' },
  { code: 'SON', name: 'Sonora' },
  { code: 'TAB', name: 'Tabasco' },
  { code: 'TAM', name: 'Tamaulipas' },
  { code: 'TLX', name: 'Tlaxcala' },
  { code: 'VER', name: 'Veracruz' },
  { code: 'YUC', name: 'Yucatán' },
  { code: 'ZAC', name: 'Zacatecas' },
]
