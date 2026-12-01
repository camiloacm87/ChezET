(() => {
  const $ = id => document.getElementById(id);
  const names = { checkers: 'Damas', uno: 'UNO', golpeado: 'Golpeado' };
  const suitNames = { hearts: '♥', diamonds: '♦', clubs: '♣', spades: '♠' };
  const colorNames = { red: 'Rojo', yellow: 'Amarillo', green: 'Verde', blue: 'Azul' };
  let info, token = '', source, view, selected = -1, selectedCards = new Set(), selectedMeld = -1;
  let viewAt = 0, userFlip = false;
  let chatCount = -1, resultDismissed = false, ended = false, unoDeclared = false;

  async function api(path, body) {
    const response = await fetch(path, body
      ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }
      : { cache: 'no-store' });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || `Error ${response.status}`);
    return data;
  }

  // Preferencias que sí se recuerdan entre usos: nombre y última dirección.
  const pref = {
    get(k) { try { return localStorage.getItem(k); } catch { return null; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch {} },
  };
  const store = {
    get(key) { try { return sessionStorage.getItem(key); } catch { return null; } },
    set(key, value) { try { sessionStorage.setItem(key, value); } catch {} },
  };

  async function init(gameInfo) {
    info = gameInfo;
    if (!info.isLocal) $('home').removeAttribute('href');
    if (!info.gameId) {
      $('status').textContent = 'No hay ninguna partida creada en este equipo.';
      return;
    }
    const hash = new URLSearchParams(location.hash.slice(1));
    if (hash.has('t')) {
      store.set('chezzred.seat', JSON.stringify({ gid: info.gameId, tok: hash.get('t') }));
      if (hash.get('back')) store.set('chezzred.back', hash.get('back'));
    }
    let saved = null;
    try { saved = JSON.parse(store.get('chezzred.seat') || 'null'); } catch {}
    if (saved && saved.gid === info.gameId) token = saved.tok;
    else {
      const params = new URLSearchParams(location.search);
      let name = params.get('name') || pref.get('chezzred.name') || '';
      if (!name) name = ((await Dialog.prompt('Tu nombre:')) || '').trim() || 'Invitado';
      pref.set('chezzred.name', name);
      if (info.seatsFree > 0) {
        try {
          const joined = await api('/api/join', { name });
          token = joined.token;
          store.set('chezzred.seat', JSON.stringify({ gid: joined.gameId, tok: joined.token }));
        } catch (error) {
          if (error.status !== 409) throw error;
        }
      }
      if (!token) token = (await api('/api/watch', { name })).token;
    }
    history.replaceState(null, '', '/game');
    $('chatForm').addEventListener('submit', sendChat);
    $('resultDismiss').addEventListener('click', () => {
      resultDismissed = true;
      $('resultOverlay').classList.add('hidden');
    });
    $('board').addEventListener('click', handleBoardClick);
    source = new EventSource('/api/events?token=' + encodeURIComponent(token));
    source.onmessage = event => {
      const next = JSON.parse(event.data);
      if (!next.gameId) {
        showEnded(next.ended || 'La partida terminó');
        return;
      }
      if (view && next.gameId !== view.gameId) { location.reload(); return; }
      if (view && view.round !== next.round) {
        resultDismissed = false;
        selected = -1;
        selectedCards.clear();
      }
      if (view && view.cards && next.cards && view.cards.turn !== next.cards.turn) unoDeclared = false;
      selectedCards.clear();
      selectedMeld = -1;
      view = next;
      viewAt = Date.now();
      $('conn').className = 'conn ok';
      $('conn').textContent = 'Conectado';
      render();
    };
    source.onerror = () => {
      $('conn').className = 'conn bad';
      $('conn').textContent = 'Sin conexión con el anfitrión… reintentando';
    };
  }

  function showEnded(message) {
    if (ended) return;
    ended = true;
    if (source) source.close();
    const overlay = $('resultOverlay');
    $('resultEmoji').textContent = '♟';
    $('resultTitle').textContent = 'Partida finalizada';
    $('resultMessage').textContent = message;
    $('resultDismiss').textContent = info.isLocal ? 'Volver al inicio' : 'Cerrar';
    $('resultDismiss').onclick = () => {
      const back = info.isLocal ? '/' : store.get('chezzred.back');
      if (back) location.href = back;
      else overlay.classList.add('hidden');
    };
    overlay.classList.remove('hidden');
  }

  function sendAction(action, extra) {
    api('/api/action', { token, type: 'game-action', action, ...extra })
      .catch(error => toast(error.message));
  }

  function toast(message) {
    const node = document.createElement('div');
    node.className = 'toast';
    node.textContent = message;
    document.body.appendChild(node);
    setTimeout(() => node.remove(), 3500);
  }

  function render() {
    if (!view) return;
    const gameType = view.gameType;
    document.title = `${names[gameType] || 'Juego'} — Ajedrez en Red`;
    $('home').textContent = `♞ Ajedrez en Red · ${names[gameType] || 'Juego'}`;
    $('barTop').classList.toggle('hidden', gameType !== 'checkers');
    $('barBottom').classList.toggle('hidden', gameType !== 'checkers');
    const movesPanel = $('moves') && $('moves').closest('.panel');
    if (movesPanel) movesPanel.classList.toggle('hidden', gameType !== 'checkers'); // solo Damas lista jugadas
    renderPlayers();
    if (gameType === 'checkers') { renderCheckers(); renderCheckersMoves(); }
    else if (view.started) renderCards();
    renderStatus();
    renderTurnTimer();
    tickClocks();
    renderActions();
    renderChat();
    renderResult();
  }

  function renderPlayers() {
    const players = view.players || [];
    if (view.gameType === 'checkers') {
      const bottom = checkersFlipped() ? 1 : 0;
      renderCheckersBar($('barTop'), 1 - bottom);
      renderCheckersBar($('barBottom'), bottom);
      return;
    }
    const board = $('board');
    board.className = 'board card-board';
    board.innerHTML = '';
    const started = !!view.started;
    const list = document.createElement('div');
    list.className = 'card-players';
    players.forEach((player, index) => {
      const item = document.createElement('div');
      item.className = 'card-player' + (started && view.cards.turn === index && !view.result ? ' active' : '');
      const wins = (view.wins || [])[index] || 0;
      item.textContent = `${player.name || `Jugador ${index + 1}`}${index === view.you ? ' (tú)' : ''}` +
        (started ? ` · ${view.cards.counts[index] || 0} cartas` : '') +
        (started && wins ? ` · 🏆 ${wins}` : '');
      list.appendChild(item);
    });
    board.appendChild(list);
  }

  // El anfitrión con negras ve el tablero desde su lado; "Girar tablero" lo invierte.
  function checkersFlipped() { return (view.you === 1) !== userFlip; }

  const squareIndex = name => (8 - Number(name[1])) * 8 + (name.charCodeAt(0) - 97);

  function lastCheckersSquares() {
    const set = new Set();
    const last = (view.moves || [])[(view.moves || []).length - 1];
    if (last) (last.match(/[a-h][1-8]/g) || []).forEach(name => set.add(squareIndex(name)));
    return set;
  }

  function renderCheckersMoves() {
    const box = $('moves');
    if (!box) return;
    const moves = view.moves || [];
    if (!moves.length) {
      box.innerHTML = '<span class="empty">Aún no hay jugadas.</span>';
      return;
    }
    const text = move => move.replace(/-/g, ' a ').replace(/x/g, ' x ');
    const table = document.createElement('table');
    for (let i = 0; i < moves.length; i += 2) {
      const row = table.insertRow();
      row.insertCell().textContent = `${i / 2 + 1}.`;
      row.cells[0].className = 'n';
      [i, i + 1].forEach(j => {
        const cell = row.insertCell();
        cell.textContent = moves[j] ? text(moves[j]) : '';
        if (j === moves.length - 1) cell.className = 'cur';
      });
    }
    box.innerHTML = '';
    box.appendChild(table);
    box.scrollTop = box.scrollHeight;
  }

  function renderCheckersBar(el, index) {
    const player = view.players[index] || {};
    el.className = 'player-bar' + (view.checkers.turn === index && !view.result ? ' turn' : '');
    el.textContent = `${index === 0 ? '⚪' : '⚫'} ${player.name || `Jugador ${index + 1}`}${index === view.you ? ' (tú)' : ''}`;
    if (view.timeMode && view.timeMode !== 'none') {
      const clock = document.createElement('span');
      clock.className = 'clock';
      clock.dataset.idx = index;
      el.appendChild(clock);
    }
  }

  function renderCheckers() {
    const board = $('board');
    board.className = 'board checkers-board';
    board.innerHTML = '';
    const cells = view.checkers.board;
    const flip = checkersFlipped();
    const lastSquares = lastCheckersSquares();
    const myTurn = view.started && !view.result && view.you >= 0 && view.you === view.checkers.turn;
    // En una captura múltiple, la pieza que está capturando queda seleccionada.
    if (myTurn && view.checkers.chainFrom >= 0) selected = view.checkers.chainFrom;
    const hints = new Set(myTurn && selected >= 0
      ? (view.checkers.legal || []).filter(move => move[0] === selected).map(move => move[1]) : []);
    const dead = new Set(view.checkers.chainCaptured || []);
    for (let r = 0; r < 8; r++) {
      for (let c = 0; c < 8; c++) {
        const row = flip ? 7 - r : r;
        const col = flip ? 7 - c : c;
        const index = row * 8 + col;
        const cell = document.createElement('button');
        cell.type = 'button';
        cell.className = 'checker-square ' + ((row + col) % 2 ? 'dark' : 'light');
        cell.dataset.square = index;
        const piece = cells[index];
        if (piece) {
          const man = document.createElement('span');
          man.className = 'checker-piece ' + (piece > 0 ? 'white' : 'black') + (Math.abs(piece) === 2 ? ' king' : '') +
            (dead.has(index) ? ' captured' : '');
          man.textContent = Math.abs(piece) === 2 ? '♛' : '';
          cell.appendChild(man);
        }
        if (selected === index) cell.classList.add('selected');
        if (hints.has(index)) cell.classList.add('hint');
        if (lastSquares.has(index)) cell.classList.add('last');
        board.appendChild(cell);
      }
    }
  }

  function handleBoardClick(event) {
    if (!view || view.gameType !== 'checkers' || !allPlayersJoined() ||
        view.you !== view.checkers.turn || view.result) return;
    const square = event.target.closest('[data-square]');
    if (!square) return;
    const to = Number(square.dataset.square);
    const legal = view.checkers.legal || [];
    const piece = view.checkers.board[to];
    if (piece && ((view.you === 0 && piece > 0) || (view.you === 1 && piece < 0))) {
      if (view.checkers.chainFrom >= 0 && to !== view.checkers.chainFrom) {
        toast('Debes seguir capturando con la pieza marcada.');
        return;
      }
      if (!legal.some(move => move[0] === to)) {
        toast('Esa pieza no puede moverse ahora: capturar es obligatorio y hay que capturar el mayor número de piezas.');
        return;
      }
      selected = to;
      renderCheckers();
      return;
    }
    if (selected < 0) return;
    const from = selected;
    selected = -1;
    renderCheckers();
    sendMove(from, to);
  }

  function sendMove(from, to) {
    api('/api/action', { token, type: 'move', from, to })
      .catch(error => toast(error.message));
  }

  let lastTopId = null;

  function span(className, text) {
    const node = document.createElement('span');
    node.className = className;
    if (text != null) node.textContent = text;
    return node;
  }

  // Dibuja una carta (UNO o naipe) con arte vectorial. Con { button: true } es un botón.
  function buildCard(card, opts = {}) {
    const kind = view.cards.kind;
    const root = document.createElement(opts.button ? 'button' : 'div');
    if (opts.button) root.type = 'button';
    root.setAttribute('aria-label', cardLabel(card));
    root.title = cardLabel(card);
    root.className = `pcard ${kind}`;
    root.innerHTML = kind === 'uno' ? CardArt.uno(card) : CardArt.playing(card);
    return root;
  }

  function unoCanPlay(card, top, cards) {
    if (cards.drawn) return card.id === cards.lastDrawn;
    if (!top) return true;
    return card.rank === 'wild' || card.rank === 'wild4' || card.color === top.color || card.rank === top.rank;
  }

  function renderCards() {
    const board = $('board');
    board.className = 'board card-board';
    let table = board.querySelector('.card-table');
    if (!table) {
      board.innerHTML += '<section class="card-table"><div class="card-piles"></div><div class="melds"></div><div class="hand"></div></section>';
      table = board.querySelector('.card-table');
    }
    const cards = view.cards;
    const kind = cards.kind;
    const myTurn = view.started && !view.result && view.you >= 0 && view.you === cards.turn;
    const piles = table.querySelector('.card-piles');
    piles.innerHTML = '';
    const discard = cards.discard || [];
    const top = discard[discard.length - 1];

    // Mazo (se puede pulsar para robar)
    const draw = document.createElement('button');
    draw.type = 'button';
    draw.className = `pcard back ${kind} draw-pile`;
    draw.setAttribute('aria-label', 'Robar carta');
    draw.title = 'Robar carta';
    draw.innerHTML = CardArt.back(kind);
    if (cards.deckCount != null) draw.append(span('back-count', String(cards.deckCount)));
    const canDraw = myTurn && !cards.drawn && !cards.deckEmpty && !(cards.opening && view.you === 0);
    draw.disabled = !canDraw;
    draw.classList.toggle('active', canDraw);
    draw.onclick = () => sendAction('draw');
    piles.appendChild(draw);

    // Descarte: las últimas cartas apiladas y ligeramente giradas
    const stack = span('pile-stack');
    const shown = discard.slice(-4);
    shown.forEach((card, i) => {
      const node = buildCard(card);
      const depth = shown.length - 1 - i;
      const jitter = ((card.id * 47) % 21) - 10; // giro estable por carta, entre -10° y 10°
      node.classList.add('pile-layer');
      node.style.zIndex = i;
      node.style.transform = `translate(${depth ? jitter / 2 : 0}px, ${depth ? -depth * 2 : 0}px) rotate(${depth ? jitter : jitter / 3}deg)`;
      if (!depth && card.id !== lastTopId) node.classList.add('drop');
      stack.appendChild(node);
    });
    if (!shown.length) stack.appendChild(span('pile-empty', 'Descarte'));
    if (kind === 'golpeado' && myTurn && !cards.drawn && !(cards.opening && view.you === 0) && shown.length) {
      stack.title = 'Selecciona en tu mano las cartas que combinan con esta y pulsa aquí para robarla';
      stack.style.cursor = 'pointer';
      stack.onclick = () => {
        if (justDragged) return;
        if (!selectedCards.size) { toast('Primero selecciona las cartas de tu mano que combinan con la del descarte.'); return; }
        const ids = [...selectedCards];
        if (selectedMeld >= 0) sendAction('take-attach', { cards: ids, meldIndex: selectedMeld });
        else sendAction('take-meld', { cards: ids });
        selectedCards.clear();
      };
    }
    lastTopId = top ? top.id : null;
    piles.appendChild(stack);
    if (kind === 'uno') {
      const dir = span('dir-badge', cards.direction >= 0 ? '↻' : '↺');
      dir.title = 'Sentido del juego';
      piles.appendChild(dir);
    }

    // Combinaciones bajadas (Golpeado)
    const melds = table.querySelector('.melds');
    melds.innerHTML = '';
    if (kind === 'golpeado') {
      (cards.melds || []).forEach((meld, index) => {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'meld-group' + (selectedMeld === index ? ' selected' : '');
        const owner = meld.owner >= 0 && view.players[meld.owner] ? view.players[meld.owner].name : 'Jugador que salió';
        button.title = `${owner}: ${meld.cards.map(cardLabel).join(' · ')}`;
        const row = span('meld-cards');
        meld.cards.forEach(card => {
          const mini = buildCard(card);
          mini.classList.add('mini');
          row.appendChild(mini);
        });
        button.append(span('meld-owner', owner), row);
        button.dataset.meld = index;
        button.onclick = () => { selectedMeld = index; renderCards(); };
        melds.appendChild(button);
      });
    }

    // Tu mano
    const hand = table.querySelector('.hand');
    hand.innerHTML = '';
    let mine = cards.hand || [];
    { // orden personal de la mano (se cambia arrastrando)
      const pos = id => { const i = handOrder.indexOf(id); return i < 0 ? 1e6 : i; };
      mine = mine.map((c, i) => [c, i]).sort((a, b) => pos(a[0].id) - pos(b[0].id) || a[1] - b[1]).map(x => x[0]);
      handOrder = mine.map(c => c.id);
    }
    const fan = kind === 'golpeado' ? mine.length > 1 : mine.length > 5; // Golpeado: siempre en abanico, aunque queden pocas cartas
    hand.classList.toggle('fan', fan);
    if (fan) { // solape según el ancho disponible, para que quepan todas sin barra de desplazamiento
      const cw = parseFloat(getComputedStyle(table).getPropertyValue('--cw')) || 84;
      const avail = Math.max(220, (hand.clientWidth || 640) - 40);
      const step = Math.min(cw * 0.64, (avail - cw) / Math.max(1, mine.length - 1));
      hand.style.setProperty('--ml', `${Math.round(step - cw)}px`);
    }
    mine.forEach((card, index) => {
      const button = buildCard(card, { button: true });
      const offset = index - (mine.length - 1) / 2;
      const step = Math.min(4.5, 44 / Math.max(1, mine.length - 1));
      button.style.setProperty('--rot', `${fan ? offset * step : 0}deg`);
      button.style.setProperty('--ty', `${fan ? Math.round(offset * offset * 1.1) : 0}px`);
      button.style.zIndex = index + 1;
      if (selectedCards.has(card.id)) button.classList.add('selected');
      const notMine = view.you !== cards.turn || !!view.result ||
        (kind === 'uno' && cards.drawn && card.id !== cards.lastDrawn);
      button.classList.toggle('waiting', notMine); // sigue siendo arrastrable para ordenar
      if (kind === 'uno' && myTurn) {
        const ok = unoCanPlay(card, top, cards);
        button.classList.toggle('playable', ok);
        button.classList.toggle('dim', !ok);
      }
      button.dataset.id = card.id;
      button.classList.add('draggable');
      button.addEventListener('pointerdown', event => startDrag(event, card));
      button.onclick = () => {
        if (justDragged || notMine) return;
        if (kind === 'uno') playUnoCard(card);
        else {
          selectedCards.has(card.id) ? selectedCards.delete(card.id) : selectedCards.add(card.id);
          renderCards();
        }
      };
      hand.appendChild(button);
    });
  }

  // Arrastrar cartas (Golpeado): a otra carta = ordenar; al descarte = descartar;
  // a una combinación = enchufar; a la zona de combinaciones = bajar.
  let handOrder = [], justDragged = false, drag = null;

  function dropTarget(x, y) {
    const el = document.elementFromPoint(x, y);
    if (!el) return null;
    const cardEl = el.closest('.hand .pcard');
    if (cardEl) return { type: 'card', el: cardEl };
    const meldEl = el.closest('.meld-group');
    if (meldEl) return { type: 'meld', index: Number(meldEl.dataset.meld), el: meldEl };
    if (el.closest('.pile-stack')) return { type: 'discard', el: el.closest('.pile-stack') };
    if (el.closest('.melds')) return { type: 'melds', el: el.closest('.melds') };
    return null;
  }

  function startDrag(event, card) {
    if (event.button > 0 || view.result) return;
    drag = { card, x: event.clientX, y: event.clientY, active: false, ghost: null, hover: null };
    document.addEventListener('pointermove', moveDrag);
    document.addEventListener('pointerup', endDrag);
    document.addEventListener('pointercancel', endDrag);
  }

  function moveDrag(event) {
    if (!drag) return;
    if (!drag.active) {
      if (Math.hypot(event.clientX - drag.x, event.clientY - drag.y) < 8) return;
      drag.active = true;
      const group = selectedCards.has(drag.card.id) ? [...selectedCards] : [drag.card.id];
      drag.ids = group;
      const src = document.querySelector(`.hand .pcard[data-id="${drag.card.id}"]`);
      const ghost = buildCard(drag.card);
      ghost.classList.add('drag-ghost');
      if (src) ghost.style.setProperty('--w', src.offsetWidth + 'px');
      if (group.length > 1) ghost.append(span('drag-count', String(group.length)));
      document.body.appendChild(ghost);
      drag.ghost = ghost;
      document.body.classList.add('dragging-cards', 'drag-' + view.cards.kind);
      group.forEach(id => {
        const n = document.querySelector(`.hand .pcard[data-id="${id}"]`);
        if (n) n.classList.add('drag-source');
      });
    }
    drag.ghost.style.left = event.clientX + 'px';
    drag.ghost.style.top = event.clientY + 'px';
    drag.ghost.style.display = 'none';
    const target = dropTarget(event.clientX, event.clientY);
    drag.ghost.style.display = '';
    if (drag.hover) drag.hover.classList.remove('drop-hover');
    drag.hover = target && !(target.type === 'card' && drag.ids.includes(Number(target.el.dataset.id))) ? target.el : null;
    if (drag.hover) drag.hover.classList.add('drop-hover');
    event.preventDefault();
  }

  function endDrag(event) {
    document.removeEventListener('pointermove', moveDrag);
    document.removeEventListener('pointerup', endDrag);
    document.removeEventListener('pointercancel', endDrag);
    const d = drag;
    drag = null;
    if (!d || !d.active) return;
    d.ghost.style.display = 'none';
    const target = event.type === 'pointerup' ? dropTarget(event.clientX, event.clientY) : null;
    d.ghost.remove();
    if (d.hover) d.hover.classList.remove('drop-hover');
    document.body.classList.remove('dragging-cards', 'drag-uno', 'drag-golpeado');
    justDragged = true;
    setTimeout(() => { justDragged = false; }, 0);
    if (target) applyDrop(d, target, event.clientX);
    renderCards();
  }

  function applyDrop(d, target, x) {
    const ids = d.ids;
    if (target.type === 'card') {
      const targetId = Number(target.el.dataset.id);
      if (ids.includes(targetId)) return;
      const rect = target.el.getBoundingClientRect();
      const after = x > rect.left + rect.width / 2;
      const moved = handOrder.filter(id => ids.includes(id));
      const rest = handOrder.filter(id => !ids.includes(id));
      const at = rest.indexOf(targetId) + (after ? 1 : 0);
      rest.splice(at, 0, ...moved);
      handOrder = rest;
    } else if (target.type === 'discard' && view.cards.kind === 'uno') {
      if (ids.length !== 1) return;
      playUnoCard(d.card);
    } else if (target.type === 'discard') {
      if (ids.length !== 1) { toast('Para descartar arrastra una sola carta.'); return; }
      selectedCards.clear();
      sendAction('discard', { card: ids[0] });
    } else if (view.cards.kind !== 'golpeado') {
      return;
    } else if (target.type === 'meld') {
      selectedMeld = target.index;
      selectedCards = new Set(ids);
      sendAction('attach', { cards: ids, meldIndex: target.index });
      selectedCards.clear();
    } else if (target.type === 'melds') {
      selectedCards = new Set(ids);
      sendAction('meld', { cards: ids });
      selectedCards.clear();
    }
  }

  async function playUnoCard(card) {
    let color = card.color;
    if (card.rank === 'wild' || card.rank === 'wild4') {
      color = await Dialog.choose('Elige el color', [
        { label: 'Rojo', value: 'red', className: 'swatch red' },
        { label: 'Amarillo', value: 'yellow', className: 'swatch yellow' },
        { label: 'Verde', value: 'green', className: 'swatch green' },
        { label: 'Azul', value: 'blue', className: 'swatch blue' },
      ]);
      if (!color) return;
    }
    const uno = unoDeclared;
    unoDeclared = false;
    sendAction('play', { card: card.id, color, uno });
  }

  function cardLabel(card) {
    if (view.cards.kind === 'golpeado') return `${card.rank}${suitNames[card.color] || ''}`;
    const labels = { skip: 'Pierde turno', reverse: 'Reversa', draw2: '+2', wild: 'Comodín', wild4: '+4' };
    return `${labels[card.rank] || card.rank}${card.color ? ` ${colorNames[card.color]}` : ''}`;
  }

  function renderStatus() {
    const cards = view.cards;
    const waitingRoom = view.gameType !== 'checkers' && !view.started;
    const current = waitingRoom ? null : view.players[cards ? cards.turn : view.checkers.turn];
    const over = !!view.result;
    const waitingForPlayers = !over && (
      waitingRoom ||
      (view.gameType === 'checkers' && !allPlayersJoined())
    );
    let message;
    if (over) message = view.reason || 'La partida terminó.';
    else if (waitingRoom) {
      const count = view.players.length;
      message = view.you === 0
        ? (count < 2 ? 'Esperando jugadores… Necesitas al menos 2 para iniciar.' : `${count} jugadores en la sala. Pulsa «Iniciar partida» cuando estén todos.`)
        : `Sala de espera (${count} jugadores). Esperando a que el anfitrión inicie la partida…`;
    }
    else if (!allPlayersJoined()) {
      message = `Esperando jugadores (${view.players.filter(player => player.joined).length}/${view.players.length})…`;
    }
    else if (view.you < 0) message = `Turno de ${current ? current.name : 'un jugador'} · Estás mirando como espectador`;
    else if (view.you === (cards ? cards.turn : view.checkers.turn)) message = '¡Es tu turno!';
    else message = `Turno de ${current ? current.name : 'otro jugador'}`;
    if (cards && cards.kind === 'golpeado' && cards.hitAllowed && view.you === cards.turn && !over) {
      message += ' · Puedes golpear antes de robar.';
    }
    if (!over && view.gameType === 'checkers' && view.drawOffer >= 0 && view.you >= 0) {
      message += view.drawOffer === view.you ? ' · Ofreciste tablas.' : ' · Tu rival ofrece tablas.';
    }
    const status = $('status');
    status.textContent = '';
    status.appendChild(document.createTextNode(message));
    if (waitingForPlayers) appendWaitingAddresses(status);
    if (!over && !waitingRoom) {
      const help = document.createElement('small');
      help.textContent = view.gameType === 'checkers'
        ? 'Captura obligatoria. Las fichas coronan al llegar al extremo del tablero.'
        : cards.kind === 'uno'
          ? 'Juega por color o número. Si te queda una carta, di ¡UNO! antes de jugarla.'
          : 'Roba y descarta; baja tercias o escaleras. Tras una vuelta puedes golpear con la puntuación más baja.';
      status.appendChild(help);
    }
  }

  function appendWaitingAddresses(status) {
    if (!info.isLocal || !info.port) return;
    const help = document.createElement('small');
    help.textContent = 'Pídele a tu compañero que abra la app y elija tu partida en la lista, o que escriba esta dirección:';
    status.appendChild(help);
    (info.ips.length ? info.ips : ['?']).forEach(ip => {
      const address = document.createElement('div');
      address.className = 'addr';
      address.textContent = `${ip}:${info.port}`;
      status.appendChild(address);
    });
  }

  function renderTurnTimer() {
    const status = $('status');
    const old = status.querySelector('.turn-timer');
    if (old) old.remove();
    if (view.turnLeftMs == null || view.result) return;
    const timer = document.createElement('small');
    timer.className = 'turn-timer';
    status.appendChild(timer);
    tickTurnTimer();
  }

  function tickClocks() {
    if (!view || view.gameType !== 'checkers' || !view.timeMode || view.timeMode === 'none') return;
    const active = view.started && !view.result && view.checkers ? view.checkers.turn : -1;
    const elapsed = active >= 0 ? Date.now() - viewAt : 0;
    document.querySelectorAll('.clock').forEach(el => {
      const idx = +el.dataset.idx;
      const ms = Math.max(0, view.clocks[idx] - (idx === active ? elapsed : 0));
      const total = Math.ceil(ms / 1000);
      el.textContent = `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
      el.classList.toggle('low', idx === active && total <= 10);
    });
  }
  setInterval(tickClocks, 500);
  window.addEventListener('resize', () => {
    if (view && view.started && view.gameType !== 'checkers' && view.cards) renderCards();
  });

  function tickTurnTimer() {
    const timer = document.querySelector('#status .turn-timer');
    if (!timer || !view || view.turnLeftMs == null) return;
    const left = Math.max(0, Math.ceil((view.turnLeftMs - (Date.now() - viewAt)) / 1000));
    timer.textContent = `⏱ Tiempo del turno: ${left} s`;
    timer.classList.toggle('low', left <= 5);
  }
  setInterval(tickTurnTimer, 500);

  function renderActions() {
    const box = $('buttons');
    box.innerHTML = '';
    const cards = view.cards;
    if (view.gameType !== 'checkers' && !view.started && view.you === 0) {
      addButton(box, 'Iniciar partida', '', () => api('/api/action', { token, type: 'start' })
        .catch(error => toast(error.message)), view.players.length < 2);
    }
    const myTurn = view.started && allPlayersJoined() && view.you >= 0 && view.you === (cards ? cards.turn : view.checkers.turn);
    if (!view.result && myTurn && cards && cards.kind === 'golpeado') {
      if (cards.opening && view.you === 0) {
        addButton(box, 'Descartar para empezar', '', () => discardSelected());
      } else {
        const mustDraw = !cards.drawn && !cards.deckEmpty;
        if (mustDraw) addButton(box, 'Robar carta', '', () => sendAction('draw'));
        if (!cards.drawn && (cards.discard || []).length) {
          addButton(box, 'Robar descarte y bajar', 'secondary', () => {
            sendAction('take-meld', { cards: [...selectedCards] });
            selectedCards.clear();
          });
          addButton(box, 'Robar descarte y enchufar', 'secondary', () => {
            sendAction('take-attach', { cards: [...selectedCards], meldIndex: selectedMeld });
            selectedCards.clear();
          });
        }
        if (!cards.drawn && cards.hitAllowed) addButton(box, '¡Golpeo!', 'danger', () => sendAction('hit'));
        if (!mustDraw && cards.deckEmpty && !cards.drawn) {
          addButton(box, 'Sin cartas para robar', 'secondary', () => {}, true);
        }
      }
      if (!cards.opening && (cards.drawn || cards.deckEmpty)) {
        addButton(box, 'Bajar combinación', '', () => sendAction('meld', { cards: [...selectedCards] }));
        addButton(box, 'Enchufar a combinación', 'secondary', () => sendAction('attach', {
          cards: [...selectedCards], meldIndex: selectedMeld,
        }));
        addButton(box, 'Descartar seleccionada', 'secondary', () => discardSelected());
      }
    }
    if (!view.result && cards && cards.kind === 'uno' && myTurn && (cards.drawn || cards.deckEmpty)) {
      addButton(box, 'Pasar turno', 'secondary', () => sendAction('pass'));
    }
    if (!view.result && view.started && view.you >= 0 && cards && cards.kind === 'uno' &&
        cards.unoOwed >= 0 && cards.unoOwed !== view.you) {
      addButton(box, '¡Pillar UNO! (roba 2)', 'danger', () => sendAction('catch'));
    }
    if (!view.result && cards && cards.kind === 'uno' && myTurn && (cards.hand || []).length === 2) {
      addButton(box, unoDeclared ? '¡UNO! (dicho)' : 'Decir ¡UNO!', unoDeclared ? 'secondary' : '',
        () => { unoDeclared = !unoDeclared; renderActions(); });
    }
    if (view.gameType === 'checkers' && view.you >= 0) {
      if (!view.result && view.started) {
        if (view.drawOffer >= 0 && view.drawOffer !== view.you) {
          addButton(box, 'Aceptar tablas', '', () => act('draw-accept'));
          addButton(box, 'Rechazar tablas', 'secondary', () => act('draw-decline'));
        } else {
          addButton(box, view.drawOffer === view.you ? 'Tablas ofrecidas' : 'Ofrecer tablas', 'secondary',
            () => act('draw-offer'), view.drawOffer === view.you || (view.moves || []).length < 2);
        }
        addButton(box, 'Rendirse', 'danger', async () => {
          if (await Dialog.confirm('¿Seguro que quieres rendirte?', { ok: 'Rendirme', danger: true })) act('resign');
        });
      } else if (view.result) {
        const mine = view.rematch[view.you], theirs = view.rematch[1 - view.you];
        addButton(box, mine ? 'Esperando al rival…' : theirs ? 'Aceptar revancha' : 'Revancha',
          '', () => act('rematch'), mine);
      }
    }
    if (view.result && view.gameType !== 'checkers' && view.you >= 0) {
      if (view.you === 0) {
        addButton(box, 'Jugar otra ronda', '', () => act('rematch'), view.players.length < 2);
      } else {
        box.insertAdjacentHTML('beforeend', '<small>Esperando a que el anfitrión inicie otra ronda…</small>');
      }
    }
    if (view.gameType === 'checkers') {
      addButton(box, 'Girar tablero', 'secondary', () => { userFlip = !userFlip; render(); });
    }
    addButton(box, 'Salir de la partida', 'secondary', leave);
    if (view.you >= 0 && !view.result && (view.gameType === 'checkers' ? false : !view.started)) {
      box.insertAdjacentHTML('beforeend', '<small>Los demás jugadores se unen con la misma dirección de red.</small>');
    }
  }

  function act(type) {
    return api('/api/action', { token, type }).catch(error => toast(error.message));
  }

  function allPlayersJoined() {
    return view.players.length > 0 && view.players.every(player => player.joined);
  }

  function discardSelected() {
    if (selectedCards.size !== 1) {
      toast('Selecciona exactamente una carta.');
      return;
    }
    sendAction('discard', { card: [...selectedCards][0] });
    selectedCards.clear();
  }

  function addButton(parent, text, className, callback, disabled) {
    const button = document.createElement('button');
    button.textContent = text;
    if (className) button.className = className;
    button.disabled = !!disabled;
    button.onclick = callback;
    parent.appendChild(button);
  }

  function renderChat() {
    const form = $('chatForm');
    form.style.display = token ? '' : 'none';
    if (view.chat.length === chatCount) return;
    chatCount = view.chat.length;
    const log = $('chatLog');
    log.innerHTML = '';
    if (!view.chat.length) log.innerHTML = '<span class="empty">Sin mensajes.</span>';
    for (const message of view.chat) {
      const line = document.createElement('div');
      line.className = 'm';
      const sender = document.createElement('b');
      sender.textContent = `${message.from}: `;
      const text = document.createElement('span');
      text.textContent = message.text;
      line.append(sender, text);
      log.appendChild(line);
    }
    log.scrollTop = log.scrollHeight;
  }

  function sendChat(event) {
    event.preventDefault();
    const input = $('chatInput');
    const text = input.value.trim();
    if (!text) return;
    input.value = '';
    api('/api/action', { token, type: 'chat', text }).catch(error => toast(error.message));
  }

  // Lista de ganadores (partidas ganadas) y estado de la revancha, para todos los juegos.
  // Se usa también desde game.js (Ajedrez), por eso recibe la vista y la acción.
  function renderRanking(v, winner, doAct) {
    const list = $('resultList'), info = $('resultRematchInfo'), btn = $('resultRematch');
    [info, btn].forEach(el => el.classList.remove('hidden'));
    const cardGame = v.gameType === 'uno' || v.gameType === 'golpeado';
    // Un renglón por ganador (aunque gane varias veces): nombre y juegos ganados.
    const rows = v.players.map((p, i) => ({ name: p.name || `Jugador ${i + 1}`, wins: (v.wins || [])[i] || 0, i }))
      .filter(r => r.wins > 0).sort((a, b) => b.wins - a.wins);
    list.innerHTML = '';
    list.classList.toggle('hidden', !rows.length);
    rows.forEach(r => {
      const li = document.createElement('li');
      if (r.i === winner) li.className = 'round-winner';
      li.textContent = `${r.name}${r.i === v.you ? ' (tú)' : ''} · 🏆 ${r.wins}`;
      list.appendChild(li);
    });
    const votes = (cardGame ? v.rematchVotes : v.rematch) || [];
    const wanting = v.players.filter((p, i) => (cardGame && i === 0) || votes[i]).map(p => p.name);
    info.textContent = `Quieren revancha: ${wanting.join(', ') || 'nadie'}`;
    if (v.you < 0) { btn.classList.add('hidden'); return; }
    btn.onclick = () => doAct('rematch');
    if (cardGame && v.you === 0) {
      btn.textContent = 'Jugar otra ronda';
      btn.disabled = v.players.length < 2;
    } else if (cardGame) {
      btn.textContent = votes[v.you] ? 'Revancha pedida ✓' : 'Quiero revancha';
      btn.disabled = !!votes[v.you];
    } else {
      const mine = votes[v.you], theirs = votes[1 - v.you];
      btn.textContent = mine ? 'Esperando al rival…' : theirs ? 'Aceptar revancha' : 'Revancha';
      btn.disabled = !!mine;
    }
  }

  function renderResult() {
    const overlay = $('resultOverlay');
    if (!view.result || resultDismissed) {
      overlay.classList.add('hidden');
      return;
    }
    const winner = view.result.startsWith('winner:') ? Number(view.result.slice(7)) : -1;
    const won = winner === view.you;
    const lost = winner >= 0 && view.you >= 0 && !won;
    $('resultTitle').textContent = won ? '¡Ganaste!' : lost ? '¡Usted perdió!' : winner < 0 ? '¡Tablas!' : 'Partida finalizada';
    $('resultEmoji').textContent = won ? '🏆' : lost ? '😢' : '🤝';
    $('resultMessage').textContent = won ? '¡Victoria! 🎉🎊' : lost ? 'Loser 😢😞' : view.reason || 'La partida terminó.';
    renderRanking(view, winner, act);
    $('resultConfetti').innerHTML = '';
    if (won) {
      const colors = ['#ffcc33', '#ff5c7a', '#53d6c5', '#8d79ff', '#7bd66f', '#ff914d'];
      for (let i = 0; i < 80; i++) {
        const piece = document.createElement('span');
        piece.className = 'confetti-piece';
        piece.style.left = `${Math.random() * 100}%`;
        piece.style.backgroundColor = colors[i % colors.length];
        piece.style.animationDelay = `${Math.random() * 3}s`;
        piece.style.animationDuration = `${3 + Math.random() * 3}s`;
        $('resultConfetti').appendChild(piece);
      }
    }
    overlay.classList.remove('hidden');
  }

  async function leave() {
    const cardGame = view && view.gameType !== 'checkers';
    const message = cardGame && view.started && view.you === 0
      ? 'Eres el anfitrión: si sales, la partida se cierra para todos. ¿Salir?'
      : cardGame && view.started && view.you > 0
        ? 'Saldrás de la partida; los demás jugadores seguirán jugando. ¿Salir?'
        : '¿Salir de la partida? Se avisará a los demás jugadores.';
    if (!await Dialog.confirm(message, { ok: 'Salir', danger: true })) return;
    try { await api('/api/action', { token, type: 'leave' }); } catch (error) { toast(error.message); return; }
    const back = info.isLocal ? '/' : store.get('chezzred.back');
    if (back) location.href = back;
  }

  window.OtherGames = { init, renderRanking };
})();
