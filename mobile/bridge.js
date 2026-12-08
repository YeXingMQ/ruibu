(function () {
  'use strict';

  var ios = window.webkit?.messageHandlers?.ruibu;
  var harmony = window.RuibuHarmony;
  if (ios) {
    window.RuibuMobile = {
      platform: 'ios',
      request: function (action, data) {
        return ios.postMessage({ action: action, data: data || '' });
      }
    };
  } else if (harmony) {
    var pending = new Map();
    var sequence = 0;
    window.__ruibuNativeReply = function (id, result, error) {
      var request = pending.get(id);
      if (!request) return;
      pending.delete(id);
      clearTimeout(request.timer);
      if (error) request.reject(new Error(error));
      else request.resolve(result);
    };
    window.RuibuMobile = {
      platform: 'harmony',
      request: function (action, data) {
        return new Promise(function (resolve, reject) {
          var id = String(++sequence);
          var timer = setTimeout(function () {
            window.__ruibuNativeReply(id, null, '请求超时');
          }, action === 'export' ? 300000 : 130000);
          pending.set(id, { resolve: resolve, reject: reject, timer: timer });
          try { harmony.request(id, action, data || ''); }
          catch (error) { window.__ruibuNativeReply(id, null, String(error)); }
        });
      }
    };
  }
})();
