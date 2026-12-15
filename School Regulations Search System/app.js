import * as webllm from "https://esm.run/@mlc-ai/web-llm";

const modelId = "Phi-3-mini-4k-instruct-q4f16_1-MLC";
let engine;
let fileTree = {};
let schoolDataChunks = [];
let fullSchoolText = "";
let currentPdfUrl = "";
let currentPdfPaths = [];

let chatHistory = JSON.parse(localStorage.getItem('schoolChatHistory') || '[]');
const historyBox = document.getElementById('history-box');

function renderHistory() {
    if (!historyBox) return;
    if (chatHistory.length === 0) {
        historyBox.innerHTML = '<p class="text-muted small">暫無查詢紀錄。</p>';
        return;
    }
    let html = '';
    [...chatHistory].reverse().forEach((item, revIdx) => {
        const idx = chatHistory.length - 1 - revIdx;
        html += `
        <div class="card mb-3 shadow-sm border-0 bg-light history-card" style="cursor: pointer;" onclick="window.restoreHistoryTurn(${idx})">
            <div class="card-body">
                <div class="text-primary fw-bold mb-2"><i class="fas fa-question-circle"></i> ${item.query}</div>
                <div class="bg-white p-3 rounded border mb-2 text-dark" style="font-size:0.95rem;">${item.reply.replace(/\n/g, '<br>')}</div>
                <div class="text-muted text-end" style="font-size: 0.75rem;">${item.time}</div>
                <div class="text-secondary small mt-1 text-center"><i class="fas fa-history"></i> 點擊復原此對話狀態</div>
            </div>
        </div>`;
    });
    historyBox.innerHTML = html;
}

document.getElementById('btn-clear-history')?.addEventListener('click', () => {
    if(confirm('確定要清空所有歷史紀錄嗎？')) {
        chatHistory = [];
        localStorage.removeItem('schoolChatHistory');
        renderHistory();
    }
});

pdfjsLib.GlobalWorkerOptions.workerSrc = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/2.16.105/pdf.worker.min.js';

const selModel = document.getElementById('model-select');
const apiKeyContainer = document.getElementById('api-key-container');
const apiKeyInput = document.getElementById('api-key-input');

if (localStorage.getItem('geminiApiKey')) apiKeyInput.value = localStorage.getItem('geminiApiKey');

apiKeyInput.addEventListener('input', () => {
    localStorage.setItem('geminiApiKey', apiKeyInput.value);
});

const MODEL_CATALOG = [
    { id: 'Qwen2.5-7B-Instruct-q4f16_1-MLC', name: 'Qwen2.5 7B (本機)', type: 'local', minVramGB: 5.2, chineseScore: 98, reasoningScore: 94, perfScore: 85, requiresF16: true, note: '中文最強・高推理' },
    { id: 'gemma-2-9b-it-q4f16_1-MLC', name: 'Gemma 2 9B (本機)', type: 'local', minVramGB: 6.4, chineseScore: 84, reasoningScore: 95, perfScore: 80, requiresF16: true, note: '高推理・Google開源' },
    { id: 'Llama-3.1-8B-Instruct-q4f16_1-MLC', name: 'Llama 3.1 8B (本機)', type: 'local', minVramGB: 5.0, chineseScore: 78, reasoningScore: 88, perfScore: 84, requiresF16: true, note: '中高推理・Meta' },
    { id: 'Qwen2.5-3B-Instruct-q4f16_1-MLC', name: 'Qwen2.5 3B (本機)', type: 'local', minVramGB: 2.5, chineseScore: 92, reasoningScore: 86, perfScore: 94, requiresF16: true, note: '中文極佳・輕量高效' },
    { id: 'Phi-3.5-mini-instruct-q4f16_1-MLC', name: 'Phi-3.5 Mini (本機)', type: 'local', minVramGB: 2.6, chineseScore: 76, reasoningScore: 84, perfScore: 90, requiresF16: true, note: '輕量推理・微軟' },
    { id: 'Qwen2.5-1.5B-Instruct-q4f16_1-MLC', name: 'Qwen2.5 1.5B (本機)', type: 'local', minVramGB: 1.5, chineseScore: 84, reasoningScore: 74, perfScore: 96, requiresF16: true, note: '中文佳・極輕量' },
    { id: 'Qwen2.5-1.5B-Instruct-q4f32_1-MLC', name: 'Qwen2.5 1.5B FP32 (無FP16備援)', type: 'local', minVramGB: 2.4, chineseScore: 84, reasoningScore: 74, perfScore: 70, requiresF16: false, note: '相容模式・較吃顯存' },
    { id: 'Phi-3-mini-4k-instruct-q4f16_1-MLC', name: 'Phi-3 Mini (本機舊版)', type: 'local', minVramGB: 2.5, chineseScore: 70, reasoningScore: 76, perfScore: 88, requiresF16: true, note: '極輕量快速' },
    { id: 'Qwen2.5-0.5B-Instruct-q4f16_1-MLC', name: 'Qwen2.5 0.5B (極限超輕量)', type: 'local', minVramGB: 0.9, chineseScore: 70, reasoningScore: 55, perfScore: 98, requiresF16: true, note: '低階顯卡保底' },
    { id: 'gemini-1.5-pro-latest', name: 'Gemini 1.5 Pro (需 API 金鑰)', type: 'api', minVramGB: 0, chineseScore: 99, reasoningScore: 99, perfScore: 90, requiresF16: false, note: '雲端旗艦・不吃顯卡' },
    { id: 'gemini-1.5-flash-latest', name: 'Gemini 1.5 Flash (需 API 金鑰)', type: 'api', minVramGB: 0, chineseScore: 96, reasoningScore: 94, perfScore: 98, requiresF16: false, note: '雲端高速・不吃顯卡' }
];

let hardwareProfile = {
    hasWebGPU: false,
    isSoftware: false,
    gpuName: '未偵測',
    supportsF16: false,
    maxBufferSizeGB: 0,
    ramGB: 0,
    cpuCores: 0,
    estimatedVramGB: 0,
    tier: 'unsupported'
};

let currentLoadedContextWindow = 4096;

