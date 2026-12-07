// Branded TRACED emails in English and Arabic. Table-based HTML with inline styles for email
// clients; every dynamic value is HTML-escaped. Arabic copy needs professional review, and the
// collection instructions are PROVISIONAL until approved by the laboratory/management.
// Registration emails deliberately contain no patient name, date of birth or other patient data.

export type Locale = 'en' | 'ar';
export type TemplateName =
  | 'verify_email' | 'account_exists' | 'reset_password' | 'password_changed' | 'account_setup'
  | 'registration_confirmation' | 'registration_qr_resend' | 'registration_branch_changed'
  | 'sample_received' | 'report_available' | 'recollection_required' | 'report_ready' | 'review_task';

export const SUPPORT_EMAIL = 'info@tracedmena.life';
export const SUPPORT_PHONE = '+966 55 141 5599';
export const QR_CID = 'traced-qr';
// Phase 9: approved TRACED MENA logo, served publicly (no sign-in, outside the pilot gate) from the official domain.
export const LOGO_URL = 'https://www.tracedmena.life/media/traced-mena-logo.png';

type Rendered = { subject: string; text: string; html: string };
type Block =
  | { kind: 'p'; text: string }
  | { kind: 'tracking'; label: string; value: string }
  | { kind: 'qr'; alt: string; caption: string }
  | { kind: 'info'; title: string; lines: string[] }
  | { kind: 'steps'; title: string; items: string[] };
type Copy = { subject: string; preheader: string; heading: string; blocks: Block[]; action?: string };

const T = {
  en: {
    help: 'Need help? Contact us at',
    rights: 'You received this email because of activity on your TRACED account.',
    hello: (name?: string) => (name ? `Dear ${name},` : 'Hello,'),
  },
  ar: {
    help: 'هل تحتاج إلى مساعدة؟ تواصل معنا على',
    rights: 'وصلتك هذه الرسالة بسبب نشاط في حسابك على TRACED.',
    hello: (name?: string) => (name ? `عزيزي/عزيزتي ${name}،` : 'مرحبًا،'),
  },
};

/** 7 Dec 2026: a home visit replaces the first step (no branch to go to; nothing is scheduled at order time). */
const HOME_FIRST = {
  en: 'Keep this QR code ready, on your phone or printed. Wareed will contact you to arrange the visit, and their staff will scan it at your home.',
  ar: 'احتفظ برمز QR هذا جاهزًا، على هاتفك أو مطبوعًا. ستتواصل معك وريد لترتيب الزيارة، وسيمسحه موظفوها في منزلك.',
};
const stepsFor = (locale: Locale, home: boolean) => (home ? [HOME_FIRST[locale], ...INSTRUCTIONS[locale].slice(1)] : INSTRUCTIONS[locale]);

const INSTRUCTIONS = {
  en: [
    'Bring this QR code to the collection branch, on your phone or printed.',
    'The patient must attend in person. A child must be accompanied by the parent or guardian who registered them.',
    'Collection staff will check the QR code and complete identity verification before collecting the hair sample.',
  ],
  ar: [
    'أحضر رمز QR هذا إلى فرع جمع العينة، على هاتفك أو مطبوعًا.',
    'يجب حضور المريض شخصيًا، ويجب أن يرافق الطفلَ وليُّ أمره أو الوصي الذي سجّله.',
    'سيتحقق موظفو جمع العينات من رمز QR ويُكملون التحقق من الهوية قبل جمع عينة الشعر.',
  ],
};

/** Customer-facing collection instructions (also shown in the portal). PROVISIONAL. */
export function collectionInstructions(locale: Locale): string[] {
  return INSTRUCTIONS[locale];
}

// Phase 9 Package 2C: the order confirmation carries the Customer ID, Order ID, order date, order status and a
// Track My Order link. Never questionnaire answers, consent choices or medical findings.
function orderLines(locale: Locale, d: Record<string, string>): string[] {
  const ar = locale === 'ar';
  return [
    d.customerId ? `${ar ? 'رقم العميل' : 'Customer ID'}: ${d.customerId}` : null,
    `${ar ? 'رقم الطلب' : 'Order ID'}: ${d.trackingId}`,
    d.orderDate ? `${ar ? 'تاريخ الطلب' : 'Order date'}: ${d.orderDate}` : null,
    d.orderStatus ? `${ar ? 'حالة الطلب' : 'Order status'}: ${d.orderStatus}` : null,
    d.collectionMethod ? `${ar ? 'طريقة الجمع' : 'Collection method'}: ${d.collectionMethod}` : null,
  ].filter((x): x is string => Boolean(x));
}

