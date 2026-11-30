// Phase 9 Milestone 4 (r2-2): Saudi Arabia geographic directory for "Current residential location".
//
// SOURCE AND STATUS (read before relying on it):
//   * Regions: the 13 administrative regions with their ISO 3166-2:SA codes (SA-01 … SA-12, SA-14). Complete.
//   * Cities: a CURATED STARTER LIST of main cities / governorate seats per region, compiled by the development team.
//     It is NOT a complete directory and has not yet been checked against an official dataset (e.g. GASTAT
//     governorates or Saudi Post / SPL National Address). Any city not listed is entered with "Other city".
//   * Districts: no verified directory is included; district is an optional free-text field (no names invented).
//   * Countries: ISO 3166-1 alpha-2 codes; display names come from the Unicode CLDR data built into the runtime
//     (Intl.DisplayNames, English and Arabic). No paid service, no external API, no licence-restricted data.
export const GEO_VERSION = 'sa-geo-2026-11-30.1';
export const GEO_SOURCE = 'Regions: ISO 3166-2:SA (complete). Cities: curated starter list (not complete, not yet verified against GASTAT/SPL). Countries: ISO 3166-1 alpha-2 + CLDR names.';

type City = { id: string; en: string; ar: string };
export type Region = { id: string; en: string; ar: string; cities: City[] };

const c = (region: string, slug: string, en: string, ar: string): City => ({ id: `${region}-${slug}`, en, ar });

