"use strict";

const { defineConfig } = require("@playwright/test");

const edgeExecutable = process.env.PLAYWRIGHT_EDGE_EXECUTABLE_PATH;
const chromiumExecutable = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || "";

module.exports = defineConfig({
  testDir: "./tests/playwright",
  timeout: 30000,
  workers: 1,
  fullyParallel: false,
  reporter: "line",
  use: {
    baseURL: "http://127.0.0.1:8200",
    headless: true,
  },
  webServer: {
    command: "node serve.js",
    env: { EDITRA_PORT: "8200" },
    url: "http://127.0.0.1:8200/index.html",
    reuseExistingServer: false,
    timeout: 15000,
  },
  projects: [
    {
      name: "chromium",
      use: {
        browserName: "chromium",
        launchOptions: chromiumExecutable
          ? { executablePath: chromiumExecutable }
          : undefined,
      },
    },
    ...(edgeExecutable ? [{ name: "edge", use: {
      browserName: "chromium", launchOptions: { executablePath: edgeExecutable },
    } }] : []),
    { name: "firefox", use: { browserName: "firefox" } },
    { name: "webkit", use: { browserName: "webkit" } },
  ],
});
