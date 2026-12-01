import { WILDBERRIES_IMAGE_COUNTS, WILDBERRIES_PLATFORM, productPlatformRules, usesDefaultProductPlatformRules, type ProductParameterMetadata } from "./旧版参数规则";
import type { ProductImagePlan } from "./商品提示词规则";
import { productImageLanguageRequirement } from "./商品图片语言";

export function customProductMainImageCount(metadata: ProductParameterMetadata) {
    const scope = { ...metadata, productPlatform: metadata.productPlatform || WILDBERRIES_PLATFORM };
    if (usesDefaultProductPlatformRules(scope)) return undefined;
    return explicitProductMainImageCount(productPlatformRules(scope));
}

export function explicitProductMainImageCount(rules: string) {
    // Free-form rules can contain ranges, limits, or several conflicting instructions.
    // Only a standalone, unambiguous quantity is suitable for an exact check.
    const clauses = rules.normalize("NFKC").split(/[(),，、;；。\n]/);
    const counts = new Set<number>();
    for (const clause of clauses) {
        const match = clause.match(/^\s*主图\s*:?\s*(\d+|[零一二两三四五六七八九十])\s*张\s*$/);
        if (!match) continue;
        const digits = "零一二三四五六七八九十";
        const count = match[1] === "两" ? 2 : digits.includes(match[1]) ? digits.indexOf(match[1]) : Number(match[1]);
        if (Number.isSafeInteger(count)) counts.add(count);
    }
    return counts.size === 1 ? [...counts][0] : undefined;
}

export function assignedVariantMainImages<T extends {kind: string; name: string; delivery: unknown}>(
    images: readonly T[], variants: readonly {id: string; name: string}[],
) {
    const mains = images.filter(image => image?.kind === "main");
    if (mains.length < 2 || mains.length !== variants.length) return undefined;
    const delivery = JSON.stringify(mains[0].delivery);
    const assignments = new Map<T, string>();
    for (const image of mains) {
        if (typeof image.name !== "string" || JSON.stringify(image.delivery) !== delivery) return undefined;
        const owners = variants.filter(variant => {
            const name = variant.name.trim();
            const title = image.name.trim();
            if (!name) return false;
            if (title.startsWith(name) && /^[\s|｜·:：-]*主图(?:$|[\s|｜·:：-])/.test(title.slice(name.length))) return true;
            const afterMain = title.match(/^主图[\s|｜·:：-]+(.+)$/)?.[1];
            return Boolean(afterMain?.startsWith(name) && /^(?:$|[\s|｜·:：-])/.test(afterMain.slice(name.length)));
        });
        if (owners.length !== 1) return undefined;
        assignments.set(image, owners[0].id);
    }
    return new Set(assignments.values()).size === variants.length ? assignments : undefined;
}

export function remapMainImageKeys<T extends {imageKeys: string[]}>(fields: readonly T[], keys: ReadonlyMap<string, string>) {
    return fields.map(field => ({ ...field, imageKeys: [...new Set(field.imageKeys.map(key => keys.get(key) ?? key))] }));
}

export function validateCustomProductMainImages(images: readonly {kind: string}[], expected: number | undefined) {
    if (expected === undefined || !images.length) return;
    const actual = images.filter(image => image.kind === "main").length;
    if (actual !== expected)
        throw Error(`本次平台规则要求每款 ${expected} 张主图，方案会为每款生成 ${actual} 张。请按每款的主图张数重新策划；原有卡片已保留。`);
}

