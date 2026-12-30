// Arabic wording of the laboratory report, copied from the owner's approved bilingual sample
// (Traced_Result_Report_Sample.pdf, 24 Dec 2026). Nothing is translated at run time: a laboratory sentence that is not in
// this file or in arabic-pending.mjs stays in the laboratory's own English. Add wording here only from an approved report.
//
// Alignment: l = keeps its left edge, r = keeps its right edge, c = centred, h = page heading (right edge; left edge when small), p = right-to-left paragraph.

import { averageSentence, PENDING_LABELS, PENDING_LEVELS, PENDING_PARAGRAPHS, PENDING_PATTERNS, PENDING_SENTENCES } from './arabic-pending.mjs';

export const ELEMENTS = {
  magnesium: 'المغنيسيوم', calcium: 'الكالسيوم', manganese: 'المنغنيز', copper: 'النحاس', zinc: 'الزنك', phosphorus: 'الفوسفور', cobalt: 'الكوبالت',
  aluminum: 'الألومنيوم', nickel: 'النيكل', arsenic: 'الزرنيخ', cadmium: 'الكادميوم', barium: 'الباريوم', lead: 'الرصاص', lithium: 'الليثيوم', strontium: 'السترونتيوم',
};
const FEM_APPROVED = { LOW: 'منخفضة', MEDIUM: 'متوسطة', HIGH: 'مرتفعة' };
const MASC_APPROVED = { LOW: 'منخفض', MEDIUM: 'متوسط', HIGH: 'مرتفع' };
const MONTHS = { Jan: 'يناير', Feb: 'فبراير', Mar: 'مارس', Apr: 'أبريل', May: 'مايو', Jun: 'يونيو', Jul: 'يوليو', Aug: 'أغسطس', Sep: 'سبتمبر', Oct: 'أكتوبر', Nov: 'نوفمبر', Dec: 'ديسمبر' };
const days = (n) => (n === 1 ? 'يومًا واحدًا' : n === 2 ? 'يومين' : n <= 10 ? `${n} أيام` : `${n} يومًا`);

/** Short labels, only in their exact wording. */
const LABELS = [
  ['NAME', 'الاسم', 'l'], ['TEST ID', 'رقم الاختبار', 'l'], ['COLLECTION DATE', 'تاريخ جمع العيّنة', 'l'], ['SEX', 'الجنس', 'l'], ['BIRTH DATE', 'تاريخ الميلاد', 'l'],
  ['Female', 'أنثى', 'l'], ['Male', 'ذكر', 'l'],
  ['Exposure Report', 'تقرير التعرّض', 'c'], ["Your Body's History,", 'تاريخ جسمك،', 'c'], ['Finally Readable', 'أصبح مقروءًا أخيرًا', 'c'],
  ['Hair Analysis', 'تحليل الشعر', 'l'], ['Essential Elements', 'العناصر الأساسية', 'h'], ['Toxic Elements', 'العناصر السامة', 'h'], ['Other Elements', 'عناصر أخرى', 'h'],
  ['Exposure Guidance', 'إرشادات التعرّض', 'l'],
  ['LOW', MASC_APPROVED.LOW, 'c'], ['MEDIUM', MASC_APPROVED.MEDIUM, 'c'], ['HIGH', MASC_APPROVED.HIGH, 'c'], ['Low', MASC_APPROVED.LOW, 'l'], ['High', MASC_APPROVED.HIGH, 'r'],
  ['ENVIRONMENTAL EXPOSURE TESTING', 'اختبار التعرّض البيئي', 'l', true], ['PERFORMED BY LINUSBIO', 'أُجري بواسطة LINUSBIO', 'l'],
  ['Your Traced', 'درجة Traced', 'l'], ['Score', 'الخاصة بك', 'l'],
  ['Environmental exposures measured', 'عدد التعرّضات البيئية التي تم قياسها', 'l'], ['High exposures identified', 'عدد التعرّضات المرتفعة التي تم رصدها', 'l'],
  ['Days of history', 'عدد أيام السجل', 'l'], ['Learn more about how we calculate your score.', 'تعرّف على المزيد حول طريقة حساب درجتك.', 'l'],
  ...Object.entries(ELEMENTS).map(([en, ar]) => [en[0].toUpperCase() + en.slice(1), ar, 'l']),
];

