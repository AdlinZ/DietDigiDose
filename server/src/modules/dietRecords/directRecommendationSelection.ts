// The recommendation endpoint stamps selectionEvidence from its server snapshot.
export function directRecommendationSelection(row?: Record<string, unknown>) {
  if (!row) return null;
  try {
    const metadata = typeof row.metadata_json === "string" ? JSON.parse(row.metadata_json) : row.metadata_json;
    const evidence = metadata?.selectionEvidence;
    if (evidence?.version !== 1 || evidence.requestId !== row.request_id || evidence.recipeId !== Number(row.recipe_id)) return null;
    const rawDate = String(row.created_at);
    const date = row.created_at instanceof Date ? row.created_at : new Date(rawDate.replace(" ", "T") + (/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/.test(rawDate) ? "Z" : ""));
    if (!Number.isFinite(date.getTime())) return null;
    return { version: 1, requestId: evidence.requestId, recipeId: evidence.recipeId, inventory: evidence.inventory ?? null,
      scoringVersion: row.scoring_version, selectedAt: date.toISOString().replace(/\.\d{3}Z$/, "Z"), startEventId: row.id };
  } catch {
    return null;
  }
}

