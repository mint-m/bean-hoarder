// 랩 본 화면 — 입력·인쇄의 상태 허브.
//
// 화면은 둘이다: ① 입력(IntakeCard → ReviewStepper) ② 인쇄(PrintPanel). 랩은 등록하고 찍는 곳이고,
// 원두를 찾고 관리하는 일은 덱(/deck)이 맡는다(#141). 덱의 카드 메뉴가 `?edit=KEY`·`?print=KEY`로 여기를 연다.
import { FIELD_LABELS_KO, parseBeanText } from "@bnhd/autofill";
import type { AiImage, AiInput } from "@bnhd/autofill/ai";
import { buildLabelSVG, buildQrSVG, type LabelDesign, SPEC_POOL, SUB_POOL, verifyQr } from "@bnhd/label";
import { canonicalizeNotes, parseNotes, serializeNotes } from "@bnhd/schema/flavor";
import { buildHeadline, type HeadlineRow } from "@bnhd/schema/headline";
import { canonicalRoast } from "@bnhd/schema/roast";
import type { Account } from "@bnhd/session";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useConfirm } from "./components/ConfirmSheet";
import DesignCard from "./components/DesignCard";
import IntakeCard from "./components/IntakeCard";
import PrintPanel from "./components/PrintPanel";
import QrExport from "./components/QrExport";
import QuotaModal from "./components/QuotaModal";
import ReviewStepper from "./components/ReviewStepper";
import { api } from "./lib/api";
import { effectiveLabelDesign, insertByPriority, loadDesign, saveDesign } from "./lib/design";
import { clearDraft, type Draft, peekDraft, saveDraft } from "./lib/draft";
import { findDuplicate } from "./lib/duplicate";
import { capitalizeNoteSegments, dotToIso, isoOffset, isoToDot, parseIso, withUnit } from "./lib/format";
import { geminiExtract } from "./lib/gemini";
import { keepInQueue, nextInQueue, parsePrintKeys } from "./lib/print-queue";
import type { WriteGate } from "./lib/restoring";
import { collectMyNotes, DEFAULT_PRINT_WEIGHT } from "./lib/suggest";
import {
  type AiQuotaNotice,
  type AiQuotaScope,
  type BeanPublicRow,
  emptyForm,
  type FillSource,
  type FormKey,
  type FormState,
  type StatusLine,
} from "./types";

const SITE = "https://bnhd.pages.dev";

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
function normalizeFieldValue(key: FormKey, value: string): string {
  if (key === "ROASTERY") return value.toUpperCase();
  if (key === "AGTRON" && /^\d/.test(value)) return `#${value}`; // 숫자로 시작하면 # 자동 부착
  return value;
}

const LOGO_MAX_LEN = 140_000; // 서버와 동일한 상한 (base64 문자 수 ≈ 원본 100KB)
const YY = String(new Date().getFullYear() % 100).padStart(2, "0");

const SUB_KEYS = SUB_POOL.map(([k]) => k) as FormKey[];
const SPEC_KEYS = SPEC_POOL.map(([k]) => k) as FormKey[];

// 품종·가공방식처럼 원래 짧아야 하는 필드에 문장형 문단이 들어오면 메모 후보로 돌린다
// (@bnhd/autofill autofill.js의 SHORT_FIELDS와 같은 목록 — BLEND_RATIO는 여러 줄이 정상이라 넣지 않는다)
const SHORT_FIELDS = ["PROCESS", "VARIETY", "WASHING_STATION", "LOT", "FARM", "DISTRICT", "PROJECT"];
// 퇴역(#112) — FormState에는 옛 원두 수정 시 값 보존을 위해 남아 있지만 자동 채우기로 채우지 않는다
const RETIRED_FIELDS = new Set<string>(["PACKAGE_DATE", "NET_WEIGHT"]);
/** ISO 또는 yy.mm.dd → 달력에 있는 날짜면 ISO, 아니면 "" (2026-02-30은 칸이 빈 채로 채워진 것처럼 된다) */
function toCalendarIso(v: string): string {
  const iso = parseIso(v) ? v : dotToIso(v);
  const p = parseIso(iso);
  if (!p) return "";
  const d = new Date(p.y, p.m - 1, p.d);
  return d.getFullYear() === p.y && d.getMonth() === p.m - 1 && d.getDate() === p.d ? iso : "";
}
const isParagraphLike = (v: string) => v.length > 50 || /[.!?]\s+[A-Z]/.test(v) || v.includes("\n");

export interface LogoState {
  dataUrl: string | null;
  source: "server" | "manual" | null;
}

// 새로고침하면 열어 둔 원두가 아니라 빈 등록 화면이 뜬다 — 원두는 덱에서 다시 연다
const STALE_MSG = "복원 뒤 원두를 다시 읽지 못했습니다 — 덱에서 이 원두를 다시 열어 인쇄·수정하세요.";
const SYNCING_MSG = "복원한 값을 확인하는 중입니다 — 잠시 뒤 다시 눌러 주세요.";
const RESTORING_MSG = "CSV 복원이 도는 중입니다 — 복원이 끝나면 다시 눌러 주세요.";
const missingMsg = (key: string | null) =>
  `${key} 가 원두 목록에 없습니다 — 지워졌을 수 있어 인쇄·저장을 막았습니다. 덱에서 다시 열거나 처음부터 시작하세요.`;
type StaleReason = null | "reread" | "missing";

// 한 번에 한 맥락만 보여준다 — 입력하다가 인쇄가 같이 눈에 들어오면 무엇을 하던 중인지 흐려진다.
type Stage = "input" | "print";

/** 덱에서 넘어온 요청 — `?edit=KEY`(정보 수정) 또는 `?print=KEY[,KEY…]`(재인쇄, 여러 장이면 차례로) */
function readDeepLink(): { act: "edit" | "print"; key: string; queue: string[] } | null {
  const q = new URLSearchParams(location.search);
  const edit = q.get("edit");
  if (edit) return { act: "edit", key: edit, queue: [] };
  const queue = parsePrintKeys(q.get("print") ?? "");
  return queue[0] ? { act: "print", key: queue[0], queue } : null;
}

/**
 * 처음 열 때의 덱 링크와 되살릴 초안(lib/draft.ts). 초안은 그 원두를 다시 여는 길과 맞을 때만 쓴다 —
 * 수정 중이던 원두의 초안이면 주소에 링크가 없어도 그 원두를 다시 열고, 덱에서 다른 원두를 열러 왔으면 버린다.
 */
function initialOpen(usercode: string): { link: ReturnType<typeof readDeepLink>; draft: Draft | null } {
  const link = readDeepLink();
  const draft = peekDraft(usercode);
  if (!draft) return { link, draft: null };
  if (draft.key) {
    if (link && !(link.act === "edit" && link.key === draft.key)) return { link, draft: null };
    return { link: link ?? { act: "edit", key: draft.key, queue: [] }, draft };
  }
  return link ? { link, draft: null } : { link: null, draft };
}

// 세션 만료 뒤 재로그인과 관리 화면 왕복 둘 다 이 길로 오므로 "로그인 전"이라고 하지 않는다
/** 남은 AI 인식이 이 횟수가 됐을 때만 알린다 — 3번은 한 달 몫(30번)의 10% */
const QUOTA_NOTICE_AT = [3, 1];
const RESTORED_MSG = "아까 쓰던 내용을 되살렸습니다 — 확인하고 등록하세요.";

/** 원두 폼이 아니라 인쇄할 때 정하는 표시 항목 — 폼 값으로 정리하지 않는다(#112) */
const isPrintTimeField = (k: string) => k === "NET_WEIGHT";

