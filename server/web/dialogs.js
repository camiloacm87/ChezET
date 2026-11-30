// Diálogos propios (confirmar, pedir texto, elegir) para no depender de
// window.confirm/prompt, que no funcionan en el WebView de Android.
(() => {
  function open(build) {
    return new Promise(resolve => {
      const overlay = document.createElement('div');
      overlay.className = 'overlay dialog-overlay';
      overlay.setAttribute('role', 'dialog');
      overlay.setAttribute('aria-modal', 'true');
      const box = document.createElement('div');
      box.className = 'dialog';
      overlay.appendChild(box);
      let cancelValue = null;
      const onKey = event => { if (event.key === 'Escape') close(cancelValue); };
      function close(value) {
        document.removeEventListener('keydown', onKey);
        overlay.remove();
        resolve(value);
      }
      const api = build(box, close);
      cancelValue = api.cancel;
      document.addEventListener('keydown', onKey);
      document.body.appendChild(overlay);
      if (api.focus) api.focus.focus();
    });
  }

  function text(box, message) {
    const p = document.createElement('p');
    p.className = 'dialog-text';
    p.textContent = message;
    box.appendChild(p);
  }

  function button(label, className, onClick) {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = label;
    if (className) b.className = className;
    b.onclick = onClick;
    return b;
  }

  window.Dialog = {
    // → Promise<boolean>
    confirm(message, opts = {}) {
      return open((box, close) => {
        text(box, message);
        const row = document.createElement('div');
        row.className = 'dialog-buttons';
        const ok = button(opts.ok || 'Aceptar', opts.danger ? 'danger' : '', () => close(true));
        row.append(button(opts.cancel || 'Cancelar', 'secondary', () => close(false)), ok);
        box.appendChild(row);
        return { cancel: false, focus: ok };
      });
    },

    // → Promise<string | null>
    prompt(message, opts = {}) {
      return open((box, close) => {
        text(box, message);
        const input = document.createElement('input');
        input.type = 'text';
        input.maxLength = opts.maxLength || 24;
        input.value = opts.value || '';
        input.placeholder = opts.placeholder || '';
        input.className = 'dialog-input';
        input.addEventListener('keydown', event => { if (event.key === 'Enter') close(input.value); });
        box.appendChild(input);
        const row = document.createElement('div');
        row.className = 'dialog-buttons';
        row.append(button('Cancelar', 'secondary', () => close(null)),
          button(opts.ok || 'Aceptar', '', () => close(input.value)));
        box.appendChild(row);
        return { cancel: null, focus: input };
      });
    },

    // options: [{ label, value, className }] → Promise<value | null>
    choose(message, options, opts = {}) {
      return open((box, close) => {
        text(box, message);
        const row = document.createElement('div');
        row.className = 'dialog-choices';
        let first = null;
        options.forEach(option => {
          const b = button(option.label, option.className || '', () => close(option.value));
          if (!first) first = b;
          row.appendChild(b);
        });
        box.appendChild(row);
        const cancel = document.createElement('div');
        cancel.className = 'dialog-buttons';
        cancel.appendChild(button(opts.cancel || 'Cancelar', 'secondary', () => close(null)));
        box.appendChild(cancel);
        return { cancel: null, focus: first };
      });
    },
  };
})();
