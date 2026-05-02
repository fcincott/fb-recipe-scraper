import puppeteer from "puppeteer";
import fs from "fs/promises";
import path from "path";

/**
 * Scrape a Facebook video page: grab screenshots of the video at intervals
 * and extract comments (where the recipe often lives).
 */
export async function scrapeFacebookVideo(url, outputDir) {
  await fs.mkdir(outputDir, { recursive: true });

  console.log("Launching browser...");
  const browserArgs = [
    "--disable-notifications",
    "--disable-infobars",
  ];

  // Only disable the sandbox when explicitly requested (e.g. Docker/CI as root)
  if (process.env.PUPPETEER_NO_SANDBOX === "1") {
    browserArgs.push("--no-sandbox", "--disable-setuid-sandbox");
  }

  const browser = await puppeteer.launch({
    headless: "new",
    args: browserArgs,
  });

  const page = await browser.newPage();
  await page.setViewport({ width: 1280, height: 900 });

  // Set a realistic user agent
  await page.setUserAgent(
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36"
  );

  console.log(`Navigating to ${url}...`);
  try {
    await page.goto(url, { waitUntil: "networkidle2", timeout: 60000 });
  } catch {
    // Sometimes networkidle2 times out on Facebook, that's okay
    console.log("Page load timed out, continuing with what we have...");
  }

  // Dismiss cookie/login dialogs that Facebook shows
  await dismissDialogs(page);

  // Wait a moment for content to settle
  await sleep(3000);

  // Take a full-page screenshot for context
  const fullPagePath = path.join(outputDir, "full-page.png");
  await page.screenshot({ path: fullPagePath, fullPage: false });
  console.log("Captured full page screenshot");

  // Try to find and interact with the video
  const screenshots = await captureVideoFrames(page, outputDir);
  screenshots.unshift(fullPagePath);

  // Scrape the video overview/description FIRST (before scrolling for comments)
  // This needs to happen while we're still at the top of the page
  const overview = await scrapeOverview(page, outputDir);

  // Scrape the post description / "see more" text
  const postText = await scrapePostText(page);

  // Now scroll down and scrape comments
  const textContent = await scrapeTextContent(page);

  // Grab the first comment specifically (creators often post the recipe there)
  const firstComment = await scrapeFirstComment(page);

  await browser.close();

  return {
    screenshots,
    comments: textContent,
    postText,
    overview,
    firstComment,
    url,
  };
}

async function dismissDialogs(page) {
  // Try to close common Facebook popups
  const dismissSelectors = [
    '[data-testid="cookie-policy-manage-dialog-accept-button"]',
    '[aria-label="Close"]',
    '[aria-label="Decline optional cookies"]',
    '[aria-label="Allow all cookies"]',
    'button[title="Close"]',
    // "Not Now" for login prompts
    'div[role="button"]:has-text("Not Now")',
    'a[role="button"]:has-text("Not Now")',
  ];

  for (const sel of dismissSelectors) {
    try {
      const btn = await page.$(sel);
      if (btn) {
        await btn.click();
        await sleep(1000);
      }
    } catch {
      // Ignore
    }
  }

  // Also try clicking away login walls via evaluate
  try {
    await page.evaluate(() => {
      // Close login dialog if present
      const closeButtons = document.querySelectorAll('[aria-label="Close"]');
      closeButtons.forEach((b) => b.click());

      // Remove overlay divs that block content
      const overlays = document.querySelectorAll(
        '[role="dialog"], [data-testid="cookie-policy-manage-dialog"]'
      );
      overlays.forEach((o) => o.remove());
    });
  } catch {
    // Ignore
  }
}

