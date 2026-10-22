// 폼 ⇄ 저장 표현 왕복 — 수정(PUT)은 전 필드를 덮어쓰므로, 화면에 칸이 없는 필드도 이 왕복에서 살아야 한다.
import { expect, test } from "vitest";
import { emptyForm } from "../types";
import { beanToForm, formToRow } from "./bean-form";

const OLD_BEAN = {
  KEY: "TEST26-001",
  ROASTERY: "Sey",
  ORIGIN: "KENYA",
  VARIETY: "SL28",
  PROCESS: "Washed",
  ALTITUDE: "1900m",
  ROAST_DATE: "26.06.28",
  PACKAGE_DATE: "26.07.03",
  NET_WEIGHT: "20g",
  TASTING_NOTE: "자스민, Bergamot",
};

test("퇴역한 소분일·용량(#112): 옛 원두를 편집 저장해도 원문 그대로 보존된다", () => {
  const { form } = beanToForm(OLD_BEAN);
  const row = formToRow(form);
  expect(row.PACKAGE_DATE).toBe("26.07.03");
  expect(row.NET_WEIGHT).toBe("20g");
});

test("퇴역한 소분일·용량(#112): 새 원두는 둘 다 비어 있다 — 본 적 없는 '오늘'이 저장되지 않게", () => {
  const row = formToRow(emptyForm());
  expect(row.PACKAGE_DATE).toBe("");
  expect(row.NET_WEIGHT).toBe("");
  expect(row.ROAST_DATE).not.toBe(""); // 로스팅일은 여전히 기본값이 있다
});

test("편집 왕복: 표기 변환(날짜·단위·대문자·노트 어휘)이 저장 표현으로 되돌아온다", () => {
  const { form, retyped } = beanToForm(OLD_BEAN);
  expect(form.ROAST_DATE).toBe("2026-06-28");
  expect(form.ALTITUDE).toBe("1900");
  expect(retyped).toBe(true);
  const row = formToRow(form);
  expect(row).toMatchObject({
    ROASTERY: "SEY",
    ROAST_DATE: "26.06.28",
    ALTITUDE: "1900m",
    TASTING_NOTE: "Jasmine, Bergamot",
  });
});

test("상세 정보 5열(#77): 편집 왕복에서 값이 살고, 블렌드 구성은 줄을 지키며 빈 줄만 걷힌다", () => {
  const detail = {
    FARM: "La Cabaña",
    DISTRICT: "Bruselas",
    PROCESS_DETAIL: "72h anaerobic",
    PROJECT: "End of Season",
    BLEND_RATIO: "Ethiopia West Arsi 50%\nEthiopia Karamo 50%",
  };
  const { form } = beanToForm({ ...OLD_BEAN, ...detail });
  expect(formToRow(form)).toMatchObject(detail);
  const messy = formToRow({ ...form, BLEND_RATIO: "  A 50% \n\n  B 50%  \n" });
  expect(messy.BLEND_RATIO).toBe("A 50%\nB 50%");
});
