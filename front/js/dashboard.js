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
//  DOM REFS
// ═══════════════════════════════════════════════════════════════════════════════

const grid = document.getElementById('roomsGrid');
const empty = document.getElementById('emptyState');

// ═══════════════════════════════════════════════════════════════════════════════
//  SSE CONNECTION
// ═══════════════════════════════════════════════════════════════════════════════

function connectSSE() {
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
        console.log('[SSE] Connected');
    };

    sseSource.onerror = () => {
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

    const search = document.getElementById('searchInput').value.toLowerCase();
    const filtered = rooms.filter(r => r.roomId.toLowerCase().includes(search));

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


function animateValue(obj, start, end, duration) {
    if (start === end) return;

    // Cancel any ongoing animation on this element
    if (obj.dataset.animId) {
        cancelAnimationFrame(parseFloat(obj.dataset.animId));
    }

    let startTimestamp = null;
    const step = (timestamp) => {
        if (!startTimestamp) startTimestamp = timestamp;
        const progress = Math.min((timestamp - startTimestamp) / duration, 1);
        // Ease-out effect
        const ease = 1 - Math.pow(1 - progress, 3);
        obj.textContent = Math.floor(start + (end - start) * ease);
        if (progress < 1) {
            obj.dataset.animId = window.requestAnimationFrame(step);
        } else {
            obj.textContent = end;
            delete obj.dataset.animId;
        }
    };
    obj.dataset.animId = window.requestAnimationFrame(step);
}

function updateStats() {
    const totalPeers = rooms.reduce((acc, r) => acc + r.currentPeers, 0);

    const roomEl = document.getElementById('roomCount');
    if (roomEl) {
        const current = parseInt(roomEl.textContent) || 0;
        if (current !== rooms.length) {
            animateValue(roomEl, current, rooms.length, 800);
        }
    }

    const peerEl = document.getElementById('peerCount');
    if (peerEl) {
        const current = parseInt(peerEl.textContent) || 0;
        if (current !== totalPeers) {
            animateValue(peerEl, current, totalPeers, 800);
        }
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
//  UNIFIED ENTRY MODAL HANDLERS
// ═══════════════════════════════════════════════════════════════════════════════

const entryModal = document.getElementById('entryModal');
const step1 = document.getElementById('step1');
const step2 = document.getElementById('step2');
const step1Error = document.getElementById('step1Error');
const step2Error = document.getElementById('step2Error');
let entryMode = 'create'; // 'create' or 'join'

function showStep1() {
    step1.style.display = 'block';
    step2.style.display = 'none';
    step1Error.style.display = 'none';
    step2Error.style.display = 'none';
    document.getElementById('entryRoomId').value = '';
    document.getElementById('entryRoomId').focus();
    document.getElementById('entryNextBtn').disabled = false;
    document.getElementById('entryNextBtn').textContent = 'Next';
}

document.getElementById('openEntryBtn').onclick = () => {
    entryModal.classList.add('active');
    showStep1();
};

document.getElementById('entryCancelBtn').onclick = () => {
    entryModal.classList.remove('active');
};

document.getElementById('entryNextBtn').onclick = async () => {
    const roomIdInput = document.getElementById('entryRoomId');
    const roomId = roomIdInput.value.trim();
    const btn = document.getElementById('entryNextBtn');

    step1Error.style.display = 'none';

    if (!roomId) {
        // Mode: CREATE (Auto ID)
        entryMode = 'create';
        setupStep2(null, false);
    } else {
        // Check if exists
        try {
            btn.disabled = true;
            btn.textContent = 'Checking...';

            const data = await RoomApiClient.getRoom(roomId);

            if (data.exists) {
                // Mode: JOIN
                entryMode = 'join';
                setupStep2(roomId, true);
            } else {
                // Mode: CREATE (Custom ID)
                entryMode = 'create';
                setupStep2(roomId, false);
            }
        } catch (err) {
            step1Error.textContent = 'Error checking room. Try again.';
            step1Error.style.display = 'block';
            console.error(err);
        } finally {
            btn.disabled = false;
            btn.textContent = 'Next';
        }
    }
};

function setupStep2(roomId, exists) {
    step1.style.display = 'none';
    step2.style.display = 'block';

    document.getElementById('entryPassword').value = '';
    document.getElementById('entryPassword').focus();

    const title = document.getElementById('step2Title');
    const maxPeersGroup = document.getElementById('maxPeersGroup');
    const submitBtn = document.getElementById('entrySubmitBtn');
    const idDisplay = roomId || 'Auto-generated ID';

    if (exists) {
        title.textContent = `Join Room: ${roomId}`;
        maxPeersGroup.style.display = 'none';
        submitBtn.textContent = 'Join Room';
        submitBtn.className = 'btn btn-success';
    } else {
        title.textContent = roomId ? `Create Room: ${roomId}` : 'Create New Room';
        maxPeersGroup.style.display = 'none'; // USER REQ: Limit to 2 everywhere, hide option
        submitBtn.textContent = 'Create Room';
        submitBtn.className = 'btn btn-primary';
    }
}

document.getElementById('entryBackBtn').onclick = () => {
    step2.style.display = 'none';
    step1.style.display = 'block';
};

document.getElementById('entrySubmitBtn').onclick = async () => {
    const roomIdInput = document.getElementById('entryRoomId').value.trim();
    const password = document.getElementById('entryPassword').value;
    const maxPeers = parseInt(document.getElementById('entryMaxPeers').value);

    if (!password) {
        step2Error.textContent = 'Password is required';
        step2Error.style.display = 'block';
        return;
    }

    try {
        let result;
        if (entryMode === 'join') {
            result = await RoomApiClient.joinRoom(roomIdInput, password);
        } else {
            // Force 2 peers as requested by user for stability
            result = await RoomApiClient.createRoom(roomIdInput || undefined, password, 2);
        }

        entryModal.classList.remove('active');
        window.location.href = `room.html?roomId=${encodeURIComponent(result.roomId)}&token=${encodeURIComponent(result.token)}`;

    } catch (err) {
        step2Error.textContent = err.message || 'Error occurred';
        step2Error.style.display = 'block';
    }
};

// Quick join from room card click
function quickJoin(roomId) {
    entryModal.classList.add('active');
    document.getElementById('entryRoomId').value = roomId;
    // We assume checking existence isn't needed if clicking a card,
    // but verifying ensures consistency. However, for speed, we trust the card.
    entryMode = 'join';
    setupStep2(roomId, true);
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

// Search filtering
document.getElementById('searchInput').addEventListener('input', () => renderRooms());

// ═══════════════════════════════════════════════════════════════════════════════
//  INIT
// ═══════════════════════════════════════════════════════════════════════════════

connectSSE();