async function captureVideoFrames(page, outputDir) {
  const screenshots = [];

  // Try to find the video element
  const videoEl = await page.$("video");

  if (videoEl) {
    console.log("Found video element, capturing frames...");

    // Click to play if needed
    try {
      await videoEl.click();
      await sleep(2000);
    } catch {
      // Ignore click errors
    }

    // Get video duration
    const duration = await page.evaluate(() => {
      const v = document.querySelector("video");
      return v ? v.duration : 0;
    });

    const totalDuration = isNaN(duration) || duration === 0 ? 60 : duration;
    // Capture frames at intervals throughout the video
    const numFrames = Math.min(8, Math.max(4, Math.floor(totalDuration / 15)));
    const interval = totalDuration / (numFrames + 1);

    console.log(
      `Video duration: ${Math.round(totalDuration)}s, capturing ${numFrames} frames...`
    );

    for (let i = 1; i <= numFrames; i++) {
      const seekTime = Math.floor(interval * i);
      try {
        await page.evaluate((t) => {
          const v = document.querySelector("video");
          if (v) {
            v.currentTime = t;
          }
        }, seekTime);

        await sleep(1500); // Wait for frame to render

        const framePath = path.join(outputDir, `frame-${i}.png`);

        // Try to screenshot just the video element
        try {
          await videoEl.screenshot({ path: framePath });
        } catch {
          // If element screenshot fails, take viewport screenshot
          await page.screenshot({ path: framePath });
        }

        screenshots.push(framePath);
        console.log(
          `Captured frame ${i}/${numFrames} at ${seekTime}s`
        );
      } catch (err) {
        console.log(`Failed to capture frame at ${seekTime}s: ${err.message}`);
      }
    }
  } else {
    console.log(
      "No video element found, capturing page screenshots instead..."
    );

    // Scroll down and take screenshots to capture recipe content
    for (let i = 0; i < 4; i++) {
      await page.evaluate((scrollY) => {
        window.scrollTo(0, scrollY);
      }, i * 800);
      await sleep(1000);

      const framePath = path.join(outputDir, `scroll-${i}.png`);
      await page.screenshot({ path: framePath });
      screenshots.push(framePath);
      console.log(`Captured scroll screenshot ${i + 1}/4`);
    }
  }

  return screenshots;
}

async function scrapePostText(page) {
  try {
    // Try to expand "See more" on the post
    const seeMoreButtons = await page.$$('div[role="button"]');
    for (const btn of seeMoreButtons) {
      const text = await page.evaluate((el) => el.textContent, btn);
      if (text && text.trim().toLowerCase() === "see more") {
        try {
          await btn.click();
          await sleep(1000);
        } catch {
          // Ignore
        }
        break;
      }
    }

    // Extract the main post text
    const postText = await page.evaluate(() => {
      // Facebook post text is usually in a specific data attribute container
      const selectors = [
        '[data-ad-preview="message"]',
        '[data-testid="post_message"]',
        'div[dir="auto"][style]',
      ];

      for (const sel of selectors) {
        const el = document.querySelector(sel);
        if (el && el.textContent.trim().length > 20) {
          return el.textContent.trim();
        }
      }

      // Fallback: look for large text blocks near the top
      const allDivs = document.querySelectorAll('div[dir="auto"]');
      let longest = "";
      for (const div of allDivs) {
        const t = div.textContent.trim();
        if (t.length > longest.length && t.length > 30 && t.length < 5000) {
          longest = t;
        }
      }
      return longest;
    });

    return postText || "";
  } catch {
    return "";
  }
}

/**
 * Scrape the video overview/about/description section.
 * On Facebook Watch pages, creators often put the full recipe in the
 * video description which lives behind a "See more" expand.
 *
 * Strategy: snapshot all visible text before expanding, click "See more",
 * then snapshot again. The new text that appeared is the overview content.
 */
