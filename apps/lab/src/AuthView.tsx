// 인증 화면 — 로그인 / 가입 / 계정 복구 + 복구키 1회 표시 모달.

import { type Account, saveSession } from "@bnhd/session";
import { useRef, useState } from "react";
import { CopyButton } from "./components/FormBits";
import { copyText, download } from "./lib/format";

type Tab = "login" | "signup" | "recover";

interface AuthResponse {
  ok?: boolean;
  error?: string;
  usercode?: string;
  token?: string;
  recovery_key?: string;
}

async function postJson(path: string, body: unknown): Promise<AuthResponse | null> {
  try {
    const res = await fetch(path, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    return (await res.json().catch(() => null)) as AuthResponse | null;
  } catch (_e) {
    return { ok: false, error: "네트워크 연결 오류가 발생했습니다. 인터넷 연결을 확인해 주세요." };
  }
}

function RecoveryModal({
  usercode,
  recoveryKey,
  onDone,
}: {
  usercode: string;
  recoveryKey: string;
  onDone: () => void;
}) {
  const [acked, setAcked] = useState(false);
  const [copyMsg, setCopyMsg] = useState("");
  return (
    <div className="modal-overlay" id="recovery-box">
      <div className="recovery-card">
        <p>
          <b>오프라인 복구키</b> — 지금 이 순간만 표시됩니다. 유저코드나 암호를 잊어도 이 키만 있으면 계정을
          되찾을 수 있습니다. 클립보드에 자동으로 복사해두었어요.
        </p>
        <div className="recovery-key">{recoveryKey}</div>
        <div className="btnrow">
          <CopyButton
            label="다시 복사"
            onCopy={async () => {
              const ok = await copyText(recoveryKey);
              // 버튼 자신이 결과를 말하므로, 남는 안내는 "그럼 어떻게 하라"는 실패 시 대안뿐
              setCopyMsg(ok ? "" : "복사 실패 — 키를 직접 선택해 복사하세요.");
              return ok;
            }}
          />
          <button
            type="button"
            onClick={() => {
              const text =
                `Bean-Hoarder 복구 정보\n유저코드: ${usercode}\n복구키: ${recoveryKey}\n\n` +
                "이 파일은 안전한 곳에 오프라인으로(인쇄물, USB 등) 보관하세요.\n분실 시 계정을 복구할 수 없습니다.\n";
              download(
                `beanhoarder_recovery_${usercode}.txt`,
                new Blob([text], { type: "text/plain;charset=utf-8" }),
              );
            }}
          >
            텍스트 파일로 저장
          </button>
        </div>
        {copyMsg && <p className="hint">{copyMsg}</p>}
        <label className="recovery-ack">
          <input type="checkbox" checked={acked} onChange={(e) => setAcked(e.target.checked)} />
          복구키를 안전한 곳에 저장했습니다 (이 창은 다시 표시되지 않습니다)
        </label>
        <div className="btnrow">
          <button type="button" className="primary" disabled={!acked} onClick={onDone}>
            계속하기
          </button>
        </div>
      </div>
    </div>
  );
}

const TABS: [Tab, string][] = [
  ["login", "로그인"],
  ["signup", "가입"],
  ["recover", "계정 복구"],
];

// 비밀번호 관리자의 "강력한 암호 생성"이 숫자 4자리만 만들게 한다(Safari 등 passwordrules를 읽는 곳).
// React 타입에 없는 속성이라 펼쳐서 넘긴다 — DOM에는 그대로 붙는다.
const PIN_RULES = { passwordrules: "minlength: 4; maxlength: 4; required: digit;" } as Record<string, string>;

/** 숫자 4자리 PIN 입력칸 — 세 탭이 같은 모양을 쓰되 값과 autocomplete는 탭마다 따로다 */
function PinField({
  id,
  label,
  autoComplete,
  value,
  onChange,
}: {
  id: string;
  label: string;
  autoComplete: "current-password" | "new-password";
  value: string;
  onChange: (v: string) => void;
}) {
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <input
        id={id}
        name={autoComplete === "current-password" ? "password" : "new-password"}
        type="password"
        maxLength={4}
        inputMode="numeric"
        placeholder="0000"
        autoComplete={autoComplete}
        {...(autoComplete === "new-password" ? PIN_RULES : {})}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
    </div>
  );
}

