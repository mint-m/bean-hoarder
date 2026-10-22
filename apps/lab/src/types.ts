// 폼 상태 — API/CSV 키(UPPER_SNAKE)로 키잉하되 값은 입력 원문을 담는다.
// ALTITUDE는 단위 없이(저장 시 m 자동 부착), ROAST_DATE는 ISO(yyyy-mm-dd).
// PACKAGE_DATE·NET_WEIGHT는 퇴역(#112) — 화면에 칸이 없고, 편집 때 불러온 값을 저장 원문 그대로(점 표기·단위 포함)
// 들고 있다가 되돌려 보낼 뿐이다. 수정(PUT)이 전 필드를 덮어쓰므로 여기서 빼면 옛 원두의 값이 지워진다.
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
}

export type FormKey = keyof FormState;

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
    // 새 원두는 비운다 — 칸이 없으니 "오늘"을 두면 사용자가 본 적 없는 소분일이 저장된다
    PACKAGE_DATE: "",
    NET_WEIGHT: "",
    AGTRON: "",
    TASTING_NOTE: "",
    MEMO: "",
    SOURCE_URL: "",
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
