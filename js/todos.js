/* 待办、提醒和系统通知入口 */
(function (global) {
  'use strict';

  var bridge = global.RuibuReminders;
  var ios = global.RuibuMobile && global.RuibuMobile.platform === 'ios' ? global.RuibuMobile : null;
  var list = document.getElementById('todo-list');
  var permissions = document.getElementById('todo-permissions');
  var format = new Intl.DateTimeFormat('zh-CN', {
    year: 'numeric', month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false
  });
  var started = false;
  var filter = 'all';
  var completeOpen = false;
  var refreshing = Promise.resolve();
  var timer = 0;
  var lastPayload;

  function element(tag, text, className) {
    var el = document.createElement(tag);
    if (text) el.textContent = text;
    if (className) el.className = className;
    return el;
  }

  function button(text, className, onClick) {
    var el = element('button', text, className);
    el.type = 'button';
    el.addEventListener('click', onClick);
    return el;
  }

  function renderPermissions() {
    permissions.replaceChildren();
    if (bridge) {
      var settings = JSON.parse(bridge.status());
      if (!settings.notifications) {
        permissions.append(element('span', '开启通知后，待办到点会使用系统闹铃通道。'),
          button('开启通知', 'todo-link', function () { bridge.openSettings('notifications'); }));
      } else if (!settings.exact) {
        permissions.append(element('span', '系统可能延后提醒。开启「闹钟和提醒」可按设定时间提醒。'),
          button('允许准时提醒', 'todo-link', function () { bridge.openSettings('exact'); }));
      } else if (settings.fullscreen === false) {
        permissions.append(element('span', '允许全屏提醒后，可在锁屏时展示待办弹窗。'),
          button('允许全屏提醒', 'todo-link', function () { bridge.openSettings('fullscreen'); }));
      } else {
        permissions.append(button('闹铃声音与通知设置', 'todo-link', function () { bridge.openSettings('notifications'); }));
      }
    } else if (ios) {
      permissions.append(element('span', '请允许 RUIBU 通知，并在系统设置中开启声音和横幅。'),
        button('设置通知', 'todo-link', async function () {
          try { await ios.request('remindersPermission'); refresh(); }
          catch (error) { UI.toast('无法打开通知设置'); }
        }));
    } else {
      permissions.append(element('span', '保留 RUIBU 运行，才能收到此设备上的到点提醒。'));
    }
    permissions.hidden = !permissions.childElementCount;
  }

  function dateKey(date) {
    var pad = function (value) { return String(value).padStart(2, '0'); };
    return date.getFullYear() + '-' + pad(date.getMonth() + 1) + '-' + pad(date.getDate());
  }

  function offsetDate(days) {
    var date = new Date();
    date.setDate(date.getDate() + days);
    return dateKey(date);
  }

  function taskDate(task) {
    return task.dueDate === undefined ? (task.dueAt ? dateKey(new Date(task.dueAt)) : '') : task.dueDate || '';
  }

  function dateTitle(date) {
    if (!date) return '未安排日期';
    if (date === dateKey(new Date())) return '今天';
    if (date === offsetDate(1)) return '明天';
    var d = new Date(date + 'T00:00:00');
    return d.toLocaleDateString('zh-CN', { month: 'long', day: 'numeric', weekday: 'short',
      ...(d.getFullYear() !== new Date().getFullYear() ? { year: 'numeric' } : {}) });
  }

  function activeTasks() {
    return Store.state.todos.filter(function (task) { return !task.doneAt; }).sort(function (a, b) {
      return (taskDate(a) || '9999').localeCompare(taskDate(b) || '9999') || b.updatedAt - a.updatedAt;
    });
  }

  function render() {
    renderPermissions();
    list.replaceChildren();
    var today = dateKey(new Date());
    var active = activeTasks().filter(function (task) {
      var date = taskDate(task);
      if (filter === 'today') return date && date <= today;
      if (filter === 'upcoming') return date && date > today;
      return true;
    });
    if (!active.length) list.append(element('p', filter === 'all' ? '没有未完成的待办' :
      filter === 'today' ? '今天没有待办' : '没有即将到期的待办', 'todo-empty'));
    var previous, group;
    active.forEach(function (task) {
      var date = taskDate(task);
      var key = date && date < today ? 'overdue' : date;
      if (key !== previous) {
        group = element('section', '', 'todo-group');
        group.append(element('h2', key === 'overdue' ? '已逾期' : dateTitle(date)));
        list.append(group);
        previous = key;
      }
      group.append(taskRow(task));
    });
    if (filter !== 'all') return;
    var completed = Store.state.todos.filter(function (task) { return task.doneAt; });
    if (completed.length) {
      var section = element('details', '', 'todo-completed');
      section.open = completeOpen;
      section.addEventListener('toggle', function () { completeOpen = section.open; });
      section.append(element('summary', '已完成（' + completed.length + '）'));
      completed.sort(function (a, b) { return b.doneAt - a.doneAt; }).forEach(function (task) { section.append(taskRow(task)); });
      list.append(section);
    }
  }

  function taskRow(task) {
    var row = element('article', '', 'todo-row');
    var check = element('input');
    check.type = 'checkbox';
    check.checked = !!task.doneAt;
    check.setAttribute('aria-label', (task.doneAt ? '恢复待办：' : '完成待办：') + task.title);
    check.addEventListener('change', function () {
      task.doneAt = check.checked ? Date.now() : null;
      task.updatedAt = Date.now();
      save();
    });
    var date = taskDate(task);
    var overdue = !task.doneAt && date && date < dateKey(new Date());
    var info = element('div', '', 'todo-info');
    info.append(element('div', task.title, 'todo-title'));
    var meta = [];
    if (date) meta.push(dateTitle(date) + '截止');
    if (task.dueAt) meta.push('提醒 ' + format.format(task.dueAt));
    if (meta.length) info.append(element('span', meta.join(' · '), overdue ? 'todo-overdue' : 'todo-time'));
    var actions = element('div', '', 'todo-actions');
    actions.append(button('编辑', 'todo-link', function () { edit(task); }),
      button('删除', 'todo-link', async function () {
        if (await UI.confirm('删除这项待办？', '对应的提醒也会取消。', '删除')) {
          Store.state.todos = Store.state.todos.filter(function (item) { return item.id !== task.id; });
          save();
        }
      }));
    row.append(check, info, actions);
    return row;
  }

  function edit(task) {
    var fields = element('div', '', 'todo-fields');
    var title = element('input');
    title.type = 'text';
    title.maxLength = 160;
    title.placeholder = '要做什么？';
    title.value = task ? task.title : '';
    title.setAttribute('aria-label', '待办内容');
    var dateLabel = element('label', '截止日期');
    var deadline = element('input');
    deadline.type = 'date';
    deadline.value = task ? taskDate(task) : suggestedDate() || '';
    dateLabel.append(deadline);
    var quick = element('div', '', 'todo-date-shortcuts');
    quick.append(button('今天', '', function () { deadline.value = offsetDate(0); }),
      button('明天', '', function () { deadline.value = offsetDate(1); }),
      button('下周', '', function () { deadline.value = offsetDate(7); }),
      button('清除日期', '', function () { deadline.value = ''; }));
    var reminderLabel = element('label', '提醒时间（可选）');
    var reminder = element('input');
    reminder.type = 'datetime-local';
    reminder.step = 60;
    if (task && task.dueAt) {
      var local = new Date(task.dueAt);
      reminder.value = new Date(task.dueAt - local.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
    }
    reminderLabel.append(reminder);
    var clearReminder = button('清除提醒', 'todo-link todo-clear-date', function () { reminder.value = ''; });
    var error = element('p', '', 'todo-overdue');
    error.setAttribute('role', 'alert');
    fields.append(title, dateLabel, quick, reminderLabel, clearReminder, error);
    UI.modal({
      title: task ? '编辑待办' : '新建待办',
      bodyNode: fields,
      actions: [
        { label: '取消', value: null },
        { label: '保存', cls: 'primary', onClick: function () {
          if (!title.value.trim()) { error.textContent = '请输入待办内容'; return false; }
          var dueAt = reminder.value ? new Date(reminder.value).getTime() : null;
          if (dueAt !== null && (!Number.isFinite(dueAt) || dueAt <= Date.now() && (!task || task.dueAt !== dueAt))) {
            error.textContent = '请选择以后的提醒时间，或清空时间。';
            return false;
          }
          return { title: title.value.trim(), dueDate: deadline.value || null, dueAt: dueAt };
        } }
      ]
    }).then(function (result) {
      if (!result) return;
      if (!task) {
        task = { id: Store.uid('todo_'), doneAt: null };
        Store.state.todos.push(task);
      }
      if (task.dueAt !== result.dueAt) task.remindedAt = null;
      Object.assign(task, result, { updatedAt: Date.now() });
      save();
    });
  }

  function save() {
    Store.saveNow().then(refresh).catch(function () { UI.toast('待办保存失败，请重试'); });
    render();
  }

  function refresh() {
    if (!started) return;
    refreshing = refreshing.then(refreshTasks).catch(function () { UI.toast('待办同步失败，请重试'); });
  }

  async function refreshTasks() {
    clearTimeout(timer);
    if (bridge && bridge.widgetCompletions) {
      try {
        var completions = JSON.parse(bridge.widgetCompletions());
        var persist = false;
        if (Object.keys(completions).length) lastPayload = undefined;
        for (var task of Store.state.todos) {
          var at = completions[task.id];
          if (!at || at < task.updatedAt) continue;
          if (!task.doneAt) task.doneAt = task.updatedAt = at;
          if (task.doneAt === at) persist = true;
        }
        if (persist) await Store.saveNow();
        var items = activeTasks().map(function (task) {
          return { id: task.id, title: task.title, date: taskDate(task) };
        });
        if (!bridge.publishWidget(JSON.stringify(items), JSON.stringify(completions))) {
          throw new Error('Widget synchronization failed');
        }
      } catch (error) {
        console.warn('桌面待办同步失败', error);
      }
    }
    var midnight = new Date();
    midnight.setHours(24, 0, 1, 0);
    var next = midnight.getTime();
    if (App.tab === 'todos') render();
    var timed = Store.state.todos.filter(function (task) { return !task.doneAt && task.dueAt; });
    if (bridge) {
      var payload = JSON.stringify(timed.map(function (task) {
        return { id: task.id, title: task.title, at: task.dueAt };
      }));
      if (payload !== lastPayload && bridge.replace(payload)) lastPayload = payload;
      timer = setTimeout(refresh, Math.max(0, next - Date.now()));
      return;
    }
    if (ios) {
      var schedule = JSON.stringify(timed.map(function (task) {
        return { id: task.id, title: task.title, at: task.dueAt };
      }));
      try {
        if (schedule !== lastPayload && await ios.request('reminders', schedule)) lastPayload = schedule;
      } catch (error) { UI.toast('系统提醒安排失败，请重试'); }
      timer = setTimeout(refresh, Math.max(0, next - Date.now()));
      return;
    }
    var now = Date.now();
    var ready = [];
    var changed = false;
    timed.forEach(function (task) {
      if (task.remindedAt === task.dueAt) return;
      if (task.dueAt > now) { next = Math.min(next, task.dueAt); return; }
      if (now - task.dueAt <= 600000) ready.push(task.title);
      task.remindedAt = task.dueAt;
      changed = true;
    });
    if (ready.length) UI.toast('待办提醒：' + ready.join('、'), 10000);
    if (changed) Store.saveNow().catch(function () { UI.toast('提醒记录保存失败'); });
    if (next < Infinity) timer = setTimeout(refresh, Math.min(2147483647, Math.max(0, next - Date.now())));
  }

  function suggestedDate() {
    return filter === 'today' ? offsetDate(0) : filter === 'upcoming' ? offsetDate(1) : null;
  }

  function init(openTodos) {
    started = true;
    document.getElementById('todo-add').addEventListener('click', function () { edit(null); });
    var filters = document.getElementById('todo-filters');
    filters.addEventListener('click', function (event) {
      var button = event.target.closest('[data-todo-filter]');
      if (!button) return;
      filter = button.dataset.todoFilter;
      for (var item of filters.children) item.setAttribute('aria-pressed', String(item === button));
      render();
    });
    var quick = document.getElementById('todo-quick-title');
    document.getElementById('todo-quick').addEventListener('submit', function (event) {
      event.preventDefault();
      var title = quick.value.trim();
      if (!title) return;
      Store.state.todos.push({ id: Store.uid('todo_'), title: title, dueDate: suggestedDate(),
        dueAt: null, doneAt: null, updatedAt: Date.now() });
      quick.value = '';
      save();
    });
    function resume() {
      refresh();
      if (bridge && bridge.consumeOpenTodos()) openTodos();
    }
    global.addEventListener('ruibu-reminders-resume', resume);
    if (ios) {
      var openFromNotification = function () {
        if (global.__ruibuOpenTodos) {
          global.__ruibuOpenTodos = false;
          openTodos();
        }
      };
      global.addEventListener('ruibu-open-todos', openFromNotification);
      global.addEventListener('ruibu-reminders-resume', function () { lastPayload = undefined; });
      openFromNotification();
    }
    document.addEventListener('visibilitychange', function () { if (!document.hidden) resume(); });
    resume();
  }

  global.Todos = { init: init, render: render, refresh: refresh };
})(window);
