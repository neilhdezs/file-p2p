/**
 * ═══════════════════════════════════════════════════════════════════════════════
 * ROOM APP — WebSocket connection, file transfer, progress UI
 * ═══════════════════════════════════════════════════════════════════════════════
 */

// ═══════════════════════════════════════════════════════════════════════════════
//  URL PARAMS & VALIDATION
// ═══════════════════════════════════════════════════════════════════════════════

const params = new URLSearchParams(window.location.search);
const roomId = params.get('roomId');
const token = params.get('token');

if (!roomId || !token) {
    alert('Missing roomId or token. Please join via the dashboard.');
    window.location.href = 'index.html';
}

// ═══════════════════════════════════════════════════════════════════════════════
//  STATE
// ═══════════════════════════════════════════════════════════════════════════════

let signaling = null;
const peers = new Map(); // peerId -> P2PConnection
let myPeerId = null; // Will be assigned by OFFER/ANSWER handshake if needed, or we rely on tracking remotes. 
// Actually, we don't strictly need myPeerId if we tracking peers by their IDs from signaling.
let filesSentCount = 0;
let channelCheckInterval = null;
let isReceiving = false;
let isSending = false;

// ═══════════════════════════════════════════════════════════════════════════════
//  DOM REFS
// ═══════════════════════════════════════════════════════════════════════════════

const roomIdDisplay = document.getElementById('roomIdDisplay');
const connectionBadge = document.getElementById('connectionBadge');
const connectionText = document.getElementById('connectionText');
const peerCountEl = document.getElementById('peerCount');
const dataChannelStatusEl = document.getElementById('dataChannelStatus');
const filesSentEl = document.getElementById('filesSent');
const dropZone = document.getElementById('dropZone');
const fileInput = document.getElementById('fileInput');
const progressSection = document.getElementById('progressSection');
const progressIcon = document.getElementById('progressIcon');
const progressName = document.getElementById('progressName');
const progressPercent = document.getElementById('progressPercent');
const progressFill = document.getElementById('progressFill');
const progressLoaded = document.getElementById('progressLoaded');
const progressTotal = document.getElementById('progressTotal');
const receivedSection = document.getElementById('receivedSection');
const receivedList = document.getElementById('receivedList');
const logBox = document.getElementById('logBox');

roomIdDisplay.textContent = roomId;
document.title = `Room: ${roomId} — P2P Transfer`;

// ═══════════════════════════════════════════════════════════════════════════════
//  LOGGING
// ═══════════════════════════════════════════════════════════════════════════════

function log(msg) {
    const time = new Date().toLocaleTimeString();
    logBox.innerHTML += `<div>[${time}] ${msg}</div>`;
    logBox.scrollTop = logBox.scrollHeight;
    console.log(`[Room] ${msg}`);
}



// ═══════════════════════════════════════════════════════════════════════════════
//  FORMAT HELPERS
// ═══════════════════════════════════════════════════════════════════════════════

function formatSize(bytes) {
    const units = ['B', 'KB', 'MB', 'GB', 'TB'];
    let i = 0;
    while (bytes >= 1024 && i < units.length - 1) { bytes /= 1024; i++; }
    return `${bytes.toFixed(1)} ${units[i]}`;
}

// ═══════════════════════════════════════════════════════════════════════════════
//  CONNECTION
// ═══════════════════════════════════════════════════════════════════════════════