/** Paragraphs. "**" marks bold text; h = heading. */
const PARAGRAPHS = [
  ["Your Traced Score summarizes your overall exposure profile in a single number. It compares your levels of essential elements against your levels of toxic elements, measured relative to a global reference database. A lower score indicates greater variation from that population, which suggest opportunities to review everyday exposure sources. It is not a measure of your health or a diagnosis of any condition; it's meant to inform, not advise.",
    'تلخّص **درجة Traced** تعرّضك العام في قيمة واحدة، إذ تقارن مستويات العناصر الأساسية لديك بمستويات العناصر السامة، مقيسةً نسبةً إلى قاعدة بيانات مرجعية عالمية لنفس الفئة السكانية. وتشير القيم المنخفضة إلى تباين أكبر عن تلك الفئة السكانية، ما يدل على وجود فرص لمراجعة مصادر التعرّض اليومية. وهي ليست مقياسًا لصحتك ولا تشخيصًا لأي حالة؛ فالغرض منها التوعية لا تقديم المشورة.'],
  ['Magnesium, Calcium, Manganese, Copper, Zinc, Phosphorus and Cobalt: These minerals support normal bodily function and are mainly obtained through diet. Timeline dates are approximate, with a margin of ±7-days.',
    '**المغنيسيوم والكالسيوم والمنغنيز والنحاس والزنك والفوسفور والكوبالت:** تدعم هذه المعادن وظائف الجسم الطبيعية، ويُحصل عليها أساسًا من الغذاء. تواريخ المخطط الزمني تقريبية، بهامش ±7 أيام.'],
  ['Aluminum, Nickel, Arsenic, Cadmium, Barium and Lead: These elements have no known beneficial role in the body and are typically encountered through environmental and everyday sources like food, water, soil, and consumer products. Timeline dates are approximate, with a margin of ±7-days.',
    '**الألومنيوم والنيكل والزرنيخ والكادميوم والباريوم والرصاص:** لا يُعرف لهذه العناصر أي دور مفيد في الجسم، وعادةً ما يُتعرّض لها عبر مصادر بيئية ويومية مثل الغذاء والماء والتربة والمنتجات الاستهلاكية. تواريخ المخطط الزمني تقريبية، بهامش ±7 أيام.'],
  ["Lithium and Strontium: These elements don't fall cleanly into the toxic or essential categories. They can come from natural sources, diet, or medications. Timeline dates are approximate, with a margin of ±7-days.",
    '**الليثيوم والسترونتيوم:** لا تندرج هذه العناصر بوضوح ضمن فئة العناصر السامة أو الأساسية، ويمكن أن تأتي من مصادر طبيعية أو من الغذاء أو الأدوية. تواريخ المخطط الزمني تقريبية، بهامش ±7 أيام.'],
  ['This guidance is based on the elements in your hair sample that were outside the typical range compared with our reference database. Hair testing can reflect both internal exposure and external contact with hair, so these results should be treated as clues rather than proof of a specific source.',
    'تستند هذه الإرشادات إلى العناصر الموجودة في عيّنة شعرك التي جاءت خارج النطاق المعتاد مقارنةً بقاعدة بياناتنا المرجعية. ويمكن أن يعكس تحليل الشعر كلًا من التعرّض الداخلي والتلامس الخارجي مع الشعر، لذا ينبغي التعامل مع هذه النتائج بوصفها مؤشرات لا دليلًا على مصدر محدد.'],
  ['Take a closer look at your drinking water', '**ألقِ نظرة أدق على مياه الشرب**'],
  ['Barium, lithium, and strontium all occur naturally in groundwater and are common low-level contributors to everyday intake, especially from wells or local groundwater-fed supplies.',
    'يوجد الباريوم والليثيوم والسترونتيوم جميعها طبيعيًا في المياه الجوفية، وهي مصادر شائعة منخفضة المستوى للمدخول اليومي، ولا سيما من الآبار أو الإمدادات المحلية المعتمدة على المياه الجوفية.'],
  ['If you use a private well or live in an area with groundwater-sourced water, consider a certified test panel that includes barium, lithium, and strontium.',
    'إذا كنت تستخدم بئرًا خاصة أو تسكن في منطقة تعتمد على المياه الجوفية، ففكّر في إجراء فحص معتمد يشمل الباريوم والليثيوم والسترونتيوم.'],
  ['For drinking and cooking water, consider a filter certified to reduce dissolved metals (such as reverse osmosis) rather than a basic carbon pitcher.',
    'لمياه الشرب والطهي، فكّر في استخدام فلتر معتمد لخفض المعادن الذائبة (مثل التناضح العكسي) بدلًا من إبريق الكربون البسيط.'],
  ['Use filtered or tested water for making coffee, tea, soups, and baby or pet formula, since these concentrate minerals from water.',
    'استخدم مياهًا مفلترة أو مفحوصة لتحضير القهوة والشاي والحساء وحليب الرضّع أو طعام الحيوانات الأليفة، لأن هذه المشروبات والأطعمة تركّز المعادن الموجودة في الماء.'],
  ['Vary your diet to spread out mineral intake', '**نوّع نظامك الغذائي لتوزيع مصادر المعادن**'],
  ['Food is the main everyday source of barium and strontium for most people, and plant foods grown in certain soils are also the main non-smoking source of cadmium. Eating from a wider variety of foods and growing regions helps avoid concentrating any single source.',
    'الغذاء هو المصدر اليومي الرئيسي للباريوم والسترونتيوم لدى معظم الناس، كما أن الأطعمة النباتية المزروعة في أنواع معيّنة من التربة هي المصدر الرئيسي للكادميوم لدى غير المدخنين. ويساعد تناول أطعمة أكثر تنوعًا ومن مناطق زراعية مختلفة على تجنّب التركّز من مصدر واحد.'],
  ['Rotate your staple grains and greens (for example mix rice with other grains, and rotate spinach, kale, lettuce, and other leafy greens) since cadmium and strontium can build up in specific crops.',
    'نوّع الحبوب والخضروات الورقية الأساسية التي تتناولها (مثل خلط الأرز بحبوب أخرى، والتناوب بين السبانخ والكرنب والخس وغيرها من الخضروات الورقية)، لأن الكادميوم والسترونتيوم قد يتراكمان في محاصيل بعينها.'],
  ['Wash and peel root vegetables well, since some metals concentrate in soil clinging to skins and outer layers.',
    'اغسل الخضروات الجذرية وقشّرها جيدًا، لأن بعض المعادن تتركّز في التربة العالقة بالقشور والطبقات الخارجية.'],
  ['If you eat a lot of shellfish, organ meats, or rice-based products, consider varying brands and origins rather than relying on one source.',
    'إذا كنت تتناول كميات كبيرة من المحار أو اللحوم أو المنتجات القائمة على الأرز، ففكّر في التنويع بين العلامات التجارية ومناشئ المنتجات بدلًا من الاعتماد على مصدر واحد.'],
  ['Cut down on tobacco smoke and combustion particles indoors', '**قلّل من دخان التبغ وجسيمات الاحتراق داخل المنزل**'],
  ['Tobacco smoke is a major non-occupational source of cadmium, and indoor smoke from burning fuels or waste can also add to airborne metal exposure.',
    'دخان التبغ مصدر رئيسي للكادميوم، كما يمكن أن يزيد الدخان المنبعث داخل المنزل من المواد الوقودية أو النفايات من التعرّض للمعادن المحمولة جوًا.'],
  ['If anyone in the household smokes or vapes, keep it fully outside and away from doors and windows, and wash hands and change outer clothing before close contact with others.',
    'إذا كان أحد أفراد الأسرة يدخّن السجائر أو السجائر الإلكترونية، فليكن ذلك خارج المنزل تمامًا وبعيدًا عن الأبواب والنوافذ، مع غسل اليدين وتغيير الملابس الخارجية قبل الاقتراب من الآخرين.'],
  ['Improve ventilation when cooking, using a fireplace, or burning candles or incense, and consider a HEPA air cleaner in the main living area.',
    'حسّن التهوية عند الطهي أو استخدام المدفأة أو إشعال الشموع أو البخور، وفكّر في استخدام جهاز تنقية هواء بفلتر HEPA في منطقة المعيشة الرئيسية.'],
  ['Avoid burning trash, plastics, or treated wood near the home, as these can release cadmium and other metals into nearby air and dust.',
    'تجنّب حرق القمامة أو البلاستيك أو الأخشاب المعالجة قرب المنزل، لأنها قد تطلق الكادميوم ومعادن أخرى في الهواء والغبار المحيطين.'],
  ['Reduce soil and dust tracked into the home', '**قلّل من التربة والغبار المنقولين إلى داخل المنزل**'],
  ['Barium, cadmium, and strontium are all naturally abundant in soil and can also come from nearby industrial releases or older waste sites. Tracked-in soil and household dust can settle on hair, skin, and surfaces.',
    'يتوفر الباريوم والكادميوم والسترونتيوم جميعها بكثرة في التربة بشكل طبيعي، وقد تأتي أيضًا من الانبعاثات الصناعية القريبة أو مواقع النفايات القديمة. ويمكن أن تستقر التربة المنقولة إلى الداخل والغبار المنزلي على الشعر والجلد والأسطح.'],
  ['Use a doormat and remove outdoor shoes at the entry to limit tracked-in soil.', 'استخدم ممسحة أرجل وانزع الأحذية الخارجية عند المدخل للحدّ من التربة المنقولة إلى الداخل.'],
  ['Damp-dust and damp-mop regularly, and vacuum with a HEPA-filter vacuum if available, especially in areas where children play on the floor.',
    'امسح الغبار ونظّف الأرضيات بممسحة مبللة بانتظام، واستخدم مكنسة كهربائية بفلتر HEPA إن توفرت، ولا سيما في الأماكن التي يلعب فيها الأطفال على الأرض.'],
  ['If you garden in an older urban area or near industrial sites, wear gloves, wash produce well, and consider raised beds with clean soil.',
    'إذا كنت تزرع في منطقة حضرية قديمة أو قرب مواقع صناعية، فارتدِ القفازات، واغسل المحاصيل جيدًا، وفكّر في استخدام أحواض زراعة مرتفعة بتربة نظيفة.'],
  ['Review supplements and personal products with a professional', '**راجع المكمّلات الغذائية والمنتجات الشخصية مع مختص**'],
  ['Some mineral supplements, bone-support products, and specialty health products contain added strontium or lithium, and hair results can also be influenced by external deposition from products applied to the scalp.',
    'تحتوي بعض المكمّلات المعدنية ومنتجات دعم العظام والمنتجات الصحية المتخصصة على سترونتيوم أو ليثيوم مضاف، كما قد تتأثر نتائج الشعر بالترسّبات الخارجية من المنتجات التي توضع على فروة الرأس.'],
  ['Bring a full list or photos of your supplements, antacids, and over-the-counter products to your next clinician or pharmacist visit and ask whether any should be adjusted.',
    'أحضر قائمة كاملة أو صورًا لمكمّلاتك الغذائية ومضادات الحموضة والمنتجات التي تُصرف دون وصفة طبية في زيارتك القادمة للطبيب أو الصيدلي، واسأل عمّا إذا كان أيٌّ منها يحتاج إلى تعديل.'],
  ['Check labels on bone-health, mood, sleep, and trace-mineral products for added strontium, lithium, or barium compounds, and share what you find with your clinician.',
    'تحقّق من ملصقات منتجات صحة العظام والمزاج والنوم والمعادن النادرة بحثًا عن مركّبات سترونتيوم أو ليثيوم أو باريوم مضافة، وشارك ما تجده مع طبيبك.'],
  ['Do not start, stop, or change any medication or supplement based on this hair report alone.', 'لا تبدأ أي دواء أو مكمّل غذائي أو توقفه أو تغيّره بناءً على تقرير الشعر هذا وحده.'],
  ['Intended Use', '**الاستخدام المقصود**'],
  ['Traced is an exposure assessment laboratory test that measures selected elements in a hair sample and provides an informational report comparing the measured results to a reference database.',
    'Traced اختبار مخبري لتقييم التعرّض يقيس عناصر مختارة في عيّنة من الشعر، ويقدّم تقريرًا معلوماتيًا يقارن النتائج المقيسة بقاعدة بيانات مرجعية.'],
  ['It is intended to help individuals understand elemental patterns measured in their hair and learn about common environmental, dietary, and lifestyle sources associated with those elements.',
    'ويهدف إلى مساعدة الأفراد على فهم أنماط العناصر المقيسة في شعرهم، والتعرّف على المصادر البيئية والغذائية والمرتبطة بنمط الحياة الشائعة لتلك العناصر.'],
  ['Results are presented for educational and informational purposes only. The test is not intended to diagnose, treat, cure, or prevent any disease or medical condition and the test results should not be used as a substitute for professional medical advice. The test has not been evaluated or approved by the US Food and Drug Administration (FDA).',
    'تُقدَّم النتائج لأغراض تثقيفية ومعلوماتية فقط. ولا يُقصد بالاختبار تشخيص أي مرض أو حالة طبية أو علاجها أو شفاؤها أو الوقاية منها، ولا ينبغي استخدام نتائجه بديلًا عن الاستشارة الطبية المتخصصة. ولم تُقيّم إدارة الغذاء والدواء الأمريكية (FDA) هذا الاختبار أو تعتمده.'],
  ['Disclaimer', '**إخلاء المسؤولية**'],
  ['Descriptions of element sources and population-level associations in this report draw on publicly available scientific literature and information published by recognized public health bodies including the CDC, EPA, ATSDR, NIH, and peer-reviewed studies from PubMed.',
    'تستند أوصاف مصادر العناصر والارتباطات على مستوى السكان الواردة في هذا التقرير إلى الأدبيات العلمية المتاحة للعموم، وإلى معلومات منشورة من هيئات صحة عامة معترف بها، منها CDC وEPA وATSDR وNIH، وإلى دراسات محكّمة من PubMed.'],
  ["Dates along each element's timeline are estimates and may vary by approximately ±7-days. These estimates depend on the hair sample being collected and snipped according to the provided instructions.",
    'التواريخ الواردة على المخطط الزمني لكل عنصر تقديرية، وقد تختلف بنحو ±7 أيام. وتعتمد هذه التقديرات على جمع عيّنة الشعر وقصّها وفقًا للتعليمات المرفقة.'],
];

