const state = {
    defaultGraph: null,
    fullGraph: null,
    graph: null,
    ignored: {
        relations: [],
        adminGroups: []
    },
    channels: new Map,
    relationNodes: [],
    visibleChannels: [],
    visibleRelations: [],
    adminEdges: [],
    drawNodes: [],
    drawEdges: [],
    categories: [],
    selected: null,
    hover: null,
    transform: {
        x: 0,
        y: 0,
        k: 1
    },
    layoutVariant: 0,
    lastFitSignature: "",
    images: new Map,
    imageQueue: [],
    loadingImages: 0,
    imageConcurrency: 96,
    imageLoadSamples: [],
    needsDraw: true,
    lastLayoutSignature: "",
    previousMinCount: 2,
    previousIncludeIsolates: false,
    pendingSelectedChannelId: "",
    urlHydrating: false,
    simulation: null,
    layoutFrame: 0,
    mobileDefaultsApplied: false,
    viewMode: "2d",
    graph3d: null,
    graph3dEngineLoading: null,
    graph3dSignature: "",
    graph3dSprites: new Map,
    graph3dPointer: {
        x: 0,
        y: 0
    },
    graph3dLastObjectClick: 0
};

const els = {
    canvas: document.querySelector("#graph-canvas"),
    wrap: document.querySelector(".graph-wrap"),
    status: document.querySelector("#status"),
    filterSummary: document.querySelector("#filter-summary"),
    search: document.querySelector("#search"),
    searchClear: document.querySelector("#search-clear"),
    includeExternal: document.querySelector("#include-external"),
    includeIsolates: document.querySelector("#include-isolates"),
    adminOnly: document.querySelector("#admin-only"),
    activeOnly: document.querySelector("#active-only"),
    showRelationPoints: document.querySelector("#show-relation-points"),
    minCount: document.querySelector("#min-count"),
    minCountRange: document.querySelector("#min-count-range"),
    relationKind: document.querySelector("#relation-kind"),
    relationKindList: document.querySelector("#relation-kind-list"),
    categoryList: document.querySelector("#category-list"),
    categoriesAll: document.querySelector("#categories-all"),
    categoriesNone: document.querySelector("#categories-none"),
    externalWarning: document.querySelector("#external-warning"),
    reflow: document.querySelector("#reflow"),
    reset: document.querySelector("#reset"),
    fit: document.querySelector("#fit-tight-overlay"),
    zoomIn: document.querySelector("#zoom-in-overlay"),
    zoomOut: document.querySelector("#zoom-out-overlay"),
    fullscreen: document.querySelector("#fullscreen-overlay"),
    viewModeToggle: document.querySelector("#view-mode-toggle"),
    graph3d: document.querySelector("#graph-3d"),
    tooltip: document.querySelector("#tooltip"),
    detailsTitle: document.querySelector("#details-title"),
    detailsDesc: document.querySelector("#details-desc"),
    detailsMeta: document.querySelector("#details-meta"),
    detailsAvatarLink: document.querySelector("#details-avatar-link"),
    detailsAvatar: document.querySelector("#details-avatar"),
    videosSection: document.querySelector("#videos-section"),
    videosTitle: document.querySelector("#videos-title"),
    videosCount: document.querySelector("#videos-count"),
    videoList: document.querySelector("#video-list"),
    relationControls: document.querySelector("#relation-controls"),
    relationOutgoing: document.querySelector("#relation-outgoing"),
    relationIncoming: document.querySelector("#relation-incoming")
};

const selectedCategories = new Set;

const adminPairKeys = new Set;

const legacyAdminPairKeys = new Set;

const excludedRelations = new Set;

const excludedChannels = new Set;

const examplesCache = new Map;

const DPR_MAX = 2;

const IMAGE_CONCURRENCY_MIN = 48;

const IMAGE_CONCURRENCY_MAX = 160;

const TRANSPARENT_PIXEL = "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==";

const DEFAULT_RELATION_KINDS = new Set([ "collab", "video", "channel", "handle" ]);

const GRAPH_3D_SCALE = .72;

init().catch(error => {
    console.error(error);
    els.status.textContent = `Ошибка загрузки: ${error.message || error}`;
});

async function init() {
    const defaultGraph = await fetchJson("/api/youtube-collab-graph?variant=default");
    state.defaultGraph = defaultGraph;
    rebuildAdminPairs();
    loadGraph(defaultGraph);
    initControls(defaultGraph);
    bindEvents();
    applyUrlParams();
    await setViewMode(state.viewMode, {
        updateUrl: false,
        preserveLayout: true
    });
    resize();
    applyFilters();
    preloadFullGraphForWarning();
}

function applyUrlParams() {
    state.urlHydrating = true;
    const params = new URLSearchParams(window.location.search);
    state.pendingSelectedChannelId = params.get("c") || "";
    const external = params.get("x") ?? params.get("external");
    const isolates = params.get("i") ?? params.get("isolates");
    const adminOnly = params.get("a");
    const activeOnly = params.get("y");
    const showPoints = params.get("p") ?? (params.get("showPoints") === "0" ? "0" : null);
    if (params.get("v") === "3") state.viewMode = "3d";
    if (external === "1" && !isMobile()) els.includeExternal.checked = true;
    if (isolates === "1") els.includeIsolates.checked = true;
    if (adminOnly === "1") els.adminOnly.checked = true;
    if (activeOnly === "1") els.activeOnly.checked = true;
    if (showPoints === "0" || showPoints === "1") els.showRelationPoints.checked = showPoints === "1";
    if (params.has("m")) syncMinCountInputs(params.get("m"));
    if (params.has("q")) {
        els.search.value = params.get("q") || "";
        els.search.closest(".search-box").classList.toggle("has-value", !!els.search.value);
    }
    if (params.has("k")) applyRelationKindParam(params.get("k") || "");
    if (params.has("cat")) applyCategoryParam(params.get("cat") || "");
    if (params.has("d")) applyDirectionParam(params.get("d") || "");
    state.urlHydrating = false;
}

async function fetchJson(url) {
    const response = await fetch(url, {
        cache: "no-store"
    });
    if (!response.ok) throw new Error(`${url}: ${response.status}`);
    return response.json();
}

function loadGraph(graph) {
    state.graph = graph;
    state.channels = new Map;
    state.relationNodes = [];
    for (const node of graph.nodes || []) {
        if (excludedChannels.has(node.channelId)) continue;
        if (node.type?.startsWith("relation_")) {
            if (!excludedRelations.has(node.id)) state.relationNodes.push(node);
        } else if (node.channelId) {
            state.channels.set(node.channelId, node);
        }
    }
    updateExternalWarning();
}

function rebuildAdminPairs() {
    adminPairKeys.clear();
    legacyAdminPairKeys.clear();
    for (const relationId of state.ignored.relations || []) {
        const parsed = parseRelationId(relationId);
        if (parsed && !excludedChannels.has(parsed.source) && !excludedChannels.has(parsed.target)) {
            const key = pairKey(parsed.source, parsed.target);
            adminPairKeys.add(key);
            legacyAdminPairKeys.add(key);
        }
    }
    for (const group of state.ignored.adminGroups || []) {
        const clean = [ ...new Set(group.filter(channelId => !excludedChannels.has(channelId))) ].sort();
        for (let i = 0; i < clean.length; i += 1) {
            for (let j = i + 1; j < clean.length; j += 1) {
                adminPairKeys.add(pairKey(clean[i], clean[j]));
            }
        }
    }
}

function initControls(graph) {
    const categories = [];
    const seen = new Set;
    for (const node of graph.nodes || []) {
        const category = node.metadata?.category;
        if (node.type === "channel_internal" && category && !seen.has(category)) {
            seen.add(category);
            categories.push(category);
        }
    }
    state.categories = categories;
    for (const category of categories) selectedCategories.add(category);
    els.categoryList.innerHTML = categories.map((category, index) => `\n    <label class="category-item">\n      <input type="checkbox" data-category="${escapeAttr(category)}" checked>\n      <span>${escapeHtml(category)}</span>\n    </label>\n  `).join("");
    const maxMention = Math.max(1, ...state.relationNodes.map(node => node.metadata?.mentionCount || 1));
    els.minCount.max = String(maxMention);
    els.minCountRange.max = String(maxMention);
    updateRangeFill();
    updateExternalWarning();
}

function updateExternalWarning() {
    const graph = state.fullGraph || state.graph || state.defaultGraph;
    if (!graph?.summary || !els.externalWarning) return;
    const fullNodes = Number(graph.summary.fullNodes || graph.summary.nodes || 0);
    const fullRelations = Number(graph.summary.fullRelations || graph.summary.relations || 0);
    const channelNodes = (graph.nodes || []).filter(node => node.channelId && !node.type?.startsWith("relation_")).length;
    const fullChannels = channelNodes || Math.max(0, fullNodes - fullRelations);
    els.externalWarning.textContent = `Полный режим: до ${fullChannels} каналов, до ${fullRelations} точек связи, до ${graph.summary.fullEdges || graph.summary.edges || 0} линий. Включение этого параметра может привести к зависанию слабого устройства. Для первого запуска лучше увеличить минимум упоминаний ниже.`;
}

function bindEvents() {
    window.addEventListener("resize", resize);
    for (const el of [ els.includeExternal, els.includeIsolates, els.activeOnly, els.showRelationPoints ]) {
        el.addEventListener("change", applyFilters);
    }
    els.relationKindList.addEventListener("change", event => {
        const input = event.target.closest?.("input[data-relation-kind]");
        if (!input) return;
        syncRelationKindValue();
        applyFilters();
    });
    els.adminOnly.addEventListener("change", () => {
        syncAdminOnlyMin();
        applyFilters();
    });
    els.minCount.addEventListener("input", () => {
        syncMinCountInputs(els.minCount.value, {
            allowEmpty: true
        });
    });
    els.minCount.addEventListener("change", () => {
        syncMinCountInputs(els.minCount.value);
        applyFilters();
    });
    els.minCountRange.addEventListener("input", () => {
        syncMinCountInputs(els.minCountRange.value);
    });
    els.minCountRange.addEventListener("change", applyFilters);
    els.search.addEventListener("input", () => {
        els.search.closest(".search-box").classList.toggle("has-value", !!els.search.value);
        applyFilters();
    });
    els.searchClear.addEventListener("click", () => {
        els.search.value = "";
        els.search.closest(".search-box").classList.remove("has-value");
        applyFilters();
        els.search.focus();
    });
    els.categoryList.addEventListener("change", event => {
        const category = event.target?.dataset?.category;
        if (!category) return;
        if (event.target.checked) selectedCategories.add(category); else selectedCategories.delete(category);
        applyFilters();
    });
    els.categoryList.addEventListener("dblclick", event => {
        const input = event.target.closest?.("label")?.querySelector?.("input");
        const category = input?.dataset?.category;
        if (!category) return;
        selectedCategories.clear();
        selectedCategories.add(category);
        for (const checkbox of els.categoryList.querySelectorAll("input")) {
            checkbox.checked = checkbox.dataset.category === category;
        }
        applyFilters();
    });
    els.categoriesAll.addEventListener("click", () => {
        selectedCategories.clear();
        for (const category of state.categories) selectedCategories.add(category);
        for (const checkbox of els.categoryList.querySelectorAll("input")) checkbox.checked = true;
        applyFilters();
    });
    els.categoriesNone.addEventListener("click", () => {
        selectedCategories.clear();
        for (const checkbox of els.categoryList.querySelectorAll("input")) checkbox.checked = false;
        applyFilters();
    });
    els.reset.addEventListener("click", resetFilters);
    els.reflow.addEventListener("click", () => {
        state.layoutVariant += 1;
        state.lastLayoutSignature = "";
        layoutVisible(true, true);
        syncGraphRenderer(true);
        fitCurrentView();
        requestDraw();
    });
    els.fit.addEventListener("click", fitCurrentView);
    els.zoomIn.addEventListener("click", () => zoomCurrentView(1.2));
    els.zoomOut.addEventListener("click", () => zoomCurrentView(1 / 1.2));
    els.fullscreen.addEventListener("click", () => els.wrap.requestFullscreen?.());
    els.viewModeToggle?.addEventListener("click", () => {
        setViewMode(state.viewMode === "3d" ? "2d" : "3d");
    });
    els.relationOutgoing.addEventListener("change", () => {
        renderSelectedDetails();
        updateUrlFromState();
    });
    els.relationIncoming.addEventListener("change", () => {
        renderSelectedDetails();
        updateUrlFromState();
    });
    els.videoList.addEventListener("toggle", event => {
        const details = event.target;
        if (!(details instanceof HTMLDetailsElement) || !details.open) return;
        loadRelationPreview(details);
    }, true);
    els.canvas.addEventListener("wheel", onWheel, {
        passive: false
    });
    els.canvas.addEventListener("pointerdown", onPointerDown);
    els.canvas.addEventListener("pointermove", onPointerMove);
    els.canvas.addEventListener("pointerleave", () => {
        state.hover = null;
        els.tooltip.hidden = true;
        requestDraw();
    });
    els.canvas.addEventListener("click", onClick);
    els.graph3d?.addEventListener("mousemove", event => {
        const rect = els.graph3d.getBoundingClientRect();
        state.graph3dPointer.x = event.clientX - rect.left;
        state.graph3dPointer.y = event.clientY - rect.top;
    });
    els.graph3d?.addEventListener("click", () => {
        if (state.viewMode !== "3d") return;
        window.setTimeout(() => {
            if (Date.now() - state.graph3dLastObjectClick < 120) return;
            state.selected = null;
            els.tooltip.hidden = true;
            renderIntroDetails();
            updateUrlFromState();
            refresh3DStyles();
        }, 0);
    });
}

function syncMinCountInputs(value, options = {}) {
    if (options.allowEmpty && String(value) === "") {
        els.minCount.value = "";
        updateRangeFill();
        return;
    }
    const min = Number(els.minCountRange.min || els.minCount.min || 0);
    const max = Number(els.minCountRange.max || els.minCount.max || 1);
    const numeric = Math.max(min, Math.min(max, Number(value || min)));
    els.minCount.value = String(numeric);
    els.minCountRange.value = String(numeric);
    updateRangeFill();
}

function updateRangeFill() {
    if (!els.minCountRange) return;
    const min = Number(els.minCountRange.min || 0);
    const max = Number(els.minCountRange.max || 1);
    const value = Number(els.minCountRange.value || min);
    const progress = max <= min ? 100 : (value - min) / (max - min) * 100;
    els.minCountRange.style.setProperty("--range-progress", `${Math.max(0, Math.min(100, progress))}%`);
}

function selectedRelationKinds() {
    return [ ...els.relationKindList.querySelectorAll("input[data-relation-kind]") ].filter(checkbox => checkbox.checked).map(checkbox => checkbox.dataset.relationKind).filter(Boolean);
}

function syncRelationKindValue() {
    const selected = selectedRelationKinds();
    els.relationKind.value = selected.length ? selected.join(",") : "__none__";
}

const RELATION_KIND_CODES = {
    collab: "c",
    video: "v",
    channel: "h",
    handle: "m",
    posts: "p"
};

const RELATION_KIND_BY_CODE = Object.fromEntries(Object.entries(RELATION_KIND_CODES).map(([kind, code]) => [ code, kind ]));

function applyRelationKindParam(value) {
    const selected = new Set(String(value || "").split("").map(code => RELATION_KIND_BY_CODE[code]).filter(Boolean));
    for (const checkbox of els.relationKindList.querySelectorAll("input[data-relation-kind]")) {
        checkbox.checked = selected.has(checkbox.dataset.relationKind);
    }
    syncRelationKindValue();
}

function relationKindParam() {
    return selectedRelationKinds().map(kind => RELATION_KIND_CODES[kind]).filter(Boolean).join("");
}

function applyCategoryParam(value) {
    if (!value) return;
    selectedCategories.clear();
    const selected = value === "none" ? new Set : new Set(String(value).split(".").map(item => Number.parseInt(item, 36)).filter(Number.isFinite));
    state.categories.forEach((category, index) => {
        if (selected.has(index)) selectedCategories.add(category);
    });
    for (const checkbox of els.categoryList.querySelectorAll("input")) {
        checkbox.checked = selectedCategories.has(checkbox.dataset.category);
    }
}

function categoryParam() {
    if (selectedCategories.size === state.categories.length) return "";
    if (selectedCategories.size === 0) return "none";
    return state.categories.map((category, index) => selectedCategories.has(category) ? index.toString(36) : "").filter(Boolean).join(".");
}

function applyDirectionParam(value) {
    if (value === "o") {
        els.relationOutgoing.checked = true;
        els.relationIncoming.checked = false;
    } else if (value === "n") {
        els.relationOutgoing.checked = false;
        els.relationIncoming.checked = true;
    } else if (value === "0") {
        els.relationOutgoing.checked = false;
        els.relationIncoming.checked = false;
    } else {
        els.relationOutgoing.checked = true;
        els.relationIncoming.checked = true;
    }
}

function directionParam() {
    if (els.relationOutgoing.checked && els.relationIncoming.checked) return "";
    if (els.relationOutgoing.checked) return "o";
    if (els.relationIncoming.checked) return "n";
    return "0";
}

