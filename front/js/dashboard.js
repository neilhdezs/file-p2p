/**
 * ═══════════════════════════════════════════════════════════════════════════════
 * DASHBOARD — SSE live updates, room rendering, create/join modals
 * ═══════════════════════════════════════════════════════════════════════════════
 */

// ═══════════════════════════════════════════════════════════════════════════════
//  STATE
// ═══════════════════════════════════════════════════════════════════════════════

let rooms = [];
let sseSource = null;

// ═══════════════════════════════════════════════════════════════════════════════
//  SSE CONNECTION
// ═══════════════════════════════════════════════════════════════════════════════

function connectSSE() {
    const dot = document.getElementById('sseDot');
    const label = document.getElementById('sseLabel');

    sseSource = new EventSource(`${CONFIG.API_URL}/api/rooms/events`);

    sseSource.addEventListener('rooms', (e) => {
        try {
            rooms = JSON.parse(e.data);
            renderRooms();
            updateStats();
        } catch (err) {
            console.error('[SSE] Parse error:', err);
        }
    });

    sseSource.addEventListener('transfer', (e) => {
        try {
            const data = JSON.parse(e.data);
            updateRoomTransfer(data.roomId, data.transfers);
        } catch (err) {
            console.error('[SSE] Transfer parse error:', err);
        }
    });

    sseSource.onopen = () => {
        dot.classList.add('connected');
        dot.classList.remove('disconnected');
        label.textContent = 'Live';
        console.log('[SSE] Connected');
    };

    sseSource.onerror = () => {
        dot.classList.add('disconnected');
        dot.classList.remove('connected');
        label.textContent = 'Offline';
        console.warn('[SSE] Connection error, will auto-reconnect');
    };
}

// ═══════════════════════════════════════════════════════════════════════════════
//  RENDERING
// ═══════════════════════════════════════════════════════════════════════════════

function renderRooms() {
    const grid = document.getElementById('roomsGrid');
    const empty = document.getElementById('emptyState');
    const search = document.getElementById('searchInput').value.toLowerCase();

    const filtered = rooms.filter(r =>
        !search || r.roomId.toLowerCase().includes(search)
    );

    if (filtered.length === 0) {
        grid.innerHTML = '';
        grid.appendChild(empty);
        empty.style.display = 'block';
        return;
    }

    empty.style.display = 'none';

    grid.innerHTML = filtered.map(room => {
        const status = getStatus(room);
        const transfers = room.transfers || [];
        const transfersHtml = transfers.length > 0 ? `
            <div class="transfer-list">
                ${transfers.map(t => `
                    <div class="transfer-item">
                        <div class="transfer-info">
                            <span>${t.direction === 'send' ? '⬆' : '⬇'} ${truncate(t.fileName, 25)}</span>
                            <span>${t.percent.toFixed(1)}%</span>
                        </div>
                        <div class="progress-bar">
                            <div class="progress-fill" style="width: ${t.percent}%"></div>
                        </div>
                    </div>
                `).join('')}
            </div>
        ` : '';

        const age = formatAge(room.createdAt);

        return `
            <div class="room-card" onclick="quickJoin('${room.roomId}')">
                <div class="room-header">
                    <div class="room-id">${room.roomId}</div>
                    <span class="room-status ${status.cls}">${status.text}</span>
                </div>
                <div class="room-meta">
                    <div class="room-meta-item">
                        <span class="room-meta-icon">👥</span>
                        <span>${room.currentPeers} / ${room.maxPeers}</span>
                    </div>
                    <div class="room-meta-item">
                        <span class="room-meta-icon">🕐</span>
                        <span>${age}</span>
                    </div>
                </div>
                ${transfersHtml}
            </div>
        `;
    }).join('');
}

function getStatus(room) {
    if (room.isFull) return { text: 'Full', cls: 'full' };
    if (room.transfers && room.transfers.length > 0) return { text: 'Transferring', cls: 'transferring' };
    if (room.currentPeers > 0) return { text: 'Active', cls: 'idle' };
    return { text: 'Waiting', cls: 'waiting' };
}

function updateStats() {
    document.getElementById('roomCount').textContent = rooms.length;
    const totalPeers = rooms.reduce((sum, r) => sum + r.currentPeers, 0);
    document.getElementById('peerCount').textContent = totalPeers;
}