// 渠道约定只在本次任务中传入，不进入通用角色。
export function productPlanningRequirements(metadata: ProductParameterMetadata) {
    const platform = metadata.productPlatform || WILDBERRIES_PLATFORM;
    const keywords = metadata.productBrief?.imageKeywords?.trim();
    return {
        platform, textLanguage: metadata.productLanguage || "",
        briefInterpretation: "facts.supplement 是用户填写的商品资料与制作要求，可包含全部商品信息，不要求用户另填结构化表单。与 brief、variables 和已附图片在本次策划请求中一并理解，不增加单独的资料提取步骤。用户原文与手填字段都保留，不自动覆盖字段。区分明确商品事实、图片可见外观、制作要求与未经证实的营销愿望；尺寸、材质、数量及性能不得从外观猜测。原文与详细资料冲突时不得静默选择其一，销售款式、包装数量等真实性关键冲突列为待确认；仅在无法确定实际销售商品时暂停出图并追问，其他缺失按保守方案继续。按每张图用途分配要求，例如主图简洁、尺寸图标注尺寸；不要把整段原文复制到每张提示词。平台规则与文字语言使用本次明确选项，原文有冲突时列明待确认。",
        imageTextLanguageRequirement: productImageLanguageRequirement(metadata.productLanguage),
        imageTextPlanning: "逐张按图片用途决定必要文字，不展示用户关键词不等于无字。数量或套装图可清晰标注已确认的总数、单品数量与配件名称，尺寸图可标注真实数值和单位，其他图片可按需要提供简洁说明；文字、字体层级与位置都写入该图完整提示词。不得编造未提供的数量或参数，也不要求每张图都加字。",
        imageKeywordRequirement: keywords ? {
            text: keywords,
            selection: "由AI根据整套图片分工、买家问题、构图留白和渠道要求选择适合展示关键词的图片，不要求每张图片都展示，也不把全部关键词重复堆到每张图。未选中关键词的图片仍可按用途添加总数、尺寸等必要文字。",
            rendering: "关键词是要在图片中实际显示的文字，不只是策划主题或隐藏描述。为选中图片在双语designSegments中写明具体上图文字、字体风格与字重、字号层级、颜色对比、构图位置、对齐与安全留白；程序将其直接拼入实际生图正文并生成排版说明，不能仅留作后期排版建议。",
            language: "普通关键词按本次图片文字语言准确表达，不改变原意；未指定语言时保留原文。品牌名、产品名、型号、数字和单位保留。中英文提示词引用相同的实际上图文字。",
        } : null,
        channelRules: productPlatformRules({ ...metadata, productPlatform: platform }),
        production: platform === WILDBERRIES_PLATFORM && usesDefaultProductPlatformRules({ ...metadata, productPlatform: platform }) ? {
            mainAndCarousel: { count: WILDBERRIES_IMAGE_COUNTS.main + WILDBERRIES_IMAGE_COUNTS.carousel,
                mainCount: WILDBERRIES_IMAGE_COUNTS.main, carouselCount: WILDBERRIES_IMAGE_COUNTS.carousel,
                width: 1800, height: 2400, format: "png", maxMB: 10, overlayText: "as-needed", promotionalLabels: false },
            rich: { required: true, count: WILDBERRIES_IMAGE_COUNTS.rich, width: 800, height: 500, format: "png", maxMB: 5, video: false },
            main: "完整展示实际销售商品或套装；细节图可按需要展示局部，不误导整体结构和数量。",
        } : null,
        instructions: "channelRules 是该平台统一保存的全局规则，按其中明确的分类、数量、尺寸和格式制作，不套用旧卡片或旧默认规则。production 非空时按其结构化规格输出完整方案；production 为空时优先使用 channelRules，未指定的类型与数量再根据商品事实决定。每个选中变体沿用同一套图片分工。未给出的渠道规格不得套用其他平台规则；必要制作假设列入 assumptions。每个变体使用其专属照片与事实，共用图片分工和风格，不能混用颜色、尺寸、数量或款式。输出格式及文件大小需要导出后检查。",
    };
}

export function validateProductPlanRequirements(plan: ProductImagePlan, metadata: ProductParameterMetadata) {
    validateCustomProductMainImages(plan.images, customProductMainImageCount(metadata));
    if ((metadata.productPlatform || WILDBERRIES_PLATFORM) !== WILDBERRIES_PLATFORM
        || !usesDefaultProductPlatformRules({ ...metadata, productPlatform: metadata.productPlatform || WILDBERRIES_PLATFORM }) || !plan.images.length) return;
    if (!plan.images.some(image => image.kind === "main") || !plan.images.some(image => image.kind === "rich"))
        throw Error("本次 Wildberries 制作需求包含主图和富内容，请重新策划。");
    for (const image of plan.images) {
        const expected = image.kind === "rich" ? [800, 500, 5] : [1800, 2400, 10];
        if (image.delivery.width !== expected[0] || image.delivery.height !== expected[1]
            || image.delivery.format !== "png" || image.delivery.maxMB !== expected[2])
            throw Error(`“${image.name}”不符合本次任务提供的交付要求，请重新策划。`);
    }
    const counts = { main: 0, carousel: 0, rich: 0 };
    for (const image of plan.images) counts[image.kind]++;
    if (Object.entries(WILDBERRIES_IMAGE_COUNTS).some(([kind, count]) => counts[kind as keyof typeof counts] !== count)) {
        const { main, carousel, rich } = WILDBERRIES_IMAGE_COUNTS;
        throw Error(`本次 Wildberries 图片数量不符合要求：主图${main}张、轮播图${carousel}张（共${main + carousel}张），另含富内容${rich}张，共${main + carousel + rich}张；原有卡片已保留。模型返回主图${counts.main}张、轮播图${counts.carousel}张、富内容${counts.rich}张。`);
    }
}
