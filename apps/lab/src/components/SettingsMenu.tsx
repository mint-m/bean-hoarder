// 설정 — 당장 쓰지 않지만 어딘가엔 있어야 하는 것들을 치워 두는 곳.
//
// 테마·CSV 백업·AI 횟수는 등록 동선에 필요 없다. 그런데 입력 화면에 늘 펼쳐 두면 시각적 소음이 되고
// "지금 뭘 해야 하는지"를 흐린다. 그래서 우측 상단의 작은 버튼 뒤로 숨긴다 — 필요한 사람만 연다.
import type { Account } from "@bnhd/session";
import { useEffect, useRef, useState } from "react";
import type { WriteGate } from "../lib/restoring";
import type { StatusLine } from "../types";
import BackupSettings from "./BackupSettings";
import { useConfirm } from "./ConfirmSheet";

const THEME_KEY = "bh_theme";

/** 서버가 주는 AI 대행 한도(/api/me) — 문구가 이 값을 쓴다. 숫자를 손으로 적으면 한도를 바꿀 때 거짓말이 된다(#72). */
export interface AiQuota {
  limit: number;
  month_limit: number;
  remaining: number;
}
const GEMINI_KEY = "bh_gemini_key";

/** 저장된 테마를 문서에 적용 (첫 페인트는 각 HTML의 인라인 스크립트가 이미 처리했다) */
function applyTheme(dark: boolean) {
  const root = document.documentElement;
  if (dark) root.dataset.theme = "dark";
  else delete root.dataset.theme;
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute("content", dark ? "#0a0a0b" : "#f4f4f5");
  try {
    if (dark) localStorage.setItem(THEME_KEY, "dark");
    else localStorage.removeItem(THEME_KEY);
  } catch (_e) {
    /* 사생활 보호 모드 등 — 이번 세션만 적용되고 끝난다 */
  }
}

