# Skills المحمّلة (طرف ثالث)

المكان: `.claude/skills/` — يحمّلها Claude Code تلقائيًا عند فتح هذا المستودع.
العدد: 233 skill.

| المصدر | الإصدار (commit) | الرخصة | العدد | الدور |
|---|---|---|---|---|
| [sector-skills/nonprofit-skills](https://github.com/sector-skills/nonprofit-skills) | c434a6e | MIT | 102 (`nonprofit-*`) | معرفة القطاع غير الربحي: التبرعات، المنح، الحوكمة، المالية، قياس الأثر |
| [fzfclee/consulting-skills](https://github.com/fzfclee/consulting-skills) | d53e597 | Apache-2.0 | 58 | طرق العمل الاستشاري: الأدلة، التشخيص، الاستراتيجية، القرار، التحقق |
| [l4ci/latticework](https://github.com/l4ci/latticework) | b2335b7 | MIT | 60 | أطر التفكير (SWOT، Porter، OKR، Cynefin…) |
| [andreworia/claude-consulting-skills](https://github.com/andreworia/claude-consulting-skills) | d22e7b0 | MIT | 11 | صياغة المشكلة، شجرة القضايا، الفرضيات، الخلاصة والعرض |
| [PJharwal/market-research-skill](https://github.com/PJharwal/market-research-skill) | 6c6e8bd | MIT | 1 (`market-research`) | أبحاث السوق بـ12 إطارًا |
| [YuqingNicole/mckinsey-research](https://github.com/YuqingNicole/mckinsey-research) | 21c8b65 | بلا رخصة معلنة (ثُبّت بتوجيه من المالك) | 1 (`mckinsey-research`) | تحليل سوق واستراتيجية بأسلوب McKinsey عبر 12 وحدة |

## ملاحظات
- تسعة أطر موجودة في المكتبتين consulting-skills وlatticework معًا. لذلك أخذت نسخة latticework البادئة `latticework-`:
  balanced-scorecard، business-model-canvas، force-field-analysis، jobs-to-be-done، kano-model، pestel-analysis، pre-mortem، scenario-planning، swot-analysis.
- `market-research`: عدّلت مسار السكربت إلى `.claude/skills/market-research/scripts`. السكربت يولّد خطوات نصية فقط، ولا يتصل بالشبكة.
- مكتبة nonprofit مكتوبة لسياق أمريكي (أنظمة IRS والضرائب الأمريكية). الأجزاء النظامية والضريبية لا تنطبق على الجمعيات السعودية، ويلزم مراجعتها مقابل أنظمة المركز الوطني لتنمية القطاع غير الربحي.
- نصوص الرخص في المجلدات الفرعية هنا.
- `mckinsey-research` معدّلة لتناسب Claude Code: أداة Agent بدل sessions_spawn، وWebSearch/WebFetch، والحفظ في `reports/research/` داخل المستودع، وتقرير HTML عربي من اليمين لليسار، ووحدة السوق السعودي (الأنظمة، رؤية 2030، منصات التبرع، المواسم) بدل وحدة الصين، وقراءة خاصة بالجمعيات.
