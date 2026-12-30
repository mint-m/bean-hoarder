// Playwright 스모크 e2e — 실제 wrangler pages dev(+ 로컬 D1/R2, e2e 전용 persist 디렉터리)를
// 띄워 공개 조회·랩 로그인·등록·덱까지 사용자 동선을 검증한다. 실행: npm run e2e
import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "e2e",
  timeout: 60_000,
  use: {
    baseURL: "http://127.0.0.1:8788",
  },
  // 서버 전역 설정(가입 모드)을 바꾸는 스펙은 다른 스펙이 다 끝난 뒤 혼자 돈다 — 병렬로 돌면 다른 스펙의
  // 가입이 바뀐 모드를 만나거나 열린 가입 한도를 나눠 쓴다. 이름이 global-state.spec.ts로 끝나면 여기로 간다.
  // dependencies는 시작 순서만 보장하므로 workers: 1로 그런 스펙 파일끼리도 한 번에 하나씩 돌린다.
  projects: [
    { name: "parallel", testIgnore: /\.global-state\.spec\.ts$/ },
    { name: "global-state", testMatch: /\.global-state\.spec\.ts$/, dependencies: ["parallel"], workers: 1 },
  ],
  webServer: {
    command: "npm run e2e:server",
    // 시드 픽스처가 조회되면 서버+DB 준비 완료 (데모는 정적이라 준비 신호가 되지 못한다)
    url: "http://127.0.0.1:8788/api/bean/TEST26-001",
    reuseExistingServer: false,
    timeout: 120_000,
  },
});
