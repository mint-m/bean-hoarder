// 순차 검증 — AI가 채운 초안을 우선순위대로 하나씩 확인한다.
//
// 15칸을 한 화면에 늘어놓으면 "무엇부터"가 사라진다. 그래서 등록에 필요한 순서(필수 → 표현 → 상세)로
// 스텝을 쪼개고 한 번에 하나만 연다. 각 스텝은 건너뛸 수 있고(완결성보다 흐름이 우선), 최종 필수 검사는
// 등록 시점의 Workspace.save()가 그대로 맡는다 — 여기서 막지 않는다.

import { bandCodeOf, classifyBean } from "@bnhd/label";
import { parseRoastLevel, roastFullText } from "@bnhd/schema/roast";
import { useEffect, useRef, useState } from "react";
import { isoToDot, parseIso } from "../lib/format";
import {
  appendNote,
  BLEND_VALUE,
  blendCascade,
  CHIP_LIMIT,
  HARVEST_OPTIONS,
  NOTE_OPTIONS,
  ORIGIN_OPTIONS,
  optionLabel,
  optionValue,
  PROCESS_OPTIONS,
  ROASTPOINT_OPTIONS,
  unpickedNotes,
  VARIETY_OPTIONS,
} from "../lib/suggest";
import type { FillSource, FormKey, FormState } from "../types";
import FlavorPicker from "./FlavorPicker";
import { DateStepper, Field, SuggestChips } from "./FormBits";

type StepId = "identity" | "spec" | "dates" | "flavor" | "pack" | "detail";

interface StepDef {
  id: StepId;
  title: string;
  /** 이 스텝이 다루는 필드 — 접힌 요약과 완료 판정에 쓴다 */
  keys: FormKey[];
  /** 등록에 반드시 필요한 필드 (Workspace.save()의 검사와 일치시킨다) */
  required: FormKey[];
}

const STEPS: StepDef[] = [
  {
    id: "identity",
    title: "로스터리 · 산지",
    keys: ["ROASTERY", "ORIGIN", "REGION", "DECAF", "INFUSED"],
    required: ["ROASTERY", "ORIGIN"],
  },
  { id: "spec", title: "가공 · 품종", keys: ["PROCESS", "VARIETY"], required: ["PROCESS", "VARIETY"] },
  {
    id: "dates",
    title: "로스팅일",
    keys: ["ROAST_DATE"],
    required: ["ROAST_DATE"],
  },
  { id: "flavor", title: "플레이버 · 커피 이름", keys: ["TASTING_NOTE", "COFFEE_NAME"], required: [] },
  { id: "pack", title: "로스팅 레벨", keys: ["AGTRON"], required: [] },
  {
    id: "detail",
    title: "상세 (선택)",
    // DETAIL_FIELDS 전부 — 여기 빠진 FormKey는 focusField 점프와 접힌 요약에서 사라진다(화면에서 도달 불가)
    keys: [
      "LOT",
      "ALTITUDE",
      "HARVEST",
      "FARM",
      "PRODUCER",
      "PROCESS_DETAIL",
      "DISTRICT",
      "WASHING_STATION",
      "PROJECT",
      "BLEND_RATIO",
      "SOURCE_URL",
      "MEMO",
    ],
    required: [],
  },
];

/**
 * 상세 스텝의 칸 — Dynamic Add(#77).
 *
 * 세부 정보는 나라마다 분류 체계가 다르고 원두마다 제공 정보가 크게 달라, 고정된 칸을 전부 펼쳐 두면
 * 대부분 빈 채로 남는다. 그래서 **값이 있는 칸 ∪ 사용자가 꺼낸 칸**만 그리고, 나머지는 "+ 항목 추가"로
 * 부른다. D1 컬럼은 고정이고 고르는 것은 "어떤 칸을 화면에 꺼낼지"뿐이다 — 자유 key-value로 가면
 * CSV 백업 계약과 BEAN_FIELDS 단일 소스가 함께 무너진다. 순서가 곧 화면 순서·추가 목록 순서다.
 */
