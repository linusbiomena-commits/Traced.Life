import { api } from '../core/api.js';
import { h, mount } from '../core/dom.js';
import { lang, t } from '../core/i18n.js';
import { can } from '../core/app.js';
import { pageUrl } from '../core/paths.js';
import { alertBox, errorMessage, loading, setBusy } from '../core/ui.js';
import { actionForm, adminPage, auditActionLabel, card, checkbox, control, dl, input, ltr, pagedList, select, table, when } from './admin-common.js';

// Collection branches (branch.manage), one central directory (migration 0038). Branches are never deleted; deactivating one
// that still has registrations awaiting collection needs an explicit acknowledgement. Listing on the partner's website is
// NOT a TRACED authorisation: an administrator approves each branch per service here (branch.authorize), audited.
const loc = (b, f) => (lang === 'ar' ? b[`${f}Ar`] : b[`${f}En`]) || '';
const fold = (s) => String(s ?? '').toLowerCase().replace(/[ً-ٟـ]/g, '').replace(/[إأآ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه');

export default async function render({ app, session }) {
  const host = h('div', { class: 'p-stack' }, loading());
  const canAuthorize = can(session, 'branch.authorize');
  const fields = (b = {}) => ({
    nameEn: input({ value: b.nameEn || '', maxlength: 200 }), nameAr: input({ value: b.nameAr || '', maxlength: 200, dir: 'rtl', lang: 'ar' }),
    cityEn: input({ value: b.cityEn || '', maxlength: 100 }), cityAr: input({ value: b.cityAr || '', maxlength: 100, dir: 'rtl', lang: 'ar' }),
    regionEn: input({ value: b.regionEn || '', maxlength: 100 }), regionAr: input({ value: b.regionAr || '', maxlength: 100, dir: 'rtl', lang: 'ar' }),
    districtEn: input({ value: b.districtEn || '', maxlength: 100 }), districtAr: input({ value: b.districtAr || '', maxlength: 100, dir: 'rtl', lang: 'ar' }),
    addressEn: input({ value: b.addressEn || '', maxlength: 500 }), addressAr: input({ value: b.addressAr || '', maxlength: 500, dir: 'rtl', lang: 'ar' }),
    mapUrl: input({ value: b.mapUrl || '', maxlength: 1000, dir: 'ltr', type: 'url' }), phone: input({ value: b.phone || '', maxlength: 20, dir: 'ltr', type: 'tel' }),
    hoursEn: input({ value: b.hoursEn || '', maxlength: 300 }), hoursAr: input({ value: b.hoursAr || '', maxlength: 300, dir: 'rtl', lang: 'ar' }),
    sortOrder: input({ type: 'number', value: String(b.sortOrder ?? 0), min: 0, max: 10000 }),
  });
  const grid = (f) => h('div', { class: 'p-filter-grid' },
    control(t('admin.branch.nameEn'), f.nameEn), control(t('admin.branch.nameAr'), f.nameAr),
    control(t('admin.branch.regionEn'), f.regionEn), control(t('admin.branch.regionAr'), f.regionAr),
    control(t('admin.branch.cityEn'), f.cityEn), control(t('admin.branch.cityAr'), f.cityAr),
    control(t('admin.branch.districtEn'), f.districtEn), control(t('admin.branch.districtAr'), f.districtAr),
    control(t('admin.branch.addressEn'), f.addressEn), control(t('admin.branch.addressAr'), f.addressAr),
    control(t('admin.branch.mapUrl'), f.mapUrl), control(t('admin.branch.phone'), f.phone),
    control(t('admin.branch.hoursEn'), f.hoursEn), control(t('admin.branch.hoursAr'), f.hoursAr), control(t('admin.branch.sortOrder'), f.sortOrder));
  const values = (f, create = false) => {
    const v = {
      nameEn: f.nameEn.value.trim(), nameAr: f.nameAr.value.trim(), cityEn: f.cityEn.value.trim(), cityAr: f.cityAr.value.trim(),
      addressEn: f.addressEn.value.trim(), addressAr: f.addressAr.value.trim(), sortOrder: Number(f.sortOrder.value || 0),
    };
    if (create) return v;
    return { ...v, regionEn: f.regionEn.value.trim(), regionAr: f.regionAr.value.trim(), districtEn: f.districtEn.value.trim(), districtAr: f.districtAr.value.trim(),
      mapUrl: f.mapUrl.value.trim() || null, phone: f.phone.value.trim() || null, hoursEn: f.hoursEn.value.trim(), hoursAr: f.hoursAr.value.trim() };
  };

  const show = select([['active', t('admin.branch.filterActive')], ['inactive', t('admin.branch.filterInactive')], ['', t('admin.filter.any')]], '');
  const auth = select([['', t('admin.filter.any')], ['yes', t('admin.branch.filterAuthorized')], ['no', t('admin.branch.filterNotAuthorized')], ['missing', t('admin.branch.filterMissing')]], '');
  const region = select([['', t('branches.allRegions')]], '');
  const city = select([['', t('branches.allCities')]], '');
  const find = input({ maxlength: 100, autocomplete: 'off', type: 'search' });
  let all = [];
  let lastMessage = null;
  for (const el of [show, auth, city]) el.addEventListener('change', () => draw());
  region.addEventListener('change', () => { fillCities(); draw(); });
  find.addEventListener('input', () => draw());
  const fillCities = () => {
    const cities = [...new Set(all.filter((b) => !region.value || loc(b, 'region') === region.value).map((b) => loc(b, 'city')))].sort();
    const keep = city.value;
    city.replaceChildren(h('option', { value: '' }, t('branches.allCities')), ...cities.map((c) => h('option', { value: c, selected: c === keep || undefined }, c)));
  };
  const load = async (message) => {
    all = (await api('GET', '/admin/branches')).items;
    const regions = [...new Set(all.map((b) => loc(b, 'region')).filter(Boolean))];
    const keep = region.value;
    region.replaceChildren(h('option', { value: '' }, t('branches.allRegions')), ...regions.map((r) => h('option', { value: r, selected: r === keep || undefined }, r)));
    fillCities();
    lastMessage = message || null;
    draw();
  };

  const services = (b) => ['collection', 'dropoff', 'home'].filter((k) => b.authorization[k]).map((k) => t(`admin.branch.svc.${k}`)).join(', ');
  const history = (b) => {
    const box = h('div', { class: 'p-mt-s' });
    const btn = h('button', { type: 'button', class: 'p-btn p-btn--ghost p-btn--sm' }, t('admin.branch.history'));
    btn.addEventListener('click', async () => {
      mount(box, loading());
      try {
        const r = await api('GET', `/admin/branches/${b.id}/history`);
        mount(box,
          table([t('admin.col.time'), t('admin.col.event'), t('admin.col.reason')], r.events.map((e) => [when(e.at), auditActionLabel(e.action), e.reason || '–'])),
          h('h4', { class: 'p-h3 p-mt-m' }, t('admin.branch.activity')),
          table([t('admin.branch.day'), t('admin.branch.collected'), t('admin.branch.crossBranch')], r.activity.map((x) => [x.day, String(x.collected), String(x.crossBranch)])));
      } catch (err) {
        mount(box, alertBox('error', errorMessage(err)));
      }
    });
    return h('div', { class: 'p-mt-m' }, btn, box);
  };

  const draw = () => {
    const needle = fold(find.value.trim());
    const items = all.filter((b) => (show.value === 'active' ? b.active : show.value === 'inactive' ? !b.active : true)
      && (auth.value === 'yes' ? b.authorization.authorized : auth.value === 'no' ? !b.authorization.authorized : auth.value === 'missing' ? Boolean(b.source.missingSince) : true)
      && (!region.value || loc(b, 'region') === region.value) && (!city.value || loc(b, 'city') === city.value)
      && (!needle || fold([b.code, b.nameEn, b.nameAr, b.cityEn, b.cityAr, b.districtEn, b.districtAr, b.regionEn, b.regionAr].join(' ')).includes(needle)));
    const totals = { all: all.length, active: all.filter((b) => b.active).length, authorized: all.filter((b) => b.authorization.authorized).length };
    mount(host,
      lastMessage ? alertBox('success', lastMessage) : null,
      h('div', { class: 'p-card' },
        h('p', { class: 'p-small' }, t('admin.branch.totals', { n: totals.all, active: totals.active, authorized: totals.authorized })),
        h('p', { class: 'p-hint' }, t('admin.branch.authNotice')),
        h('div', { class: 'p-filter-grid p-mt-s' }, control(t('admin.col.status'), show), control(t('admin.branch.authFilter'), auth),
          control(t('branches.region'), region), control(t('branches.city'), city), control(t('admin.branch.find'), find)),
        h('p', { class: 'p-mt-s' }, h('a', { class: 'p-btn p-btn--ghost p-btn--sm', href: '/api/v1/admin/branches/export.csv', download: '' }, t('admin.branch.export')))),
      h('p', { class: 'p-small p-muted' }, t('admin.search.count', { n: items.length })),
      pagedList(items, (pageItems) => pageItems.map((b) => {
        const f = fields(b);
        const verified = checkbox(t('admin.branch.hoursVerified'), Boolean(b.hoursVerifiedAt));
        const ack = checkbox(t('admin.branch.ack', { n: b.stats.pending }));
        const svc = ['collection', 'dropoff', 'home'].map((k) => ({ k, ...checkbox(t(`admin.branch.svc.${k}`), b.authorization[k]) }));
        const kits = Object.entries(b.kits || {}).map(([s, n]) => `${t(`kit.status.${s}`)}: ${n}`).join(' · ');
        return card(null,
          h('div', { class: 'p-row p-row--between' }, h('h2', { class: 'p-h2' }, `${b.nameEn} · ${b.nameAr}`),
            h('span', {},
              h('span', { class: `p-badge${b.active ? '' : ' p-badge--muted'}` }, t(b.active ? 'admin.branch.active' : 'admin.branch.inactive')), ' ',
              h('span', { class: `p-badge${b.authorization.authorized ? '' : ' p-badge--muted'}` }, t(b.authorization.authorized ? 'admin.branch.authorized' : 'admin.branch.notAuthorized')))),
          b.source.missingSince ? alertBox('warning', null, t('admin.branch.missingNotice', { date: b.source.missingSince })) : null,
          h('div', { class: 'p-mt-m' }, dl([
            [t('admin.branch.code'), ltr(b.code)],
            b.partner ? [t('admin.branch.partner'), lang === 'ar' ? b.partner.nameAr : b.partner.nameEn] : null,
            [t('branches.region'), [b.regionEn, b.regionAr].filter(Boolean).join(' · ') || '–'],
            [t('admin.branch.city'), `${b.cityEn} · ${b.cityAr}`],
            [t('admin.branch.district'), [b.districtEn, b.districtAr].filter(Boolean).join(' · ') || '–'],
            [t('admin.branch.address'), [b.addressEn, b.addressAr].filter(Boolean).join(' · ') || '–'],
            [t('admin.branch.map'), b.mapUrl ? h('a', { href: b.mapUrl, target: '_blank', rel: 'noopener noreferrer' }, t('branches.openMap')) : '–'],
            [t('admin.branch.hours'), [b.hoursEn, b.hoursAr].filter(Boolean).join(' · ') ? `${[b.hoursEn, b.hoursAr].filter(Boolean).join(' · ')} (${t(b.hoursVerifiedAt ? 'admin.branch.hoursIsVerified' : 'admin.branch.hoursNotVerified')})` : t('admin.branch.hoursNone')],
            [t('admin.branch.services'), services(b) || t('admin.branch.noServices')],
            [t('admin.branch.kits'), kits || '–'],
            [t('admin.branch.stats'), t('admin.branch.statsText', { regs: b.stats.registrations, pending: b.stats.pending, collected: b.stats.collected, month: b.stats.collectedThisMonth })
              + (b.stats.collectedCrossBranch ? ` · ${t('admin.branch.crossCount', { n: b.stats.collectedCrossBranch })}` : '')],
            b.source.verifiedOn ? [t('admin.branch.source'), t('admin.branch.sourceText', { date: b.source.verifiedOn })] : null,
          ])),
          b.stats.pending ? h('p', { class: 'p-small p-mt-s' }, h('a', { href: `${pageUrl('admin-registrations')}?branchId=${b.id}&status=awaiting_sample_collection` }, t('admin.branch.viewPending'))) : null,
          h('div', { class: 'p-mt-m' },
            h('h3', { class: 'p-h3' }, t('admin.branch.staff')),
            b.staffViaOrganization ? h('p', { class: 'p-small p-muted' }, t('admin.branch.staffViaOrg', { n: b.staffViaOrganization })) : null,
            table([t('admin.col.name'), t('field.email'), t('admin.col.status')], b.staff.map((u) => [h('a', { href: pageUrl('admin-staff-member', { id: u.id }) }, u.fullName || u.email), ltr(u.email), t(`admin.status.${u.status}`)]))),
          history(b),
          h('div', { class: 'p-mt-m' },
            canAuthorize ? actionForm({
              summary: t('admin.branch.authorize'), intro: t('admin.branch.authorizeIntro'), submitLabel: t('admin.branch.authorizeSubmit'),
              fields: [h('div', { class: 'p-checks' }, svc.map((x) => x.wrap))],
              run: async (reason) => {
                await api('POST', `/admin/branches/${b.id}/authorization`, { collection: svc[0].box.checked, dropoff: svc[1].box.checked, home: svc[2].box.checked, reason });
                await load(t('admin.branch.saved'));
                return false;
              },
            }) : null,
            actionForm({
              summary: t('admin.branch.edit'), submitLabel: t('common.save'), reason: false, fields: [grid(f), verified.wrap, h('p', { class: 'p-hint' }, t('admin.branch.hoursHint'))],
              run: async () => {
                await api('PATCH', `/admin/branches/${b.id}`, { ...values(f), hoursVerified: verified.box.checked });
                await load(t('admin.branch.saved'));
                return false;
              },
            }),
            actionForm({
              summary: t(b.active ? 'admin.branch.deactivate' : 'admin.branch.activate'), intro: t(b.active ? 'admin.branch.deactivateIntro' : 'admin.branch.activateIntro'),
              submitLabel: t(b.active ? 'admin.branch.deactivate' : 'admin.branch.activate'), danger: b.active,
              fields: b.active && b.stats.pending ? [ack.wrap] : [],
              run: async (reason) => {
                await api('POST', `/admin/branches/${b.id}/status`, { active: !b.active, reason, acknowledgePending: ack.box.checked });
                await load(t(b.active ? 'admin.branch.deactivated' : 'admin.branch.activated'));
                return false;
              },
            })));
      }), { pageSize: 10 }));
  };

  const code = input({ maxlength: 32, autocomplete: 'off', dir: 'ltr' });
  const nf = fields();
  const status = h('div', { 'aria-live': 'polite' });
  const submit = h('button', { type: 'submit', class: 'p-btn p-btn--dark' }, t('admin.branch.create'));
  const createGrid = h('div', { class: 'p-filter-grid' },
    control(t('admin.branch.nameEn'), nf.nameEn), control(t('admin.branch.nameAr'), nf.nameAr), control(t('admin.branch.cityEn'), nf.cityEn), control(t('admin.branch.cityAr'), nf.cityAr),
    control(t('admin.branch.addressEn'), nf.addressEn), control(t('admin.branch.addressAr'), nf.addressAr), control(t('admin.branch.sortOrder'), nf.sortOrder));
  const form = h('form', { novalidate: true, class: 'p-stack' }, control(t('admin.branch.code'), code, t('admin.branch.codeHint')), createGrid,
    h('p', { class: 'p-hint' }, t('admin.branch.newInactiveHint')), status, h('div', { class: 'p-actions' }, submit));
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    mount(status);
    setBusy(submit, true);
    try {
      await api('POST', '/admin/branches', { code: code.value.trim(), ...values(nf, true) });
      code.value = '';
      for (const el of Object.values(nf)) el.value = el.type === 'number' ? '0' : '';
      await load(t('admin.branch.created'));
    } catch (err) {
      mount(status, alertBox('error', errorMessage(err)));
    } finally {
      setBusy(submit, false);
    }
  });

  mount(app, adminPage(t('admin.branch.title'), t('admin.branch.lead'), host,
    h('details', { class: 'p-details' }, h('summary', {}, t('admin.branch.new')), form)));
  await load();
}
