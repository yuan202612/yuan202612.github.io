// ======================== 模块 4：公路规范速查（离线权威库） ========================
(function () {
  const rState = {
    tab: 'boq',      // 'boq' | 'safety' | 'redline' | 'jtg'
    chap: 'ALL',     // 'ALL' | '100'..'700'
    query: ''
  };

  const CHAPS = [
    { k: 'ALL', l: '全部' },
    { k: '100', l: '100章 总则' },
    { k: '200', l: '200章 路基' },
    { k: '300', l: '300章 路面' },
    { k: '400', l: '400章 桥涵' },
    { k: '500', l: '500章 隧道' },
    { k: '600', l: '600章 交安' },
    { k: '700', l: '700章 绿化' }
  ];

  function esc(s) { return window.escHtml ? window.escHtml(s) : String(s ?? ''); }

  function renderBoqTab(data) {
    const q = rState.query.trim().toLowerCase();
    const list = data.boqItems.filter(it => {
      if (rState.chap !== 'ALL' && !it.c.startsWith(rState.chap[0])) return false;
      if (q && !(it.c.toLowerCase().includes(q) || it.n.toLowerCase().includes(q) || it.u.toLowerCase().includes(q) || it.r.toLowerCase().includes(q))) return false;
      return true;
    });

    return `
      <div class="rules-bar">
        <div class="rate-pills">
          ${CHAPS.map(ch => `<button class="r-pill ${rState.chap === ch.k ? 'on' : ''}" onclick="window.rulesSetChap('${ch.k}')">${ch.l}</button>`).join('')}
        </div>
        <div style="display:flex;align-items:center;gap:8px;">
          <input class="boq-search rules-search" style="width:230px;" value="${esc(rState.query)}" placeholder="搜子目号 / 名称 / 单位（如 403、钢筋）..." oninput="window.rulesSearch(this.value)" />
          <span style="font-size:12px;color:var(--muted);white-space:nowrap;">共 <b>${list.length}</b> 条</span>
        </div>
      </div>

      <div class="boq-table-card">
        <table class="clean-tbl boq-tbl">
          <thead>
            <tr>
              <th style="width:94px;">子目号</th>
              <th style="width:190px;">子目名称</th>
              <th style="width:68px;text-align:center;">标准单位</th>
              <th>工程量计量规则（2018范本第八章）</th>
              <th>主要工程内容</th>
            </tr>
          </thead>
          <tbody>
            ${list.length ? list.slice(0, 300).map(it => `
              <tr>
                <td class="mono" style="text-align:left;cursor:pointer;color:var(--accent-text);font-weight:700;" onclick="window.copyText('${esc(it.c)}','子目号 ${esc(it.c)}')" title="点击复制子目号">${esc(it.c)}</td>
                <td style="text-align:left;font-weight:600;white-space:normal;min-width:140px;">${esc(it.n)}</td>
                <td style="text-align:center;"><span class="pill p-blue">${esc(it.u)}</span></td>
                <td style="text-align:left;white-space:normal;color:var(--text);font-size:12px;line-height:1.55;">${esc(it.r || '—')}</td>
                <td style="text-align:left;white-space:normal;color:var(--muted);font-size:12px;line-height:1.55;">${esc(it.w || '—')}</td>
              </tr>`).join('') : `<tr><td colspan="5" style="text-align:center;padding:28px;color:var(--muted);">没有找到匹配的标准子目，请更换关键词</td></tr>`}
          </tbody>
        </table>
        ${list.length > 300 ? `<div style="padding:8px 12px;font-size:12px;color:var(--muted);text-align:center;">当前展示前 300 条（共 ${list.length} 条），请输入关键词进一步筛选</div>` : ''}
      </div>`;
  }

  function renderSafetyTab(data) {
    return `
      <div class="rules-grid">
        <div class="calc-card">
          <div class="calc-card-head">
            <h3>建设工程提取标准（财资〔2022〕136号 第十七条）</h3>
            <span class="pill p-green">公路 1.5%</span>
          </div>
          <table class="clean-tbl">
            <thead>
              <tr><th>工程类别</th><th style="width:76px;">提取标准</th><th>执行要点</th></tr>
            </thead>
            <tbody>
              ${data.safetyRates.map(r => `
                <tr class="${r.highlight ? 'em' : ''}">
                  <td style="font-weight:${r.highlight ? '700' : '500'};color:${r.highlight ? 'var(--green-text)' : 'var(--text)'};">${esc(r.sector)}</td>
                  <td class="mono" style="font-weight:700;color:${r.highlight ? 'var(--green-text)' : 'var(--amber-text)'};">${esc(r.rate)}</td>
                  <td style="text-align:left;white-space:normal;font-size:12px;color:var(--muted);">${esc(r.note)}</td>
                </tr>`).join('')}
            </tbody>
          </table>
        </div>

        <div class="calc-card">
          <div class="calc-card-head">
            <h3>招投标与支付强制红线（第十七、十八条）</h3>
            <span class="pill p-amber">开工 1 月预付 50%</span>
          </div>
          <div class="rule-list">
            ${data.safetyKeyRules.map(k => `
              <div class="rule-item">
                <b>${esc(k.title)}</b>
                <p>${esc(k.desc)}</p>
              </div>`).join('')}
          </div>
        </div>

        <div class="calc-card">
          <div class="calc-card-head">
            <h3>允许列支范围（正面清单 · 第十九条）</h3>
            <span class="pill p-green">合规使用</span>
          </div>
          <ul class="std-ul">
            ${data.safetyPositive.map(p => `<li>${esc(p)}</li>`).join('')}
          </ul>
        </div>

        <div class="calc-card">
          <div class="calc-card-head">
            <h3>严禁列支范围（官方负面清单）</h3>
            <span class="pill p-red">不可计入安措费</span>
          </div>
          <div class="rule-list">
            ${data.safetyNegative.map(n => `
              <div class="rule-item neg">
                <b>${esc(n.cat)}</b>
                <p>${esc(n.items)}</p>
              </div>`).join('')}
          </div>
        </div>
      </div>`;
  }

  function renderRedlineTab(data) {
    return `
      <div class="calc-card" style="margin-bottom:12px;">
        <div class="calc-card-head">
          <h3>《公路工程标准施工招标文件（2018年版）》第三章 · 评标修正与废标红线</h3>
          <span class="pill p-red">封标前必查</span>
        </div>
        <div class="rule-list">
          ${data.tenderRedlines.map(r => `
            <div class="rule-item">
              <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;">
                <b>${esc(r.clause)}</b>
              </div>
              <p style="color:var(--text);margin-top:3px;">${esc(r.rule)}</p>
              <p style="color:var(--accent-text);margin-top:3px;">实操建议：${esc(r.tip)}</p>
            </div>`).join('')}
        </div>
      </div>`;
  }

  function renderJtgTab(data) {
    const jtg = data.jtg3830;
    return `
      <div class="calc-card">
        <div class="calc-card-head">
          <h3>${esc(jtg.title)}</h3>
          <span class="pill p-blue">利润 7.42% · 增值税 9%</span>
        </div>
        <table class="clean-tbl">
          <thead>
            <tr>
              <th style="width:130px;">费用项目</th>
              <th style="width:360px;text-align:left;">计算公式 / 计费基数</th>
              <th style="text-align:left;">编办执行要点</th>
            </tr>
          </thead>
          <tbody>
            ${jtg.formulaChain.map(f => `
              <tr>
                <td style="font-weight:700;">${esc(f.name)}</td>
                <td class="mono" style="text-align:left;white-space:normal;color:var(--accent-text);">${esc(f.expr)}</td>
                <td style="text-align:left;white-space:normal;color:var(--muted);font-size:12px;">${esc(f.note)}</td>
              </tr>`).join('')}
          </tbody>
        </table>
      </div>`;
  }

  function renderRules() {
    const root = document.getElementById('rulesWorkspace');
    const data = window.STD_DATA;
    if (!root || !data) return;

    let body = '';
    if (rState.tab === 'boq') body = renderBoqTab(data);
    else if (rState.tab === 'safety') body = renderSafetyTab(data);
    else if (rState.tab === 'redline') body = renderRedlineTab(data);
    else body = renderJtgTab(data);

    root.innerHTML = `
      <div class="boq-head">
        <div class="tabs">
          <button class="${rState.tab === 'boq' ? 'active' : ''}" onclick="window.rulesSetTab('boq')">100~700章计量规则 (${data.boqItems.length})</button>
          <button class="${rState.tab === 'safety' ? 'active' : ''}" onclick="window.rulesSetTab('safety')">136号安全费与负面清单</button>
          <button class="${rState.tab === 'redline' ? 'active' : ''}" onclick="window.rulesSetTab('redline')">评标修正与废标红线</button>
          <button class="${rState.tab === 'jtg' ? 'active' : ''}" onclick="window.rulesSetTab('jtg')">JTG 3830 取费构成</button>
        </div>
        <span style="font-size:12px;color:var(--muted);">离线内置：2018公路范本 · 财资〔2022〕136号 · JTG 3830—2018</span>
      </div>
      <div class="boq-scroll">${body}</div>`;
  }

  window.initRulesModule = function () { renderRules(); };
  window.rulesSetTab = function (t) { rState.tab = t; renderRules(); };
  window.rulesSetChap = function (c) { rState.chap = c; renderRules(); };
  window.rulesSearch = function (v) {
    rState.query = v;
    const active = document.activeElement;
    const pos = active && active.classList.contains('rules-search') ? active.selectionStart : null;
    renderRules();
    if (pos !== null) {
      const inp = document.querySelector('.rules-search');
      if (inp) { inp.focus(); inp.setSelectionRange(pos, pos); }
    }
  };
})();
