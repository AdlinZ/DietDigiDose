// Use Expo's production graph optimizer only for Web exports, including on Windows.
process.env.EXPO_UNSTABLE_METRO_OPTIMIZE_GRAPH = "1";
process.env.EXPO_UNSTABLE_TREE_SHAKING = "1";
process.argv.splice(1, 1, require.resolve("expo/bin/cli"), "export", "--platform", "web");
require("expo/bin/cli");
