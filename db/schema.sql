-- D1 스키마의 단일 소스 — 새 환경은 이 파일 하나로 만든다.
-- 기존 DB에 컬럼·테이블을 더할 때는 migrate_*.sql을 새로 추가하고, 같은 변경을 여기에도 반영한다
-- (CREATE TABLE IF NOT EXISTS는 있는 테이블에 컬럼을 더해 주지 않는다).

CREATE TABLE IF NOT EXISTS users (
  usercode      TEXT PRIMARY KEY,
  pass_hash     TEXT NOT NULL,
  recovery_hash TEXT NOT NULL,
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS beans (
  key          TEXT PRIMARY KEY,
  usercode     TEXT NOT NULL REFERENCES users(usercode),
  roastery     TEXT NOT NULL,
  origin       TEXT DEFAULT '',
  region       TEXT DEFAULT '',
  producer     TEXT DEFAULT '',
  lot          TEXT DEFAULT '',
  washing_station TEXT DEFAULT '',
  variety      TEXT DEFAULT '',
  process      TEXT DEFAULT '',
  altitude     TEXT DEFAULT '',
  harvest      TEXT DEFAULT '',
  roast_date   TEXT DEFAULT '',
  package_date TEXT DEFAULT '',
  net_weight   TEXT DEFAULT '',
  agtron       TEXT DEFAULT '',
  tasting_note TEXT DEFAULT '',
  memo         TEXT DEFAULT '',
  source_url   TEXT DEFAULT '',
  coffee_name  TEXT DEFAULT '',
  farm         TEXT DEFAULT '',
  district     TEXT DEFAULT '',
  process_detail TEXT DEFAULT '',
  project      TEXT DEFAULT '',
  blend_ratio  TEXT DEFAULT '',
  decaf        TEXT DEFAULT '',
  infused      TEXT DEFAULT '',
  archived     INTEGER NOT NULL DEFAULT 0,
  created_at   TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_beans_user ON beans(usercode);

-- 로스터리별 로고 (기기 간 재사용). roastery는 대문자 정규화 저장, data_url ≤ 100KB.
CREATE TABLE IF NOT EXISTS logos (
  usercode     TEXT NOT NULL REFERENCES users(usercode),
  roastery     TEXT NOT NULL,
  data_url     TEXT NOT NULL,          -- 레거시 인라인 저장 (R2 이전 후 신규 행은 '')
  content_type TEXT NOT NULL DEFAULT '', -- R2 저장 로고의 MIME 타입 (비어 있으면 data_url 사용)
  updated_at   TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (usercode, roastery)
);

-- 세션 토큰 (Phase 2 인증) — 토큰은 SHA-256 해시만 저장, 만료 90일
CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  usercode   TEXT NOT NULL REFERENCES users(usercode),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  expires_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(usercode);

-- 인증 시도 rate limit용 고정 윈도우 실패 카운터
CREATE TABLE IF NOT EXISTS auth_attempts (
  bucket   TEXT PRIMARY KEY,
  count    INTEGER NOT NULL DEFAULT 0,
  reset_at TEXT NOT NULL
);
-- recordFailure의 만료 청소(DELETE WHERE reset_at <= now())가 테이블 전체를 훑지 않도록.
-- 인덱스가 없으면 실패가 몰릴수록(브루트포스) 청소 한 번의 비용도 함께 커진다.
CREATE INDEX IF NOT EXISTS idx_auth_attempts_reset_at ON auth_attempts(reset_at);

-- R2 비용 백스톱 — 서비스 전역 월간 R2 쓰기(Class A) 카운터. 단일 행(id='global').
-- 월이 바뀌면 write_count 리셋, 임계값 초과 시 로고 쓰기를 거부해 요금 폭탄을 물리적으로 막는다.
-- (스토리지 상한은 별도 테이블 없이 R2 백드 logos 행 수로 강제 — packages/api/src/lib/budget.ts)
CREATE TABLE IF NOT EXISTS r2_usage (
  id          TEXT PRIMARY KEY,       -- 'global'
  month       TEXT NOT NULL,          -- 현재 집계 월 'YYYY-MM'
  write_count INTEGER NOT NULL DEFAULT 0
);

-- AI 인식 사용량 카운터 — 서비스 키로 대신 호출해 주는 몫에만 상한을 건다(계정별 하루·한 달, 전역 하루 한도).
-- 사용자가 본인 키를 넣으면 브라우저에서 Google로 직접 가므로 세지 않는다. bucket 형식은
-- 'acct:{유저코드}'(하루) / 'month:{유저코드}'(한 달) / 'global'(하루) — 자세한 근거는 packages/api/src/lib/ai-quota.ts.
CREATE TABLE IF NOT EXISTS ai_usage (
  bucket   TEXT PRIMARY KEY,
  count    INTEGER NOT NULL DEFAULT 0,
  reset_at TEXT NOT NULL
);

-- 서비스 설정 key/value — signup_mode(invite | open | closed) 등. 관리자 페이지(#88)가 읽고 쓴다.
-- 행이 없으면 코드는 기본값으로 본다(signup_mode → invite).
CREATE TABLE IF NOT EXISTS settings (
  key        TEXT PRIMARY KEY,
  value      TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- 원두 KEY 순번 — 유저코드·연도별로 마지막에 쓴 순번. 지운 원두의 번호를 다시 내주지 않기 위해서다
-- (인쇄된 QR 라벨이 /{KEY}를 가리킨다). 발급·삭제 규칙은 packages/api/src/lib/keyseq.ts.
CREATE TABLE IF NOT EXISTS bean_seq (
  usercode TEXT NOT NULL,             -- KEY 앞 4자리
  yy       TEXT NOT NULL,             -- KEY 5~6번째 자리(연도 2자리)
  last_seq INTEGER NOT NULL,          -- 마지막으로 발급했거나 지운 순번
  PRIMARY KEY (usercode, yy)
);