export const SA_REGIONS: Region[] = [
  { id: 'SA-01', en: 'Riyadh', ar: 'الرياض', cities: [
    c('SA-01', 'riyadh', 'Riyadh', 'الرياض'), c('SA-01', 'kharj', 'Al-Kharj', 'الخرج'), c('SA-01', 'diriyah', 'Ad-Diriyah', 'الدرعية'),
    c('SA-01', 'majmaah', "Al-Majma'ah", 'المجمعة'), c('SA-01', 'zulfi', 'Az-Zulfi', 'الزلفي'), c('SA-01', 'shaqra', 'Shaqra', 'شقراء'),
    c('SA-01', 'dawadmi', 'Ad-Dawadimi', 'الدوادمي'), c('SA-01', 'wadi-dawasir', 'Wadi ad-Dawasir', 'وادي الدواسر'), c('SA-01', 'quwayiyah', "Al-Quway'iyah", 'القويعية'),
    c('SA-01', 'afif', 'Afif', 'عفيف'), c('SA-01', 'aflaj', 'Al-Aflaj', 'الأفلاج'), c('SA-01', 'hawtat-bani-tamim', 'Hawtat Bani Tamim', 'حوطة بني تميم'),
    c('SA-01', 'sulayyil', 'As-Sulayyil', 'السليل') ] },
  { id: 'SA-02', en: 'Makkah', ar: 'مكة المكرمة', cities: [
    c('SA-02', 'makkah', 'Makkah', 'مكة المكرمة'), c('SA-02', 'jeddah', 'Jeddah', 'جدة'), c('SA-02', 'taif', 'Taif', 'الطائف'),
    c('SA-02', 'qunfudhah', 'Al-Qunfudhah', 'القنفذة'), c('SA-02', 'rabigh', 'Rabigh', 'رابغ'), c('SA-02', 'lith', 'Al-Lith', 'الليث'),
    c('SA-02', 'jumum', 'Al-Jumum', 'الجموم'), c('SA-02', 'khulais', 'Khulais', 'خليص'), c('SA-02', 'kamil', 'Al-Kamil', 'الكامل'),
    c('SA-02', 'turabah', 'Turabah', 'تربة'), c('SA-02', 'khurmah', 'Al-Khurmah', 'الخرمة'), c('SA-02', 'ranyah', 'Ranyah', 'رنية') ] },
  { id: 'SA-03', en: 'Madinah', ar: 'المدينة المنورة', cities: [
    c('SA-03', 'madinah', 'Madinah', 'المدينة المنورة'), c('SA-03', 'yanbu', 'Yanbu', 'ينبع'), c('SA-03', 'ula', 'Al-Ula', 'العلا'),
    c('SA-03', 'badr', 'Badr', 'بدر'), c('SA-03', 'khaybar', 'Khaybar', 'خيبر'), c('SA-03', 'hinakiyah', 'Al-Hinakiyah', 'الحناكية'), c('SA-03', 'mahd', 'Al-Mahd', 'المهد') ] },
  { id: 'SA-04', en: 'Eastern Province', ar: 'المنطقة الشرقية', cities: [
    c('SA-04', 'dammam', 'Dammam', 'الدمام'), c('SA-04', 'khobar', 'Al-Khobar', 'الخبر'), c('SA-04', 'dhahran', 'Dhahran', 'الظهران'),
    c('SA-04', 'ahsa', 'Al-Ahsa', 'الأحساء'), c('SA-04', 'jubail', 'Al-Jubail', 'الجبيل'), c('SA-04', 'qatif', 'Al-Qatif', 'القطيف'),
    c('SA-04', 'hafar-al-batin', 'Hafar Al-Batin', 'حفر الباطن'), c('SA-04', 'khafji', 'Al-Khafji', 'الخفجي'), c('SA-04', 'ras-tanura', 'Ras Tanura', 'رأس تنورة'),
    c('SA-04', 'abqaiq', 'Abqaiq', 'بقيق'), c('SA-04', 'nairyah', 'An-Nairyah', 'النعيرية'), c('SA-04', 'qaryat-al-ulya', 'Qaryat Al-Ulya', 'قرية العليا') ] },
  { id: 'SA-05', en: 'Qassim', ar: 'القصيم', cities: [
    c('SA-05', 'buraydah', 'Buraydah', 'بريدة'), c('SA-05', 'unaizah', 'Unaizah', 'عنيزة'), c('SA-05', 'rass', 'Ar-Rass', 'الرس'),
    c('SA-05', 'mithnab', 'Al-Mithnab', 'المذنب'), c('SA-05', 'bukayriyah', 'Al-Bukayriyah', 'البكيرية'), c('SA-05', 'badai', "Al-Badai'", 'البدائع'),
    c('SA-05', 'riyadh-al-khabra', 'Riyadh Al-Khabra', 'رياض الخبراء') ] },
  { id: 'SA-06', en: "Ha'il", ar: 'حائل', cities: [
    c('SA-06', 'hail', "Ha'il", 'حائل'), c('SA-06', 'baqaa', "Baqa'a", 'بقعاء'), c('SA-06', 'ghazalah', 'Al-Ghazalah', 'الغزالة'), c('SA-06', 'shinan', 'Ash-Shinan', 'الشنان') ] },
  { id: 'SA-07', en: 'Tabuk', ar: 'تبوك', cities: [
    c('SA-07', 'tabuk', 'Tabuk', 'تبوك'), c('SA-07', 'wajh', 'Al-Wajh', 'الوجه'), c('SA-07', 'duba', 'Duba', 'ضباء'),
    c('SA-07', 'tayma', 'Tayma', 'تيماء'), c('SA-07', 'umluj', 'Umluj', 'أملج'), c('SA-07', 'haql', 'Haql', 'حقل') ] },
  { id: 'SA-08', en: 'Northern Borders', ar: 'الحدود الشمالية', cities: [
    c('SA-08', 'arar', 'Arar', 'عرعر'), c('SA-08', 'rafha', 'Rafha', 'رفحاء'), c('SA-08', 'turaif', 'Turaif', 'طريف'), c('SA-08', 'uwayqilah', 'Al-Uwayqilah', 'العويقيلة') ] },
  { id: 'SA-09', en: 'Jazan', ar: 'جازان', cities: [
    c('SA-09', 'jazan', 'Jazan', 'جازان'), c('SA-09', 'sabya', 'Sabya', 'صبيا'), c('SA-09', 'abu-arish', 'Abu Arish', 'أبو عريش'),
    c('SA-09', 'samtah', 'Samtah', 'صامطة'), c('SA-09', 'darb', 'Ad-Darb', 'الدرب'), c('SA-09', 'baish', 'Baish', 'بيش'), c('SA-09', 'farasan', 'Farasan', 'فرسان') ] },
  { id: 'SA-10', en: 'Najran', ar: 'نجران', cities: [
    c('SA-10', 'najran', 'Najran', 'نجران'), c('SA-10', 'sharurah', 'Sharurah', 'شرورة'), c('SA-10', 'hubuna', 'Hubuna', 'حبونا') ] },
  { id: 'SA-11', en: 'Al-Bahah', ar: 'الباحة', cities: [
    c('SA-11', 'bahah', 'Al-Bahah', 'الباحة'), c('SA-11', 'baljurashi', 'Baljurashi', 'بلجرشي'), c('SA-11', 'mandaq', 'Al-Mandaq', 'المندق'),
    c('SA-11', 'mikhwah', 'Al-Mikhwah', 'المخواة'), c('SA-11', 'qilwah', 'Qilwah', 'قلوة') ] },
  { id: 'SA-12', en: 'Al-Jawf', ar: 'الجوف', cities: [
    c('SA-12', 'sakaka', 'Sakaka', 'سكاكا'), c('SA-12', 'dumat-al-jandal', 'Dumat Al-Jandal', 'دومة الجندل'), c('SA-12', 'qurayyat', 'Al-Qurayyat', 'القريات'), c('SA-12', 'tabarjal', 'Tabarjal', 'طبرجل') ] },
  { id: 'SA-14', en: 'Asir', ar: 'عسير', cities: [
    c('SA-14', 'abha', 'Abha', 'أبها'), c('SA-14', 'khamis-mushait', 'Khamis Mushait', 'خميس مشيط'), c('SA-14', 'bisha', 'Bisha', 'بيشة'),
    c('SA-14', 'namas', 'An-Namas', 'النماص'), c('SA-14', 'muhayil', 'Muhayil', 'محايل'), c('SA-14', 'ahad-rafidah', 'Ahad Rafidah', 'أحد رفيدة'),
    c('SA-14', 'sarat-abidah', 'Sarat Abidah', 'سراة عبيدة'), c('SA-14', 'rijal-almaa', "Rijal Alma'a", 'رجال ألمع'), c('SA-14', 'dhahran-al-janub', 'Dhahran Al-Janub', 'ظهران الجنوب') ] },
];