function registrationCopy(locale: Locale, d: Record<string, string>, resend: boolean): Copy {
  const branchLines = [d.branchName, d.branchCity, d.branchAddress].filter((x): x is string => Boolean(x));
  // 7 Dec 2026: a Wareed home visit has no branch for the customer; Wareed contacts them (nothing is scheduled yet).
  const home = d.method === 'wareed_home';
  if (locale === 'ar') {
    const where = home
      ? { kind: 'info' as const, title: 'الزيارة المنزلية', lines: ['ستتواصل معك وريد لترتيب زيارتك المنزلية بناءً على الموقع الذي قدّمته.'] }
      : branchLines.length ? { kind: 'info' as const, title: 'فرع جمع العينة', lines: branchLines } : null;
    return {
      subject: resend ? `رمز QR الخاص بطلبك في TRACED – ${d.trackingId}` : `تم تأكيد طلبك في TRACED – ${d.trackingId}`,
      preheader: home ? `رقم الطلب ${d.trackingId}. ستتواصل معك وريد لترتيب زيارتك المنزلية.` : `رقم الطلب ${d.trackingId}. أحضر رمز QR إلى فرع جمع العينة.`,
      heading: resend ? 'رمز QR الخاص بك' : 'تم تأكيد طلبك',
      blocks: [
        { kind: 'p', text: T.ar.hello(d.name) },
        { kind: 'p', text: resend ? 'كما طلبت، هذا رمز QR الخاص بطلبك في TRACED.' : 'شكرًا لك. تم تأكيد طلبك لاختبار TRACED للشعر بنجاح.' },
        { kind: 'tracking', label: 'رقم الطلب', value: d.trackingId! },
        { kind: 'info', title: 'تفاصيل الطلب', lines: orderLines(locale, d) },
        { kind: 'qr', alt: `رمز QR لرقم الطلب ${d.trackingId}`, caption: home ? 'اعرض هذا الرمز على موظفي وريد عند جمع العينة. لا تشاركه مع الآخرين.' : 'اعرض هذا الرمز في فرع جمع العينة. لا تشاركه مع الآخرين.' },
        ...(where ? [where] : []),
        { kind: 'steps', title: 'تعليمات جمع العينة', items: stepsFor('ar', home) },
      ],
      action: 'تتبّع طلبي',
    };
  }
  const where = home
    ? { kind: 'info' as const, title: 'Home visit', lines: ['Wareed will contact you to arrange your home visit based on the location you provided.'] }
    : branchLines.length ? { kind: 'info' as const, title: 'Collection branch', lines: branchLines } : null;
  return {
    subject: resend ? `Your TRACED QR code – ${d.trackingId}` : `Your TRACED order is confirmed – ${d.trackingId}`,
    preheader: home ? `Order ID ${d.trackingId}. Wareed will contact you to arrange your home visit.` : `Order ID ${d.trackingId}. Bring your QR code to the collection branch.`,
    heading: resend ? 'Your QR code' : 'Order confirmed',
    blocks: [
      { kind: 'p', text: T.en.hello(d.name) },
      { kind: 'p', text: resend ? 'As requested, here is the QR code for your TRACED order.' : 'Thank you. Your TRACED hair test order is confirmed.' },
      { kind: 'tracking', label: 'Order ID', value: d.trackingId! },
      { kind: 'info', title: 'Order details', lines: orderLines(locale, d) },
      { kind: 'qr', alt: `QR code for order ID ${d.trackingId}`, caption: home ? 'Show this code to the Wareed staff who collect your sample. Please don’t share it.' : 'Show this code at the collection branch. Please don’t share it.' },
      ...(where ? [where] : []),
      { kind: 'steps', title: 'Collection instructions', items: stepsFor('en', home) },
    ],
    action: 'Track my order',
  };
}

