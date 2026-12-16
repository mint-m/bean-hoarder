// 라벨 디자인 설정: localStorage(bh_design) 영속화 — 구 admin과 키·형식 호환 (lab.js에서 이식).
import {
  DEFAULT_DESIGN,
  type LabelDesign,
  LEGACY_DEFAULT_FIELDS,
  SIZE_DEFAULT_FIELDS,
  SIZE_SPECS,
  SPEC_POOL,
  SUB_POOL,
} from "@bnhd/label";

/**
 * 저장 형식 버전.
 * 2: 표시 항목 기본값을 전부 켬으로 바꾼 뒤(#140) — 그 전 저장값만 옛 기본값을 승격한다.
 * 3: 라벨 리디자인 — "스펙 값 크기"가 하단 칸(날짜·용량) 크기로 바뀌어, 그 전에 저장한 글자 크기는 버리고 새 기본값을 쓴다.
 * 4: 라벨 디자인 스타일(분류 띠 band 기본 / 베이직 basic) 도입.
 */
const FIELDS_ALL_ON_VERSION = 2;
const SIZES_REDESIGN_VERSION = 3;
const STYLE_BAND_VERSION = 4;
const DESIGN_VERSION = STYLE_BAND_VERSION;

export function loadDesign(): LabelDesign {
  const d = structuredClone(DEFAULT_DESIGN);
  try {
    const saved = JSON.parse(localStorage.getItem("bh_design") || "{}");
    if (saved.style === "band" || saved.style === "basic") d.style = saved.style;
    if (saved.font === "sans" || saved.font === "serif") d.font = saved.font;
    if (SIZE_SPECS[saved.size]) d.size = saved.size;
    const S = SIZE_SPECS[d.size];
    if (!S) return d;
    const sizesCurrent = (saved.v ?? 1) >= SIZES_REDESIGN_VERSION;
    if (sizesCurrent && typeof saved.headlineSize === "number")
      d.headlineSize = Math.min(S.headline.max, Math.max(S.headline.min, saved.headlineSize));
    else d.headlineSize = S.headline.def;
    if (sizesCurrent && typeof saved.specValueSize === "number")
      d.specValueSize = Math.min(S.specVal.max, Math.max(S.specVal.min, saved.specValueSize));
    else d.specValueSize = S.specVal.def;
    if (saved.colorMode === "mono" || saved.colorMode === "color") d.colorMode = saved.colorMode;
    const subKeys = SUB_POOL.map(([k]) => k);
    const specKeys = SPEC_POOL.map(([k]) => k);
    if (Array.isArray(saved.subFields))
      d.subFields = saved.subFields.filter((k: string) => subKeys.includes(k)).slice(0, 3);
    if (Array.isArray(saved.specFields))
      d.specFields = saved.specFields.filter((k: string) => specKeys.includes(k)).slice(0, 8);
    if (typeof saved.showLogo === "boolean") d.showLogo = saved.showLogo;
    // 예전 기본값(대부분 꺼짐) 그대로 저장된 디자인은 손대지 않은 것이다 — 지금 기본값(전부 켬)으로 올린다.
    // 값 없는 항목은 화면에 들어올 때 pruneSelections가 걷어 낸다.
    // 버전 표식(v)이 없는 옛 저장값에만 한 번 적용한다 — 지금 같은 조합을 일부러 고른 사용자를 되돌리지 않게.
    const legacy = LEGACY_DEFAULT_FIELDS[d.size];
    const now = SIZE_DEFAULT_FIELDS[d.size];
    if ((saved.v ?? 1) < FIELDS_ALL_ON_VERSION && legacy && now) {
      if (sameFieldSet(d.subFields, legacy.subFields)) d.subFields = [...now.subFields];
      if (sameFieldSet(d.specFields, legacy.specFields)) d.specFields = [...now.specFields];
    }
  } catch (_e) {
    /* 손상된 저장값은 기본값으로 */
  }
  return d;
}

export function saveDesign(design: LabelDesign): void {
  localStorage.setItem("bh_design", JSON.stringify({ ...design, v: DESIGN_VERSION }));
}

const DEV_MODE_KEY = "bh_dev_mode";

/** 실험·개발자 기능 활성화 여부 — URL(?dev=1|0) 또는 localStorage(bh_dev_mode)로 제어한다. 기본 꺼짐. */
export function loadDevMode(): boolean {
  try {
    if (typeof location !== "undefined") {
      const q = new URLSearchParams(location.search).get("dev");
      if (q === "1" || q === "true") {
        localStorage.setItem(DEV_MODE_KEY, "1");
        return true;
      }
      if (q === "0" || q === "false") {
        localStorage.removeItem(DEV_MODE_KEY);
        return false;
      }
    }
    return localStorage.getItem(DEV_MODE_KEY) === "1";
  } catch (_e) {
    return false;
  }
}

export function saveDevMode(on: boolean): void {
  try {
    if (on) localStorage.setItem(DEV_MODE_KEY, "1");
    else localStorage.removeItem(DEV_MODE_KEY);
  } catch (_e) {
    /* 사생활 보호 모드 등 */
  }
}

const ROTATE_KEY = "bh_rotate_for_roll";

/** 세로 도안을 가로 용지에 90° 돌려 찍을지 — QR 화면과 라벨 화면이 같은 값을 쓰도록 저장한다. 기본 켬. */
export function loadRotateForRoll(): boolean {
  try {
    return localStorage.getItem(ROTATE_KEY) !== "0";
  } catch (_e) {
    return true;
  }
}

