import Anthropic from "@anthropic-ai/sdk";
import fs from "fs/promises";
import path from "path";

/**
 * Use Claude to analyze screenshots and comments, then extract a structured recipe.
 */
export async function extractRecipe(scraperResult) {
  const client = new Anthropic();

  console.log("\nAnalyzing content with Claude...");

  // Build the message content with images and text
  const content = [];

  // Add screenshots as images (limit to 8 to stay within token limits)
  const imagePaths = scraperResult.screenshots.slice(0, 8);

  // Include the overview screenshot if available
  if (scraperResult.overview && scraperResult.overview.screenshotPath) {
    imagePaths.push(scraperResult.overview.screenshotPath);
  }

  // Resolve the expected output directory to validate image paths against
  const expectedDir = path.resolve(
    path.dirname(scraperResult.screenshots[0] || ".")
  );

  for (const imgPath of imagePaths) {
    try {
      // Validate the image path is within the expected screenshots directory
      const resolvedPath = path.resolve(imgPath);
      const relative = path.relative(expectedDir, resolvedPath);
      if (relative.startsWith("..") || path.isAbsolute(relative)) {
        console.log(`Skipping image outside expected directory: ${imgPath}`);
        continue;
      }

      const imageBuffer = await fs.readFile(resolvedPath);
      const base64 = imageBuffer.toString("base64");
      const ext = path.extname(resolvedPath).toLowerCase();
      const mediaType =
        ext === ".jpg" || ext === ".jpeg" ? "image/jpeg" : "image/png";

      content.push({
        type: "image",
        source: {
          type: "base64",
          media_type: mediaType,
          data: base64,
        },
      });
    } catch (err) {
      console.log(`Skipping image ${imgPath}: ${err.message}`);
    }
  }

  // Build the text prompt with scraped content
  let textPrompt = `I'm showing you screenshots from a Facebook recipe video and text scraped from the post and comments.

Your job is to extract a complete, structured recipe from this content. The screenshots show the cooking process step by step. The comments often contain the full written recipe posted by the creator or other users.

IMPORTANT: The "VIDEO OVERVIEW/DESCRIPTION" section and the "FIRST COMMENT" section below are typically posted by the video creator and are the most reliable sources for the recipe. Prioritize them over other comments.

Please analyze everything and return a JSON object with this exact structure:
{
  "title": "Recipe name",
  "description": "Brief description of the dish",
  "prepTime": number (minutes) or null,
  "cookTime": number (minutes) or null,
  "servings": number or null,
  "category": "Dinner/Lunch/Breakfast/Dessert/etc" or null,
  "cuisine": "Italian/Mexican/etc" or null,
  "ingredients": ["ingredient 1 with quantity", "ingredient 2 with quantity", ...],
  "instructions": ["Step 1 detailed instruction", "Step 2...", ...],
  "notes": "Any tips or variations mentioned" or null,
  "nutrition": { "calories": "...", "protein": "...", "carbs": "...", "fat": "..." } or null
}

Be thorough with the instructions — describe what you see happening in the video frames. If the first comment or other comments contain a written recipe, use that as the primary source and supplement with visual details from the screenshots.

Return ONLY the JSON object, no markdown formatting or extra text.`;

  if (scraperResult.postText) {
    textPrompt += `\n\n--- POST TEXT ---\n${scraperResult.postText}`;
  }

  if (scraperResult.firstComment) {
    textPrompt += `\n\n--- FIRST COMMENT (likely the creator's recipe) ---\n${scraperResult.firstComment}`;
  }

  if (scraperResult.overview && scraperResult.overview.text) {
    textPrompt += `\n\n--- VIDEO OVERVIEW/DESCRIPTION (often contains the full recipe) ---\n${scraperResult.overview.text}`;
  }

  if (scraperResult.comments && scraperResult.comments.length > 0) {
    const relevantComments = scraperResult.comments
      .filter((c) => {
        const lower = c.toLowerCase();
        return (
          lower.includes("ingredient") ||
          lower.includes("cup") ||
          lower.includes("tbsp") ||
          lower.includes("tsp") ||
          lower.includes("recipe") ||
          lower.includes("step") ||
          lower.includes("cook") ||
          lower.includes("bake") ||
          lower.includes("mix") ||
          lower.includes("add") ||
          lower.includes("minutes") ||
          lower.includes("degrees") ||
          lower.includes("oven") ||
          lower.includes("stir") ||
          c.length > 100
        );
      })
      .slice(0, 15);

    if (relevantComments.length > 0) {
      textPrompt += `\n\n--- COMMENTS (likely contain recipe) ---\n${relevantComments.join("\n\n---\n\n")}`;
    }
  }

  content.push({ type: "text", text: textPrompt });

  const response = await client.messages.create({
    model: "claude-sonnet-4-20250514",
    max_tokens: 4000,
    messages: [{ role: "user", content }],
  });

  const text = response.content[0].text.trim();

  // Parse the JSON response
  let recipe;
  try {
    const cleaned = text.replace(/^```json\s*/, "").replace(/\s*```$/, "");
    recipe = JSON.parse(cleaned);
  } catch (err) {
    console.error("Failed to parse AI response as JSON:", text);
    throw new Error("AI returned invalid JSON. Raw response saved to output.");
  }

  // Validate the parsed recipe against expected schema
  recipe = validateRecipeSchema(recipe);

  return recipe;
}