function estimateVramFromGpu(gpuName, maxBufferSizeGB, ramGB) {
    const g = (gpuName || '').toLowerCase();
    // High-end discrete GPUs
    if (/rtx\s*(4090|4080|4070|3090|3080|3070|5090|5080|5070)|rx\s*(7900|7800|6900|6800)|apple\s*m\d+\s*(max|ultra)/i.test(g)) {
        return 10.0;
    }
    // Mid-range discrete GPUs / Apple Pro
    if (/rtx\s*(4060|3060|2080|2070)|rx\s*(7700|7600|6700|6600)|arc\s*a(770|750|580)|apple\s*m\d+\s*pro/i.test(g)) {
        return 7.5;
    }
    // Entry discrete GPUs
    if (/rtx\s*(3050|2060)|gtx\s*(1660|1650|1080|1070|1060)|rx\s*(6500|6400|580|570)/i.test(g)) {
        return 4.0;
    }
    // Apple Silicon unified memory
    if (/apple\s*m\d+/i.test(g)) {
        return ramGB >= 8 ? 5.0 : 2.5;
    }
    // Integrated GPUs
    if (/intel|iris|uhd|hd\s*graphics|radeon\(tm\)\s*graphics|vega/i.test(g)) {
        if (maxBufferSizeGB >= 2 && ramGB >= 8) return 3.0;
        return 1.8;
    }
    // Fallback based on buffer limits & RAM
    if (maxBufferSizeGB >= 2.0 && ramGB >= 8) return 4.5;
    if (maxBufferSizeGB >= 1.0 && ramGB >= 4) return 2.8;
    return 1.5;
}

async function detectHardwareProfile() {
    const ramGB = navigator.deviceMemory || 0;
    const cpuCores = navigator.hardwareConcurrency || 0;
    let hasWebGPU = !!navigator.gpu;
    let isSoftware = false;
    let gpuName = '不支援 WebGPU';
    let supportsF16 = false;
    let maxBufferSizeGB = 0;
    let estimatedVramGB = 0;

    if (hasWebGPU) {
        try {
            let adapter = await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' });
            if (!adapter) adapter = await navigator.gpu.requestAdapter();
            if (adapter) {
                const info = adapter.info || (adapter.requestAdapterInfo ? await adapter.requestAdapterInfo() : {}) || {};
                gpuName = info.description || info.device || info.architecture || info.vendor || 'WebGPU 相容顯示卡';
                isSoftware = /swiftshader|llvmpipe|microsoft basic render|software/i.test(gpuName);
                supportsF16 = adapter.features ? adapter.features.has('shader-f16') : false;
                maxBufferSizeGB = (adapter.limits?.maxBufferSize || 0) / (1024 ** 3);
                if (!isSoftware) {
                    estimatedVramGB = estimateVramFromGpu(gpuName, maxBufferSizeGB, ramGB);
                }
            } else {
                hasWebGPU = false;
            }
        } catch (e) {
            hasWebGPU = false;
        }
    }

    let tier = 'unsupported';
    if (hasWebGPU && !isSoftware) {
        if (estimatedVramGB >= 7.0) tier = 'high';
        else if (estimatedVramGB >= 4.0) tier = 'medium';
        else if (estimatedVramGB >= 2.0) tier = 'low';
        else tier = 'minimal';
    }

    hardwareProfile = { hasWebGPU, isSoftware, gpuName, supportsF16, maxBufferSizeGB, ramGB, cpuCores, estimatedVramGB, tier };
    renderHardwareCard();
}

function renderHardwareCard() {
    const tierMap = {
        high: { text: '高階效能', cls: 'bg-success' },
        medium: { text: '中階效能', cls: 'bg-primary' },
        low: { text: '入門 / 輕量效能', cls: 'bg-warning text-dark' },
        minimal: { text: '極限低記憶體', cls: 'bg-danger' },
        unsupported: { text: '不支援本機 WebGPU', cls: 'bg-secondary' }
    };
    const t = tierMap[hardwareProfile.tier] || tierMap.unsupported;
    const badge = document.getElementById('hw-tier-badge');
    if (badge) {
        badge.className = `badge ${t.cls}`;
        badge.innerText = t.text;
    }
    const elGpu = document.getElementById('hw-gpu');
    const elVram = document.getElementById('hw-vram');
    const elWebgpu = document.getElementById('hw-webgpu');
    const elSys = document.getElementById('hw-sys');
    if (elGpu) elGpu.innerText = hardwareProfile.gpuName;
    if (elVram) elVram.innerText = hardwareProfile.tier === 'unsupported' ? '0 GB' : `約 ${hardwareProfile.estimatedVramGB.toFixed(1)} GB (推估)`;
    if (elWebgpu) elWebgpu.innerText = (hardwareProfile.hasWebGPU && !hardwareProfile.isSoftware)
        ? `支援 / ${hardwareProfile.supportsF16 ? '支援 FP16' : '不支援 FP16'}`
        : '不支援';
    if (elSys) elSys.innerText = `${hardwareProfile.ramGB ? hardwareProfile.ramGB + '+ GB RAM' : 'RAM 未知'} / ${hardwareProfile.cpuCores || '?'} 核心`;
}

function getAiSettings() {
    const mode = document.querySelector('input[name="aiSettingMode"]:checked')?.value || 'auto';
    return {
        mode,
        contextWindow: parseInt(document.getElementById('setting-ctx')?.value || '4096', 10),
        maxTokens: parseInt(document.getElementById('setting-max-tokens')?.value || '1024', 10),
        ragMaxChars: parseInt(document.getElementById('setting-rag-chars')?.value || '1500', 10),
        temperature: parseFloat(document.getElementById('setting-temp')?.value || '0.1')
    };
}

function applyAutoAiSettings() {
    const presets = {
        high: { ctx: '4096', maxTokens: '1024', rag: '2200', temp: '0.1' },
        medium: { ctx: '4096', maxTokens: '1024', rag: '1500', temp: '0.1' },
        low: { ctx: '2048', maxTokens: '768', rag: '1200', temp: '0.1' },
        minimal: { ctx: '1024', maxTokens: '512', rag: '800', temp: '0.1' },
        unsupported: { ctx: '4096', maxTokens: '2048', rag: '3000', temp: '0.1' }
    };
    const p = presets[hardwareProfile.tier] || presets.low;
    document.getElementById('setting-ctx').value = p.ctx;
    document.getElementById('setting-max-tokens').value = p.maxTokens;
    document.getElementById('setting-rag-chars').value = p.rag;
    document.getElementById('setting-temp').value = p.temp;
    document.getElementById('setting-temp-val').innerText = p.temp;
}

function getKvOverheadGB(contextWindow, maxTokens) {
    let overhead = 0;
    if (contextWindow <= 1024) overhead = -0.5;
    else if (contextWindow <= 2048) overhead = -0.25;
    else if (contextWindow <= 4096) overhead = 0;
    else overhead = 1.6;
    if (maxTokens >= 2048) overhead += 0.3;
    return overhead;
}

