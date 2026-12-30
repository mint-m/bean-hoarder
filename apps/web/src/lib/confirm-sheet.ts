// 덱의 확인 시트·토스트(#197) — 브라우저 기본 confirm()·alert() 대신 쓴다.
// confirm()은 서비스 톤과 다른 시스템 창이 뜨고 모바일에선 도메인이 제목으로 나오며, 덜 파괴적인 대안
// (삭제 대신 숨기기)을 함께 권할 자리가 없다. 확인 시트는 제목·설명·동작 버튼·취소를 바텀시트로 띄우고
// 고른 동작의 id를 돌려준다(취소·Esc·배경 누름은 null). 모양은 theme.css의 .confirm-*로, 랩의
// ConfirmSheet.tsx와 같은 클래스를 쓴다. 오류는 토스트(showToast)로 화면 아래에 잠깐 띄운다.

export interface SheetAction {
  id: string;
  label: string;
  /** primary = 권하는 동작(ink 배경), danger = 되돌릴 수 없는 동작(붉은 글자) */
  kind?: "primary" | "danger";
}

export interface ConfirmSheetOptions {
  title: string;
  /** 설명 — 줄바꿈(\n)은 그대로 보인다 */
  body?: string;
  /** 취소 위에 이 순서대로 쌓인다 */
  actions: SheetAction[];
  cancelLabel?: string;
  /** 열 때 포커스를 둘 버튼 — 동작 id 또는 "cancel". 기본은 첫 동작 */
  focus?: string;
  /** 닫은 뒤 포커스를 돌려줄 요소를 고른다 — 없으면 열 때 포커스가 있던 요소 */
  returnFocus?: () => HTMLElement | null;
}

let seq = 0;
/** 열려 있는 시트를 취소로 닫는다 — 시트는 한 번에 하나만 */
let closeActive: (() => void) | null = null;

export function confirmSheet(opts: ConfirmSheetOptions): Promise<string | null> {
  closeActive?.();
  return new Promise((resolve) => {
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const id = `confirm-sheet-${++seq}`;

    const backdrop = document.createElement("div");
    backdrop.className = "confirm-backdrop";
    const panel = document.createElement("div");
    panel.className = "confirm-panel";
    panel.setAttribute("role", "dialog");
    panel.setAttribute("aria-modal", "true");
    panel.setAttribute("aria-labelledby", `${id}-title`);

    const title = document.createElement("h2");
    title.className = "confirm-title";
    title.id = `${id}-title`;
    title.textContent = opts.title;
    panel.append(title);
    if (opts.body) {
      const desc = document.createElement("p");
      desc.className = "confirm-desc";
      desc.id = `${id}-desc`;
      desc.textContent = opts.body;
      panel.setAttribute("aria-describedby", desc.id);
      panel.append(desc);
    }

    const row = document.createElement("div");
    row.className = "confirm-actions";
    const buttons = new Map<string, HTMLButtonElement>();
    const addButton = (key: string, label: string, kind: string | undefined, result: string | null) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.textContent = label;
      if (kind) btn.className = kind;
      btn.addEventListener("click", () => close(result));
      buttons.set(key, btn);
      row.append(btn);
    };
    for (const a of opts.actions) addButton(a.id, a.label, a.kind, a.id);
    addButton("cancel", opts.cancelLabel ?? "취소", undefined, null);
    panel.append(row);
    backdrop.append(panel);

    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") {
        // 캡처 단계에서 끊는다 — 덱의 Escape(카드 메뉴 닫기)까지 함께 돌지 않게
        e.preventDefault();
        e.stopImmediatePropagation();
        close(null);
        return;
      }
      if (e.key !== "Tab") return;
      // 포커스를 시트 안에 가둔다 — 뒤의 카드로 빠져나가면 aria-modal이 거짓말이 된다
      const list = [...buttons.values()];
      const i = list.indexOf(document.activeElement as HTMLButtonElement);
      const next = e.shiftKey ? (i <= 0 ? list.length - 1 : i - 1) : i === list.length - 1 ? 0 : i + 1;
      e.preventDefault();
      list[next]?.focus();
    }

    let closed = false;
    function close(result: string | null) {
      if (closed) return;
      closed = true;
      closeActive = null;
      document.removeEventListener("keydown", onKey, true);
      backdrop.remove();
      const target = opts.returnFocus ? opts.returnFocus() : opener;
      if (target?.isConnected) target.focus();
      resolve(result);
    }

    backdrop.addEventListener("click", (e) => {
      if (e.target === backdrop) close(null);
    });
    document.addEventListener("keydown", onKey, true);
    closeActive = () => close(null);
    document.body.append(backdrop);
    (buttons.get(opts.focus ?? opts.actions[0]?.id ?? "cancel") ?? buttons.get("cancel"))?.focus();
  });
}

let toastNode: HTMLDivElement | null = null;
let toastTimer: ReturnType<typeof setTimeout> | undefined;
let toastRaf = 0; // 글을 넣을 다음 프레임 — 새 토스트·숨김이 앞 것을 취소한다(백그라운드 탭에선 rAF가 늦게 돈다)

/** 오류를 화면 아래 토스트로 잠깐 보인다 — alert()처럼 화면을 막지 않고, 스크린리더엔 바로 읽힌다 */
export function showToast(msg: string, ms = 5000): void {
  if (!toastNode) {
    toastNode = document.createElement("div");
    toastNode.className = "toast";
    toastNode.setAttribute("role", "alert");
    document.body.append(toastNode);
  }
  // 보이게 하고 비운 뒤 다음 프레임에 글을 넣는다 — 숨김(visibility: hidden) 상태에서 바뀐 글이나, 붙인 틱에 채운
  // 글, 같은 문구의 반복은 스크린리더가 읽지 않는다
  const node = toastNode;
  node.classList.add("show");
  node.textContent = "";
  cancelAnimationFrame(toastRaf);
  toastRaf = requestAnimationFrame(() => {
    toastRaf = 0;
    node.textContent = msg;
  });
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    cancelAnimationFrame(toastRaf);
    toastRaf = 0;
    node.classList.remove("show");
    node.textContent = "";
  }, ms);
}