async function scrapeOverview(page, outputDir) {
  try {
    console.log("Looking for video overview/description section...");

    // Scroll back to top
    await page.evaluate(() => window.scrollTo(0, 0));
    await sleep(1000);

    // Snapshot all text BEFORE expanding
    const textBefore = await page.evaluate(() => {
      const texts = new Set();
      document.querySelectorAll('div[dir="auto"]').forEach((el) => {
        const t = el.textContent.trim();
        if (t.length > 5) texts.add(t);
      });
      return [...texts];
    });

    // Click ALL "See more" buttons to expand the full description
    const clicked = await page.evaluate(() => {
      let count = 0;
      const candidates = document.querySelectorAll("div, span");
      for (const el of candidates) {
        // Only match elements whose own direct text is "See more"
        // (not elements that contain "See more" deep in children)
        const text = el.textContent.trim().toLowerCase();
        const isSmallElement = el.children.length <= 1;
        if (
          isSmallElement &&
          (text === "see more" || text === "...see more" || text === "… see more")
        ) {
          el.click();
          count++;
        }
      }
      return count;
    });

    if (clicked > 0) {
      console.log(`Expanded ${clicked} 'See more' section(s)`);
    }
    await sleep(2000);

    // Also try clicking "Overview" / "About" tabs if they exist
    const clickedTab = await page.evaluate(() => {
      const tabs = document.querySelectorAll(
        '[role="tab"], [role="button"], a[role="link"]'
      );
      for (const tab of tabs) {
        const text = tab.textContent.trim().toLowerCase();
        if (
          text === "overview" ||
          text === "about" ||
          text === "about this video" ||
          text === "description"
        ) {
          tab.click();
          return true;
        }
      }
      return false;
    });

    if (clickedTab) {
      console.log("Clicked overview/about tab");
      await sleep(2000);

      // Expand again after tab switch
      await page.evaluate(() => {
        const candidates = document.querySelectorAll("div, span");
        for (const el of candidates) {
          const text = el.textContent.trim().toLowerCase();
          const isSmallElement = el.children.length <= 1;
          if (
            isSmallElement &&
            (text === "see more" || text === "...see more")
          ) {
            el.click();
          }
        }
      });
      await sleep(1000);
    }

    // Take a screenshot of the expanded view
    const overviewScreenshotPath = path.join(outputDir, "overview.png");
    await page.screenshot({ path: overviewScreenshotPath, fullPage: false });
    console.log("Captured overview screenshot");

    // Snapshot all text AFTER expanding
    const textAfter = await page.evaluate(() => {
      const texts = new Set();
      document.querySelectorAll('div[dir="auto"]').forEach((el) => {
        const t = el.textContent.trim();
        if (t.length > 5) texts.add(t);
      });
      return [...texts];
    });

    // The overview content = text that appeared after expanding
    const beforeSet = new Set(textBefore);
    const newTexts = textAfter.filter((t) => !beforeSet.has(t));

    // Also grab any text that was already visible and looks like a description
    // (the title/caption area that was visible before "See more")
    const allOverviewText = [];

    if (newTexts.length > 0) {
      allOverviewText.push(...newTexts);
      console.log(`Found ${newTexts.length} new text blocks after expanding`);
    }

    // If no new text appeared, fall back to grabbing all substantial text
    // from the post area (before comments)
    if (allOverviewText.length === 0) {
      const fallbackText = await page.evaluate(() => {
        const collected = [];
        const seen = new Set();
        const allDivs = document.querySelectorAll('div[dir="auto"]');
        for (const div of allDivs) {
          const text = div.textContent.trim();
          if (text.length > 50 && !seen.has(text)) {
            seen.add(text);
            collected.push(text);
          }
        }
        return collected;
      });
      allOverviewText.push(...fallbackText);
    }

    // Filter out UI noise
    const filtered = allOverviewText.filter(
      (t) =>
        !t.match(
          /^(Like|Reply|Share|Comment|Most relevant|Write a comment|Log In|Sign Up|See more)/i
        ) && t.length > 5
    );

    // Deduplicate: remove entries that are substrings of longer entries
    const sorted = [...filtered].sort((a, b) => b.length - a.length);
    const unique = [];
    for (const text of sorted) {
      if (!unique.some((u) => u.includes(text))) {
        unique.push(text);
      }
    }

    const combined = unique.join("\n\n");
    if (combined.length > 0) {
      console.log(`Overview text captured (${combined.length} chars)`);
    } else {
      console.log("No overview/description text found");
    }

    return {
      text: combined,
      screenshotPath: overviewScreenshotPath,
    };
  } catch (err) {
    console.log(`Error scraping overview: ${err.message}`);
    return { text: "", screenshotPath: null };
  }
}