function updateUrlFromState() {
    if (state.urlHydrating) return;
    const params = new URLSearchParams;
    if (state.selected?.kind === "channel" && state.selected.channelId) params.set("c", state.selected.channelId);
    if (els.includeExternal.checked) params.set("x", "1");
    if (els.includeIsolates.checked) params.set("i", "1");
    if (els.adminOnly.checked) params.set("a", "1");
    if (els.activeOnly.checked) params.set("y", "1");
    params.set("p", els.showRelationPoints.checked ? "1" : "0");
    if (state.viewMode === "3d") params.set("v", "3");
    if (String(els.minCount.value || "2") !== "2") params.set("m", String(els.minCount.value || "2"));
    const kind = relationKindParam();
    if (kind !== relationKindParamForDefault()) params.set("k", kind);
    const categories = categoryParam();
    if (categories) params.set("cat", categories);
    if (els.search.value.trim()) params.set("q", els.search.value.trim());
    const direction = directionParam();
    if (direction) params.set("d", direction);
    const next = `${window.location.pathname}${params.toString() ? `?${params.toString()}` : ""}${window.location.hash || ""}`;
    if (next !== `${window.location.pathname}${window.location.search}${window.location.hash || ""}`) {
        window.history.replaceState(null, "", next);
    }
}

function relationKindParamForDefault() {
    return [ ...DEFAULT_RELATION_KINDS ].map(kind => RELATION_KIND_CODES[kind]).filter(Boolean).join("");
}

function restorePendingSelection() {
    if (!state.pendingSelectedChannelId) return false;
    const node = state.drawNodes.find(item => item.kind === "channel" && item.channelId === state.pendingSelectedChannelId);
    state.pendingSelectedChannelId = "";
    if (!node) return false;
    state.selected = node;
    return true;
}

function relationKindSelectionIsDefault() {
    const selected = selectedRelationKinds();
    if (selected.length !== DEFAULT_RELATION_KINDS.size) return false;
    return selected.every(kind => DEFAULT_RELATION_KINDS.has(kind));
}

async function ensureFullGraphIfNeeded() {
    const needFull = els.includeExternal.checked || els.includeIsolates.checked || els.adminOnly.checked || Number(els.minCount.value) <= 1 || !relationKindSelectionIsDefault();
    if (!needFull) {
        if (state.graph !== state.defaultGraph) loadGraph(state.defaultGraph);
        return;
    }
    if (!state.fullGraph) state.fullGraph = await fetchJson("/api/youtube-collab-graph?variant=full");
    if (state.graph !== state.fullGraph) loadGraph(state.fullGraph);
}

function preloadFullGraphForWarning() {
    const load = async () => {
        if (state.fullGraph) return;
        try {
            state.fullGraph = await fetchJson("/api/youtube-collab-graph?variant=full");
            updateExternalWarning();
        } catch (error) {
            console.warn("Full graph warning preload failed", error);
        }
    };
    if ("requestIdleCallback" in window) window.requestIdleCallback(load, {
        timeout: 2500
    }); else window.setTimeout(load, 1200);
}

async function applyFilters() {
    const mobile = isMobile();
    if (mobile && els.includeExternal.checked) els.includeExternal.checked = false;
    if (mobile && !state.mobileDefaultsApplied) {
        els.showRelationPoints.checked = false;
        state.mobileDefaultsApplied = true;
    }
    els.includeExternal.disabled = mobile;
    await ensureFullGraphIfNeeded();
    syncAdminOnlyMin();
    const includeExternal = els.includeExternal.checked;
    const includeIsolates = els.includeIsolates.checked;
    const adminOnly = els.adminOnly.checked;
    const activeOnly = els.activeOnly.checked;
    const graphActiveOnly = activeOnly;
    const showRelations = els.showRelationPoints.checked && !adminOnly;
    const minCount = adminOnly ? 0 : Math.max(1, Number(els.minCount.value || 1));
    const query = normalize(els.search.value);
    const queryVariants = searchVariants(query);
    syncRelationKindValue();
    const kinds = selectedRelationKinds();
    const queryChannelIds = new Set;
    if (query && !adminOnly) {
        for (const [channelId, channel] of state.channels) {
            if (!includeExternal && channel.type === "channel_external") continue;
            if (!channelPassesActiveFilter(channel, graphActiveOnly)) continue;
            if (!channelMatchesCategory(channel)) continue;
            if (matchesSearchText(channelSearchText(channel), queryVariants)) queryChannelIds.add(channelId);
        }
    }
    els.showRelationPoints.disabled = adminOnly;
    els.includeIsolates.disabled = adminOnly;
    let relations = adminOnly ? [] : state.relationNodes.filter(relation => {
        const meta = relation.metadata || {};
        if ((meta.mentionCount || 1) < minCount) return false;
        if (!includeExternal && meta.targetInSciTopus === false) return false;
        if (relationIsAdminPair(relation)) return false;
        if (!relationMatchesAnyKind(meta.typeMix || {}, kinds)) return false;
        if (!relationMatchesCategory(relation)) return false;
        if (query && !matchesSearchText(relationSearchText(relation), queryVariants) && !queryChannelIds.has(relation.sourceChannelId) && !queryChannelIds.has(relation.targetChannelId)) return false;
        return true;
    });
    const channelIds = new Set;
    const adminExpandedIds = new Set;
    if (adminOnly) {
        for (const id of adminVisibleChannelIds(includeExternal || adminOnly, graphActiveOnly, adminOnly)) channelIds.add(id);
    }
    for (const relation of relations) {
        channelIds.add(relation.sourceChannelId);
        channelIds.add(relation.targetChannelId);
    }
    const adminEdges = buildAdminEdges(includeExternal || adminOnly, graphActiveOnly, adminOnly);
    for (const edge of adminEdges) {
        if (adminOnly || includeIsolates || channelIds.has(edge.source) || channelIds.has(edge.target)) {
            const group = directAdminGroupForChannel(edge.source, includeExternal || adminOnly, graphActiveOnly, adminOnly) || directAdminGroupForChannel(edge.target, includeExternal || adminOnly, graphActiveOnly, adminOnly);
            if (group && (adminOnly || [ ...group ].some(id => channelIds.has(id)))) {
                for (const id of group) {
                    channelIds.add(id);
                    adminExpandedIds.add(id);
                }
            } else {
                channelIds.add(edge.source);
                channelIds.add(edge.target);
            }
        }
    }
    if (includeIsolates && !adminOnly) {
        const globallyLinked = globalLinkedInternalChannels();
        for (const [channelId, channel] of state.channels) {
            if (channel.type !== "channel_internal") continue;
            if (globallyLinked.has(channelId)) continue;
            if (!channelPassesActiveFilter(channel, graphActiveOnly)) continue;
            if (!channelMatchesCategory(channel)) continue;
            if (query && !matchesSearchText(channelSearchText(channel), queryVariants)) continue;
            channelIds.add(channelId);
        }
    }
    if (query && !adminOnly) {
        for (const channelId of queryChannelIds) channelIds.add(channelId);
    }
    let channels = [ ...channelIds ].map(id => state.channels.get(id)).filter(Boolean);
    if (graphActiveOnly) channels = channels.filter(channel => channelPassesActiveFilter(channel, graphActiveOnly));
    if (!includeExternal && !adminOnly) channels = channels.filter(channel => channel.type !== "channel_external");
    if (!adminOnly) channels = channels.filter(channel => channelMatchesCategory(channel) || adminExpandedIds.has(channel.channelId));
    if (query) channels = channels.filter(channel => matchesSearchText(channelSearchText(channel), queryVariants) || adminExpandedIds.has(channel.channelId) || relations.some(rel => relationTouches(rel, channel.channelId)));
    const channelIdSet = new Set(channels.map(channel => channel.channelId));
    relations = relations.filter(relation => channelIdSet.has(relation.sourceChannelId) && channelIdSet.has(relation.targetChannelId));
    let visibleAdminEdges = adminEdges.filter(edge => channelIdSet.has(edge.source) && channelIdSet.has(edge.target));
    if (!adminOnly) {
        const connectedIds = new Set;
        for (const relation of relations) {
            connectedIds.add(relation.sourceChannelId);
            connectedIds.add(relation.targetChannelId);
        }
        for (const edge of visibleAdminEdges) {
            connectedIds.add(edge.source);
            connectedIds.add(edge.target);
        }
        const globallyLinked = includeIsolates ? globalLinkedInternalChannels() : null;
        channels = channels.filter(channel => {
            if (connectedIds.has(channel.channelId)) return true;
            if (query && queryChannelIds.has(channel.channelId)) return true;
            return includeIsolates && channel.type === "channel_internal" && globallyLinked && !globallyLinked.has(channel.channelId);
        });
        const finalChannelIds = new Set(channels.map(channel => channel.channelId));
        relations = relations.filter(relation => finalChannelIds.has(relation.sourceChannelId) && finalChannelIds.has(relation.targetChannelId));
        visibleAdminEdges = visibleAdminEdges.filter(edge => finalChannelIds.has(edge.source) && finalChannelIds.has(edge.target));
    }
    state.visibleChannels = channels;
    state.visibleRelations = relations;
    state.adminEdges = visibleAdminEdges;
    buildDrawModel(showRelations);
    updateStatus();
    layoutVisible(false, true);
    const restoredSelection = restorePendingSelection();
    if (restoredSelection) fitToActiveSelection(); else fitToViewOnceForCurrentView();
    if (!restoredSelection) schedulePostFilterFit();
    if (!state.selected || !nodeStillVisible(state.selected)) renderIntroDetails(); else renderSelectedDetails();
    updateUrlFromState();
    syncGraphRenderer();
    requestDraw();
}

function buildDrawModel(showRelations) {
    const previous = new Map(state.drawNodes.map(node => [ node.id, {
        x: node.x,
        y: node.y
    } ]));
    const drawNodes = [];
    const drawEdges = [];
    const heavyMode = state.visibleChannels.length > 1500 || els.includeExternal.checked && state.visibleChannels.length > 900;
    const mediumMode = !heavyMode && state.visibleChannels.length > 700;
    for (const channel of state.visibleChannels) {
        const radius = heavyMode ? channel.type === "channel_external" ? 5.5 : 7.5 : mediumMode ? channel.type === "channel_external" ? 11 : 14 : channel.type === "channel_external" ? 16 : 20;
        drawNodes.push({
            id: `channel:${channel.channelId}`,
            kind: "channel",
            channelId: channel.channelId,
            label: channel.label || channel.channelId,
            node: channel,
            radius: radius,
            x: 0,
            y: 0
        });
    }
    const byChannel = new Map(drawNodes.map(node => [ node.channelId, node ]));
    for (const relation of state.visibleRelations) {
        if (!byChannel.has(relation.sourceChannelId) || !byChannel.has(relation.targetChannelId)) continue;
        const radius = heavyMode ? heavyRelationRadius(relation.metadata?.mentionCount || 1) : relationRadius(relation.metadata?.mentionCount || 1);
        drawNodes.push({
            id: relation.id,
            kind: "relation",
            relation: relation,
            label: String(relation.metadata?.mentionCount || 1),
            radius: radius,
            hidden: !showRelations,
            x: 0,
            y: 0
        });
        drawEdges.push({
            source: `channel:${relation.sourceChannelId}`,
            target: relation.id,
            kind: "mention",
            relation: relation
        });
        drawEdges.push({
            source: relation.id,
            target: `channel:${relation.targetChannelId}`,
            kind: "mention",
            relation: relation
        });
    }
    for (const edge of state.adminEdges) {
        drawEdges.push({
            source: `channel:${edge.source}`,
            target: `channel:${edge.target}`,
            kind: "admin"
        });
    }
    for (const node of drawNodes) {
        const old = previous.get(node.id);
        if (old) {
            node.x = old.x;
            node.y = old.y;
        }
    }
    state.drawNodes = drawNodes;
    state.drawEdges = drawEdges;
}

function layoutVisible(force = false, animate = false) {
    const signature = [ state.drawNodes.length, state.drawEdges.length, els.includeExternal.checked, els.includeIsolates.checked, els.adminOnly.checked, els.activeOnly.checked, els.showRelationPoints.checked, Number(els.minCount.value), selectedRelationKinds().join("|"), [ ...selectedCategories ].join("|"), state.layoutVariant ].join("|");
    if (!force && signature === state.lastLayoutSignature) return;
    state.lastLayoutSignature = signature;
    const previous = new Map(state.drawNodes.map(node => [ node.id, {
        x: node.x,
        y: node.y
    } ]));
    const channelNodes = state.drawNodes.filter(node => node.kind === "channel");
    const relationNodes = state.drawNodes.filter(node => node.kind === "relation");
    if (els.adminOnly.checked) {
        stopLayoutSimulation();
        layoutAdminOnly(channelNodes);
        if (animate) animateLayoutFrom(previous);
        return;
    }
    const d3Limit = els.includeExternal.checked ? 3600 : 2500;
    if (window.d3?.forceSimulation && state.drawNodes.length <= d3Limit) {
        startD3LikeLayout(previous);
        return;
    }
    stopLayoutSimulation();
    const degree = new Map(channelNodes.map(node => [ node.id, 0 ]));
    for (const edge of state.drawEdges) {
        if (degree.has(edge.source)) degree.set(edge.source, degree.get(edge.source) + 1);
        if (degree.has(edge.target)) degree.set(edge.target, degree.get(edge.target) + 1);
    }
    channelNodes.sort((a, b) => (degree.get(b.id) || 0) - (degree.get(a.id) || 0) || a.label.localeCompare(b.label, "ru"));
    const linked = channelNodes.filter(node => (degree.get(node.id) || 0) > 0);
    const isolated = channelNodes.filter(node => (degree.get(node.id) || 0) === 0);
    const linkedCount = Math.max(linked.length, 1);
    const externalMode = els.includeExternal.checked;
    const coreRadius = Math.max(externalMode ? 360 : 640, Math.sqrt(linkedCount) * (externalMode ? 14 : 64));
    linked.forEach(node => {
        const nodeDegree = degree.get(node.id) || 1;
        const a = hashAngle(`${node.id}:${state.layoutVariant}`);
        const randomRadius = Math.sqrt(hashUnit(`${node.id}:radius:${state.layoutVariant}`));
        const degreePull = Math.max(.38, 1 - Math.min(.62, Math.log1p(nodeDegree) * (externalMode ? .12 : .09)));
        const r = randomRadius * coreRadius * (externalMode ? .72 : .62) * degreePull;
        node.x = Math.cos(a) * r;
        node.y = Math.sin(a) * r;
    });
    if (window.d3?.forceSimulation) {
        layoutChannelForces(linked, coreRadius);
    } else {
        relaxChannelEdges(linked, externalMode ? 45 : 55, externalMode ? 5 : 8);
        relaxChannelTopology(linked, coreRadius);
    }
    placeIsolatedInGaps(isolated, linked, coreRadius);
    placeRelationNodes(relationNodes);
    compactLongTails();
    keepSmallComponentsNearCore(coreRadius, externalMode ? .68 : .86);
    pullSparseOutliers(coreRadius);
    compactLowDegreeToNeighbors(coreRadius);
    clampExternalOutliers(coreRadius);
    resolveNodeCollisions();
    placeAdminGroups();
    compactAdminEdges();
    placeRelationNodes(relationNodes);
    resolveRelationCollisions();
    placeAdminGroups();
    compactAdminEdges();
    clampExternalOutliers(coreRadius);
    resolveNodeCollisions();
    placeRelationNodes(relationNodes);
    if (animate) animateLayoutFrom(previous);
}

function stopLayoutSimulation() {
    if (state.simulation) {
        state.simulation.stop();
        state.simulation = null;
    }
    if (state.layoutFrame) {
        cancelAnimationFrame(state.layoutFrame);
        state.layoutFrame = 0;
    }
}

function splitD3SimulationNodes(nodes) {
    const channelNodes = nodes.filter(node => node.kind === "channel");
    const degree = new Map(channelNodes.map(node => [ node.id, 0 ]));
    for (const edge of state.drawEdges) {
        if (degree.has(edge.source)) degree.set(edge.source, degree.get(edge.source) + 1);
        if (degree.has(edge.target)) degree.set(edge.target, degree.get(edge.target) + 1);
    }
    const isolatedChannels = els.includeIsolates.checked ? channelNodes.filter(node => (degree.get(node.id) || 0) === 0) : [];
    const isolatedIds = new Set(isolatedChannels.map(node => node.id));
    return {
        isolatedChannels: isolatedChannels,
        simulationNodes: nodes.filter(node => !isolatedIds.has(node.id))
    };
}

function estimateLinkedCoreRadius(channelNodes) {
    const distances = channelNodes.map(node => Math.hypot(node.x, node.y)).filter(Number.isFinite).sort((a, b) => a - b);
    if (!distances.length) return 420;
    const q82 = distances[Math.floor(distances.length * .82)] || distances[distances.length - 1] || 420;
    return Math.max(300, Math.min(780, q82 + 88));
}

function placeD3IsolatedChannels(isolatedChannels, simulationNodes) {
    if (!isolatedChannels.length) return;
    const linkedChannels = simulationNodes.filter(node => node.kind === "channel");
    placeIsolatedInGaps(isolatedChannels, linkedChannels, estimateLinkedCoreRadius(linkedChannels));
}

