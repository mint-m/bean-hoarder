-- 원두 분류 플래그(디카페인 · 인퓨즈드) 컬럼 추가 — 등록 시점 선택·라벨 분류 띠 연동.
ALTER TABLE beans ADD COLUMN decaf TEXT DEFAULT '';
ALTER TABLE beans ADD COLUMN infused TEXT DEFAULT '';
