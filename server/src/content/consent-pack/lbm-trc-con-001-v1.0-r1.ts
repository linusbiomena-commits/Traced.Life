// TRACED customer consent pack: LBM-TRC-CON-001, transcribed from the approved PDF version 1.0
// ("Traced_Customer_Consent_Pack_Privacy_Notice_Consent_Questionnaire_AR-EN_LBM-TRC-CON-001_v1.0.pdf",
// SHA-256 6e78b0ad…f6df400658, 15 pages). The PDF itself is NOT in this repository.
//
// THIS IS REVISION r1, A DRAFT. It differs from the approved v1.0 in exactly the changes listed in
// CHANGE_HISTORY (owner request, 30 Nov 2026). It must not be presented as the unchanged, legally approved
// version 1.0, and it is used only in the restricted synthetic pilot until legal and clinical confirmation.
// Wording otherwise follows the PDF exactly, including its placeholders in square brackets. "If there is any
// difference, the Arabic text prevails" (pack, cover page).
//
// Arabic was extracted from the PDF with glyph positions (right-to-left order, word gaps, presentation forms
// normalised) and checked against rendered page images. Passages to re-confirm against the Word source when
// it becomes available are listed in docs/phase-9/consent-pack-r1.md.

export type T = { en: string; ar: string };
export type Block =
  | { kind: 'heading'; text: T }
  | { kind: 'para'; num?: string; numAr?: string; text: T }
  | { kind: 'list'; items: { label: string; labelAr: string; text: T }[] }
  | { kind: 'table'; head: T[]; rows: T[][] };

export const PACK = {
  reference: 'LBM-TRC-CON-001',
  sourceVersion: '1.0',
  // r2 (30 Nov 2026): adds the current residential location section to Part C (see CHANGE_HISTORY r2-*). r1 orders keep r1.
  version: '1.0-r2',
  status: 'draft' as const,
  sourceSha256: '6e78b0ade8543ececacf309e2c31d974211c58990d289b2f08e2c5f6df400658',
  sourceFile: 'Traced_Customer_Consent_Pack_Privacy_Notice_Consent_Questionnaire_AR-EN_LBM-TRC-CON-001_v1.0.pdf',
};

export const CHANGE_HISTORY = [
  {
    id: 'r1-1', date: '2026-11-30', requestedBy: 'Owner (LinusBio MENA)', status: 'proposed — needs written DPO + Medical Director approval',
    change: 'Field label "Sex at birth" / "الجنس عند الولادة" replaced by "Gender" / "الجنس" wherever it appears (Part A §2 table and §5.1, Part B C3, Part C §1). The stored value (male/female) is unchanged.',
  },
  {
    id: 'r1-2', date: '2026-11-30', requestedBy: 'Owner (LinusBio MENA)', status: 'proposed — needs legal confirmation',
    change: 'Part B §5 Declaration item 3 ("The information I have given is true to the best of my knowledge" / "المعلومات التي قدّمتها صحيحة على حد علمي") removed from the customer-facing declaration. The required consents C1–C4 are unchanged; no consent identifier is renumbered or removed. The former portal "accuracy declaration" consent type is retired for new orders; historical records are kept.',
  },
  {
    id: 'r2-1', date: '2026-11-30', requestedBy: 'Owner (LinusBio MENA)', status: 'proposed — presentation only',
    change: 'Customer-facing numbering: "1. Consent form for the Traced™ test", "2. Privacy Notice: how we use your information", "3. Customer questionnaire" (Part A/B/C prefixes removed on screen; cross-references "(Part A)" shown as "(section 2)"). The archived approved PDF and this transcription keep the original wording.',
  },
  {
    id: 'r2-2', date: '2026-11-30', requestedBy: 'Owner (LinusBio MENA)', status: 'proposed — questionnaire amendment, needs DPO + legal approval before real use',
    change: 'Part C gains a "Current residential location" section (country of residence, region, city, optional district; the existing home postal code is reused, not duplicated). Privacy Notice §2 table ("Sample information" / "Lifestyle questionnaire" rows) and §5.1 (what is sent to the laboratory) would need corresponding updates if location data is collected or shared.',
  },
  {
    id: 'r2-3', date: '2026-11-30', requestedBy: 'Owner (LinusBio MENA)', status: 'proposed — pilot only',
    change: 'Birth month and year (no day) in the restricted pilot instead of the full date in Part C §1; expanded laboratory access to section 1 answers, lifestyle answers (Q1–Q10) and country / region / city / postal code in the synthetic pilot. The approved pack keeps lifestyle answers in Saudi Arabia and sends only coded sample information overseas: real-patient use needs written DPO, legal and clinical approval.',
  },
];

const TM = '™';

