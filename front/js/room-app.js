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
let p2p = null;
let peers = 0;
let filesSentCount = 0;
let channelCheckInterval = null;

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
    p2p = new P2PConnection(signaling, false);

    // ── Signaling events ──
    signaling.on('ROOM_INFO', async (msg) => {
        log(`Joined room: ${msg.roomId} (${msg.currentPeers}/${msg.maxPeers} peers)`);
        peers = msg.currentPeers;
        peerCountEl.textContent = peers;
        updateConnectionUI('connected');

        await p2p.initialize();

        // Backend decides who initiates — prevents glare (both sending OFFERs)
        if (msg.shouldInitiate) {
            await p2p.becomeInitiator();
        }
    });

    signaling.on('PEER_JOINED', async (msg) => {
        peers = msg.currentPeers;
        peerCountEl.textContent = peers;
        log(`Peer joined: ${msg.peerId}`);
        // Do NOT becomeInitiator here — the new peer will initiate via shouldInitiate
    });

    signaling.on('PEER_LEFT', (msg) => {
        peers = msg.currentPeers;
        peerCountEl.textContent = peers;
        log(`Peer left: ${msg.peerId}`);
        updateDropZone();
    });

    signaling.on('ERROR', (msg) => {
        log(`❌ Error: ${msg.message}`);
        updateConnectionUI('disconnected');
        // Backend closes WS on auth errors — redirect after showing the error
        setTimeout(() => { window.location.href = 'index.html'; }, 2000);
    });

    signaling.on('DISCONNECTED', () => {
        log('Disconnected from server');
        updateConnectionUI('disconnected');
        dropZone.classList.add('disabled');
        clearInterval(channelCheckInterval);
    });

    // ── P2P events ──
    p2p.onProgress = (progress) => {
        const cancelBtn = document.getElementById('cancelTransferBtn');

        if (progress.type === 'error') {
            progressName.textContent = `❌ ${progress.name}`;
            progressPercent.textContent = 'Cancelled';
            progressFill.style.backgroundColor = 'var(--error)';
            cancelBtn.style.display = 'none';
            setTimeout(() => {
                progressSection.classList.remove('active');
                progressFill.style.backgroundColor = ''; // Reset
            }, 3000);
            return;
        }

        progressSection.classList.add('active');
        progressIcon.textContent = progress.type === 'send' ? '↑' : '↓';
        progressName.textContent = progress.name;
        progressPercent.textContent = `${progress.percent}%`;
        progressFill.style.width = `${progress.percent}%`;
        progressLoaded.textContent = formatSize(progress.loaded);
        progressTotal.textContent = formatSize(progress.total);

        // Show cancel button only if transferring
        if (parseFloat(progress.percent) < 100) {
            cancelBtn.style.display = 'block';
            cancelBtn.onclick = () => p2p.cancelTransfer();
        } else {
            cancelBtn.style.display = 'none';
        }

        if (parseFloat(progress.percent) >= 100) {
            if (progress.type === 'send') {
                filesSentCount++;
                filesSentEl.textContent = filesSentCount;
                progressName.textContent = 'Done';
                setTimeout(() => progressSection.classList.remove('active'), 2000);
            } else {
                // For receiver, wait for onFileReceived
                progressName.textContent = 'Finalizing...';
                progressPercent.textContent = '100%';
            }
        }
    };

    p2p.onFileReceived = (file) => {
        log(`✓ File received: ${file.name} (${formatSize(file.size)})`);
        filesSentCount++;
        filesSentEl.textContent = filesSentCount;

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
                </div>
            </div>
            <a href="${url}" download="${file.name}" class="download-btn">Download</a>
        `;
        receivedList.appendChild(item);
        setTimeout(() => progressSection.classList.remove('active'), 2000);
    };

    try {
        await signaling.connect();
    } catch (err) {
        log(`❌ Connection failed: ${err.message}`);
        updateConnectionUI('disconnected');
    }

    // Monitor DataChannel state
    channelCheckInterval = setInterval(() => {
        if (p2p?.dataChannel) {
            const state = p2p.dataChannel.readyState;
            dataChannelStatusEl.textContent = state === 'open' ? 'Active' : state;
            updateDropZone();
        } else {
            dataChannelStatusEl.textContent = '—';
        }
    }, 500);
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
    const ready = p2p?.dataChannel?.readyState === 'open' && peers >= 2;
    if (ready) {
        dropZone.classList.remove('disabled');
        dropZone.querySelector('p').textContent = 'Files are sent directly P2P — never touch the server';
    } else {
        dropZone.classList.add('disabled');
        dropZone.querySelector('p').textContent = 'Waiting for peer connection...';
    }
}

// ═══════════════════════════════════════════════════════════════════════════════
//  FILE HANDLING
// ═══════════════════════════════════════════════════════════════════════════════

dropZone.addEventListener('click', () => {
    if (!dropZone.classList.contains('disabled')) fileInput.click();
});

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

    for (const file of e.dataTransfer.files) {
        await sendFileWithLog(file);
    }
});

fileInput.addEventListener('change', async (e) => {
    for (const file of e.target.files) {
        await sendFileWithLog(file);
    }
    fileInput.value = '';
});

async function sendFileWithLog(file) {
    if (!p2p?.dataChannel || p2p.dataChannel.readyState !== 'open') {
        log('❌ DataChannel not ready');
        return;
    }
    log(`↑ Sending: ${file.name} (${formatSize(file.size)})`);
    try {
        await p2p.sendFile(file);
        log(`✅ Sent: ${file.name}`);
    } catch (err) {
        log(`❌ Send failed: ${err.message}`);
    }
}

// ═══════════════════════════════════════════════════════════════════════════════
//  LEAVE
// ═══════════════════════════════════════════════════════════════════════════════

document.getElementById('leaveBtn').onclick = () => {
    if (p2p) p2p.close();
    if (signaling) signaling.close();
    clearInterval(channelCheckInterval);
    window.location.href = 'index.html';
};

window.addEventListener('beforeunload', () => {
    if (p2p) p2p.close();
    if (signaling) signaling.close();
});

// ═══════════════════════════════════════════════════════════════════════════════
//  INIT
// ═══════════════════════════════════════════════════════════════════════════════

connect();
