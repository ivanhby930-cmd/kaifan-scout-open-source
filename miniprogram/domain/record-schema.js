const RECORD_TYPES = [
  { value: "site", label: "选址侦察", shortLabel: "选址", code: "址" },
  { value: "mode", label: "模式细节", shortLabel: "模式", code: "模" },
  { value: "product", label: "产品 / 菜品", shortLabel: "菜品", code: "菜" },
  { value: "object", label: "器物与氛围", shortLabel: "器物", code: "器" },
  { value: "idea", label: "灵感闪记", shortLabel: "灵感", code: "记" },
];

const STATUSES = [
  { value: "inbox", label: "待整理" },
  { value: "to_verify", label: "待验证" },
  { value: "organized", label: "已整理" },
  { value: "archived", label: "已归档" },
];

const SOURCE_TYPES = [
  "现场观察",
  "店员表述",
  "顾客表述",
  "菜单价签",
  "网络资料",
  "个人推测",
];

const CONFIDENCE_LEVELS = ["高", "中", "低"];
const ESTIMATE_SOURCES = [
  "实地确认",
  "个人观察估算",
  "菜单推算",
  "店员表述",
  "物业资料",
  "网络资料",
  "AI / 行业数据估算",
  "未知",
];
const TRANSCRIPT_STATUSES = ["pending", "done", "failed", "edited"];
const KNOWLEDGE_SOURCE_PLATFORMS = [
  "抖音",
  "哔哩哔哩",
  "快手",
  "微信公众号",
  "网页",
  "其他",
];
const KNOWLEDGE_EVIDENCE_LEVELS = [
  "作者原始内容",
  "官方 / 授权切片",
  "第三方转述",
  "媒体报道",
  "待核验",
];

const DINING_CATEGORIES = [
  {
    value: "中式正餐",
    minorCategories: [
      "江西小炒",
      "湘式小炒",
      "川式小炒",
      "粤式小炒",
      "贵州小炒",
      "云南小炒",
      "其他地方小炒",
      "川菜",
      "粤菜",
      "江浙菜",
      "湘菜",
      "东北菜",
      "京菜",
      "鲁菜",
      "徽菜",
      "西北菜",
      "云贵菜",
      "闽菜",
      "其他中式正餐",
    ],
  },
  {
    value: "小吃快餐",
    minorCategories: [
      "现炒快餐 / 盖码饭",
      "砂锅菜",
      "石锅拌饭",
      "煲仔饭",
      "其他米饭快餐",
      "面馆",
      "米粉 / 米线",
      "西式快餐",
      "卤味熟食",
      "麻辣烫 / 冒菜",
      "特色小吃",
      "饺子 / 馄饨",
      "包点",
      "饼类",
      "粥品",
      "凉皮 / 肉夹馍",
      "生煎 / 锅贴",
      "其他小吃快餐",
    ],
  },
  {
    value: "火锅",
    minorCategories: [
      "川渝火锅",
      "北派火锅",
      "粤式火锅",
      "小火锅",
      "自助火锅",
      "酸汤 / 酸菜火锅",
      "鲜切牛肉火锅",
      "菌菇 / 山野火锅",
      "其他火锅",
    ],
  },
  {
    value: "烧烤",
    minorCategories: [
      "烤串",
      "烤肉",
      "自助烧烤",
      "其他烧烤",
    ],
  },
  {
    value: "现制饮品",
    minorCategories: [
      "茶饮",
      "咖啡",
      "养生茶饮",
      "果蔬饮",
      "其他饮品",
    ],
  },
  {
    value: "烘焙甜品",
    minorCategories: [
      "面包烘焙",
      "新中式烘焙",
      "单品烘焙",
      "甜品",
      "其他烘焙甜品",
    ],
  },
  {
    value: "西餐",
    minorCategories: [
      "牛排",
      "披萨",
      "汉堡",
      "意面 / 西式简餐",
      "西式轻食",
      "其他西餐",
    ],
  },
  {
    value: "亚洲料理",
    minorCategories: [
      "日本料理",
      "韩国料理",
      "东南亚料理",
      "南亚 / 中东料理",
      "其他亚洲料理",
    ],
  },
  {
    value: "特色品类",
    minorCategories: [
      "烤鱼",
      "酸菜鱼",
      "牛蛙",
      "小龙虾",
      "酒馆",
      "自助餐",
      "其他特色品类",
    ],
  },
];