function startD3LikeLayout(previous) {
    stopLayoutSimulation();
    const nodes = state.drawNodes;
    const externalMode = els.includeExternal.checked;
    const links = state.drawEdges.map(edge => ({
        source: edge.source,
        target: edge.target,
        kind: edge.kind,
        weight: edge.relation?.metadata?.mentionCount || 1
    }));
    const componentLimit = els.includeExternal.checked ? Math.min(680, Math.max(460, Math.min(els.canvas.clientWidth, els.canvas.clientHeight) * .5)) : Math.min(460, Math.max(320, Math.min(els.canvas.clientWidth, els.canvas.clientHeight) * .38));
    const componentTargets = externalMode ? new Map : computeD3ComponentTargets();
    for (const node of nodes) {
        const old = previous.get(node.id);
        if (old && Number.isFinite(old.x) && Number.isFinite(old.y) && (old.x || old.y)) {
            node.x = old.x;
            node.y = old.y;
        } else {
            const angle = hashAngle(`${node.id}:${state.layoutVariant}`);
            const radius = 28 + Math.sqrt(hashUnit(`${node.id}:start`)) * 120;
            node.x = Math.cos(angle) * radius;
            node.y = Math.sin(angle) * radius;
        }
        node.vx = 0;
        node.vy = 0;
    }
    centerCameraOnOriginForInitialLayout();
    const simulation = d3.forceSimulation(nodes).force("link", d3.forceLink(links).id(node => node.id).distance(canvasLinkDistance).strength(link => link.kind === "admin" ? 1.8 : .62)).force("charge", d3.forceManyBody().strength(node => {
        if (!externalMode) return node.kind === "relation" ? -70 : -360;
        return node.kind === "relation" ? -12 : -82;
    })).force("collide", d3.forceCollide().radius(node => node.radius + (node.kind === "relation" ? 3 : 18)).iterations(2)).force("component-target", componentTargetForce(componentTargets, .035)).force("low-degree-tail", lowDegreeTailForce(nodes.length > 1800 ? .12 : .085)).force("small-component-boundary", externalMode ? null : smallComponentBoundaryForce(componentLimit, nodes.length > 1800 ? .2 : .14)).force("x", d3.forceX(node => externalMode && node.node?.type === "channel_external" ? 45 : 0).strength(externalMode ? .032 : .055)).force("y", d3.forceY(0).strength(externalMode ? .03 : .04)).force("radial", externalMode ? null : d3.forceRadial(Math.min(els.canvas.clientWidth, els.canvas.clientHeight) * .31, 0, 0).strength(.018)).force("center", d3.forceCenter(0, 0)).alphaMin(nodes.length > 1800 ? .08 : .035).alphaDecay(nodes.length > 1800 ? .13 : .055).velocityDecay(nodes.length > 1800 ? .62 : .5).on("tick", () => {
        constrainRelationNodes();
        if (externalMode) clampD3Channels();
        scheduleLayoutDraw();
    }).on("end", () => {
        state.simulation = null;
        constrainRelationNodes();
        if (externalMode) {
            clampD3Channels();
            compactVisibleLowDegreeTails(.45);
        }
        resolveNodeCollisions(nodes.length > 1500 ? 12 : 18);
        resolveRelationCollisions(nodes.length > 1500 ? 3 : 5);
        constrainRelationNodes();
        requestDraw();
        fitToView({
            smooth: true,
            duration: 360
        });
    });
    state.simulation = simulation;
    window.setTimeout(() => fitToView({
        smooth: true,
        duration: 220
    }), 120);
}

function scheduleLayoutDraw() {
    if (state.layoutFrame) return;
    state.layoutFrame = requestAnimationFrame(() => {
        state.layoutFrame = 0;
        requestDraw();
    });
}

function centerCameraOnOriginForInitialLayout() {
    const transformIsInitial = Math.abs(state.transform.x) < 1 && Math.abs(state.transform.y) < 1 && Math.abs(state.transform.k - 1) < .001;
    if (!transformIsInitial) return;
    state.transform.x = els.canvas.clientWidth / 2;
    state.transform.y = els.canvas.clientHeight / 2;
    state.transform.k = 1;
}

function clampD3Channels() {
    const channels = state.drawNodes.filter(node => node.kind === "channel");
    if (!channels.length) return;
    const externalMode = els.includeExternal.checked;
    const showRelationPoints = els.showRelationPoints.checked;
    const limit = externalMode ? 920 : showRelationPoints ? 1280 : 780;
    for (const node of channels) {
        const distance = Math.hypot(node.x, node.y);
        if (!distance || distance <= limit) continue;
        if (externalMode) {
            const excess = distance - limit;
            const pull = Math.min(.08, excess / limit * .18);
            node.x -= node.x / distance * excess * pull;
            node.y -= node.y / distance * excess * pull;
            if (Number.isFinite(node.vx)) node.vx *= .72;
            if (Number.isFinite(node.vy)) node.vy *= .72;
            const hardLimit = limit * 1.28;
            const nextDistance = Math.hypot(node.x, node.y);
            if (nextDistance > hardLimit) {
                const scale = hardLimit / nextDistance;
                node.x *= scale;
                node.y *= scale;
            }
            continue;
        }
        const target = externalMode ? limit * .96 : limit * (showRelationPoints ? .72 + hashUnit(`${node.id}:d3-clamp`) * .22 : .62 + hashUnit(`${node.id}:d3-clamp`) * .18);
        const scale = target / distance;
        node.x *= scale;
        node.y *= scale;
        if (Number.isFinite(node.vx)) node.vx *= .35;
        if (Number.isFinite(node.vy)) node.vy *= .35;
    }
}

function boundedCanvasForce(limit) {
    let nodes = [];
    const force = () => {
        for (const node of nodes) {
            const distance = Math.hypot(node.x, node.y);
            if (!distance || distance <= limit) continue;
            const target = limit * (node.kind === "relation" ? .86 : .94);
            const scale = target / distance;
            node.x *= scale;
            node.y *= scale;
            if (Number.isFinite(node.vx)) node.vx *= .28;
            if (Number.isFinite(node.vy)) node.vy *= .28;
        }
    };
    force.initialize = nextNodes => {
        nodes = nextNodes;
    };
    return force;
}

function canvasLinkDistance(link) {
    if (link.kind === "admin") return 34;
    if (!els.showRelationPoints.checked && link.kind === "mention") return 42;
    const w = link.weight || 1;
    return Math.max(38, 135 - Math.min(80, Math.sqrt(w) * 8));
}

function buildVisibleChannelComponents() {
    const channels = state.drawNodes.filter(node => node.kind === "channel");
    const byId = new Map(channels.map(node => [ node.id, node ]));
    const adjacency = new Map(channels.map(node => [ node.id, new Set ]));
    const addLink = (sourceId, targetId) => {
        if (!adjacency.has(sourceId) || !adjacency.has(targetId)) return;
        adjacency.get(sourceId).add(targetId);
        adjacency.get(targetId).add(sourceId);
    };
    for (const relation of state.visibleRelations) {
        addLink(`channel:${relation.sourceChannelId}`, `channel:${relation.targetChannelId}`);
    }
    for (const edge of state.adminEdges) {
        addLink(`channel:${edge.source}`, `channel:${edge.target}`);
    }
    const seen = new Set;
    const components = [];
    for (const node of channels) {
        if (seen.has(node.id)) continue;
        const stack = [ node.id ];
        const ids = [];
        seen.add(node.id);
        while (stack.length) {
            const id = stack.pop();
            ids.push(id);
            for (const next of adjacency.get(id) || []) {
                if (seen.has(next)) continue;
                seen.add(next);
                stack.push(next);
            }
        }
        components.push(ids.map(id => byId.get(id)).filter(Boolean));
    }
    components.sort((a, b) => b.length - a.length || a[0].label.localeCompare(b[0].label, "ru"));
    return components;
}

function computeD3ComponentTargets() {
    const components = buildVisibleChannelComponents();
    const targets = new Map;
    if (!components.length) return targets;
    const mainSize = components[0].length;
    const linkedComponents = components.slice(1).filter(component => component.length > 1);
    const isolatedComponents = components.slice(1).filter(component => component.length === 1);
    const externalMode = els.includeExternal.checked;
    const showRelationPoints = els.showRelationPoints.checked;
    const baseRadius = Math.max(showRelationPoints ? 190 : 210, Math.min(showRelationPoints ? 340 : 330, Math.sqrt(mainSize) * (externalMode ? 11 : showRelationPoints ? 15 : 14) + (showRelationPoints ? 84 : 72)));
    const golden = Math.PI * (3 - Math.sqrt(5));
    components[0].forEach(node => targets.set(node.id, {
        x: 0,
        y: 0,
        strength: showRelationPoints ? .2 : .08
    }));
    linkedComponents.forEach((component, index) => {
        const key = component.map(node => node.id).sort().join("|");
        const angle = index * golden + state.layoutVariant * .29 + hashUnit(`${key}:angle`) * .35;
        const ring = baseRadius * .9 + Math.min(showRelationPoints ? 112 : 48, Math.sqrt(index) * (externalMode ? 7 : showRelationPoints ? 11 : 5)) + Math.min(showRelationPoints ? 38 : 16, component.length * 3.2);
        const x = Math.cos(angle) * ring;
        const y = Math.sin(angle) * ring;
        component.forEach(node => targets.set(node.id, {
            x: x,
            y: y,
            strength: component.length <= 4 ? showRelationPoints ? .42 : .62 : showRelationPoints ? .3 : .42
        }));
    });
    isolatedComponents.forEach((component, index) => {
        const node = component[0];
        const angle = index * golden + state.layoutVariant * .17;
        const band = showRelationPoints ? .58 + index % 9 * .038 : .5 + index % 11 * .024;
        const ring = baseRadius * band + Math.min(showRelationPoints ? 118 : 54, Math.floor(index / 11) * 5);
        targets.set(node.id, {
            x: Math.cos(angle) * ring,
            y: Math.sin(angle) * ring,
            strength: showRelationPoints ? .28 : .22
        });
    });
    return targets;
}

function componentTargetForce(targets, baseStrength = .035) {
    let nodes = [];
    const force = alpha => {
        for (const node of nodes) {
            if (node.kind !== "channel") continue;
            const target = targets.get(node.id);
            if (!target) continue;
            const strength = baseStrength * (target.strength || 1);
            node.vx += (target.x - node.x) * strength * alpha;
            node.vy += (target.y - node.y) * strength * alpha;
        }
    };
    force.initialize = nextNodes => {
        nodes = nextNodes;
    };
    return force;
}

function smallComponentBoundaryForce(maxDistance, baseStrength = .07) {
    let nodes = [];
    let components = [];
    const rebuild = () => {
        const channels = nodes.filter(node => node.kind === "channel");
        const byId = new Map(channels.map(node => [ node.id, node ]));
        const adjacency = new Map(channels.map(node => [ node.id, new Set ]));
        const addLink = (sourceId, targetId) => {
            if (!adjacency.has(sourceId) || !adjacency.has(targetId)) return;
            adjacency.get(sourceId).add(targetId);
            adjacency.get(targetId).add(sourceId);
        };
        for (const relation of state.visibleRelations) {
            addLink(`channel:${relation.sourceChannelId}`, `channel:${relation.targetChannelId}`);
        }
        for (const edge of state.adminEdges) {
            addLink(`channel:${edge.source}`, `channel:${edge.target}`);
        }
        const seen = new Set;
        const all = [];
        for (const node of channels) {
            if (seen.has(node.id)) continue;
            const stack = [ node.id ];
            const ids = [];
            seen.add(node.id);
            while (stack.length) {
                const id = stack.pop();
                ids.push(id);
                for (const next of adjacency.get(id) || []) {
                    if (seen.has(next)) continue;
                    seen.add(next);
                    stack.push(next);
                }
            }
            all.push(ids.map(id => byId.get(id)).filter(Boolean));
        }
        all.sort((a, b) => b.length - a.length);
        components = all.slice(1).filter(component => component.length > 0 && component.length <= 6);
    };
    const force = alpha => {
        for (const component of components) {
            const cx = component.reduce((sum, node) => sum + node.x, 0) / component.length;
            const cy = component.reduce((sum, node) => sum + node.y, 0) / component.length;
            const distance = Math.hypot(cx, cy);
            if (!distance || distance <= maxDistance) continue;
            const pull = (distance - maxDistance) / distance * baseStrength * alpha;
            const dx = cx * pull;
            const dy = cy * pull;
            for (const node of component) {
                node.vx -= dx;
                node.vy -= dy;
            }
        }
    };
    force.initialize = nextNodes => {
        nodes = nextNodes;
        rebuild();
    };
    return force;
}

function lowDegreeTailForce(baseStrength = .06) {
    let nodes = [];
    let channels = [];
    let byId = new Map;
    let adjacency = new Map;
    const rebuild = () => {
        channels = nodes.filter(node => node.kind === "channel");
        byId = new Map(channels.map(node => [ node.id, node ]));
        adjacency = new Map(channels.map(node => [ node.id, [] ]));
        const addLink = (sourceId, targetId, weight = 1, admin = false) => {
            if (!adjacency.has(sourceId) || !adjacency.has(targetId)) return;
            adjacency.get(sourceId).push({
                id: targetId,
                weight: weight,
                admin: admin
            });
            adjacency.get(targetId).push({
                id: sourceId,
                weight: weight,
                admin: admin
            });
        };
        for (const relation of state.visibleRelations) {
            addLink(`channel:${relation.sourceChannelId}`, `channel:${relation.targetChannelId}`, relation.metadata?.mentionCount || 1, false);
        }
        for (const edge of state.adminEdges) {
            addLink(`channel:${edge.source}`, `channel:${edge.target}`, 10, true);
        }
    };
    const force = alpha => {
        const externalMode = els.includeExternal.checked;
        for (const node of channels) {
            const links = adjacency.get(node.id) || [];
            if (!links.length || links.length > 4) continue;
            let wx = 0;
            let wy = 0;
            let total = 0;
            let hasAdmin = false;
            for (const link of links) {
                const neighbor = byId.get(link.id);
                if (!neighbor) continue;
                const weight = link.admin ? 9 : Math.min(4.5, Math.sqrt(link.weight || 1));
                wx += neighbor.x * weight;
                wy += neighbor.y * weight;
                total += weight;
                hasAdmin = hasAdmin || link.admin;
            }
            if (!total) continue;
            const cx = wx / total;
            const cy = wy / total;
            const dx = node.x - cx;
            const dy = node.y - cy;
            const distance = Math.hypot(dx, dy) || .001;
            const target = hasAdmin ? Math.max(46, node.radius + 48) : links.length <= 2 ? externalMode ? 58 : 82 : externalMode ? 104 : 144;
            if (distance <= target) continue;
            const pull = (distance - target) / distance * baseStrength * alpha;
            node.vx -= dx * pull;
            node.vy -= dy * pull;
        }
    };
    force.initialize = nextNodes => {
        nodes = nextNodes;
        rebuild();
    };
    return force;
}

function pointOnSegment(source, target, t) {
    return {
        x: source.x + (target.x - source.x) * t,
        y: source.y + (target.y - source.y) * t
    };
}

function closestPointOnSegment(source, target, point, minT = .18, maxT = .82) {
    const dx = target.x - source.x;
    const dy = target.y - source.y;
    const lengthSq = dx * dx + dy * dy || 1;
    const rawT = ((point.x - source.x) * dx + (point.y - source.y) * dy) / lengthSq;
    const t = Math.max(minT, Math.min(maxT, rawT));
    return pointOnSegment(source, target, t);
}

function relationAngleDegrees(source, relation, target) {
    const ax = source.x - relation.x;
    const ay = source.y - relation.y;
    const bx = target.x - relation.x;
    const by = target.y - relation.y;
    const al = Math.hypot(ax, ay);
    const bl = Math.hypot(bx, by);
    if (!al || !bl) return 180;
    const dot = (ax * bx + ay * by) / (al * bl);
    return Math.acos(Math.max(-1, Math.min(1, dot))) * 180 / Math.PI;
}

function constrainRelationNodes() {
    const byId = new Map(state.drawNodes.map(node => [ node.id, node ]));
    for (const node of state.drawNodes) {
        if (node.kind !== "relation" || !node.relation) continue;
        const source = byId.get(`channel:${node.relation.sourceChannelId}`);
        const target = byId.get(`channel:${node.relation.targetChannelId}`);
        if (!source || !target) continue;
        if (node.hidden || !els.showRelationPoints.checked) {
            const fixed = pointOnSegment(source, target, .5);
            node.x = fixed.x;
            node.y = fixed.y;
            node.vx = 0;
            node.vy = 0;
            continue;
        }
        const angle = relationAngleDegrees(source, node, target);
        if (!Number.isFinite(angle) || angle < 115) {
            const fixed = closestPointOnSegment(source, target, node, .22, .78);
            node.x = fixed.x;
            node.y = fixed.y;
            node.vx = 0;
            node.vy = 0;
        }
    }
}