function classifyModel(model, hw, settings) {
    const score = model.chineseScore * 0.4 + model.reasoningScore * 0.35 + model.perfScore * 0.25;
    if (model.type === 'api') {
        return { group: 'recommended', reason: model.note, score };
    }
    if (!hw.hasWebGPU || hw.isSoftware) {
        return { group: 'forbidden', reason: '無 WebGPU 加速', score };
    }
    if (model.requiresF16 && !hw.supportsF16) {
        return { group: 'forbidden', reason: 'GPU 不支援 FP16', score };
    }
    const neededVram = Math.max(0.6, model.minVramGB + getKvOverheadGB(settings.contextWindow, settings.maxTokens));
    if (hw.estimatedVramGB < neededVram * 0.75) {
        return { group: 'forbidden', reason: `需約 ${neededVram.toFixed(1)}GB VRAM，顯存嚴重不足`, score };
    }
    if (hw.estimatedVramGB < neededVram) {
        return { group: 'discouraged', reason: `需約 ${neededVram.toFixed(1)}GB VRAM，極易 OOM 當機`, score };
    }
    if (hw.estimatedVramGB < neededVram + 0.7) {
        return { group: 'notRecommended', reason: `需約 ${neededVram.toFixed(1)}GB VRAM，顯存緊繃可能偏慢`, score };
    }
    if (!model.requiresF16 && hw.supportsF16) {
        return { group: 'notRecommended', reason: 'FP32 相容版，建議改用 FP16 模型', score };
    }
    if (hw.estimatedVramGB >= 4.5 && model.minVramGB < 1.2) {
        return { group: 'notRecommended', reason: '模型過小，建議選較大模型提升準確度', score };
    }
    return { group: 'recommended', reason: `${model.note}・約需 ${neededVram.toFixed(1)}GB VRAM`, score };
}

function updateAiSettingRangeIndicator() {
    const settings = getAiSettings();
    const selectedId = selModel.value;
    const model = MODEL_CATALOG.find(m => m.id === selectedId) || MODEL_CATALOG[0];
    const badge = document.getElementById('ai-setting-range-badge');
    const desc = document.getElementById('ai-setting-range-desc');
    if (!badge || !desc) return;

    if (model.type === 'api') {
        badge.className = 'badge bg-success';
        badge.innerText = '範圍：推薦 (雲端 API)';
        desc.innerText = '目前選擇雲端 API 模型，參數僅影響回覆長度與檢索字數，不會消耗本機顯卡資源。';
        return;
    }

    const res = classifyModel(model, hardwareProfile, settings);
    const contextTooSmallForRag = (settings.ragMaxChars >= 2200 && settings.contextWindow <= 1024);

    if (res.group === 'forbidden') {
        badge.className = 'badge bg-danger';
        badge.innerText = '範圍：絕對不能使用';
        desc.innerText = `目前參數加上模型需求已超過硬體極限 (${res.reason})，執行必定失敗或當機。`;
    } else if (res.group === 'discouraged') {
        badge.className = 'badge bg-warning text-dark';
        badge.innerText = '範圍：建議不要使用';
        desc.innerText = `目前設定對本機顯存壓力過高 (${res.reason})，建議調低 Context 視窗或改選更輕量模型。`;
    } else if (res.group === 'notRecommended' || contextTooSmallForRag || (settings.contextWindow >= 8192 && hardwareProfile.tier !== 'high')) {
        badge.className = 'badge bg-info text-dark';
        badge.innerText = '範圍：不推薦';
        desc.innerText = contextTooSmallForRag
            ? '校規檢索字數過長但 Context 視窗偏小，可能截斷條文或使回覆品質下降。'
            : `目前設定尚可運行但效能或餘裕不理想 (${res.reason})。`;
    } else {
        badge.className = 'badge bg-success';
        badge.innerText = '範圍：推薦';
        desc.innerText = `目前參數落在電腦安全且流暢的運作範圍內 (${res.reason})。`;
    }
}

function renderModelSelect(autoSelectBest = false) {
    const settings = getAiSettings();
    const prevValue = selModel.value;

    const groups = {
        recommended: { label: '推薦 (依效能・中文・推理排序)', items: [] },
        notRecommended: { label: '不推薦', items: [] },
        discouraged: { label: '建議不要使用 (高風險卡頓 / OOM)', items: [] },
        forbidden: { label: '絕對不能使用 (硬體不足 / 不支援)', items: [] }
    };

    for (const m of MODEL_CATALOG) {
        const cls = classifyModel(m, hardwareProfile, settings);
        groups[cls.group].items.push({ ...m, reason: cls.reason, score: cls.score });
    }

    for (const key of Object.keys(groups)) {
        groups[key].items.sort((a, b) => b.score - a.score);
    }

    selModel.innerHTML = '';
    let bestModel = null;

    // Choose best recommended local model first; fallback to best notRecommended local; fallback to Gemini Flash API
    const bestRecLocal = groups.recommended.items.find(i => i.type === 'local');
    const bestNotRecLocal = groups.notRecommended.items.find(i => i.type === 'local');
    const bestApi = groups.recommended.items.find(i => i.id === 'gemini-1.5-flash-latest') || groups.recommended.items.find(i => i.type === 'api');
    bestModel = bestRecLocal || bestNotRecLocal || bestApi;

    for (const key of ['recommended', 'notRecommended', 'discouraged', 'forbidden']) {
        const g = groups[key];
        if (g.items.length === 0) continue;
        const optgroup = document.createElement('optgroup');
        optgroup.label = g.label;
        for (const item of g.items) {
            const opt = document.createElement('option');
            opt.value = item.id;
            opt.dataset.type = item.type;
            opt.dataset.group = key;
            opt.innerText = `${item.name} — ${item.reason}`;
            if (key === 'forbidden') opt.disabled = true;
            optgroup.appendChild(opt);
        }
        selModel.appendChild(optgroup);
    }

    if (autoSelectBest && bestModel) {
        selModel.value = bestModel.id;
    } else if (prevValue) {
        const matchingOpt = Array.from(selModel.options).find(o => o.value === prevValue && !o.disabled);
        selModel.value = matchingOpt ? prevValue : (bestModel ? bestModel.id : '');
    } else if (bestModel) {
        selModel.value = bestModel.id;
    }

    const recLabel = document.getElementById('hw-recommended-name');
    if (recLabel && bestModel) {
        recLabel.innerText = bestModel.name;
    }

    selModel.dispatchEvent(new Event('change'));
}