/** Element descriptions (the level sentence that follows is translated by levelSentence). */
const DESCRIPTIONS = {
  magnesium: ['Magnesium is an essential mineral and can be found naturally in nuts, seeds, and leafy greens, as well as in many laxatives and antacids.',
    'المغنيسيوم معدن أساسي يوجد طبيعيًا في المكسرات والبذور والخضروات الورقية، كما يوجد في كثير من الملينات ومضادات الحموضة.'],
  calcium: ['Calcium is an essential nutrient found in dairy products and leafy greens, and is also used in antacids and supplements. High intake over time may increase the risk of kidney stones and can interfere with the absorption of other minerals.',
    'الكالسيوم عنصر غذائي أساسي يوجد في منتجات الألبان والخضروات الورقية، ويُستخدم أيضًا في مضادات الحموضة والمكمّلات الغذائية. وقد يزيد الإفراط في تناوله على المدى الطويل من خطر الإصابة بحصى الكلى، وقد يعيق امتصاص معادن أخرى.'],
  manganese: ['Manganese is an essential mineral found in grains and tea, and can also be present in urban air from industrial emissions. While necessary for health, long-term inhalation of elevated levels has been associated with neurological effects.',
    'المنغنيز معدن أساسي يوجد في الحبوب والشاي، وقد يوجد أيضًا في هواء المدن نتيجة الانبعاثات الصناعية. ورغم ضرورته للصحة، فقد ارتبط استنشاق مستويات مرتفعة منه لفترات طويلة بتأثيرات عصبية.'],
  copper: ['Copper is an essential metal that can be found in foods such as shellfish and nuts. It can be present in drinking water from copper pipes.',
    'النحاس معدن أساسي يوجد في أطعمة مثل المحار والمكسرات، وقد يوجد في مياه الشرب القادمة عبر أنابيب النحاس.'],
  zinc: ['Zinc is an essential mineral found in foods such as meat and legumes, and is also used in sunscreens and cold lozenges. Zinc has a well-established role in daily body function. However, very high intake over extended periods has been associated with reduced copper absorption.',
    'الزنك معدن أساسي يوجد في أطعمة مثل اللحوم والبقوليات، ويُستخدم أيضًا في واقيات الشمس وأقراص استحلاب نزلات البرد. وللزنك دور راسخ في وظائف الجسم اليومية، إلا أن تناول كميات مرتفعة جدًا منه لفترات طويلة ارتبط بانخفاض امتصاص النحاس في الجسم.'],
  phosphorus: ["Phosphorus is an essential mineral found in protein-rich foods and added to some sodas as a preservative. Excessive intake over time may affect kidney function and interfere with the body's absorption of calcium.",
    'الفوسفور معدن أساسي يوجد في الأطعمة الغنية بالبروتين، ويُضاف إلى بعض المشروبات الغازية كمادة حافظة. وقد يؤثر الإفراط في تناوله على المدى الطويل في وظائف الكلى ويعيق امتصاص الجسم للكالسيوم.'],
  cobalt: ['Cobalt is a trace element found in foods rich in Vitamin B12, such as certain meats, dairy, and eggs. Long-term or high exposure may increase the risk of heart issues, such as cardiomyopathy, and affect thyroid function.',
    'الكوبالت عنصر نزر يوجد في الأطعمة الغنية بفيتامين B12، مثل بعض أنواع اللحوم ومنتجات الألبان والبيض. وقد يزيد التعرّض الطويل أو المرتفع له من خطر الإصابة بمشكلات قلبية مثل اعتلال عضلة القلب، ويؤثر في وظائف الغدة الدرقية.'],
  aluminum: ['Aluminum is a metal commonly found in the environment and in everyday consumer products, and can be found in antacids, baking powder, cookware, and as an active ingredient in antiperspirants. Elevated or prolonged exposure has been linked to bone disease and potential neurodegenerative concerns.',
    'الألومنيوم معدن شائع الوجود في البيئة وفي المنتجات الاستهلاكية اليومية، ويوجد في مضادات الحموضة ومسحوق الخبيز وأواني الطهي، وكمكوّن فعّال في مزيلات التعرّق. وقد ارتبط التعرّض المرتفع أو المطوّل له بأمراض العظام ومخاوف محتملة تتعلق بالتنكّس العصبي.'],
  nickel: ['Nickel is a metal commonly used in consumer products and can be found in stainless steel cookware, jewelry, and zippers, as well as naturally in foods such as nuts and chocolate. The most common effect of exposure is allergic contact dermatitis, and inhaled nickel dust has been linked to increased cancer risk.',
    'النيكل معدن شائع الاستخدام في المنتجات الاستهلاكية، ويوجد في أواني الطهي المصنوعة من الفولاذ المقاوم للصدأ والمجوهرات والسحّابات، كما يوجد طبيعيًا في أطعمة مثل المكسرات والشوكولاتة. وأكثر آثار التعرّض له شيوعًا التهاب الجلد التحسّسي، وقد ارتبط استنشاق غبار النيكل بزيادة خطر الإصابة بالسرطان.'],
  arsenic: ['Arsenic is a naturally occurring toxic element and can be found in some well water and rice, and in materials historically used for pressure-treated wood. Long-term exposure has been associated with increased risks to skin, lung, and bladder health, as well as effects on cardiovascular health.',
    'الزرنيخ عنصر سام يوجد في الطبيعة، ويمكن أن يوجد في بعض مياه الآبار والأرز، وفي مواد استُخدمت تاريخيًا في معالجة الأخشاب المضغوطة. وقد ارتبط التعرّض الطويل له بزيادة المخاطر على صحة الجلد والرئتين والمثانة، إلى جانب تأثيرات على صحة القلب والأوعية الدموية.'],
  cadmium: ['Cadmium is a toxic heavy metal and can be found in tobacco smoke and in leafy vegetables grown in contaminated soil. Long-term exposure has been associated with reduced kidney function and decreased bone density, including an increased risk of osteoporosis.',
    'الكادميوم معدن ثقيل سام يوجد في دخان التبغ وفي الخضروات الورقية المزروعة في تربة ملوّثة. وقد ارتبط التعرّض الطويل له بتراجع وظائف الكلى وانخفاض كثافة العظام، بما في ذلك زيادة خطر الإصابة بهشاشة العظام.'],
  barium: ['Barium is a naturally occurring nonessential metal and can be found in foods such as nuts, grains, and root vegetables. Some deep well water, as well as medical imaging products and certain paints or glass, also contain barium. Long-term or elevated exposure has been associated with changes in heart rhythm, muscle weakness, and higher blood pressure.',
    'الباريوم معدن غير أساسي يوجد في الطبيعة، ويمكن أن يوجد في أطعمة مثل المكسرات والحبوب والخضروات الجذرية. كما تحتوي بعض مياه الآبار العميقة، ومنتجات التصوير الطبي، وبعض أنواع الطلاء أو الزجاج على الباريوم. وقد ارتبط التعرّض الطويل أو المرتفع له بتغيّرات في نظم القلب وضعف العضلات وارتفاع ضغط الدم.'],
  lead: ['Lead is a toxic metal and can be found in old paint dust, aging pipes, and contaminated soil. Long-term exposure can affect brain development and behavior, particularly in children.',
    'الرصاص معدن سام يوجد في غبار الطلاء القديم والأنابيب المتقادمة والتربة الملوّثة. وقد يؤثر التعرّض الطويل له في نمو الدماغ والسلوك، ولا سيما لدى الأطفال.'],
  lithium: ['Lithium is a naturally occurring element found in some drinking water and is also used as a mood-stabilizing medication. High or prolonged exposure can affect kidney function, cause tremors, and impact neurological health.',
    'الليثيوم عنصر يوجد في الطبيعة في بعض مياه الشرب، ويُستخدم أيضًا كدواء في حالات التقلب المزاجي. وقد يؤثر التعرّض المرتفع أو المطوّل له في وظائف الكلى، ويسبب الرعاش، ويؤثر في الصحة العصبية.'],
  strontium: ['Strontium is a naturally occurring element found in soil and seafood, and can also be present in specialized toothpastes and fortified foods, such as formula or high-protein drinks. Strontium levels commonly detected in food and environmental sources have not been linked to adverse effects in the scientific literature.',
    'السترونتيوم عنصر يوجد في الطبيعة في التربة والمأكولات البحرية، وقد يوجد أيضًا في معجون الأسنان والأطعمة المدعّمة، مثل حليب الرضّع أو المشروبات عالية البروتين. ولم تربط الدراسات العلمية مستويات السترونتيوم الشائع رصدها في الغذاء والمصادر البيئية بأي آثار ضارة.'],
};

