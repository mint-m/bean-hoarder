import { type Account, clearSession, migrateLegacyPin } from "@bnhd/session";
import { useCallback, useEffect, useRef, useState } from "react";
import AdminView from "./AdminView";
import AuthView from "./AuthView";
import SettingsMenu, { type AiQuota } from "./components/SettingsMenu";
import { clearAdminToken } from "./lib/admin-token";
import { api } from "./lib/api";
import { loadDevMode, saveDevMode } from "./lib/design";
import { bumpRestoring, createWriteGate, isRestoring, type Restoring } from "./lib/restoring";
import Workspace from "./Workspace";

const EXPIRED_NOTICE = "로그인이 만료되었습니다. 다시 로그인해 주세요.";

// 관리 화면의 주소는 해시(/lab/#admin)다. 경로(/lab/admin)로 두면 Pages가 매치 없는 경로를 조회 페이지에
// 주는 폴백(인쇄된 QR이 사는 길)이 가져가 버린다 — 해시는 서버를 거치지 않고 랩 안에서만 읽힌다.
// 주소가 있어야 새로고침해도 관리 화면에 머물고, 뒤로 가기가 등록 화면으로 돌아오고, 랜딩이 링크를 걸 수 있다.
const ADMIN_HASH = "#admin";
const wantsAdmin = () => location.hash === ADMIN_HASH;

/**
 * 주소의 원두 링크(`?edit=KEY` 수정 중·`?print=KEY` 덱의 재인쇄)를 지운다 — 로그아웃·다른 계정 로그인이 앞 사람의
 * 원두를 다시 열지 않게(등록 화면의 readDeepLink가 둘 다 읽는다)
 */
function dropDeepLinkParams(): void {
  const q = new URLSearchParams(location.search);
  if (!q.has("edit") && !q.has("print")) return;
  q.delete("edit");
  q.delete("print");
  const search = q.toString();
  history.replaceState(history.state, "", location.pathname + (search ? `?${search}` : "") + location.hash);
}

