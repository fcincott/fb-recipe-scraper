import "dotenv/config";
import { program } from "commander";
import path from "path";
import fs from "fs/promises";
import { scrapeFacebookVideo } from "./scraper.js";
import { extractRecipe } from "./recipe-extractor.js";
import { generateRecipePage } from "./page-generator.js";

program
  .name("fb-recipe-scraper")
  .description("Convert Facebook recipe videos into importable recipe pages")
  .argument("<url>", "Facebook video URL")
  .option("-o, --output <dir>", "Output directory", "./output")
  .option("--no-ai", "Skip AI extraction (just scrape and save raw data)")
  .action(async (url, options) => {
    // Validate output path against traversal
    const outputDir = path.resolve(options.output);
    const cwd = path.resolve(".");
    if (!outputDir.startsWith(cwd)) {
      console.error(
        "Error: Output directory must be within the current working directory."
      );
      process.exit(1);
    }

    console.log("╔══════════════════════════════════════════╗");
    console.log("║   🍳 Facebook Recipe Video Scraper       ║");
    console.log("╚══════════════════════════════════════════╝");
    console.log();

    // Validate URL
    let parsedUrl;
    try {
      parsedUrl = new URL(url);
    } catch {
      console.error("Error: Invalid URL provided.");
      process.exit(1);
    }

    const validHostnames = [
      "www.facebook.com",
      "facebook.com",
      "m.facebook.com",
      "web.facebook.com",
      "fb.watch",
    ];

    if (!validHostnames.includes(parsedUrl.hostname)) {
      console.error("Error: Please provide a valid Facebook video URL.");
      console.error("Supported formats:");
      console.error("  https://www.facebook.com/watch/?v=...");
      console.error("  https://www.facebook.com/reel/...");
      console.error("  https://www.facebook.com/username/videos/...");
      console.error("  https://fb.watch/...");
      process.exit(1);
    }

    try {
      // Step 1: Scrape the video page
      console.log("Step 1/3: Scraping Facebook video page...\n");
      const scraperResult = await scrapeFacebookVideo(url, path.join(outputDir, "screenshots"));

      // Save raw scraped data
      const rawDataPath = path.join(outputDir, "scraped-data.json");
      await fs.writeFile(
        rawDataPath,
        JSON.stringify(
          {
            url: scraperResult.url,
            postText: scraperResult.postText,
            overview: scraperResult.overview?.text || "",
            firstComment: scraperResult.firstComment,
            comments: scraperResult.comments,
            screenshotCount: scraperResult.screenshots.length,
          },
          null,
          2
        ),
        { mode: 0o600 }
      );
      console.log(`\nRaw data saved to ${rawDataPath}`);

      if (options.ai === false) {
        console.log("\nSkipping AI extraction (--no-ai flag). Done!");
        return;
      }

      // Step 2: Extract recipe using AI
      console.log("\nStep 2/3: Extracting recipe with AI...\n");

      if (!process.env.ANTHROPIC_API_KEY) {
        console.error("Error: ANTHROPIC_API_KEY environment variable is required.");
        console.error("Set it with: export ANTHROPIC_API_KEY=your-key-here");
        console.error("\nRaw scraped data has been saved. Run again with your API key to generate the recipe page.");
        process.exit(1);
      }

      // Basic format validation for Anthropic API keys
      const apiKey = process.env.ANTHROPIC_API_KEY;
      if (
        !apiKey.startsWith("sk-ant-") ||
        apiKey.length < 40 ||
        !/^[a-zA-Z0-9_-]+$/.test(apiKey)
      ) {
        console.error("Error: ANTHROPIC_API_KEY does not appear to be a valid Anthropic key.");
        console.error("Keys should start with 'sk-ant-' and contain only alphanumeric characters, hyphens, and underscores.");
        process.exit(1);
      }

      const recipe = await extractRecipe(scraperResult);

      // Save extracted recipe JSON
      const recipePath = path.join(outputDir, "recipe.json");
      await fs.writeFile(recipePath, JSON.stringify(recipe, null, 2), { mode: 0o600 });
      console.log(`\nRecipe data saved to ${recipePath}`);

      // Step 3: Generate HTML page
      console.log("\nStep 3/3: Generating recipe page...\n");
      const html = generateRecipePage(recipe, url, scraperResult.screenshots);

      const slug = (recipe.title || "recipe")
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-|-$/g, "");
      const htmlPath = path.join(outputDir, `${slug}.html`);
      await fs.writeFile(htmlPath, html, { mode: 0o600 });

      console.log("✅ Done!\n");
      console.log(`Recipe page: ${htmlPath}`);
      console.log(`Recipe JSON: ${recipePath}`);
      console.log(`Screenshots: ${path.join(outputDir, "screenshots")}`);
      console.log();
      console.log("To import into your recipe app:");
      console.log("  1. Host the HTML file (or open it locally)");
      console.log("  2. Use your app's 'Import from URL' feature");
      console.log("  3. The Schema.org markup will be detected automatically");
    } catch (err) {
      console.error("\n❌ Error:", err.message);
      if (process.env.DEBUG) {
        console.error(err.stack);
      }
      process.exit(1);
    }
  });

program.parse();
