import { api } from '../core/api.js';
import { h, mount } from '../core/dom.js';
import { t } from '../core/i18n.js';
import { can } from '../core/app.js';
import { pageUrl } from '../core/paths.js';
import { alertBox, focusTitle } from '../core/ui.js';
import { actionForm, adminPage, auditActionLabel, branchText, card, checkbox, control, dl, ltr, roleLabel, select, table, when, yesNo } from './admin-common.js';

// One staff account: details, security status, branches and recent activity, plus the changes
// this administrator may make (the server re-checks authority, self-changes and the last active
// super administrator inside a locked transaction).
export default async function render({ app, session }) {
  const id = new URLSearchParams(location.search).get('id');
  if (!id) {
    mount(app, adminPage(t('admin.staffd.title'), null, alertBox('error', t('error.NOT_FOUND'))));
    return;
  }
  let branches = [];
  if (can(session, 'branch.manage')) {
    try {
      branches = (await api('GET', '/admin/branches')).items;
    } catch {
      branches = [];
    }
  }
  // K1: laboratory assignments of laboratory operators (org.manage; the server checks again).
  if (can(session, 'org.manage')) {
    try { labs = (await api('GET', '/admin/laboratories')).items; } catch { labs = []; }
  }
  draw(app, await api('GET', `/admin/staff/${encodeURIComponent(id)}`), branches, session);
}
let labs = [];

