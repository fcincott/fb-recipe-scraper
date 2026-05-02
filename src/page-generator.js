import fs from "fs";
import path from "path";

/**
 * Generate a standalone HTML recipe page with Schema.org JSON-LD markup
 * that recipe apps can import. Screenshots are embedded as base64 data URIs
 * so the page is fully self-contained.
 */
export function generateRecipePage(recipe, sourceUrl, screenshotPaths) {
  const jsonLd = buildJsonLd(recipe, sourceUrl);

  function esc(str) {
    if (!str) return "";
    return str
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function formatDuration(minutes) {
    if (!minutes) return "";
    if (minutes < 60) return `${minutes} min`;
    const h = Math.floor(minutes / 60);
    const m = minutes % 60;
    return `${h}h${m ? ` ${m}min` : ""}`;
  }

  const meta = [];
  if (recipe.prepTime) meta.push(`🔪 Prep: ${formatDuration(recipe.prepTime)}`);
  if (recipe.cookTime) meta.push(`🍳 Cook: ${formatDuration(recipe.cookTime)}`);
  if (recipe.prepTime && recipe.cookTime)
    meta.push(`⏱️ Total: ${formatDuration(recipe.prepTime + recipe.cookTime)}`);
  if (recipe.servings) meta.push(`🍽️ Serves: ${recipe.servings}`);
  if (recipe.category) meta.push(`📂 ${recipe.category}`);
  if (recipe.cuisine) meta.push(`🌍 ${recipe.cuisine}`);

  // Build base64 data URIs for screenshots
  const embeddedImages = [];
  for (const imgPath of screenshotPaths || []) {
    try {
      const resolvedPath = path.resolve(imgPath);
      const buffer = fs.readFileSync(resolvedPath);
      const ext = path.extname(resolvedPath).toLowerCase();
      const mime = ext === ".jpg" || ext === ".jpeg" ? "image/jpeg" : "image/png";
      embeddedImages.push(`data:${mime};base64,${buffer.toString("base64")}`);
    } catch {
      // Skip images that can't be read
    }
  }

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>${esc(recipe.title)}</title>
<script type="application/ld+json">
${JSON.stringify(jsonLd, null, 2)}
</script>
<style>
*{box-sizing:border-box;margin:0;padding:0}
body{font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;max-width:720px;margin:0 auto;padding:32px 16px;color:#2d2d2d;line-height:1.7;background:#faf9f7}
h1{font-size:1.8rem;color:#e85d26;margin-bottom:12px}
.meta{color:#555;font-size:.9rem;margin-bottom:24px;display:flex;gap:16px;flex-wrap:wrap}
.desc{color:#555;font-style:italic;margin-bottom:28px;font-size:1.05rem}
h2{font-size:1.2rem;color:#e85d26;border-bottom:2px solid #f0ebe4;padding-bottom:8px;margin:32px 0 16px}
ul{padding-left:24px;margin-bottom:28px}
ul li{margin-bottom:8px}
ol{padding-left:24px;margin-bottom:28px;counter-reset:step}
ol li{margin-bottom:14px;padding-left:8px}
.notes{background:#f5f3ef;padding:20px;border-radius:10px;margin-bottom:28px;font-size:.95rem}
.nutrition{display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:10px;margin-bottom:28px}
.nut-item{background:#f5f3ef;padding:12px 16px;border-radius:10px;font-size:.9rem}
.nut-item strong{display:block;font-size:.75rem;color:#888;text-transform:uppercase;letter-spacing:.5px;margin-bottom:2px}
.source{margin-top:32px;padding-top:20px;border-top:1px solid #e0ddd8;font-size:.85rem;color:#888}
.source a{color:#e85d26;text-decoration:none}
.source a:hover{text-decoration:underline}
.frames{display:grid;grid-template-columns:repeat(auto-fill,minmax(200px,1fr));gap:12px;margin-bottom:28px}
.frames img{width:100%;border-radius:8px;aspect-ratio:16/9;object-fit:cover}
</style>
</head>
<body>
<h1>${esc(recipe.title)}</h1>
${meta.length ? `<div class="meta">${meta.map((m) => `<span>${esc(m)}</span>`).join(" · ")}</div>` : ""}
${recipe.description ? `<p class="desc">${esc(recipe.description)}</p>` : ""}

<h2>Ingredients</h2>
<ul>
${(recipe.ingredients || []).map((i) => `  <li>${esc(i)}</li>`).join("\n")}
</ul>

<h2>Instructions</h2>
<ol>
${(recipe.instructions || []).map((s) => `  <li>${esc(s)}</li>`).join("\n")}
</ol>

${recipe.notes ? `<h2>Notes</h2>\n<div class="notes">${esc(recipe.notes).replace(/\n/g, "<br>")}</div>` : ""}

${
  recipe.nutrition
    ? `<h2>Nutrition</h2>
<div class="nutrition">
${recipe.nutrition.calories ? `  <div class="nut-item"><strong>Calories</strong>${esc(recipe.nutrition.calories)}</div>` : ""}
${recipe.nutrition.protein ? `  <div class="nut-item"><strong>Protein</strong>${esc(recipe.nutrition.protein)}</div>` : ""}
${recipe.nutrition.carbs ? `  <div class="nut-item"><strong>Carbs</strong>${esc(recipe.nutrition.carbs)}</div>` : ""}
${recipe.nutrition.fat ? `  <div class="nut-item"><strong>Fat</strong>${esc(recipe.nutrition.fat)}</div>` : ""}
</div>`
    : ""
}

${embeddedImages.length > 0 ? `<h2>Video Frames</h2>
<div class="frames">
${embeddedImages.map((src, i) => `  <img src="${src}" alt="Video frame ${i + 1}" loading="lazy">`).join("\n")}
</div>` : ""}

${sourceUrl ? `<div class="source">Source: <a href="${esc(sourceUrl)}" rel="noopener">${esc(sourceUrl)}</a></div>` : ""}
</body>
</html>`;
}

function buildJsonLd(recipe, sourceUrl) {
  function toIso(minutes) {
    if (!minutes) return undefined;
    if (minutes < 60) return `PT${minutes}M`;
    const h = Math.floor(minutes / 60);
    const m = minutes % 60;
    return `PT${h}H${m ? m + "M" : ""}`;
  }

  const ld = {
    "@context": "https://schema.org/",
    "@type": "Recipe",
    name: recipe.title,
  };

  if (recipe.description) ld.description = recipe.description;
  if (recipe.prepTime) ld.prepTime = toIso(recipe.prepTime);
  if (recipe.cookTime) ld.cookTime = toIso(recipe.cookTime);
  if (recipe.prepTime && recipe.cookTime)
    ld.totalTime = toIso(recipe.prepTime + recipe.cookTime);
  if (recipe.servings) ld.recipeYield = String(recipe.servings);
  if (recipe.category) ld.recipeCategory = recipe.category;
  if (recipe.cuisine) ld.recipeCuisine = recipe.cuisine;
  if (sourceUrl) ld.url = sourceUrl;

  ld.recipeIngredient = recipe.ingredients || [];

  ld.recipeInstructions = (recipe.instructions || []).map((step, i) => ({
    "@type": "HowToStep",
    number: i + 1,
    text: step,
  }));

  if (recipe.nutrition) {
    ld.nutrition = { "@type": "NutritionInformation" };
    if (recipe.nutrition.calories) ld.nutrition.calories = recipe.nutrition.calories;
    if (recipe.nutrition.protein) ld.nutrition.proteinContent = recipe.nutrition.protein;
    if (recipe.nutrition.carbs) ld.nutrition.carbohydrateContent = recipe.nutrition.carbs;
    if (recipe.nutrition.fat) ld.nutrition.fatContent = recipe.nutrition.fat;
  }

  return ld;
}
