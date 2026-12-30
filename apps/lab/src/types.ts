// 폼 상태 — API/CSV 키(UPPER_SNAKE)로 키잉하되 값은 입력 원문을 담는다.
// ALTITUDE는 단위 없이(저장 시 m 자동 부착), ROAST_DATE는 ISO(yyyy-mm-dd).
// PACKAGE_DATE·NET_WEIGHT는 퇴역(#112) — UI에 보이지 않고 옛 원두 수정 시 원문 보존(값 통과)용으로만 남긴다.
import { isoOffset } from "./lib/format";

export interface FormState {
  ROASTERY: string;
  ORIGIN: string;
  COFFEE_NAME: string;
  REGION: string;
  PRODUCER: string;
  LOT: string;
  WASHING_STATION: string;
  VARIETY: string;
  PROCESS: string;
  ALTITUDE: string;
  HARVEST: string;
  ROAST_DATE: string;
  PACKAGE_DATE: string;
  NET_WEIGHT: string;
  AGTRON: string;
  TASTING_NOTE: string;
  MEMO: string;
  SOURCE_URL: string;
  // 상세 정보 확장(#77) — 검증 스텝의 "상세"에서 값이 있거나 사용자가 꺼낸 칸만 그린다
  FARM: string;
  DISTRICT: string;
  PROCESS_DETAIL: string;
  PROJECT: string;
  /** 여러 줄 — 한 줄에 구성 하나 */
  BLEND_RATIO: string;
  /** 원두 분류 플래그 — "1" 해당 / "0" 아님 / "" 미지정(자동 판별 폴백) */
  DECAF: string;
  INFUSED: string;
}

export type FormKey = keyof FormState;

/** 자동 채우기의 출처 — 검증 스텝의 배지가 이대로 말한다(#192) */
export type FillSource = "ai" | "rule";

export function emptyForm(): FormState {
  return {
    ROASTERY: "",
    ORIGIN: "",
    COFFEE_NAME: "",
    REGION: "",
    PRODUCER: "",
    LOT: "",
    WASHING_STATION: "",
    VARIETY: "",
    PROCESS: "",
    ALTITUDE: "",
    HARVEST: "",
    ROAST_DATE: isoOffset(-10),
    PACKAGE_DATE: "",
    NET_WEIGHT: "",
    AGTRON: "",
    TASTING_NOTE: "",
    MEMO: "",
    SOURCE_URL: "",
    FARM: "",
    DISTRICT: "",
    PROCESS_DETAIL: "",
    PROJECT: "",
    BLEND_RATIO: "",
    DECAF: "",
    INFUSED: "",
  };
}

export interface BeanPublicRow extends Record<string, unknown> {
  KEY: string;
  ROASTERY: string;
  ORIGIN: string;
  ROAST_DATE: string;
  ARCHIVED: boolean;
}

export interface StatusLine {
  msg: string;
  cls: string; // "ok" | "error" | "loading" | ""
}

/** 서비스 키 몫 중 무엇이 바닥났나 — /api/extract의 429 응답이 알려 준다(내 하루 · 내 한 달 · 서비스 전체 하루) */
export type AiQuotaScope = "day" | "month" | "service";

/** 한도 안내 모달에 띄울 것 — 막혔으면 무엇이(out), 얼마 안 남았으면 몇 번(left) */
export type AiQuotaNotice = { out: AiQuotaScope } | { left: number };