// ---------------------------------------------------------------------------------------------
// PART A — PRIVACY NOTICE
// ---------------------------------------------------------------------------------------------
export const PRIVACY_NOTICE: { title: T; blocks: Block[] } = {
  title: { en: 'Part A — Privacy Notice: how we use your information', ar: 'الجزء (أ) — إشعار الخصوصية: كيف نستخدم معلوماتك' },
  blocks: [
    { kind: 'para', text: {
      en: `This notice explains, in simple language, what information we collect for the Traced${TM} test, why we need it, who sees it, where it goes and what your rights are under the Saudi Personal Data Protection Law (PDPL) and its regulations. Please read it before you agree to the test.`,
      ar: `يوضّح هذا الإشعار بلغة مبسّطة المعلومات التي نجمعها لفحص “ترايسد${TM}”، وسبب حاجتنا إليها، ومن يطّلع عليها، وأين تُرسل، وحقوقك بموجب نظام حماية البيانات الشخصية في المملكة العربية السعودية ولوائحه. يُرجى قراءته قبل الموافقة على الفحص.` } },

    { kind: 'heading', text: { en: '1. Who is responsible for your information', ar: '1. الجهة المسؤولة عن معلوماتك' } },
    { kind: 'para', num: '1.1', numAr: '1-1', text: {
      en: 'Linus Bio MENA Company (CR 7053573957), Building 3814, Saud Ibn Abdulaziz Ibn Muhammad Branch, Al Muruj District, Riyadh 12286, is the controller of your information for the Traced test. This means we decide how it is used and we are responsible for protecting it.',
      ar: 'شركة لينوس بيو مينا (السجل التجاري 7053573957)، مبنى 3814، شارع سعود بن عبدالعزيز بن محمد الفرعي، حي المروج، الرياض 12286، هي جهة التحكم في معلوماتك الخاصة بفحص “ترايسد”؛ أي إننا نحدد طريقة استخدامها ونتحمّل مسؤولية حمايتها.' } },
    { kind: 'para', num: '1.2', numAr: '1-2', text: {
      en: 'Wareed Health Company (CR 7024162278) sells the test, takes your sample and gives you your report in the Wareed app. Wareed handles your Traced information only on our written instructions. Wareed is separately responsible for its own booking, payment and medical records, including notes made by its doctors.',
      ar: 'شركة وريد الصحية (السجل التجاري 7024162278) تبيع الفحص وتأخذ عيّنتك وتُتيح لك تقريرك في تطبيق وريد. وتتعامل وريد مع معلوماتك الخاصة بفحص “ترايسد” وفق تعليماتنا المكتوبة فقط. وتكون وريد مسؤولة بصفة مستقلة عن سجلات الحجز والدفع والسجلات الطبية الخاصة بها، بما في ذلك الملاحظات التي يدوّنها أطباؤها.' } },
    { kind: 'para', num: '1.3', numAr: '1-3', text: {
      en: 'Linus Biotechnology, Inc., North Brunswick, New Jersey, United States, is the laboratory that analyses your hair sample. It receives your sample with a Kit ID code and a few details needed for the analysis. It does not receive your name, ID number, phone number or email.',
      ar: 'لينوس بايوتكنولوجي إنك، نورث برونزويك، ولاية نيوجيرسي، الولايات المتحدة الأمريكية، هي المختبر الذي يحلّل عيّنة شعرك. وتتسلّم العيّنة مقترنةً برقم تعريف العدّة وبعض التفاصيل اللازمة للتحليل، ولا تتسلّم اسمك أو رقم هويتك أو رقم جوالك أو بريدك الإلكتروني.' } },
    { kind: 'para', num: '1.4', numAr: '1-4', text: {
      en: 'Data Protection Officer. For any question or request about your information, contact our Data Protection Officer: email: LinusBio@KaRama.Tech, telephone +966554322699, or write to the address in paragraph 1.1.',
      ar: 'مسؤول حماية البيانات. لأي استفسار أو طلب يتعلق بمعلوماتك، تواصل مع مسؤول حماية البيانات لدينا: البريد الإلكتروني LinusBio@KaRama.Tech، الهاتف +966554322699، أو راسلنا على العنوان الوارد في الفقرة (1-1).' } },

    { kind: 'heading', text: { en: '2. What information we collect', ar: '2. المعلومات التي نجمعها' } },
    { kind: 'table',
      head: [{ en: 'Information', ar: 'المعلومات' }, { en: 'Examples', ar: 'أمثلة' }, { en: 'Required or optional', ar: 'إلزامية أم اختيارية' }],
      rows: [
        [{ en: 'Identity and contact', ar: 'الهوية وبيانات التواصل' }, { en: 'Full name as on ID, mobile number, email', ar: 'الاسم الكامل كما في الهوية، ورقم الجوال، والبريد الإلكتروني' }, { en: 'Required, to book the test and send your report', ar: 'إلزامية، لحجز الفحص وإرسال تقريرك' }],
        [{ en: 'Identity check', ar: 'التحقق من الهوية' }, { en: 'Your ID is checked by staff. The ID number is not written on the form or sent to the laboratory', ar: 'يتحقق الموظف من هويتك، ولا يُكتب رقم الهوية في النموذج ولا يُرسل إلى المختبر' }, { en: 'Required, to make sure the sample and report belong to you', ar: 'إلزامية، للتأكد من أن العيّنة والتقرير يخصك' }],
        // r1-1: "sex at birth" -> "gender".
        [{ en: 'Sample information', ar: 'معلومات العيّنة' }, { en: 'Kit ID, gender, date of birth, collection date, recent hair treatments, home postal code', ar: 'رقم تعريف العدّة، والجنس، وتاريخ الميلاد، وتاريخ الجمع، ومعالجات الشعر الحديثة، والرمز البريدي للمنزل' }, { en: 'Required by the laboratory to analyse the sample', ar: 'يطلبها المختبر لتحليل العيّنة' }],
        [{ en: 'Your hair sample', ar: 'عيّنة شعرك' }, { en: 'A small amount of scalp hair', ar: 'كمية صغيرة من شعر فروة الرأس' }, { en: 'Required for the test', ar: 'إلزامية لإجراء الفحص' }],
        [{ en: 'Lifestyle questionnaire', ar: 'استبيان نمط الحياة' }, { en: 'Where you live, water, smoke, incense, cosmetics, diet, work, home, supplements, some health conditions', ar: 'مكان السكن، والمياه، والتدخين، والبخور، ومستحضرات التجميل، والغذاء، والعمل، والمنزل، والمكملات، وبعض الحالات الصحية' }, { en: 'Optional. It helps the doctor understand your results', ar: 'اختياري، ويساعد الطبيب على فهم نتائجك' }],
        [{ en: 'Results', ar: 'النتائج' }, { en: 'Traced Score, element levels, timeline and guidance', ar: 'درجة “ترايسد”، ومستويات العناصر، والخط الزمني، والإرشادات' }, { en: 'Created by the laboratory', ar: 'يصدرها المختبر' }],
        [{ en: 'Parent or guardian', ar: 'الوالد أو الولي' }, { en: 'Name, relationship and a check of guardianship, for a customer under 18', ar: 'الاسم وصلة القرابة والتحقق من الولاية، للعميل دون 18 عاماً' }, { en: 'Required for a customer under 18', ar: 'إلزامية للعميل دون 18 عاماً' }],
        [{ en: 'Consent records', ar: 'سجلات الموافقة' }, { en: 'What you agreed to, when and how, and the version of this pack', ar: 'ما وافقت عليه، ومتى، وبأي وسيلة، وإصدار هذه المجموعة' }, { en: 'Required by law', ar: 'يشترطها النظام' }],
      ] },
    { kind: 'para', text: {
      en: 'Health information, the hair sample, your answers about health and your results are sensitive data under the PDPL. We process them only with your explicit consent and with extra protection.',
      ar: 'تُعدّ المعلومات الصحية وعيّنة الشعر وإجاباتك عن صحتك ونتائجك بيانات حساسة بموجب نظام حماية البيانات الشخصية، ولا نعالجها إلا بموافقتك الصريحة ومع حماية إضافية.' } },

    { kind: 'heading', text: { en: '3. Why we use it and on what legal basis', ar: '3. أغراض الاستخدام والأساس النظامي' } },
    { kind: 'table',
      head: [{ en: 'Purpose', ar: 'الغرض' }, { en: 'Legal basis', ar: 'الأساس النظامي' }],
      rows: [
        [{ en: 'To provide the test you ordered: book it, take and track the sample, analyse it and give you the report', ar: 'تقديم الفحص الذي طلبته: حجزه، وأخذ العيّنة وتتبّعها، وتحليلها، وتسليمك التقرير' }, { en: 'Your explicit consent, and the service agreement you enter into when you buy the test', ar: 'موافقتك الصريحة، واتفاقية الخدمة التي تبرمها عند شراء الفحص' }],
        [{ en: 'To send your coded sample and sample information to the laboratory in the United States', ar: 'إرسال عيّنتك المرمّزة ومعلومات العيّنة إلى المختبر في الولايات المتحدة الأمريكية' }, { en: 'Your explicit consent, and performance of the service you asked for (PDPL Article 29)', ar: 'موافقتك الصريحة، وتنفيذ الخدمة التي طلبتها (المادة التاسعة والعشرون من النظام)' }],
        [{ en: 'To have a doctor review the report of a customer under 18, or offer an adult a doctor consultation when the report shows a toxic element at a mainly High level', ar: 'مراجعة الطبيب لتقرير العميل دون 18 عاماً، أو عرض استشارة طبية على البالغ إذا أظهر تقريره عنصراً ساماً بمستوى مرتفع في الغالب' }, { en: 'Your explicit consent', ar: 'موافقتك الصريحة' }],
        [{ en: 'To answer your questions and complaints, and to check the quality of the service', ar: 'الرد على استفساراتك وشكاواك، ومراقبة جودة الخدمة' }, { en: 'The service agreement', ar: 'اتفاقية الخدمة' }],
        [{ en: 'To keep records that the law requires (for example consent, invoices and sample records)', ar: 'الاحتفاظ بالسجلات التي يشترطها النظام (مثل الموافقات والفواتير وسجلات العيّنات)' }, { en: 'Legal obligation', ar: 'الالتزام النظامي' }],
        [{ en: 'To use your de-identified results and leftover sample for research and test improvement', ar: 'استخدام نتائجك والعيّنة المتبقية بعد إزالة ما يدل على هويتك للبحث وتحسين الفحص' }, { en: 'Only if you choose Yes in Optional Choice O1', ar: 'فقط إذا اخترت “نعم” في الخيار الاختياري (O1)' }],
        [{ en: 'To send you news and offers about Traced', ar: 'إرسال الأخبار والعروض المتعلقة بـ“ترايسد”' }, { en: 'Only if you choose Yes in Optional Choices O2 or O3', ar: 'فقط إذا اخترت “نعم” في الخيار الاختياري (O2) أو (O3)' }],
      ] },
    { kind: 'para', num: '3.1', numAr: '3-1', text: {
      en: 'We use your information only for these purposes. If we ever want to use it for a new purpose, we will tell you first and ask for your consent where the law requires it.',
      ar: 'لا نستخدم معلوماتك إلا لهذه الأغراض. وإذا رغبنا في استخدامها لغرض جديد، فسنُبلغك أولًا ونطلب موافقتك متى اشترط النظام ذلك.' } },
    { kind: 'para', num: '3.2', numAr: '3-2', text: {
      en: 'We do not sell your information. We do not use it for profiling or for decisions about insurance, employment or credit.',
      ar: 'لا نبيع معلوماتك، ولا نستخدمها لإنشاء ملفات تعريفية أو لاتخاذ قرارات تتعلق بالتأمين أو التوظيف أو الائتمان.' } },
    { kind: 'para', num: '3.3', numAr: '3-3', text: {
      en: 'Your Traced Score is calculated by the laboratory’s software. It gives you information only. No decision that affects your rights is made about you by automated means alone.',
      ar: 'تُحسب درجة “ترايسد” ببرنامج المختبر، وهي لأغراض معلوماتية فقط، ولا يُتخذ بشأنك أي قرار يمسّ حقوقك بالمعالجة الآلية وحدها.' } },

    { kind: 'heading', text: { en: '4. Who sees your information', ar: '4. من يطّلع على معلوماتك' } },
    { kind: 'list', items: [
      { label: '(a)', labelAr: '(أ)', text: { en: 'Named, trained staff of Linus Bio MENA who need it for your test. Access to health information is limited to the smallest number of people needed.', ar: 'موظفون مسمّون ومدرّبون لدى لينوس بيو مينا يحتاجون إليها لإجراء فحصك، مع قصر الاطلاع على المعلومات الصحية على أقل عدد لازم من الأشخاص.' } },
      { label: '(b)', labelAr: '(ب)', text: { en: 'Wareed staff who sell the test, take the sample, support you and deliver your report, and Wareed doctors when a doctor review or consultation is needed.', ar: 'موظفو وريد الذين يبيعون الفحص ويأخذون العيّنة ويقدّمون لك الدعم ويُتيحون تقريرك، وأطباء وريد عند الحاجة إلى مراجعة طبية أو استشارة.' } },
      { label: '(c)', labelAr: '(ج)', text: { en: 'Linus Biotechnology, Inc., which receives only the coded information described in Section 5.', ar: 'لينوس بايوتكنولوجي إنك، التي لا تتسلّم إلا المعلومات المرمّزة المبيّنة في القسم (5).' } },
      { label: '(d)', labelAr: '(د)', text: { en: 'Service providers who work for us under written contracts: the courier, who sees the Kit ID only; Wareed’s payment provider; and our IT and hosting providers in Saudi Arabia.', ar: 'مقدّمو الخدمات الذين يعملون لصالحنا بموجب عقود مكتوبة: شركة الشحن التي لا ترى إلا رقم تعريف العدّة، ومزوّد خدمة الدفع لدى وريد، ومزوّدو خدمات تقنية المعلومات والاستضافة لدينا داخل المملكة.' } },
      { label: '(e)', labelAr: '(هـ)', text: { en: 'Government authorities, only where the law requires it. We record every such disclosure.', ar: 'الجهات الحكومية، فقط عندما يشترط النظام ذلك، مع توثيق كل إفصاح من هذا النوع.' } },
    ] },

    { kind: 'heading', text: { en: '5. Transfer of your sample and information outside Saudi Arabia', ar: '5. نقل عيّنتك ومعلوماتك إلى خارج المملكة' } },
    // r1-1: "sex at birth" -> "gender".
    { kind: 'para', num: '5.1', numAr: '5-1', text: {
      en: 'What is sent. Your hair sample and the following sample information: Kit ID, gender, date of birth, collection date, recent hair treatments and home postal code. Your name, ID number, mobile number, email and lifestyle answers are not sent.',
      ar: 'ما يُرسل. عيّنة شعرك ومعلومات العيّنة التالية: رقم تعريف العدّة، والجنس، وتاريخ الميلاد، وتاريخ الجمع، ومعالجات الشعر الحديثة، والرمز البريدي للمنزل. ولا يُرسل اسمك أو رقم هويتك أو رقم جوالك أو بريدك الإلكتروني أو إجاباتك عن نمط الحياة.' } },
    { kind: 'para', num: '5.2', numAr: '5-2', text: {
      en: 'Why. The test is performed only in Linus Biotechnology’s laboratory in the United States. Without this transfer the test cannot be done.',
      ar: 'السبب. لا يُجرى الفحص إلا في مختبر لينوس بايوتكنولوجي في الولايات المتحدة الأمريكية، ولا يمكن إجراؤه دون هذا النقل.' } },
    { kind: 'para', num: '5.3', numAr: '5-3', text: {
      en: 'How it is protected. We send only the minimum information needed. The transfer is made under a written data transfer agreement with Linus Biotechnology based on the Standard Contractual Clauses issued by the Saudi Data and Artificial Intelligence Authority (SDAIA), after a transfer risk assessment. Information is encrypted in transit. Only Linus Bio MENA in Saudi Arabia can link the Kit ID to your name.',
      ar: 'كيفية الحماية. لا نرسل إلا الحد الأدنى من المعلومات اللازمة. ويتم النقل بموجب اتفاقية مكتوبة لنقل البيانات مع لينوس بايوتكنولوجي قائمة على البنود التعاقدية القياسية الصادرة عن الهيئة السعودية للبيانات والذكاء الاصطناعي (سدايا)، وبعد إجراء تقييم لمخاطر النقل. وتُشفَّر المعلومات أثناء النقل، ولا يستطيع ربط رقم تعريف العدّة باسمك إلا لينوس بيو مينا داخل المملكة.' } },
    { kind: 'para', num: '5.4', numAr: '5-4', text: {
      en: 'What comes back. The laboratory sends the report back to Linus Bio MENA against the Kit ID. We add your name and an Arabic summary in Saudi Arabia before the report is released to you.',
      ar: 'ما يعود. يُرسل المختبر التقرير إلى لينوس بيو مينا مقترناً برقم تعريف العدّة، ونضيف اسمك وملخصاً باللغة العربية داخل المملكة قبل إتاحة التقرير لك.' } },

    { kind: 'heading', text: { en: '6. Your hair sample', ar: '6. عيّنة شعرك' } },
    { kind: 'para', num: '6.1', numAr: '6-1', text: {
      en: 'Your sample is used only to measure the 15 elements of the Traced test. No DNA or genetic testing is performed.',
      ar: 'لا تُستخدم عيّنتك إلا لقياس العناصر الخمسة عشر التي يشملها فحص “ترايسد”. ولا يُجرى أي فحص للحمض النووي أو أي فحص جيني.' } },
    { kind: 'para', num: '6.2', numAr: '6-2', text: {
      en: 'If you choose Yes in Optional Choice O1, the leftover sample may be kept by the laboratory in de-identified form and used for quality, research and test improvement. If you choose No, the leftover sample is destroyed securely after the laboratory’s quality-control period, and no later than [ninety (90)] days after your report is issued.',
      ar: 'إذا اخترت “نعم” في الخيار الاختياري (O1)، يجوز للمختبر الاحتفاظ بالعيّنة المتبقية بعد إزالة ما يدل على هويتك واستخدامها لأغراض الجودة والبحث وتحسين الفحص. وإذا اخترت “لا”، تُتلف العيّنة المتبقية بصورة آمنة بعد انتهاء فترة مراقبة الجودة في المختبر، وفي موعد أقصاه [تسعون (90)] يوماً من إصدار تقريرك.' } },

    { kind: 'heading', text: { en: '7. How long we keep your information', ar: '7. مدة الاحتفاظ بمعلوماتك' } },
    { kind: 'table',
      head: [{ en: 'Record', ar: 'السجل' }, { en: 'How long', ar: 'مدة الاحتفاظ' }],
      rows: [
        [{ en: 'Sample register, consent forms and reports', ar: 'سجل العيّنات ونماذج الموافقة والتقارير' }, { en: 'Ten (10) years from the report date, or longer if the law requires, then securely destroyed or anonymised', ar: 'عشر (10) سنوات من تاريخ التقرير، أو مدة أطول إذا اشترط النظام ذلك، ثم تُتلف بصورة آمنة أو تُزال منها البيانات الدالة على الهوية' }],
        [{ en: 'Paper questionnaire (Kit ID only)', ar: 'الاستبيان الورقي (برقم تعريف العدّة فقط)' }, { en: 'Securely destroyed once entered into the system and checked', ar: 'يُتلف بصورة آمنة بعد إدخاله في النظام ومراجعته' }],
        [{ en: 'Contact details used for news and offers', ar: 'بيانات التواصل المستخدمة للأخبار والعروض' }, { en: 'Until you withdraw consent', ar: 'حتى تسحب موافقتك' }],
        [{ en: 'Leftover hair sample', ar: 'عيّنة الشعر المتبقية' }, { en: 'See Section 6.2', ar: 'انظر الفقرة (6-2)' }],
        [{ en: 'Payment and invoice records (Wareed)', ar: 'سجلات الدفع والفواتير (لدى وريد)' }, { en: 'As required by tax law', ar: 'وفق ما تشترطه الأنظمة الضريبية' }],
      ] },

    { kind: 'heading', text: { en: '8. How we protect your information', ar: '8. كيف نحمي معلوماتك' } },
    { kind: 'para', text: {
      en: 'We keep your information in systems hosted in Saudi Arabia, with named role-based access, strong passwords, multi-factor sign-in, encryption, audit logs and confidentiality undertakings for staff. Samples and laboratory documents carry the Kit ID only. The sample register is never sent by email or messaging apps, and paper forms are kept in locked storage.',
      ar: 'نحفظ معلوماتك في أنظمة مستضافة داخل المملكة العربية السعودية، مع صلاحيات وصول مسمّاة حسب الدور، وكلمات مرور قوية، وتسجيل دخول متعدد العوامل، وتشفير، وسجلات تدقيق، وتعهدات بالسرية من الموظفين. ولا تحمل العيّنات ومستندات المختبر إلا رقم تعريف العدّة. ولا يُرسل سجل العيّنات مطلقاً بالبريد الإلكتروني أو تطبيقات المراسلة، وتُحفظ النماذج الورقية في أماكن مقفلة.' } },

    { kind: 'heading', text: { en: '9. Your rights', ar: '9. حقوقك' } },
    { kind: 'para', text: { en: 'Under the PDPL you have the right to:', ar: 'بموجب نظام حماية البيانات الشخصية، يحق لك:' } },
    { kind: 'list', items: [
      { label: '(a)', labelAr: '(أ)', text: { en: 'be informed about how and why your information is used (this notice);', ar: 'العلم بكيفية استخدام معلوماتك وسبب ذلك (وهو هذا الإشعار)؛' } },
      { label: '(b)', labelAr: '(ب)', text: { en: 'access your information;', ar: 'الوصول إلى معلوماتك؛' } },
      { label: '(c)', labelAr: '(ج)', text: { en: 'receive a copy of your information in a clear, readable format;', ar: 'الحصول على نسخة من معلوماتك بصيغة واضحة ومقروءة؛' } },
      { label: '(d)', labelAr: '(د)', text: { en: 'ask us to correct, complete or update your information;', ar: 'طلب تصحيح معلوماتك أو استكمالها أو تحديثها؛' } },
      { label: '(e)', labelAr: '(هـ)', text: { en: 'ask us to destroy information we no longer need, unless the law requires us to keep it;', ar: 'طلب إتلاف المعلومات التي لم تعد لنا حاجة إليها، ما لم يشترط النظام الاحتفاظ بها؛' } },
      { label: '(f)', labelAr: '(و)', text: { en: 'withdraw any consent at any time (Section 10); and', ar: 'سحب أي موافقة في أي وقت (القسم 10)؛' } },
      { label: '(g)', labelAr: '(ز)', text: { en: 'complain to the Saudi Data and Artificial Intelligence Authority (Section 13).', ar: 'تقديم شكوى إلى الهيئة السعودية للبيانات والذكاء الاصطناعي (القسم 13).' } },
    ] },
    { kind: 'para', text: {
      en: 'To use a right, complete Part D or contact our Data Protection Officer. We may ask you to confirm your identity. We will reply within thirty (30) days. If we need more time, we will tell you why, and the extension will not exceed another thirty (30) days.',
      ar: 'لممارسة أي حق، املأ الجزء (د) أو تواصل مع مسؤول حماية البيانات لدينا. وقد نطلب منك تأكيد هويتك. وسنرد خلال ثلاثين (30) يوماً، وإذا احتجنا إلى وقت إضافي فسنُبلغك بالسبب، ولن يتجاوز التمديد ثلاثين (30) يوماً أخرى.' } },

    { kind: 'heading', text: { en: '10. Withdrawing your consent', ar: '10. سحب موافقتك' } },
    { kind: 'para', num: '10.1', numAr: '10-1', text: {
      en: 'You may withdraw any consent at any time, free of charge, using Part D, the Wareed app or by contacting our Data Protection Officer. Withdrawing is as easy as giving consent.',
      ar: 'يجوز لك سحب أي موافقة في أي وقت ودون مقابل، باستخدام الجزء (د) أو تطبيق وريد أو بالتواصل مع مسؤول حماية البيانات لدينا. وسحب الموافقة بسهولة منحها نفسها.' } },
    { kind: 'para', num: '10.2', numAr: '10-2', text: {
      en: 'If you withdraw a required consent before your sample is handed to the courier, your test is cancelled and refunded under the refund policy. If you withdraw after that, the analysis may already have been done and cannot be undone; we will stop any further processing that is not required by law, and we will not use your information for any new purpose.',
      ar: 'إذا سحبت موافقة إلزامية قبل تسليم عيّنتك إلى شركة الشحن، يُلغى فحصك ويُرد المبلغ وفق سياسة الاسترداد. وإذا سحبتها بعد ذلك، فقد يكون التحليل قد أُجري ولا يمكن التراجع عنه، وسنوقف أي معالجة لاحقة لا يشترطها النظام، ولن نستخدم معلوماتك لأي غرض جديد.' } },
    { kind: 'para', num: '10.3', numAr: '10-3', text: {
      en: 'Withdrawing an optional choice (O1, O2 or O3) does not affect your test. Processing carried out before you withdraw remains lawful.',
      ar: 'لا يؤثر سحب أي خيار اختياري (O1 أو O2 أو O3) على فحصك. وتظل المعالجة التي تمت قبل السحب نظامية.' } },

    { kind: 'heading', text: { en: '11. Customers under 18', ar: '11. العملاء دون 18 عاماً' } },
    { kind: 'para', text: {
      en: 'A parent or legal guardian must give consent for a customer under 18 and must act in the child’s best interests. Staff check the guardian’s ID and their relationship to the child. A doctor reviews every child’s report before it is released. When the child reaches 18, they may exercise the rights in Section 9 themselves.',
      ar: 'يجب أن يمنح الوالد أو الولي النظامي الموافقة عن العميل الذي يقل عمره عن 18 عاماً، وأن يتصرف بما يحقق مصلحة الطفل الفضلى. ويتحقق الموظف من هوية الولي وصلته بالطفل. ويراجع الطبيب تقرير كل طفل قبل إتاحته. وعند بلوغ الطفل 18 عاماً، يحق له ممارسة الحقوق الواردة في القسم (9) بنفسه.' } },

    { kind: 'heading', text: { en: '12. If something goes wrong', ar: '12. إذا حدث خلل' } },
    { kind: 'para', text: {
      en: 'If a data breach occurs, we will notify SDAIA as the law requires and will inform you without delay if the breach could harm you, with advice on steps you can take.',
      ar: 'إذا وقع تسرّب للبيانات، فسنُبلغ الهيئة السعودية للبيانات والذكاء الاصطناعي وفق ما يشترطه النظام، وسنُبلغك دون تأخير إذا كان من شأن التسرّب أن يلحق بك ضرراً، مع إرشادك إلى الخطوات التي يمكنك اتخاذها.' } },

    { kind: 'heading', text: { en: '13. Questions and complaints', ar: '13. الاستفسارات والشكاوى' } },
    { kind: 'para', text: {
      en: 'Please contact our Data Protection Officer first. If you are not satisfied, you may submit a complaint to the Saudi Data and Artificial Intelligence Authority (SDAIA) through its official channels.',
      ar: 'يُرجى التواصل أولًا مع مسؤول حماية البيانات لدينا. وإذا لم تكن راضياً، يحق لك تقديم شكوى إلى الهيئة السعودية للبيانات والذكاء الاصطناعي (سدايا) عبر قنواتها الرسمية.' } },

    { kind: 'heading', text: { en: '14. Changes to this notice', ar: '14. التعديلات على هذا الإشعار' } },
    { kind: 'para', text: {
      en: 'This is version 1.0 of this notice, effective [1 December 2026]. If we change it in a way that affects you, we will tell you before the change applies. Previous versions are kept on file.',
      ar: 'هذا هو الإصدار 1.0 من هذا الإشعار، ويسري اعتباراً من [1 ديسمبر 2026م]. وإذا عدّلناه بما يؤثر عليك، فسنُبلغك قبل سريان التعديل. ونحتفظ بالإصدارات السابقة.' } },
  ],
};

