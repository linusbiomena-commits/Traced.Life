import { api } from '../core/api.js';
import { h, nextId } from '../core/dom.js';
import { formatAge, formatDate, formatDateTime, lang, t } from '../core/i18n.js';
import { statusBadge } from './common.js';

// Remembered per device so staff don't re-select their branch on every page. It holds only a
// branch id (not personal data); the server re-checks the assignment on every request.
const BRANCH_KEY = 'traced-staff-branch';

export function branchLabel(b) {
  return lang === 'ar' ? `${b.nameAr} – ${b.cityAr}` : `${b.nameEn} – ${b.cityEn}`;
}

export async function loadStaff() {
  const me = await api('GET', '/staff/me');
  let saved = null;
  try {
    saved = localStorage.getItem(BRANCH_KEY);
  } catch {
    /* storage unavailable */
  }
  // Saved working branch (if still allowed), else the primary branch, else the first one. The server validates it anyway.
  const branch = me.branches.find((b) => b.id === saved) ?? me.branches.find((b) => b.primary) ?? me.branches[0] ?? null;
  return { ...me, branch };
}

export function rememberBranch(id) {
  try {
    localStorage.setItem(BRANCH_KEY, id);
  } catch {
    /* storage unavailable */
  }
}

const loc = (b, field) => (lang === 'ar' ? b[`${field}Ar`] : b[`${field}En`]) || '';
const fold = (s) => String(s ?? '').toLowerCase().normalize('NFKD').replace(/[ً-ٟـ]/g, '').replace(/[إأآ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه');

/**
 * Migration 0038: the ACTIVE WORKING BRANCH. Shows the current branch and, when the staff member may work at more than one,
 * a "Change branch" panel with region and city filters and a search. Organisation-wide staff see the access notice.
 * Only branch IDs leave the browser; the server re-checks the branch on every scan, collection and custody action.
 */
export function branchPicker(staff, onChange) {
  const box = h('div', { class: 'p-field' });
  const draw = (open) => {
    box.replaceChildren();
    const b = staff.branch;
    box.append(h('p', { class: 'p-label' }, t('staff.workingBranch')));
    box.append(h('p', {}, h('strong', {}, b ? branchLabel(b) : t('staff.noBranch'))));
    const where = b ? [loc(b, 'district'), loc(b, 'region')].filter(Boolean).join(' · ') : '';
    if (where) box.append(h('p', { class: 'p-muted p-small' }, where));
    if (staff.organization) box.append(h('p', { class: 'p-hint' }, t('staff.orgAccess', { org: lang === 'ar' ? staff.organization.nameAr : staff.organization.nameEn })));
    if (staff.branches.length < 2) return;
    if (!open) {
      const change = h('button', { type: 'button', class: 'p-btn p-btn--ghost p-btn--sm' }, t('staff.changeBranch'));
      change.addEventListener('click', () => draw(true));
      box.append(change);
      return;
    }
    const regions = [...new Map(staff.branches.filter((x) => loc(x, 'region')).map((x) => [loc(x, 'region'), true])).keys()];
    const rid = nextId('region'); const cid = nextId('city'); const qid = nextId('search');
    const region = h('select', { class: 'p-select', id: rid }, h('option', { value: '' }, t('branches.allRegions')), regions.map((r) => h('option', { value: r }, r)));
    const city = h('select', { class: 'p-select', id: cid });
    const search = h('input', { class: 'p-input', id: qid, type: 'search', autocomplete: 'off', placeholder: t('branches.searchPlaceholder') });
    const list = h('ul', { class: 'p-list', role: 'listbox', 'aria-label': t('staff.workingBranch') });
    const fillCities = () => {
      const cities = [...new Set(staff.branches.filter((x) => !region.value || loc(x, 'region') === region.value).map((x) => loc(x, 'city')))].sort();
      city.replaceChildren(h('option', { value: '' }, t('branches.allCities')), ...cities.map((c) => h('option', { value: c }, c)));
    };
    const fillList = () => {
      const q = fold(search.value.trim());
      const hits = staff.branches.filter((x) => (!region.value || loc(x, 'region') === region.value) && (!city.value || loc(x, 'city') === city.value)
        && (!q || fold([x.nameEn, x.nameAr, x.cityEn, x.cityAr, x.districtEn, x.districtAr, x.code].join(' ')).includes(q)));
      list.replaceChildren(...hits.slice(0, 60).map((x) => {
        const btn = h('button', { type: 'button', class: 'p-btn p-btn--ghost p-btn--sm p-btn--block', role: 'option', 'aria-selected': String(x.id === b?.id) },
          branchLabel(x), loc(x, 'district') ? h('span', { class: 'p-muted p-small' }, ` · ${loc(x, 'district')}`) : null);
        btn.addEventListener('click', () => {
          staff.branch = x;
          rememberBranch(x.id);
          draw(false);
          onChange(x);
        });
        return h('li', { class: 'p-item' }, btn);
      }));
      if (!hits.length) list.append(h('li', { class: 'p-muted' }, t('branches.noMatch')));
      if (hits.length > 60) list.append(h('li', { class: 'p-muted p-small' }, t('branches.refine', { n: hits.length })));
    };
    region.addEventListener('change', () => { fillCities(); fillList(); });
    city.addEventListener('change', fillList);
    search.addEventListener('input', fillList);
    fillCities(); fillList();
    const cancel = h('button', { type: 'button', class: 'p-btn p-btn--ghost p-btn--sm' }, t('branches.cancel'));
    cancel.addEventListener('click', () => draw(false));
    box.append(
      h('div', { class: 'p-field' }, h('label', { class: 'p-label', for: rid }, t('branches.region')), region),
      h('div', { class: 'p-field' }, h('label', { class: 'p-label', for: cid }, t('branches.city')), city),
      h('div', { class: 'p-field' }, h('label', { class: 'p-label', for: qid }, t('branches.search')), search),
      list, cancel);
    search.focus();
  };
  draw(false);
  return box;
}

export const genderLabel = (g) => t(`reg.gender.${g}`);

/** One collection as staff may see it: tracking ID, age, date of birth, gender, sample, status, time, branch. */
export function collectionItem(item) {
  return h('li', { class: 'p-item' },
    h('div', {},
      h('p', { class: 'p-item__title p-ltr' }, item.trackingId),
      h('p', { class: 'p-item__meta' },
        h('span', {}, formatAge(item.patientAge)),
        h('span', {}, `${t('field.dateOfBirth')}: ${formatDate(item.patientDateOfBirth)}`),
        h('span', {}, genderLabel(item.patientGender)),
        h('span', {}, t('staff.sampleHair')),
        h('span', {}, formatDateTime(item.collectedAt)),
        h('span', {}, branchLabel(item.branch)),
        item.collectedByMe ? h('span', {}, t('staff.byMe')) : null)),
    statusBadge(item.sampleStatus));
}
