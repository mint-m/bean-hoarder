// 내 원두 덱(/deck) 진입점 — 구 public/deck.html 인라인 스크립트의 이식.
// 로그인한 사용자의 원두를 월렛 카드처럼 쌓아 보여주고, 카드 메뉴로 인쇄·수정(랩을 연다)·보관·삭제를 처리한다.
import { buildHeadline, type HeadlineRow } from "@bnhd/schema/headline";
import { type Account, loadSession, migrateLegacyPin } from "@bnhd/session";
import { confirmSheet, showToast } from "./lib/confirm-sheet";
import { enableCardFocus } from "./lib/deck-focus";
import { el, escapeHtml } from "./lib/dom";
import { sortBeans, walletCardHTML } from "./lib/wallet-card";

let account: Account = loadSession();
let allBeans: HeadlineRow[] = [];
// 여러 장 골라 인쇄(#202) — 고른 순서대로의 KEY. null이면 고르는 중이 아니다
let picked: string[] | null = null;
// 카드에 테이스팅 노트 미리보기를 표시할지 — 기본 켜짐, 사용자가 끄면 기억
let notesEnabled = localStorage.getItem("bh_deck_notes") !== "0";

function showStatus(html: string): void {
  const node = el("deck-status");
  node.innerHTML = html;
  node.classList.remove("hidden");
}

// 터치 기기의 카드 펼침 구독 — 필터·삭제로 카드가 다시 그려지면 옛 노드를 붙잡고 있으므로
// 렌더마다 해제하고 다시 건다.
let disposeCardFocus: (() => void) | null = null;

function renderDeck(beans: HeadlineRow[]): void {
  const deck = el("deck");
  disposeCardFocus?.();
  disposeCardFocus = null;
  if (!beans.length) {
    deck.innerHTML = "";
    showStatus(
      allBeans.length
        ? "검색 결과가 없습니다."
        : '아직 등록된 원두가 없습니다.<br><br><a href="/lab">랩에서 첫 원두 등록하기 →</a>',
    );
    return;
  }
  el("deck-status").classList.add("hidden");
  deck.innerHTML = sortBeans(beans)
    .map((b) => walletCardHTML(b, { notes: notesEnabled, menu: true }))
    .join("");
  // 카드 본문 클릭·엔터 = 바로 상세 이동. 메뉴 버튼(⋯)만 상세 이동을 막고 액션시트를 연다.
  for (const node of deck.querySelectorAll<HTMLElement>(".wcard")) {
    const key = node.dataset.key as string;
    node.addEventListener("click", () => {
      if (picked) togglePick(key);
      else location.href = `/${key}`;
    });
    node.addEventListener("keydown", (e) => {
      if (e.target !== node) return; // 메뉴 버튼에 포커스 중이면 카드 자체의 엔터 동작을 건너뜀
      if (picked && (e.key === " " || e.key === "Enter")) {
        e.preventDefault();
        togglePick(key);
      } else if (e.key === "Enter") {
        e.preventDefault();
        location.href = `/${key}`;
      }
    });
    node.querySelector(".wcard-menu")?.addEventListener("click", (e) => {
      e.stopPropagation();
      openSheet(key);
    });
  }
  disposeCardFocus = enableCardFocus(deck);
  paintPicks();
}

// ── 여러 장 골라 인쇄(#202) ──
// 고른 KEY들로 랩의 인쇄 화면을 한 번만 연다 — 그 안에서 차례로 넘기므로 프린터 연결이 끊기지 않는다.
/** 고르는 중인지와 고른 카드를 화면에 맞춘다 — 검색으로 카드를 다시 그려도 고른 것은 남는다 */
function paintPicks(): void {
  el("deck").classList.toggle("picking", picked !== null);
  el("pick-bar").classList.toggle("hidden", picked === null);
  for (const node of document.querySelectorAll<HTMLElement>("#deck .wcard")) {
    const on = !!picked?.includes(node.dataset.key as string);
    node.classList.toggle("picked", on);
    // 고르는 동안 카드는 링크가 아니라 체크박스다
    node.setAttribute("role", picked ? "checkbox" : "link");
    if (picked) node.setAttribute("aria-checked", String(on));
    else node.removeAttribute("aria-checked");
  }
  const n = picked?.length ?? 0;
  el("pick-count").textContent = picked ? (n ? `${n}개 골랐습니다` : "인쇄할 원두를 고르세요") : "";
  el<HTMLButtonElement>("pick-print").disabled = n === 0;
}

function togglePick(key: string): void {
  if (!picked) return;
  picked = picked.includes(key) ? picked.filter((k) => k !== key) : [...picked, key];
  paintPicks();
}

function setPicking(keys: string[] | null): void {
  picked = keys;
  paintPicks();
}

el("pick-cancel").addEventListener("click", () => setPicking(null));
el("pick-print").addEventListener("click", () => {
  if (picked?.length) location.href = `/lab/?print=${picked.map(encodeURIComponent).join(",")}`;
});

