// Arabic for wording that appears in the laboratory's newer report (Traced_Sample_Report.pdf, received 24 Dec 2026)
// but not in the owner's approved bilingual sample. These are translations of the laboratory's own sentences only.
// Written by Claude, not copied from an approved report. Switched on at the owner's instruction (30 Dec 2026: the Arabic
// part must be all Arabic). The reviewer reads, and can correct, every text before a report is sent. Set PENDING_APPROVED
// to false to go back: those sentences then stay in English.
export const PENDING_APPROVED = true;

export const PENDING_LABELS = [
  ['ELEVATED', 'مرتفع', 'c'], ['Elevated', 'مرتفع', 'r'], ['MEDIUM-ELEVATED', 'متوسط إلى مرتفع', 'c'], ['LOW-MEDIUM', 'منخفض إلى متوسط', 'c'],
  ['Exposures requiring your attention', 'تعرّضات تتطلب انتباهك', 'l'],
];
export const PENDING_LEVELS = { fem: { ELEVATED: 'مرتفعة' }, masc: { ELEVATED: 'مرتفع' } };
/** Extra sentences that can follow an element description or a level sentence. */
export const PENDING_SENTENCES = [
  ['Low levels of cobalt in hair do not indicate cobalt deficiency.', 'ولا تدل المستويات المنخفضة من الكوبالت في الشعر على نقص الكوبالت.'],
];
/** "Your average over the entire period …" for any level; null for another form. */
export function averageSentence(text) {
  const m = /^Your average over the entire period was measured towards the (upper|lower) end of the (LOW|MEDIUM|HIGH|ELEVATED) range\.$/.exec(text);
  if (!m) return null;
  const level = { LOW: 'المنخفض', MEDIUM: 'المتوسط', HIGH: 'المرتفع', ELEVATED: 'المرتفع' }[m[2]];
  return `وكان متوسط مستواك خلال الفترة كلها قريبًا من الحد ${m[1] === 'upper' ? 'الأعلى' : 'الأدنى'} للنطاق ${level}.`;
}
export const PENDING_PARAGRAPHS = [
  ["Your Traced Score summarizes your overall exposure profile in a single number. It compares your levels of essential elements against your levels of toxic elements, measured relative to a global reference database. A higher score indicates fewer exposure elements flagged for review, while a lower score indicates greater potential to review everyday exposure sources and essential element levels. It is not a measure of your health or a diagnosis of any condition; it's meant to inform, not advise.",
    'تلخّص **درجة Traced** تعرّضك العام في قيمة واحدة، إذ تقارن مستويات العناصر الأساسية لديك بمستويات العناصر السامة، مقيسةً نسبةً إلى قاعدة بيانات مرجعية عالمية. وتشير الدرجة الأعلى إلى عدد أقل من العناصر التي تستدعي المراجعة، بينما تشير الدرجة الأدنى إلى مجال أكبر لمراجعة مصادر التعرّض اليومية ومستويات العناصر الأساسية. وهي ليست مقياسًا لصحتك ولا تشخيصًا لأي حالة؛ فالغرض منها التوعية لا تقديم المشورة.'],
  ['This guidance is based on the elements in your hair sample that were outside the typical range compared with our reference database. Hair testing should be interpreted cautiously, so these results should be treated as clues rather than proof of a specific source.',
    'تستند هذه الإرشادات إلى العناصر الموجودة في عيّنة شعرك التي جاءت خارج النطاق المعتاد مقارنةً بقاعدة بياناتنا المرجعية. وينبغي تفسير تحليل الشعر بحذر، لذا يجب التعامل مع هذه النتائج بوصفها مؤشرات لا دليلًا على مصدر محدد.'],
  ['Your Traced score is reduced when essential elements are atypical (either too low or too high), or measured near the limits of the typical range. Toxic elements in the medium or elevated range also affect it. Essential element levels well within the typical range, and lower levels of toxic elements, will lead to a higher score.',
    'تنخفض درجة Traced الخاصة بك عندما تكون العناصر الأساسية خارج المعتاد (منخفضة جدًا أو مرتفعة جدًا)، أو عندما تُقاس قرب حدود النطاق المعتاد. وتؤثر فيها أيضًا العناصر السامة الواقعة في النطاق المتوسط أو المرتفع. أما مستويات العناصر الأساسية الواقعة ضمن النطاق المعتاد بوضوح، والمستويات الأقل من العناصر السامة، فتؤدي إلى درجة أعلى.'],
  ['Check your drinking water sources', '**تحقّق من مصادر مياه الشرب لديك**'],
  ['Drinking water is a well-recognized route for arsenic, and it can also carry cadmium and strontium, especially from private wells or older plumbing. Regular ingestion over time is a plausible everyday pathway.',
    'مياه الشرب مسار معروف للتعرّض للزرنيخ، ويمكن أن تحمل أيضًا الكادميوم والسترونتيوم، ولا سيما من الآبار الخاصة أو أنابيب المياه القديمة. ويُعد تناولها بانتظام مع مرور الوقت مسارًا يوميًا محتملًا للتعرّض.'],
  ['If you use a private well, consider testing it for arsenic, cadmium, and other metals through a certified lab.', 'إذا كنت تستخدم بئرًا خاصة، ففكّر في فحص مياهها للكشف عن الزرنيخ والكادميوم ومعادن أخرى لدى مختبر معتمد.'],
  ['For municipal water, review the annual water quality report and consider a filter certified to reduce arsenic and heavy metals (for example NSF/ANSI 53 or 58 reverse osmosis) for drinking and cooking water.',
    'بالنسبة إلى مياه الشبكة العامة، راجع التقرير السنوي لجودة المياه، وفكّر في استخدام فلتر معتمد لخفض الزرنيخ والمعادن الثقيلة (مثل التناضح العكسي وفق NSF/ANSI 53 أو 58) لمياه الشرب والطهي.'],
  ['Use filtered cold water for drinking, cooking, and making baby formula or tea.', 'استخدم مياهًا باردة مفلترة للشرب والطهي وتحضير حليب الرضّع أو الشاي.'],
  ['Vary your diet to spread out food-based metal intake', '**نوّع نظامك الغذائي لتوزيع المعادن الواردة من الغذاء**'],
  ['Rice and rice products are a known source of inorganic arsenic, leafy greens and legumes can accumulate strontium and cadmium from soil, and shellfish contribute organic arsenic and zinc. Rotating foods reduces steady intake from any single source.',
    'الأرز ومنتجاته مصدر معروف للزرنيخ غير العضوي، ويمكن أن تراكم الخضروات الورقية والبقوليات السترونتيوم والكادميوم من التربة، ويسهم المحار في الزرنيخ العضوي والزنك. ويقلل التنويع بين الأطعمة من المدخول المستمر من مصدر واحد.'],
  ['Mix up your grains (for example oats, barley, quinoa, buckwheat) instead of relying heavily on rice, and rinse rice well and cook with extra water when you do use it.',
    'نوّع الحبوب التي تتناولها (مثل الشوفان والشعير والكينوا والحنطة السوداء) بدلًا من الاعتماد الكبير على الأرز، واغسل الأرز جيدًا واطهه بكمية إضافية من الماء عند استخدامه.'],
  ['Vary vegetable sources and wash produce thoroughly, particularly leafy greens and root vegetables that can take up metals from soil.',
    'نوّع مصادر الخضروات واغسل المنتجات الزراعية جيدًا، ولا سيما الخضروات الورقية والجذرية التي يمكن أن تمتص المعادن من التربة.'],
  ['If you grow food at home, consider a basic soil test for heavy metals before planting leafy greens or root crops.', 'إذا كنت تزرع الطعام في المنزل، ففكّر في إجراء فحص أساسي للتربة للكشف عن المعادن الثقيلة قبل زراعة الخضروات الورقية أو المحاصيل الجذرية.'],
  ['Reduce tobacco smoke around you', '**قلّل من دخان التبغ من حولك**'],
  ['Tobacco smoke is a recognized contributor to body cadmium burden and also contains arsenic and zinc. This applies to both direct smoking and regular secondhand exposure at home or in a vehicle.',
    'دخان التبغ من العوامل المعروفة التي تزيد كمية الكادميوم في الجسم، ويحتوي أيضًا على الزرنيخ والزنك. وينطبق ذلك على التدخين المباشر وعلى التعرّض المنتظم للتدخين السلبي في المنزل أو السيارة.'],
  ['Keep your home and car smoke-free, and ask household members or frequent visitors not to smoke indoors.', 'اجعل منزلك وسيارتك خاليين من الدخان، واطلب من أفراد الأسرة أو الزوار الدائمين عدم التدخين في الداخل.'],
  ['If you smoke or vape, ask your clinician about resources for cutting back or quitting.', 'إذا كنت تدخّن السجائر أو السجائر الإلكترونية، فاسأل طبيبك عن الوسائل المتاحة للتقليل من التدخين أو الإقلاع عنه.'],
  ['Limit contact with contaminated soil and household dust', '**قلّل من ملامسة التربة الملوّثة والغبار المنزلي**'],
  ['Soil and settled dust can carry a mix of metals, especially near older treated wood, past pesticide use, industrial areas, or waste sites. Small amounts get ingested through hand-to-mouth contact and tracked-in dust.',
    'يمكن أن تحمل التربة والغبار المترسّب خليطًا من المعادن، ولا سيما قرب الأخشاب المعالجة القديمة أو أماكن استخدام المبيدات سابقًا أو المناطق الصناعية أو مواقع النفايات. وتُبتلع كميات صغيرة منها عبر ملامسة اليد للفم والغبار المنقول إلى الداخل.'],
  ['Take shoes off at the door and damp-mop or HEPA-vacuum floors regularly to keep tracked-in soil and dust down.', 'اخلع الأحذية عند الباب، وامسح الأرضيات بممسحة مبللة أو نظّفها بمكنسة كهربائية بفلتر HEPA بانتظام للحدّ من التربة والغبار المنقولين إلى الداخل.'],
  ["Wash hands (and children's hands) before eating, and supervise young children so they do not put soil or dirty objects in their mouths.", 'اغسل يديك (وأيدي الأطفال) قبل تناول الطعام، وراقب الأطفال الصغار حتى لا يضعوا التربة أو الأشياء المتسخة في أفواههم.'],
  ['Be cautious with older pressure-treated wood (decks, playsets, garden borders); wear gloves when handling it and avoid using it around vegetable gardens.',
    'توخَّ الحذر مع الأخشاب القديمة المعالجة بالضغط (الأرضيات الخشبية الخارجية وألعاب الأطفال وحدود الحدائق)؛ وارتدِ القفازات عند التعامل معها، وتجنّب استخدامها حول حدائق الخضروات.'],
  ['Review supplements and hobby materials with a professional', '**راجع المكمّلات الغذائية ومواد الهوايات مع مختص**'],
  ['Zinc is common in multivitamins, cold lozenges, and denture products, and hobbies like jewelry making, soldering, ceramics, or stained glass can involve cadmium and other metals. A quick review can flag anything worth discussing.',
    'يشيع وجود الزنك في الفيتامينات المتعددة وأقراص استحلاب نزلات البرد ومنتجات أطقم الأسنان، وقد تتضمن هوايات مثل صناعة المجوهرات أو اللحام أو الخزف أو الزجاج الملوّن الكادميوم ومعادن أخرى. ويمكن لمراجعة سريعة أن تكشف ما يستحق المناقشة.'],
  ['Bring a full list or photos of your vitamins, minerals, lozenges, and over-the-counter products to your next clinician or pharmacist visit and ask whether anything should be adjusted.',
    'أحضر قائمة كاملة أو صورًا للفيتامينات والمعادن وأقراص الاستحلاب والمنتجات التي تُصرف دون وصفة طبية في زيارتك القادمة للطبيب أو الصيدلي، واسأل عمّا إذا كان أي منها يحتاج إلى تعديل.'],
  ['If you do metal, jewelry, ceramic, glass, or paint hobbies at home, work in a well-ventilated area, wear gloves, and wash hands and change clothes before eating or handling food.',
    'إذا كنت تمارس في المنزل هوايات تتعلق بالمعادن أو المجوهرات أو الخزف أو الزجاج أو الطلاء، فاعمل في مكان جيد التهوية، وارتدِ القفازات، واغسل يديك وغيّر ملابسك قبل تناول الطعام أو التعامل معه.'],
  ['Do not start, stop, or change any medication or supplement based only on this report.', 'لا تبدأ أي دواء أو مكمّل غذائي أو توقفه أو تغيّره بناءً على هذا التقرير وحده.'],
];
/** Sentences with element names in them; {a}, {b}, {c} are lists of element names. */
export const PENDING_PATTERNS = [
  [/^The levels of (.+) in your hair were within the typical range compared with our reference database\. Your levels? of (.+) (?:was|were) also within the typical range, but on the lower end of that range\. Your levels? of (.+) (?:was|were) also within the typical range, but on the upper end of that range\.$/,
    'كانت مستويات {a} في شعرك ضمن النطاق المعتاد مقارنةً بقاعدة بياناتنا المرجعية. وكان مستوى {b} أيضًا ضمن النطاق المعتاد، ولكن عند الطرف الأدنى منه. وكان مستوى {c} أيضًا ضمن النطاق المعتاد، ولكن عند الطرف الأعلى منه.'],
  [/^Your hair levels of (.+) were identified as elevated compared with our reference database\. If you have concerns or questions about these findings, you may wish to discuss them with a healthcare professional\. The guidance below is specifically tailored to review practical, everyday sources that could contribute to these elevated levels in hair and to support informed lifestyle choices\.$/,
    'تبيّن أن مستويات {a} في شعرك مرتفعة مقارنةً بقاعدة بياناتنا المرجعية. وإذا كانت لديك مخاوف أو أسئلة حول هذه النتائج، فقد ترغب في مناقشتها مع مختص في الرعاية الصحية. وقد صُمّمت الإرشادات التالية خصيصًا لمراجعة المصادر العملية اليومية التي قد تسهم في هذه المستويات المرتفعة في الشعر، ولدعم اتخاذ قرارات مدروسة بشأن نمط الحياة.'],
  [/^Your levels of (.+) were not elevated but measured in the medium range, so we have included source information for them as well\. Public health authorities, including the WHO and CDC, recommend minimizing exposure to toxic elements where possible because prolonged or elevated exposure to certain elements may affect health\.$/,
    'لم تكن مستويات {a} لديك مرتفعة، لكنها قيست ضمن النطاق المتوسط، لذا أدرجنا معلومات عن مصادرها أيضًا. وتوصي هيئات الصحة العامة، ومنها WHO وCDC، بتقليل التعرّض للعناصر السامة قدر الإمكان، لأن التعرّض المطوّل أو المرتفع لبعض العناصر قد يؤثر في الصحة.'],
];