async function scrapeTextContent(page) {
  // Scroll down to load comments
  console.log("Scrolling to load comments...");
  for (let i = 0; i < 5; i++) {
    await page.evaluate(() => window.scrollBy(0, 1000));
    await sleep(1500);
  }

  // Try to expand "View more comments" and "See more" in comments
  try {
    const expandButtons = await page.$$('div[role="button"]');
    for (const btn of expandButtons) {
      const text = await page.evaluate((el) => el.textContent, btn);
      if (
        text &&
        (text.includes("View more comments") ||
          text.includes("See more") ||
          text.includes("most relevant"))
      ) {
        try {
          await btn.click();
          await sleep(1500);
        } catch {
          // Ignore
        }
      }
    }
  } catch {
    // Ignore
  }

  // Scroll more after expanding
  for (let i = 0; i < 3; i++) {
    await page.evaluate(() => window.scrollBy(0, 800));
    await sleep(1000);
  }

  // Extract all visible text that looks like comments or recipe content
  const comments = await page.evaluate(() => {
    const results = [];

    // Get all comment-like elements
    const commentSelectors = [
      '[role="article"] div[dir="auto"]',
      'ul[role="list"] div[dir="auto"]',
      'div[dir="auto"]',
    ];

    const seen = new Set();

    for (const sel of commentSelectors) {
      const elements = document.querySelectorAll(sel);
      for (const el of elements) {
        const text = el.textContent.trim();
        // Filter for meaningful content (likely recipe-related)
        if (
          text.length > 30 &&
          text.length < 10000 &&
          !seen.has(text) &&
          !text.startsWith("Log In") &&
          !text.startsWith("Sign Up")
        ) {
          seen.add(text);
          results.push(text);
        }
      }
    }

    return results;
  });

  console.log(`Found ${comments.length} text blocks from the page`);
  return comments;
}

async function scrapeFirstComment(page) {
  try {
    const firstComment = await page.evaluate(() => {
      // Facebook comments are typically in elements with role="article"
      // The first comment by the page/creator is usually the top one
      const commentArticles = document.querySelectorAll(
        'div[role="article"] div[role="article"]'
      );

      // Try nested article structure first (comment within post article)
      if (commentArticles.length > 0) {
        const firstEl = commentArticles[0];
        // Get all text content from the first comment, expanding "See more" if possible
        const textParts = firstEl.querySelectorAll('div[dir="auto"]');
        const texts = [];
        for (const part of textParts) {
          const t = part.textContent.trim();
          if (t.length > 5 && !t.match(/^(Like|Reply|Share|\d+[hmdw]|·)$/)) {
            texts.push(t);
          }
        }
        if (texts.length > 0) {
          return texts.join("\n");
        }
      }

      // Fallback: look for comment list items
      const commentListItems = document.querySelectorAll(
        'ul[role="list"] > li'
      );
      if (commentListItems.length > 0) {
        const firstLi = commentListItems[0];
        const textParts = firstLi.querySelectorAll('div[dir="auto"]');
        const texts = [];
        for (const part of textParts) {
          const t = part.textContent.trim();
          if (t.length > 5 && !t.match(/^(Like|Reply|Share|\d+[hmdw]|·)$/)) {
            texts.push(t);
          }
        }
        if (texts.length > 0) {
          return texts.join("\n");
        }
      }

      // Another fallback: grab the first substantial text block after the comments section
      const allArticles = document.querySelectorAll('[role="article"]');
      if (allArticles.length > 1) {
        // Skip the first article (the post itself), get the second (first comment)
        const commentEl = allArticles[1];
        const textParts = commentEl.querySelectorAll('div[dir="auto"]');
        const texts = [];
        for (const part of textParts) {
          const t = part.textContent.trim();
          if (t.length > 5 && !t.match(/^(Like|Reply|Share|\d+[hmdw]|·)$/)) {
            texts.push(t);
          }
        }
        if (texts.length > 0) {
          return texts.join("\n");
        }
      }

      return null;
    });

    if (firstComment) {
      console.log(
        `First comment captured (${firstComment.length} chars)`
      );
    } else {
      console.log("Could not isolate first comment");
    }

    return firstComment || "";
  } catch (err) {
    console.log(`Error scraping first comment: ${err.message}`);
    return "";
  }
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