function layoutChannelForces(channelNodes, coreRadius) {
    if (channelNodes.length < 2) return;
    const byId = new Map(channelNodes.map(node => [ node.id, node ]));
    const seen = new Set;
    const links = [];
    const addLink = (sourceId, targetId, kind = "mention", weight = 1) => {
        const source = byId.get(sourceId);
        const target = byId.get(targetId);
        if (!source || !target || source === target) return;
        const key = source.id < target.id ? `${kind}:${source.id}|${target.id}` : `${kind}:${target.id}|${source.id}`;
        if (seen.has(key)) return;
        seen.add(key);
        links.push({
            source: source.id,
            target: target.id,
            kind: kind,
            weight: weight
        });
    };
    for (const relation of state.visibleRelations) {
        addLink(`channel:${relation.sourceChannelId}`, `channel:${relation.targetChannelId}`, "mention", relation.metadata?.mentionCount || 1);
    }
    for (const edge of state.adminEdges) {
        addLink(`channel:${edge.source}`, `channel:${edge.target}`, "admin", 1);
    }
    if (!links.length) return;
    const externalMode = els.includeExternal.checked;
    const showRelationPoints = els.showRelationPoints.checked;
    const manyBody = channelNodes.length > 1800 ? -30 : channelNodes.length > 700 ? -58 : -210;
    const collidePadding = channelNodes.length > 1800 ? 6 : channelNodes.length > 700 ? 10 : 18;
    const ticks = channelNodes.length > 1800 ? 118 : channelNodes.length > 700 ? 128 : 180;
    const simulation = d3.forceSimulation(channelNodes).force("link", d3.forceLink(links).id(node => node.id).distance(link => {
        if (link.kind === "admin") {
            return Math.max(44, link.source.radius + link.target.radius + 32);
        }
        const base = showRelationPoints ? externalMode ? 92 : 116 : externalMode ? 76 : 98;
        return Math.max(46, base - Math.min(44, Math.sqrt(link.weight || 1) * 5));
    }).strength(link => link.kind === "admin" ? 1.35 : externalMode ? .62 : .58)).force("charge", d3.forceManyBody().strength(manyBody)).force("collide", d3.forceCollide().radius(node => node.radius + collidePadding).iterations(2)).force("x", d3.forceX(0).strength(externalMode ? .045 : .04)).force("y", d3.forceY(0).strength(externalMode ? .045 : .04)).force("radial", d3.forceRadial(coreRadius * (externalMode ? showRelationPoints ? .74 : .58 : .28), 0, 0).strength(externalMode ? .008 : .012)).force("bounds", boundedCanvasForce(externalMode ? 980 : 1280)).stop();
    for (let i = 0; i < ticks; i += 1) simulation.tick();
}

function relaxChannelEdges(channelNodes, iterations, strength) {
    const byId = new Map(channelNodes.map(node => [ node.id, node ]));
    const links = state.drawEdges.filter(edge => edge.kind === "mention" && byId.has(edge.source) && byId.has(edge.target)).map(edge => [ byId.get(edge.source), byId.get(edge.target) ]);
    for (const relation of state.visibleRelations) {
        const source = byId.get(`channel:${relation.sourceChannelId}`);
        const target = byId.get(`channel:${relation.targetChannelId}`);
        if (source && target) links.push([ source, target ]);
    }
    for (const edge of state.adminEdges) {
        const source = byId.get(`channel:${edge.source}`);
        const target = byId.get(`channel:${edge.target}`);
        if (source && target) links.push([ source, target ]);
    }
    const degree = new Map(channelNodes.map(node => [ node.id, 0 ]));
    for (const [a, b] of links) {
        degree.set(a.id, (degree.get(a.id) || 0) + 1);
        degree.set(b.id, (degree.get(b.id) || 0) + 1);
    }
    for (let step = 0; step < iterations; step += 1) {
        for (const [a, b] of links) {
            const dx = b.x - a.x;
            const dy = b.y - a.y;
            const distance = Math.hypot(dx, dy) || 1;
            const lowDegree = Math.min(degree.get(a.id) || 0, degree.get(b.id) || 0) <= 2;
            const target = (lowDegree ? 142 : 124) + Math.min(70, Math.log1p((a.radius + b.radius) * 10) * 10);
            const delta = (distance - target) / distance * .0055 * strength;
            a.x += dx * delta;
            a.y += dy * delta;
            b.x -= dx * delta;
            b.y -= dy * delta;
        }
    }
}

function relaxChannelTopology(channelNodes, coreRadius) {
    if (channelNodes.length < 2) return;
    const byId = new Map(channelNodes.map(node => [ node.id, node ]));
    const links = [];
    const seen = new Set;
    const addLink = (sourceId, targetId, kind = "mention", weight = 1) => {
        const source = byId.get(sourceId);
        const target = byId.get(targetId);
        if (!source || !target || source === target) return;
        const key = source.id < target.id ? `${source.id}|${target.id}` : `${target.id}|${source.id}`;
        if (seen.has(`${kind}:${key}`)) return;
        seen.add(`${kind}:${key}`);
        links.push({
            source: source,
            target: target,
            kind: kind,
            weight: weight
        });
    };
    for (const relation of state.visibleRelations) {
        addLink(`channel:${relation.sourceChannelId}`, `channel:${relation.targetChannelId}`, "mention", relation.metadata?.mentionCount || 1);
    }
    for (const edge of state.adminEdges) {
        addLink(`channel:${edge.source}`, `channel:${edge.target}`, "admin", 1);
    }
    if (!links.length) return;
    const externalMode = els.includeExternal.checked;
    const showRelationPoints = els.showRelationPoints.checked;
    const iterations = channelNodes.length > 1800 ? 18 : channelNodes.length > 700 ? 34 : 82;
    for (let step = 0; step < iterations; step += 1) {
        for (const link of links) {
            const a = link.source;
            const b = link.target;
            const dx = b.x - a.x;
            const dy = b.y - a.y;
            const distance = Math.hypot(dx, dy) || .001;
            const target = link.kind === "admin" ? Math.max(48, a.radius + b.radius + 28) : (showRelationPoints ? 220 : 172) - Math.min(72, Math.sqrt(link.weight) * 7);
            const strength = link.kind === "admin" ? .14 : externalMode ? .012 : .017;
            const delta = (distance - target) / distance * strength;
            a.x += dx * delta;
            a.y += dy * delta;
            b.x -= dx * delta;
            b.y -= dy * delta;
        }
        repelChannelNeighbors(channelNodes, channelNodes.length > 900 ? .58 : .95);
        const boundary = coreRadius * 1.34;
        for (const node of channelNodes) {
            const distance = Math.hypot(node.x, node.y);
            if (distance <= boundary || distance === 0) continue;
            const pull = (distance - boundary) / distance * .004;
            node.x -= node.x * pull;
            node.y -= node.y * pull;
        }
    }
}

function repelChannelNeighbors(nodes, strength = .6) {
    const cellSize = 72;
    const grid = new Map;
    for (let i = 0; i < nodes.length; i += 1) {
        const node = nodes[i];
        const gx = Math.floor(node.x / cellSize);
        const gy = Math.floor(node.y / cellSize);
        const key = `${gx}:${gy}`;
        if (!grid.has(key)) grid.set(key, []);
        grid.get(key).push(i);
    }
    for (let i = 0; i < nodes.length; i += 1) {
        const a = nodes[i];
        const gx = Math.floor(a.x / cellSize);
        const gy = Math.floor(a.y / cellSize);
        for (let ox = -1; ox <= 1; ox += 1) {
            for (let oy = -1; oy <= 1; oy += 1) {
                const bucket = grid.get(`${gx + ox}:${gy + oy}`) || [];
                for (const j of bucket) {
                    if (j <= i) continue;
                    const b = nodes[j];
                    const dx = b.x - a.x;
                    const dy = b.y - a.y;
                    const distance = Math.hypot(dx, dy) || .001;
                    const wanted = a.radius + b.radius + 38;
                    if (distance >= wanted) continue;
                    const push = (wanted - distance) / distance * strength;
                    const px = dx * push;
                    const py = dy * push;
                    a.x -= px;
                    a.y -= py;
                    b.x += px;
                    b.y += py;
                }
            }
        }
    }
}

function placeAdminGroups() {
    const byChannel = new Map(state.drawNodes.filter(n => n.kind === "channel").map(n => [ n.channelId, n ]));
    for (const group of state.ignored.adminGroups || []) {
        const nodes = group.map(id => byChannel.get(id)).filter(Boolean);
        if (nodes.length < 2) continue;
        const cx = nodes.reduce((sum, n) => sum + n.x, 0) / nodes.length;
        const cy = nodes.reduce((sum, n) => sum + n.y, 0) / nodes.length;
        const radius = Math.max(42, nodes.length * 13);
        nodes.sort((a, b) => adminGroupOrder(a.channelId, b.channelId));
        nodes.forEach((node, index) => {
            const angle = -Math.PI / 2 + index / nodes.length * Math.PI * 2;
            node.x = cx + Math.cos(angle) * radius;
            node.y = cy + Math.sin(angle) * radius;
        });
    }
}

function compactAdminEdges() {
    if (!state.adminEdges.length) return;
    const byChannel = new Map(state.drawNodes.filter(n => n.kind === "channel").map(n => [ n.channelId, n ]));
    for (let pass = 0; pass < 3; pass += 1) {
        for (const edge of state.adminEdges) {
            const a = byChannel.get(edge.source);
            const b = byChannel.get(edge.target);
            if (!a || !b) continue;
            const dx = b.x - a.x;
            const dy = b.y - a.y;
            const distance = Math.hypot(dx, dy) || .001;
            const target = Math.max(46, a.radius + b.radius + 30);
            if (distance <= target * 1.25) continue;
            const cx = (a.x + b.x) / 2;
            const cy = (a.y + b.y) / 2;
            const ux = dx / distance;
            const uy = dy / distance;
            a.x = cx - ux * target / 2;
            a.y = cy - uy * target / 2;
            b.x = cx + ux * target / 2;
            b.y = cy + uy * target / 2;
        }
    }
}

function placeIsolatedInGaps(isolated, linked, coreRadius) {
    if (!isolated.length) return;
    const occupied = linked.map(node => ({
        x: node.x,
        y: node.y,
        r: node.radius + 9
    }));
    let placed = 0;
    const gapRadius = state.drawNodes.length > 1800 ? 13 : 18;
    const rings = Math.ceil(Math.sqrt(isolated.length)) + 24;
    for (let ring = 1; ring < rings && placed < isolated.length; ring += 1) {
        const radius = Math.min(coreRadius * .9, 42 + ring * 18);
        const slots = Math.max(20, Math.floor(radius / 9));
        for (let i = 0; i < slots && placed < isolated.length; i += 1) {
            const angle = i / slots * Math.PI * 2 + ring % 2 * .17;
            const x = Math.cos(angle) * radius;
            const y = Math.sin(angle) * radius;
            if (occupied.some(item => Math.hypot(item.x - x, item.y - y) < item.r + gapRadius)) continue;
            const node = isolated[placed++];
            node.x = x;
            node.y = y;
            occupied.push({
                x: x,
                y: y,
                r: gapRadius
            });
        }
    }
    while (placed < isolated.length) {
        const index = placed;
        const angle = index * Math.PI * (3 - Math.sqrt(5));
        const radius = Math.min(coreRadius * .96, coreRadius * .62 + Math.sqrt(index) * 18);
        isolated[placed].x = Math.cos(angle) * radius;
        isolated[placed].y = Math.sin(angle) * radius;
        placed += 1;
    }
}

function placeRelationNodes(relationNodes) {
    const byId = new Map(state.drawNodes.map(node => [ node.id, node ]));
    const channels = state.drawNodes.filter(node => node.kind === "channel");
    const placedRelations = [];
    for (const node of relationNodes) {
        const source = byId.get(`channel:${node.relation.sourceChannelId}`);
        const target = byId.get(`channel:${node.relation.targetChannelId}`);
        if (!source || !target) continue;
        const candidates = [ .5, .46, .54, .42, .58, .38, .62, .34, .66 ];
        let best = null;
        let bestScore = -Infinity;
        for (const t of candidates) {
            const x = source.x + (target.x - source.x) * t;
            const y = source.y + (target.y - source.y) * t;
            let score = Infinity;
            for (const channel of channels) {
                if (channel === source || channel === target) continue;
                score = Math.min(score, Math.hypot(x - channel.x, y - channel.y) - channel.radius - node.radius - 7);
            }
            for (const relation of placedRelations) {
                score = Math.min(score, Math.hypot(x - relation.x, y - relation.y) - relation.radius - node.radius - 5);
            }
            score -= Math.abs(t - .5) * 18;
            if (score > bestScore) {
                bestScore = score;
                best = {
                    x: x,
                    y: y,
                    t: t
                };
            }
        }
        node.x = best.x;
        node.y = best.y;
        placedRelations.push(node);
    }
}

function compactLongTails() {
    const byId = new Map(state.drawNodes.map(node => [ node.id, node ]));
    const degree = new Map(state.drawNodes.filter(n => n.kind === "channel").map(n => [ n.id, 0 ]));
    const pairs = [];
    for (const relation of state.visibleRelations) {
        pairs.push([ `channel:${relation.sourceChannelId}`, `channel:${relation.targetChannelId}` ]);
    }
    for (const edge of state.drawEdges) {
        if (edge.kind === "mention" && degree.has(edge.source) && degree.has(edge.target)) {
            pairs.push([ edge.source, edge.target ]);
        }
    }
    for (const [sourceId, targetId] of pairs) {
        if (degree.has(sourceId)) degree.set(sourceId, degree.get(sourceId) + 1);
        if (degree.has(targetId)) degree.set(targetId, degree.get(targetId) + 1);
    }
    for (const [sourceId, targetId] of pairs) {
        const a = byId.get(sourceId);
        const b = byId.get(targetId);
        if (!a || !b || a.kind !== "channel" || b.kind !== "channel") continue;
        const da = degree.get(a.id) || 0;
        const db = degree.get(b.id) || 0;
        if (da > 4 && db > 4) continue;
        const loose = da <= db ? a : b;
        const anchor = loose === a ? b : a;
        const distance = Math.hypot(loose.x - anchor.x, loose.y - anchor.y);
        if (distance < 170) continue;
        const angle = Math.atan2(loose.y - anchor.y, loose.x - anchor.x);
        const target = 95 + Math.min(36, Math.max(da, db) * 5);
        loose.x = anchor.x + Math.cos(angle) * target;
        loose.y = anchor.y + Math.sin(angle) * target;
    }
    placeRelationNodes(state.drawNodes.filter(node => node.kind === "relation"));
}

function compactVisibleLowDegreeTails(strength = .35) {
    const channels = state.drawNodes.filter(node => node.kind === "channel");
    if (!channels.length) return;
    const byId = new Map(channels.map(node => [ node.id, node ]));
    const adjacency = new Map(channels.map(node => [ node.id, [] ]));
    const addLink = (sourceId, targetId, weight = 1, admin = false) => {
        if (!adjacency.has(sourceId) || !adjacency.has(targetId)) return;
        adjacency.get(sourceId).push({
            id: targetId,
            weight: weight,
            admin: admin
        });
        adjacency.get(targetId).push({
            id: sourceId,
            weight: weight,
            admin: admin
        });
    };
    for (const relation of state.visibleRelations) {
        addLink(`channel:${relation.sourceChannelId}`, `channel:${relation.targetChannelId}`, relation.metadata?.mentionCount || 1, false);
    }
    for (const edge of state.adminEdges) {
        addLink(`channel:${edge.source}`, `channel:${edge.target}`, 12, true);
    }
    const externalMode = els.includeExternal.checked;
    for (const node of channels) {
        const links = adjacency.get(node.id) || [];
        if (!links.length || links.length > 6) continue;
        let wx = 0;
        let wy = 0;
        let total = 0;
        let hasAdmin = false;
        for (const link of links) {
            const neighbor = byId.get(link.id);
            if (!neighbor) continue;
            const weight = link.admin ? 10 : Math.min(5, Math.sqrt(link.weight || 1));
            wx += neighbor.x * weight;
            wy += neighbor.y * weight;
            total += weight;
            hasAdmin = hasAdmin || link.admin;
        }
        if (!total) continue;
        const cx = wx / total;
        const cy = wy / total;
        const dx = node.x - cx;
        const dy = node.y - cy;
        const distance = Math.hypot(dx, dy) || .001;
        const target = hasAdmin ? Math.max(48, node.radius + 52) : links.length <= 2 ? externalMode ? 78 : 96 : externalMode ? 112 : 136;
        if (distance <= target) continue;
        const nextDistance = distance + (target - distance) * strength;
        node.x = cx + dx / distance * nextDistance;
        node.y = cy + dy / distance * nextDistance;
    }
}