const VENUE_TYPES = [
  "社区底商",
  "写字楼配套",
  "购物中心",
  "美食城 / 档口",
  "街边独立",
  "其他",
];

const PROPERTY_TO_VENUE = {
  "社区底商": "社区底商",
  "写字楼配套": "写字楼配套",
  "购物中心内": "购物中心",
  "美食城档口": "美食城 / 档口",
  "街边独立": "街边独立",
  "其他": "其他",
};

const FLOOR_LEVELS = [
  "B3 及以下",
  "B2",
  "B1",
  "1F",
  "2F",
  "3F",
  "4F",
  "5F",
  "6F 及以上",
  "跨层",
  "独栋 / 不适用",
  "未知",
];

function minorCategoriesFor(majorCategory) {
  const category = DINING_CATEGORIES.find((item) => item.value === majorCategory);
  return category ? [...category.minorCategories] : [];
}

function venueTypeFromProperty(propertyType) {
  return PROPERTY_TO_VENUE[propertyType] || "";
}

function propertyTypeFromVenue(venueType) {
  return Object.keys(PROPERTY_TO_VENUE)
    .find((propertyType) => PROPERTY_TO_VENUE[propertyType] === venueType) || "";
}

const ALL_MINOR_CATEGORIES = DINING_CATEGORIES
  .flatMap((item) => item.minorCategories)
  .filter((value, index, values) => values.indexOf(value) === index);