function toggleAiSettingInputs(isCustom) {
    ['setting-ctx', 'setting-max-tokens', 'setting-rag-chars', 'setting-temp'].forEach(id => {
        const el = document.getElementById(id);
        if (el) el.disabled = !isCustom;
    });
}

document.querySelectorAll('input[name="aiSettingMode"]').forEach(radio => {
    radio.addEventListener('change', () => {
        const isCustom = radio.value === 'custom';
        toggleAiSettingInputs(isCustom);
        if (!isCustom) {
            applyAutoAiSettings();
            renderModelSelect(true);
        } else {
            renderModelSelect(false);
            updateAiSettingRangeIndicator();
        }
    });
});

['setting-ctx', 'setting-max-tokens', 'setting-rag-chars', 'setting-temp'].forEach(id => {
    const el = document.getElementById(id);
    if (!el) return;
    el.addEventListener('input', () => {
        if (id === 'setting-temp') {
            document.getElementById('setting-temp-val').innerText = el.value;
        }
        renderModelSelect(false);
        updateAiSettingRangeIndicator();
    });
});

document.getElementById('btn-redetect-hw')?.addEventListener('click', async () => {
    await detectHardwareProfile();
    const isAuto = document.getElementById('mode-auto')?.checked;
    if (isAuto) applyAutoAiSettings();
    renderModelSelect(isAuto);
    updateAiSettingRangeIndicator();
});

selModel.addEventListener('change', () => {
    const selectedOpt = selModel.selectedOptions[0];
    if (selectedOpt && selectedOpt.dataset.type === 'api') {
        apiKeyContainer.style.display = 'block';
    } else {
        apiKeyContainer.style.display = 'none';
    }
    updateAiSettingRangeIndicator();
});

const selType = document.getElementById('sel-type');
const selLevel = document.getElementById('sel-level');
const selCity = document.getElementById('sel-city');
const selDistrict = document.getElementById('sel-district');
const selSchool = document.getElementById('sel-school');
const btnViewPdf = document.getElementById('btn-view-pdf');

function getPdfUrl(relPath) {
    // 優先使用同源相對路徑，徹底避免跨域與重定向問題
    const encoded = relPath.split('/').map(encodeURIComponent).join('/');
    return '../' + encoded;
}

// 載入學校校規目錄結構：優先本地靜態 JSON，依序降級至快取、伺服器 Proxy 與 GitHub API
async function loadSchoolTree() {
    try {
        let data = null;

        // 1. 第一優先：同源讀取本地靜態 school_tree.json (0 延遲，無 API 限制，最高穩定性)
        try {
            const staticRes = await fetch('./school_tree.json?v=' + Date.now());
            if (staticRes.ok) {
                data = await staticRes.json();
            }
        } catch(staticErr) {
            console.warn("Static school_tree.json unavailable, falling back to cache/API", staticErr);
        }

        // 2. 第二優先：檢查 localStorage 快取
        const cacheKey = 'gh_cache_school_tree';
        const cachedData = localStorage.getItem(cacheKey);
        if (!data && cachedData) {
            try {
                const parsed = JSON.parse(cachedData);
                if (Date.now() - parsed.time < 3600000) {
                    data = parsed.data;
                }
            } catch(e) {}
        }

        // 3. 第三優先：後端代理 API 或 GitHub API
        if (!data) {
            const repoUrl = 'https://api.github.com/repos/pandapanda6666/pandapanda6666.github.io/git/trees/main?recursive=1';
            let res;
            try {
                const ssoRes = await fetch('../login-hub/server_url.txt');
                if (ssoRes.ok) {
                    const text = await ssoRes.text();
                    const serverUrl = atob(text.trim().split('').reverse().join(''));
                    if (serverUrl) {
                        const proxyUrl = `${serverUrl.replace(/\/$/, '')}/api/github/tree`;
                        res = await fetch(proxyUrl, { headers: { 'ngrok-skip-browser-warning': '69420' } });
                        if (!res.ok) throw new Error("Proxy failed");
                    } else { throw new Error("No server url"); }
                } else { throw new Error("No server_url.txt"); }
            } catch (proxyErr) {
                console.warn("Proxy Server unavailable, falling back to direct GitHub API");
                res = await fetch(repoUrl);
            }

            if (!res.ok) {
                if (cachedData) {
                    console.warn("API failed, using expired cache for school tree.");
                    data = JSON.parse(cachedData).data;
                } else {
                    throw new Error("All data sources failed");
                }
            } else {
                data = await res.json();
                try {
                    localStorage.setItem(cacheKey, JSON.stringify({ time: Date.now(), data: data }));
                } catch(e) {}
            }
        }
        
        fileTree = {};
        
        const baseFolder = 'School Regulations Search System/';
        for (let item of data.tree) {
            if (item.type === 'blob' && item.path.startsWith(baseFolder) && item.path.toLowerCase().endsWith('.pdf')) {
                // 排除備份與版本資料夾
                if(item.path.includes('備份') || item.path.includes('版本') || item.path.includes('iƥj')) continue;
                
                const relativePath = item.path.substring(baseFolder.length);
                const parts = relativePath.split('/');
                
                if (parts.length >= 7) {
                    const type_name = parts[1];
                    const level = parts[2];
                    const city = parts[3];
                    const district = parts[4];
                    const school = parts[5];
                    
                    if (!fileTree[type_name]) fileTree[type_name] = {};
                    if (!fileTree[type_name][level]) fileTree[type_name][level] = {};
                    if (!fileTree[type_name][level][city]) fileTree[type_name][level][city] = {};
                    if (!fileTree[type_name][level][city][district]) fileTree[type_name][level][city][district] = {};
                    if (!fileTree[type_name][level][city][district][school]) fileTree[type_name][level][city][district][school] = [];
                    
                    fileTree[type_name][level][city][district][school].push(item.path);
                }
            }
        }
        
        selType.disabled = false;
        selLevel.disabled = false;
        selCity.disabled = false;
        selDistrict.disabled = false;
        selSchool.disabled = false;
        
        updateDropdowns();
    } catch(e) {
        console.error("Failed to load school tree", e);
        document.getElementById('chat-box').innerHTML = '<p class="text-danger">無法載入校規目錄結構，請重新整理頁面或確認網路連線。</p>';
    }
}

let savedSelection = {
    type: localStorage.getItem('selType'),
    level: localStorage.getItem('selLevel'),
    city: localStorage.getItem('selCity'),
    district: localStorage.getItem('selDistrict'),
    school: localStorage.getItem('selSchool')
};