function updateRoomTransfer(roomId, transfers) {
    const room = rooms.find(r => r.roomId === roomId);
    if (room) {
        room.transfers = Object.values(transfers);
        renderRooms();
    }
}

// ═══════════════════════════════════════════════════════════════════════════════
//  HELPERS
// ═══════════════════════════════════════════════════════════════════════════════

function truncate(str, max) {
    return str.length > max ? str.substring(0, max) + '…' : str;
}

function formatAge(timestamp) {
    if (!timestamp) return 'Unknown';
    const diff = Date.now() - timestamp;
    const mins = Math.floor(diff / 60000);
    if (mins < 1) return 'Just now';
    if (mins < 60) return `${mins}m ago`;
    const hours = Math.floor(mins / 60);
    return `${hours}h ago`;
}

// ═══════════════════════════════════════════════════════════════════════════════
//  MODAL HANDLERS
// ═══════════════════════════════════════════════════════════════════════════════

document.getElementById('createRoomBtn').onclick = () => {
    document.getElementById('createModal').classList.add('active');
    document.getElementById('createPassword').focus();
};

document.getElementById('createCancelBtn').onclick = () => {
    document.getElementById('createModal').classList.remove('active');
    document.getElementById('createError').style.display = 'none';
};

document.getElementById('joinRoomBtn').onclick = () => {
    document.getElementById('joinModal').classList.add('active');
    document.getElementById('joinRoomId').focus();
};

document.getElementById('joinCancelBtn').onclick = () => {
    document.getElementById('joinModal').classList.remove('active');
    document.getElementById('joinError').style.display = 'none';
};

// Quick join from room card click
function quickJoin(roomId) {
    document.getElementById('joinRoomId').value = roomId;
    document.getElementById('joinModal').classList.add('active');
    document.getElementById('joinPassword').focus();
}

// Close modals on overlay click
document.querySelectorAll('.modal-overlay').forEach(overlay => {
    overlay.addEventListener('click', (e) => {
        if (e.target === overlay) overlay.classList.remove('active');
    });
});

// Close modals on Escape
document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
        document.querySelectorAll('.modal-overlay.active').forEach(m => m.classList.remove('active'));
    }
});

// ═══════════════════════════════════════════════════════════════════════════════
//  CREATE ROOM
// ═══════════════════════════════════════════════════════════════════════════════

document.getElementById('createSubmitBtn').onclick = async () => {
    const roomId = document.getElementById('createRoomId').value.trim();
    const password = document.getElementById('createPassword').value;
    const maxPeers = parseInt(document.getElementById('createMaxPeers').value);
    const errorEl = document.getElementById('createError');

    if (!password) {
        errorEl.textContent = 'Password is required';
        errorEl.style.display = 'block';
        return;
    }

    try {
        const result = await RoomApiClient.createRoom(roomId || undefined, password, maxPeers);
        document.getElementById('createModal').classList.remove('active');
        window.location.href = `room.html?roomId=${encodeURIComponent(result.roomId)}&token=${encodeURIComponent(result.token)}`;
    } catch (err) {
        errorEl.textContent = err.message;
        errorEl.style.display = 'block';
    }
};

// ═══════════════════════════════════════════════════════════════════════════════
//  JOIN ROOM
// ═══════════════════════════════════════════════════════════════════════════════

document.getElementById('joinSubmitBtn').onclick = async () => {
    const roomId = document.getElementById('joinRoomId').value.trim();
    const password = document.getElementById('joinPassword').value;
    const errorEl = document.getElementById('joinError');

    if (!roomId || !password) {
        errorEl.textContent = 'Room ID and password are required';
        errorEl.style.display = 'block';
        return;
    }

    try {
        const result = await RoomApiClient.joinRoom(roomId, password);
        document.getElementById('joinModal').classList.remove('active');
        window.location.href = `room.html?roomId=${encodeURIComponent(result.roomId)}&token=${encodeURIComponent(result.token)}`;
    } catch (err) {
        errorEl.textContent = err.message;
        errorEl.style.display = 'block';
    }
};

// Search filtering
document.getElementById('searchInput').addEventListener('input', () => renderRooms());

// ═══════════════════════════════════════════════════════════════════════════════
//  INIT
// ═══════════════════════════════════════════════════════════════════════════════

connectSSE();
