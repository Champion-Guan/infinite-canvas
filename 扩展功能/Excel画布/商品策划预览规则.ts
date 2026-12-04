import { Allow, parse } from "partial-json";
import type { CanvasNodeData } from "@/types/canvas";
import { isProductPlanningGroup, PRODUCT_BATCH_SLOT, PRODUCT_OUTLINE_SLOT } from "./商品策划分批";

type PreviewField = { label: string; text: string };
type PreviewPrompt = { chinese: string; english: string };
type PreviewImage = {
    name: string; kind: string; fields: PreviewField[]; prompt: PreviewPrompt;
    variants: { id: string; prompt: PreviewPrompt }[];
};
export type ProductPlanningPreview = { overview: PreviewField[]; images: PreviewImage[] };
const text = (value: unknown): string => typeof value === "string" ? value : "";
const record = (value: unknown): Record<string, unknown> =>
    value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
const list = (value: unknown): unknown[] => Array.isArray(value) ? value : [];
const fields = (value: Record<string, unknown>, definitions: [string, string][]): PreviewField[] =>
    definitions.flatMap(([key, label]) => text(value[key]) ? [{ label, text: text(value[key]) }] : []);
const segments = (value: unknown) => (Array.isArray(value) ? value : Object.values(record(value))).map(record);
function prompt(value: unknown): PreviewPrompt {
    const source = record(value), body = segments(source.segments), design = segments(source.designSegments);
    return {
        chinese: [text(source.chinese) || body.map(item => text(item.chinese)).join(""),
            design.map(item => text(item.chinese)).join("")].filter(Boolean).join("\n\n"),
        english: [text(source.english) || body.map(item => text(item.english)).join(""),
            design.map(item => text(item.english)).join("")].filter(Boolean).join("\n\n"),
    };
}

type PlanningPreviewEntry = { taskId: string; slotId: string; text: string };

export function selectProductPlanningPreview(
    node: CanvasNodeData, previews: ReadonlyMap<string, PlanningPreviewEntry> | null,
): PlanningPreviewEntry | null {
    if (!previews?.size) return null;
    const tasks = node.metadata?.gatewayGenerationTasks || [];
    for (let index = tasks.length - 1; index >= 0; index--) {
        const { slotId, taskId } = tasks[index];
        if (slotId !== "product-image-plan" && slotId !== PRODUCT_OUTLINE_SLOT && slotId !== PRODUCT_BATCH_SLOT
            && !isProductPlanningGroup(slotId)) continue;
        const preview = previews.get(taskId);
        if (preview?.slotId === slotId && preview.text) return preview;
    }
    return null;
}

// Partial JSON is display-only. Final validation and canvas writes stay in 商品策划请求.
export function readProductPlanningPreview(raw: string): ProductPlanningPreview {
    let value: Record<string, unknown>;
    try {
        const source = raw.trimStart().replace(/^```(?:json)?\s*/i, "");
        value = record(parse(source, Allow.STR | Allow.OBJ | Allow.ARR));
    } catch { return { overview: [], images: [] }; }
    const overview = [
        ...fields(record(value.overview), [
            ["buyers", "目标买家"], ["sellingPoints", "核心卖点"], ["concerns", "购买顾虑"],
            ["consistency", "一致性约束"], ["sequence", "图片顺序与分工"],
        ]),
        ...fields(value, [["style", "视觉风格"]]),
        ...(["assumptions", "pendingFacts"] as const).flatMap(key => {
            const content = list(value[key]).map(text).filter(Boolean).join("\n");
            return content ? [{ label: key === "assumptions" ? "制作假设" : "待确认", text: content }] : [];
        }),
    ];
    const kinds: Record<string, string> = { main: "主图", carousel: "轮播图", rich: "富内容" };
    const images = list(value.images).map(entry => {
        const image = record(entry), kind = text(image.kind);
        return {
            name: text(image.name), kind: Object.hasOwn(kinds, kind) ? kinds[kind] : "",
            fields: fields(image, [
                ["buyerQuestion", "买家问题"], ["evidence", "商品依据"], ["composition", "画面与构图"],
                ["constraints", "禁止改动"], ["designDirection", "设计说明"], ["copyLayout", "图片文字与排版"], ["checks", "人工检查"],
            ]),
            prompt: prompt(image.prompt),
            variants: Object.entries(record(image.variants)).map(([id, value]) => ({ id, prompt: prompt(value) })),
        };
    }).filter(image => image.name || image.kind || image.fields.length || image.prompt.chinese || image.variants.length);
    const batchImages = list(value.prompts).map(record).flatMap(entry => {
        const content = prompt(entry.prompt ?? entry.patch);
        if (!content.chinese && !content.english) return [];
        const id = text(entry.variantId);
        return [{
            name: text(entry.key), kind: "", fields: [],
            prompt: id ? { chinese: "", english: "" } : content,
            variants: id ? [{ id, prompt: content }] : [],
        }];
    });
    return { overview, images: [...images, ...batchImages] };
}