// ---------------------------------------------------------------------------------------------
// PART B — CONSENT FORM
// ---------------------------------------------------------------------------------------------
export const CONSENT_FORM = {
  title: { en: `Part B — Consent form for the Traced${TM} test`, ar: `الجزء (ب) — نموذج الموافقة على فحص “ترايسد${TM}”` },
  intro: {
    en: 'Please read the Privacy Notice (Part A) first. Ask the staff member about anything that is not clear. You may take time to decide.',
    ar: 'يُرجى قراءة إشعار الخصوصية (الجزء أ) أولًا، والاستفسار من الموظف عن أي أمر غير واضح. ويمكنك أخذ الوقت الكافي لاتخاذ قرارك.',
  },
  keyFactsTitle: { en: '1. Key facts about Traced', ar: '1. معلومات أساسية عن “ترايسد”' },
  keyFacts: [
    { label: '(a)', labelAr: '(أ)', text: { en: 'Traced measures 15 elements (for example lead, cadmium, zinc and magnesium) in a small hair sample and compares them with a global reference database. It reflects about 30 days of exposure.', ar: 'يقيس “ترايسد” خمسة عشر (15) عنصراً (مثل الرصاص والكادميوم والزنك والمغنيسيوم) في عيّنة صغيرة من الشعر، ويقارنها بقاعدة بيانات مرجعية عالمية، ويعكس التعرّض خلال نحو ثلاثين (30) يوماً.' } },
    { label: '(b)', labelAr: '(ب)', text: { en: 'Traced gives information for education and wellness. It does not diagnose, treat, cure or prevent any disease and does not replace medical advice. It has not been evaluated or approved by the US Food and Drug Administration.', ar: 'يقدّم “ترايسد” معلومات لأغراض تثقيفية وللعافية. ولا يشخّص أي مرض ولا يعالجه ولا يشفي منه ولا يقي منه، ولا يغني عن المشورة الطبية. ولم تقيّمه أو تعتمده إدارة الغذاء والدواء الأمريكية.' } },
    { label: '(c)', labelAr: '(ج)', text: { en: 'The sample is taken from the back of the head, close to the scalp. It is painless and takes about five minutes.', ar: 'تؤخذ العيّنة من مؤخرة الرأس قريباً من فروة الرأس، دون ألم، وتستغرق نحو خمس دقائق.' } },
    { label: '(d)', labelAr: '(د)', text: { en: 'Your sample is analysed in the United States with a Kit ID code. No DNA or genetic testing is performed.', ar: 'تُحلَّل عيّنتك في الولايات المتحدة الأمريكية برمز رقم تعريف العدّة، ولا يُجرى أي فحص للحمض النووي أو أي فحص جيني.' } },
    { label: '(e)', labelAr: '(هـ)', text: { en: 'Your report is usually ready in about four weeks, in the Wareed app, in English with an Arabic summary.', ar: 'يكون تقريرك جاهزاً عادةً خلال نحو أربعة أسابيع في تطبيق وريد، باللغة الإنجليزية مع ملخص باللغة العربية.' } },
    { label: '(f)', labelAr: '(و)', text: { en: 'A doctor reviews every report of a customer under 18 before release. If an adult’s report shows a toxic element at a mainly High level, Wareed will offer a doctor consultation. Do not change any medicine or supplement because of the report alone.', ar: 'يراجع الطبيب كل تقرير لعميل دون 18 عاماً قبل إتاحته. وإذا أظهر تقرير البالغ عنصراً ساماً بمستوى مرتفع في الغالب، تعرض عليه وريد استشارة طبية. ولا تغيّر أي دواء أو مكمل غذائي بناءً على التقرير وحده.' } },
    { label: '(g)', labelAr: '(ز)', text: { en: 'If you have severe symptoms at any time, such as severe abdominal pain, confusion, fits or fainting, seek emergency care (997). This test is not for that purpose.', ar: 'إذا شعرت في أي وقت بأعراض شديدة، مثل ألم شديد في البطن أو تشوّش ذهني أو تشنجات أو إغماء، فاطلب الرعاية الطارئة (997)؛ فهذا الفحص ليس لهذا الغرض.' } },
    { label: '(h)', labelAr: '(ح)', text: { en: 'Taking the test is voluntary.', ar: 'إجراء الفحص اختياري.' } },
  ],
  requiredTitle: { en: '3. Required consents', ar: '3. الموافقات الإلزامية' },
  requiredIntro: {
    en: 'The test can only go ahead if you tick all four boxes. You may withdraw any consent later (Privacy Notice, Section 10).',
    ar: 'لا يمكن إجراء الفحص إلا إذا وضعت علامة على المربعات الأربعة جميعها. ويجوز لك سحب أي موافقة لاحقاً (إشعار الخصوصية، القسم 10).',
  },
  required: [
    { key: 'C1', title: { en: 'The test', ar: 'الفحص' }, text: {
      en: 'I agree to take the Traced test and to have a small hair sample collected for it.',
      ar: 'أوافق على إجراء فحص “ترايسد” وعلى أخذ عيّنة صغيرة من شعري لهذا الغرض.' } },
    { key: 'C2', title: { en: 'My sensitive information', ar: 'معلوماتي الحساسة' }, text: {
      en: 'I give my explicit consent to Linus Bio MENA, and to Wareed on its behalf, to collect and process my hair sample, my sample information, any health information I give and my results, only for the purposes described in the Privacy Notice.',
      ar: 'أمنح موافقتي الصريحة لشركة لينوس بيو مينا، ولوريد نيابةً عنها، على جمع عيّنة شعري ومعلومات العيّنة وأي معلومات صحية أقدّمها ونتائجي ومعالجتها، للأغراض المبيّنة في إشعار الخصوصية فقط.' } },
    // r1-1: "sex at birth" -> "gender".
    { key: 'C3', title: { en: 'Transfer to the laboratory in the United States', ar: 'النقل إلى المختبر في الولايات المتحدة الأمريكية' }, text: {
      en: 'I give my explicit consent to the transfer of my hair sample and coded sample information (Kit ID, gender, date of birth, collection date, hair treatments and postal code) to Linus Biotechnology, Inc. in the United States for analysis, under the safeguards described in Section 5 of the Privacy Notice. My name and contact details are not sent.',
      ar: 'أمنح موافقتي الصريحة على نقل عيّنة شعري ومعلومات العيّنة المرمّزة (رقم تعريف العدّة، والجنس، وتاريخ الميلاد، وتاريخ الجمع، ومعالجات الشعر، والرمز البريدي) إلى لينوس بايوتكنولوجي إنك في الولايات المتحدة الأمريكية لتحليلها، وفق الضمانات المبيّنة في القسم (5) من إشعار الخصوصية. ولا يُرسل اسمي أو بيانات التواصل الخاصة بي.' } },
    { key: 'C4', title: { en: 'Report and doctor review', ar: 'التقرير ومراجعة الطبيب' }, text: {
      en: 'I agree that my report will be given to me through the Wareed app, and that Wareed doctors and the Linus Bio MENA Medical Director may see my report when a doctor review or consultation applies under the Privacy Notice.',
      ar: 'أوافق على إتاحة تقريري لي عبر تطبيق وريد، وعلى اطلاع أطباء وريد والمدير الطبي لدى لينوس بيو مينا على تقريري متى انطبقت المراجعة الطبية أو الاستشارة وفق إشعار الخصوصية.' } },
  ],
  optionalTitle: { en: '4. Optional choices', ar: '4. الخيارات الاختيارية' },
  optionalIntro: { en: 'Your test goes ahead whatever you choose here. You can change your mind at any time.', ar: 'يُجرى فحصك أياً كان اختيارك هنا، ويمكنك تغيير رأيك في أي وقت.' },
  optional: [
    { key: 'O1', title: { en: 'Research and test improvement', ar: 'البحث وتحسين الفحص' }, text: {
      en: 'I agree that the laboratory may keep my leftover hair sample, and that Linus Bio MENA and Linus Biotechnology may use my results and sample information, in de-identified form that cannot identify me, for quality improvement, research, validation and publication.',
      ar: 'أوافق على احتفاظ المختبر بعيّنة شعري المتبقية، وعلى استخدام لينوس بيو مينا ولينوس بايوتكنولوجي نتائجي ومعلومات العيّنة، بعد إزالة ما يدل على هويتي بحيث لا يمكن التعرّف عليّ، لأغراض تحسين الجودة والبحث والتحقق والنشر.' } },
    { key: 'O2', title: { en: 'News from Linus Bio MENA', ar: 'أخبار لينوس بيو مينا' }, text: {
      en: 'I agree to receive news and offers about Traced from Linus Bio MENA by SMS, email or app message.',
      ar: 'أوافق على تلقّي الأخبار والعروض المتعلقة بـ“ترايسد” من لينوس بيو مينا عبر الرسائل النصية أو البريد الإلكتروني أو رسائل التطبيق.' } },
    { key: 'O3', title: { en: 'Offers from Wareed', ar: 'عروض وريد' }, text: {
      en: 'I agree that Wareed may contact me with offers about Traced and related Wareed services.',
      ar: 'أوافق على تواصل وريد معي بعروض تتعلق بـ“ترايسد” وخدمات وريد ذات الصلة.' } },
  ],
  yes: { en: 'Yes', ar: 'نعم' },
  no: { en: 'No', ar: 'لا' },
  declarationTitle: { en: '5. Declaration', ar: '5. الإقرار' },
  // r1-2: item 3 of the approved declaration ("The information I have given is true to the best of my knowledge")
  // is removed in this draft. The remaining items keep their original numbers (1, 2, 4) so the change is visible.
  declaration: [
    { num: '1', text: { en: 'I have received and read the Privacy Notice (Part A), in Arabic or English, and I have kept a copy.', ar: 'تسلّمت إشعار الخصوصية (الجزء أ) وقرأته باللغة العربية أو الإنجليزية، واحتفظت بنسخة منه.' } },
    { num: '2', text: { en: 'I have had the chance to ask questions, and they were answered.', ar: 'أُتيحت لي الفرصة لطرح الأسئلة، وتلقّيت الإجابة عنها.' } },
    { num: '4', text: { en: 'I am 18 years of age or older, or I am the parent or legal guardian signing in Section 6.', ar: 'عمري 18 عاماً أو أكثر، أو أنني الوالد أو الولي النظامي الموقّع في القسم (6).' } },
  ],
  removedDeclaration: { num: '3', text: { en: 'The information I have given is true to the best of my knowledge.', ar: 'المعلومات التي قدّمتها صحيحة على حد علمي.' } },
  guardianTitle: { en: '6. Parent or legal guardian (customer under 18)', ar: '6. الوالد أو الولي النظامي (للعميل دون 18 عاماً)' },
  guardianText: {
    en: 'I am the parent or legal guardian of the customer named in Section 2. I give the consents and choices in Sections 3 and 4 on the child’s behalf and in the child’s best interests.',
    ar: 'أنا والد العميل المذكور في القسم (2) أو وليّه النظامي، وأمنح الموافقات والخيارات الواردة في القسمين (3) و(4) نيابةً عن الطفل وبما يحقق مصلحته الفضلى.',
  },
  guardianRelationships: [
    { value: 'father', text: { en: 'Father', ar: 'الأب' } },
    { value: 'mother', text: { en: 'Mother', ar: 'الأم' } },
    { value: 'legal_guardian', text: { en: 'Legal guardian', ar: 'ولي' } },
  ],
  childAgreement: {
    text: { en: 'Child’s agreement (age 7 and over). The test was explained to the child in simple words and the child agreed.', ar: 'موافقة الطفل (من عمر 7 سنوات فأكثر). شُرح الفحص للطفل بكلمات مبسّطة ووافق عليه.' },
    yes: { en: 'Yes', ar: 'نعم' },
    notApplicable: { en: 'Not applicable (under 7)', ar: 'لا ينطبق (دون 7 سنوات)' },
  },
  signatureLabels: {
    name: { en: 'Customer name', ar: 'اسم العميل' }, signature: { en: 'Signature', ar: 'التوقيع' }, date: { en: 'Date and time', ar: 'التاريخ والوقت' },
    guardianName: { en: 'Guardian name', ar: 'اسم الولي' }, relationship: { en: 'Relationship to child', ar: 'صلة القرابة بالطفل' },
  },
};