// ── 카드 메뉴(⋯): 라벨 인쇄 · 상세보기 · 정보 수정 · 보관 · 삭제 ──
const sheetBackdrop = el("sheet-backdrop");
const sheetTitle = el("sheet-title");
let sheetKey: string | null = null;

function openSheet(key: string): void {
  const bean = allBeans.find((b) => b.KEY === key);
  if (!bean) return;
  sheetKey = key;
  sheetTitle.innerHTML = `<b>${escapeHtml(buildHeadline(bean) || key)}</b> · ${escapeHtml(key)}`;
  const archiveBtn = sheetBackdrop.querySelector('[data-act="archive"]');
  // 덱 안에서 뒤로 미는 정리 기능이라 "보관"이라 부른다 — QR 카드는 계속 공개다(#203)
  const archiveLabel = archiveBtn?.querySelector(".sheet-label");
  if (archiveLabel) archiveLabel.textContent = bean.ARCHIVED ? "보관 해제" : "보관";
  // "보관해도 공개" 안내는 보관할 때만 — 보관 해제 버튼 밑에 붙으면 거꾸로 읽힌다
  // 버튼 이름은 라벨만, 안내는 설명으로 읽힌다 — 숨길 땐 설명 연결도 함께 끊는다
  archiveBtn?.querySelector(".sheet-sub")?.classList.toggle("hidden", Boolean(bean.ARCHIVED));
  if (bean.ARCHIVED) archiveBtn?.removeAttribute("aria-describedby");
  else archiveBtn?.setAttribute("aria-describedby", "sheet-archive-sub");
  sheetBackdrop.classList.add("open");
}

function closeSheet(): void {
  sheetBackdrop.classList.remove("open");
  sheetKey = null;
}

interface ApiResult {
  res: { status: number };
  body: { ok?: boolean; error?: string; beans?: HeadlineRow[] } | null;
}