interface DetailDef {
  key: FormKey;
  label: string;
  placeholder: string;
  aux?: string;
  /** 단위가 붙는 숫자 칸 — 저장할 때 붙는다(withUnit) */
  unit?: string;
  type?: "url" | "multiline";
}
const DETAIL_FIELDS: readonly DetailDef[] = [
  { key: "LOT", label: "랏 (로트명)", placeholder: "Sewda Premium" },
  { key: "ALTITUDE", label: "고도", placeholder: "1900-2100", unit: "m" },
  { key: "HARVEST", label: "수확시기", placeholder: "25/26" },
  { key: "FARM", label: "농장", placeholder: "Finca El Paraiso", aux: "농장·에스테이트 — 장소" },
  { key: "PRODUCER", label: "생산자", placeholder: "Daniel Caro Lopez", aux: "사람·협동조합" },
  { key: "PROCESS_DETAIL", label: "세부 프로세싱", placeholder: "72h anaerobic, thermal shock" },
  { key: "DISTRICT", label: "세부 지역", placeholder: "Bruselas", aux: "지역보다 아래 — 마을·워레다" },
  { key: "WASHING_STATION", label: "가공소", placeholder: "Gedeb CWS", aux: "워싱스테이션·팩토리 — 시설" },
  { key: "PROJECT", label: "프로젝트", placeholder: "Lychee Project" },
  {
    key: "BLEND_RATIO",
    label: "블렌드 구성",
    placeholder: "Ethiopia West Arsi 50%\nEthiopia Karamo 50%",
    aux: "한 줄에 구성 하나",
    type: "multiline",
  },
  { key: "SOURCE_URL", label: "원본 페이지 URL", placeholder: "https://...", type: "url" },
  {
    key: "MEMO",
    label: "기타 정보",
    placeholder: "예) 게뎁 지역 소농들의 체리를 워카 사카로 워싱스테이션에서 함께 가공한 커뮤니티 랏입니다.",
    aux: "산지·로스터리 스토리 — QR 조회 페이지에 공개 표시",
    type: "multiline",
  },
];

interface Props {
  form: FormState;
  updateField: (key: FormKey, value: string) => void;
  /** AI가 채운 필드 — "확인이 필요한 자리"로 표시하고, 사용자가 손대면 호출부가 지운다 */
  aiFilled: Set<FormKey>;
  /** aiFilled를 무엇이 채웠는지 — 배지 문구가 출처대로 갈린다 */
  fillSource: FillSource;
  /** 로스팅일이 아직 기본값(오늘−10일)이다 — 찾은 값처럼 보이지 않게 "추정값"으로 표시한다 */
  roastEstimated: boolean;
  /**
   * 로스팅일 스텝을 "확인하고 다음"으로 넘겼다 — 추정값이 그대로 맞는 날짜라는 사용자의 확인이다.
   * 같은 날짜를 다시 골라도 date 입력은 change를 내지 않으므로, 이 길이 없으면 "(추정)"을 끌 수 없다.
   */
  onRoastConfirmed: () => void;
  roasteryOptions: string[];
  withLogo: Set<string>;
  /** 내가 전에 쓴 노트 — 내장 어휘에 없는 것만(collectMyNotes) */
  myNotes: string[];
  onRoasteryBlur: () => void;
  /** 편집 진입처럼 이미 값이 다 있는 경우 — 전 스텝을 완료로 열어두고 필요한 것만 펴게 한다 */
  allDone?: boolean;
  /**
   * 등록이 필수 항목 때문에 막혔을 때 호출부가 보내는 신호 — 그 필드가 있는 스텝을 열고 데려간다.
   * `seq`는 같은 필드로 두 번 막혀도 다시 반응하게 하는 일련번호다(값이 같으면 effect가 안 돈다).
   */
  focusField?: { key: FormKey; seq: number };
}

/**
 * 로스팅 후 며칠 지났는지 — 조회 카드가 보여주는 경과일을 입력 시점에 미리 알려준다.
 *
 * 날짜 스테퍼(DateStepper)의 상태 표시를 겸한다. 버튼은 "얼마씩 움직일지"만 말하므로 **지금 어디인지는
 * 이 한 줄이 혼자 말해야 한다** — 그래서 D+N 대신 사람이 쓰는 말과 실제 날짜를 함께 보여준다.
 */