// ---------------------------------------------------------------------------------------------
// PART C — CUSTOMER QUESTIONNAIRE
// ---------------------------------------------------------------------------------------------
export type QOption = { value: string; text: T };
export type QItem =
  | { key: string; kind: 'single'; text: T; options: QOption[]; required: boolean; sensitive?: boolean; who: 'customer' | 'staff' }
  | { key: string; kind: 'treatments'; text: T; required: boolean; who: 'customer' }
  | { key: string; kind: 'postal_code'; text: T; required: boolean; who: 'customer' }
  | { key: string; kind: 'from_record'; text: T; source: 'kit_id' | 'gender' | 'date_of_birth' | 'collection_date'; who: 'system' };

export const QUESTIONNAIRE = {
  title: { en: 'Part C — Customer questionnaire', ar: 'الجزء (ج) — استبيان العميل' },
  section1: {
    title: { en: '1. Sample information (required)', ar: '1. معلومات العيّنة (إلزامية)' },
    intro: { en: 'These details are sent to the laboratory with your Kit ID and your sample, so that your results can be compared with the correct reference group.', ar: 'تُرسل هذه التفاصيل إلى المختبر مع رقم تعريف العدّة والعيّنة، لكي تُقارن نتائجك بالفئة المرجعية الصحيحة.' },
    items: [
      { key: 'kit_id', kind: 'from_record', source: 'kit_id', who: 'system', text: { en: 'Kit ID', ar: 'رقم تعريف العدّة' } },
      // r1-1: "Sex at birth" -> "Gender"; taken from the registration (no second demographic field).
      { key: 'gender', kind: 'from_record', source: 'gender', who: 'system', text: { en: 'Gender', ar: 'الجنس' } },
      { key: 'date_of_birth', kind: 'from_record', source: 'date_of_birth', who: 'system', text: { en: 'Date of birth (day / month / year)', ar: 'تاريخ الميلاد (اليوم / الشهر / السنة)' } },
      { key: 'collection_date', kind: 'from_record', source: 'collection_date', who: 'system', text: { en: 'Date of collection', ar: 'تاريخ الجمع' } },
      { key: 'postal_code', kind: 'postal_code', who: 'customer', required: true, text: { en: 'Home postal code (5 digits)', ar: 'الرمز البريدي للمنزل (5 أرقام)' } },
      { key: 'hair_treatments_4w', kind: 'treatments', who: 'customer', required: true, text: { en: 'Hair dye, henna, bleach or keratin in the last 4 weeks', ar: 'صبغة أو حناء أو تشقير أو كيراتين خلال الأسابيع الأربعة الماضية' } },
      { key: 'hair_products_48h', kind: 'single', who: 'customer', required: true, text: { en: 'Oils, sprays or other hair products in the last 48 hours', ar: 'زيوت أو بخاخات أو مستحضرات شعر أخرى خلال الساعات الثماني والأربعين الماضية' }, options: [
        { value: 'no', text: { en: 'No', ar: 'لا' } },
        { value: 'yes', text: { en: 'Yes (sample not taken — please return after 48 hours)', ar: 'نعم (لا تؤخذ العيّنة — يُرجى العودة بعد 48 ساعة)' } },
      ] },
      { key: 'collection_area', kind: 'single', who: 'staff', required: true, text: { en: 'Area of collection (staff)', ar: 'موضع الجمع (للموظف)' }, options: [
        { value: 'back_of_head', text: { en: 'Back of head, scalp end marked', ar: 'مؤخرة الرأس مع تحديد طرف فروة الرأس' } },
        { value: 'other', text: { en: 'Other:', ar: 'موضع آخر:' } }, // with a free-text explanation, as in the source ("Other: ____")
      ] },
    ] as QItem[],
    treatmentOptions: {
      no: { en: 'No', ar: 'لا' }, yes: { en: 'Yes:', ar: 'نعم:' },
      kinds: [
        { value: 'dye', text: { en: 'Dye', ar: 'صبغة' } }, { value: 'henna', text: { en: 'Henna', ar: 'حناء' } },
        { value: 'bleach', text: { en: 'Bleach', ar: 'تشقير' } }, { value: 'keratin', text: { en: 'Keratin', ar: 'كيراتين' } },
      ],
    },
  },
  // r2-2: current residential location of the person tested (owner amendment; not in the approved v1.0 pack).
  residence: {
    title: { en: 'Current residential location', ar: 'موقع السكن الحالي' },
    intro: {
      en: 'Where the person being tested lives now. This may differ from the account holder and from where they lived in the last 3 months (question Q1).',
      ar: 'مكان سكن الشخص الذي يُجرى له الفحص حاليًا، وقد يختلف عن صاحب الحساب وعن مكان سكنه خلال الأشهر الثلاثة الماضية (السؤال س1).',
    },
    fields: {
      country: { en: 'Country of residence', ar: 'دولة الإقامة' },
      region: { en: 'Region', ar: 'المنطقة' },
      city: { en: 'City', ar: 'المدينة' },
      district: { en: 'District (optional)', ar: 'الحي (اختياري)' },
      postalCode: { en: 'Postal code', ar: 'الرمز البريدي' },
    },
  },
  section2: {
    title: { en: '2. Lifestyle questions (optional)', ar: '2. أسئلة نمط الحياة (اختيارية)' },
    intro: {
      en: 'These questions help the doctor and the Arabic summary explain where your results may come from. They are optional: you may skip any question, and your test goes ahead. Your answers stay in Saudi Arabia and are not sent to the laboratory. Question 10 asks about health conditions, which is sensitive information; it is used only for doctor review and your safety.',
      ar: 'تساعد هذه الأسئلة الطبيب والملخص العربي على توضيح المصادر المحتملة لنتائجك. وهي اختيارية؛ فيمكنك تخطّي أي سؤال ويُجرى فحصك. وتبقى إجاباتك داخل المملكة العربية السعودية، ولا تُرسل إلى المختبر. ويتعلق السؤال العاشر بحالات صحية، وهي معلومات حساسة، ولا تُستخدم إلا لمراجعة الطبيب ولسلامتك.',
    },
    answerHeading: { en: 'Answer (tick one)', ar: 'الإجابة (اختر واحدة)' },
    items: [
      { key: 'Q1', kind: 'single', who: 'customer', required: false, text: { en: 'Where have you lived most of the last 3 months?', ar: 'أين أقمت معظم الأشهر الثلاثة الماضية؟' }, options: [
        { value: 'riyadh', text: { en: 'Riyadh', ar: 'الرياض' } }, { value: 'jeddah_makkah', text: { en: 'Jeddah / Makkah', ar: 'جدة / مكة' } },
        { value: 'madinah', text: { en: 'Al-Madinah', ar: 'المدينة المنورة' } }, { value: 'eastern', text: { en: 'Eastern Province', ar: 'المنطقة الشرقية' } },
        { value: 'qassim', text: { en: 'Qassim', ar: 'القصيم' } }, { value: 'asir_south', text: { en: 'Asir / South', ar: 'عسير / الجنوب' } },
        { value: 'other_ksa', text: { en: 'Other region of Saudi Arabia', ar: 'منطقة أخرى في المملكة' } }, { value: 'outside_ksa', text: { en: 'Outside Saudi Arabia', ar: 'خارج المملكة' } },
      ] },
      { key: 'Q2', kind: 'single', who: 'customer', required: false, text: { en: 'What is your main drinking water?', ar: 'ما مصدر مياه الشرب الرئيسي لديك؟' }, options: [
        { value: 'bottled', text: { en: 'Bottled water', ar: 'مياه معبأة' } }, { value: 'tap_filter', text: { en: 'Tap water with home filter or RO', ar: 'مياه الصنبور مع فلتر منزلي أو تحلية' } },
        { value: 'tap_tank', text: { en: 'Tap water from a rooftop tank', ar: 'مياه الصنبور من خزان علوي' } }, { value: 'private_well', text: { en: 'Private well', ar: 'بئر خاص' } },
        { value: 'mixed', text: { en: 'Mixed sources', ar: 'مصادر مختلطة' } },
      ] },
      { key: 'Q3', kind: 'single', who: 'customer', required: false, text: { en: 'Do you use tobacco or breathe others’ smoke?', ar: 'هل تستخدم التبغ أو تتعرض لدخان الآخرين؟' }, options: [
        { value: 'none', text: { en: 'None', ar: 'لا' } }, { value: 'cigarettes', text: { en: 'Cigarettes', ar: 'سجائر' } },
        { value: 'shisha', text: { en: 'Shisha', ar: 'شيشة' } }, { value: 'medwakh', text: { en: 'Medwakh', ar: 'مدواخ' } },
        { value: 'ecig', text: { en: 'E-cigarette or vape', ar: 'سيجارة إلكترونية' } }, { value: 'second_hand', text: { en: 'Second-hand smoke at home', ar: 'تدخين سلبي في المنزل' } },
        { value: 'more_than_one', text: { en: 'More than one', ar: 'أكثر من نوع' } },
      ] },
      { key: 'Q4', kind: 'single', who: 'customer', required: false, text: { en: 'How often is incense (bakhoor or oud) burned at home?', ar: 'كم مرة يُحرق البخور أو العود في المنزل؟' }, options: [
        { value: 'daily', text: { en: 'Daily', ar: 'يومياً' } }, { value: 'weekly', text: { en: 'Weekly', ar: 'أسبوعياً' } },
        { value: 'rarely', text: { en: 'Rarely', ar: 'نادراً' } }, { value: 'never', text: { en: 'Never', ar: 'أبداً' } },
      ] },
      { key: 'Q5', kind: 'single', who: 'customer', required: false, text: { en: 'Do you use traditional kohl, henna, or imported cosmetics or remedies?', ar: 'هل تستخدم الكحل التقليدي أو الحناء أو مستحضرات تجميل أو علاجات شعبية مستوردة؟' }, options: [
        { value: 'daily', text: { en: 'Daily', ar: 'يومياً' } }, { value: 'sometimes', text: { en: 'Sometimes', ar: 'أحياناً' } }, { value: 'never', text: { en: 'Never', ar: 'لا' } },
      ] },
      { key: 'Q6', kind: 'single', who: 'customer', required: false, text: { en: 'How many fish or seafood meals do you eat per week?', ar: 'كم وجبة سمك أو مأكولات بحرية تتناول أسبوعياً؟' }, options: [
        { value: 'none', text: { en: 'None', ar: 'لا شيء' } }, { value: '1_2', text: { en: '1–2 per week', ar: '1–2 أسبوعياً' } }, { value: '3_plus', text: { en: '3 or more per week', ar: '3 أو أكثر أسبوعياً' } },
      ] },
      { key: 'Q7', kind: 'single', who: 'customer', required: false, text: { en: 'Does your work or hobby involve any of these?', ar: 'هل يتضمن عملك أو هوايتك أياً مما يلي؟' }, options: [
        { value: 'none', text: { en: 'None (office or study)', ar: 'لا (عمل مكتبي أو دراسة)' } }, { value: 'construction', text: { en: 'Construction or renovation', ar: 'بناء أو ترميم' } },
        { value: 'metal', text: { en: 'Metal work, welding or mining', ar: 'معادن أو لحام أو تعدين' } }, { value: 'chemicals', text: { en: 'Paints or chemicals', ar: 'دهانات أو مواد كيميائية' } },
        { value: 'farming', text: { en: 'Farming or pesticides', ar: 'زراعة أو مبيدات' } }, { value: 'lab_health', text: { en: 'Laboratory or health care', ar: 'مختبر أو رعاية صحية' } },
        { value: 'other', text: { en: 'Other', ar: 'أخرى' } },
      ] },
      { key: 'Q8', kind: 'single', who: 'customer', required: false, text: { en: 'In the last 12 months, has your home had renovation, a water leak or mould?', ar: 'خلال الأشهر الاثني عشر الماضية، هل حدث في منزلك ترميم أو تسرب مياه أو عفن؟' }, options: [
        { value: 'renovation', text: { en: 'Renovation', ar: 'ترميم' } }, { value: 'leak_mould', text: { en: 'Water leak or mould', ar: 'تسرب مياه أو عفن' } },
        { value: 'both', text: { en: 'Both', ar: 'كلاهما' } }, { value: 'no', text: { en: 'No', ar: 'لا' } },
      ] },
      { key: 'Q9', kind: 'single', who: 'customer', required: false, text: { en: 'Do you take supplements or regular medicines?', ar: 'هل تتناول مكملات غذائية أو أدوية بانتظام؟' }, options: [
        { value: 'none', text: { en: 'None', ar: 'لا' } }, { value: 'multivitamin', text: { en: 'Multivitamin or minerals', ar: 'فيتامينات أو معادن متعددة' } },
        { value: 'iron_zinc_mg', text: { en: 'Iron, zinc or magnesium', ar: 'حديد أو زنك أو مغنيسيوم' } }, { value: 'prescription', text: { en: 'Prescription medicines', ar: 'أدوية بوصفة طبية' } },
        { value: 'both', text: { en: 'Supplements and medicines', ar: 'مكملات وأدوية' } },
      ] },
      { key: 'Q10', kind: 'single', who: 'customer', required: false, sensitive: true, text: { en: 'Do any of these apply to you?', ar: 'هل ينطبق عليك أي مما يلي؟' }, options: [
        { value: 'none', text: { en: 'None', ar: 'لا شيء' } }, { value: 'pregnant', text: { en: 'Pregnant or breastfeeding', ar: 'حامل أو مرضع' } },
        { value: 'implant', text: { en: 'Metal joint or implant', ar: 'مفصل أو زرعة معدنية' } }, { value: 'kidney', text: { en: 'Kidney disease', ar: 'مرض في الكلى' } },
        { value: 'diabetes_bp', text: { en: 'Diabetes or high blood pressure', ar: 'سكري أو ضغط دم مرتفع' } }, { value: 'more_than_one', text: { en: 'More than one', ar: 'أكثر من حالة' } },
        { value: 'prefer_not', text: { en: 'Prefer not to say', ar: 'أفضّل عدم الإجابة' } },
      ] },
    ] as QItem[],
  },
  closing: {
    en: 'Thank you. If you feel unwell or have severe symptoms at any time, seek medical care, and in an emergency call 997.',
    ar: 'شكراً لك. إذا شعرت بتوعّك أو بأعراض شديدة في أي وقت، فاطلب الرعاية الطبية، وفي الحالات الطارئة اتصل بالرقم 997.',
  },
};