async function apiCall(path: string, opts: RequestInit = {}): Promise<ApiResult> {
  try {
    const res = await fetch(path, {
      ...opts,
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${account.token}`,
        ...((opts.headers as Record<string, string>) || {}),
      },
    });
    const body = await res.json().catch(() => null);
    return { res, body };
  } catch (_e) {
    // 오프라인·DNS 실패 등 fetch 자체가 던지는 예외 — 호출부는 res.status/body.ok로만 결과를
    // 확인하므로 같은 모양으로 돌려준다.
    return {
      res: { status: 0 },
      body: { ok: false, error: "네트워크 연결 오류가 발생했습니다. 인터넷 연결을 확인해 주세요." },
    };
  }
}

/** 그 카드의 메뉴(⋯) 버튼 — 확인 시트를 닫은 뒤 포커스를 돌려줄 곳. 카드가 사라졌으면 null */
function cardMenu(key: string): HTMLElement | null {
  return el("deck").querySelector<HTMLElement>(`.wcard[data-key="${CSS.escape(key)}"] .wcard-menu`);
}

/** 보관 토글 — 성공하면 true */
async function toggleArchive(key: string): Promise<boolean> {
  const bean = allBeans.find((b) => b.KEY === key);
  if (!bean) return false;
  const nextArchived = !bean.ARCHIVED;
  const { body } = await apiCall(`/api/bean/${key}/archive`, {
    method: "PATCH",
    body: JSON.stringify({ archived: nextArchived }),
  });
  if (body?.ok) {
    bean.ARCHIVED = nextArchived;
    applyFilter();
    return true;
  }
  showToast(body?.error || "처리하지 못했습니다.");
  return false;
}

// 삭제는 되돌릴 수 없고 인쇄된 라벨의 QR까지 죽인다. 라벨을 이미 붙였다면 대개 숨기기(덱 맨 아래로 접기,
// 조회는 그대로)가 맞으므로 같은 시트에서 숨기기를 먼저 권한다. 이미 숨긴 원두에는 숨기기를 내지 않는다 —
// 숨기기 동작은 토글이라 그 버튼이 숨김을 푼다.
async function deleteBeanFromDeck(key: string): Promise<void> {
  const bean = allBeans.find((b) => b.KEY === key);
  if (!bean) return;
  const offerArchive = !bean.ARCHIVED;
  const choice = await confirmSheet({
    title: `${key} 를 삭제할까요?`,
    body:
      "삭제하면 되돌릴 수 없고, 인쇄된 라벨의 QR은 더 이상 조회되지 않습니다." +
      (offerArchive
        ? "\n라벨을 이미 인쇄했다면 보관을 권합니다 — 카드만 덱 맨 아래로 접히고 QR 조회는 그대로입니다."
        : ""),
    actions: [
      ...(offerArchive ? [{ id: "archive", label: "보관", kind: "primary" as const }] : []),
      { id: "delete", label: "삭제", kind: "danger" },
    ],
    focus: "cancel", // 되돌릴 수 없는 동작 앞이라 엔터 한 번에 지워지지 않게
    returnFocus: () => cardMenu(key),
  });
  if (choice === "archive") {
    // 다시 그리면 포커스가 있던 메뉴 버튼이 사라져 body로 떨어진다 — 그때만 다시 그려진 카드로 옮긴다.
    // 요청을 기다리는 동안 사용자가 검색칸 등으로 옮겼다면 빼앗지 않는다.
    if ((await toggleArchive(key)) && document.activeElement === document.body) cardMenu(key)?.focus();
    return;
  }
  if (choice !== "delete") return;
  const { body } = await apiCall(`/api/bean/${key}`, { method: "DELETE" });
  if (body?.ok) {
    allBeans = allBeans.filter((b) => b.KEY !== key);
    hideFilterIfAlone();
    applyFilter();
  } else {
    showToast(body?.error || "삭제하지 못했습니다.");
  }
}

sheetBackdrop.addEventListener("click", (e) => {
  if (e.target === sheetBackdrop) closeSheet();
});
for (const btn of sheetBackdrop.querySelectorAll<HTMLButtonElement>(".sheet-btn")) {
  btn.addEventListener("click", () => {
    const key = sheetKey;
    const act = btn.dataset.act;
    closeSheet();
    if (!key) return;
    if (act === "detail") location.href = `/${key}`;
    // 인쇄와 수정은 랩의 일이다 — 프린터 연결·라벨 설정·입력 폼이 모두 랩에 있어 그 원두로 랩을 연다(#141)
    if (act === "print") location.href = `/lab/?print=${encodeURIComponent(key)}`;
    if (act === "print-many") setPicking([key]);
    if (act === "edit") location.href = `/lab/?edit=${encodeURIComponent(key)}`;
    if (act === "archive") toggleArchive(key);
    if (act === "delete") deleteBeanFromDeck(key);
  });
}
document.addEventListener("keydown", (e) => {
  if (e.key !== "Escape") return;
  if (picked && !sheetBackdrop.classList.contains("open")) setPicking(null);
  closeSheet();
});
// 랩에서 뒤로 왔을 때 브라우저가 화면을 그대로 되살려도 고르던 상태로 남지 않게
window.addEventListener("pageshow", (e) => {
  if (e.persisted) setPicking(null);
});

const SEARCH_FIELDS = [
  "KEY",
  "ROASTERY",
  "ORIGIN",
  "COFFEE_NAME",
  "REGION",
  "PROCESS",
  "VARIETY",
  "TASTING_NOTE",
  "PRODUCER",
  "LOT",
  "WASHING_STATION",
  "MEMO",
];

/**
 * 원두가 1개 이하면 필터 입력을 감춘다 — 값도 함께 비운다.
 *
 * 값을 남기면 바로 뒤따르는 applyFilter()가 그 질의를 다시 읽어, 남은 원두가 질의에 안 맞을 때
 * "검색 결과가 없습니다"만 뜨고 질의를 지울 컨트롤은 방금 숨겨진 상태가 된다(새로고침 말고는
 * 되돌릴 길이 없다). 필터로 좁힌 뒤 그 카드를 삭제하면 바로 이 상태가 됐다.
 */
function hideFilterIfAlone(): void {
  const filter = el<HTMLInputElement>("filter");
  if (allBeans.length < 2) filter.value = "";
  filter.classList.toggle("hidden", allBeans.length < 2);
}

function applyFilter(): void {
  const q = el<HTMLInputElement>("filter").value.trim().toLowerCase();
  if (!q) {
    renderDeck(allBeans);
    return;
  }
  renderDeck(
    allBeans.filter((b) =>
      SEARCH_FIELDS.some((k) =>
        String(b[k] ?? "")
          .toLowerCase()
          .includes(q),
      ),
    ),
  );
}

async function main(): Promise<void> {
  // 구버전이 저장한 PIN이 남아 있으면 세션 토큰으로 교환
  account = await migrateLegacyPin();
  if (!account.usercode || !account.token) {
    showStatus('내 원두 덱은 로그인 후 볼 수 있습니다.<br><br><a href="/lab">랩에서 로그인 →</a>');
    return;
  }
  const { res, body } = await apiCall("/api/beans");
  if (res.status === 401) {
    showStatus('로그인이 만료되었습니다.<br><br><a href="/lab">랩에서 다시 로그인 →</a>');
    return;
  }
  if (!body?.ok || !body.beans) {
    showStatus(body?.error || "목록을 불러오지 못했습니다.");
    return;
  }
  allBeans = body.beans; // 정렬은 renderDeck의 sortBeans가 맡는다 (보관 최하단 + 최신 KEY 먼저)
  hideFilterIfAlone();
  el("filter").addEventListener("input", applyFilter);
  el("note-toggle-row").classList.toggle("hidden", allBeans.length === 0);
  const noteToggle = el<HTMLInputElement>("note-toggle");
  noteToggle.checked = notesEnabled;
  noteToggle.addEventListener("change", () => {
    notesEnabled = noteToggle.checked;
    localStorage.setItem("bh_deck_notes", notesEnabled ? "1" : "0");
    applyFilter();
  });
  renderDeck(allBeans);
}

main();
