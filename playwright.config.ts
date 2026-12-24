import { defineConfig } from "@playwright/test";

const baseURL = "http://127.0.0.1:42613";
export default defineConfig({
  testDir: "e2e",
  workers: 1,
  timeout: 60000,
  expect: { timeout: 15000 },
  use: {
    baseURL,
    channel: process.env.LOCAL_CHROME ? "chrome" : undefined,
    trace: "retain-on-failure",
  },
  webServer: {
    command: "java -jar target/taskforge.jar --server.port=42613 --forge.latency=1000",
    url: `${baseURL}/api/health`,
    timeout: 90000,
    env: {
      SPRING_DATASOURCE_URL:
        "jdbc:h2:mem:browser;MODE=PostgreSQL;DATABASE_TO_LOWER=TRUE;DB_CLOSE_DELAY=-1",
    },
  },
});