function keepSmallComponentsNearCore(coreRadius, ratio = .9) {
    const channels = state.drawNodes.filter(node => node.kind === "channel");
    const byId = new Map(channels.map(node => [ node.id, node ]));
    const adjacency = new Map(channels.map(node => [ node.id, new Set ]));
    const addLink = (sourceId, targetId) => {
        if (!adjacency.has(sourceId) || !adjacency.has(targetId)) return;
        adjacency.get(sourceId).add(targetId);
        adjacency.get(targetId).add(sourceId);
    };
    for (const relation of state.visibleRelations) {
        addLink(`channel:${relation.sourceChannelId}`, `channel:${relation.targetChannelId}`);
    }
    for (const edge of state.drawEdges) {
        if (edge.kind === "mention") addLink(edge.source, edge.target);
    }
    for (const edge of state.adminEdges) {
        addLink(`channel:${edge.source}`, `channel:${edge.target}`);
    }
    const seen = new Set;
    const components = [];
    for (const node of channels) {
        if (seen.has(node.id)) continue;
        const stack = [ node.id ];
        const ids = [];
        seen.add(node.id);
        while (stack.length) {
            const id = stack.pop();
            ids.push(id);
            for (const next of adjacency.get(id) || []) {
                if (seen.has(next)) continue;
                seen.add(next);
                stack.push(next);
            }
        }
        components.push(ids.map(id => byId.get(id)).filter(Boolean));
    }
    const externalMode = els.includeExternal.checked;
    const maxDistance = coreRadius * ratio;
    for (const component of components) {
        if (component.length === 0 || component.length > 5) continue;
        const cx = component.reduce((sum, node) => sum + node.x, 0) / component.length;
        const cy = component.reduce((sum, node) => sum + node.y, 0) / component.length;
        const distance = Math.hypot(cx, cy);
        if (distance <= maxDistance || distance === 0) continue;
        const key = component.map(node => node.id).sort().join("|");
        const target = externalMode ? maxDistance * (.82 + hashUnit(`${key}:component-radius`) * .14) : maxDistance * (.84 + hashUnit(`${key}:component-radius`) * .12);
        const dx = cx - cx / distance * target;
        const dy = cy - cy / distance * target;
        for (const node of component) {
            node.x -= dx;
            node.y -= dy;
        }
    }
}

function pullSparseOutliers(coreRadius) {
    const channels = state.drawNodes.filter(node => node.kind === "channel");
    const degree = new Map(channels.map(node => [ node.id, 0 ]));
    for (const relation of state.visibleRelations) {
        const sourceId = `channel:${relation.sourceChannelId}`;
        const targetId = `channel:${relation.targetChannelId}`;
        if (degree.has(sourceId)) degree.set(sourceId, degree.get(sourceId) + 1);
        if (degree.has(targetId)) degree.set(targetId, degree.get(targetId) + 1);
    }
    for (const edge of state.adminEdges) {
        const sourceId = `channel:${edge.source}`;
        const targetId = `channel:${edge.target}`;
        if (degree.has(sourceId)) degree.set(sourceId, degree.get(sourceId) + 1);
        if (degree.has(targetId)) degree.set(targetId, degree.get(targetId) + 1);
    }
    const limit = Math.min(coreRadius * .54, els.includeExternal.checked ? 560 : 430);
    const inner = limit * .82;
    for (const node of channels) {
        if ((degree.get(node.id) || 0) > 3) continue;
        const distance = Math.hypot(node.x, node.y);
        if (distance <= limit || distance === 0) continue;
        node.x = node.x / distance * inner;
        node.y = node.y / distance * inner;
    }
}

function compactLowDegreeToNeighbors(coreRadius) {
    const channels = state.drawNodes.filter(node => node.kind === "channel");
    const byId = new Map(channels.map(node => [ node.id, node ]));
    const adjacency = new Map(channels.map(node => [ node.id, [] ]));
    const addLink = (sourceId, targetId, weight = 1) => {
        if (!adjacency.has(sourceId) || !adjacency.has(targetId)) return;
        adjacency.get(sourceId).push({
            id: targetId,
            weight: weight
        });
        adjacency.get(targetId).push({
            id: sourceId,
            weight: weight
        });
    };
    for (const relation of state.visibleRelations) {
        addLink(`channel:${relation.sourceChannelId}`, `channel:${relation.targetChannelId}`, relation.metadata?.mentionCount || 1);
    }
    for (const edge of state.adminEdges) {
        addLink(`channel:${edge.source}`, `channel:${edge.target}`, 8);
    }
    const externalMode = els.includeExternal.checked;
    const originLimit = externalMode ? Math.min(460, coreRadius * .62) : Math.min(430, coreRadius * .58);
    for (const node of channels) {
        const links = adjacency.get(node.id) || [];
        if (!links.length || links.length > 12) continue;
        let wx = 0;
        let wy = 0;
        let total = 0;
        for (const link of links) {
            const neighbor = byId.get(link.id);
            if (!neighbor) continue;
            const weight = Math.min(8, Math.sqrt(link.weight || 1));
            wx += neighbor.x * weight;
            wy += neighbor.y * weight;
            total += weight;
        }
        if (!total) continue;
        const cx = wx / total;
        const cy = wy / total;
        const dx = node.x - cx;
        const dy = node.y - cy;
        const distance = Math.hypot(dx, dy) || .001;
        const target = node.node?.type === "channel_external" ? 72 + Math.min(44, links.length * 10) : 94 + Math.min(58, links.length * 12);
        if (distance > target) {
            node.x = cx + dx / distance * target;
            node.y = cy + dy / distance * target;
        }
        const originDistance = Math.hypot(node.x, node.y);
        if (originDistance > originLimit && originDistance > 0) {
            node.x = node.x / originDistance * originLimit;
            node.y = node.y / originDistance * originLimit;
        }
    }
}

function clampExternalOutliers(coreRadius) {
    if (!els.includeExternal.checked) return;
    const channels = state.drawNodes.filter(node => node.kind === "channel");
    if (channels.length < 800) return;
    const distances = channels.map(node => Math.hypot(node.x, node.y)).filter(Number.isFinite).sort((a, b) => a - b);
    if (!distances.length) return;
    const q92 = distances[Math.floor(distances.length * .92)] || coreRadius;
    const hardLimit = Math.max(520, Math.min(980, q92 + 150));
    const softLimit = hardLimit * .9;
    for (const node of channels) {
        const distance = Math.hypot(node.x, node.y);
        if (!distance || distance <= hardLimit) continue;
        const target = softLimit + hashUnit(`${node.id}:outlier`) * (hardLimit - softLimit);
        node.x = node.x / distance * target;
        node.y = node.y / distance * target;
    }
}

function resolveNodeCollisions(iterations = 56) {
    const nodes = state.drawNodes.filter(node => node.kind === "channel");
    if (nodes.length > 1500) iterations = 24; else if (nodes.length > 700) iterations = 34;
    const cellSize = 64;
    for (let step = 0; step < iterations; step += 1) {
        const grid = new Map;
        for (let i = 0; i < nodes.length; i += 1) {
            const node = nodes[i];
            const gx = Math.floor(node.x / cellSize);
            const gy = Math.floor(node.y / cellSize);
            const key = `${gx}:${gy}`;
            if (!grid.has(key)) grid.set(key, []);
            grid.get(key).push(i);
        }
        for (let i = 0; i < nodes.length; i += 1) {
            const a = nodes[i];
            const gx = Math.floor(a.x / cellSize);
            const gy = Math.floor(a.y / cellSize);
            for (let ox = -1; ox <= 1; ox += 1) {
                for (let oy = -1; oy <= 1; oy += 1) {
                    const bucket = grid.get(`${gx + ox}:${gy + oy}`) || [];
                    for (const j of bucket) {
                        if (j <= i) continue;
                        const a = nodes[i];
                        const b = nodes[j];
                        const wanted = a.radius + b.radius + (nodes.length > 1500 ? 10 : 16);
                        const dx = b.x - a.x;
                        const dy = b.y - a.y;
                        const distance = Math.hypot(dx, dy) || .001;
                        if (distance >= wanted) continue;
                        const push = (wanted - distance) / distance * .64;
                        const ox = dx * push;
                        const oy = dy * push;
                        a.x -= ox;
                        a.y -= oy;
                        b.x += ox;
                        b.y += oy;
                    }
                }
            }
        }
    }
}

function resolveRelationCollisions(iterations = 8) {
    const relations = state.drawNodes.filter(node => node.kind === "relation");
    if (!relations.length) return;
    const channels = state.drawNodes.filter(node => node.kind === "channel");
    if (relations.length > 1200) iterations = 4; else if (relations.length > 700) iterations = 5;
    for (let step = 0; step < iterations; step += 1) {
        const channelCellSize = 44;
        const channelGrid = new Map;
        for (let i = 0; i < channels.length; i += 1) {
            const node = channels[i];
            const gx = Math.floor(node.x / channelCellSize);
            const gy = Math.floor(node.y / channelCellSize);
            const key = `${gx}:${gy}`;
            if (!channelGrid.has(key)) channelGrid.set(key, []);
            channelGrid.get(key).push(i);
        }
        for (const relation of relations) {
            const gx = Math.floor(relation.x / channelCellSize);
            const gy = Math.floor(relation.y / channelCellSize);
            for (let ox = -1; ox <= 1; ox += 1) {
                for (let oy = -1; oy <= 1; oy += 1) {
                    const bucket = channelGrid.get(`${gx + ox}:${gy + oy}`) || [];
                    for (const index of bucket) {
                        const channel = channels[index];
                        const wanted = relation.radius + channel.radius + 7;
                        const dx = relation.x - channel.x;
                        const dy = relation.y - channel.y;
                        const distance = Math.hypot(dx, dy) || .001;
                        if (distance >= wanted) continue;
                        const push = (wanted - distance) / distance * .72;
                        relation.x += dx * push;
                        relation.y += dy * push;
                    }
                }
            }
        }
        const cellSize = 34;
        const grid = new Map;
        for (let i = 0; i < relations.length; i += 1) {
            const node = relations[i];
            const gx = Math.floor(node.x / cellSize);
            const gy = Math.floor(node.y / cellSize);
            const key = `${gx}:${gy}`;
            if (!grid.has(key)) grid.set(key, []);
            grid.get(key).push(i);
        }
        for (let i = 0; i < relations.length; i += 1) {
            const a = relations[i];
            const gx = Math.floor(a.x / cellSize);
            const gy = Math.floor(a.y / cellSize);
            for (let ox = -1; ox <= 1; ox += 1) {
                for (let oy = -1; oy <= 1; oy += 1) {
                    const bucket = grid.get(`${gx + ox}:${gy + oy}`) || [];
                    for (const j of bucket) {
                        if (j <= i) continue;
                        const b = relations[j];
                        const wanted = a.radius + b.radius + 5;
                        const dx = b.x - a.x;
                        const dy = b.y - a.y;
                        const distance = Math.hypot(dx, dy) || .001;
                        if (distance >= wanted) continue;
                        const push = (wanted - distance) / distance * .5;
                        a.x -= dx * push;
                        a.y -= dy * push;
                        b.x += dx * push;
                        b.y += dy * push;
                    }
                }
            }
        }
    }
}