function roastAgeLabel(iso: string): string | undefined {
  if (!parseIso(iso)) return undefined;
  const then = new Date(`${iso}T00:00:00`);
  const now = new Date();
  const days = Math.floor((now.setHours(0, 0, 0, 0) - then.getTime()) / 86_400_000);
  if (days < 0) return "아직 오지 않은 날짜";
  const when = days === 0 ? "오늘 로스팅" : `로스팅 ${days}일 전`;
  return `${when} · ${isoToDot(iso)}`;
}

/** 접힌 스텝의 한 줄 요약 — 값이 있는 것만, 날짜는 라벨과 같은 표기(26.08.19)로 */
function summarize(step: StepDef, form: FormState, roastEstimated: boolean): string {
  // 디카페인·인퓨즈드는 저장값이 비어도 자동 판별된다 — 열린 스텝·라벨 띠와 같은 판정을 쓴다
  const cls = classifyBean(form as unknown as Record<string, string>);
  const vals = step.keys
    .map((k) => {
      if (k === "DECAF") return cls.decaf ? "디카페인" : "";
      if (k === "INFUSED") return cls.infused ? "인퓨즈드" : "";
      const v = (form[k] || "").trim();
      if (!v) return "";
      // 기본값으로 넣어 둔 로스팅일은 찾은 날짜처럼 읽히지 않게(#192)
      if (k === "ROAST_DATE" && roastEstimated) return `${isoToDot(v)}(추정)`;
      if (k === "AGTRON") return roastFullText(v);
      // 여러 줄 값(블렌드 구성)은 접힌 한 줄에서 구분자로 — 줄바꿈이 요약 줄을 깨지 않게
      return k.endsWith("_DATE") ? isoToDot(v) : v.replace(/\s*\n\s*/g, " / ");
    })
    .filter(Boolean);
  if (!vals.length) return "";
  return vals.length > 3 ? `${vals.slice(0, 3).join(" · ")} 외 ${vals.length - 3}` : vals.join(" · ");
}

