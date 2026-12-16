// ======================== 全局悬浮验算计算器（任意模块 F2 一键呼出） ========================
(function () {
  const miniState = {
    open: false,
    expr: '',
    lastResult: null,
    targetItemId: null, // 通过某项「验算」按钮送入时记录对应项 ID
    targetLabel: '',
    verifyMode: 'A0',   // 'A0' = 按基础 {A} 正向验真 | 'ADISP' = 按同望第2行 A总 对账
    inputA0: '100000000',
    inputADisp: '100000000',
    inputA1: '800000',
    showVerify: true,
    showKeypad: true,
    history: [],        // { expr, val }
    dragging: false,
    dragOffX: 0,
    dragOffY: 0
  };

  function getChapRange() {
    const mc = (typeof window.getWeCostMaxChap === 'function') ? window.getWeCostMaxChap() : 700;
    return `100~${mc}章`;
  }

  function parseCleanNum(v) {
    const s = String(v ?? '').replace(/[,，\s￥¥元]/g, '').trim();
    if (!s) return NaN;
    const n = Number(s);
    return Number.isFinite(n) ? n : NaN;
  }

  function getActiveCtx() {
    const a1 = parseCleanNum(miniState.inputA1);
    const safeA1 = Number.isFinite(a1) ? a1 : 0;
    if (miniState.verifyMode === 'ADISP') {
      const ad = parseCleanNum(miniState.inputADisp);
      if (typeof window.runReconcileByADisp === 'function' && Number.isFinite(ad)) {
        return window.runReconcileByADisp(ad, safeA1, miniState.targetItemId);
      }
      return null;
    }
    const a0 = parseCleanNum(miniState.inputA0);
    if (typeof window.runForwardVerify === 'function' && Number.isFinite(a0)) {
      return window.runForwardVerify(a0, safeA1, miniState.targetItemId);
    }
    return null;
  }

  function extractTokens(rawExpr) {
    const found = [];
    const seen = new Set();
    const re = /\{([A-Za-z][A-Za-z0-9]*)\}/g;
    let m;
    while ((m = re.exec(String(rawExpr || ''))) !== null) {
      const tok = m[1].toUpperCase();
      if (!seen.has(tok)) { seen.add(tok); found.push(tok); }
    }
    return found;
  }

  function sanitizeAndEval(rawExpr, ctx) {
    let s = String(rawExpr || '').trim();
    if (!s) return { ok: false, val: NaN, tokens: [], missing: [] };

    s = s
      .replace(/,/g, '')
      .replace(/×/g, '*')
      .replace(/÷/g, '/')
      .replace(/（/g, '(')
      .replace(/）/g, ')')
      .replace(/－|—/g, '-')
      .replace(/＋/g, '+');

    const tokens = extractTokens(s);
    const missing = [];
    const codeMap = (ctx && ctx.codeMap) ? ctx.codeMap : {};

    if (tokens.length > 0) {
      s = s.replace(/\{([A-Za-z][A-Za-z0-9]*)\}/g, (_, rawTok) => {
        const tok = rawTok.toUpperCase();
        const entry = codeMap[tok];
        if (!entry || !Number.isFinite(entry.amt)) {
          if (!missing.includes(tok)) missing.push(tok);
          return 'NaN';
        }
        return `(${entry.amt})`;
      });
    }

    if (missing.length > 0) {
      return { ok: false, val: NaN, tokens, missing, err: `未找到代号 {${missing.join('},{')}}` };
    }

    // 百分号转换：如 1.5% -> (1.5/100)
    s = s.replace(/(\d+(?:\.\d+)?)\s*%/g, '($1/100)');

    if (!/^[0-9+\-*/().\s]+$/.test(s)) {
      return { ok: false, val: NaN, tokens, missing: [], err: '含非法字符' };
    }
    try {
      const val = Function(`"use strict"; return (${s});`)();
      if (!Number.isFinite(val)) return { ok: false, val: NaN, tokens, missing: [], err: '结果无效' };
      return { ok: true, val, tokens, missing: [] };
    } catch (_) {
      return { ok: false, val: NaN, tokens, missing: [] };
    }
  }

  function fmt2(v) {
    if (!Number.isFinite(v)) return '—';
    const clean = Math.abs(v) < 1e-12 ? 0 : v;
    return clean.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }

  function fmtExact(v) {
    if (!Number.isFinite(v)) return '—';
    const rounded = Math.abs(v) < 1e-12 ? 0 : Number(v.toFixed(6));
    return rounded.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 6 });
  }

  function fmtPlain(v) {
    if (!Number.isFinite(v)) return '';
    const rounded = Math.abs(v) < 1e-12 ? 0 : Number(v.toFixed(6));
    return String(rounded);
  }

  function updateVarBox(ctx, tokens, ev) {
    const box = document.getElementById('mcalcVarBox');
    if (!box) return;

    const hasVars = tokens.length > 0 || Boolean(miniState.targetItemId);
    if (!hasVars) {
      box.style.display = 'none';
      return;
    }
    box.style.display = 'flex';

    const btnA0 = document.getElementById('mcalcModeA0');
    const btnAD = document.getElementById('mcalcModeAD');
    const isADisp = miniState.verifyMode === 'ADISP';
    if (btnA0) btnA0.classList.toggle('on', !isADisp);
    if (btnAD) btnAD.classList.toggle('on', isADisp);

    const lblMain = document.getElementById('mcalcMainLbl');
    const inpMain = document.getElementById('mcalcVarMain');
    const p1Btn = document.getElementById('mcalcPreset1');
    const p2Btn = document.getElementById('mcalcPreset2');
    const hintEl = document.getElementById('mcalcVarHint');
    const whyBtn = document.getElementById('mcalcVarWhyBtn');
    const codeUsedEl = document.getElementById('mcalcCodeUsed');
    const expBox = document.getElementById('mcalcVarExplain');
    const esc = (s) => (window.escHtml ? window.escHtml(s) : String(s ?? ''));

    if (lblMain) lblMain.textContent = isADisp ? '同望第2行 A总 =' : '假设基础 {A} =';
    if (inpMain && document.activeElement !== inpMain) {
      inpMain.value = isADisp ? miniState.inputADisp : miniState.inputA0;
    }
    if (p1Btn) {
      p1Btn.textContent = '1亿';
      p1Btn.onclick = () => window.mcalcSetPresetMain('100000000');
    }
    if (p2Btn) {
      p2Btn.textContent = isADisp ? '3亿' : '5千万';
      p2Btn.onclick = () => window.mcalcSetPresetMain(isADisp ? '300000000' : '50000000');
    }
    if (hintEl) {
      hintEl.textContent = isADisp
        ? `粘贴同望第2行 ${getChapRange()}合计，逐行对账`
        : '随便输基础造价 {A}，正向算出总价并独立验真';
    }
    if (whyBtn) {
      whyBtn.textContent = miniState.showVerify
        ? (isADisp ? '收起对账单 ▴' : '收起验真 ▴')
        : (isADisp ? '展开对账单 ▾' : '展开正向验真 ▾');
    }

    const refCodes = tokens.filter(t => t !== 'A' && t !== 'A1');
    if (codeUsedEl) {
      if (refCodes.length > 0 && ctx && ctx.codeMap) {
        codeUsedEl.style.display = 'flex';
        const chips = refCodes.map(t => {
          const entry = ctx.codeMap[t];
          if (!entry) return `<span class="mc-code-chip" style="color:var(--red-text);">{${esc(t)}} 未知</span>`;
          return `<span class="mc-code-chip" title="${esc(entry.name)}">{${esc(t)}} = ${fmt2(entry.amt)}</span>`;
        }).join('');
        codeUsedEl.innerHTML = `<span>已代入代号:</span>${chips}`;
      } else {
        codeUsedEl.style.display = 'none';
      }
    }

    if (expBox) {
      if (miniState.showVerify && ctx) {
        expBox.style.display = 'block';
        const tr = ctx.targetRow;
        const negRows = (ctx.rows || []).filter(r => Number.isFinite(r.amt) && r.amt < -1e-6);
        const hasNegWarn = (Number.isFinite(ctx.valA0) && ctx.valA0 < -1e-6) || negRows.length > 0;
        let negWarnHtml = '';
        if (hasNegWarn) {
          const negList = [];
          if (ctx.valA0 < -1e-6) negList.push(`基础造价{A}(${fmt2(ctx.valA0)})`);
          negRows.forEach(r => negList.push(`${r.name}(${fmt2(r.amt)})`));
          negWarnHtml = `
            <div style="margin-bottom:6px;padding:5px 7px;border-radius:6px;background:var(--amber-soft);border:1px solid var(--amber-border);color:var(--amber-text);font-size:11px;line-height:1.45;">
              ⚠ 检测到负值：${esc(negList.join('、'))}。${isADisp ? '输入的「同望第2行 A总」偏小（可能小于第100章固定费用或漏输位数），请核对后再对账。' : '输入的基础造价 {A} 偏小或存在倒扣，请核对。'}
            </div>`;
        }

        let checkHtml = '';
        if (tr) {
          const exprMatchesTarget = ev && ev.ok && Math.abs(ev.val - tr.amt) < 0.01;
          const matchOk = tr.ok && (!ev || !ev.ok || exprMatchesTarget);
          const badge = matchOk
            ? (hasNegWarn
              ? `<span style="color:var(--amber-text);font-weight:700;">⚠ 数学恒等成立，但存在负值（请先核对输入金额）</span>`
              : `<span style="color:var(--green-text);font-weight:700;">✓ 与公式结果完全一致（误差 0.00 元）</span>`)
            : `<span style="color:var(--amber-text);font-weight:600;">当前算式按自定义表达式独立计算</span>`;
          checkHtml = `
            <div style="margin-top:6px;"><b>${isADisp ? '按招标原口径反查' : '② 按招标原口径独立反查'}「${esc(tr.name)}」：</b></div>
            <div class="mc-var-formula">
              <div>${esc(tr.checkDesc)}</div>
              <div style="margin-top:2px;">${badge}</div>
            </div>`;
        }

        if (isADisp) {
          const itemRows = ctx.rows.map(r => {
            const isNeg = Number.isFinite(r.amt) && r.amt < -1e-6;
            const hl = isNeg
              ? 'color:var(--amber-text);font-weight:700;'
              : (tr && r.id === tr.id ? 'color:var(--accent-text);font-weight:700;' : '');
            const amtStr = r.amt.toFixed(2);
            return `
              <div class="mc-recon-row" style="${hl}">
                <span>${esc(r.name)}${r.isFormula ? '' : ' <span style="color:var(--dim);font-size:10.5px;">(固定)</span>'}</span>
                <span class="mc-recon-val" onclick="window.copyText('${amtStr}','${esc(r.name)}')" title="点击复制金额">${fmt2(r.amt)}</span>
              </div>`;
          }).join('');
          const a0Str = ctx.valA0.toFixed(2);
          const totStr = ctx.valTotal.toFixed(2);
          const eStr = ctx.valE.toFixed(2);
          const a0Style = ctx.valA0 < -1e-6 ? 'color:var(--amber-text);font-weight:700;' : 'color:var(--muted);';
          expBox.innerHTML = `
            ${negWarnHtml}
            <div><b>同望逐行应有金额对照（点金额可复制）：</b></div>
            <div class="mc-var-formula" style="padding:5px 8px;">
              <div class="mc-recon-row" style="${a0Style}">
                <span>基础造价 {A}（剔除公式行）</span>
                <span class="mc-recon-val" onclick="window.copyText('${a0Str}','基础造价{A}')">${fmt2(ctx.valA0)}</span>
              </div>
              ${itemRows}
              ${ctx.valE > 0 ? `<div class="mc-recon-row" style="color:var(--muted);"><span>暂列金额 E</span><span class="mc-recon-val" onclick="window.copyText('${eStr}','暂列金额E')">${fmt2(ctx.valE)}</span></div>` : ''}
              <div class="mc-recon-row em">
                <span>投标总报价 Total</span>
                <span class="mc-recon-val" onclick="window.copyText('${totStr}','投标总报价')">${fmt2(ctx.valTotal)}</span>
              </div>
            </div>
            ${checkHtml}`;
        } else {
          const formulaRows = ctx.rows.filter(r => r.isFormula);
          const plusLines = formulaRows.map(r => {
            const isNeg = Number.isFinite(r.amt) && r.amt < -1e-6;
            const hl = isNeg
              ? 'color:var(--amber-text);font-weight:700;'
              : (tr && r.id === tr.id ? 'color:var(--accent-text);font-weight:700;' : '');
            return `<div style="${hl}">${r.amt < 0 ? '' : '+ '}${fmt2(r.amt)} <span style="color:var(--muted);font-weight:400;">（${esc(r.name)}）</span></div>`;
          }).join('');
          let summaryLines = `
            <div style="border-top:1px dashed var(--border);margin-top:2px;padding-top:2px;font-weight:700;">= ${fmt2(ctx.valADisp)} 元 <span style="color:var(--muted);font-weight:400;">（汇总表第2行 A总）</span></div>`;
          if (ctx.valE > 0 || ctx.valD > 0) {
            summaryLines += `<div style="color:var(--muted);">→ 投标总报价 Total = ${fmt2(ctx.valTotal)} 元${ctx.valE > 0 ? `（含暂列金 ${fmt2(ctx.valE)}）` : ''}</div>`;
          }
          expBox.innerHTML = `
            ${negWarnHtml}
            <div><b>① 正向代入 {A} 算出同望汇总总价：</b></div>
            <div class="mc-var-formula">
              <div>${fmt2(ctx.valA0)} <span style="color:var(--muted);">（你输入的基础造价 {A}）</span></div>
              ${plusLines}
              ${summaryLines}
            </div>
            ${checkHtml}`;
        }
      } else {
        expBox.style.display = 'none';
      }
    }

    const rowA1 = document.getElementById('mcalcVarRowA1');
    const inpA1 = document.getElementById('mcalcVarA1');
    const hasA1 = tokens.includes('A1');
    if (rowA1 && inpA1) {
      rowA1.style.display = hasA1 ? 'flex' : 'none';
      if (document.activeElement !== inpA1) {
        inpA1.value = miniState.inputA1;
      }
    }
  }

  function syncKeypadVis() {
    const keys = document.getElementById('mcalcKeys');
    const hist = document.getElementById('mcalcHist');
    const btn = document.getElementById('mcalcKbToggle');
    if (keys) keys.style.display = miniState.showKeypad ? 'grid' : 'none';
    if (hist) hist.style.display = miniState.showKeypad ? 'flex' : 'none';
    if (btn) btn.textContent = miniState.showKeypad ? '收起数字键盘 ▴' : '展开数字键盘 ▾';
  }

  function updateDisplay() {
    const resEl = document.getElementById('mcalcRes');
    const unitEl = document.getElementById('mcalcResUnit');
    const subEl = document.getElementById('mcalcSub');
    const copyBtn = document.getElementById('mcalcCopyBtn');
    const ctxEl = document.getElementById('mcalcCtxRow');
    if (!resEl) return;

    const ctx = getActiveCtx();
    if (ctxEl) {
      if (ctx && Number.isFinite(ctx.valADisp)) {
        ctxEl.style.display = 'flex';
        ctxEl.innerHTML = `
          <span style="color:var(--dim);white-space:nowrap;">插入:</span>
          <button type="button" class="mc-tag var" onclick="window.mcalcInsert('{A}')" title="插入变量 {A}">{A}</button>
          <button type="button" class="mc-tag" onclick="window.mcalcInsert('${ctx.valADisp.toFixed(2)}')" title="当前 ${getChapRange()}合计 A总 = ${fmt2(ctx.valADisp)} 元">A总</button>
          <button type="button" class="mc-tag" onclick="window.mcalcInsert('${ctx.valTotal.toFixed(2)}')" title="当前投标总报价 Total = ${fmt2(ctx.valTotal)} 元">投标报价</button>
          ${ctx.valE > 0 ? `<button type="button" class="mc-tag" onclick="window.mcalcInsert('${ctx.valE.toFixed(2)}')" title="暂列金 E = ${fmt2(ctx.valE)} 元">暂列金E</button>` : ''}`;
      } else {
        ctxEl.style.display = 'none';
      }
    }

    const exprTrim = miniState.expr.trim();
    const tokens = extractTokens(exprTrim);

    if (!exprTrim) {
      miniState.lastResult = null;
      updateVarBox(ctx, [], null);
      resEl.textContent = '0.00';
      if (unitEl) unitEl.style.display = 'inline';
      if (copyBtn) copyBtn.style.visibility = 'hidden';
      subEl.textContent = '输入算式或粘贴同望公式（支持 {A}、费用代号与 %）';
      syncKeypadVis();
      return;
    }

    const ev = sanitizeAndEval(miniState.expr, ctx);
    updateVarBox(ctx, tokens, ev);

    if (ev.ok) {
      miniState.lastResult = ev.val;
      resEl.textContent = fmt2(ev.val);
      if (unitEl) unitEl.style.display = 'inline';
      if (copyBtn) copyBtn.style.visibility = 'visible';
      const exactStr = fmtExact(ev.val);
      const twoStr = fmt2(ev.val);
      subEl.textContent = exactStr === twoStr
        ? '精确结果（无小数尾差）'
        : `精确值：${exactStr}`;
    } else {
      miniState.lastResult = null;
      resEl.textContent = ev.err || '...';
      if (unitEl) unitEl.style.display = 'none';
      if (copyBtn) copyBtn.style.visibility = 'hidden';
      subEl.textContent = ev.err ? '请检查算式括号、运算符或代号名称' : '继续输入表达式...';
    }
    syncKeypadVis();
  }

  function renderHistory() {
    const el = document.getElementById('mcalcHist');
    if (!el) return;
    if (miniState.history.length === 0) {
      el.innerHTML = `<div class="mc-hist-empty">暂无历史记录（按 Enter 或点「记入历史」保存）</div>`;
      return;
    }
    el.innerHTML = miniState.history.map((h, i) => `
      <div class="mc-hist-item">
        <span class="mc-hist-expr" onclick="window.mcalcUseExpr(${i})" title="点此重新编辑">${window.escHtml(h.expr)}</span>
        <span class="mc-hist-val" onclick="window.mcalcCopyHist(${i})" title="点此复制两位小数">= ${fmt2(h.val)}</span>
      </div>`).join('');
  }

  function ensurePanel() {
    if (document.getElementById('miniCalcPanel')) return;
    const div = document.createElement('div');
    div.id = 'miniCalcPanel';
    div.className = 'mcalc-panel';
    div.innerHTML = `
      <div class="mcalc-head" id="mcalcDragHandle">
        <div style="display:flex;align-items:center;gap:7px;">
          <span style="font-weight:700;font-size:13px;">验算 & 对账计算器</span>
          <span style="font-size:11px;color:var(--dim);">F2 开关 · 可拖动</span>
        </div>
        <div style="display:flex;gap:4px;">
          <button type="button" class="btn btn-xs" style="border-color:transparent;color:var(--muted);" onclick="window.mcalcClearHist()" title="清空历史记录">清记录</button>
          <button type="button" class="btn btn-xs" style="border-color:transparent;color:var(--muted);" onclick="window.toggleMiniCalc(false)" title="关闭 (Esc)">✕</button>
        </div>
      </div>
      <div class="mcalc-body">
        <div class="mc-ctx-row" id="mcalcCtxRow"></div>

        <input id="mcalcInput" class="mc-input" placeholder="输入算式或粘贴同望公式（支持 {A} 与费用代号）" autocomplete="off" />

        <div class="mc-display" onclick="window.mcalcCopyResult()" title="点击复制两位小数结果">
          <div class="mc-res-top">
            <div class="mc-res-val">
              <span class="mc-res" id="mcalcRes">0.00</span>
              <span class="mc-res-unit" id="mcalcResUnit">元</span>
            </div>
            <button type="button" class="mc-copy-btn" id="mcalcCopyBtn" style="visibility:hidden;" onclick="event.stopPropagation();window.mcalcCopyResult()">复制</button>
          </div>
          <div class="mc-sub" id="mcalcSub">输入算式或粘贴同望公式（支持 {A}、费用代号与 %）</div>
        </div>

        <div class="mc-var-box" id="mcalcVarBox" style="display:none;">
          <div class="mc-mode-tabs">
            <button type="button" id="mcalcModeA0" class="on" onclick="window.mcalcSetMode('A0')">按基础 {A} 正向验真</button>
            <button type="button" id="mcalcModeAD" onclick="window.mcalcSetMode('ADISP')">按第2行 A总 对账</button>
          </div>
          <div class="mc-var-row">
            <span class="mc-var-lbl" id="mcalcMainLbl">假设基础 {A} =</span>
            <input id="mcalcVarMain" class="mc-var-inp" inputmode="decimal" placeholder="输入金额" />
            <span class="mc-var-unit">元</span>
            <button type="button" class="mc-var-rst" id="mcalcPreset1">1亿</button>
            <button type="button" class="mc-var-rst" id="mcalcPreset2">5千万</button>
          </div>
          <div class="mc-code-used" id="mcalcCodeUsed" style="display:none;"></div>
          <div class="mc-var-head-hint">
            <span id="mcalcVarHint"></span>
            <button type="button" id="mcalcVarWhyBtn" class="mc-var-why-btn" onclick="window.mcalcToggleVerify()">收起验真 ▴</button>
          </div>
          <div class="mc-var-explain" id="mcalcVarExplain" style="display:none;"></div>
          <div class="mc-var-row" id="mcalcVarRowA1" style="display:none;margin-top:4px;">
            <span class="mc-var-lbl">假设 {A1} =</span>
            <input id="mcalcVarA1" class="mc-var-inp" inputmode="decimal" placeholder="输入第100章{A1}" />
            <span class="mc-var-unit">元</span>
          </div>
        </div>

        <button type="button" class="mc-kb-toggle" id="mcalcKbToggle" onclick="window.mcalcToggleKeypad()">收起数字键盘 ▴</button>

        <div class="mc-keys" id="mcalcKeys">
          <button type="button" class="mc-k fn" onclick="window.mcalcClear()">C</button>
          <button type="button" class="mc-k fn" onclick="window.mcalcInsert('(')">(</button>
          <button type="button" class="mc-k fn" onclick="window.mcalcInsert(')')">)</button>
          <button type="button" class="mc-k fn" onclick="window.mcalcBack()">⌫</button>

          <button type="button" class="mc-k" onclick="window.mcalcInsert('7')">7</button>
          <button type="button" class="mc-k" onclick="window.mcalcInsert('8')">8</button>
          <button type="button" class="mc-k" onclick="window.mcalcInsert('9')">9</button>
          <button type="button" class="mc-k op" onclick="window.mcalcInsert('/')">÷</button>

          <button type="button" class="mc-k" onclick="window.mcalcInsert('4')">4</button>
          <button type="button" class="mc-k" onclick="window.mcalcInsert('5')">5</button>
          <button type="button" class="mc-k" onclick="window.mcalcInsert('6')">6</button>
          <button type="button" class="mc-k op" onclick="window.mcalcInsert('*')">×</button>

          <button type="button" class="mc-k" onclick="window.mcalcInsert('1')">1</button>
          <button type="button" class="mc-k" onclick="window.mcalcInsert('2')">2</button>
          <button type="button" class="mc-k" onclick="window.mcalcInsert('3')">3</button>
          <button type="button" class="mc-k op" onclick="window.mcalcInsert('-')">−</button>

          <button type="button" class="mc-k" onclick="window.mcalcInsert('0')">0</button>
          <button type="button" class="mc-k" onclick="window.mcalcInsert('.')">.</button>
          <button type="button" class="mc-k fn" onclick="window.mcalcInsert('%')">%</button>
          <button type="button" class="mc-k op" onclick="window.mcalcInsert('+')">+</button>

          <button type="button" class="mc-k eq" style="grid-column:1 / span 4;" onclick="window.mcalcCommit()">= 记入历史 (Enter)</button>
        </div>
        <div class="mc-hist" id="mcalcHist"></div>
      </div>`;
    document.body.appendChild(div);

    const inp = document.getElementById('mcalcInput');
    inp.addEventListener('input', () => {
      miniState.expr = inp.value;
      updateDisplay();
    });
    inp.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); window.mcalcCommit(); }
      else if (e.key === 'Escape') { e.preventDefault(); window.toggleMiniCalc(false); }
    });

    const varMain = document.getElementById('mcalcVarMain');
    varMain.addEventListener('input', () => {
      if (miniState.verifyMode === 'ADISP') miniState.inputADisp = varMain.value;
      else miniState.inputA0 = varMain.value;
      updateDisplay();
    });
    varMain.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') { e.preventDefault(); window.toggleMiniCalc(false); }
    });

    const varA1 = document.getElementById('mcalcVarA1');
    varA1.addEventListener('input', () => {
      miniState.inputA1 = varA1.value;
      updateDisplay();
    });

    const handle = document.getElementById('mcalcDragHandle');
    handle.addEventListener('mousedown', (e) => {
      if (e.target.tagName === 'BUTTON') return;
      miniState.dragging = true;
      const rect = div.getBoundingClientRect();
      div.style.left = rect.left + 'px';
      div.style.top = rect.top + 'px';
      div.style.right = 'auto';
      div.style.bottom = 'auto';
      miniState.dragOffX = e.clientX - rect.left;
      miniState.dragOffY = e.clientY - rect.top;
    });
    document.addEventListener('mousemove', (e) => {
      if (!miniState.dragging) return;
      const maxX = window.innerWidth - div.offsetWidth - 8;
      const maxY = window.innerHeight - div.offsetHeight - 8;
      const x = Math.max(8, Math.min(maxX, e.clientX - miniState.dragOffX));
      const y = Math.max(8, Math.min(maxY, e.clientY - miniState.dragOffY));
      div.style.left = x + 'px';
      div.style.top = y + 'px';
    });
    document.addEventListener('mouseup', () => { miniState.dragging = false; });

    renderHistory();
  }

  window.toggleMiniCalc = function (force) {
    ensurePanel();
    miniState.open = typeof force === 'boolean' ? force : !miniState.open;
    if (miniState.open && !miniState.expr.trim()) {
      miniState.showKeypad = true;
    }
    const panel = document.getElementById('miniCalcPanel');
    const navBtn = document.getElementById('navMiniCalc');
    panel.classList.toggle('open', miniState.open);
    if (navBtn) navBtn.classList.toggle('active', miniState.open);
    if (miniState.open) {
      updateDisplay();
      setTimeout(() => document.getElementById('mcalcInput')?.focus(), 30);
    }
  };

  window.refreshMiniCalcContext = function () {
    if (miniState.open) updateDisplay();
  };

  window.mcalcSetMode = function (mode) {
    miniState.verifyMode = mode === 'ADISP' ? 'ADISP' : 'A0';
    const inp = document.getElementById('mcalcVarMain');
    if (inp) inp.value = miniState.verifyMode === 'ADISP' ? miniState.inputADisp : miniState.inputA0;
    updateDisplay();
  };

  window.mcalcSetPresetMain = function (valStr) {
    if (miniState.verifyMode === 'ADISP') miniState.inputADisp = String(valStr);
    else miniState.inputA0 = String(valStr);
    const inp = document.getElementById('mcalcVarMain');
    if (inp) inp.value = String(valStr);
    updateDisplay();
  };

  window.mcalcToggleVerify = function () {
    miniState.showVerify = !miniState.showVerify;
    updateDisplay();
  };

  window.mcalcToggleKeypad = function () {
    miniState.showKeypad = !miniState.showKeypad;
    syncKeypadVis();
  };

  window.mcalcLoadExpr = function (expr, label, itemId = null) {
    ensurePanel();
    miniState.open = true;
    miniState.targetItemId = itemId || null;
    miniState.targetLabel = label || '';
    miniState.showVerify = true;
    miniState.showKeypad = false;
    const panel = document.getElementById('miniCalcPanel');
    const navBtn = document.getElementById('navMiniCalc');
    panel.classList.add('open');
    if (navBtn) navBtn.classList.add('active');
    const inp = document.getElementById('mcalcInput');
    if (inp) {
      inp.value = String(expr || '');
      miniState.expr = inp.value;
      updateDisplay();
      setTimeout(() => { inp.focus(); inp.setSelectionRange(inp.value.length, inp.value.length); }, 30);
    }
    if (label && window.showToast) window.showToast(`已将「${label}」送入验算（可切 A总 对账）`);
  };

  window.mcalcInsert = function (tok) {
    const inp = document.getElementById('mcalcInput');
    if (!inp) return;
    const start = inp.selectionStart ?? inp.value.length;
    const end = inp.selectionEnd ?? inp.value.length;
    inp.value = inp.value.slice(0, start) + tok + inp.value.slice(end);
    miniState.expr = inp.value;
    const nextPos = start + tok.length;
    inp.focus();
    inp.setSelectionRange(nextPos, nextPos);
    updateDisplay();
  };

  window.mcalcBack = function () {
    const inp = document.getElementById('mcalcInput');
    if (!inp) return;
    const start = inp.selectionStart ?? inp.value.length;
    const end = inp.selectionEnd ?? inp.value.length;
    if (start !== end) {
      inp.value = inp.value.slice(0, start) + inp.value.slice(end);
      inp.setSelectionRange(start, start);
    } else if (start > 0) {
      inp.value = inp.value.slice(0, start - 1) + inp.value.slice(start);
      inp.setSelectionRange(start - 1, start - 1);
    }
    miniState.expr = inp.value;
    inp.focus();
    updateDisplay();
  };

  window.mcalcClear = function () {
    const inp = document.getElementById('mcalcInput');
    if (inp) { inp.value = ''; inp.focus(); }
    miniState.expr = '';
    miniState.targetItemId = null;
    updateDisplay();
  };

  window.mcalcCommit = function () {
    const ctx = getActiveCtx();
    const ev = sanitizeAndEval(miniState.expr, ctx);
    if (!ev.ok) { window.showToast('算式格式有误，请检查'); return; }
    miniState.history.unshift({ expr: miniState.expr.trim(), val: ev.val });
    if (miniState.history.length > 20) miniState.history.pop();
    const inp = document.getElementById('mcalcInput');
    if (inp) {
      inp.value = fmtPlain(ev.val);
      miniState.expr = inp.value;
      inp.focus();
      inp.select();
    }
    updateDisplay();
    renderHistory();
  };

  window.mcalcCopyResult = function () {
    if (Number.isFinite(miniState.lastResult)) {
      window.copyText(miniState.lastResult.toFixed(2), '验算结果(2位小数)');
    }
  };

  window.mcalcUseExpr = function (idx) {
    const item = miniState.history[idx];
    if (!item) return;
    const inp = document.getElementById('mcalcInput');
    if (inp) { inp.value = item.expr; miniState.expr = item.expr; inp.focus(); }
    updateDisplay();
  };

  window.mcalcCopyHist = function (idx) {
    const item = miniState.history[idx];
    if (!item) return;
    window.copyText(item.val.toFixed(2), '历史验算结果');
  };

  window.mcalcClearHist = function () {
    miniState.history = [];
    renderHistory();
  };

  document.addEventListener('keydown', (e) => {
    if (e.key === 'F2') {
      e.preventDefault();
      window.toggleMiniCalc();
    }
  });
})();