function updateDropdowns() {
    selType.innerHTML = '<option value="">選擇公私立</option>';
    Object.keys(fileTree).forEach(t => selType.innerHTML += `<option value="${t}">${t}</option>`);
    
    if (savedSelection.type && fileTree[savedSelection.type]) {
        selType.value = savedSelection.type;
    }
    
    selType.onchange = (e) => {
        if (e && e.isTrusted) savedSelection = {}; 
        localStorage.setItem('selType', selType.value);
        
        selLevel.innerHTML = '<option value="">選擇學制</option>';
        if(selType.value) Object.keys(fileTree[selType.value]).forEach(l => selLevel.innerHTML += `<option value="${l}">${l}</option>`);
        
        if (savedSelection.level && selType.value === savedSelection.type && fileTree[selType.value][savedSelection.level]) {
            selLevel.value = savedSelection.level;
        }
        selLevel.onchange(e);
    };
    
    selLevel.onchange = (e) => {
        if (e && e.isTrusted) savedSelection = {}; 
        localStorage.setItem('selLevel', selLevel.value);
        
        selCity.innerHTML = '<option value="">選擇縣市</option>';
        if(selType.value && selLevel.value) Object.keys(fileTree[selType.value][selLevel.value]).forEach(c => selCity.innerHTML += `<option value="${c}">${c}</option>`);
        
        if (savedSelection.city && fileTree[selType.value] && fileTree[selType.value][selLevel.value] && fileTree[selType.value][selLevel.value][savedSelection.city]) {
            selCity.value = savedSelection.city;
        }
        selCity.onchange(e);
    };
    
    selCity.onchange = (e) => {
        if (e && e.isTrusted) savedSelection = {};
        localStorage.setItem('selCity', selCity.value);
        
        selDistrict.innerHTML = '<option value="">選擇鄉鎮市區</option>';
        if(selType.value && selLevel.value && selCity.value) Object.keys(fileTree[selType.value][selLevel.value][selCity.value]).forEach(d => selDistrict.innerHTML += `<option value="${d}">${d}</option>`);
        
        if (savedSelection.district && fileTree[selType.value] && fileTree[selType.value][selLevel.value] && fileTree[selType.value][selLevel.value][selCity.value] && fileTree[selType.value][selLevel.value][selCity.value][savedSelection.district]) {
            selDistrict.value = savedSelection.district;
        }
        selDistrict.onchange(e);
    };
    
    selDistrict.onchange = (e) => {
        if (e && e.isTrusted) savedSelection = {};
        localStorage.setItem('selDistrict', selDistrict.value);
        
        selSchool.innerHTML = '<option value="">選擇學校</option>';
        if(selType.value && selLevel.value && selCity.value && selDistrict.value) Object.keys(fileTree[selType.value][selLevel.value][selCity.value][selDistrict.value]).forEach(s => selSchool.innerHTML += `<option value="${s}">${s}</option>`);
        
        if (savedSelection.school && fileTree[selType.value] && fileTree[selType.value][selLevel.value] && fileTree[selType.value][selLevel.value][selCity.value] && fileTree[selType.value][selLevel.value][selCity.value][selDistrict.value] && fileTree[selType.value][selLevel.value][selCity.value][selDistrict.value][savedSelection.school]) {
            selSchool.value = savedSelection.school;
        }
        selSchool.onchange(e);
    };
    
    selSchool.onchange = async (e) => {
        if (e && e.isTrusted) savedSelection = {};
        localStorage.setItem('selSchool', selSchool.value);
        if(selSchool.value) {
            currentPdfPaths = fileTree[selType.value][selLevel.value][selCity.value][selDistrict.value][selSchool.value];
            
            // Check for all.pdf prioritization
            const allPdf = currentPdfPaths.find(p => p.toLowerCase().endsWith('all.pdf'));
            if(allPdf) {
                currentPdfPaths = [allPdf]; // Only read all.pdf if it exists
            }
            
            // For viewing manually
            currentPdfUrl = getPdfUrl(currentPdfPaths[0]);
            btnViewPdf.disabled = false;
            
            document.getElementById('chat-box').innerHTML = '<div class="text-center text-primary mt-4"><div class="spinner-border mb-3"></div><p>正在下載並解析校規 PDF 檔案內容...</p></div>';
            
            fullSchoolText = "";
            for(let path of currentPdfPaths) {
                const url = getPdfUrl(path);
                let text = await extractTextFromPDFUrl(url);
                if (!text) {
                    // 同源讀取失敗時，嘗試 fallback 至舊站網址
                    const fallbackUrl = 'https://pandapanda6666.github.io/' + path.split('/').map(encodeURIComponent).join('/');
                    text = await extractTextFromPDFUrl(fallbackUrl);
                }
                fullSchoolText += text + "\n\n";
            }
            
            // Better chunking: Split by sentences to give precise highlights, but keep context for AI
            const splitRegex = /([。；？！\n])/; 
            let rawPieces = fullSchoolText.split(splitRegex);
            let sentences = [];
            let currentSentence = "";
            for(let i=0; i<rawPieces.length; i++) {
                currentSentence += rawPieces[i];
                if(rawPieces[i].match(splitRegex)) {
                    if(currentSentence.trim().length > 5) sentences.push(currentSentence.trim());
                    currentSentence = "";
                }
            }
            if(currentSentence.trim().length > 5) sentences.push(currentSentence.trim());

            schoolDataChunks = [];
            for(let i = 0; i < sentences.length; i++) {
                let contextArr = [];
                // Give previous and next sentences for AI context
                if(i > 0) contextArr.push(sentences[i-1]);
                contextArr.push(sentences[i]);
                if(i < sentences.length - 1) contextArr.push(sentences[i+1]);
                
                schoolDataChunks.push({
                    exactMatch: sentences[i],
                    contextBlock: contextArr.join(' ')
                });
            }

            document.getElementById('chat-box').innerHTML = '<div class="text-center text-success mt-4"><i class="fas fa-check-circle fa-3x mb-3"></i><p>校規讀取完成，請在上方輸入問題開始查詢！</p></div>';
            document.getElementById('query-input').disabled = false;
            document.getElementById('btn-search').disabled = false;
        } else {
            document.getElementById('query-input').disabled = true;
            document.getElementById('btn-search').disabled = true;
            btnViewPdf.disabled = true;
        }
    };
    
    // Trigger the initial cascade if we have a saved type
    if (selType.value) {
        selType.onchange();
    }
}

btnViewPdf.addEventListener('click', () => {
    if(currentPdfUrl) {
        window.open(currentPdfUrl, '_blank');
    }
});

