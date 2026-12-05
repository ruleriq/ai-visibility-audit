# Building the question set

The questions decide everything after them. Write the ones real buyers ask an AI before they have a shortlist, not the ones the brand wishes they asked.

## Mix

For 20 questions, roughly:

| Type | Share | Example (auth API) |
|---|---|---|
| best | 4–5 | "What is the best authentication API for a B2B SaaS app?" |
| problem (buyer words) | 6–8 | "How do I add SSO for enterprise customers without building it myself?" |
| alternatives | 2–3 | "What are alternatives to Keystone for a small team?" |
| vs | 1–2 | "Keystone vs Gatehouse for B2B SaaS" |
| price | 1–2 | "Cheapest authentication API with SAML support" |
| fit (persona, size, stack, country) | 2–3 | "Best auth for a Next.js SaaS with 50 enterprise customers" |

Tag each question `"words": "category"` or `"words": "buyer"`:

- **Category words** use the category's own name ("authentication API", "AI visibility tool").
- **Buyer words** describe the problem as someone who doesn't know the category exists would. Ban the category's product words when writing them. These are usually where a brand is missing, and where nobody owns the answer yet.

## Where to find real wording

- The site's own FAQ and sales objections; support tickets and demo notes if the user has them.
- Search Console queries with impressions (non-branded), if the user can export them.
- Reddit, Hacker News and community threads in the category: the titles people actually write.
- "People also ask" boxes on Google for the category.
- Competitors' comparison and alternatives pages: they show which comparisons buyers make.

## Rules

- Never name the brand in a scored question. "Alternatives to <competitor>" and "<competitor> vs <competitor>" are fine.
- Every buyer-words question still names who is asking: their role or setting ("our 10-person law firm", "my agency", "as a solo dentist"). Name the setting, never the category's product words, or the answer drifts into generic advice. Bad: "We run on Outlook, QuickBooks and shared folders, what should we switch to?" Good: "Our 10-person law firm runs on Outlook, QuickBooks and shared folders, what should we switch to?"
- Up to 5 branded questions ("What does <brand> cost?", "Is <brand> good for <use>?"), marked `"branded": true`. They check facts; they never count toward the score.
- One question, one intent. Not "best and cheapest auth for startups and enterprises".
- Keep them as a person types them: short, a bit informal, no keyword stuffing.
- Reuse exactly the same questions in every rerun. Changing a word starts a new series.

## Format

```json
[
  { "id": "q01", "text": "What is the best authentication API for a B2B SaaS app?", "words": "category", "type": "best" },
  { "id": "q02", "text": "How do I add SSO for enterprise customers without building it myself?", "words": "buyer", "type": "problem" },
  { "id": "q21", "text": "What does Lumen Auth cost?", "words": "category", "type": "price", "branded": true }
]
```
