const { getDefaultConfig } = require("expo/metro-config");
const { catalog, checkPacks } = require("./scripts/packs.cjs");

// Go embeds this same directory. Only the category JSON files enter the bundle.
checkPacks();
const config = getDefaultConfig(__dirname);
config.watchFolders = [...config.watchFolders, catalog];
module.exports = config;
