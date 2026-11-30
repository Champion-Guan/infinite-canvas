const preferenceKey = "guan:keep-generated-original:v1";

export function keepGeneratedOriginal() {
    return globalThis.localStorage?.getItem(preferenceKey) === "true";
}

export function setKeepGeneratedOriginal(keep: boolean) {
    globalThis.localStorage.setItem(preferenceKey, String(keep));
}