function draw(app, { staff: s, activity, canManage, grantableRoles }, branches, session) {
  const after = async (message) => {
    draw(app, await api('GET', `/admin/staff/${encodeURIComponent(s.id)}`), branches, session);
    document.getElementById('action-result')?.replaceChildren(alertBox('success', message));
    return false;
  };
  const actions = [];
  if (canManage && s.status !== 'deactivated') {
    const roleBoxes = grantableRoles.map((r) => ({ role: r, ...checkbox(roleLabel(r), s.roles.includes(r)) }));
    actions.push(actionForm({
      summary: t('admin.staffd.roles'), intro: t('admin.staffd.rolesIntro'), submitLabel: t('admin.staffd.rolesSubmit'),
      fields: [h('div', { class: 'p-checks' }, roleBoxes.map((b) => b.wrap))],
      run: async (reason) => {
        await api('PUT', `/admin/staff/${s.id}/roles`, { roles: roleBoxes.filter((b) => b.box.checked).map((b) => b.role), reason });
        return after(t('admin.staffd.saved'));
      },
    }));
    if ((s.roles.includes('collection_staff') || s.roles.includes('home_visit_coordinator')) && branches.length) {
      const assigned = new Set(s.branches.map((b) => b.id));
      const boxes = branches.filter((b) => b.active || assigned.has(b.id)).map((b) => ({ id: b.id, ...checkbox(branchText(b), assigned.has(b.id)) }));
      actions.push(actionForm({
        summary: t('admin.staffd.branches'), intro: t('admin.staffd.branchesIntro'), submitLabel: t('admin.staffd.branchesSubmit'),
        fields: [h('div', { class: 'p-checks' }, boxes.map((b) => b.wrap))],
        run: async (reason) => {
          await api('PUT', `/admin/staff/${s.id}/branches`, { branchIds: boxes.filter((b) => b.box.checked).map((b) => b.id), reason });
          return after(t('admin.staffd.saved'));
        },
      }));
    }
    // Owner report (1 Dec 2026): an operator sees ONLY samples shipped to the laboratories ticked here (K1).
    if (s.roles.includes('lab_operator') && labs.length) {
      const mine = new Set(labs.filter((l) => (l.operators ?? []).some((o) => o.userId === s.id)).map((l) => l.id));
      const boxes = labs.filter((l) => l.active || mine.has(l.id)).map((l) => ({ id: l.id, ...checkbox(`${l.code} · ${l.name} (${l.country})`, mine.has(l.id)) }));
      actions.push(actionForm({
        summary: t('admin.staffd.labs'), intro: t('admin.staffd.labsIntro'), submitLabel: t('admin.staffd.labsSubmit'), reason: false,
        fields: [h('div', { class: 'p-checks', 'data-lab-assignments': '' }, boxes.map((b) => b.wrap))],
        run: async () => {
          for (const b of boxes) {
            if (b.box.checked && !mine.has(b.id)) await api('POST', `/admin/laboratories/${b.id}/operators`, { userId: s.id });
            if (!b.box.checked && mine.has(b.id)) await api('POST', `/admin/laboratories/${b.id}/operators/${s.id}/revoke`, {});
          }
          labs = (await api('GET', '/admin/laboratories')).items;
          return after(t('admin.staffd.saved'));
        },
      }));
    }
    const options = ['active', 'suspended', 'deactivated'].filter((x) => x !== s.status);
    const next = select(options.map((x) => [x, t(`admin.staffd.to.${x}`)]), options[0]);
    actions.push(actionForm({
      summary: t('admin.staffd.status'), intro: t('admin.staffd.statusIntro'), submitLabel: t('admin.staffd.statusSubmit'), danger: true,
      fields: [control(t('admin.staffd.newStatus'), next)],
      run: async (reason) => {
        await api('POST', `/admin/staff/${s.id}/status`, { status: next.value, reason });
        return after(t('admin.staffd.saved'));
      },
    }));
    if (s.invitationPending && s.status === 'active') {
      actions.push(actionForm({
        summary: t('admin.staffd.resend'), intro: t('admin.staffd.resendIntro'), submitLabel: t('admin.staffd.resendSubmit'), reason: false,
        run: async () => { await api('POST', `/admin/staff/${s.id}/resend-invite`, {}); return t('admin.staffd.resent'); },
      }));
    }
  }
  // Phase 7: lost authenticator. Super administrators only, never for their own account; the
  // person signs in again and sets up a new authenticator.
  if (can(session, 'admin.manage') && s.id !== session.id && s.security.mfaEnabled && s.status !== 'deactivated') {
    // K4: a fresh code from the super administrator's own authenticator is required for this sensitive action.
    const codeEl = h('input', { class: 'p-input', inputmode: 'numeric', autocomplete: 'one-time-code', maxlength: 8, dir: 'ltr', 'aria-label': t('admin.staffd.mfaResetCode') });
    actions.push(actionForm({
      summary: t('admin.staffd.mfaReset'), intro: t('admin.staffd.mfaResetIntro'), submitLabel: t('admin.staffd.mfaResetSubmit'), danger: true,
      fields: [h('div', { class: 'p-field' }, h('label', { class: 'p-label' }, t('admin.staffd.mfaResetCode'), codeEl))],
      run: async (reason) => {
        await api('POST', `/admin/staff/${s.id}/mfa-reset`, { reason, code: codeEl.value.trim() });
        return after(t('admin.staffd.mfaResetDone'));
      },
    }));
  }
  const sec = s.security;
  mount(app, adminPage(s.fullName || s.email, null,
    h('p', {}, h('a', { href: pageUrl('admin-staff') }, t('admin.staffd.back'))),
    h('div', { id: 'action-result', 'aria-live': 'polite' }),
    h('div', { class: 'p-grid' },
      card(t('admin.staffd.account'), dl([
        [t('field.email'), ltr(s.email)],
        [t('admin.col.roles'), s.roles.map(roleLabel).join(', ')],
        [t('admin.col.status'), s.invitationPending && s.status === 'active' ? t('admin.staff.pending') : t(`admin.status.${s.status}`)],
        s.statusReason ? [t('admin.col.reason'), s.statusReason] : null,
        [t('admin.staff.branches'), s.branches.length ? s.branches.map(branchText).join(', ') : '–'],
        [t('admin.cust.created'), when(s.createdAt)],
        [t('admin.cust.lastLogin'), when(s.lastLoginAt)],
      ])),
      card(t('admin.staffd.security'), dl([
        [t('admin.staff.mfa'), yesNo(sec.mfaEnabled)],
        [t('admin.staffd.tempLocked'), yesNo(sec.temporarilyLocked)],
        [t('admin.staffd.failed'), String(sec.failedSignIns)],
        [t('admin.staffd.pwChanged'), when(sec.passwordChangedAt)],
        [t('admin.cust.sessions'), String(sec.activeSessions)],
      ]))),
    actions.length ? card(t('admin.regd.actions'), actions) : h('p', { class: 'p-small p-muted' }, t('admin.staffd.readOnly')),
    card(t('admin.staffd.activity'), table([t('admin.col.time'), t('admin.col.event'), t('admin.col.outcome')],
      activity.map((a) => [when(a.occurredAt), auditActionLabel(a.action), t(`admin.outcome.${a.outcome}`)])))));
  focusTitle();
}
