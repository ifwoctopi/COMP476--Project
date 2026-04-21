/**
 * ============================================================
 *  NETWORKED TIC-TAC-TOE  —  WebSocket Server
 *  File: tictactoe-server.js
 *  Run: node tictactoe-server.js
 * ============================================================
 *
 *  SOCKET PROGRAMMING CONCEPTS DEMONSTRATED:
 *  ─────────────────────────────────────────
 *  1. SERVER SOCKET (net/ws module): A process that LISTENS on
 *     a TCP port and accepts incoming connections from clients.
 *
 *  2. CLIENT SOCKET: Each browser tab that connects gets its
 *     own unique socket object — a bidirectional communication
 *     channel between server and that specific browser.
 *
 *  3. MESSAGE PASSING: Instead of shared memory, the server and
 *     clients communicate by sending JSON-serialised "messages"
 *     over their socket connections.  This mirrors how real
 *     distributed systems communicate over a network.
 *
 *  4. EVENT-DRIVEN I/O: Node.js uses an event loop.  We register
 *     callbacks for events like 'connection', 'message', 'close'
 *     rather than blocking threads while waiting for data.
 *
 *  WebSocket (ws) vs raw TCP:
 *  WebSocket is built ON TOP of TCP.  It adds a handshake and
 *  framing protocol so browsers can talk to it.  Raw TCP sockets
 *  work the same way conceptually — connect, send bytes, receive
 *  bytes, close.
 * ============================================================
 */

// ── Dependencies ─────────────────────────────────────────────
// 'ws' is a lightweight WebSocket library for Node.js.
// Install with:  npm install ws
const { WebSocketServer, WebSocket } = require("ws");

// ── Configuration ─────────────────────────────────────────────
const PORT = 8080; // The TCP port this server will LISTEN on.
                   // Both devices must be able to reach this port.
                   // On your LAN, open this port in your firewall.

// ── Game State ────────────────────────────────────────────────
/**
 * A "room" holds everything about one active game session:
 *   players  — up to 2 WebSocket connections (the actual sockets)
 *   board    — 9-cell array; null = empty, 'X' or 'O' = occupied
 *   turn     — whose turn it is ('X' always goes first)
 *   gameOver — prevents moves after the game ends
 */
let room = {
  players: [],   // Array of WebSocket objects (max 2)
  board:   Array(9).fill(null),
  turn:    "X",
  gameOver: false,
};

// ── Win Detection ─────────────────────────────────────────────
/**
 * All 8 possible winning lines on a 3×3 board (by cell index):
 *   0 1 2
 *   3 4 5
 *   6 7 8
 */
const WIN_LINES = [
  [0,1,2], [3,4,5], [6,7,8], // rows
  [0,3,6], [1,4,7], [2,5,8], // columns
  [0,4,8], [2,4,6],           // diagonals
];

/**
 * checkWinner — scans every winning line.
 * Returns the winner symbol ('X' or 'O'), or null if no winner yet.
 */
function checkWinner(board) {
  for (const [a, b, c] of WIN_LINES) {
    if (board[a] && board[a] === board[b] && board[a] === board[c]) {
      return board[a]; // Found a winning symbol
    }
  }
  return null;
}

// ── Broadcast Helper ──────────────────────────────────────────
/**
 * broadcast — sends a message to ALL connected players.
 *
 * SOCKET CONCEPT: The server acts as a "relay".
 * When player X makes a move, the server receives that move on
 * player X's socket, then BROADCASTS it to ALL sockets — so
 * player O's screen also updates.  Neither client ever talks
 * directly to the other; everything goes through the server.
 *
 * @param {Object} msgObj — plain JS object; will be JSON-stringified
 */
function broadcast(msgObj) {
  const json = JSON.stringify(msgObj);
  for (const ws of room.players) {
    // Only send to sockets that are still open (readyState === OPEN)
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(json); // ws.send() writes bytes to the TCP stream
    }
  }
}

/**
 * sendTo — sends a message to ONE specific player socket.
 *
 * SOCKET CONCEPT: Because each connected player has its OWN
 * socket object, the server can address messages privately —
 * just like sending a letter to a specific person.
 *
 * @param {WebSocket} ws  — the target socket
 * @param {Object}    msg — message payload
 */
function sendTo(ws, msg) {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(msg));
  }
}

// ── Reset Game ────────────────────────────────────────────────
/** Clears the board and resets turn/gameOver without kicking players. */
function resetGame() {
  room.board    = Array(9).fill(null);
  room.turn     = "X";
  room.gameOver = false;
}

// ── Create the WebSocket Server ───────────────────────────────
/**
 * SOCKET CONCEPT — SERVER SOCKET / LISTEN:
 * new WebSocketServer({ port }) does the same thing as the POSIX
 * sequence:  socket() → bind() → listen()
 * It creates a server socket, binds it to PORT, and starts
 * listening for incoming TCP connection requests.
 */
const wss = new WebSocketServer({ port: PORT });

console.log(`🎮  Tic-Tac-Toe server listening on ws://0.0.0.0:${PORT}`);
console.log(`    Share your local IP with the second player.`);
console.log(`    Find it with: ipconfig (Windows) or ifconfig (Mac/Linux)\n`);

