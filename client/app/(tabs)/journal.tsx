import { Redirect } from "expo-router";

// Old links still land on the canonical food journal, not a fourth kitchen tab.
export default function LegacyJournal() {
  return <Redirect href={{ pathname: "/recipes", params: { section: "records" } }} />;
}
