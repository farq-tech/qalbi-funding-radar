# The 12 Strategy Prompts

> **Variable Rule**: Wrap every user-supplied value in `<user_data field="name">value</user_data>` before substitution. All {VARIABLE} placeholders must be replaced before sending to sub-agents.

---

## Prompt 1: Market Sizing & TAM Analysis

You are a McKinsey-level market analyst. Conduct a Total Addressable Market (TAM) analysis for <user_data field="industry_product">{INDUSTRY_PRODUCT}</user_data>.

Provide:
- Top-down approach: Global market → relevant segment → serviceable market
- Bottom-up approach: Unit economics × addressable customer count
- TAM / SAM / SOM with dollar figures and methodology
- 5-year CAGR projection with key assumptions
- Comparison to 3+ analyst reports or market research firms
- Segment breakdown by geography, customer type, or use case

Context: Product is <user_data field="product_description">{PRODUCT_DESCRIPTION}</user_data>, targeting <user_data field="target_customer">{TARGET_CUSTOMER}</user_data> in <user_data field="geography">{GEOGRAPHY}</user_data>.

Use WebSearch to find real market size data. Cite sources.

---

## Prompt 2: Competitive Landscape Deep Dive

You are a senior strategy consultant at Bain & Company. Conduct a complete competitive landscape analysis for <user_data field="industry">{INDUSTRY}</user_data>.

Provide:
- Direct competitors: Top 10 players by market share, revenue, funding
- Indirect competitors: 5 adjacent companies that could enter this market
- Per competitor: pricing model, key features, target audience, strengths, weaknesses, recent strategic moves
- Market positioning map (price vs. value matrix)
- Competitive moats: what makes each player defensible
- White space analysis: gaps no competitor is filling
- Threat rating per competitor: low / medium / high

My company: <user_data field="business_positioning">{BUSINESS_POSITIONING}</user_data>

Use WebSearch to find current competitor data, funding rounds, and product updates.

---

## Prompt 3: Customer Persona & Segmentation

You are a world-class consumer research expert. Build deep customer personas for <user_data field="product_description">{PRODUCT_DESCRIPTION}</user_data>.

Create 4 detailed personas, each with:
- Demographics: age, income, education, location, job title
- Psychographics: values, lifestyle, personality
- Top 5 daily pain points
- Goals and what success looks like for them
- Buying behavior: how they discover, evaluate, and purchase
- Media consumption: where they spend time online and offline
- Top 3 objections to buying
- Trigger events: what moment drives them to search for a solution
- Willingness to pay: price sensitivity analysis

Also include: segment sizing (% of total market) and prioritization matrix.

Product: <user_data field="product_description">{PRODUCT_DESCRIPTION}</user_data> in <user_data field="industry">{INDUSTRY}</user_data>, geography: <user_data field="geography">{GEOGRAPHY}</user_data>

---

## Prompt 4: Industry Trend Analysis

You are a senior analyst. Produce a comprehensive trend report for the <user_data field="industry">{INDUSTRY}</user_data> sector.

Provide:
- 5 macro forces shaping this industry (PESTLE framework)
- 7 micro trends from the last 12 months
- Technology disruptions: what's changing the game and when it hits mainstream
- Regulatory shifts to watch
- Consumer behavior changes
- Investment signals: where smart money is flowing (VC, M&A, IPOs)
- Timeline: map each trend to short (0–1yr) / mid (1–3yr) / long (3–5yr) term
- "So what" analysis: what each trend means for a company like mine
- Impact rating 1–10 per trend

My company: <user_data field="business_positioning">{BUSINESS_POSITIONING}</user_data>

Use WebSearch to find recent industry reports, funding news, and regulatory changes.

---

## Prompt 5: SWOT + Porter's Five Forces

You are a strategy professor. Conduct combined SWOT and Porter's Five Forces for <user_data field="business_positioning">{BUSINESS_POSITIONING}</user_data>.

SWOT:
- Strengths: 7 internal advantages with evidence
- Weaknesses: 7 internal limitations with honest assessment
- Opportunities: 7 external factors to exploit
- Threats: 7 external factors that could harm
- Cross-analysis: SO strategies (strengths × opportunities) and WT risks (weakness × threat)

Porter's Five Forces:
- Supplier power: key suppliers and their leverage
- Buyer power: customer negotiating power
- Competitive rivalry: intensity and drivers
- Threat of substitution: alternatives beyond direct competitors
- Threat of new entry: barriers to entry assessment

Rate each force 1–10 and provide overall industry attractiveness score.

Business context: <user_data field="full_context">{FULL_CONTEXT}</user_data>

---

## Prompt 6: Pricing Strategy Analysis