function animateLayoutFrom(previous, duration = 520) {
    const targets = new Map(state.drawNodes.map(node => [ node.id, {
        x: node.x,
        y: node.y
    } ]));
    for (const node of state.drawNodes) {
        const old = previous.get(node.id);
        if (old && Number.isFinite(old.x) && Number.isFinite(old.y)) {
            node.x = old.x;
            node.y = old.y;
        }
    }
    const started = performance.now();
    const tick = now => {
        const t = Math.min(1, (now - started) / duration);
        const eased = 1 - Math.pow(1 - t, 3);
        for (const node of state.drawNodes) {
            const target = targets.get(node.id);
            const old = previous.get(node.id) || target;
            node.x = old.x + (target.x - old.x) * eased;
            node.y = old.y + (target.y - old.y) * eased;
        }
        requestDraw();
        if (t < 1) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
}

async function setViewMode(mode, options = {}) {
    const nextMode = mode === "3d" ? "3d" : "2d";
    state.viewMode = nextMode;
    if (els.viewModeToggle) {
        els.viewModeToggle.textContent = nextMode === "3d" ? "2D" : "3D";
        els.viewModeToggle.classList.toggle("is-active", nextMode === "3d");
        els.viewModeToggle.title = nextMode === "3d" ? "Вернуться в 2D" : "Перейти в 3D";
        els.viewModeToggle.setAttribute("aria-label", els.viewModeToggle.title);
    }
    els.canvas.classList.toggle("is-hidden", nextMode === "3d");
    if (els.graph3d) els.graph3d.hidden = nextMode !== "3d";
    els.tooltip.hidden = true;
    if (nextMode === "3d") {
        await load3DEngine();
        ensure3DGraph();
        syncGraphRenderer(true);
    } else {
        requestDraw();
    }
    if (!options.preserveLayout) fitCurrentView();
    if (options.updateUrl !== false) updateUrlFromState();
}

function load3DEngine() {
    if (typeof ForceGraph3D === "function" && window.THREE) return Promise.resolve();
    if (state.graph3dEngineLoading) return state.graph3dEngineLoading;
    state.graph3dEngineLoading = import("./vendor/three.module.js").then(three => {
        window.THREE = three;
        if (typeof ForceGraph3D === "function") return;
        return new Promise((resolve, reject) => {
            const script = document.createElement("script");
            script.src = "vendor/3d-force-graph.min.js";
            script.async = true;
            script.onload = () => resolve();
            script.onerror = () => reject(new Error("Не удалось загрузить 3D-движок"));
            document.head.appendChild(script);
        });
    });
    return state.graph3dEngineLoading;
}

function syncGraphRenderer(force = false) {
    if (state.viewMode !== "3d") return;
    render3DGraph(force);
}

function ensure3DGraph() {
    if (state.graph3d || !els.graph3d || typeof ForceGraph3D !== "function") return state.graph3d;
    const graph = ForceGraph3D()(els.graph3d).backgroundColor("#080b10").showNavInfo(false).nodeThreeObject(node => create3DNodeObject(node)).nodeThreeObjectExtend(false).nodeLabel(node => node.label || "").linkColor(link => color3DLink(link)).linkWidth(link => width3DLink(link)).linkOpacity(1).onNodeHover(node => {
        if (node) updateTooltipFrom3D(node.sourceNode); else els.tooltip.hidden = true;
    }).onNodeClick(node => {
        state.graph3dLastObjectClick = Date.now();
        state.selected = node?.sourceNode || null;
        renderSelectedDetails();
        updateUrlFromState();
        refresh3DStyles();
    }).onLinkClick(link => {
        const relation = link?.sourceEdge?.relation;
        if (!relation) return;
        state.graph3dLastObjectClick = Date.now();
        state.selected = state.drawNodes.find(node => node.id === relation.id) || {
            id: relation.id,
            kind: "relation",
            relation: relation,
            label: String(relation.metadata?.mentionCount || 1)
        };
        renderSelectedDetails();
        updateUrlFromState();
        refresh3DStyles();
    }).onBackgroundClick(() => {
        state.selected = null;
        els.tooltip.hidden = true;
        renderIntroDetails();
        updateUrlFromState();
        refresh3DStyles();
    });
    graph.d3VelocityDecay(.52);
    graph.d3AlphaDecay(.045);
    graph.cooldownTicks(140);
    state.graph3d = graph;
    return graph;
}

function render3DGraph(force = false) {
    const graph = ensure3DGraph();
    if (!graph) return;
    const signature = [ state.drawNodes.length, state.drawEdges.length, state.lastLayoutSignature, els.showRelationPoints.checked, state.layoutVariant ].join("|");
    if (!force && signature === state.graph3dSignature) {
        refresh3DStyles();
        return;
    }
    state.graph3dSignature = signature;
    state.graph3dSprites.clear();
    const graphNodes = state.drawNodes.filter(node => !node.hidden).map(node => ({
        id: node.id,
        label: node.label,
        kind: node.kind,
        sourceNode: node,
        x: node.x * GRAPH_3D_SCALE,
        y: -node.y * GRAPH_3D_SCALE,
        z: (hashUnit(`${node.id}:z:${state.layoutVariant}`) - .5) * (node.kind === "relation" ? 90 : 220)
    }));
    const visibleNodeIds = new Set(graphNodes.map(node => node.id));
    const graphLinks = build3DGraphLinks(visibleNodeIds);
    graph.graphData({
        nodes: graphNodes,
        links: graphLinks
    });
    refresh3DStyles();
    window.setTimeout(() => fit3DToView(650), 120);
}

function build3DGraphLinks(visibleNodeIds) {
    if (els.showRelationPoints.checked) {
        return state.drawEdges.filter(edge => visibleNodeIds.has(edge.source) && visibleNodeIds.has(edge.target)).map(edge => ({
            source: edge.source,
            target: edge.target,
            kind: edge.kind,
            sourceEdge: edge
        }));
    }
    const links = [];
    const addedRelations = new Set;
    for (const relation of state.visibleRelations) {
        const source = `channel:${relation.sourceChannelId}`;
        const target = `channel:${relation.targetChannelId}`;
        if (!visibleNodeIds.has(source) || !visibleNodeIds.has(target) || addedRelations.has(relation.id)) continue;
        addedRelations.add(relation.id);
        links.push({
            source: source,
            target: target,
            kind: "mention-direct",
            sourceEdge: {
                source: source,
                target: target,
                kind: "mention-direct",
                relation: relation
            }
        });
    }
    for (const edge of state.drawEdges) {
        if (edge.kind !== "admin" || !visibleNodeIds.has(edge.source) || !visibleNodeIds.has(edge.target)) continue;
        links.push({
            source: edge.source,
            target: edge.target,
            kind: edge.kind,
            sourceEdge: edge
        });
    }
    return links;
}

function create3DNodeObject(graphNode) {
    const source = graphNode.sourceNode;
    const sprite = source.kind === "relation" ? create3DRelationSprite(source) : create3DAvatarSprite(source);
    state.graph3dSprites.set(source.id, sprite);
    return sprite;
}

function create3DAvatarSprite(node) {
    const sprite = new THREE.Sprite(new THREE.SpriteMaterial({
        map: create3DAvatarTexture(node),
        transparent: true,
        depthWrite: false
    }));
    const size = Math.max(10, node.radius * 1.85);
    sprite.scale.set(size, size, 1);
    const url = node.node?.avatarUrl;
    if (url) {
        const image = new Image;
        image.crossOrigin = "anonymous";
        image.decoding = "async";
        image.onload = () => {
            sprite.material.map = create3DAvatarTexture(node, image);
            sprite.material.needsUpdate = true;
        };
        image.onerror = () => {};
        image.src = url;
    }
    return sprite;
}

function create3DRelationSprite(node) {
    const sprite = new THREE.Sprite(new THREE.SpriteMaterial({
        map: create3DRelationTexture(node),
        transparent: true,
        depthWrite: false
    }));
    const size = Math.max(7, node.radius * 1.65);
    sprite.scale.set(size, size, 1);
    return sprite;
}

function create3DAvatarTexture(node, image = null) {
    const size = 96;
    const canvas = document.createElement("canvas");
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext("2d");
    const external = node.node?.type === "channel_external";
    const ring = external ? "#82b4ff" : "#43d3aa";
    ctx.clearRect(0, 0, size, size);
    ctx.fillStyle = ring;
    ctx.beginPath();
    ctx.arc(size / 2, size / 2, 47, 0, Math.PI * 2);
    ctx.fill();
    ctx.save();
    ctx.beginPath();
    ctx.arc(size / 2, size / 2, 39, 0, Math.PI * 2);
    ctx.clip();
    if (image) {
        ctx.drawImage(image, 9, 9, 78, 78);
    } else {
        ctx.fillStyle = external ? "#2e4f8f" : "#173f38";
        ctx.fillRect(9, 9, 78, 78);
        ctx.fillStyle = "#dce8f4";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.font = "700 28px system-ui";
        ctx.fillText(initials(node.label), size / 2, size / 2 + 1);
    }
    ctx.restore();
    const texture = new THREE.CanvasTexture(canvas);
    texture.needsUpdate = true;
    return texture;
}

function create3DRelationTexture(node) {
    const size = 96;
    const canvas = document.createElement("canvas");
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext("2d");
    ctx.clearRect(0, 0, size, size);
    ctx.fillStyle = "#ffd04d";
    ctx.beginPath();
    ctx.arc(size / 2, size / 2, 36, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#171200";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.font = `700 ${node.label.length >= 3 ? 24 : 34}px system-ui`;
    ctx.fillText(node.label, size / 2, size / 2 + 1);
    const texture = new THREE.CanvasTexture(canvas);
    texture.needsUpdate = true;
    return texture;
}

function color3DLink(link) {
    const edge = link.sourceEdge;
    const active = activeSet();
    if (active && !is3DLinkActive(edge, active)) return "#27313d";
    return edge.kind === "admin" ? "#43d3aa" : "#7f8fa6";
}

function width3DLink(link) {
    const edge = link.sourceEdge;
    const active = activeSet();
    if (active && !is3DLinkActive(edge, active)) return .55;
    return edge.kind === "admin" ? 2.7 : 1.05;
}

function is3DLinkActive(edge, active) {
    if (!active) return true;
    if (active.edges.has(edgeKey(edge))) return true;
    if (edge.relation && active.nodes.has(edge.relation.id)) return true;
    return false;
}

function refresh3DStyles() {
    if (state.viewMode !== "3d" || !state.graph3d) return;
    for (const [id, sprite] of state.graph3dSprites) {
        if (sprite.material) {
            sprite.material.opacity = 1;
            sprite.material.needsUpdate = true;
        }
    }
    state.graph3d.linkColor(link => color3DLink(link)).linkWidth(link => width3DLink(link));
}

function updateTooltipFrom3D(node) {
    if (!node) {
        els.tooltip.hidden = true;
        return;
    }
    updateTooltip({
        offsetX: state.graph3dPointer.x,
        offsetY: state.graph3dPointer.y
    }, node);
}

function fitCurrentView() {
    if (state.viewMode === "3d") fit3DToView(); else fitToView();
}

function fit3DToView(duration = 520) {
    if (!state.graph3d) return;
    const data = state.graph3d.graphData?.();
    const nodes = data?.nodes || [];
    if (!nodes.length) return;
    const bounds = nodes.reduce((acc, node) => {
        acc.minX = Math.min(acc.minX, Number.isFinite(node.x) ? node.x : 0);
        acc.maxX = Math.max(acc.maxX, Number.isFinite(node.x) ? node.x : 0);
        acc.minY = Math.min(acc.minY, Number.isFinite(node.y) ? node.y : 0);
        acc.maxY = Math.max(acc.maxY, Number.isFinite(node.y) ? node.y : 0);
        acc.minZ = Math.min(acc.minZ, Number.isFinite(node.z) ? node.z : 0);
        acc.maxZ = Math.max(acc.maxZ, Number.isFinite(node.z) ? node.z : 0);
        return acc;
    }, {
        minX: Infinity,
        maxX: -Infinity,
        minY: Infinity,
        maxY: -Infinity,
        minZ: Infinity,
        maxZ: -Infinity
    });
    const center = {
        x: (bounds.minX + bounds.maxX) / 2,
        y: (bounds.minY + bounds.maxY) / 2,
        z: (bounds.minZ + bounds.maxZ) / 2
    };
    const span = Math.max(bounds.maxX - bounds.minX, bounds.maxY - bounds.minY, bounds.maxZ - bounds.minZ, 180);
    state.graph3d.cameraPosition({
        x: center.x,
        y: center.y,
        z: center.z + span * 1.35
    }, center, duration);
}

function zoomCurrentView(factor) {
    if (state.viewMode !== "3d") {
        zoomAt(factor, els.canvas.clientWidth / 2, els.canvas.clientHeight / 2);
        return;
    }
    if (!state.graph3d) return;
    const camera = state.graph3d.camera();
    const next = {
        x: camera.position.x / factor,
        y: camera.position.y / factor,
        z: camera.position.z / factor
    };
    state.graph3d.cameraPosition(next, undefined, 260);
}

function requestDraw() {
    if (state.viewMode === "3d") {
        refresh3DStyles();
        return;
    }
    if (state.frame) return;
    state.frame = requestAnimationFrame(() => {
        state.frame = 0;
        draw();
    });
}

function draw() {
    const canvas = els.canvas;
    const ctx = canvas.getContext("2d");
    const w = canvas.width;
    const h = canvas.height;
    ctx.clearRect(0, 0, w, h);
    ctx.save();
    ctx.translate(state.transform.x, state.transform.y);
    ctx.scale(state.transform.k, state.transform.k);
    const byId = new Map(state.drawNodes.map(node => [ node.id, node ]));
    const active = activeSet();
    if (!els.showRelationPoints.checked) {
        const drawnRelations = new Set;
        for (const relation of state.visibleRelations) {
            if (drawnRelations.has(relation.id)) continue;
            drawnRelations.add(relation.id);
            const a = byId.get(`channel:${relation.sourceChannelId}`);
            const b = byId.get(`channel:${relation.targetChannelId}`);
            if (!a || !b) continue;
            const highlighted = !active || active.nodes.has(relation.id);
            ctx.globalAlpha = active ? highlighted ? 1 : .08 : .58;
            ctx.strokeStyle = "#667386";
            ctx.lineWidth = 1.25;
            ctx.beginPath();
            ctx.moveTo(a.x, a.y);
            ctx.lineTo(b.x, b.y);
            ctx.stroke();
        }
    }
    for (const edge of state.drawEdges) {
        if (!els.showRelationPoints.checked && edge.kind === "mention") continue;
        const a = byId.get(edge.source);
        const b = byId.get(edge.target);
        if (!a || !b) continue;
        const highlighted = !active || active.edges.has(edgeKey(edge));
        ctx.globalAlpha = active ? highlighted ? 1 : .08 : .58;
        ctx.strokeStyle = edge.kind === "admin" ? "#43d3aa" : "#667386";
        ctx.lineWidth = edge.kind === "admin" ? 3.5 : 1.25;
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
        ctx.stroke();
    }
    ctx.globalAlpha = 1;
    for (const node of state.drawNodes) {
        if (node.hidden) continue;
        const activeNode = active ? active.nodes.has(node.id) : true;
        if (!activeNode) ctx.globalAlpha = .16;
        drawNode(ctx, node);
        if (!activeNode) ctx.globalAlpha = 1;
    }
    ctx.restore();
}

function drawNode(ctx, node) {
    if (node.hidden) return;
    if (node.kind === "relation") {
        ctx.fillStyle = "#ffd04d";
        ctx.beginPath();
        ctx.arc(node.x, node.y, node.radius, 0, Math.PI * 2);
        ctx.fill();
        const compactExternal = els.includeExternal.checked && state.visibleChannels.length > 900 && state.transform.k < .72;
        const focused = state.selected?.id === node.id || state.hover?.id === node.id;
        if (compactExternal && !focused) return;
        ctx.fillStyle = "#171200";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        const fontSize = Math.max(5, node.label.length >= 3 ? node.radius * .62 : node.radius * .9);
        ctx.font = `700 ${fontSize}px system-ui`;
        ctx.fillText(node.label, node.x, node.y + .5);
        return;
    }
    const image = getAvatarImage(node.node.avatarUrl);
    const selected = state.selected?.id === node.id || state.hover?.id === node.id;
    const borderColor = selected ? "#ffffff" : node.node.type === "channel_external" ? "#82b4ff" : "#43d3aa";
    ctx.fillStyle = borderColor;
    ctx.beginPath();
    ctx.arc(node.x, node.y, node.radius + 1.6, 0, Math.PI * 2);
    ctx.fill();
    ctx.save();
    ctx.beginPath();
    ctx.arc(node.x, node.y, node.radius + .15, 0, Math.PI * 2);
    ctx.clip();
    if (image?.complete && image.naturalWidth > 1) {
        const r = node.radius + .35;
        ctx.drawImage(image, node.x - r, node.y - r, r * 2, r * 2);
    } else {
        ctx.fillStyle = node.node.type === "channel_external" ? "#2e4f8f" : "#173f38";
        ctx.fillRect(node.x - node.radius, node.y - node.radius, node.radius * 2, node.radius * 2);
        ctx.fillStyle = "#dce8f4";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.font = `700 ${Math.max(8, node.radius * .65)}px system-ui`;
        ctx.fillText(initials(node.label), node.x, node.y);
    }
    ctx.restore();
    ctx.strokeStyle = borderColor;
    ctx.lineWidth = selected ? 3.2 : 2.2;
    ctx.beginPath();
    ctx.arc(node.x, node.y, node.radius + 1.5, 0, Math.PI * 2);
    ctx.stroke();
}

function activeSet() {
    const focus = state.hover || state.selected;
    if (!focus) return null;
    const byId = new Map(state.drawNodes.map(node => [ node.id, node ]));
    const addRelationPath = (nodes, edges, relationNode) => {
        if (!relationNode?.relation) return [];
        const sourceId = `channel:${relationNode.relation.sourceChannelId}`;
        const targetId = `channel:${relationNode.relation.targetChannelId}`;
        nodes.add(relationNode.id);
        nodes.add(sourceId);
        nodes.add(targetId);
        for (const edge of state.drawEdges) {
            if (edge.source === sourceId && edge.target === relationNode.id || edge.source === relationNode.id && edge.target === targetId || edge.source === targetId && edge.target === relationNode.id || edge.source === relationNode.id && edge.target === sourceId) {
                edges.add(edgeKey(edge));
            }
        }
        return [ relationNode.relation.sourceChannelId, relationNode.relation.targetChannelId ];
    };
    const addAdminGroups = (nodes, edges, channelId) => {
        const group = directAdminGroupForChannel(channelId, els.includeExternal.checked || els.adminOnly.checked, els.activeOnly.checked, els.adminOnly.checked);
        if (!group) return null;
        for (const id of group) nodes.add(`channel:${id}`);
        for (const edge of state.drawEdges) {
            if (edge.kind !== "admin") continue;
            if (nodes.has(edge.source) && nodes.has(edge.target)) edges.add(edgeKey(edge));
        }
        return group;
    };
    if (focus.kind === "relation") {
        const nodes = new Set([ focus.id, `channel:${focus.relation.sourceChannelId}`, `channel:${focus.relation.targetChannelId}` ]);
        const edges = new Set(state.drawEdges.filter(edge => nodes.has(edge.source) && nodes.has(edge.target)).map(edgeKey));
        addAdminGroups(nodes, edges, focus.relation.sourceChannelId);
        addAdminGroups(nodes, edges, focus.relation.targetChannelId);
        return {
            nodes: nodes,
            edges: edges
        };
    }
    const nodes = new Set([ focus.id ]);
    const edges = new Set;
    const relationEndpointChannelIds = new Set;
    for (const edge of state.drawEdges) {
        if (edge.kind !== "admin" && (edge.source === focus.id || edge.target === focus.id)) {
            edges.add(edgeKey(edge));
            nodes.add(edge.source);
            nodes.add(edge.target);
            const otherId = edge.source === focus.id ? edge.target : edge.source;
            const other = byId.get(otherId);
            if (other?.kind === "relation") {
                for (const id of addRelationPath(nodes, edges, other)) relationEndpointChannelIds.add(id);
            }
        }
    }
    const focusAdminGroup = addAdminGroups(nodes, edges, focus.channelId);
    for (const channelId of relationEndpointChannelIds) {
        if (channelId === focus.channelId) continue;
        if (focusAdminGroup?.has(channelId)) continue;
        addAdminGroups(nodes, edges, channelId);
    }
    return {
        nodes: nodes,
        edges: edges
    };
}

function getAvatarImage(url) {
    if (!url) return null;
    if (state.images.has(url)) return state.images.get(url);
    const image = new Image;
    image.decoding = "async";
    image.referrerPolicy = "no-referrer";
    image.src = TRANSPARENT_PIXEL;
    state.images.set(url, image);
    state.imageQueue.push({
        image: image,
        url: url
    });
    pumpImageQueue();
    return image;
}

function pumpImageQueue() {
    while (state.loadingImages < state.imageConcurrency && state.imageQueue.length) {
        const item = state.imageQueue.shift();
        state.loadingImages += 1;
        const started = performance.now();
        item.image.onload = item.image.onerror = () => {
            state.loadingImages -= 1;
            tuneImageConcurrency(performance.now() - started);
            requestDraw();
            pumpImageQueue();
        };
        item.image.src = item.url;
    }
}

function tuneImageConcurrency(durationMs) {
    state.imageLoadSamples.push(durationMs);
    if (state.imageLoadSamples.length < 32) return;
    const average = state.imageLoadSamples.reduce((sum, item) => sum + item, 0) / state.imageLoadSamples.length;
    state.imageLoadSamples.length = 0;
    if (average < 220 && state.imageConcurrency < IMAGE_CONCURRENCY_MAX) {
        state.imageConcurrency = Math.min(IMAGE_CONCURRENCY_MAX, state.imageConcurrency + 16);
    } else if (average > 1200 && state.imageConcurrency > IMAGE_CONCURRENCY_MIN) {
        state.imageConcurrency = Math.max(IMAGE_CONCURRENCY_MIN, state.imageConcurrency - 16);
    }
}

function resize() {
    const rect = els.wrap.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, DPR_MAX);
    els.canvas.width = Math.max(1, Math.floor(rect.width * dpr));
    els.canvas.height = Math.max(1, Math.floor(rect.height * dpr));
    els.canvas.style.width = `${rect.width}px`;
    els.canvas.style.height = `${rect.height}px`;
    if (state.graph3d) {
        state.graph3d.width(Math.max(1, Math.floor(rect.width)));
        state.graph3d.height(Math.max(1, Math.floor(rect.height)));
    }
    const ctx = els.canvas.getContext("2d");
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    fitCurrentView();
}

function fitToView(options = {}) {
    if (!state.drawNodes.length) return;
    const bounds = state.drawNodes.reduce((acc, node) => ({
        minX: Math.min(acc.minX, node.x - node.radius),
        minY: Math.min(acc.minY, node.y - node.radius),
        maxX: Math.max(acc.maxX, node.x + node.radius),
        maxY: Math.max(acc.maxY, node.y + node.radius)
    }), {
        minX: Infinity,
        minY: Infinity,
        maxX: -Infinity,
        maxY: -Infinity
    });
    const w = els.canvas.clientWidth;
    const h = els.canvas.clientHeight;
    const pad = 52;
    const scale = Math.min((w - pad * 2) / Math.max(1, bounds.maxX - bounds.minX), (h - pad * 2) / Math.max(1, bounds.maxY - bounds.minY));
    const maxScale = state.drawNodes.length > 2500 ? .82 : state.visibleChannels.length > 1e3 ? 1.15 : 4;
    const next = {
        k: Math.max(.08, Math.min(maxScale, scale)),
        x: 0,
        y: 0
    };
    next.x = w / 2 - (bounds.minX + bounds.maxX) / 2 * next.k;
    next.y = h / 2 - (bounds.minY + bounds.maxY) / 2 * next.k;
    if (options.smooth) {
        animateTransform(next, options.duration || 260);
        return;
    }
    state.transform.k = next.k;
    state.transform.x = next.x;
    state.transform.y = next.y;
    requestDraw();
}

function animateTransform(next, duration = 260) {
    const start = {
        ...state.transform
    };
    const started = performance.now();
    const ease = t => 1 - Math.pow(1 - t, 3);
    const step = now => {
        const t = Math.min(1, (now - started) / duration);
        const e = ease(t);
        state.transform.k = start.k + (next.k - start.k) * e;
        state.transform.x = start.x + (next.x - start.x) * e;
        state.transform.y = start.y + (next.y - start.y) * e;
        requestDraw();
        if (t < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
}

function fitToViewOnceForCurrentView() {
    const signature = [ state.drawNodes.length, state.drawEdges.length, els.includeExternal.checked, els.includeIsolates.checked, els.adminOnly.checked, els.activeOnly.checked, els.showRelationPoints.checked, els.minCount.value, selectedRelationKinds().join("|"), [ ...selectedCategories ].join("|") ].join("::");
    if (signature === state.lastFitSignature) return;
    state.lastFitSignature = signature;
    if (state.simulation) return;
    fitToView();
}

function schedulePostFilterFit() {
    const fit = () => {
        if (state.simulation) return;
        fitToView({
            smooth: true,
            duration: 220
        });
    };
    window.setTimeout(fit, 80);
    window.setTimeout(fit, 620);
}

function fitToActiveSelection() {
    const active = activeSet();
    if (!active?.nodes?.size) return;
    if (state.viewMode === "3d") {
        fit3DToView(420);
        return;
    }
    const nodes = state.drawNodes.filter(node => active.nodes.has(node.id));
    if (!nodes.length) return;
    const bounds = nodes.reduce((acc, node) => ({
        minX: Math.min(acc.minX, node.x - node.radius),
        minY: Math.min(acc.minY, node.y - node.radius),
        maxX: Math.max(acc.maxX, node.x + node.radius),
        maxY: Math.max(acc.maxY, node.y + node.radius)
    }), {
        minX: Infinity,
        minY: Infinity,
        maxX: -Infinity,
        maxY: -Infinity
    });
    const w = els.canvas.clientWidth;
    const h = els.canvas.clientHeight;
    const pad = 96;
    const scale = Math.min((w - pad * 2) / Math.max(1, bounds.maxX - bounds.minX), (h - pad * 2) / Math.max(1, bounds.maxY - bounds.minY));
    state.transform.k = Math.max(.18, Math.min(5.2, scale));
    state.transform.x = w / 2 - (bounds.minX + bounds.maxX) / 2 * state.transform.k;
    state.transform.y = h / 2 - (bounds.minY + bounds.maxY) / 2 * state.transform.k;
}

function onWheel(event) {
    event.preventDefault();
    zoomAt(event.deltaY < 0 ? 1.12 : 1 / 1.12, event.offsetX, event.offsetY);
}

function zoomAt(factor, x, y) {
    const old = state.transform.k;
    const next = Math.max(.04, Math.min(8, old * factor));
    const wx = (x - state.transform.x) / old;
    const wy = (y - state.transform.y) / old;
    state.transform.k = next;
    state.transform.x = x - wx * next;
    state.transform.y = y - wy * next;
    requestDraw();
}

function onPointerDown(event) {
    els.canvas.setPointerCapture(event.pointerId);
    els.canvas.classList.add("is-panning");
    state.drag = {
        x: event.clientX,
        y: event.clientY,
        tx: state.transform.x,
        ty: state.transform.y,
        moved: false
    };
}

function onPointerMove(event) {
    if (state.drag) {
        const dx = event.clientX - state.drag.x;
        const dy = event.clientY - state.drag.y;
        if (Math.abs(dx) + Math.abs(dy) > 2) state.drag.moved = true;
        state.transform.x = state.drag.tx + dx;
        state.transform.y = state.drag.ty + dy;
        requestDraw();
        return;
    }
    const node = hitTest(event.offsetX, event.offsetY);
    if (state.selected && node && !isConnectedToSelected(node)) {
        state.hover = null;
    } else {
        state.hover = node;
    }
    updateTooltip(event, state.hover);
    requestDraw();
}

function onClick(event) {
    if (state.drag?.moved) {
        state.drag = null;
        return;
    }
    state.drag = null;
    const node = hitTest(event.offsetX, event.offsetY);
    state.selected = node;
    renderSelectedDetails();
    if (node) fitToActiveSelection();
    updateUrlFromState();
    requestDraw();
}

window.addEventListener("pointerup", () => {
    state.drag = null;
    els.canvas.classList.remove("is-panning");
});

function hitTest(x, y) {
    const wx = (x - state.transform.x) / state.transform.k;
    const wy = (y - state.transform.y) / state.transform.k;
    let best = null;
    let bestDistance = Infinity;
    for (let i = state.drawNodes.length - 1; i >= 0; i -= 1) {
        const node = state.drawNodes[i];
        if (node.hidden) continue;
        const distance = Math.hypot(wx - node.x, wy - node.y);
        if (distance <= node.radius + 5 && distance < bestDistance) {
            best = node;
            bestDistance = distance;
        }
    }
    return best;
}

function updateTooltip(event, node) {
    if (!node) {
        els.tooltip.hidden = true;
        return;
    }
    els.tooltip.hidden = false;
    els.tooltip.style.left = `${event.offsetX + 12}px`;
    els.tooltip.style.top = `${event.offsetY + 12}px`;
    if (node.kind === "relation") {
        const source = state.channels.get(node.relation.sourceChannelId);
        const target = state.channels.get(node.relation.targetChannelId);
        const sourceTitle = source?.label || node.relation.metadata?.source || node.relation.sourceChannelId;
        const targetTitle = target?.label || node.relation.metadata?.target || node.relation.targetChannelId;
        els.tooltip.innerHTML = `\n      <strong>${escapeHtml(sourceTitle)} ↔ ${escapeHtml(targetTitle)}</strong>\n      <span>${escapeHtml(String(node.relation.metadata?.mentionCount || 1))} упоминаний</span>\n      <span>${escapeHtml(String(node.relation.metadata?.videoCount || node.relation.metadata?.mentionCount || 1))} видео</span>\n    `;
    } else {
        const total = relationCountForChannel(node.channelId);
        els.tooltip.innerHTML = `\n      <strong>${escapeHtml(node.label)}</strong>\n      <span>${total.related} связанных каналов</span>\n      <span>${total.mentions} упоминаний всего</span>\n      <span>упоминает каналы: ${total.outgoingChannels} (${total.outgoingMentions})</span>\n      <span>упоминается каналами: ${total.incomingChannels} (${total.incomingMentions})</span>\n    `;
    }
}

function renderIntroDetails() {
    state.selected = null;
    els.detailsTitle.textContent = "Выберите узел или связь";
    els.detailsDesc.textContent = buildIntroText();
    els.detailsMeta.innerHTML = "";
    els.detailsAvatarLink.hidden = true;
    els.videosSection.hidden = true;
}

function renderSelectedDetails() {
    const node = state.selected;
    if (!node) {
        renderIntroDetails();
        return;
    }
    if (node.kind === "relation") {
        renderRelationDetails(node.relation);
    } else {
        renderChannelDetails(node);
    }
}

function renderChannelDetails(node) {
    const channel = node.node;
    els.detailsTitle.innerHTML = `<a href="${escapeAttr(channel.url || `https://www.youtube.com/channel/${channel.channelId}`)}" target="_blank" rel="noreferrer">${escapeHtml(channel.label || channel.channelId)}</a>`;
    els.detailsDesc.textContent = channel.description || channel.metadata?.category || "";
    if (channel.avatarUrl) {
        els.detailsAvatar.src = channel.avatarUrl;
        els.detailsAvatarLink.href = channel.url || `https://www.youtube.com/channel/${channel.channelId}`;
        els.detailsAvatarLink.hidden = false;
    } else {
        els.detailsAvatarLink.hidden = true;
    }
    const counts = relationCountForChannel(channel.channelId);
    els.detailsMeta.innerHTML = metaHtml([ [ "тип", channel.type === "channel_external" ? "внешний канал" : "канал из списка" ], [ "категория", channel.metadata?.category || channel.description || "нет данных" ], [ "связанных каналов", counts.related ], [ "упоминаний всего", counts.mentions ], [ "канал упоминает", counts.outgoingChannels ], [ "исходящих упоминаний", counts.outgoingMentions ], [ "упоминается каналами", counts.incomingChannels ], [ "входящих упоминаний", counts.incomingMentions ] ]);
    const outgoing = els.relationOutgoing.checked;
    const incoming = els.relationIncoming.checked;
    const relations = state.visibleRelations.filter(relation => relationHasSelectedDirection(relation, channel.channelId, outgoing, incoming)).sort((a, b) => relationMentionCountForChannel(b, channel.channelId, outgoing, incoming) - relationMentionCountForChannel(a, channel.channelId, outgoing, incoming));
    els.videosSection.hidden = false;
    els.relationControls.hidden = false;
    els.videosTitle.textContent = "Связи";
    els.videosCount.textContent = `${relations.length} каналов (${relations.reduce((sum, rel) => sum + relationMentionCountForChannel(rel, channel.channelId, outgoing, incoming), 0)} упоминаний)`;
    els.videoList.innerHTML = relations.map(relation => {
        const direction = relationDirectionLabelForChannel(relation, channel.channelId, outgoing, incoming);
        return `<li class="relation-item">\n      <details class="relation-details" data-relation-id="${escapeAttr(relation.id)}">\n        <summary class="relation-row"><span>${escapeHtml(direction)}</span><span class="badge">${relationMentionCountForChannel(relation, channel.channelId, outgoing, incoming)}</span></summary>\n        <div class="relation-examples">Откройте связь, чтобы загрузить видео.</div>\n      </details>\n    </li>`;
    }).join("") || "<li>Связей по текущим фильтрам нет.</li>";
}

function renderRelationDetails(relation) {
    const source = state.channels.get(relation.sourceChannelId);
    const target = state.channels.get(relation.targetChannelId);
    els.detailsAvatarLink.hidden = true;
    els.detailsTitle.innerHTML = `${channelLink(source, relation.sourceChannelId)} ↔ ${channelLink(target, relation.targetChannelId)}`;
    els.detailsDesc.textContent = `${relation.metadata?.mentionCount || 1} mentions across ${relation.metadata?.videoCount || relation.metadata?.mentionCount || 1} videos.`;
    els.detailsMeta.innerHTML = metaHtml([ [ "тип", relation.metadata?.targetInSciTopus === false ? "с внешним каналом" : "внутри списка" ], [ "упоминаний", relation.metadata?.mentionCount || 1 ], [ "видео", relation.metadata?.videoCount || relation.metadata?.mentionCount || 1 ], [ "контекст коллаборации", relation.metadata?.collabContextCount || 0 ] ]);
    els.videosSection.hidden = false;
    els.relationControls.hidden = true;
    els.videosTitle.textContent = "Видео";
    els.videosCount.textContent = "загрузка";
    els.videoList.innerHTML = "<li>Загрузка видео</li>";
    fetchRelationExamples(relation.id).then(examples => {
        els.videosCount.textContent = `${examples.length}`;
        els.videoList.innerHTML = renderExampleItems(examples, relation);
    });
}

function loadRelationPreview(details) {
    if (details.dataset.loaded === "1") return;
    const relationId = details.dataset.relationId;
    const container = details.querySelector(".relation-examples");
    const relation = state.visibleRelations.find(item => item.id === relationId) || state.relationNodes.find(item => item.id === relationId);
    if (!relationId || !container || !relation) return;
    details.dataset.loaded = "1";
    container.innerHTML = "Загрузка видео...";
    fetchRelationExamples(relationId).then(examples => {
        container.innerHTML = renderExampleItems(examples, relation, {
            nested: true
        });
    }).catch(() => {
        details.dataset.loaded = "";
        container.innerHTML = "Не удалось загрузить видео.";
    });
}

function renderExampleItems(examples, relation, options = {}) {
    const items = examples.slice(0, 30).map(example => {
        const videoId = example.videoId || "";
        const thumb = videoId ? `https://i.ytimg.com/vi/${videoId}/mqdefault.jpg` : "";
        const title = example.videoTitle || example.title || videoId || "Видео";
        const url = example.url || (videoId ? `https://www.youtube.com/watch?v=${videoId}` : "#");
        const fallbackDirection = primaryRelationDirection(relation);
        const fromTitle = example.fromChannelTitle || channelLabel(example.fromChannelId || fallbackDirection.from);
        const toTitle = example.toChannelTitle || channelLabel(example.toChannelId || fallbackDirection.to);
        const date = formatDateMinute(example.publishedAt);
        const isPost = example.source === "youtube_posts" || example.context === "пост в сообществе YouTube";
        const direction = `${fromTitle} → ${toTitle}${date ? ` · ${date}` : ""}${isPost ? " · пост YouTube" : ""}`;
        const sourceNote = isPost ? '<small class="example-source-note">Источник: пост в сообществе; ссылка ведет на прикрепленное видео.</small>' : "";
        return `<li>\n      <div class="example-video">\n        <small class="example-direction">${escapeHtml(direction)}</small>\n        ${thumb ? `<img src="${thumb}" alt="">` : '<div class="example-thumb-placeholder"></div>'}\n        <a href="${escapeAttr(url)}" target="_blank" rel="noreferrer">${escapeHtml(title)}</a>\n        ${sourceNote}\n      </div>\n    </li>`;
    }).join("");
    const empty = "<li>Видео не найдены.</li>";
    if (!options.nested) return items || empty;
    return `<ul class="relation-example-list">${items || empty}</ul>`;
}

async function fetchRelationExamples(relationId) {
    if (examplesCache.has(relationId)) return examplesCache.get(relationId);
    const response = await fetch(`/api/youtube-collab-examples?relationId=${encodeURIComponent(relationId)}`, {
        cache: "no-store"
    });
    if (!response.ok) return [];
    const payload = await response.json();
    const examples = payload.examples || [];
    examplesCache.set(relationId, examples);
    return examples;
}

function channelLabel(channelId) {
    const channel = state.channels.get(channelId);
    return channel?.label || channelId || "канал";
}

function channelPassesActiveFilter(channel, activeOnly) {
    if (!channel || !activeOnly) return true;
    if (channel.type === "channel_external") return true;
    return !!channel.metadata?.activeLastYear;
}

function formatDateMinute(value) {
    if (!value) return "";
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return "";
    const pad = item => String(item).padStart(2, "0");
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function updateStatus() {
    const mentions = state.visibleRelations.reduce((sum, relation) => sum + (relation.metadata?.mentionCount || 1), 0);
    els.status.textContent = `${state.visibleChannels.length} каналов, ${state.visibleRelations.length} связей, ${mentions} упоминаний`;
    if (els.filterSummary) els.filterSummary.textContent = "";
}

function buildFilterSummary() {
    const parts = [];
    if (els.includeExternal.checked) parts.push("внешние каналы включены");
    if (els.includeIsolates.checked) parts.push("каналы без связей включены");
    if (els.adminOnly.checked) parts.push("показаны только авторские группы");
    if (els.activeOnly.checked) parts.push("только активные за год");
    return parts.length ? `Фильтры: ${parts.join(", ")}.` : "";
}

function buildIntroText() {
    const parts = [ "Карта показывает только каналы, между которыми найдены связи в описаниях или названиях видео.", "Точка между каналами показывает найденные упоминания в видео. Зелёная линия соединяет каналы одного проекта; такие связи не считаются коллаборациями.", "Упоминание не всегда означает коллаборацию: иногда это ссылка на источник, взаимная поддержка или рекомендация." ];
    const mode = buildFilterSummary();
    if (mode) parts.push(mode);
    if (els.includeExternal.checked) parts.push("Внешний режим добавляет каналы, найденные в упоминаниях, даже если их нет в исходном списке.");
    if (els.includeIsolates.checked) parts.push("Каналы без связей показываются для полноты списка внутри выбранных фильтров.");
    return parts.join(" ");
}

function resetFilters() {
    els.search.value = "";
    els.search.closest(".search-box").classList.remove("has-value");
    els.includeExternal.checked = false;
    els.includeIsolates.checked = false;
    els.adminOnly.checked = false;
    els.activeOnly.checked = false;
    els.showRelationPoints.checked = true;
    els.minCount.value = "2";
    els.minCountRange.value = "2";
    updateRangeFill();
    for (const checkbox of els.relationKindList.querySelectorAll("input[data-relation-kind]")) {
        checkbox.checked = DEFAULT_RELATION_KINDS.has(checkbox.dataset.relationKind);
    }
    syncRelationKindValue();
    els.relationOutgoing.checked = true;
    els.relationIncoming.checked = true;
    selectedCategories.clear();
    for (const category of state.categories) selectedCategories.add(category);
    for (const checkbox of els.categoryList.querySelectorAll("input")) checkbox.checked = true;
    applyFilters();
}

function syncAdminOnlyMin() {
    if (els.adminOnly.checked) {
        if (!els.minCount.disabled) state.previousMinCount = Number(els.minCount.value || 2);
        if (!els.includeIsolates.disabled) state.previousIncludeIsolates = els.includeIsolates.checked;
        els.includeIsolates.checked = false;
        els.includeIsolates.disabled = true;
        els.minCount.value = "1";
        els.minCountRange.value = "1";
        els.minCount.disabled = true;
        els.minCountRange.disabled = true;
        updateRangeFill();
        return;
    }
    if (els.minCount.disabled) {
        const value = Math.max(1, state.previousMinCount || 2);
        els.minCount.value = String(value);
        els.minCountRange.value = String(value);
    }
    els.minCount.disabled = false;
    els.minCountRange.disabled = false;
    if (els.includeIsolates.disabled) {
        els.includeIsolates.disabled = false;
        els.includeIsolates.checked = !!state.previousIncludeIsolates;
    }
    updateRangeFill();
}

function relationMatchesKind(typeMix, kind) {
    if (kind === "all") return true;
    if (kind === "collab") return Number(typeMix.collabContext || typeMix.title_collab || 0) > 0;
    if (kind === "video") return Number(typeMix.videoLinks || typeMix.video_link || 0) > 0;
    if (kind === "channel") return Number(typeMix.channelLinks || 0) > 0 || [ "channel_link", "custom_channel_link", "legacy_user_link" ].some(key => Number(typeMix[key] || 0) > 0);
    if (kind === "handle") return Number(typeMix.handleMentions || 0) > 0 || [ "handle_link", "handle_mention" ].some(key => Number(typeMix[key] || 0) > 0);
    if (kind === "posts") return Number(typeMix.youtubePosts || 0) > 0;
    return true;
}

function relationMatchesAnyKind(typeMix, kinds) {
    if (!kinds.length) return false;
    return kinds.some(kind => relationMatchesKind(typeMix, kind));
}

function relationMatchesCategory(relation) {
    const source = state.channels.get(relation.sourceChannelId);
    const target = state.channels.get(relation.targetChannelId);
    return channelMatchesCategory(source) || channelMatchesCategory(target);
}

function channelMatchesCategory(channel) {
    if (!channel) return false;
    if (channel.type === "channel_external") return true;
    return selectedCategories.has(channel.metadata?.category || channel.description || "");
}

function buildAdminEdges(allowExternal, activeOnly, adminOnly = false) {
    const edges = [];
    const added = new Set;
    const channelAllowed = channel => {
        if (!channel) return false;
        if (!allowExternal && channel.type === "channel_external") return false;
        if (!channelPassesActiveFilter(channel, activeOnly)) return false;
        return true;
    };
    const addEdge = (source, target) => {
        if (!source || !target || source === target) return;
        const key = pairKey(source, target);
        if (added.has(key)) return;
        const sourceNode = state.channels.get(source);
        const targetNode = state.channels.get(target);
        if (!channelAllowed(sourceNode)) return;
        if (!channelAllowed(targetNode)) return;
        added.add(key);
        edges.push({
            source: source,
            target: target
        });
    };
    for (const group of state.ignored.adminGroups || []) {
        const nodes = group.filter(id => {
            const channel = state.channels.get(id);
            return channelAllowed(channel);
        }).sort(adminGroupOrder);
        if (nodes.length < 2) continue;
        for (let i = 0; i < nodes.length; i += 1) {
            const next = nodes[(i + 1) % nodes.length];
            if (nodes.length === 2 && i > 0) continue;
            addEdge(nodes[i], next);
        }
    }
    for (const key of legacyAdminPairKeys) {
        const [source, target] = key.split("::");
        if (pairCoveredByAdminGroupPerimeter(source, target, allowExternal, activeOnly)) continue;
        addEdge(source, target);
    }
    return edges;
}

function pairCoveredByAdminGroupPerimeter(source, target, allowExternal = true, activeOnly = false) {
    for (const group of state.ignored.adminGroups || []) {
        if (!group.includes(source) || !group.includes(target)) continue;
        const nodes = group.filter(id => {
            const channel = state.channels.get(id);
            return channel && (allowExternal || channel.type !== "channel_external") && channelPassesActiveFilter(channel, activeOnly);
        }).sort(adminGroupOrder);
        if (nodes.length < 3) return false;
        return true;
    }
    return false;
}

function layoutAdminOnly(channelNodes) {
    const byId = new Map(channelNodes.map(node => [ node.id, node ]));
    const adjacency = new Map(channelNodes.map(node => [ node.id, new Set ]));
    for (const edge of state.adminEdges) {
        const a = `channel:${edge.source}`;
        const b = `channel:${edge.target}`;
        if (!adjacency.has(a) || !adjacency.has(b)) continue;
        adjacency.get(a).add(b);
        adjacency.get(b).add(a);
    }
    const components = [];
    const seen = new Set;
    for (const node of channelNodes) {
        if (seen.has(node.id)) continue;
        const stack = [ node.id ];
        const component = [];
        seen.add(node.id);
        while (stack.length) {
            const id = stack.pop();
            const item = byId.get(id);
            if (item) component.push(item);
            for (const next of adjacency.get(id) || []) {
                if (seen.has(next)) continue;
                seen.add(next);
                stack.push(next);
            }
        }
        if (component.length) components.push(component);
    }
    components.sort((a, b) => b.length - a.length || a[0].label.localeCompare(b[0].label, "ru"));
    const golden = Math.PI * (3 - Math.sqrt(5));
    const componentSpacing = 158;
    components.forEach((component, componentIndex) => {
        component.sort((a, b) => a.label.localeCompare(b.label, "ru"));
        const centerRadius = componentIndex === 0 ? 0 : Math.sqrt(componentIndex + .2) * componentSpacing;
        const centerAngle = componentIndex * golden + state.layoutVariant * .41 - Math.PI / 2;
        const cx = Math.cos(centerAngle) * centerRadius;
        const cy = Math.sin(centerAngle) * centerRadius;
        if (component.length === 1) {
            component[0].x = cx;
            component[0].y = cy;
            return;
        }
        if (component.length === 2) {
            const angle = hashAngle(component.map(node => node.id).join("|"));
            const distance = Math.max(86, component[0].radius + component[1].radius + 54);
            component[0].x = cx - Math.cos(angle) * distance / 2;
            component[0].y = cy - Math.sin(angle) * distance / 2;
            component[1].x = cx + Math.cos(angle) * distance / 2;
            component[1].y = cy + Math.sin(angle) * distance / 2;
            return;
        }
        const radius = Math.max(48, Math.min(96, component.length * 17));
        component.forEach((node, index) => {
            const angle = -Math.PI / 2 + index / component.length * Math.PI * 2;
            node.x = cx + Math.cos(angle) * radius;
            node.y = cy + Math.sin(angle) * radius;
        });
    });
    resolveNodeCollisions(12);
}

function adminGroupForChannel(channelId) {
    return adminComponentForChannel(channelId) || adminGroupsForChannel(channelId)[0] || null;
}

function adminGroupsForChannel(channelId) {
    const groups = [];
    for (const group of state.ignored.adminGroups || []) {
        if (group.includes(channelId)) groups.push(new Set(group));
    }
    return groups;
}

function directAdminGroupForChannel(channelId, allowExternal = true, activeOnly = false, adminOnly = false) {
    if (!channelId) return null;
    const allow = id => {
        const channel = state.channels.get(id);
        if (!channel) return false;
        if (!allowExternal && channel.type === "channel_external") return false;
        if (!channelPassesActiveFilter(channel, activeOnly)) return false;
        return true;
    };
    if (!allow(channelId)) return null;
    const ids = new Set;
    for (const group of state.ignored.adminGroups || []) {
        if (!group.includes(channelId)) continue;
        const present = group.filter(id => allow(id));
        if (present.length > 1) for (const id of present) ids.add(id);
    }
    for (const key of legacyAdminPairKeys) {
        const [source, target] = key.split("::");
        if (source !== channelId && target !== channelId) continue;
        if (allow(source) && allow(target)) {
            ids.add(source);
            ids.add(target);
        }
    }
    return ids.size > 1 ? ids : null;
}

function adminComponentForChannel(channelId, allowExternal = true, activeOnly = false, adminOnly = false) {
    if (!channelId) return null;
    const allow = id => {
        const channel = state.channels.get(id);
        if (!channel) return false;
        if (!allowExternal && channel.type === "channel_external") return false;
        if (!channelPassesActiveFilter(channel, activeOnly)) return false;
        return true;
    };
    if (!allow(channelId)) return null;
    const seen = new Set([ channelId ]);
    const queue = [ channelId ];
    while (queue.length) {
        const current = queue.shift();
        for (const group of state.ignored.adminGroups || []) {
            if (!group.includes(current)) continue;
            for (const id of group) {
                if (seen.has(id) || !allow(id)) continue;
                seen.add(id);
                queue.push(id);
            }
        }
        for (const key of legacyAdminPairKeys) {
            const [a, b] = key.split("::");
            const other = current === a ? b : current === b ? a : null;
            if (!other || seen.has(other) || !allow(other)) continue;
            seen.add(other);
            queue.push(other);
        }
    }
    return seen.size > 1 ? seen : null;
}

function adminGroupOrder(a, b) {
    const channelA = state.channels.get(a);
    const channelB = state.channels.get(b);
    const labelA = channelA?.label || a;
    const labelB = channelB?.label || b;
    return labelA.localeCompare(labelB, "ru") || a.localeCompare(b);
}

function adminVisibleChannelIds(allowExternal, activeOnly, adminOnly = false) {
    const ids = new Set;
    const allow = id => {
        const channel = state.channels.get(id);
        if (!channel) return false;
        if (!allowExternal && channel.type === "channel_external") return false;
        if (!channelPassesActiveFilter(channel, activeOnly)) return false;
        return true;
    };
    for (const group of state.ignored.adminGroups || []) {
        const present = group.filter(id => allow(id));
        if (present.length > 1) for (const id of present) ids.add(id);
    }
    for (const key of legacyAdminPairKeys) {
        const [source, target] = key.split("::");
        if (allow(source) && allow(target)) {
            ids.add(source);
            ids.add(target);
        }
    }
    return ids;
}

function globalLinkedInternalChannels() {
    const ids = new Set;
    const nodes = state.fullGraph?.nodes || state.defaultGraph?.nodes || [];
    for (const node of nodes) {
        if (!node.type?.startsWith("relation_")) continue;
        if (node.sourceChannelId) ids.add(node.sourceChannelId);
        if (node.targetChannelId) ids.add(node.targetChannelId);
    }
    for (const group of state.ignored.adminGroups || []) {
        for (const id of group) ids.add(id);
    }
    for (const key of adminPairKeys) {
        const [source, target] = key.split("::");
        ids.add(source);
        ids.add(target);
    }
    return ids;
}

function parseRelationId(relationId) {
    const match = String(relationId || "").match(/^relation:(UC[A-Za-z0-9_-]{22}):(UC[A-Za-z0-9_-]{22})$/);
    return match ? {
        source: match[1],
        target: match[2]
    } : null;
}

function relationCountForChannel(channelId) {
    const related = new Set;
    let mentions = 0;
    let outgoingMentions = 0;
    let incomingMentions = 0;
    const outgoingChannels = new Set;
    const incomingChannels = new Set;
    for (const relation of state.visibleRelations) {
        for (const direction of relationDirections(relation)) {
            const count = direction.count || 1;
            if (direction.from === channelId) {
                related.add(direction.to);
                outgoingChannels.add(direction.to);
                mentions += count;
                outgoingMentions += count;
            }
            if (direction.to === channelId) {
                related.add(direction.from);
                incomingChannels.add(direction.from);
                mentions += count;
                incomingMentions += count;
            }
        }
    }
    return {
        related: related.size,
        mentions: mentions,
        outgoingChannels: outgoingChannels.size,
        incomingChannels: incomingChannels.size,
        outgoingMentions: outgoingMentions,
        incomingMentions: incomingMentions
    };
}

function relationDirections(relation) {
    const directions = relation.metadata?.directions;
    if (Array.isArray(directions) && directions.length) {
        return directions.map(direction => ({
            from: direction.fromChannelId,
            to: direction.toChannelId,
            count: Number(direction.count || 1)
        })).filter(direction => direction.from && direction.to && direction.from !== direction.to);
    }
    return [ {
        from: relation.sourceChannelId,
        to: relation.targetChannelId,
        count: Number(relation.metadata?.mentionCount || 1)
    } ];
}

function primaryRelationDirection(relation) {
    return relationDirections(relation)[0] || {
        from: relation.sourceChannelId,
        to: relation.targetChannelId,
        count: Number(relation.metadata?.mentionCount || 1)
    };
}

function relationHasSelectedDirection(relation, channelId, outgoing, incoming) {
    return relationDirections(relation).some(direction => outgoing && direction.from === channelId || incoming && direction.to === channelId);
}

function relationMentionCountForChannel(relation, channelId, outgoing = true, incoming = true) {
    let total = 0;
    for (const direction of relationDirections(relation)) {
        if (outgoing && direction.from === channelId || incoming && direction.to === channelId) {
            total += direction.count || 1;
        }
    }
    return total || 1;
}

function relationDirectionLabelForChannel(relation, channelId, outgoing = true, incoming = true) {
    const labels = [];
    const seen = new Set;
    for (const direction of relationDirections(relation)) {
        if (!(outgoing && direction.from === channelId || incoming && direction.to === channelId)) continue;
        const label = `${channelLabel(direction.from)} → ${channelLabel(direction.to)}`;
        if (!seen.has(label)) {
            seen.add(label);
            labels.push(label);
        }
    }
    if (labels.length) return labels.join(" · ");
    return `${channelLabel(relation.sourceChannelId)} ↔ ${channelLabel(relation.targetChannelId)}`;
}

function relationRadius(count) {
    const digits = String(count || 0).length;
    if (digits <= 1) return 10;
    if (digits === 2) return 13;
    return 16;
}

function heavyRelationRadius(count) {
    const digits = String(count || 0).length;
    if (digits <= 1) return 5.5;
    if (digits === 2) return 7;
    return 8.5;
}

function relationTouches(relation, channelId) {
    return relation.sourceChannelId === channelId || relation.targetChannelId === channelId;
}

function relationIsAdminPair(relation) {
    return adminPairKeys.has(pairKey(relation.sourceChannelId, relation.targetChannelId));
}

function isConnectedToSelected(node) {
    if (!state.selected) return true;
    const active = activeSet();
    return active?.nodes.has(node.id);
}

function nodeStillVisible(node) {
    return state.drawNodes.some(item => item.id === node.id);
}

function pairKey(a, b) {
    return [ a, b ].sort().join("::");
}

function hashAngle(value) {
    let hash = 0;
    for (const char of String(value || "")) {
        hash = hash * 31 + char.charCodeAt(0) >>> 0;
    }
    return hash / 4294967295 * Math.PI * 2;
}

function hashUnit(value) {
    let hash = 2166136261;
    for (const char of String(value || "")) {
        hash ^= char.charCodeAt(0);
        hash = Math.imul(hash, 16777619) >>> 0;
    }
    return hash / 4294967295;
}

function edgeKey(edge) {
    return `${edge.source}->${edge.target}:${edge.kind}`;
}

function channelSearchText(channel) {
    return normalize([ channel.label, channel.channelId, channel.description, channel.metadata?.category ].filter(Boolean).join(" "));
}

function relationSearchText(relation) {
    return normalize([ relation.id, relation.metadata?.sourceTitle, relation.metadata?.targetTitle, relation.sourceChannelId, relation.targetChannelId ].filter(Boolean).join(" "));
}

function normalize(value) {
    return String(value || "").toLowerCase().trim();
}

function searchVariants(query) {
    const normalized = normalize(query);
    if (!normalized) return [];
    return [ ...new Set([ normalized, switchKeyboardLayout(normalized, "en-to-ru"), switchKeyboardLayout(normalized, "ru-to-en") ].filter(Boolean)) ];
}

function matchesSearchText(text, variants) {
    if (!variants.length) return true;
    return variants.some(variant => text.includes(variant));
}

function switchKeyboardLayout(value, direction) {
    const en = "`qwertyuiop[]asdfghjkl;'zxcvbnm,./";
    const ru = "ёйцукенгшщзхъфывапролджэячсмитьбю.";
    const from = direction === "en-to-ru" ? en : ru;
    const to = direction === "en-to-ru" ? ru : en;
    let result = "";
    let changed = false;
    for (const char of String(value || "")) {
        const index = from.indexOf(char);
        if (index === -1) {
            result += char;
        } else {
            result += to[index];
            changed = true;
        }
    }
    return changed ? result : "";
}

function initials(label) {
    return String(label || "?").trim().slice(0, 2).toUpperCase();
}

function metaHtml(rows) {
    return rows.map(([key, value]) => `<dt>${escapeHtml(key)}</dt><dd>${escapeHtml(value)}</dd>`).join("");
}

function channelLink(channel, fallbackId) {
    const title = channel?.label || fallbackId;
    const url = channel?.url || `https://www.youtube.com/channel/${fallbackId}`;
    return `<a href="${escapeAttr(url)}" target="_blank" rel="noreferrer">${escapeHtml(title)}</a>`;
}

function escapeHtml(value) {
    return String(value ?? "").replace(/[&<>"']/g, char => ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#39;"
    }[char]));
}

function escapeAttr(value) {
    return escapeHtml(value).replace(/`/g, "&#96;");
}

function isMobile() {
    return window.matchMedia("(max-width: 900px)").matches;
}