const COPY: Record<TemplateName, (locale: Locale, d: Record<string, string>) => Copy> = {
  verify_email: (l) => l === 'ar'
    ? { subject: 'تأكيد البريد الإلكتروني لحسابك في TRACED', preheader: 'أكّد بريدك الإلكتروني لإكمال إنشاء حسابك.', heading: 'تأكيد بريدك الإلكتروني', blocks: [{ kind: 'p', text: 'مرحبًا بك في TRACED.' }, { kind: 'p', text: 'يرجى تأكيد بريدك الإلكتروني لإكمال إنشاء حسابك. تنتهي صلاحية هذا الرابط خلال 24 ساعة.' }], action: 'تأكيد البريد الإلكتروني' }
    : { subject: 'Verify your TRACED account email', preheader: 'Confirm your email to finish creating your account.', heading: 'Verify your email', blocks: [{ kind: 'p', text: 'Welcome to TRACED.' }, { kind: 'p', text: 'Please confirm your email address to finish creating your account. This link expires in 24 hours.' }], action: 'Verify email' },
  account_exists: (l) => l === 'ar'
    ? { subject: 'محاولة إنشاء حساب TRACED باستخدام بريدك الإلكتروني', preheader: 'لديك حساب بالفعل.', heading: 'لديك حساب بالفعل', blocks: [{ kind: 'p', text: 'تم طلب إنشاء حساب جديد باستخدام هذا البريد الإلكتروني، ولديك حساب TRACED بالفعل.' }, { kind: 'p', text: 'إذا كنت أنت، فسجّل الدخول أو أعد تعيين كلمة المرور. وإن لم تكن أنت، يمكنك تجاهل هذه الرسالة.' }], action: 'تسجيل الدخول' }
    : { subject: 'Someone tried to create a TRACED account with your email', preheader: 'You already have an account.', heading: 'You already have an account', blocks: [{ kind: 'p', text: 'A new account was requested using this email address, but you already have a TRACED account.' }, { kind: 'p', text: 'If this was you, sign in or reset your password. If not, you can ignore this email.' }], action: 'Sign in' },
  reset_password: (l) => l === 'ar'
    ? { subject: 'إعادة تعيين كلمة مرور TRACED', preheader: 'رابط صالح لمدة 30 دقيقة.', heading: 'إعادة تعيين كلمة المرور', blocks: [{ kind: 'p', text: 'تلقّينا طلبًا لإعادة تعيين كلمة المرور. تنتهي صلاحية هذا الرابط خلال 30 دقيقة ويمكن استخدامه مرة واحدة.' }, { kind: 'p', text: 'إذا لم تطلب ذلك، يمكنك تجاهل هذه الرسالة.' }], action: 'إعادة تعيين كلمة المرور' }
    : { subject: 'Reset your TRACED password', preheader: 'This link is valid for 30 minutes.', heading: 'Reset your password', blocks: [{ kind: 'p', text: 'We received a request to reset your password. This link expires in 30 minutes and can be used once.' }, { kind: 'p', text: 'If you did not ask for this, you can ignore this email.' }], action: 'Reset password' },
  password_changed: (l) => l === 'ar'
    ? { subject: 'تم تغيير كلمة مرور TRACED', preheader: 'تم تسجيل خروجك من الأجهزة الأخرى.', heading: 'تم تغيير كلمة المرور', blocks: [{ kind: 'p', text: 'تم تغيير كلمة المرور الخاصة بك للتو وتسجيل خروجك من الأجهزة الأخرى.' }, { kind: 'p', text: `إذا لم تكن أنت، فأعد تعيين كلمة المرور فورًا وتواصل معنا على ${SUPPORT_EMAIL}.` }] }
    : { subject: 'Your TRACED password was changed', preheader: 'You were signed out of other devices.', heading: 'Password changed', blocks: [{ kind: 'p', text: 'Your password was just changed and you were signed out of other devices.' }, { kind: 'p', text: `If this wasn’t you, reset your password now and contact ${SUPPORT_EMAIL}.` }] },
  account_setup: (l) => l === 'ar'
    ? { subject: 'إعداد حساب الموظف في TRACED', preheader: 'اختر كلمة مرور لتفعيل حسابك.', heading: 'إعداد حسابك', blocks: [{ kind: 'p', text: 'أنشأ أحد المسؤولين حسابًا لك في TRACED.' }, { kind: 'p', text: 'اختر كلمة مرور لتفعيله. تنتهي صلاحية هذا الرابط خلال 72 ساعة ويمكن استخدامه مرة واحدة.' }], action: 'تعيين كلمة المرور' }
    : { subject: 'Set up your TRACED staff account', preheader: 'Choose a password to activate your account.', heading: 'Set up your account', blocks: [{ kind: 'p', text: 'An administrator created a TRACED account for you.' }, { kind: 'p', text: 'Choose a password to activate it. This link expires in 72 hours and can be used once.' }], action: 'Set password' },
  // Phase 5: an administrator moved the registration to another collection branch. No patient data.
  registration_branch_changed: (l, d) => l === 'ar'
    ? { subject: `تم تغيير فرع جمع العينة – ${d.trackingId ?? ''}`, preheader: 'يرجى زيارة الفرع الجديد لجمع العينة.', heading: 'تم تغيير فرع جمع العينة',
        blocks: [{ kind: 'p', text: 'تم نقل تسجيلك في TRACED إلى فرع جمع آخر. رقم التتبع ورمز QR الخاص بك لم يتغيرا.' }, { kind: 'tracking', label: 'رقم التتبع', value: d.trackingId ?? '' },
          { kind: 'info', title: 'فرع جمع العينة الجديد', lines: [d.branchName, d.branchCity, d.branchAddress].filter((x): x is string => Boolean(x)) }], action: 'عرض التسجيل' }
    : { subject: `Your collection branch has changed – ${d.trackingId ?? ''}`, preheader: 'Please visit the new branch for your sample collection.', heading: 'Collection branch changed',
        blocks: [{ kind: 'p', text: 'Your TRACED registration has been moved to a different collection branch. Your tracking ID and QR code have not changed.' }, { kind: 'tracking', label: 'Tracking ID', value: d.trackingId ?? '' },
          { kind: 'info', title: 'New collection branch', lines: [d.branchName, d.branchCity, d.branchAddress].filter((x): x is string => Boolean(x)) }], action: 'View registration' },
  // Phase 6 status emails: tracking ID and a link only, no patient or sample details.
  sample_received: (l, d) => l === 'ar'
    ? { subject: `وصلت عينتك إلى المختبر – ${d.trackingId ?? ''}`, preheader: 'سنُبلغك عند توفر التقرير.', heading: 'وصلت عينتك إلى المختبر', blocks: [{ kind: 'p', text: 'استلم المختبر عينتك. يمكنك متابعة حالتها من حسابك.' }, { kind: 'tracking', label: 'رقم التتبع', value: d.trackingId ?? '' }], action: 'عرض التسجيل' }
    : { subject: `Your sample has reached the laboratory – ${d.trackingId ?? ''}`, preheader: 'We will let you know when your report is available.', heading: 'Sample received by the laboratory', blocks: [{ kind: 'p', text: 'The laboratory has received your sample. You can follow its progress in your account.' }, { kind: 'tracking', label: 'Tracking ID', value: d.trackingId ?? '' }], action: 'View registration' },
  report_available: (l, d) => l === 'ar'
    ? { subject: `تقريرك متاح – ${d.trackingId ?? ''}`, preheader: 'سيتم تزويدك بالتقرير عبر قناة التسليم المعتمدة.', heading: 'تقريرك متاح', blocks: [{ kind: 'p', text: 'أصبح تقرير TRACED الخاص بك متاحًا. سيصلك عبر قناة التسليم المعتمدة.' }, { kind: 'tracking', label: 'رقم التتبع', value: d.trackingId ?? '' }], action: 'عرض التسجيل' }
    : { subject: `Your TRACED report is available – ${d.trackingId ?? ''}`, preheader: 'It will be provided through the approved delivery process.', heading: 'Your report is available', blocks: [{ kind: 'p', text: 'Your TRACED report is now available and will be provided through the approved delivery process.' }, { kind: 'tracking', label: 'Tracking ID', value: d.trackingId ?? '' }], action: 'View registration' },
  // Milestone 5: sent only after an authorised release. Generic: no attachment, no findings, levels, scores, answers,
  // consent choices or patient details; the Order ID and a link to My Reports (sign-in required) only.
  report_ready: (l, d) => l === 'ar'
    ? { subject: 'تقرير ترايسد الخاص بك جاهز', preheader: 'سجّل الدخول إلى حسابك لعرض تقريرك.', heading: 'تقريرك جاهز',
        blocks: [{ kind: 'p', text: 'أصبح تقرير ترايسد لطلبك جاهزًا. سجّل الدخول إلى حسابك وافتح قسم «تقاريري» لعرضه أو تنزيله بأمان.' }, { kind: 'tracking', label: 'رقم الطلب', value: d.trackingId ?? '' },
          { kind: 'p', text: 'لأسباب تتعلق بالخصوصية، لا نرسل التقرير أو نتائجه عبر البريد الإلكتروني.' }], action: 'عرض تقاريري' }
    : { subject: 'Your TRACED Report Is Ready', preheader: 'Sign in to your account to view your report.', heading: 'Your report is ready',
        blocks: [{ kind: 'p', text: 'The TRACED report for your order is ready. Sign in to your account and open My Reports to view or download it securely.' }, { kind: 'tracking', label: 'Order ID', value: d.trackingId ?? '' },
          { kind: 'p', text: 'For your privacy, we never send the report or its results by email.' }], action: 'View My Reports' },
  // Revised report workflow: internal notice to a MENA reviewer or physician. Generic text and a link to the staff
  // portal only: no patient, order, kit, laboratory or clinical information.
  review_task: (l) => l === 'ar'
    ? { subject: 'تقرير بانتظار مراجعتك في ترايسد', preheader: 'سجّل الدخول إلى بوابة الموظفين لعرض المهمة.', heading: 'تقرير بانتظار مراجعتك',
        blocks: [{ kind: 'p', text: 'هناك تقرير ينتظر إجراءً منك في قائمة مراجعة التقارير. سجّل الدخول إلى بوابة ترايسد لعرضه.' },
          { kind: 'p', text: 'لا تتضمن هذه الرسالة أي بيانات عن المريض أو التقرير.' }], action: 'فتح مراجعة التقارير' }
    : { subject: 'A TRACED report is waiting for your review', preheader: 'Sign in to the staff portal to see the task.', heading: 'A report is waiting for you',
        blocks: [{ kind: 'p', text: 'A report needs your action in the report review queue. Sign in to the TRACED staff portal to open it.' },
          { kind: 'p', text: 'This message contains no patient or report information.' }], action: 'Open report review' },
  recollection_required: (l, d) => l === 'ar'
    ? { subject: `مطلوب جمع عينة جديدة – ${d.trackingId ?? ''}`, preheader: 'أرسلنا لك رمز QR جديدًا.', heading: 'مطلوب جمع عينة جديدة', blocks: [{ kind: 'p', text: 'نحتاج إلى جمع عينة جديدة لتسجيلك. أرسلنا لك رمز QR جديدًا في رسالة منفصلة؛ يرجى إحضاره إلى فرع جمع العينة. رقم التتبع لم يتغير.' }, { kind: 'tracking', label: 'رقم التتبع', value: d.trackingId ?? '' }], action: 'عرض التسجيل' }
    : { subject: `A new sample is needed – ${d.trackingId ?? ''}`, preheader: 'We have sent you a new QR code.', heading: 'A new sample is needed', blocks: [{ kind: 'p', text: 'We need to collect a new sample for your registration. We have sent you a new QR code in a separate email; please bring it to your collection branch. Your tracking ID is unchanged.' }, { kind: 'tracking', label: 'Tracking ID', value: d.trackingId ?? '' }], action: 'View registration' },
  registration_confirmation: (l, d) => registrationCopy(l, d, false),
  registration_qr_resend: (l, d) => registrationCopy(l, d, true),
};

