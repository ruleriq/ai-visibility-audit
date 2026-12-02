# Reading the site check

`npx -y ruleriq-readability <url> --json` returns a 0–100 score and one result per check. What each means and what to do:

| Check | Why it matters | Fix |
|---|---|---|
| Search crawlers blocked (OAI-SearchBot, Claude-SearchBot, PerplexityBot, Googlebot, Bingbot) | These fetch pages to answer live questions. Blocked means the engine can't read you when it searches. | Allow them in robots.txt. The result names the exact line. |
| Training crawlers blocked (GPTBot, ClaudeBot, Google-Extended) | Affects what future models know, not live answers. A business choice. | Leave as the user prefers; say what it does and doesn't affect. |
| Little text without JavaScript | Many crawlers don't run JavaScript. A page that renders in the browser can be empty to them. | Server-render or pre-render key pages: home, pricing, product, comparison pages. |
| No price in plain text | Engines quote prices from text they can read. A price in an image or a script gets guessed or copied from an old page. | Put each plan's price in HTML text, plus Offer structured data. |
| No Organization / Product structured data | Helps engines tie the site to one company and product. | Add JSON-LD with the name, URL, description and offers. |
| No FAQPage data | Question-shaped answers are easy for engines to lift. | Add an FAQ section and FAQPage JSON-LD that match the visible text exactly. |
| No llms.txt | A small signal. Keep one accurate, don't expect it to move answers on its own. | Add `/llms.txt`: an H1 with the name, a one-line summary, links to key pages. |
| No sitemap | Slows discovery of new pages. | Publish `sitemap.xml` with real `lastmod` dates. |

Also check by hand what the script can't:

- A CDN or bot protection that challenges crawlers even when robots.txt allows them (fetch with the crawler's user agent and look for a challenge page).
- Old URLs that still get cited but now 404: redirect them.
- `noindex` or a wrong canonical on pages that should be found.