async function connect() {
    log('Connecting to signaling server...');

    signaling = new SignalingClient(roomId, token);

    // ── Signaling events ──
    signaling.on('ROOM_INFO', async (msg) => {
        log(`Joined room: ${msg.roomId} (${msg.currentPeers}/${msg.maxPeers} peers in room)`);

        // Capture my Peer ID assigned by server
        myPeerId = msg.peerId;
        console.log('[Room] Allocated Peer ID:', myPeerId);

        updatePeerCount(msg.currentPeers);
        updateConnectionUI('connected');

        // In Mesh, existing peers initiated connections to us. 
        // We just wait for OFFERS.
    });

    signaling.on('PEER_JOINED', async (msg) => {
        updatePeerCount(msg.currentPeers);
        log(`Peer joined: ${msg.peerId}`);

        // We are an existing peer. We MUST initiate connection to the newcomer.
        // This prevents glare and ensures mesh formation.
        createConnection(msg.peerId, true);
    });

    signaling.on('PEER_LEFT', (msg) => {
        updatePeerCount(msg.currentPeers);
        log(`Peer left: ${msg.peerId}`);

        const pc = peers.get(msg.peerId);
        if (pc) {
            pc.close();
            peers.delete(msg.peerId);
            updateDropZone();
        }
    });

    // ── Signaling Routing ──
    // Route messages to specific P2PConnection instances
    const routeSignal = async (msg, type) => {
        const targetId = msg.peerId; // In incoming msg, peerId is the SENDER.

        // TARGET CHECK: Ignore signals not intended for us
        // The payload usually contains 'target'.
        const payload = msg.payload || {};
        if (payload.target && myPeerId && payload.target !== myPeerId) {
            console.log(`[Signaling] Ignoring signal from ${targetId} for different target: ${payload.target}`);
            return;
        }

        if (!targetId) {
            console.warn('[Signaling] Received signal without peerId:', msg);
            return;
        }

        let pc = peers.get(targetId);

        // If we receive an OFFER from a peer we don't know yet, create a connection
        if (!pc && type === 'OFFER') {
            log(`Received OFFER from ${targetId} - accepting connection`);
            pc = createConnection(targetId, false);
        }

        if (pc) {
            await pc.handleSignal(msg);
        } else {
            console.warn(`[Signaling] Ignored ${type} from unknown peer ${targetId}`);
        }
    };

    signaling.on('OFFER', msg => routeSignal(msg, 'OFFER'));
    signaling.on('ANSWER', msg => routeSignal(msg, 'ANSWER'));
    signaling.on('CANDIDATE', msg => routeSignal(msg, 'CANDIDATE'));

    signaling.on('ERROR', (msg) => {
        log(`❌ Error: ${msg.message}`);
        updateConnectionUI('disconnected');
        setTimeout(() => { window.location.href = 'index.html'; }, 2000);
    });

    signaling.on('DISCONNECTED', () => {
        log('Disconnected from server');
        updateConnectionUI('disconnected');
        dropZone.classList.add('disabled');
        clearInterval(channelCheckInterval);
        peers.forEach(pc => pc.close());
        peers.clear();
    });

    try {
        await signaling.connect();
    } catch (err) {
        log(`❌ Connection failed: ${err.message}`);
        updateConnectionUI('disconnected');
    }

    // Monitor DataChannels
    channelCheckInterval = setInterval(() => {
        // Update status based on if ANY channel is open
        const activePeers = Array.from(peers.values()).filter(pc => pc.dataChannel?.readyState === 'open').length;
        if (activePeers > 0) {
            dataChannelStatusEl.textContent = `${activePeers} Connected`;
            updateDropZone();
        } else {
            dataChannelStatusEl.textContent = '—';
        }
    }, 500);
}

function createConnection(peerId, isInitiator) {
    if (peers.has(peerId)) return peers.get(peerId);

    const pc = new P2PConnection(signaling, isInitiator, peerId);
    peers.set(peerId, pc);

    pc.onProgress = (progress) => handleProgress(progress, peerId);
    pc.onFileReceived = (file) => handleFileReceived(file, peerId);

    // Initialize WebRTC (creates Offer if initiator)
    pc.initialize().catch(err => console.error(`[P2P] Init failed for ${peerId}:`, err));

    return pc;
}