export default function AuthView({
  onSignedIn,
  notice = "",
  initialUsercode = "",
}: {
  onSignedIn: (account: Account) => void;
  /** 로그인 화면으로 돌아온 이유 (세션 만료 등) — 비어 있으면 표시하지 않는다 */
  notice?: string;
  /** 세션이 만료된 계정 — 다시 로그인할 때 유저코드를 또 치지 않게 미리 채운다(#193) */
  initialUsercode?: string;
}) {
  const [tab, setTab] = useState<Tab>("login");
  const [status, setStatus] = useState<{ msg: string; ok: boolean }>({ msg: "", ok: true });
  // PIN은 탭마다 따로 둔다 — 하나를 같이 쓰면 로그인에서 틀린 PIN이 가입 "사용할 암호"·복구 "새 암호"에
  // 그대로 남아, 그냥 누르면 의도하지 않은 PIN이 설정된다(#194).
  const [fields, setFields] = useState({
    usercode: initialUsercode,
    loginPin: "",
    signupPin: "",
    recoverPin: "",
    invite: "",
    recovery: "",
  });
  const [pending, setPending] = useState<{ account: Account; recoveryKey: string } | null>(null);
  // 만료 안내는 왜 여기 왔는지 알려 줄 뿐이다 — 탭을 바꾸거나 다른 오류가 나면 그 오류와 섞이지 않게 지운다
  const [noticeDismissed, setNoticeDismissed] = useState(false);
  // Enter로도 보내므로 연타가 쉽다 — 응답 전 두 번째 제출은 시도 한도만 깎으니 막는다
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const tabRefs = useRef<Partial<Record<Tab, HTMLButtonElement | null>>>({});

  const setField = (k: keyof typeof fields) => (v: string) => setFields((f) => ({ ...f, [k]: v }));

  /** 유저코드·복구키는 대문자 체계다 — 소문자로 쳐도 대문자로 들어가게 해 "안 맞는다"는 혼란을 없앤다 */
  const setUpper = (k: keyof typeof fields) => (e: React.ChangeEvent<HTMLInputElement>) =>
    setFields((f) => ({ ...f, [k]: e.target.value.toUpperCase() }));

  function fail(msg: string) {
    setStatus({ msg, ok: false });
    setNoticeDismissed(true);
  }

  function selectTab(t: Tab, focus = false) {
    // 보낸 요청의 결과(오류 문구)는 보낸 탭의 것이다 — 응답 전에 탭을 바꾸면 다른 탭에 엉뚱한 오류가 뜬다
    if (busyRef.current) return;
    if (t !== tab) {
      setTab(t);
      setStatus({ msg: "", ok: true });
      setNoticeDismissed(true);
    }
    if (focus) tabRefs.current[t]?.focus();
  }

  /** WAI-ARIA 탭 패턴 — 좌우 화살표·Home·End로 탭을 옮긴다(선택된 탭만 Tab 키로 들어온다) */
  function onTabKeyDown(e: React.KeyboardEvent<HTMLButtonElement>) {
    if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return; // Alt/Cmd+← 같은 브라우저 단축키는 그대로 둔다
    const i = TABS.findIndex(([t]) => t === tab);
    const last = TABS.length - 1;
    const next =
      e.key === "ArrowRight"
        ? (i + 1) % TABS.length
        : e.key === "ArrowLeft"
          ? (i - 1 + TABS.length) % TABS.length
          : e.key === "Home"
            ? 0
            : e.key === "End"
              ? last
              : -1;
    const target = TABS[next];
    if (!target) return;
    e.preventDefault();
    selectTab(target[0], true);
  }

  function finish(body: AuthResponse, withRecovery: boolean) {
    if (!body.usercode || !body.token) return;
    const account = { usercode: body.usercode, token: body.token };
    saveSession(account.usercode, account.token);
    if (withRecovery && body.recovery_key) {
      copyText(body.recovery_key); // 가입/복구 시점에 클립보드 저장 유도 (실패해도 무시)
      setPending({ account, recoveryKey: body.recovery_key });
    } else {
      onSignedIn(account);
    }
  }

  /** 제출 하나를 감싼다 — 기본 제출(페이지 이동)을 막고, 응답이 올 때까지 다음 제출을 받지 않는다 */
  const submit = (run: () => Promise<void>) => async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    try {
      await run();
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  async function login() {
    const uc = fields.usercode.trim().toUpperCase();
    const pin = fields.loginPin.trim();
    if (!/^[A-Z0-9]{4}$/.test(uc) || !/^\d{4}$/.test(pin)) {
      fail("유저코드 4자리와 숫자 암호 4자리를 입력하세요.");
      return;
    }
    const body = await postJson("/api/login", { usercode: uc, password: pin });
    if (body?.ok && body.token) finish(body, false);
    else fail(body?.error || "유저코드 또는 암호가 올바르지 않습니다.");
  }

  async function signup() {
    const invite = fields.invite.trim();
    const pin = fields.signupPin.trim();
    // 초대코드는 여기서 검사하지 않는다 — 가입 모드(invite·open·closed)는 서버만 안다. open이면 비워도
    // 가입되고, invite·closed면 서버의 403 메시지가 아래 status로 그대로 뜬다.
    if (!/^\d{4}$/.test(pin)) {
      fail("암호는 숫자 4자리여야 합니다.");
      return;
    }
    const body = await postJson("/api/signup", { invite, password: pin });
    if (body?.ok) finish(body, true);
    else fail(body?.error || "가입 실패");
  }

  async function recover() {
    const key = fields.recovery.trim();
    const pin = fields.recoverPin.trim();
    if (!key) {
      fail("복구키를 입력하세요.");
      return;
    }
    if (!/^\d{4}$/.test(pin)) {
      fail("새 암호는 숫자 4자리여야 합니다.");
      return;
    }
    const body = await postJson("/api/recover", { recovery_key: key, password: pin });
    if (body?.ok) finish(body, true);
    else fail(body?.error || "복구 실패");
  }

  if (pending) {
    return (
      <RecoveryModal
        usercode={pending.account.usercode}
        recoveryKey={pending.recoveryKey}
        onDone={() => onSignedIn(pending.account)}
      />
    );
  }

  return (
    // auth-view: 로그인 화면은 본 화면보다 좁게 잡는다 — 입력이 몇 칸뿐이라 넓으면 휑하게 늘어진다
    <div className="auth-view">
      <div className="auth-hero">
        <svg className="beanmark" viewBox="0 0 48 48" aria-hidden="true">
          <ellipse
            cx="24"
            cy="24"
            rx="14"
            ry="19"
            fill="none"
            stroke="currentColor"
            strokeWidth="3"
            transform="rotate(20 24 24)"
          />
          <path
            d="M18 8C28 18 20 30 30 40"
            fill="none"
            stroke="currentColor"
            strokeWidth="3"
            transform="rotate(20 24 24)"
          />
        </svg>
        <h1>랩 (LAB)</h1>
        <p>
          원두를 등록하고 QR 라벨을 만드는 공간입니다.
          <br />
          QR 스캔 조회는 로그인 없이 누구나 가능합니다.
        </p>
      </div>
      {/* 여기 온 이유 — 탭을 바꾸거나 다른 오류가 나면 지운다(그 오류 위에 남으면 원인을 헷갈린다) */}
      {notice && !noticeDismissed && <p className="auth-notice">{notice}</p>}
      <div className="card">
        <div className="tabs" id="auth-tabs" role="tablist" aria-label="인증 방법">
          {TABS.map(([t, label]) => (
            <button
              key={t}
              ref={(el) => {
                tabRefs.current[t] = el;
              }}
              type="button"
              role="tab"
              id={`auth-tab-${t}`}
              aria-selected={tab === t}
              aria-controls={`auth-panel-${t}`}
              tabIndex={tab === t ? 0 : -1}
              className={tab === t ? "active" : ""}
              onClick={() => selectTab(t)}
              onKeyDown={onTabKeyDown}
            >
              {label}
            </button>
          ))}
        </div>

        {tab === "login" && (
          <form
            role="tabpanel"
            id="auth-panel-login"
            aria-labelledby="auth-tab-login"
            onSubmit={submit(login)}
            noValidate
          >
            <div className="row2">
              <div className="field">
                <label htmlFor="login-usercode">유저코드</label>
                <input
                  id="login-usercode"
                  name="username"
                  type="text"
                  className="upper"
                  maxLength={4}
                  placeholder="ABCD"
                  autoComplete="username"
                  autoCapitalize="characters"
                  spellCheck={false}
                  value={fields.usercode}
                  onChange={setUpper("usercode")}
                />
              </div>
              <PinField
                id="login-pin"
                label="암호 (숫자 4자리)"
                autoComplete="current-password"
                value={fields.loginPin}
                onChange={setField("loginPin")}
              />
            </div>
            <div className="btnrow">
              <button type="submit" className="primary" disabled={busy}>
                이 브라우저에 로그인
              </button>
            </div>
          </form>
        )}

        {tab === "signup" && (
          <form
            role="tabpanel"
            id="auth-panel-signup"
            aria-labelledby="auth-tab-signup"
            onSubmit={submit(signup)}
            noValidate
          >
            <div className="row2">
              <div className="field">
                <label htmlFor="signup-invite">초대코드 (받은 경우)</label>
                {/* 암호 칸이 있는 form에선 비밀번호 관리자가 off를 무시하고 앞 텍스트 칸을 아이디로 저장한다 —
                    초대코드·복구키는 1회용 값이라 one-time-code로 둬 아이디로 묶이지 않게 한다 */}
                <input
                  id="signup-invite"
                  type="text"
                  autoComplete="one-time-code"
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  placeholder="운영자에게 받은 초대코드"
                  value={fields.invite}
                  onChange={(e) => setField("invite")(e.target.value)}
                />
              </div>
              <PinField
                id="signup-pin"
                label="사용할 암호 (숫자 4자리)"
                autoComplete="new-password"
                value={fields.signupPin}
                onChange={setField("signupPin")}
              />
            </div>
            <div className="btnrow">
              <button type="submit" className="primary" disabled={busy}>
                가입 — 유저코드 발급
              </button>
            </div>
            <p className="hint">
              가입 직후 표시되는 <b>복구키가 계정을 되찾을 수 있는 유일한 수단</b>이니 오프라인에 꼭
              보관하세요.
            </p>
          </form>
        )}

        {tab === "recover" && (
          <form
            role="tabpanel"
            id="auth-panel-recover"
            aria-labelledby="auth-tab-recover"
            onSubmit={submit(recover)}
            noValidate
          >
            <p className="hint" style={{ margin: "0 0 10px" }}>
              가입 시 저장해둔 복구키로 새 암호를 설정하세요. 성공하면 복구키가 새로 발급됩니다.
            </p>
            <div className="row2">
              <div className="field">
                <label htmlFor="recover-key">복구키</label>
                <input
                  id="recover-key"
                  type="text"
                  className="upper"
                  placeholder="XXXX-XXXX-XXXX-XXXX-XXXX"
                  autoComplete="one-time-code"
                  autoCapitalize="characters"
                  spellCheck={false}
                  value={fields.recovery}
                  onChange={setUpper("recovery")}
                />
              </div>
              <PinField
                id="recover-pin"
                label="새 암호 (숫자 4자리)"
                autoComplete="new-password"
                value={fields.recoverPin}
                onChange={setField("recoverPin")}
              />
            </div>
            <div className="btnrow">
              <button type="submit" className="primary" disabled={busy}>
                복구키로 재설정
              </button>
            </div>
          </form>
        )}

        <div role="status" className={`status-line ${status.ok ? "ok" : "error"}`}>
          {status.msg}
        </div>
      </div>
    </div>
  );
}