// ── Handle Incoming Connections ───────────────────────────────
/**
 * SOCKET CONCEPT — ACCEPT / CONNECT:
 * The 'connection' event fires each time a client completes the
 * WebSocket handshake.  The callback receives 'ws' — the NEW,
 * dedicated socket for THAT client.  Think of it as the server
 * picking up a phone call and handing the receiver to a handler.
 */
wss.on("connection", (ws, req) => {
  const clientIP = req.socket.remoteAddress; // Peer's IP address
  console.log(`[+] New connection from ${clientIP}`);

  // ── Reject if Room is Full ──────────────────────────────────
  if (room.players.length >= 2) {
    // SOCKET CONCEPT: We can send a message then immediately close
    // the socket.  close() triggers a TCP FIN — a graceful teardown.
    sendTo(ws, { type: "error", message: "Room is full. Try again later." });
    ws.close();
    console.log(`    → Room full, connection rejected.`);
    return;
  }

  // ── Assign Symbol (X or O) ─────────────────────────────────
  /**
   * The FIRST player to connect becomes 'X' (index 0).
   * The SECOND player becomes 'O' (index 1).
   * We store the symbol directly on the socket object so we can
   * look it up later when handling that player's moves.
   */
  ws.symbol = room.players.length === 0 ? "X" : "O";
  room.players.push(ws); // Register this socket in our room
  console.log(`    → Assigned symbol: ${ws.symbol}  (${room.players.length}/2 players)`);

  // Send the joining player their symbol and current board state
  sendTo(ws, {
    type:   "assign",
    symbol: ws.symbol,
    board:  room.board,
    turn:   room.turn,
  });

  // Once both players are connected, tell everyone to start
  if (room.players.length === 2) {
    broadcast({ type: "start", message: "Both players connected! X goes first." });
    console.log(`    → Game started!\n`);
  } else {
    // First player must wait
    sendTo(ws, { type: "waiting", message: "Waiting for second player to connect…" });
  }

  // ── Handle Incoming Messages ────────────────────────────────
  /**
   * SOCKET CONCEPT — RECEIVE DATA:
   * The 'message' event fires whenever data arrives on this socket.
   * In raw TCP you'd call recv(); here the ws library handles
   * framing and calls this callback with the decoded payload.
   */
  ws.on("message", (raw) => {
    let msg;
    try {
      msg = JSON.parse(raw); // All messages are JSON objects
    } catch {
      return; // Ignore malformed data
    }

    console.log(`[MSG] ${ws.symbol}: ${JSON.stringify(msg)}`);

    // ── Handle a Move ─────────────────────────────────────────
    if (msg.type === "move") {
      const index = msg.index; // 0-8 cell index

      // Validate: game not over, it's this player's turn, cell is empty
      if (room.gameOver)                       return;
      if (room.turn !== ws.symbol)             return;
      if (room.board[index] !== null)          return;
      if (index < 0 || index > 8)             return;

      // Apply the move to the shared board state
      room.board[index] = ws.symbol;

      // Check for a winner after this move
      const winner = checkWinner(room.board);
      const isDraw = !winner && room.board.every(cell => cell !== null);

      if (winner || isDraw) {
        room.gameOver = true;
        // Broadcast the final board state and result to BOTH players
        broadcast({
          type:   "gameOver",
          board:  room.board,
          winner: winner || null, // null means draw
          draw:   isDraw,
        });
        console.log(`    → Game over. ${isDraw ? "Draw!" : `Winner: ${winner}`}\n`);
      } else {
        // Flip whose turn it is
        room.turn = room.turn === "X" ? "O" : "X";
        // Broadcast updated board + new turn to both players
        broadcast({
          type:  "update",
          board: room.board,
          turn:  room.turn,
          last:  index, // Which cell was just played
        });
      }
    }

    // ── Handle a Rematch Request ──────────────────────────────
    if (msg.type === "rematch") {
      resetGame();
      broadcast({
        type:    "rematch",
        board:   room.board,
        turn:    room.turn,
        message: "New game! X goes first.",
      });
      console.log(`    → Rematch started.\n`);
    }
  });

  // ── Handle Disconnection ───────────────────────────────────
  /**
   * SOCKET CONCEPT — CLOSE / FIN:
   * The 'close' event fires when the TCP connection is torn down
   * (either gracefully via FIN or abruptly via RST/timeout).
   * We must clean up server state and notify the remaining player.
   */
  ws.on("close", () => {
    console.log(`[-] ${ws.symbol} disconnected from ${clientIP}`);
    // Remove this socket from the room's player list
    room.players = room.players.filter(p => p !== ws);
    resetGame();
    // Notify the remaining player (if any) that their opponent left
    broadcast({
      type:    "opponentLeft",
      message: "Your opponent disconnected. Waiting for new player…",
    });
    console.log(`    → Room reset. Waiting for new players.\n`);
  });

  // ── Handle Socket Errors ───────────────────────────────────
  /**
   * SOCKET CONCEPT — ERROR HANDLING:
   * Network errors (connection reset, timeout, etc.) surface here.
   * Always handle 'error' on sockets — an unhandled error event
   * in Node.js will crash the process.
   */
  ws.on("error", (err) => {
    console.error(`[ERR] Socket error for ${ws.symbol}: ${err.message}`);
  });
});

// ── Server-level error (e.g. port already in use) ─────────────
wss.on("error", (err) => {
  console.error(`[SERVER ERR] ${err.message}`);
});