const COMMON_SECTIONS = [
  {
    id: "quick",
    title: "快速采集",
    description: "先留下原话、照片或录音，其他内容可以稍后补。",
    fields: [
      { path: "title", label: "记录标题", control: "text", placeholder: "留空时自动从地点、店名或首句生成" },
      { path: "facts", label: "观察事实", control: "textarea", placeholder: "只写亲眼看到、亲耳听到或实际数到的内容" },
    ],
  },
  {
    id: "classification",
    title: "餐饮分类",
    description: "按店铺是什么、位于哪里建立档案；不替代选址、模式、菜品等观察类型。",
    fields: [
      { path: "classification.storeName", label: "店铺 / 铺位名称", control: "text", placeholder: "看到的店名，或候选铺位名称" },
      { path: "classification.majorCategory", label: "大品类", control: "select", options: DINING_CATEGORIES.map((item) => item.value) },
      { path: "classification.minorCategory", label: "小品类", control: "select", options: ALL_MINOR_CATEGORIES, dependsOn: "classification.majorCategory" },
      { path: "classification.venueType", label: "位置类型", control: "select", options: VENUE_TYPES },
      { path: "classification.floorLevel", label: "楼层", control: "select", options: FLOOR_LEVELS },
    ],
  },
  {
    id: "store-snapshot",
    title: "店铺空间与菜单估算",
    description: "只填现场能判断的内容；数值单位固定显示，信息来源与可信度会一并保存。",
    fields: [
      { path: "storeSnapshot.space.areaMinSqm", label: "预估营业面积最小值", control: "number", unit: "㎡" },
      { path: "storeSnapshot.space.areaMaxSqm", label: "预估营业面积最大值", control: "number", unit: "㎡" },
      { path: "storeSnapshot.space.frontageWidthM", label: "门头展示面宽", control: "number", unit: "米" },
      { path: "storeSnapshot.space.depthM", label: "预估纵深", control: "number", unit: "米" },
      { path: "storeSnapshot.space.ceilingHeightM", label: "预估层高", control: "number", unit: "米" },
      { path: "storeSnapshot.space.source", label: "空间信息来源", control: "select", options: ESTIMATE_SOURCES },
      { path: "storeSnapshot.space.confidence", label: "空间信息可信度", control: "select", options: CONFIDENCE_LEVELS },
      { path: "storeSnapshot.menu.priceMin", label: "菜单最低价", control: "money" },
      { path: "storeSnapshot.menu.priceMax", label: "菜单最高价", control: "money" },
      { path: "storeSnapshot.menu.signatureDish1Name", label: "招牌菜一", control: "text", placeholder: "菜名" },
      { path: "storeSnapshot.menu.signatureDish1Price", label: "招牌菜一价位", control: "money" },
      { path: "storeSnapshot.menu.signatureDish2Name", label: "招牌菜二", control: "text", placeholder: "菜名" },
      { path: "storeSnapshot.menu.signatureDish2Price", label: "招牌菜二价位", control: "money" },
      { path: "storeSnapshot.menu.signatureDish3Name", label: "招牌菜三", control: "text", placeholder: "菜名" },
      { path: "storeSnapshot.menu.signatureDish3Price", label: "招牌菜三价位", control: "money" },
      { path: "storeSnapshot.menu.averageSpend", label: "预估客单价", control: "money", systemHint: "问不到时可留空，经营测算会参考菜单与招牌菜价位" },
      { path: "storeSnapshot.menu.source", label: "菜单信息来源", control: "select", options: ESTIMATE_SOURCES },
      { path: "storeSnapshot.menu.confidence", label: "菜单信息可信度", control: "select", options: CONFIDENCE_LEVELS },
    ],
  },
  {
    id: "context",
    title: "时间与地点",
    fields: [
      { path: "observedAt", label: "实际观察时间", control: "datetime" },
      { path: "location.name", label: "地点名称", control: "text", placeholder: "店铺、商圈或街道名称" },
      { path: "location.address", label: "详细地址", control: "text", placeholder: "可定位后手工修改" },
      { path: "location.latitude", label: "纬度", control: "number", unit: "°", systemHint: "定位成功后自动填写，也可手工修正" },
      { path: "location.longitude", label: "经度", control: "number", unit: "°", systemHint: "定位成功后自动填写，也可手工修正" },
      { path: "sourceType", label: "信息来源", control: "select", options: SOURCE_TYPES },
    ],
  },
  {
    id: "thinking",
    title: "判断与验证",
    fields: [
      { path: "judgement", label: "个人判断", control: "textarea", placeholder: "它可能意味着什么？不要覆盖事实原文" },
      { path: "confidence", label: "判断信心", control: "select", options: CONFIDENCE_LEVELS },
      { path: "questions", label: "待验证问题", control: "string-list", placeholder: "下次还需要确认什么？" },
    ],
  },
  {
    id: "organize",
    title: "整理",
    fields: [
      { path: "status", label: "记录状态", control: "select", options: STATUSES.map((item) => item.value), optionLabels: STATUSES },
      { path: "tags", label: "标签", control: "tags", placeholder: "输入后回车，如 备选铺位" },
      { path: "relatedRecordIds", label: "关联记录", control: "relations" },
    ],
  },
];