/**
 * Validate and sanitize the AI-generated recipe object.
 * Ensures required fields exist with correct types and strips unexpected properties.
 */
function validateRecipeSchema(raw) {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    throw new Error("AI response is not a valid recipe object.");
  }

  const recipe = {};

  // Required string fields
  if (typeof raw.title !== "string" || raw.title.trim().length === 0) {
    throw new Error("Recipe missing required 'title' field.");
  }
  recipe.title = raw.title.trim();

  // Required arrays
  if (!Array.isArray(raw.ingredients) || raw.ingredients.length === 0) {
    throw new Error("Recipe missing required 'ingredients' array.");
  }
  recipe.ingredients = raw.ingredients
    .filter((i) => typeof i === "string" && i.trim().length > 0)
    .map((i) => i.trim());

  if (!Array.isArray(raw.instructions) || raw.instructions.length === 0) {
    throw new Error("Recipe missing required 'instructions' array.");
  }
  recipe.instructions = raw.instructions
    .filter((i) => typeof i === "string" && i.trim().length > 0)
    .map((i) => i.trim());

  // Optional string fields
  recipe.description =
    typeof raw.description === "string" ? raw.description.trim() : null;
  recipe.category =
    typeof raw.category === "string" ? raw.category.trim() : null;
  recipe.cuisine =
    typeof raw.cuisine === "string" ? raw.cuisine.trim() : null;
  recipe.notes =
    typeof raw.notes === "string" ? raw.notes.trim() : null;

  // Optional number fields
  recipe.prepTime =
    typeof raw.prepTime === "number" && raw.prepTime > 0
      ? Math.round(raw.prepTime)
      : null;
  recipe.cookTime =
    typeof raw.cookTime === "number" && raw.cookTime > 0
      ? Math.round(raw.cookTime)
      : null;
  recipe.servings =
    typeof raw.servings === "number" && raw.servings > 0
      ? Math.round(raw.servings)
      : null;

  // Optional nutrition object
  if (typeof raw.nutrition === "object" && raw.nutrition !== null) {
    recipe.nutrition = {};
    const nutritionFields = ["calories", "protein", "carbs", "fat"];
    for (const field of nutritionFields) {
      recipe.nutrition[field] =
        typeof raw.nutrition[field] === "string"
          ? raw.nutrition[field].trim()
          : null;
    }
    // If all nutrition fields are null, set nutrition to null
    if (Object.values(recipe.nutrition).every((v) => v === null)) {
      recipe.nutrition = null;
    }
  } else {
    recipe.nutrition = null;
  }

  return recipe;
}
