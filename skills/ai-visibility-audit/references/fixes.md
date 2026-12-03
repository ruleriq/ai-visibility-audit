# Drafting fixes

Draft into `audit/fixes/`. Never publish, send or merge anything yourself.

## By label

**Cited, not named.** Usually the fastest win: the engine already reads the page, and pages that sit lower in what an engine reads gain the most from the edits below. The engine read the brand's page and still didn't name it. Open that page and make its first lines say who the product is for, what it costs and how it compares. Add the question as a heading with a direct two- or three-sentence answer that names the brand.

**Competitors named instead.** Two parts:
1. On the site: an answer page or FAQ for the exact question, honest about who each option suits.
2. Off the site: list the pages the answers cited that name competitors and not the brand (roundups, directories, review sites, Reddit threads, videos). For each, draft a short, factual note to the owner or a genuinely useful reply. Never a fake review, a paid placement presented as editorial, or an astroturfed comment.

**Open ground.** Nobody tracked owns the question. Publish the clearest answer to it: the question as the H2, a direct answer first, then the detail. These are often the fastest wins.

**Wrong facts.** Fix the brand's own page first (the source is often an old page on its own site), then ask the owner of the cited page for a correction with the source URL.

## Make it easy to quote

In the GEO study (Aggarwal et al., KDD 2024, https://arxiv.org/abs/2311.09735), three edits raised a page's share of generated answers the most: adding statistics, adding quotations, and citing sources. Keyword stuffing did not help and sometimes hurt. Their engine was a simulation and their queries mostly informational, so treat this as direction, not a promised lift; the rerun (Step 9) is what shows whether it worked for this brand.

- **Numbers:** use specific figures from the brand's own pages (prices, limits, plan sizes, published customer counts, dated benchmarks), each with where it comes from. If the site has none, say what to measure and publish; never invent one.
- **Quotes:** a short, attributed quote from a named person (founder, customer, analyst) only if it already exists publicly or the user supplies it. Mark it `[QUOTE: needs a real source]` otherwise.
- **Sources:** link the primary source for each claim (the pricing page, docs, a study), and date facts that change.
- **Fluent, plain prose:** easy to lift into an answer. No repeated keywords.

## Checklist for every draft

- Answers the question in the first two sentences, in plain words.
- Names the brand, the category and who it's for.
- Every fact matches the live site: prices, plans, limits. No invented numbers, customers or awards.
- Honest about when a competitor is the better choice. Pages that only praise the brand get cited less and trusted less.
- At least one specific, sourced number; quotes only if real and attributed; a source link for each claim.
- FAQPage JSON-LD text matches the visible text exactly.
- Dated where facts change (prices, comparisons).
