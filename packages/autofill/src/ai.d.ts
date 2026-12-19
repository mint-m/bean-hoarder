// ai.js의 타입 선언 — 브라우저(랩)와 서버(api)가 같은 모듈을 쓰므로 선언도 패키지 안에 둔다
// (각 앱이 따로 손으로 선언하면 갈라진다).
export declare const AI_MODELS: string[];
export declare function shouldTryNextModel(status: number): boolean;
export declare const AI_ENDPOINT: string;
export declare const AI_MAX_CHARS: number;
export declare const AI_MAX_OUTPUT_TOKENS: number;
export declare const AI_VALUE_MAX: number;
export declare const AI_FIELD_KEYS: string[];
export declare const AI_RESPONSE_SCHEMA: {
  type: "object";
  properties: Record<string, { type: "string" }>;
  propertyOrdering: string[];
};
export declare const PAGE_START: string;
export declare const PAGE_END: string;
export declare const AI_EXAMPLE_INPUT: string;
export declare const AI_EXAMPLE_OUTPUT: Record<string, string>;
export declare const AI_PROMPT: string;
export declare function aiRequestBody(text: string): {
  systemInstruction: { parts: { text: string }[] };
  contents: { role: "user"; parts: { text: string }[] }[];
  generationConfig: {
    responseMimeType: string;
    responseSchema: typeof AI_RESPONSE_SCHEMA;
    temperature: number;
    maxOutputTokens: number;
  };
};
export declare function parseAiResponse(body: unknown): Record<string, string>;
