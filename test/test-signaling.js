..#!/usr/bin/env node
/**
 * ═══════════════════════════════════════════════════════════════════════════════
 * P2P Signaling Server - Protocol Test Script
 * ═══════════════════════════════════════════════════════════════════════════════
 *
 * Tests the signaling protocol with WebSocket connections.
 *
 * Usage: node test-signaling.js [server_url]
 *
 * Requirements: npm install ws
 */

const WebSocket = require('ws');

const SERVER_URL = process.argv[2] || 'ws://localhost:8080/ws/signaling';
const ROOM_ID = 'test-room-' + Date.now();

console.log('═══════════════════════════════════════════════════════════════');
console.log('  P2P Signaling Protocol Test');
console.log('═══════════════════════════════════════════════════════════════');
console.log(`Server: ${SERVER_URL}`);
console.log(`Room: ${ROOM_ID}`);
console.log('');

let passed = 0;
let failed = 0;

function test(name, condition) {
    if (condition) {
        console.log(`✅ PASS: ${name}`);
        passed++;
    } else {
        console.log(`❌ FAIL: ${name}`);
        failed++;
    }
}

async function sleep(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
}

async function runTests() {
    console.log('--- Test 1: Connection and JOIN ---');

    // Create two peers
    const peer1 = new WebSocket(SERVER_URL);
    const peer2 = new WebSocket(SERVER_URL);

    const peer1Messages = [];
    const peer2Messages = [];

    await new Promise((resolve, reject) => {
        let connected = 0;
        const onOpen = () => {
            connected++;
            if (connected === 2) resolve();
        };
        peer1.on('open', onOpen);
        peer2.on('open', onOpen);
        peer1.on('error', reject);
        peer2.on('error', reject);
        setTimeout(() => reject(new Error('Connection timeout')), 5000);
    });

    test('Both peers connected', peer1.readyState === WebSocket.OPEN && peer2.readyState === WebSocket.OPEN);

    // Set up message handlers
    peer1.on('message', (data) => {
        const msg = JSON.parse(data.toString());
        peer1Messages.push(msg);
        console.log(`  [Peer1 received] ${msg.type}: ${JSON.stringify(msg).substring(0, 100)}`);
    });

    peer2.on('message', (data) => {
        const msg = JSON.parse(data.toString());
        peer2Messages.push(msg);
        console.log(`  [Peer2 received] ${msg.type}: ${JSON.stringify(msg).substring(0, 100)}`);
    });

    // Peer 1 joins
    peer1.send(JSON.stringify({ type: 'JOIN', roomId: ROOM_ID }));
    await sleep(100);

    // Peer 2 joins
    peer2.send(JSON.stringify({ type: 'JOIN', roomId: ROOM_ID }));
    await sleep(200);

    test('Peer 1 received PEER_JOINED notification',
        peer1Messages.some(m => m.type === 'PEER_JOINED'));

    console.log('');
    console.log('--- Test 2: OFFER/ANSWER Flow ---');

    // Peer 1 sends offer
    const mockOffer = {
        type: 'OFFER',
        roomId: ROOM_ID,
        payload: {
            sdp: {
                type: 'offer',
                sdp: 'v=0\r\no=- 1234567890 2 IN IP4 127.0.0.1\r\n...'
            }
        }
    };
    peer1.send(JSON.stringify(mockOffer));
    await sleep(100);

    test('Peer 2 received OFFER',
        peer2Messages.some(m => m.type === 'OFFER'));

    // Peer 2 sends answer
    const mockAnswer = {
        type: 'ANSWER',
        roomId: ROOM_ID,
        payload: {
            sdp: {
                type: 'answer',
                sdp: 'v=0\r\no=- 9876543210 2 IN IP4 127.0.0.1\r\n...'
            }
        }
    };
    peer2.send(JSON.stringify(mockAnswer));
    await sleep(100);

    test('Peer 1 received ANSWER',
        peer1Messages.some(m => m.type === 'ANSWER'));

    console.log('');
    console.log('--- Test 3: ICE Candidate Exchange ---');

    // Peer 1 sends candidate
    const mockCandidate = {
        type: 'CANDIDATE',
        roomId: ROOM_ID,
        payload: {
            candidate: {
                candidate: 'candidate:1 1 UDP 2130706431 192.168.1.1 54400 typ host',
                sdpMid: '0',
                sdpMLineIndex: 0
            }
        }
    };
    peer1.send(JSON.stringify(mockCandidate));
    await sleep(100);

    test('Peer 2 received CANDIDATE',
        peer2Messages.some(m => m.type === 'CANDIDATE'));

    console.log('');
    console.log('--- Test 4: Room Full (Max 2 Peers) ---');

    const peer3 = new WebSocket(SERVER_URL);
    const peer3Messages = [];

    await new Promise((resolve, reject) => {
        peer3.on('open', resolve);
        peer3.on('error', reject);
        setTimeout(() => reject(new Error('Connection timeout')), 5000);
    });

    peer3.on('message', (data) => {
        const msg = JSON.parse(data.toString());
        peer3Messages.push(msg);
        console.log(`  [Peer3 received] ${msg.type}: ${msg.message || ''}`);
    });

    // Peer 3 tries to join (should be rejected)
    peer3.send(JSON.stringify({ type: 'JOIN', roomId: ROOM_ID }));
    await sleep(200);

    test('Peer 3 received ERROR (room full)',
        peer3Messages.some(m => m.type === 'ERROR' && m.message.includes('full')));

    console.log('');
    console.log('--- Test 5: LEAVE and PEER_LEFT Notification ---');

    // Clear messages
    peer1Messages.length = 0;

    // Peer 2 leaves
    peer2.send(JSON.stringify({ type: 'LEAVE', roomId: ROOM_ID }));
    await sleep(200);

    test('Peer 1 received PEER_LEFT notification',
        peer1Messages.some(m => m.type === 'PEER_LEFT'));

    // Cleanup
    peer1.close();
    peer2.close();
    peer3.close();

    console.log('');
    console.log('═══════════════════════════════════════════════════════════════');
    console.log(`  Results: ${passed} passed, ${failed} failed`);
    console.log('═══════════════════════════════════════════════════════════════');

    process.exit(failed > 0 ? 1 : 0);
}

runTests().catch(err => {
    console.error('Test error:', err.message);
    process.exit(1);
});