/** The laboratory's fixed "Your … levels …" sentence patterns; null when the wording is new. */
export function levelSentence(text, pending = false) {
  const el = (n) => ELEMENTS[n.toLowerCase()];
  const FEM = pending ? { ...FEM_APPROVED, ...PENDING_LEVELS.fem } : FEM_APPROVED;
  const MASC = pending ? { ...MASC_APPROVED, ...PENDING_LEVELS.masc } : MASC_APPROVED;
  const L = `(${Object.keys(FEM).join('|')})`;
  let m = new RegExp(`^Your ([a-z]+) levels (?:were|are) ${L} throughout\\.$`).exec(text);
  if (m && el(m[1])) return `كانت مستويات ${el(m[1])} لديك ${FEM[m[2]]} طوال الفترة.`;
  m = new RegExp(`^Your ([a-z]+) levels (?:were|are) (primarily|almost entirely) ${L}(?:, with a longest continuous stretch of (\\d+) days?)?\\.$`).exec(text);
  if (m && el(m[1])) {
    const how = m[2] === 'primarily' ? 'في الغالب' : m[3] === 'HIGH' || m[3] === 'ELEVATED' ? 'كليًا تقريبًا' : 'بالكامل تقريبًا';
    return `مستويات ${el(m[1])} لديك ${FEM[m[3]]} ${how}${m[4] ? `، وبلغت أطول فترة متواصلة ${days(+m[4])}` : ''}.`;
  }
  m = new RegExp(`^Your ([a-z]+) levels fluctuated (?:from|between) ${L} (?:to|and) ${L}(?:, with the ${L} level having a longest continuous stretch of (\\d+) days?)?\\.$`).exec(text);
  if (m && el(m[1])) return `تذبذبت مستويات ${el(m[1])} لديك بين ال${MASC[m[2]]} وال${MASC[m[3]]}${m[5] ? `، وبلغت أطول فترة متواصلة للمستوى ال${MASC[m[4]]} ${days(+m[5])}` : ''}.`;
  return null;
}
/** "strontium, barium, lithium, and cadmium" → joined Arabic names; null when any name is unknown. */
function elementList(text) {
  const names = text.replace(/,? and /g, ', ').split(/,\s*/).map((x) => ELEMENTS[x.trim().toLowerCase()]);
  return names.length && names.every(Boolean) ? names.join(' و') : null;
}

