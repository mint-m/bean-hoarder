// 랩의 확인 시트(#197) — 브라우저 기본 confirm() 대신 쓰는 서비스 확인 창.
//
// confirm()은 서비스 톤과 다른 시스템 창이 뜨고 모바일에선 도메인이 제목으로 나온다. useConfirm()은
// confirm()처럼 묻고 답을 기다리는 함수(ask)와, 그 컴포넌트가 그려 둘 시트(sheet)를 준다. 시트는 그
// 컴포넌트와 수명을 같이한다 — 묻는 중에 컴포넌트가 사라지면(로그아웃 등) 답은 "취소"로 끝나, 사라진
// 화면의 동작이 뒤늦게 이어지지 않는다. 모양은 theme.css의 .confirm-*로, 덱(src/lib/confirm-sheet.ts)과
// 같은 클래스를 쓴다. 접근성: role="dialog"·aria-modal, 열 때 주 동작(되돌릴 수 없으면 취소)에 포커스,
// Tab은 시트 안에서만 돌고, Esc·배경 누름은 취소, 닫으면 포커스를 연 버튼으로 돌려준다.
import { type KeyboardEvent, type ReactNode, useCallback, useEffect, useId, useRef, useState } from "react";

export interface ConfirmOptions {
  title: string;
  /** 설명 — 줄바꿈(\n)은 그대로 보인다 */
  body?: string;
  /** 주 동작 버튼 글 — 무엇이 일어나는지 동사로 ("복원", "삭제") */
  confirmLabel: string;
  cancelLabel?: string;
  /** 되돌릴 수 없는 동작 — 주 동작을 붉게 그리고, 처음 포커스를 취소에 둔다 */
  danger?: boolean;
}

interface Pending extends ConfirmOptions {
  resolve: (ok: boolean) => void;
  opener: HTMLElement | null;
}

export function useConfirm(): {
  ask: (o: ConfirmOptions) => Promise<boolean>;
  /** 열린 물음을 취소로 닫는다 — 물을 맥락이 사라졌을 때(로그인 화면으로 돌아감 등) */
  cancel: () => void;
  sheet: ReactNode;
} {
  const [pending, setPending] = useState<Pending | null>(null);
  const pendingRef = useRef<Pending | null>(null);

  const settle = useCallback((ok: boolean) => {
    const p = pendingRef.current;
    if (!p) return;
    pendingRef.current = null;
    setPending(null);
    if (p.opener?.isConnected) p.opener.focus();
    p.resolve(ok);
  }, []);

  const ask = useCallback((o: ConfirmOptions) => {
    // 앞의 물음이 아직 열려 있으면 취소로 닫는다 — 답 없는 약속이 남지 않게
    pendingRef.current?.resolve(false);
    return new Promise<boolean>((resolve) => {
      const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      const p = { ...o, resolve, opener };
      pendingRef.current = p;
      setPending(p);
    });
  }, []);

  // 묻는 중에 사라지면 취소로 끝낸다
  useEffect(
    () => () => {
      pendingRef.current?.resolve(false);
      pendingRef.current = null;
    },
    [],
  );

  const cancel = useCallback(() => settle(false), [settle]);

  return { ask, cancel, sheet: pending ? <Sheet key={pending.title} p={pending} settle={settle} /> : null };
}

function Sheet({ p, settle }: { p: Pending; settle: (ok: boolean) => void }) {
  const id = useId();
  const panelRef = useRef<HTMLDivElement>(null);
  const okRef = useRef<HTMLButtonElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    (p.danger ? cancelRef : okRef).current?.focus();
  }, [p.danger]);

  function onKeyDown(e: KeyboardEvent) {
    // 위로 올려 보내지 않는다 — 설정 서랍의 Esc(서랍 닫기)까지 함께 돌면 묻던 서랍이 사라진다
    e.stopPropagation();
    if (e.key === "Escape") {
      e.preventDefault();
      settle(false);
      return;
    }
    if (e.key !== "Tab") return;
    const list = [...(panelRef.current?.querySelectorAll<HTMLButtonElement>("button") ?? [])];
    const i = list.indexOf(document.activeElement as HTMLButtonElement);
    const next = e.shiftKey ? (i <= 0 ? list.length - 1 : i - 1) : i === list.length - 1 ? 0 : i + 1;
    e.preventDefault();
    list[next]?.focus();
  }

  return (
    // 배경막은 마우스 전용 닫기 수단이다 — 키보드는 Esc와 취소 버튼으로 같은 일을 한다
    // biome-ignore lint/a11y/noStaticElementInteractions: 배경 누름 = 취소 (키보드는 시트 안의 Esc·취소)
    <div
      className="confirm-backdrop"
      onClick={(e) => {
        if (e.target === e.currentTarget) settle(false);
      }}
      // 설정 서랍은 바깥 mousedown에 닫힌다 — 시트를 누른 것이 서랍 바깥 누름으로 읽히지 않게 끊는다
      onMouseDown={(e) => e.stopPropagation()}
      onKeyDown={onKeyDown}
    >
      <div
        ref={panelRef}
        className="confirm-panel"
        role="dialog"
        aria-modal="true"
        aria-labelledby={`${id}-title`}
        aria-describedby={p.body ? `${id}-desc` : undefined}
      >
        <h2 className="confirm-title" id={`${id}-title`}>
          {p.title}
        </h2>
        {p.body && (
          <p className="confirm-desc" id={`${id}-desc`}>
            {p.body}
          </p>
        )}
        <div className="confirm-actions">
          <button
            ref={okRef}
            type="button"
            className={p.danger ? "danger" : "primary"}
            onClick={() => settle(true)}
          >
            {p.confirmLabel}
          </button>
          <button ref={cancelRef} type="button" onClick={() => settle(false)}>
            {p.cancelLabel ?? "취소"}
          </button>
        </div>
      </div>
    </div>
  );
}
