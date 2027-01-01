// 브라우저별 인쇄 안내 — 기기 판별과 연결 버튼 순서(#164).
import { afterEach, expect, test, vi } from "vitest";
import { isIOS, transportOrder, watchPrintSupport } from "./niimbot";

const UA = {
  iphoneSafari:
    "Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.5 Mobile/15E148 Safari/604.1",
  iphoneChrome:
    "Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/148.0.0.0 Mobile/15E148 Safari/604.1",
  macSafari:
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.5 Safari/605.1.15",
  androidChrome:
    "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/148.0.0.0 Mobile Safari/537.36",
};

test("iPhone은 브라우저와 무관하게, iPad는 Mac이라고 말해도 알아본다", () => {
  expect(isIOS({ userAgent: UA.iphoneSafari, maxTouchPoints: 5 })).toBe(true);
  expect(isIOS({ userAgent: UA.iphoneChrome, maxTouchPoints: 5 })).toBe(true);
  expect(isIOS({ userAgent: UA.macSafari, maxTouchPoints: 5 })).toBe(true); // iPadOS 데스크톱 사이트
  expect(isIOS({ userAgent: UA.macSafari, maxTouchPoints: 0 })).toBe(false);
  expect(isIOS({ userAgent: UA.androidChrome, maxTouchPoints: 5 })).toBe(false);
});

test("폰·태블릿은 블루투스를, 데스크톱은 USB를 앞에 둔다", () => {
  expect(transportOrder({ userAgent: UA.androidChrome, maxTouchPoints: 5 })).toEqual(["bluetooth", "usb"]);
  expect(transportOrder({ userAgent: UA.iphoneSafari, maxTouchPoints: 5 })).toEqual(["bluetooth", "usb"]);
  expect(transportOrder({ userAgent: UA.macSafari, maxTouchPoints: 5 })).toEqual(["bluetooth", "usb"]); // iPadOS
  expect(transportOrder({ userAgent: UA.macSafari, maxTouchPoints: 0 })).toEqual(["usb", "bluetooth"]);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

test("확장 프로그램을 설치하고 몇 분 뒤에 블루투스가 생겨도 한 번 알리고 멈춘다", () => {
  vi.useFakeTimers();
  const nav: Record<string, unknown> = { userAgent: UA.iphoneSafari, maxTouchPoints: 5 };
  vi.stubGlobal("window", { isSecureContext: true });
  vi.stubGlobal("navigator", nav);
  const onFound = vi.fn();
  watchPrintSupport(onFound);
  vi.advanceTimersByTime(5 * 60_000);
  expect(onFound).not.toHaveBeenCalled();

  nav.bluetooth = {};
  vi.advanceTimersByTime(1000);
  expect(onFound).toHaveBeenCalledExactlyOnceWith({ usb: false, bluetooth: true, reason: "" });
  expect(vi.getTimerCount()).toBe(0);
});

test("인쇄 화면을 떠나면 더 지켜보지 않는다", () => {
  vi.useFakeTimers();
  watchPrintSupport(vi.fn())();
  expect(vi.getTimerCount()).toBe(0);
});
