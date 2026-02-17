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
let roomsMap = new Map(); // For diffing updates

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
    // MASK FILENAMES FOR PRIVACY
    rooms.forEach(r => {
        if (r.transfers) {
            r.transfers.forEach(t => {
                const ext = t.fileName.split('.').pop();
                t.displayName = `anonymous_file.${ext || 'bin'}`;
            });
        }
    });

    // 1. Handle empty state
    if (filtered.length === 0) {
        // If we had rooms before, clear them
        if (grid.children.length > 1 || (grid.children.length === 1 && grid.children[0] !== empty)) {
            Array.from(grid.children).forEach(child => {
                if (child !== empty) child.remove();
            });
        }
        empty.style.display = 'block';
        return;
    }

    empty.style.display = 'none';

    // 2. Update or Create cards
    const currentIds = new Set();

    filtered.forEach(room => {
        currentIds.add(room.roomId);
        const age = formatAge(room.createdAt);
        const status = getStatus(room);

        let card = document.getElementById(`room-card-${room.roomId}`);

        // Content for meta and transfers
        const transfersHtml = (room.transfers || []).map(t => `
            <div class="transfer-item">
                <div class="transfer-info">
                    <span>${t.direction === 'send' ? '⬆' : '⬇'} ${t.displayName}</span>
                    <span>${t.percent.toFixed(1)}%</span>
                </div>
                <div class="progress-bar">
                    <div class="progress-fill" style="width: ${t.percent}%"></div>
                </div>
            </div>
        `).join('');

        const metaHtml = `
            <div class="room-meta-item">
                <span class="room-meta-icon">👥</span>
                <span>${room.currentPeers} / ${room.maxPeers}</span>
            </div>
            <div class="room-meta-item">
                <span class="room-meta-icon">🕐</span>
                <span>${age}</span>
            </div>
        `;

        if (!card) {
            // CREATE NEW
            card = document.createElement('div');
            card.id = `room-card-${room.roomId}`;
            card.className = 'room-card';
            card.onclick = () => quickJoin(room.roomId);
            card.innerHTML = `
                <div class="room-header">
                    <div class="room-id">${room.roomId}</div>
                    <span class="room-status ${status.cls}">${status.text}</span>
                </div>
                <div class="room-meta">${metaHtml}</div>
                <div class="transfer-list">${transfersHtml}</div>
            `;
            grid.appendChild(card);
        } else {
            // UPDATE EXISTING (Smoothly)
            // Only update parts that changed
            const statusEl = card.querySelector('.room-status');
            if (statusEl.textContent !== status.text || !statusEl.classList.contains(status.cls)) {
                statusEl.className = `room-status ${status.cls}`;
                statusEl.textContent = status.text;
            }

            const metaEl = card.querySelector('.room-meta');
            if (metaEl.innerHTML !== metaHtml) {
                metaEl.innerHTML = metaHtml;
            }

            const transferEl = card.querySelector('.transfer-list');
            // Always update transfers if they exist, simple innerHTML replace is fine for this small section
            // but checking length/content avoids flicker if nothing changed
            if (transferEl.innerHTML !== transfersHtml) {
                if (transfersHtml === '') {
                    transferEl.style.display = 'none';
                    transferEl.innerHTML = '';
                } else {
                    transferEl.style.display = 'block';
                    transferEl.innerHTML = transfersHtml;
                }
            }
        }
    });

    // 3. Remove deleted rooms
    Array.from(grid.children).forEach(child => {
        if (child === empty) return;
        const id = child.id.replace('room-card-', '');
        if (!currentIds.has(id)) {
            child.remove();
        }
    });
}

function getStatus(room) {
    if (room.isFull) return { text: 'Full', cls: 'full' };
    if (room.transfers && room.transfers.length > 0) return { text: 'Transferring', cls: 'transferring' };
    if (room.currentPeers > 0) return { text: 'Active', cls: 'idle' };
    return { text: 'Waiting', cls: 'waiting' };
}

function updateStats() {
    const totalPeers = rooms.reduce((acc, r) => acc + r.currentPeers, 0);

    // Fix flicker: only update if changed
    const roomEl = document.getElementById('roomCount');
    if (roomEl && roomEl.textContent != rooms.length) {
        roomEl.textContent = rooms.length;
    }

    const peerEl = document.getElementById('peerCount');
    if (peerEl && peerEl.textContent != totalPeers) {
        peerEl.textContent = totalPeers;
    }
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