export const normalise = (raw) => raw.replace(/[’‘]/g, "'").replace(/\s+/g, ' ').replace(/ ([.,;:])/g, '$1').trim();
export const key = (s) => s.replace(/[’‘]/g, "'").replace(/7-days/g, '7 days').replace(/\s+/g, '');
const PENDING = new Map([...PENDING_LABELS.map(([en, ar, align]) => [key(en), { ar, align }]), ...PENDING_PARAGRAPHS.map(([en, ar]) => [key(en), { ar, align: 'p' }])]);
const PENDING_TAIL = new Map(PENDING_SENTENCES.map(([en, ar]) => [key(en), ar]));
/** Group introductions ("<elements>: These …"): the approved sentence with the elements in the laboratory's order. */
const INTROS = PARAGRAPHS.filter(([en]) => /^[A-Z][a-z]+(, [A-Z][a-z]+)*,? and [A-Z][a-z]+: /.test(en)).map(([en, ar]) => [key(en.slice(en.indexOf(':'))), ar.slice(ar.indexOf(':**'))]);
const EXACT = new Map([
  ...LABELS.map(([en, ar, align, bold]) => [key(en), { ar: bold ? `**${ar}**` : ar, align }]),
  ...PARAGRAPHS.map(([en, ar]) => [key(en), { ar, align: 'p' }]),
]);
const DESC = Object.entries(DESCRIPTIONS).map(([el, [en, ar]]) => ({ el, k: key(en), ar }));
/** Longest entry, in characters without spaces: lets the matcher stop early. */
export const MAX_KEY = Math.max(...[...EXACT.keys(), ...PENDING.keys()].map((k) => k.length), ...DESC.map((d) => d.k.length)) + 260;