export function saveRotateForRoll(on: boolean): void {
  try {
    if (on) localStorage.removeItem(ROTATE_KEY);
    else localStorage.setItem(ROTATE_KEY, "0");
  } catch (_e) {
    /* 사생활 보호 모드 등 */
  }
}

/** 실험·개발자 기능이 꺼져 있을 때는 분류 띠·흑백·기본 글자 크기·로고 미표시로 고정한다. */
export function effectiveLabelDesign(design: LabelDesign, devMode: boolean): LabelDesign {
  if (devMode) return design;
  const S = SIZE_SPECS[design.size];
  return {
    ...design,
    style: "band",
    colorMode: "mono",
    headlineSize: S ? S.headline.def : design.headlineSize,
    specValueSize: S ? S.specVal.def : design.specValueSize,
    showLogo: false,
  };
}

/** design.specFields 우선순위(SPEC_POOL 순서) 자리에 새 항목을 끼워 넣는다 */
export function insertByPriority(specFields: string[], key: string): string[] {
  const order = SPEC_POOL.map(([k]) => k);
  const rank = (k: string) => order.indexOf(k);
  const idx = specFields.findIndex((k) => rank(k) > rank(key));
  const next = [...specFields];
  if (idx === -1) next.push(key);
  else next.splice(idx, 0, key);
  return next;
}

/** 부제목 줄에 한 번에 보이는 최대 항목 수 */
export const SUB_FIELD_MAX = 3;

/**
 * 부제목 줄에 항목을 더한다 — 3개 상한은 지금 값이 있는 항목만 센다.
 * 값 없는 묵은 키(기본값·옛 저장값)가 상한을 차지해 체크가 영구히 막히지 않게 하되,
 * 배열이 상한을 넘칠 때만 그런 키를 앞에서부터 덜어 내 다른 빈 항목의 설정은 남긴다.
 */
export function addSubField(subFields: string[], key: string, hasVal: (k: string) => boolean): string[] {
  if (subFields.includes(key)) return subFields;
  if (subFields.filter(hasVal).length >= SUB_FIELD_MAX) return subFields;
  const next = [...subFields, key];
  while (next.length > SUB_FIELD_MAX) {
    const stale = next.findIndex((k) => k !== key && !hasVal(k));
    if (stale < 0) break;
    next.splice(stale, 1);
  }
  return next;
}

export function sameFieldSet(a: string[] | undefined, b: string[] | undefined): boolean {
  return !!a && !!b && a.length === b.length && a.every((k) => b.includes(k));
}

export type LabelOrientation = "landscape" | "portrait";

export interface SizeOptionGroup {
  id: string;
  label: string;
  landscape?: string;
  portrait?: string;
}

/** UI 용지 크기 묶음 — 40×20·50×30은 가로/세로 방향 옵션으로 전환하고, 50×60은 세로 전용이다. */
export const SIZE_OPTION_GROUPS: SizeOptionGroup[] = [
  { id: "40x20", label: "40×20mm (기본)", landscape: "40x20", portrait: "20x40" },
  { id: "50x30", label: "50×30mm", landscape: "50x30", portrait: "30x50" },
  { id: "50x60", label: "50×60mm", portrait: "50x60" },
];

export function parseSizeGroup(sizeKey: string): {
  group: SizeOptionGroup;
  orientation: LabelOrientation;
} {
  for (const g of SIZE_OPTION_GROUPS) {
    if (g.landscape === sizeKey) return { group: g, orientation: "landscape" };
    if (g.portrait === sizeKey) return { group: g, orientation: "portrait" };
  }
  return { group: SIZE_OPTION_GROUPS[0] as SizeOptionGroup, orientation: "landscape" };
}

/** 용지 크기를 바꿀 때 양방향 지원 크기끼리는 현재 방향을 유지하고, 세로 전용(50×60)에서 돌아오면 가로 기본으로 둔다. */
export function resolveSizeForGroup(currentSize: string, nextGroupId: string): string {
  const cur = parseSizeGroup(currentSize);
  const next =
    SIZE_OPTION_GROUPS.find((g) => g.id === nextGroupId) ?? (SIZE_OPTION_GROUPS[0] as SizeOptionGroup);
  const curHadBoth = Boolean(cur.group.landscape && cur.group.portrait);
  if (curHadBoth && cur.orientation === "portrait" && next.portrait) return next.portrait;
  return next.landscape ?? next.portrait ?? "40x20";
}

/**
 * 사이즈 변경: 사용자가 직접 커스터마이즈하지 않은(=이전 사이즈 기본값 그대로인) 표시 항목만
 * 새 사이즈의 기본값으로 바꾼다 — 이미 손댄 토글은 사이즈를 바꿔도 유지 (lab.js selectSize와 동일).
 */
export function designForSize(design: LabelDesign, sizeKey: string): LabelDesign {
  const S = SIZE_SPECS[sizeKey];
  if (!S) return design;
  const prevDefaults = SIZE_DEFAULT_FIELDS[design.size];
  const subCustomized = !sameFieldSet(design.subFields, prevDefaults?.subFields);
  const specCustomized = !sameFieldSet(design.specFields, prevDefaults?.specFields);
  const nextDefaults = SIZE_DEFAULT_FIELDS[sizeKey];
  return {
    ...design,
    size: sizeKey,
    headlineSize: S.headline.def,
    specValueSize: S.specVal.def,
    subFields: !subCustomized && nextDefaults ? [...nextDefaults.subFields] : design.subFields,
    specFields: !specCustomized && nextDefaults ? [...nextDefaults.specFields] : design.specFields,
  };
}