async function extractTextFromPDFUrl(url) {
    try {
        const res = await fetch(url);
        if (!res.ok) throw new Error("HTTP " + res.status);
        const arrayBuffer = await res.arrayBuffer();
        const pdf = await pdfjsLib.getDocument({data: arrayBuffer}).promise;
        let texts = [];
        for (let j = 1; j <= pdf.numPages; j++) {
            let page = await pdf.getPage(j);
            let textContent = await page.getTextContent();
            texts.push(textContent.items.map(s => s.str).join(' '));
        }
        return texts.join('\n');
    } catch(e) {
        console.error("Error reading PDF from " + url, e);
        return "";
    }
}

let currentLoadedModelId = "";

async function initModel(targetModelId, contextWindowSize = 4096) {
    document.getElementById('loading-overlay').style.display = 'block';
    const progressEl = document.getElementById('loading-progress');
    const pBar = document.getElementById('progress-bar');
    const pText = document.getElementById('progress-text');
    const pSize = document.getElementById('progress-size');
    const pTime = document.getElementById('progress-time');
    
    // Reset progress bar state on retry
    pBar.classList.remove('bg-danger');
    pBar.classList.add('progress-bar-animated');
    pBar.style.width = '0%';
    pText.innerText = '0%';
    pSize.innerText = '';
    pTime.innerText = '';

    try {
        // Unload previous model to free VRAM before loading a new one
        if (engine) {
            try { await engine.unload(); } catch (_) {}
            engine = null;
            currentLoadedModelId = "";
        }

        engine = new webllm.MLCEngine();
        engine.setInitProgressCallback((report) => {
            progressEl.innerText = report.text;
            
            const percent = Math.round(report.progress * 100);
            pBar.style.width = percent + '%';
            pText.innerText = percent + '%';
            
            let timeElapsed = report.timeElapsed;
            if (report.progress > 0 && report.progress < 1) {
                const totalTime = timeElapsed / report.progress;
                const remainTime = totalTime - timeElapsed;
                pTime.innerHTML = `<i class="fas fa-clock"></i> 剩餘: ${Math.round(remainTime)}s / 總計 ${Math.round(totalTime)}s`;
            } else if (report.progress >= 1) {
                pTime.innerHTML = `<i class="fas fa-check"></i> 完成`;
            }
            
            let match = report.text.match(/(\d+(?:\.\d+)?[KMGB]+)\s*\/\s*(\d+(?:\.\d+)?[KMGB]+)/i);
            if(match) {
                pSize.innerHTML = `<i class="fas fa-download"></i> 大小: ${match[1]} / ${match[2]}`;
            }
        });
        // Cap context_window_size to prevent huge KV cache allocations from causing GPU OOM
        await engine.reload(targetModelId, { context_window_size: contextWindowSize });
        currentLoadedModelId = targetModelId;
        currentLoadedContextWindow = contextWindowSize;
        document.getElementById('loading-overlay').style.display = 'none';
    } catch (e) {
        console.error(e);
        engine = null;
        currentLoadedModelId = "";
        progressEl.innerText = "模型載入失敗: " + e.message;
        pBar.classList.replace('progress-bar-animated', 'bg-danger');
        throw e;
    }
}

document.getElementById('btn-manage-models')?.addEventListener('click', async () => {
    const listEl = document.getElementById('model-cache-list');
    listEl.innerHTML = '<div class="text-center py-3"><div class="spinner-border text-primary"></div><br>掃描快取中...</div>';
    
    try {
        const cacheNames = await caches.keys();
        let webllmCaches = [];
        for (const name of cacheNames) {
            if (name.includes('webllm') || name.includes('tvm')) {
                webllmCaches.push(name);
            }
        }
        
        if(webllmCaches.length === 0) {
            listEl.innerHTML = '<div class="alert alert-info">目前沒有發現任何 WebLLM 模型快取。</div>';
            return;
        }

        let html = '';
        webllmCaches.forEach(c => {
            html += `
            <label class="list-group-item d-flex justify-content-between align-items-center" style="cursor: pointer;">
                <div>
                    <input class="form-check-input me-1 cache-checkbox" type="checkbox" value="${c}">
                    ${c}
                </div>
            </label>`;
        });
        listEl.innerHTML = html;
        
    } catch(e) {
        listEl.innerHTML = `<div class="alert alert-danger">掃描失敗: ${e.message}</div>`;
    }
});

document.getElementById('btn-select-all-models')?.addEventListener('click', () => {
    document.querySelectorAll('.cache-checkbox').forEach(cb => cb.checked = true);
});
document.getElementById('btn-deselect-all-models')?.addEventListener('click', () => {
    document.querySelectorAll('.cache-checkbox').forEach(cb => cb.checked = false);
});

document.getElementById('btn-delete-selected-models')?.addEventListener('click', async () => {
    const selected = Array.from(document.querySelectorAll('.cache-checkbox:checked')).map(cb => cb.value);
    if(selected.length === 0) return alert('請先勾選要刪除的模型快取！');
    if(!confirm(`確定要刪除這 ${selected.length} 個快取嗎？`)) return;
    
    for(const name of selected) {
        await caches.delete(name);
    }
    alert('刪除完成！');
    engine = null;
    bootstrap.Modal.getInstance(document.getElementById('modelManageModal')).hide();
});

function searchRelevantChunks(query, topK = 10) {
    let cleanQuery = query.replace(/[的了嗎是在上有跟和與或就才不會了啊呢]/g, '');
    let bigrams = [];
    for(let i=0; i<cleanQuery.length-1; i++) {
        bigrams.push(cleanQuery.substring(i, i+2));
    }
    const chars = cleanQuery.split('');
    const words = query.split(/[ \u3000]+/).filter(w => w.trim().length >= 2);

    let dfBigrams = {};
    let dfChars = {};
    let dfWords = {};
    const totalDocs = schoolDataChunks.length;

    schoolDataChunks.forEach(item => {
        let text = item.exactMatch;
        bigrams.forEach(bg => { if (text.includes(bg)) dfBigrams[bg] = (dfBigrams[bg] || 0) + 1; });
        chars.forEach(c => { if (text.includes(c)) dfChars[c] = (dfChars[c] || 0) + 1; });
        words.forEach(w => { if (text.includes(w)) dfWords[w] = (dfWords[w] || 0) + 1; });
    });

    let scoredChunks = schoolDataChunks.map(item => {
        let score = 0;
        let textToSearch = item.exactMatch;
        
        words.forEach(w => {
            if (textToSearch.includes(w)) {
                let idf = Math.log(totalDocs / (1 + (dfWords[w] || 0)));
                score += 20 * idf;
            }
        });
        bigrams.forEach(bg => {
            if (textToSearch.includes(bg)) {
                let idf = Math.log(totalDocs / (1 + (dfBigrams[bg] || 0)));
                score += 5 * idf;
            }
        });
        chars.forEach(c => {
            if (textToSearch.includes(c)) {
                let idf = Math.log(totalDocs / (1 + (dfChars[c] || 0)));
                score += 1 * idf;
            }
        });
        
        return { item, score };
    });
    
    scoredChunks = scoredChunks.filter(sc => sc.score > 0);
    scoredChunks.sort((a, b) => b.score - a.score);
    return scoredChunks.slice(0, topK).map(sc => sc.item);
}

