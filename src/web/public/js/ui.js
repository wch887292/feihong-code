/**
 * UI 渲染模块：DOM 渲染与交互，依赖 utils 和 api
 */

    function initMemoryUI() {
      // 设置默认日期为今天
      const today = new Date().toISOString().split('T')[0];
      document.getElementById('memDateInput').value = today;
      loadMemoryContent(today);

      // 事件只绑定一次（多次进出记忆页会累积监听器，导致一次点击多次请求）
      if (!window._memUIInited) {
        window._memUIInited = true;

        // Tab 切换
        document.querySelectorAll('.mem-tab').forEach(tab => {
          tab.addEventListener('click', () => {
            document.querySelectorAll('.mem-tab').forEach(t => t.classList.remove('active'));
            document.querySelectorAll('.mem-panel').forEach(p => p.classList.toggle('active', false));
            tab.classList.add('active');
            const panelId = tab.getAttribute('data-memtab') + 'Panel';
            document.getElementById(panelId)?.classList.add('active');
          });
        });

        // 查看按钮
        document.getElementById('memLoadDay')?.addEventListener('click', () => {
          const dateStr = document.getElementById('memDateInput').value;
          if (dateStr) loadMemoryContent(dateStr);
        });

        // 刷新按钮
        document.getElementById('memRefreshBtn')?.addEventListener('click', () => {
          loadMemoryStats();
          const dateStr = document.getElementById('memDateInput').value;
          if (dateStr) loadMemoryContent(dateStr);
          loadLongTermMemory();
        });

        // 立即总结按钮
        document.getElementById('memSummarizeBtn')?.addEventListener('click', async () => {
          const btn = document.getElementById('memSummarizeBtn');
          btn.disabled = true;
          btn.textContent = '⏳ 总结中...';
          try {
            const dateStr = document.getElementById('memDateInput').value || today;
            const d = await api('/api/memory/summarize', 'POST', { date: dateStr });
            toast('✅ ' + (d.message || '总结完成'));
            loadMemoryStats();
            loadSummaryHistory();
            loadLongTermMemory();
          } catch (e) {
            toast('总结失败：' + e.message);
          } finally {
            btn.disabled = false;
            btn.textContent = '✨ 立即总结';
          }
        });

        // 短期记忆：添加记录按钮（展开文本框）
        document.getElementById('memAddShort')?.addEventListener('click', () => {
          const editor = document.getElementById('memShortEditor');
          const input = document.getElementById('memShortInput');
          if (editor) {
            editor.style.display = editor.style.display === 'none' ? 'block' : 'none';
            if (editor.style.display !== 'none' && input) {
              input.value = '';
              input.focus();
            }
          }
        });
        // 短期记忆：取消
        document.getElementById('memShortCancel')?.addEventListener('click', () => {
          const editor = document.getElementById('memShortEditor');
          if (editor) editor.style.display = 'none';
        });
        // 短期记忆：保存
        document.getElementById('memShortSave')?.addEventListener('click', async () => {
          const input = document.getElementById('memShortInput');
          const content = input ? input.value.trim() : '';
          if (!content) { toast('请输入记录内容'); return; }
          try {
            await api('/api/memory/short', 'POST', {
              title: content.slice(0, 30) + (content.length > 30 ? '...' : ''),
              type: 'note',
              content: content,
            });
            toast('已添加到短期记忆');
            const editor = document.getElementById('memShortEditor');
            if (editor) editor.style.display = 'none';
            const dateStr = document.getElementById('memDateInput').value;
            if (dateStr) loadMemoryContent(dateStr);
            loadMemoryStats();
          } catch (e) {
            toast('添加失败：' + e.message);
          }
        });

        // 长期记忆：编辑按钮
        document.getElementById('memEditLong')?.addEventListener('click', () => {
          bindGhostTextOnce(); // P1-1: 编辑时启用 ghost text 补全
          const content = document.getElementById('memLongContent');
          const editor = document.getElementById('memLongEditor');
          const editBtn = document.getElementById('memEditLong');
          const saveBtn = document.getElementById('memSaveLong');
          const cancelBtn = document.getElementById('memCancelLong');
          const appendBtn = document.getElementById('memAppendLong');
          const appendEditor = document.getElementById('memLongAppendEditor');
          // 把当前内容放到编辑器
          if (editor && content) {
            editor.value = content.innerText || content.textContent || '';
          }
          if (content) content.style.display = 'none';
          if (editor) editor.style.display = 'block';
          if (editBtn) editBtn.style.display = 'none';
          if (appendBtn) appendBtn.style.display = 'none';
          if (appendEditor) appendEditor.style.display = 'none';
          if (saveBtn) saveBtn.style.display = '';
          if (cancelBtn) cancelBtn.style.display = '';
        });
        // 长期记忆：取消编辑
        document.getElementById('memCancelLong')?.addEventListener('click', () => {
          const content = document.getElementById('memLongContent');
          const editor = document.getElementById('memLongEditor');
          const editBtn = document.getElementById('memEditLong');
          const saveBtn = document.getElementById('memSaveLong');
          const cancelBtn = document.getElementById('memCancelLong');
          const appendBtn = document.getElementById('memAppendLong');
          if (content) content.style.display = '';
          if (editor) editor.style.display = 'none';
          if (editBtn) editBtn.style.display = '';
          if (appendBtn) appendBtn.style.display = '';
          if (saveBtn) saveBtn.style.display = 'none';
          if (cancelBtn) cancelBtn.style.display = 'none';
        });
        // 长期记忆：保存编辑
        document.getElementById('memSaveLong')?.addEventListener('click', async () => {
          const editor = document.getElementById('memLongEditor');
          const content = editor ? editor.value : '';
          try {
            await api('/api/memory/long', 'POST', { content });
            toast('长期记忆已保存');
            document.getElementById('memCancelLong')?.click();
            loadLongTermMemory();
            loadMemoryStats();
          } catch (e) {
            toast('保存失败：' + e.message);
          }
        });
        // 长期记忆：追加按钮（展开文本框）
        document.getElementById('memAppendLong')?.addEventListener('click', () => {
          const editor = document.getElementById('memLongAppendEditor');
          const titleInput = document.getElementById('memAppendTitle');
          const contentInput = document.getElementById('memAppendContent');
          if (editor) {
            editor.style.display = editor.style.display === 'none' ? 'block' : 'none';
            if (editor.style.display !== 'none') {
              if (titleInput) titleInput.value = '';
              if (contentInput) contentInput.value = '';
              if (titleInput) titleInput.focus();
            }
          }
        });
        // 长期记忆：取消追加
        document.getElementById('memAppendCancel')?.addEventListener('click', () => {
          const editor = document.getElementById('memLongAppendEditor');
          if (editor) editor.style.display = 'none';
        });
        // 长期记忆：确认追加
        document.getElementById('memAppendSave')?.addEventListener('click', async () => {
          const titleInput = document.getElementById('memAppendTitle');
          const contentInput = document.getElementById('memAppendContent');
          const title = titleInput ? titleInput.value.trim() : '';
          const content = contentInput ? contentInput.value.trim() : '';
          if (!title || !content) { toast('请输入标题和内容'); return; }
          try {
            await api('/api/memory/long/append', 'POST', { title, category: '自定义', content });
            toast('已追加到长期记忆');
            const editor = document.getElementById('memLongAppendEditor');
            if (editor) editor.style.display = 'none';
            loadLongTermMemory();
            loadMemoryStats();
          } catch (e) {
            toast('追加失败：' + e.message);
          }
        });
      }

      // 每次进入都刷新数据（事件不重复绑定，数据实时刷新）
      loadMemoryStats();
      loadLongTermMemory();
      loadSummaryHistory();
    }

    /** 技能市场：按分类分组全量展示（内置 + 我的 + 项目 + 生态），本地技能直接标「可用」 */
    function renderMarketGrid() {
      const grid = document.getElementById('marketGrid');
      if (!state.market.length) { renderEmpty(grid, t('empty.no_skills')); renderMarketSummary(); return; }

      const ORDER = ['自管理', '安全审计', '部署', '办公文档', '调研摘要', '编码开发', '我的技能', '其他', '通用'];
      const groups = {};
      for (const s of state.market) {
        const cat = s.category || '通用';
        (groups[cat] || (groups[cat] = [])).push(s);
      }
      const cats = Object.keys(groups).sort((a, b) => {
        const ia = ORDER.indexOf(a), ib = ORDER.indexOf(b);
        return (ia < 0 ? 999 : ia) - (ib < 0 ? 999 : ib);
      });

      let html = '';
      for (const cat of cats) {
        html += '<section class="market-cat">'
          + '<div class="market-cat-head" data-cat="' + encodeURIComponent(cat) + '">'
          + '<span class="market-cat-arrow">▾</span>'
          + '<span class="market-cat-name">' + escapeHtml(cat) + '</span>'
          + '<span class="market-cat-count">' + groups[cat].length + ' 个</span>'
          + '</div>'
          + '<div class="grid market-grid">' + groups[cat].map((s) => skillCard(s)).join('') + '</div>'
          + '</section>';
      }
      grid.innerHTML = html;
      renderMarketSummary();

      // 分类折叠
      grid.querySelectorAll('.market-cat-head').forEach((h) => h.addEventListener('click', () => {
        h.parentElement.classList.toggle('collapsed');
      }));

      grid.querySelectorAll('button.install[data-id]').forEach((b) => b.addEventListener('click', (e) => {
        e.stopPropagation();
        installSkill(b.getAttribute('data-id'), b.getAttribute('data-name'), b.getAttribute('data-source'));
      }));
    }

    /** 顶部总览：本机有多少技能，让用户不用翻卡片就知道规模 */
    function renderMarketSummary() {
      const box = document.getElementById('marketSummary');
      if (!box) return;
      const c = state.marketCounts || {};
      const localTotal = c.local != null ? c.local : state.market.filter((s) => isLocalSkill(s)).length;
      const pill = (n, label, cls) => '<span class="ms-pill ' + (cls || '') + '"><b>' + (n || 0) + '</b>' + label + '</span>';
      let html = pill(localTotal, '本机技能可用', 'ms-main');
      if (c.builtin) html += pill(c.builtin, '内置');
      if (c.user) html += pill(c.user, '我的');
      if (c.project) html += pill(c.project, '项目');
      if (c.ecosystem) html += pill(c.ecosystem, '生态可安装');
      html += '<span class="ms-hint">本地技能可直接使用，无需安装 · 点分类标题可折叠</span>';
      box.innerHTML = html;
    }

    function isLocalSkill(s) {
      return !!s.local || s.source === 'fhcode-builtin' || s.source === 'user' || s.source === 'project';
    }

    function skillCard(s, rankIdx) {
      const local = isLocalSkill(s);
      const installed = state.installed.has(s.id);
      const star = s.featured ? '<span class="mk-star" title="官方精选">★</span>' : '';
      const rankBadge = rankIdx ? '<span class="mk-rank ' + (rankIdx <= 3 ? 'r' + rankIdx : 'rN') + '" title="第 ' + rankIdx + ' 名">' + (rankIdx <= 3 ? ['🥇', '🥈', '🥉'][rankIdx - 1] : rankIdx) + '</span>' : '';
      const srcMap = { 'fhcode-builtin': '内置', user: '我的', project: '项目', clawhub: 'ClawHub', 'agent-foundry': 'Agent-Foundry' };
      const srcLabel = srcMap[s.source] || (s.source || '来源');
      const srcCls = local ? 'mk-badge-local' : 'mk-badge-eco';
      const icon = s.source === 'fhcode-builtin' ? '🟢' : s.source === 'user' ? '🧠' : s.source === 'project' ? '📁' : s.source === 'clawhub' ? '🧩' : '🛠';
      let btn;
      if (local) btn = '<button class="install ready" disabled>✅ 可直接使用</button>';
      else if (installed) btn = '<button class="install" disabled>✅ 已安装</button>';
      else btn = '<button class="install" data-id="' + encodeURIComponent(s.id) + '" data-name="' + encodeURIComponent(s.name) + '" data-source="' + escapeHtml(s.source) + '">安装</button>';
      return '<div class="tile mk-tile">'
        + '<div class="mk-head">' + rankBadge + '<span class="mk-icon">' + icon + '</span><span class="mk-badge ' + srcCls + '">' + escapeHtml(srcLabel) + '</span>' + star + '</div>'
        + '<div class="title" title="' + escapeHtml(s.name) + '">' + escapeHtml(s.name) + '</div>'
        + '<div class="desc" title="' + escapeHtml(s.description) + '">' + escapeHtml(s.description || '（无描述）') + '</div>'
        + '<div class="ops">' + btn + '</div>'
        + '</div>';
    }

    /** 市场渲染分发：分类模式走分组，榜单模式走排名扁平列表（M5 运营增强） */
    function renderMarket() {
      const rank = state.marketRank || 'category';
      if (rank === 'category') renderMarketGrid();
      else renderMarketRank(rank);
    }

    /** M5 榜单渲染：扁平列表 + 排名徽章 + 榜单标题，保留来源/搜索筛选与安装跳转 */
    function renderMarketRank(rank) {
      const grid = document.getElementById('marketGrid');
      if (!state.market.length) { renderEmpty(grid, t('empty.no_skills')); renderMarketSummary(); return; }
      const META = {
        hot: { title: '🔥 热门榜', sub: '综合官方精选与下载量，越靠前越值得一试' },
        downloads: { title: '⬇️ 下载榜', sub: '按累计下载量降序，生态热门技能优先' },
        featured: { title: '⭐ 官方精选榜', sub: '虹启智 Code 团队推荐的精品技能置顶' },
      };
      const m = META[rank] || { title: '榜单', sub: '' };
      let html = '<div class="rank-head"><span class="rank-title">' + m.title + '</span><span class="rank-sub">' + m.sub + '</span><span class="rank-count">共 ' + state.market.length + ' 个</span></div>';
      html += '<div class="grid market-grid">' + state.market.map((s, i) => skillCard(s, i + 1)).join('') + '</div>';
      grid.innerHTML = html;
      renderMarketSummary();
      grid.querySelectorAll('button.install[data-id]').forEach((b) => b.addEventListener('click', (e) => {
        e.stopPropagation();
        installSkill(b.getAttribute('data-id'), b.getAttribute('data-name'), b.getAttribute('data-source'));
      }));
    }

    function bindTplCards(grid) {
      grid.querySelectorAll('button.use').forEach((b) => b.addEventListener('click', (e) => {
        e.stopPropagation();
        const inp = document.getElementById('goalInput');
        if (inp) inp.value = decodeURIComponent(b.getAttribute('data-goal'));
        switchView('chat');
        if (inp) inp.focus();
        toast('已填入输入框，去发送吧');
      }));
      grid.querySelectorAll('button.del').forEach((b) => b.addEventListener('click', async (e) => {
        e.stopPropagation();
        try { await api('/api/templates/' + b.getAttribute('data-id'), 'DELETE'); await loadTemplates(); toast('已删除'); }
        catch (err) { toast('删除失败：' + err.message); }
      }));
    }

    function renderUserTpl(list) {
      const grid = document.getElementById('userTplGrid');
      if (!list.length) { renderEmpty(grid, t('empty.no_templates')); return; }
      grid.innerHTML = list.map((t) => tplCard(t, true)).join('');
      bindTplCards(grid);
    }

    function renderBuiltin(list) {
      const grid = document.getElementById('builtinGrid');
      if (!list.length) { renderEmpty(grid, t('empty.no_builtin_templates')); return; }
      grid.innerHTML = list.map((t) => tplCard(t, false)).join('');
      bindTplCards(grid);
    }

    function tplCard(t, deletable) {
      return '<div class="tile" data-goal="' + encodeURIComponent(t.goal) + '"><div class="icon">' + (t.icon || '📄') + '</div><div class="title">' + escapeHtml(t.title) + '</div><div class="desc">' + escapeHtml(t.category || '') + ' · ' + escapeHtml(t.goal).slice(0, 40) + '…</div><div class="ops"><button class="use" data-goal="' + encodeURIComponent(t.goal) + '">填入输入框</button>' + (deletable ? '<button class="ghost del" data-id="' + t.id + '">删除</button>' : '') + '</div></div>';
    }

    function renderBuiltinAutomations(list) {
      const grid = document.getElementById('builtinAutoGrid');
      if (!grid) return;
      if (!list.length) { renderEmpty(grid, '暂无预置指令'); return; }
      grid.innerHTML = list.map((a) => {
        const icon = a.icon || '⚡';
        const category = a.category || '常用';
        const goalPreview = (a.goal || '').slice(0, 50) + ((a.goal || '').length > 50 ? '…' : '');
        return '<div class="tile builtin-tile" data-id="' + escapeHtml(a.id) + '">'
          + '<div class="icon">' + icon + '</div>'
          + '<div class="title">' + escapeHtml(a.name) + '</div>'
          + '<div class="desc"><span style="color:var(--brand);font-weight:500;">' + escapeHtml(category) + '</span> · ' + escapeHtml(goalPreview) + '</div>'
          + '<div class="ops">'
          + '<button class="run builtin-run" data-id="' + escapeHtml(a.id) + '">▶ 运行</button>'
          + '<button class="ghost builtin-save" data-id="' + escapeHtml(a.id) + '" data-name="' + escapeHtml(a.name) + '" data-goal="' + encodeURIComponent(a.goal || '') + '">＋ 保存为我的</button>'
          + '</div></div>';
      }).join('');
      grid.querySelectorAll('button.builtin-run').forEach((b) => b.addEventListener('click', (e) => {
        e.stopPropagation();
        runAuto(b.getAttribute('data-id'));
      }));
      grid.querySelectorAll('button.builtin-save').forEach((b) => b.addEventListener('click', (e) => {
        e.stopPropagation();
        const name = b.getAttribute('data-name') || '';
        const goal = decodeURIComponent(b.getAttribute('data-goal') || '');
        saveBuiltinAsMine(name, goal);
      }));
    }

    async function saveBuiltinAsMine(name, goal) {
      try {
        await api('/api/automations', 'POST', { name, goal });
        await loadAutomations();
        toast('已保存到「我的指令」，可在那里编辑');
      } catch (e) { toast('保存失败：' + e.message); }
    }

    function renderAutoGrid(list) {
      const grid = document.getElementById('autoGrid');
      if (!list.length) { renderEmpty(grid, t('empty.no_automations')); return; }
      grid.innerHTML = list.map((a) => {
        const icon = a.icon || '⚡';
        const category = a.category ? ' · ' + escapeHtml(a.category) : '';
        return '<div class="tile" data-id="' + a.id + '">'
          + '<div class="icon">' + icon + '</div>'
          + '<div class="title">' + escapeHtml(a.name) + category + '</div>'
          + '<div class="desc">' + escapeHtml(a.goal).slice(0, 60) + (a.goal.length > 60 ? '…' : '') + '<br>已运行 ' + a.runCount + ' 次</div>'
          + '<div class="ops"><button class="run" data-id="' + a.id + '">▶ 运行</button><button class="ghost del" data-id="' + a.id + '">删除</button></div></div>';
      }).join('');
      grid.querySelectorAll('button.run').forEach((b) => b.addEventListener('click', (e) => { e.stopPropagation(); runAuto(b.getAttribute('data-id')); }));
      grid.querySelectorAll('button.del').forEach((b) => b.addEventListener('click', (e) => { e.stopPropagation(); delAuto(b.getAttribute('data-id')); }));
    }

    /* ========== 节点模板 & 自定义来源模板 ========== */
    function renderNodeTpl(list) {
      const grid = document.getElementById('nodeTplGrid');
      const title = document.getElementById('nodeTplTitle');
      if (!grid) return;
      if (!list.length) { if (title) title.style.display = 'none'; grid.innerHTML = ''; return; }
      if (title) title.style.display = '';
      grid.innerHTML = list.map((t) => tplCard(t, false)).join('');
      bindTplCards(grid);
    }
    function renderCustomTpl(list) {
      const grid = document.getElementById('customTplGrid');
      const title = document.getElementById('customTplTitle');
      if (!grid) return;
      if (!list.length) { if (title) title.style.display = 'none'; grid.innerHTML = ''; return; }
      if (title) title.style.display = '';
      grid.innerHTML = list.map((t) => tplCard(t, false)).join('');
      bindTplCards(grid);
    }

    /* ========== 节点管理渲染 ========== */
    function renderNodesGrid(list) {
      const grid = document.getElementById('nodesGrid');
      if (!grid) return;
      window._nodesCache = list;
      if (!list.length) { grid.innerHTML = '<div class="empty">还没有添加节点，点击上方「添加节点」连接外部服务</div>'; return; }
      grid.innerHTML = list.map((n) => {
        const statusColor = n.status === 'connected' ? 'var(--ok)' : n.status === 'error' ? 'var(--err)' : 'var(--muted)';
        const statusText = n.status === 'connected' ? '已连接' : n.status === 'error' ? '连接失败' : '未连接';
        const caps = (n.capabilities || []).map((c) => c === 'templates' ? '模板' : c === 'skills' ? '插件' : '办公').join('、');
        return '<div class="tile node-tile" data-id="' + n.id + '">'
          + '<div class="icon">' + (n.type === 'http' ? '🌐' : n.type === 'local' ? '📁' : '📦') + '</div>'
          + '<div class="title">' + escapeHtml(n.name) + ' <span style="font-size:11px;color:' + statusColor + ';">● ' + statusText + '</span></div>'
          + '<div class="desc">' + escapeHtml(n.url).slice(0, 50) + '…<br>能力：' + caps + (n.lastSyncAt ? '<br>上次同步：' + fmtTime(n.lastSyncAt) : '') + (n.lastError ? '<br style="color:var(--err);">错误：' + escapeHtml(n.lastError) : '') + '</div>'
          + '<div class="ops" style="flex-wrap:wrap;">'
          + '<button class="run node-sync" data-id="' + n.id + '">🔄 同步</button>'
          + '<button class="ghost node-test" data-id="' + n.id + '">测试</button>'
          + '<button class="ghost node-edit" data-id="' + n.id + '">编辑</button>'
          + '<button class="ghost del node-del" data-id="' + n.id + '">删除</button>'
          + '</div></div>';
      }).join('');
      grid.querySelectorAll('button.node-sync').forEach((b) => b.addEventListener('click', (e) => { e.stopPropagation(); syncNode(b.getAttribute('data-id')); }));
      grid.querySelectorAll('button.node-test').forEach((b) => b.addEventListener('click', (e) => { e.stopPropagation(); testNode(b.getAttribute('data-id')); }));
      grid.querySelectorAll('button.node-edit').forEach((b) => b.addEventListener('click', (e) => { e.stopPropagation(); editNode(b.getAttribute('data-id')); }));
      grid.querySelectorAll('button.node-del').forEach((b) => b.addEventListener('click', (e) => { e.stopPropagation(); if (confirm('确定删除此节点？')) deleteNode(b.getAttribute('data-id')); }));
    }

    /* ========== 自定义来源渲染 ========== */
    function renderSourcesGrid(list) {
      const grid = document.getElementById('sourcesGrid');
      if (!grid) return;
      window._sourcesCache = list;
      if (!list.length) { grid.innerHTML = '<div class="empty">还没有自定义来源，点击上方「自定义来源」添加远程数据源</div>'; return; }
      const typeMap = { templates: '模板', skills: '插件', office: '办公' };
      grid.innerHTML = list.map((s) => '<div class="tile" data-id="' + s.id + '">'
        + '<div class="icon">🔗</div>'
        + '<div class="title">' + escapeHtml(s.name) + ' <span style="font-size:11px;color:var(--brand);">' + (typeMap[s.type] || s.type) + '</span></div>'
        + '<div class="desc">' + escapeHtml(s.url).slice(0, 60) + '…<br>状态：' + (s.enabled ? '已启用' : '已禁用') + '</div>'
        + '<div class="ops">'
        + '<button class="ghost source-edit" data-id="' + s.id + '">编辑</button>'
        + '<button class="ghost del source-del" data-id="' + s.id + '">删除</button>'
        + '</div></div>').join('');
      grid.querySelectorAll('button.source-edit').forEach((b) => b.addEventListener('click', (e) => { e.stopPropagation(); editSource(b.getAttribute('data-id')); }));
      grid.querySelectorAll('button.source-del').forEach((b) => b.addEventListener('click', (e) => { e.stopPropagation(); if (confirm('确定删除此来源？')) deleteSource(b.getAttribute('data-id')); }));
    }

    function renderWorkspaceBar() {
      const el = document.getElementById('workspaceCwdBottom');
      if (el) el.textContent = state.workspaceDir || '（未设置）';
    }

    function openPermissions() {
      const p = state.permissions;
      document.querySelector('input[name="readScope"][value="' + p.readScope + '"]').checked = true;
      document.getElementById('permReadPath').value = p.readPath || '';
      document.getElementById('permRead').checked = p.allowRead;
      document.getElementById('permWrite').checked = p.allowWrite;
      document.getElementById('permShell').checked = p.allowShell;
      document.getElementById('permNetwork').checked = p.allowNetwork;
      document.getElementById('permBrowser').checked = p.allowBrowser;
      openModal('permModal');
    }

    function openAgentSelector() {
      const grid = document.getElementById('agentGrid');
      grid.innerHTML = Object.entries(AGENT_TYPES).map(([k, v]) =>
        '<div class="agent-card ' + (state.agentType === k ? 'selected' : '') + '" data-type="' + k + '"><div class="icon">' + v.icon + '</div><div class="title">' + v.label + '</div></div>'
      ).join('');
      grid.querySelectorAll('.agent-card').forEach((c) => c.addEventListener('click', () => {
        state.agentType = c.getAttribute('data-type');
        updateUserBar();
        closeModal('agentModal');
        toast('已切换：' + AGENT_TYPES[state.agentType].label);
      }));
      openModal('agentModal');
    }

    function fillInlineForm(id) {
      const m = state.models.find((x) => x.id === id);
      if (!m) return;
      document.getElementById('imName').value = m.name;
      document.getElementById('imType').value = m.type === 'anthropic-messages' ? 'anthropic-messages' : 'openai-compatible';
      document.getElementById('imBase').value = m.apiBase || '';
      document.getElementById('imKey').value = ''; // 密钥不回填（服务端加密存储，防泄露）
      document.getElementById('imKeyEnv').value = m.apiKeyEnv || '';
      document.getElementById('imReasoning').value = m.reasoning || '';
      document.getElementById('imMsg').textContent = '正在编辑：' + m.name + '（密钥已加密存储，留空保持不变）';
      document.getElementById('imMsg').classList.remove('err');
      document.getElementById('imSave').dataset.editing = id;
    }

    function resetInlineForm() {
      document.getElementById('imName').value = '';
      document.getElementById('imType').value = 'openai-compatible';
      document.getElementById('imBase').value = '';
      document.getElementById('imKey').value = '';
      document.getElementById('imKeyEnv').value = '';
      document.getElementById('imReasoning').value = '';
      document.getElementById('imMsg').textContent = '';
      document.getElementById('imMsg').classList.remove('err');
      document.getElementById('imSave').dataset.editing = '';
    }

    function renderModelListInline() {
      const list = document.getElementById('modelListInline');
      if (!state.models.length) {
        list.innerHTML =
          '<div class="mm-empty">' +
            '<div class="mm-empty-icon">🧠</div>' +
            '<div>还没有模型配置</div>' +
            '<div class="mm-empty-hint">在下方添加第一个模型，保存后即可在对话中使用</div>' +
          '</div>';
        return;
      }
      list.innerHTML = state.models.map((m) => {
        const url = (m.apiBase || '').trim() || '（未填写 API 地址）';
        const protoTag = m.type === 'anthropic-messages' ? '<span class="mm-proto-tag">Anthropic</span>' : '<span class="mm-proto-tag mm-proto-oa">OpenAI</span>';
        const meta = (m.reasoning ? '已配置推理 · ' : '') + (m.apiKeyEnv ? '凭据引用 ' + escapeHtml(m.apiKeyEnv) : '');
        const tag = m.default ? '<span class="mm-default-tag">默认</span>' : '';
        const defaultBtn = m.default ? '' : '<button class="mm-act mm-act-primary" data-act="default">设为默认</button>';
        return (
          '<div class="mm-card" data-id="' + escapeHtml(m.id) + '">' +
            '<div class="mm-card-head">' +
              '<span class="mm-card-name">' + escapeHtml(m.name) + '</span>' +
              tag + protoTag +
            '</div>' +
            '<div class="mm-card-url">' + escapeHtml(url) + '</div>' +
            '<div class="mm-card-meta">' + meta + '</div>' +
            '<div class="mm-card-actions">' +
              defaultBtn +
              '<button class="mm-act" data-act="edit">编辑</button>' +
              '<button class="mm-act mm-act-danger" data-act="del">删除</button>' +
            '</div>' +
          '</div>'
        );
      }).join('');
      list.querySelectorAll('.mm-card').forEach((el) => {
        const id = el.getAttribute('data-id');
        el.querySelectorAll('button').forEach((b) => {
          b.addEventListener('click', (e) => {
            e.stopPropagation();
            const act = b.getAttribute('data-act');
            if (act === 'default') setDefaultModel(id);
            else if (act === 'edit') fillInlineForm(id);
            else if (act === 'del') deleteModel(id);
          });
        });
      });
    }

    function toggleModelManage() {
      const box = document.getElementById('modelManage');
      const open = box.style.display === 'none' || !box.style.display;
      box.style.display = open ? '' : 'none';
      if (open) { renderModelListInline(); resetInlineForm(); }
    }

    function openSettings() {
      // 打开设置时同步会话开关状态，避免界面显示与真实配置不一致
      document.querySelectorAll('.session-toggle').forEach((el) => {
        const key = el.dataset.key;
        if (key && key in state.sessionConfig) el.checked = !!state.sessionConfig[key];
      });
      openModal('settingsModal');
    }

    function persistSessionConfig() {
      localStorage.setItem('fhcode.sessionConfig', JSON.stringify(state.sessionConfig));
    }

    function editModel(id) {
      const m = state.models.find((x) => x.id === id);
      if (!m) return;
      document.getElementById('modelName').value = m.name;
      document.getElementById('modelApiBase').value = m.apiBase || '';
      document.getElementById('modelApiKey').value = ''; // 密钥不回填（服务端加密存储，防泄露）
      document.getElementById('modelReasoning').value = m.reasoning || '';
      document.getElementById('modelFormMsg').textContent = '正在编辑：' + m.name + '（密钥已加密存储，留空保持不变）';
      document.getElementById('modelFormMsg').classList.remove('err');
      document.getElementById('modelSaveBtn').dataset.editing = id;
    }

    function resetModelForm() {
      document.getElementById('modelName').value = '';
      document.getElementById('modelApiBase').value = '';
      document.getElementById('modelApiKey').value = '';
      document.getElementById('modelReasoning').value = '';
      document.getElementById('modelFormMsg').textContent = '';
      document.getElementById('modelFormMsg').classList.remove('err');
      document.getElementById('modelSaveBtn').dataset.editing = '';
    }

    function renderModelList() {
      const list = document.getElementById('modelList');
      if (!state.models.length) {
        renderEmpty(list, t('empty.no_models'));
        return;
      }
      list.innerHTML = state.models.map((m) => (
        '<div class="model-item" data-id="' + escapeHtml(m.id) + '">' +
          '<div><div class="mi-name">' + escapeHtml(m.name) + '</div>' +
          '<div class="mi-base">' + escapeHtml(m.apiBase || '（未填写 API 地址）') + (m.reasoning ? ' · 已配推理内容' : '') + '</div></div>' +
          (m.default ? '<span class="mi-default">默认</span>' : '') +
          '<div class="mi-actions">' +
            (m.default ? '' : '<button data-act="default">设为默认</button>') +
            '<button data-act="edit">编辑</button>' +
            '<button class="danger" data-act="del">删除</button>' +
          '</div>' +
        '</div>'
      )).join('');
      list.querySelectorAll('.model-item').forEach((el) => {
        const id = el.getAttribute('data-id');
        el.querySelectorAll('button').forEach((b) => {
          b.addEventListener('click', (e) => {
            e.stopPropagation();
            const act = b.getAttribute('data-act');
            if (act === 'default') setDefaultModel(id);
            else if (act === 'edit') editModel(id);
            else if (act === 'del') deleteModel(id);
          });
        });
      });
    }

    function openModels() {
      renderModelList();
      resetModelForm();
      openModal('modelModal');
    }

    function renderModelSelect() {
      const sel = document.getElementById('modelSelect');
      const opts = ['<option value="">默认（系统路由）</option>'];
      state.models.forEach((m) => {
        opts.push('<option value="' + escapeHtml(m.id) + '">' + escapeHtml(m.name) + (m.default ? ' ★' : '') + '</option>');
      });
      sel.innerHTML = opts.join('');
      sel.value = state.modelId || '';
    }

    function toggleDirectMode() {
      state.directMode = !state.directMode;
      document.getElementById('directModePill').style.display = state.directMode ? 'inline-flex' : 'none';
      const computerTab = document.getElementById('computerTab');
      if (computerTab) {
        computerTab.style.display = state.directMode ? '' : 'none';
        if (state.directMode) {
          // 切换到电脑操作标签页
          document.querySelectorAll('.right-tab').forEach(t => t.classList.remove('active'));
          computerTab.classList.add('active');
          document.querySelectorAll('.preview-panel').forEach(p => p.classList.remove('active'));
          document.getElementById('computerPanel')?.classList.add('active');
        }
      }
      toast(state.directMode ? '已开启「电脑操作」模式，可以用语言控制电脑' : '已关闭「电脑操作」模式');
    }

    function previewImage(path) {
      document.getElementById('previewTitle').textContent = '图片: ' + path;
      const box = document.getElementById('previewContent');
      const img = document.createElement('img');
      img.src = 'file://' + path;
      img.style.maxWidth = '100%';
      img.style.borderRadius = '8px';
      img.addEventListener('error', () => {
        box.innerHTML = '<div class="muted">无法直接显示本地图片，请用系统相册打开</div>';
      });
      box.innerHTML = '';
      box.appendChild(img);
      switchRightTab('preview');
    }

    async function previewFile(path) {
      try {
        const d = await api('/api/files/read', 'POST', { path });
        showPreview('文件: ' + path, d.content, 'file');
        switchRightTab('preview');
      } catch (e) { toast('预览失败：' + e.message); }
    }

    function bindArtifacts(container) {
      container.querySelectorAll('.artifact').forEach((el) => {
        el.addEventListener('click', () => {
          const kind = el.getAttribute('data-kind');
          const path = el.getAttribute('data-path');
          if (kind === 'url') openBrowser(path);
          else previewFile(path);
        });
      });
      container.querySelectorAll('.file-chip').forEach((el) => {
        el.addEventListener('click', () => {
          const path = el.getAttribute('data-path');
          const mime = el.getAttribute('data-type') || '';
          if (mime.startsWith('image/')) previewImage(path);
          else previewFile(path);
        });
      });
    }

    function renderStagedFiles() {
      const box = document.getElementById('stagedArea');
      if (!box) return;
      if (!state.stagedFiles.length) {
        box.classList.remove('show');
        box.innerHTML = '';
        return;
      }
      box.classList.add('show');
      box.innerHTML = state.stagedFiles.map((f) => {
        const isImg = (f.mime || '').startsWith('image/');
        const icon = isImg ? '🖼' : '📎';
        return (
          '<div class="staged-chip" data-id="' + escapeHtml(f.id) + '">' +
            '<span>' + icon + '</span>' +
            '<span class="staged-name">' + escapeHtml(f.name) + '</span>' +
            '<span class="staged-size">' + formatSize(f.size) + '</span>' +
            '<button class="staged-remove" data-act="remove" title="移除">×</button>' +
          '</div>'
        );
      }).join('') + '<span class="staged-hint">💡 点发送时一起上传</span>';
      box.querySelectorAll('.staged-remove').forEach((b) => {
        b.addEventListener('click', (e) => {
          e.stopPropagation();
          const chip = b.closest('.staged-chip');
          if (chip) removeStagedFile(chip.getAttribute('data-id'));
        });
      });
    }

    function showPreview(title, content, mode) {
      document.getElementById('previewTitle').textContent = title;
      const box = document.getElementById('previewContent');
      const isCode = mode === 'code' || mode === 'file';
      // 从标题提取文件路径（标题格式："文件: /path/to/file"）
      const filePath = title.startsWith('文件: ') ? title.slice(4).trim() : '';
      if (isCode) {
        box.innerHTML =
          '<div style="display:flex;gap:6px;margin-bottom:8px;flex-wrap:wrap;align-items:center;">' +
            '<button class="ghost-btn" id="previewEditBtn" style="font-size:11px;padding:3px 10px;">✏️ 编辑</button>' +
            '<button class="ghost-btn" id="previewStageBtn" style="font-size:11px;padding:3px 10px;display:none;background:#2d5a3d;color:#fff;">📝 暂存变更</button>' +
            '<button class="ghost-btn" id="previewCancelBtn" style="font-size:11px;padding:3px 10px;display:none;">取消</button>' +
            '<span class="muted" id="previewEditHint" style="font-size:11px;"></span>' +
            '<span class="muted" id="monacoStatus" style="font-size:10px;margin-left:auto;"></span>' +
          '</div>' +
          // P0-1: Monaco 编辑器容器（VSCode 同款内核，语法高亮+智能补全）
          '<div id="monacoContainer" style="width:100%;height:500px;border:1px solid var(--border);border-radius:6px;overflow:hidden;"></div>';
        const editBtn = document.getElementById('previewEditBtn');
        const stageBtn = document.getElementById('previewStageBtn');
        const cancelBtn = document.getElementById('previewCancelBtn');
        const hint = document.getElementById('previewEditHint');
        const monacoStatus = document.getElementById('monacoStatus');
        let monacoEditor = null;
        let originalContent = content;
        let isEditing = false;

        // 初始化 Monaco 只读视图（语法高亮）
        async function initMonacoReadOnly() {
          if (typeof FHMonaco === 'undefined') {
            monacoStatus.textContent = 'Monaco 未加载';
            return;
          }
          try {
            monacoStatus.textContent = '加载编辑器…';
            monacoEditor = await FHMonaco.createEditor('monacoContainer', content, filePath || 'untitled', {
              readOnly: true,
              domReadOnly: true,
              minimap: { enabled: content.length > 500 },
            });
            monacoStatus.textContent = '';
          } catch (e) {
            monacoStatus.textContent = '编辑器加载失败: ' + e.message;
          }
        }

        // 切换到编辑模式
        async function enterEditMode() {
          registerMonacoCompletions();
          if (!monacoEditor) {
            // 如果只读模式还没初始化，先创建可编辑实例
            monacoEditor = await FHMonaco.createEditor('monacoContainer', originalContent, filePath || 'untitled', {
              readOnly: false,
              minimap: { enabled: true },
            });
          } else {
            monacoEditor.updateOptions({ readOnly: false, domReadOnly: false });
          }
          isEditing = true;
          editBtn.style.display = 'none';
          stageBtn.style.display = 'inline-block';
          cancelBtn.style.display = 'inline-block';
          hint.textContent = filePath ? '编辑后点「暂存变更」· Tab 接受内联补全 · Ctrl+Space 选择补全' : '（未关联文件路径）';
          monacoStatus.textContent = '编辑模式';
          // 聚焦到编辑器末尾
          monacoEditor.focus();
          const model = monacoEditor.getModel();
          const lastLine = model.getLineCount();
          monacoEditor.setPosition({ lineNumber: lastLine, column: model.getLineMaxColumn(lastLine) });
        }

        // 退出编辑模式（取消）
        function exitEditMode() {
          if (monacoEditor) {
            monacoEditor.setValue(originalContent);
            monacoEditor.updateOptions({ readOnly: true, domReadOnly: true });
          }
          isEditing = false;
          editBtn.style.display = 'inline-block';
          stageBtn.style.display = 'none';
          cancelBtn.style.display = 'none';
          hint.textContent = '';
          monacoStatus.textContent = '';
        }

        editBtn.addEventListener('click', enterEditMode);
        cancelBtn.addEventListener('click', exitEditMode);
        stageBtn.addEventListener('click', async () => {
          if (!monacoEditor) return;
          const newContent = monacoEditor.getValue();
          if (newContent === originalContent) { toast('内容未变化'); return; }
          const stagePath = filePath || prompt('请输入文件路径（用于暂存变更）：');
          if (!stagePath) return;
          try {
            await api('/api/changes/stage', 'POST', { path: stagePath, content: newContent });
            toast('✅ 已暂存到变更面板');
            originalContent = newContent;
            exitEditMode();
            switchRightTab('changes');
          } catch (e) { toast('暂存失败：' + e.message); }
        });

        // 启动只读视图
        initMonacoReadOnly();
      } else {
        box.innerHTML = '<div style="white-space:pre-wrap;word-break:break-word;">' + content + '</div>';
      }
    }

    /* ========== P0-1: Monaco 补全 Provider 注册（内联 ghost text + 补全弹窗） ========== */
    let _monacoCompletionsRegistered = false;

    // P6-1: 补全接受后自动 lint——调 /api/lint 校验插入代码，异常追加 fhcode-lint 波浪线 + 提示
    let _lintFeedbackShown = false;
    async function lintAfterAccept(inserted) {
      if (!inserted || !inserted.trim()) return;
      try {
        const d = await api('/api/lint', 'POST', { code: inserted, language: '' });
        if (!d || !d.ok) return;
        if (d.clean) {
          _lintFeedbackShown = false;
          return;
        }
        if (typeof FHMonaco !== 'undefined' && FHMonaco.showLintFeedback) {
          FHMonaco.showLintFeedback(d.errors || []);
        }
        const errCount = (d.errors || []).filter((x) => x.severity === 1).length;
        if (errCount > 0 && !_lintFeedbackShown) {
          _lintFeedbackShown = true;
          const bar = document.getElementById('statusMessage');
          if (bar) bar.textContent = '⚠️ 补全已接受，但校验发现 ' + errCount + ' 个语法错误（已标注）';
          setTimeout(() => { if (bar && bar.textContent.includes('校验发现')) bar.textContent = ''; }, 6000);
        }
      } catch (e) {
        /* lint 反馈失败静默 */
      }
    }

    function registerMonacoCompletions() {
      if (_monacoCompletionsRegistered || typeof FHMonaco === 'undefined') return;
      _monacoCompletionsRegistered = true;

      // 内联补全（ghost text，Tab 接受）—— Monaco 原生支持，无需手动叠加
      FHMonaco.registerInlineCompletions(async function ({ filePath, content, offset, token }) {
        try {
          const d = await api('/api/completion', 'POST', {
            filePath: filePath,
            fileContent: content,
            cursorOffset: offset,
            mode: 'quick',
          });
          const suggs = Array.isArray(d.suggestions) ? d.suggestions : [];
          if (suggs.length > 0 && suggs[0].text) {
            return { text: suggs[0].text };
          }
          return null;
        } catch (e) {
          return null;
        }
      }, {
        getActiveEditor: function () { return (typeof FHMonaco !== 'undefined') ? FHMonaco.getActiveEditor() : null; },
        // P6-1: 补全被接受后自动 lint 反馈
        onAccept: function (inserted) { lintAfterAccept(inserted); },
      });

      // 补全项弹窗（Ctrl+Space 触发，↑↓选择，Enter接受）—— Monaco 原生支持
      FHMonaco.registerCompletionItems(async function ({ filePath, content, offset, prefix, token }) {
        try {
          const d = await api('/api/completion', 'POST', {
            filePath: filePath,
            fileContent: content,
            cursorOffset: offset,
            mode: 'full',
          });
          const suggs = Array.isArray(d.suggestions) ? d.suggestions : [];
          return suggs.map((s) => ({
            label: (s.text || '').slice(0, 50) + ((s.text || '').length > 50 ? '…' : ''),
            kind: s.kind === 'function' ? 'Function' : s.kind === 'import' ? 'Module' : s.kind === 'block' ? 'Snippet' : 'Text',
            insertText: s.text || '',
            detail: (s.kind || 'text') + (s.confidence ? ' · ' + Math.round(s.confidence * 100) + '%' : ''),
          }));
        } catch (e) {
          return [];
        }
      });

      // P4-2: 语义诊断波浪线（编辑防抖调 /api/lsp/diagnostics，setModelMarkers 标注）
      FHMonaco.registerDiagnostics(async function ({ filePath }) {
        try {
          const rel = String(filePath).replace(/^\/+/, '');
          if (!rel || rel === 'untitled') return { diagnostics: [] };
          const q = 'cwd=' + encodeURIComponent('') + '&file=' + encodeURIComponent(rel);
          const d = await api('/api/lsp/diagnostics?' + q, 'GET');
          return Array.isArray(d.diagnostics) ? { diagnostics: d.diagnostics } : { diagnostics: [] };
        } catch (e) {
          return { diagnostics: [] };
        }
      }, function () { return (typeof monacoEditor !== 'undefined') ? monacoEditor : null; });
    }

    function switchRightTab(name) {
      state.rightTab = name;
      document.querySelectorAll('.right-tab').forEach((t) => t.classList.toggle('active', t.getAttribute('data-tab') === name));
      document.getElementById('detailPanel').classList.toggle('active', name === 'detail');
      document.getElementById('previewPanel').classList.toggle('active', name === 'preview');
      document.getElementById('computerPanel')?.classList.toggle('active', name === 'computer');
      document.getElementById('changesPanel')?.classList.toggle('active', name === 'changes');
      document.getElementById('designPanel')?.classList.toggle('active', name === 'design');
      document.getElementById('gitPanel')?.classList.toggle('active', name === 'git');
      document.getElementById('teamPanel')?.classList.toggle('active', name === 'team');
      document.getElementById('capabilitiesPanel')?.classList.toggle('active', name === 'capabilities');
      document.getElementById('routinesPanel')?.classList.toggle('active', name === 'routines');
      // v8.8.0：切到「定时任务」时按需加载列表（避免首屏无谓请求）
      if (name === 'routines') {
        window.dispatchEvent(new CustomEvent('fhcode:tab-shown', { detail: 'routines' }));
      }
      if (name === 'changes') {
        bindChangesButtonsOnce();
        loadChanges();
      }
      if (name === 'design') {
        bindDesignButtonsOnce();
      }
      if (name === 'git') {
        bindGitButtonsOnce();
        loadGitStatus();
      }
      if (name === 'team') {
        bindTeamButtonsOnce();
        loadTeamData();
      }
      if (name === 'capabilities') {
        bindCapabilitiesOnce();
        loadCapabilitiesPlugins();
      }
    }

    // 变更面板顶部按钮只绑定一次
    let _changesButtonsBound = false;
    let _conflictFiles = []; // 冲突文件路径列表
    function bindChangesButtonsOnce() {
      if (_changesButtonsBound) return;
      _changesButtonsBound = true;
      document.getElementById('changesRefreshBtn')?.addEventListener('click', () => { _conflictFiles = []; loadChanges(); });
      document.getElementById('changesCommitBtn')?.addEventListener('click', async () => {
        try {
          const d = await api('/api/changes/commit', 'POST');
          toast(d.success ? '✅ 已提交所有变更' : '⚠️ 部分提交失败：' + (d.error || ''));
          _conflictFiles = [];
          loadChanges();
        } catch (e) { toast('提交失败：' + e.message); }
      });
      document.getElementById('changesDiscardBtn')?.addEventListener('click', async () => {
        if (!confirm('确定丢弃所有暂存变更？')) return;
        try {
          await api('/api/changes/discard', 'POST');
          toast('已丢弃所有变更');
          _conflictFiles = [];
          loadChanges();
        } catch (e) { toast('丢弃失败：' + e.message); }
      });
      // P3: 检测冲突
      document.getElementById('changesDetectBtn')?.addEventListener('click', async () => {
        try {
          const d = await api('/api/changes/detect-conflicts', 'POST');
          _conflictFiles = Array.isArray(d.conflicts) ? d.conflicts.map(c => c.path || c) : [];
          if (_conflictFiles.length > 0) {
            toast('⚠️ 检测到 ' + _conflictFiles.length + ' 个文件冲突（已高亮）');
          } else {
            toast('✅ 无文件冲突');
          }
          loadChanges(); // 重新渲染以高亮冲突文件
        } catch (e) { toast('冲突检测失败：' + e.message); }
      });
    }

    /* ========== P3: 多文件变更面板 ========== */
    let _autoConflictChecked = false; // P1-2: 每次会话仅自动检测一次
    async function loadChanges() {
      try {
        const d = await api('/api/changes', 'GET');
        renderChanges(d);
        // P1-2 增强：加载后自动检测一次冲突（无需手动点击）
        if (!_autoConflictChecked && Array.isArray(d.changes) && d.changes.length > 0) {
          _autoConflictChecked = true;
          try {
            const dc = await api('/api/changes/detect-conflicts', 'POST');
            _conflictFiles = Array.isArray(dc.conflicts) ? dc.conflicts.map(c => c.path || c) : [];
            if (_conflictFiles.length > 0) renderChanges(d);
          } catch { /* 自动检测失败不阻塞 */ }
        }
      } catch (e) {
        document.getElementById('changesList').innerHTML = '<div class="muted" style="text-align:center;padding:20px;">加载失败：' + escapeHtml(e.message) + '</div>';
      }
    }

    // P6-3: 多文件 diff 视图状态——每文件显示模式（inline/side）+ 折叠集合
    const _diffModes = {};
    const _collapsedPaths = new Set();

    function renderChanges(data) {
      const changes = Array.isArray(data.changes) ? data.changes : [];
      const count = changes.length;
      document.getElementById('changesCount').textContent = count;
      // P1-2 增强：冲突计数 badge
      const conflictBadge = document.getElementById('changesConflictCount');
      if (conflictBadge) {
        const n = _conflictFiles.filter(cf => changes.some(c => c.path === cf || c.path.endsWith(cf) || cf.endsWith(c.path))).length;
        conflictBadge.style.display = n > 0 ? 'inline' : 'none';
        conflictBadge.textContent = n + ' 冲突';
      }
      const list = document.getElementById('changesList');
      if (!count) {
        list.innerHTML = '<div class="muted" style="text-align:center;padding:30px;font-size:12px;">暂无暂存变更<br/><span style="font-size:11px;">AI 生成的文件修改会先暂存在这里，审批后才写入磁盘</span></div>';
        return;
      }
      list.innerHTML = changes.map((c, idx) => {
        const typeLabel = c.type === 'create' ? '🆕 新增' : c.type === 'delete' ? '🗑 删除' : '✏️ 修改';
        const typeColor = c.type === 'create' ? '#2d8a4e' : c.type === 'delete' ? '#c0392b' : '#d4a017';
        const isConflict = _conflictFiles.some(cf => c.path === cf || c.path.endsWith(cf) || cf.endsWith(c.path));
        const conflictBorder = isConflict ? 'border:2px solid #c0392b;' : 'border:1px solid var(--border);';
        const conflictBadge = isConflict ? '<span style="color:#c0392b;font-weight:700;margin-left:6px;">⚠️ 冲突</span>' : '';
        const hunks = Array.isArray(c.hunks) ? c.hunks : [];
        let hunksHtml = '';
        if (hunks.length) {
          const mode = _diffModes[c.path] || 'inline';
          if (mode === 'side') {
            // P6-3: 并排 diff 视图（左=原文件，右=新文件，行级对齐）
            hunksHtml = '<div style="margin-top:6px;">' + hunks.map((h) => {
              const rows = (h.lines || []).map((l) => {
                const left = (l.type === 'del' || l.type === 'ctx')
                  ? '<div class="' + (l.type === 'del' ? 'diff-del' : 'diff-ctx') + '">' + escapeHtml(l.content) + '</div>'
                  : '<div class="diff-ctx" style="color:transparent;">·</div>';
                const right = (l.type === 'add' || l.type === 'ctx')
                  ? '<div class="' + (l.type === 'add' ? 'diff-add' : 'diff-ctx') + '">' + escapeHtml(l.content) + '</div>'
                  : '<div class="diff-ctx" style="color:transparent;">·</div>';
                return '<div style="display:grid;grid-template-columns:1fr 1fr;border-bottom:1px solid var(--line, #222);">' + left + right + '</div>';
              }).join('');
              return '<div style="border:1px solid var(--border);border-radius:4px;overflow:hidden;margin-bottom:6px;">'
                + '<div style="display:flex;justify-content:space-between;align-items:center;padding:2px 6px;background:var(--bg);font-size:11px;">'
                + '<span class="muted">@@ ' + escapeHtml(String(h.header || '')) + '</span>'
                + '<span class="muted" style="font-size:10px;">← 原文件 | 新文件 →</span></div>'
                + rows + '</div>';
            }).join('') + '</div>';
          } else {
            hunksHtml = '<div style="margin-top:6px;">' + hunks.map((h, hi) => {
              const lines = (h.lines || []).map(l => {
                const cls = l.type === 'add' ? 'diff-add' : l.type === 'del' ? 'diff-del' : 'diff-ctx';
                return '<div class="' + cls + '">' + escapeHtml(l.content) + '</div>';
              }).join('');
              return '<div class="diff-hunk" style="margin-bottom:6px;border:1px solid var(--border);border-radius:4px;overflow:hidden;">'
                + '<div style="display:flex;justify-content:space-between;align-items:center;padding:3px 6px;background:var(--bg);font-size:11px;">'
                + '<span class="muted">@@ ' + escapeHtml(String(h.header || '')) + '</span>'
                + '<span style="display:flex;gap:4px;">'
                + '<button class="ghost-btn" style="font-size:10px;padding:1px 6px;" data-act="accept-hunk" data-idx="' + idx + '" data-hunk="' + hi + '">✓</button>'
                + '<button class="ghost-btn" style="font-size:10px;padding:1px 6px;" data-act="reject-hunk" data-idx="' + idx + '" data-hunk="' + hi + '">✕</button>'
                + '</span></div>'
                + '<div style="font-family:monospace;font-size:11px;line-height:1.5;">' + lines + '</div></div>';
            }).join('') + '</div>';
          }
        }
        const collapsed = _collapsedPaths.has(c.path);
        return '<div class="change-item" style="padding:8px;margin-bottom:8px;' + conflictBorder + 'border-radius:6px;background:var(--card);">'
          + '<div style="display:flex;justify-content:space-between;align-items:center;gap:6px;">'
          + '<div style="flex:1;min-width:0;cursor:pointer;" data-act="toggle-collapse" data-idx="' + idx + '" title="点击折叠/展开">'
          + '<div style="font-size:12px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">' + (collapsed ? '▸ ' : '▾ ') + escapeHtml(c.path) + conflictBadge + '</div>'
          + '<div style="font-size:11px;margin-top:2px;"><span style="color:' + typeColor + ';">' + typeLabel + '</span>'
          + (c.additions != null ? ' · <span style="color:#2d8a4e;">+' + c.additions + '</span>' : '')
          + (c.deletions != null ? ' · <span style="color:#c0392b;">-' + c.deletions + '</span>' : '')
          + ' · <span class="muted">' + escapeHtml(c.status || 'pending') + '</span></div>'
          + '</div>'
          + '<div style="display:flex;gap:4px;flex-shrink:0;">'
          + (hunks.length ? '<button class="ghost-btn" style="font-size:11px;padding:3px 8px;" data-act="toggle-mode" data-idx="' + idx + '">' + ((_diffModes[c.path] || 'inline') === 'side' ? '内联' : '并排') + '</button>' : '')
          + '<button class="ghost-btn" style="font-size:11px;padding:3px 8px;background:#2d5a3d;color:#fff;" data-act="accept" data-idx="' + idx + '">接受</button>'
          + '<button class="ghost-btn" style="font-size:11px;padding:3px 8px;" data-act="reject" data-idx="' + idx + '">拒绝</button>'
          + '</div></div>'
          + (collapsed ? '' : hunksHtml)
          + '</div>';
      }).join('');
      // 绑定事件
      list.querySelectorAll('[data-act]').forEach(btn => {
        btn.addEventListener('click', async () => {
          const act = btn.getAttribute('data-act');
          const idx = parseInt(btn.getAttribute('data-idx'));
          const change = changes[idx];
          if (!change) return;
          try {
            if (act === 'accept') {
              await api('/api/changes/accept', 'POST', { path: change.path });
              toast('已接受：' + change.path);
            } else if (act === 'reject') {
              await api('/api/changes/reject', 'POST', { path: change.path });
              toast('已拒绝：' + change.path);
            } else if (act === 'accept-hunk') {
              const hi = parseInt(btn.getAttribute('data-hunk'));
              await api('/api/changes/hunk/accept', 'POST', { path: change.path, hunkIndex: hi });
              toast('已接受 Hunk');
            } else if (act === 'reject-hunk') {
              const hi = parseInt(btn.getAttribute('data-hunk'));
              await api('/api/changes/hunk/reject', 'POST', { path: change.path, hunkIndex: hi });
              toast('已拒绝 Hunk');
            } else if (act === 'toggle-mode') {
              _diffModes[change.path] = (_diffModes[change.path] || 'inline') === 'side' ? 'inline' : 'side';
            } else if (act === 'toggle-collapse') {
              if (_collapsedPaths.has(change.path)) _collapsedPaths.delete(change.path);
              else _collapsedPaths.add(change.path);
            }
            loadChanges();
          } catch (e) { toast('操作失败：' + e.message); }
        });
      });
    }

    async function showArtifacts(dir) {
      try {
        const d = await api('/api/workspace/list?path=' + encodeURIComponent(dir));
        const files = (d.entries || []).filter((e) => e.type !== 'dir');
        const box = document.getElementById('taskDetail');
        const listHtml = files.length
          ? files.map((f) => '<div class="artifact-file" data-path="' + escapeHtml(f.path) + '">📄 ' + escapeHtml(f.name) + '</div>').join('')
          : '<div class="muted">该目录暂无文件产物。</div>';
        const hint = '<div class="muted" style="margin-bottom:8px;">产物文件（来自：' + escapeHtml(dir) + '），点击在右侧预览：</div>';
        const cur = box.innerHTML;
        box.innerHTML = cur + '<hr style="border:none;border-top:1px solid var(--line);margin:10px 0;">' + hint + '<div class="artifact-list">' + listHtml + '</div>';
        box.querySelectorAll('.artifact-file').forEach((el) => el.addEventListener('click', () => {
          previewFile(el.getAttribute('data-path'));
          toast('已打开：' + el.getAttribute('data-path'));
        }));
        switchRightTab('detail');
      } catch (e) { toast('读取产物失败：' + e.message); }
    }

    function renderStepHtml(step) {
      const d = step.data || {};
      if (step.type === 'model.response') {
        const content = (d.content || '').toString();
        const toolCalls = Array.isArray(d.toolCalls) ? d.toolCalls : [];
        let inner = '<div class="reasoning-head">🧠 模型推理 · ' + escapeHtml(d.model || '') + '</div>';
        if (content) inner += '<div style="white-space:pre-wrap;word-break:break-word;">' + renderMarkdown(content) + '</div>';
        if (toolCalls.length) inner += '<div class="muted" style="margin-top:6px;">↳ 计划调用工具：' + toolCalls.map((t) => '<code>' + escapeHtml(t) + '</code>').join('、') + '</div>';
        return '<div class="step reasoning">' + inner + '</div>';
      } else if (step.type === 'tool.call') {
        const argsHtml = formatToolArgs(d.args);
        return '<div class="step toolcall"><div class="tc-name">🔧 调用 ' + escapeHtml(d.name || '') + '</div>' + argsHtml + '</div>';
      } else if (step.type === 'tool.result') {
        const ok = !!d.ok;
        const out = (d.output || '').toString();
        return '<div class="step result ' + (ok ? 'ok' : 'fail') + '"><div class="res-head">' + (ok ? '✅' : '❌') + ' ' + escapeHtml(d.name || '') + ' ' + (ok ? '成功' : '失败') + '</div>' + (out.trim() ? '<div class="res-out">' + escapeHtml(out).slice(0, 500) + '</div>' : '') + '</div>';
      } else if (step.type === 'self-heal') {
        // 区分「普通反思重试」与「连续失败换路线继续」
        if (d.strategy === 'bypass-and-continue') {
          return '<div class="step note">🔄 连续失败已自动换路线：放弃当前方案，正在尝试<b>其他方式继续任务</b>（第 ' + (d.iteration != null ? d.iteration : '?') + ' 轮）</div>';
        }
        return '<div class="step note">🩹 进入自愈：检测到 <b>' + escapeHtml(d.category || '') + '</b> 类错误，已注入反思重试（第 ' + (d.iteration != null ? d.iteration : '?') + ' 轮）</div>';
      } else if (step.type === 'context.compact') {
        return '<div class="step note">📦 上下文压缩：从 ' + (d.originalLength != null ? d.originalLength : '?') + ' 条压缩至 ' + (d.compressedLength != null ? d.compressedLength : '?') + ' 条，保留首条目标与近期对话</div>';
      }
      return '';
    }

    // 消息操作按钮（复制、创建文档）
    function renderMsgActions() {
      return '<div class="msg-actions">'
        + '<button class="msg-action-btn" data-action="copy" title="复制整条消息">📋 复制</button>'
        + '<button class="msg-action-btn" data-action="create-doc" title="创建文档">📄 建文档</button>'
        + '</div>';
    }

    function renderTaskThread(task) {
      const box = document.getElementById('messages');
      const nearBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 80;
      renderTaskHeader(task);
      if (!task) {
        box.innerHTML = '<div class="msg sys">从左侧「任务列表」选择历史任务查看对话，或在下方输入指令发起新任务。刷新页面会自动清空当前对话视图，历史对话已保存在任务列表中。</div>';
        return;
      }
      const finalAnswer = (task.result && task.result.finalAnswer || '').trim();
      let html = '';
      const conv = Array.isArray(task.conversation) ? task.conversation : [];
      const steps = Array.isArray(task.steps) ? task.steps : [];

      // 统一处理：先显示用户消息，再从 steps 提取思考过程（实时更新），最后显示最终回复
      // 这样确保思考过程能实时显示，不会因为 conversation 有内容就跳过 steps

      // 1. 显示用户消息（多轮对话：每轮用户消息都按顺序显示）
      let userMsgShown = false;
      if (conv.length > 0) {
        for (const m of conv) {
          if (m && m.role === 'user' && m.content) {
            html += '<div class="msg user">' + renderMsgActions() + linkifyArtifacts(m.content) + '</div>';
            userMsgShown = true;
          }
        }
      }
      if (!userMsgShown && task.goal) {
        html += '<div class="msg user">' + renderMsgActions() + linkifyArtifacts(task.goal) + '</div>';
      }

      // 1.5 执行中收到的新消息（pendingMessages）：显示为待发送气泡，本轮结束后自动续跑
      const pendingMsgs = Array.isArray(task.pendingMessages) ? task.pendingMessages : [];
      if (pendingMsgs.length > 0) {
        for (const p of pendingMsgs) {
          html += '<div class="msg user" style="opacity:.72;">' + renderMsgActions() + '⏳ ' + linkifyArtifacts(p) + '</div>';
        }
        html += '<div class="msg sys">消息已排队，当前任务完成后将自动发送</div>';
      }

      // 2+3. 思维链路时间线：执行计划 + 分轮「思考 → 工具调用 → 结果」，简洁结构化展示
      html += renderThinkingTimeline(steps, task.id);

      // 3. 对话历史中的最终文本回复（若与最终答案不同，补展示，避免遗漏）
      if (conv.length > 0) {
        const assistantTexts = [];
        for (const m of conv) {
          if (m && m.role === 'assistant' && m.content && m.content.trim() && !(m.toolCalls && m.toolCalls.length > 0)) {
            assistantTexts.push(m.content.trim());
          }
        }
        if (assistantTexts.length > 0) {
          const lastAssistantText = assistantTexts[assistantTexts.length - 1];
          if (lastAssistantText !== finalAnswer) {
            html += '<div class="msg assistant">'
              + renderMsgActions()
              + '<div style="white-space:pre-wrap;word-break:break-word;line-height:1.7;">' + renderPlainText(lastAssistantText) + '</div>'
              + '</div>';
          }
        }
      }

      // 终态：如果对话流里没有最终回复（旧任务或被中断），再显示 finalAnswer
      const hasFinalInConv = conv.some(m => m.role === 'assistant' && !(m.toolCalls || []).length && (m.content || '').trim());
      if (task.status === 'done' && finalAnswer && !hasFinalInConv) {
        html += '<div class="msg assistant">'
          + renderMsgActions()
          + '<div style="white-space:pre-wrap;word-break:break-word;line-height:1.7;">' + renderPlainText(finalAnswer) + '</div>'
          + '</div>';
      } else if (task.status === 'failed') {
        if (finalAnswer && !hasFinalInConv) {
          html += '<div class="msg assistant">'
            + renderMsgActions()
            + '<div style="white-space:pre-wrap;word-break:break-word;line-height:1.7;">' + renderPlainText(finalAnswer) + '</div>'
            + '</div>';
        }
        html += '<div class="msg assistant error-msg">任务遇到问题：' + escapeHtml(task.error || '未知错误') + '</div>';
      } else if (task.status === 'running') {
        // 仅显示思考动画，不显示已等待时间
        html += '<div class="thinking-indicator">'
          + '<span class="dot"></span><span class="dot"></span><span class="dot"></span>'
          + '<span>思考中...</span>'
          + '</div>';
      } else if (task.status === 'queued') {
        html += '<div class="msg sys">任务已入队，等待执行…</div>';
      }
      box.innerHTML = html;
      if (nearBottom) box.scrollTop = box.scrollHeight;
    }

    function renderTaskHeader(task) {
      const titleEl = document.getElementById('tchTitle');
      const statusEl = document.getElementById('tchStatus');
      const timeEl = document.getElementById('tchTime');
      const subEl = document.getElementById('tchSub');
      if (!task) {
        titleEl.textContent = '未选择任务';
        statusEl.className = 'badge'; statusEl.textContent = '—';
        timeEl.textContent = '';
        subEl.textContent = '从左侧任务列表选择，或在下方输入指令发起新任务';
        return;
      }
      titleEl.textContent = task.goal.length > 60 ? task.goal.slice(0, 60) + '…' : task.goal;
      statusEl.className = 'badge ' + task.status;
      statusEl.textContent = task.status;
      timeEl.textContent = '创建于 ' + fmtTime(task.createdAt);
      subEl.textContent = '对话流 + 内部执行过程追踪 · 共 ' + (task.steps ? task.steps.length : 0) + ' 个步骤';
      // 仅当任务正在运行/排队时显示「停止」按钮（解救卡死、无法继续的任务）
      const stopEl = document.getElementById('tchStop');
      if (stopEl) stopEl.style.display = (task && (task.status === 'running' || task.status === 'queued')) ? '' : 'none';
    }

    function renderThinkingProcess(msgs) {
      // 收集所有思考文本，直接展示，不折叠、不显示工具调用
      const textParts = [];
      for (const m of msgs) {
        const text = (m.content || '').trim();
        if (text) textParts.push(text);
      }
      const textContent = textParts.join('\n\n');
      if (!textContent) return '';
      // 用普通 assistant 气泡样式展示思考过程，让用户看到模型在想什么
      return '<div class="msg assistant thinking-msg" style="opacity:0.85;">'
        + renderMsgActions()
        + '<div style="white-space:pre-wrap;word-break:break-word;line-height:1.7;">' + renderPlainText(textContent) + '</div>'
        + '</div>';
    }

    // 取文本首行（非空），用于思考面板的简洁摘要
    function firstLine(text) {
      const lines = String(text).split('\n');
      for (const l of lines) { const t = l.trim(); if (t) return t; }
      return String(text).slice(0, 60);
    }
    // 截断到 n 个字符并加省略号
    function truncate(text, n) {
      const s = String(text == null ? '' : text);
      return s.length > n ? s.slice(0, n) + '…' : s;
    }

    /**
     * 把编排器思维链路步骤渲染为「简洁思考时间线」：
     *  - 📋 执行计划（一次性，折叠）
     *  - 💭 思考 N（每轮模型推理，折叠；展开后可见自然语言思考 + 本轮工具调用/结果）
     * 模型回复中的 <think> 思考块、自然语言推理被提炼为简洁文本；工具调用/结果以紧凑步骤呈现，
     * 不再把原始大段输出或工具 JSON 直接塞进对话流。
     * 默认折叠（仅显示「💭 思考 N — 摘要」），点击标题展开，符合 Cursor 风格且更简洁。
     */
    function renderThinkingTimeline(steps, taskId) {
      if (!Array.isArray(steps) || steps.length === 0) return '';
      // 展开状态持久化：按 taskId 记录哪些块被用户展开，轮询重渲染时恢复，避免"松开鼠标就回弹"
      const tid = taskId || 'global';
      if (!window._fhThinkingOpen) window._fhThinkingOpen = {};
      if (!window._fhThinkingOpen[tid]) window._fhThinkingOpen[tid] = new Set();
      const openSet = window._fhThinkingOpen[tid];
      const isOpen = (k) => openSet.has(k);
      let html = '';

      // 1) 执行计划（出现在首轮思考之前，单独成块，默认折叠）
      const planStep = steps.find(function (s) { return s && s.type === 'plan'; });
      if (planStep && planStep.data && Array.isArray(planStep.data.steps) && planStep.data.steps.length) {
        let planInner = '';
        planStep.data.steps.forEach(function (st) {
          planInner += '<div class="thinking-step"><span class="thinking-step-icon">📌</span><span class="thinking-step-text">' + escapeHtml(String(st)) + '</span></div>';
        });
        const planOpen = isOpen('plan');
        html += '<div class="msg assistant thinking-msg">'
          + '<div class="thinking-header" data-task="' + tid + '" data-tkey="plan" onclick="toggleThinking(this)">'
          + '<span class="thinking-arrow">' + (planOpen ? '▼' : '▶') + '</span>'
          + '<span class="thinking-label">📋 执行计划</span>'
          + '<span class="thinking-summary">' + planStep.data.steps.length + ' 步</span>'
          + '</div>'
          + '<div class="thinking-body" style="display:' + (planOpen ? 'block' : 'none') + ';">' + planInner + '</div>'
          + '</div>';
      }

      // 2) 按 model.response 分轮：每个 model.response 开启一轮，后续 tool.call/result/self-heal/compact 归属该轮
      const rounds = [];
      let cur = null;
      for (const s of steps) {
        if (!s || !s.type) continue;
        if (s.type === 'model.response') {
          cur = { response: s, tools: [] };
          rounds.push(cur);
        } else if (s.type === 'tool.call' || s.type === 'tool.result' || s.type === 'self-heal' || s.type === 'context.compact') {
          if (!cur) { cur = { response: null, tools: [] }; rounds.push(cur); }
          cur.tools.push(s);
        }
      }

      let n = 0;
      for (const r of rounds) {
        n++;
        const rd = (r.response && r.response.data) || {};
        const text = (typeof rd.text === 'string' && rd.text) ? rd.text : (typeof rd.content === 'string' ? rd.content : '');
        const toolCalls = Array.isArray(rd.toolCalls) ? rd.toolCalls : [];
        const summary = text ? firstLine(text) : (toolCalls.length ? '准备调用 ' + toolCalls.join('、') : '处理中…');
        let body = '';
        let argIdx = 0;
        if (text) {
          body += '<div class="thinking-reply">' + renderPlainText(text) + '</div>';
        }
        for (const t of r.tools) {
          const td = t.data || {};
          if (t.type === 'tool.call') {
            const name = td.name || 'unknown';
            const argsPreview = typeof td.argsPreview === 'string' ? td.argsPreview : '';
            body += '<div class="thinking-step"><span class="thinking-step-icon">🔧</span>'
              + '<span class="thinking-step-text">调用 <code>' + escapeHtml(name) + '</code></span>';
            if (argsPreview) {
              argIdx++;
              const akey = 'think-' + n + '-args-' + argIdx;
              const argsOpen = isOpen(akey);
              body += '<span class="thinking-step-detail" data-task="' + tid + '" data-akey="' + akey + '" onclick="toggleArgs(this)">' + (argsOpen ? '收起参数' : '查看参数') + '</span></div>'
                + '<div class="thinking-args' + (argsOpen ? ' show' : '') + '">' + escapeHtml(argsPreview) + '</div>';
            } else {
              body += '</div>';
            }
          } else if (t.type === 'tool.result') {
            const name = td.name || 'unknown';
            const ok = td.ok !== false;
            const preview = typeof td.outputPreview === 'string' ? td.outputPreview : '';
            body += '<div class="thinking-step"><span class="thinking-step-icon">' + (ok ? '✅' : '❌') + '</span>'
              + '<span class="thinking-step-text">' + escapeHtml(name) + (ok ? ' 完成' : ' 失败')
              + (preview ? '：' + escapeHtml(truncate(preview, 80)) : '') + '</span></div>';
          } else if (t.type === 'self-heal') {
            const cat = td.category || 'unknown';
            body += '<div class="thinking-step"><span class="thinking-step-icon">🛠</span>'
              + '<span class="thinking-step-text">自愈：' + escapeHtml(cat) + (td.strategy ? '（' + escapeHtml(td.strategy) + '）' : '') + '</span></div>';
          } else if (t.type === 'context.compact') {
            body += '<div class="thinking-step"><span class="thinking-step-icon">🗜</span>'
              + '<span class="thinking-step-text">上下文已压缩，继续推进</span></div>';
          }
        }
        const tkey = 'think-' + n;
        const thinkOpen = isOpen(tkey);
        html += '<div class="msg assistant thinking-msg">'
          + renderMsgActions()
          + '<div class="thinking-header" data-task="' + tid + '" data-tkey="' + tkey + '" onclick="toggleThinking(this)">'
          + '<span class="thinking-arrow">' + (thinkOpen ? '▼' : '▶') + '</span>'
          + '<span class="thinking-label">💭 思考 ' + n + '</span>'
          + '<span class="thinking-summary">' + escapeHtml(truncate(summary, 60)) + '</span>'
          + '</div>'
          + '<div class="thinking-body" style="display:' + (thinkOpen ? 'block' : 'none') + ';">' + body + '</div>'
          + '</div>';
      }
      return html;
    }

    function toggleArgs(el) {
      const args = el.parentElement.querySelector('.thinking-args');
      if (!args) return;
      const tid = el.getAttribute('data-task') || 'global';
      const akey = el.getAttribute('data-akey');
      if (!window._fhThinkingOpen) window._fhThinkingOpen = {};
      if (!window._fhThinkingOpen[tid]) window._fhThinkingOpen[tid] = new Set();
      const openSet = window._fhThinkingOpen[tid];
      const willShow = !args.classList.contains('show');
      args.classList.toggle('show', willShow);
      el.textContent = willShow ? '收起参数' : '查看参数';
      if (akey) { willShow ? openSet.add(akey) : openSet.delete(akey); }
    }

    function toggleThinking(header) {
      const body = header.parentElement.querySelector('.thinking-body');
      if (!body) return;
      const arrow = header.querySelector('.thinking-arrow');
      const tid = header.getAttribute('data-task') || 'global';
      const tkey = header.getAttribute('data-tkey');
      if (!window._fhThinkingOpen) window._fhThinkingOpen = {};
      if (!window._fhThinkingOpen[tid]) window._fhThinkingOpen[tid] = new Set();
      const openSet = window._fhThinkingOpen[tid];
      const willOpen = body.style.display === 'none' || body.style.display === '';
      body.style.display = willOpen ? 'block' : 'none';
      if (arrow) arrow.textContent = willOpen ? '▼' : '▶';
      if (tkey) { willOpen ? openSet.add(tkey) : openSet.delete(tkey); }
    }

    function renderTaskDetail(id) {
      const t = state.tasks.find((x) => x.id === id);
      const box = document.getElementById('taskDetail');
      if (!t) { box.innerHTML = '<div class="muted">任务不存在。</div>'; return; }
      const r = t.result;
      let ops = '';
      if (t.workspaceDir) {
        ops = '<div class="detail-ops">' +
          '<button class="secondary" data-op="browser">🌐 打开浏览器</button>' +
          '<button class="secondary" data-op="folder" data-path="' + escapeHtml(t.workspaceDir) + '">📂 打开资源管理器</button>' +
          '<button class="secondary" data-op="artifacts" data-path="' + escapeHtml(t.workspaceDir) + '">📑 查看产物文件</button>' +
          '</div>';
      }
      const rows = [
        ops,
        '<div><b>目标</b><br>' + escapeHtml(t.goal) + '</div>',
        '<div><b>状态</b> ' + statusBadge(t.status) + '</div>',
        t.agentType ? '<div><b>智能体</b> ' + escapeHtml(AGENT_TYPES[t.agentType]?.label || t.agentType) + '</div>' : '',
        r ? '<div><b>迭代</b> ' + r.iterations + ' · <b>成本</b> $' + r.costUsd.toFixed(6) + '</div>' : '',
        r && r.logFile ? '<div><b>日志</b> <code>' + escapeHtml(r.logFile) + '</code></div>' : '',
        r && r.finalAnswer ? '<div><b>结果</b><br><pre style="white-space:pre-wrap;word-break:break-word;">' + escapeHtml(r.finalAnswer) + '</pre></div>' : '',
        t.error ? '<div style="color:var(--err)"><b>错误</b><br>' + escapeHtml(t.error) + '</div>' : '',
      ].filter(Boolean).join('<hr style="border:none;border-top:1px solid var(--line);margin:10px 0;">');
      box.innerHTML = rows || '<div class="muted">无详情</div>';
      box.querySelectorAll('[data-op]').forEach((b) => b.addEventListener('click', () => handleDetailOp(t, b.getAttribute('data-op'), b.getAttribute('data-path'))));
    }

    function renderSidebarTaskList() {
      const container = document.getElementById('taskListContainer');
      const section = document.getElementById('taskListSection');
      const badge = document.getElementById('taskCountBadge');
      if (!container || !section) return;

      // 批量模式：清理已经被删除/不存在的选中项
      if (state.batchMode) {
        const alive = new Set(state.tasks.map((t) => t.id));
        Array.from(state.selectedTasks).forEach((id) => {
          if (!alive.has(id)) state.selectedTasks.delete(id);
        });
      }

      // 置顶任务排在前面，其余按时间倒序
      const sortedTasks = [...state.tasks].sort((a, b) => {
        if (state.pinnedTasks.has(a.id) && !state.pinnedTasks.has(b.id)) return -1;
        if (!state.pinnedTasks.has(a.id) && state.pinnedTasks.has(b.id)) return 1;
        return new Date(b.createdAt) - new Date(a.createdAt);
      });

      const activeTasks = sortedTasks.filter(t => t.status === 'queued' || t.status === 'running' || t.status === 'done' || t.status === 'failed');

      if (activeTasks.length === 0) {
        section.style.display = 'none';
        return;
      }

      section.style.display = 'block';
      badge.textContent = activeTasks.length;
      const batch = !!state.batchMode;

      let html = '';
      activeTasks.slice(0, 15).forEach(t => {
        const icon = t.status === 'running' ? '⏳' : t.status === 'queued' ? '📥' : t.error ? '❌' : '✅';
        const title = t.goal.slice(0, 18) + (t.goal.length > 18 ? '…' : '');
        const isPinned = state.pinnedTasks.has(t.id);
        const activeClass = state.currentTaskId === t.id ? 'active' : '';
        const bridgeBadge = t.bridgeCmdId ? '<span class="task-bridge" title="手机云电脑任务">☁️</span>' : '';
        const checked = state.selectedTasks.has(t.id) ? 'checked' : '';
        const running = t.status === 'running' || t.status === 'queued';
        html += `<div class="task-item ${activeClass} ${batch ? 'batch' : ''}" data-task-id="${t.id}" data-pinned="${isPinned}">
          ${batch ? `<label class="task-check"><input type="checkbox" data-check-id="${t.id}" ${checked}></label>` : ''}
          <span class="task-icon">${icon}</span>
          <span class="task-title">${title}</span>
          ${bridgeBadge}
          ${isPinned ? '<span class="task-pinned">📌</span>' : ''}
          <div class="task-actions">
            <button class="pin-btn" data-id="${t.id}" data-pinned="${isPinned}" title="${isPinned ? '取消置顶' : '置顶'}">${isPinned ? '📌' : '📍'}</button>
            ${running ? '<button class="stop-btn" data-id="' + t.id + '" title="停止任务">⏹</button>' : ''}
            <button class="delete-btn" data-id="${t.id}" title="删除任务">🗑️</button>
          </div>
        </div>`;
      });

      container.innerHTML = html;

      // 绑定点击事件
      container.querySelectorAll('.task-item[data-task-id]').forEach(el => {
        el.addEventListener('click', (e) => {
          // 如果是点击pin/删除/复选控件，不切换任务
          if (e.target.closest('.pin-btn, .delete-btn, .stop-btn, .task-check')) return;
          const id = el.getAttribute('data-task-id');
          // 批量模式：点击整行 = 勾选/取消勾选
          if (state.batchMode) {
            if (state.selectedTasks.has(id)) state.selectedTasks.delete(id);
            else state.selectedTasks.add(id);
            renderSidebarTaskList();
            updateBatchCount();
            return;
          }
          selectTask(id);
        });

        // 右键菜单 - 置顶/取消置顶
        el.addEventListener('contextmenu', (e) => {
          e.preventDefault();
          if (state.batchMode) return;
          const id = el.getAttribute('data-task-id');
          togglePinTask(id);
        });
      });

      // 绑定批量勾选框
      container.querySelectorAll('[data-check-id]').forEach((cb) => {
        cb.addEventListener('click', (e) => e.stopPropagation());
        cb.addEventListener('change', () => {
          const id = cb.getAttribute('data-check-id');
          if (cb.checked) state.selectedTasks.add(id);
          else state.selectedTasks.delete(id);
          updateBatchCount();
        });
      });

      // 绑定pin按钮
      container.querySelectorAll('.pin-btn').forEach(btn => {
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          const id = btn.getAttribute('data-id');
          togglePinTask(id);
        });
      });

      // 绑定删除按钮
      container.querySelectorAll('.delete-btn').forEach(btn => {
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          const id = btn.getAttribute('data-id');
          deleteTask(id);
        });
      });

      // 绑定停止按钮（运行中/排队中的任务）：调用后端精准停止，解救卡死/无法继续的任务
      container.querySelectorAll('.stop-btn').forEach(btn => {
        btn.addEventListener('click', async (e) => {
          e.stopPropagation();
          const id = btn.getAttribute('data-id');
          if (!confirm('确定停止该任务？执行中已产生的步骤不会回滚。')) return;
          try {
            await api('/api/tasks/' + id + '/stop', 'POST');
            toast('已发送停止指令，任务即将终止');
            await loadTasks();
          } catch (err) {
            toast('停止失败：' + (err && err.message ? err.message : err));
          }
        });
      });

      // 同步批量工具栏的计数 / 全选状态
      try { updateBatchCount(); } catch (_) {}
    }

    /**
     * 轻量刷新任务列表的运行态（status/result/error），不重渲染对话流，避免打扰用户。
     * 让「运行中→已完成/失败/停止」的状态变化在列表上及时可见（原本只有手动刷新或切换任务才更新）。
     */
    async function refreshTaskListStatuses() {
      if (!state.token) return;
      // 无活动任务时跳过轮询，减少请求
      const hasActive = state.tasks.some(t => t.status === 'running' || t.status === 'queued');
      if (!hasActive) return;
      try {
        const d = await api('/api/tasks');
        const latest = d.tasks || [];
        const map = new Map(latest.map(t => [t.id, t]));
        for (const t of state.tasks) {
          const u = map.get(t.id);
          if (!u) continue;
          t.status = u.status;
          t.result = u.result;
          t.error = u.error;
          t.updatedAt = u.updatedAt;
          if (u.steps) t.steps = u.steps;
        }
        for (const u of latest) {
          if (!state.tasks.find(x => x.id === u.id)) state.tasks.push(u);
        }
        renderSidebarTaskList();
      } catch (_) { /* 忽略瞬时失败 */ }
    }

    function switchView(nav) {
      document.querySelectorAll('.topbar-nav-item').forEach((n) => n.classList.toggle('active', n.getAttribute('data-nav') === nav));
      document.querySelectorAll('.sidebar-icon').forEach((n) => n.classList.toggle('active', n.getAttribute('data-nav') === nav));
      document.querySelectorAll('.view, .page-view').forEach((v) => v.classList.toggle('active', v.getAttribute('data-view') === nav));
      // 切换时显示/隐藏底部工具栏（任务上下文头部始终可见）
      const isChat = nav === 'chat';
      const footbar = document.getElementById('chatFootbar');
      if (footbar) footbar.style.display = isChat ? 'flex' : 'none';
      // 切换到对话视图时，如果当前任务已完成或不存在，自动开启新对话
      if (isChat) {
        const cur = state.tasks.find((t) => t.id === state.currentTaskId);
        if (!cur || cur.status === 'done' || cur.status === 'failed') {
          startNewChat();
        }
      }
      // M2 阶段 B：进入浏览器视图时初始化 webview 交互（仅首次）
      if (nav === 'browser' && typeof window.initBrowserView === 'function') {
        try { window.initBrowserView(); } catch (_) { /* webview 不可用环境静默回退 */ }
      }
      // M3 阶段 C：进入画布视图时加载持久化卡片节点（仅首次）
      if (nav === 'canvas' && typeof window.initCanvasView === 'function') {
        try { window.initCanvasView(); } catch (_) { /* 画布不可用环境静默回退 */ }
      }
      // M5：进入 WSL2 内核视图时加载状态与 .wslconfig（仅首次绑定）
      if (nav === 'wsl' && typeof window.initWslView === 'function') {
        try { window.initWslView(); } catch (_) { /* WSL 不可用环境静默回退 */ }
      }
    }

    // 开启新对话：清空当前任务选中，显示空状态，聚焦输入框
    function startNewChat() {
      state.currentTaskId = null;
      renderTaskThread(null);
      renderTaskDetail(null);
      renderSidebarTaskList();
      // 显示任务列表区域
      const taskListSection = document.getElementById('taskListSection');
      if (taskListSection) taskListSection.style.display = 'block';
      // 聚焦输入框
      setTimeout(() => {
        const input = document.getElementById('goalInput');
        if (input) input.focus();
      }, 100);
    }

    function updateUserBar() {
      document.getElementById('topbarPhone').textContent = state.phone || '未登录';
      document.getElementById('sheetPhone').textContent = state.phone || '未登录';
      const a = AGENT_TYPES[state.agentType];
      document.getElementById('skillPill').textContent = (a?.icon || '🤖') + ' ' + (a?.label || '通用助手');
    }

    function showWelcomeModal(welcomeTasks) {
      const modal = document.getElementById('welcomeGuideModal');
      if (!modal) return;
      
      const listEl = document.getElementById('welcomeTaskList');
      if (listEl) {
        if (welcomeTasks.length > 0) {
          listEl.innerHTML = welcomeTasks.map((t, i) => `
            <div class="welcome-task-item" data-task-id="${t.taskId}" data-goal="${encodeURIComponent(t.goal)}">
              <div class="welcome-task-index">${i + 1}</div>
              <div class="welcome-task-content">
                <div class="welcome-task-title">${escapeHtml(t.title || '任务 ' + (i + 1))}</div>
                <div class="welcome-task-desc">${escapeHtml(t.description || t.goal.slice(0, 50) + '…')}</div>
              </div>
              <button class="welcome-task-run" data-id="${t.taskId}">▶ 运行</button>
            </div>
          `).join('');
          
          // 绑定运行按钮
          listEl.querySelectorAll('.welcome-task-run').forEach(btn => {
            btn.addEventListener('click', (e) => {
              e.stopPropagation();
              const taskId = btn.getAttribute('data-id');
              runWelcomeTask(taskId);
            });
          });
        } else {
          listEl.innerHTML = '<div class="empty-welcome">' + t('empty.preparing_welcome') + '</div>';
        }
      }
      
      modal.classList.add('show');
      toast('🎉 欢迎！系统已为您准备了三个引导任务');
    }

    function showWelcomeGuide(welcomeTasks = []) {
      // 显示欢迎引导弹窗
      showWelcomeModal(welcomeTasks);
    }

    /* ========== P2-1: 设计稿转代码 ========== */
    let _designButtonsBound = false;
    let _designImageBase64 = '';
    let _designLastCode = '';

    function bindDesignButtonsOnce() {
      if (_designButtonsBound) return;
      _designButtonsBound = true;

      const dropZone = document.getElementById('designDropZone');
      const fileInput = document.getElementById('designFileInput');
      const removeBtn = document.getElementById('designRemoveImgBtn');
      const generateBtn = document.getElementById('designGenerateBtn');
      const refineBtn = document.getElementById('designRefineBtn');
      const copyBtn = document.getElementById('designCopyBtn');

      if (!dropZone || !fileInput) return;

      // 点击上传
      dropZone.addEventListener('click', () => fileInput.click());

      // 文件选择
      fileInput.addEventListener('change', (e) => {
        const file = e.target.files?.[0];
        if (file) handleDesignFile(file);
      });

      // 拖拽上传
      dropZone.addEventListener('dragover', (e) => {
        e.preventDefault();
        dropZone.style.borderColor = 'var(--accent, #2d5a3d)';
      });
      dropZone.addEventListener('dragleave', () => {
        dropZone.style.borderColor = 'var(--border)';
      });
      dropZone.addEventListener('drop', (e) => {
        e.preventDefault();
        dropZone.style.borderColor = 'var(--border)';
        const file = e.dataTransfer?.files?.[0];
        if (file) handleDesignFile(file);
      });

      // 移除图片
      removeBtn?.addEventListener('click', () => {
        _designImageBase64 = '';
        document.getElementById('designImagePreview').style.display = 'none';
        document.getElementById('designDropZone').style.display = 'block';
        document.getElementById('designResult').style.display = 'none';
      });

      // 生成代码
      generateBtn.addEventListener('click', () => generateDesignCode(false));

      // 修正代码
      refineBtn?.addEventListener('click', () => generateDesignCode(true));

      // 复制代码
      copyBtn?.addEventListener('click', () => {
        if (_designLastCode) {
          navigator.clipboard.writeText(_designLastCode).then(() => {
            toast('✅ 代码已复制到剪贴板');
          }).catch(() => {
            toast('复制失败，请手动复制');
          });
        }
      });

      // 结果 tab 切换
      document.querySelectorAll('.design-result-tab').forEach(tab => {
        tab.addEventListener('click', () => {
          document.querySelectorAll('.design-result-tab').forEach(t => t.classList.remove('active'));
          tab.classList.add('active');
          const target = tab.getAttribute('data-tab');
          document.getElementById('designCodeView').style.display = target === 'code' ? 'block' : 'none';
          document.getElementById('designPreviewView').style.display = target === 'preview' ? 'block' : 'none';
        });
      });
    }

    function handleDesignFile(file) {
      if (!file.type.startsWith('image/')) {
        toast('请上传图片文件');
        return;
      }
      if (file.size > 8 * 1024 * 1024) {
        toast('图片大小不能超过 8MB');
        return;
      }
      const reader = new FileReader();
      reader.onload = (e) => {
        _designImageBase64 = e.target.result;
        const img = document.getElementById('designPreviewImg');
        img.src = _designImageBase64;
        document.getElementById('designImagePreview').style.display = 'block';
        document.getElementById('designDropZone').style.display = 'none';
        document.getElementById('designResult').style.display = 'none';
      };
      reader.readAsDataURL(file);
    }

    async function generateDesignCode(isRefine) {
      if (!_designImageBase64) {
        toast('请先上传设计稿图片');
        return;
      }

      const framework = document.getElementById('designFramework').value;
      const instructions = document.getElementById('designInstructions').value;
      const feedback = isRefine ? document.getElementById('designFeedback').value : '';

      if (isRefine && !feedback.trim()) {
        toast('请输入修正反馈');
        return;
      }

      const statusEl = document.getElementById('designStatus');
      const statusText = document.getElementById('designStatusText');
      const generateBtn = document.getElementById('designGenerateBtn');

      statusEl.style.display = 'block';
      statusText.textContent = isRefine ? '正在修正代码...' : '正在分析设计稿并生成代码...';
      generateBtn.disabled = true;
      generateBtn.style.opacity = '0.6';

      try {
        const body = {
          image: _designImageBase64,
          framework,
        };
        if (instructions) body.instructions = instructions;
        if (isRefine) {
          body.previousCode = _designLastCode;
          body.feedback = feedback;
        }

        const d = await api('/api/design-to-code', 'POST', body);

        if (d.ok && d.code) {
          _designLastCode = d.code;
          document.getElementById('designCode').textContent = d.code;
          document.getElementById('designCodeLang').textContent = d.language || framework;

          // 渲染预览 iframe
          if (d.previewHtml) {
            const iframe = document.getElementById('designPreviewFrame');
            iframe.srcdoc = d.previewHtml;
          }

          document.getElementById('designResult').style.display = 'block';
          document.getElementById('designFeedback').value = '';
          toast(isRefine ? '✅ 代码已修正' : '✅ 代码生成成功');
        } else {
          toast('生成失败: ' + (d.error || '未知错误'));
        }
      } catch (e) {
        toast('请求失败: ' + (e.message || '网络错误'));
      } finally {
        statusEl.style.display = 'none';
        generateBtn.disabled = false;
        generateBtn.style.opacity = '1';
      }
    }

    /* ========== P2-2: Git 集成 ========== */
    let _gitButtonsBound = false;
    let _gitStatus = null;
    let _gitBranches = [];

    function bindGitButtonsOnce() {
      if (_gitButtonsBound) return;
      _gitButtonsBound = true;

      document.getElementById('gitRefreshBtn')?.addEventListener('click', loadGitStatus);
      document.getElementById('gitPullBtn')?.addEventListener('click', gitPull);
      document.getElementById('gitPushBtn')?.addEventListener('click', gitPush);
      document.getElementById('gitInitBtn')?.addEventListener('click', gitInit);
      document.getElementById('gitCommitBtn')?.addEventListener('click', gitCommit);
      document.getElementById('gitAddAllBtn')?.addEventListener('click', () => gitAddAll('modified'));
      document.getElementById('gitResetAllBtn')?.addEventListener('click', gitResetAll);
      document.getElementById('gitBranchSelect')?.addEventListener('change', (e) => gitCheckout(e.target.value));
      document.getElementById('gitCommitMessage')?.addEventListener('keydown', (e) => {
        if (e.ctrlKey && e.key === 'Enter') { e.preventDefault(); gitCommit(); }
      });
      document.getElementById('gitLogToggle')?.addEventListener('click', () => {
        const list = document.getElementById('gitLogList');
        const toggle = document.getElementById('gitLogToggle');
        if (list.style.display === 'none') {
          list.style.display = 'block';
          toggle.textContent = '📜 提交历史 ▲';
          loadGitLog();
        } else {
          list.style.display = 'none';
          toggle.textContent = '📜 提交历史 ▼';
        }
      });
      document.getElementById('gitDiffCloseBtn')?.addEventListener('click', closeGitDiff);
      document.getElementById('gitDiffModal')?.addEventListener('click', (e) => {
        if (e.target.id === 'gitDiffModal') closeGitDiff();
      });
    }

    async function loadGitStatus() {
      try {
        const d = await api('/api/git/status', 'GET');
        _gitStatus = d;
        if (!d.isRepo) {
          document.getElementById('gitNoRepo').style.display = 'block';
          document.getElementById('gitContent').style.display = 'none';
          document.getElementById('gitBranchName').textContent = '';
          return;
        }
        document.getElementById('gitNoRepo').style.display = 'none';
        document.getElementById('gitContent').style.display = 'block';
        document.getElementById('gitBranchName').textContent = `(${d.branch}${d.ahead ? ' ↑' + d.ahead : ''}${d.behind ? ' ↓' + d.behind : ''})`;

        // 分类文件
        const staged = d.files.filter((f) => f.indexStatus !== '.' && f.indexStatus !== '?');
        const modified = d.files.filter((f) => f.workTreeStatus !== '.' && f.workTreeStatus !== '?' && f.indexStatus !== '?');
        const untracked = d.files.filter((f) => f.indexStatus === '?');

        document.getElementById('gitStagedCount').textContent = staged.length;
        document.getElementById('gitModifiedCount').textContent = modified.length;
        document.getElementById('gitUntrackedCount').textContent = untracked.length;
        document.getElementById('gitAddAllBtn').style.display = modified.length ? 'inline-block' : 'none';
        document.getElementById('gitResetAllBtn').style.display = staged.length ? 'inline-block' : 'none';

        renderGitFileList('gitStagedList', staged, 'staged');
        renderGitFileList('gitModifiedList', modified, 'modified');
        renderGitFileList('gitUntrackedList', untracked, 'untracked');

        // 加载分支列表
        loadGitBranches();
      } catch (e) {
        toast('Git 状态加载失败: ' + (e.message || '网络错误'));
      }
    }

    function renderGitFileList(containerId, files, type) {
      const container = document.getElementById(containerId);
      if (!files.length) {
        container.innerHTML = '<div class="muted" style="font-size:10px;padding:4px 8px;">无</div>';
        return;
      }
      container.innerHTML = files.map((f, idx) => {
        const statusColor = f.conflict ? '#c0392b' : type === 'staged' ? '#2d8a4e' : type === 'untracked' ? '#888' : '#c0392b';
        const statusLabel = f.indexStatus !== '.' && f.indexStatus !== '?' ? f.indexStatus : f.workTreeStatus;
        const actions = type === 'staged'
          ? `<button class="git-file-btn" data-act="reset" data-idx="${idx}" style="font-size:10px;padding:1px 5px;background:none;border:1px solid var(--border);border-radius:3px;cursor:pointer;color:var(--ink);">取消</button>`
          : `<button class="git-file-btn" data-act="add" data-idx="${idx}" style="font-size:10px;padding:1px 5px;background:none;border:1px solid var(--border);border-radius:3px;cursor:pointer;color:var(--ink);">暂存</button>`;
        return `<div style="display:flex;align-items:center;justify-content:space-between;padding:3px 8px;font-size:11px;border-bottom:1px solid var(--border);">
          <span style="flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;cursor:pointer;" class="git-file-path" data-path="${f.path}" data-staged="${type === 'staged'}">
            <span style="color:${statusColor};font-weight:600;margin-right:4px;">${statusLabel}</span>${escapeHtml(f.path)}
          </span>
          ${actions}
        </div>`;
      }).join('');

      // 绑定事件
      container.querySelectorAll('.git-file-btn').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const act = btn.getAttribute('data-act');
          const idx = parseInt(btn.getAttribute('data-idx'));
          const file = files[idx];
          if (!file) return;
          if (act === 'add') {
            await gitAdd([file.path]);
          } else if (act === 'reset') {
            await gitReset([file.path]);
          }
        });
      });
      container.querySelectorAll('.git-file-path').forEach((el) => {
        el.addEventListener('click', () => {
          const path = el.getAttribute('data-path');
          const staged = el.getAttribute('data-staged') === 'true';
          showGitDiff(path, staged);
        });
      });
    }

    async function gitAdd(paths) {
      try {
        const d = await api('/api/git/add', 'POST', { paths });
        if (d.ok) { toast(d.message); loadGitStatus(); }
        else { toast('暂存失败: ' + (d.error || d.message)); }
      } catch (e) { toast('暂存失败: ' + (e.message || '网络错误')); }
    }

    async function gitAddAll(type) {
      if (!_gitStatus) return;
      const files = _gitStatus.files.filter((f) => f.workTreeStatus !== '.' && f.workTreeStatus !== '?' && f.indexStatus !== '?');
      const paths = files.map((f) => f.path);
      if (paths.length) await gitAdd(paths);
    }

    async function gitReset(paths) {
      try {
        const d = await api('/api/git/reset', 'POST', { paths });
        if (d.ok) { toast(d.message); loadGitStatus(); }
        else { toast('取消暂存失败: ' + (d.error || d.message)); }
      } catch (e) { toast('取消暂存失败: ' + (e.message || '网络错误')); }
    }

    async function gitResetAll() {
      if (!_gitStatus) return;
      const files = _gitStatus.files.filter((f) => f.indexStatus !== '.' && f.indexStatus !== '?');
      const paths = files.map((f) => f.path);
      if (paths.length) await gitReset(paths);
    }

    async function gitCommit() {
      const message = document.getElementById('gitCommitMessage').value.trim();
      if (!message) { toast('请输入提交信息'); return; }
      try {
        const d = await api('/api/git/commit', 'POST', { message });
        if (d.ok) {
          toast('✅ 提交成功: ' + (d.hash || '').slice(0, 7));
          document.getElementById('gitCommitMessage').value = '';
          loadGitStatus();
        } else {
          toast('提交失败: ' + (d.error || d.message));
        }
      } catch (e) { toast('提交失败: ' + (e.message || '网络错误')); }
    }

    async function loadGitBranches() {
      try {
        const d = await api('/api/git/branches', 'GET');
        _gitBranches = d.branches || [];
        const select = document.getElementById('gitBranchSelect');
        const localBranches = _gitBranches.filter((b) => !b.remote);
        select.innerHTML = localBranches.map((b) =>
          `<option value="${escapeHtml(b.name)}" ${b.current ? 'selected' : ''}>${b.current ? '★ ' : ''}${escapeHtml(b.name)}${b.ahead ? ' ↑' + b.ahead : ''}${b.behind ? ' ↓' + b.behind : ''}</option>`
        ).join('');
      } catch (e) { /* 静默失败 */ }
    }

    async function gitCheckout(branch) {
      try {
        const d = await api('/api/git/checkout', 'POST', { branch });
        if (d.ok) { toast(d.message); loadGitStatus(); }
        else { toast('切换失败: ' + (d.error || d.message)); loadGitStatus(); }
      } catch (e) { toast('切换失败: ' + (e.message || '网络错误')); }
    }

    async function gitPull() {
      try {
        const d = await api('/api/git/pull', 'POST', {});
        if (d.ok) { toast('✅ ' + d.message); loadGitStatus(); }
        else { toast('拉取失败: ' + (d.error || d.message)); }
      } catch (e) { toast('拉取失败: ' + (e.message || '网络错误')); }
    }

    async function gitPush() {
      try {
        const d = await api('/api/git/push', 'POST', {});
        if (d.ok) { toast('✅ ' + d.message); loadGitStatus(); }
        else { toast('推送失败: ' + (d.error || d.message)); }
      } catch (e) { toast('推送失败: ' + (e.message || '网络错误')); }
    }

    async function gitInit() {
      try {
        const d = await api('/api/git/init', 'POST', {});
        if (d.ok) { toast('✅ ' + d.message); loadGitStatus(); }
        else { toast('初始化失败: ' + (d.error || d.message)); }
      } catch (e) { toast('初始化失败: ' + (e.message || '网络错误')); }
    }

    async function loadGitLog() {
      try {
        const d = await api('/api/git/log?count=20', 'GET');
        const list = document.getElementById('gitLogList');
        if (!d.commits || !d.commits.length) {
          list.innerHTML = '<div class="muted" style="font-size:10px;padding:4px;">无提交历史</div>';
          return;
        }
        list.innerHTML = d.commits.map((c) =>
          `<div style="padding:4px 8px;border-bottom:1px solid var(--border);">
            <div style="font-weight:600;color:var(--ink);">${escapeHtml(c.subject)}</div>
            <div style="font-size:10px;color:var(--muted);margin-top:2px;">
              <span style="color:#2d5a3d;font-family:monospace;">${c.shortHash}</span>
              · ${escapeHtml(c.author)} · ${new Date(c.date).toLocaleString('zh-CN')}
            </div>
          </div>`
        ).join('');
      } catch (e) { /* 静默失败 */ }
    }

    async function showGitDiff(path, staged) {
      try {
        const d = await api('/api/git/diff', 'POST', { path, staged });
        const modal = document.getElementById('gitDiffModal');
        const title = document.getElementById('gitDiffTitle');
        const content = document.getElementById('gitDiffContent');
        title.textContent = (staged ? '📥 ' : '📝 ') + path;
        if (d.diffs && d.diffs.length) {
          const diff = d.diffs[0];
          let html = '';
          for (const hunk of diff.hunks) {
            html += `<div style="color:#888;background:var(--card);padding:2px 6px;margin:4px 0;font-size:10px;">${escapeHtml(hunk.header)}</div>`;
            for (const line of hunk.lines) {
              const color = line.type === 'add' ? '#2d8a4e' : line.type === 'remove' ? '#c0392b' : 'var(--ink)';
              const bg = line.type === 'add' ? 'rgba(45,138,78,0.1)' : line.type === 'remove' ? 'rgba(192,57,43,0.1)' : 'transparent';
              html += `<div style="color:${color};background:${bg};padding:0 6px;">${line.type === 'add' ? '+' : line.type === 'remove' ? '-' : ' '}${escapeHtml(line.content)}</div>`;
            }
          }
          content.innerHTML = html || '<div class="muted">无差异</div>';
        } else {
          content.innerHTML = '<div class="muted">无差异或二进制文件</div>';
        }
        modal.style.display = 'flex';
      } catch (e) { toast('Diff 加载失败: ' + (e.message || '网络错误')); }
    }

    function closeGitDiff() {
      document.getElementById('gitDiffModal').style.display = 'none';
    }

    /* ========== P2-3: 团队协作 ========== */
    let _teamButtonsBound = false;
    let _teamData = null;
    let _teamTaskFilter = '';

    function bindTeamButtonsOnce() {
      if (_teamButtonsBound) return;
      _teamButtonsBound = true;

      document.getElementById('teamRefreshBtn')?.addEventListener('click', loadTeamData);
      document.getElementById('teamInviteBtn')?.addEventListener('click', teamInviteMember);
      document.getElementById('teamCreateTaskBtn')?.addEventListener('click', teamCreateTask);

      // Tab 切换
      document.querySelectorAll('.team-tab').forEach((tab) => {
        tab.addEventListener('click', () => {
          document.querySelectorAll('.team-tab').forEach((t) => {
            t.classList.remove('active');
            t.style.color = 'var(--muted)';
            t.style.borderBottomColor = 'transparent';
            t.style.fontWeight = 'normal';
          });
          tab.classList.add('active');
          tab.style.color = 'var(--ink)';
          tab.style.borderBottomColor = '#2d5a3d';
          tab.style.fontWeight = '600';
          const target = tab.getAttribute('data-tab');
          document.getElementById('teamMembersTab').style.display = target === 'members' ? 'block' : 'none';
          document.getElementById('teamTasksTab').style.display = target === 'tasks' ? 'block' : 'none';
        });
      });

      // 任务筛选
      document.querySelectorAll('.team-task-filter').forEach((btn) => {
        btn.addEventListener('click', () => {
          document.querySelectorAll('.team-task-filter').forEach((b) => b.classList.remove('active'));
          btn.classList.add('active');
          _teamTaskFilter = btn.getAttribute('data-status') || '';
          renderTeamTasks();
        });
      });
    }

    async function loadTeamData() {
      try {
        const d = await api('/api/team', 'GET');
        _teamData = d;
        document.getElementById('teamName').textContent = d.team?.config?.name || '团队';
        document.getElementById('teamMemberCount').textContent = d.stats?.totalMembers || 0;
        document.getElementById('teamTaskCount').textContent = d.stats?.totalTasks || 0;
        renderTeamMembers();
        renderTeamTasks();
        renderTeamOverview(d);
      } catch (e) {
        toast('团队数据加载失败: ' + (e.message || '网络错误'));
      }
    }

    // P7-4: 多 agent 协作总览——任务状态漏斗 + 成员负载分布可视化
    function renderTeamOverview(d) {
      const box = document.getElementById('teamOverview');
      if (!box) return;
      const tasks = d?.team?.tasks || [];
      const members = d?.team?.members || [];
      if (!tasks.length) { box.style.display = 'none'; return; }
      box.style.display = 'block';
      const statusColors = { todo: '#7f8c8d', 'in-progress': '#3498db', review: '#e67e22', done: '#2d5a3d' };
      const statusLabels = { todo: '待办', 'in-progress': '进行中', review: '评审', done: '完成' };
      const order = ['todo', 'in-progress', 'review', 'done'];
      const counts = {};
      order.forEach((s) => { counts[s] = 0; });
      tasks.forEach((t) => { counts[t.status] = (counts[t.status] || 0) + 1; });
      const max = Math.max(1, ...Object.values(counts));
      const funnelHtml = '<div style="display:flex;flex-direction:column;gap:3px;margin-bottom:8px;">'
        + order.map((s) => {
          const n = counts[s] || 0;
          const pct = Math.round((n / max) * 100);
          return '<div style="display:flex;align-items:center;gap:6px;font-size:10px;">'
            + '<span style="width:40px;color:var(--muted);">' + statusLabels[s] + '</span>'
            + '<div style="flex:1;background:var(--bg);border-radius:3px;height:12px;overflow:hidden;">'
            + '<div style="width:' + pct + '%;height:100%;background:' + statusColors[s] + ';border-radius:3px;"></div></div>'
            + '<span style="width:24px;text-align:right;font-weight:600;">' + n + '</span>'
            + '</div>';
        }).join('') + '</div>';
      // 成员负载：按创建人统计任务数（top 5）
      const byMember = {};
      tasks.forEach((t) => { byMember[t.createdBy || '未指派'] = (byMember[t.createdBy || '未指派'] || 0) + 1; });
      const loadRows = Object.entries(byMember).sort((a, b) => b[1] - a[1]).slice(0, 5).map(([name, n]) => {
        const pct = Math.round((n / Math.max(1, ...Object.values(byMember))) * 100);
        return '<div style="display:flex;align-items:center;gap:6px;font-size:10px;">'
          + '<span style="width:70px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">' + escapeHtml(name) + '</span>'
          + '<div style="flex:1;background:var(--bg);border-radius:3px;height:10px;overflow:hidden;">'
          + '<div style="width:' + pct + '%;height:100%;background:#9b59b6;border-radius:3px;"></div></div>'
          + '<span style="width:24px;text-align:right;font-weight:600;">' + n + '</span>'
          + '</div>';
      }).join('');
      box.innerHTML = '<div style="background:var(--card);border:1px solid var(--border);border-radius:6px;padding:8px;">'
        + '<div style="font-size:11px;font-weight:600;margin-bottom:6px;">📊 协作总览</div>'
        + '<div style="font-size:10px;color:var(--muted);margin-bottom:4px;">任务状态</div>' + funnelHtml
        + (loadRows ? '<div style="font-size:10px;color:var(--muted);margin:6px 0 4px;">成员负载（按创建人）</div>' + loadRows : '')
        + '</div>';
    }

    function renderTeamMembers() {
      const container = document.getElementById('teamMembersList');
      const members = _teamData?.team?.members || [];
      if (!members.length) {
        container.innerHTML = '<div class="muted" style="font-size:11px;padding:20px;text-align:center;">暂无成员</div>';
        return;
      }
      const roleColors = { owner: '#c0392b', admin: '#e67e22', developer: '#2d5a3d', viewer: '#7f8c8d' };
      container.innerHTML = members.map((m) =>
        `<div style="display:flex;align-items:center;justify-content:space-between;padding:6px 8px;border-bottom:1px solid var(--border);font-size:11px;">
          <div style="flex:1;overflow:hidden;">
            <div style="font-weight:600;">${escapeHtml(m.name)} <span style="color:${roleColors[m.role] || '#888'};font-size:10px;">[${m.role}]</span></div>
            <div style="font-size:10px;color:var(--muted);">${escapeHtml(m.email)} · ${m.status}</div>
          </div>
          <div style="display:flex;gap:4px;flex-shrink:0;">
            <select class="team-role-select" data-id="${m.id}" style="font-size:10px;padding:2px 4px;border:1px solid var(--border);border-radius:3px;background:var(--card);color:var(--ink);" ${m.role === 'owner' ? 'disabled' : ''}>
              <option value="admin" ${m.role === 'admin' ? 'selected' : ''}>管理员</option>
              <option value="developer" ${m.role === 'developer' ? 'selected' : ''}>开发者</option>
              <option value="viewer" ${m.role === 'viewer' ? 'selected' : ''}>观察者</option>
            </select>
            <button class="team-remove-btn" data-id="${m.id}" style="font-size:10px;padding:2px 6px;background:none;border:1px solid var(--border);border-radius:3px;cursor:pointer;color:#c0392b;" ${m.role === 'owner' ? 'disabled style="opacity:0.3;"' : ''}>移除</button>
          </div>
        </div>`
      ).join('');

      container.querySelectorAll('.team-role-select').forEach((sel) => {
        sel.addEventListener('change', async () => {
          const id = sel.getAttribute('data-id');
          const role = sel.value;
          try {
            await api(`/api/team/members/${id}/role`, 'PUT', { role });
            toast('角色已更新');
            loadTeamData();
          } catch (e) { toast('更新失败: ' + (e.message || '网络错误')); }
        });
      });
      container.querySelectorAll('.team-remove-btn').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const id = btn.getAttribute('data-id');
          if (!confirm('确定移除该成员？')) return;
          try {
            await api(`/api/team/members/${id}`, 'DELETE');
            toast('成员已移除');
            loadTeamData();
          } catch (e) { toast('移除失败: ' + (e.message || '网络错误')); }
        });
      });
    }

    async function teamInviteMember() {
      const name = document.getElementById('teamInviteName').value.trim();
      const email = document.getElementById('teamInviteEmail').value.trim();
      if (!name || !email) { toast('请输入姓名和邮箱'); return; }
      try {
        await api('/api/team/members/invite', 'POST', { name, email, role: 'developer' });
        toast('✅ 邀请已发送');
        document.getElementById('teamInviteName').value = '';
        document.getElementById('teamInviteEmail').value = '';
        loadTeamData();
      } catch (e) { toast('邀请失败: ' + (e.message || '网络错误')); }
    }

    function renderTeamTasks() {
      const container = document.getElementById('teamTasksList');
      let tasks = _teamData?.team?.tasks || [];
      if (_teamTaskFilter) tasks = tasks.filter((t) => t.status === _teamTaskFilter);
      if (!tasks.length) {
        container.innerHTML = '<div class="muted" style="font-size:11px;padding:20px;text-align:center;">暂无任务</div>';
        return;
      }
      const statusColors = { todo: '#7f8c8d', 'in-progress': '#3498db', review: '#e67e22', done: '#2d5a3d' };
      const statusLabels = { todo: '待办', 'in-progress': '进行中', review: '评审', done: '完成' };
      container.innerHTML = tasks.map((t) =>
        `<div style="padding:8px;border-bottom:1px solid var(--border);font-size:11px;">
          <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:4px;">
            <span style="font-weight:600;flex:1;">${escapeHtml(t.title)}</span>
            <span style="font-size:10px;padding:2px 6px;border-radius:3px;background:${statusColors[t.status]}20;color:${statusColors[t.status]};font-weight:600;">${statusLabels[t.status]}</span>
          </div>
          ${t.description ? `<div style="font-size:10px;color:var(--muted);margin-bottom:4px;">${escapeHtml(t.description.slice(0, 100))}</div>` : ''}
          <div style="display:flex;gap:4px;align-items:center;font-size:10px;color:var(--muted);">
            <span>👤 ${t.createdBy}</span>
            <span>·</span>
            <span>${new Date(t.updatedAt).toLocaleDateString('zh-CN')}</span>
            ${t.comments?.length ? `<span>· 💬 ${t.comments.length}</span>` : ''}
            <select class="team-task-status" data-id="${t.id}" style="margin-left:auto;font-size:10px;padding:2px 4px;border:1px solid var(--border);border-radius:3px;background:var(--card);color:var(--ink);">
              <option value="todo" ${t.status === 'todo' ? 'selected' : ''}>待办</option>
              <option value="in-progress" ${t.status === 'in-progress' ? 'selected' : ''}>进行中</option>
              <option value="review" ${t.status === 'review' ? 'selected' : ''}>评审</option>
              <option value="done" ${t.status === 'done' ? 'selected' : ''}>完成</option>
            </select>
            <button class="team-task-delete" data-id="${t.id}" style="font-size:10px;padding:2px 6px;background:none;border:1px solid var(--border);border-radius:3px;cursor:pointer;color:#c0392b;">删除</button>
          </div>
        </div>`
      ).join('');

      container.querySelectorAll('.team-task-status').forEach((sel) => {
        sel.addEventListener('change', async () => {
          const id = sel.getAttribute('data-id');
          const status = sel.value;
          try {
            await api(`/api/team/tasks/${id}`, 'PUT', { status });
            toast('任务状态已更新');
            loadTeamData();
          } catch (e) { toast('更新失败: ' + (e.message || '网络错误')); }
        });
      });
      container.querySelectorAll('.team-task-delete').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const id = btn.getAttribute('data-id');
          if (!confirm('确定删除该任务？')) return;
          try {
            await api(`/api/team/tasks/${id}`, 'DELETE');
            toast('任务已删除');
            loadTeamData();
          } catch (e) { toast('删除失败: ' + (e.message || '网络错误')); }
        });
      });
    }

    async function teamCreateTask() {
      const title = document.getElementById('teamTaskTitle').value.trim();
      if (!title) { toast('请输入任务标题'); return; }
      try {
        await api('/api/team/tasks', 'POST', { title, createdBy: '当前用户', status: 'todo' });
        toast('✅ 任务已创建');
        document.getElementById('teamTaskTitle').value = '';
        loadTeamData();
      } catch (e) { toast('创建失败: ' + (e.message || '网络错误')); }
    }

    /* ========== P0-3: 能力中心（v7.2 新能力前端接线）========== */
    let _capabilitiesBound = false;
    function bindCapabilitiesOnce() {
      if (_capabilitiesBound) return;
      _capabilitiesBound = true;
      document.getElementById('capVoiceBtn')?.addEventListener('click', runCapabilityVoice);
      document.getElementById('capVoiceInput')?.addEventListener('keydown', (e) => { if (e.key === 'Enter') runCapabilityVoice(); });
      document.getElementById('capKnowledgeSearchBtn')?.addEventListener('click', runCapabilityKnowledge);
      document.getElementById('capKnowledgeQuery')?.addEventListener('keydown', (e) => { if (e.key === 'Enter') runCapabilityKnowledge(); });
      document.getElementById('capPluginsBtn')?.addEventListener('click', loadCapabilitiesPlugins);
    }

    async function runCapabilityVoice() {
      const input = document.getElementById('capVoiceInput');
      const out = document.getElementById('capVoiceResult');
      const text = (input?.value || '').trim();
      if (!text) { if (out) out.textContent = '请输入语音指令文本'; return; }
      if (out) out.textContent = '解析中…';
      try {
        const d = await apiVoiceParse(text);
        if (!d.ok) { if (out) out.textContent = '解析失败: ' + (d.error || ''); return; }
        const c = d.command || {};
        if (out) out.textContent = '→ ' + (c.type || '?') + (c.params && Object.keys(c.params).length ? ' 参数: ' + JSON.stringify(c.params) : '') + '  置信度: ' + (c.confidence ?? '?');
      } catch (e) { if (out) out.textContent = '请求失败: ' + (e.message || '网络错误'); }
    }

    async function runCapabilityKnowledge() {
      const input = document.getElementById('capKnowledgeQuery');
      const out = document.getElementById('capKnowledgeResult');
      const query = (input?.value || '').trim();
      if (!query) { if (out) out.innerHTML = '<div class="muted">请输入搜索关键词</div>'; return; }
      if (out) out.innerHTML = '<div class="muted">搜索中…</div>';
      try {
        const d = await apiKnowledgeSearch(query);
        if (!d.ok) { if (out) out.innerHTML = '<div>搜索失败: ' + (d.error || '') + '</div>'; return; }
        const list = d.results || [];
        if (!list.length) { if (out) out.innerHTML = '<div class="muted">未找到匹配资料</div>'; return; }
        if (out) out.innerHTML = list.map((r) => {
          const t = r.document?.title || r.title || '未命名';
          const id = r.document?.id || r.id || '';
          return '<div style="padding:3px 0;border-bottom:1px solid var(--border,#eee);">📄 ' + t +
            (id ? ' <span style="color:var(--muted);font-size:10px;">' + id.slice(0, 18) + '</span>' : '') + '</div>';
        }).join('');
      } catch (e) { if (out) out.innerHTML = '<div>请求失败: ' + (e.message || '网络错误') + '</div>'; }
    }

    async function loadCapabilitiesPlugins() {
      const out = document.getElementById('capPluginsResult');
      if (!out) return;
      out.innerHTML = '<div class="muted">加载中…</div>';
      try {
        const d = await apiPluginsMarket('', '');
        if (!d.ok) { out.innerHTML = '<div>加载失败: ' + (d.error || '') + '</div>'; return; }
        const list = d.plugins || [];
        if (!list.length) { out.innerHTML = '<div class="muted">插件市场为空</div>'; return; }
        out.innerHTML = list.slice(0, 15).map((p) =>
          '<div style="padding:3px 0;border-bottom:1px solid var(--border,#eee);">🧩 ' + (p.name || p.id) +
          ' <span style="color:var(--muted);font-size:10px;">v' + (p.version || '?') + '</span>' +
          '<div style="font-size:10px;color:var(--muted);">' + (p.description || '').slice(0, 40) + '</div></div>'
        ).join('') + (list.length > 15 ? '<div class="muted" style="font-size:10px;margin-top:4px;">…共 ' + list.length + ' 个</div>' : '');
      } catch (e) { out.innerHTML = '<div>请求失败: ' + (e.message || '网络错误') + '</div>'; }
    }

    /* ========== P1-1: ghost text 补全（记忆编辑器）========== */
    let _ghostTimer = null;
    let _ghostSuggestion = '';
    let _ghostBound = false;

    function bindGhostTextOnce() {
      if (_ghostBound) return;
      _ghostBound = true;
      const editor = document.getElementById('memLongEditor');
      const bar = document.getElementById('memGhostBar');
      if (!editor || !bar) return;
      editor.addEventListener('input', () => {
        clearTimeout(_ghostTimer);
        _ghostTimer = setTimeout(() => requestGhost(editor), 350);
      });
      editor.addEventListener('keydown', (e) => {
        if (e.key === 'Tab' && _ghostSuggestion) {
          e.preventDefault();
          acceptGhost(editor);
        } else if (e.key === 'Escape') {
          clearGhost();
        }
      });
      editor.addEventListener('blur', () => setTimeout(clearGhost, 250));
      // 编辑框显示时绑定一次
      document.getElementById('memLongEditor')?.addEventListener('focus', () => { /* 已绑定 */ });
    }

    async function requestGhost(editor) {
      const content = editor.value;
      const bar = document.getElementById('memGhostBar');
      if (!content.trim() || content.length < 10) { clearGhost(); return; }
      try {
        const d = await apiCompletion('memory-note.md', content, { language: 'markdown', mode: 'quick' });
        if (d.ok && Array.isArray(d.suggestions) && d.suggestions.length) {
          const t = d.suggestions[0].text || '';
          if (t && !content.endsWith(t)) {
            _ghostSuggestion = t;
            document.getElementById('memGhostText').textContent = t.slice(0, 200);
            bar.style.display = 'block';
          } else { clearGhost(); }
        } else { clearGhost(); }
      } catch { clearGhost(); }
    }

    function acceptGhost(editor) {
      if (!_ghostSuggestion) return;
      const cur = editor.selectionStart ?? editor.value.length;
      const end = editor.selectionEnd ?? cur;
      editor.value = editor.value.slice(0, cur) + _ghostSuggestion + editor.value.slice(end);
      const pos = cur + _ghostSuggestion.length;
      editor.selectionStart = editor.selectionEnd = pos;
      try { editor.dispatchEvent(new Event('input')); } catch {}
      clearGhost();
    }

    function clearGhost() {
      _ghostSuggestion = '';
      const bar = document.getElementById('memGhostBar');
      if (bar) bar.style.display = 'none';
    }

