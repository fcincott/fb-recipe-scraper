# Facebook Recipe Video → Recipe Page

Scrapes a Facebook recipe video, captures frames, reads the overview and comments, and uses Claude to generate a structured recipe webpage that your recipe app can import.

## How it works

1. **Scrapes** the Facebook video page with a headless browser (Puppeteer)
2. **Captures screenshots** from the video at intervals to see the cooking steps
3. **Expands the overview/description** where creators often post the full recipe
4. **Reads comments** for additional recipe details
5. **Analyzes** everything with Claude (Anthropic) to extract a structured recipe
6. **Generates** a self-contained HTML page with Schema.org Recipe JSON-LD markup and embedded video frames

## Setup

```bash
npm install
```

Create a `.env` file in the project root with your Anthropic API key:

```
ANTHROPIC_API_KEY=sk-ant-your-key-here
```

Or set it as an environment variable:

```bash
export ANTHROPIC_API_KEY=sk-ant-your-key-here
```

## Usage

```bash
# Basic usage
node src/index.js "https://www.facebook.com/watch/?v=123456789"

# Specify output directory
node src/index.js "https://www.facebook.com/reel/123456" -o ./my-recipes

# Just scrape without AI (saves raw data and screenshots)
node src/index.js "https://www.facebook.com/watch/?v=123456789" --no-ai
```

## Supported URL formats

- `https://www.facebook.com/watch/?v=...`
- `https://www.facebook.com/reel/...`
- `https://www.facebook.com/username/videos/...`
- `https://fb.watch/...`

## Output

The tool creates an output directory with:

- `recipe-name.html` — Self-contained recipe page with Schema.org markup and embedded video frames
- `recipe.json` — Structured recipe data
- `scraped-data.json` — Raw scraped text (post text, overview, first comment, all comments)
- `screenshots/` — Captured video frames as PNG files

## Importing into recipe apps

The generated HTML includes [Schema.org Recipe](https://schema.org/Recipe) JSON-LD markup, which is the standard that recipe apps use to import recipes. Most apps support this:

- **Paprika** — Import from URL or file
- **Mealime** — Import from URL
- **AnyList** — Import from URL
- **Whisk** — Import from URL
- **Copy Me That** — Import from URL
- **Recipe Keeper** — Import from URL

You can either:
1. Open the HTML file locally and use your app's import feature
2. Host it somewhere (GitHub Pages, Netlify Drop, etc.) and paste the URL

## Environment variables

| Variable | Required | Description |
|---|---|---|
| `ANTHROPIC_API_KEY` | Yes (unless `--no-ai`) | Your Anthropic API key |
| `PUPPETEER_NO_SANDBOX` | No | Set to `1` to disable Chromium sandbox (for Docker/CI) |
| `DEBUG` | No | Set to `1` for verbose error stack traces |

## Limitations

- Facebook requires login for some content. Public videos work best.
- Video frame capture depends on the video player being accessible in the DOM.
- AI extraction quality depends on what's visible in the frames, overview, and comments.
- Rate limits apply to both Facebook scraping and Anthropic API calls.

## Tips

- Videos where the creator posts the recipe in the overview or first comment work best
- Use `--no-ai` first to check what the scraper captures before spending API credits
- If the AI misses something, check `scraped-data.json` for the raw text
- You can edit `recipe.json` and regenerate the page if needed

## License

[MIT](LICENSE)