/** Splits "Your … levels …. Your average …." into its sentences and translates each; null when one is unknown. */
function closing(text, element, pending) {
  const [first, ...more] = text.split(/(?<=\.) (?=Your )/);
  if (!first.startsWith(`Your ${element} `)) return null;
  const out = [levelSentence(first, pending), ...more.map((s) => (pending ? PENDING_TAIL.get(key(s)) ?? averageSentence(s) : null))];
  return out.every(Boolean) ? out.join(' ') : null;
}

/**
 * Arabic for one laboratory text block ({ ar, align }) or null when it is not in the approved wording.
 * `pending` also uses arabic-pending.mjs (on for customer reports since 30 Dec 2026).
 */
export function arabicFor(raw, pending = false) {
  const text = normalise(raw);
  const k = key(text);
  const hit = EXACT.get(k) ?? (pending ? PENDING.get(k) : null);
  if (hit) return hit;
  let m = /^(\d{4})-([A-Z][a-z]{2})-(\d{2})$/.exec(text);
  if (m && MONTHS[m[2]]) return { ar: `${+m[3]} ${MONTHS[m[2]]} ${m[1]}`, align: 'l' };
  for (const d of DESC) {
    if (!k.startsWith(d.k)) continue;
    const at = text.search(/Your [a-z]+ levels /);
    if (at < 0) continue;
    const before = key(text.slice(0, at)).slice(d.k.length);
    const extra = before ? (pending ? PENDING_TAIL.get(before) : null) : '';
    const level = closing(text.slice(at), d.el, pending);
    if (level && extra != null) return { ar: `${d.ar}${extra ? ` ${extra}` : ''} **${level}**`, align: 'p' };
  }
  const colon = text.indexOf(':');
  if (colon > 0) {
    const intro = INTROS.find(([rest]) => rest === key(text.slice(colon)));
    const names = intro && elementList(text.slice(0, colon));
    if (names) return { ar: `**${names}${intro[1]}`, align: 'p' };
  }
  m = /^The levels of (.+) were within the typical range compared with our reference database\.$/.exec(text);
  if (m) { const l = elementList(m[1]); if (l) return { ar: `كانت مستويات ${l} ضمن النطاق المعتاد مقارنةً بقاعدة بياناتنا المرجعية.`, align: 'p' }; }
  m = /^Your hair levels of (.+) were higher than typical compared with our reference database\. The guidance below is specifically tailored to review practical, everyday sources that could contribute to these higher levels in hair and to support informed lifestyle choices\.$/.exec(text);
  if (m) {
    const l = elementList(m[1]);
    if (l) return { ar: `كانت مستويات ${l} في شعرك أعلى من المعتاد مقارنةً بقاعدة بياناتنا المرجعية. وقد صُمّمت الإرشادات التالية خصيصًا لمراجعة المصادر العملية اليومية التي قد تسهم في هذه المستويات المرتفعة في الشعر، ولدعم اتخاذ قرارات مدروسة بشأن نمط الحياة.`, align: 'p' };
  }
  if (pending) {
    for (let i = 0; i < PATTERN_COUNT; i++) { const ar = patternOf(text, i); if (ar) return { ar, align: 'p' }; }
  }
  return null;
}