export default function Workspace({
  account,
  devMode = false,
  beansVersion,
  importing = false,
  writeGate,
  onSessionExpired,
  onAiRemaining,
}: {
  account: Account;
  /** 실험·개발자 기능 활성화 여부 — 꺼져 있으면 색상·글자 크기·로고 옵션을 숨기고 기본값으로 고정한다 */
  devMode?: boolean;
  /** 설정 서랍의 CSV 복원이 원두를 바꿀 때마다 오른다 — 들고 있는 원두를 다시 읽는 계기 */
  beansVersion: number;
  /** 설정 서랍의 CSV 복원 요청이 서버에서 원두를 덮어쓰는 중이다 — 끝날 때까지 열어 둔 원두의 인쇄·저장을 막는다 */
  importing?: boolean;
  /** 같은 계정의 저장과 복원을 서로 배제한다 — 복원이 도는 동안에는 저장을 보내지 않는다 */
  writeGate: WriteGate;
  onSessionExpired: () => void;
  /** 서버가 알려 준 오늘 남은 AI 대행 횟수 — 설정 서랍의 "오늘 N번 남음"이 같은 숫자를 보게 App에 올린다(#103) */
  onAiRemaining: (remaining: number) => void;
}) {
  // 세션 만료·관리 화면 이동으로 내려가기 전에 쓰던 폼이 있으면 되살린다(#193, 아래 초안 효과 참고)
  const [opening] = useState(() => initialOpen(account.usercode));
  const newDraft = opening.draft && !opening.draft.key ? opening.draft.form : null;
  const [form, setForm] = useState<FormState>(() => newDraft ?? emptyForm());
  // 이벤트 핸들러에서 "지금의 폼"을 읽기 위한 최신값 참조 — 자동 채우기가 다음 상태를
  // setForm 바깥에서 순수하게 계산하는 데 쓴다 (fillParsed의 주석 참고).
  const formRef = useRef(form);
  formRef.current = form;
  const [design, setDesignRaw] = useState<LabelDesign>(loadDesign);
  const [mode, setMode] = useState<"new" | "edit">("new");
  const [confirmedKey, setConfirmedKey] = useState<string | null>(null);
  const [previewSeq, setPreviewSeq] = useState(1);
  const [beans, setBeans] = useState<BeanPublicRow[] | null>(null);
  const [logosMap, setLogosMap] = useState<Record<string, string>>({});
  const [logo, setLogo] = useState<LogoState>({ dataUrl: null, source: null });
  const [status, setStatus] = useState<StatusLine>(() =>
    newDraft ? { msg: RESTORED_MSG, cls: "ok" } : { msg: "", cls: "" },
  );
  const [logoStatus, setLogoStatus] = useState<StatusLine>({ msg: "", cls: "" });
  const [autofillStatus, setAutofillStatus] = useState<StatusLine>({ msg: "", cls: "" });
  const [autofillText, setAutofillText] = useState("");
  const [verify, setVerify] = useState<{ text: string; cls: string }>({ text: "", cls: "" });
  // 인쇄용 QR 모듈 크기(도트 수) — 라벨과 같은 도트 격자를 쓴다
  const [qrDots, setQrDots] = useState(3);
  // 라벨 출력 시점 소분 정보 — DB에 저장하지 않고 라벨 도안·출력에만 쓴다(#112).
  // 패키징일(소분일)은 오늘이 기본값이고, 소분 용량은 라벨 출력 시 필수 입력이다.
  const [printWeight, setPrintWeight] = useState(DEFAULT_PRINT_WEIGHT);
  const [printPackDate, setPrintPackDate] = useState(() => isoOffset(0));
  // AI가 채운 필드 — 검증 스텝에서 "확인이 필요한 자리"로 표시하고, 사용자가 손대면 지운다
  const [aiFilled, setAiFilled] = useState<Set<FormKey>>(new Set());
  // 그 칸들을 무엇이 채웠는지 — 배지가 출처대로 말하게 한다(#192). 규칙 기반 결과에 "AI 채움"이 붙으면
  // 바로 위의 "규칙으로 채웠습니다" 안내와 어긋난다.
  const [fillSource, setFillSource] = useState<FillSource>("ai");
  // 로스팅일이 아직 기본값(오늘−10일)인지 — 찾은 값처럼 보이면 틀린 날짜가 라벨에 그대로 찍힌다(#192).
  // 사용자가 고르거나 자동 채우기가 찾으면 꺼진다. 저장된 원두를 열면 처음부터 꺼져 있고, 되살린 초안은 쓰던 때 그대로다.
  const [roastEstimated, setRoastEstimated] = useState(newDraft ? !!opening.draft?.roastEstimated : true);
  const roastEstimatedRef = useRef(roastEstimated);
  roastEstimatedRef.current = roastEstimated;
  // 인테이크(링크 붙여넣기)를 지나 검증 단계에 들어섰는지
  const [started, setStarted] = useState(!!newDraft);
  // 언마운트 정리(초안 보관)가 최신 값을 읽게 — 인테이크 중이면 아직 보관할 폼이 없다
  const startedRef = useRef(started);
  startedRef.current = started;
  // 폼이 통째로 갈아끼워지는 시점(새 입력·편집 진입)에 검증 스텝 상태를 초기화하기 위한 키
  const [formSeq, setFormSeq] = useState(0);
  // 서비스 키로 남은 AI 인식 횟수 — 3회 이하로 떨어졌을 때만 알린다 (0이면 소진)
  const [quotaNotice, setQuotaNotice] = useState<AiQuotaNotice | null>(null);
  // 서비스 키 대행이 응답하지 못했다 — 사용자에겐 규칙 기반 결과만 보이므로 이유를 한 줄 남긴다
  const [aiServiceDown, setAiServiceDown] = useState(false);
  // 등록이 필수 항목에서 막혔을 때 검증 스텝에 보내는 신호 — 그 칸이 있는 스텝을 열고 데려간다
  const [focusField, setFocusField] = useState<{ key: FormKey; seq: number } | undefined>();
  const focusSeq = useRef(1);
  const [stage, setStage] = useState<Stage>("input");
  // 덱에서 여러 장 골라 온 원두들(#202)과 그중 이 화면에서 인쇄를 마친 것 — 한 장만 열었으면 비어 있다
  const [printQueue, setPrintQueue] = useState<string[]>([]);
  const [printedKeys, setPrintedKeys] = useState<ReadonlySet<string>>(new Set());
  // 덱에서 넘어온 원두 — 원두 목록이 도착해 열 때까지 빈 등록 화면 대신 기다리는 중임을 보인다
  const [deepLink, setDeepLink] = useState(opening.link);
  // 수정 중이던 원두의 초안 — 덱 링크가 그 원두를 연 직후 그 위에 덮는다
  const editDraft = useRef(opening.draft?.key ? opening.draft : null);
  // 덱 링크를 열지 못해(목록 실패) 주소를 새로고침 재시도용으로 남겨 둔 동안 — 주소 맞추기가 건드리지 않는다
  const linkHeld = useRef(false);
  /** 기다리던 원두(덱 링크·보관한 수정 초안)를 두고 다른 일을 시작했다 — 초안과 재시도용 주소를 놓는다 */
  function abandonPendingOpen() {
    if (editDraft.current) {
      editDraft.current = null;
      clearDraft();
    }
    if (linkHeld.current) {
      linkHeld.current = false;
      history.replaceState(history.state, "", location.pathname + location.hash);
    }
  }
  /**
   * 주소의 `?edit=KEY`를 화면에 맞춘다 — 수정 중(입력 화면)이면 남기고, 인쇄 화면·새 원두면 지운다(#193).
   * 새로고침해도 같은 원두의 수정 화면이 열리고, 재인쇄로 연 주소는 새로고침에 되살아나지 않는다.
   * 덱 링크를 여는 중이거나 재시도용으로 남겨 둔 주소는 건드리지 않는다. ref·주소만 읽는다(한 번만 거는 핸들러도 부른다).
   */
  function syncEditUrl(stageNow: Stage) {
    if (deepLinkRef.current || linkHeld.current) return;
    const { mode: m, confirmedKey: k } = openBean.current;
    const want = m === "edit" && stageNow === "input" ? k : null;
    const q = new URLSearchParams(location.search);
    if (q.get("edit") === want) return;
    if (want) q.set("edit", want);
    else q.delete("edit");
    const search = q.toString();
    history.replaceState(history.state, "", location.pathname + (search ? `?${search}` : "") + location.hash);
  }
  const deepLinkRef = useRef(deepLink);
  deepLinkRef.current = deepLink;
  const [listFailed, setListFailed] = useState(false);
  // 마지막으로 저장했거나 불러온 폼 — 지금 폼과 다르면 페이지를 떠날 때 붙잡는다
  // (되살린 새 원두 초안은 아직 저장한 적이 없다 — 빈 폼과 견줘야 떠날 때 붙잡는다)
  const savedFormRef = useRef(newDraft ? emptyForm() : form);
  /** 마지막으로 저장했거나 불러온 뒤 폼을 고쳤는지 */
  // 복원 뒤 화면의 값을 믿을 수 없다 — 다시 읽거나 저장·새로 열 때까지 인쇄를 막는다.
  // reread: 다시 읽지 못해 서버와 같은지 모른다 · missing: 다시 읽은 목록에 열어 둔 원두가 없다(지워졌을 수 있다)
  const [staleReason, setStaleReason] = useState<StaleReason>(null);
  const staleRef = useRef<StaleReason>(null);
  function setStale(v: boolean | StaleReason) {
    const r = v === true ? "reread" : v === false ? null : v;
    staleRef.current = r;
    setStaleReason(r);
  }
  const stale = staleReason !== null;
  /** 막은 이유에 맞는 안내 — 목록에 없는 원두에 "다시 읽지 못했다"고 하지 않는다 */
  const staleMsg = () =>
    staleRef.current === "missing" ? missingMsg(openBean.current.confirmedKey) : STALE_MSG;
  // 복원은 끝났지만 다시 읽기 응답이 아직 없다 — 화면은 복원 전 값이므로 응답이 올 때까지 인쇄·저장을 막는다.
  // stale과 달리 인쇄 화면에서 쫓아내지 않는다(곧 풀린다).
  const [syncing, setSyncingState] = useState(false);
  const syncingRef = useRef(false);
  function setSyncing(v: boolean) {
    syncingRef.current = v;
    setSyncingState(v);
  }
  const listVersion = useRef(beansVersion); // 마지막으로 다시 읽기를 시작한 계기
  const importingRef = useRef(importing);
  importingRef.current = importing;
  const beansVersionRef = useRef(beansVersion);
  beansVersionRef.current = beansVersion;
  /**
   * 열어 둔 원두가 복원 때문에 서버와 어긋났을 수 있는 구간인가 — 복원 요청이 도는 중(importing),
   * 복원은 끝났지만 다시 읽기를 아직 시작하지 않은 렌더 사이(listVersion), 다시 읽기 응답을 기다리는 중(syncing).
   * 셋 중 하나라도 걸리면 화면은 복원 전 값일 수 있다. 한 번만 거는 핸들러도 읽게 ref로 본다.
   */
  function restoreLocked(): boolean {
    if (openBean.current.mode !== "edit") return false;
    return syncingRef.current || importingRef.current || listVersion.current !== beansVersionRef.current;
  }
  // 진행 중인 저장 — 같은 저장을 두 번 보내지 않고, 응답 전에는 인쇄 화면에 들이지 않는다(서버 값이 아직 정해지지 않았다)
  const [saving, setSavingState] = useState(false);
  const savingRef = useRef(false);
  function setSaving(v: boolean) {
    savingRef.current = v;
    setSavingState(v);
  }
  // 복원 뒤 맞추기를 기다리는 중 — 누가 부른 다시 읽기든 **가장 새 응답**이 맞춘다. 저장 등이 부른 다시 읽기가
  // 복원의 다시 읽기를 밀어내도 맞추기가 빠지지 않게(밀린 응답은 아무것도 반영하지 않는다)
  const restoreSyncPending = useRef(false);
  const applyRestoreList = useRef<(list: BeanPublicRow[] | null) => void>(() => {});
  const openSeq = useRef(0); // 처음부터·다른 원두 열기마다 오른다 — 늦게 온 저장 응답이 지금 화면의 것인지 가린다
  const { ask, cancel: cancelConfirm, sheet: confirmSheet } = useConfirm();
  const askingRef = useRef(false); // 저장 전 확인 시트에 답을 기다리는 중
  function isDirty(): boolean {
    const saved = savedFormRef.current;
    return (Object.keys(saved) as FormKey[]).some((k) => formRef.current[k] !== saved[k]);
  }

  // 화면 이동을 히스토리에 쌓아 브라우저 뒤로가기가 "이전 단계"로 동작하게 한다 —
  // 주소는 그대로 둔다(직접 링크로 들어와도 유효한 단계가 아닐 수 있어 상태로만 관리).
  const goStage = useCallback((next: Stage) => {
    setStage(next);
    history.pushState({ bhStage: next }, "");
    window.scrollTo({ top: 0 });
  }, []);

  // 지금 열어 둔 원두 — 한 번만 거는 핸들러(뒤로가기)와 늦게 도착하는 응답(복원 뒤 다시 읽기)이 최신 값을 읽게
  const openBean = useRef({ mode, confirmedKey });
  openBean.current = { mode, confirmedKey };

  // biome-ignore lint/correctness/useExhaustiveDependencies: 한 번만 건다 — isDirty는 ref만 읽어 첫 렌더의 것으로 충분하다
  useEffect(() => {
    history.replaceState({ bhStage: "input" }, "");
    // 뒤로·앞으로가기는 브라우저가 그 기록 칸의 주소로 바꿔 놓는다 — 화면 상태가 그대로면(인쇄 진입을 막았거나
    // "처음부터" 뒤의 뒤로가기) 주소의 `?edit`가 화면과 어긋나 새로고침이 엉뚱한 원두를 연다. 처리한 뒤 맞춘다.
    const onPop = (e: PopStateEvent) => syncEditUrl(handlePop(e));
    /** @returns 처리 뒤의 화면 */
    const handlePop = (e: PopStateEvent): Stage => {
      const next = ((e.state as { bhStage?: Stage } | null)?.bhStage ?? "input") as Stage;
      // 뒤로·앞으로가기도 "라벨 인쇄" 버튼과 같은 규칙 — 저장하지 않은 수정은 인쇄 화면에 들이지 않는다.
      // 이 기록 칸을 입력으로 바꿔 두어 같은 탐색이 되풀이돼도 인쇄로 새지 않게 한다.
      // 새 원두를 쓰는 중이면(KEY 없음) 인쇄 화면은 원래 성립하지 않으니 말없이 입력에 머문다.
      const { mode: m, confirmedKey: key } = openBean.current;
      if (next === "print" && (m !== "edit" || !key)) {
        history.replaceState({ bhStage: "input" }, "");
        setStage("input");
        return "input";
      }
      if (next === "print" && restoreLocked()) {
        history.replaceState({ bhStage: "input" }, "");
        setStage("input");
        setStatus({ msg: SYNCING_MSG, cls: "error" });
        return "input";
      }
      if (next === "print" && savingRef.current) {
        history.replaceState({ bhStage: "input" }, "");
        setStage("input");
        return "input";
      }
      if (next === "print" && staleRef.current) {
        history.replaceState({ bhStage: "input" }, "");
        setStage("input");
        setStatus({ msg: staleMsg(), cls: "error" });
        return "input";
      }
      if (next === "print" && isDirty()) {
        history.replaceState({ bhStage: "input" }, "");
        setStage("input");
        setStatus({
          msg: "저장하지 않은 수정이 있어 인쇄 화면을 열지 않았습니다 — 수정 저장을 누르면 넘어갑니다.",
          cls: "error",
        });
        return "input";
      }
      if (next === "print") setStatus({ msg: "", cls: "" }); // 입력 화면의 말을 인쇄 화면에 끌고 가지 않는다(버튼과 같다)
      setStage(next);
      window.scrollTo({ top: 0 });
      return next;
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  // 인증 호출의 단일 통로 — 자식 카드(IntakeCard·DesignCard)에도 prop으로 내려가므로
  // 세션 만료 감지를 여기 한 곳에 둔다. 401은 "토큰이 더 이상 유효하지 않다"는 뜻만 가진다:
  // rate limit은 429, 네트워크 끊김은 api()가 status 0으로 돌려주므로 여기 걸리지 않는다.
  const call = useCallback(
    async <T = Record<string, unknown>>(path: string, opts: RequestInit = {}) => {
      const res = await api<T>(path, account.token, opts);
      if (res.status === 401) onSessionExpired();
      return res;
    },
    [account.token, onSessionExpired],
  );

  const setDesign = useCallback((updater: (d: LabelDesign) => LabelDesign) => {
    setDesignRaw((d) => {
      const next = updater(d);
      if (next !== d) saveDesign(next);
      return next;
    });
  }, []);

  // ── 라벨 미리보기 렌더 + QR 실디코드 검증 ──────────────────
  const currentKey =
    confirmedKey ?? `${account.usercode || "????"}${YY}-${String(previewSeq).padStart(3, "0")}`;

  /**
   * 로스터리는 **저장될 때 대문자로 올라간다**(@bnhd/schema normalizeRoastery, 서버가 진짜 기준).
   * 라벨 미리보기와 로고 R2 키가 그 값을 그대로 써야 미리 본 것과 저장된 것이 같다 —
   * 라벨 렌더러는 더 이상 스스로 대문자로 바꾸지 않으므로 여기서 안 올리면 미리보기만 원문이 된다.
   */
  const roasteryUpper = form.ROASTERY.trim().toUpperCase();

  const row = useMemo(
    () =>
      ({
        KEY: currentKey,
        ROASTERY: roasteryUpper,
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
        // 퇴역(#112) — 원두 폼에서 편집하지 않으므로 옛 원두에서 불러온 원문을 그대로 통과시킨다.
        PACKAGE_DATE: form.PACKAGE_DATE.trim(),
        NET_WEIGHT: form.NET_WEIGHT.trim(),
        AGTRON: form.AGTRON.trim(),
        TASTING_NOTE: form.TASTING_NOTE.trim(),
        MEMO: form.MEMO.trim(),
        SOURCE_URL: form.SOURCE_URL.trim(),
        FARM: form.FARM.trim(),
        DISTRICT: form.DISTRICT.trim(),
        PROCESS_DETAIL: form.PROCESS_DETAIL.trim(),
        PROJECT: form.PROJECT.trim(),
        // 줄바꿈이 곧 구성의 경계라 줄은 살리고, 줄마다 앞뒤 공백과 빈 줄만 걷는다(#77)
        BLEND_RATIO: form.BLEND_RATIO.split("\n")
          .map((l) => l.trim())
          .filter(Boolean)
          .join("\n"),
        DECAF: form.DECAF.trim(),
        INFUSED: form.INFUSED.trim(),
      }) satisfies Record<FormKey | "KEY", string>,
    [form, roasteryUpper, currentKey],
  );

  // 라벨 렌더 전용 행 — 원두 정보(row)에 인쇄 시점 소분 용량·소분일을 얹는다(DB 저장 대상 아님, #112)
  const labelRow = useMemo(
    () => ({
      ...row,
      NET_WEIGHT: withUnit(printWeight, "g"),
      PACKAGE_DATE: isoToDot(printPackDate),
    }),
    [row, printWeight, printPackDate],
  );
  const labelForm = useMemo<FormState>(
    () => ({ ...form, NET_WEIGHT: printWeight, PACKAGE_DATE: printPackDate }),
    [form, printWeight, printPackDate],
  );
  const effectiveDesign = useMemo(() => effectiveLabelDesign(design, devMode), [design, devMode]);
  const effectiveLogoDataUrl = devMode ? logo.dataUrl : null;
  const label = useMemo(
    () => buildLabelSVG(labelRow, effectiveDesign, effectiveLogoDataUrl),
    [labelRow, effectiveDesign, effectiveLogoDataUrl],
  );

  const updatePrintWeight = useCallback(
    (value: string) => {
      setPrintWeight(value);
      const nowHas = !!value.trim();
      setDesign((d) => {
        if (!nowHas) return { ...d, specFields: d.specFields.filter((k) => k !== "NET_WEIGHT") };
        if (!d.specFields.includes("NET_WEIGHT"))
          return { ...d, specFields: insertByPriority(d.specFields, "NET_WEIGHT") };
        return d;
      });
    },
    [setDesign],
  );

  // 인쇄용 QR 단독 — 라벨과 같은 내용(BASE_URL/KEY)·같은 도트 격자를 쓴다.
  const qr = useMemo(() => buildQrSVG(currentKey, qrDots), [currentKey, qrDots]);

  // 실제로 인쇄되는 산출물(QR)을 203dpi로 래스터화해 디코드까지 확인한다.
  // 라벨 SVG가 아니라 QR을 보므로 KEY·크기가 바뀔 때만 돌면 된다 — 타이핑마다 재검증하지 않는다.
  const verifySeqRef = useRef(0);
  useEffect(() => {
    setVerify({ text: "확인 중…", cls: "" });
    const mySeq = ++verifySeqRef.current;
    // 실제로 인쇄될 해상도(203dpi)로 래스터화해 디코드까지 해본다. 표시는 결과만 —
    // 사용자가 알아야 할 것은 "인쇄해도 읽히는가"이지 dpi나 디코더 이름이 아니다.
    verifyQr(qr.svg, qr.content, 203).then((v) => {
      if (mySeq !== verifySeqRef.current) return;
      setVerify(
        v.ok
          ? { text: "✓ 인쇄해도 스캔됩니다", cls: "ok" }
          : { text: "스캔이 어려울 수 있어요 — 크기를 키워보세요", cls: "bad" },
      );
    });
  }, [qr]);

  // ── 표시 토글 자동 체크: 값이 방금 채워지면 켜고, 비워지면 끈다 ──
  const updateField = useCallback(
    (key: FormKey, value: string) => {
      value = normalizeFieldValue(key, value);
      if (key === "ROAST_DATE") setRoastEstimated(false);
      // 사용자가 직접 손댄 순간 그 칸은 더 이상 "AI가 채운 미확인 값"이 아니다
      setAiFilled((prev) => {
        if (!prev.has(key)) return prev;
        const next = new Set(prev);
        next.delete(key);
        return next;
      });
      setForm((prev) => {
        const had = !!prev[key].trim();
        const nowHas = !!value.trim();
        if (had !== nowHas || !nowHas) {
          if ((SUB_KEYS as string[]).includes(key)) {
            setDesign((d) => {
              if (!nowHas) return { ...d, subFields: d.subFields.filter((k) => k !== key) };
              if (!had && !d.subFields.includes(key) && d.subFields.length < 3)
                return { ...d, subFields: [...d.subFields, key] };
              return d;
            });
          }
          if ((SPEC_KEYS as string[]).includes(key)) {
            setDesign((d) => {
              if (!nowHas) return { ...d, specFields: d.specFields.filter((k) => k !== key) };
              if (!had && !d.specFields.includes(key))
                return { ...d, specFields: insertByPriority(d.specFields, key) };
              return d;
            });
          }
        }
        return { ...prev, [key]: value };
      });
    },
    [setDesign],
  );

  /**
   * 여러 필드가 한번에 바뀌는 시점(편집 진입·초기화·사이즈 변경): 값이 없어진 선택만 정리.
   * 소분 용량(NET_WEIGHT)은 원두 폼이 아니라 인쇄 시점 입력이라(#112) 여기서 건드리지 않는다 —
   * updatePrintWeight가 따로 맞춘다. 폼으로 판단하면 기본 20g이 있어도 라벨에서 NET이 빠진다.
   */
  const pruneSelections = useCallback(
    (nextForm: FormState) => {
      setDesign((d) => ({
        ...d,
        subFields: d.subFields.filter((k) => !!(nextForm[k as FormKey] || "").trim()),
        specFields: d.specFields.filter(
          (k) => isPrintTimeField(k) || !!(nextForm[k as FormKey] || "").trim(),
        ),
      }));
    },
    [setDesign],
  );

  // ── 로고: 로스터리 입력값에 저장된 로고 자동 적용 ───────────
  useEffect(() => {
    setLogo((cur) => {
      if (cur.source === "manual") return cur;
      const saved = roasteryUpper ? logosMap[roasteryUpper] : undefined;
      if (saved) return cur.dataUrl === saved ? cur : { dataUrl: saved, source: "server" };
      if (cur.source === "server") return { dataUrl: null, source: null };
      return cur;
    });
  }, [roasteryUpper, logosMap]);

  /** 현재 로고를 로스터리 이름으로 서버에 저장 — DesignCard(업로드 직후)와 로스터리 blur(뒤늦은 이름 입력)가 공유 */
  async function saveLogoForRoastery(dataUrl: string) {
    if (!roasteryUpper) {
      setLogoStatus({
        msg: "로고를 불러왔습니다. 로스터리 이름을 입력하면 저장되어 다음부터 자동 적용됩니다.",
        cls: "ok",
      });
      return;
    }
    setLogoStatus({ msg: `${roasteryUpper} 로고 저장 중…`, cls: "loading" });
    const { body } = await call("/api/logos", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ roastery: roasteryUpper, data_url: dataUrl }),
    });
    if (body?.ok) {
      setLogosMap((m) => ({ ...m, [roasteryUpper]: dataUrl }));
      setLogo({ dataUrl, source: "server" });
      setLogoStatus({
        msg: `✓ ${roasteryUpper} 로고 저장됨 — 다음부터 이름만 입력해도 자동 적용됩니다.`,
        cls: "ok",
      });
    } else {
      setLogoStatus({ msg: body?.error || "로고 저장 실패", cls: "error" });
    }
  }

  /** 로고를 먼저 올리고 나중에 로스터리 이름을 입력한 경우 — 이름 입력을 마친(blur) 시점에 약속대로 저장 */
  function handleRoasteryBlur() {
    if (
      logo.source === "manual" &&
      logo.dataUrl &&
      roasteryUpper &&
      logosMap[roasteryUpper] !== logo.dataUrl
    ) {
      saveLogoForRoastery(logo.dataUrl);
    }
  }

  const refreshLogos = useCallback(async () => {
    const { body } = await call<{ logos: { roastery: string; data_url: string }[] }>("/api/logos");
    if (body?.ok && body.logos) {
      const map: Record<string, string> = {};
      for (const l of body.logos) map[l.roastery] = l.data_url;
      setLogosMap(map);
    }
  }, [call]);

  // ── 원두 목록 ───────────────────────────────────────────────
  // 다시 읽기는 저장·복원·처음 열기가 겹쳐 부른다 — 마지막 요청의 응답만 반영해 늦게 온 옛 목록이 새 목록을 덮지 않게.
  const listReq = useRef(0);
  /** 원두 목록을 다시 읽는다. 실패면 null, 더 새 요청에 밀렸으면 undefined(아무것도 반영하지 않았다) */
  const refreshList = useCallback(async (): Promise<BeanPublicRow[] | null | undefined> => {
    const seq = ++listReq.current;
    const { body } = await call<{ beans: BeanPublicRow[] }>("/api/beans");
    if (seq !== listReq.current) return undefined;
    const list = body?.ok && body.beans ? body.beans : null;
    if (!list) {
      setBeans(null);
      setListFailed(true);
    } else {
      setListFailed(false);
      setBeans(list);
      // 연속 인쇄 목록에서도 사라진 원두를 뺀다 — 남기면 "다음 원두"가 없는 원두에서 막힌다
      setPrintQueue((q) => keepInQueue(q, list));
      const re = new RegExp(`^${account.usercode}${YY}-(\\d{3})$`);
      let max = 0;
      for (const b of list) {
        const m = re.exec(b.KEY);
        if (m) max = Math.max(max, Number.parseInt(m[1] as string, 10));
      }
      setPreviewSeq(max + 1);
    }
    if (restoreSyncPending.current) {
      restoreSyncPending.current = false;
      applyRestoreList.current(list);
    }
    return list;
  }, [call, account.usercode]);

  // CSV 복원은 설정 서랍에서 어느 화면에서든 할 수 있다 — 지금 열어 둔 원두가 복원으로 바뀌었으면 폼도 따라가야
  // 옛 값이 인쇄되거나, 수정 저장이 방금 복원한 값을 덮어쓰지 않는다. 고치던 중이면 덮어쓰지 않고 알리기만 한다.
  // 복원이 일으킨 다시 읽기의 **응답**으로만 맞춘다 — 응답 전의 목록은 복원 전 값이다.
  const syncAfterRestore = (list: BeanPublicRow[]) => {
    // 지난번 다시 읽기 실패나 확인 중 안내로 남긴 말은 이번 성공으로 틀린 말이 된다 — 아래에서 할 말이 없어도 지운다
    const wasStale = staleRef.current;
    setStatus((cur) => (wasStale || cur.msg === SYNCING_MSG ? { msg: "", cls: "" } : cur));
    setStale(false);
    const { mode: m, confirmedKey: key } = openBean.current;
    if (m !== "edit" || !key) return;
    const row = list.find((b) => b.KEY === key);
    if (!row) {
      // 복원한 목록에 이 원두가 없다 — 다른 화면에서 지웠을 수 있다. 없는 KEY의 QR을 인쇄하지 않게 막고 입력으로 물린다.
      setStale("missing");
      setPrintQueue([]);
      history.replaceState({ bhStage: "input" }, "");
      setStage("input");
      setStatus({ msg: missingMsg(key), cls: "error" });
      return;
    }
    const { next } = rowToForm(row);
    const saved = savedFormRef.current;
    if ((Object.keys(next) as FormKey[]).every((k) => next[k] === saved[k])) return; // 이 원두는 복원으로 바뀌지 않았다
    const dirty = isDirty();
    // 기준은 언제나 서버에 저장된 값이다 — 고치던 칸을 복원 전 값으로 되돌려도 "수정 있음"으로 남는다
    savedFormRef.current = next;
    // 고치던 값이 마침 복원한 값과 같다면 덮어쓸 것이 없다 — 아래로 내려가 그대로 맞춘다
    if (dirty && isDirty()) {
      setStatus({
        msg: `복원으로 ${key} 의 저장된 값이 바뀌었습니다 — 지금 수정 저장하면 복원한 값을 덮어씁니다.`,
        cls: "error",
      });
      return;
    }
    setForm(next);
    setFormSeq((s) => s + 1);
    pruneSelections(next);
    setStatus({ msg: `복원한 값으로 ${key} 를 다시 불러왔습니다.`, cls: "ok" });
  };
  // 복원 뒤 다시 읽은 응답으로 열어 둔 원두를 맞추고 잠금을 푼다 — refreshList가 가장 새 응답에서 부른다
  applyRestoreList.current = (list) => {
    setSyncing(false);
    if (list) syncAfterRestore(list);
    else if (openBean.current.mode === "edit") {
      // 복원은 됐는데 다시 읽지 못했다 — 지금 화면은 복원 전 값일 수 있다. 인쇄 화면이었다면 입력으로 물린다.
      setStale(true);
      history.replaceState({ bhStage: "input" }, "");
      setStage("input");
      setStatus({ msg: STALE_MSG, cls: "error" });
    }
  };
  // biome-ignore lint/correctness/useExhaustiveDependencies: beansVersion이 바뀔 때만 돈다 (setSyncing은 ref·setter만 쓴다)
  useEffect(() => {
    const restored = listVersion.current !== beansVersion;
    listVersion.current = beansVersion;
    refreshLogos();
    // 맞출 것은 열어 둔(또는 덱 링크로 곧 열릴) 저장된 원두뿐이다 — 새 원두 입력 중에 걸어 두면, 다시 읽기
    // 응답 전에 등록한 새 원두에 복원 맞추기가 걸린다. 덱 링크는 이 렌더의 복원 전 목록으로 먼저 열릴 수 있다.
    if (restored && (openBean.current.mode === "edit" || deepLinkRef.current)) {
      restoreSyncPending.current = true;
      setSyncing(true);
    }
    // 연달은 복원·저장이 부른 다시 읽기에 밀리면 그쪽의 (더 새) 응답이 맞춘다
    refreshList();
  }, [refreshLogos, refreshList, beansVersion]);

  // 덱의 카드 메뉴로 넘어온 경우 — 목록이 도착하면 그 원두를 편집(`?edit`)이나 인쇄(`?print`) 화면으로 연다.
  // 목록이 있어야 값을 채울 수 있으므로 기다렸다가 한 번만 실행한다.
  // biome-ignore lint/correctness/useExhaustiveDependencies: 목록 도착·실패 시 1회만 실행 (loadBean*은 렌더마다 새로 만들어져 의존성에 넣으면 반복 실행된다)
  useEffect(() => {
    if (!deepLink || (!beans && !listFailed)) return;
    const { act, queue } = deepLink;
    // 여러 장 중 지워진 원두는 건너뛴다 — 전부 없을 때만 못 열었다고 한다
    const found = queue.filter((k) => beans?.some((b) => b.KEY === k));
    const key = found[0] ?? deepLink.key;
    const asked = found.length || queue.length < 2 ? key : queue.join(", ");
    setDeepLink(null);
    if (!beans) {
      // 주소와 보관한 초안은 그대로 둔다 — 일시적인 실패라면 새로고침이 곧 재시도다
      linkHeld.current = true;
      setAutofillStatus({
        msg: `원두를 불러오지 못해 ${asked} 를 열 수 없습니다. 새로고침해 보세요.`,
        cls: "error",
      });
      return;
    }
    // 주소를 정리해 새로고침·뒤로가기에서 같은 요청이 되살아나지 않게
    history.replaceState({ bhStage: "input" }, "", location.pathname);
    if (!beans.some((b) => b.KEY === key)) {
      abandonPendingOpen(); // 지워진 원두의 초안은 되살릴 곳이 없다
      setAutofillStatus({ msg: `${asked} 를 찾을 수 없습니다 — 이미 삭제됐을 수 있어요.`, cls: "error" });
    } else if (act === "edit") {
      const d = editDraft.current?.key === key ? editDraft.current : null;
      // 저장된 값은 방금 읽은 서버 값으로 두고 폼만 고치던 값으로 — 그래서 "수정 있음"으로 남아 인쇄가 막힌다
      loadBeanForEdit(key, d?.form);
      if (d) {
        setStatus({
          msg: `${key} 를 수정 중입니다 — 아까 고치던 값을 되살렸습니다. 수정 저장을 눌러 마무리하세요.`,
          cls: "ok",
        });
      }
    } else if (loadBean(key)) {
      // 기록을 쌓지 않는다 — 브라우저 뒤로가기가 등록 화면이 아니라 떠나온 덱으로 돌아가게
      history.replaceState({ bhStage: "print" }, "");
      setStage("print");
      if (found.length > 1) setPrintQueue(found);
      const gone = queue.filter((k) => !found.includes(k));
      if (gone.length) {
        setStatus({
          msg: `${gone.join(", ")} 는 찾을 수 없어 뺐습니다 — 이미 삭제됐을 수 있어요.`,
          cls: "error",
        });
      }
    }
  }, [beans, listFailed, deepLink]);

  // 수정 중인 원두는 주소(`?edit=KEY`)에 남긴다 — 새로고침해도 빈 등록이 아니라 같은 원두의 수정 화면으로
  // 돌아온다(#193). 인쇄 화면에서는 지운다 — 재인쇄로 연 주소가 새로고침에 되살아나지 않게(덱의 재인쇄 동선).
  // 열어 둔 원두나 화면이 바뀔 때만 주소를 건드린다 — 처음 렌더의 덱 링크 주소(실패하면 새로고침이 재시도라
  // 남겨 둔다)는 그대로 둔다.
  // biome-ignore lint/correctness/useExhaustiveDependencies: syncEditUrl은 ref·주소만 읽는다
  useEffect(() => {
    syncEditUrl(stage);
  }, [mode, confirmedKey, stage]);

  // 랩이 이 화면을 내리면(세션 만료로 로그인 화면, 관리 화면) 저장하지 않은 폼을 탭에 보관했다가 다시 열 때
  // 되살린다(#193). 다시 열었으면 보관본은 지운다 — 이미 폼으로 들어왔다.
  // biome-ignore lint/correctness/useExhaustiveDependencies: 마운트·언마운트에만 돈다 — ref만 읽는다
  useEffect(() => {
    // 수정 중이던 원두의 초안은 그 원두를 다시 열어 덮을 때까지 남긴다 — 목록을 못 읽어 "새로고침해 보세요"가
    // 뜬 뒤 새로고침해도 초안이 살아 있게(abandonPendingOpen이 덮거나 버릴 때 지운다)
    if (!editDraft.current) clearDraft();
    return () => {
      // 초안을 덮기 전에(목록 도착 전) 또 내려가면 그 초안을 그대로 다시 맡긴다
      if (editDraft.current) return saveDraft(editDraft.current);
      // 인테이크(링크 가져오기·붙여넣기)를 마치기 전이면 폼은 아직 비어 있다 — 링크를 가져온 뒤 인식이 401·0건으로
      // 끝난 채 내려가도 SOURCE_URL만 든 초안을 남기지 않는다. 남기면 다시 열 때 인테이크를 건너뛰고 빈 폼이 뜬다.
      if (!startedRef.current) return;
      if (!isDirty()) return;
      const { mode: m, confirmedKey: key } = openBean.current;
      saveDraft({
        usercode: account.usercode,
        key: m === "edit" ? key : null,
        form: formRef.current,
        roastEstimated: roastEstimatedRef.current,
      });
    };
  }, []);

  // 덱은 다른 페이지라 넘어가면 쓰던 폼이 사라진다 — 저장하지 않은 입력이 있을 때만 브라우저가 묻게 한다.
  // biome-ignore lint/correctness/useExhaustiveDependencies: isDirty는 ref만 읽는다 — 한 번만 건다
  useEffect(() => {
    const onLeave = (e: BeforeUnloadEvent) => {
      // 인테이크 중이면 보관할 폼이 없다 — 링크만 채워진 상태로 경고하지 않는다(언마운트 보관과 같은 기준)
      if (startedRef.current && isDirty()) e.preventDefault();
    };
    window.addEventListener("beforeunload", onLeave);
    return () => window.removeEventListener("beforeunload", onLeave);
  }, []);

  // ── 저장 / 초기화 / 편집 / 삭제 ─────────────────────────────
  async function save() {
    if (savingRef.current) return; // 이미 보낸 저장의 응답을 기다리는 중이다 — 검사·확인 창도 다시 띄우지 않는다
    if (askingRef.current) return; // 확인 시트에 답을 기다리는 중이다 — 연타로 시트를 다시 열지 않는다
    const missing: string[] = [];
    let firstMissing: FormKey | null = null;
    const need = (filled: string, key: FormKey, label: string) => {
      if (filled) return;
      missing.push(label);
      firstMissing ??= key;
    };
    need(row.ROASTERY, "ROASTERY", "로스터리");
    need(row.ORIGIN, "ORIGIN", "국가(산지)");
    need(row.VARIETY, "VARIETY", "품종");
    need(row.PROCESS, "PROCESS", "가공방식");
    need(row.ROAST_DATE, "ROAST_DATE", "로스팅일");
    if (missing.length) {
      setStatus({ msg: `필수 항목을 입력하세요: ${missing.join(", ")}`, cls: "error" });
      // 문구만 띄우면 그 칸을 사용자가 직접 찾아야 한다 — 첫 미충족 칸이 있는 스텝으로 데려간다.
      // seq는 같은 칸으로 두 번 막혀도 다시 반응하게 하는 일련번호다.
      if (firstMissing) setFocusField({ key: firstMissing, seq: focusSeq.current++ });
      return;
    }
    // 실수로 두 번 등록하는 것만 잡는다. 예전에는 로스터리·산지·로스팅일 셋으로 봤는데, 한
    // 로스터리가 같은 날 콜롬비아를 여러 종 볶는 것은 흔한 일이라 **전혀 다른 원두가 계속 걸렸다**.
    // 그래서 원두를 가르는 필드가 하나라도 다르면 다른 원두로 본다 — 같은 봉지를 두 번 등록하는
    // 경우는 같은 출처에서 같은 값이 채워지므로 전부 일치해 여전히 걸린다.
    // (출처 URL이 같은 경우는 인테이크가 가져오기 전에 먼저 걸러 낸다 — findByUrl)
    // 복원이 도는 중이면 중복 확인 창을 띄우기 전에 알린다 — 창이 떠 있는 동안에는 복원이 끝나지 않아 "확인"이
    // 늘 거절된다(수정 저장은 아래 restoreLocked가 창보다 먼저 막는다)
    if (mode === "new" && writeGate.blocked("save", account.usercode)) {
      setStatus({ msg: RESTORING_MSG, cls: "error" });
      return;
    }
    // 확인 시트는 confirm()과 달리 JS를 멈추지 않는다 — 답을 기다리는 동안에도 응답이 도착하고 화면이 바뀔 수
    // 있다. 그래서 묻는 동안엔 다시 들어오지 않고, 답을 받으면 그사이 바뀐 것이 없는지 다시 본다.
    // 다른 원두로 넘어갔다면(openSeq) 그 답으로는 아무것도 하지 않는다 — 취소 문구도 새 화면에 찍지 않는다.
    const askedSeq = openSeq.current;
    const askSave = async (o: Parameters<typeof ask>[0]) => {
      askingRef.current = true;
      try {
        return await ask(o);
      } finally {
        askingRef.current = false;
      }
    };
    // 수정 저장을 지금 보내면 안 되는 이유 — 묻기 전에도, 답을 받은 뒤에도 같은 기준으로 본다
    const editBlocked = (): string | null => {
      if (mode !== "edit") return null;
      // 복원한 값이 아직 화면에 오지 않았다 — 지금 저장하면 복원 전 폼으로 방금 복원한 값을 덮어쓴다
      if (restoreLocked()) return SYNCING_MSG;
      // 목록에 없는 원두는 저장할 곳이 없다 — 지워진 KEY로 보내지 않는다
      if (staleRef.current === "missing") return staleMsg();
      return null;
    };
    if (mode === "new") {
      const dup = findDuplicate(beans || [], row);
      if (dup) {
        const ok = await askSave({
          title: "이미 같은 원두가 등록돼 있습니다",
          body:
            `${dup.KEY} 와 산지·지역·농장·생산자·랏·품종·가공방식·로스팅일 등이 모두 같습니다.\n` +
            "같은 원두는 기존 KEY의 라벨을 다시 뽑으세요.",
          confirmLabel: "그래도 새로 등록",
          cancelLabel: "등록 취소",
        });
        if (openSeq.current !== askedSeq) return;
        if (!ok) {
          setStatus({
            msg: `등록을 취소했습니다 — 기존 ${dup.KEY}는 덱의 카드 메뉴에서 다시 인쇄할 수 있습니다.`,
            cls: "",
          });
          return;
        }
      }
    }
    const blocked = editBlocked();
    if (blocked) {
      setStatus({ msg: blocked, cls: "error" });
      return;
    }
    // 복원 뒤 다시 읽지 못했다면 이 폼은 복원 전 값일 수 있다 — 저장은 방금 복원한 서버 값을 덮어쓴다
    if (mode === "edit" && staleRef.current) {
      const ok = await askSave({
        title: "복원한 값을 덮어쓸까요?",
        body:
          "복원 뒤 원두를 다시 읽지 못해, 이 화면이 복원 전 값일 수 있습니다.\n" +
          "지금 저장하면 방금 복원한 값을 이 화면의 값으로 덮어씁니다.",
        confirmLabel: "덮어쓰고 저장",
        danger: true,
      });
      if (openSeq.current !== askedSeq) return;
      if (!ok) {
        // 묻는 동안 다시 읽기가 상태를 바꿨다면(목록에 없음·다시 읽음) 그쪽이 띄운 문구를 덮지 않는다
        if (staleRef.current === "reread") setStatus({ msg: STALE_MSG, cls: "error" });
        return;
      }
      const after = editBlocked();
      if (after) {
        setStatus({ msg: after, cls: "error" });
        return;
      }
    }
    // 묻는 동안 폼이 바뀌었다(복원 맞추기 등) — 물어본 값이 아니니 보내지 않는다
    if (formRef.current !== form) {
      setStatus({ msg: "확인하는 동안 화면의 값이 바뀌었습니다 — 다시 눌러 주세요.", cls: "error" });
      return;
    }
    const payload: Record<string, string> = { ...row, YEAR: YY };
    delete payload.KEY;
    const wasEdit = mode === "edit";
    const sent = form; // 보낸 값 — 응답을 기다리는 동안 고친 칸은 저장되지 않았다
    const seq = openSeq.current;
    // 저장과 복원은 서로 배제한다 — 서버에서 겹치면 어느 쪽이 나중에 썼는지 몰라 화면을 서버 값에 맞출 수 없다
    const usercode = account.usercode;
    if (!writeGate.tryBegin("save", usercode)) {
      setStatus({ msg: RESTORING_MSG, cls: "error" });
      return;
    }
    setStatus({ msg: wasEdit ? "수정 저장 중…" : "등록 중…", cls: "ok" });
    setSaving(true);
    const { body } = await (wasEdit
      ? call<{ key: string }>(`/api/bean/${confirmedKey}`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        })
      : call<{ key: string }>("/api/beans", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        })
    ).finally(() => {
      setSaving(false);
      writeGate.end("save", usercode);
    });
    if (body?.ok && body.key) {
      const done = wasEdit ? `수정 저장 완료 — ${body.key}` : `등록 완료 — KEY ${body.key} 확정`;
      // 기다리는 동안 처음부터 시작했거나 다른 원두를 열었다 — 그 화면을 이 응답으로 바꾸지 않는다
      if (openSeq.current !== seq) {
        refreshList();
        setStatus({ msg: `앞서 보낸 저장이 끝났습니다 — ${body.key}`, cls: "ok" });
        return;
      }
      setMode("edit");
      setConfirmedKey(body.key);
      setRoastEstimated(false); // 저장한 날짜는 이제 이 원두의 값이다
      savedFormRef.current = sent;
      // 방금 저장한 값이 서버의 값이다 — 앞선 복원 맞추기를 여기에 걸지 않는다(대기와 잠금은 늘 짝으로 푼다)
      setSyncing(false);
      restoreSyncPending.current = false;
      refreshList();
      setStale(false); // 방금 저장한 값이 서버의 값이다
      // 기다리는 동안 고친 칸이 있으면 그 값은 서버에 없다 — 인쇄 화면으로 넘기지 않고 다시 저장하게 둔다
      if (isDirty()) {
        setStatus({ msg: `${done} — 저장하는 동안 고친 내용은 아직 저장되지 않았습니다.`, cls: "error" });
        return;
      }
      setStatus({ msg: done, cls: "ok" });
      goStage("print"); // 등록 다음에 할 일은 인쇄다 — 바로 그 화면으로 넘긴다
    } else if (openSeq.current !== seq) {
      setStatus({ msg: `앞서 보낸 저장이 실패했습니다 — ${body?.error || "저장 실패"}`, cls: "error" });
    } else {
      setStatus({ msg: body?.error || "저장 실패", cls: "error" });
    }
  }

  function startNew() {
    abandonPendingOpen();
    openSeq.current++;
    cancelConfirm(); // 앞 원두에 대해 묻던 시트를 닫는다 — 그 답은 openSeq가 버린다
    const next = emptyForm();
    setForm(next);
    savedFormRef.current = next;
    setStale(false);
    setSyncing(false); // 복원 확인 잠금은 지금 닫는 원두의 것이다 — 새 원두의 인쇄·저장까지 막지 않는다
    restoreSyncPending.current = false; // 닫는 원두의 맞추기도 버린다 — 새 원두에 복원 맞추기를 걸지 않게
    setAutofillText("");
    setAutofillStatus({ msg: "", cls: "" });
    setLogo({ dataUrl: null, source: null });
    setLogoStatus({ msg: "", cls: "" });
    setMode("new");
    setConfirmedKey(null);
    setPrintQueue([]);
    setPrintedKeys(new Set());
    setStatus({ msg: "", cls: "" });
    setAiFilled(new Set());
    setRoastEstimated(true);
    setQuotaNotice(null);
    setAiServiceDown(false);
    updatePrintWeight(DEFAULT_PRINT_WEIGHT);
    setPrintPackDate(isoOffset(0));
    setStarted(false); // 인테이크(링크 붙여넣기)부터 다시
    setFormSeq((s) => s + 1); // 검증 스텝의 완료·건너뜀 상태 초기화
    pruneSelections(next);
    refreshList();
    goStage("input");
  }

  /** 저장된 원두를 폼에 들인다(수정·인쇄 공통). 성공하면 표기가 바뀌었는지를 돌려준다. */
  /** 저장된 원두 행을 폼 값으로 — 폼으로 들어오는 모든 길(편집·재인쇄·복원 뒤 다시 읽기)이 이 규칙을 지난다 */
  function rowToForm(b: BeanPublicRow): { next: FormState; retyped: boolean } {
    const g = (k: string) => String(b[k] || "");
    // 저장된 노트에 한글 표기가 섞여 있을 수 있다 — 자동 채우기가 "파인애플"을 넣던 시절에 등록된
    // 원두다. 폼으로 들어오는 모든 길이 같은 규칙을 지나게 한다(fillParsed와 같은 이유).
    // 여기서는 아무것도 저장하지 않는다. 바뀐 표기는 노트 칩으로 눈에 보이고, 반영은 저장할 때다.
    const notes = canonicalizeNotes(g("TASTING_NOTE"));
    // 공백·중복만 다듬은 형태와 견줘, 표기가 실제로 바뀐 경우에만 알린다
    const retyped = notes !== serializeNotes(parseNotes(g("TASTING_NOTE")));
    const next: FormState = {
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
      // 퇴역(#112) — 수정 저장 시 기존 값이 지워지지 않도록 원문 그대로 통과시킨다.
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
      DECAF: g("DECAF"),
      INFUSED: g("INFUSED"),
    };
    return { next, retyped };
  }
  /**
   * @param draftForm 보관해 둔 고치던 값 — 주면 저장된 값(next)은 기준으로만 두고 폼은 이것으로 연다.
   *   라벨 항목 정리(pruneSelections)도 이 값으로 한 번만 한다 — 서버 값으로 먼저 정리하면 고치며 새로 채운 칸의
   *   선택이 지워지고 되살아나지 않는다.
   */
  function loadBean(key: string, draftForm?: FormState): { retyped: boolean } | null {
    const b = beans?.find((x) => x.KEY === key);
    if (!b) return null;
    abandonPendingOpen(); // 기다리던 초안은 여기서 쓰였거나(draftForm) 다른 원두로 옮겨 가 버려진다
    const g = (k: string) => String(b[k] || "");
    const { next, retyped } = rowToForm(b);
    const shown = draftForm ?? next;
    openSeq.current++;
    cancelConfirm();
    setForm(shown);
    savedFormRef.current = next;
    setStale(false);
    setLogo((cur) => (cur.source === "manual" ? { dataUrl: null, source: null } : cur)); // 저장된 로고 우선
    setMode("edit");
    setConfirmedKey(key);
    setAiFilled(new Set()); // 저장된 값이므로 "AI가 채운 미확인 값"이 아니다
    setRoastEstimated(false);
    // 옛 원두에 남은 용량은 재인쇄 칸의 초깃값으로만 쓴다(바꿔 뽑을 수 있다). 소분일은 지금 나눠 담는
    // 날이므로 옛 값을 끌어오지 않고 오늘로 둔다. 둘 다 DB에는 다시 쓰지 않는다(#112).
    updatePrintWeight(g("NET_WEIGHT").replace(/\s*g$/i, "") || DEFAULT_PRINT_WEIGHT);
    setPrintPackDate(isoOffset(0));
    setStarted(true); // 이미 값이 다 있으니 인테이크는 건너뛴다
    setFormSeq((s) => s + 1); // 전 스텝을 완료 상태로 다시 구성
    pruneSelections(shown);
    return { retyped };
  }

  /** 연속 인쇄 — 화면을 떠나지 않고 다른 원두로 바꾼다. 기록을 쌓지 않아 뒤로가기는 여전히 덱으로 간다 */
  function openQueued(key: string) {
    if (restoreLocked() || savingRef.current) return;
    if (!loadBean(key)) {
      setStatus({ msg: missingMsg(key), cls: "error" });
      return;
    }
    setStatus({ msg: "", cls: "" });
    // "다음 원두" 버튼은 화면 아래에 있다 — 바뀐 원두의 KEY와 미리보기부터 보이게 올린다
    window.scrollTo({ top: 0 });
  }

  function loadBeanForEdit(key: string, draftForm?: FormState) {
    const r = loadBean(key, draftForm);
    if (!r) return;
    setStatus({
      msg: `${key} 를 수정 중입니다.${r.retyped ? " 플레이버 노트 표기를 영문으로 맞췄습니다 — 저장하면 반영됩니다." : ""}`,
      cls: "ok",
    });
    // 기록을 쌓지 않는다 — 덱에서 넘어온 요청이라 지금 기록이 이미 입력 칸이고, 뒤로가기 한 번에 덱으로 돌아가야 한다
    setStage("input");
    window.scrollTo({ top: 0 });
  }

  // ── 자동 채우기 ─────────────────────────────────────────────
  //
  // ⚠️ 다음 폼을 **setForm 바깥에서 순수하게** 계산한다. 예전엔 updater 안에서 filled 배열을 채우고
  // 곧바로 filled.length로 성공을 판정했는데, React는 대기 중인 업데이트가 없을 때만 updater를 즉시
  // 실행한다(eager state). 그래서 직전에 다른 상태 변경이 있었으면 updater가 미뤄져 filled가 빈 채로
  // 읽혔고, 인식에 성공하고도 "이미 다 입력돼 있습니다"가 뜨며 다음 단계로 넘어가지 않았다.
  // 되다 안 되다 하는 증상의 정체가 이것이었다.
  function fillParsed(parsed: Record<string, string>, sourceLabel: string, overwrite: boolean): boolean {
    abandonPendingOpen(); // 덱 링크를 못 연 채로 새 원두를 채우기 시작했다 — 옛 초안이 이 입력을 덮지 않게
    // 실패했을 때 "왜 실패했는지"를 정확히 말하려면 두 경우를 갈라야 한다:
    // 아무것도 못 알아본 것과, 알아봤지만 이미 다 채워져 있는 것은 사용자가 할 일이 다르다.
    // (아래에서 버릴 달력에 없는 로스팅일은 알아본 것으로 세지 않는다)
    const recognized = Object.entries(parsed).filter(
      ([f, v]) =>
        f in emptyForm() && !RETIRED_FIELDS.has(f) && !!v && (f !== "ROAST_DATE" || !!toCalendarIso(v)),
    ).length;
    const filled: string[] = [];
    const filledKeys = new Set<FormKey>();
    let memoOverflow: string | null = null;

    const prev = formRef.current;
    const next = { ...prev };
    for (const [field, v] of Object.entries(parsed)) {
      if (!(field in next) || RETIRED_FIELDS.has(field) || !v) continue;
      const key = field as FormKey;
      // 로스팅일 기본값은 채운 값이 아니다 — 규칙 기반(덮어쓰지 않음)이 찾은 날짜도 그 자리에 들어가야 한다
      const estimate = key === "ROAST_DATE" && roastEstimatedRef.current;
      if (!overwrite && next[key].trim() && !estimate) continue;
      if (SHORT_FIELDS.includes(field) && isParagraphLike(v)) {
        if (!memoOverflow) memoOverflow = v;
        continue;
      }
      // 파서는 단위 없는 값을 주므로 원문 그대로 폼에 (ALTITUDE 포함)
      // 노트는 영문 표기로 되돌린 뒤 담는다 — AI가 "파인애플"을 주는 일이 있었고, 그대로 저장되면
      // 라벨에 한글이 찍히고 같은 향미가 카드마다 달라진다. 어휘 밖의 말은 그대로 둔다.
      // 로스팅일은 저장 형식(yy.mm.dd)으로 오고 폼은 ISO를 쓴다 — 달력에 있는 날짜가 아니면 채우지 않는다
      const roastIso = key === "ROAST_DATE" ? toCalendarIso(v) : "";
      if (key === "ROAST_DATE" && !roastIso) continue;
      next[key] = normalizeFieldValue(
        key,
        field === "TASTING_NOTE"
          ? capitalizeNoteSegments(canonicalizeNotes(v))
          : field === "AGTRON"
            ? canonicalRoast(v)
            : key === "ROAST_DATE"
              ? roastIso
              : v,
      );
      filled.push(FIELD_LABELS_KO[field] || field);
      filledKeys.add(key);
    }
    if (memoOverflow && (overwrite || !next.MEMO.trim())) {
      next.MEMO = memoOverflow;
      filledKeys.add("MEMO");
      if (!filled.includes(FIELD_LABELS_KO.MEMO as string)) filled.push(FIELD_LABELS_KO.MEMO || "MEMO");
    }

    formRef.current = next; // 렌더 전에 연속 호출돼도 최신 값을 보게
    setForm(next);
    pruneSelectionsAndAutoCheck(prev, next);

    if (filled.length) {
      setAiFilled(filledKeys);
      // 규칙 기반 호출만 sourceLabel이 비어 있다(아래 recognizeText의 마지막 단계)
      setFillSource(sourceLabel ? "ai" : "rule");
      if (filledKeys.has("ROAST_DATE")) setRoastEstimated(false);
      setAutofillStatus({
        msg: `${sourceLabel.trim() || "규칙"} 채움: ${filled.join(", ")} — 아래에서 순서대로 확인하세요.`,
        cls: "ok",
      });
      return true;
    }

    setAutofillStatus({
      msg:
        recognized === 0
          ? "원두 정보를 찾지 못했습니다. 정보가 적힌 부분만 붙여넣어 보세요."
          : "새로 채울 항목이 없습니다 — 기존 값은 그대로 뒀습니다.",
      cls: "error",
    });
    return false;
  }

  /** 자동 채우기로 여러 필드가 한번에 변한 경우의 토글 갱신 — 새로 채워진 필드는 자동 체크 */
  function pruneSelectionsAndAutoCheck(prev: FormState, next: FormState) {
    setDesign((d) => {
      let subFields = d.subFields.filter((k) => !!(next[k as FormKey] || "").trim());
      let specFields = d.specFields.filter((k) => isPrintTimeField(k) || !!(next[k as FormKey] || "").trim());
      for (const key of SUB_KEYS) {
        if (!prev[key].trim() && next[key].trim() && !subFields.includes(key) && subFields.length < 3)
          subFields = [...subFields, key];
      }
      for (const key of SPEC_KEYS) {
        if (!prev[key].trim() && next[key].trim() && !specFields.includes(key))
          specFields = insertByPriority(specFields, key);
      }
      return { ...d, subFields, specFields };
    });
  }

  async function runAiRecognition(input: AiInput) {
    const apiKey = (localStorage.getItem("bh_gemini_key") || "").trim();
    setAutofillStatus({ msg: "AI 인식 중…", cls: "" });
    try {
      const parsed = await geminiExtract(apiKey, input);
      return fillParsed(parsed, "AI ", true);
    } catch (e) {
      setAutofillStatus({
        msg: `AI 인식 실패 — ${(e as Error).message}. 키를 확인하거나 잠시 후 다시 시도하세요.`,
        cls: "error",
      });
      return false;
    }
  }

  /**
   * 서비스 키 대행(POST /api/extract) — 응답을 받아 채웠으면 그 결과(boolean), 못 받았으면 상태 코드와 문구.
   * 못 받았을 때 다음 단계는 입력 종류마다 다르다: 텍스트는 규칙 기반으로, 사진은 내려갈 곳이 없다.
   */
  async function recognizeViaService(input: AiInput): Promise<boolean | { status: number; error?: string }> {
    setAutofillStatus({ msg: "AI 인식 중…", cls: "" });
    const { status, body } = await call<{
      fields: Record<string, string>;
      remaining: number;
      scope?: AiQuotaScope;
    }>("/api/extract", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(typeof input === "string" ? { text: input } : input),
    });
    // 세션 만료 — 화면이 곧 로그인으로 바뀐다. 규칙 기반으로 내려가 폼을 채우면 그 부실한 값이 초안으로 보관된다
    if (status === 401) return false;
    if (body?.ok && body.fields) {
      if (typeof body.remaining === "number") onAiRemaining(body.remaining);
      const ok = fillParsed(body.fields, "AI ", true);
      // 얼마 안 남은 순간에만 한 번씩 미리 알린다 — 쓸 때마다 띄우면 소음이고, 말이 없으면 갑자기 막힌다
      if (ok && QUOTA_NOTICE_AT.includes(body.remaining)) setQuotaNotice({ left: body.remaining });
      return ok;
    }
    // 소진 판정은 상태 코드로 한다: 서버가 429를 내는 경우는 이것뿐이고, 문구(AI_QUOTA_ERROR)는
    // 사용자에게 보이는 말이라 다듬는 순간 조건이 빗나가도 테스트는 전부 통과한다.
    // fallback 플래그로는 못 가른다 — 키 미설정(503)·호출 실패(502)도 같은 플래그를 준다.
    if (status === 429) {
      setQuotaNotice({ out: body?.scope ?? "day" });
      onAiRemaining(0);
    }
    // 키 미설정(503)·상위 호출 실패(502)는 우리 쪽 사정이다. 조용히 내려가면 사용자는 "AI가 원래
    // 이 정도"라고 오해하고, 우리는 기능이 죽은 줄도 모른다 — 서버 로그와 짝이 되는 화면 신호다.
    if (status === 502 || status === 503) setAiServiceDown(true);
    return { status, error: body?.error };
  }

  /** 지난 인식의 한도·장애 안내를 지운다 — 새 인식(본인 키 포함)의 결과와 섞이지 않게 */
  function clearAiNotices() {
    setQuotaNotice(null);
    setAiServiceDown(false);
  }

  /**
   * 인식 사다리 — 좋은 것부터 시도하고, 안 되면 조용히 한 단계씩 내려간다.
   *   ① 본인 키    → 브라우저에서 Google 직접 (무제한, 서비스 할당량 무관) — 화면에서는 권하지 않는다(SettingsMenu)
   *   ② 서비스 키  → POST /api/extract (계정별·전역 하루 한도)
   *   ③ 규칙 기반  → parseBeanText (항상 동작, 네트워크 없음)
   * 어느 단계에서 멈추든 사용자는 "채워졌다/못 채웠다"만 보면 되므로 실패는 다음 단계로 흘린다.
   */
  async function recognizeText(raw: string): Promise<boolean> {
    // 지난 실패 표시는 **사다리에 들어서는 이 한 곳에서** 지운다. 아래 서비스 키 분기에서만
    // 지우면 자체 키를 등록해 ①로 갈아탄 뒤에는 성공해도 배너가 영영 남는다 — 실제로 그랬다.
    clearAiNotices();
    if ((localStorage.getItem("bh_gemini_key") || "").trim()) return runAiRecognition(raw);
    const res = await recognizeViaService(raw);
    if (typeof res === "boolean") return res;
    // 한도 소진·키 미설정·호출 실패 — 규칙 기반으로 내려간다 (fallback 플래그는 서버가 준다).
    return fillParsed(parseBeanText(raw), "", false);
  }

  /**
   * 사진 인식(#1) — 사다리는 텍스트와 같되 ③이 없다. 사진은 AI만 읽을 수 있으므로, 대행이 막히면
   * 왜 못 읽었는지와 다른 길(내용 붙여넣기)을 말하고 멈춘다.
   */
  async function recognizeImage(image: AiImage): Promise<boolean> {
    clearAiNotices();
    if ((localStorage.getItem("bh_gemini_key") || "").trim()) return runAiRecognition({ image });
    const res = await recognizeViaService({ image });
    if (typeof res === "boolean") return res;
    // 대행 장애 배너는 "간단한 규칙으로 채웠습니다"라고 말한다 — 사진은 규칙으로 채우지 않았으므로 끄고,
    // 장애 사실은 아래 상태 줄이 대신 말한다.
    setAiServiceDown(false);
    const msg =
      res.status === 429
        ? "사진은 AI만 읽을 수 있어요 — 내용을 글로 붙여넣으면 바로 내려 드릴게요."
        : res.status === 413 || res.status === 415
          ? `${res.error || "이 사진은 보낼 수 없습니다."} 다른 사진으로 해 보세요.`
          : res.status === 502 || res.status === 503
            ? "AI 인식이 지금 응답하지 않아 사진을 읽지 못했습니다 — 잠시 후 다시 시도하거나 내용을 붙여넣어 주세요."
            : "사진을 읽지 못했습니다 — 잠시 후 다시 시도하거나 내용을 붙여넣어 주세요.";
    setAutofillStatus({ msg, cls: "error" });
    return false;
  }

  /**
   * 같은 상품 페이지로 이미 등록한 원두 찾기 — 인테이크가 **가져오기 전에** 부른다.
   * 목록은 이미 메모리에 있으므로 추가 요청이 없고, 걸리면 페이지 fetch와 AI 호출을 통째로 아낀다
   * (등록 시점의 로스터리·산지·로스팅일 중복 확인은 그대로 남아 두 번째 그물이 된다).
   */
  const findByUrl = useCallback(
    (url: string): string | null => {
      const norm = (s: string) =>
        s
          .trim()
          .replace(/[?#].*$/, "")
          .replace(/\/+$/, "")
          .toLowerCase();
      const target = norm(url);
      if (!target) return null;
      return (beans || []).find((b) => norm(String(b.SOURCE_URL || "")) === target)?.KEY ?? null;
    },
    [beans],
  );

  // 로고를 가진 로스터리를 앞에(★), 나머지는 등록 이력에서 — 검증 스텝의 추천 칩이 쓴다
  const withLogo = useMemo(() => new Set(Object.keys(logosMap)), [logosMap]);
  // 내가 전에 쓴 노트 — 로스터리 추천과 같은 방식으로 등록된 원두에서 파생한다(새 저장소를 두지
  // 않으므로 오타가 남에게 번지지 않고, 원두를 지우면 노트도 함께 사라진다).
  const myNotes = useMemo(() => collectMyNotes(beans), [beans]);

  const roasteryOptions = useMemo(() => {
    const fromBeans = (beans || []).map((b) => (b.ROASTERY || "").trim().toUpperCase()).filter(Boolean);
    const sorted = [...new Set([...withLogo, ...fromBeans])].sort();
    return [...sorted.filter((n) => withLogo.has(n)), ...sorted.filter((n) => !withLogo.has(n))];
  }, [beans, withLogo]);

  // KEY가 없으면 인쇄 화면은 성립하지 않는다 (뒤로가기로 흘러들어온 경우 입력으로 되돌린다)
  const view: Stage = stage === "print" && !confirmedKey ? "input" : stage;
  const editDirty = mode === "edit" && isDirty();
  // 복원 요청 중·다시 읽기 전·응답 대기 중 — restoreLocked와 같은 구간을 렌더에서 본다
  const restoreBusy = mode === "edit" && (syncing || importing || listVersion.current !== beansVersion);
  const printBlocked = editDirty || saving || (mode === "edit" && stale) || restoreBusy;

  if (deepLink) {
    return (
      <div className="flow" id="app-view">
        <div className="card">
          <p className="hint">{deepLink.key} 를 여는 중…</p>
        </div>
      </div>
    );
  }

  // 한 화면에 한 맥락 (DESIGN.md §7): 입력 → 인쇄.
  return (
    <div className="flow" id="app-view">
      {quotaNotice && <QuotaModal notice={quotaNotice} onClose={() => setQuotaNotice(null)} />}
      {view === "input" && (
        <>
          <IntakeCard
            autofillText={autofillText}
            setAutofillText={setAutofillText}
            status={autofillStatus}
            setStatus={setAutofillStatus}
            call={call}
            recognizeText={recognizeText}
            recognizeImage={recognizeImage}
            sourceUrl={form.SOURCE_URL}
            setSourceUrl={(v) => updateField("SOURCE_URL", v)}
            findByUrl={findByUrl}
            started={started}
            onStart={() => {
              abandonPendingOpen();
              setStarted(true);
            }}
            // "다시 가져오기"는 새 출처로 처음부터 채운다는 뜻 — 플래그만 되돌리고 폼을 남기면
            // 다음 채우기가 "이미 다 입력돼 있습니다"에 걸려 멈춘다 (실제로 겪은 버그).
            onReopen={startNew}
            editingKey={mode === "edit" ? confirmedKey : null}
            filledCount={aiFilled.size}
            aiServiceDown={aiServiceDown}
          />

          {started && (
            <>
              <ReviewStepper
                key={formSeq}
                form={form}
                updateField={updateField}
                aiFilled={aiFilled}
                fillSource={fillSource}
                roastEstimated={mode === "new" && roastEstimated}
                onRoastConfirmed={() => setRoastEstimated(false)}
                roasteryOptions={roasteryOptions}
                withLogo={withLogo}
                myNotes={myNotes}
                onRoasteryBlur={handleRoasteryBlur}
                allDone={mode === "edit"}
                focusField={focusField}
              />

              {/* 입력 화면의 결론 — 등록해야 KEY가 나오고, KEY가 나와야 QR을 만들 수 있다 */}
              <div className="card register-bar">
                <div className="btnrow">
                  <button type="button" className="primary" onClick={save}>
                    {mode === "edit" ? `수정 저장 (${confirmedKey})` : "등록 — KEY 발급받기"}
                  </button>
                  {/* 저장하지 않은 수정이 있으면 막는다 — 라벨에는 새 값이 찍히는데 QR이 여는 조회 페이지는 옛 값이라
                      실물과 조회가 어긋난다. 수정 저장이 성공하면 인쇄 화면으로 넘어가므로 그쪽이 길이다. */}
                  {mode === "edit" && confirmedKey && (
                    <button
                      type="button"
                      disabled={printBlocked}
                      title={
                        editDirty && !stale && !restoreBusy
                          ? "수정 저장을 누르면 인쇄 화면으로 넘어갑니다"
                          : undefined
                      }
                      onClick={() => {
                        setStatus({ msg: "", cls: "" }); // "수정 중입니다" 같은 입력 화면의 말을 인쇄 화면에 끌고 가지 않는다
                        goStage("print");
                      }}
                    >
                      {saving
                        ? "라벨 인쇄 — 저장 중"
                        : restoreBusy
                          ? "라벨 인쇄 — 복원한 값 확인 중"
                          : staleReason === "missing"
                            ? "라벨 인쇄 — 목록에 없는 원두"
                            : stale
                              ? "라벨 인쇄 — 덱에서 다시 열기"
                              : editDirty
                                ? "라벨 인쇄 — 먼저 수정 저장"
                                : "라벨 인쇄 →"}
                    </button>
                  )}
                  <button type="button" onClick={startNew}>
                    처음부터
                  </button>
                </div>
                <div role="status" className={`status-line register-status ${status.cls}`}>
                  {status.msg}
                </div>
              </div>
            </>
          )}
        </>
      )}

      {view === "print" && confirmedKey && (
        <PrintPanel
          label={label}
          row={labelRow}
          logoDataUrl={effectiveLogoDataUrl}
          design={effectiveDesign}
          setDesign={setDesign}
          form={labelForm}
          pruneSelections={pruneSelections}
          confirmedKey={confirmedKey}
          site={SITE}
          status={status}
          printWeight={printWeight}
          setPrintWeight={updatePrintWeight}
          printPackDate={printPackDate}
          setPrintPackDate={setPrintPackDate}
          onBack={() => goStage("input")}
          onNew={startNew}
          syncing={restoreBusy}
          queue={printQueue.map((key) => {
            const bean = beans?.find((b) => b.KEY === key);
            return {
              key,
              title: (bean && buildHeadline(bean as HeadlineRow)) || key,
              printed: printedKeys.has(key),
            };
          })}
          nextKey={nextInQueue(printQueue, confirmedKey)}
          onPick={openQueued}
          onPrinted={(key) => setPrintedKeys((prev) => new Set(prev).add(key))}
          qrExport={
            <QrExport
              key={confirmedKey}
              qr={qr}
              qrDots={qrDots}
              setQrDots={setQrDots}
              verify={verify}
              confirmedKey={confirmedKey}
            />
          }
        >
          <DesignCard
            design={design}
            setDesign={setDesign}
            devMode={devMode}
            form={labelForm}
            droppedSpecs={label.droppedSpecs}
            logo={logo}
            setLogo={setLogo}
            logosMap={logosMap}
            setLogosMap={setLogosMap}
            logoStatus={logoStatus}
            setLogoStatus={setLogoStatus}
            saveLogoForRoastery={saveLogoForRoastery}
            call={call}
            logoMaxLen={LOGO_MAX_LEN}
          />
        </PrintPanel>
      )}
      {confirmSheet}
    </div>
  );
}