function esc(s: string): string {
  return s.replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]!);
}

const FONT_EN = "'Helvetica Neue',Helvetica,Arial,sans-serif";
const FONT_AR = 'Tahoma,Arial,sans-serif';

function blockHtml(b: Block, align: string, font: string): string {
  switch (b.kind) {
    case 'p':
      return `<p style="margin:0 0 16px;font:15px/1.6 ${font};color:#201f1a;text-align:${align}">${esc(b.text)}</p>`;
    case 'tracking':
      return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:8px 0 20px"><tr><td style="background:#e3e9d5;border-radius:16px;padding:16px 20px;text-align:center">
<div style="font:13px/1.4 ${font};color:#615e50;margin-bottom:4px">${esc(b.label)}</div>
<div dir="ltr" style="font:600 22px/1.3 'Courier New',Courier,monospace;letter-spacing:1px;color:#201f1a">${esc(b.value)}</div></td></tr></table>`;
    case 'qr':
      return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 20px"><tr><td align="center">
<img src="cid:${QR_CID}" width="220" height="220" alt="${esc(b.alt)}" style="display:block;width:220px;height:220px;border:1px solid #eaeaea;border-radius:12px">
<p style="margin:10px 0 0;font:13px/1.5 ${font};color:#615e50;text-align:center">${esc(b.caption)}</p></td></tr></table>`;
    case 'info':
      return b.lines.length
        ? `<p style="margin:0 0 6px;font:600 14px/1.4 ${font};color:#201f1a;text-align:${align}">${esc(b.title)}</p>
<p style="margin:0 0 20px;font:14px/1.6 ${font};color:#413f32;text-align:${align}">${b.lines.map(esc).join('<br>')}</p>`
        : '';
    case 'steps':
      return `<p style="margin:0 0 6px;font:600 14px/1.4 ${font};color:#201f1a;text-align:${align}">${esc(b.title)}</p>
<ol style="margin:0 0 20px;padding-${align === 'right' ? 'right' : 'left'}:20px;font:14px/1.6 ${font};color:#413f32;text-align:${align}">${b.items.map((i) => `<li style="margin:0 0 6px">${esc(i)}</li>`).join('')}</ol>`;
  }
}