// ---------------------------------------------------------------------------------------------
// PART D — WITHDRAWAL OF CONSENT AND DATA RIGHTS REQUEST FORM (pack page 15; unchanged in r1).
// The placeholder "[privacy email ●]" is kept exactly as in the source (owner decision M2-5: not invented).
// ---------------------------------------------------------------------------------------------
export const PART_D = {
  title: { en: 'Part D — Withdrawal of consent and data rights request form', ar: 'الجزء (د) — نموذج سحب الموافقة وطلب الحقوق المتعلقة بالبيانات' },
  intro: {
    en: 'Use this form to withdraw a consent or to exercise a right under the Personal Data Protection Law. Hand it to any Wareed branch, or send it to our Data Protection Officer at [privacy email ●]. We will reply within thirty (30) days.',
    ar: 'استخدم هذا النموذج لسحب موافقة أو لممارسة حق من حقوقك بموجب نظام حماية البيانات الشخصية. سلّمه في أي فرع من فروع وريد، أو أرسله إلى مسؤول حماية البيانات لدينا على [البريد الخاص بالخصوصية ●]. وسنرد خلال ثلاثين (30) يوماً.',
  },
  fields: {
    fullName: { en: 'Full name', ar: 'الاسم الكامل' },
    kitId: { en: 'Kit ID (if known)', ar: 'رقم تعريف العدّة (إن وُجد)' },
    reply: { en: 'Mobile number or email for our reply', ar: 'رقم الجوال أو البريد الإلكتروني للرد' },
    iAm: { en: 'I am', ar: 'أنا' },
    myRequest: { en: 'My request', ar: 'طلبي' },
    details: { en: 'Details', ar: 'التفاصيل' },
    signature: { en: 'Signature and date', ar: 'التوقيع والتاريخ' },
  },
  roles: [
    { value: 'customer', text: { en: 'The customer', ar: 'العميل' } },
    { value: 'guardian', text: { en: 'The parent or legal guardian of the customer', ar: 'والد العميل أو وليّه النظامي' } },
  ],
  requests: [
    { value: 'withdraw_required', text: { en: 'Withdraw all required consents (C1–C4)', ar: 'سحب جميع الموافقات الإلزامية (C1–C4)' } },
    { value: 'withdraw_o1', text: { en: 'Withdraw O1 research', ar: 'سحب خيار البحث (O1)' } },
    { value: 'stop_news_offers', text: { en: 'Stop news and offers (O2 / O3)', ar: 'إيقاف الأخبار والعروض (O2 / O3)' } },
    { value: 'access', text: { en: 'Access my information', ar: 'الوصول إلى معلوماتي' } },
    { value: 'copy', text: { en: 'Receive a copy', ar: 'الحصول على نسخة' } },
    { value: 'correct', text: { en: 'Correct my information', ar: 'تصحيح معلوماتي' } },
    { value: 'destroy', text: { en: 'Destroy my information', ar: 'إتلاف معلوماتي' } },
  ],
};