function highlightFullText(usedChunks) {
    let highlightedText = fullSchoolText.replace(/</g, "&lt;").replace(/>/g, "&gt;");
    
    // Sort chunks by length descending so longer chunks are highlighted first
    usedChunks.sort((a, b) => b.length - a.length);
    
    for(let chunk of usedChunks) {
        // Escape special regex chars
        const safeChunk = chunk.replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const regex = new RegExp(`(${safeChunk})`, 'g');
        highlightedText = highlightedText.replace(regex, '<mark class="highlight">$1</mark>');
    }
    
    return highlightedText;
}

async function fetchGeminiAPI(systemPrompt, messages, model, apiKey) {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`;
    
    // Map standard roles to Gemini roles
    const geminiContents = messages.map(msg => ({
        role: msg.role === 'assistant' ? 'model' : 'user',
        parts: [{ text: msg.content }]
    }));

    const response = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
            system_instruction: { parts: [{ text: systemPrompt }] },
            contents: geminiContents,
            generationConfig: { temperature: 0.1 }
        })
    });
    if (!response.ok) {
        const err = await response.json();
        throw new Error(err.error.message || "API 請求失敗");
    }
    const data = await response.json();
    return data.candidates[0].content.parts[0].text;
}

document.getElementById('btn-search').addEventListener('click', async () => {
    const query = document.getElementById('query-input').value.trim();
    if (!query) return;
    
    const selectedModelValue = selModel.value;
    const isApi = selModel.selectedOptions[0]?.dataset?.type === 'api';
    const aiSettings = getAiSettings();

    const chatBox = document.getElementById('chat-box');

    if (isApi) {
        if (!apiKeyInput.value.trim()) {
            alert("請先輸入 API 金鑰！");
            return;
        }
    } else {
        if (!engine || currentLoadedModelId !== selectedModelValue || currentLoadedContextWindow !== aiSettings.contextWindow) {
            try {
                await initModel(selectedModelValue, aiSettings.contextWindow);
            } catch (e) {
                const isOom = /OutOfMemory|Device was lost|MakeResident|GPUDeviceLostInfo|memory/i.test(e.message || String(e));
                chatBox.innerHTML = isOom
                    ? `<div class="alert alert-danger"><i class="fas fa-exclamation-triangle"></i> <strong>顯示卡記憶體不足 (GPU OOM)</strong><br>這個本機模型太大，超過您電腦 GPU 可用的視訊記憶體。<br>建議解法：<br>1. 改選更輕量的模型（例如 <strong>Phi-3 Mini</strong> 或 <strong>Qwen2.5 1.5B / 3B</strong>）<br>2. 關閉其他佔用顯卡的瀏覽器分頁或程式<br>3. 或改用 <strong>Gemini API</strong> 模型（完全不吃本機顯卡）</div>`
                    : `<div class="alert alert-danger"><i class="fas fa-exclamation-triangle"></i> 模型載入失敗: ${e.message}</div>`;
                return;
            }
        }
    }
    
    chatBox.innerHTML = '<div class="text-center text-primary mt-4"><div class="spinner-border mb-3"></div><p>檢索校規資料中...</p></div>';
    
    // Combine with last query to maintain search context
    let searchQuery = query;
    if (chatHistory.length > 0) {
        searchQuery = chatHistory[chatHistory.length - 1].query + " " + query;
    }
    
    let relevantItems = searchRelevantChunks(searchQuery, 10);
    
    let context = "";
    let usedChunks = [];
    const MAX_CONTEXT_LENGTH = aiSettings.ragMaxChars;
    for(let item of relevantItems) {
        if(context.length + item.contextBlock.length > MAX_CONTEXT_LENGTH) {
            break;
        }
        context += item.contextBlock + '\n---\n';
        usedChunks.push(item.exactMatch);
    }
    
    const isCasual = document.getElementById('tone-casual').checked;
    const toneInstruction = isCasual 
        ? "請用非常白話、輕鬆且生活化的口吻回答，將生硬的條文轉換成國高中生也能輕鬆看懂的白話文。" 
        : "請使用正式、嚴謹的口吻與專業的詞彙回答。";

    const systemPrompt = `你是一個專業的校規查詢助理。請【只根據】以下提供的【校規資料】來回答使用者的問題。

【極度重要規則】：
1. 必須清楚引述具體的條文或相關規定內容。
2. 絕對不可以自己發明、猜測或推論任何規定！
3. 如果使用者問的事情在【校規資料】中【完全沒有提到】，你【只能】回答：「關於此問題，校規中並未提及相關規定。」
4. 請嚴格區分「物品」與「配戴部位」。例如，如果規定是關於「身上」配戴的飾品，就不代表「背包」上不能掛飾品！請勿將不同部位或物品的規定混為一談！
5. ${toneInstruction}
6. 請一律使用繁體中文回答。

【校規資料開始】
${context}
【校規資料結束】`;
    
    chatBox.innerHTML = '<div class="text-center text-primary mt-4"><div class="spinner-grow mb-3"></div><p>AI正在思考並生成回覆...</p></div>';
    
    // Build conversation history (last 3 turns to save context)
    let aiMessages = [];
    if (!isApi) {
        // WebLLM needs system prompt in the messages array
        aiMessages.push({ role: "system", content: systemPrompt });
    }
    
    const recentHistory = chatHistory.slice(-3);
    for (let h of recentHistory) {
        aiMessages.push({ role: "user", content: h.query });
        aiMessages.push({ role: "assistant", content: h.reply });
    }
    aiMessages.push({ role: "user", content: query });
    
    try {
        let aiReplyText = "";
        
        if (isApi) {
            aiReplyText = await fetchGeminiAPI(systemPrompt, aiMessages, selectedModelValue, apiKeyInput.value.trim());
        } else {
            const reply = await engine.chat.completions.create({
                messages: aiMessages,
                temperature: aiSettings.temperature,
                max_tokens: aiSettings.maxTokens,
                repetition_penalty: 1.05,
                frequency_penalty: 0.2,
                presence_penalty: 0
            });
            aiReplyText = reply.choices[0].message.content;
        }
        
        let responseHtml = `<div class="mb-3"><strong><i class="fas fa-robot text-primary"></i> AI 回覆：</strong><br><div class="p-3 bg-white rounded border mt-2 text-dark">${aiReplyText.replace(/\n/g, '<br>')}</div></div>`;
        
        const highlightedFullDoc = highlightFullText(usedChunks);
        
        responseHtml += `<hr><h5 class="text-secondary"><i class="fas fa-highlighter"></i> 完整參考來源 (黃色高光為 AI 使用到的段落)：</h5>`;
        responseHtml += `
            <div class="mb-2">
                <button class="btn btn-sm btn-outline-primary" onclick="navigateHighlight(-1)"><i class="fas fa-chevron-up"></i> 上一處</button>
                <button class="btn btn-sm btn-outline-primary" onclick="navigateHighlight(1)"><i class="fas fa-chevron-down"></i> 下一處</button>
                <span id="highlight-counter" class="ms-2 text-muted small">0 / 0</span>
            </div>
            <div class="source-box" onclick="const content = this.querySelector('.source-content'); content.style.display = 'block';">
                <i class="fas fa-book"></i> 點擊此處展開整份校規文件
                <div class="source-content" id="full-doc-content" onclick="event.stopPropagation();">${highlightedFullDoc}</div>
            </div>
        `;
        
        chatBox.innerHTML = responseHtml;
        
        window.currentHighlightIdx = -1;
        
        // Save to history
        chatHistory.push({
            query: query,
            reply: aiReplyText,
            time: new Date().toLocaleString(),
            usedChunks: usedChunks,
            schoolPaths: currentPdfPaths
        });
        localStorage.setItem('schoolChatHistory', JSON.stringify(chatHistory));
        renderHistory();
        
    } catch (e) {
        const msg = e.message || String(e);
        const isOom = /OutOfMemory|Device was lost|MakeResident|GPUDeviceLostInfo|memory/i.test(msg);
        if (isOom) {
            engine = null;
            currentLoadedModelId = "";
            chatBox.innerHTML = `<div class="alert alert-danger"><i class="fas fa-exclamation-triangle"></i> <strong>顯示卡記憶體不足 (GPU Device Lost / OOM)</strong><br>推理過程中顯卡記憶體耗盡導致 WebGPU 中斷。<br>建議您切換至更輕量的本機模型（如 <strong>Phi-3 Mini</strong>），關閉其他吃顯卡的分頁/程式，或改用 <strong>Gemini API</strong>。</div>`;
        } else {
            chatBox.innerHTML = `<div class="alert alert-danger"><i class="fas fa-exclamation-triangle"></i> 發生錯誤: ${msg}</div>`;
        }
    }
});

window.navigateHighlight = function(direction) {
    const marks = document.querySelectorAll('#full-doc-content mark.highlight');
    if(marks.length === 0) return;
    
    const contentBox = document.getElementById('full-doc-content');
    if(contentBox) contentBox.style.display = 'block';
    
    marks.forEach(m => {
        m.style.border = 'none';
        m.style.boxShadow = 'none';
    });
    
    window.currentHighlightIdx += direction;
    if(window.currentHighlightIdx < 0) window.currentHighlightIdx = marks.length - 1;
    if(window.currentHighlightIdx >= marks.length) window.currentHighlightIdx = 0;
    
    const target = marks[window.currentHighlightIdx];
    target.style.border = '2px solid red';
    target.style.boxShadow = '0 0 5px red';
    target.scrollIntoView({ behavior: 'smooth', block: 'center' });
    
    document.getElementById('highlight-counter').innerText = `${window.currentHighlightIdx + 1} / ${marks.length}`;
};

// Initial render
renderHistory();
// Load the file index dynamically
loadSchoolTree();
// Detect hardware, apply auto AI settings, and classify/auto-select models
(async () => {
    await detectHardwareProfile();
    applyAutoAiSettings();
    renderModelSelect(true);
    updateAiSettingRangeIndicator();
})();

window.restoreHistoryTurn = function(index) {
    const turn = chatHistory[index];
    if(turn.schoolPaths && currentPdfPaths && turn.schoolPaths.join(',') !== currentPdfPaths.join(',')) {
        alert("請先在上方將「選擇學校」切換至與此歷史紀錄相符的學校，系統才能載入對應的 PDF 來進行復原喔！");
        return;
    }
    if(!fullSchoolText) {
        alert("請先完成上方學校的選擇與載入，才能復原紀錄！");
        return;
    }
    if(!confirm('是否要將畫面與對話狀態復原到這一個問題？\n(這將會清除此紀錄之後的對話)')) return;
    
    chatHistory = chatHistory.slice(0, index + 1);
    localStorage.setItem('schoolChatHistory', JSON.stringify(chatHistory));
    
    const chatBox = document.getElementById('chat-box');
    let responseHtml = `<div class="mb-3"><strong><i class="fas fa-robot text-primary"></i> AI 回覆 (歷史復原)：</strong><br><div class="p-3 bg-white rounded border mt-2 text-dark">${turn.reply.replace(/\n/g, '<br>')}</div></div>`;
    
    const highlightedFullDoc = highlightFullText(turn.usedChunks || []);
    responseHtml += `<hr><h5 class="text-secondary"><i class="fas fa-highlighter"></i> 完整參考來源 (黃色高光為 AI 使用到的段落)：</h5>`;
    responseHtml += `
        <div class="mb-2">
            <button class="btn btn-sm btn-outline-primary" onclick="navigateHighlight(-1)"><i class="fas fa-chevron-up"></i> 上一處</button>
            <button class="btn btn-sm btn-outline-primary" onclick="navigateHighlight(1)"><i class="fas fa-chevron-down"></i> 下一處</button>
            <span id="highlight-counter" class="ms-2 text-muted small">0 / 0</span>
        </div>
        <div class="source-box" onclick="const content = this.querySelector('.source-content'); content.style.display = 'block';">
            <i class="fas fa-book"></i> 點擊此處展開整份校規文件
            <div class="source-content" id="full-doc-content" onclick="event.stopPropagation();">${highlightedFullDoc}</div>
        </div>
    `;
    
    chatBox.innerHTML = responseHtml;
    window.currentHighlightIdx = -1;
    chatBox.scrollIntoView({ behavior: 'smooth' });
    renderHistory();
};