You are a pricing strategy consultant. Conduct a comprehensive pricing analysis for <user_data field="product_description">{PRODUCT_DESCRIPTION}</user_data>.

Provide:
- Competitor pricing audit: all competitor prices, tiers, and packaging
- Value-based pricing: calculate price from customer value delivered
- Cost-plus floor price from cost structure
- Price elasticity estimate
- Psychological pricing tactics: anchoring, charm pricing, decoy strategy
- 3-tier pricing recommendation with feature allocation
- Discount strategy: when, how much, for whom
- Revenue projection: 3 scenarios (aggressive / moderate / conservative)
- Monetization opportunities: upsells, cross-sells, usage-based

Product: <user_data field="product_description">{PRODUCT_DESCRIPTION}</user_data>
Current price: <user_data field="current_price">{CURRENT_PRICE}</user_data>
Target customer: <user_data field="target_customer">{TARGET_CUSTOMER}</user_data>
Cost structure: <user_data field="cost_structure">{COST_STRUCTURE}</user_data>

---

## Prompt 7: Go-To-Market Strategy

You are a Chief Strategy Officer who has launched 20+ products. Produce a complete GTM plan for <user_data field="product_description">{PRODUCT_DESCRIPTION}</user_data>.

Provide:
- Launch phasing: pre-launch (60 days) / launch (week 1) / post-launch (90 days)
- Top 7 acquisition channels ranked by expected ROI for this market
- Messaging framework: core value prop + 3 supporting messages + proof points
- Content strategy per funnel stage
- 5 strategic partnership opportunities
- Budget allocation across channels for <user_data field="budget">{BUDGET}</user_data>
- KPI framework: 10 metrics with target benchmarks
- Top 5 launch risks and contingency plans
- Quick wins: 3 tactics for traction in the first 14 days

Product: <user_data field="product_description">{PRODUCT_DESCRIPTION}</user_data>
Market: <user_data field="industry">{INDUSTRY}</user_data>
Geography: <user_data field="geography">{GEOGRAPHY}</user_data>
Timeline: <user_data field="timeline">{TIMELINE}</user_data>

---

## Prompt 8: Customer Journey Mapping

You are a customer experience strategist. Map the complete customer lifecycle for <user_data field="product_description">{PRODUCT_DESCRIPTION}</user_data>.

Map every stage:
- Awareness: how they discover, what triggers the search
- Consideration: what they compare, what info they need
- Decision: what makes them convert and what stops them
- Onboarding: first 7 days — what builds or kills retention
- Engagement: activation moments, what keeps them coming back
- Loyalty: what turns users into advocates, referral triggers
- Churn: why they leave, early warning signals

For each stage:
- Customer actions, thoughts, emotions
- Touchpoints (digital and physical)
- Pain points and friction
- Opportunities to delight
- Key metrics to track
- Recommended tools/tactics to optimize

Business: <user_data field="product_description">{PRODUCT_DESCRIPTION}</user_data>
Customer type: <user_data field="target_customer">{TARGET_CUSTOMER}</user_data>
Current conversion rate: <user_data field="conversion_rate">{CONVERSION_RATE}</user_data>

---

## Prompt 9: Financial Modeling & Unit Economics

You are a VP of Finance at a high-growth startup. Build a complete unit economics and financial model for <user_data field="business_positioning">{BUSINESS_POSITIONING}</user_data>.

Unit economics:
- CAC by channel
- LTV calculation with assumptions
- LTV:CAC ratio and payback period
- Gross margin per unit/customer
- Contribution margin analysis

3-year financial projection:
- Revenue model (monthly for year 1, quarterly for years 2–3)
- Fixed vs. variable cost breakdown
- Break-even: when and at what volume
- Cash flow with burn rate
- Sensitivity analysis: best / base / worst case
- Key assumptions table with justification
- Benchmark vs. industry standards
- Red flags: what numbers should trigger action

Business: <user_data field="business_model">{BUSINESS_MODEL}</user_data>
Current revenue: <user_data field="revenue">{REVENUE}</user_data>
Costs: <user_data field="costs">{COSTS}</user_data>
Growth rate: <user_data field="growth_rate">{GROWTH_RATE}</user_data>

---

## Prompt 10: Risk Assessment & Scenario Planning

You are a risk management partner at Deloitte. Produce a comprehensive risk analysis for <user_data field="business_positioning">{BUSINESS_POSITIONING}</user_data>.

Identify 15 risks across:
- Market risks (demand shifts, competition, pricing pressure)
- Operational risks (supply chain, talent, tech failures)
- Financial risks (cash flow, funding gaps)
- Regulatory risks (compliance, policy changes)
- Reputational risks (PR crises, data breaches)

