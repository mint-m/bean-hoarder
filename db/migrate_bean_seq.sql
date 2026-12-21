-- 원두 KEY 순번 테이블 추가 — 지운 원두의 KEY를 다시 발급하지 않게 한다(packages/api/src/lib/keyseq.ts).
-- 새 코드를 deploy로 승격하기 전에 원격에 적용한다. 구 코드는 이 테이블을 읽지 않으므로 먼저 넣어도 안전하다.
CREATE TABLE IF NOT EXISTS bean_seq (
  usercode TEXT NOT NULL,
  yy       TEXT NOT NULL,
  last_seq INTEGER NOT NULL,
  PRIMARY KEY (usercode, yy)
);

-- 백필 — 지금 있는 원두의 유저코드·연도별 최대 순번. 다시 실행해도 더 큰 값만 남는다.
INSERT INTO bean_seq (usercode, yy, last_seq)
  SELECT usercode, substr(key, 5, 2), MAX(CAST(substr(key, 8, 3) AS INTEGER))
  FROM beans
  WHERE key GLOB '????[0-9][0-9]-[0-9][0-9][0-9]'
  GROUP BY usercode, substr(key, 5, 2)
ON CONFLICT(usercode, yy) DO UPDATE SET last_seq = MAX(bean_seq.last_seq, excluded.last_seq);