function handleProgress(progress, peerId) {
    // Simple UI strategy: Show progress of the most active transfer or just overlay them.
    // For MVP Mesh: If multiple transfers happen, the bar might jump. 
    // We'll trust the "Exclusive Send" rule (only one sender at a time) to keep it sane.

    const cancelBtn = document.getElementById('cancelTransferBtn');

    if (progress.type === 'error') {
        progressName.textContent = `❌ ${progress.name}`;
        progressPercent.textContent = 'Cancelled';
        progressFill.style.backgroundColor = 'var(--error)';
        cancelBtn.style.display = 'none';
        isReceiving = false;
        isSending = false;
        setTimeout(() => {
            progressSection.classList.remove('active');
            progressFill.style.backgroundColor = '';
        }, 3000);
        return;
    }

    progressSection.classList.add('active');

    // Broadcast status
    if (progress.type === 'send') {
        isSending = true;
        progressIcon.textContent = '↑';
        progressName.textContent = `Broadcasting: ${progress.name}`;
    } else {
        isReceiving = true;
        progressIcon.textContent = '↓';
        progressName.textContent = `${progress.name} (from ${peerId.substr(0, 4)}...)`;
    }

    progressPercent.textContent = `${progress.percent}%`;
    progressFill.style.width = `${progress.percent}%`;
    progressLoaded.textContent = formatSize(progress.loaded);
    progressTotal.textContent = formatSize(progress.total);

    if (parseFloat(progress.percent) < 100) {
        cancelBtn.style.display = 'block';
        cancelBtn.onclick = () => {
            // Cancel ALL for broadcast, or specific? 
            // Currently cancels the specific peer reporting progress.
            // For broadcast, we should probably cancel all.
            if (isSending) {
                peers.forEach(p => p.cancelTransfer());
            } else {
                const pc = peers.get(peerId);
                if (pc) pc.cancelTransfer();
            }
        };
    } else {
        cancelBtn.style.display = 'none';
    }

    if (parseFloat(progress.percent) >= 100) {
        if (progress.type === 'send') {
            // Wait for all? For now, just show Done when this one finishes. 
            // Ideally we track all.
        } else {
            progressName.textContent = 'Finalizing...';
        }
    }
}

function handleFileReceived(file, peerId) {
    log(`✓ Received ${file.name} from ${peerId}`);
    filesSentCount++; // Count received too? User metric seems to be total activity.
    isReceiving = false;

    receivedSection.style.display = 'block';
    const url = URL.createObjectURL(file.blob);
    const item = document.createElement('div');
    item.className = 'file-item';
    item.innerHTML = `
        <div class="file-info">
            <span class="file-icon">📄</span>
            <div>
                <div class="file-name">${file.name}</div>
                <div class="file-size">${formatSize(file.size)}</div>
                <div class="file-peer">From: ${peerId}</div>
            </div>
        </div>
        <a href="${url}" download="${file.name}" class="download-btn">Download</a>
    `;
    receivedList.appendChild(item);

    // Slight delay to clear UI if no other transfers
    setTimeout(() => {
        if (!isReceiving && !isSending) progressSection.classList.remove('active');
    }, 2000);
}

function updatePeerCount(count) {
    peerCountEl.textContent = count;
}

// ═══════════════════════════════════════════════════════════════════════════════
//  UI UPDATES
// ═══════════════════════════════════════════════════════════════════════════════

function updateConnectionUI(state) {
    connectionBadge.className = `connection-badge ${state}`;
    connectionText.textContent = state === 'connected' ? 'Connected'
        : state === 'connecting' ? 'Connecting...'
            : 'Disconnected';
}

function updateDropZone() {
    // Ready if at least one peer connected
    const activePeers = Array.from(peers.values()).filter(pc => pc.dataChannel?.readyState === 'open').length;

    // Also check if we are currently busy
    const busy = isReceiving || isSending;

    const statusEl = document.getElementById('dropStatus');
    if (!statusEl) return;

    if (activePeers > 0 && !busy) {
        dropZone.classList.remove('disabled');
        statusEl.textContent = `Broadcast to ${activePeers} peer${activePeers > 1 ? 's' : ''}`;
    } else if (busy) {
        dropZone.classList.add('disabled');
        statusEl.textContent = 'Transfer in progress...';
    } else {
        dropZone.classList.add('disabled');
        statusEl.textContent = 'Waiting for peers...';
    }
}

