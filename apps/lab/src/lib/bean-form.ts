// 폼 ⇄ 저장 표현 변환 — 등록·수정 페이로드(formToRow)와 편집 진입(beanToForm)의 단일 소스.
//
// 수정(PUT)은 전 필드를 덮어쓴다(@bnhd/schema pickFields가 빠진 키를 ""로 채운다). 그래서 화면에 칸이 없는
// 필드도 이 왕복을 지나야 값이 산다 — 퇴역한 소분일·용량(#112)이 그렇다. 반환 타입이 FormKey 전부라
// FormState에 필드를 더하고 여기를 빠뜨리면 tsc가 잡는다(예전 Workspace의 row useMemo는 타입이 없어 못 잡았다).
import { canonicalizeNotes, parseNotes, serializeNotes } from "@bnhd/schema/flavor";
import { canonicalRoast } from "@bnhd/schema/roast";
import type { FormKey, FormState } from "../types";
import { dotToIso, isoToDot, withUnit } from "./format";

/**
 * 폼에 들어오는 값의 표기를 저장될 모습으로 미리 맞춘다.
 *
 * 폼이 원문을 들고 화면만 다르게 보이면, 접힌 요약·라벨 미리보기·저장값이 서로 다른 말을 한다
 * (로스터리 칸은 BIGSUR COFFEE인데 그 위 요약은 "BigSur Coffee · ETHIOPIA"로 뜬다). 값을 넣는
 * 길이 셋이라(직접 입력·칩·자동 채우기) 화면 쪽에서 막을 수 없어, 들어오는 길목 하나로 모은다.
 *
 * ROASTERY는 서버가 대문자로 정규화해 저장한다(@bnhd/schema normalizeRoastery) — 여기가 그 규칙의
 * 사본이라는 뜻이므로, 서버 쪽이 바뀌면 함께 바뀌어야 한다. AGTRON의 # 자동 부착도 같은 성격이다.
 */
export function normalizeFieldValue(key: FormKey, value: string): string {
  if (key === "ROASTERY") return value.toUpperCase();
  if (key === "AGTRON" && /^\d/.test(value)) return `#${value}`; // 숫자로 시작하면 # 자동 부착
  return value;
}

/** 폼 → 저장 표현(API·CSV 키). 라벨 미리보기와 등록·수정 페이로드가 같은 값을 쓴다. */
export function formToRow(form: FormState): Record<FormKey, string> {
  return {
    // 라벨 미리보기와 로고 R2 키가 저장될 값(대문자)을 그대로 써야 미리 본 것과 저장된 것이 같다
    ROASTERY: form.ROASTERY.trim().toUpperCase(),
    ORIGIN: form.ORIGIN.trim(),
    COFFEE_NAME: form.COFFEE_NAME.trim(),
    REGION: form.REGION.trim(),
    PRODUCER: form.PRODUCER.trim(),
    LOT: form.LOT.trim(),
    WASHING_STATION: form.WASHING_STATION.trim(),
    VARIETY: form.VARIETY.trim(),
    PROCESS: form.PROCESS.trim(),
    ALTITUDE: withUnit(form.ALTITUDE, "m"),
    HARVEST: form.HARVEST.trim(),
    ROAST_DATE: isoToDot(form.ROAST_DATE),
    // 퇴역(#112) — 손으로 편집되지 않으므로 불러온 원문을 그대로 돌려보낸다(단위·표기 변환 없음)
    PACKAGE_DATE: form.PACKAGE_DATE,
    NET_WEIGHT: form.NET_WEIGHT,
    AGTRON: form.AGTRON.trim(),
    TASTING_NOTE: form.TASTING_NOTE.trim(),
    MEMO: form.MEMO.trim(),
    SOURCE_URL: form.SOURCE_URL.trim(),
    FARM: form.FARM.trim(),
    DISTRICT: form.DISTRICT.trim(),
    PROCESS_DETAIL: form.PROCESS_DETAIL.trim(),
    PROJECT: form.PROJECT.trim(),
    // 줄바꿈이 곧 구성의 경계라 줄은 살리고, 줄마다 앞뒤 공백과 빈 줄만 걷는다
    BLEND_RATIO: form.BLEND_RATIO.split("\n")
      .map((l) => l.trim())
      .filter(Boolean)
      .join("\n"),
  };
}

/**
 * 저장된 원두 → 폼. `retyped`는 노트 표기를 어휘(영문)로 바꿨는지 — 호출부가 사용자에게 알린다.
 *
 * 저장된 노트에 한글 표기가 섞여 있을 수 있다 — 자동 채우기가 "파인애플"을 넣던 시절에 등록된
 * 원두다. 폼으로 들어오는 모든 길이 같은 규칙을 지나게 한다(fillParsed와 같은 이유). 여기서는
 * 아무것도 저장하지 않는다. 바뀐 표기는 노트 칩으로 눈에 보이고, 반영은 저장할 때다.
 */
export function beanToForm(bean: Record<string, unknown>): { form: FormState; retyped: boolean } {
  const g = (k: string) => String(bean[k] || "");
  const notes = canonicalizeNotes(g("TASTING_NOTE"));
  // 공백·중복만 다듬은 형태와 견줘, 표기가 실제로 바뀐 경우에만 알린다
  const retyped = notes !== serializeNotes(parseNotes(g("TASTING_NOTE")));
  const form: FormState = {
    // 소급 마이그레이션을 두지 않았으므로 옛 원두는 원문으로 저장돼 있다 — 폼에 들이면서
    // 저장될 표기로 맞춘다. 안 그러면 칸은 대문자로 보이는데(input.upper) 접힌 요약만 원문이다.
    ROASTERY: normalizeFieldValue("ROASTERY", g("ROASTERY")),
    ORIGIN: g("ORIGIN"),
    COFFEE_NAME: g("COFFEE_NAME"),
    REGION: g("REGION"),
    PRODUCER: g("PRODUCER"),
    LOT: g("LOT"),
    WASHING_STATION: g("WASHING_STATION"),
    VARIETY: g("VARIETY"),
    PROCESS: g("PROCESS"),
    ALTITUDE: g("ALTITUDE").replace(/m$/, ""),
    HARVEST: g("HARVEST"),
    ROAST_DATE: dotToIso(g("ROAST_DATE")),
    // 퇴역(#112) — 화면 없이 값만 들고 있다가 formToRow가 그대로 돌려보낸다
    PACKAGE_DATE: g("PACKAGE_DATE"),
    NET_WEIGHT: g("NET_WEIGHT"),
    AGTRON: canonicalRoast(g("AGTRON")),
    TASTING_NOTE: notes,
    MEMO: g("MEMO"),
    SOURCE_URL: g("SOURCE_URL"),
    FARM: g("FARM"),
    DISTRICT: g("DISTRICT"),
    PROCESS_DETAIL: g("PROCESS_DETAIL"),
    PROJECT: g("PROJECT"),
    BLEND_RATIO: g("BLEND_RATIO"),
  };
  return { form, retyped };
}