const TYPE_SCHEMAS = {
  site: {
    label: "选址侦察",
    defaults: {
      site: {
        name: "",
        address: "",
        propertyType: "",
        area: { min: "", max: "", unit: "㎡" },
        rent: {
          monthly: "",
          transferFee: "",
          propertyFee: "",
          paymentTerms: "",
          rawText: "",
        },
        frontage: "",
        utilities: { exhaust: "", water: "", gas: "", power: "" },
        trafficSamples: [],
        competitorRecordIds: [],
        advantages: "",
        risks: "",
        revisit: "待定",
        propertyQuestions: [],
      },
    },
    sections: [
      {
        id: "site-base",
        title: "铺位基础",
        fields: [
          { path: "site.name", label: "选址名称", control: "text" },
          { path: "site.address", label: "选址地址", control: "text" },
          { path: "site.propertyType", label: "物业类型", control: "select", options: ["社区底商", "写字楼配套", "购物中心内", "美食城档口", "街边独立", "其他"] },
          { path: "site.area.min", label: "面积最小值", control: "number", unit: "㎡" },
          { path: "site.area.max", label: "面积最大值", control: "number", unit: "㎡" },
          { path: "site.rent.monthly", label: "月租", control: "money" },
          { path: "site.rent.transferFee", label: "转让费", control: "money" },
          { path: "site.rent.propertyFee", label: "物业费", control: "money" },
          { path: "site.rent.paymentTerms", label: "押付条件", control: "text", placeholder: "如押二付三" },
          { path: "site.rent.rawText", label: "租金条件原文", control: "textarea" },
          { path: "site.frontage", label: "门头宽度或可见性", control: "textarea" },
        ],
      },
      {
        id: "site-utilities",
        title: "经营条件",
        fields: [
          { path: "site.utilities.exhaust", label: "排烟", control: "text" },
          { path: "site.utilities.water", label: "上下水", control: "text" },
          { path: "site.utilities.gas", label: "燃气", control: "text" },
          { path: "site.utilities.power", label: "电力", control: "text" },
        ],
      },
      {
        id: "site-traffic",
        title: "人流观察",
        fields: [
          { path: "site.trafficSamples", label: "人流样本", control: "traffic-samples" },
        ],
      },
      {
        id: "site-review",
        title: "选址判断",
        fields: [
          { path: "site.competitorRecordIds", label: "周边竞品记录", control: "relations" },
          { path: "site.advantages", label: "优势", control: "textarea" },
          { path: "site.risks", label: "风险", control: "textarea" },
          { path: "site.revisit", label: "是否值得二看", control: "select", options: ["是", "否", "待定"] },
          { path: "site.propertyQuestions", label: "向中介或物业确认的问题", control: "string-list" },
        ],
      },
    ],
  },
  mode: {
    label: "模式细节",
    defaults: {
      mode: {
        storeName: "",
        siteRecordId: "",
        dimensions: [],
        description: "",
        problemSolved: "",
        evidence: "",
        advantages: "",
        tradeoffs: "",
        fit: "未判断",
        prerequisites: "",
        minExperiment: "",
      },
    },
    sections: [
      {
        id: "mode-detail",
        title: "模式拆解",
        fields: [
          { path: "mode.storeName", label: "被观察店铺名称", control: "text" },
          { path: "mode.siteRecordId", label: "关联位置或选址", control: "relation-one", relationType: "site" },
          { path: "mode.dimensions", label: "观察维度", control: "multi-select", options: ["点单方式", "计价方式", "取餐动线", "桌椅布局", "明档设计", "服务流程", "出餐组织", "收银与支付", "翻台与清台", "其他"] },
          { path: "mode.description", label: "模式原始描述", control: "textarea" },
          { path: "mode.problemSolved", label: "它解决了什么问题", control: "textarea" },
          { path: "mode.evidence", label: "可见证据", control: "textarea" },
          { path: "mode.advantages", label: "优势", control: "textarea" },
          { path: "mode.tradeoffs", label: "代价或副作用", control: "textarea" },
          { path: "mode.fit", label: "对现炒江西菜的适配度", control: "select", options: ["高", "中", "低", "未判断"] },
          { path: "mode.prerequisites", label: "成立前提", control: "textarea" },
          { path: "mode.minExperiment", label: "可尝试的最小实验", control: "textarea" },
        ],
      },
    ],
  },
  product: {
    label: "产品 / 菜品",
    defaults: {
      product: {
        name: "",
        sourceStore: "",
        cuisine: "",
        presentation: [],
        price: "",
        portion: "",
        taste: "",
        spicyLevel: "",
        ingredients: "",
        preparation: "",
        servingSpeed: "",
        standardizationDifficulty: "未判断",
        perceivedCost: "未判断",
        popularityEvidence: {
          menuRecommendation: "",
          tableFrequency: "",
          staffStatement: "",
          customerStatement: "",
          personalImpression: "",
        },
        learnings: "",
        reasonsNotToCopy: "",
        claim: "",
        claimBasis: "",
      },
    },
    sections: [
      {
        id: "product-base",
        title: "菜品与做法",
        fields: [
          { path: "product.name", label: "菜品或食材名称", control: "text" },
          { path: "product.sourceStore", label: "店铺名称或来源", control: "text" },
          { path: "product.cuisine", label: "所属菜系", control: "select", options: ["江西菜", "川菜", "湘菜", "粤菜", "融合菜", "其他"] },
          { path: "product.presentation", label: "呈现方式", control: "multi-select", options: ["小炒", "蒸菜", "炖罐", "凉菜", "主食", "汤品", "套餐", "其他"] },
          { path: "product.price", label: "售价", control: "money" },
          { path: "product.portion", label: "份量", control: "text" },
          { path: "product.taste", label: "口味", control: "text" },
          { path: "product.spicyLevel", label: "辣度", control: "select", options: ["不辣", "微辣", "中辣", "重辣", "未判断"] },
          { path: "product.ingredients", label: "食材构成", control: "textarea" },
          { path: "product.preparation", label: "制作或调味观察", control: "textarea" },
          { path: "product.servingSpeed", label: "出餐速度观察", control: "text" },
          { path: "product.standardizationDifficulty", label: "标准化难度", control: "select", options: ["低", "中", "高", "未判断"] },
          { path: "product.perceivedCost", label: "成本感知", control: "select", options: ["低", "中", "高", "未判断"] },
        ],
      },
      {
        id: "product-evidence",
        title: "欢迎度证据",
        description: "五类证据分别记录，不能用个人印象替代顾客或店员表述。",
        fields: [
          { path: "product.popularityEvidence.menuRecommendation", label: "菜单推荐", control: "textarea" },
          { path: "product.popularityEvidence.tableFrequency", label: "桌面出现频率", control: "textarea" },
          { path: "product.popularityEvidence.staffStatement", label: "店员表述", control: "textarea" },
          { path: "product.popularityEvidence.customerStatement", label: "顾客表述", control: "textarea" },
          { path: "product.popularityEvidence.personalImpression", label: "个人印象", control: "textarea" },
        ],
      },
      {
        id: "product-review",
        title: "借鉴判断",
        fields: [
          { path: "product.learnings", label: "值得借鉴点", control: "textarea" },
          { path: "product.reasonsNotToCopy", label: "不适合照搬的原因", control: "textarea" },
          { path: "product.claim", label: "判断标签", control: "text", placeholder: "如 必点、高毛利、低成本" },
          { path: "product.claimBasis", label: "判断依据", control: "textarea", placeholder: "填写判断标签时必须同时记录依据" },
        ],
      },
    ],
  },
  object: {
    label: "器物与氛围",
    defaults: {
      object: {
        category: "",
        material: "",
        size: "",
        color: "",
        usageFeel: "",
        source: "",
        price: { min: "", max: "", rawText: "", currency: "CNY" },
        brand: "",
        supplier: "",
        detailNotes: "",
        problemSolved: "",
        fit: "待验证",
        purchaseQuestions: [],
      },
    },
    sections: [
      {
        id: "object-detail",
        title: "器物与空间细节",
        fields: [
          { path: "object.category", label: "物品类别", control: "select", options: ["餐具", "桌椅", "灯光", "收银设备", "排烟系统", "门头材料", "其他"] },
          { path: "object.material", label: "材质", control: "text" },
          { path: "object.size", label: "尺寸", control: "text" },
          { path: "object.color", label: "颜色", control: "text" },
          { path: "object.usageFeel", label: "使用感", control: "textarea" },
          { path: "object.source", label: "来源店铺或网页", control: "text" },
          { path: "object.price.min", label: "最低价", control: "money" },
          { path: "object.price.max", label: "最高价", control: "money" },
          { path: "object.price.rawText", label: "价格原文", control: "text", placeholder: "如单只约 80—150 元，未核实" },
          { path: "object.price.currency", label: "币种", control: "select", options: ["CNY"] },
          { path: "object.brand", label: "品牌", control: "text" },
          { path: "object.supplier", label: "供应商", control: "text" },
          { path: "object.detailNotes", label: "图片和细节说明", control: "textarea" },
          { path: "object.problemSolved", label: "解决的问题", control: "textarea" },
          { path: "object.fit", label: "是否适合自己的店", control: "select", options: ["适合", "不适合", "待验证"] },
          { path: "object.purchaseQuestions", label: "采购前需要确认的问题", control: "string-list" },
        ],
      },
    ],
  },
  idea: {
    label: "灵感闪记",
    defaults: {
      idea: {
        text: "",
        temporaryTags: [],
        suggestedType: "",
        source: {
          platform: "",
          creator: "",
          title: "",
          url: "",
          publishedAt: "",
          evidenceLevel: "",
          locator: "",
        },
      },
    },
    sections: [
      {
        id: "idea-detail",
        title: "灵感原文",
        fields: [
          { path: "idea.text", label: "闪记文本", control: "textarea", placeholder: "先把想法原样留下" },
          { path: "idea.temporaryTags", label: "临时标签", control: "tags" },
          { path: "idea.suggestedType", label: "建议归类", control: "select", options: ["", "选址侦察", "模式细节", "产品 / 菜品", "器物与氛围"] },
        ],
      },
      {
        id: "idea-source",
        title: "公开内容来源",
        description: "记录公开视频、文章或直播切片的出处；第三方转述不能当作作者原话。",
        fields: [
          { path: "idea.source.platform", label: "来源平台", control: "select", options: KNOWLEDGE_SOURCE_PLATFORMS },
          { path: "idea.source.creator", label: "作者 / 账号", control: "text", placeholder: "如 勇哥餐饮创业说" },
          { path: "idea.source.title", label: "内容标题", control: "text" },
          { path: "idea.source.url", label: "公开链接", control: "text", placeholder: "粘贴可再次打开的公开页面链接" },
          { path: "idea.source.publishedAt", label: "发布 / 直播时间", control: "text", placeholder: "未知可留空" },
          { path: "idea.source.evidenceLevel", label: "来源层级", control: "select", options: KNOWLEDGE_EVIDENCE_LEVELS },
          { path: "idea.source.locator", label: "可核对位置", control: "text", placeholder: "如视频 03:20—04:10，或文章小标题" },
        ],
      },
    ],
  },
};

function schemaFor(type) {
  return TYPE_SCHEMAS[type] || null;
}

function editableFieldPaths(type) {
  const typeSchema = schemaFor(type);
  if (!typeSchema) return [];
  return [...COMMON_SECTIONS, ...typeSchema.sections]
    .flatMap((section) => section.fields)
    .map((field) => field.path);
}

function allEditableFieldPaths() {
  return RECORD_TYPES.reduce((result, item) => {
    result[item.value] = editableFieldPaths(item.value);
    return result;
  }, {});
}

module.exports = {
  RECORD_TYPES,
  STATUSES,
  SOURCE_TYPES,
  CONFIDENCE_LEVELS,
  ESTIMATE_SOURCES,
  KNOWLEDGE_SOURCE_PLATFORMS,
  KNOWLEDGE_EVIDENCE_LEVELS,
  TRANSCRIPT_STATUSES,
  DINING_CATEGORIES,
  VENUE_TYPES,
  FLOOR_LEVELS,
  minorCategoriesFor,
  venueTypeFromProperty,
  propertyTypeFromVenue,
  COMMON_SECTIONS,
  TYPE_SCHEMAS,
  schemaFor,
  editableFieldPaths,
  allEditableFieldPaths,
};