// ═══════════════════════════════════════════════════════════════════════════════
//  FILE HANDLING (Multi-file & Folders)
// ═══════════════════════════════════════════════════════════════════════════════

const folderInput = document.getElementById('folderInput');

// Trigger inputs
document.getElementById('triggerFile').onclick = (e) => { e.preventDefault(); fileInput.click(); };
document.getElementById('triggerFolder').onclick = (e) => { e.preventDefault(); folderInput.click(); };

dropZone.addEventListener('dragover', (e) => {
    e.preventDefault();
    dropZone.classList.add('dragover');
});

dropZone.addEventListener('dragleave', () => {
    dropZone.classList.remove('dragover');
});

dropZone.addEventListener('drop', async (e) => {
    e.preventDefault();
    dropZone.classList.remove('dragover');
    if (dropZone.classList.contains('disabled')) return;

    const items = e.dataTransfer.items;
    if (items) {
        // Use DataTransferItemList interface to access the file(s)
        for (let i = 0; i < items.length; i++) {
            const item = items[i].webkitGetAsEntry ? items[i].webkitGetAsEntry() : items[i].getAsEntry();
            if (item) {
                await traverseFileTree(item);
            }
        }
    } else {
        // Fallback
        for (const file of e.dataTransfer.files) {
            await sendFileWithLog(file);
        }
    }
});

fileInput.addEventListener('change', async (e) => {
    for (const file of e.target.files) {
        await sendFileWithLog(file);
    }
    fileInput.value = '';
});

folderInput.addEventListener('change', async (e) => {
    for (const file of e.target.files) {
        await sendFileWithLog(file);
    }
    folderInput.value = '';
});

async function traverseFileTree(item, path = '') {
    if (item.isFile) {
        // Get file
        item.file(async (file) => {
            // file.fullPath or path + file.name could be used if we wanted to send paths.
            // For now, we just send the file content efficiently.
            // If user wants structure, we'd need to modify protocol to send metadata 'path'.
            // Current protocol: name only.
            console.log(`[Scanner] Found file: ${path}${file.name}`);
            await sendFileWithLog(file);
        });
    } else if (item.isDirectory) {
        // Get folder contents
        const dirReader = item.createReader();
        const entries = await new Promise((resolve) => {
            dirReader.readEntries(resolve);
        });
        for (const entry of entries) {
            await traverseFileTree(entry, path + item.name + '/');
        }
    }
}

let activeUploads = 0;

async function sendFileWithLog(file) {
    const activePeers = Array.from(peers.values()).filter(pc => pc.dataChannel?.readyState === 'open');

    if (activePeers.length === 0) {
        log('❌ No active peers to send to');
        return;
    }

    activeUploads++;
    isSending = true;
    updateDropZone();

    log(`↑ Broadcasting: ${file.name} (${formatSize(file.size)}) to ${activePeers.length} peers`);
    filesSentCount++;
    filesSentEl.textContent = filesSentCount;

    try {
        const promises = activePeers.map(pc => pc.sendFile(file));
        await Promise.all(promises);

        log(`✅ Broadcast complete: ${file.name}`);

    } catch (err) {
        log(`❌ Broadcast failed: ${err.message}`);
    } finally {
        activeUploads--;
        if (activeUploads === 0) {
            progressName.textContent = 'Done';
            setTimeout(() => {
                if (activeUploads === 0) { // Check again in case new ones started
                    isSending = false;
                    progressSection.classList.remove('active');
                    updateDropZone();
                }
            }, 2000);
        }
    }
}

document.getElementById('leaveBtn').onclick = () => {
    peers.forEach(pc => pc.close());
    peers.clear();
    if (signaling) signaling.close();
    clearInterval(channelCheckInterval);
    window.location.href = 'index.html';
};

window.addEventListener('beforeunload', () => {
    peers.forEach(pc => pc.close());
    if (signaling) signaling.close();
});

// ═══════════════════════════════════════════════════════════════════════════════
//  INIT
// ═══════════════════════════════════════════════════════════════════════════════

connect();