export const PATTERN_COUNT = PENDING_PATTERNS.length;
/** A drafted sentence with element names in it, filled in for this text; null when the text has another form. */
export function patternOf(text, i) {
  const [re, ar] = PENDING_PATTERNS[i];
  const lists = re.exec(text)?.slice(1).map(elementList);
  return lists?.every(Boolean) ? ar.replace(/\{([abc])\}/g, (_, x) => lists['abc'.indexOf(x)]) : null;
}
/** Alignment of a known label or paragraph (also for drafted ones, whose place on the page is known). */
export const alignFor = (text) => (EXACT.get(key(text)) ?? PENDING.get(key(text)))?.align ?? null;

/** Arabic for one part of a block (see wording.mjs): a full text, an element description, or one result sentence. */
export function arabicPart(text, { pending = false, levels = false, patterns = new Set() } = {}) {
  const whole = arabicFor(text, pending);
  if (whole) return whole.ar;
  const level = levelSentence(text, pending || levels);
  if (level) return level;
  const k = key(text);
  if (pending && PENDING_TAIL.has(k)) return PENDING_TAIL.get(k);
  if (pending && averageSentence(text)) return averageSentence(text);
  for (const d of DESC) {
    if (k === d.k) return d.ar;
    if (pending && k.startsWith(d.k) && PENDING_TAIL.has(k.slice(d.k.length))) return `${d.ar} ${PENDING_TAIL.get(k.slice(d.k.length))}`;
  }
  for (const i of patterns) { const ar = patternOf(text, i); if (ar) return ar; }
  return null;
}
