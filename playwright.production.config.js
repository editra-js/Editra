"use strict";
const { defineConfig } = require("@playwright/test");
const base = require("./playwright.config");
const baseURL = "http://127.0.0.1:8201";

module.exports = defineConfig({
  ...base,
  testDir: "./tests/production",
  outputDir: "./test-results/production",
  projects: base.projects.filter(project => project.name === "chromium"),
  workers: 1,
  updateSnapshots: "none",
  snapshotPathTemplate: "{testDir}/__screenshots__/{testFilePath}/{arg}-{projectName}-{platform}{ext}",
  use: { ...base.use, baseURL },
  webServer: { ...base.webServer, env: { EDITRA_PORT: "8201" }, url: baseURL + "/index.html" },
});
