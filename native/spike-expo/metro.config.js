const { getDefaultConfig } = require("expo/metro-config");
const { join } = require("node:path");

const config = getDefaultConfig(__dirname);
// Shared, dependency-free modules of the web app.
config.watchFolders = [join(__dirname, "../../src")];

module.exports = config;