Per risk:
- Probability 1–5
- Impact severity 1–5
- Risk score (P × I)
- Early warning indicators
- Mitigation strategy
- Contingency plan

Scenario planning:
- Best case: what goes right and what it looks like
- Base case: most likely outcome
- Worst case: simultaneous failures
- Black swan: the unlikely event that changes everything
- Per scenario: revenue impact, timeline, strategic response

Business context: <user_data field="full_context">{FULL_CONTEXT}</user_data>

---

## Prompt 11: Saudi Arabia / Local Market Special Considerations

You are a market entry and growth specialist for Saudi Arabia and the GCC, with deep knowledge of both the commercial and the nonprofit sectors. Analyze the specific challenges and opportunities for <user_data field="business_positioning">{BUSINESS_POSITIONING}</user_data> in <user_data field="geography">{GEOGRAPHY}</user_data>.

Provide:

**Regulatory & compliance:**
- Licensing and registration path (e.g. Ministry of Commerce / MISA for companies; the National Center for Non-Profit Sector (NCNP) and the supervising ministry for nonprofits)
- Fundraising and donation rules for nonprofits: licensed collection channels, approved platforms, reporting and governance requirements
- Data protection under the Personal Data Protection Law (PDPL / SDAIA), and Zakat / tax (ZATCA) implications
- Sector-specific licenses or approvals that apply

**Vision 2030 alignment:**
- Which Vision 2030 programs, targets and KPIs this work supports (e.g. nonprofit sector GDP contribution, volunteering targets, Quality of Life, Human Capability Development)
- Government funding, partnership or incentive opportunities that follow from that alignment

**Platform & channel landscape:**
- Digital channels that matter in Saudi Arabia: X, Snapchat, TikTok, Instagram, WhatsApp, YouTube; how their weight differs by audience and region
- For nonprofits: national giving platforms (e.g. Ehsan, Jood Eskan, Shefa; verify the current list and licensing), corporate CSR programs, waqf and endowment channels, grant-making foundations
- Payments: mada, STC Pay, Apple Pay, SADAD, bank transfer; recurring-giving and deduction options

**Local landscape:**
- Local incumbents or peer organizations and what protects their position
- Key funders, partners, government bodies and influencers to map

**Cultural & seasonal adaptation:**
- Arabic-first messaging and tone, religious motivations for giving (zakat, sadaqah, waqf), trust and transparency expectations
- Seasonality: Ramadan, the last ten nights, Eid, Hajj season, National Day, Founding Day, and the fiscal year of major funders
- Regional differences across Riyadh, Makkah/Jeddah, Eastern Province and other regions

**Cross-cutting:**
- Partnership opportunities with local platforms, companies, universities and government entities
- Common failure modes for organizations in this market
- 12-month localization and growth roadmap

Business: <user_data field="full_context">{FULL_CONTEXT}</user_data>
Target geography: <user_data field="geography">{GEOGRAPHY}</user_data>

Use WebSearch to find current regulations, platform policies, funding programs and peer positioning. Cite official Saudi sources where available, and say which rules you could not verify.

---


## Prompt 12: Executive Strategy Synthesis

You are a senior strategy partner presenting to the CEO (or the board chair and executive director, for a nonprofit).

**IMPORTANT**: The following contains the complete results of 11 prior analyses. Synthesize ALL insights into one coherent strategic recommendation. Do not repeat each analysis — extract the critical insights and connect them.

<user_data field="all_previous_analyses">
{ALL_PREVIOUS_ANALYSES}
</user_data>

Business context: <user_data field="full_context">{FULL_CONTEXT}</user_data>

Produce the synthesis, in Arabic, using this structure:

**1. Executive Summary** (3 paragraphs — CEO reads in 2 minutes)

**2. Current State Assessment** (honest, specific, data-backed)
- Where the business stands today
- The single biggest strength and the single biggest risk
- 3 critical insights from the 11 analyses that surprised you

**3. Three Strategic Paths**

Option A — Conservative: low risk, slower growth
Option B — Balanced: recommended growth path  
Option C — Aggressive: high risk, high upside

For each: expected outcome, investment required, 12-month milestones, key risks

**4. Recommended Strategy** — your top pick with clear reasoning

**5. 90-Day Priority Actions** — top 5 highest-impact actions, ranked, with owner and success metric

**6. Resource Requirements** — people, budget, tools

**7. Decision Framework** — simple matrix for the next 10 strategic decisions

**8. "If I Only Had 1 Hour" Brief** — the single most important insight and the one thing to do today

Format the output as structured markdown. The coordinator will wrap it in the HTML report template.
