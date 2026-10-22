-- 비파괴 마이그레이션(#77): 원두 상세 정보 5열 추가 — 농장·세부 지역·세부 프로세싱·프로젝트·블렌드 구성.
-- 전부 선택 항목이라 기존 행은 빈 값으로 남는다. 같은 변경이 db/schema.sql에도 들어 있다.
-- 원격 D1에 적용이 끝나면 이 파일을 지운다(CLAUDE.md) — 남아 있다는 것 자체가 "아직 안 넣었다"는 경보다.
ALTER TABLE beans ADD COLUMN farm TEXT DEFAULT '';
ALTER TABLE beans ADD COLUMN district TEXT DEFAULT '';
ALTER TABLE beans ADD COLUMN process_detail TEXT DEFAULT '';
ALTER TABLE beans ADD COLUMN project TEXT DEFAULT '';
ALTER TABLE beans ADD COLUMN blend_ratio TEXT DEFAULT '';