export default function SettingsMenu({
  account,
  onImported,
  onRestoring,
  writeGate,
  onSessionExpired,
  open,
  setOpen,
  aiQuota,
  showDevToggle = false,
  devMode = false,
  setDevMode,
}: {
  /** 로그인한 계정 — 없으면 CSV 백업 칸을 내지 않는다 */
  account: Account | null;
  onImported: () => void;
  onRestoring: (active: boolean) => void;
  writeGate: WriteGate;
  onSessionExpired: () => void;
  open: boolean;
  setOpen: (v: boolean) => void;
  /** null이면 아직 모른다(로그인 전·응답 전) — 숫자 없이 말한다 */
  aiQuota: AiQuota | null;
  /** 관리자이거나 이미 켜져 있을 때만 노출 — 일반 사용자에겐 숨긴다 */
  showDevToggle?: boolean;
  devMode?: boolean;
  setDevMode?: (v: boolean) => void;
}) {
  const [dark, setDark] = useState(() => document.documentElement.dataset.theme === "dark");
  const [key, setKey] = useState(() => localStorage.getItem(GEMINI_KEY) || "");
  // 본인 키는 화면에서 권하지 않는다 — 무료 횟수 안에서 쓰는 서비스로 보이게 개발자 기능에서만 낸다.
  // 이미 넣어 둔 사람에게는 계속 보인다: 숨기면 저장된 키를 지울 길이 없다.
  const [hadKey] = useState(() => !!key.trim());
  const [backupStatus, setBackupStatus] = useState<StatusLine>({ msg: "", cls: "" });
  // 서랍을 닫아 BackupSettings가 사라져도 진행 중임을 기억해야 다시 열고 한 번 더 누르지 못한다
  const [backupBusy, setBackupBusy] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  // 계정이 바뀌면 이 서랍은 새로 만들어진다(App의 key). 그 전에 시작한 백업·복원이 늦게 끝나도
  // 새 계정을 로그아웃시키거나(401) 새 계정의 원두를 다시 읽게 하지 않도록, 사라진 서랍의 응답은 버린다.
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  // 복원 확인 시트는 서랍 칸(BackupSettings)이 아니라 여기서 그린다 — 칸은 서랍을 닫으면 사라지지만, 파일을
  // 읽는 동안 서랍을 닫아도 읽기가 끝나면 물어야 한다. 서랍과 같은 상자 안이라 시트를 눌러도 "바깥 누름"이 아니다.
  const { ask, cancel, sheet } = useConfirm();
  // 로그인 화면으로 돌아갔다(세션 만료) — 그 위에 복원을 묻지 않는다
  useEffect(() => {
    if (!account) cancel();
  }, [account, cancel]);

  // 바깥을 누르거나 Esc를 누르면 닫힌다 — 팝오버의 기본 기대치
  useEffect(() => {
    if (!open) return;
    function onDown(e: MouseEvent) {
      if (!wrapRef.current?.contains(e.target as Node)) setOpen(false);
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") setOpen(false);
    }
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
    // setOpen은 App의 useState setter라 신원이 고정돼 있다 — 의존성에 넣어도 재등록되지 않는다
  }, [open, setOpen]);

  return (
    <div className="settings" ref={wrapRef}>
      <button
        type="button"
        className="settings-btn"
        aria-label="설정"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        <svg
          viewBox="0 0 24 24"
          width="16"
          height="16"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          aria-hidden="true"
        >
          <circle cx="12" cy="12" r="3" />
          <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.6a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
        </svg>
      </button>

      {open && (
        <div className="settings-pop" role="dialog" aria-label="설정">
          <div className="settings-row">
            <span className="settings-label">테마</span>
            <div className="seg">
              <button
                type="button"
                className={!dark ? "on" : ""}
                onClick={() => {
                  setDark(false);
                  applyTheme(false);
                }}
              >
                라이트
              </button>
              <button
                type="button"
                className={dark ? "on" : ""}
                onClick={() => {
                  setDark(true);
                  applyTheme(true);
                }}
              >
                다크
              </button>
            </div>
          </div>

          <div className="settings-block">
            <span className="settings-label">AI 인식</span>
            <p className="hint">붙여넣은 글과 사진을 읽어 원두 정보를 무료로 채워 드립니다.</p>
            {aiQuota && (
              <details className="adv">
                <summary>무료 횟수 보기</summary>
                <p className="hint">
                  하루 {aiQuota.limit}번, 한 달 {aiQuota.month_limit}번까지 — 오늘 {aiQuota.remaining}번 남음
                </p>
              </details>
            )}
          </div>

          {(devMode || hadKey) && (
            <div className="settings-block">
              <label className="field">
                <span className="field-head">
                  <span className="field-name">AI 인식 키 (Google AI)</span>
                </span>
                <input
                  type="password"
                  placeholder="AIza…"
                  autoComplete="off"
                  value={key}
                  onChange={(e) => {
                    setKey(e.target.value);
                    localStorage.setItem(GEMINI_KEY, e.target.value.trim());
                  }}
                />
              </label>
              <p className="hint">
                키를 넣으면 횟수 제한 없이 이 브라우저에서 <b>Google로 직접</b> 보냅니다. 키는 이 브라우저에만
                저장됩니다.
              </p>
            </div>
          )}

          {account && (
            <BackupSettings
              account={account}
              status={backupStatus}
              busy={backupBusy}
              setBusy={setBackupBusy}
              setStatus={setBackupStatus}
              // 서랍이 사라진 뒤에도 보낸다 — 같은 계정으로 다시 로그인했으면 다시 읽어야 한다(App이 계정으로 거른다)
              onImported={onImported}
              writeGate={writeGate}
              // 시작·끝 알림은 짝으로 보낸다 — 끝 알림은 서랍이 닫히거나 계정이 바뀐 뒤에도 보내야 그 계정의 수가 맞는다
              onRestoring={onRestoring}
              onSessionExpired={() => alive.current && onSessionExpired()}
              isAlive={() => alive.current}
              ask={ask}
            />
          )}

          {showDevToggle && setDevMode && (
            <div className="settings-row" style={{ marginTop: 10 }}>
              <span className="settings-label">실험 · 개발자 기능</span>
              <div className="seg">
                <button type="button" className={!devMode ? "on" : ""} onClick={() => setDevMode(false)}>
                  꺼짐
                </button>
                <button type="button" className={devMode ? "on" : ""} onClick={() => setDevMode(true)}>
                  켜짐
                </button>
              </div>
            </div>
          )}
        </div>
      )}
      {account && sheet}
    </div>
  );
}