export default function ReviewStepper(p: Props) {
  // 첫 스텝부터 연다 (편집 진입은 전부 완료 상태라 닫은 채로 시작)
  const [openId, setOpenId] = useState<StepId | null>(p.allDone ? null : (STEPS[0] as StepDef).id);
  const [done, setDone] = useState<Set<StepId>>(() => new Set(p.allDone ? STEPS.map((s) => s.id) : []));
  const [skipped, setSkipped] = useState<Set<StepId>>(new Set());
  // 확인을 시도한 스텝 — 여기서만 빈 필수 칸을 붉게 표시한다. 아직 손대지 않은 스텝까지 빨갛게
  // 물들이면 "훑어보는 중"인 화면이 처음부터 오류 화면처럼 보인다.
  const [attempted, setAttempted] = useState<Set<StepId>>(new Set());
  // 막힘 안내를 다시 흔들기 위한 일련번호 — 문단을 이 값으로 키잉해 다시 마운트한다.
  // (클래스만 다시 붙이면 CSS 애니메이션은 재생되지 않는다)
  const [blockedSeq, setBlockedSeq] = useState(0);
  const sections = useRef(new Map<StepId, HTMLElement | null>());
  // 상세 스텝에서 사용자가 꺼낸 칸 — 값이 없어도 그린다. 값을 지우는 중에 칸이 사라지지 않도록
  // 손댄 칸도 여기 넣는다(값이 있는 칸은 이 집합과 무관하게 늘 그린다).
  const [revealed, setRevealed] = useState<Set<FormKey>>(new Set());
  // 방금 꺼낸 칸 — 그 칸으로 포커스를 옮긴다. 마운트(autoFocus) 한 번에만 쓰고 바로 비운다 —
  // 남겨 두면 스텝을 다시 열거나 칸이 다시 그려질 때 autoFocus가 또 발동해 포커스를 빼앗는다.
  const [justAdded, setJustAdded] = useState<FormKey | null>(null);
  useEffect(() => {
    if (justAdded) setJustAdded(null);
  }, [justAdded]);

  // 등록이 막히면 호출부가 첫 미충족 필드를 보낸다 — 그 스텝을 열고 화면까지 데려간다.
  // 지금까지는 "필수 항목을 입력하세요: 품종, 로스팅일" 문구만 뜨고 그 칸을 사용자가 직접 찾아야 했다.
  const focusSeq = p.focusField?.seq;
  const focusKey = p.focusField?.key;
  useEffect(() => {
    if (!focusSeq || !focusKey) return;
    const step = STEPS.find((s) => s.keys.includes(focusKey));
    if (!step) return;
    // 상세 칸은 꺼내져 있어야 보인다
    if (step.id === "detail") setRevealed((r) => new Set(r).add(focusKey));
    setOpenId(step.id);
    setAttempted((a) => new Set(a).add(step.id));
    sections.current.get(step.id)?.scrollIntoView({ behavior: "smooth", block: "center" });
  }, [focusSeq, focusKey]);

  const bind = (key: FormKey) => ({
    value: p.form[key],
    onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
      p.updateField(key, e.target.value),
  });
  const fillTag = p.fillSource === "rule" ? "규칙 채움 — 확인" : "AI 채움 — 확인";
  const tagOf = (key: FormKey) => (p.aiFilled.has(key) ? fillTag : undefined);
  const pick = (key: FormKey) => (v: string) => p.updateField(key, v);

  /**
   * 국가는 혼자 바뀌지 않는다 — 블렌드가 되고 풀리는 것을 가공·품종이 따라간다(blendCascade).
   * 칩을 누르든 직접 치든 모두 이 길을 타야 한다 — 값을 기준으로 판단하는 이 한 곳이 두 경로를
   * 다 덮는다.
   */
  function setOrigin(next: string) {
    const patch = blendCascade(p.form.ORIGIN, next, p.form);
    p.updateField("ORIGIN", next);
    for (const [k, v] of Object.entries(patch)) p.updateField(k as FormKey, v);
  }

  /**
   * 싱글로 바꾸며 비운 블렌드 근거 — 구성 비율은 접힌 상세 스텝에 있어 지워진 게 안 보인다.
   * 블렌드로 되돌리면 그대로 살린다(잘못 눌러도 적어 둔 비율을 잃지 않게). 그사이 산지나 비율을 직접
   * 고쳤으면 다른 원두를 적는 중이므로 버린다 — 안 보이는 칸에 옛 비율이 되살아나지 않게.
   */
  const blendStash = useRef<{ origin: string; ratio: string } | null>(null);

  /** 사용자가 산지를 직접 고른/친 경우 */
  function editOrigin(next: string) {
    blendStash.current = null;
    setOrigin(next);
  }

  /** 블렌드로 판정한 근거만 비운다 — 산지 이름이 블렌드거나, 구성 비율이 적혀 있거나. */
  function toSingle() {
    const blendOrigin = classifyBean({ ORIGIN: p.form.ORIGIN }).blend;
    blendStash.current = { origin: blendOrigin ? p.form.ORIGIN : "", ratio: p.form.BLEND_RATIO };
    if (blendOrigin) setOrigin("");
    if (p.form.BLEND_RATIO.trim()) p.updateField("BLEND_RATIO", "");
  }

  function toBlend() {
    const stash = blendStash.current;
    blendStash.current = null;
    if (stash?.ratio.trim()) p.updateField("BLEND_RATIO", stash.ratio);
    // 비율만으로 블렌드였던 원두는 산지를 건드린 적이 없다 — 비율만 되살리면 된다(산지가 비었으면 채운다).
    if (stash?.origin || !stash?.ratio.trim() || !p.form.ORIGIN.trim())
      setOrigin(stash?.origin || BLEND_VALUE);
  }

  /** 다음으로 열 스텝 = 아직 확인하지 않은 가장 가까운 뒤 스텝. 없으면 모두 접는다. */
  function advance(from: StepId) {
    const i = STEPS.findIndex((s) => s.id === from);
    const next = STEPS.slice(i + 1).find((s) => !done.has(s.id));
    setOpenId(next ? next.id : null);
  }

  /** 이 스텝에서 아직 비어 있는 필수 칸 */
  function missingOf(step: StepDef): FormKey[] {
    return step.required.filter((k) => !(p.form[k] || "").trim());
  }

  function confirm(id: StepId) {
    const step = STEPS.find((s) => s.id === id) as StepDef;
    // "확인하고 다음"은 이 스텝을 봤다는 선언이므로, 필수가 빈 채로 완료가 되면 그 선언이 거짓이 된다.
    // 대신 헤더로 다른 스텝을 여는 길은 막지 않는다 — 뒤를 보고 앞을 정하는 것이 이 화면의 일이다.
    if (missingOf(step).length) {
      setAttempted((a) => new Set(a).add(id));
      setBlockedSeq((n) => n + 1);
      return;
    }
    setAttempted((a) => {
      const n = new Set(a);
      n.delete(id);
      return n;
    });
    if (id === "dates") p.onRoastConfirmed();
    setDone((d) => new Set(d).add(id));
    setSkipped((s) => {
      const n = new Set(s);
      n.delete(id);
      return n;
    });
    advance(id);
  }

  function skip(id: StepId) {
    setSkipped((s) => new Set(s).add(id));
    setDone((d) => {
      const n = new Set(d);
      n.delete(id);
      return n;
    });
    advance(id);
  }

  function body(step: StepDef) {
    // 확인을 시도했는데 비어 있는 필수 칸만 붉게 — 값이 들어오는 순간 저절로 풀린다(파생 상태).
    const iv = (k: FormKey) =>
      attempted.has(step.id) && step.required.includes(k) && !(p.form[k] || "").trim();
    switch (step.id) {
      case "identity": {
        const cls = classifyBean(p.form as unknown as Record<string, string>);
        const bandInfo = bandCodeOf(cls);
        const blendSelected = cls.blend;
        return (
          <>
            <Field label="로스터리" required invalid={iv("ROASTERY")} tag={tagOf("ROASTERY")}>
              <input
                type="text"
                // 저장될 때 대문자로 올라가므로(@bnhd/schema normalizeRoastery) 치는 동안에도
                // 그렇게 보여 준다 — 유저코드 칸이 쓰는 그 장치다(lab.css의 input.upper).
                className="upper"
                autoComplete="off"
                placeholder="SEY"
                {...bind("ROASTERY")}
                onBlur={p.onRoasteryBlur}
              />
            </Field>
            {p.roasteryOptions.length > 0 && (
              <SuggestChips
                ariaLabel="로스터리 추천"
                options={p.roasteryOptions}
                limit={CHIP_LIMIT}
                value={p.form.ROASTERY}
                onPick={pick("ROASTERY")}
                // 저장된 로고가 있는 로스터리 표시 — 걷어낸 datalist가 지고 있던 정보다
                renderChip={(o) => (p.withLogo.has(optionValue(o)) ? `★ ${optionLabel(o)}` : optionLabel(o))}
              />
            )}
            <Field
              label="원두 분류"
              plain
              aux={`${bandInfo.code} ${bandInfo.label}`}
              tag={tagOf("DECAF") || tagOf("INFUSED")}
            >
              <div className="toggles bean-type-row">
                <label>
                  <input
                    type="radio"
                    name="bean-composition"
                    value="single"
                    checked={!blendSelected}
                    onChange={toSingle}
                  />{" "}
                  싱글
                </label>
                <label>
                  <input
                    type="radio"
                    name="bean-composition"
                    value="blend"
                    checked={blendSelected}
                    onChange={toBlend}
                  />{" "}
                  블렌드
                </label>
                <label>
                  <input
                    type="checkbox"
                    checked={cls.decaf}
                    onChange={(e) => p.updateField("DECAF", e.target.checked ? "1" : "0")}
                  />{" "}
                  디카페인
                </label>
                <label>
                  <input
                    type="checkbox"
                    checked={cls.infused}
                    onChange={(e) => p.updateField("INFUSED", e.target.checked ? "1" : "0")}
                  />{" "}
                  인퓨즈드
                </label>
              </div>
            </Field>
            <Field
              label="국가(산지)"
              required
              aux="블렌드를 고르면 가공·품종도 함께 채워집니다"
              invalid={iv("ORIGIN")}
              tag={tagOf("ORIGIN")}
            >
              <input
                type="text"
                autoComplete="off"
                placeholder="ETHIOPIA"
                value={p.form.ORIGIN}
                onChange={(e) => editOrigin(e.target.value)}
              />
            </Field>
            <SuggestChips
              ariaLabel="산지 추천"
              options={ORIGIN_OPTIONS}
              limit={CHIP_LIMIT}
              pin={BLEND_VALUE}
              value={p.form.ORIGIN}
              onPick={editOrigin}
            />
            <Field label="세부 지역" tag={tagOf("REGION")}>
              <input type="text" autoComplete="off" placeholder="Yirgacheffe, Gedeb" {...bind("REGION")} />
            </Field>
          </>
        );
      }

      case "spec":
        return (
          <>
            <Field label="가공방식" required invalid={iv("PROCESS")} tag={tagOf("PROCESS")}>
              <input type="text" autoComplete="off" placeholder="Washed" {...bind("PROCESS")} />
            </Field>
            <SuggestChips
              ariaLabel="가공방식 추천"
              options={PROCESS_OPTIONS}
              limit={CHIP_LIMIT}
              pin={BLEND_VALUE}
              value={p.form.PROCESS}
              onPick={pick("PROCESS")}
            />
            <Field label="품종" required invalid={iv("VARIETY")} tag={tagOf("VARIETY")}>
              <input type="text" autoComplete="off" placeholder="SL9" {...bind("VARIETY")} />
            </Field>
            <SuggestChips
              ariaLabel="품종 추천"
              options={VARIETY_OPTIONS}
              limit={CHIP_LIMIT}
              pin={BLEND_VALUE}
              value={p.form.VARIETY}
              onPick={pick("VARIETY")}
            />
          </>
        );

      case "dates":
        return (
          <>
            <Field
              label="로스팅일"
              required
              invalid={iv("ROAST_DATE")}
              aux={roastAgeLabel(p.form.ROAST_DATE)}
              tag={p.roastEstimated ? "추정값 — 확인" : tagOf("ROAST_DATE")}
              estimate={p.roastEstimated}
            >
              <input type="date" {...bind("ROAST_DATE")} />
            </Field>
            {p.roastEstimated && (
              <p className="hint roast-estimate">
                기본값(10일 전)으로 넣어 둔 날짜입니다. 봉투에 적힌 로스팅일로 고치거나, 맞으면 확인하고
                넘어가세요.
              </p>
            )}
            {/* 로스팅일은 절대 날짜보다 "며칠 전"으로 떠올리는 값이라 빼기 버튼을 겹쳐 누르게 한다.
                위의 aux 라벨(D+N)이 누를 때마다 갱신돼 지금 어디까지 왔는지 보여준다. */}
            <DateStepper ariaLabel="로스팅일 계산" value={p.form.ROAST_DATE} onChange={pick("ROAST_DATE")} />
          </>
        );

      case "flavor": {
        const noteOptions = unpickedNotes(NOTE_OPTIONS, p.form.TASTING_NOTE);
        return (
          <>
            {/* 문자열을 치는 대신 노트를 고른다 — 고른 것은 지울 수 있는 블록이 되고 콤마는
                저장 형식으로만 남는다. 검색은 영문·한글 양쪽으로 되고 저장값은 영문이다. */}
            <Field label="플레이버 노트" plain tag={tagOf("TASTING_NOTE")}>
              <FlavorPicker
                value={p.form.TASTING_NOTE}
                onChange={(v) => p.updateField("TASTING_NOTE", v)}
                myNotes={p.myNotes}
              />
            </Field>
            {/* 검색은 포커스해야 보인다 — 무엇을 고를 수 있는지 한눈에 알리는 자리는 여기다.
                누르면 교체가 아니라 누적(appendNote). */}
            {/* 추천을 다 골랐으면 줄째 뺀다 — 빈 칩 줄을 남기지 않는다(로스터리 추천과 같은 규칙) */}
            {noteOptions.length > 0 && (
              <SuggestChips
                ariaLabel="자주 쓰는 플레이버 (누르면 추가)"
                options={noteOptions}
                limit={CHIP_LIMIT}
                onPick={(v) => p.updateField("TASTING_NOTE", appendNote(p.form.TASTING_NOTE, v))}
              />
            )}
            <Field
              label="커피 이름"
              aux="시그니쳐·블렌드명 — 넣으면 라벨·카드 제목이 됩니다"
              tag={tagOf("COFFEE_NAME")}
            >
              <input
                type="text"
                autoComplete="off"
                placeholder="비우면 국가+세부지역으로 자동 표시"
                {...bind("COFFEE_NAME")}
              />
            </Field>
          </>
        );
      }

      case "pack":
        return (
          <>
            {/* 이름을 먼저 고르고 애그트론은 옆에 덧붙인다(#216) — 숫자가 적힌 봉투는 드물다.
                숫자를 아는 사람은 그대로 적을 수 있고, 그때는 범위 대신 적은 숫자가 보인다. */}
            <Field
              label="로스팅 레벨"
              tag={tagOf("AGTRON")}
              aux={parseRoastLevel(p.form.AGTRON) ? roastFullText(p.form.AGTRON) : undefined}
            >
              <input
                type="text"
                autoComplete="off"
                placeholder="Light — 아래에서 고르거나 애그트론 숫자 입력"
                {...bind("AGTRON")}
              />
            </Field>
            {/* 숫자 목록을 훑는 대신 실제 원두 색으로 고른다 (이슈 #25) */}
            {/* 이 줄만 접지도 재정렬하지도 않는다. 목록이 아니라 밝음에서 어두움으로 가는 한 벌의
                척도라, 잘리거나 순서가 흔들리면 색을 눈으로 훑어 고르는 일 자체가 성립하지 않는다.
                두 줄을 쓰더라도 여섯 칸이 늘 같은 자리에 같은 순서로 서 있어야 한다. */}
            <SuggestChips
              ariaLabel="로스팅 레벨 추천"
              ordered
              options={ROASTPOINT_OPTIONS}
              value={p.form.AGTRON}
              onPick={pick("AGTRON")}
              renderChip={(o) => {
                const lv = parseRoastLevel(optionValue(o));
                return (
                  <>
                    {lv && <span className="chip-swatch" style={{ background: lv.swatch }} />}
                    {optionLabel(o)}
                  </>
                );
              }}
            />
          </>
        );

      case "detail": {
        // 블렌드면 구성 칸을 기본으로 꺼내 둔다 — 블렌드에서 가장 먼저 찾을 칸이라서다(검증이 아니라 노출 기본값)
        const pinned = (k: FormKey) => k === "BLEND_RATIO" && p.form.ORIGIN === BLEND_VALUE;
        const shown = (k: FormKey) => !!(p.form[k] || "").trim() || revealed.has(k) || pinned(k);
        const visible = DETAIL_FIELDS.filter((d) => shown(d.key));
        const addable = DETAIL_FIELDS.filter((d) => !shown(d.key));
        const touch = (k: FormKey, v: string) => {
          if (!revealed.has(k)) setRevealed((r) => new Set(r).add(k));
          if (k === "BLEND_RATIO") blendStash.current = null;
          p.updateField(k, v);
        };
        const hide = (k: FormKey) =>
          setRevealed((r) => {
            const n = new Set(r);
            n.delete(k);
            return n;
          });
        return (
          <>
            {visible.map((d) => {
              const value = p.form[d.key];
              const common = {
                value,
                placeholder: d.placeholder,
                autoFocus: justAdded === d.key,
                onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
                  touch(d.key, e.target.value),
              };
              const input =
                d.type === "multiline" ? (
                  <textarea className="memo-input" {...common} />
                ) : (
                  <input type={d.type === "url" ? "url" : "text"} autoComplete="off" {...common} />
                );
              return (
                <div key={d.key} className="detail-item">
                  {/* 빈 채로 꺼낸 칸은 닫을 수 있다 — 값이 있는 칸은 값을 지워야 닫힌다(값을 실수로 숨기지 않게).
                      블렌드의 구성 칸은 늘 펼쳐 두는 칸이라 닫기가 없다(눌러도 닫히지 않는 단추가 된다) */}
                  {!value.trim() && !pinned(d.key) && (
                    <button
                      type="button"
                      className="detail-close"
                      aria-label={`${d.label} 칸 닫기`}
                      onClick={() => hide(d.key)}
                    >
                      ×
                    </button>
                  )}
                  <Field label={d.label} aux={d.aux} tag={tagOf(d.key)}>
                    {d.unit ? (
                      <span className="unit-wrap">
                        {input}
                        <span className="unit">{d.unit}</span>
                      </span>
                    ) : (
                      input
                    )}
                  </Field>
                  {d.key === "HARVEST" && (
                    <SuggestChips
                      ariaLabel="수확시기 추천"
                      options={HARVEST_OPTIONS}
                      value={p.form.HARVEST}
                      onPick={(v) => touch("HARVEST", v)}
                    />
                  )}
                </div>
              );
            })}
            {addable.length > 0 && (
              <div className="select-wrap detail-add">
                <select
                  aria-label="상세 항목 추가"
                  value=""
                  onChange={(e) => {
                    const k = e.target.value as FormKey;
                    if (!k) return;
                    setRevealed((r) => new Set(r).add(k));
                    setJustAdded(k);
                  }}
                >
                  <option value="">+ 항목 추가</option>
                  {addable.map((d) => (
                    <option key={d.key} value={d.key}>
                      {d.label}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </>
        );
      }
    }
  }

  return (
    <div className="card steps">
      <div className="steps-progress">
        <div className="steps-bar">
          <span className="steps-fill" style={{ width: `${(done.size / STEPS.length) * 100}%` }} />
        </div>
        <span className="steps-count">
          확인 {done.size} / {STEPS.length}
        </span>
      </div>

      {STEPS.map((step, idx) => {
        const open = openId === step.id;
        const isDone = done.has(step.id);
        const isSkipped = skipped.has(step.id);
        const missing = missingOf(step);
        const summary = summarize(step, p.form, p.roastEstimated);
        const last = idx === STEPS.length - 1;
        // 값은 차 있는데 아직 확인하지 않은 스텝 — AI가 채운 초안이 그대로 놓인 상태다.
        // 확인한 스텝과 똑같이 보이면 이 화면이 하는 일(사람이 승인했는가)이 화면에서 사라진다.
        const isPending = !isDone && !isSkipped && !missing.length && !!summary;
        return (
          <section
            key={step.id}
            ref={(el) => {
              sections.current.set(step.id, el);
            }}
            className={`step${open ? " open" : ""}${isDone ? " done" : ""}${isSkipped ? " skipped" : ""}${isPending ? " pending" : ""}`}
          >
            <button
              type="button"
              className="step-head"
              aria-expanded={open}
              onClick={() => setOpenId(open ? null : step.id)}
            >
              <span className="step-mark">{isDone ? "✓" : idx + 1}</span>
              <span className="step-title">{step.title}</span>
              <span className="step-summary">
                {missing.length > 0 ? (
                  <span className="step-missing">필수 {missing.length}칸 비어 있음</span>
                ) : (
                  <>
                    {summary || (isSkipped ? "건너뜀" : "")}
                    {isPending && <span className="step-pending">확인 전</span>}
                  </>
                )}
              </span>
            </button>
            {open && (
              <div className="step-body">
                {body(step)}
                {/* 막힌 이유를 그 자리에서 말한다. 반복해서 눌러도 다시 흔들리도록 일련번호로 키잉한다 —
                    클래스만 다시 붙이면 CSS 애니메이션이 재생되지 않아 "눌러도 아무 일이 없다"가 된다.
                    한 번 막힌 스텝은 칸을 다 채워도 줄 자리를 남긴다 — 문구가 사라지며 아래 버튼이 위로
                    밀려 올라오면, 누르려던 손가락 밑에서 버튼이 움직인다(#204). */}
                {attempted.has(step.id) && (
                  <p key={blockedSeq} className="step-blocked">
                    {missing.length > 0 ? `필수 ${missing.length}칸을 채워야 확인할 수 있습니다.` : ""}
                  </p>
                )}
                <div className="step-foot">
                  <button type="button" className="step-skip" onClick={() => skip(step.id)}>
                    건너뛰기
                  </button>
                  <button type="button" className="primary" onClick={() => confirm(step.id)}>
                    {last ? "확인하고 마치기" : "확인하고 다음 →"}
                  </button>
                </div>
              </div>
            )}
          </section>
        );
      })}
    </div>
  );
}
