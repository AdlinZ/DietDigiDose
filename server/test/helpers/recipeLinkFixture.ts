import type { RecipeTransport } from "../../src/modules/recipes/publicRecipe.js";

export const link = "https://kitchen.example/recipes/soup.json";
export const pin = "93.184.216.34";
export const sample = JSON.stringify({
  "@context": "https://schema.org", "@type": "Recipe", name: "南瓜米汤",
  recipeIngredient: ["南瓜：100克", "大米：少许", "清水"],
  recipeInstructions: ["南瓜切块，大米洗净", { "@type": "HowToStep", text: "加水煮至软烂" }],
});

// Both DNS and HTTPS are replaced. Never connect to the placeholder address.
export function fixtureTransport(): RecipeTransport {
  return {
    async resolve() { return [pin]; },
    async open() {
      return {
        peer: pin, type: "application/ld+json; charset=utf-8", status: 200,
        body: (async function* () { yield Buffer.from(sample); })(), close() {},
      };
    },
  };
}
