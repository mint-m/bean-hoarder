// 덱 토스트(showToast)의 프레임 경합 검증 — 글은 다음 프레임(rAF)에 넣는데, 그 콜백이 늦게 돌면
// (같은 프레임에 연달아 부름, 백그라운드 탭에서 rAF가 미뤄짐) 지난 문구가 새 문구를 덮거나 숨긴 토스트에
// 글이 다시 써진다. 새 토스트·숨김 타이머가 앞 rAF를 취소하는 규칙을 여기서 고정한다.
// unit 프로젝트는 Node 환경이라, showToast가 쓰는 DOM 몇 가지와 rAF만 가짜로 넣는다.
import { afterEach, beforeEach, expect, test, vi } from "vitest";

interface FakeNode {
  className: string;
  textContent: string;
  attrs: Record<string, string>;
  classList: { add(c: string): void; remove(c: string): void; contains(c: string): boolean };
  setAttribute(k: string, v: string): void;
}

let appended: FakeNode[];
let frames: Map<number, () => void>;
let nextFrame: number;

function fakeNode(): FakeNode {
  const classes = new Set<string>();
  return {
    className: "",
    textContent: "",
    attrs: {},
    classList: {
      add: (c) => void classes.add(c),
      remove: (c) => void classes.delete(c),
      contains: (c) => classes.has(c),
    },
    setAttribute(k, v) {
      this.attrs[k] = v;
    },
  };
}

/** 붙은 토스트 노드 — 하나만 만들어 돌려 쓴다 */
function toastNode(): FakeNode {
  expect(appended).toHaveLength(1);
  return appended[0] as FakeNode;
}

/** 미뤄 둔 rAF 콜백을 한꺼번에 돌린다 — 브라우저가 다음 프레임을 그리는 순간 */
function flushFrames() {
  const pending = [...frames.values()];
  frames.clear();
  for (const cb of pending) cb();
}

async function loadToast() {
  vi.resetModules(); // toastNode·toastTimer·toastRaf는 모듈 전역 — 테스트마다 새로 받는다
  return (await import("./confirm-sheet")).showToast;
}

beforeEach(() => {
  appended = [];
  frames = new Map();
  nextFrame = 1;
  vi.useFakeTimers();
  vi.stubGlobal("document", {
    createElement: () => fakeNode(),
    body: { append: (n: FakeNode) => appended.push(n) },
  });
  vi.stubGlobal("requestAnimationFrame", (cb: () => void) => {
    const id = nextFrame++;
    frames.set(id, cb);
    return id;
  });
  vi.stubGlobal("cancelAnimationFrame", (id: number) => frames.delete(id));
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

test("토스트는 보인 뒤 다음 프레임에 글을 넣고, 시간이 지나면 숨기며 비운다", async () => {
  const showToast = await loadToast();
  showToast("삭제하지 못했습니다.", 1000);
  const node = toastNode();
  expect(node.attrs.role).toBe("alert");
  expect(node.classList.contains("show")).toBe(true);
  expect(node.textContent).toBe(""); // 같은 틱에 채운 글은 스크린리더가 놓친다
  flushFrames();
  expect(node.textContent).toBe("삭제하지 못했습니다.");
  vi.advanceTimersByTime(1000);
  expect(node.classList.contains("show")).toBe(false);
  expect(node.textContent).toBe("");
});

test("같은 프레임에 두 번 부르면 앞 콜백은 취소되고 마지막 문구만 남는다", async () => {
  const showToast = await loadToast();
  showToast("숨기기 서버 오류");
  showToast("삭제 서버 오류");
  const node = toastNode();
  expect(frames.size).toBe(1);
  flushFrames();
  expect(node.textContent).toBe("삭제 서버 오류");
});

test("rAF가 돌기 전에 숨김 타이머가 끝나면 문구가 뒤늦게 써지지 않는다", async () => {
  const showToast = await loadToast();
  showToast("처리하지 못했습니다.", 1000);
  vi.advanceTimersByTime(1000); // 백그라운드 탭 — 프레임은 아직 한 번도 그려지지 않았다
  expect(frames.size).toBe(0); // 숨김이 미뤄 둔 글쓰기를 취소했다
  flushFrames();
  const node = toastNode();
  expect(node.classList.contains("show")).toBe(false);
  expect(node.textContent).toBe("");
});

test("연달아 부르면 앞 숨김 타이머는 취소되고 마지막 호출의 시간만큼 보인다", async () => {
  const showToast = await loadToast();
  showToast("숨기기 서버 오류", 500);
  showToast("삭제 서버 오류", 1000);
  flushFrames();
  const node = toastNode();
  vi.advanceTimersByTime(500); // 앞 토스트의 타이머가 살아 있으면 여기서 새 토스트가 숨는다
  expect(node.classList.contains("show")).toBe(true);
  expect(node.textContent).toBe("삭제 서버 오류");
  vi.advanceTimersByTime(500);
  expect(node.classList.contains("show")).toBe(false);
});

test("보이는 토스트를 다시 부르면 같은 틱에 비우고 다음 프레임에 새 문구를 넣는다", async () => {
  const showToast = await loadToast();
  showToast("숨기기 서버 오류");
  flushFrames();
  const node = toastNode();
  expect(node.textContent).toBe("숨기기 서버 오류");
  showToast("삭제 서버 오류");
  expect(node.textContent).toBe(""); // 비우지 않고 바로 바꾸면 스크린리더가 새 문구를 놓친다
  flushFrames();
  expect(node.textContent).toBe("삭제 서버 오류");
});
