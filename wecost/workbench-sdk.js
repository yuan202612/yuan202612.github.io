// ======================== 同望造价工作台 · 扩展宿主与模块 SDK (v1.0) ========================
// 为后续功能模块（特别是「报表修改」）预留统一的桌面宿主桥接、模块注册、跨模块数据共享与报表修改管线接口。
(function (global) {
  'use strict';

  // -------------------- 1. 原生桌面宿主 RPC 桥 (window.WeCostHost) --------------------
  let rpcSeq = 1;
  const pendingRpc = new Map();

  function isDesktopHost() {
    return Boolean(global.ipc && typeof global.ipc.postMessage === 'function');
  }

  global.__wecostHostResolve = function (id, ok, payload) {
    const entry = pendingRpc.get(id);
    if (!entry) return;
    pendingRpc.delete(id);
    clearTimeout(entry.timer);
    if (ok) entry.resolve(payload);
    else entry.reject(new Error(typeof payload === 'string' ? payload : JSON.stringify(payload)));
  };

  function invokeHost(method, params = {}, timeoutMs = 60000) {
    if (!isDesktopHost()) {
      return Promise.reject(new Error(`当前为浏览器预览环境，宿主能力「${method}」需在桌面版 .exe 中运行`));
    }
    return new Promise((resolve, reject) => {
      const id = `r${rpcSeq++}_${Date.now().toString(36)}`;
      const timer = setTimeout(() => {
        if (pendingRpc.has(id)) {
          pendingRpc.delete(id);
          reject(new Error(`宿主调用超时: ${method}`));
        }
      }, timeoutMs);
      pendingRpc.set(id, { resolve, reject, timer });
      try {
        const body = `rpc:${id}|${method}|${JSON.stringify(params || {})}`;
        global.ipc.postMessage(body);
      } catch (err) {
        clearTimeout(timer);
        pendingRpc.delete(id);
        reject(err);
      }
    });
  }

  // 浏览器环境降级选文件/下载（方便脱离桌面壳调试前端报表界面）
  function browserPickFiles(opts = {}) {
    return new Promise((resolve) => {
      const inp = document.createElement('input');
      inp.type = 'file';
      if (opts.multiple !== false) inp.multiple = true;
      if (opts.accept) inp.accept = opts.accept;
      inp.onchange = () => {
        const files = Array.from(inp.files || []);
        resolve({ canceled: files.length === 0, paths: files.map(f => f.name), files });
      };
      inp.click();
    });
  }

  function browserDownloadBase64(defaultName, base64) {
    const bin = atob(base64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const blob = new Blob([bytes]);
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = defaultName || 'report_modified.xlsx';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    return { path: a.download, bytes: bytes.length, backupPath: null };
  }

  const WeCostHost = {
    sdkVersion: '1.0',
    isDesktop: isDesktopHost,
    invoke: invokeHost,
    ping: () => invokeHost('host.ping', {}, 5000),
    info: () => (isDesktopHost()
      ? invokeHost('host.info', {}, 5000)
      : Promise.resolve({ app: 'wecost-workbench', version: 'browser-dev', sdkVersion: '1.0', capabilities: [] })),
    fs: {
      pickFiles: (opts = {}) => (isDesktopHost() ? invokeHost('fs.pickFiles', opts, 300000) : browserPickFiles(opts)),
      pickFolder: (opts = {}) => invokeHost('fs.pickFolder', opts, 300000),
      saveFile: (opts = {}) => invokeHost('fs.saveFile', opts, 300000),
      listDir: (path, opts = {}) => invokeHost('fs.listDir', { path, ...opts }),
      readBase64: (path) => invokeHost('fs.readBase64', { path }),
      writeBase64: (path, base64, opts = {}) => (isDesktopHost()
        ? invokeHost('fs.writeBase64', { path, base64, backup: opts.backup !== false })
        : Promise.resolve(browserDownloadBase64(path, base64))),
      readText: (path) => invokeHost('fs.readText', { path }),
      writeText: (path, text, opts = {}) => invokeHost('fs.writeText', { path, text, backup: opts.backup !== false }),
      backupFile: (path) => invokeHost('fs.backupFile', { path })
    },
    shell: {
      openPath: (path, opts = {}) => invokeHost('shell.openPath', { path, reveal: Boolean(opts.reveal) })
    },
    report: {
      // 调用 plugins/ 或 tools/ 下的本地脚本（Python / PowerShell / Node / 可执行程序）处理复杂报表
      runExternal: (opts = {}) => invokeHost('report.runExternal', opts, opts.timeoutMs || 180000)
    }
  };

  // -------------------- 2. 工作台模块注册、事件总线与共享上下文 (window.WeCostWorkbench) --------------------
  const modules = new Map();       // id -> moduleDef
  const mountedSet = new Set();    // 已执行 mount() 的模块 ID
  const listeners = new Map();     // event -> Set<fn>
  const dataProviders = new Map(); // key -> fn
  let currentModuleId = 'formula';
  let externalPluginsLoaded = false;

  function on(event, handler) {
    if (!listeners.has(event)) listeners.set(event, new Set());
    listeners.get(event).add(handler);
    return () => off(event, handler);
  }
  function off(event, handler) {
    listeners.get(event)?.delete(handler);
  }
  function emit(event, payload) {
    const set = listeners.get(event);
    if (!set) return;
    for (const fn of [...set]) {
      try { fn(payload); } catch (err) { console.error(`[WeCostWorkbench] event "${event}" error:`, err); }
    }
  }

  function registerDataProvider(key, getterFn) {
    if (typeof getterFn === 'function') dataProviders.set(key, getterFn);
  }
  function getData(key, arg) {
    const fn = dataProviders.get(key);
    return fn ? fn(arg) : null;
  }

  function buildModuleContext(modId) {
    return {
      moduleId: modId,
      host: WeCostHost,
      workbench: WeCostWorkbench,
      report: WeCostReport,
      getData,
      on,
      off,
      emit,
      showToast: (msg) => global.showToast && global.showToast(msg),
      copyText: (txt, lbl) => global.copyText && global.copyText(txt, lbl),
      fmtMoney: (v) => (global.fmtMoney ? global.fmtMoney(v) : String(v)),
      escHtml: (s) => (global.escHtml ? global.escHtml(s) : String(s ?? ''))
    };
  }

  function ensureModuleDom(def) {
    // 1. 左侧导航栏按钮
    const rail = document.getElementById('navRailMain');
    if (rail && !document.getElementById(def.navId)) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'rail-btn';
      btn.id = def.navId;
      btn.title = def.tooltip || def.title || def.label;
      btn.onclick = () => switchModule(def.id);
      const svg = def.iconSvg || '<svg viewBox="0 0 24 24"><rect x="4" y="4" width="16" height="16" rx="2"/><line x1="8" y1="9" x2="16" y2="9"/><line x1="8" y1="13" x2="16" y2="13"/><line x1="8" y1="17" x2="12" y2="17"/></svg>';
      btn.innerHTML = `${svg}<span>${(global.escHtml ? global.escHtml(def.label) : def.label)}</span>`;
      rail.appendChild(btn);
    }

    // 2. 右侧主内容容器
    const shell = document.getElementById('mainShell');
    if (shell && !document.getElementById(def.viewId)) {
      const div = document.createElement('div');
      div.id = def.viewId;
      div.className = 'mod-view';
      shell.appendChild(div);
    }
  }

  function registerModule(def) {
    if (!def || !def.id) throw new Error('registerModule 缺少模块 id');
    const id = String(def.id);
    const cap = id[0].toUpperCase() + id.slice(1);
    const normalized = {
      id,
      label: def.label || id,
      title: def.title || def.label || id,
      sub: def.sub || '',
      tooltip: def.tooltip || def.title || def.label || id,
      iconSvg: def.iconSvg || '',
      navId: def.navId || `nav${cap}`,
      viewId: def.viewId || `mod${cap}`,
      order: typeof def.order === 'number' ? def.order : 100,
      builtIn: Boolean(def.builtIn),
      showPresetBar: Boolean(def.showPresetBar),
      topbarActionsHtml: def.topbarActionsHtml || '',
      mount: typeof def.mount === 'function' ? def.mount : null,
      onActivate: typeof def.onActivate === 'function' ? def.onActivate : null,
      onDeactivate: typeof def.onDeactivate === 'function' ? def.onDeactivate : null
    };
    modules.set(id, normalized);
    if (!normalized.builtIn && document.readyState !== 'loading') {
      ensureModuleDom(normalized);
    }
    emit('module:registered', normalized);
    return normalized;
  }

  function switchModule(nextId) {
    const target = modules.get(nextId);
    if (!target) return false;
    const prevId = currentModuleId;
    const prevDef = modules.get(prevId);
    if (prevId !== nextId && prevDef && prevDef.onDeactivate) {
      try { prevDef.onDeactivate(buildModuleContext(prevId)); } catch (err) { console.error(err); }
    }

    currentModuleId = nextId;
    for (const def of modules.values()) {
      document.getElementById(def.navId)?.classList.toggle('active', def.id === nextId);
      document.getElementById(def.viewId)?.classList.toggle('active', def.id === nextId);
    }

    const titleEl = document.getElementById('topModTitle');
    const subEl = document.getElementById('topModSub');
    const presetEl = document.getElementById('topPresetWrap');
    const customTopEl = document.getElementById('topCustomActions');

    if (titleEl) titleEl.textContent = target.title;
    if (subEl) subEl.textContent = target.sub;
    if (presetEl) presetEl.style.display = target.showPresetBar ? 'flex' : 'none';
    if (customTopEl) {
      if (target.topbarActionsHtml) {
        customTopEl.innerHTML = target.topbarActionsHtml;
        customTopEl.style.display = 'flex';
      } else {
        customTopEl.innerHTML = '';
        customTopEl.style.display = 'none';
      }
    }

    const ctx = buildModuleContext(nextId);
    const viewEl = document.getElementById(target.viewId);
    if (!mountedSet.has(nextId)) {
      mountedSet.add(nextId);
      if (target.mount && viewEl) {
        try { target.mount(viewEl, ctx); } catch (err) { console.error(`[WeCostWorkbench] mount "${nextId}" error:`, err); }
      }
    }
    if (target.onActivate) {
      try { target.onActivate(ctx); } catch (err) { console.error(`[WeCostWorkbench] onActivate "${nextId}" error:`, err); }
    }
    emit('module:changed', { from: prevId, to: nextId });
    return true;
  }

  async function loadExternalPlugins() {
    if (externalPluginsLoaded) return [];
    externalPluginsLoaded = true;
    // 仅在桌面协议或本地 HTTP 环境下静默探测 /plugins/manifest.json
    if (!/^https?:|^wecost:/i.test(global.location?.protocol || '')) return [];
    try {
      const resp = await fetch('./plugins/manifest.json', { cache: 'no-store' });
      if (!resp.ok) return [];
      const data = await resp.json();
      const list = Array.isArray(data?.plugins) ? data.plugins : [];
      const loaded = [];
      for (const p of list) {
        if (!p || !p.entry || p.disabled) continue;
        await new Promise((resolve) => {
          const s = document.createElement('script');
          s.src = p.entry;
          s.onload = () => { loaded.push(p.id || p.entry); resolve(); };
          s.onerror = () => resolve();
          document.body.appendChild(s);
        });
      }
      // 补建尚未挂载的动态模块 DOM
      for (const def of modules.values()) {
        if (!def.builtIn) ensureModuleDom(def);
      }
      if (loaded.length > 0) emit('plugins:loaded', { plugins: loaded });
      return loaded;
    } catch (_) {
      return [];
    }
  }

  const WeCostWorkbench = {
    sdkVersion: '1.0',
    registerModule,
    switchModule,
    getModules: () => Array.from(modules.values()).sort((a, b) => a.order - b.order),
    getActiveModule: () => currentModuleId,
    on,
    off,
    emit,
    registerDataProvider,
    getData,
    loadExternalPlugins
  };

  // -------------------- 3. 报表修改专用预留引擎接口 (window.WeCostReport) --------------------
  // 统一约束「格式适配器(xlsx/docx/fr3/xml) + 修改规则(表头/页眉/金额核对/格式清洗) + 先预览差异后备份写回」的标准管线。
  const adapters = new Map(); // id -> { id, name, extensions, inspect, load, exportBase64 }
  const rules = new Map();    // id -> { id, name, category, description, schema, dryRun, apply }

  function extOf(pathStr) {
    const m = String(pathStr || '').toLowerCase().match(/(\.[a-z0-9]+)$/);
    return m ? m[1] : '';
  }

  function registerAdapter(adapter) {
    if (!adapter || !adapter.id) throw new Error('registerAdapter 缺少 id');
    adapters.set(adapter.id, {
      ...adapter,
      extensions: (adapter.extensions || []).map(e => (e.startsWith('.') ? e.toLowerCase() : `.${e.toLowerCase()}`))
    });
    emit('report:adapterRegistered', adapter);
    return adapter;
  }

  function findAdapterForPath(filePath, adapterId = null) {
    if (adapterId) return adapters.get(adapterId) || null;
    const ext = extOf(filePath);
    for (const ad of adapters.values()) {
      if (ad.extensions.includes(ext)) return ad;
    }
    return null;
  }

  function registerRule(rule) {
    if (!rule || !rule.id) throw new Error('registerRule 缺少 id');
    rules.set(rule.id, {
      category: '通用修改',
      description: '',
      schema: [],
      ...rule
    });
    emit('report:ruleRegistered', rule);
    return rule;
  }

  async function runPipeline(opts = {}) {
    const {
      filePath,
      adapterId = null,
      ruleConfigs = [], // [{ ruleId, params }]
      outputPath = null,
      backup = true,
      dryRun = false
    } = opts;

    if (!filePath) throw new Error('runPipeline 缺少 filePath');
    const adapter = findAdapterForPath(filePath, adapterId);
    if (!adapter) {
      throw new Error(`未找到处理「${extOf(filePath) || filePath}」的报表适配器，请先注册对应 adapter`);
    }

    const ctx = {
      filePath,
      outputPath: outputPath || filePath,
      dryRun: Boolean(dryRun),
      host: WeCostHost,
      formulaState: getData('formula.state'),
      stdData: getData('std.data'),
      emit
    };

    emit('report:beforeTransform', { filePath, dryRun, ruleCount: ruleConfigs.length });

    const fileData = await WeCostHost.fs.readBase64(filePath);
    const doc = await adapter.load(fileData, ctx);
    const diffs = [];

    for (const rc of ruleConfigs) {
      const rule = rules.get(rc.ruleId);
      if (!rule) throw new Error(`未找到报表修改规则: ${rc.ruleId}`);
      const fn = dryRun && typeof rule.dryRun === 'function' ? rule.dryRun : rule.apply;
      if (typeof fn !== 'function') continue;
      const stepRes = await fn.call(rule, doc, rc.params || {}, ctx);
      diffs.push({
        ruleId: rule.id,
        ruleName: rule.name || rule.id,
        changes: Array.isArray(stepRes?.changes) ? stepRes.changes : [],
        summary: stepRes?.summary || ''
      });
    }

    let writeResult = null;
    if (!dryRun) {
      const outB64 = await adapter.exportBase64(doc, ctx);
      writeResult = await WeCostHost.fs.writeBase64(outputPath || filePath, outB64, { backup });
    }

    const result = { filePath, outputPath: outputPath || filePath, dryRun, diffs, writeResult };
    emit('report:afterTransform', result);
    return result;
  }

  const WeCostReport = {
    registerAdapter,
    findAdapterForPath,
    listAdapters: () => Array.from(adapters.values()),
    registerRule,
    listRules: () => Array.from(rules.values()),
    runPipeline
  };

  global.WeCostHost = WeCostHost;
  global.WeCostWorkbench = WeCostWorkbench;
  global.WeCostReport = WeCostReport;
})(window);