/* ========== 电脑连接状态（v8.4.0：未连接灰 / 本地电脑绿 / 云电脑蓝） ========== */
(function () {
  const LS = { mode: 'fh.pc.mode', cloudUrl: 'fh.pc.cloudUrl', token: 'fh.pc.token', deviceId: 'fh.pc.deviceId', devicePinned: 'fh.pc.devicePinned' };
  function get(k, d) { try { return localStorage.getItem(k) || d; } catch (e) { return d; } }
  function set(k, v) { try { localStorage.setItem(k, v); } catch (e) {} }
  const state = { local: false, cloud: false, checking: false };

  async function checkLocal() {
    try {
      const ctrl = new AbortController();
      const t = setTimeout(() => ctrl.abort(), 4000);
      const res = await fetch('/api/health', { signal: ctrl.signal, cache: 'no-store' });
      clearTimeout(t);
      state.local = res.ok;
    } catch (e) { state.local = false; }
  }

  async function checkCloud() {
    try {
      // v8.8.2：默认走自研云中转 fhrelay；历史版本误存 /fhcode（另一条需鉴权链路）自动迁移纠正
      let base = get(LS.cloudUrl, 'https://api.klai.top/fhrelay');
      if (/api\.klai\.top\/fhcode(\/|$)/.test(base)) { base = 'https://api.klai.top/fhrelay'; set(LS.cloudUrl, base); }
      base = base.replace(/\/+$/, '');
      const token = get(LS.token, '');
      const ctrl = new AbortController();
      const t = setTimeout(() => ctrl.abort(), 6000);
      const res = await fetch(base + '/api/bridge/devices', {
        signal: ctrl.signal, cache: 'no-store',
        headers: token ? { Authorization: 'Bearer ' + token } : {}
      });
      clearTimeout(t);
      if (!res.ok) {
        // 401 = 请求已穿透到家里电脑 fhcode（仅 Token 鉴权未过），通道本身是通的；
        // relay 隧道断开时返回 502/503「家里电脑未连接」——只有这两种才算未连接
        state.cloud = res.status === 401;
        return;
      }
      const data = await res.json().catch(() => null);
      state.cloud = !!(data && Array.isArray(data.devices));
      // v8.8.7：本地访问（localhost/127）时不做云端设备覆盖，避免本地控制台误选云端设备；
      // 本地任务经相对地址由本机 serve 执行，无需云端设备选择。
      const isLocalAccess = /^(localhost|127\.0\.0\.1|\[::1\])(:|$)/.test(location.host);
      if (!isLocalAccess) {
        // v8.8.6 设备校准：未手动固定时优选「云端服务器」设备
        try {
          const devs = data && Array.isArray(data.devices) ? data.devices : [];
          if (devs.length) {
            const online = devs.filter((x) => x && x.status === 'online');
            const server = online.find((x) => (x.name || '').indexOf('云端') >= 0) ||
                           devs.find((x) => (x.name || '').indexOf('云端') >= 0);
            const cur = devs.some((x) => x && x.deviceId === get(LS.deviceId, ''));
            const pinned = get(LS.devicePinned, '') === '1';
            const target = (!pinned && server) || (!cur ? (server || online[0] || devs[0]) : null);
            const devEl = document.getElementById('cloudDeviceInput');
            if (target && target.deviceId !== get(LS.deviceId, '')) {
              set(LS.deviceId, target.deviceId);
              if (devEl) devEl.value = target.deviceId;
            }
          }
        } catch (e) { /* ignore */ }
      }
    } catch (e) { state.cloud = false; }
  }

  function render() {
    const pills = [document.getElementById('connPill'), document.getElementById('pcConnDot')];
    let label = '● 未连接', cls = 'off';
    if (state.local) { label = '● 本地电脑'; cls = 'local'; }
    else if (state.cloud) { label = '● 云电脑'; cls = 'cloud'; }
    pills.forEach(function (p) { if (p) { p.className = 'conn-pill ' + cls; p.textContent = label; } });
    const ls = document.getElementById('pcLocalState');
    const portText = location.port || (location.protocol === 'https:' ? '443' : '80');
    const portEl = document.getElementById('pcLocalPort');
    if (portEl) portEl.textContent = portText;
    if (ls) ls.textContent = state.local ? '✅ 本地服务正常（端口 ' + portText + '）' : '❌ 本地服务未响应';
    const cs = document.getElementById('pcCloudState');
    if (cs) cs.textContent = state.cloud ? '✅ 云电脑通道可用（' + (get(LS.cloudUrl, '').replace(/^https?:\/\//, '').split('/')[0] || '云端') + '）' : '❌ 云电脑通道未连接（检查地址/Token/CORS）';
  }

  async function checkAll() {
    if (state.checking) return;
    state.checking = true;
    await Promise.all([checkLocal(), checkCloud()]);
    state.checking = false;
    render();
  }

  function bind() {
    const pill = document.getElementById('connPill');
    if (pill) pill.addEventListener('click', function () {
      const nav = document.querySelector('.topbar-nav-item[data-nav="nodes"]') || document.querySelector('.sidebar-icon[data-nav="nodes"]');
      if (nav) nav.click();
    });
    const testLocal = document.getElementById('pcLocalTestBtn');
    if (testLocal) testLocal.addEventListener('click', async function () {
      const ls = document.getElementById('pcLocalState');
      if (ls) ls.textContent = '检测中…';
      await checkLocal(); render();
    });
    const testCloud = document.getElementById('pcCloudTestBtn');
    if (testCloud) testCloud.addEventListener('click', async function () {
      const cs = document.getElementById('pcCloudState');
      if (cs) cs.textContent = '检测中…';
      await checkCloud(); render();
    });
    const saveCloud = document.getElementById('pcCloudSaveBtn');
    if (saveCloud) saveCloud.addEventListener('click', async function () {
      const urlEl = document.getElementById('cloudUrlInput');
      const tokEl = document.getElementById('cloudTokenInput');
      const devEl = document.getElementById('cloudDeviceInput');
      const u = urlEl ? urlEl.value.trim() : '';
      if (!u) { const cs = document.getElementById('pcCloudState'); if (cs) { cs.textContent = '请填写云端地址'; } return; }
      set(LS.cloudUrl, u);
      set(LS.token, tokEl ? tokEl.value.trim() : '');
      set(LS.deviceId, devEl ? devEl.value.trim() : '');
      set(LS.devicePinned, '1');
      const cs = document.getElementById('pcCloudState');
      if (cs) cs.textContent = '检测中…';
      await checkCloud(); render();
      const s2 = document.getElementById('pcCloudState');
      if (s2) s2.textContent += state.cloud ? '（已保存）' : '（已保存，暂未连通）';
    });
    // 指令历史（v8.4.2：拉取云端本设备指令记录）
    const histBtn = document.getElementById('pcCloudHistoryBtn');
    if (histBtn) histBtn.addEventListener('click', async function () {
      const box = document.getElementById('pcCloudHistoryBox');
      if (!box) return;
      if (box.style.display !== 'none') { box.style.display = 'none'; return; }
      const base = get(LS.cloudUrl, 'https://api.klai.top/fhcode').replace(/\/+$/, '');
      const token = get(LS.token, '');
      const dev = get(LS.deviceId, '');
      box.style.display = 'block';
      box.textContent = '加载中…';
      try {
        const ctrl = new AbortController();
        const t = setTimeout(() => ctrl.abort(), 8000);
        const res = await fetch(base + '/api/bridge/commands' + (dev ? '?deviceId=' + encodeURIComponent(dev) : ''), {
          signal: ctrl.signal, cache: 'no-store',
          headers: token ? { Authorization: 'Bearer ' + token } : {}
        });
        clearTimeout(t);
        if (!res.ok) { box.textContent = '❌ 拉取失败：HTTP ' + res.status; return; }
        const data = await res.json().catch(() => null);
        const cmds = (data && data.commands) || [];
        if (!cmds.length) { box.textContent = '暂无指令记录'; return; }
        const statusMap = { queued: '⏳ 排队', running: '⚙️ 执行中', done: '✅ 完成', failed: '❌ 失败', refused: '🚫 拒绝', paused: '⏸️ 暂停' };
        box.innerHTML = cmds.slice(0, 30).map(function (c) {
          const st = statusMap[c.status] || c.status;
          const tx = (c.text || '').length > 60 ? c.text.slice(0, 60) + '…' : c.text;
          return '<div style="padding:6px;border-bottom:1px solid rgba(127,127,127,.15);"><div>' + tx + '</div><div style="color:var(--muted);font-size:11px;">' + st + ' · ' + String(c.createdAt || '').replace('T', ' ').slice(5, 19) + '</div></div>';
        }).join('');
      } catch (e) { box.textContent = '❌ 加载失败：' + e.message; }
    });
    // 回填配置
    const urlEl = document.getElementById('cloudUrlInput');
    if (urlEl) urlEl.value = get(LS.cloudUrl, 'https://api.klai.top/fhcode');
    const tokEl = document.getElementById('cloudTokenInput');
    if (tokEl) tokEl.value = get(LS.token, '');
    const devEl = document.getElementById('cloudDeviceInput');
    if (devEl) devEl.value = get(LS.deviceId, '');
    // 启动检测 + 30s 心跳
    checkAll();
    setInterval(checkAll, 30000);
    // 任务列表状态轻量轮询：有活动任务时每 5 秒增量刷新，让运行/完成/停止及时可见
    setInterval(refreshTaskListStatuses, 5000);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', bind);
  } else {
    bind();
  }
})();

/* ============================================================
 * v8.8.0 定时任务（Routines）面板
 * 与「自动化」页（指令模板，手动一键发起）不同：这里管的是
 * cron 定时调度任务，需 `fhcode serve` 常驻才会自动触发。
 * 执行受三级规则引擎门控：硬红线恒拦截，ask 级挂起到待审批。
 * ========================================================== */
(function () {
  const ROUTINE_STATE_LABEL = {
    idle: '空闲',
    running: '执行中',
    failed: '上次失败',
    done: '已完成',
  };

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => (
      { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
    ));
  }

  function fmtTime(iso) {
    if (!iso) return '—';
    try {
      return new Date(iso).toLocaleString('zh-CN', { hour12: false });
    } catch {
      return iso;
    }
  }

  function renderRoutines(routines) {
    const list = document.getElementById('routinesList');
    const count = document.getElementById('routinesCount');
    if (!list) return;
    if (count) count.textContent = String(routines.length);

    if (!routines.length) {
      list.innerHTML =
        '<div class="muted" style="text-align:center;padding:30px;font-size:12px;">暂无定时任务<br/>' +
        '<span style="font-size:11px;">点「+ 新建」创建 cron 任务，需 fhcode serve 常驻才会自动触发</span></div>';
      return;
    }

    list.innerHTML = routines
      .map((r) => {
        const st = r.state || {};
        const status = st.status || 'idle';
        const label = ROUTINE_STATE_LABEL[status] || status;
        const act = r.action || {};
        const content = act.type === 'command' ? act.command : act.goal;
        const kindBadge =
          act.type === 'command'
            ? '<span class="badge" style="background:#4a6fa5;">shell</span>'
            : `<span class="badge" style="background:#2d5a3d;">AI${act.tier ? ' · ' + esc(act.tier) : ''}</span>`;
        return (
          '<div class="card" data-routine-id="' + esc(r.id) + '" style="padding:9px;margin-bottom:8px;border:1px solid var(--border);border-radius:6px;">' +
            '<div style="display:flex;align-items:flex-start;justify-content:space-between;gap:8px;">' +
              '<div style="flex:1;min-width:0;">' +
                '<div style="font-size:12px;font-weight:600;display:flex;align-items:center;gap:6px;">' +
                  esc(r.name || '未命名') + kindBadge +
                  (r.enabled ? '' : '<span class="badge" style="background:#888;">已停用</span>') +
                '</div>' +
                '<div class="muted" style="font-size:10px;margin-top:3px;font-family:var(--mono);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" title="' + esc(content) + '">' +
                  esc(content || '') +
                '</div>' +
                '<div class="muted" style="font-size:10px;margin-top:3px;">' +
                  'cron <code>' + esc((r.trigger || {}).expr || '') + '</code> · ' +
                  '上次 ' + fmtTime(st.lastRunAt) + ' · 下次 ' + fmtTime(st.nextRunAt) +
                '</div>' +
                (st.lastError
                  ? '<div style="font-size:10px;color:#c0392b;margin-top:3px;">⚠ ' + esc(String(st.lastError).slice(0, 120)) + '</div>'
                  : '') +
              '</div>' +
              '<div style="display:flex;flex-direction:column;gap:4px;flex-shrink:0;">' +
                '<button class="ghost-btn r-run" style="font-size:10px;padding:3px 7px;" title="立即执行一次">▶</button>' +
                '<button class="ghost-btn r-toggle" style="font-size:10px;padding:3px 7px;" title="' + (r.enabled ? '停用' : '启用') + '">' + (r.enabled ? '⏸' : '▶') + '</button>' +
                '<button class="ghost-btn r-del" style="font-size:10px;padding:3px 7px;color:#c0392b;" title="删除">🗑</button>' +
              '</div>' +
            '</div>' +
          '</div>'
        );
      })
      .join('');

    list.querySelectorAll('[data-routine-id]').forEach((card) => {
      const id = card.getAttribute('data-routine-id');
      const on = (sel, fn) => {
        const el = card.querySelector(sel);
        if (el) el.addEventListener('click', (e) => { e.stopPropagation(); fn(); });
      };
      on('.r-run', () => runRoutineNow(id));
      on('.r-toggle', () => toggleRoutine(id));
      on('.r-del', () => deleteRoutine(id));
    });
  }

  function renderApprovals(items) {
    const box = document.getElementById('approvalsList');
    const count = document.getElementById('approvalsCount');
    if (!box) return;
    const pendings = (items || []).filter((i) => i.status === 'pending');
    if (count) count.textContent = String(pendings.length);

    if (!pendings.length) {
      box.innerHTML = '<div class="muted" style="font-size:11px;text-align:center;padding:12px;">无待审批</div>';
      return;
    }
    box.innerHTML = pendings
      .map(
        (a) =>
          '<div data-approval-id="' + esc(a.id) + '" style="padding:6px;margin-bottom:5px;border:1px solid var(--border);border-radius:5px;font-size:11px;">' +
            '<div style="display:flex;justify-content:space-between;gap:6px;align-items:flex-start;">' +
              '<div style="flex:1;min-width:0;">' +
                '<div style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" title="' + esc(a.reason) + '">' + esc(a.reason || a.action) + '</div>' +
                '<div class="muted" style="font-size:10px;margin-top:2px;">' + fmtTime(a.requestedAt) + '</div>' +
              '</div>' +
              '<div style="display:flex;gap:4px;flex-shrink:0;">' +
                '<button class="ghost-btn a-ok" style="font-size:10px;padding:2px 6px;background:#2d5a3d;color:#fff;">批准</button>' +
                '<button class="ghost-btn a-no" style="font-size:10px;padding:2px 6px;">拒绝</button>' +
              '</div>' +
            '</div>' +
          '</div>',
      )
      .join('');

    box.querySelectorAll('[data-approval-id]').forEach((row) => {
      const id = row.getAttribute('data-approval-id');
      const ok = row.querySelector('.a-ok');
      const no = row.querySelector('.a-no');
      if (ok) ok.addEventListener('click', () => decideApproval(id, true));
      if (no) no.addEventListener('click', () => decideApproval(id, false));
    });
  }

  async function loadRoutines() {
    try {
      const res = await api('/api/routines');
      renderRoutines((res && res.routines) || []);
    } catch (e) {
      const list = document.getElementById('routinesList');
      if (list) list.innerHTML = '<div class="muted" style="text-align:center;padding:20px;font-size:11px;">加载失败：' + esc(e.message) + '</div>';
    }
    try {
      const res = await api('/api/routines/approvals');
      renderApprovals((res && res.approvals) || []);
    } catch {
      /* 审批箱不可用时静默 */
    }
  }

  async function runRoutineNow(id) {
    toast('正在执行…');
    try {
      const res = await api('/api/routines/' + id + '/run', 'POST');
      const out = (res && res.result && res.result.output) || '';
      toast(out ? '执行完成：' + String(out).slice(0, 80) : '执行完成');
    } catch (e) {
      toast('执行失败：' + e.message);
    }
    loadRoutines();
  }

  async function toggleRoutine(id) {
    try {
      const list = document.getElementById('routinesList');
      const card = list && list.querySelector('[data-routine-id="' + id + '"]');
      const cur = card && card.querySelector('.r-toggle');
      const title = cur ? cur.getAttribute('title') : '';
      const enable = title === '启用';
      const res = await api('/api/routines/' + id + '/enable', 'POST', { enabled: enable });
      toast(res && res.enabled ? '已启用' : '已停用');
    } catch (e) {
      toast('操作失败：' + e.message);
    }
    loadRoutines();
  }

  async function deleteRoutine(id) {
    if (!confirm('确定删除该定时任务？此操作不可撤销。')) return;
    try {
      await api('/api/routines/' + id, 'DELETE');
      toast('已删除');
    } catch (e) {
      toast('删除失败：' + e.message);
    }
    loadRoutines();
  }

  async function decideApproval(id, approve) {
    try {
      const res = await api('/api/approvals/' + id + '/decide', 'POST', { approve });
      if (res && res.ok === false) toast('裁决失败：' + (res.error || '未知原因'));
      else toast(approve ? '已批准' : '已拒绝');
    } catch (e) {
      toast('裁决失败：' + e.message);
    }
    loadRoutines();
  }

  async function saveRoutine() {
    const name = document.getElementById('routineName').value.trim();
    const cron = document.getElementById('routineCron').value.trim();
    const kind = document.getElementById('routineKind').value;
    const content = document.getElementById('routineContent').value.trim();
    const tier = document.getElementById('routineTier').value;

    if (!cron) return toast('请填写 cron 表达式');
    if (!content) return toast('请填写任务内容');

    const body = { name: name || '未命名任务', cron };
    if (kind === 'command') body.command = content;
    else { body.goal = content; if (tier) body.tier = tier; }

    try {
      const res = await api('/api/routines', 'POST', body);
      if (res && res.ok === false) {
        toast('创建失败：' + (res.error || '未知原因'));
        return;
      }
      toast('已创建定时任务');
      document.getElementById('routinesNewForm').style.display = 'none';
      document.getElementById('routineContent').value = '';
      document.getElementById('routineName').value = '';
      loadRoutines();
    } catch (e) {
      toast('创建失败：' + e.message);
    }
  }

  function bindRoutinesUI() {
    if (window._routinesUIInited) return;
    const newBtn = document.getElementById('routinesNewBtn');
    if (!newBtn) return;
    window._routinesUIInited = true;

    newBtn.addEventListener('click', () => {
      const form = document.getElementById('routinesNewForm');
      form.style.display = form.style.display === 'none' ? 'block' : 'none';
    });
    document.getElementById('routinesRefreshBtn').addEventListener('click', loadRoutines);
    document.getElementById('routineSaveBtn').addEventListener('click', saveRoutine);
    document.getElementById('routineCancelBtn').addEventListener('click', () => {
      document.getElementById('routinesNewForm').style.display = 'none';
    });
  }

  // 切到该 tab 时才加载，避免首屏无谓请求
  window.addEventListener('fhcode:tab-shown', (e) => {
    if (e && e.detail === 'routines') {
      bindRoutinesUI();
      loadRoutines();
    }
  });
  // 兜底：若事件未派发，进入面板时直接绑定
  document.addEventListener('DOMContentLoaded', bindRoutinesUI);
})();

/* ============================================================
 * v8.8.0 业务画像可视化
 * 数据源：GET /api/memory/profile（与 CLI `fhcode memory profile` 同源）
 * 展示：累计任务 / 时间跨度 / 高频领域（带条形可视化）/ 关键决策 /
 *       产物 / 用户偏好 / 最近任务
 * ========================================================== */
(function () {
  function esc2(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => (
      { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
    ));
  }

  function fmtDate(iso) {
    if (!iso) return '—';
    try {
      return new Date(iso).toLocaleDateString('zh-CN');
    } catch {
      return iso;
    }
  }

  function listBlock(title, items, empty) {
    if (!items || !items.length) {
      return (
        '<div style="margin-bottom:12px;">' +
          '<div style="font-size:12px;font-weight:600;margin-bottom:5px;">' + esc2(title) + '</div>' +
          '<div class="muted" style="font-size:11px;">' + esc2(empty || '暂无') + '</div>' +
        '</div>'
      );
    }
    return (
      '<div style="margin-bottom:12px;">' +
        '<div style="font-size:12px;font-weight:600;margin-bottom:5px;">' + esc2(title) +
          ' <span class="muted" style="font-weight:400;">(' + items.length + ')</span></div>' +
        '<ul style="margin:0;padding-left:16px;font-size:11px;line-height:1.7;">' +
          items.slice(0, 8).map((x) => '<li style="word-break:break-all;">' + esc2(x) + '</li>').join('') +
        '</ul>' +
        (items.length > 8 ? '<div class="muted" style="font-size:10px;">+' + (items.length - 8) + ' 条更多</div>' : '') +
      '</div>'
    );
  }

  async function loadBusinessProfile() {
    const box = document.getElementById('profilePanel');
    if (!box) return;
    try {
      const res = await api('/api/memory/profile');
      const p = (res && res.profile) || null;
      if (!res || res.ok === false) throw new Error((res && res.error) || '接口返回失败');
      if (!p || !p.totalTasks) {
        box.innerHTML =
          '<div class="muted" style="text-align:center;padding:20px;font-size:12px;">还没有沉淀任何项目记忆<br/>' +
          '<span style="font-size:11px;">跑过任务后，AI 的决策与产出会自动沉淀并在这里汇总</span></div>';
        return;
      }

      // 高频领域做条形可视化（取前 8，按次数降序）
      let domainsHtml = '';
      const doms = (p.topDomains || []).slice(0, 8);
      if (doms.length) {
        const max = doms[0].count || 1;
        domainsHtml =
          '<div style="margin-bottom:12px;">' +
            '<div style="font-size:12px;font-weight:600;margin-bottom:5px;">🔥 高频领域' +
              ' <span class="muted" style="font-weight:400;">(共 ' + (p.topDomains || []).length + ')</span></div>' +
            '<div style="display:flex;flex-direction:column;gap:3px;">' +
              doms.map((d) => {
                const pct = Math.max(4, Math.round(((d.count || 0) / max) * 100));
                return (
                  '<div style="display:flex;align-items:center;gap:6px;font-size:11px;">' +
                    '<span style="width:88px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" title="' + esc2(d.tag) + '">' + esc2(d.tag) + '</span>' +
                    '<span style="flex:1;height:8px;background:rgba(45,90,61,0.12);border-radius:4px;overflow:hidden;">' +
                      '<span style="display:block;height:100%;width:' + pct + '%;background:#2d5a3d;"></span>' +
                    '</span>' +
                    '<span style="width:26px;text-align:right;color:var(--muted,#777);">' + (d.count || 0) + '</span>' +
                  '</div>'
                );
              }).join('') +
            '</div>' +
          '</div>';
      }

      box.innerHTML =
        '<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(120px,1fr));gap:10px;margin-bottom:14px;">' +
          '<div class="card" style="padding:10px;"><div class="muted" style="font-size:11px;">累计任务</div>' +
            '<div style="font-size:20px;font-weight:600;">' + p.totalTasks + '</div></div>' +
          '<div class="card" style="padding:10px;"><div class="muted" style="font-size:11px;">时间跨度</div>' +
            '<div style="font-size:13px;font-weight:500;margin-top:4px;">' + fmtDate(p.firstAt) + ' → ' + fmtDate(p.lastAt) + '</div></div>' +
          '<div class="card" style="padding:10px;"><div class="muted" style="font-size:11px;">关键决策</div>' +
            '<div style="font-size:20px;font-weight:600;">' + ((p.keyDecisions || []).length) + '</div></div>' +
          '<div class="card" style="padding:10px;"><div class="muted" style="font-size:11px;">产物</div>' +
            '<div style="font-size:20px;font-weight:600;">' + ((p.artifacts || []).length) + '</div></div>' +
        '</div>' +
        domainsHtml +
        listBlock('💡 关键决策', p.keyDecisions, '暂无沉淀的决策') +
        listBlock('📦 产物', p.artifacts, '暂无产物记录') +
        listBlock('🧭 用户偏好', p.userPreferences, '暂无偏好记录') +
        listBlock('🕐 最近任务', p.recentGoals, '暂无任务记录');
    } catch (e) {
      box.innerHTML = '<div class="muted" style="text-align:center;padding:20px;font-size:12px;">画像加载失败：' + esc2(e.message) + '</div>';
    }
  }

  function bindProfileUI() {
    if (window._profileUIInited) return;
    const btn = document.getElementById('profileRefreshBtn');
    if (!btn) return;
    window._profileUIInited = true;
    btn.addEventListener('click', loadBusinessProfile);
    loadBusinessProfile();
  }

  document.addEventListener('DOMContentLoaded', bindProfileUI);
  // 切到记忆页时刷新
  window.addEventListener('fhcode:view-shown', (e) => {
    if (e && e.detail === 'memory') bindProfileUI();
  });
})();