function blockText(b: Block): string {
  switch (b.kind) {
    case 'p': return b.text;
    case 'tracking': return `${b.label}: ${b.value}`;
    case 'qr': return b.caption;
    case 'info': return b.lines.length ? `${b.title}:\n${b.lines.join('\n')}` : '';
    case 'steps': return `${b.title}:\n${b.items.map((i, n) => `${n + 1}. ${i}`).join('\n')}`;
  }
}

export function renderTemplate(name: TemplateName, locale: Locale, data: Record<string, string>): Rendered {
  const copy = COPY[name](locale, data);
  const ar = locale === 'ar';
  const align = ar ? 'right' : 'left';
  const font = ar ? FONT_AR : FONT_EN;
  const t = T[locale];
  const link = data.link;

  const text = [copy.heading, '', ...copy.blocks.map(blockText).filter(Boolean).flatMap((x) => [x, '']), ...(link ? [link, ''] : []), `${t.help} ${SUPPORT_EMAIL} · ${SUPPORT_PHONE}`].join('\n');

  const button = link && copy.action
    ? `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:8px 0 24px"${ar ? ' align="right"' : ''}><tr><td style="background:#201f1a;border-radius:999px">
<a href="${esc(link)}" style="display:inline-block;padding:14px 28px;font:600 15px/1 ${font};color:#ffffff;text-decoration:none">${esc(copy.action)}</a></td></tr></table>`
    : '';

  const html = `<!doctype html>
<html lang="${ar ? 'ar' : 'en'}" dir="${ar ? 'rtl' : 'ltr'}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"><title>${esc(copy.subject)}</title></head>
<body style="margin:0;padding:0;background:#f5f5f5">
<div style="display:none;max-height:0;overflow:hidden;opacity:0">${esc(copy.preheader)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f5f5f5"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;background:#ffffff;border-radius:24px;overflow:hidden">
<tr><td style="padding:24px 32px;border-bottom:1px solid #eaeaea;text-align:${align}"><img src="${LOGO_URL}" width="150" height="39" alt="TRACED MENA" style="display:${ar ? 'inline-block' : 'block'};width:150px;max-width:150px;height:auto;border:0;outline:none;text-decoration:none;font:600 22px/1.2 Georgia,'Times New Roman',serif;color:#201f1a"></td></tr>
<tr><td style="padding:32px 32px 8px">
<h1 style="margin:0 0 20px;font:400 28px/1.2 ${ar ? FONT_AR : "Georgia,'Times New Roman',serif"};color:#201f1a;text-align:${align}">${esc(copy.heading)}</h1>
${copy.blocks.map((b) => blockHtml(b, align, font)).join('\n')}
${button}
</td></tr>
<tr><td style="padding:20px 32px 28px;background:#fafafa;border-top:1px solid #eaeaea">
<p style="margin:0 0 6px;font:13px/1.6 ${font};color:#615e50;text-align:${align}">${esc(t.help)} <a href="mailto:${SUPPORT_EMAIL}" style="color:#201f1a">${SUPPORT_EMAIL}</a> · <span dir="ltr">${SUPPORT_PHONE}</span></p>
<p style="margin:0;font:12px/1.6 ${font};color:#7a7970;text-align:${align}">LinusBio MENA · ${esc(t.rights)}</p>
</td></tr></table></td></tr></table></body></html>`;
  return { subject: copy.subject, text, html };
}

/** Every template kind (used by the admin e-mail monitor and label checks). */
export const TEMPLATES: Readonly<Record<TemplateName, true>> = Object.freeze(Object.fromEntries(Object.keys(COPY).map((k) => [k, true])) as Record<TemplateName, true>);
