(() => {
  "use strict";

  const COLS = 10;
  const ROWS = 20;
  const BLOCK = 30;
  const EMPTY = 0;

  const COLORS = [
    null,
    "#00f0f0", // I - cyan
    "#f0f000", // O - yellow
    "#a000f0", // T - purple
    "#00f000", // S - green
    "#f00000", // Z - red
    "#0000f0", // J - blue
    "#f0a000", // L - orange
  ];

  const GHOST_ALPHA = 0.25;

  const SHAPES = [
    null,
    [[0,0,0,0],[1,1,1,1],[0,0,0,0],[0,0,0,0]], // I
    [[2,2],[2,2]],                                // O
    [[0,3,0],[3,3,3],[0,0,0]],                    // T
    [[0,4,4],[4,4,0],[0,0,0]],                    // S
    [[5,5,0],[0,5,5],[0,0,0]],                    // Z
    [[6,0,0],[6,6,6],[0,0,0]],                    // J
    [[0,0,7],[7,7,7],[0,0,0]],                    // L
  ];

  const LOCK_DELAY = 500;
  const POINTS = [0, 100, 300, 500, 800];

  // ── Canvas contexts ──
  const boardCanvas = document.getElementById("board");
  const ctx = boardCanvas.getContext("2d");
  const nextCanvas = document.getElementById("next-canvas");
  const nctx = nextCanvas.getContext("2d");
  const holdCanvas = document.getElementById("hold-canvas");
  const hctx = holdCanvas.getContext("2d");

  // ── DOM refs ──
  const scoreEl = document.getElementById("score");
  const levelEl = document.getElementById("level");
  const linesEl = document.getElementById("lines");
  const overlay = document.getElementById("overlay");
  const overlayText = document.getElementById("overlay-text");
  const overlaySub = document.getElementById("overlay-sub");

  // ── State ──
  let board, piece, nextQueue, holdPiece, canHold;
  let score, level, totalLines;
  let dropInterval, dropTimer, lockTimer;
  let paused, gameOver;
  let animatingRows = [];
  let animTimer = 0;
  const ANIM_DURATION = 300;

  // ── Bag randomizer (7-bag) ──
  let bag = [];
  function nextPieceType() {
    if (bag.length === 0) {
      bag = [1, 2, 3, 4, 5, 6, 7];
      for (let i = bag.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [bag[i], bag[j]] = [bag[j], bag[i]];
      }
    }
    return bag.pop();
  }

  function createBoard() {
    return Array.from({ length: ROWS }, () => new Array(COLS).fill(EMPTY));
  }

  function cloneMatrix(m) {
    return m.map(r => [...r]);
  }

  function rotate(matrix, dir) {
    const n = matrix.length;
    const out = Array.from({ length: n }, () => new Array(n).fill(0));
    for (let y = 0; y < n; y++)
      for (let x = 0; x < n; x++)
        out[dir === 1 ? x : n - 1 - x][dir === 1 ? n - 1 - y : y] = matrix[y][x];
    return out;
  }

  // SRS wall kick data
  const KICKS = {
    normal: [
      [[0,0],[-1,0],[-1,1],[0,-2],[-1,-2]],
      [[0,0],[1,0],[1,-1],[0,2],[1,2]],
      [[0,0],[1,0],[1,1],[0,-2],[1,-2]],
      [[0,0],[-1,0],[-1,-1],[0,2],[-1,2]],
    ],
    I: [
      [[0,0],[-2,0],[1,0],[-2,-1],[1,2]],
      [[0,0],[2,0],[-1,0],[2,1],[-1,-2]],
      [[0,0],[-1,0],[2,0],[-1,2],[2,-1]],
      [[0,0],[1,0],[-2,0],[1,-2],[-2,1]],
    ],
  };

  function newPiece(type) {
    const shape = SHAPES[type].map(r => [...r]);
    return {
      type,
      shape,
      x: Math.floor((COLS - shape[0].length) / 2),
      y: type === 1 ? -1 : 0,
      rotation: 0,
    };
  }

  function collides(shape, offX, offY) {
    for (let y = 0; y < shape.length; y++)
      for (let x = 0; x < shape[y].length; x++) {
        if (!shape[y][x]) continue;
        const nx = offX + x, ny = offY + y;
        if (nx < 0 || nx >= COLS || ny >= ROWS) return true;
        if (ny >= 0 && board[ny][nx]) return true;
      }
    return false;
  }

  function lock() {
    const { shape, x, y, type } = piece;
    for (let r = 0; r < shape.length; r++)
      for (let c = 0; c < shape[r].length; c++)
        if (shape[r][c] && y + r >= 0) board[y + r][x + c] = type;

    const full = [];
    for (let r = 0; r < ROWS; r++)
      if (board[r].every(v => v !== EMPTY)) full.push(r);

    if (full.length) {
      animatingRows = full;
      animTimer = performance.now();
    } else {
      spawnNext();
    }
  }

  function clearAnimatedRows() {
    const cleared = animatingRows.length;
    for (const r of animatingRows.sort((a, b) => b - a)) {
      board.splice(r, 1);
      board.unshift(new Array(COLS).fill(EMPTY));
    }
    animatingRows = [];

    totalLines += cleared;
    score += POINTS[cleared] * level;
    level = Math.floor(totalLines / 10) + 1;
    dropInterval = Math.max(50, 1000 - (level - 1) * 75);

    scoreEl.textContent = score;
    levelEl.textContent = level;
    linesEl.textContent = totalLines;

    spawnNext();
  }

  function spawnNext() {
    piece = newPiece(nextQueue.shift());
    nextQueue.push(nextPieceType());
    canHold = true;
    lockTimer = null;

    if (collides(piece.shape, piece.x, piece.y)) {
      gameOver = true;
      overlayText.textContent = "GAME OVER";
      overlaySub.textContent = `Score: ${score}  |  Press R to restart`;
      overlay.classList.remove("hidden");
    }
  }

  function ghostY() {
    let gy = piece.y;
    while (!collides(piece.shape, piece.x, gy + 1)) gy++;
    return gy;
  }

  // ── Drawing ──
  function drawBlock(context, x, y, colorIdx, alpha = 1) {
    const c = COLORS[colorIdx];
    context.globalAlpha = alpha;
    context.fillStyle = c;
    context.fillRect(x * BLOCK + 1, y * BLOCK + 1, BLOCK - 2, BLOCK - 2);
    context.globalAlpha = 1;
  }

  function drawBoard() {
    ctx.fillStyle = "#1a1a2e";
    ctx.fillRect(0, 0, boardCanvas.width, boardCanvas.height);

    // grid lines
    ctx.strokeStyle = "rgba(255,255,255,0.03)";
    ctx.lineWidth = 1;
    for (let r = 0; r <= ROWS; r++) {
      ctx.beginPath(); ctx.moveTo(0, r * BLOCK); ctx.lineTo(COLS * BLOCK, r * BLOCK); ctx.stroke();
    }
    for (let c = 0; c <= COLS; c++) {
      ctx.beginPath(); ctx.moveTo(c * BLOCK, 0); ctx.lineTo(c * BLOCK, ROWS * BLOCK); ctx.stroke();
    }

    // locked blocks
    for (let r = 0; r < ROWS; r++)
      for (let c = 0; c < COLS; c++)
        if (board[r][c]) {
          const flash = animatingRows.includes(r);
          if (flash) {
            const t = Math.min(1, (performance.now() - animTimer) / ANIM_DURATION);
            ctx.globalAlpha = 1 - t;
            ctx.fillStyle = "#fff";
            ctx.fillRect(c * BLOCK + 1, r * BLOCK + 1, BLOCK - 2, BLOCK - 2);
            ctx.globalAlpha = 1;
          } else {
            drawBlock(ctx, c, r, board[r][c]);
          }
        }

    if (!piece || gameOver) return;

    // ghost
    const gy = ghostY();
    for (let r = 0; r < piece.shape.length; r++)
      for (let c = 0; c < piece.shape[r].length; c++)
        if (piece.shape[r][c] && piece.y + r >= 0)
          drawBlock(ctx, piece.x + c, gy + r, piece.type, GHOST_ALPHA);

    // active piece
    for (let r = 0; r < piece.shape.length; r++)
      for (let c = 0; c < piece.shape[r].length; c++)
        if (piece.shape[r][c] && piece.y + r >= 0)
          drawBlock(ctx, piece.x + c, piece.y + r, piece.type);
  }

  function drawPreview(context, canvas, types) {
    context.fillStyle = "#1a1a2e";
    context.fillRect(0, 0, canvas.width, canvas.height);
    types.forEach((type, idx) => {
      if (!type) return;
      const shape = SHAPES[type];
      const size = shape.length;
      const bk = 24;
      const ox = (canvas.width - size * bk) / 2;
      const oy = idx * 120 + (120 - size * bk) / 2;
      for (let r = 0; r < size; r++)
        for (let c = 0; c < size; c++)
          if (shape[r][c]) {
            context.fillStyle = COLORS[type];
            context.fillRect(ox + c * bk + 1, oy + r * bk + 1, bk - 2, bk - 2);
          }
    });
  }

  // ── Input ──
  function tryMove(dx, dy) {
    if (!collides(piece.shape, piece.x + dx, piece.y + dy)) {
      piece.x += dx;
      piece.y += dy;
      if (dy === 0 && lockTimer !== null) lockTimer = performance.now();
      return true;
    }
    return false;
  }

  function tryRotate(dir) {
    const rotated = rotate(piece.shape, dir);
    const kickTable = piece.type === 1 ? KICKS.I : KICKS.normal;
    const idx = (piece.rotation * 2 + (dir === 1 ? 0 : 1)) % 4;
    for (const [kx, ky] of kickTable[idx]) {
      if (!collides(rotated, piece.x + kx, piece.y - ky)) {
        piece.shape = rotated;
        piece.x += kx;
        piece.y -= ky;
        piece.rotation = (piece.rotation + dir + 4) % 4;
        if (lockTimer !== null) lockTimer = performance.now();
        return true;
      }
    }
    return false;
  }

  function hardDrop() {
    let rows = 0;
    while (!collides(piece.shape, piece.x, piece.y + 1)) { piece.y++; rows++; }
    score += rows * 2;
    scoreEl.textContent = score;
    lock();
  }

  function holdSwap() {
    if (!canHold) return;
    canHold = false;
    const t = piece.type;
    if (holdPiece) {
      piece = newPiece(holdPiece);
    } else {
      piece = newPiece(nextQueue.shift());
      nextQueue.push(nextPieceType());
    }
    holdPiece = t;
    lockTimer = null;
    drawPreview(hctx, holdCanvas, [holdPiece]);
  }

  document.addEventListener("keydown", (e) => {
    if (e.key === "r" || e.key === "R") { init(); return; }
    if (gameOver) return;
    if (e.key === "p" || e.key === "P") {
      paused = !paused;
      if (paused) {
        overlayText.textContent = "PAUSED";
        overlaySub.textContent = "Press P to resume";
        overlay.classList.remove("hidden");
      } else {
        overlay.classList.add("hidden");
        dropTimer = performance.now();
      }
      return;
    }
    if (paused) return;

    switch (e.key) {
      case "ArrowLeft":  tryMove(-1, 0); break;
      case "ArrowRight": tryMove(1, 0);  break;
      case "ArrowDown":  if (tryMove(0, 1)) { score += 1; scoreEl.textContent = score; } break;
      case "ArrowUp":    tryRotate(1);     break;
      case "z": case "Z": tryRotate(-1);   break;
      case " ":          hardDrop();       break;
      case "c": case "C": holdSwap();      break;
    }
    e.preventDefault();
  });

  // ── Game loop ──
  function update(now) {
    requestAnimationFrame(update);
    if (paused || gameOver) { drawBoard(); return; }

    if (animatingRows.length) {
      if (now - animTimer >= ANIM_DURATION) clearAnimatedRows();
      drawBoard();
      return;
    }

    if (now - dropTimer > dropInterval) {
      dropTimer = now;
      if (!tryMove(0, 1)) {
        if (lockTimer === null) lockTimer = now;
      }
    }

    if (lockTimer !== null && now - lockTimer >= LOCK_DELAY) {
      lock();
    }

    drawBoard();
    drawPreview(nctx, nextCanvas, nextQueue.slice(0, 3));
  }

  function init() {
    board = createBoard();
    bag = [];
    nextQueue = [];
    for (let i = 0; i < 4; i++) nextQueue.push(nextPieceType());
    holdPiece = null;
    canHold = true;
    score = 0; level = 1; totalLines = 0;
    dropInterval = 1000;
    dropTimer = performance.now();
    lockTimer = null;
    paused = false;
    gameOver = false;
    animatingRows = [];

    scoreEl.textContent = score;
    levelEl.textContent = level;
    linesEl.textContent = totalLines;

    hctx.fillStyle = "#1a1a2e";
    hctx.fillRect(0, 0, holdCanvas.width, holdCanvas.height);

    overlay.classList.add("hidden");

    piece = newPiece(nextQueue.shift());
    nextQueue.push(nextPieceType());
  }

  init();
  requestAnimationFrame(update);
})();