export default function App() {
  const [account, setAccount] = useState<Account | null>(null); // null = 세션 부트 중
  const [expired, setExpired] = useState(false);
  const [expiredUser, setExpiredUser] = useState(""); // 만료된 계정 — 로그인 화면이 유저코드를 미리 채운다
  // 설정 서랍은 보통 톱바 버튼으로 열지만, 인식이 부실했을 때 그 자리에서도 열 수 있어야 한다
  // (실패를 해결할 UI를 실패 안내 옆에 두는 규칙 — DESIGN.md §1).
  const [settingsOpen, setSettingsOpen] = useState(false);
  // 로그인 직후 /api/me 한 번 — 관리자면 진입점을 보이고, AI 한도는 설정 문구가 쓴다(#72).
  // 실패해도 등록 동선은 멀쩡하다 — 둘 다 "있으면 보여 주는" 정보다.
  const [me, setMe] = useState<{ is_admin: boolean; ai_quota: AiQuota } | null>(null);
  // /api/me의 상태 하나 — 로그아웃하면 loading으로 돌아가 다음 로그인이 이전 세션의 실패를 물려받지 않는다
  const [meStatus, setMeStatus] = useState<"loading" | "ok" | "error">("loading");
  const [meAttempt, setMeAttempt] = useState(0); // 실패 뒤 다시 묻는 계기
  // 오늘 남은 AI 대행 횟수 — /api/me와 /api/extract 두 곳에서 오고, 도착 순서가 보장되지 않는다(#103).
  // 그래서 값에 "언제 물어본 값인가"(at)를 붙여 더 새 쪽만 남긴다. me 안에 두면 me가 아직 없을 때 온 갱신이
  // 버려지고, 뒤늦게 도착한 /api/me의 옛 값이 새 값을 덮는다 — CI에서 실제로 그렇게 깨졌다.
  const [aiRemaining, setAiRemaining] = useState<{ value: number; at: number } | null>(null);
  const [beansVersion, setBeansVersion] = useState(0); // CSV 복원이 원두를 바꿀 때마다 오른다
  const [restoring, setRestoring] = useState<Restoring>({}); // 계정별로 도는 CSV 복원 요청 수
  const [writeGate] = useState(createWriteGate); // 같은 계정의 저장과 복원을 서로 배제한다
  // 지금 로그인한 계정 — 늦게 끝난 복원이 다시 읽기를 일으킬지 정한다(같은 계정이면 다시 로그인했어도 읽는다)
  const signedInUser = useRef<string | null>(null);
  const [adminRoute, setAdminRoute] = useState(wantsAdmin);
  const [devMode, setDevModeRaw] = useState(loadDevMode);
  const setDevMode = useCallback((next: boolean) => {
    saveDevMode(next);
    setDevModeRaw(next);
  }, []);
  const signedIn = !!account?.usercode && !!account?.token;
  signedInUser.current = signedIn && account ? account.usercode : null;
  // 관리 화면은 주소가 #admin이고 서버가 관리자라고 답했을 때만이다. 비관리자에겐 #admin이 아무 뜻도 없다.
  const view: "work" | "admin" = adminRoute && me?.is_admin ? "admin" : "work";

  // 뒤로·앞으로 가기와 주소창 편집을 따라간다
  useEffect(() => {
    const sync = () => setAdminRoute(wantsAdmin());
    window.addEventListener("hashchange", sync);
    window.addEventListener("popstate", sync);
    return () => {
      window.removeEventListener("hashchange", sync);
      window.removeEventListener("popstate", sync);
    };
  }, []);

  const openAdmin = useCallback(() => {
    if (wantsAdmin()) return;
    // 이 기록에 "등록에서 왔다"를 남긴다 — 돌아갈 때 새 기록을 쌓지 않고 뒤로 가게
    history.pushState({ fromWork: true }, "", ADMIN_HASH);
    setAdminRoute(true);
  }, []);

  const closeAdmin = useCallback(() => {
    if ((history.state as { fromWork?: boolean } | null)?.fromWork) return history.back(); // popstate가 상태를 맞춘다
    // 북마크·랜딩 링크로 바로 들어왔다 — 뒤가 랩이 아니므로 기록을 바꾸지 않고 해시만 지운다
    history.replaceState(null, "", location.pathname + location.search);
    setAdminRoute(false);
  }, []);

  useEffect(() => {
    // 구버전이 저장한 PIN이 있으면 세션 토큰으로 교환 (실패 시 로그인 화면)
    migrateLegacyPin().then(setAccount);
  }, []);

  useEffect(() => {
    document.body.classList.toggle("signed-in", signedIn);
  }, [signedIn]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: meAttempt는 값이 아니라 "다시 물어라"는 계기다
  useEffect(() => {
    if (!signedIn || !account) {
      setMe(null);
      setMeStatus("loading");
      setAiRemaining(null);
      return;
    }
    let alive = true;
    setMeStatus("loading");
    const askedAt = performance.now(); // 이 응답은 "이 시각 이후의 서버 상태"다
    api<{ is_admin: boolean; ai_quota: AiQuota }>("/api/me", account.token).then((res) => {
      if (!alive) return;
      if (res.body?.ok) {
        const { is_admin, ai_quota } = res.body;
        setMe({ is_admin, ai_quota });
        // 묻는 사이에 AI 대행 응답이 먼저 왔다면 그쪽이 더 새 값이다
        setAiRemaining((prev) =>
          prev && prev.at > askedAt ? prev : { value: ai_quota.remaining, at: askedAt },
        );
        setMeStatus("ok");
      } else setMeStatus("error");
    });
    return () => {
      alive = false;
    };
  }, [signedIn, account, meAttempt]);

  // 한 번 실패하면 관리 진입점이 새로고침 전까지 안 보였다 — 실패해 있는 동안만, 탭으로 돌아올 때 다시 묻는다
  useEffect(() => {
    if (meStatus !== "error") return;
    const retry = () => {
      if (document.visibilityState === "visible") setMeAttempt((n) => n + 1);
    };
    document.addEventListener("visibilitychange", retry);
    return () => document.removeEventListener("visibilitychange", retry);
  }, [meStatus]);

  // 비관리자가 #admin으로 왔다 — 뜻 없는 주소를 남겨 두지 않는다(서버가 답한 뒤에만 판단한다)
  useEffect(() => {
    if (adminRoute && me && !me.is_admin) {
      history.replaceState(null, "", location.pathname + location.search);
      setAdminRoute(false);
    }
  }, [adminRoute, me]);

  // 서버가 세션을 거부했다(만료 90일 경과, 또는 다른 기기에서 로그아웃해 폐기됨).
  // 토큰이 남아 있어도 아무것도 저장할 수 없으므로 지우고 로그인 화면으로 돌린다 —
  // 예전엔 이 경로가 없어서 목록이 빈 화면이 되고 저장할 때마다 "인증 실패 — 유저코드와
  // 암호를 확인하세요"만 떴다(방금 아무것도 입력하지 않았는데도).
  // ⚠️ useCallback으로 신원을 고정할 것 — 매 렌더 새 함수가 되면 Workspace의 call →
  // refreshList/refreshLogos → useEffect가 끝없이 재실행된다.
  // 쓰던 원두 폼은 Workspace가 내려가면서 탭에 보관하고, 같은 계정으로 다시 로그인하면 되살린다(lib/draft.ts).
  // 스스로 로그아웃하면 주소의 원두 링크를 지운다 — 다음에 이 탭으로 들어오는 사람이 이 원두의 화면으로
  // 끌려가지 않게. 로그아웃 순간에 바로 지우면, 막 도착한 목록으로 원두를 여는 등록 화면의 효과가 아직 남아 있다가
  // 주소를 되살린다 — 그래서 등록 화면이 내려간 뒤(로그아웃을 반영한 렌더의 효과)에 지운다.
  // 로그아웃마다 번호를 올려 효과를 깨운다 — 로그인 여부만 보면, 이미 로그인 화면인 채로(만료가 먼저 온 경우)
  // 로그아웃이 끝났을 때 효과가 다시 돌지 않는다.
  const [signOutSeq, setSignOutSeq] = useState(0);
  const handledSignOut = useRef(0);
  // 로그아웃 중(서버 세션 폐기를 기다리는 동안) — 그 사이 다른 요청이 받은 401은 만료가 아니다
  const signingOut = useRef(false);
  useEffect(() => {
    if (signedIn || handledSignOut.current === signOutSeq) return;
    handledSignOut.current = signOutSeq;
    signingOut.current = false;
    dropDeepLinkParams();
  }, [signedIn, signOutSeq]);

  const handleSessionExpired = useCallback(() => {
    // 이미 로그인 화면이거나 스스로 나가는 중이다 — 병렬 요청의 두 번째 401이 만료 계정을 지우거나, 로그아웃
    // 도중·직후에 온 401이 "만료" 안내를 띄우지 않게
    if (!signedInUser.current || signingOut.current) return;
    setExpiredUser(signedInUser.current);
    signedInUser.current = null; // 다음 렌더 전에 같은 틱에 온 401도 여기서 멈추게
    clearSession();
    clearAdminToken(); // 관리 토큰도 함께 — 같은 탭에서 다시 로그인했을 때 키 없이 열리지 않게
    setAccount({ usercode: "", token: "" });
    setExpired(true);
    setSettingsOpen(false); // 서랍 안(CSV 백업)에서 만료를 만나도 로그인 화면 위에 서랍이 남지 않게
  }, []);

  // AI 대행을 쓸 때마다 서버가 남은 횟수를 준다 — 지금 막 받은 값이라 언제나 가장 새 값이다(#103).
  const handleAiRemaining = useCallback((remaining: number) => {
    setAiRemaining({ value: remaining, at: performance.now() });
  }, []);

  const handleSignedIn = useCallback(
    (next: Account) => {
      // 만료된 계정이 아닌 다른 계정으로 들어왔다 — 앞 계정이 고치던 원두의 주소를 물려받지 않는다
      // (같은 계정이면 남겨 둔다: 그 원두를 다시 열어 고치던 값을 되살린다)
      if (expired && next.usercode !== expiredUser) dropDeepLinkParams();
      signingOut.current = false; // 새 세션이다 — 아직 안 끝난 앞 로그아웃이 이 세션을 지우지 않게(아래 signOut)
      setExpired(false);
      setAccount(next);
    },
    [expired, expiredUser],
  );

  async function signOut() {
    // 한 번만 — 느린 망에서 버튼을 연타하면 폐기 요청이 여러 번 가고, 늦게 끝난 것이 그 사이 다시 로그인한
    // 세션까지 지웠다
    if (signingOut.current) return;
    signingOut.current = true;
    // 서버 세션 폐기는 최선 노력 — 실패해도 로컬 세션은 지운다
    try {
      await fetch("/api/session", {
        method: "DELETE",
        headers: { Authorization: `Bearer ${account?.token}` },
      });
    } catch (_e) {
      /* 무시 */
    }
    if (!signingOut.current) return; // 기다리는 사이 새로 로그인했다 — 그 세션은 건드리지 않는다
    clearSession();
    clearAdminToken(); // 관리 토큰도 함께 — 같은 탭에서 다시 로그인했을 때 키 없이 열리지 않게
    setSignOutSeq((n) => n + 1); // 주소의 원두 링크는 등록 화면이 내려간 뒤 지운다(위 효과)
    setAccount({ usercode: "", token: "" });
    setExpired(false); // 스스로 나간 것이지 만료가 아니다
    // 주소에 #admin이 남으면 로그인 화면 주소가 관리 화면이고, 관리자가 다시 로그인하면 등록 대신 관리로 간다 — 해시만 지운다
    if (wantsAdmin()) history.replaceState(null, "", location.pathname + location.search);
    setAdminRoute(false);
  }

  if (account === null) return null; // 세션 부트 중 — 깜빡임 방지

  return (
    <>
      <header className="topbar">
        <a className="wordmark" href="/">
          Bean-Hoarder<span>LAB</span>
        </a>
        <div className="topbar-right">
          {/* 원두를 찾고 관리하고 다시 찍는 일은 덱에서 시작한다(#141) */}
          {signedIn && (
            <a className="topbar-link" href="/deck">
              덱<span> →</span>
            </a>
          )}
          {signedIn && (
            <div className="acct-chip">
              <code>{account.usercode}</code>
              {/* 관리 화면에서는 "지금 여기"로만 표시한다 — 돌아가는 길은 본문의 "← 등록으로" 하나다 */}
              {me?.is_admin && (
                <button
                  type="button"
                  aria-current={view === "admin" ? "page" : undefined}
                  onClick={openAdmin}
                >
                  관리
                </button>
              )}
              <button type="button" onClick={signOut}>
                로그아웃
              </button>
            </div>
          )}
          <SettingsMenu
            key={account.usercode} // 계정이 바뀌면 이전 계정의 백업 결과 문구를 남기지 않는다
            account={signedIn ? account : null}
            onImported={() => {
              // 그 복원을 보낸 계정이 지금도 로그인해 있으면 다시 읽는다 — 다른 계정이면 그 원두와 상관없다
              if (signedInUser.current === account.usercode) setBeansVersion((n) => n + 1);
            }}
            writeGate={writeGate}
            onRestoring={(active) => setRestoring((prev) => bumpRestoring(prev, account.usercode, active))}
            onSessionExpired={handleSessionExpired}
            open={settingsOpen}
            setOpen={setSettingsOpen}
            aiQuota={me ? { ...me.ai_quota, remaining: aiRemaining?.value ?? me.ai_quota.remaining } : null}
            showDevToggle={Boolean(me?.is_admin || devMode)}
            devMode={devMode}
            setDevMode={setDevMode}
          />
        </div>
      </header>
      {signedIn && view === "admin" ? (
        <AdminView account={account} onBack={closeAdmin} onSessionExpired={handleSessionExpired} />
      ) : signedIn && adminRoute && meStatus === "loading" ? null : signedIn ? (
        <Workspace
          account={account}
          devMode={devMode}
          beansVersion={beansVersion}
          importing={isRestoring(restoring, account.usercode)}
          writeGate={writeGate}
          onSessionExpired={handleSessionExpired}
          onOpenSettings={() => setSettingsOpen(true)}
          onAiRemaining={handleAiRemaining}
        />
      ) : (
        <AuthView
          onSignedIn={handleSignedIn}
          notice={expired ? EXPIRED_NOTICE : ""}
          initialUsercode={expired ? expiredUser : ""}
        />
      )}
    </>
  );
}