/** ISO 3166-1 alpha-2 codes (officially assigned). Names are taken from CLDR at display time. */
export const COUNTRY_CODES = (
  'AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BV BW BY BZ CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ '
  + 'DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO FR GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GS GT GU GW GY HK HM HN HR HT HU ID IE IL IM IN IO IQ IR IS IT JE JM JO JP '
  + 'KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT MU MV MW MX MY MZ NA NC NE NF NG NI NL NO NP NR NU NZ '
  + 'OM PA PE PF PG PH PK PL PM PN PR PS PT PW PY QA RE RO RS RU RW SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TF TG TH TJ TK TL TM TN TO TR TT TV TW TZ '
  + 'UA UG UM US UY UZ VA VC VE VG VI VN VU WF WS YE YT ZA ZM ZW').split(' ');

export const regionById = (id: string) => SA_REGIONS.find((r) => r.id === id) ?? null;

export type Residence = {
  country: string;                  // ISO 3166-1 alpha-2
  regionId: string | null;          // Saudi Arabia: SA-01 … SA-14
  regionText: string | null;        // other countries: state / province (optional)
  cityId: string | null;            // Saudi Arabia: a listed city, or null with cityText ("Other city")
  cityText: string | null;          // other city name (Saudi "Other city" or any foreign city)
  district: string | null;          // optional free text (no verified district directory)
  geoVersion: string;
};
